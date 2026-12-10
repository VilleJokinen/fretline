/**
 * Note onsets in a mono recording (docs/17#automatic-timing-fix-for-takes, shared with
 * transcription phase A2 in docs/15). Pure DSP, no audio devices.
 *
 * Detection is log-magnitude spectral flux: a new note adds energy in bins that were quiet,
 * which also catches a note changing while the previous one still rings. Flux frames are
 * ~5 ms apart and 21 ms long, too coarse to time an attack, so each onset is then placed
 * on the signal's envelope: the first point where it rises past 30 % of the way from the
 * level before to the peak after. That is within a millisecond or two of the pick hitting
 * the string for a direct guitar signal.
 */

export interface Onset {
  /** Time from the first sample, ms. */
  ms: number;
  /** Flux peak over the take's typical strong flux, roughly 0…1+ (louder, sharper attacks are higher). */
  strength: number;
}

export interface OnsetOptions {
  /** Peaks below this share of the take's strong flux level are ignored (default 0.3). */
  threshold?: number;
  /** Two onsets closer than this are one (ms, default 40). A strummed chord is one onset. */
  minGapMs?: number;
}

/** Analysis runs at about this rate: plenty for pick attacks, half the work at 48 kHz. */
const ANALYSIS_RATE = 24_000;
/** Flux frame and hop, ms: ~21 ms frames, 4 per frame. Sizes in samples follow the rate. */
const FRAME_MS = 21.3;
/** Log compression of magnitudes: makes quiet notes after loud ones count. */
const GAMMA = 100;
/** Window around a flux peak for the local-mean threshold, ms either side. */
const MEAN_WINDOW_MS = 60;
/** Envelope resolution for placing the onset, ms. */
const ENV_MS = 0.5;
/** Share of the rise (from the level before to the peak after) that marks the onset. */
const RISE = 0.3;
/** Envelope hold: one period of the low E string (82 Hz) and a bit. */
const HOLD_MS = 14;
/** Frames quieter than this share of the take's peak are not searched for onsets (about −34 dB). */
const GATE = 0.02;
/** And never below this absolute level (about −46 dBFS): input noise. */
const FLOOR = 0.005;

/** In-place iterative radix-2 FFT. `re.length` must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Average adjacent samples down to about ANALYSIS_RATE (a crude low-pass is enough for flux). */
function decimate(samples: Float32Array, rate: number): { x: Float32Array; rate: number } {
  const f = Math.max(1, Math.floor(rate / ANALYSIS_RATE));
  if (f === 1) return { x: samples, rate };
  const n = Math.floor(samples.length / f);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < f; k++) s += samples[i * f + k]!;
    x[i] = s / f;
  }
  return { x, rate: rate / f };
}

/** Frame length (a power of two near FRAME_MS) and hop at `rate`. */
export function frameSize(rate: number): { frame: number; hop: number } {
  const frame = 2 ** Math.round(Math.log2((FRAME_MS / 1000) * rate));
  return { frame, hop: frame / 4 };
}

/** Spectral flux per hop; frame `f` covers samples [f·hop, f·hop + frame). */
export function spectralFlux(x: Float32Array, rate: number): Float32Array {
  const { frame: FRAME, hop: HOP } = frameSize(rate);
  const frames = x.length >= FRAME ? Math.floor((x.length - FRAME) / HOP) + 1 : 0;
  const flux = new Float32Array(frames);
  const win = new Float64Array(FRAME);
  for (let k = 0; k < FRAME; k++) win[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (FRAME - 1));
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  const bins = FRAME / 2;
  let prev = new Float64Array(bins);
  let cur = new Float64Array(bins);
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    for (let k = 0; k < FRAME; k++) {
      re[k] = x[o + k]! * win[k]!;
      im[k] = 0;
    }
    fft(re, im);
    let sum = 0;
    for (let k = 1; k <= bins; k++) {
      const m = Math.log1p(GAMMA * Math.hypot(re[k]!, im[k]!));
      cur[k - 1] = m;
      const d = m - prev[k - 1]!;
      if (d > 0 && f > 0) sum += d;
    }
    flux[f] = sum;
    [prev, cur] = [cur, prev];
  }
  return flux;
}

function quantile(values: ArrayLike<number>, q: number): number {
  const a = Float32Array.from(values).sort();
  return a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))]! : 0;
}

/**
 * Envelopes per ENV_MS block: `amp` is max |x|; `attack` is max |x[i] − x[i−1]|, a high-pass
 * that lifts the pick's attack over notes still ringing. Both are held over the last HOLD_MS so
 * a low string's waveform doesn't make them ripple; holding only back keeps a rise where it is.
 */
