// Chord symbols: just enough parsing to tell whether a label matches the notes under it (W110).
// Best effort on purpose: unknown spellings are skipped, never reported.

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export interface ChordSymbol {
  root: number;
  /** Slash bass, else the root. */
  bass: number;
  /** "power" (5), "major", "minor", "dim", "aug", "sus". */
  quality: 'power' | 'major' | 'minor' | 'dim' | 'aug' | 'sus';
  /** True when the symbol names a 7th or a higher extension (rootless voicings are normal then). */
  extended: boolean;
}

const pc = (letter: string, acc: string) => (LETTER[letter]! + (acc === '#' ? 1 : acc === 'b' ? 11 : 0)) % 12;

/** "F#m7b5/C" → parts; null when the symbol isn't a chord we understand (N.C., Roman numerals, …). */
export function parseChordSymbol(sym: string): ChordSymbol | null {
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(sym.trim());
  if (!m) return null;
  const root = pc(m[1]!, m[2]!);
  const q = m[3]!.trim();
  const bass = m[4] ? pc(m[4], m[5] ?? '') : root;
  let quality: ChordSymbol['quality'];
  if (/^5$/.test(q)) quality = 'power';
  else if (/^(m(?!aj)|min|-)/.test(q)) quality = 'minor';
  else if (/^(dim|°|o(?=7|$))/.test(q) || /^m7b5|ø/.test(q)) quality = 'dim';
  else if (/^(aug|\+)/.test(q)) quality = 'aug';
  else if (/^sus|^7sus|^9sus/.test(q)) quality = 'sus';
  else if (/^(maj|M|Δ|add|6|7|9|11|13|$)/.test(q)) quality = 'major';
  else return null;
  return { root, bass, quality, extended: /7|9|11|13|6/.test(q) };
}

export const pitchClassName = (x: number): string => NAMES[((x % 12) + 12) % 12]!;

/**
 * Why `notes` (MIDI) don't fit `chord`, or null when they do. Checks only what a reader of the tab
 * would call wrong: a power chord over other notes, a missing root, or a third of the wrong quality.
 */
export function chordMismatch(chord: ChordSymbol, notes: number[]): string | null {
  if (notes.length < 2) return null;
  const pcs = new Set(notes.map((n) => n % 12));
  const lowest = Math.min(...notes) % 12;
  const iv = (i: number) => pcs.has((chord.root + i) % 12);
  if (chord.quality === 'power') {
    const extra = [...pcs].filter((x) => x !== chord.root && x !== (chord.root + 7) % 12 && x !== chord.bass);
    if (lowest !== chord.bass || extra.length) return `the notes spell ${nameNotes(notes)}`;
    return null;
  }
  if (!pcs.has(chord.root) && !chord.extended)
    return `the root ${pitchClassName(chord.root)} is missing; the notes spell ${nameNotes(notes)}`;
  if (chord.quality === 'major' && iv(3) && !iv(4)) return 'it has a minor third, so the chord is minor';
  if (chord.quality === 'minor' && iv(4) && !iv(3)) return 'it has a major third, so the chord is major';
  return null;
}

/** A plain name for a set of notes, rooted on the lowest: "F#5", "Am", "C", else the note names. */
export function nameNotes(notes: number[]): string {
  const lo = Math.min(...notes);
  const r = lo % 12;
  const ivs = new Set(notes.map((n) => (((n - lo) % 12) + 12) % 12));
  const name = pitchClassName(r);
  const only = (...xs: number[]) => [...ivs].every((x) => xs.includes(x));
  if (only(0, 7)) return ivs.has(7) ? `${name}5` : name;
  if (ivs.has(4) && ivs.has(7) && only(0, 4, 7)) return name;
  if (ivs.has(3) && ivs.has(7) && only(0, 3, 7)) return `${name}m`;
  return [
    ...new Set(
      notes
        .slice()
        .sort((a, b) => a - b)
        .map((n) => pitchClassName(n)),
    ),
  ].join(' ');
}
