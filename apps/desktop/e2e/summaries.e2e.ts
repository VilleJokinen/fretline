// The song list's summaries (docs/09-storage.md#song-summaries): nothing shows them yet, so this asks the app.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from './accounts.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const DEMO = 'builtin:claude-m0-three-section-song';

/** How many songs in the library have a summary, of how many. */
const known = (p: Page) => app<[number, number]>(p, (a) => [a.entries.filter((e: any) => a.summaries.of(e.id)).length, a.entries.length]);
const allKnown = (p: Page) => expect.poll(async () => ((n) => n[0] === n[1])(await known(p)), { timeout: 20_000 }).toBe(true);
const stored = (p: Page) =>
  p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('fretline.songSummaries') ?? '{}').songs ?? {}).length);

async function start(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => (window as any).fretline?.score && (window as any).fretline.soundFontReady);
}

async function importRiff(page: Page): Promise<string> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'riff.json', mimeType: 'application/json', buffer: readFileSync(FIXTURE) });
  await expect.poll(() => app(page, (a) => a.current?.source === 'imported' && !!a.score)).toBe(true);
  return app(page, (a) => a.current.id);
}

test('every song gets its shape while the app is idle, and has it at once after a restart', async ({ page }) => {
  await start(page);
  await allKnown(page);
  expect(await page.evaluate((id) => (window as any).fretline.summaries.of(id), DEMO)).toMatchObject({
    parts: ['Intro', 'Verse', 'Chorus', 'Verse', 'Chorus'].map((name) => ({ name })),
    key: 'Em',
  });
  await expect.poll(() => stored(page), { timeout: 10_000 }).toBe((await known(page))[1]);
  await page.reload();
  // The first time the list is there, before anything could have been read again.
  await page.waitForFunction(() => (window as any).fretline?.entries.length);
  const [have, songs] = await known(page);
  expect(have).toBe(songs);
});

test('none is made while music plays; an imported and an edited song get theirs', async ({ page }) => {
  await start(page);
  const id = await importRiff(page);
  await allKnown(page);
  const parts = () => page.evaluate((id) => (window as any).fretline.summaries.of(id)?.parts.map((p: any) => p.name) ?? null, id);
  expect(await parts()).toEqual(['Riff', 'Ending']);

  await app(page, (a) => a.playPause());
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await app(page, (a) => a.entries.forEach((e: any) => a.summaries.changed(e.id)));
  await page.waitForTimeout(1000);
  expect((await known(page))[0]).toBe(0);
  await app(page, (a) => a.playPause());
  await expect.poll(() => app(page, (a) => a.playing)).toBe(false);
  await allKnown(page);

  const bars = () => page.evaluate((id) => (window as any).fretline.summaries.of(id)?.bars ?? null, id);
  const before = (await bars())!;
  await app(page, (a) => a.enterEdit(0));
  await expect.poll(() => app(page, (a) => a.editing)).toBe(true);
  await app(page, (a) => a.runEdit({ kind: 'insertBar', where: 'after' }));
  // It keeps its shape through the save, while the user goes on typing.
  const gone = await page.evaluate(
    async ([id, before]) => {
      const a = (window as any).fretline;
      let gone = 0;
      a.flushSave();
      for (let i = 0; i < 300 && a.summaries.of(id)?.bars === before; i++) {
        if (i % 5 === 0) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Shift' }));
        await new Promise((r) => setTimeout(r, 10));
        if (!a.summaries.of(id)) gone++;
      }
      return gone;
    },
    [id, before] as const,
  );
  expect(gone).toBe(0);
  expect((await bars())!).toBeGreaterThan(before);
});

test('the songs get their shape with the Highway open too, which draws all the time', async ({ page }) => {
  await start(page);
  await app(page, (a) => a.setView('highway'));
  await expect(page.locator('canvas').first()).toBeVisible();
  await app(page, (a) => a.entries.forEach((e: any) => a.summaries.changed(e.id)));
  await allKnown(page);
});

test('with full storage the songs still get their shape, and everything else still saves', async ({ page }) => {
  await start(page);
  const id = await importRiff(page);
  await allKnown(page);
  await expect.poll(() => stored(page), { timeout: 10_000 }).toBeGreaterThan(0);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluate(() => {
    for (let size = 1 << 20, i = 0; size > 0; size = size >> 1)
      for (;;)
        try {
          localStorage.setItem(`filler${i}`, 'x'.repeat(size));
          i++;
        } catch {
          break;
        }
  });
  await page.evaluate(
    (id) => (window as any).fretline.updateSettings((s: any) => (s.shortcuts = { play: 'KeyP', note: id.repeat(3) })),
    id,
  );
  await expect.poll(() => page.evaluate(() => localStorage.getItem('fretline.settings'))).toContain('KeyP');
  expect(await page.evaluate(() => localStorage.getItem('fretline.songSummaries'))).toBeNull();
  // Still on show, and made again when the song changes.
  await allKnown(page);
  await app(page, (a) => a.entries.forEach((e: any) => a.summaries.changed(e.id)));
  await allKnown(page);
  await page.waitForTimeout(4000);
  expect(errors).toEqual([]);
  await page.reload();
  await page.waitForFunction(() => (window as any).fretline?.score);
  await allKnown(page);
});

test('this week’s practice is read without a daily goal', async ({ page }) => {
  await start(page);
  const id = await importRiff(page);
  await page.evaluate((id) => {
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    const line = (t: string, playedMs: number) => JSON.stringify({ t, e: 'session_end', playedMs }) + '\n';
    localStorage.setItem(`fretline.stats.${id}`, line(at(30), 9e6) + line(at(2), 12 * 60_000) + line(at(0), 5.5 * 60_000));
  }, id);
  await page.reload();
  await expect.poll(() => app(page, (a) => a.week?.map((d: any) => d.minutes))).toEqual([0, 0, 0, 0, 12, 0, 5]);
  expect(await app(page, (a) => a.daily)).toBeNull();
});
