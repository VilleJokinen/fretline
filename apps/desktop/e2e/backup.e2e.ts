// Browser build safety (docs/32-browser-version.md): the one-time warning, Settings → Backup,
// backing every song up to one file and restoring it in a browser whose data was cleared, and the
// notes on what the browser version can't do.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCT_NAME } from '../../../product-name.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const app = (page: Page, fn: string) => page.evaluate(`(() => { const a = window.fretline; return ${fn}; })()`);

async function importSong(page: Page, title: string) {
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = title;
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: `${title}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(page, 'a.current?.title')).toBe(title);
}

async function openBackupSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Backup', exact: true }).click();
  return dialog;
}

test('warns once, backs every song up to one file and restores it into an empty browser', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await importSong(page, 'Backup One');
  // The warning sits above the library list until dismissed or backed up.
  const notice = page.getByTestId('backup-notice');
  await expect(notice).toContainText('Songs are saved in this browser only');
  await importSong(page, 'Backup Two');

  const dialog = await openBackupSettings(page);
  await expect(dialog).toContainText('Your songs are kept in this browser only');
  await expect(dialog).toContainText('2 songs of your own');
  await expect(dialog).toContainText('Last backup: never');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Back up all songs' }).click();
  const d = await download;
  expect(d.suggestedFilename()).toMatch(new RegExp(`^${PRODUCT_NAME} backup \\d{4}-\\d\\d-\\d\\d\\.fretline-backup$`));
  await expect(page.locator('.toast')).toContainText('Backed up 2 songs');
  await expect(dialog).toContainText('Last backup: today');
  await expect(notice).toBeHidden();
  const file = readFileSync(await d.path());
  expect(file.subarray(0, 2).toString()).toBe('PK');

  // A fresh profile: what someone has after clearing browsing data.
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const fresh = await context.newPage();
  fresh.on('pageerror', (e) => errors.push(e.message));
  await fresh.goto('/');
  await expect.poll(() => app(fresh, 'a.entries.filter((e) => e.source === "imported").length')).toBe(0);
  const restore = await openBackupSettings(fresh);
  const chooser = fresh.waitForEvent('filechooser');
  await restore.getByRole('button', { name: 'Restore from backup…' }).click();
  await (await chooser).setFiles({ name: d.suggestedFilename(), mimeType: 'application/octet-stream', buffer: file });
  await expect(fresh.locator('.toast')).toContainText('Restored 2 songs.');
  const titles = await app(fresh, 'a.entries.filter((e) => e.source === "imported").map((e) => e.title).sort()');
  expect(titles).toEqual(['Backup One', 'Backup Two']);

  // Restoring twice adds nothing.
  const again = fresh.waitForEvent('filechooser');
  await restore.getByRole('button', { name: 'Restore from backup…' }).click();
  await (await again).setFiles({ name: d.suggestedFilename(), mimeType: 'application/octet-stream', buffer: file });
  await expect(fresh.locator('.toast')).toContainText('Restored 0 songs, 2 already in the library.');
  await context.close();
  expect(errors).toEqual([]);
});

test('the warning stays dismissed after Got it', async ({ page }) => {
  await page.goto('/');
  await importSong(page, 'Dismiss Me');
  const notice = page.getByTestId('backup-notice');
  await notice.getByRole('button', { name: 'Got it' }).click();
  await expect(notice).toBeHidden();
  await page.reload();
  await expect.poll(() => app(page, 'a.entries.some((e) => e.title === "Dismiss Me")')).toBe(true);
  await importSong(page, 'Another');
  await expect(notice).toBeHidden();
});

test('says the browser version cannot connect to Claude', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Claude', exact: true }).click();
  await expect(dialog).toContainText('Not in the browser version.');
  await expect(dialog.getByRole('button', { name: 'Install in Claude Desktop' })).toHaveCount(0);
});
