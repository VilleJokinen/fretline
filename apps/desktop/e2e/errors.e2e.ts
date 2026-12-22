// When something goes wrong, the message says what to do next, and doing it works.
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

// The service worker's own requests don't pass page.route, so it would bring the files in behind the test's back.
test.use({ serviceWorkers: 'block' });

const FIXTURES = join(import.meta.dirname, '../../../packages/fixtures');
const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const ready = (page: Page) => expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
async function importFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles(file);
}

test('sounds that fail to load can be loaded again', async ({ page }) => {
  let offline = true;
  await page.route(/sonivox\.sf2/, (route) => (offline ? route.abort() : route.continue()));
  await page.goto('/');
  await ready(page);
  const alert = page.getByRole('alert').filter({ hasText: "The sounds couldn't be loaded" });
  await expect(alert).toBeVisible();
  await page.keyboard.press('Space');
  expect(await app(page, (a) => a.playing)).toBe(false);
  // Still offline: the message comes back instead of loading forever.
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(alert).toBeVisible();
  offline = false;
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => app(page, (a) => a.soundFontReady), { timeout: 15_000 }).toBe(true);
  await expect(alert).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
});

test('a dialog that fails to load says so and opens after a reload', async ({ page }) => {
  let offline = true;
  await page.route(/SettingsDialog-.*\.js/, (route) => (offline ? route.abort() : route.continue()));
  await page.goto('/');
  await ready(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Couldn’t open that');
  offline = false;
  const loaded = page.waitForEvent('load');
  await toast.getByRole('button', { name: 'Reload' }).click();
  await loaded;
  await page.waitForFunction(() => !!(window as any).fretline?.score);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
});

test('files that can’t be imported: what opens, and what to try', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const toast = page.locator('.toast');
  await importFile(page, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(toast).toContainText('opens Guitar Pro (.gp');
  await importFile(page, { name: 'broken.gp', mimeType: 'application/octet-stream', buffer: Buffer.from('PK not a tab') });
  await expect(toast).toContainText('save it again');
  await expect(toast).not.toContainText('alphaTab');
});

test('an imported Guitar Pro file exports as itself unless you pick MIDI', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await importFile(page, join(FIXTURES, 'import/three-section-song.gp'));
  await expect.poll(() => app(page, (a) => `${a.current?.source} ${!!a.score}`)).toBe('imported true');
  await page.keyboard.press('Control+Shift+E');
  const dialog = page.locator('dialog[open]');
  await expect(dialog.getByRole('radio', { name: /Original file/ })).toBeChecked();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export' }).click();
  expect((await download).suggestedFilename()).toBe('Glass Harbor.gp');
});

test('a refused microphone: allow it, then try again', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await page.goto('/');
  await ready(page);
  const toast = page.locator('.toast');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(toast).toContainText('copy of this one');
  await importFile(page, join(FIXTURES, 'valid/minimal.json'));
  await expect.poll(() => app(page, (a) => `${a.current?.source} ${!!a.score}`)).toBe('imported true');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(toast).toContainText('blocked microphone access');
  await expect(toast).toContainText('then try again');
});
