// Track edits: add guitar, bass, drum and keys tracks, remove any track, retune (keeping frets or pitches), capo, name,
// role and fret count. Like every edit op, each returns a new song and refuses (EditError) a
// result the validator would reject.

import { LIMITS } from '../constants.ts';
import type { Bar, Beat, Note, Song, Track } from '../schema.ts';
import { GUITAR_TUNINGS, BASS_TUNINGS, STRING_COUNTS, firstAscendingString, parsePitch } from '../tuning.ts';
import { validateSnapshot } from '../validate.ts';
import { repair } from './rhythm.ts';
import { EditError } from './types.ts';

export interface TrackResult {
  song: Song;
  /** The track the op made or changed. */
  trackId: string;
  /** Notes removed: on strings the new tuning doesn't have, or with no place in it (keep pitches). */
  dropped: number;
}

/** Fields `setTrackProps` changes; undefined removes an optional one. */
export type TrackProps = Partial<Pick<Track, 'name' | 'capo' | 'frets' | 'role' | 'instrument'>>;

function finish(song: Song, trackId: string, dropped: number): TrackResult {
  song = repair(song);
  const err = validateSnapshot(song).diagnostics.find((d) => d.severity === 'error');
  if (err) throw new EditError(`That would break the song: ${err.message}`);
  return { song, trackId, dropped };
}

function trackIndex(song: Song, trackId: string): number {
  const i = song.tracks.findIndex((t) => t.id === trackId);
  if (i < 0) throw new EditError(`No track "${trackId}".`);
  return i;
}

function checkTuning(kind: 'guitar' | 'bass', tuning: string[]): number[] {
  const { min, max } = STRING_COUNTS[kind];
  if (tuning.length < min || tuning.length > max) throw new EditError(`A ${kind} tuning needs ${min}–${max} strings.`);
  const midis = tuning.map(parsePitch);
  const bad = tuning.find((_, i) => midis[i] === null);
  if (bad !== undefined) throw new EditError(`"${bad}" isn't a pitch (write it like E2 or F#3).`);
  const up = firstAscendingString(midis as number[]);
  if (up) throw new EditError(`String ${up} is tuned higher than string ${up - 1}; list strings from the highest down.`);
  return midis as number[];
}

/** Map every beat array that belongs to `trackId` (bars and, unless inlined, nothing shared). */
function mapTrackBeats(song: Song, trackId: string, fn: (beats: Beat[]) => Beat[]): Song {
  const sections = song.sections.map((sec) => ({
    ...sec,
    bars: sec.bars.map((bar): Bar => {
      const entry = bar.tracks?.[trackId];
      if (!entry) return bar;
      // A pattern can be shared with other tracks of the same kind: this track gets its own copy.
      const beats = entry.beats ?? song.patterns?.[entry.pattern!]?.beats ?? [];
      return { ...bar, tracks: { ...bar.tracks, [trackId]: { beats: fn(structuredClone(beats)) } } };
    }),
  }));
  return dropUnusedPatterns({ ...song, sections });
}

function dropUnusedPatterns(song: Song): Song {
  if (!song.patterns) return song;
  const used = new Set<string>();
  for (const sec of song.sections)
    for (const bar of sec.bars) for (const e of Object.values(bar.tracks ?? {})) if (e.pattern) used.add(e.pattern);
  const kept = Object.fromEntries(Object.entries(song.patterns).filter(([id]) => used.has(id)));
  if (Object.keys(kept).length === Object.keys(song.patterns).length) return song;
  const { patterns: _p, ...rest } = song;
  return Object.keys(kept).length ? { ...rest, patterns: kept } : (rest as Song);
}

/** A track id from its name, unique in the song. */
function trackId(song: Song, name: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24) || 'track';
  const taken = new Set(song.tracks.map((t) => t.id));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/**
 * Add an empty guitar or bass track (it rests until notes are typed). The default tuning follows
 * the song's first guitar or bass track where that is a known preset.
 */
