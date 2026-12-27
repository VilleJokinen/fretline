// The ⋯ button on a song in the list: the right-click menu, for a pointer, the keyboard and touch.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
