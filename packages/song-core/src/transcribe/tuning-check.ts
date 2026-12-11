/**
 * Tuning check for a take recorded over a tab (docs/19, stage 0): does the take sound shifted
 * from the tab, as when the guitar is tuned a half step or a whole step down, or has a capo the
 * track doesn't? Found notes are compared with the tab's notes at every shift; a clear winner
 * other than 0 is returned as a suggestion, never applied silently.
 *
 * Only whole-instrument shifts are found. A drop tuning moves one string more than the others,
 * so its low-string notes still match at shift 0 or not at all; the rest of the take decides.
 */

export interface ShiftCheck {
  /** Semitones the take sounds above the tab (−1: a half step lower). */
  shift: number;
  /** Tab notes matched at that shift, and at 0. */
  matched: number;
  matchedAtZero: number;
  /** Tab notes in the take's time span. */
  total: number;
}

/** A found note matches a tab note this close in time, ms. */
const MATCH_MS = 70;
/** Shifts tried: down to a 5th lower (B standard on a 6-string tab), up to a capo at the 5th. */
const SHIFTS = [-7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5];
/** The winning shift needs this many matches… */
const MIN_MATCHED = 8;
/** …this share of the tab notes in the take… */
const MIN_SHARE = 0.25;
/** …and this many times the matches at 0. */
const MIN_RATIO = 2;

function matches(
  found: readonly { startMs: number; midi: number }[],
  guide: readonly { ms: number; midi: number }[],
  shift: number,
): number {
  // One to one: each tab note and each found note counts once.
  const used = new Uint8Array(found.length);
  let n = 0;
  let lo = 0;
  for (const g of guide) {
    while (lo < found.length && found[lo]!.startMs < g.ms - MATCH_MS) lo++;
    for (let i = lo; i < found.length && found[i]!.startMs <= g.ms + MATCH_MS; i++) {
      if (!used[i] && found[i]!.midi === g.midi + shift) {
        used[i] = 1;
        n++;
        break;
      }
    }
  }
  return n;
}

/**
 * The shift between a take's notes (ms from its start) and the tab's (same clock), if the take
 * clearly sounds shifted; null when shift 0 fits as well, or there isn't enough to tell.
 */
export function guideShift(
  found: readonly { startMs: number; midi: number }[],
  guide: readonly { ms: number; midi: number }[],
): ShiftCheck | null {
  if (!found.length || !guide.length) return null;
  const f = [...found].sort((a, b) => a.startMs - b.startMs);
  const first = f[0]!.startMs - MATCH_MS;
  const last = f[f.length - 1]!.startMs + MATCH_MS;
  const g = guide.filter((x) => x.ms >= first && x.ms <= last).sort((a, b) => a.ms - b.ms);
  if (!g.length) return null;
  const zero = matches(f, g, 0);
  let best = { shift: 0, matched: zero };
  for (const s of SHIFTS) {
    const m = matches(f, g, s);
    if (m > best.matched) best = { shift: s, matched: m };
  }
  if (best.shift === 0 || best.matched < Math.max(MIN_MATCHED, MIN_SHARE * g.length) || best.matched < MIN_RATIO * zero) return null;
  return { ...best, matchedAtZero: zero, total: g.length };
}
