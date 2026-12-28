/** What is on the editor's toolbar (docs/design/08-edit.md), and what goes under More when it doesn't fit. */
import { DRUM_LANE_NAMES, DRUM_LANES, type DrumPiece } from '@fretline/song-core';
import type { EditInfo } from '../app.svelte.ts';
import { editRow } from './help.ts';
import type { EditCommand } from './keys.ts';

export interface Tool {
  run: EditCommand;
  word: string;
  /** What it does, for the tooltip. */
  tip: string;
  keys?: string;
  /** The note at the caret has it. */
  on: boolean;
  /** There is nothing it could be put on. */
  off?: boolean;
  /** Its drawing (components/edit/Glyph.svelte). */
  glyph: string;
}

export const LENGTHS = [1, 2, 4, 8, 16, 32, 64] as const;

const TECHS = ['pm', 'h', 'sl', 'v', 'lr', 'g', 'nh', 'ac'] as const;

/** The kit in the order a player learns it. What isn't here is always under More. */
const KIT: [DrumPiece, string][] = [
  ['kick', 'Kick'],
  ['snare', 'Snare'],
  ['hhClosed', 'Hi-hat'],
  ['hhOpen', 'Open hat'],
  ['tomHigh', 'High tom'],
  ['tomMid', 'Mid tom'],
  ['tomLow', 'Low tom'],
  ['tomFloor', 'Floor tom'],
  ['crash', 'Crash'],
  ['ride', 'Ride'],
];

/** A tool as its row in the table of commands has it. */
export function tool(run: EditCommand, glyph: string, on: boolean, off?: boolean): Tool {
  const row = editRow(run);
  return { run, glyph, on, off, word: row.word ?? row.label, tip: row.label, keys: row.keys };
}

/** The tools of the edited track after the lengths and Rest: those that can fold, from the right, and those always under More. */
export function toolsFor(info: EditInfo | null): { fold: Tool[]; more: Tool[] } {
  if (info?.drums) {
    const { piece, hits, accent } = info.drums;
    const at = (p: DrumPiece, word: string): Tool => ({
      run: { kind: 'drumAt', piece: p },
      word,
      tip: DRUM_LANE_NAMES[p],
      // X hits what the caret is on.
      keys: p === piece ? editRow({ kind: 'dead' }).keys : undefined,
      on: hits.has(p),
      glyph: p,
    });
    const shown = new Set(KIT.map(([p]) => p));
    return {
      fold: [...KIT.map(([p, word]) => at(p, word)), tool({ kind: 'tech', token: 'ac' }, 'ac', accent, info.rest)],
      more: DRUM_LANES.filter((p) => !shown.has(p)).map((p) => at(p, DRUM_LANE_NAMES[p])),
    };
  }
  if (info?.keys) {
    // The song format has no ties or accents for keys (docs/03-song-format.md).
    const note = { ...tool({ kind: 'dead' }, 'note', info.keys.hit), word: 'Note', tip: `Play ${info.keys.pitch} on this beat` };
    return { fold: [note], more: [] };
  }
  const none = !info || info.fret === null;
  return {
    fold: [
      tool({ kind: 'tie' }, 'tie', !!info?.tie, none),
      tool({ kind: 'bendPicker' }, 'bend', !!info?.bend, none || info.fret === 'x'),
      ...TECHS.map((token) => tool({ kind: 'tech', token }, token, !!info?.tech.has(token), none)),
    ],
    more: [],
  };
}

/** The length a note typed now gets: the pen's on a rest and while typing inserts, else the beat keeps its own. */
export function nextLength(
  info: Pick<EditInfo, 'd' | 'dots' | 'rest' | 'triplet'> | null,
  pen: { d: number; dots: number },
  inserts: boolean,
): { d: number; dots: number } {
  if (!info) return pen;
  return inserts || (info.rest && !info.triplet) ? pen : { d: info.d, dots: info.dots };
}

/** The room (px) of everything that never folds, and the least one of the others needs. */
const ALWAYS = 592;
const EACH = 65;
/** How many of `n` tools fit on a toolbar this wide. */
export const fitting = (width: number, n: number): number => Math.max(0, Math.min(n, Math.floor((width - ALWAYS) / EACH)));
