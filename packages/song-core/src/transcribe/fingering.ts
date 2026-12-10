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
}

interface Candidate {
  notes: FrettedNote[];
  cost: number;
  /** Mean fret of fretted notes, or null when all open (open strings don't move the hand). */
  pos: number | null;
  meanString: number;
}

/** Cost of putting a note on another string than the source tab does. */
const OFF_TAB = 4;
/** Widest comfortable stretch, frets (index to pinky in a position). */
const STRETCH = 3;

function staticCost(notes: FrettedNote[]): Pick<Candidate, 'cost' | 'pos' | 'meanString'> {
  const fretted = notes.filter((n) => n.f > 0).map((n) => n.f);
  let cost = 0;
  let pos: number | null = null;
  if (fretted.length) {
    const span = Math.max(...fretted) - Math.min(...fretted);
    if (span > STRETCH) cost += (span - STRETCH) * 2 + (span > STRETCH + 2 ? 10 : 0);
    pos = fretted.reduce((a, b) => a + b, 0) / fretted.length;
    // A slight pull towards the lower positions, where most riffs live.
    cost += 0.04 * pos;
  }
  const meanString = notes.reduce((a, n) => a + n.s, 0) / notes.length;
  return { cost, pos, meanString };
}

/** Every way to put `notes` on distinct strings, best `beam` by static cost. */
function candidates(notes: PitchedNote[], tuning: number[], frets: number, beam: number): Candidate[] {
  const out: Candidate[] = [];
  const used = new Array<boolean>(tuning.length).fill(false);
  const cur: FrettedNote[] = [];
  const sorted = [...notes].sort((a, b) => b.midi - a.midi);
  let off = 0;
  const walk = (i: number) => {
    if (out.length > 4000) return;
    if (i === sorted.length) {
      const ns = cur.map((n) => ({ ...n }));
      const c = staticCost(ns);
      out.push({ notes: ns, ...c, cost: c.cost + OFF_TAB * off });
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
  return out.sort((a, b) => a.cost - b.cost).slice(0, beam);
}

/** Playable candidates for a group, dropping its quietest notes (then out-of-range ones) until it fits. */
function playable(group: FingerGroup, tuning: number[], frets: number, beam: number): Candidate[] {
  const lo = Math.min(...tuning);
  const hi = Math.max(...tuning) + frets;
  // One note per pitch, inside the instrument's range.
  const seen = new Set<number>();
  let notes = group.notes
    .filter((n) => n.midi >= lo && n.midi <= hi && !seen.has(n.midi) && seen.add(n.midi))
    .sort((a, b) => (b.amp ?? 0) - (a.amp ?? 0))
    .slice(0, tuning.length);
  while (notes.length) {
    const c = candidates(notes, tuning, frets, beam);
    if (c.length) return c;
    notes = notes.slice(0, -1);
  }
  return [];
}

function transition(a: Candidate, b: Candidate, gapMs: number): number {
  // The hand has longer to move after a longer gap; a beat or more is close to free.
  const urgency = 1 / (1 + Math.max(0, gapMs) / 400);
  const move = a.pos !== null && b.pos !== null ? Math.abs(a.pos - b.pos) : 0;
  return move * urgency + 0.15 * Math.abs(a.meanString - b.meanString);
}

/**
 * Fingering for each group, in order. A group comes back with fewer notes when some can't be
 * played (out of range, or more notes than strings), and empty when none can.
 */
export function assignFingering(groups: FingerGroup[], tuning: number[], opts: FingeringOptions = {}): FrettedNote[][] {
  const frets = opts.frets ?? 22;
  const beam = opts.beam ?? 24;
  const cands = groups.map((g) => playable(g, tuning, frets, beam));
  // Viterbi over groups that have candidates; empty groups pass the state through.
  const best: number[][] = [];
  const back: number[][] = [];
  let prevI = -1;
  for (let i = 0; i < groups.length; i++) {
    const c = cands[i]!;
    if (!c.length) {
      best.push([]);
      back.push([]);
      continue;
    }
    const b = new Array<number>(c.length);
    const bk = new Array<number>(c.length).fill(-1);
    for (let j = 0; j < c.length; j++) {
      if (prevI < 0) {
        b[j] = c[j]!.cost;
        continue;
      }
      const gap = groups[i]!.ms - groups[prevI]!.ms;
      let m = Infinity;
      for (let p = 0; p < cands[prevI]!.length; p++) {
        const v = best[prevI]![p]! + transition(cands[prevI]![p]!, c[j]!, gap);
        if (v < m) {
          m = v;
          bk[j] = p;
        }
      }
      b[j] = m + c[j]!.cost;
    }
    best.push(b);
    back.push(bk);
    prevI = i;
  }
  const out: FrettedNote[][] = groups.map(() => []);
  let j = prevI >= 0 ? best[prevI]!.indexOf(Math.min(...best[prevI]!)) : -1;
  for (let i = prevI; i >= 0 && j >= 0; i--) {
    if (!cands[i]!.length) continue;
    out[i] = [...cands[i]![j]!.notes].sort((a, b) => a.s - b.s);
    j = back[i]![j]!;
  }
  return out;
}
