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

test('Space presses the button the keyboard is on, and still plays after a mouse click', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const state = () => app(page, (a) => `${a.settings.practice.metronome} ${a.playing}`);
  const metronome = page.getByRole('button', { name: 'Metronome' });
  await metronome.focus();
  await page.keyboard.press('Space');
  await expect.poll(state).toBe('true false');
  await metronome.click();
  await page.keyboard.press('Space');
  await expect.poll(state).toBe('false true');
});

test('Escape closes the Mix and stats panels from their buttons, and × gives the button back', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const mix = page.locator('.tracks > button');
  await mix.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('group', { name: 'Mix' })).toHaveCount(0);
  await expect(mix).toBeFocused();
  const stats = page.getByRole('button', { name: 'Practice stats' });
  await stats.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('complementary', { name: 'Practice stats' });
  await panel.getByRole('button', { name: 'Close' }).press('Enter');
  await expect(panel).toHaveCount(0);
  await expect(stats).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('a button that goes away leaves the focus on the score', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.getByRole('button', { name: 'Focus, practice mode' }).press('Enter');
  await expect(page.locator('#score')).toBeFocused();
  await page.getByRole('button', { name: /^Exit/ }).press('Enter');
  await expect(page.locator('#score')).toBeFocused();
  await page.getByRole('button', { name: 'Got it' }).first().press('Enter');
  await expect(page.locator('#score')).toBeFocused();
});

test('on a narrow window Escape closes the library drawer', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('/');
  await ready(page);
  await expect(page.locator('.library')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.library')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Songs', exact: true })).toBeFocused();
});

test('closing a panel with the mouse leaves Space playing, however the panel was opened', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.keyboard.press('s');
  const panel = page.getByRole('complementary', { name: 'Practice stats' });
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Practice stats' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await expect(panel).toHaveCount(0);
});

test('a drawer left open behind Focus doesn’t swallow Escape', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('/');
  await ready(page);
  await expect(page.locator('.library')).toBeVisible();
  await app(page, (a) => a.togglePracticeMode());
  await expect(page.locator('#score')).toBeFocused();
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(false);
});
