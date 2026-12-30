// Settings, one after another: changed, seen in what is stored, and still so after a reload; on the page and in the window
// over a song. And settings stored by the version before the new Settings (0.13) are read as they were.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openSettings } from './modes.ts';
import * as songs from './songs.ts';

const app = <T = any>(page: Page, code: string) =>
  page.evaluate(`(() => { const a = window.fretline; return (${code}); })()`) as Promise<T>;
const stored = (page: Page, path: string) =>
  page.evaluate((keys) => keys.reduce((at, k) => at?.[k], JSON.parse(localStorage.getItem('fretline.settings') ?? '{}')), path.split('.'));

/** One setting: where it is, how it is changed, and what the control says then. */
interface One {
  section: string;
  /** What is pressed first, for one that is in a part of its section. */
  part?: string;
  name: string;
  change: (at: Locator) => Promise<unknown>;
  /** Holds once it is changed, and after a reload. */
  shows: (at: Locator) => Promise<unknown>;
  path: string;
  value: unknown;
}

const toggle = (section: string, name: string, path: string, value: boolean): One => ({
  section,
  name,
  path,
  value,
  change: (at) => at.getByRole('switch', { name, exact: true }).setChecked(value),
  shows: (at) => expect(at.getByRole('switch', { name, exact: true })).toBeChecked({ checked: value }),
});
const slider = (section: string, name: string, path: string, value: number, part?: string): One => ({
  section,
  part,
  name,
  path,
  value,
  change: (at) => at.getByRole('slider', { name, exact: true }).fill(String(value)),
  shows: (at) => expect(at.getByRole('slider', { name, exact: true })).toHaveValue(String(value)),
});
const field = (section: string, name: string, path: string, value: unknown, typed: string, words = typed, part?: string): One => ({
  section,
  part,
  name,
  path,
  value,
  change: async (at) => {
    await at.getByLabel(name, { exact: true }).fill(typed);
    await at.getByLabel(name, { exact: true }).press('Tab');
  },
  shows: (at) => expect(at.getByLabel(name, { exact: true })).toHaveValue(words),
});
const select = (section: string, name: string, path: string, value: string): One => ({
  section,
  name,
  path,
  value,
  change: (at) => at.getByRole('combobox', { name, exact: true }).selectOption(value),
  shows: (at) => expect(at.getByRole('combobox', { name, exact: true })).toHaveValue(value),
});
const choice = (section: string, name: string, option: string, path: string, value: string): One => {
  const button = (at: Locator) => at.getByRole('group', { name, exact: true }).getByRole('button', { name: option, exact: true });
  return {
    section,
    name,
    path,
    value,
    change: (at) => button(at).click(),
    shows: (at) => expect(button(at)).toHaveAttribute('aria-pressed', 'true'),
  };
};

