/**
 * Edit's commands: the toolbar and the dock (their words, tooltips and keys), the F1 sheet, the search and the menus all
 * read this one table (docs/20). A row's key is written from `probe`, a key press that must map to `run` (tested), so no
 * tooltip can show a key that does something else.
 */
import { bindingLabel, bindingOf } from '../shortcuts/shortcuts.ts';
import type { EditCommand, EditKey } from './keys.ts';

/** What a row does when picked in the palette: an editor command, or one of the editor's windows. */
export type EditRun = EditCommand | { kind: 'dialog'; dialog: 'tracks' | 'info' | 'harmonize' | 'note' };

export interface EditHelpRow {
  label: string;
  /** Its key as people read it. Written here only for a row that can't run. */
  keys: string;
  /** Its word on the toolbar. */
  word?: string;
  /** Run from the palette; rows without one are help only (they need a typed value or a context). */
  run?: EditRun;
  /** A key press that keys.ts must map to `run`. */
  probe?: Probe;
}

type Probe = Partial<EditKey> & { code: string };

export interface EditHelpGroup {
  name: string;
  rows: EditHelpRow[];
}

const NO_KEY = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };

/** "Ctrl+Shift+D". A sign that lies on another key on each layout is known by itself: "+". */
const keyOf = (p: Probe): string => (p.key ? p.key.replace('-', '−') : bindingLabel(bindingOf({ ...NO_KEY, ...p })));

/** A row that runs. `probe` is the key, if it has one. */
const does = (label: string, run: EditRun, probe?: Probe | string, word?: string): EditHelpRow => {
  const at = typeof probe === 'string' ? { code: probe } : probe;
  return { label, keys: at ? keyOf(at) : '', word, run, probe: at };
};
const ctrl = (code: string): Probe => ({ code, ctrlKey: true });
const ctrlShift = (code: string): Probe => ({ code, ctrlKey: true, shiftKey: true });
const shift = (code: string): Probe => ({ code, shiftKey: true });
const alt = (code: string): Probe => ({ code, altKey: true });
const sign = (key: string): Probe => ({ code: '', key });

const tech = (label: string, key: string, token: string, word: string) => does(label, { kind: 'tech', token }, `Key${key}`, word);
const length = (label: string, n: number, d: number, word: string) => does(label, { kind: 'duration', d }, alt(`Digit${n}`), word);

