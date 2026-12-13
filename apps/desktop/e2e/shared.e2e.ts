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

  // A take shared by Ville (uploaded as the app does) shows up for the bandmate, who can play it.
  await a.evaluate(async () => {
    const s = (window as any).fretline.shared.conn.shared;
    const n = 48_000;
    const buf = new DataView(new ArrayBuffer(44 + n * 2));
    const w = (o: number, t: string) => [...t].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF');
    buf.setUint32(4, 36 + n * 2, true);
    w(8, 'WAVEfmt ');
    buf.setUint32(16, 16, true);
    buf.setUint16(20, 1, true);
    buf.setUint16(22, 1, true);
    buf.setUint32(24, 48_000, true);
    buf.setUint32(28, 96_000, true);
    buf.setUint16(32, 2, true);
    buf.setUint16(34, 16, true);
    w(36, 'data');
    buf.setUint32(40, n * 2, true);
    const meta = { track: 'gtr', name: 'Ville 1', startMs: 0, offsetMs: 0, durationMs: 1000 };
    const res = await fetch(`${s.server}/api/rooms/${s.room}/takes/${s.song}/e2etake`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${s.key}`, 'X-Take': JSON.stringify(meta) },
      body: buf.buffer,
    });
    if (!res.ok) throw new Error(await res.text());
  });
  await expect.poll(() => app(b, (x) => x.rec?.takesOf(0).map((t: any) => `${t.name} ${t.shared}`))).toEqual(['Ville 1 true']);
  await app(b, (x) => x.rec.choose(0, 'e2etake'));
  await expect.poll(() => app(b, (x) => x.rec.replaced.has(0))).toBe(true);
  // Only Ville can rename it.
  await app(b, (x) => x.rec.rename(0, 'e2etake', 'Mine now'));
  expect(await app(b, (x) => x.rec.message)).toContain('only they can change it');
  await app(a, (x) => x.rec.rename(0, 'e2etake', 'Ville solo'));
  await expect.poll(() => app(b, (x) => x.rec.takesOf(0)[0]?.name)).toBe('Ville solo');

  // History: sessions by person; restoring the first version takes both notes away, for both.
  await b.keyboard.press('Escape');
  await a.keyboard.press('Escape');
  await app(a, (x) => x.openHistory());
  await expect(a.locator('dialog[open]').getByText('Bandmate')).toBeVisible();
  await a.getByRole('button', { name: 'Restore to how it was shared' }).click();
  await expect.poll(async () => (await beat(b, 1)).notes.some((n: any) => n.s === 3)).toBe(false);
  await a.keyboard.press('Escape');
  // The owner sees the bandmate in People.
  await a.getByRole('button', { name: 'Share link for Shared E2E' }).click({ force: true });
  await expect(a.locator('dialog[open]').getByText('Bandmate')).toBeVisible();
  await a.keyboard.press('Escape');

  // Notes on bars: Ville pins one, the bandmate sees its marker, can't edit it, and resolves it.
  await a.getByRole('button', { name: 'Notes for Shared E2E' }).click({ force: true });
  const notes = a.locator('dialog[open]');
  await notes.getByLabel('New note').fill('Palm-mute this bar');
  await notes.getByRole('button', { name: 'Add note' }).click();
  await expect(notes.getByText('Palm-mute this bar')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.locator('.note-mark')).toHaveCount(1);
  await b.locator('.note-mark').click();
  const theirs = b.locator('dialog[open]');
  await expect(theirs.getByText('Palm-mute this bar')).toBeVisible();
  await expect(theirs.getByText('Ville', { exact: true })).toBeVisible();
  await expect(theirs.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await theirs.getByRole('button', { name: 'Resolve' }).click();
  await expect(a.locator('.note-mark')).toHaveCount(0);
  await b.keyboard.press('Escape');

  await b.getByRole('button', { name: 'Make a copy of Shared E2E' }).click({ force: true });
  await expect.poll(() => app(b, (x) => x.listed.some((e: any) => e.source === 'imported' && e.title === 'Shared E2E (copy)'))).toBe(true);
});
