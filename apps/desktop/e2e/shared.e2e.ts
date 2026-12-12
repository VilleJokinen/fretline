// Shared songs (docs/22) in two browsers against a local sync server. Needs `bun run dev:sync`
// running and FRETLINE_SYNC_URL=http://localhost:8787 (skipped otherwise). The sync server only
// allows the origins in apps/sync/wrangler.jsonc, so run this against the Vite dev server:
//   E2E_PORT=5173 FRETLINE_SYNC_URL=http://localhost:8787 bunx playwright test e2e/shared.e2e.ts
import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SYNC = process.env.FRETLINE_SYNC_URL;
const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

test.skip(!SYNC, 'FRETLINE_SYNC_URL is not set');

async function member(browser: Browser, name: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await page.goto('/');
  await page.evaluate(
    ([n, url]) =>
      (window as any).fretline.updateSettings((s: any) => {
        s.display.tabEditor = true;
        s.sharing.server = url;
        s.profile.name = n;
      }),
    [name, SYNC!],
  );
  return page;
}

const app = (p: Page, f: (a: any) => unknown) => p.evaluate(`(${f.toString()})(window.fretline)`);
const beat = (p: Page, i: number) => app(p, (a) => a.songData.sections[0].bars[0].tracks.gtr.beats).then((b: any) => b[i]);

test('make shared, join with the link, edit together, undo own change, copy', async ({ browser }) => {
  const a = await member(browser, 'Ville');
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Shared E2E';
  const chooser = a.waitForEvent('filechooser');
  await a.locator('.library').getByRole('button', { name: 'Import' }).click();
  await (await chooser).setFiles({ name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(a, (x) => x.current?.title)).toBe('Shared E2E');
  await a.getByRole('button', { name: 'Make Shared E2E shared' }).click({ force: true });
  await expect.poll(() => app(a, (x) => `${x.current?.source} ${x.shared.state}`), { timeout: 10_000 }).toBe('shared online');
  await expect.poll(() => app(a, (x) => x.shared.link)).toBeTruthy();
  const link = (await app(a, (x) => x.shared.link)) as string;
  await a.keyboard.press('Escape');

  const b = await member(browser, 'Bandmate');
  await b.locator('.library').getByRole('button', { name: 'Join…' }).click();
  await b.getByRole('textbox').last().fill(link);
  await b.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => app(b, (x) => `${x.current?.title} ${x.shared.state}`), { timeout: 10_000 }).toBe('Shared E2E online');
  await expect.poll(() => app(b, (x) => x.shared.online.length)).toBe(2);

  await a.getByRole('button', { name: 'Edit', exact: true }).click();
  await a.keyboard.press('ArrowDown');
  await a.keyboard.press('1');
  await a.keyboard.press('2');
  await expect.poll(async () => (await beat(b, 0)).notes.find((n: any) => n.s === 2)?.f).toBe(12);

  await b.getByRole('button', { name: 'Edit', exact: true }).click();
  await b.keyboard.press('ArrowRight');
  await b.keyboard.press('ArrowDown');
  await b.keyboard.press('ArrowDown');
  await b.keyboard.press('5');
  await expect.poll(async () => (await beat(a, 1)).notes.find((n: any) => n.s === 3)?.f).toBe(5);
  // Each sees the other's caret, named.
  await expect(a.locator('.band')).toHaveText('Bandmate');
  await expect(b.locator('.band')).toHaveText('Ville');

  // Undo takes back only Ville's note.
  await a.keyboard.press('Control+z');
  await expect.poll(async () => (await beat(b, 0)).notes.some((n: any) => n.s === 2)).toBe(false);
  expect((await beat(b, 1)).notes.find((n: any) => n.s === 3)?.f).toBe(5);

  await b.keyboard.press('Escape');
  await b.getByRole('button', { name: 'Make a copy of Shared E2E' }).click({ force: true });
  await expect.poll(() => app(b, (x) => x.listed.some((e: any) => e.source === 'imported' && e.title === 'Shared E2E (copy)'))).toBe(true);
});
