/**
 * Which colour each part of a song has (docs/38-design.md#the-colours-of-song-parts). The one place that decides it:
 * the map, the tab, the loop button and the Tracks ruler all ask here, with all the names of the song at once.
 */
import { PART_COLORS } from './theme.ts';

export type PartColor = Exclude<keyof typeof PART_COLORS.dark, 'none'>;

/** Looked up in this order: a "Lead-in" isn't a lead, a "Pre-chorus" isn't a chorus, and a "Chorus solo" is a solo. Two words are also tried as one. */
const WORDS: readonly (readonly [PartColor, readonly string[]])[] = [
  ['sand', ['leadin']],
  ['violet', ['pre', 'prechorus']],
  ['yellow', ['solo', 'lead']],
  ['coral', ['chorus', 'refrain', 'hook', 'postchorus']],
  ['blue', ['verse']],
  ['green', ['bridge', 'middle', 'interlude', 'breakdown']],
  ['sand', ['intro', 'outro', 'ending', 'coda', 'countin']],
  ['pink', ['riff', 'groove', 'vamp', 'break']],
];

/** What names without such a word get, in this order. */
const REST: readonly PartColor[] = ['green', 'pink', 'violet', 'yellow', 'blue', 'coral', 'sand'];

/** At the end of a name: "×4" or "x 4", "(2)", a number, punctuation. */
const TAIL = /\s*(?:(?<!\p{L})[×x]\s*\d+|\(\s*[×x]?\s*\d+\s*[×x]?\s*\)|\d+\s*[×x]?|[\p{P}\p{S}]+)$/u;

/** The name without what only counts: "Verse 2", "VERSE (2)" and "verse ×4" are one part. */
export function partKey(name: string): string {
  const all = name.normalize('NFC').toLowerCase().trim();
  let key = all;
  for (let cut = key.replace(TAIL, ''); cut !== key; cut = key.replace(TAIL, '')) key = cut;
  // Nothing but a number: that is its name.
  return key || all;
}

function knownColor(key: string): PartColor | null {
  const words = key.split(/[^\p{L}]+/u).filter(Boolean);
  const all = new Set([...words, ...words.slice(1).map((w, i) => words[i]! + w)]);
  // "Verses", "choruses".
  const has = (word: string) => all.has(word) || all.has(`${word}s`) || all.has(`${word}es`);
  return WORDS.find(([, list]) => list.some(has))?.[0] ?? null;
}

/**
 * The colour of each part, from the names of all the song's parts in the order they play. Null for a part without a
 * name. A name that says nothing gets a colour no other part of the song has, as long as there is one.
 */
export function partColors(names: readonly string[]): (PartColor | null)[] {
  const keys = names.map(partKey);
  const colors = new Map<string, PartColor>();
  for (const key of keys) {
    const known = knownColor(key);
    if (known) colors.set(key, known);
  }
  const used = new Set(colors.values());
  const free = REST.filter((c) => !used.has(c));
  let n = 0;
  for (const key of keys) {
    if (!key || colors.has(key)) continue;
    colors.set(key, free[n] ?? REST[(n - free.length) % REST.length]!);
    n++;
  }
  return keys.map((key) => colors.get(key) ?? null);
}

/** The CSS name of a part's colour, and of the same colour as a thin line. Null: bars that belong to no part. */
export const partVar = (color: PartColor | null | undefined): string => `--part-${color ?? 'none'}`;
export const partLineVar = (color: PartColor | null | undefined): string => `--part-line-${color ?? 'none'}`;
