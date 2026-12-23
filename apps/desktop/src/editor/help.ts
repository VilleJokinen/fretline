/**
 * Edit mode's keys, for the F1 sheet and the Ctrl+K palette (docs/20 items 3 and 4). One table, so
 * the help can't drift from keys.ts: `probe` is a key press that must map to `cmd` (tested).
 */
import type { EditCommand, EditKey } from './keys.ts';

/** What a row does when picked in the palette: an editor command, or one of the toolbar's dialogs. */
export type EditRun = EditCommand | { kind: 'dialog'; dialog: 'tracks' | 'info' | 'harmonize' | 'note' };

export interface EditHelpRow {
  label: string;
  keys: string;
  /** Run from the palette; rows without one are help only (they need a typed value or a context). */
  run?: EditRun;
  /** A key press that keys.ts must map to `run`. */
  probe?: Partial<EditKey> & { code: string };
}

export interface EditHelpGroup {
  name: string;
  rows: EditHelpRow[];
}

const tech = (label: string, key: string, token: string): EditHelpRow => ({
  label,
  keys: key,
  run: { kind: 'tech', token },
  probe: { code: `Key${key}` },
});

const length = (label: string, n: number, d: number): EditHelpRow => ({
  label,
  keys: `Alt+${n}`,
  run: { kind: 'duration', d },
  probe: { code: `Digit${n}`, altKey: true },
});

