import { describe, expect, test } from 'bun:test';
import { clampPosition, isMenuKey, keepsNativeMenu, step, tidy, typeahead, type MenuItem } from '../src/menus/menu.ts';
import { libraryBackgroundMenu, songRowMenu, type LibraryMenuHost } from '../src/menus/library.ts';
import { parseTagInput, type SongEntry } from '../src/library/library.ts';
import { editCommandFor } from '../src/editor/keys.ts';

const act = (label: string, disabled?: string): MenuItem => ({ kind: 'action', label, run: () => {}, disabled });
const sep: MenuItem = { kind: 'separator' };

describe('menu model', () => {
  test('tidy drops leading, trailing and doubled separators', () => {
    expect(tidy([sep, act('a'), sep, sep, act('b'), sep]).map((i) => i.kind)).toEqual(['action', 'separator', 'action']);
    expect(tidy([sep])).toEqual([]);
  });

  test('step skips separators, wraps, and keeps disabled items focusable', () => {
    const items = [act('a'), sep, act('b', 'nope'), sep];
    expect(step(items, -1, 1)).toBe(0);
    expect(step(items, -1, -1)).toBe(2);
    expect(step(items, 0, 1)).toBe(2);
    expect(step(items, 2, 1)).toBe(0);
    expect(step([sep], -1, 1)).toBe(-1);
  });

  test('typeahead finds by prefix and cycles one repeated letter', () => {
    const items = [act('Open'), act('Rename'), act('Remove')];
    expect(typeahead(items, 0, 'r')).toBe(1);
    expect(typeahead(items, 1, 'r')).toBe(2);
    expect(typeahead(items, 2, 'r')).toBe(1);
    expect(typeahead(items, 0, 'rem')).toBe(2);
    expect(typeahead(items, 0, 'z')).toBe(-1);
  });

  test('clampPosition flips at the edges and stays inside', () => {
    expect(clampPosition(10, 10, 100, 50, 800, 600)).toEqual({ left: 10, top: 10 });
    expect(clampPosition(790, 590, 100, 50, 800, 600)).toEqual({ left: 690, top: 540 });
    expect(clampPosition(5, 5, 900, 700, 800, 600)).toEqual({ left: 4, top: 4 });
  });

  test('native menu is kept for text fields and contentEditable, not for buttons', () => {
    const el = (tagName: string, extra: object = {}) => ({ tagName, ...extra }) as unknown as EventTarget;
    expect(keepsNativeMenu(el('INPUT', { type: 'search' }))).toBe(true);
    expect(keepsNativeMenu(el('TEXTAREA'))).toBe(true);
    expect(keepsNativeMenu(el('DIV', { isContentEditable: true }))).toBe(true);
    expect(keepsNativeMenu(el('INPUT', { type: 'checkbox' }))).toBe(false);
    expect(keepsNativeMenu(el('BUTTON'))).toBe(false);
    expect(keepsNativeMenu(null)).toBe(false);
  });

  test('Menu key and Shift+F10 open a menu, plain F10 does not', () => {
    const k = (key: string, shiftKey = false) => ({ key, shiftKey, ctrlKey: false, altKey: false, metaKey: false });
    expect(isMenuKey(k('ContextMenu'))).toBe(true);
    expect(isMenuKey(k('F10', true))).toBe(true);
    expect(isMenuKey(k('F10'))).toBe(false);
  });
});

const entry = (over: Partial<SongEntry>): SongEntry => ({
  id: 'x',
  title: 'X',
  tags: [],
  author: 'user',
  format: 'json',
  source: 'imported',
  addedAt: 1,
  ...over,
});
const labels = (items: MenuItem[]) => items.filter((i) => i.kind !== 'separator').map((i) => (i as { label: string }).label);

function host(over: Partial<LibraryMenuHost> = {}): LibraryMenuHost & { calls: string[] } {
  const calls: string[] = [];
  const h: LibraryMenuHost & { calls: string[] } = {
    calls,
    open: (e) => void calls.push(`open ${e.id}`),
    startRename: (e) => void calls.push(`rename ${e.id}`),
    removeSong: (e) => void calls.push(`remove ${e.id}`),
    makeShared: (e) => void calls.push(`share-online ${e.id}`),
    invite: (e) => void calls.push(`invite ${e.id}`),
    copyShared: (e) => void calls.push(`copy-shared ${e.id}`),
    askLeave: (e) => void calls.push(`leave ${e.id}`),
    pickFile: () => void calls.push('import'),
    sort: 'newest',
    setSort: (s) => void calls.push(`sort ${s}`),
    showExamples: true,
    setShowExamples: (on) => void calls.push(`examples ${on}`),
    ...over,
  };
  return h;
}
const run = (items: MenuItem[], label: string) => {
  const it = items.find((i) => i.kind !== 'separator' && i.label === label);
  if (it && it.kind !== 'separator' && it.kind !== 'submenu') it.run();
};

