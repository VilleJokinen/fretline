import { describe, expect, test } from 'bun:test';
import { formatOf, fuzzyScore, searchLibrary, type SongEntry } from '../src/library/library.ts';
import { DEFAULT_SETTINGS, MemoryStore, mergeSettings, mergeViewState } from '../src/settings/settings.ts';
import { ACTION_GROUPS, ACTION_LABELS } from '../src/shortcuts/names.ts';
import {
  ACTIONS,
  actionFor,
  bindingLabel,
  bindingOf,
  buildKeymap,
  DEFAULT_SHORTCUTS,
  normaliseBinding,
} from '../src/shortcuts/shortcuts.ts';
import { contrastRatio, THEMES } from '../src/theme/theme.ts';

const key = (code: string, mods: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({
  code,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

describe('shortcuts', () => {
  test('every action has a unique default binding', () => {
    const bindings = ACTIONS.map((a) => normaliseBinding(DEFAULT_SHORTCUTS[a]));
    expect(new Set(bindings).size).toBe(ACTIONS.length);
  });

  test('default keymap resolves the documented keys', () => {
    const map = buildKeymap();
    expect(actionFor(map, key('Space'))).toBe('playPause');
    expect(actionFor(map, key('ArrowLeft', { shiftKey: true }))).toBe('prevSection');
    expect(actionFor(map, key('KeyB', { ctrlKey: true }))).toBe('toggleLibrary');
    expect(actionFor(map, key('KeyB', { metaKey: true }))).toBe('toggleLibrary');
    expect(actionFor(map, key('Digit3'))).toBe('solo3');
    expect(actionFor(map, key('Digit3', { shiftKey: true }))).toBe('mute3');
    expect(actionFor(map, key('KeyQ'))).toBeUndefined();
  });

  test('user overrides replace the default binding', () => {
    const map = buildKeymap({ playPause: 'shift+ctrl+p' });
    expect(actionFor(map, key('KeyP', { ctrlKey: true, shiftKey: true }))).toBe('playPause');
    expect(actionFor(map, key('Space'))).toBeUndefined();
  });

  test('binding helpers', () => {
    expect(bindingOf(key('KeyL', { shiftKey: true, ctrlKey: true, altKey: true }))).toBe('Ctrl+Alt+Shift+KeyL');
    expect(normaliseBinding('alt+5')).toBe('Alt+Digit5');
    expect(bindingLabel('Shift+ArrowLeft')).toBe('Shift+←');
    expect(bindingLabel('BracketLeft')).toBe('[');
  });
});

describe('settings', () => {
  test('the theme follows the system only when nothing was saved yet', () => {
    expect(mergeSettings(undefined).theme).toBe('system');
    expect(mergeSettings({}).theme).toBe('dark');
    for (const theme of ['dark', 'light', 'system'] as const) expect(mergeSettings({ theme }).theme).toBe(theme);
  });

  test('garbage falls back to defaults', () => {
    // The profile id is random, so compare with it set aside.
    const noProfile = (s: ReturnType<typeof mergeSettings>) => ({ ...s, profile: DEFAULT_SETTINGS.profile });
    expect(noProfile(mergeSettings(undefined))).toEqual(DEFAULT_SETTINGS);
    expect(noProfile(mergeSettings('nope'))).toEqual(DEFAULT_SETTINGS);
    expect(noProfile(mergeSettings({ theme: 'neon', audio: { latencyOffsetMs: 'x' } }))).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark' });
  });

  test('a missing profile gets a generated id, a stored one is kept', () => {
    const made = mergeSettings(undefined).profile;
    expect(made.id).toMatch(/^[a-z0-9]{16}$/);
    expect(made.name).toBe('');
    expect(made.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(mergeSettings(undefined).profile.id).not.toBe(made.id);
    const stored = { id: 'abcdefghij012345', name: 'Ville', color: '#4c9be8' };
    expect(mergeSettings({ profile: stored }).profile).toEqual(stored);
    expect(mergeSettings(mergeSettings({ profile: stored })).profile).toEqual(stored);
  });

  test('a bad profile colour or id is replaced, the name kept', () => {
    const p = mergeSettings({ profile: { id: 'abcdefghij012345', name: 'Ville', color: 'red' } }).profile;
    expect(p.id).toBe('abcdefghij012345');
    expect(p.name).toBe('Ville');
    expect(p.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(mergeSettings({ profile: { id: 'x', name: 'A', color: '#4c9be8' } }).profile.id).toMatch(/^[a-z0-9]{16}$/);
  });

  test('compressor is off by default and keeps a boolean', () => {
    expect(DEFAULT_SETTINGS.audio.compressor).toBe(false);
    expect(mergeSettings({ audio: { compressor: true } }).audio.compressor).toBe(true);
    expect(mergeSettings({ audio: { compressor: 'yes' } }).audio.compressor).toBe(false);
  });

  test('values are clamped and kept', () => {
    const s = mergeSettings({
      theme: 'light',
      audio: { latencyOffsetMs: 900 },
      display: { zoom: 0.1 },
      shortcuts: { stop: 'KeyS', bad: 3 },
    });
    expect(s.theme).toBe('light');
    expect(s.audio.latencyOffsetMs).toBe(200);
    expect(s.display.zoom).toBe(0.5);
    expect(s.shortcuts).toEqual({ stop: 'KeyS' });
  });

  test('count-in settings, including the old string form', () => {
    expect(mergeSettings({ practice: { countIn: 'firstPass' } }).practice.countIn).toBe(true);
    expect(mergeSettings({ practice: { countIn: 'off' } }).practice.countIn).toBe(false);
    expect(mergeSettings({ practice: { countIn: true, loopCountIn: 'firstPass' } }).practice).toMatchObject({
      countIn: true,
      loopCountIn: 'firstPass',
    });
    expect(mergeSettings({ practice: { loopCountIn: 'sometimes' } }).practice.loopCountIn).toBe('everyPass');
    expect(mergeSettings({ claude: { defaultTuning: 'Drop C#' } }).claude.defaultTuning).toBe('Drop C#');
    expect(mergeSettings({ claude: { defaultTuning: 7 } }).claude.defaultTuning).toBe('Standard E');
  });

  test('view state round-trips through a store', () => {
    const store = new MemoryStore();
    store.set('view.x', {
      zoom: 1.4,
      view: 'horizontal',
      speed: 0.8,
      loop: { firstBar: 2, lastBar: 5, enabled: true },
      mute: [1, -1, 'a'],
      shown: [0, 2],
    });
    expect(mergeViewState(store.get('view.x'))).toEqual({
      zoom: 1.4,
      view: 'horizontal',
      speed: 0.8,
      loop: { firstBar: 2, lastBar: 5, enabled: true },
      mute: [1],
      shown: [0, 2],
    });
    expect(mergeViewState({ speed: 9, view: 'highway' })).toEqual({ speed: 2, view: 'highway' });
    expect(mergeViewState({ view: 'cube' })).toEqual({});
    expect(mergeViewState({ goalBpm: 152.4 })).toEqual({ goalBpm: 152 });
    expect(mergeViewState({ goalBpm: 9999 })).toEqual({ goalBpm: 400 });
    expect(mergeViewState({ goalBpm: 'fast' })).toEqual({});
  });

  test('daily goal minutes', () => {
    expect(mergeSettings(undefined).practice.dailyMinutes).toBe(0);
    expect(mergeSettings({ practice: { dailyMinutes: 20.4 } }).practice.dailyMinutes).toBe(20);
    expect(mergeSettings({ practice: { dailyMinutes: -5 } }).practice.dailyMinutes).toBe(0);
  });
});

describe('shortcut cheat sheet', () => {
  test('every action except per-track solo/mute is labelled and listed once', () => {
    const listed = ACTION_GROUPS.flatMap((g) => g.actions);
    expect(new Set(listed).size).toBe(listed.length);
    const named = ACTIONS.filter((a) => !/^(solo|mute)\d$/.test(a));
    expect([...listed].sort()).toEqual([...named].sort());
    for (const a of named) expect(ACTION_LABELS[a]).toBeTruthy();
  });
});

describe('theme', () => {
  test('fret numbers meet 7:1 contrast in both themes', () => {
    for (const t of Object.values(THEMES)) {
      expect(contrastRatio(t.scoreGlyph, t.page)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(t.ink, t.page)).toBeGreaterThanOrEqual(7);
    }
  });
  test('dim text and input edges meet WCAG AA in both themes', () => {
    for (const t of Object.values(THEMES)) {
      for (const bg of [t.page, t.frame, t.key]) expect(contrastRatio(t.dim, bg)).toBeGreaterThanOrEqual(4.5);
      for (const bg of [t.page, t.frame]) expect(contrastRatio(t.field, bg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(t.onInk, t.ink)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('library helpers', () => {
  test('format detection', () => {
    expect(formatOf('song.GP5')).toBe('gp');
    expect(formatOf('a.gpx')).toBe('gp');
    expect(formatOf('a.musicxml')).toBe('musicxml');
    expect(formatOf('a.mxl')).toBe('musicxml');
    expect(formatOf('a.atex')).toBe('atex');
    expect(formatOf('a.json')).toBe('json');
    expect(formatOf('a.mp3')).toBeNull();
  });

  test('fuzzy search ranks direct matches first', () => {
    const e = (title: string, tags: string[] = []): SongEntry => ({
      id: title,
      title,
      tags,
      author: 'user',
      format: 'json',
      source: 'builtin',
      addedAt: 0,
    });
    const list = [e('Glass Harbor', ['arpeggio']), e('Low Tide Chug', ['palm-mute']), e('Seven Locks', ['odd-time'])];
    expect(searchLibrary(list, 'tide').map((x) => x.title)).toEqual(['Low Tide Chug']);
    expect(searchLibrary(list, 'palm')[0]!.title).toBe('Low Tide Chug');
    expect(searchLibrary(list, 'svlk')[0]!.title).toBe('Seven Locks');
    expect(searchLibrary(list, '')).toHaveLength(3);
    expect(fuzzyScore('zzz', 'Glass')).toBe(-1);
  });
});

describe('recording.exportFormat', () => {
  test('defaults to wav and accepts only known formats', () => {
    expect(mergeSettings({}).recording.exportFormat).toBe('wav');
    expect(mergeSettings({ recording: { exportFormat: 'flac' } }).recording.exportFormat).toBe('flac');
    expect(mergeSettings({ recording: { exportFormat: 'mp3' } }).recording.exportFormat).toBe('wav');
  });
});

describe('recording.exportFolder', () => {
  test('defaults to null and keeps a valid path', async () => {
    const { mergeSettings } = await import('../src/settings/settings.ts');
    expect(mergeSettings({}).recording.exportFolder).toBeNull();
    expect(mergeSettings({ recording: { exportFolder: 'D:\\Exports' } }).recording.exportFolder).toBe('D:\\Exports');
    expect(mergeSettings({ recording: { exportFolder: '  ' } }).recording.exportFolder).toBeNull();
    expect(mergeSettings({ recording: { exportFolder: 5 } }).recording.exportFolder).toBeNull();
  });
});
