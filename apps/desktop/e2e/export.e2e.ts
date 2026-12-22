// Exporting songs as standard files (docs/03#exported-formats) in the browser build: no account, no
// sync server, and no connection at all. What the files hold is tested in
// packages/song-core/test/export-score.test.ts; a lapsed band plan in coop.e2e.ts.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const TITLE = 'Export E2E';

const app = (page: Page, fn: string) => page.evaluate(`(() => { const a = window.fretline; return ${fn}; })()`);

async function importSong(page: Page) {
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = TITLE;
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(page, 'a.current?.title')).toBe(TITLE);
}

/** Pick a file type in the open dialog, export, and return the download. */
async function save(page: Page, type: string): Promise<{ name: string; bytes: Buffer }> {
  const dialog = page.getByRole('dialog', { name: /^Export / });
  await dialog.getByRole('radio', { name: type }).check();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const d = await download;
  await expect(dialog).toBeHidden();
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
}

async function exportFromMenu(page: Page, title: string, type: string) {
  await page
    .locator('.library li', { hasText: title })
    .first()
    .locator('.row')
    .click({ button: 'right', position: { x: 12, y: 8 } });
  await page.getByRole('menuitem', { name: 'Export…' }).click();
  return save(page, type);
}

test('own songs and demos export to every format without asking any server', async ({ page, baseURL }) => {
  const outside: string[] = [];
  await page.route(
    (url) => url.protocol.startsWith('http') && url.origin !== baseURL,
    (route) => {
      outside.push(route.request().url());
      return route.abort();
    },
  );
  await page.goto('/');
  await importSong(page);
  expect(await app(page, 'a.account.status')).not.toBe('signedIn');
  outside.length = 0;

  const gp = await exportFromMenu(page, TITLE, 'Guitar Pro');
  expect(gp.name).toBe(`${TITLE}.gp`);
  expect(gp.bytes.subarray(0, 2).toString()).toBe('PK');
  await expect(page.locator('.toast')).toContainText(`Exported ${TITLE}`);
  const midi = await exportFromMenu(page, TITLE, 'MIDI');
  expect(midi.bytes.subarray(0, 4).toString()).toBe('MThd');
  const tex = await exportFromMenu(page, TITLE, 'alphaTex');
  expect(tex.bytes.toString()).toContain(`\\title "${TITLE}"`);
  const json = await exportFromMenu(page, TITLE, 'Song JSON');
  expect(JSON.parse(json.bytes.toString()).meta.title).toBe(TITLE);

  const demo = (await app(page, "a.entries.find((e) => e.source === 'builtin').title")) as string;
  expect((await exportFromMenu(page, demo, 'Guitar Pro')).bytes.subarray(0, 2).toString()).toBe('PK');
  expect(outside).toEqual([]);

  // The exported file opens again as a song of its own.
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: gp.name, mimeType: 'application/octet-stream', buffer: gp.bytes });
  await expect.poll(() => app(page, 'a.current?.format')).toBe('gp');
  await expect.poll(() => app(page, 'a.score?.title')).toBe(TITLE);
  expect(await app(page, 'a.score.tracks.length')).toBe(JSON.parse(readFileSync(FIXTURE, 'utf8')).tracks.length);
});

test('works with no connection, even the first time', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await context.newPage();
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // The second visit is the first one the offline copy sees from the start.
  await page.reload();
  await importSong(page);
  const kept = () =>
    page.evaluate(async () => {
      const cache = await caches.open('fretline-shell-v1');
      return (await cache.keys()).map((r) => r.url).filter((u) => /\/(ExportDialog|export-?[sS](ong|core))-[^/]*\.js$/.test(u)).length;
    });
  await expect.poll(kept, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
  await context.setOffline(true);
  await page.reload();
  await expect.poll(() => app(page, 'a.current?.title'), { timeout: 15_000 }).toBe(TITLE);
  await page.keyboard.press('Control+Shift+E');
  const gp = await save(page, 'Guitar Pro');
  expect(gp.name).toBe(`${TITLE}.gp`);
  expect(gp.bytes.subarray(0, 2).toString()).toBe('PK');
  await context.close();
});
