/**
 * Geometry of the Backing tracks timeline (docs/26, B3): song ms ↔ pixels, the beat grid,
 * and which part of a waveform's peaks falls in a pixel column. Pure, for tests.
 */
import { TICKS_PER_QUARTER, tickToMs, type Timeline } from '../player/timeline.ts';
import type { Peaks } from './backend.ts';

/** Song time drawn before bar 1, so clips that start early can be seen and dragged. */
export const LEAD_MS = 2000;
export const ZOOM_RANGE = [0.005, 2] as const; // px per ms: 5 px/s … 2000 px/s

export interface Scale {
  /** Pixels per ms. */
  pxPerMs: number;
}

export const msToX = (s: Scale, ms: number): number => (ms + LEAD_MS) * s.pxPerMs;
export const xToMs = (s: Scale, x: number): number => x / s.pxPerMs - LEAD_MS;

/** Zoom at which song time `fromMs` (bar 1, or a clip that starts before it) to `toMs` fills `width` px. */
export function fitZoom(fromMs: number, toMs: number, width: number): number {
  const z = Math.max(1, width) / Math.max(1000, toMs - fromMs);
  return Math.min(ZOOM_RANGE[1], Math.max(ZOOM_RANGE[0], z));
}

/** From here every bar has its number and the lanes have bar lines: closer together they would only be noise. */
export const BAR_PX = 56;

/**
 * The bars that have their number in the ruler: the first one of each part, and every bar when they are at least BAR_PX
 * wide. A song without parts has every fourth, as on the map, or fewer. None closer than `minPx` to the one before it.
 */
export function numberedBars(tl: Timeline, s: Scale, minPx = 24): { bar: number; ms: number }[] {
  const barPx = (tl.totalMs / Math.max(1, tl.bars.length)) * s.pxPerMs;
  const starts = new Set([0, ...tl.sections.map((x) => x.firstBar)]);
  let step = 4;
  while (step * barPx < 40 && step < tl.bars.length) step *= 2;
  const out: { bar: number; ms: number }[] = [];
  let last = -Infinity;
  for (const b of tl.bars) {
    if (barPx < BAR_PX && !(tl.sections.length ? starts.has(b.index) : b.index % step === 0)) continue;
    const x = b.startMs * s.pxPerMs;
    if (x - last < minPx) continue;
    last = x;
    out.push({ bar: b.index, ms: b.startMs });
  }
  return out;
}

export interface GridLine {
  ms: number;
  /** Bar start (strong line) or beat. */
  bar: boolean;
  /** Played bar index for bar lines. */
  barIndex?: number;
}

/**
 * Bar and beat lines between `fromMs` and `toMs`. Beats are left out when they would be
 * closer than `minBeatPx` (zoomed out), bars when closer than `minBarPx`.
 */
export function gridLines(tl: Timeline, s: Scale, fromMs: number, toMs: number, minBeatPx = 6, minBarPx = 3): GridLine[] {
  const out: GridLine[] = [];
  for (const bar of tl.bars) {
    if (bar.endMs < fromMs) continue;
    if (bar.startMs > toMs) break;
    const barPx = (bar.endMs - bar.startMs) * s.pxPerMs;
    if (barPx < minBarPx && bar.index % 4) continue;
    out.push({ ms: bar.startMs, bar: true, barIndex: bar.index });
    const [num, den] = bar.timeSignature;
    const beatTicks = (TICKS_PER_QUARTER * 4) / den;
    if (barPx / num < minBeatPx) continue;
    for (let b = 1; b < num; b++) {
      const ms = tickToMs(tl, bar.startTick + b * beatTicks);
      if (ms >= fromMs && ms <= toMs) out.push({ ms, bar: false });
    }
  }
  return out;
}

/** The beat (or bar start) nearest to `ms`, for snapping and Mark beat. */
export function nearestBeat(tl: Timeline, ms: number, step: 'beat' | 'half' | 'bar' = 'beat'): number {
  let best = 0;
  let bestD = Infinity;
  const consider = (t: number) => {
    const d = Math.abs(t - ms);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  };
  if (!tl.bars.length) return ms;
  for (const bar of tl.bars) {
    if (bar.endMs < ms - 5000) continue;
    if (bar.startMs > ms + 5000) break;
    consider(bar.startMs);
    if (step === 'bar') continue;
    const [num, den] = bar.timeSignature;
    const beatTicks = (TICKS_PER_QUARTER * 4) / den;
    const n = step === 'half' ? num * 2 : num;
    const stepTicks = step === 'half' ? beatTicks / 2 : beatTicks;
    for (let b = 1; b < n; b++) consider(tickToMs(tl, bar.startTick + b * stepTicks));
  }
  const last = tl.bars.at(-1)!;
  consider(last.endMs);
  // Before bar 1 the grid continues at the first bar's tempo.
  const first = tl.bars[0]!;
  if (ms < first.startMs) {
    const beatMs = 60_000 / first.tempo / (step === 'half' ? 2 : 1);
    const k = Math.round((ms - first.startMs) / (step === 'bar' ? beatMs * first.timeSignature[0] : beatMs));
    consider(first.startMs + k * (step === 'bar' ? beatMs * first.timeSignature[0] : beatMs));
  }
  return best;
}

/**
 * Min and max (−1 … 1) of the peaks covering file time [fromMs, toMs), or null when that is
 * outside the file. Used per pixel column when drawing a waveform.
 */
export function peakRange(p: Peaks, sampleRate: number, fromMs: number, toMs: number): [number, number] | null {
  const count = p.data.length / 2;
  const perMs = sampleRate / 1000 / p.framesPerPeak;
  let a = Math.floor(fromMs * perMs);
  let b = Math.ceil(toMs * perMs);
  if (b <= 0 || a >= count) return null;
  a = Math.max(0, a);
  b = Math.min(count, Math.max(b, a + 1));
  let lo = 127;
  let hi = -127;
  for (let i = a; i < b; i++) {
    const l = p.data[i * 2]!;
    const h = p.data[i * 2 + 1]!;
    if (l < lo) lo = l;
    if (h > hi) hi = h;
  }
  return [lo / 127, hi / 127];
}
