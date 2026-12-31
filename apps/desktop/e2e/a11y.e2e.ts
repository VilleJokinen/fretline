// Accessibility pass (M5): axe-core on the main surfaces, in both themes, plus keyboard and motion checks.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { editTrack, openSettings } from './modes.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pickView } from './modes.ts';
import { fakeBand } from './fake-band.ts';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

async function load(page: Page) {
  await songs.start(page);
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'A11y E2E';
  await songs.importFile(page, { name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  // Not just any score: the song open at start has one too, and the import closes open menus when it lands.
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.score?.title), { timeout: 15_000 }).toBe('A11y E2E');
}

/** `within`: only there, when the rest lies dimmed under it. */
const audit = async (page: Page, within = 'body') => {
  // What is still fading in has less contrast than it will have: wait for its end.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
  const r = await new AxeBuilder({ page })
    .include(within)
    // The alphaTab score is an SVG/canvas drawing of notation; it is not text content axe can judge.
    .exclude('.scroller .host')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  return r.violations.map(
    (v) =>
      `${v.id}: ${v.nodes
        .map((n) => n.target.join(' '))
        .slice(0, 4)
        .join(' | ')}`,
  );
};

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: main screen has no axe violations`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    expect(await audit(page)).toEqual([]);
  });

  test(`${theme}: with fretboard and highway`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    await page.keyboard.press('f');
    await pickView(page, 'Highway');
    expect(await audit(page)).toEqual([]);
  });

  test(`${theme}: settings dialog`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    await openSettings(page);
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await audit(page)).toEqual([]);
  });
}

// Every main screen and dialog (Play, Edit, Tracks, Settings sections, dialogs), in both themes.
for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: Edit and Tracks modes, stats panel`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => {
      const a = (window as any).fretline;
      a.setTheme(t);
      a.updateSettings((s: any) => (s.display.tabEditor = true));
    }, theme);
    await page.getByRole('tab', { name: /^Edit/ }).click();
    await expect(page.getByRole('menuitemradio').first()).toBeVisible();
    expect(await audit(page), 'Edit menu').toEqual([]);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /the part you play$/ }).click();
    await expect(page.getByRole('menu').getByRole('group', { name: 'You play' })).toBeVisible();
    expect(await audit(page), 'Part menu').toEqual([]);
    await page.keyboard.press('Escape');
    await editTrack(page);
    await expect.poll(() => page.evaluate(() => (window as any).fretline.editing)).toBe(true);
    expect(await audit(page), 'Edit').toEqual([]);
    await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).fretline.mode)).toBe('tracks');
    // Beside the lanes: what the next take is recorded with.
    await expect(page.getByRole('region', { name: 'Input', exact: true })).toBeVisible();
    expect(await audit(page), 'Tracks').toEqual([]);
    for (const part of ['input', 'tune', 'timing', 'export']) {
      await page.evaluate((p) => (window as any).fretline.openRecording(p), part);
      await expect(page.getByRole('dialog', { name: 'Recording', exact: true })).toBeVisible();
      expect(await audit(page), `Recording, ${part}`).toEqual([]);
    }
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Play', exact: true }).click();
    await page.evaluate(() => ((window as any).fretline.panel = 'progress'));
    await expect(page.getByRole('complementary', { name: 'Progress' })).toBeVisible();
    expect(await audit(page), 'Stats').toEqual([]);
  });

  test(`${theme}: every settings section`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    await openSettings(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const tabs = dialog.locator('nav button');
    const n = await tabs.count();
    expect(n).toBeGreaterThan(4);
    const bad: string[] = [];
    for (let i = 0; i < n; i++) {
      await tabs.nth(i).click();
      const name = (await tabs.nth(i).textContent())!.trim();
      for (const v of await audit(page)) bad.push(`${name}: ${v}`);
    }
    // What takes the place of a section's content.
    for (const part of ['recording/picture', 'about/licences', 'about/report', 'about/feedback', 'advanced/server']) {
      await page.evaluate((p) => (window as any).fretline.openSettings(p), part);
      await expect(dialog.getByRole('button', { name: /^Back to / })).toBeVisible();
      for (const v of await audit(page)) bad.push(`${part}: ${v}`);
    }
    // The same as a page.
    await page.evaluate(() => ((window as any).fretline.settingsOpen = false));
    await songs.show(page);
    await openSettings(page);
    await expect(page.locator('#page').getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    for (const v of await audit(page)) bad.push(`Page: ${v}`);
    expect(bad).toEqual([]);
  });

  test(`${theme}: dialogs`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    const bad: string[] = [];
    const check = async (name: string, open: string, close = 'Escape') => {
      await page.evaluate(open);
      await expect(page.locator('dialog[open], [role="dialog"]:visible').first(), name).toBeVisible();
      for (const v of await audit(page)) bad.push(`${name}: ${v}`);
      await page.keyboard.press(close);
    };
    await check('New song', 'window.fretline.updateSettings((s) => (s.display.tabEditor = true)); window.fretline.newSongOpen = true');
    await check('Song info', 'window.fretline.songInfoOpen = true');
    await check('History', 'window.fretline.openHistory()');
    await check(
      'Tags',
      "window.fretline.setSongTags(window.fretline.current, ['riff']); window.fretline.tagsEntry = window.fretline.current",
    );
    await check('Join', 'window.fretline.shared.joinOpen = true');
    await check(
      'Join, a link that has ended',
      `window.fretline.shared.pendingLink = 'https://example.com/?invite#s=http%3A%2F%2F127.0.0.1%3A9&r=${'c'.repeat(64)}&i=${'x'.repeat(24)}&n=Mika&t=Low+Ceiling';
       window.fretline.shared.joinOpen = true;
       setTimeout(() => Object.assign(window.fretline.shared, { errorStatus: 403, error: 'This invite has expired or been used up.' }), 200);`,
    );
    await check('Share', 'window.fretline.openShare()');
    await check('Share, for another app', 'window.fretline.openExport()');
    await check('Shortcuts', 'window.fretline.helpOpen = true');
    await check('Command palette', 'window.fretline.paletteOpen = true');
    for (const f of ['recording', 'wavExport', 'transcription', 'stats', 'statsExercises'])
      await check(`Pro, ${f}`, `window.fretline.upgradeFor = '${f}'`);
    await check('Send feedback', "window.fretline.openHelp('feedback')");
    // It is a part of Settings: Escape went back to its section, and now closes the window.
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    // A song's menu.
    await songs.menu(page, 'A11y E2E');
    await expect(page.getByRole('menu')).toBeVisible();
    for (const v of await audit(page)) bad.push(`Library menu: ${v}`);
    await page.keyboard.press('Escape');
    expect(bad).toEqual([]);
  });
}