/** Every setting of the browser version, each to something it isn't at first. */
const ALL: One[] = [
  choice('Look', 'Theme', 'Light', 'theme', 'light'),
  select('Look', 'Open songs as', 'display.defaultView', 'horizontal'),
  toggle('Look', 'Colour the fret numbers by string', 'display.tabStringColors', true),
  toggle('Look', 'Fretboard under the tab', 'display.fretboard', true),
  toggle('Look', 'Draw the fretboard as you look down on it', 'display.fretboardFlip', true),
  toggle('Look', 'Less motion', 'display.reducedMotion', true),
  toggle('Look', 'Show the demo songs', 'library.showExamples', false),
  toggle('Look', 'Show tips', 'display.practiceHint', false),
  slider('Sound', 'Master volume', 'audio.masterVolume', 0.5),
  slider('Sound', 'Click volume', 'audio.metronomeVolume', 1.5),
  slider('Sound', 'Reverb', 'audio.reverb', 0.25),
  toggle('Sound', 'Even out loud and quiet', 'audio.compressor', true),
  toggle('Sound', 'Muted guitar sound', 'audio.mutedGuitar', true),
  choice('Practice', 'Count-in when looping', 'First pass only', 'practice.loopCountIn', 'firstPass'),
  toggle('Practice', 'Ask after each pass how it went', 'practice.grading', false),
  toggle('Practice', 'Stop goes back to where you started', 'practice.returnToStart', false),
  field('Practice', 'Daily goal (min, 0 = off)', 'practice.dailyMinutes', 25, '25', '25 min'),
  field('Practice', 'Start %', 'practice.trainer.startPercent', 55, '55', '55 %'),
  field('Practice', 'Target %', 'practice.trainer.targetPercent', 110, '110', '110 %'),
  field('Practice', 'Step %', 'practice.trainer.step', 4, '4', '4 %'),
  field('Practice', 'N', 'practice.trainer.n', 3, '3'),
  select('Practice', 'Speed up', 'practice.trainer.advance', 'everyN'),
  select('Practice', 'On a bad pass', 'practice.trainer.onBad', 'stepBack'),
  select('Practice', 'At target', 'practice.trainer.onTarget', 'push'),
  slider('Recording', 'Extra latency offset', 'audio.latencyOffsetMs', 40, 'Line them up'),
  {
    section: 'Shortcuts',
    name: 'the key of the click',
    path: 'shortcuts.metronome',
    value: 'KeyY',
    change: async (at) => {
      await at.getByRole('button', { name: /^Click: a tick on every beat: / }).click();
      await at.page().keyboard.press('y');
    },
    shows: (at) => expect(at.getByRole('button', { name: 'Click: a tick on every beat: Y', exact: true })).toBeVisible(),
  },
  field('Bands', 'Your name', 'profile.name', 'Mika', 'Mika'),
  {
    section: 'Bands',
    name: 'Your colour',
    path: 'profile.color',
    value: '#5cb85c',
    change: (at) => at.getByRole('radio', { name: 'Colour 4' }).check(),
    shows: (at) => expect(at.getByRole('radio', { name: 'Colour 4' })).toBeChecked(),
  },
  toggle('Advanced', 'Tab editor', 'display.tabEditor', false),
  toggle('Advanced', 'Hear notes as you type them', 'display.editorHearNotes', false),
  toggle('Advanced', 'Key hints on a new song', 'display.editorHint', false),
  toggle('Advanced', 'Harmonize', 'display.harmonize', true),
  toggle('Advanced', 'Write takes as tab', 'display.transcription', true),
  toggle('Advanced', 'New audio engine', 'audio.experimentalEngine', true),
  toggle('Advanced', 'Amp sim on distorted guitars', 'audio.ampSim', false),
  toggle('Advanced', 'Show test songs', 'library.showTestSongs', false),
  field('Advanced', 'Address', 'sharing.server', 'https://sync.example.test', 'https://sync.example.test', undefined, 'Change'),
  field('Advanced', 'Create token', 'sharing.createToken', 'a-token', 'a-token', undefined, 'Change'),
];

/** What some of them do, seen where they do it. */
const EFFECTS: Record<string, (page: Page) => Promise<unknown>> = {
  Theme: (page) => expect(page.locator('html')).toHaveAttribute('data-theme', 'light'),
  'Less motion': (page) => expect(page.locator('html')).toHaveAttribute('data-still', ''),
};

for (const shell of ['page', 'window'] as const) {
  test(`every setting changes, is stored and is still so after a reload: the ${shell}`, async ({ page }) => {
    test.setTimeout(90_000);
    // Nobody answers at the address that is typed.
    await page.context().route('https://sync.example.test/**', (r) => r.abort());
    const begin = async () => {
      if (shell === 'window') await songs.toSong(page);
      else await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
      await openSettings(page);
      const at = shell === 'window' ? page.getByRole('dialog', { name: 'Settings', exact: true }) : page.locator('#page');
      await expect(at.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
      return at;
    };
    const show = async (at: Locator, one: One) => {
      await at.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: one.section, exact: true }).click();
      if (one.part) await at.getByRole('button', { name: one.part, exact: true }).click();
    };
    await page.goto('/');
    await page.waitForFunction(() => !!(window as any).fretline);
    // A new user's colour is any of the eight.
    await app(page, "a.updateSettings((s) => (s.profile.color = '#e8a33d'))");
    let at = await begin();
    for (const one of ALL) {
      await test.step(`${one.section}: ${one.name}`, async () => {
        await show(at, one);
        expect(await stored(page, one.path), 'before').not.toEqual(one.value);
        await one.change(at);
        await one.shows(at);
        await expect.poll(() => stored(page, one.path)).toEqual(one.value);
        await EFFECTS[one.name]?.(page);
      });
    }
    const before = await page.evaluate(() => localStorage.getItem('fretline.settings'));
    await page.reload();
    at = await begin();
    for (const one of ALL) {
      await test.step(`after a reload, ${one.section}: ${one.name}`, async () => {
        await show(at, one);
        await one.shows(at);
      });
    }
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('fretline.settings')))!)).toEqual(JSON.parse(before!));
    // And where the songs are, the demo songs are gone.
    await app(page, '(a.settingsOpen = false)');
    await songs.show(page);
    await expect(songs.titles(page)).toHaveCount(0);
  });
}

