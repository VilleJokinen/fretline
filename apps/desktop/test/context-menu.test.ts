import { describe, expect, test } from 'bun:test';
import { clampPosition, hangFrom, isMenuKey, keepsNativeMenu, step, tidy, typeahead, type MenuItem } from '../src/menus/menu.ts';
import { bandMenu } from '../src/menus/band.ts';
import { homeSortMenu, libraryBackgroundMenu, shareMenu, songMenu, type LibraryMenuHost } from '../src/menus/library.ts';
import { parseTagInput, type SongEntry } from '../src/library/library.ts';
import { editCommandFor } from '../src/editor/keys.ts';
import {
  editBarMenu,
  editBarMore,
  editPartMenu,
  loudnessMenu,
  editMoreMenu,
  editNoteMenu,
  editRow,
  type EditMenuHost,
} from '../src/menus/edit.ts';
import { editMenu, partMenu, playBarMenu, viewMenu } from '../src/menus/player.ts';
import { myPart, othersOf, partKind, playPart, showToo, type PartTrack } from '../src/player/parts.ts';
import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../src/shortcuts/shortcuts.ts';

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

  test('a menu hangs under its button, and over it or from its right edge where there is no room', () => {
    const button = (left: number, top: number) => ({ left, top, right: left + 60, bottom: top + 30 });
    expect(hangFrom(button(10, 10), 100, 50, 800, 600)).toEqual({ left: 10, top: 46 });
    expect(hangFrom(button(730, 10), 100, 50, 800, 600)).toEqual({ left: 690, top: 46 });
    expect(hangFrom(button(10, 560), 100, 50, 800, 600)).toEqual({ left: 10, top: 504 });
    expect(hangFrom(button(10, 10), 900, 700, 800, 600)).toEqual({ left: 4, top: 4 });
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
    settings: () => void calls.push('settings'),
    shortcuts: () => void calls.push('shortcuts'),
    startRename: (e) => void calls.push(`rename ${e.id}`),
    removeSong: (e) => void calls.push(`remove ${e.id}`),
    makeShared: (e) => void calls.push(`share-online ${e.id}`),
    invite: (e) => void calls.push(`invite ${e.id}`),
    canInvite: () => true,
    copyShared: (e) => void calls.push(`copy-shared ${e.id}`),
    leave: (e) => void calls.push(`leave ${e.id}`),
    leaveWords: () => 'Leave the band (2 songs)',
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
  if (it?.kind === 'action' || it?.kind === 'check') it.run();
};

/** Every line of a menu: its words, its key, and why it can't be used. */
const lines = (items: MenuItem[]): string[] =>
  items.map((i) => {
    if (i.kind === 'separator') return '-';
    const key = 'shortcut' in i && i.shortcut ? ` [${i.shortcut}]` : '';
    const why = 'disabled' in i && i.disabled ? ` (${i.disabled})` : '';
    return `${i.label}${key}${why}${i.kind === 'submenu' ? ' >' : ''}`;
  });
/** All lines of a group have a drawing or none has, in every submenu too. */
function evenIcons(items: MenuItem[]): void {
  let group: boolean[] = [];
  const same = () => {
    expect(new Set(group).size).toBeLessThanOrEqual(1);
    group = [];
  };
  for (const i of items) {
    if (i.kind === 'separator') same();
    else if (i.kind !== 'heading' && !('tile' in i && i.tile)) group.push(!!i.icon);
    if (i.kind === 'submenu') evenIcons(i.items);
  }
  same();
}
const full = (over: Partial<LibraryMenuHost> = {}) =>
  host({
    key: (a) => bindingLabel(DEFAULT_SHORTCUTS[a]),
    songInfo: () => {},
    tracksAndTuning: () => {},
    openShare: () => {},
    openExport: () => {},
    showHistory: () => {},
    copyOwn: () => {},
    copyDemo: () => {},
    editTags: () => {},
    reveal: () => {},
    backup: () => {},
    newSong: () => {},
    ...over,
  });

describe('library menus', () => {
  test('an own song: every line with its key', () => {
    const h = full();
    const items = tidy(songMenu(h, entry({ id: 'a' })));
    expect(lines(items)).toEqual([
      'Song info',
      'Rename',
      'Tags',
      'Tracks and tuning',
      'History [Ctrl+Shift+H]',
      '-',
      'Share >',
      'Export [Ctrl+Shift+E]',
      'Make a copy',
      'Show in folder',
      '-',
      'Settings',
      'Shortcuts [F1]',
      '-',
      'Remove from library',
    ]);
    evenIcons(items);
    const share = items.find((i) => i.kind === 'submenu');
    expect(share?.kind === 'submenu' && lines(share.items)).toEqual(['With your band', 'As a file']);
    run(items, 'Rename');
    run(items, 'Settings');
    run(items, 'Shortcuts');
    run(items, 'Remove from library');
    expect(h.calls).toEqual(['rename a', 'settings', 'shortcuts', 'remove a']);
    expect(items.at(-1)).toMatchObject({ danger: true });
  });

  test('where a song can’t be edited now, its info and tracks say why', () => {
    const items = songMenu(full({ editBlocker: () => 'needs a larger screen', historyBlocker: () => 'needs a connection' }), entry({}));
    expect(lines(items)).toContain('Song info (needs a larger screen)');
    expect(lines(items)).toContain('Tracks and tuning (needs a larger screen)');
    expect(lines(items)).toContain('History [Ctrl+Shift+H] (needs a connection)');
  });

  test('a file of another app has no info, tags, tracks, history or copy; the browser version has no folder', () => {
    expect(lines(tidy(songMenu(full({ reveal: undefined }), entry({ format: 'gp' }))))).toEqual([
      'Rename',
      '-',
      'Share >',
      'Export [Ctrl+Shift+E]',
      '-',
      'Settings',
      'Shortcuts [F1]',
      '-',
      'Remove from library',
    ]);
    expect(labels(songMenu(host(), entry({ format: 'gp' })))).toEqual(['Rename', 'Settings', 'Shortcuts', 'Remove from library']);
  });

  test('a demo offers a copy and hiding the demos, never rename or remove', () => {
    const h = full();
    const items = tidy(songMenu(h, entry({ id: 'd', source: 'builtin' })));
    expect(lines(items)).toEqual(['Export [Ctrl+Shift+E]', 'Make a copy', '-', 'Settings', 'Shortcuts [F1]', '-', 'Hide demo songs']);
    evenIcons(items);
    run(items, 'Hide demo songs');
    expect(h.calls).toEqual(['examples false']);
    expect(labels(songMenu(full({ copyDemo: undefined }), entry({ source: 'builtin' })))).not.toContain('Make a copy');
  });

  test('a shared song: invite, copy, and leaving as a second step that says what it does', () => {
    const h = full();
    const items = tidy(songMenu(h, entry({ id: 's', source: 'shared' })));
    expect(lines(items)).toEqual([
      'Song info',
      'Tracks and tuning',
      'History [Ctrl+Shift+H]',
      '-',
      'Copy invite link',
      'Export [Ctrl+Shift+E]',
      'Make a copy',
      '-',
      'Settings',
      'Shortcuts [F1]',
      '-',
      'Leave shared song >',
    ]);
    evenIcons(items);
    run(items, 'Make a copy');
    const leave = items.at(-1)!;
    run(leave.kind === 'submenu' ? leave.items : [], 'Leave the band (2 songs)');
    expect(h.calls).toEqual(['copy-shared s', 'leave s']);
  });

  test('no invite link where the server wouldn’t make one', () => {
    const band = entry({ id: 's', source: 'shared' });
    expect(labels(songMenu(host(), band))).toContain('Copy invite link');
    expect(labels(songMenu(host({ canInvite: () => false }), band))).not.toContain('Copy invite link');
    expect(shareMenu(host({ canInvite: () => false }), band)[0]).toMatchObject({ disabled: expect.any(String) });
  });

  test('every song can be exported: own songs of any format, demos and shared songs', () => {
    const h = host({ openExport: (e) => void h.calls.push(`export ${e.id}`) });
    const songs = [entry({ id: 'own' }), entry({ id: 'gp', format: 'gp' }), entry({ id: 'demo', source: 'builtin' }), entry({ id: 'shared', source: 'shared' })]; // prettier-ignore
    for (const e of songs) run(songMenu(h, e), 'Export');
    expect(h.calls).toEqual(['export own', 'export gp', 'export demo', 'export shared']);
  });

  test('Share: with the band, as a file, for another app; one that can’t be used says what to do first', () => {
    const h = host({ openShare: () => {}, openExport: () => {} });
    const ways = (e: SongEntry) => shareMenu(h, e).map((i) => (i.kind === 'action' ? [i.label, i.disabled ?? 'yes'] : []));
    expect(ways(entry({}))).toEqual([['With your band', 'yes'], ['As a file', 'yes'], ['For another app', 'yes']]); // prettier-ignore
    expect(ways(entry({ source: 'shared' }))).toEqual([['With your band', 'yes'], ['As a file', 'make a copy first'], ['For another app', 'yes']]); // prettier-ignore
    expect(ways(entry({ source: 'builtin' }))).toEqual([['With your band', 'make a copy first'], ['As a file', 'make a copy first'], ['For another app', 'yes']]); // prettier-ignore
    expect(ways(entry({ format: 'gp' }))).toEqual([['With your band', 'edit it once first'], ['As a file', 'yes'], ['For another app', 'yes']]); // prettier-ignore
    run(shareMenu(h, entry({ id: 'a' })), 'With your band');
    run(shareMenu(h, entry({ id: 's', source: 'shared' })), 'With your band');
    expect(h.calls).toEqual(['share-online a', 'invite s']);
  });

  test('background menu: import, optional new song, sort radios, example toggle', () => {
    const h = host({ sort: 'title', newSong: () => {} });
    const items = libraryBackgroundMenu(h);
    expect(labels(items)).toEqual(['Import', 'New song', 'Sort by', 'Show demo songs']);
    const sort = items.find((i) => i.kind === 'submenu');
    expect(sort?.kind === 'submenu' && sort.items.map((i) => i.kind === 'check' && i.checked)).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
    ]);
    run(items, 'Show demo songs');
    expect(h.calls).toEqual(['examples false']);
    expect(labels(libraryBackgroundMenu(host()))).not.toContain('New song');
    const all = libraryBackgroundMenu(full());
    expect(lines(all)).toEqual(['Import [Ctrl+O]', 'New song [Ctrl+N]', 'Back up all songs', '-', 'Sort by >', 'Show demo songs']);
    evenIcons(all);
    evenIcons(homeSortMenu(h));
  });

  test('Sort on Home has every order and the demos; a band starts with a song, or says what it needs first', () => {
    const h = host({ sort: 'practiced' });
    expect(labels(homeSortMenu(h))).toEqual(['Newest', 'Last played', 'Title', 'Key', 'Tempo', 'Level', 'Show demo songs']);
    run(homeSortMenu(h), 'Tempo');
    const band = bandMenu({ makeShared: h.makeShared, join: () => void h.calls.push('join') }, entry({ id: 'a', title: 'Undertow' }));
    expect(labels(band)).toEqual(['Start a band with Undertow', 'Join with a link']);
    run(band, 'Start a band with Undertow');
    run(band, 'Join with a link');
    expect(h.calls).toEqual(['sort tempo', 'share-online a', 'join']);
    const [start] = bandMenu({ makeShared: h.makeShared, join: () => {} }, undefined);
    expect(start?.kind === 'action' && start.disabled).toBe('write or import a song first');
    evenIcons(band);
    evenIcons(shareMenu(full(), entry({})));
  });
});