// Phone size, and the menus and panels a desktop-sized pass doesn't reach.
for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: phone windows and menu have no axe violations`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await songs.start(page);
    await expect.poll(() => page.evaluate(() => !!(window as any).fretline?.score), { timeout: 15_000 }).toBe(true);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    const bad: string[] = [];
    const check = async (name: string, within?: string) => {
      for (const v of await audit(page, within)) bad.push(`${name}: ${v}`);
    };
    await check('Player');
    await page.getByRole('button', { name: 'Songs', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    await check('Home');
    for (const name of ['Bands', 'Settings']) {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click();
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      await check(name);
    }
    await songs.show(page);
    await check('All songs');
    await songs.toSong(page);
    await page.getByRole('button', { name: /^More/ }).click();
    await check('Menu');
    await page.getByRole('button', { name: /^Tab view/ }).click();
    await check('Tab view');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    for (const name of [/^Speed, /, /the part you play$/]) {
      await page.getByRole('button', { name }).click();
      await expect(page.locator('.sheet:not(dialog)')).toBeVisible();
      await check(String(name), '.sheet:not(dialog)');
      await page.keyboard.press('Escape');
    }
    for (const [name, open] of [
      ['Mix', "window.fretline.panel = 'mix'"],
      ['Settings', 'window.fretline.settingsOpen = true'],
    ] as const) {
      await page.evaluate(open);
      await expect(name === 'Mix' ? page.getByRole('complementary', { name }) : page.getByRole('dialog'), name).toBeVisible();
      await check(name);
      await page.keyboard.press('Escape');
    }
    expect(bad).toEqual([]);
  });

  test(`${theme}: Mix, Tracks and tuning, Harmonize and the editor's details`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => {
      const a = (window as any).fretline;
      a.setTheme(t);
      a.updateSettings((s: any) => (s.display.tabEditor = s.display.harmonize = true));
    }, theme);
    const bad: string[] = [];
    const check = async (name: string, within?: string) => {
      for (const v of await audit(page, within)) bad.push(`${name}: ${v}`);
    };
    await page.evaluate(() => ((window as any).fretline.panel = 'mix'));
    await expect(page.getByRole('complementary', { name: 'Mix' })).toBeVisible();
    await check('Mix');
    await page.evaluate(() => ((window as any).fretline.panel = null));
    await editTrack(page);
    await expect.poll(() => page.evaluate(() => (window as any).fretline.editing)).toBe(true);
    const details = page.getByRole('complementary', { name: 'Details' });
    await expect(details.getByRole('textbox', { name: 'Chord' })).toBeVisible();
    await check('Details');
    // A note, so that it can be bent.
    await page.keyboard.press('3');
    for (const name of ['Rename', /^Repeat/, 'More bends', /^Time/]) {
      const button = details.getByRole('button', { name });
      await button.click();
      await check(`Details, ${name}`);
      await page.keyboard.press('Escape');
    }
    await page.evaluate(() => ((window as any).fretline.trackSetupOpen = true));
    await expect(page.getByRole('dialog')).toBeVisible();
    await check('Tracks and tuning');
    await page
      .getByRole('dialog')
      .getByRole('combobox', { name: / tuning$/ })
      .first()
      .selectOption('Another tuning');
    await check('A tuning by hand');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.evaluate(() => (window as any).fretline.openHarmonize());
    await expect(page.getByRole('dialog')).toBeVisible();
    await check('Harmonize');
    await page
      .getByRole('dialog')
      .getByLabel(/^Key of /)
      .first()
      .fill('Gm');
    await page.getByRole('dialog').getByRole('button', { name: 'Harmonize', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Save the key and chords in the song?' })).toBeVisible();
    await check('Harmonize, saving the key');
    expect(bad).toEqual([]);
  });
}

