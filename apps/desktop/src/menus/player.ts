/** The menus of an open song: the part you play, Edit, how the tab looks, and a right-click on a bar in Play. */
import type { ViewMode } from '../settings/settings.ts';
import type { Action } from '../shortcuts/shortcuts.ts';
import type { PartKind } from '../player/parts.ts';
import type { MenuItem } from './menu.ts';

const sep: MenuItem = { kind: 'separator' };

export interface PartRow {
  index: number;
  name: string;
  kind: PartKind;
  /** "E standard". */
  tuning: string;
  mine: boolean;
}

/** "You play": one line per track. `too`: whether the others of a kind are drawn as well, for those there are. */
export function partMenu(h: {
  tracks: readonly PartRow[];
  too: Partial<Record<'bass' | 'drums', boolean>>;
  play(index: number): void;
  show(kind: 'bass' | 'drums', on: boolean): void;
}): MenuItem[] {
  return [
    { kind: 'heading', label: 'You play' },
    ...h.tracks.map((t): MenuItem => ({
      kind: 'check',
      icon: t.kind,
      label: t.name,
      note: t.tuning || undefined,
      checked: t.mine,
      run: () => h.play(t.index),
    })),
    sep,
    ...(['bass', 'drums'] as const).flatMap((kind): MenuItem[] => {
      const on = h.too[kind];
      return on === undefined
        ? []
        : [{ kind: 'check', as: 'switch', icon: 'showToo', label: `Show ${kind} too`, checked: on, run: () => h.show(kind, !on) }];
    }),
  ];
}

/** The arrow beside Edit: which track. */
export function editMenu(h: {
  tracks: readonly Pick<PartRow, 'index' | 'name' | 'kind'>[];
  /** The track being edited now, if any, and the one that was last. */
  editing: number | null;
  last: number | null;
  /** Why nothing can be edited now. */
  blocker: string | null;
  /** Edit works on a copy of this song. */
  copy: boolean;
  edit(index: number): void;
  setup(): void;
}): MenuItem[] {
  if (h.blocker) return [{ kind: 'action', icon: 'edit', label: 'Edit', disabled: h.blocker, run: () => {} }];
  return [
    ...(h.copy ? [{ kind: 'heading' as const, label: 'You edit a copy' }] : []),
    ...h.tracks.map((t): MenuItem => ({
      kind: 'check',
      as: 'one',
      icon: t.kind,
      label: t.name,
      note: h.editing === t.index ? 'editing' : h.editing === null && h.last === t.index ? 'last edited' : undefined,
      checked: h.editing === t.index,
      run: () => h.edit(t.index),
    })),
    ...(h.copy ? [] : [sep, { kind: 'action' as const, icon: 'add' as const, label: 'Add or change tracks', run: () => h.setup() }]),
  ];
}

export const VIEW_NAMES: Record<ViewMode, string> = { page: 'Page', horizontal: 'Strip', highway: 'Highway' };

/** How the tab looks. */
export function viewMenu(h: {
  view: ViewMode;
  editing: boolean;
  fretboard: boolean;
  stringColours: boolean;
  key?: (a: Action) => string;
  setView(v: ViewMode): void;
  toggleFretboard(): void;
  toggleStringColours(): void;
}): MenuItem[] {
  return [
    ...(Object.keys(VIEW_NAMES) as ViewMode[]).map((v): MenuItem => ({
      kind: 'check',
      as: 'one',
      tile: v,
      label: VIEW_NAMES[v],
      checked: v === h.view,
      disabled: v === 'highway' && h.editing ? 'only in Play' : undefined,
      run: () => h.setView(v),
    })),
    sep,
    {
      kind: 'check',
      as: 'switch',
      icon: 'fretboard',
      label: 'Fretboard',
      shortcut: h.key?.('fretboard'),
      checked: h.fretboard,
      run: () => h.toggleFretboard(),
    },
    { kind: 'check', as: 'switch', icon: 'palette', label: 'String colours', checked: h.stringColours, run: () => h.toggleStringColours() },
  ];
}

/** Right-click on a bar in Play. */
export function playBarMenu(h: {
  /** Played bar, from 0. */
  bar: number;
  /** The part of the song it is in, on its colour. */
  part: { name: string; color: string } | null;
  key?: (a: Action) => string;
  playFrom(): void;
  loopBar(): void;
  loopPart(): void;
  startLoop(): void;
  endLoop(): void;
  /** Not there when the editor is off. */
  edit?: () => void;
  editBlocker?: string;
  /** Not there for a song without a band. */
  note?: () => void;
}): MenuItem[] {
  return [
    { kind: 'heading', label: `Bar ${h.bar + 1}`, part: h.part ?? undefined },
    { kind: 'action', icon: 'play', label: 'Play from here', run: () => h.playFrom() },
    { kind: 'action', icon: 'loop', label: 'Loop this bar', run: () => h.loopBar() },
    ...(h.part
      ? [
          {
            kind: 'action' as const,
            icon: 'loop' as const,
            label: `Loop ${h.part.name}`,
            shortcut: h.key?.('loopToggle'),
            run: () => h.loopPart(),
          },
        ]
      : []),
    { kind: 'action', icon: 'loopStart', label: 'Start the loop here', shortcut: h.key?.('loopStart'), run: () => h.startLoop() },
    { kind: 'action', icon: 'loopEnd', label: 'End the loop here', shortcut: h.key?.('loopEnd'), run: () => h.endLoop() },
    sep,
    ...(h.edit
      ? [
          {
            kind: 'action' as const,
            icon: 'edit' as const,
            label: 'Edit from here',
            shortcut: h.key?.('editMode'),
            disabled: h.editBlocker,
            run: () => h.edit!(),
          },
        ]
      : []),
    ...(h.note ? [{ kind: 'action' as const, icon: 'note' as const, label: 'Add a note for the band', run: () => h.note!() }] : []),
  ];
}
