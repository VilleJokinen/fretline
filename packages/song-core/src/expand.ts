// Resolves arrangement, section repeats, patterns and `times` into a flat timeline.
//
// Two orders exist:
// - written: every arrangement entry is written out, but a section's `repeat` stays one copy
//   with repeat signs. This is what the score shows and what the converter emits.
// - played (unrollRepeats): repeats are unrolled too. This is the real timeline.
//
// A bar's time signature is fixed by its position in written order (the latest explicit
// `timeSignature` before it), as in the rendered score. Tempo follows played order, except that
// the song's first bar always starts at the song's tempo (or its own), also when a repeat comes
// back to it: playback (alphaTab) puts the song's tempo on its first bar.

import type { Beat, Song } from './schema.ts';
import { barUnits, beatUnits, type TimeSignature, unitsToSeconds } from './timing.ts';
import { ptr } from './diagnostics.ts';

export interface BeatSource {
  /** JSON pointer of the authored beat. */
  path: string;
  /** 0-based index of the authored beat in its beats array. */
  beatIndex: number;
  /** 0-based copy number within the beat's `times`. */
  copy: number;
}

export type ExpandedBeat = Omit<Beat, 'times'> & { units: number; src: BeatSource };

export interface ExpandedTrackBar {
  /** JSON pointer of the authored beats array (inside the pattern when `patternId` is set). */
  beatsPath: string;
  /** JSON pointer of the bar's track entry. */
  entryPath: string;
  patternId?: string;
  beats: ExpandedBeat[];
  units: number;
}

export interface ExpandedBar {
  /** 0-based position in this timeline. */
  index: number;
  sectionId: string;
  sectionName: string;
  sectionIndex: number;
  /** 0-based bar within the section. */
  sectionBar: number;
  /** 0-based index into the arrangement. */
  occurrence: number;
  /** 0-based repeat pass (always 0 when repeats are not unrolled). */
  pass: number;
  barPath: string;
  timeSignature: TimeSignature;
  timeSignatureChanged: boolean;
  tempo: number;
  /** Explicit tempo set on this bar, if any. */
  tempoChange?: number;
  marker?: string;
  /** First bar of an arrangement entry (and of each pass when unrolled). */
  sectionStart: boolean;
  /** Written order only: repeat-open sign on this bar. */
  repeatStart: boolean;
  /** Written order only: repeat-close sign with total plays, 0 if none. */
  repeatEnd: number;
  units: number;
  startUnits: number;
  /** Track id → content. A missing track is a full-bar rest. */
  tracks: Record<string, ExpandedTrackBar>;
}

export interface Expanded {
  bars: ExpandedBar[];
  totalUnits: number;
  totalSeconds: number;
}

export interface ExpandOptions {
  unrollRepeats?: boolean;
  /** False leaves every bar's `tracks` empty: enough for lengths, tempos and sections, and much faster. */
  beats?: boolean;
}

/** Arrangement order, falling back to section order. */
export const arrangementOf = (song: Song): string[] => song.arrangement ?? song.sections.map((s) => s.id);

/**
 * Number of bars the song plays, counting repeats. Cheap: no beat expansion.
 * Unknown section ids are skipped.
 */
export function playedBarCount(song: Song): number {
  const byId = new Map(song.sections.map((s) => [s.id, s]));
  let n = 0;
  for (const id of arrangementOf(song)) {
    const s = byId.get(id);
    if (s) n += s.bars.length * (s.repeat ?? 1);
  }
  return n;
}

function expandBeats(beats: Beat[], beatsPath: string): { beats: ExpandedBeat[]; units: number } {
  const out: ExpandedBeat[] = [];
  let units = 0;
  beats.forEach((b, beatIndex) => {
    const { times, ...rest } = b;
    const u = beatUnits(b);
    for (let copy = 0; copy < (times ?? 1); copy++) {
      const e: ExpandedBeat = { ...rest, units: u, src: { path: `${beatsPath}/${beatIndex}`, beatIndex, copy } };
      // A chord symbol belongs on the first copy only, or it would print on every repeated beat.
      if (copy > 0) delete e.chord;
      out.push(e);
      units += u;
    }
  });
  return { beats: out, units };
}

/**
 * Expand a song that has passed schema and reference checks. Unknown sections, tracks or
 * patterns are skipped rather than thrown on, so this is also safe on partly invalid input.
 * Durations must be valid (validated) for `units` to be meaningful.
 */