export const EDIT_HELP: EditHelpGroup[] = [
  {
    name: 'Notes',
    rows: [
      { label: 'Fret (two digits within 0.6 s)', keys: '0–9' },
      { label: 'Move the caret', keys: '← → ↑ ↓' },
      does('Dead note (drums, keys: hit or note)', { kind: 'dead' }, 'KeyX'),
      does('Rest', { kind: 'rest' }, 'KeyR', 'Rest'),
      does('Delete note', { kind: 'deleteNote' }, 'Delete'),
      does('Delete beat', { kind: 'deleteBeat' }, shift('Delete')),
      does('Insert rest before the beat', { kind: 'insertRest' }, 'Insert'),
      does('Insert mode: typing on a note inserts a beat (off: it replaces the note)', { kind: 'insertMode' }, shift('Insert')),
      does('Same pitch, string above', { kind: 'moveString', dir: -1 }, alt('ArrowUp')),
      does('Same pitch, string below', { kind: 'moveString', dir: 1 }, alt('ArrowDown')),
      { label: 'Next beat (adds a bar at the end)', keys: '→' },
    ],
  },
  {
    name: 'Length',
    rows: [
      length('Whole note', 1, 1, '1'),
      length('Half note', 2, 2, '1/2'),
      length('Quarter note', 3, 4, '1/4'),
      length('Eighth note', 4, 8, '1/8'),
      length('Sixteenth note', 5, 16, '1/16'),
      length('32nd note', 6, 32, '1/32'),
      length('64th note', 7, 64, '1/64'),
      does('Longer note', { kind: 'longer' }, sign('+')),
      does('Shorter note', { kind: 'shorter' }, sign('-')),
      does('Dotted', { kind: 'dot' }, sign('.'), 'Dot'),
      does('Triplet', { kind: 'triplet' }, 'KeyT', 'Triplet'),
      does('Tie to the previous note', { kind: 'tie' }, 'KeyL', 'Tie'),
    ],
  },
  {
    name: 'Techniques',
    rows: [
      tech('Hammer-on / pull-off', 'H', 'h', 'Hammer-on'),
      tech('Slide', 'S', 'sl', 'Slide'),
      does('Bend (½, full, release, pre-bend, none)', { kind: 'bend' }, 'KeyB'),
      does('Pick a bend type and amount', { kind: 'bendPicker' }, shift('KeyB'), 'Bend'),
      tech('Vibrato', 'V', 'v', 'Vibrato'),
      tech('Palm mute', 'P', 'pm', 'Palm mute'),
      tech('Let ring', 'I', 'lr', 'Let ring'),
      tech('Ghost note', 'O', 'g', 'Ghost'),
      tech('Natural harmonic', 'N', 'nh', 'Harmonic'),
      tech('Accent', 'A', 'ac', 'Accent'),
    ],
  },
  {
    name: 'Selection',
    rows: [
      { label: 'Extend by beat', keys: 'Shift+← →' },
      { label: 'Extend by bar', keys: 'Ctrl+Shift+← →' },
      does('Select bar, then section', { kind: 'selectAll' }, ctrl('KeyA')),
      does('Copy', { kind: 'copy' }, ctrl('KeyC')),
      does('Cut', { kind: 'cut' }, ctrl('KeyX')),
      does('Paste', { kind: 'paste' }, ctrl('KeyV')),
      does('Duplicate', { kind: 'duplicateSelection' }, ctrl('KeyD')),
      does('Transpose up a semitone', { kind: 'transpose', semitones: 1 }, ctrl('ArrowUp')),
      does('Transpose down a semitone', { kind: 'transpose', semitones: -1 }, ctrl('ArrowDown')),
      does('Transpose up an octave', { kind: 'transpose', semitones: 12 }, ctrlShift('ArrowUp')),
      does('Transpose down an octave', { kind: 'transpose', semitones: -12 }, ctrlShift('ArrowDown')),
      does('Loop the selection', { kind: 'loopSelection' }, ctrl('KeyL')),
      does('Ask Claude about it', { kind: 'askClaude' }, ctrlShift('KeyC')),
    ],
  },
  {
    name: 'Bars, sections and song',
    rows: [
      does('Insert bar before', { kind: 'insertBar', where: 'before' }, ctrl('Insert')),
      does('Insert bar after', { kind: 'insertBar', where: 'after' }, ctrlShift('Insert')),
      does('Duplicate bar', { kind: 'duplicateBar' }, ctrlShift('KeyD')),
      does('Delete bar', { kind: 'deleteBar' }, ctrl('Delete')),
      does('Add a section after this one', { kind: 'addSection' }),
      does('Play this section again', { kind: 'playSectionAgain' }),
      does('Duplicate section as new', { kind: 'duplicateSection', mode: 'after' }),
      does('Make this section unique: edits here stay here', { kind: 'duplicateSection', mode: 'unique' }),
      does('Move this section earlier', { kind: 'moveSection', dir: -1 }),
      does('Move this section later', { kind: 'moveSection', dir: 1 }),
      does('Remove this section', { kind: 'removeSection' }),
      does('Beat, bar and section properties', { kind: 'inspector' }, 'Enter', 'Details'),
      does('Harmonize: write a harmony line', { kind: 'dialog', dialog: 'harmonize' }),
      does('Tracks: add, tuning, capo', { kind: 'dialog', dialog: 'tracks' }),
      does('Song info: title, tempo, meter', { kind: 'dialog', dialog: 'info' }),
      does('Note on this bar, for the band (shared songs)', { kind: 'dialog', dialog: 'note' }),
      does('Undo', { kind: 'undo' }, ctrl('KeyZ'), 'Undo'),
      does('Redo', { kind: 'redo' }, ctrl('KeyY'), 'Redo'),
      { label: 'Play from the caret', keys: 'Space' },
      does('Clear the selection or close a panel', { kind: 'exit' }, 'Escape'),
    ],
  },
];

/** Rows the palette can run, labelled for search ("Edit: …" groups them). */
export const EDIT_PALETTE: (EditHelpRow & { run: EditRun })[] = EDIT_HELP.flatMap((g) =>
  g.rows.filter((r): r is EditHelpRow & { run: EditRun } => !!r.run),
);

const same = (a: EditRun, b: EditRun) => {
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].every((k) => x[k] === y[k]);
};

/** The row for a command; throws when the table lacks it, so a rename can't leave a dead button. */
export function editRow(run: EditRun) {
  const row = EDIT_PALETTE.find((r) => same(r.run, run));
  if (!row) throw new Error(`No EDIT_HELP row for ${JSON.stringify(run)}`);
  return row;
}
