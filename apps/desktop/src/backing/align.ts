/**
 * Lining a clip up with the tab (docs/26, B4): mark a beat, tap along, find the first beat and
 * a tempo estimate, and how far the file's beats are from the tab's grid. Pure, for tests.
 */
import type { Onset } from '../recording/onsets.ts';
import type { Timeline } from '../player/timeline.ts';
import { nearestBeat } from './scale.ts';
import type { Clip } from './clips.ts';

export type SnapMode = 'off' | 'beat' | 'half' | '10ms';

const median = (xs: number[]): number => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Where a dragged clip lands: its anchor (marked first beat, else its start) snapped. */
export function snapOffset(c: Clip, offsetMs: number, snap: SnapMode, tl: Timeline | null): number {
  if (snap === 'off') return offsetMs;
  if (snap === '10ms') return Math.round(offsetMs / 10) * 10;
  if (!tl) return offsetMs;
  const anchorFile = c.firstBeatMs ?? c.trimInMs;
  const at = offsetMs + anchorFile;
  return offsetMs + nearestBeat(tl, at, snap === 'half' ? 'half' : 'beat') - at;
}

/**
 * Offset that puts the file's moment `fileMs` (a hit the user marked) on the nearest beat,
 * given where the clip is now.
 */
export function markBeatOffset(c: Clip, fileMs: number, tl: Timeline, step: 'beat' | 'half' | 'bar' = 'beat'): number {
  const song = c.offsetMs + fileMs;
  return c.offsetMs + nearestBeat(tl, song, step) - song;
}

/** The onset nearest to `ms` within `withinMs`, else null. */
export function nearestOnset(onsets: Onset[], ms: number, withinMs = 80): Onset | null {
  let best: Onset | null = null;
  for (const o of onsets) if (Math.abs(o.ms - ms) <= withinMs && (!best || Math.abs(o.ms - ms) < Math.abs(best.ms - ms))) best = o;
  return best;
}

export interface TapResult {
  /** Add to the clip's offset so the tapped beats land on the grid. */
  shiftMs: number;
  /** Tempo of the taps, BPM. */
  bpm: number;
  /** How much the taps disagree (ms, median distance from their own median error). */
  spreadMs: number;
}

/**
 * Taps at song times `taps` (heard time, latency removed) on the backing track's beats. Each
 * tap's distance to its nearest grid beat says how far the file is off; the median of those is
 * the shift. Null with fewer than `min` taps.
 */
export function tapAlign(taps: number[], tl: Timeline, min = 8): TapResult | null {
  if (taps.length < min) return null;
  const errs = taps.map((t) => t - nearestBeat(tl, t));
  const e = median(errs);
  const gaps = taps.slice(1).map((t, i) => t - taps[i]!);
  const beat = median(gaps.filter((g) => g > 150 && g < 2000));
  return {
    shiftMs: -e,
    bpm: Number.isFinite(beat) ? 60_000 / beat : NaN,
    spreadMs: median(errs.map((x) => Math.abs(x - e))),
  };
}

/** The first clear hit after any quiet intro: the likely first beat (file ms). */
export function firstBeat(onsets: Onset[]): number | null {
  if (!onsets.length) return null;
  const strong = Math.max(...onsets.slice(0, 64).map((o) => o.strength));
  return onsets.find((o) => o.strength >= strong * 0.5)?.ms ?? null;
}

export interface TempoGuess {
  bpm: number;
  /** 0…1: share of onsets that another onset follows one beat later. */
  confidence: number;
}

/**
 * Tempo from onsets: the beat length (300–1000 ms, 60–200 BPM) at which the most onsets have
 * another onset one beat later. Only an estimate; it fails on rubato or very syncopated music.
 */
export function estimateTempo(onsets: Onset[], toleranceMs = 15): TempoGuess | null {
  const t = onsets.filter((o) => o.strength >= 0.3).map((o) => o.ms);
  if (t.length < 8) return null;
  let best = { lag: 0, score: 0 };
  for (let lag = 300; lag <= 1000; lag += 2) {
    let score = 0;
    let j = 0;
    for (let i = 0; i < t.length; i++) {
      const want = t[i]! + lag;
      while (j < t.length && t[j]! < want - toleranceMs) j++;
      if (j < t.length && Math.abs(t[j]! - want) <= toleranceMs) score++;
    }
    // A slower lag (2 beats) scores about as well; keep the first clearly best one.
    if (score > best.score * 1.05) best = { lag, score };
  }
  if (!best.lag) return null;
  // Refine: the median gap near the winning lag.
  const near: number[] = [];
  for (let i = 0; i < t.length; i++)
    for (let k = i + 1; k < t.length && t[k]! - t[i]! <= best.lag + toleranceMs; k++)
      if (Math.abs(t[k]! - t[i]! - best.lag) <= toleranceMs) near.push(t[k]! - t[i]!);
  const lag = median(near) || best.lag;
  return { bpm: 60_000 / lag, confidence: Math.min(1, best.score / (t.length - 1)) };
}

export interface GridError {
  /** Song ms of the file's first beat minus the nearest grid beat. */
  firstMs: number;
  /** The same for the file's last beat inside the song (needs its tempo). */
  lastMs: number | null;
  /** Song ms of that last beat. */
  lastAtMs: number | null;
}

/** How far the file's beats sit from the tab's grid at the start and the end of the song. */
export function gridError(c: Clip, tl: Timeline): GridError | null {
  if (c.firstBeatMs === undefined || !tl.bars.length) return null;
  const first = c.offsetMs + c.firstBeatMs;
  const firstMs = first - nearestBeat(tl, first);
  if (!c.fileBpm) return { firstMs, lastMs: null, lastAtMs: null };
  const period = 60_000 / c.fileBpm;
  const end = Math.min(tl.totalMs, c.offsetMs + c.durationMs - c.trimOutMs);
  const k = Math.floor((end - first) / period);
  if (k < 1) return { firstMs, lastMs: null, lastAtMs: null };
  const last = first + k * period;
  return { firstMs, lastMs: last - nearestBeat(tl, last), lastAtMs: last };
}

/** Mono mix of an AudioBuffer's slice [fromMs, toMs), for onset detection. */
export function monoSlice(
  buf: { sampleRate: number; numberOfChannels: number; length: number; getChannelData(c: number): Float32Array },
  fromMs: number,
  toMs: number,
): Float32Array {
  const a = Math.max(0, Math.floor((fromMs * buf.sampleRate) / 1000));
  const b = Math.min(buf.length, Math.ceil((toMs * buf.sampleRate) / 1000));
  const out = new Float32Array(Math.max(0, b - a));
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = a; i < b; i++) out[i - a]! += d[i]! / buf.numberOfChannels;
  }
  return out;
}
