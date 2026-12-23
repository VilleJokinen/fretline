// The ⋮ button on a song in the library: the right-click menu, for a pointer, the keyboard and touch.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RIFF = fileURLToPath(new URL('../../../packages/fixtures/valid/riff-drop-c-sharp.json', import.meta.url));
const TITLE = 'A song with a long title that needs the room';

const library = (page: Page) => page.locator('.library');
const row = (page: Page, title: string) => library(page).locator('li', { hasText: title });
const more = (page: Page, title: string) => library(page).getByRole('button', { name: `More actions for ${title}` });
const menu = (page: Page) => page.getByRole('menu');
const items = (page: Page) => menu(page).getByRole('menuitem').allInnerTexts();

async function importSong(page: Page) {
  const song = JSON.parse(readFileSync(RIFF, 'utf8'));
  song.meta.title = TITLE;
  const chooser = page.waitForEvent('filechooser');
  await library(page).getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'long.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => page.evaluate(() => (window as any).fretline.current?.title)).toBe(TITLE);
}

test('opens the same menu as right-click, without hovering first, and leaves the middle of the row alone', async ({ page }) => {
  await page.goto('/');
  await importSong(page);
  const button = more(page, TITLE);
  await expect(button).toBeVisible();
  await row(page, TITLE).locator('.row').click({ button: 'right' });
  const fromRightClick = await items(page);
  expect(fromRightClick).toContain('Export…');
  await page.keyboard.press('Escape');
  await button.click();
  expect(await items(page)).toEqual(fromRightClick);
  await menu(page).getByRole('menuitem', { name: 'Export…' }).click();
  await expect(page.getByRole('dialog')).toContainText('Guitar Pro');
  await page.keyboard.press('Escape');

  // Under the pointer the quick buttons show beside ⋮, clear of it and of the middle of the row.
  await row(page, TITLE).hover();
  const li = (await row(page, TITLE).boundingBox())!;
  const main = (await row(page, TITLE).locator('.row').boundingBox())!;
  const quick = (await row(page, TITLE).locator('.actions').boundingBox())!;
  expect(quick.x).toBeGreaterThan(main.x + main.width / 2);
  expect(quick.x + quick.width).toBeLessThanOrEqual((await button.boundingBox())!.x);
  expect(li.height).toBeLessThan(60);
});

test('works from the keyboard and gives focus back', async ({ page }) => {
  await page.goto('/');
  await importSong(page);
  const button = more(page, TITLE);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(menu(page).getByRole('menuitem', { name: 'Open' })).toBeFocused();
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

  test('one ⋮ per song is all there is beside the title, and a tap on it opens the menu', async ({ page }) => {
    await page.goto('/');
    await importSong(page);
    // Opening a song closed the library over the score.
    await page.getByRole('button', { name: 'Library', exact: true }).tap();
    const button = more(page, TITLE);
    await expect(button).toBeVisible();
    await expect(row(page, TITLE).locator('.quick')).toHaveCount(4);
    for (const quick of await row(page, TITLE).locator('.quick').all()) await expect(quick).toBeHidden();
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await button.tap();
    const open = (await menu(page).boundingBox())!;
    expect(open.x).toBeGreaterThanOrEqual(0);
    expect(open.x + open.width).toBeLessThanOrEqual(390);
    await menu(page).getByRole('menuitem', { name: 'Export…' }).tap();
    await expect(page.getByRole('dialog')).toContainText('Guitar Pro');
  });
});
