/**
 * Monophonic pitch for the tuner in the browser build: a port of src-tauri/src/pitch.rs
 * (YIN, de Cheveigné & Kawahara 2002) on the newest ~80 ms of input. Same constants, so the
 * browser tuner reads like the desktop one.
 */

export interface Pitch {
  hz: number;
  /** 1 − YIN's normalized difference at the chosen period, 0..1. */
  clarity: number;
}

const MIN_HZ = 28;
const MAX_HZ = 1500;
const WORK_RATE = 24_000;
const WINDOW_S = 0.04;
const THRESHOLD = 0.15;
const NO_PITCH = 0.35;
const MIN_RMS = 0.003;

const decimation = (rate: number) => Math.max(1, Math.floor(rate / WORK_RATE));

/** Samples (at the input rate) the estimate needs. */
export function historyLen(rate: number): number {
  const step = decimation(rate);
  const r = rate / step;
  return (Math.floor(WINDOW_S * r) + Math.floor(r / MIN_HZ) + 2) * step;
}

/** Pitch of the newest samples in `x` (mono, at `rate`), or null for silence or no clear pitch. */
export function detectPitch(x: Float32Array, rate: number): Pitch | null {
  const step = decimation(rate);
  const r = rate / step;
  const n = Math.floor(x.length / step);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < step; k++) s += x[i * step + k]!;
    y[i] = s / step;
  }
  const w = Math.floor(WINDOW_S * r);
  let tauMax = Math.floor(r / MIN_HZ) + 1;
  const tauMin = Math.max(Math.floor(r / MAX_HZ), 2);
  if (n < w + tauMax + 1) return null;
  const off = n - (w + tauMax);
  tauMax -= 1;
  let sq = 0;
  for (let j = 0; j < w; j++) sq += y[off + j]! * y[off + j]!;
  if (Math.sqrt(sq / w) < MIN_RMS) return null;

  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let j = 0; j < w; j++) {
      const e = y[off + j]! - y[off + j + tau]!;
      s += e * e;
    }
    d[tau] = s;
  }
  const dn = new Float32Array(tauMax + 1).fill(1);
  let run = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    run += d[tau]!;
    dn[tau] = run > 0 ? (d[tau]! * tau) / run : 1;
  }

  let best = -1;
  for (let tau = tauMin; tau < tauMax; tau++) {
    if (dn[tau]! < THRESHOLD) {
      while (tau + 1 < tauMax && dn[tau + 1]! < dn[tau]!) tau++;
      best = tau;
      break;
    }
  }
  if (best < 0) {
    let t = -1;
    for (let tau = tauMin; tau < tauMax; tau++) if (t < 0 || dn[tau]! < dn[t]!) t = tau;
    if (t < 0 || dn[t]! > NO_PITCH) return null;
    best = t;
  }

  // Refine at the input rate: the raw difference around the coarse period, then a parabola.
  const fullStart = x.length - (w + tauMax) * step;
  const wf = w * step;
  const centre = best * step;
  const lo = Math.max(centre - step - 1, 1);
  const hi = Math.min(centre + step + 1, tauMax * step - 1);
  const ds: number[] = [];
  for (let t = lo; t <= hi + 1; t++) {
    let s = 0;
    for (let j = 0; j < wf; j++) {
      const e = x[fullStart + j]! - x[fullStart + j + t]!;
      s += e * e;
    }
    ds.push(s);
  }
  let k = 1;
  for (let i = 1; i < ds.length - 1; i++) if (ds[i]! < ds[k]!) k = i;
  const [a, b, c] = [ds[k - 1]!, ds[k]!, ds[k + 1]!];
  const den = a - 2 * b + c;
  const shift = Math.abs(den) > 1e-12 ? Math.max(-1, Math.min(1, (0.5 * (a - c)) / den)) : 0;
  const period = lo + k + shift;
  return { hz: rate / period, clarity: Math.max(0, Math.min(1, 1 - dn[best]!)) };
}