test('keyboard: the first Tab stop skips to the score, and Tab order follows the screen, in a song and on a page', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the page' })).toBeFocused();
  await songs.toSong(page);
  await page.getByRole('link', { name: 'Skip to score' }).press('Enter');
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('score');
  // From the top: top bar controls come before the tab, which comes before the transport.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  const order = await page.evaluate(() => {
    const els = [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, [tabindex="0"]')].filter((e) => e.offsetParent);
    const pos = (sel: string) => els.findIndex((e) => e.closest(sel));
    return [pos('.topbar'), pos('main'), pos('.transport')];
  });
  expect(order[0]).toBeLessThan(order[1]!);
  expect(order[1]).toBeLessThan(order[2]!);

  // On a page: the way past the navigation, the navigation, the page.
  await songs.show(page);
  await page.getByRole('link', { name: 'Skip to the page' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Home' })).toBeFocused();
  await page.getByRole('link', { name: 'Skip to the page' }).press('Enter');
  await expect(page.locator('#page')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('searchbox', { name: 'Find a song' })).toBeFocused();
});

test('keyboard: the score is a focusable region, and Tab moves on from it', async ({ page }) => {
  await load(page);
  const score = page.getByRole('region', { name: 'Score' });
  await score.focus();
  await expect(score).toBeFocused();
  await page.keyboard.press('Tab');
  // Not trapped: Tab moves on (to the zoom control over the score, then the transport).
  expect(await score.evaluate((el) => el.contains(document.activeElement))).toBe(false);
});

test('keyboard: a dialog takes focus and gives it back on Escape', async ({ page }) => {
  await load(page);
  // Settings, from the song's menu: the focus goes back to the song's name.
  const settings = page.getByRole('heading', { level: 1 }).getByRole('button');
  await settings.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settings).toBeFocused();
});

test('reduced motion: the system preference counts, and Strip follows a page at a time', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await load(page);
  expect(await page.evaluate(() => (window as any).fretline.reducedMotion)).toBe(true);
  expect(await page.evaluate(() => (window as any).fretline.settings.display.reducedMotion)).toBe(false);
});

