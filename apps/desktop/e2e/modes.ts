// Mode tabs in the top bar (docs/27): Play, Edit ▾ (a track menu) and Tracks. And the view menu on the tab.
import type { Page } from '@playwright/test';

/** Open the Edit menu and edit the track whose name matches, or the first track. */
export async function editTrack(page: Page, name?: string | RegExp): Promise<void> {
  await page.getByRole('button', { name: 'Choose the track to edit' }).click();
  const items = page.getByRole('menuitemradio');
  await (name === undefined ? items.first() : items.filter({ hasText: name }).first()).click();
}

/** A line of More, at the end of the editor's toolbar. */
export async function pickMore(page: Page, name: string): Promise<void> {
  await page.getByRole('toolbar', { name: 'Tab editor' }).getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menu').getByText(name, { exact: true }).click();
}

/** Back to Play. */
export const toPlay = (page: Page) => page.getByRole('tab', { name: 'Play', exact: true }).click();

/** Page, Strip or Highway, from the control on the tab. */
export async function pickView(page: Page, name: 'Page' | 'Strip' | 'Highway'): Promise<void> {
  await page.getByRole('button', { name: /, score view$/ }).click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}

/** Settings, from the menu of the open song, or from the navigation of a page. */
export async function openSettings(page: Page): Promise<void> {
  const song = page.locator('.topbar h1 button');
  const nav = page.getByRole('button', { name: 'Settings', exact: true });
  // The song may still be loading.
  await song.or(nav).first().waitFor();
  if (await song.isVisible()) {
    await song.click();
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  } else await nav.click();
}
