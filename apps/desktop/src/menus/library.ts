import type { SongEntry } from '../library/library.ts';
import { LIBRARY_SORTS, type LibrarySort } from '../settings/settings.ts';
import type { MenuItem } from './menu.ts';

export const SORT_LABELS: Record<LibrarySort, string> = {
  newest: 'Newest',
  practiced: 'Last practiced',
  title: 'Title',
  difficulty: 'Difficulty',
};

/** What the library menus need from the app and the Library component (kept small so tests can fake it). */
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
  copyShared(e: SongEntry): void | Promise<unknown>;
  askLeave(e: SongEntry): void;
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

export function songRowMenu(h: LibraryMenuHost, e: SongEntry): MenuItem[] {
  const items: MenuItem[] = [{ kind: 'action', label: 'Open', run: () => void h.open(e) }];
  const exportItem: MenuItem[] = h.openExport ? [{ kind: 'action', label: 'Export…', run: () => h.openExport!(e) }] : [];
  if (e.source === 'shared') {
    items.push(
      { kind: 'separator' },
      { kind: 'action', label: 'Copy invite link', run: () => void h.invite(e) },
      { kind: 'action', label: 'Make a copy in my library', run: () => void h.copyShared(e) },
      ...exportItem,
      { kind: 'separator' },
      { kind: 'action', label: 'Leave shared song…', run: () => h.askLeave(e) },
    );
    return items;
  }
  if (e.source === 'builtin') {
    if (h.copyDemo) items.push({ kind: 'action', label: 'Make a copy to edit', run: () => void h.copyDemo!(e) });
    items.push(...exportItem, { kind: 'separator' }, { kind: 'action', label: 'Hide demo songs', run: () => h.setShowExamples(false) });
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

/** Right-click on the list background. */
export function libraryBackgroundMenu(h: LibraryMenuHost): MenuItem[] {
  const items: MenuItem[] = [{ kind: 'action', label: 'Import…', shortcut: undefined, run: () => h.pickFile() }];
  if (h.newSong) items.push({ kind: 'action', label: 'New song', run: () => h.newSong!() });
  if (h.backup) items.push({ kind: 'action', label: 'Back up all songs…', run: () => h.backup!() });
  items.push(
    { kind: 'separator' },
    {
      kind: 'submenu',
      label: 'Sort by',
      items: LIBRARY_SORTS.map((s): MenuItem => ({ kind: 'check', label: SORT_LABELS[s], checked: h.sort === s, run: () => h.setSort(s) })),
    },
    { kind: 'check', label: 'Show demo songs', checked: h.showExamples, run: () => h.setShowExamples(!h.showExamples) },
  );
  return items;
}