function envelopes(x: Float32Array, rate: number): { amp: Float32Array; attack: Float32Array; blockMs: number } {
  const block = Math.max(1, Math.round((ENV_MS / 1000) * rate));
  const nb = Math.ceil(x.length / block);
  const amp = new Float32Array(nb);
  const att = new Float32Array(nb);
  for (let i = 0; i < x.length; i++) {
    const b = (i / block) | 0;
    const a = Math.abs(x[i]!);
    if (a > amp[b]!) amp[b] = a;
    const d = i ? Math.abs(x[i]! - x[i - 1]!) : 0;
    if (d > att[b]!) att[b] = d;
  }
  const hold = Math.max(1, Math.round(HOLD_MS / ENV_MS));
  const held = (raw: Float32Array) => {
    const out = new Float32Array(raw.length);
    for (let b = 0; b < raw.length; b++) {
      let m = 0;
      for (let k = Math.max(0, b - hold + 1); k <= b; k++) if (raw[k]! > m) m = raw[k]!;
      out[b] = m;
    }
    return out;
  };
  return { amp: held(amp), attack: held(att), blockMs: (block / rate) * 1000 };
}

/**
 * Place an onset found by flux near `approxMs` on the envelope. Returns null when the envelope
 * shows no clear rise there (a legato note change): the flux time is used then.
 */
function refine(env: Float32Array, blockMs: number, approxMs: number, frameMs: number): number | null {
  const at = (ms: number) => Math.max(0, Math.min(env.length - 1, Math.round(ms / blockMs)));
  // The attack sits somewhere inside the frame that first saw it.
  const lo = at(approxMs - frameMs);
  const hi = at(approxMs + frameMs / 2);
  let peakI = lo;
  for (let i = lo; i <= hi; i++) if (env[i]! > env[peakI]!) peakI = i;
  // Level before: the envelope just ahead of the frame (a ringing note's decay, or silence).
  const before = at(approxMs - 1.5 * frameMs - 5);
  let pre = Infinity;
  for (let i = before; i < Math.min(peakI, before + Math.round(5 / blockMs)); i++) pre = Math.min(pre, env[i]!);
  if (!Number.isFinite(pre)) pre = 0;
  const peak = env[peakI]!;
  if (peak < pre * 1.25 + 1e-4) return null;
  const level = pre + RISE * (peak - pre);
  let i = peakI;
  while (i > before && env[i - 1]! >= level) i--;
  return i * blockMs;
}

/** Note onsets in `samples` (mono, any rate), in time order. */
export function detectOnsets(samples: Float32Array, rate: number, opts: OnsetOptions = {}): Onset[] {
  const threshold = opts.threshold ?? 0.3;
  const minGapMs = opts.minGapMs ?? 40;
  const { x, rate: r } = decimate(samples, rate);
  const flux = spectralFlux(x, r);
  if (!flux.length) return [];
  const { frame, hop } = frameSize(r);
  const hopMs = (hop / r) * 1000;
  const frameMs = (frame / r) * 1000;
  // Scale: the flux of a typical strong attack. Silence and sustain sit far below it.
  const nonzero = Array.from(flux).filter((v) => v > 0);
  const scale = quantile(nonzero, 0.99) || 1;
  const w = Math.max(1, Math.round(MEAN_WINDOW_MS / hopMs));
  const { amp, attack: env, blockMs } = envelopes(x, r);
  let top = 0;
  for (let i = 0; i < amp.length; i++) if (amp[i]! > top) top = amp[i]!;
  const gate = Math.max(FLOOR, GATE * top);
  const loudAround = (ms: number) => {
    const a = Math.max(0, Math.floor((ms - frameMs) / blockMs));
    const b = Math.min(env.length - 1, Math.ceil((ms + frameMs) / blockMs));
    for (let i = a; i <= b; i++) if (amp[i]! >= gate) return true;
    return false;
  };

  const out: Onset[] = [];
  let lastMs = -Infinity;
  for (let f = 1; f < flux.length - 1; f++) {
    const v = flux[f]!;
    if (v < threshold * scale) continue;
    let isMax = true;
    let sum = 0;
    let cnt = 0;
    for (let k = Math.max(0, f - w); k <= Math.min(flux.length - 1, f + w); k++) {
      sum += flux[k]!;
      cnt++;
      if (Math.abs(k - f) <= 2 && (flux[k]! > v || (flux[k] === v && k < f))) isMax = false;
    }
    if (!isMax || v < sum / cnt + 0.5 * threshold * scale) continue;
    // The frame end is where the attack entered it at the latest.
    const approx = f * hopMs + frameMs;
    if (!loudAround(approx)) continue;
    const ms = refine(env, blockMs, approx, frameMs) ?? approx - frameMs / 2;
    const strength = v / scale;
    if (ms - lastMs < minGapMs) {
      // Keep the stronger of two onsets that are too close.
      if (out.length && strength > out[out.length - 1]!.strength) out[out.length - 1] = { ms, strength };
      continue;
    }
    out.push({ ms, strength });
    lastMs = ms;
  }
  return out;
}
