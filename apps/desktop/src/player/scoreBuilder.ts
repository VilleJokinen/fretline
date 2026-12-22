// Builds the alphaTab score of a song that is being edited (docs/perf-baseline.md#typing-in-a-long-song).
//
// Parsing a very long song takes longer than typing a note may, and most edits touch one track. Nothing in alphaTab's
// model links one track's notes to another's: a track is parsed, tied and timed on its own, from its text and what
// the bars say for every track (meter, tempo, section, repeat signs). So a track whose text and bars are the same is taken
// over from the last score, a changed one that is on screen is parsed at once, and the other changed ones when
// something needs them ({@link ScoreBuilder.fill}). Whenever something else changed (the song's head, the tracks'
// order or setup) or anything looks off, the whole song is parsed. score-builder.test.ts compares the result with a fully
// parsed score, object by object, over random edits.
//
// None of this is a promise alphaTab makes, so it was checked against one version of it ({@link CHECKED_ALPHATAB}), and
// whatever isn't as expected ends in what alphaTab does by itself: the whole song parsed and the whole score sent.
//
// The tracks on screen are never changed after a score is handed out, but for their `score` link: the render worker's
// results for an earlier score are still matched with that score's own tracks.

import * as alphaTab from '@coderline/alphatab';
import { soloTex, texParts, wholeTex, type TexParts } from '@fretline/song-core';

type Score = alphaTab.model.Score;
type Track = alphaTab.model.Track;

/** The alphaTab version whose model and renderer this was checked against; a test fails on any other. */
export const CHECKED_ALPHATAB = '1.9.0';

function parse(tex: string, settings: alphaTab.Settings): Score {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, settings);
  return importer.readScore();
}

/** A track as last parsed, and what it was parsed from. */
interface Slot {
  track: Track;
  bars: string;
  master: string[];
  /** Its sound as parsed: the mixer changes programs on the score that plays (AlphaTabPlayer.setPrograms). */
  playback: alphaTab.model.PlaybackInformation;
}

interface Built {
  parts: TexParts;
  score: Score;
  slots: Slot[];
  settings: alphaTab.Settings;
  /** Tracks still blank in the score. */
  pending: Set<number>;
  /** Above every id in the score. */
  nextId: number;
}

const copyOf = (p: alphaTab.model.PlaybackInformation) => Object.assign(new alphaTab.model.PlaybackInformation(), p);
const sameList = (a: string[], b: string[]) => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));

export class ScoreBuilder {
  private last: Built | null = null;
  /** Tracks parsed since the last {@link build} began: for tests. */
  parsed = 0;
  /** Whether the last {@link build} left every bar's meter, tempo, section and repeat signs as they were. */
  sameBars = false;

  /** The next edit starts from this score, which alphaTab made of `tex`. */
  seed(tex: string, score: Score | null, settings: alphaTab.Settings): void {
    this.last = null;
    const parts = score && texParts(tex);
    if (parts) this.start(parts, score, settings);
  }

  /**
   * The score of `tex`. Changed tracks that aren't among the `shown` ones (all, when left out) may have no bars yet:
   * {@link fill} puts them in, in this same score.
   */
  build(tex: string, settings: alphaTab.Settings, shown?: readonly number[]): Score {
    this.parsed = 0;
    this.sameBars = false;
    const last = this.last;
    this.last = null;
    const parts = texParts(tex);
    let updated: Score | null = null;
    try {
      if (parts && last) updated = this.update(last, parts, settings, shown);
    } catch (e) {
      console.warn('score not updated in place, parsing the whole song', e);
      this.last = null;
    }
    if (updated) return updated;
    const score = parse(tex, settings);
    this.parsed = score.tracks.length;
    if (parts) this.start(parts, score, settings);
    return score;
  }

  /** How many tracks the last score is still missing. */
  get missing(): number {
    return this.last?.pending.size ?? 0;
  }

