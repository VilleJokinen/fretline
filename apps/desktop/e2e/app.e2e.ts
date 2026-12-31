import { expect, test, type Page } from '@playwright/test';
import { PRODUCT_NAME } from '../../../product-name.ts';
import { SUPPORT_EMAIL } from '../../../support-address.ts';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openSettings } from './modes.ts';
import * as songs from './songs.ts';

const FIXTURES = join(import.meta.dirname, '../../../packages/fixtures');
const builtins = readdirSync(join(FIXTURES, 'valid'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(FIXTURES, 'valid', f), 'utf8')).meta.title as string);

/** Fails the test on any uncaught page error or console error. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  return errors;
}

type AppState = { title?: string; score: boolean; bars?: number; bar: number; playing: boolean; speed: number; zoom: number };
const state = (page: Page) =>
  page.evaluate((): AppState => {
    const a = (window as any).fretline;
    return {
      title: a.current?.title,
      score: !!a.score,
      bars: a.timeline?.bars?.length,
      bar: a.bar,
      playing: a.playing,
      speed: a.speed,
      zoom: a.zoom,
    };
  });

const library = songs.list;
const row = songs.row;

async function openSong(page: Page, title: string) {
  await songs.open(page, title);
  await expect.poll(async () => (await state(page)).title).toBe(title);
  await expect.poll(async () => (await state(page)).score, { timeout: 15_000 }).toBe(true);
}

async function importFile(page: Page, name: string, contents: string) {
  await songs.importFile(page, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(contents) });
}

test.beforeEach(async ({ page }) => {
  await songs.start(page);
  await expect.poll(() => page.evaluate(() => (window as any).fretline.entries.length)).toBeGreaterThan(0);
});

test('Escape stops and goes back to where Play was pressed, and pausing keeps the place in a repeat', async ({ page }) => {
  const at = () => page.evaluate(() => [(window as any).fretline.bar, (window as any).fretline.player.tickPosition] as [number, number]);
  const play = page.locator('.play');
  await openSong(page, 'Low Tide Chug'); // Its first bar is played four times.
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 15_000 }).toBe(true);
  for (let i = 0; i < 2; i++) {
    await play.click();
    await expect.poll(async () => (await at())[1]).toBeGreaterThan(1500);
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await state(page)).playing).toBe(false);
    // Longer than the synth takes to answer, which used to move it on again.
    await page.waitForTimeout(300);
    expect((await at())[1]).toBeLessThan(10);
  }
  await play.click();
  await expect.poll(async () => (await at())[0], { timeout: 10_000 }).toBe(1);
  await page.waitForTimeout(400);
  await play.click();
  await expect.poll(async () => (await state(page)).playing).toBe(false);
  await page.waitForTimeout(300);
  expect((await at())[0]).toBe(1);
});

test('lists every bundled example song', async ({ page }) => {
  await songs.show(page);
  await expect(library(page).locator('.title').first()).toBeVisible();
  const titles = await library(page).locator('.title').allInnerTexts();
  expect(titles.sort()).toEqual([...builtins].sort());
});

test('coming back the next day: the song practised last says so, and a click in the middle of its row opens it as it was', async ({
  page,
}) => {
  for (const title of ['Older song', 'Practised song']) {
    const song = JSON.parse(readFileSync(join(FIXTURES, 'valid/riff-drop-c-sharp.json'), 'utf8'));
    song.meta.title = title;
    await importFile(page, `${title}.json`, JSON.stringify(song));
    await expect.poll(async () => (await state(page)).title).toBe(title);
  }
  const practised = row(page, 'Practised song');
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 15_000 }).toBe(true);
  await page.getByRole('button', { name: /^Pick Riff/ }).click();
  await page.evaluate(() => (window as any).fretline.setSpeed(0.8));
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).playing).toBe(true);
  await songs.show(page);
  await expect(practised).toContainText('today');
  await songs.open(page, 'Older song');
  await expect.poll(async () => (await state(page)).title).toBe('Older song');

  await page.addInitScript(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 86_400_000;
  });
  await songs.reload(page);
  await songs.show(page);
  await expect(practised).toContainText('yesterday');
  // Its buttons are at the ends of the row.
  await practised.click();
  await expect.poll(async () => (await state(page)).title).toBe('Practised song');
  await expect.poll(async () => (await state(page)).speed).toBe(0.8);
  // The loop comes back once the score is loaded, after the title and speed.
  await expect.poll(() => page.evaluate(() => (window as any).fretline.loop?.firstBar)).toBe(0);
});

test('the field narrows the list, also by tag', async ({ page }) => {
  await songs.show(page);
  const search = page.getByRole('searchbox', { name: 'Find a song' });
  await search.fill('gallop');
  await expect(library(page).locator('.title')).toHaveText(['Iron Gate Gallop']);
  await search.fill('zzzz-nothing');
  await expect(library(page).locator('.empty')).toContainText('No matches.');
  await search.fill('#gallop');
  await expect(library(page).locator('.title')).toHaveText(['Iron Gate Gallop']);
  await search.fill('');
  await expect(library(page).locator('.title')).toHaveCount(builtins.length);
});

for (const title of builtins) {
  test(`renders "${title}" without errors`, async ({ page }) => {
    const errors = watchErrors(page);
    await openSong(page, title);
    await expect(page.locator('.problem')).toHaveCount(0);
    await expect(page.locator('main svg, main canvas').first()).toBeVisible();
    expect((await state(page)).bars).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
}

test('plays, pauses and stops', async ({ page }) => {
  await openSong(page, 'Pentatonic Ladder');
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 20_000 }).toBe(true);
  const play = page.locator('button.play');
  await expect(play).toBeEnabled();
  await play.click();
  await expect.poll(async () => (await state(page)).playing).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as any).fretline.currentTick()), { timeout: 10_000 }).toBeGreaterThan(0);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).playing).toBe(false);
  await page.getByRole('button', { name: 'Back to the start' }).click();
  await expect.poll(async () => (await state(page)).bar).toBe(0);
});

test('speed and zoom controls', async ({ page }) => {
  await openSong(page, 'Minimal');
  await page.getByRole('button', { name: 'Slower' }).click();
  await expect.poll(async () => (await state(page)).speed).toBeCloseTo(0.95);
  await page.getByRole('button', { name: 'Faster' }).click();
  await page.getByRole('button', { name: 'Faster' }).click();
  await expect.poll(async () => (await state(page)).speed).toBeCloseTo(1.05);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await state(page)).zoom).toBeCloseTo(1.1);
});

test('loop needs a selected range first, then toggles', async ({ page }) => {
  await openSong(page, 'Glass Harbor');
  await page.evaluate(() => (window as any).fretline.clearLoop());
  const loop = page.locator('button.loop');
  await page.keyboard.press('l');
  // Nothing selected: looping doesn't start, a hint says what to do.
  await expect(page.getByText(/Pick bars to loop first/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).fretline.loop)).toBeNull();
  await page
    .getByRole('group', { name: /^Sections/ })
    .getByRole('button')
    .nth(1)
    .click();
  expect(await page.evaluate(() => (window as any).fretline.loop.enabled)).toBe(false);
  await loop.click();
  await expect.poll(() => loop.evaluate((b) => b.classList.contains('on'))).toBe(true);
  // The press that turns it on opens its pop-up too, which has the switch.
  await page.getByRole('dialog', { name: 'Loop' }).getByRole('switch', { name: 'Loop' }).click();
  await expect.poll(() => loop.evaluate((b) => b.classList.contains('on'))).toBe(false);
});

for (const width of [1400, 1100]) {
  test(`selecting a part doesn't move the buttons after Loop (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openSong(page, 'Glass Harbor');
    await page.evaluate(() => (window as any).fretline.clearLoop());
    const loop = page.locator('button.loop');
    const slower = page.getByRole('button', { name: 'Slower' });
    const before = [(await loop.boundingBox())!.width, (await slower.boundingBox())!.x];
    await page
      .getByRole('group', { name: /^Sections/ })
      .getByRole('button')
      .nth(1)
      .click();
    await expect(loop).not.toHaveText('Loop');
    expect([(await loop.boundingBox())!.width, (await slower.boundingBox())!.x]).toEqual(before);
  });
}

test('loops a section at half speed', async ({ page }) => {
  await openSong(page, 'Glass Harbor');
  const sections = await page.evaluate(() => (window as any).fretline.timeline.sections.map((s: any) => [s.firstBar, s.lastBar]));
  expect(sections.length).toBeGreaterThan(1);
  const bar = page.getByRole('group', { name: /^Sections/ });
  await bar.getByRole('button').nth(1).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).fretline.loop))
    .toEqual({ firstBar: sections[1][0], lastBar: sections[1][1], enabled: false });
  for (let i = 0; i < 10; i++) await page.getByRole('button', { name: 'Slower' }).click();
  await expect.poll(async () => (await state(page)).speed).toBeCloseTo(0.5);
});

test('dragging across the section bar selects that range of bars without looping', async ({ page }) => {
  await openSong(page, 'Glass Harbor');
  const box = (await page.getByRole('group', { name: /^Sections/ }).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 5 });
  await page.mouse.move(box.x + box.width * 0.7, y, { steps: 5 });
  await page.mouse.up();
  const loop = await page.evaluate(() => (window as any).fretline.loop);
  expect(loop.enabled).toBe(false);
  expect(loop.lastBar).toBeGreaterThan(loop.firstBar);
});

test('the tag dropdown filters the list and the chip clears it', async ({ page }) => {
  await songs.show(page);
  await expect(library(page).locator('.title').first()).toBeVisible();
  const all = await library(page).locator('.title').count();
  await library(page).getByRole('button', { name: /^Tags/ }).click();
  const pop = page.getByRole('group', { name: 'Filter by tag' });
  await pop.getByRole('checkbox', { name: /gallop/ }).check();
  await expect(library(page).locator('.title')).toHaveText(['Iron Gate Gallop']);
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await library(page).getByRole('button', { name: 'Remove tag filter gallop' }).click();
  await expect(library(page).locator('.title')).toHaveCount(all);
});

test('settings dialog switches theme and persists it across reload', async ({ page }) => {
  await openSettings(page);
  const dialog = page.locator('dialog', { has: page.getByRole('heading', { name: 'Settings' }) });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await songs.reload(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('every settings section fits the dialog at the minimum window size', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await openSettings(page);
  const dialog = page.locator('dialog[open]');
  const nav = dialog.getByRole('navigation', { name: 'Settings sections' });
  // The dialog's code loads on the first click, and allTextContents() doesn't wait.
  await expect(nav.getByRole('button', { name: 'Look', exact: true })).toBeVisible();
  const names = await nav.getByRole('button').allTextContents();
  // Claude is listed to say it needs the desktop app.
  expect(names.map((n) => n.trim())).toEqual([
    'Look',
    'Sound',
    'Practice',
    'Recording',
    'Shortcuts',
    'Account and plan',
    'Bands',
    'Backup',
    'Claude',
    'About and updates',
    'Advanced',
  ]);
  // Checking for updates is only in the desktop app.
  await nav.getByRole('button', { name: 'About and updates' }).click();
  await expect(dialog.getByRole('button', { name: 'Report a problem' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Check now' })).toHaveCount(0);
  for (const name of names) {
    await nav.getByRole('button', { name: name.trim(), exact: true }).click();
    await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(name.trim());
    // Nothing to scroll, but in the one long list.
    if (name.trim() !== 'Shortcuts')
      expect(await dialog.locator('.body').evaluate((el) => el.scrollHeight - el.clientHeight), name).toBe(0);
    if (name.trim() === 'Recording') {
      await dialog.getByRole('button', { name: 'Line them up' }).click();
      await expect(dialog.getByRole('button', { name: 'Start click' })).toBeVisible();
    }
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1024);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
    // Nothing spills sideways: the panel never scrolls horizontally, and no control sticks out of it.
    const over = await dialog.locator('.body').evaluate((el) => {
      const right = el.getBoundingClientRect().right;
      const worst = Math.max(0, ...[...el.querySelectorAll('*')].map((c) => c.getBoundingClientRect().right - right));
      return { scroll: el.scrollWidth - el.clientWidth, worst };
    });
    expect(over, name).toEqual({ scroll: 0, worst: 0 });
  }
  // The dialog reopens on the section used last.
  await page.keyboard.press('Escape');
  await openSettings(page);
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(names.at(-1)!.trim());
});

test('stats panel opens and closes', async ({ page }) => {
  await openSong(page, 'Minimal');
  await page.getByRole('button', { name: /^Progress/ }).click();
  const panel = page.getByRole('complementary', { name: 'Progress' });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(panel).toBeHidden();
});

test('imports a song, keeps it across reload, and removes it', async ({ page }) => {
  const song = JSON.parse(readFileSync(join(FIXTURES, 'valid/minimal.json'), 'utf8'));
  song.meta.title = 'Imported In E2E';
  await importFile(page, 'e2e.json', JSON.stringify(song));
  await expect.poll(async () => (await state(page)).title).toBe('Imported In E2E');

  await songs.reload(page);
  await songs.menu(page, 'Imported In E2E', 'Remove from library');
  await expect(row(page, 'Imported In E2E')).toHaveCount(0);
  await songs.reload(page);
  await songs.show(page);
  await expect(library(page).locator('.title')).toHaveCount(builtins.length);
});

test('removing the open song opens another, and Undo brings it back open', async ({ page }) => {
  const song = JSON.parse(readFileSync(join(FIXTURES, 'valid/minimal.json'), 'utf8'));
  song.meta.title = 'Undo Remove E2E';
  await importFile(page, 'undo-remove.json', JSON.stringify(song));
  await expect.poll(async () => (await state(page)).title).toBe('Undo Remove E2E');

  const r = row(page, 'Undo Remove E2E');
  await songs.menu(page, 'Undo Remove E2E', 'Remove from library');
  await expect(r).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('Moved Undo Remove E2E to the trash.');
  // The removed song isn't left on screen.
  await expect.poll(async () => (await state(page)).title).not.toBe('Undo Remove E2E');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(r).toBeVisible();
  await expect.poll(async () => (await state(page)).title).toBe('Undo Remove E2E');
  await songs.reload(page);
  await songs.show(page);
  await expect(row(page, 'Undo Remove E2E')).toBeVisible();
});

test('an invalid song is refused at import and stays out of the library', async ({ page }) => {
  const bad = JSON.parse(readFileSync(join(FIXTURES, 'invalid/E010-bar-too-long.json'), 'utf8'));
  delete bad.$expect;
  bad.meta.title = 'Broken Song';
  await importFile(page, 'broken.json', JSON.stringify(bad));
  await expect(page.locator('.toasts')).toContainText("Can't import broken.json");
  await expect(row(page, 'Broken Song')).toHaveCount(0);
  await expect(library(page).locator('.title')).toHaveCount(builtins.length);
});

test('an unsupported file is refused with a message', async ({ page }) => {
  await importFile(page, 'notes.txt', 'hello');
  await expect(page.locator('.toasts')).toContainText("Can't import notes.txt");
});

test('renames a song, sorts by title and hides the demos', async ({ page }) => {
  const song = JSON.parse(readFileSync(join(FIXTURES, 'valid/minimal.json'), 'utf8'));
  song.meta.title = 'Zz Rename Me';
  await importFile(page, 'rename.json', JSON.stringify(song));
  await expect.poll(async () => (await state(page)).title).toBe('Zz Rename Me');
  await songs.rename(page, 'Zz Rename Me', 'Aaa Renamed');
  await expect(row(page, 'Aaa Renamed')).toBeVisible();
  await expect.poll(async () => (await state(page)).title).toBe('Aaa Renamed');

  const byName = library(page).getByRole('columnheader', { name: 'Song', exact: true });
  await byName.getByRole('button').click();
  await expect(byName).toHaveAttribute('aria-sort', 'ascending');
  await expect(library(page).locator('.title').first()).toHaveText('Aaa Renamed');

  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.library.showExamples = false)));
  await expect(library(page).locator('.title')).toHaveCount(1);
  await songs.reload(page);
  await songs.show(page);
  await expect(library(page).locator('.title')).toHaveText(['Aaa Renamed']);
  await expect(byName).toHaveAttribute('aria-sort', 'ascending');
});

test('renaming the open song sticks through later edits', async ({ page }) => {
  const song = JSON.parse(readFileSync(join(FIXTURES, 'valid/minimal.json'), 'utf8'));
  song.meta.title = 'Before';
  await importFile(page, 'open.json', JSON.stringify(song));
  await expect.poll(async () => (await state(page)).title).toBe('Before');
  const rename = async (from: string, to: string) => {
    await songs.rename(page, from, to);
    await songs.toSong(page);
  };
  const storedMeta = () =>
    page.evaluate(async () => {
      const app = (window as any).fretline;
      const f = await app.library.read(app.current.id);
      return JSON.parse(new TextDecoder().decode(f.data)).meta;
    });
  const edit = (info: object) =>
    page.evaluate(async (info) => {
      const app = (window as any).fretline;
      app.runEdit({ kind: 'songInfo', info });
      await app.flushSave();
    }, info);
  const conflict = page.getByText('was changed outside the editor');

  // Renamed in Play, then edited: the edit session starts from the renamed song.
  await rename('Before', 'In Play');
  await page.evaluate(() => (window as any).fretline.enterEdit(0));
  await edit({ description: 'one' });
  expect(await storedMeta()).toMatchObject({ title: 'In Play', description: 'one' });

  // Renamed while editing: the editor has the new title too.
  await rename('In Play', 'In Edit');
  await edit({ description: 'two' });
  expect(await storedMeta()).toMatchObject({ title: 'In Edit', description: 'two' });
  await expect(conflict).toBeHidden();
  await songs.reload(page);
  await songs.show(page);
  await expect(row(page, 'In Edit')).toBeVisible();
});

test('command palette runs actions, loops sections and opens songs', async ({ page }) => {
  await openSong(page, 'Minimal');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const input = palette.getByRole('combobox');

  await page.keyboard.press('Control+KeyK');
  await expect(palette).toBeVisible();
  await input.fill('metronome');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect.poll(() => page.evaluate(() => (window as any).fretline.settings.practice.metronome)).toBe(true);

  await page.keyboard.press('Control+KeyK');
  await input.fill('loop a');
  await expect(palette.getByRole('option').first()).toContainText('Loop A');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).fretline.loop?.enabled)).toBe(true);

  await page.keyboard.press('Control+KeyK');
  await input.fill('seven locks');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).title).toBe('Seven Locks');

  await page.keyboard.press('Control+KeyK');
  await input.fill('zzzz');
  await expect(palette.getByRole('option')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
});

test('Send feedback opens from the palette and shows exactly what is copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openSong(page, 'Minimal');
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox').fill('feedback');
  await page.keyboard.press('Enter');

  const dialog = page.locator('dialog[open]');
  const doing = dialog.getByLabel('What were you doing?');
  await expect(doing).toBeFocused();
  // Nothing to send yet.
  await expect(dialog.getByRole('button', { name: 'Copy feedback' })).toHaveCount(0);
  await doing.fill('Writing a chorus');
  await dialog.getByLabel('What would you like?').fill('A louder click');
  await dialog.getByLabel('Email for a reply (optional)').fill('bass@band.test');

  const text = await dialog.getByLabel('This is all that is sent').inputValue();
  expect(text).toMatch(new RegExp(`^${PRODUCT_NAME} feedback\\nApp: \\S+ web\\n`));
  for (const part of ['Writing a chorus', 'A louder click', 'Reply to: bass@band.test']) expect(text).toContain(part);
  await dialog.getByRole('button', { name: 'Copy feedback' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Copied the feedback.');
  // The Windows clipboard gives line ends back as \r\n.
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(text);
  // No mail button, and no address, while the support address is the placeholder.
  if (SUPPORT_EMAIL === null) {
    await expect(dialog.getByRole('button', { name: 'Email feedback' })).toHaveCount(0);
    await expect(dialog).not.toContainText('.invalid');
  }
});

test('Mix mutes a track and closes on Esc', async ({ page }) => {
  await openSong(page, 'Glass Harbor');
  await page.getByRole('button', { name: /^Mix/ }).click();
  const pop = page.getByRole('complementary', { name: 'Mix' });
  await pop
    .getByRole('button', { name: /^Mute / })
    .first()
    .click();
  await expect.poll(() => page.evaluate(() => (window as any).fretline.mixer[0].mute)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
});

test('the rows of Mix fit without horizontal scroll', async ({ page }) => {
  await openSong(page, 'Glass Harbor');
  await page.getByRole('button', { name: /^Mix/ }).click();
  const grid = page.getByRole('complementary', { name: 'Mix' }).locator('.body');
  const over = await grid.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
});

test('Mix changes a sound and keeps it across reload', async ({ page }) => {
  const errors = watchErrors(page);
  await openSong(page, 'Glass Harbor');
  await page.getByRole('button', { name: /^Mix/ }).click();
  const select = page.getByRole('complementary', { name: 'Mix' }).getByRole('combobox').first();
  await select.selectOption('nylon_guitar');
  const program = () => page.evaluate(() => (window as any).fretline.mixer.find((t: any) => !t.isPercussion).program);
  await expect.poll(program).toBe(24);
  // Playback still works after the MIDI is regenerated.
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 15_000 }).toBe(true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).playing).toBe(true);
  await page.keyboard.press('Space');
  // A built-in demo can't be rewritten, so the choice lives in view state.
  await page.waitForTimeout(400);
  await songs.reload(page);
  await openSong(page, 'Glass Harbor');
  await expect.poll(program).toBe(24);
  expect(errors).toEqual([]);
});

for (const engine of ['alphaSynth', 'SpessaSynth'])
  test(`changing a sound while playing keeps playing from the same place (${engine})`, async ({ page }) => {
    const errors = watchErrors(page);
    if (engine === 'SpessaSynth') {
      await songs.start(page);
      await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.audio.experimentalEngine = true)));
      await songs.reload(page);
    }
    await openSong(page, 'Glass Harbor');
    await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 15_000 }).toBe(true);
    const now = () => page.evaluate(() => (window as any).fretline.clock.now() as number);
    await page.keyboard.press('Space');
    await expect.poll(now, { timeout: 10_000 }).toBeGreaterThan(1500);
    await page.getByRole('button', { name: /^Mix/ }).click();
    await page.getByRole('complementary', { name: 'Mix' }).getByRole('combobox').first().selectOption('nylon_guitar');
    const at = await now();
    // With alphaSynth it used to stop: the app paused, then "resumed" while it still thought it was playing.
    await page.waitForTimeout(1000);
    expect((await state(page)).playing).toBe(true);
    await expect.poll(now).toBeGreaterThan(at + 500);
    expect(await now()).toBeGreaterThan(1500);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Space');
    expect(errors).toEqual([]);
  });

test('Mix pans a track and sets reverb, while playing, and keeps them across reload', async ({ page }) => {
  const errors = watchErrors(page);
  await openSong(page, 'Glass Harbor');
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 20_000 }).toBe(true);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).playing).toBe(true);
  await page.getByRole('button', { name: /^Mix/ }).click();
  const pop = page.getByRole('complementary', { name: 'Mix' });
  await pop.getByRole('slider', { name: / pan$/ }).first().fill('-0.5');
  await pop
    .getByRole('slider', { name: / reverb$/ })
    .first()
    .fill('0.25');
  await pop.getByRole('slider', { name: 'Song reverb' }).fill('0.4');
  const mix = () =>
    page.evaluate(() => {
      const f = (window as any).fretline;
      return { pan: f.mixer[0].pan, reverb: f.mixer[0].reverb, song: f.reverbAmount };
    });
  await expect.poll(mix).toEqual({ pan: -0.5, reverb: 0.25, song: 0.4 });
  // alphaSynth regenerates the MIDI for a new pan once the drag settles, and playback carries on.
  await page.waitForTimeout(700);
  expect((await state(page)).playing).toBe(true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  await songs.reload(page);
  await openSong(page, 'Glass Harbor');
  await expect.poll(mix).toEqual({ pan: -0.5, reverb: 0.25, song: 0.4 });
  expect(errors).toEqual([]);
});

test('adds a SoundFont in settings, plays with it, and goes back to the built-in sounds', async ({ page }) => {
  const errors = watchErrors(page);
  const sonivox = readFileSync(join(import.meta.dirname, '../public/soundfont/sonivox.sf2'));
  await openSong(page, 'Glass Harbor');
  await openSettings(page);
  await page.getByRole('button', { name: 'Sound', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add a SoundFont' }).click();
  await (await chooser).setFiles({ name: 'My Sounds.sf2', mimeType: 'application/octet-stream', buffer: sonivox });
  const sounds = page.getByRole('radiogroup', { name: 'Sounds' });
  await expect(sounds.getByRole('radio', { name: /My Sounds/ })).toBeChecked();
  const ready = () => page.evaluate(() => (window as any).fretline.soundFontReady);
  await expect.poll(ready, { timeout: 15_000 }).toBe(true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).playing).toBe(true);
  await page.keyboard.press('Space');
  await openSettings(page);
  await sounds.getByRole('radio', { name: /Built-in/ }).check();
  await expect.poll(() => page.evaluate(() => (window as any).fretline.settings.audio.soundFont)).toBe('default');
  await expect.poll(ready, { timeout: 15_000 }).toBe(true);
  expect(errors).toEqual([]);
});

test('the reverb setting routes playback through the reverb bus', async ({ page }) => {
  const errors = watchErrors(page);
  await openSong(page, 'Glass Harbor');
  // Until the sounds are there Space only says so.
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 15_000 }).toBe(true);
  await openSettings(page);
  await page.getByRole('button', { name: 'Sound', exact: true }).click();
  await page.getByRole('slider', { name: 'Reverb' }).fill('0.5');
  await expect.poll(() => page.evaluate(() => (window as any).fretline.settings.audio.reverb)).toBe(0.5);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await state(page)).playing).toBe(true);
  // Sound reaches the bus input (alphaTab connects to the shadowed ctx.destination).
  const level = await page.evaluate(async () => {
    const ctx: AudioContext = (window as any).fretline.player.api.player.output.context;
    if (!Object.getOwnPropertyDescriptor(ctx, 'destination')) return -1;
    const an = ctx.createAnalyser();
    (ctx.destination as AudioNode).connect(an);
    const buf = new Float32Array(an.fftSize);
    let peak = 0;
    for (let i = 0; i < 30 && peak === 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
      an.getFloatTimeDomainData(buf);
      for (const v of buf) peak = Math.max(peak, Math.abs(v));
    }
    return peak;
  });
  expect(level).toBeGreaterThan(0);
  await page.keyboard.press('Space');
  expect(errors).toEqual([]);
});

test.describe('context menus', () => {
  const menu = (page: Page) => page.getByRole('menu');

  test('right-click on a song’s row opens its menu; Esc closes it and returns focus', async ({ page }) => {
    const song = JSON.parse(readFileSync(join(FIXTURES, 'valid/minimal.json'), 'utf8'));
    song.meta.title = 'Zz Menu Song';
    await importFile(page, 'menu.json', JSON.stringify(song));
    await expect.poll(async () => (await state(page)).title).toBe('Zz Menu Song');
    await songs.show(page);
    const r = row(page, 'Zz Menu Song');
    await r.click({ button: 'right' });
    await expect(menu(page)).toBeVisible();
    await expect(menu(page)).toHaveAttribute('aria-label', 'Zz Menu Song');
    await expect(menu(page).getByRole('menuitem', { name: 'Song info' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu(page).getByRole('menuitem', { name: 'Rename' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(songs.opener(page, 'Zz Menu Song')).toBeFocused();
  });

  test('Rename from the menu, via the Menu key', async ({ page }) => {
    const song = JSON.parse(readFileSync(join(FIXTURES, 'valid/minimal.json'), 'utf8'));
    song.meta.title = 'Zz Key Menu';
    await importFile(page, 'keymenu.json', JSON.stringify(song));
    await expect.poll(async () => (await state(page)).title).toBe('Zz Key Menu');
    await songs.show(page);
    await songs.opener(page, 'Zz Key Menu').focus();
    await page.keyboard.press('ContextMenu');
    await menu(page).getByRole('menuitem', { name: 'Rename' }).click();
    await page.getByRole('textbox', { name: 'New title for Zz Key Menu' }).fill('Zz Keyed');
    await page.keyboard.press('Enter');
    await expect(row(page, 'Zz Keyed')).toBeVisible();
    await expect(songs.opener(page, 'Zz Keyed')).toBeFocused();
  });

  test('Shift+right-click leaves the native menu alone', async ({ page }) => {
    await songs.show(page);
    await row(page, builtins[0]!).click({ button: 'right', modifiers: ['Shift'] });
    await expect(menu(page)).toHaveCount(0);
  });

  test('the menu beside the songs, and its button, sort and toggle the demos', async ({ page }) => {
    await songs.show(page);
    await library(page).click({ button: 'right', position: { x: 40, y: 4 } });
    await menu(page).getByRole('menuitem', { name: 'Sort by' }).click();
    await menu(page).getByRole('menuitemcheckbox', { name: 'Title' }).click();
    await expect(library(page).getByRole('columnheader', { name: 'Song', exact: true })).toHaveAttribute('aria-sort', 'ascending');
    await library(page).getByRole('button', { name: 'More for all songs' }).click();
    await menu(page).getByRole('menuitemcheckbox', { name: 'Show demo songs' }).click();
    await expect(library(page).locator('.title')).toHaveCount(0);
  });

  test('Tags saves tags that the Tags filter then lists', async ({ page }) => {
    const song = JSON.parse(readFileSync(join(FIXTURES, 'valid/minimal.json'), 'utf8'));
    song.meta.title = 'Zz Tag Me';
    await importFile(page, 'tagme.json', JSON.stringify(song));
    await expect.poll(async () => (await state(page)).title).toBe('Zz Tag Me');
    await songs.menu(page, 'Zz Tag Me', 'Tags');
    await page.getByRole('dialog').getByLabel('Tags', { exact: true }).fill('Zz Riff, zz-slow');
    await page.keyboard.press('Enter');
    await expect
      .poll(() => page.evaluate(() => (window as any).fretline.entries.find((e: any) => e.title === 'Zz Tag Me')?.tags))
      .toEqual(['Zz Riff', 'zz-slow']);
    await library(page).getByRole('button', { name: /^Tags/ }).click();
    await expect(library(page).getByText('Zz Riff')).toBeVisible();
    await expect(library(page).getByText('zz-slow')).toBeVisible();
  });

  test('Shift+L clears the loop', async ({ page }) => {
    await openSong(page, builtins[0]!);
    await page.evaluate(() => (window as any).fretline.setLoop(0, 1, true));
    expect(await page.evaluate(() => !!(window as any).fretline.loop)).toBe(true);
    await page.locator('body').press('Shift+L');
    expect(await page.evaluate(() => (window as any).fretline.loop)).toBeNull();
  });

  test('a loop cleared right after it was set stays cleared', async ({ page }) => {
    await openSong(page, builtins[0]!);
    // The player reports each range back a moment later; the first report must not restore the loop.
    await page.evaluate(() => {
      const app = (window as any).fretline;
      app.setLoop(0, 1, true);
      app.clearLoop();
    });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as any).fretline.loop)).toBeNull();
  });

  test('right-click in the search box keeps the native menu', async ({ page }) => {
    await songs.show(page);
    await library(page).getByRole('searchbox').click({ button: 'right' });
    await expect(menu(page)).toHaveCount(0);
  });
});