describe('tags, reveal and the small commands', () => {
  test('parseTagInput trims, drops #, de-duplicates ignoring case and caps the count', () => {
    expect(parseTagInput(' riff, #Drop C# ,RIFF,, slow\nexercise ')).toEqual(['riff', 'Drop C#', 'slow', 'exercise']);
    expect(parseTagInput('')).toEqual([]);
    expect(parseTagInput(Array.from({ length: 30 }, (_, i) => `t${i}`).join(','))).toHaveLength(20);
  });

  test('Tags and Show in folder appear only where supported', () => {
    const base = songMenu(host(), entry({}));
    expect(labels(base)).not.toContain('Tags');
    expect(labels(base)).not.toContain('Show in folder');
    const h = host({ editTags: () => {}, reveal: () => {} });
    expect(labels(songMenu(h, entry({ id: 'a' })))).toEqual(expect.arrayContaining(['Tags', 'Show in folder']));
    expect(labels(songMenu(h, entry({ format: 'gp' })))).not.toContain('Tags');
  });

  test('Ctrl+Shift+D duplicates the bar, Ctrl+D still the selection', () => {
    const key = (shiftKey: boolean) => ({ key: 'd', code: 'KeyD', ctrlKey: true, metaKey: false, shiftKey, altKey: false });
    expect(editCommandFor(key(true))?.kind).toBe('duplicateBar');
    expect(editCommandFor(key(false))?.kind).toBe('duplicateSelection');
  });
});

