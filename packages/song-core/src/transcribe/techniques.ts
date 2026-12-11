/**
 * Bends and vibrato from a note's pitch contour (docs/19, stage 6). A narrow YIN pitch track
 * follows each single note from its attack to the next note; a sustained rise of ¾ semitone or
 * more is a bend (rounded to a half, whole, 1½ or 2 steps, with or without its release), and a
 * steady 3.5–9 Hz wobble is vibrato. Chords are skipped: one pitch track can't follow them.
 */

import type { BendPreset } from '../constants.ts';
import type { Bend } from '../schema.ts';

export interface PitchFrame {
  ms: number;
  /** Cents from the note's nominal pitch, or null where no clear pitch was found. */
  cents: number | null;
}

export interface NoteTechniques {
  bend?: {
    /** Highest point, cents above the note's start. */
    cents: number;
    preset: BendPreset;
    release: boolean;
    /** Where the bend starts rising, peaks and (with a release) is back down, ms. */
    startMs: number;
    peakMs: number;
    endMs: number;
  };
  vibrato?: boolean;
}

const A4 = 440;
const hz = (midi: number) => A4 * 2 ** ((midi - 69) / 12);

/** Analysis window and hop of the pitch track, ms. */
const TRACK_HOP_MS = 10;
/** Lowest clarity (1 − normalized difference) a frame needs to count. */
const MIN_CLARITY = 0.6;
/** Pitch range followed around the note: a little below (out of tune), up to a 2-step bend. */
const BELOW_CENTS = 150;
const ABOVE_CENTS = 450;

/**
 * Pitch of `samples` from `fromMs` to `toMs`, every 10 ms, searched only near `midi`: a YIN
 * difference function over the periods of that range, normalized by the two windows' energy,
 * with parabolic interpolation. Cheap because the range is narrow.
 */
export function pitchTrack(input: Float32Array, rate0: number, midi: number, fromMs: number, toMs: number): PitchFrame[] {
  // Work at a rate where the note's period is about 40 samples: plenty for cents after
  // interpolation, and far cheaper for low notes. Box-filter the stretch needed, then decimate.
  const step = Math.max(1, Math.floor(rate0 / hz(midi) / 40));
  const rate = rate0 / step;
  const tauMin = Math.max(2, Math.floor(rate / (hz(midi) * 2 ** (ABOVE_CENTS / 1200))));
  const tauMax = Math.ceil(rate / (hz(midi) * 2 ** (-BELOW_CENTS / 1200)));
  const w = Math.max(2 * tauMax, Math.round(0.01 * rate));
  const first = Math.max(0, Math.floor((fromMs / 1000) * rate0));
  const n = Math.max(0, Math.min(Math.floor((input.length - first) / step), Math.ceil(((toMs - fromMs) / 1000) * rate) + w + tauMax + 2));
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < step; k++) s += input[first + i * step + k]!;
    samples[i] = s / step;
  }
  const out: PitchFrame[] = [];
  const d = new Float32Array(tauMax + 2);
  for (let ms = fromMs; ms <= toMs; ms += TRACK_HOP_MS) {
    const off = Math.round(((ms - fromMs) / 1000) * rate);
    if (off + w + tauMax + 1 >= samples.length) break;
    let e0 = 0;
    for (let j = 0; j < w; j++) e0 += samples[off + j]! ** 2;
    if (e0 < 1e-7 * w) {
      out.push({ ms, cents: null });
      continue;
    }
    let best = -1;
    let bestR = Infinity;
    for (let tau = tauMin - 1; tau <= tauMax + 1; tau++) {
      let s = 0;
      let et = 0;
      for (let j = 0; j < w; j++) {
        const a = samples[off + j]!;
        const b = samples[off + j + tau]!;
        s += (a - b) * (a - b);
        et += b * b;
      }
      d[tau] = s / (e0 + et);
      if (tau >= tauMin && tau <= tauMax && d[tau]! < bestR) {
        bestR = d[tau]!;
        best = tau;
      }
    }
    if (best < 0 || 1 - bestR < MIN_CLARITY) {
      out.push({ ms, cents: null });
      continue;
    }
    const a = d[best - 1]!;
    const b = d[best]!;
    const c = d[best + 1]!;
    const den = a - 2 * b + c;
    const t = best + (den > 0 ? (0.5 * (a - c)) / den : 0);
    out.push({ ms, cents: 1200 * Math.log2(rate / t / hz(midi)) });
  }
  return out;
}