export function addTrack(
  song: Song,
  kind: 'guitar' | 'bass' | 'drums' | 'keys',
  opts: { name?: string; tuning?: string[] } = {},
): TrackResult {
  if (song.tracks.length >= LIMITS.maxTracks) throw new EditError(`A song can have at most ${LIMITS.maxTracks} tracks.`);
  const taken = new Set(song.tracks.map((t) => t.name));
  const base = (opts.name ?? { guitar: 'Guitar', bass: 'Bass', drums: 'Drums', keys: 'Keys' }[kind]).trim().slice(0, 36) || 'Track';
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base} ${i}`;
  const id = trackId(song, name);
  let track: Track = { id, name, kind };
  if (kind === 'guitar' || kind === 'bass') {
    const tuning = opts.tuning ?? defaultTuning(song, kind);
    checkTuning(kind, tuning);
    track = { ...track, tuning: [...tuning] };
  }
  return finish({ ...song, tracks: [...song.tracks, track] }, track.id, 0);
}

function defaultTuning(song: Song, kind: 'guitar' | 'bass'): string[] {
  const same = song.tracks.find((t) => t.kind === kind && t.tuning);
  if (same?.tuning) return same.tuning;
  return kind === 'guitar' ? GUITAR_TUNINGS['Standard E']! : BASS_TUNINGS['Standard']!;
}

/** Remove a track and its notes everywhere. The last track can't go. */
export function removeTrack(song: Song, id: string): TrackResult {
  const i = trackIndex(song, id);
  if (song.tracks.length === 1) throw new EditError('A song needs at least one track.');
  let dropped = 0;
  const sections = song.sections.map((sec) => ({
    ...sec,
    bars: sec.bars.map((bar): Bar => {
      const entry = bar.tracks?.[id];
      if (!entry) return bar;
      dropped += (entry.beats ?? song.patterns?.[entry.pattern!]?.beats ?? []).filter(
        (b) => !b.rest && (b.notes?.length || b.drums?.length || b.pitches?.length),
      ).length;
      const { [id]: _gone, ...tracks } = bar.tracks!;
      const { tracks: _t, ...rest } = bar;
      return Object.keys(tracks).length ? { ...rest, tracks } : rest;
    }),
  }));
  const tracks = song.tracks.filter((_, k) => k !== i);
  return finish(dropUnusedPatterns({ ...song, tracks, sections }), id, dropped);
}

/** Change name, capo, fret count or role. */
export function setTrackProps(song: Song, id: string, props: TrackProps): TrackResult {
  const i = trackIndex(song, id);
  const t: Track = { ...song.tracks[i]! };
  for (const [k, v] of Object.entries(props) as [keyof TrackProps, unknown][]) {
    if (v === undefined) {
      if (k === 'name') throw new EditError('A track needs a name.');
      delete t[k];
    } else (t as Record<string, unknown>)[k] = v;
  }
  if (props.name !== undefined) {
    t.name = props.name.trim();
    if (!t.name || t.name.length > 40) throw new EditError('A track name needs 1–40 characters.');
  }
  if (t.capo !== undefined && (!Number.isInteger(t.capo) || t.capo < 0 || t.capo > 12)) throw new EditError('Capo must be 0–12.');
  if (t.capo === 0) delete t.capo;
  if (t.frets !== undefined && (!Number.isInteger(t.frets) || t.frets < 12 || t.frets > 30)) throw new EditError('Frets must be 12–30.');
  const tracks = [...song.tracks];
  tracks[i] = t;
  return finish({ ...song, tracks }, id, 0);
}

/**
 * Retune a guitar or bass track. `frets` keeps every note's string and fret (the music changes
 * pitch; notes on strings the new tuning lacks are removed). `pitches` keeps what sounds: each
 * note moves to the fret that plays the same pitch, on its own string where that fits, else on
 * the free string closest to it; a note with no place is removed. Dead notes keep their string.
 */
export function retuneTrack(song: Song, id: string, tuning: string[], keep: 'frets' | 'pitches', tuningName?: string): TrackResult {
  const i = trackIndex(song, id);
  const track = song.tracks[i]!;
  if (track.kind !== 'guitar' && track.kind !== 'bass') throw new EditError(`${track.name} isn't a guitar or bass track.`);
  const next = checkTuning(track.kind, tuning);
  const old = (track.tuning ?? []).map((p) => parsePitch(p)!);
  const maxFret = track.frets ?? 24;
  let dropped = 0;

  const placeNotes = (notes: Note[]): Note[] => {
    const out: Note[] = [];
    const used = new Set<number>();
    // Fretted notes first (in string order), then dead notes on whatever strings are left.
    const order = [...notes].sort((a, b) => (a.f === 'x' ? 1 : 0) - (b.f === 'x' ? 1 : 0));
    for (const n of order) {
      if (keep === 'frets' || n.f === 'x') {
        if (n.s > next.length || used.has(n.s)) {
          dropped++;
          continue;
        }
        used.add(n.s);
        out.push(n);
        continue;
      }
      const pitch = old[n.s - 1]! + n.f;
      const fits = (s: number) => !used.has(s) && pitch - next[s - 1]! >= 0 && pitch - next[s - 1]! <= maxFret;
      const candidates = next.map((_, k) => k + 1).filter(fits);
      if (!candidates.length) {
        dropped++;
        continue;
      }
      const s = candidates.includes(n.s) ? n.s : candidates.reduce((a, b) => (Math.abs(b - n.s) < Math.abs(a - n.s) ? b : a));
      used.add(s);
      out.push({ ...n, s, f: pitch - next[s - 1]! });
    }
    return out.sort((a, b) => a.s - b.s);
  };

  const untouched = keep === 'frets' && next.length >= old.length;
  let out = untouched
    ? song
    : mapTrackBeats(song, id, (beats) =>
        beats.map((b) => {
          if (!b.notes?.length) return b;
          const notes = placeNotes(b.notes);
          if (notes.length) return { ...b, notes };
          const { notes: _n, pick: _p, tremolo: _t, whammy: _w, ...rest } = b;
          return { ...rest, rest: true };
        }),
      );
  const tracks = [...out.tracks];
  const t: Track = { ...track, tuning: [...tuning] };
  if (tuningName?.trim()) t.tuningName = tuningName.trim().slice(0, 40);
  else delete t.tuningName;
  tracks[i] = t;
  out = { ...out, tracks };
  return finish(out, id, dropped);
}