describe('edit menus (CM4)', () => {
  const host = (over: Partial<EditMenuHost> = {}): EditMenuHost => ({
    run: () => {},
    kind: 'guitar',
    hasClip: true,
    selectedBeats: 0,
    harmonize: false,
    detailsOpen: false,
    playing: false,
    playPause: () => {},
    ...over,
  });
  const labels = (items: MenuItem[]) => items.flatMap((i) => (i.kind === 'separator' ? [] : [i.label]));
  const find = (items: MenuItem[], label: string): MenuItem | undefined => {
    for (const i of items) {
      if (i.kind === 'separator') continue;
      if (i.label === label) return i;
      if (i.kind === 'submenu') {
        const r = find(i.items, label);
        if (r) return r;
      }
    }
  };
  const leaves = (items: MenuItem[]): MenuItem[] => items.flatMap((i) => (i.kind === 'submenu' ? leaves(i.items) : [i]));

  test('every item points at an EDIT_HELP row, for every track kind', () => {
    for (const kind of ['guitar', 'bass', 'drums', 'keys'] as const) {
      expect(() => editNoteMenu(host({ kind, harmonize: true }))).not.toThrow();
      expect(() => editBarMenu(host({ kind, harmonize: true }))).not.toThrow();
      evenIcons(editNoteMenu(host({ kind, harmonize: true, shared: true, selectedBeats: 3 })));
    }
    expect(() => editRow({ kind: 'transpose', semitones: 5 })).toThrow();
  });

  test('More in the toolbar: the folded tools, then what belongs to the song', () => {
    const ran: string[] = [];
    const accent = { word: 'Accent', keys: 'A', on: true, run: () => void ran.push('ac') };
    const bend = { word: 'Bend', on: false, off: true, opens: true, run: () => {} };
    const more = (over: Partial<Parameters<typeof editMoreMenu>[0]> = {}) =>
      editMoreMenu({
        tools: [[accent, bend]],
        harmonize: false,
        dialog: (d) => void ran.push(d),
        showNotes: () => void ran.push('notes'),
        ...over,
      });
    expect(labels(more())).toEqual(['Accent', 'Bend', 'Tracks and tuning', 'Song info']);
    expect(find(more(), 'Accent')).toMatchObject({ kind: 'check', checked: true, shortcut: 'A' });
    expect(find(more(), 'Bend')).toMatchObject({ kind: 'action', disabled: 'no note here' });
    const all = more({ harmonize: true, notes: 2 });
    expect(labels(all).slice(2)).toEqual(['Harmonize', 'Tracks and tuning', 'Song info', 'Notes for the band']);
    expect(find(all, 'Notes for the band')).toMatchObject({ note: '2 open' });
    expect(find(more({ notes: 0 }), 'Notes for the band')).toMatchObject({ note: undefined });
    for (const i of all) if (i.kind === 'action' || i.kind === 'check') i.run();
    expect(ran).toEqual(['ac', 'harmonize', 'tracks', 'info', 'notes']);
  });

  test('items run the commands and show the keys of the table', () => {
    const ran: unknown[] = [];
    const items = editNoteMenu(host({ run: (r) => ran.push(r) }));
    const cut = find(items, 'Cut');
    expect(cut).toMatchObject({ kind: 'action', shortcut: 'Ctrl+X' });
    (cut as Extract<MenuItem, { kind: 'action' }>).run();
    (find(items, 'Up an octave') as Extract<MenuItem, { kind: 'action' }>).run();
    (find(items, 'Eighth note') as Extract<MenuItem, { kind: 'action' }>).run();
    expect(ran).toEqual([{ kind: 'cut' }, { kind: 'transpose', semitones: 12 }, { kind: 'duration', d: 8 }]);
    expect(find(items, 'Up an octave')).toMatchObject({ shortcut: 'Ctrl+Shift+↑' });
  });

  test('Note on this bar is offered in shared songs only, at the top level and in the bar menu', () => {
    const ran: unknown[] = [];
    expect(find(editNoteMenu(host()), 'Note on this bar')).toBeUndefined();
    expect(find(editBarMenu(host()), 'Note on this bar')).toBeUndefined();
    const top = editNoteMenu(host({ shared: true, run: (r) => ran.push(r) }));
    expect(labels(top)).toContain('Note on this bar');
    expect(labels(editBarMenu(host({ shared: true })))).toContain('Note on this bar');
    (find(top, 'Note on this bar') as Extract<MenuItem, { kind: 'action' }>).run();
    expect(ran).toEqual([{ kind: 'dialog', dialog: 'note' }]);
  });

  test('Paste is disabled with a reason when nothing was copied', () => {
    expect(find(editNoteMenu(host({ hasClip: false })), 'Paste')).toMatchObject({ disabled: 'nothing copied yet' });
    expect(find(editNoteMenu(host()), 'Paste')).toMatchObject({ disabled: undefined });
    expect(find(editBarMenu(host({ hasClip: false })), 'Paste')).toMatchObject({ disabled: 'nothing copied yet' });
  });

  test('items that do not apply to the track kind are left out', () => {
    const drums = labels(leaves(editNoteMenu(host({ kind: 'drums' }))));
    expect(drums).not.toContain('Up a semitone');
    expect(drums).not.toContain('Hammer-on / pull-off');
    expect(drums).not.toContain('Move to the string above');
    expect(drums).toContain('Toggle hit');
    const keys = labels(leaves(editNoteMenu(host({ kind: 'keys' }))));
    expect(keys).toContain('Up a semitone');
    expect(keys).not.toContain('Slide');
    expect(keys).not.toContain('Tie to the previous note');
    const gtr = labels(leaves(editNoteMenu(host())));
    expect(gtr).toEqual(expect.arrayContaining(['Slide', 'Bend', 'Move to the string below', 'Tie to the previous note']));
  });

  test('labels follow the selection and the playing state', () => {
    expect(find(editNoteMenu(host()), 'Duplicate selection')).toBeUndefined();
    expect(find(editNoteMenu(host({ selectedBeats: 4 })), 'Duplicate selection')).toBeDefined();
    expect(find(editNoteMenu(host({ selectedBeats: 4 })), 'Loop selection')).toBeDefined();
    expect(find(editBarMenu(host({ playing: true })), 'Pause')).toBeDefined();
    expect(find(editBarMenu(host()), 'Play from here')).toBeDefined();
  });

  test('Harmonize shows only when enabled and on a guitar or bass track', () => {
    expect(find(editBarMenu(host()), 'Harmonize')).toBeUndefined();
    expect(find(editBarMenu(host({ harmonize: true })), 'Harmonize')).toBeDefined();
    expect(find(editBarMenu(host({ harmonize: true, kind: 'drums' })), 'Harmonize')).toBeUndefined();
  });

  test('Details opens the details but never closes it', () => {
    expect(find(editNoteMenu(host()), 'Details')).toMatchObject({ shortcut: 'Enter' });
    const ran: unknown[] = [];
    (find(editBarMenu(host({ run: (r) => ran.push(r) })), 'Tempo, meter, marker') as Extract<MenuItem, { kind: 'action' }>).run();
    expect(ran).toEqual([{ kind: 'inspector' }]);
    (
      find(editBarMenu(host({ run: (r) => ran.push(r), detailsOpen: true })), 'Tempo, meter, marker') as Extract<
        MenuItem,
        { kind: 'action' }
      >
    ).run();
    expect(ran).toHaveLength(1);
  });

  test('the menus of the details: what can’t be done says why, and each line runs its row of the table', () => {
    const ran: unknown[] = [];
    const run = (r: unknown) => void ran.push(r);
    const part = editPartMenu({ run, plays: 1, parts: 1 });
    expect(labels(part)).toEqual(['Add a part after', 'Play again', 'Duplicate', 'Make unique', 'Remove']);
    expect(find(part, 'Make unique')).toMatchObject({ disabled: 'plays only here' });
    expect(find(part, 'Remove')).toMatchObject({ disabled: 'the only part', danger: true });
    for (const i of editPartMenu({ run, plays: 2, parts: 3 }))
      if (i.kind === 'action') {
        expect(i.disabled).toBeUndefined();
        i.run();
      }
    expect(ran).toEqual([
      { kind: 'addSection' },
      { kind: 'playSectionAgain' },
      { kind: 'duplicateSection', mode: 'after' },
      { kind: 'duplicateSection', mode: 'unique' },
      { kind: 'removeSection' },
    ]);
    const bar = editBarMore({ run, bars: 1, marker: () => ran.push('marker') });
    expect(labels(bar)).toEqual(['Marker text', 'Duplicate', 'Delete']);
    expect(find(bar, 'Delete')).toMatchObject({ disabled: 'the only bar of its part', shortcut: 'Ctrl+Del' });
    (find(bar, 'Marker text') as Extract<MenuItem, { kind: 'action' }>).run();
    expect(ran.at(-1)).toBe('marker');
    expect(labels(loudnessMenu('ff', () => {}))).toEqual(['Same as before', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff']);
  });

  test('the note menu ends with a Bar submenu holding the bar commands', () => {
    const bar = find(editNoteMenu(host()), 'Bar');
    expect(bar?.kind).toBe('submenu');
    expect(labels((bar as Extract<MenuItem, { kind: 'submenu' }>).items)).toEqual(
      expect.arrayContaining(['Insert bar before', 'Insert bar after', 'Duplicate bar', 'Delete bar']),
    );
  });
});

import { synthRowMenu, takeMenu, trackMenu, type TakeMenuHost, type TrackMenuHost } from '../src/menus/recording.ts';

function takeHost(over: Partial<TakeMenuHost> = {}): TakeMenuHost & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    busy: false,
    exporting: false,
    alignBlocker: null,
    aligning: false,
    transcribeEnabled: false,
    transcribeBlocker: null,
    isDrums: false,
    canReveal: true,
    exportedTo: null,
    defaultOffset: 0,
    offsetRange: [-100, 100],
    choose: (id) => void calls.push(`choose ${id}`),
    startRename: (id) => void calls.push(`rename ${id}`),
    nudge: (id, ms) => void calls.push(`nudge ${id} ${ms}`),
    autoAlign: (id) => void calls.push(`align ${id}`),
    transcribe: (id) => void calls.push(`transcribe ${id}`),
    useOffsetAsDefault: (id) => void calls.push(`default ${id}`),
    exportTake: (id) => void calls.push(`export ${id}`),
    showExport: () => void calls.push('show'),
    remove: (id) => void calls.push(`remove ${id}`),
    ...over,
  };
}
const take = { id: 't1', name: 'Take 1', offsetMs: 0, active: false };
const disabledOf = (items: MenuItem[], label: string) => {
  const it = items.find((i) => i.kind === 'action' && i.label === label);
  return it && it.kind === 'action' ? it.disabled : 'missing';
};