  /** Parse tracks the last score is still missing: `most` of them, or all. True when none is missing any more. */
  fill(most = Infinity): boolean {
    const last = this.last;
    if (!last) return true;
    for (const i of [...last.pending]) {
      if (most-- <= 0) return false;
      const solo = this.solo(last, i);
      // Can't happen as long as the shown tracks could be parsed alone; if it does, the whole song has the track.
      const track = solo?.tracks[0] ?? parse(wholeTex(last.parts), last.settings).tracks[i]!;
      this.put(last, i, track, !solo);
      last.pending.delete(i);
    }
    return true;
  }

  private start(parts: TexParts, score: Score, settings: alphaTab.Settings): void {
    if (parts.tracks.length !== score.tracks.length || parts.master.length !== score.masterBars.length) return;
    const slots = score.tracks.map((track, i): Slot => ({
      track,
      bars: parts.tracks[i]!.bars,
      master: parts.master,
      playback: copyOf(track.playbackInfo),
    }));
    this.last = { parts, score, slots, settings, pending: new Set(), nextId: freeId(score) };
  }

  /** The last score with the changed tracks parsed again, or null when the whole song has to be. */
  private update(last: Built, parts: TexParts, settings: alphaTab.Settings, shown?: readonly number[]): Score | null {
    if (last.parts.head !== parts.head || last.parts.tracks.length !== parts.tracks.length) return null;
    if (last.parts.tracks.some((t, i) => t.header !== parts.tracks[i]!.header)) return null;
    const sameBars = sameList(last.parts.master, parts.master);
    if (sameBars) parts.master = last.parts.master;

    const next: Built = { ...last, parts, settings, pending: new Set() };
    const changed = parts.tracks.flatMap((t, i) => {
      const slot = last.slots[i]!;
      return slot.bars === t.bars && slot.master === parts.master ? [] : [i];
    });
    const now = changed.filter((i) => !shown || shown.includes(i));
    // The score and its bars come from the last one, or with a track that has the new bars.
    if (!sameBars && !now.length) now.push(changed[0]!);
    const solos = new Map<number, Score>();
    for (const i of now) {
      const solo = this.solo(next, i);
      if (!solo) return null;
      solos.set(i, solo);
    }
    const score = sameBars ? Object.assign(new alphaTab.model.Score(), last.score) : solos.get(now[0]!)!;
    const fresh = new Map([...solos].map(([i, solo]) => [i, solo.tracks[0]!]));
    next.score = score;
    for (const bar of score.masterBars) bar.score = score;
    score.tracks = last.slots.map((slot, i) => {
      const track = changed.includes(i) ? blankTrack(slot.track, i) : slot.track;
      Object.assign(track.playbackInfo, slot.playback);
      track.score = score;
      return track;
    });
    for (const [i, track] of fresh) this.put(next, i, track);
    for (const i of changed) if (!fresh.has(i)) next.pending.add(i);
    this.last = next;
    this.sameBars = sameBars;
    return score;
  }

  /** Parse one track with nothing else, or null when that isn't the track it should be. */
  private solo(built: Built, i: number): Score | null {
    const tex = soloTex(built.parts, i);
    let solo: Score | null = null;
    try {
      if (tex !== null) solo = parse(tex, built.settings);
    } catch (e) {
      console.warn('track not parsed alone, parsing the whole song', e);
    }
    this.parsed++;
    if (solo?.tracks.length !== 1 || solo.masterBars.length !== built.parts.master.length) return null;
    const { staves } = solo.tracks[0]!;
    if (staves.length !== built.slots[i]!.track.staves.length) return null;
    return staves.every((s) => s.bars.length === solo.masterBars.length) ? solo : null;
  }

  /** Put a newly parsed track in its place in the score. `whole`: it was parsed with the whole song. */
  private put(built: Built, i: number, track: Track, whole = false): void {
    const slot = built.slots[i]!;
    if (i > 0 && !whole) renameChords(track, i);
    built.nextId = takeIds(track, slot.track, built.nextId);
    Object.assign(track.playbackInfo, slot.playback);
    track.index = i;
    track.score = built.score;
    built.score.tracks[i] = track;
    built.slots = built.slots.with(i, { ...slot, track, bars: built.parts.tracks[i]!.bars, master: built.parts.master });
  }
}