export const EDIT_HELP: EditHelpGroup[] = [
  {
    name: 'Notes',
    rows: [
      { label: 'Fret (two digits within 0.6 s)', keys: '0–9' },
      { label: 'Move the caret', keys: '← → ↑ ↓' },
      { label: 'Dead note (drums, keys: hit or note)', keys: 'X', run: { kind: 'dead' }, probe: { code: 'KeyX' } },
      { label: 'Rest', keys: 'R', run: { kind: 'rest' }, probe: { code: 'KeyR' } },
      { label: 'Delete note', keys: 'Del', run: { kind: 'deleteNote' }, probe: { code: 'Delete' } },
      { label: 'Delete beat', keys: 'Shift+Del', run: { kind: 'deleteBeat' }, probe: { code: 'Delete', shiftKey: true } },
      { label: 'Insert rest before the beat', keys: 'Ins', run: { kind: 'insertRest' }, probe: { code: 'Insert' } },
      {
        label: 'Insert mode: typing on a note inserts a beat (off: overwrite)',
        keys: 'Shift+Ins',
        run: { kind: 'insertMode' },
        probe: { code: 'Insert', shiftKey: true },
      },
      { label: 'Same pitch, string above', keys: 'Alt+↑', run: { kind: 'moveString', dir: -1 }, probe: { code: 'ArrowUp', altKey: true } },
      { label: 'Same pitch, string below', keys: 'Alt+↓', run: { kind: 'moveString', dir: 1 }, probe: { code: 'ArrowDown', altKey: true } },
      { label: 'Next beat (adds a bar at the end)', keys: '→' },
    ],
  },
  {
    name: 'Length',
    rows: [
      length('Whole note', 1, 1),
      length('Half note', 2, 2),
      length('Quarter note', 3, 4),
      length('Eighth note', 4, 8),
      length('Sixteenth note', 5, 16),
      length('32nd note', 6, 32),
      length('64th note', 7, 64),
      { label: 'Longer / shorter', keys: '+ / −', run: { kind: 'longer' } },
      { label: 'Dotted', keys: '.', run: { kind: 'dot' } },
      { label: 'Triplet', keys: 'T', run: { kind: 'triplet' }, probe: { code: 'KeyT' } },
      { label: 'Tie to the previous note', keys: 'L', run: { kind: 'tie' }, probe: { code: 'KeyL' } },
    ],
  },
  {
    name: 'Techniques',
    rows: [
      tech('Hammer-on / pull-off', 'H', 'h'),
      tech('Slide', 'S', 'sl'),
      { label: 'Bend (½, full, release, pre-bend, none)', keys: 'B', run: { kind: 'bend' }, probe: { code: 'KeyB' } },
      { label: 'Pick a bend type and amount', keys: 'Shift+B', run: { kind: 'bendPicker' }, probe: { code: 'KeyB', shiftKey: true } },
      tech('Vibrato', 'V', 'v'),
      tech('Palm mute', 'P', 'pm'),
      tech('Let ring', 'I', 'lr'),
      tech('Ghost note', 'O', 'g'),
      tech('Natural harmonic', 'N', 'nh'),
      tech('Accent', 'A', 'ac'),
    ],
  },
  {
    name: 'Selection',
    rows: [
      { label: 'Extend by beat', keys: 'Shift+← →' },
      { label: 'Extend by bar', keys: 'Ctrl+Shift+← →' },
      { label: 'Select bar, then section', keys: 'Ctrl+A', run: { kind: 'selectAll' }, probe: { code: 'KeyA', ctrlKey: true } },
      { label: 'Copy', keys: 'Ctrl+C', run: { kind: 'copy' }, probe: { code: 'KeyC', ctrlKey: true } },
      { label: 'Cut', keys: 'Ctrl+X', run: { kind: 'cut' }, probe: { code: 'KeyX', ctrlKey: true } },
      { label: 'Paste', keys: 'Ctrl+V', run: { kind: 'paste' }, probe: { code: 'KeyV', ctrlKey: true } },
      { label: 'Duplicate', keys: 'Ctrl+D', run: { kind: 'duplicateSelection' }, probe: { code: 'KeyD', ctrlKey: true } },
      {
        label: 'Transpose up a semitone',
        keys: 'Ctrl+↑',
        run: { kind: 'transpose', semitones: 1 },
        probe: { code: 'ArrowUp', ctrlKey: true },
      },
      {
        label: 'Transpose down a semitone',
        keys: 'Ctrl+↓',
        run: { kind: 'transpose', semitones: -1 },
        probe: { code: 'ArrowDown', ctrlKey: true },
      },
      {
        label: 'Transpose up an octave',
        keys: 'Ctrl+Shift+↑',
        run: { kind: 'transpose', semitones: 12 },
        probe: { code: 'ArrowUp', ctrlKey: true, shiftKey: true },
      },
      {
        label: 'Transpose down an octave',
        keys: 'Ctrl+Shift+↓',
        run: { kind: 'transpose', semitones: -12 },
        probe: { code: 'ArrowDown', ctrlKey: true, shiftKey: true },
      },
      { label: 'Loop the selection', keys: 'Ctrl+L', run: { kind: 'loopSelection' }, probe: { code: 'KeyL', ctrlKey: true } },
      {
        label: 'Ask Claude about it',
        keys: 'Ctrl+Shift+C',
        run: { kind: 'askClaude' },
        probe: { code: 'KeyC', ctrlKey: true, shiftKey: true },
      },
    ],
  },
  {
    name: 'Bars, sections and song',
    rows: [
      {
        label: 'Insert bar before',
        keys: 'Ctrl+Ins',
        run: { kind: 'insertBar', where: 'before' },
        probe: { code: 'Insert', ctrlKey: true },
      },
      {
        label: 'Insert bar after',
        keys: 'Ctrl+Shift+Ins',
        run: { kind: 'insertBar', where: 'after' },
        probe: { code: 'Insert', ctrlKey: true, shiftKey: true },
      },
      {
        label: 'Duplicate bar',
        keys: 'Ctrl+Shift+D',
        run: { kind: 'duplicateBar' },
        probe: { code: 'KeyD', ctrlKey: true, shiftKey: true },
      },
      { label: 'Delete bar', keys: 'Ctrl+Del', run: { kind: 'deleteBar' }, probe: { code: 'Delete', ctrlKey: true } },
      { label: 'Add a section after this one', keys: '', run: { kind: 'addSection' } },
      { label: 'Play this section again', keys: '', run: { kind: 'playSectionAgain' } },
      { label: 'Duplicate section as new', keys: '', run: { kind: 'duplicateSection', mode: 'after' } },
      { label: 'Beat, bar and section properties', keys: 'Enter', run: { kind: 'inspector' }, probe: { code: 'Enter' } },
      { label: 'Harmonize: write a harmony line', keys: '', run: { kind: 'dialog', dialog: 'harmonize' } },
      { label: 'Tracks: add, tuning, capo', keys: '', run: { kind: 'dialog', dialog: 'tracks' } },
      { label: 'Song info: title, tempo, meter', keys: '', run: { kind: 'dialog', dialog: 'info' } },
      { label: 'Note on this bar, for the band (shared songs)', keys: '', run: { kind: 'dialog', dialog: 'note' } },
      { label: 'Undo', keys: 'Ctrl+Z', run: { kind: 'undo' }, probe: { code: 'KeyZ', ctrlKey: true } },
      { label: 'Redo', keys: 'Ctrl+Y', run: { kind: 'redo' }, probe: { code: 'KeyY', ctrlKey: true } },
      { label: 'Play from the caret', keys: 'Space' },
      { label: 'Clear the selection or close a panel', keys: 'Esc', run: { kind: 'exit' }, probe: { code: 'Escape' } },
    ],
  },
];

/** Rows the palette can run, labelled for search ("Edit: …" groups them). */
export const EDIT_PALETTE: { label: string; keys: string; run: EditRun }[] = EDIT_HELP.flatMap((g) =>
  g.rows.filter((r): r is EditHelpRow & { run: EditRun } => !!r.run).map((r) => ({ label: r.label, keys: r.keys, run: r.run })),
);
