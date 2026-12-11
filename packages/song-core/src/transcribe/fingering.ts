/**
 * String and fret for transcribed notes (docs/15 phase A2). One pitch can be played in up to
 * five places, so the choice is made for the whole passage at once: a Viterbi search over the
 * fingerings of each chord or single note, where a fingering costs more for a wide stretch or a
 * high position, and moving between two costs more the further the hand moves and the less time
 * it has.
 */

export interface PitchedNote {
  midi: number;
  /** Louder notes are kept when a chord can't be played as heard. */
  amp?: number;
  /** String the source tab plays this note on (1 = highest): preferred when playable. */
  s?: number;
}

export interface FingerGroup {
  /** When the group is played, ms. Only the gaps matter. */
  ms: number;
  notes: PitchedNote[];
}

export interface FrettedNote {
  midi: number;
  /** String number, 1 = highest. */
  s: number;
  f: number;
}

export interface FingeringOptions {
  /** Highest fret (default 22). */
  frets?: number;
  /** Fingerings kept per group (default 24). */
  beam?: number;
  /** Cost weights (default WEIGHTS); for tuning with the eval. */
  weights?: Partial<FingeringWeights>;
}

/**
 * Cost weights for the search. Tuned with apps/desktop/scripts/transcribe-eval/fingering.ts on
 * tabs with known fingering; change them there, with numbers.
 */
export interface FingeringWeights {
  /** Putting a note on another string than the source tab does. */
  offTab: number;
  /** Per fret of stretch beyond `stretch`. */
  span: number;
  /** Widest comfortable stretch, frets (index to pinky in a position). */
  stretch: number;
  /** Fretted spans wider than this are left out when anything else is playable. */
  maxSpan: number;
  /** Per fret of hand position: a slight pull towards the lower positions. */
  position: number;
  /** An open string in a single-note line (open chords cost nothing extra). */
  open: number;
  /** Per fret the hand moves between groups, at full urgency. */
  move: number;
  /** Per string the mean string moves between groups. */
  cross: number;
  /** Gap, ms, after which a move costs half. */
  moveMs: number;
  /** Per string skipped inside a chord (G5 as 6/3 4/0 3/0 instead of 6/3 5/5 4/5). */
  skip: number;
  /** A chord mixing open strings with frets above `openNear` (open shapes live near the nut). */
  openMix: number;
  /** Highest fret an open chord shape reaches without cost. */
  openNear: number;
  /** Per fret the hand sits above `openNear` when a single note is played on an open string. */
  openFar: number;
  /** Shortest repeated passage, in groups, that is fingered the same way everywhere (0: off). */
  riff: number;
}

export const WEIGHTS: FingeringWeights = {
  offTab: 4,
  span: 2,
  stretch: 3,
  maxSpan: 5,
  position: 0.04,
  open: 0,
  move: 1,
  cross: 0.15,
  moveMs: 400,
  skip: 1,
  openMix: 1,
  openNear: 4,
  openFar: 0,
  riff: 4,
};

interface Candidate {
  notes: FrettedNote[];
  cost: number;
  /** Mean fret of fretted notes, or null when all open (open strings don't move the hand). */
  pos: number | null;
  meanString: number;
  span: number;
}

function staticCost(notes: FrettedNote[], w: FingeringWeights): Omit<Candidate, 'notes'> {
  const fretted = notes.filter((n) => n.f > 0).map((n) => n.f);
  let cost = 0;
  let pos: number | null = null;
  let span = 0;
  if (fretted.length) {
    span = Math.max(...fretted) - Math.min(...fretted);
    if (span > w.stretch) cost += (span - w.stretch) * w.span + (span > w.stretch + 2 ? 10 : 0);
    pos = fretted.reduce((a, b) => a + b, 0) / fretted.length;
    cost += w.position * pos;
  }
  if (notes.length === 1 && notes[0]!.f === 0) cost += w.open;
  if (notes.length > 1) {
    const strings = notes.map((n) => n.s);
    cost += w.skip * (Math.max(...strings) - Math.min(...strings) + 1 - notes.length);
    if (fretted.length < notes.length && fretted.some((f) => f > w.openNear)) cost += w.openMix;
  }
  const meanString = notes.reduce((a, n) => a + n.s, 0) / notes.length;
  return { cost, pos, meanString, span };
}

/** Every way to put `notes` on distinct strings, best `beam` by static cost. */
function candidates(notes: PitchedNote[], tuning: number[], frets: number, beam: number, w: FingeringWeights): Candidate[] {
  const out: Candidate[] = [];
  const used = new Array<boolean>(tuning.length).fill(false);
  const cur: FrettedNote[] = [];
  const sorted = [...notes].sort((a, b) => b.midi - a.midi);
  let off = 0;
  const walk = (i: number) => {
    if (out.length > 4000) return;
    if (i === sorted.length) {
      const ns = cur.map((n) => ({ ...n }));
      const c = staticCost(ns, w);
      out.push({ notes: ns, ...c, cost: c.cost + w.offTab * off });
      return;
    }
    const { midi: m, s: pref } = sorted[i]!;
    for (let s = 0; s < tuning.length; s++) {
      const f = m - tuning[s]!;
      if (used[s] || f < 0 || f > frets) continue;
      const miss = pref !== undefined && pref !== s + 1 ? 1 : 0;
      used[s] = true;
      off += miss;
      cur.push({ midi: m, s: s + 1, f });
      walk(i + 1);
      cur.pop();
      off -= miss;
      used[s] = false;
    }
  };
  walk(0);
  // Stretches no hand makes are only kept when nothing else is playable.
  const reachable = out.filter((c) => c.span <= w.maxSpan);
  return (reachable.length ? reachable : out).sort((a, b) => a.cost - b.cost).slice(0, beam);
}