describe('library menus', () => {
  test('an imported Fretline song gets rename, share, make shared and remove', () => {
    const h = host({ openShare: () => {}, showHistory: () => {} });
    const items = songRowMenu(h, entry({ id: 'a' }));
    expect(labels(items)).toEqual(['Open', 'Rename…', 'History…', 'Share as .fretline…', 'Make shared', 'Remove from library']);
    run(items, 'Rename…');
    run(items, 'Remove from library');
    expect(h.calls).toEqual(['rename a', 'remove a']);
  });

  test('other formats cannot be made shared or have a history; no bundle support hides Share', () => {
    const items = songRowMenu(host({ showHistory: () => {} }), entry({ format: 'gp' }));
    expect(labels(items)).toEqual(['Open', 'Rename…', 'Remove from library']);
  });

  test('demos offer a copy (when the editor is on) and hiding examples, never rename or remove', () => {
    const demo = entry({ source: 'builtin' });
    expect(labels(songRowMenu(host(), demo))).toEqual(['Open', 'Hide example songs']);
    const h = host({ copyDemo: () => {} });
    const items = songRowMenu(h, demo);
    expect(labels(items)).toEqual(['Open', 'Make a copy to edit', 'Hide example songs']);
    run(items, 'Hide example songs');
    expect(h.calls).toEqual(['examples false']);
  });

  test('a shared song asks before leaving', () => {
    const h = host();
    const items = songRowMenu(h, entry({ id: 's', source: 'shared' }));
    expect(labels(items)).toEqual(['Open', 'Copy invite link', 'Make a copy in my library', 'Leave shared song…']);
    run(items, 'Leave shared song…');
    expect(h.calls).toEqual(['leave s']);
  });

  test('background menu: import, optional new song, sort radios, example toggle', () => {
    const h = host({ sort: 'title', newSong: () => {} });
    const items = libraryBackgroundMenu(h);
    expect(labels(items)).toEqual(['Import…', 'New song', 'Sort by', 'Show example songs']);
    const sort = items.find((i) => i.kind === 'submenu');
    expect(sort?.kind === 'submenu' && sort.items.map((i) => i.kind === 'check' && i.checked)).toEqual([false, false, true, false]);
    run(items, 'Show example songs');
    expect(h.calls).toEqual(['examples false']);
    expect(labels(libraryBackgroundMenu(host()))).not.toContain('New song');
  });
});

describe('tags, reveal and the small commands', () => {
  test('parseTagInput trims, drops #, de-duplicates ignoring case and caps the count', () => {
    expect(parseTagInput(' riff, #Drop C# ,RIFF,, slow\nexercise ')).toEqual(['riff', 'Drop C#', 'slow', 'exercise']);
    expect(parseTagInput('')).toEqual([]);
    expect(parseTagInput(Array.from({ length: 30 }, (_, i) => `t${i}`).join(','))).toHaveLength(20);
  });

  test('Edit tags and Show in folder appear only where supported', () => {
    const base = songRowMenu(host(), entry({}));
    expect(labels(base)).not.toContain('Edit tags…');
    expect(labels(base)).not.toContain('Show in folder');
    const h = host({ editTags: () => {}, reveal: () => {} });
    const items = songRowMenu(h, entry({ id: 'a' }));
    expect(labels(items)).toEqual(['Open', 'Rename…', 'Edit tags…', 'Show in folder', 'Make shared', 'Remove from library']);
    run(items, 'Show in folder');
    expect(labels(songRowMenu(h, entry({ format: 'gp' })))).not.toContain('Edit tags…');
  });

  test('Ctrl+Shift+D duplicates the bar, Ctrl+D still the selection', () => {
    const key = (shiftKey: boolean) => ({ key: 'd', code: 'KeyD', ctrlKey: true, metaKey: false, shiftKey, altKey: false });
    expect(editCommandFor(key(true))?.kind).toBe('duplicateBar');
    expect(editCommandFor(key(false))?.kind).toBe('duplicateSelection');
  });
});
