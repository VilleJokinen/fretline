/** Edit-mode menus for notes, selections and bars (docs/23 CM4). Every item runs a row of EDIT_HELP, so the menu, the palette and the keys can't drift. */
import { DYNAMICS } from '@fretline/song-core';
import { editRow, type EditRun } from '../editor/help.ts';
import type { MenuIcon, MenuItem } from './menu.ts';

export { editRow };

type Dynamic = (typeof DYNAMICS)[number];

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
  detailsOpen: boolean;
  playing: boolean;
  /** Play (or pause) from the caret, as Space does. */
  playPause(): void;
  /** A shared song: bars take notes for the band. */
  shared?: boolean;
}

function cmd(h: Pick<EditMenuHost, 'run'>, run: EditRun, icon?: MenuIcon, label?: string, disabled?: string): MenuItem {
  const row = editRow(run);
  // A row that opens something has "…" in the palette's list, not in a menu.
  const words = label ?? row.label.replace(/…$/, '');
  const danger = icon === 'delete' ? true : undefined;
  return { kind: 'action', icon, danger, label: words, shortcut: row.keys || undefined, disabled, run: () => h.run(run) };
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

function properties(h: EditMenuHost, icon: MenuIcon = 'sliders', label = 'Properties'): MenuItem {
  const row = editRow({ kind: 'inspector' });
  // The command also closes the details, so don't run it when they are open.
  return { kind: 'action', icon, label, shortcut: row.keys, run: () => !h.detailsOpen && h.run({ kind: 'inspector' }) };
}

function playItem(h: EditMenuHost): MenuItem {
  return {
    kind: 'action',
    icon: h.playing ? 'pause' : 'play',
    label: h.playing ? 'Pause' : 'Play from here',
    shortcut: 'Space',
    run: () => h.playPause(),
  };
}

/** "Note on this bar": shared songs only. */
function noteItem(h: EditMenuHost): MenuItem[] {
  return h.shared ? [cmd(h, { kind: 'dialog', dialog: 'note' }, 'note', 'Note on this bar')] : [];
}

function harmonizeItem(h: EditMenuHost): MenuItem[] {
  if (!h.harmonize || (h.kind !== 'guitar' && h.kind !== 'bass')) return [];
  return [cmd(h, { kind: 'dialog', dialog: 'harmonize' }, 'notes', 'Harmonize')];
}

/** One of the toolbar's tools that has no tile there. */
export interface MoreTool {
  word: string;
  keys?: string;
  on: boolean;
  /** There is no note it could be put on. */
  off?: boolean;
  /** It opens something instead of switching something. */
  opens?: boolean;
  run(): void;
}

/** More, at the end of the toolbar: what there is no room for, and what is seldom needed. */
export function editMoreMenu(h: {
  /** 1/64, then the tools that are folded. */
  tools: readonly (readonly MoreTool[])[];
  harmonize: boolean;
  /** Open notes for the band; not there for a song of your own. */
  notes?: number;
  dialog(which: 'harmonize' | 'tracks' | 'info'): void;
  showNotes(): void;
}): MenuItem[] {
  const row = (t: MoreTool): MenuItem => {
    const line = { label: t.word, shortcut: t.keys || undefined, disabled: t.off ? 'no note here' : undefined, run: () => t.run() };
    return t.opens ? { kind: 'action', ...line } : { kind: 'check', checked: t.on, ...line };
  };
  return [
    ...h.tools.flatMap((group) => [...group.map(row), sep]),
    ...(h.harmonize ? [{ kind: 'action' as const, icon: 'notes' as const, label: 'Harmonize', run: () => h.dialog('harmonize') }] : []),
    { kind: 'action', icon: 'guitar', label: 'Tracks and tuning', run: () => h.dialog('tracks') },
    { kind: 'action', icon: 'info', label: 'Song info', run: () => h.dialog('info') },
    ...(h.notes === undefined
      ? []
      : [
          {
            kind: 'action' as const,
            icon: 'note' as const,
            label: 'Notes for the band',
            note: h.notes ? `${h.notes} open` : undefined,
            run: () => h.showNotes(),
          },
        ]),
  ];
}

/** ⋯ on the card of the part (docs/design/08-edit.md). `plays`: how many places in the song it has. */
export function editPartMenu(h: { run(run: EditRun): void; plays: number; parts: number }): MenuItem[] {
  return [
    cmd(h, { kind: 'addSection' }, 'add', 'Add a part after'),
    cmd(h, { kind: 'playSectionAgain' }, 'loop', 'Play again'),
    cmd(h, { kind: 'duplicateSection', mode: 'after' }, 'duplicate', 'Duplicate'),
    cmd(h, { kind: 'duplicateSection', mode: 'unique' }, 'edit', 'Make unique', h.plays > 1 ? undefined : 'plays only here'),
    sep,
    cmd(h, { kind: 'removeSection' }, 'delete', 'Remove', h.parts > 1 ? undefined : 'the only part'),
  ];
}

/** ⋯ under the bar in the details. */
export function editBarMore(h: { run(run: EditRun): void; bars: number; marker(): void }): MenuItem[] {
  return [
    { kind: 'action', icon: 'tag', label: 'Marker text', run: () => h.marker() },
    cmd(h, { kind: 'duplicateBar' }, 'duplicate', 'Duplicate'),
    sep,
    cmd(h, { kind: 'deleteBar' }, 'delete', 'Delete', h.bars > 1 ? undefined : 'the only bar of its part'),
  ];
}

const LOUD: Record<Dynamic, string> = {
  ppp: 'as soft as it goes',
  pp: 'very soft',
  p: 'soft',
  mp: 'fairly soft',
  mf: 'fairly loud',
  f: 'loud',
  ff: 'very loud',
  fff: 'as loud as it goes',
};

/** How loud a beat is, from there on. */
export const loudnessMenu = (now: Dynamic | undefined, set: (to: Dynamic | undefined) => void): MenuItem[] => [
  { kind: 'check', as: 'one', label: 'Same as before', checked: !now, run: () => set(undefined) },
  sep,
  ...DYNAMICS.map((d): MenuItem => ({ kind: 'check', as: 'one', label: d, note: LOUD[d], checked: now === d, run: () => set(d) })),
];

/** Right-click on a note, a beat or a selection. */
export function editNoteMenu(h: EditMenuHost): MenuItem[] {
  const strings = h.kind === 'guitar' || h.kind === 'bass';
  const items: MenuItem[] = [
    cmd(h, { kind: 'cut' }, 'cut'),
    cmd(h, { kind: 'copy' }, 'copy'),
    cmd(h, { kind: 'paste' }, 'paste', undefined, h.hasClip ? undefined : 'nothing copied yet'),
    ...(h.selectedBeats > 1 ? [cmd(h, { kind: 'duplicateSelection' }, 'duplicate', 'Duplicate selection')] : []),
    sep,
  ];
  if (h.kind !== 'drums') {
    items.push({
      kind: 'submenu',
      icon: 'transpose',
      label: 'Transpose',
      items: [
        cmd(h, { kind: 'transpose', semitones: 1 }, undefined, 'Up a semitone'),
        cmd(h, { kind: 'transpose', semitones: -1 }, undefined, 'Down a semitone'),
        cmd(h, { kind: 'transpose', semitones: 12 }, undefined, 'Up an octave'),
        cmd(h, { kind: 'transpose', semitones: -12 }, undefined, 'Down an octave'),
      ],
    });
  }
  if (strings) {
    items.push(
      cmd(h, { kind: 'moveString', dir: -1 }, 'up', 'Move to the string above'),
      cmd(h, { kind: 'moveString', dir: 1 }, 'down', 'Move to the string below'),
    );
  }
  const length: MenuItem[] = LENGTHS.map(([label, d]) => cmd(h, { kind: 'duration', d }, undefined, label));
  length.push(sep, cmd(h, { kind: 'dot' }), cmd(h, { kind: 'triplet' }));
  if (strings) length.push(cmd(h, { kind: 'tie' }));
  items.push({ kind: 'submenu', icon: 'length', label: 'Length', items: length });
  if (strings) {
    const techs = ['h', 'sl', 'v', 'pm', 'lr', 'g', 'nh', 'ac'].map((t, i) => cmd(h, { kind: 'tech', token: t }, undefined, TECHS[i]));
    items.push({
      kind: 'submenu',
      icon: 'guitar',
      label: 'Techniques',
      items: [
        ...techs,
        sep,
        cmd(h, { kind: 'bendPicker' }, undefined, 'Bend'),
        cmd(h, { kind: 'bend' }, undefined, 'Step through common bends'),
      ],
    });
  }
  items.push(cmd(h, { kind: 'dead' }, 'dead', h.kind === 'drums' ? 'Toggle hit' : h.kind === 'keys' ? 'Toggle note' : 'Dead note'));
  items.push(cmd(h, { kind: 'rest' }, 'rest'));
  items.push(sep, cmd(h, { kind: 'deleteNote' }, 'delete'), cmd(h, { kind: 'deleteBeat' }, 'delete'), properties(h), sep);
  items.push(cmd(h, { kind: 'loopSelection' }, 'loop', h.selectedBeats > 1 ? 'Loop selection' : 'Loop this bar'), playItem(h));
  items.push(...noteItem(h), cmd(h, { kind: 'askClaude' }, 'spark', 'Ask Claude about this'), ...harmonizeItem(h), sep, {
    kind: 'submenu',
    icon: 'article',
    label: 'Bar',
    items: editBarMenu(h),
  });
  return items;
}

/** Right-click on a bar's empty space, and the "Bar" submenu of the note menu. */
export function editBarMenu(h: EditMenuHost): MenuItem[] {
  return [
    cmd(h, { kind: 'insertBar', where: 'before' }, 'loopStart'),
    cmd(h, { kind: 'insertBar', where: 'after' }, 'loopEnd'),
    cmd(h, { kind: 'duplicateBar' }, 'duplicate'),
    cmd(h, { kind: 'deleteBar' }, 'delete'),
    sep,
    cmd(h, { kind: 'selectAll' }, 'select', 'Select bar (again: section)'),
    cmd(h, { kind: 'paste' }, 'paste', undefined, h.hasClip ? undefined : 'nothing copied yet'),
    sep,
    // They are all in the details, under the bar.
    properties(h, 'tempo', 'Tempo, meter, marker'),
    cmd(h, { kind: 'loopSelection' }, 'loop', 'Loop this bar'),
    playItem(h),
    ...noteItem(h),
    ...harmonizeItem(h),
  ];
}
