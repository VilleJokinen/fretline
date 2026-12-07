import type { Song } from '../schema.ts';

/**
 * Where the editor's caret is, in rendered terms: the same indices alphaTab reports.
 * `bar` is the written bar index (arrangement written out, section repeats written once),
 * which equals alphaTab's master bar index and `toAlphaTex`'s source-map bar.
 * `beat` is the beat index in that bar after `times` expansion (alphaTab's beat index).
 * `string` is 1-based, 1 = highest string, as in Song JSON.
 */
export interface Caret {
  trackId: string;
  bar: number;
  beat: number;
  string: number;
}

/** How far an edit reaches when the caret is on shared content. */
export interface EditOptions {
  /**
   * `bar` (default): a bar that uses a pattern gets its own copy of the pattern's beats first.
   * `pattern`: edit the pattern itself, which changes every bar that uses it.
   */
  scope?: 'bar' | 'pattern';
}

export interface EditResult {
  song: Song;
  caret: Caret;
  /** First written bar whose content changed: pass to alphaTab as `firstChangedMasterBar`. */
  firstChangedBar: number;
}

/** An edit that can't be applied as asked (out of range, read-only track, nothing to tie to). */
export class EditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EditError';
  }
}