/** Playable candidates for a group, dropping its quietest notes (then out-of-range ones) until it fits. */
function playable(group: FingerGroup, tuning: number[], frets: number, beam: number, w: FingeringWeights): Candidate[] {
  const lo = Math.min(...tuning);
  const hi = Math.max(...tuning) + frets;
  // One note per pitch, inside the instrument's range.
  const seen = new Set<number>();
  let notes = group.notes
    .filter((n) => n.midi >= lo && n.midi <= hi && !seen.has(n.midi) && seen.add(n.midi))
    .sort((a, b) => (b.amp ?? 0) - (a.amp ?? 0))
    .slice(0, tuning.length);
  while (notes.length) {
    const c = candidates(notes, tuning, frets, beam, w);
    if (c.length) return c;
    notes = notes.slice(0, -1);
  }
  return [];
}

/** Cost of moving from a state (hand at `hand`, strings around `meanString`) to candidate `b`. */
function transition(hand: number | null, meanString: number, b: Candidate, gapMs: number, w: FingeringWeights): number {
  // The hand has longer to move after a longer gap; a beat or more is close to free.
  const urgency = 1 / (1 + Math.max(0, gapMs) / w.moveMs);
  const move = hand !== null && b.pos !== null ? Math.abs(hand - b.pos) : 0;
  // An open string in the middle of a line played up the neck.
  const far = b.pos === null && b.notes.length === 1 && hand !== null ? w.openFar * Math.max(0, hand - w.openNear) : 0;
  return w.move * move * urgency + w.cross * Math.abs(meanString - b.meanString) + far;
}

/** A fingering for one group, and the others worth offering, best first. */
export interface FingeringChoice {
  notes: FrettedNote[];
  /** Other fingerings of the same notes, with how much worse the whole passage gets (≥ 0). */
  alternatives: { notes: FrettedNote[]; cost: number }[];
}

/**
 * Fingering for each group, in order. A group comes back with fewer notes when some can't be
 * played (out of range, or more notes than strings), and empty when none can.
 */
export function assignFingering(groups: FingerGroup[], tuning: number[], opts: FingeringOptions = {}): FrettedNote[][] {
  return fingerPassage(groups, tuning, opts).map((c) => c.notes);
}

/** As assignFingering, plus up to `alternatives` other fingerings per group (default 3). */
export function fingerPassage(
  groups: FingerGroup[],
  tuning: number[],
  opts: FingeringOptions & { alternatives?: number } = {},
): FingeringChoice[] {
  const w = { ...WEIGHTS, ...opts.weights };
  const frets = opts.frets ?? 22;
  const beam = opts.beam ?? 24;
  const cands = groups.map((g) => playable(g, tuning, frets, beam, w));
  const live = cands.map((c, i) => (c.length ? i : -1)).filter((i) => i >= 0);
  const out: FingeringChoice[] = groups.map(() => ({ notes: [], alternatives: [] }));
  if (!live.length) return out;

  // Viterbi over groups that have candidates. An all-open group leaves the hand where it was,
  // so open strings don't let a line jump positions for free.
  const best: number[][] = [];
  const back: number[][] = [];
  const hand: (number | null)[][] = [];
  live.forEach((i, k) => {
    const c = cands[i]!;
    if (k === 0) {
      best.push(c.map((x) => x.cost));
      back.push(c.map(() => -1));
      hand.push(c.map((x) => x.pos));
      return;
    }
    const p = live[k - 1]!;
    const gap = groups[i]!.ms - groups[p]!.ms;
    const b: number[] = [];
    const bk: number[] = [];
    const h: (number | null)[] = [];
    for (const x of c) {
      let m = Infinity;
      let arg = 0;
      cands[p]!.forEach((y, q) => {
        const v = best[k - 1]![q]! + transition(hand[k - 1]![q]!, y.meanString, x, gap, w);
        if (v < m) {
          m = v;
          arg = q;
        }
      });
      b.push(m + x.cost);
      bk.push(arg);
      h.push(x.pos ?? hand[k - 1]![arg]!);
    }
    best.push(b);
    back.push(bk);
    hand.push(h);
  });
  // Backward costs (hand approximated by each candidate's own position) rank the alternatives.
  const after: number[][] = live.map((i) => cands[i]!.map(() => 0));
  for (let k = live.length - 2; k >= 0; k--) {
    const i = live[k]!;
    const n = live[k + 1]!;
    const gap = groups[n]!.ms - groups[i]!.ms;
    after[k] = cands[i]!.map((y, q) =>
      Math.min(...cands[n]!.map((x, j) => transition(hand[k]![q]!, y.meanString, x, gap, w) + x.cost + after[k + 1]![j]!)),
    );
  }
  const last = live.length - 1;
  let j = best[last]!.indexOf(Math.min(...best[last]!));
  const total = best[last]![j]!;
  const chosen: number[] = new Array<number>(live.length);
  for (let k = last; k >= 0; k--) {
    chosen[k] = j;
    j = back[k]![j]!;
  }
  riffs(live, groups, cands, chosen, w);
  const nAlt = opts.alternatives ?? 3;
  live.forEach((i, k) => {
    const c = cands[i]!;
    const sorted = (ns: FrettedNote[]) => [...ns].sort((a, b) => a.s - b.s);
    out[i] = {
      notes: sorted(c[chosen[k]!]!.notes),
      alternatives: c
        .map((x, q) => ({ notes: sorted(x.notes), cost: Math.max(0, best[k]![q]! + after[k]![q]! - total), q }))
        .filter((a) => a.q !== chosen[k])
        .sort((a, b) => a.cost - b.cost)
        .slice(0, nAlt)
        .map(({ notes, cost }) => ({ notes, cost: Math.round(cost * 100) / 100 })),
    };
  });
  return out;
}

