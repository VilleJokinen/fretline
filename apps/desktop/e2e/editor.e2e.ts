// Tab editor preview (ADR-0009): Edit mode, caret, keyboard entry, click to place, undo.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

const editSong = (page: Page) => page.evaluate(() => (window as any).fretline.editor?.song ?? null);
const caret = (page: Page) => page.evaluate(() => (window as any).fretline.editCaret);

async function importAndEdit(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.tabEditor = true)));
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Editor E2E';
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import' }).click();
  await (await chooser).setFiles({ name: 'edit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => await page.evaluate(() => (window as any).fretline.current?.title)).toBe('Editor E2E');
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score), { timeout: 15_000 }).toBe(true);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing)).toBe(true);
  return errors;
}

test('types frets, moves the caret, changes durations and undoes', async ({ page }) => {
  const errors = await importAndEdit(page);
  const caretEl = page.locator('.caret');
  await expect(caretEl).toBeVisible();

  await page.keyboard.press('ArrowDown'); // string 2
  await page.keyboard.press('1');
  await page.keyboard.press('2');
  const s1 = await editSong(page);
  const firstBeat = (s: any) => s.sections[0].bars[0].tracks.gtr.beats[0];
  expect(firstBeat(s1).notes.find((n: any) => n.s === 2)?.f).toBe(12);

  await page.keyboard.press('ArrowRight');
  expect((await caret(page)).beat).toBe(1);
  await page.keyboard.press('p');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(firstBeat(await editSong(page)).notes.find((n: any) => n.s === 2)).toBeUndefined();

  // The score re-renders after an edit and the caret follows.
  const before = await page.evaluate(() => (window as any).fretline.renderVersion);
  await page.keyboard.press('7');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.renderVersion)).toBeGreaterThan(before);
  await expect(caretEl).toBeVisible();
  expect(errors).toEqual([]);
});

test('a click puts the caret on the beat and string under it; Esc leaves Edit mode', async ({ page }) => {
  await importAndEdit(page);
  const target = await page.evaluate(() => {
    const a = (window as any).fretline;
    return a.player.caretBox(a.editTrack, 0, 3, 4);
  });
  expect(target).not.toBeNull();
  const host = page.locator('.host');
  const box = (await host.boundingBox())!;
  await page.mouse.click(box.x + target.x + target.w / 2, box.y + target.y);
  expect(await caret(page)).toMatchObject({ bar: 0, beat: 3, string: 4 });
  await page.keyboard.press('Escape');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing)).toBe(false);
  await expect(page.locator('.caret')).toBeHidden();
});