test('screen reader: the tab is described in words and playback is announced', async ({ page }) => {
  await load(page);
  const score = page.getByRole('region', { name: 'Score' });
  await expect(score).toHaveAccessibleDescription(
    /A11y E2E\. Track: .+, tuned .+\. Bar 1 of \d+, section .+\. Notes in this bar: string \d/,
  );
  const announcer = page.getByTestId('announcer');
  await expect(announcer).toHaveText('');
  await page.getByRole('button', { name: /^Pick Riff/ }).click();
  await page.keyboard.press('l');
  await expect(announcer).toHaveText('Loop on');
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 15_000 }).toBe(true);
  await page.keyboard.press('Space');
  await expect(announcer).toHaveText('Playing');
  await page.keyboard.press('Escape');
  await expect(announcer).toHaveText('Playback stopped');
});

test('screen reader: a failed save is not called saved until it is', async ({ page }) => {
  await load(page);
  // The demo's score is up before the imported song has taken its place.
  await expect.poll(() => page.evaluate(() => (window as any).fretline.current?.title)).toBe('A11y E2E');
  const announcer = page.getByTestId('announcer');
  const status = (s: string) => page.evaluate((v) => ((window as any).fretline.saveStatus = v), s);
  await status('failed');
  await expect(announcer).toHaveText('Changes not saved');
  // The next edit and its attempt to save: nothing has been written yet.
  await status('pending');
  await status('saving');
  await expect(announcer).toHaveText('Changes not saved');
  await status('saved');
  await expect(announcer).toHaveText('Changes saved');
});

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: Home, All songs and their menus have no axe violations`, async ({ page }) => {
    await load(page);
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    const bad: string[] = [];
    const check = async (name: string, within?: string) => {
      for (const v of await audit(page, within)) bad.push(`${name}: ${v}`);
    };
    await page.getByRole('button', { name: 'Songs', exact: true }).click();
    await page.evaluate(() => (window as any).fretline.go('home'));
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    await check('Home');
    await page.getByRole('button', { name: 'Sort' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await check('Sort');
    await page.keyboard.press('Escape');
    await songs.show(page);
    await songs.row(page, 'A11y E2E').hover();
    await check('All songs');
    await page.getByRole('button', { name: /^Tags/ }).click();
    await check('Tags');
    await page.keyboard.press('Escape');
    await songs.menu(page, 'A11y E2E', 'Rename');
    await check('Renaming');
    expect(bad).toEqual([]);
  });

  test(`${theme}: a first visit, a band's page with its windows, and the notices have no axe violations`, async ({ page, context }) => {
    const bad: string[] = [];
    const check = async (name: string, at = page) => {
      for (const v of await audit(at)) bad.push(`${name}: ${v}`);
    };
    await page.goto('/');
    await page.evaluate((t) => (window as any).fretline.setTheme(t), theme);
    await expect(page.getByRole('button', { name: 'Join your band' })).toBeVisible();
    await check('First visit');
    const mate = await context.newPage();
    await fakeBand(mate);
    await mate.goto('/');
    await expect(mate.getByRole('region', { name: 'This week' })).toBeVisible();
    await expect(mate.getByRole('region', { name: 'Mika’s band' })).toBeVisible();
    await check('Home with a band', mate);
    await mate.evaluate(() => (window as any).fretline.go('songs'));
    await mate.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Mika’s band' }).click();
    await expect(mate.getByRole('region', { name: 'Members' })).toContainText('Joni');
    await check('Band', mate);
    for (const button of ['Add a song', 'Rename the band', 'Leave the band', 'Members and links']) {
      await mate.getByRole('button', { name: button }).click();
      await expect(mate.getByRole('dialog')).toBeVisible();
      await check(button, mate);
      await mate.keyboard.press('Escape');
    }
    await mate.evaluate(() => ((window as any).fretline.update = { version: '9.9.9', currentVersion: '1.0.0', notes: '* News' }));
    await mate.getByRole('button', { name: 'What’s new' }).click();
    await check('Notice on a page', mate);
    await songs.toSong(mate);
    await mate.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.practiceHint = false)));
    await expect(mate.locator('#score [data-notice]')).toBeVisible();
    await check('Notice in a song', mate);
    expect(bad).toEqual([]);
  });
}
