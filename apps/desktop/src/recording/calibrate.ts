/**
 * Automatic input-latency calibration (docs/17#automatic-latency-calibration).
 *
 * A short click train plays through the player's AudioContext while the input records; the
 * clicks come back through the output → input path (loopback cable, or headphones next to
 * the pickup). Where each click shows up in the recording, against when it was scheduled to
 * be heard, is the latency a real take also has to absorb, so `-median` of it is the
 * starting offset for takes on that input. Pure: timing and DSP only, no audio devices.
 */
import { placeRecording, type RawRecording } from './place.ts';
import { TAKE_RATE } from './takes.ts';
import { median, type RunMapping } from './timing.ts';

/**
 * Gaps between the clicks. Uneven on purpose: with a steady 500 ms beat, a latency near a whole
 * beat would find the previous click and look right. Uneven gaps make a wrong match disagree
 * from click to click, so it is dropped as an outlier instead.
 */
export const CLICK_GAPS_MS = [470, 530, 490, 560, 450, 520, 480, 540, 500] as const;
export const CLICK_COUNT = CLICK_GAPS_MS.length + 1;
/** Length of the click train from the first click to the last. */
export const CLICK_SPAN_MS = CLICK_GAPS_MS.reduce((a, b) => a + b, 0);
/** Silence before the first click, for the stream to settle. */
export const CLICK_LEAD_MS = 600;
/** Silence after the last click, for it to reach the input. */
export const CLICK_TAIL_MS = 700;
export const CLICK_FREQ = 1000;
export const CLICK_MS = 5;
/**
 * Latencies searched around each click: −20 … +400 ms. Up to 400 covers Bluetooth and badly
 * reported output paths; the shortest gap (450 ms) keeps the next click out of the window.
 */
export const SEARCH_MS: [number, number] = [-20, 400];
/** A click counts when its correlation peak is this many times the typical level in its window. */
const MIN_PROMINENCE = 6;
/** Clicks further than this from the median latency are dropped as outliers. */
const OUTLIER_MS = 5;
/** Fewest clicks that must be found for a result. */
export const MIN_CLICKS = 5;
/** Spread above this is reported as unreliable (acoustic paths, noise). */
export const SPREAD_WARN_MS = 2;
/** A calibrated offset this far from an existing one asks before replacing it. */
export const REPLACE_ASK_MS = 3;

/** One click as a windowed sine burst: `{i, q}` are the in-phase and quadrature templates. */
export function clickTemplate(rate: number): { i: Float32Array; q: Float32Array } {
  const n = Math.round((CLICK_MS / 1000) * rate);
  const i = new Float32Array(n);
  const q = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (n - 1));
    const ph = (2 * Math.PI * CLICK_FREQ * k) / rate;
    i[k] = w * Math.sin(ph);
    q[k] = w * Math.cos(ph);
  }
  return { i, q };
}

/** The click as audio samples to play, at `rate`. */
export function clickSamples(rate: number, gain = 0.7): Float32Array {
  const out = clickTemplate(rate).i.slice();
  for (let k = 0; k < out.length; k++) out[k]! *= gain;
  return out;
}

/** Scheduled click times relative to the first one: 0, 470, 1000 … ms. */
export function clickOffsetsMs(): number[] {
  const out = [0];
  for (const g of CLICK_GAPS_MS) out.push(out[out.length - 1]! + g);
  return out;
}

export interface ClickHit {
  /** Time of the click in the input, ms on the same clock as `expectedMs`. */
  atMs: number;
  /** Latency: where it was heard minus when it was scheduled (ms). */
  latencyMs: number;
  /** Peak over typical level. */
  prominence: number;
}

/**
 * Find a click near `expectedMs` (song-clock ms of the take's samples, `startMs` being the first
 * sample's time) by correlating with the template's in-phase and quadrature parts, so the result
 * doesn't depend on where in the 1 kHz cycle the click lands.
 */
