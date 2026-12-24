/**
 * A stored song file → its shape for the song list (song-core `summaryOf`). Loaded only when the
 * first song needs it (summaries.svelte.ts decides when): the start of the app doesn't.
 */
import * as alphaTab from '@coderline/alphatab';
import {
  addToHistogram,
  emptyHistogram,
  summarize,
  summaryOf,
  sureKey,
  UNITS_PER_TICK,
  type Histogram,
  type Song,
  type SongSummary,
} from '@fretline/song-core';
import { playedBars, readScore } from '../player/AlphaTabPlayer.ts';
import { buildTimeline } from '../player/timeline.ts';
import { fileProblem } from './importCheck.ts';
import type { SongFormat } from './library.ts';

type Score = alphaTab.model.Score;

/** Takes the MIDI and keeps nothing: only the order and the tempos of the bars are wanted. */
class NoMidi implements alphaTab.midi.IMidiFileHandler {
  addTimeSignature(): void {}
  addRest(): void {}
  addNote(): void {}
  addControlChange(): void {}
  addProgramChange(): void {}
  addTempo(): void {}
  addNoteBend(): void {}
  addBend(): void {}
  finishTrack(): void {}
  addTickShift(): void {}
  addMetronome(): void {}
}

/** What the key finder needs of an imported score, as song-core's `histograms` has it for Song JSON: written order, first voice. */
export function scoreHistogram(score: Score): Histogram {
  const h = emptyHistogram();
  const staves = score.tracks.flatMap((t) => (t.staves[0] && !t.staves[0].isPercussion ? [t.staves[0]] : []));
  let last = { start: -1, low: 0 };
  let start = 0;
  for (const mb of score.masterBars) {
    let downbeat = Infinity;
    for (const staff of staves)
      for (const b of staff.bars[mb.index]?.voices[0]?.beats ?? []) {
        if (b.isRest || b.graceType !== alphaTab.model.GraceType.None) continue;
        const notes = b.notes.filter((n) => !n.isDead).map((n) => ({ midi: n.realValueWithoutHarmonic }));
        if (!notes.length) continue;
        addToHistogram(h, [{ units: b.playbackDuration * UNITS_PER_TICK, notes }]);
        const low = Math.min(...notes.map((n) => n.midi));
        const at = start + b.playbackStart;
        if (b.playbackStart === 0) downbeat = Math.min(downbeat, low);
        if (at > last.start || (at === last.start && low < last.low)) last = { start: at, low };
      }
    if (downbeat < Infinity) {
      h.bass[downbeat % 12]! += 1;
      h.first ??= downbeat % 12;
    }
    start += mb.calculateDuration();
  }
  if (last.start >= 0) h.last = last.low % 12;
  return h;
}

export function summaryOfScore(score: Score): SongSummary | null {
  const settings = new alphaTab.Settings();
  settings.core.logLevel = alphaTab.LogLevel.None;
  const generator = new alphaTab.midi.MidiFileGenerator(score, settings, new NoMidi());
  generator.generate();
  const { bars } = buildTimeline(playedBars(generator.tickLookup));
  return summarize(
    bars.map((b) => ({ section: b.section, ms: b.endMs - b.startMs, tempo: b.tempo, meter: b.timeSignature })),
    sureKey(scoreHistogram(score)),
  );
}

/** `summaryOf`, for a song that may not have been checked: null when it can't be summed up. */
export function summaryOfSong(song: Song): SongSummary | null {
  try {
    return summaryOf(song);
  } catch (e) {
    console.warn('no summary for a song', e);
    return null;
  }
}

/**
 * Null: the file can't be summed up (it is damaged, or plays nothing). Undefined: `go` said to stop.
 * `go` is asked before each long step, and answers when the app is idle again.
 */
export async function summaryOfFile(
  format: SongFormat,
  data: string | Uint8Array,
  go: () => Promise<boolean>,
): Promise<SongSummary | null | undefined> {
  try {
    if (format === 'json') {
      // Without the full check (validate), which takes far longer than the summary. What comes in through the app has passed
      // it, but another program may have changed the file since: `summaryOf` and the catch below bear with that.
      const song = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)) as Song;
      return song.format === 'fretline.song' && song.version === 1 ? summaryOf(song) : null;
    }
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    if (await fileProblem(format, bytes)) return null;
    if (!(await go())) return undefined;
    const score = readScore(format, bytes);
    return (await go()) ? summaryOfScore(score) : undefined;
  } catch (e) {
    console.warn('no summary for a song', e);
    return null;
  }
}
