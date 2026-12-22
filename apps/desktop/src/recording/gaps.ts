/**
 * Dropouts in a recording (docs/16#dropouts). When the recorder loses audio (the drain thread
 * fell behind, or the driver reported a discontinuity), the samples close up but time went on:
 * the buffer stamps jump. Everything after the jump would play early by the gap. Putting the
 * missing time back as silence keeps the rest of the take in time.
 */

/** A jump smaller than this is callback jitter, not lost audio. */
const MIN_GAP_MS = 3;
/** Stamps on each side whose median must differ by the gap: a late callback is not a gap. */
const WINDOW = 6;
/** Longer than this is not a dropout but a stopped device; leave it alone. */
const MAX_GAP_MS = 5000;

export interface Gap {
  /** Sample index (in the original samples) where silence goes in. */
  at: number;
  /** Samples of silence. */
  frames: number;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Find the dropouts: points where the stamps' time runs ahead of their frames and stays ahead. */
export function findGaps(stamps: readonly (readonly [number, number])[], sampleRate: number): Gap[] {
  const n = stamps.length;
  if (n < 2 * WINDOW || sampleRate <= 0) return [];
  const msPerFrame = 1000 / sampleRate;
  // Residual: capture time minus where the frame count says it should be.
  const r = stamps.map(([f, t]) => t - f * msPerFrame);
  const gaps: Gap[] = [];
  for (let k = WINDOW; k <= n - WINDOW; k++) {
    const jump = r[k]! - r[k - 1]!;
    if (jump < MIN_GAP_MS) continue;
    const before = median(r.slice(k - WINDOW, k));
    const after = median(r.slice(k, k + WINDOW));
    const step = after - before;
    if (step < MIN_GAP_MS || step > MAX_GAP_MS) continue;
    gaps.push({ at: stamps[k]![0], frames: Math.round(step / msPerFrame) });
    // Later residuals carry this gap; take it out so only a further jump counts.
    for (let j = k; j < n; j++) r[j] = r[j]! - step;
  }
  return gaps;
}

/** The samples with silence where audio was lost, and the stamps moved to match. */
export function fillGaps(
  samples: Float32Array,
  stamps: readonly (readonly [number, number])[],
  gaps: readonly Gap[],
): { samples: Float32Array; stamps: [number, number][] } {
  if (!gaps.length) return { samples, stamps: stamps.map(([f, t]) => [f, t]) };
  const total = gaps.reduce((s, g) => s + g.frames, 0);
  const out = new Float32Array(samples.length + total);
  let src = 0;
  let dst = 0;
  for (const g of gaps) {
    const at = Math.min(Math.max(g.at, src), samples.length);
    out.set(samples.subarray(src, at), dst);
    dst += at - src + g.frames;
    src = at;
  }
  out.set(samples.subarray(src), dst);
  const moved = stamps.map(([f, t]): [number, number] => {
    let add = 0;
    for (const g of gaps) if (f >= g.at) add += g.frames;
    return [f + add, t];
  });
  return { samples: out, stamps: moved };
}