/** alphaTab's chord ids end in the track's index, which was 0 when the track was parsed on its own. */
function renameChords(track: Track, index: number): void {
  const idFor = (id: string) => id.slice(0, -1) + index;
  for (const staff of track.staves) {
    if (!staff.chords) continue;
    staff.chords = new Map([...staff.chords].map(([id, chord]) => [idFor(id), chord]));
    for (const bar of staff.bars)
      for (const voice of bar.voices) for (const beat of voice.beats) if (beat.chordId) beat.chordId = idFor(beat.chordId);
  }
}

/**
 * alphaTab finds bars, voices, beats and notes by id, and each parse counts from 0. A new track takes over the ids of the
 * one it replaces, place by place, so the playback cursor finds its beats until the new MIDI is there; the rest get
 * ids from `next` on, which nothing else has. Returns the next free id.
 */
function takeIds(track: Track, old: Track, next: number): number {
  const take = (item: { id: number }, from: { id: number } | undefined) => {
    item.id = from ? from.id : next++;
  };
  track.staves.forEach((staff, s) =>
    staff.bars.forEach((bar, b) => {
      const oldBar = old.staves[s]?.bars[b];
      take(bar, oldBar);
      bar.voices.forEach((voice, v) => {
        const oldVoice = oldBar?.voices[v];
        take(voice, oldVoice);
        voice.beats.forEach((beat, k) => {
          const oldBeat = oldVoice?.beats[k];
          take(beat, oldBeat);
          beat.notes.forEach((note, n) => take(note, oldBeat?.notes[n]));
        });
      });
    }),
  );
  return next;
}

/** An id above every id in the score. */
function freeId(score: Score): number {
  let max = 0;
  for (const track of score.tracks)
    for (const staff of track.staves)
      for (const bar of staff.bars) {
        max = Math.max(max, bar.id);
        for (const voice of bar.voices) {
          max = Math.max(max, voice.id);
          for (const beat of voice.beats) {
            max = Math.max(max, beat.id);
            for (const note of beat.notes) max = Math.max(max, note.id);
          }
        }
      }
  return max + 1;
}

/** A track in place of `like`, without bars. */
function blankTrack(like: Track, index: number): Track {
  const blank = new alphaTab.model.Track();
  blank.index = index;
  blank.name = like.name;
  blank.shortName = like.shortName;
  blank.ensureStaveCount(1);
  return blank;
}

/**
 * The score with only the given tracks written out, for the render worker: it draws nothing of the others, but would be
 * sent all their notes, which takes most of the time of handing over a long song. The others keep their place, as
 * alphaTab names tracks by index. Everything else, and the drawn tracks themselves, are the score's own.
 */
export function onlyTracks(score: Score, indexes: readonly number[]): Score {
  // A pickup bar is as long as its longest track, drawn or not.
  if (indexes.length >= score.tracks.length || score.masterBars.some((b) => b.isAnacrusis)) return score;
  const shown = new Set(indexes);
  const out = Object.assign(new alphaTab.model.Score(), score);
  out.tracks = score.tracks.map((t, i) => (shown.has(i) ? t : blankTrack(t, i)));
  return out;
}

/** Have alphaTab's renderer send its worker {@link onlyTracks}. Anything unexpected goes through as alphaTab gave it. */
export function sendOnlyDrawn(renderer: alphaTab.rendering.IScoreRenderer): void {
  if (typeof renderer?.renderScore !== 'function') return;
  const renderScore = renderer.renderScore.bind(renderer);
  renderer.renderScore = (score, tracks, hints) => {
    let sent = score;
    try {
      if (score && tracks?.length && tracks.every((i) => score.tracks[i]?.index === i)) sent = onlyTracks(score, tracks);
    } catch (e) {
      console.warn('sending the whole score to the renderer', e);
    }
    renderScore(sent, tracks, hints);
  };
}