describe('take menus', () => {
  test('a take offers choose, rename, nudge, align, export and delete', () => {
    const h = takeHost();
    const items = takeMenu(h, take);
    expect(labels(items)).toEqual([
      'Make active',
      'Rename',
      'Nudge earlier 1 ms',
      'Nudge later 1 ms',
      'Line up with the tab',
      'Export as WAV',
      'Delete take',
    ]);
    for (const l of [
      'Make active',
      'Rename',
      'Nudge earlier 1 ms',
      'Nudge later 1 ms',
      'Line up with the tab',
      'Export as WAV',
      'Delete take',
    ])
      run(items, l);
    expect(h.calls).toEqual(['choose t1', 'rename t1', 'nudge t1 -1', 'nudge t1 1', 'align t1', 'export t1', 'remove t1']);
  });

  test('Use offset appears only for a non-default offset; Show folder only after an export on desktop', () => {
    const items = takeMenu(takeHost({ exportedTo: '/x' }), { ...take, offsetMs: 12 });
    expect(labels(items)).toContain('Use offset for new takes');
    expect(labels(items)).toContain('Show export folder');
    evenIcons(items);
    expect(labels(takeMenu(takeHost({ exportedTo: '/x', canReveal: false }), take))).not.toContain('Show export folder');
  });

  test('transcribe needs the experimental setting and a non-drum track', () => {
    expect(labels(takeMenu(takeHost(), take))).not.toContain('Write it as tab');
    expect(labels(takeMenu(takeHost({ transcribeEnabled: true, isDrums: true }), take))).not.toContain('Write it as tab');
    const items = takeMenu(takeHost({ transcribeEnabled: true, transcribeBlocker: 'Needs the desktop app.' }), take);
    expect(disabledOf(items, 'Write it as tab')).toBe('Needs the desktop app.');
  });

  test('state-dependent items stay focusable but say why they cannot run', () => {
    const items = takeMenu(takeHost({ busy: true, alignBlocker: 'Wait.', exporting: true }), { ...take, active: true, offsetMs: 100 });
    expect(disabledOf(items, 'Make active')).toBe('it is the active take');
    expect(disabledOf(items, 'Delete take')).toBe('not while recording');
    expect(disabledOf(items, 'Export as WAV')).toBe('an export is running');
    expect(disabledOf(items, 'Line up with the tab')).toBe('Wait.');
    expect(disabledOf(items, 'Nudge later 1 ms')).toBe('it can’t go later');
  });

  test('the synth row switches back to the synth part', () => {
    const h = takeHost();
    run(synthRowMenu(h, false), 'Use the synth part');
    expect(h.calls).toEqual(['choose null']);
    expect(disabledOf(synthRowMenu(h, true), 'Use the synth part')).toBe('it plays already');
  });
});

