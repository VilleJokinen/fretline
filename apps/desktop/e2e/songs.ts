// The way to the songs, for every test: starting in a song, opening one, importing, and a song's menu. The app starts on
// Home with the last song loaded behind it (e2e/home.e2e.ts); most tests are about the song, so `start` goes to it.
import { expect, type Locator, type Page } from '@playwright/test';

/** Into the loaded song, or the one that is on its way. */
export async function toSong(page: Page): Promise<void> {
  await page.waitForFunction(() => !!(window as any).fretline);
  await page.evaluate(() => (window as any).fretline.showSong());
}

/** Open the app and be in the song it starts with. */
export async function start(page: Page): Promise<void> {
  await page.goto('/');
  await toSong(page);
}

/** Load the page again and be in the song. */
export async function reload(page: Page): Promise<void> {
  await page.reload();
  await toSong(page);
}

/** Whether the pages are the phone's, once they are there. */
async function phone(page: Page): Promise<boolean> {
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  return !!(await page.locator('.pages.phone').count());
}

/** Where the songs are listed: All songs, or Home. */
export const list = (page: Page): Locator => page.locator('#page');

/** From wherever the app is to All songs, as a user goes there. */
export async function show(page: Page): Promise<void> {
  const place = () => page.evaluate(() => (window as any).fretline.place as string);
  if ((await place()) === 'song') await page.locator('.topbar .songs').click();
  if ((await place()) !== 'songs') {
    // On a phone the navigation is along the bottom.
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: (await phone(page)) ? 'Songs' : 'All songs', exact: true })
      .click();
  }
  await expect(list(page).getByRole('heading', { level: 1, name: 'All songs' })).toBeVisible();
}

/** A song's row in the list. */
export const row = (page: Page, title: string): Locator => list(page).locator('.songs .row', { hasText: title });

/** The names of the songs listed. */
export const titles = (page: Page): Locator => list(page).locator('.songs .title');

/** What a click on a song's row presses. */
export const opener = (page: Page, title: string): Locator => row(page, title).locator('.open');

/** Only the rows in view are drawn: search for one that may be further down. */
async function find(page: Page, title: string): Promise<void> {
  await show(page);
  await expect(titles(page).first()).toBeVisible();
  if (!(await row(page, title).count())) await list(page).getByRole('searchbox', { name: 'Find a song' }).fill(title);
}

/** Click a song in the list. The app is in it when `current` is it: wait for that, or for its score. */
export async function open(page: Page, title: string): Promise<void> {
  await find(page, title);
  await opener(page, title).first().click();
}

/** Import with the button and be in the song, when there is one in the file. */
export async function importFile(page: Page, file: Parameters<Locator['setInputFiles']>[0]): Promise<void> {
  await show(page);
  const chooser = page.waitForEvent('filechooser');
  if (await phone(page)) {
    await list(page).getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Import a file' }).click();
  } else await list(page).getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles(file);
}

/** Open a song's menu with its ⋯ button, and pick `item` when it is given. */
export async function menu(page: Page, title: string, item?: string): Promise<void> {
  await find(page, title);
  await list(page)
    .getByRole('button', { name: `More actions for ${title}`, exact: true })
    .first()
    .click();
  if (item)
    await page
      .getByRole('menu')
      .getByRole('menuitem', { name: new RegExp(`^${item}`) })
      .click();
}

/** Rename a song in its row. */
export async function rename(page: Page, from: string, to: string): Promise<void> {
  await menu(page, from, 'Rename');
  await list(page)
    .getByRole('textbox', { name: `New title for ${from}` })
    .fill(to);
  await page.keyboard.press('Enter');
  await expect(row(page, to)).toBeVisible();
}

/** Open the window that joins a band with an invite link. */
export async function join(page: Page): Promise<void> {
  await show(page);
  await page.getByRole('button', { name: (await phone(page)) ? 'Add' : 'Start or join a band', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Join with a link' }).click();
}
