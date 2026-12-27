import type { SongEntry } from '../library/library.ts';
import { LIBRARY_SORTS, type LibrarySort } from '../settings/settings.ts';
import type { Action } from '../shortcuts/shortcuts.ts';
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
  /** The key of an action, as the user has set it. */
  key?: (a: Action) => string;
  /** Its title, artist, tempo; its tracks. For songs that can be edited. */
  songInfo?: (e: SongEntry) => void | Promise<unknown>;
  tracksAndTuning?: (e: SongEntry) => void | Promise<unknown>;
  /** Why those two can't be opened now. */
  editBlocker?: string;
  startRename(e: SongEntry): void;
  removeSong(e: SongEntry): void | Promise<unknown>;
  /** Present only where .fretline bundles can be written. */
  openShare?: (e: SongEntry) => void | Promise<unknown>;
  /** Export as Guitar Pro, MIDI, …: every song, shared ones and demos too. Present where files can be saved. */
  openExport?: (e: SongEntry) => void;
  makeShared(e: SongEntry): void | Promise<unknown>;
  /** Open the song, then show its history. Undefined when the library keeps none. */
  showHistory?: (e: SongEntry) => void | Promise<unknown>;
  /** Make a copy of an own song, with its takes. Present where songs can be saved. */
  copyOwn?: (e: SongEntry) => void | Promise<unknown>;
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
  settings(): void;
  shortcuts(): void;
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

const sep: MenuItem = { kind: 'separator' };

/**
 * A song's menu: the same from its name in the top bar and from ⋯ or a right-click in a list. What doesn't apply to the
 * song is left out. Leaving a band can't be undone: a second step of the menu says what it does.
 */
export function songMenu(h: LibraryMenuHost, e: SongEntry): MenuItem[] {
  const shared = e.source === 'shared';
  const demo = e.source === 'builtin';
  const own = !shared && !demo;
  const json = e.format === 'json';
  const items: MenuItem[] = [];
  const add = (when: unknown, item: MenuItem) => void (when && items.push(item));
  const editable = json && !demo;
  add(editable && h.songInfo, {
    kind: 'action',
    icon: 'info',
    label: 'Song info',
    disabled: h.editBlocker,
    run: () => void h.songInfo!(e),
  });
  add(own, { kind: 'action', icon: 'rename', label: 'Rename', run: () => h.startRename(e) });
  add(own && json && h.editTags, { kind: 'action', icon: 'tag', label: 'Tags', run: () => h.editTags!(e) });
  add(editable && h.tracksAndTuning, {
    kind: 'action',
    icon: 'guitar',
    label: 'Tracks and tuning',
    disabled: h.editBlocker,
    run: () => void h.tracksAndTuning!(e),
  });
  add(editable && h.showHistory, {
    kind: 'action',
    icon: 'history',
    label: 'History',
    shortcut: h.key?.('history'),
    run: () => void h.showHistory!(e),
  });
  items.push(sep);
  add(own && (json || h.openShare), {
    kind: 'submenu',
    icon: 'share',
    label: 'Share',
    items: shareMenu({ ...h, openExport: undefined }, e),
  });
  add(shared && h.canInvite(e), { kind: 'action', icon: 'invite', label: 'Copy invite link', run: () => void h.invite(e) });
  add(h.openExport, { kind: 'action', icon: 'export', label: 'Export', shortcut: h.key?.('exportSong'), run: () => h.openExport!(e) });
  const copy = shared ? h.copyShared : demo ? h.copyDemo : json ? h.copyOwn : undefined;
  add(copy, { kind: 'action', icon: 'copy', label: 'Make a copy', run: () => void copy!(e) });
  add(own && h.reveal, { kind: 'action', icon: 'folder', label: 'Show in folder', run: () => void h.reveal!(e) });
  items.push(
    sep,
    { kind: 'action', icon: 'settings', label: 'Settings', run: () => h.settings() },
    { kind: 'action', icon: 'keyboard', label: 'Shortcuts', shortcut: h.key?.('help'), run: () => h.shortcuts() },
    sep,
  );
  add(shared, {
    kind: 'submenu',
    icon: 'leave',
    danger: true,
    label: 'Leave shared song',
    items: [{ kind: 'action', icon: 'leave', danger: true, label: h.leaveWords(e), run: () => void h.leave(e) }],
  });
  add(demo, { kind: 'action', icon: 'eyeOff', label: 'Hide demo songs', run: () => h.setShowExamples(false) });
  add(own, { kind: 'action', icon: 'delete', danger: true, label: 'Remove from library', run: () => void h.removeSong(e) });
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
      icon: 'invite',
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
    items.push({
      kind: 'action',
      icon: 'folder',
      label: 'As a file',
      disabled: demo || shared ? copyFirst : undefined,
      run: () => void h.openShare!(e),
    });
  if (h.openExport) items.push({ kind: 'action', icon: 'export', label: 'For another app', run: () => h.openExport!(e) });
  return items;
}

/** Right-click beside the songs, and the ⋯ button of All songs. */
export function libraryBackgroundMenu(h: LibraryMenuHost): MenuItem[] {
  const items: MenuItem[] = [{ kind: 'action', icon: 'import', label: 'Import', shortcut: h.key?.('importFile'), run: () => h.pickFile() }];
  if (h.newSong) items.push({ kind: 'action', icon: 'add', label: 'New song', shortcut: h.key?.('newSong'), run: () => h.newSong!() });
  if (h.backup) items.push({ kind: 'action', icon: 'backup', label: 'Back up all songs', run: () => h.backup!() });
  items.push(
    { kind: 'separator' },
    { kind: 'submenu', icon: 'sort', label: 'Sort by', items: sortItems(h) },
    { ...demosItem(h), icon: 'eye' },
  );
  return items;
}

/** The Sort button of Home. */
export function homeSortMenu(h: LibraryMenuHost): MenuItem[] {
  return [...sortItems(h), { kind: 'separator' }, demosItem(h)];
}

const sortItems = (h: LibraryMenuHost): MenuItem[] =>
  LIBRARY_SORTS.map((s) => ({ kind: 'check', label: SORT_LABELS[s], checked: h.sort === s, run: () => h.setSort(s) }));
const demosItem = (h: LibraryMenuHost): Extract<MenuItem, { kind: 'check' }> => ({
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
      icon: 'invite',
      label: song ? `Start a band with ${song.title}` : 'Start a band',
      disabled: song ? undefined : 'write or import a song first',
      run: () => song && void h.makeShared(song),
    },
    { kind: 'action', icon: 'link', label: 'Join with a link', run: () => h.join() },
  ];
}