function trackHost(over: Partial<TrackMenuHost> = {}): TrackMenuHost & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    index: 0,
    name: 'Lead',
    mute: false,
    solo: false,
    mine: false,
    shown: true,
    isPercussion: false,
    program: 29,
    pan: 0,
    toggleSolo: () => void calls.push('solo'),
    toggleMute: () => void calls.push('mute'),
    toggleMine: () => void calls.push('mine'),
    toggleShown: () => void calls.push('shown'),
    setTone: (t) => void calls.push(`tone ${t}`),
    centrePan: () => void calls.push('centre'),
    ...over,
  };
}

describe('track menus', () => {
  test('toggles reflect state and show the digit shortcuts', () => {
    const h = trackHost({ solo: true, soloKey: '1', muteKey: 'Shift+1' });
    const items = trackMenu(h);
    expect(
      items.filter((i) => i.kind === 'check').map((i) => [(i as { label: string }).label, (i as { checked: boolean }).checked]),
    ).toEqual([
      ['Solo', true],
      ['Mute', false],
      ['You play this', false],
      ['Show in the tab', true],
    ]);
    expect(lines(items).slice(0, 2)).toEqual(['Solo [1]', 'Mute [Shift+1]']);
    evenIcons(trackMenu(trackHost({ openTrackSetup: () => {} })));
    run(items, 'Solo');
    run(items, 'You play this');
    expect(h.calls).toEqual(['solo', 'mine']);
  });

  test('sound submenu picks a tone; drums have none; the track dialog needs the editor', () => {
    const h = trackHost();
    const sound = trackMenu(h).find((i) => i.kind === 'submenu' && i.label === 'Sound');
    expect(sound).toBeTruthy();
    const group = (sound as { items: MenuItem[] }).items[0] as { items: MenuItem[] };
    run(group.items, (group.items[0] as { label: string }).label);
    expect(h.calls[0]).toMatch(/^tone /);
    expect(labels(trackMenu(trackHost({ isPercussion: true })))).not.toContain('Sound');
    expect(labels(trackMenu(h))).not.toContain('Tracks and tuning');
    expect(labels(trackMenu(trackHost({ openTrackSetup: () => {} })))).toContain('Tracks and tuning');
    expect(lines(trackMenu(trackHost({ openTrackSetup: () => {}, setupBlocker: 'needs a larger screen' })))).toContain(
      'Tracks and tuning (needs a larger screen)',
    );
  });

  test('Centre pan is disabled when already centred', () => {
    expect(disabledOf(trackMenu(trackHost()), 'Centre pan')).toBe('it is centred');
    expect(disabledOf(trackMenu(trackHost({ pan: -0.5 })), 'Centre pan')).toBeUndefined();
  });
});

