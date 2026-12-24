// The way to the songs, for every test: starting in a song, opening one, importing, and a song's menu.
import { expect, type Locator, type Page } from '@playwright/test';

/** Open the app and be in the song it starts with. */
export async function start(page: Page): Promise<void> {
  await page.goto('/');
}

/** Load the page again and be in the song. */
export async function reload(page: Page): Promise<void> {
  await page.reload();
}

/** Where the songs are listed. */
export const list = (page: Page): Locator => page.locator('.library');

/** Bring the songs on screen. */
export async function show(page: Page): Promise<void> {
  if (!(await list(page).isVisible())) await page.locator('.topbar .songs').click();
  await expect(list(page)).toBeVisible();
}

/** A song's row in the list. */
export const row = (page: Page, title: string): Locator => list(page).locator('li', { hasText: title });

/** The names of the songs listed. */
export const titles = (page: Page): Locator => list(page).locator('.title');

/** What a click on a song's row presses. */
export const opener = (page: Page, title: string): Locator => row(page, title).locator('.row');

/** Click a song in the list. The app is in it when `current` is it: wait for that, or for its score. */
export async function open(page: Page, title: string): Promise<void> {
  await show(page);
  await opener(page, title).first().click();
}

/** Import with the button and be in the song, when there is one in the file. */
export async function importFile(page: Page, file: Parameters<Locator['setInputFiles']>[0]): Promise<void> {
  await show(page);
  const chooser = page.waitForEvent('filechooser');
  await list(page).getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles(file);
}

/** Open a song's menu with its ⋯ button, and pick `item` when it is given. */
export async function menu(page: Page, title: string, item?: string): Promise<void> {
  await show(page);
  await list(page)
    .getByRole('button', { name: `More actions for ${title}`, exact: true })
    .first()
    .click();
  if (item) await page.getByRole('menu').getByRole('menuitem', { name: item, exact: true }).click();
}

/** Open the window that joins a band with an invite link. */
export async function join(page: Page): Promise<void> {
  await show(page);
  await list(page).getByRole('button', { name: 'Join…' }).click();
}