/** As version 0.13 wrote them, with everything changed. Not to be brought up to date: people have these. */
const FROM_0_13 = {
  version: 1,
  theme: 'light',
  audio: {
    soundFont: 'default',
    latencyOffsetMs: 35,
    masterVolume: 0.6,
    metronomeVolume: 1.4,
    reverb: 0.3,
    compressor: true,
    mutedGuitar: true,
    experimentalEngine: true,
    ampSim: false,
  },
  practice: {
    countIn: true,
    loopCountIn: 'firstPass',
    metronome: true,
    returnToStart: false,
    grading: false,
    dailyMinutes: 20,
    trainer: { startPercent: 50, targetPercent: 105, step: 3, advance: 'everyN', n: 4, onBad: 'stepBack', onTarget: 'stop' },
  },
  display: {
    zoom: 1.2,
    defaultView: 'highway',
    reducedMotion: true,
    showLibrary: false,
    showMixer: false,
    tabEditor: false,
    editorHearNotes: false,
    editorHint: false,
    editDetails: false,
    tracksPanel: false,
    practiceHint: false,
    fretboard: true,
    fretboardFlip: true,
    transcription: true,
    harmonize: true,
    tabStringColors: true,
  },
  library: { sort: 'title', reverse: true, homeSort: 'newest', showExamples: true, showTestSongs: true },
  shortcuts: { metronome: 'KeyY' },
  profile: { id: '0123456789abcdef', name: 'Mika', color: '#5cb85c' },
  sharing: { server: '', createToken: 'a-token' },
  claude: { defaultTuning: 'Drop D', reviewSharedEdits: false },
  updates: { checkAtStartup: false, skipVersion: '0.6.9' },
  recording: {
    device: 'usb:1',
    deviceName: 'USB Audio',
    channel: 2,
    offsets: { 'usb:1': -12 },
    calibrations: { 'usb:1': { offsetMs: -12, spreadMs: 1.5, used: 8, total: 8, at: '2026-11-02T18:00:00.000Z' } },
    exportFolder: 'D:\\Takes',
    exportFormat: 'flac',
    transcribeSensitivity: 'strict',
    transcribeGuide: false,
  },
};

test('settings stored by version 0.13 are read as they were, and Settings shows them', async ({ page }) => {
  await page.addInitScript((s) => {
    if (!localStorage.getItem('fretline.settings')) localStorage.setItem('fretline.settings', JSON.stringify(s));
  }, FROM_0_13);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  expect(await app(page, 'JSON.parse(JSON.stringify(a.settings))')).toEqual(FROM_0_13);
  await openSettings(page);
  const at = page.locator('#page');
  const section = (name: string) =>
    at.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name, exact: true }).click();
  await expect(at.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
  await expect(at.getByRole('combobox', { name: 'Open songs as' })).toHaveValue('highway');
  await section('Practice');
  await expect(at.getByLabel('Step %')).toHaveValue('3 %');
  await section('Shortcuts');
  await expect(at.getByRole('button', { name: 'Click: a tick on every beat: Y', exact: true })).toBeVisible();
  await section('Bands');
  await expect(at.getByRole('textbox', { name: 'Your name' })).toHaveValue('Mika');
  // One change leaves the rest alone.
  await section('Look');
  await at.getByRole('switch', { name: 'Fretboard under the tab' }).uncheck();
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('fretline.settings')!)))
    .toEqual({ ...FROM_0_13, display: { ...FROM_0_13.display, fretboard: false } });
});

test('the names Settings had before still lead to where the setting is now', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  for (const [old, now] of [
    ['general', 'Look'],
    ['audio', 'Sound'],
    ['sharing', 'Bands'],
    ['account', 'Account and plan'],
    ['help', 'Report a problem'],
    ['updates', 'About and updates'],
  ] as const) {
    await app(page, `(a.settingsPage = '${old}', a.settingsOpen = true)`);
    await expect(page.locator('#page').getByRole('heading', { level: 2, name: now, exact: true }), old).toBeVisible();
    await app(page, '(a.settingsOpen = false)');
  }
});