describe('the menus of an open song', () => {
  const key = (a: Action) => bindingLabel(DEFAULT_SHORTCUTS[a]);
  const none = () => {};
  const tracks = [
    { index: 0, name: 'Lead', kind: 'guitar' as const, tuning: 'E standard', mine: true },
    { index: 1, name: 'Bass', kind: 'bass' as const, tuning: 'Drop D', mine: false },
    { index: 2, name: 'Drums', kind: 'drums' as const, tuning: '', mine: false },
  ];

  test('You play: a line for each track with its tuning, and switches for the bass and the drums', () => {
    const calls: unknown[] = [];
    const items = partMenu({ tracks, too: { bass: true, drums: false }, play: (i) => calls.push(i), show: (k, on) => calls.push(k, on) });
    expect(lines(items)).toEqual(['You play', 'Lead', 'Bass', 'Drums', '-', 'Show bass too', 'Show drums too']);
    expect(items.flatMap((i) => (i.kind === 'check' ? [[i.checked, i.note, i.as]] : []))).toEqual([
      [true, 'E standard', undefined],
      [false, 'Drop D', undefined],
      [false, undefined, undefined],
      [true, undefined, 'switch'],
      [false, undefined, 'switch'],
    ]);
    evenIcons(items);
    run(items, 'Bass');
    run(items, 'Show bass too');
    run(items, 'Show drums too');
    expect(calls).toEqual([1, 'bass', false, 'drums', true]);
    expect(lines(tidy(partMenu({ tracks: tracks.slice(0, 1), too: {}, play: none, show: none })))).toEqual(['You play', 'Lead']);
  });

  test('Edit: the tracks, which is edited or was last, and the window for tracks; a reason when it can’t', () => {
    const calls: unknown[] = [];
    const h = {
      tracks,
      editing: null,
      last: 1,
      blocker: undefined,
      copy: false,
      edit: (i: number) => calls.push(i),
      setup: () => calls.push('setup'),
    };
    const items = editMenu(h);
    expect(lines(items)).toEqual(['Lead', 'Bass', 'Drums', '-', 'Add or change tracks']);
    evenIcons(items);
    expect(items[1]).toMatchObject({ note: 'Drop D · last edited', checked: false });
    expect(editMenu({ ...h, editing: 0 }).slice(0, 2)).toMatchObject([{ note: 'E standard · editing', checked: true }, { note: 'Drop D' }]);
    run(items, 'Drums');
    run(items, 'Add or change tracks');
    expect(calls).toEqual([2, 'setup']);
    expect(lines(editMenu({ ...h, copy: true }))).toEqual(['You edit a copy', 'Lead', 'Bass', 'Drums']);
    expect(lines(editMenu({ ...h, blocker: 'offline' }))).toEqual(['Edit (offline)']);
  });

  test('View: three drawings and two switches; Highway only in Play', () => {
    const calls: unknown[] = [];
    const h = { view: 'page' as const, editing: false, fretboard: true, stringColours: false, key, setView: (v: string) => calls.push(v), toggleFretboard: () => calls.push('f'), toggleStringColours: () => calls.push('s') }; // prettier-ignore
    expect(lines(viewMenu(h))).toEqual(['Page', 'Strip', 'Highway', '-', 'Fretboard [F]', 'String colours']);
    evenIcons(viewMenu(h));
    for (const l of ['Strip', 'Fretboard', 'String colours']) run(viewMenu(h), l);
    expect(calls).toEqual(['horizontal', 'f', 's']);
    expect(lines(viewMenu({ ...h, editing: true }))[2]).toBe('Highway (only in Play)');
  });

  test('a bar in Play: what it and its part can do, and what is left out', () => {
    const calls: string[] = [];
    const c = (name: string) => () => void calls.push(name);
    const h = { bar: 7, part: { name: 'Chorus 1', color: 'red' }, key, playFrom: c('play'), loopBar: c('bar'), loopPart: c('part'), startLoop: c('start'), endLoop: c('end'), edit: c('edit'), note: c('note') }; // prettier-ignore
    const items = playBarMenu(h);
    expect(lines(items)).toEqual([
      'Bar 8',
      'Play from here',
      'Loop this bar',
      'Loop Chorus 1 [L]',
      'Start the loop here [[]',
      'End the loop here []]',
      '-',
      'Edit from here [E]',
      'Add a note for the band',
    ]);
    evenIcons(items);
    for (const i of items) if (i.kind === 'action') i.run();
    expect(calls).toEqual(['play', 'bar', 'part', 'start', 'end', 'edit', 'note']);
    expect(lines(tidy(playBarMenu({ ...h, part: null, edit: undefined, note: undefined })))).toEqual(['Bar 8', 'Play from here', 'Loop this bar', 'Start the loop here [[]', 'End the loop here []]']); // prettier-ignore
    expect(lines(playBarMenu({ ...h, editBlocker: 'needs a larger screen' }))).toContain('Edit from here [E] (needs a larger screen)');
  });
});

