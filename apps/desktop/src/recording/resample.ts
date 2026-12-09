/**
 * Band-limited resampling for takes recorded at a rate other than 48 kHz (docs/16).
 * Windowed sinc (Blackman), with the kernel tabulated per 1/PHASES of a sample and
 * linearly interpolated, so any ratio works, including a measured rate such as
 * 44 100.4 Hz. When downsampling, the cutoff follows the lower rate.
 */

/** Kernel half-width in input samples (at the full-band cutoff). */
const HALF = 24;
const PHASES = 512;

let table: Float32Array | null = null;
/** sinc(x)·blackman(x/HALF) for x = 0 … HALF in steps of 1/PHASES. */
function kernel(): Float32Array {
  if (table) return table;
  const n = HALF * PHASES + 2;
  table = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = i / PHASES;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const w = x >= HALF ? 0 : 0.42 + 0.5 * Math.cos((Math.PI * x) / HALF) + 0.08 * Math.cos((2 * Math.PI * x) / HALF);
    table[i] = sinc * w;
  }
  return table;
}

/**
 * Resample `input` from `fromRate` to `toRate`. Output length is
 * round(input.length · toRate / fromRate); output sample k is the input at time k / toRate.
 */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (!(fromRate > 0) || !(toRate > 0)) throw new Error('bad sample rate');
  if (Math.abs(fromRate - toRate) < 1e-9) return input.slice();
  const k = kernel();
  const ratio = fromRate / toRate; // input samples per output sample
  const scale = Math.min(1, 1 / ratio); // cutoff relative to the input Nyquist
  const reach = Math.ceil(HALF / scale);
  const outLen = Math.round((input.length * toRate) / fromRate);
  const out = new Float32Array(outLen);
  const n = input.length;
  for (let j = 0; j < outLen; j++) {
    const t = j * ratio;
    const center = Math.floor(t);
    let acc = 0;
    const lo = Math.max(0, center - reach + 1);
    const hi = Math.min(n - 1, center + reach);
    for (let i = lo; i <= hi; i++) {
      const pos = Math.abs(t - i) * scale * PHASES;
      const idx = pos | 0;
      if (idx >= HALF * PHASES) continue;
      const frac = pos - idx;
      acc += input[i]! * (k[idx]! + (k[idx + 1]! - k[idx]!) * frac);
    }
    out[j] = acc * scale;
  }
  return out;
}
