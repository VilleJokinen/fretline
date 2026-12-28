/** Where the caret is, in the words of the dock: "D string, fret 5" (docs/design/08-edit.md). */
import type { EditInfo } from '../app.svelte.ts';

/** "D string"; of two or more with the same letter the outer ones are "High E string" and "Low E string". */
export function stringName(tuning: readonly string[] | undefined, string: number): string {
  const letters = (tuning ?? []).map((p) => p.replace(/-?\d+$/, ''));
  const letter = letters[string - 1];
  if (!letter) return `String ${string}`;
  const same = letters.flatMap((l, i) => (l === letter ? [i + 1] : []));
  if (same.length === 1) return `${letter} string`;
  if (string === same[0]) return `High ${letter} string`;
  if (string === same.at(-1)) return `Low ${letter} string`;
  return `${letter} string ${string}`;
}

export function caretWords(info: EditInfo, tuning: readonly string[] | undefined): string {
  if (info.drums) return `${info.drums.lane}${info.drums.hit ? ', hit' : ', empty'}`;
  if (info.keys) return `${info.keys.pitch}${info.keys.hit ? ', on' : ', empty'}`;
  const what = info.fret === null ? 'empty' : info.fret === 'x' ? 'dead note' : `fret ${info.fret}`;
  return `${stringName(tuning, info.string)}, ${what}`;
}
