/**
 * Line up with the tab: the constant shift that puts a take's notes on the tab's grid
 * (docs/17#1-automatic-offset-global-shift). Only the take's offset changes; the audio and the
 * tab stay as they are. Pure: it takes onsets and expected note times, both in song ms.
 */
import type { Onset } from './onsets.ts';
import { median } from './timing.ts';

/** Shifts searched around the take's current offset, ms. */
export const SEARCH_MS = 150;
/** A take onset within this of an expected note matches it, ms. */
export const MATCH_MS = 25;
/** Below this confidence “Line up with the tab” changes nothing. */
export const MIN_CONFIDENCE = 0.6;
/** Fewest matched notes for a result. */
export const MIN_MATCHES = 8;
/**
 * Expected notes with no take onset within this are left out: the take has a gap there (you
 * stopped playing, or the take covers part of the song), so they say nothing about timing.
 */
const PLAYED_MS = SEARCH_MS + 2 * MATCH_MS;
/**
 * Bias toward small shifts: a far shift must score this much better to win. A steady riff of
 * 16ths matches the grid equally well a 16th early, and the calibrated offset is usually close.
 */
const DISTANCE_PENALTY = 0.1;

export interface AlignResult {
  ok: boolean;
  /** Change to the take's offset, ms (positive = the take plays later). */
  deltaMs: number;
  /** Share of notes that match both ways (F1 of take onsets and expected notes), 0…1. */
  confidence: number;
  /** Matched pairs at the final shift. */
  matched: number;
  /** Expected notes in the played parts of the take. */
  expected: number;
  /** Onsets found in the take. */
  onsets: number;
  /** Why it declined, when not ok. */
  reason?: string;
}

/** Index of the value in sorted `xs` nearest to `v`. */
function nearest(xs: readonly number[], v: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(xs[lo - 1]! - v) <= Math.abs(xs[lo]! - v)) return lo - 1;
  return lo;
}

interface Score {
  f1: number;
  matched: number;
  /** expected − onset for each onset that matched, ms. */
  diffs: number[];
}

function score(onsets: readonly Onset[], expected: readonly number[], shift: number, totalStrength: number): Score {
  let strength = 0;
  const diffs: number[] = [];
  const hit = new Uint8Array(expected.length);
  for (const o of onsets) {
    const t = o.ms + shift;
    const i = nearest(expected, t);
    const d = expected[i]! - t;
    if (Math.abs(d) <= MATCH_MS) {
      strength += o.strength;
      diffs.push(d);
      hit[i] = 1;
    }
  }
  let recalled = 0;
  for (const h of hit) recalled += h;
  const p = totalStrength > 0 ? strength / totalStrength : 0;
  const r = expected.length ? recalled / expected.length : 0;
  return { f1: p + r > 0 ? (2 * p * r) / (p + r) : 0, matched: diffs.length, diffs };
}

/**
 * The shift (ms) to add to a take's offset so its onsets land on the expected notes.
 * `onsets` are in song ms as the take plays now (start + current offset); `expected` is every
 * note start of the track in song ms (any order; one per beat is enough).
 */
export function autoAlign(onsets: readonly Onset[], expectedAll: readonly number[]): AlignResult {
  const base = { deltaMs: 0, confidence: 0, matched: 0, expected: 0, onsets: onsets.length };
  if (!onsets.length) return { ...base, ok: false, reason: 'No notes were found in the take.' };
  const times = onsets.map((o) => o.ms).sort((a, b) => a - b);
  // Only the notes in the parts of the song the take has playing in.
  const expected = [...new Set(expectedAll)].sort((a, b) => a - b).filter((e) => Math.abs(times[nearest(times, e)]! - e) <= PLAYED_MS);
  base.expected = expected.length;
  if (expected.length < MIN_MATCHES) return { ...base, ok: false, reason: 'The take has too few notes where the tab has notes.' };
  const total = onsets.reduce((s, o) => s + o.strength, 0);

  let best = 0;
  let bestScore = -1;
  for (let s = -SEARCH_MS; s <= SEARCH_MS; s++) {
    const v = score(onsets, expected, s, total).f1 * (1 - (DISTANCE_PENALTY * Math.abs(s)) / SEARCH_MS);
    if (v > bestScore + 1e-9 || (Math.abs(v - bestScore) <= 1e-9 && Math.abs(s) < Math.abs(best))) {
      bestScore = v;
      best = s;
    }
  }
  // Refine to the median miss of the matched pairs, twice (the matches can change once).
  let delta = best;
  for (let k = 0; k < 2; k++) {
    const sc = score(onsets, expected, delta, total);
    if (!sc.diffs.length) break;
    delta += median(sc.diffs);
  }
  delta = Math.round(delta * 10) / 10;
  const fin = score(onsets, expected, delta, total);
  const res = { ...base, deltaMs: delta, confidence: fin.f1, matched: fin.matched };
  if (fin.matched < MIN_MATCHES) return { ...res, ok: false, reason: `Only ${fin.matched} notes matched the tab.` };
  if (fin.f1 < MIN_CONFIDENCE)
    return {
      ...res,
      ok: false,
      reason: `Only ${Math.round(fin.f1 * 100)} % of the notes matched the tab: the take may differ from it too much.`,
    };
  return { ...res, ok: true };
}
