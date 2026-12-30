/**
 * Timing for recorded takes (docs/16#timing-model). Everything is mapped to
 * the UI's `performance.now()` ("host ms"):
 *
 * - recorder clock → host: `clockOffset` from round trips to `audio_clock_now`;
 * - captured frame → recorder clock: `frameClock`, a line fit over per-buffer stamps;
 * - song time → AudioContext time: `AnchorEstimator`, the median over a run's position events;
 * - AudioContext time → heard host time: `outputMap`, from `getOutputTimestamp()`.
 *
 * Take playback uses the same AnchorEstimator, so any constant bias in the
 * reported positions cancels; what is left is input latency, which the per-take
 * offset absorbs.
 */

export function median(xs: readonly number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Least-squares line y = intercept + slope·x. */
export function fitLine(points: readonly (readonly [number, number])[]): { slope: number; intercept: number } {
  const n = points.length;
  if (n === 0) return { slope: 0, intercept: NaN };
  if (n === 1) return { slope: 0, intercept: points[0]![1] };
  let sx = 0;
  let sy = 0;
  for (const [x, y] of points) {
    sx += x;
    sy += y;
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let sxy = 0;
  for (const [x, y] of points) {
    sxx += (x - mx) * (x - mx);
    sxy += (x - mx) * (y - my);
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

export interface FrameClock {
  /** Recorder-clock ms at which frame 0 was captured. */
  t0Ms: number;
  /** Frames per second measured against the recorder clock. */
  rate: number;
  /** Stamps used / dropped as outliers. */
  used: number;
  dropped: number;
}

/**
 * When each captured frame was captured. `stamps` are `[frame, recorder ms]`, one per input
 * buffer; callback scheduling jitter is averaged out by a line fit, and stamps more than
 * 2 ms off the first fit (a late callback) are dropped before fitting again. A fitted rate
 * more than 1 % away from the nominal one means the stamps are unusable and the nominal
 * rate is kept.
 */
export function frameClock(stamps: readonly (readonly [number, number])[], nominalRate: number, fallbackT0Ms: number): FrameClock {
  const msPerFrame = 1000 / nominalRate;
  if (stamps.length < 2) {
    const s = stamps[0];
    return { t0Ms: s ? s[1] - s[0] * msPerFrame : fallbackT0Ms, rate: nominalRate, used: stamps.length, dropped: 0 };
  }
  let fit = fitLine(stamps);
  let kept = stamps.filter(([x, y]) => Math.abs(y - (fit.intercept + fit.slope * x)) <= 2);
  if (kept.length >= 2 && kept.length < stamps.length) fit = fitLine(kept);
  else kept = [...stamps];
  const rate = fit.slope > 0 ? 1000 / fit.slope : nominalRate;
  if (Math.abs(rate / nominalRate - 1) > 0.01) {
    // Keep the nominal rate; anchor on the median intercept.
    const t0 = median(kept.map(([x, y]) => y - x * msPerFrame));
    return { t0Ms: t0, rate: nominalRate, used: kept.length, dropped: stamps.length - kept.length };
  }
  return { t0Ms: fit.intercept, rate, used: kept.length, dropped: stamps.length - kept.length };
}

export interface ClockSample {
  /** performance.now() before the call. */
  before: number;
  /** performance.now() after it returned. */
  after: number;
  /** Recorder clock ms the call returned. */
  remote: number;
}

/** host ms − recorder ms, from the round trip with the shortest duration. */
export function clockOffset(samples: readonly ClockSample[]): { offset: number; rttMs: number } {
  if (!samples.length) throw new Error('no clock samples');
  let best = samples[0]!;
  for (const s of samples) if (s.after - s.before < best.after - best.before) best = s;
  return { offset: (best.before + best.after) / 2 - best.remote, rttMs: best.after - best.before };
}

/** First index in sorted `xs` whose value is ≥ `x`. */
function lowerBound(xs: number[], x: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The run's song-time → context-time anchor: `ctxMs ≈ anchor + songMs / speed`. Feed it the
 * position events of one continuous run (no seeks, no count-in); the median is robust to
 * the jitter of individual events.
 */
export class AnchorEstimator {
  /** In arrival order, for dropping the oldest. */
  private readonly diffs: number[] = [];
  /** The same values kept sorted as they arrive: position events come every few ms while playing, and
   * sorting a copy for each median (the anchor is read on every event) cost a noticeable share of the
   * main thread on long runs. */
  private readonly sorted: number[] = [];
  /** How many there have been, also those that are dropped again. */
  seen = 0;
  constructor(readonly speed = 1) {}

  add(songMs: number, ctxMs: number): void {
    this.seen++;
    const d = ctxMs - songMs / this.speed;
    this.diffs.push(d);
    this.sorted.splice(lowerBound(this.sorted, d), 0, d);
    // Bounded memory on long runs: keep the most recent 4000 (about 40 s of events).
    if (this.diffs.length > 4000) this.sorted.splice(lowerBound(this.sorted, this.diffs.shift()!), 1);
  }

  get count(): number {
    return this.diffs.length;
  }

  /** NaN until the first sample. */
  get anchor(): number {
    const s = this.sorted;
    if (!s.length) return NaN;
    const m = s.length >> 1;
    return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
  }

  ctxMsAt(songMs: number): number {
    return this.anchor + songMs / this.speed;
  }

  songMsAt(ctxMs: number): number {
    return (ctxMs - this.anchor) * this.speed;
  }
}

/**
 * host ms at which audio rendered at a context time is heard, as `host = ctxMs + outputMap`.
 * From `getOutputTimestamp()` samples (`performanceTime − contextTime·1000`) when the browser
 * fills them in, else from performance.now() at the event plus the reported output latency.
 */
export function outputMap(samples: readonly { contextTime: number; performanceTime: number }[], fallback: number): number {
  const ok = samples.filter((s) => s.contextTime > 0 && s.performanceTime > 0).map((s) => s.performanceTime - s.contextTime * 1000);
  return ok.length ? median(ok) : fallback;
}

export interface RunMapping {
  /** host ms − recorder ms. */
  clockOffset: number;
  /** ctxMs − songMs at 100 % speed (AnchorEstimator.anchor). */
  ctxAnchor: number;
  /** host ms − ctx ms for what is heard (outputMap). */
  outputMap: number;
}

/** Song time (ms) heard when a frame was captured at `recorderMs`. */
export function songMsAtRecorderMs(recorderMs: number, m: RunMapping): number {
  const host = recorderMs + m.clockOffset;
  const ctxMs = host - m.outputMap;
  return ctxMs - m.ctxAnchor;
}