const fingerKey = (c: Candidate) =>
  c.notes
    .map((n) => `${n.s}/${n.f}`)
    .sort()
    .join(' ');

/**
 * Repeated passages get one fingering: the same pitches in the same rhythm, found longest first,
 * all take the occurrence's fingering that costs least summed over every occurrence (including
 * the moves into and out of each). Changes `chosen` in place.
 */
function riffs(live: number[], groups: FingerGroup[], cands: Candidate[][], chosen: number[], w: FingeringWeights): void {
  const n = live.length;
  if (!w.riff || n < 2 * w.riff) return;
  // A group's token: its pitches and the gap to the next group, to 1/20 of the gap.
  const tok = live.map((i, k) => {
    const pitches = groups[i]!.notes.map((x) => x.midi)
      .sort((a, b) => a - b)
      .join(',');
    const gap = k + 1 < n ? groups[live[k + 1]!]!.ms - groups[i]!.ms : 0;
    const q = gap > 0 ? Math.round(Math.log2(gap) * 20) : 0;
    return `${pitches}@${q}`;
  });
  const locked = new Uint8Array(n);
  const gapAt = (k: number) => groups[live[k]!]!.ms - groups[live[k - 1]!]!.ms;
  /** Cost of the passage k0..k1 with `pick(k)` as each group's candidate, plus the moves at its ends. */
  const cost = (k0: number, k1: number, pick: (k: number) => number) => {
    let c = 0;
    let hand: number | null = null;
    let mean = 0;
    for (let k = Math.max(0, k0 - 1); k <= Math.min(n - 1, k1 + 1); k++) {
      const x = cands[live[k]!]![k >= k0 && k <= k1 ? pick(k) : chosen[k]!]!;
      if (k >= k0 && k <= k1) c += x.cost;
      if (k > Math.max(0, k0 - 1)) c += transition(hand, mean, x, gapAt(k), w);
      hand = x.pos ?? hand;
      mean = x.meanString;
    }
    return c;
  };
  for (let L = Math.min(32, Math.floor(n / 2)); L >= w.riff; L--) {
    const byKey = new Map<string, number[]>();
    for (let k = 0; k + L <= n; k++) {
      if (locked.subarray(k, k + L).some((x) => x)) continue;
      const key = tok.slice(k, k + L).join('|');
      const occ = byKey.get(key) ?? byKey.set(key, []).get(key)!;
      if (!occ.length || occ[occ.length - 1]! + L <= k) occ.push(k);
    }
    for (const occ of byKey.values()) {
      if (occ.length < 2) continue;
      // Each occurrence's fingering, as keys per group: the options to choose from.
      const options = occ.map((k0) => Array.from({ length: L }, (_, d) => fingerKey(cands[live[k0 + d]!]![chosen[k0 + d]!]!)));
      const uniq = [...new Map(options.map((o) => [o.join('|'), o])).values()];
      let best: { o: string[]; c: number } | null = null;
      for (const o of uniq) {
        let total = 0;
        for (const k0 of occ) {
          const idx = (k: number) => cands[live[k]!]!.findIndex((x) => fingerKey(x) === o[k - k0]);
          if (Array.from({ length: L }, (_, d) => idx(k0 + d)).some((j) => j < 0)) {
            total = Infinity;
            break;
          }
          total += cost(k0, k0 + L - 1, idx);
        }
        if (!best || total < best.c) best = { o, c: total };
      }
      if (!best || !Number.isFinite(best.c)) continue;
      for (const k0 of occ)
        for (let d = 0; d < L; d++) {
          chosen[k0 + d] = cands[live[k0 + d]!]!.findIndex((x) => fingerKey(x) === best!.o[d]);
          locked[k0 + d] = 1;
        }
    }
  }
}