export function expand(song: Song, options: ExpandOptions = {}): Expanded {
  const unroll = options.unrollRepeats ?? true;
  const sectionIndex = new Map(song.sections.map((s, i) => [s.id, i]));
  const trackIds = new Set(song.tracks.map((t) => t.id));

  // Cache expanded track bars per authored entry: the same section can appear many times.
  const cache = new Map<string, ExpandedTrackBar | null>();
  const trackBar = (entryPath: string, entry: { beats?: Beat[]; pattern?: string }): ExpandedTrackBar | null => {
    const hit = cache.get(entryPath);
    if (hit !== undefined) return hit;
    let result: ExpandedTrackBar | null = null;
    if (entry.beats && !entry.pattern) {
      const beatsPath = `${entryPath}/beats`;
      result = { beatsPath, entryPath, ...expandBeats(entry.beats, beatsPath) };
    } else if (entry.pattern && !entry.beats) {
      const pat = Object.hasOwn(song.patterns ?? {}, entry.pattern) ? song.patterns![entry.pattern] : undefined;
      if (pat) {
        const beatsPath = ptr('patterns', entry.pattern, 'beats');
        result = { beatsPath, entryPath, patternId: entry.pattern, ...expandBeats(pat.beats, beatsPath) };
      }
    }
    cache.set(entryPath, result);
    return result;
  };

  // 1. Written order: arrangement written out, repeats kept as signs. Fixes each bar's time signature.
  interface Written {
    sectionIdx: number;
    occurrence: number;
    sectionBar: number;
    ts: TimeSignature;
    tsChanged: boolean;
  }
  const written: Written[] = [];
  let ts: TimeSignature = song.timeSignature;
  let prevTs: TimeSignature | null = null;
  arrangementOf(song).forEach((id, occurrence) => {
    const si = sectionIndex.get(id);
    if (si === undefined) return;
    song.sections[si]!.bars.forEach((bar, sectionBar) => {
      if (bar.timeSignature) ts = bar.timeSignature;
      const tsChanged = !prevTs || prevTs[0] !== ts[0] || prevTs[1] !== ts[1];
      prevTs = ts;
      written.push({ sectionIdx: si, occurrence, sectionBar, ts, tsChanged });
    });
  });

  // 2. Build the requested timeline.
  const bars: ExpandedBar[] = [];
  let tempo = song.tempo;
  let startUnits = 0;
  let totalSeconds = 0;
  let i = 0;
  while (i < written.length) {
    // Group the bars of one arrangement entry so repeats can be unrolled.
    const group: Written[] = [];
    const occ = written[i]!.occurrence;
    while (i < written.length && written[i]!.occurrence === occ) group.push(written[i++]!);
    const section = song.sections[group[0]!.sectionIdx]!;
    const repeat = section.repeat ?? 1;
    const passes = unroll ? repeat : 1;
    for (let pass = 0; pass < passes; pass++) {
      group.forEach((w, gi) => {
        const bar = section.bars[w.sectionBar]!;
        const barPath = ptr('sections', w.sectionIdx, 'bars', w.sectionBar);
        if (bar.tempo !== undefined) tempo = bar.tempo;
        else if (w === written[0]) tempo = song.tempo;
        const units = barUnits(w.ts);
        const tracks: Record<string, ExpandedTrackBar> = {};
        for (const [tid, entry] of Object.entries((options.beats !== false && bar.tracks) || {})) {
          if (!trackIds.has(tid)) continue;
          const tb = trackBar(`${barPath}/tracks/${ptr(tid).slice(1)}`, entry);
          if (tb) tracks[tid] = tb;
        }
        const eb: ExpandedBar = {
          index: bars.length,
          sectionId: section.id,
          sectionName: section.name,
          sectionIndex: w.sectionIdx,
          sectionBar: w.sectionBar,
          occurrence: w.occurrence,
          pass,
          barPath,
          timeSignature: w.ts,
          timeSignatureChanged: w.tsChanged,
          tempo,
          sectionStart: gi === 0,
          repeatStart: !unroll && gi === 0 && repeat > 1,
          repeatEnd: !unroll && gi === group.length - 1 && repeat > 1 ? repeat : 0,
          units,
          startUnits,
          tracks,
        };
        if (bar.tempo !== undefined) eb.tempoChange = bar.tempo;
        if (bar.marker !== undefined) eb.marker = bar.marker;
        bars.push(eb);
        startUnits += units;
        totalSeconds += unitsToSeconds(units, tempo);
      });
    }
  }
  // When unrolled, a repeated pass starts again at the section's first time signature.
  if (unroll) {
    for (let k = 1; k < bars.length; k++) {
      const a = bars[k - 1]!.timeSignature;
      const b = bars[k]!.timeSignature;
      bars[k]!.timeSignatureChanged = a[0] !== b[0] || a[1] !== b[1];
    }
  }
  return { bars, totalUnits: startUnits, totalSeconds };
}