/** Smallest rise that is a bend, cents. */
const BEND_MIN = 75;
/** Bend sizes, cents → preset. Quarter-tone bends are left out: too close to tuning drift. */
const BEND_SIZES: [number, BendPreset][] = [
  [100, 'half'],
  [200, 'full'],
  [300, '1.5'],
  [400, '2'],
];
/** Largest pitch step between two frames of a bend's rise, cents (a fast full bend moves ~30). */
const MAX_STEP = 70;
/** Frames a bend must stay near its peak, and a release must stay down. */
const HOLD_FRAMES = 3;
const VIB_MIN_HZ = 3.5;
const VIB_MAX_HZ = 9;
/** Vibrato's peak-to-peak depth, cents (10th to 90th percentile of the wobble). */
const VIB_MIN_DEPTH = 25;
const VIB_MIN_MS = 300;
/** Most the half-periods of a vibrato may vary (coefficient of variation). */
const VIB_MAX_CV = 0.35;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/** Bend or vibrato in a note's pitch track, if there is one. */
export function techniquesFromContour(track: readonly PitchFrame[]): NoteTechniques {
  const valid = track.filter((f): f is { ms: number; cents: number } => f.cents !== null);
  if (valid.length < 8) return {};
  // Relative to where the note starts (a slightly sharp or flat string), median-of-3 smoothed.
  const base = median(valid.slice(0, 3).map((f) => f.cents));
  const raw = valid.map((f) => f.cents - Math.max(-50, Math.min(50, base)));
  const rel = raw.map((_, i) => median(raw.slice(Math.max(0, i - 1), i + 2)));
  const peak = Math.max(...rel);
  if (peak >= BEND_MIN) {
    const p = rel.indexOf(peak);
    const near = rel.filter((c) => c >= 0.6 * peak).length;
    let start = p;
    while (start > 0 && rel[start - 1]! >= 25) start--;
    // A bend glides: no gaps and no jumps on the way up. A jump is the track locking onto
    // another ringing string.
    let glides = start > 0;
    for (let i = Math.max(1, start); i <= p && glides; i++)
      if (valid[i]!.ms - valid[i - 1]!.ms > 3 * TRACK_HOP_MS || Math.abs(rel[i]! - rel[i - 1]!) > MAX_STEP) glides = false;
    if (near >= HOLD_FRAMES && glides) {
      let end = -1;
      for (let i = p + 1; i + HOLD_FRAMES <= rel.length; i++)
        if (rel.slice(i, i + HOLD_FRAMES).every((c) => c < 0.3 * peak)) {
          end = i;
          break;
        }
      const [, preset] = BEND_SIZES.reduce((a, b) => (Math.abs(b[0] - peak) < Math.abs(a[0] - peak) ? b : a));
      return {
        bend: {
          cents: Math.round(peak),
          preset,
          release: end >= 0,
          startMs: valid[start]!.ms,
          peakMs: valid[p]!.ms,
          endMs: end >= 0 ? valid[end]!.ms : valid[valid.length - 1]!.ms,
        },
      };
    }
  }
  // Vibrato: the wobble around a 250 ms moving average.
  const span = valid[valid.length - 1]!.ms - valid[0]!.ms;
  if (span < VIB_MIN_MS) return {};
  const k = Math.round(125 / TRACK_HOP_MS);
  const wob = rel.map((c, i) => {
    const win = rel.slice(Math.max(0, i - k), i + k + 1);
    return c - win.reduce((a, b) => a + b, 0) / win.length;
  });
  const sorted = [...wob].sort((a, b) => a - b);
  const depth = sorted[Math.floor(0.9 * (sorted.length - 1))]! - sorted[Math.floor(0.1 * (sorted.length - 1))]!;
  const at: number[] = [];
  for (let i = 1; i < wob.length; i++) if (wob[i - 1]! < 0 !== wob[i]! < 0) at.push(valid[i]!.ms);
  const rateHz = at.length / 2 / (span / 1000);
  // A hand's vibrato is regular: half-periods of about the same length. Beating between two
  // ringing strings or an echo wobbles unevenly.
  const half = at.slice(1).map((t, i) => t - at[i]!);
  const mean = half.reduce((a, b) => a + b, 0) / (half.length || 1);
  const cv = Math.sqrt(half.reduce((a, b) => a + (b - mean) ** 2, 0) / (half.length || 1)) / (mean || 1);
  return depth >= VIB_MIN_DEPTH && rateHz >= VIB_MIN_HZ && rateHz <= VIB_MAX_HZ && half.length >= 3 && cv <= VIB_MAX_CV
    ? { vibrato: true }
    : {};
}

/** Song JSON bend for a detected bend. */
export function bendOf(t: NonNullable<NoteTechniques['bend']>): Bend {
  return t.release ? { type: 'bendRelease', amount: t.preset } : { type: t.preset };
}
