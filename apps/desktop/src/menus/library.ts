import type { SongEntry } from '../library/library.ts';
import { LIBRARY_SORTS, type LibrarySort } from '../settings/settings.ts';
import type { MenuItem } from './menu.ts';

export const SORT_LABELS: Record<LibrarySort, string> = {
  newest: 'Newest',
  practiced: 'Last played',
  title: 'Title',
  key: 'Key',
  tempo: 'Tempo',
  difficulty: 'Level',
};

/** What the songs' menus need from the app and from where they are opened (kept small so tests can fake it). */
export interface LibraryMenuHost {
  open(e: SongEntry): void | Promise<unknown>;
  startRename(e: SongEntry): void;
  removeSong(e: SongEntry): void | Promise<unknown>;
  /** Present only where .fretline bundles can be written. */
  openShare?: (e: SongEntry) => void | Promise<unknown>;
  /** Export as Guitar Pro, MIDI, …: every song, shared ones and demos too. Present where files can be saved. */
  openExport?: (e: SongEntry) => void;
  makeShared(e: SongEntry): void | Promise<unknown>;
  /** Open the song, then show its history. Undefined when the library keeps none. */
  showHistory?: (e: SongEntry) => void | Promise<unknown>;
  /** Make an editable copy of a demo song. Undefined when the editor is off. */
  copyDemo?: (e: SongEntry) => void | Promise<unknown>;
  /** Present only where tags can be written. */
  editTags?: (e: SongEntry) => void;
  /** Present only on the desktop app. */
  reveal?: (e: SongEntry) => void | Promise<unknown>;
  invite(e: SongEntry): void | Promise<unknown>;
  /** False for a listener, and where this device is shut out: the server would refuse. */
  canInvite(e: SongEntry): boolean;
  copyShared(e: SongEntry): void | Promise<unknown>;
  leave(e: SongEntry): void | Promise<unknown>;
  /** What leaving the song does: "Leave the band (3 songs)", "Delete it for everyone". */
  leaveWords(e: SongEntry): string;
  pickFile(): void;
  /** Browser build: back up every song to one file (Settings → Backup). */
  backup?: () => void;
  /** Present only when the song editor is enabled. */
  newSong?: () => void;
  sort: LibrarySort;
  setSort(s: LibrarySort): void;
  showExamples: boolean;
  setShowExamples(on: boolean): void;
}

/**
 * A song's menu, from its row in a list or, with `inSong`, from its name in the top bar. There it is open already, and what
 * is about the list is left out. Leaving can't be undone: a second step of the menu says what it does.
 */
export function songRowMenu(h: LibraryMenuHost, e: SongEntry, inSong = false): MenuItem[] {
  const items: MenuItem[] = inSong ? [] : [{ kind: 'action', label: 'Open', run: () => void h.open(e) }];
  const exportItem: MenuItem[] = h.openExport ? [{ kind: 'action', label: 'Export…', run: () => h.openExport!(e) }] : [];
  if (e.source === 'shared') {
    items.push(
      { kind: 'separator' },
      ...(h.canInvite(e) ? [{ kind: 'action' as const, label: 'Copy invite link', run: () => void h.invite(e) }] : []),
      { kind: 'action', label: 'Make a copy in my library', run: () => void h.copyShared(e) },
      ...exportItem,
      { kind: 'separator' },
      { kind: 'submenu', label: 'Leave shared song…', items: [{ kind: 'action', label: h.leaveWords(e), run: () => void h.leave(e) }] },
    );
    return items;
  }
  if (e.source === 'builtin') {
    if (h.copyDemo) items.push({ kind: 'action', label: 'Make a copy to edit', run: () => void h.copyDemo!(e) });
    items.push(...exportItem);
    if (!inSong) items.push({ kind: 'separator' }, { kind: 'action', label: 'Hide demo songs', run: () => h.setShowExamples(false) });
    return items;
  }
  items.push({ kind: 'action', label: 'Rename…', run: () => h.startRename(e) });
  if (h.editTags && e.format === 'json') items.push({ kind: 'action', label: 'Edit tags…', run: () => h.editTags!(e) });
  if (h.showHistory && e.format === 'json') items.push({ kind: 'action', label: 'History…', run: () => void h.showHistory!(e) });
  if (h.reveal) items.push({ kind: 'action', label: 'Show in folder', run: () => void h.reveal!(e) });
  if (h.openExport || h.openShare || e.format === 'json') items.push({ kind: 'separator' });
  items.push(...exportItem);
  if (h.openShare) items.push({ kind: 'action', label: 'Share as .fretline…', run: () => void h.openShare!(e) });
  if (e.format === 'json') items.push({ kind: 'action', label: 'Make shared', run: () => void h.makeShared(e) });
  items.push({ kind: 'separator' }, { kind: 'action', label: 'Remove from library', run: () => void h.removeSong(e) });
  return items;
}

