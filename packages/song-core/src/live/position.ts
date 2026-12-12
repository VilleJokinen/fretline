// Fractional positions: order bars, sections and tracks without renumbering (docs/22).
//
// A position is a base-36 fraction written as its digits after the point ("i" = 0.5). Plain
// string comparison is numeric order, because the digits' character codes ascend and positions
// never end in "0". Two people inserting at the same spot can make the same position; ties are
// broken by id wherever positions are sorted.

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = 36;
const val = (s: string, i: number, pad: number): number => (i < s.length ? DIGITS.indexOf(s[i]!) : pad);

export const isPosition = (p: unknown): p is string => typeof p === 'string' && /^[0-9a-z]{0,63}[1-9a-z]$/.test(p);

/** A position strictly between `a` and `b` (null = the start or the end). Requires a < b. */
export function between(a: string | null, b: string | null): string {
  const lo = a ?? '';
  let hi = b;
  if (hi !== null && lo >= hi) throw new Error(`Bad position range: ${a} ≥ ${b}`);
  let out = '';
  for (let i = 0; ; i++) {
    const da = val(lo, i, 0);
    const db = hi === null ? BASE : val(hi, i, 0);
    if (da === db) {
      out += DIGITS[da];
      continue;
    }
    const m = Math.floor((da + db) / 2);
    if (m > da) return out + DIGITS[m];
    // db is da + 1: keep da here and find something above the rest of `lo`.
    out += DIGITS[da];
    hi = null;
  }
}

/** `n` evenly spaced positions, as short as possible. */
export function spread(n: number): string[] {
  let w = 1;
  while (BASE ** w < n + 1) w++;
  const span = BASE ** w;
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    let x = Math.round((i * span) / (n + 1));
    let s = '';
    for (let k = 0; k < w; k++) {
      s = DIGITS[x % BASE] + s;
      x = Math.floor(x / BASE);
    }
    out.push(s.replace(/0+$/, ''));
  }
  return out;
}

/** Order of (position, id) pairs: by position, then by id. */
export const byPosition = (a: { pos: string; id: string }, b: { pos: string; id: string }): number =>
  a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * Positions for `ids` in this order, keeping as many of the old ones (`old`) as possible: the
 * longest run of ids whose old positions are already in order keeps them; the rest (new or
 * moved) get new positions between their neighbours.
 */
export function positionsFor(ids: string[], old: (id: string) => string | undefined): string[] {
  const known = ids.map((id) => {
    const p = old(id);
    return p !== undefined && isPosition(p) ? { pos: p, id } : null;
  });
  if (known.every((k) => k === null)) return spread(ids.length);
  // Longest strictly increasing run of old positions (equal positions can't both be kept: there
  // would be no room between them).
  const idx = known.map((k, i) => (k ? i : -1)).filter((i) => i >= 0);
  const tails: number[] = [];
  const prev = new Map<number, number>();
  for (const i of idx) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (known[tails[mid]!]!.pos < known[i]!.pos) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev.set(i, tails[lo - 1]!);
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i: number | undefined = tails[tails.length - 1]; i !== undefined; i = prev.get(i)) keep.add(i);
  const out: string[] = new Array(ids.length);
  for (const i of keep) out[i] = known[i]!.pos;
  let left: string | null = null;
  for (let i = 0; i < ids.length; i++) {
    if (keep.has(i)) {
      left = out[i]!;
      continue;
    }
    let j = i + 1;
    while (j < ids.length && !keep.has(j)) j++;
    const right = j < ids.length ? out[j]! : null;
    out[i] = between(left, right);
    left = out[i]!;
  }
  return out;
}
