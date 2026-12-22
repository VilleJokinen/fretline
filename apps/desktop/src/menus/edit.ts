/** Edit-mode menus for notes, selections and bars (docs/23 CM4). Every item runs a row of EDIT_HELP, so the menu, the palette and the keys can't drift. */
import { EDIT_PALETTE, type EditRun } from '../editor/help.ts';
import type { MenuItem } from './menu.ts';

export interface EditMenuHost {
  /** Same entry point as the palette: a command or one of the toolbar's dialogs. */
  run(run: EditRun): void;
  /** Kind of the edited track. */
  kind: 'guitar' | 'bass' | 'drums' | 'keys';
  hasClip: boolean;
  /** Beats in the selection; 0 or 1 means just the caret. */
  selectedBeats: number;
  /** Settings > Experimental > Harmonize. */
  harmonize: boolean;
  inspectorOpen: boolean;
  playing: boolean;
  /** Play (or pause) from the caret, as Space does. */
  playPause(): void;
  /** A shared song: bars take notes for the band. */
  shared?: boolean;
}

const same = (a: EditRun, b: EditRun) => {
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].every((k) => x[k] === y[k]);
};

/** The palette row for a command; throws when the table lacks it, so a rename can't leave a dead item. */
export function editRow(run: EditRun) {
  const row = EDIT_PALETTE.find((r) => same(r.run, run));
  if (!row) throw new Error(`No EDIT_HELP row for ${JSON.stringify(run)}`);
  return row;
}

function cmd(h: EditMenuHost, run: EditRun, label?: string, disabled?: string): MenuItem {
  const row = editRow(run);
  return { kind: 'action', label: label ?? row.label, shortcut: row.keys || undefined, disabled, run: () => h.run(run) };
}

const sep: MenuItem = { kind: 'separator' };

const LENGTHS: [string, number][] = [
  ['Whole note', 1],
  ['Half note', 2],
  ['Quarter note', 4],
  ['Eighth note', 8],
  ['Sixteenth note', 16],
  ['32nd note', 32],
  ['64th note', 64],
];

const TECHS = ['Hammer-on / pull-off', 'Slide', 'Vibrato', 'Palm mute', 'Let ring', 'Ghost note', 'Natural harmonic', 'Accent'];

function properties(h: EditMenuHost, label = 'Properties…'): MenuItem {
  const row = editRow({ kind: 'inspector' });
  // The command toggles the inspector, so don't close it by picking this.
  return { kind: 'action', label, shortcut: row.keys, run: () => !h.inspectorOpen && h.run({ kind: 'inspector' }) };
}

function playItem(h: EditMenuHost): MenuItem {
  return { kind: 'action', label: h.playing ? 'Pause' : 'Play from here', shortcut: 'Space', run: () => h.playPause() };
}

/** "Note on this bar…": shared songs only. */
function noteItem(h: EditMenuHost): MenuItem[] {
  return h.shared ? [cmd(h, { kind: 'dialog', dialog: 'note' }, 'Note on this bar…')] : [];
}

function harmonizeItem(h: EditMenuHost): MenuItem[] {
  if (!h.harmonize || (h.kind !== 'guitar' && h.kind !== 'bass')) return [];
  return [cmd(h, { kind: 'dialog', dialog: 'harmonize' }, 'Harmonize…')];
}

/** Right-click on a note, a beat or a selection. */
export function editNoteMenu(h: EditMenuHost): MenuItem[] {
  const strings = h.kind === 'guitar' || h.kind === 'bass';
  const items: MenuItem[] = [
    cmd(h, { kind: 'cut' }),
    cmd(h, { kind: 'copy' }),
    cmd(h, { kind: 'paste' }, undefined, h.hasClip ? undefined : 'Nothing copied yet'),
    ...(h.selectedBeats > 1 ? [cmd(h, { kind: 'duplicateSelection' }, 'Duplicate selection')] : []),
    sep,
  ];
  if (h.kind !== 'drums') {
    items.push({
      kind: 'submenu',
      label: 'Transpose',
      items: [
        cmd(h, { kind: 'transpose', semitones: 1 }, 'Up a semitone'),
        cmd(h, { kind: 'transpose', semitones: -1 }, 'Down a semitone'),
        cmd(h, { kind: 'transpose', semitones: 12 }, 'Up an octave'),
        cmd(h, { kind: 'transpose', semitones: -12 }, 'Down an octave'),
      ],
    });
  }
  if (strings) {
    items.push(
      cmd(h, { kind: 'moveString', dir: -1 }, 'Move to the string above'),
      cmd(h, { kind: 'moveString', dir: 1 }, 'Move to the string below'),
    );
  }
  const length: MenuItem[] = LENGTHS.map(([label, d]) => cmd(h, { kind: 'duration', d }, label));
  length.push(sep, cmd(h, { kind: 'dot' }), cmd(h, { kind: 'triplet' }));
  if (strings) length.push(cmd(h, { kind: 'tie' }));
  items.push({ kind: 'submenu', label: 'Length', items: length });
  if (strings) {
    const techs = ['h', 'sl', 'v', 'pm', 'lr', 'g', 'nh', 'ac'].map((t, i) => cmd(h, { kind: 'tech', token: t }, TECHS[i]));
    items.push({
      kind: 'submenu',
      label: 'Techniques',
      items: [...techs, sep, cmd(h, { kind: 'bendPicker' }, 'Bend…'), cmd(h, { kind: 'bend' }, 'Step through common bends')],
    });
  }
  items.push(cmd(h, { kind: 'dead' }, h.kind === 'drums' ? 'Toggle hit' : h.kind === 'keys' ? 'Toggle note' : 'Dead note'));
  items.push(cmd(h, { kind: 'rest' }));
  items.push(sep, cmd(h, { kind: 'deleteNote' }), cmd(h, { kind: 'deleteBeat' }), properties(h), sep);
  items.push(cmd(h, { kind: 'loopSelection' }, h.selectedBeats > 1 ? 'Loop selection' : 'Loop this bar'), playItem(h));
  items.push(...noteItem(h), cmd(h, { kind: 'askClaude' }, 'Ask Claude about this'), ...harmonizeItem(h), sep, {
    kind: 'submenu',
    label: 'Bar',
    items: editBarMenu(h),
  });
  return items;
}

/** Right-click on a bar's empty space, and the "Bar" submenu of the note menu. */
export function editBarMenu(h: EditMenuHost): MenuItem[] {
  return [
    cmd(h, { kind: 'insertBar', where: 'before' }),
    cmd(h, { kind: 'insertBar', where: 'after' }),
    cmd(h, { kind: 'duplicateBar' }),
    cmd(h, { kind: 'deleteBar' }),
    sep,
    cmd(h, { kind: 'selectAll' }, 'Select bar (again: section)'),
    cmd(h, { kind: 'paste' }, undefined, h.hasClip ? undefined : 'Nothing copied yet'),
    sep,
    // Tempo, time signature and marker are all fields of the bar row of the inspector.
    properties(h, 'Tempo, meter, marker…'),
    cmd(h, { kind: 'loopSelection' }, 'Loop this bar'),
    playItem(h),
    ...noteItem(h),
    ...harmonizeItem(h),
  ];
}