/** Share in the top bar: the ways there are to give the open song to someone. One that can't be used yet says what to do first. */
export function shareMenu(h: LibraryMenuHost, e: SongEntry): MenuItem[] {
  const shared = e.source === 'shared';
  const demo = e.source === 'builtin';
  const copyFirst = 'make a copy first';
  const items: MenuItem[] = [
    {
      kind: 'action',
      label: 'With your band',
      disabled: demo
        ? copyFirst
        : shared
          ? h.canInvite(e)
            ? undefined
            : 'you can’t invite to this band'
          : e.format === 'json'
            ? undefined
            : 'edit it once first',
      run: () => void (shared ? h.invite(e) : h.makeShared(e)),
    },
  ];
  if (h.openShare)
    items.push({ kind: 'action', label: 'As a file', disabled: demo || shared ? copyFirst : undefined, run: () => void h.openShare!(e) });
  if (h.openExport) items.push({ kind: 'action', label: 'For another app', run: () => h.openExport!(e) });
  return items;
}

/** Right-click beside the songs, and the ⋯ button of All songs. */
export function libraryBackgroundMenu(h: LibraryMenuHost): MenuItem[] {
  const items: MenuItem[] = [{ kind: 'action', label: 'Import…', shortcut: undefined, run: () => h.pickFile() }];
  if (h.newSong) items.push({ kind: 'action', label: 'New song', run: () => h.newSong!() });
  if (h.backup) items.push({ kind: 'action', label: 'Back up all songs…', run: () => h.backup!() });
  items.push({ kind: 'separator' }, { kind: 'submenu', label: 'Sort by', items: sortItems(h) }, demosItem(h));
  return items;
}

/** The Sort button of Home. */
export function homeSortMenu(h: LibraryMenuHost): MenuItem[] {
  return [...sortItems(h), { kind: 'separator' }, demosItem(h)];
}

const sortItems = (h: LibraryMenuHost): MenuItem[] =>
  LIBRARY_SORTS.map((s) => ({ kind: 'check', label: SORT_LABELS[s], checked: h.sort === s, run: () => h.setSort(s) }));
const demosItem = (h: LibraryMenuHost): MenuItem => ({
  kind: 'check',
  label: 'Show demo songs',
  checked: h.showExamples,
  run: () => h.setShowExamples(!h.showExamples),
});

/** Start or join a band, in the navigation. `song`: the one a new band would start with. */
export function bandMenu(h: Pick<LibraryMenuHost, 'makeShared'> & { join: () => void }, song: SongEntry | undefined): MenuItem[] {
  return [
    {
      kind: 'action',
      label: song ? `Start a band with ${song.title}` : 'Start a band',
      disabled: song ? undefined : 'write or import a song first',
      run: () => song && void h.makeShared(song),
    },
    { kind: 'action', label: 'Join with a link', run: () => h.join() },
  ];
}
