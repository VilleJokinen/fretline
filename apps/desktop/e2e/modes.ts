// Mode tabs in the top bar (docs/27): Play, Edit ▾ (a track menu) and Tracks. And the view menu on the tab.
import type { Page } from '@playwright/test';

/** Open the Edit menu and edit the track whose name matches, or the first track. */
export async function editTrack(page: Page, name?: string | RegExp): Promise<void> {
  await page.getByRole('tab', { name: /^Edit/ }).click();
  const items = page.getByRole('menuitemradio');
  await (name === undefined ? items.first() : items.filter({ hasText: name }).first()).click();
}

/** Back to Play. */
export const toPlay = (page: Page) => page.getByRole('tab', { name: 'Play', exact: true }).click();

/** Page, Strip or Highway, from the control on the tab. */
export async function pickView(page: Page, name: 'Page' | 'Strip' | 'Highway'): Promise<void> {
  await page.getByRole('button', { name: /, score view$/ }).click();
  await page.getByRole('menuitemcheckbox', { name, exact: true }).click();
}
