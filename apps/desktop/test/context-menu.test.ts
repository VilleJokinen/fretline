import { describe, expect, test } from 'bun:test';
import { clampPosition, hangFrom, isMenuKey, keepsNativeMenu, step, tidy, typeahead, type MenuItem } from '../src/menus/menu.ts';
import { bandMenu, homeSortMenu, libraryBackgroundMenu, shareMenu, songRowMenu, type LibraryMenuHost } from '../src/menus/library.ts';
import { parseTagInput, type SongEntry } from '../src/library/library.ts';
import { editCommandFor } from '../src/editor/keys.ts';
import { editBarMenu, editNoteMenu, editRow, type EditMenuHost } from '../src/menus/edit.ts';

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
    open: (e) => void calls.push(`open ${e.id}`),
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
  if (it && it.kind !== 'separator' && it.kind !== 'submenu') it.run();
};

describe('library menus', () => {
  test('no invite link where the server wouldn’t make one', () => {
    const band = entry({ id: 's', source: 'shared' });
    expect(labels(songRowMenu(host(), band))).toContain('Copy invite link');
    expect(labels(songRowMenu(host({ canInvite: () => false }), band))).not.toContain('Copy invite link');
    expect(shareMenu(host({ canInvite: () => false }), band)[0]).toMatchObject({ disabled: expect.any(String) });
  });

  test(`an imported ${PRODUCT_NAME} song gets rename, share, make shared and remove`, () => {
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
    expect(labels(songRowMenu(host(), demo))).toEqual(['Open', 'Hide demo songs']);
    const h = host({ copyDemo: () => {} });
    const items = songRowMenu(h, demo);
    expect(labels(items)).toEqual(['Open', 'Make a copy to edit', 'Hide demo songs']);
    run(items, 'Hide demo songs');
    expect(h.calls).toEqual(['examples false']);
    // Not from the song itself: the list it is about isn't there.
    expect(labels(songRowMenu(h, demo, true))).toEqual(['Make a copy to edit']);
  });

  test('every song can be exported: own songs of any format, demos and shared songs', () => {
    const h = host({ openExport: (e) => void h.calls.push(`export ${e.id}`) });
    const songs = [entry({ id: 'own' }), entry({ id: 'gp', format: 'gp' }), entry({ id: 'demo', source: 'builtin' }), entry({ id: 'shared', source: 'shared' })]; // prettier-ignore
    for (const e of songs) run(songRowMenu(h, e), 'Export…');
    expect(h.calls).toEqual(['export own', 'export gp', 'export demo', 'export shared']);
  });

  test('from the name in the top bar there is no Open', () => {
    expect(labels(songRowMenu(host(), entry({}), true))).toEqual(['Rename…', 'Make shared', 'Remove from library']);
    expect(labels(songRowMenu(host(), entry({ source: 'shared' }), true))).toEqual(['Copy invite link', 'Make a copy in my library', 'Leave shared song…']); // prettier-ignore
  });

  test('leaving a shared song is a second step that says what it does', () => {
    const h = host();
    const items = songRowMenu(h, entry({ id: 's', source: 'shared' }));
    expect(labels(items)).toEqual(['Open', 'Copy invite link', 'Make a copy in my library', 'Leave shared song…']);
    const leave = items.at(-1)!;
    expect(h.calls).toEqual([]);
    run(leave.kind === 'submenu' ? leave.items : [], 'Leave the band (2 songs)');
    expect(h.calls).toEqual(['leave s']);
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
    expect(labels(items)).toEqual(['Import…', 'New song', 'Sort by', 'Show demo songs']);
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

describe('edit menus (CM4)', () => {
  const host = (over: Partial<EditMenuHost> = {}): EditMenuHost => ({
    run: () => {},
    kind: 'guitar',
    hasClip: true,
    selectedBeats: 0,
    harmonize: false,
    inspectorOpen: false,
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
    }
    expect(() => editRow({ kind: 'transpose', semitones: 5 })).toThrow();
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

  test('Note on this bar… is offered in shared songs only, at the top level and in the bar menu', () => {
    const ran: unknown[] = [];
    expect(find(editNoteMenu(host()), 'Note on this bar…')).toBeUndefined();
    expect(find(editBarMenu(host()), 'Note on this bar…')).toBeUndefined();
    const top = editNoteMenu(host({ shared: true, run: (r) => ran.push(r) }));
    expect(labels(top)).toContain('Note on this bar…');
    expect(labels(editBarMenu(host({ shared: true })))).toContain('Note on this bar…');
    (find(top, 'Note on this bar…') as Extract<MenuItem, { kind: 'action' }>).run();
    expect(ran).toEqual([{ kind: 'dialog', dialog: 'note' }]);
  });

  test('Paste is disabled with a reason when nothing was copied', () => {
    expect(find(editNoteMenu(host({ hasClip: false })), 'Paste')).toMatchObject({ disabled: 'Nothing copied yet' });
    expect(find(editNoteMenu(host()), 'Paste')).toMatchObject({ disabled: undefined });
    expect(find(editBarMenu(host({ hasClip: false })), 'Paste')).toMatchObject({ disabled: 'Nothing copied yet' });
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
    expect(gtr).toEqual(expect.arrayContaining(['Slide', 'Bend…', 'Move to the string below', 'Tie to the previous note']));
  });

  test('labels follow the selection and the playing state', () => {
    expect(find(editNoteMenu(host()), 'Duplicate selection')).toBeUndefined();
    expect(find(editNoteMenu(host({ selectedBeats: 4 })), 'Duplicate selection')).toBeDefined();
    expect(find(editNoteMenu(host({ selectedBeats: 4 })), 'Loop selection')).toBeDefined();
    expect(find(editBarMenu(host({ playing: true })), 'Pause')).toBeDefined();
    expect(find(editBarMenu(host()), 'Play from here')).toBeDefined();
  });

  test('Harmonize shows only when enabled and on a guitar or bass track', () => {
    expect(find(editBarMenu(host()), 'Harmonize…')).toBeUndefined();
    expect(find(editBarMenu(host({ harmonize: true })), 'Harmonize…')).toBeDefined();
    expect(find(editBarMenu(host({ harmonize: true, kind: 'drums' })), 'Harmonize…')).toBeUndefined();
  });

  test('Properties opens the inspector but never closes it', () => {
    const ran: unknown[] = [];
    (find(editBarMenu(host({ run: (r) => ran.push(r) })), 'Tempo, meter, marker…') as Extract<MenuItem, { kind: 'action' }>).run();
    expect(ran).toEqual([{ kind: 'inspector' }]);
    (
      find(editBarMenu(host({ run: (r) => ran.push(r), inspectorOpen: true })), 'Tempo, meter, marker…') as Extract<
        MenuItem,
        { kind: 'action' }
      >
    ).run();
    expect(ran).toHaveLength(1);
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
import { PRODUCT_NAME } from '../../../product-name.ts';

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
      'Rename…',
      'Nudge earlier 1 ms',
      'Nudge later 1 ms',
      'Auto-align',
      'Export as WAV',
      'Delete take',
    ]);
    for (const l of ['Make active', 'Rename…', 'Nudge earlier 1 ms', 'Nudge later 1 ms', 'Auto-align', 'Export as WAV', 'Delete take'])
      run(items, l);
    expect(h.calls).toEqual(['choose t1', 'rename t1', 'nudge t1 -1', 'nudge t1 1', 'align t1', 'export t1', 'remove t1']);
  });

  test('Use offset appears only for a non-default offset; Show folder only after an export on desktop', () => {
    const items = takeMenu(takeHost({ exportedTo: '/x' }), { ...take, offsetMs: 12 });
    expect(labels(items)).toContain('Use offset for new takes');
    expect(labels(items)).toContain('Show export folder');
    expect(labels(takeMenu(takeHost({ exportedTo: '/x', canReveal: false }), take))).not.toContain('Show export folder');
  });

  test('transcribe needs the experimental setting and a non-drum track', () => {
    expect(labels(takeMenu(takeHost(), take))).not.toContain('Transcribe to tab');
    expect(labels(takeMenu(takeHost({ transcribeEnabled: true, isDrums: true }), take))).not.toContain('Transcribe to tab');
    const items = takeMenu(takeHost({ transcribeEnabled: true, transcribeBlocker: 'Needs the desktop app.' }), take);
    expect(disabledOf(items, 'Transcribe to tab')).toBe('Needs the desktop app.');
  });

  test('state-dependent items stay focusable but say why they cannot run', () => {
    const items = takeMenu(takeHost({ busy: true, alignBlocker: 'Wait.', exporting: true }), { ...take, active: true, offsetMs: 100 });
    expect(disabledOf(items, 'Make active')).toBe('Already the active take.');
    expect(disabledOf(items, 'Delete take')).toBe('Not while recording.');
    expect(disabledOf(items, 'Export as WAV')).toBe('An export is running.');
    expect(disabledOf(items, 'Auto-align')).toBe('Wait.');
    expect(disabledOf(items, 'Nudge later 1 ms')).toBe('At the latest offset.');
  });

  test('the synth row switches back to the synth part', () => {
    const h = takeHost();
    run(synthRowMenu(h, false), 'Use the synth part');
    expect(h.calls).toEqual(['choose null']);
    expect(disabledOf(synthRowMenu(h, true), 'Use the synth part')).toBe('Already using the synth part.');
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
      ['Solo (1)', true],
      ['Mute (Shift+1)', false],
      ['My part', false],
      ['Show in score', true],
    ]);
    run(items, 'Solo (1)');
    run(items, 'My part');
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
    expect(labels(trackMenu(h))).not.toContain('Tracks: tuning, capo, remove…');
    expect(labels(trackMenu(trackHost({ openTrackSetup: () => {} })))).toContain('Tracks: tuning, capo, remove…');
  });

  test('Centre pan is disabled when already centred', () => {
    expect(disabledOf(trackMenu(trackHost()), 'Centre pan')).toBe('Already centred.');
    expect(disabledOf(trackMenu(trackHost({ pan: -0.5 })), 'Centre pan')).toBeUndefined();
  });
});
