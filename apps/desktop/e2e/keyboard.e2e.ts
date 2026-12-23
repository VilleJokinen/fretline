// Keyboard only: after each step the focus is on something useful, never lost to <body>.
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

const FIXTURES = join(import.meta.dirname, '../../../packages/fixtures');
const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const ready = (page: Page) => expect.poll(() => app(page, (a) => !!a.score && a.soundFontReady), { timeout: 15_000 }).toBe(true);

test('export from the song menu gives focus back to the song', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles(join(FIXTURES, 'import/three-section-song.gp'));
  await expect.poll(() => app(page, (a) => a.current?.source)).toBe('imported');
  const song = page.locator('.library').getByRole('button', { name: /^Glass Harbor Imported/ });
  await song.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Open' })).toBeFocused();
  await page.keyboard.type('exp');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('radio', { name: /Original file/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(song).toBeFocused();
});

test('a new song: from the + button to a saved riff', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.getByRole('button', { name: 'New song' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await page.keyboard.type('Keys only');
  await page.keyboard.press('Enter');
  await expect.poll(() => app(page, (a) => `${a.current?.title} ${a.editing}`)).toBe('Keys only true');
  // Not on the + button, which the next Enter would press.
  await expect(page.locator('#score')).toBeFocused();
  for (const key of ['0', 'ArrowRight', '3', 'ArrowRight', '5']) await page.keyboard.press(key);
  const frets = () =>
    app(page, (a) =>
      (Object.values((a.editSong ?? a.songData)?.sections[0].bars[0].tracks ?? {})[0] as any)?.beats.flatMap((b: any) =>
        (b.notes ?? []).map((n: any) => n.f),
      ),
    );
  await expect.poll(frets).toEqual([0, 3, 5]);
});

test('recording on a demo offers a copy that can hold it', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.keyboard.press('Shift+R');
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Demo songs can’t hold recordings');
  await toast.getByRole('button', { name: 'Make a copy' }).press('Enter');
  await expect.poll(() => app(page, (a) => `${a.current?.title} ${a.current?.source} ${a.mode}`)).toBe('Glass Harbor (copy) imported play');
});