describe('the part you play', () => {
  const t = (index: number, program: number, over: Partial<PartTrack> = {}): PartTrack => ({ index, name: `T${index}`, program, isPercussion: false, mine: false, shown: false, ...over }); // prettier-ignore
  const band = [t(0, 30, { mine: true, shown: true }), t(1, 27), t(2, 33, { shown: true }), t(3, 0, { isPercussion: true }), t(4, 0)];

  test('what a track is, by its sound', () => {
    expect(band.map((x) => partKind(x, null))).toEqual(['guitar', 'guitar', 'bass', 'drums', 'keys']);
  });
  test('the button: your part, how many more, and what is shown when none is yours', () => {
    expect(myPart(band)).toMatchObject({ track: { index: 0 }, more: 0 });
    expect(myPart(band.map((x) => (x.index === 1 ? { ...x, mine: true } : x)))).toMatchObject({ track: { index: 0 }, more: 1 });
    expect(myPart(band.map((x) => ({ ...x, mine: false })))).toMatchObject({ track: { index: 0 }, more: 0 });
    expect(myPart([])).toBeNull();
  });
  test('another part becomes yours and is shown; what was shown beside yours stays', () => {
    expect(playPart(band, 1)).toEqual({ mine: new Set([1]), shown: new Set([1, 2]) });
    expect(playPart(band, 2)).toEqual({ mine: new Set([2]), shown: new Set([2]) });
  });
  test('show the bass or the drums too, and not any more', () => {
    expect(othersOf(band, 'bass', null).map((x) => x.index)).toEqual([2]);
    expect(othersOf(band, 'guitar', null).map((x) => x.index)).toEqual([1]);
    expect(showToo(band, [band[3]!], true)).toEqual({ mine: new Set([0]), shown: new Set([0, 2, 3]) });
    expect(showToo(band, [band[2]!], false).shown).toEqual(new Set([0]));
  });
});
