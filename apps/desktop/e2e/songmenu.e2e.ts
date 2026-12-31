// The ⋯ button on a song in the list: the right-click menu, for a pointer, the keyboard and touch.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakeBand } from './fake-band.ts';
import * as songs from './songs.ts';

const RIFF = fileURLToPath(new URL('../../../packages/fixtures/valid/riff-drop-c-sharp.json', import.meta.url));
const TITLE = 'A song with a long title that needs the room';

const library = songs.list;
const row = songs.row;
const more = (page: Page, title: string) => library(page).getByRole('button', { name: `More actions for ${title}` });
const menu = (page: Page) => page.getByRole('menu');
const items = (page: Page) => menu(page).getByRole('menuitem').allInnerTexts();

async function importSong(page: Page) {
  const song = JSON.parse(readFileSync(RIFF, 'utf8'));
  song.meta.title = TITLE;
  await songs.importFile(page, { name: 'long.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => page.evaluate(() => (window as any).fretline.current?.title)).toBe(TITLE);
}

test('opens the same menu as right-click, and is clear of the rest of the row', async ({ page }) => {
  await songs.start(page);
  await importSong(page);
  await songs.show(page);
  const button = more(page, TITLE);
  await row(page, TITLE).click({ button: 'right' });
  const fromRightClick = await items(page);
  expect(fromRightClick.join()).toContain('Export');
  await page.keyboard.press('Escape');
  await button.click();
  expect(await items(page)).toEqual(fromRightClick);
  await menu(page)
    .getByRole('menuitem', { name: /^Export/ })
    .click();
  await expect(page.getByRole('dialog')).toContainText('Guitar Pro');
  await page.keyboard.press('Escape');

  // Play and ⋯ are at the ends; everything between them goes to the song.
  const box = (await row(page, TITLE).boundingBox())!;
  expect(box.height).toBe(54);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => (window as any).fretline.place)).toBe('song');
});

test('works from the keyboard and gives focus back', async ({ page }) => {
  await songs.start(page);
  await importSong(page);
  await songs.show(page);
  const button = more(page, TITLE);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(menu(page).getByRole('menuitem', { name: 'Song info' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(library(page).getByRole('textbox', { name: `New title for ${TITLE}` })).toBeFocused();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });

  test('⋯ is big enough for a finger, and a tap on it opens the menu', async ({ page }) => {
    await songs.start(page);
    await importSong(page);
    await songs.show(page);
    const button = more(page, TITLE);
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await button.tap();
    const open = (await menu(page).boundingBox())!;
    expect(open.x).toBeGreaterThanOrEqual(0);
    expect(open.x + open.width).toBeLessThanOrEqual(390);
    await menu(page)
      .getByRole('menuitem', { name: /^Export/ })
      .tap();
    await expect(page.getByRole('dialog')).toContainText('Guitar Pro');
  });
});

test('Make a copy puts an own song in the library once more', async ({ page }) => {
  await songs.start(page);
  await importSong(page);
  await songs.menu(page, TITLE, 'Make a copy');
  await expect(page.locator('.toast')).toContainText(`Made ${TITLE} (copy)`);
  await expect(row(page, `${TITLE} (copy)`)).toBeVisible();
  await page.locator('.toast').getByRole('button', { name: 'Open' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).fretline.current?.title)).toBe(`${TITLE} (copy)`);
});

test('the search finds what once had another name', async ({ page }) => {
  await songs.start(page);
  await importSong(page);
  const list = page.getByRole('listbox', { name: 'Results' });
  for (const [was, name] of [
    ['track setup', 'Change tracks and tuning'],
    ['auto-align', 'Line up with the tab'],
    ['transcribe', 'Write it as tab'],
    ['invite', 'Share'],
    ['share as .fretline', 'Share'],
    ['invite link', 'Share'],
    ['make shared', 'Share'],
  ] as const) {
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Search' }).fill(was);
    await expect(list.getByRole('option', { name })).toBeVisible();
    if (was !== 'make shared') await page.keyboard.press('Escape');
  }
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('dialog', { name: `Share ${TITLE}` }).getByRole('button', { name: 'Start a band with this song' }),
  ).toBeFocused();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('the menu says why a line can’t be used, and shows no keys', async ({ page }) => {
    await songs.start(page);
    await importSong(page);
    await songs.menu(page, TITLE);
    await expect(menu(page).getByRole('menuitem', { name: 'Tracks and tuning' })).toContainText('needs a larger screen');
    await expect(menu(page)).not.toContainText('Ctrl');
    await expect(menu(page)).not.toContainText('F1');
  });
});

test.describe('a band’s song that is still connecting', () => {
  test.beforeEach(async ({ page }) => {
    await fakeBand(page);
    // Its server takes the call and says nothing.
    await page.routeWebSocket(/\/ws/, () => {});
    await songs.start(page);
  });
  const app = (page: Page, what: string) => page.evaluate<any>(`(() => { const a = window.fretline; return ${what}; })()`);
  const state = (page: Page) => app(page, '[a.current?.title, a.place, a.editing, a.historyOpen, a.songInfoOpen, a.shared.state]');

  for (const [item, title] of [
    ['History', 'History: Low Ceiling'],
    ['Song info', 'Song info'],
  ] as const) {
    test(`${item} shows that it waits, and does nothing once the user has moved on`, async ({ page }) => {
      const waiting = page.getByRole('dialog', { name: title });
      await songs.menu(page, 'Low Ceiling', item);
      await expect(waiting).toContainText('Connecting to the band');
      // Closed by the user.
      await page.keyboard.press('Escape');
      await expect(waiting).toHaveCount(0);
      expect(await state(page)).toEqual(['Low Ceiling', 'song', false, false, false, 'connecting']);

      // Gone to the songs, and to another song (as a connected program can) while it waits.
      const went = ["a.go('songs')", "void a.open(a.entries.find((e) => e.title === 'Paper Boats'))"];
      for (const [i, go] of went.entries()) {
        await songs.menu(page, 'Low Ceiling', item);
        await expect(waiting).toBeVisible();
        await app(page, `void ${go}`);
        await expect(waiting).toHaveCount(0);
        // The wait is over.
        await expect.poll(() => app(page, 'a.shared.state')).toBe('connecting');
        await app(page, "void (a.shared.state = 'online')");
        await page.waitForTimeout(400);
        expect((await state(page)).slice(0, 5)).toEqual([i ? 'Paper Boats' : 'Low Ceiling', i ? 'song' : 'songs', false, false, false]);
        await app(page, "void (a.shared.state = 'connecting')");
      }
    });
  }
});