export function findClick(samples: Float32Array, rate: number, startMs: number, expectedMs: number): ClickHit | null {
  const { i: ti, q: tq } = clickTemplate(rate);
  const n = ti.length;
  const perMs = rate / 1000;
  const lo = Math.round((expectedMs + SEARCH_MS[0] - startMs) * perMs);
  const hi = Math.round((expectedMs + SEARCH_MS[1] - startMs) * perMs);
  if (hi + n > samples.length || lo < 0) return null;
  const mags = new Float32Array(hi - lo + 1);
  for (let lag = lo; lag <= hi; lag++) {
    let ci = 0;
    let cq = 0;
    for (let k = 0; k < n; k++) {
      const s = samples[lag + k]!;
      ci += s * ti[k]!;
      cq += s * tq[k]!;
    }
    mags[lag - lo] = Math.hypot(ci, cq);
  }
  let best = 0;
  for (let k = 1; k < mags.length; k++) if (mags[k]! > mags[best]!) best = k;
  const typical = median(Array.from(mags)) + 1e-9;
  const prominence = mags[best]! / typical;
  if (prominence < MIN_PROMINENCE || mags[best]! < 1e-4) return null;
  // Parabolic refinement to a fraction of a sample.
  let frac = 0;
  if (best > 0 && best < mags.length - 1) {
    const a = mags[best - 1]!;
    const b = mags[best]!;
    const c = mags[best + 1]!;
    const d = a - 2 * b + c;
    if (d < 0) frac = (0.5 * (a - c)) / d;
  }
  // The template's centre is the click's centre; the scheduled time is its start.
  const startOfClick = lo + best + frac;
  const atMs = startMs + startOfClick / perMs;
  return { atMs, latencyMs: atMs - expectedMs, prominence };
}

export interface CalibrationResult {
  /** Offset to start takes with (ms, negative = the take plays earlier). */
  offsetMs: number;
  /** Latency of the input path (ms), `-offsetMs`. */
  latencyMs: number;
  /** Standard deviation of the kept clicks' latencies (ms). */
  spreadMs: number;
  used: number;
  total: number;
  /** The spread is large enough that the number is doubtful. */
  noisy: boolean;
}

/** Median and spread of the click latencies; outliers dropped; null if too few clicks were found. */
export function summarize(hits: readonly (ClickHit | null)[]): CalibrationResult | null {
  const found = hits.filter((h): h is ClickHit => !!h);
  if (found.length < MIN_CLICKS) return null;
  const med = median(found.map((h) => h.latencyMs));
  const kept = found.filter((h) => Math.abs(h.latencyMs - med) <= OUTLIER_MS);
  if (kept.length < MIN_CLICKS) return null;
  const lat = median(kept.map((h) => h.latencyMs));
  const mean = kept.reduce((a, h) => a + h.latencyMs, 0) / kept.length;
  const spread = Math.sqrt(kept.reduce((a, h) => a + (h.latencyMs - mean) ** 2, 0) / kept.length);
  const latencyMs = Math.round(lat * 10) / 10;
  return {
    offsetMs: -latencyMs || 0,
    latencyMs,
    spreadMs: Math.round(spread * 100) / 100,
    used: kept.length,
    total: hits.length,
    noisy: spread > SPREAD_WARN_MS,
  };
}

export interface CalibrationRun {
  result: CalibrationResult | null;
  /** Clicks found at all (before outliers are dropped). */
  found: number;
  total: number;
}

/**
 * Analyse a recording made while the clicks played. `mapping.ctxAnchor` is 0: the clock the
 * recording is placed on is the AudioContext's heard time, so `scheduledHeardMs` are the
 * clicks' context times in ms.
 */
export function analyzeCalibration(raw: RawRecording, mapping: RunMapping, scheduledHeardMs: readonly number[]): CalibrationRun {
  const placed = placeRecording(raw, { ...mapping, ctxAnchor: 0 }, -Infinity);
  const hits = scheduledHeardMs.map((t) => findClick(placed.samples, TAKE_RATE, placed.startMs, t));
  return { result: summarize(hits), found: hits.filter(Boolean).length, total: hits.length };
}

/** Why a calibration found no answer, and what to try. `silent`: the input's peak was near zero. */
export function calibrationProblem(run: CalibrationRun, silent: boolean): string {
  if (silent)
    return 'The input heard nothing. Check the input and channel (Test your input helps), and that Windows lets desktop apps use the microphone.';
  if (run.found === 0)
    return 'No clicks reached the input. Connect the interface’s output to its input with a cable (or hold the headphones against the pickup with the guitar’s volume up), turn the output up, and try again.';
  if (run.found < MIN_CLICKS)
    return `Only ${run.found} of ${run.total} clicks were heard clearly. Turn the output up or use a cable instead of headphones, keep quiet while it runs, and try again.`;
  return `The clicks came back at different delays each time (${run.found} found), so there is no single answer. Use a cable from the output to the input, mute the strings, and try again.`;
}

/** Whether a new calibration should ask before replacing the stored offset. */
export function needsConfirm(existing: number | undefined, result: CalibrationResult): boolean {
  return existing !== undefined && Math.abs(existing - result.offsetMs) > REPLACE_ASK_MS;
}
