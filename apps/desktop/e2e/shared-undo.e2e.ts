// Undo in a shared song with the same account on two devices, against the local sync server: a
// change from the other device stays, also one that hasn't arrived when undo is pressed.
import { expect, test, type Page } from '@playwright/test';
import { app, device, shareSong, signIn } from './accounts.ts';
import { editTrack } from './modes.ts';
import { setBands, SYNC_E2E } from './sync.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const EMAIL = `twodevices-${Date.now().toString(36)}@example.test`;
const TITLE = 'Two Devices E2E';

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');
test.describe.configure({ mode: 'serial' });

let desk: Page;
let laptop: Page;

test.afterAll(async () => {
  for (const p of [desk, laptop]) await p?.context().close();
});

/** The fret on string 2 of the first beat, as the page shows it. */
const fret = (p: Page) =>
  app<number | null>(p, (a) => a.songData.sections[0].bars[0].tracks.gtr.beats[0].notes?.find((n: any) => n.s === 2)?.f ?? null);

/** Type a fret on string 2 of the first beat. The caret starts there. */
async function type(p: Page, digit: string) {
  await p.keyboard.press(digit);
  await expect.poll(() => app(p, (a) => a.shared.conn.unsent.length)).toBe(0);
}

/** Hold back what the server sends until the returned function is called. */
async function holdIncoming(p: Page): Promise<() => Promise<void>> {
  await p.evaluate(() => {
    const w = window as any;
    const ws = w.fretline.shared.conn.ws;
    const handle = ws.onmessage;
    const held: unknown[] = [];
    ws.onmessage = (e: unknown) => held.push(e);
    w.releaseIncoming = () => {
      ws.onmessage = handle;
      for (const e of held) handle(e);
    };
  });
  return () => p.evaluate(() => (window as any).releaseIncoming());
}

test('undo and redo leave what the other device changed', async ({ browser }) => {
  desk = await device(browser, 'Ville');
  await signIn(desk, EMAIL);
  setBands(EMAIL, Date.now() + 30 * 86_400_000);
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = TITLE;
  await songs.importFile(desk, { name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(desk, (a) => a.current?.title)).toBe(TITLE);
  await shareSong(desk, TITLE);
  await expect.poll(() => app(desk, (a) => `${a.current?.source} ${a.shared.state}`), { timeout: 10_000 }).toBe('shared online');
  await desk.keyboard.press('Escape');

  laptop = await device(browser, 'Ville');
  await signIn(laptop, EMAIL);
  await expect.poll(() => app(laptop, (a) => a.listed.some((e: any) => e.source === 'shared')), { timeout: 15_000 }).toBe(true);
  await app(laptop, async (a) => a.open(a.listed.find((e: any) => e.source === 'shared')));
  await expect.poll(() => app(laptop, (a) => a.shared.state), { timeout: 15_000 }).toBe('online');

  await editTrack(desk);
  await desk.keyboard.press('ArrowDown');
  await type(desk, '3');
  await expect.poll(() => fret(laptop)).toBe(3);

  // The laptop changes the same note; the desk hasn't heard of it when it presses undo.
  const release = await holdIncoming(desk);
  await editTrack(laptop);
  await laptop.keyboard.press('ArrowDown');
  await type(laptop, '9');
  await desk.keyboard.press('Control+z');
  await release();
  await expect(desk.getByText('A change made meanwhile stays as it is.')).toBeVisible();
  await expect.poll(() => fret(desk)).toBe(9);
  expect(await fret(laptop)).toBe(9);

  // Redo, and undo again, don't write over it either.
  await desk.keyboard.press('Control+y');
  await expect(desk.getByText('Nothing to redo there.')).toBeVisible();
  await desk.keyboard.press('Control+z');
  await expect(desk.getByText('Nothing to undo there: it has been changed since.')).toBeVisible();
  await expect.poll(() => app(desk, (a) => a.shared.conn.unsent.length)).toBe(0);
  expect(await fret(desk)).toBe(9);
  expect(await fret(laptop)).toBe(9);
});

test('what is typed in the details goes to its bar when the other device moves it, or nowhere when it deletes it', async () => {
  const bars = (p: Page) => app<number>(p, (a) => a.songData.sections[0].bars.length);
  const chords = (p: Page) =>
    app<(string | null)[]>(p, (a) => a.songData.sections[0].bars.map((b: any) => b.tracks?.gtr?.beats?.[0]?.chord ?? null));
  const start = await bars(desk);
  await expect.poll(() => bars(laptop)).toBe(start);
  const details = desk.getByRole('complementary', { name: 'Details' });
  await expect(details).toBeVisible();
  const chord = details.getByLabel('Chord');
  await chord.fill('Am');
  await laptop.locator('#score').focus();
  await laptop.keyboard.press('Control+Insert');
  await expect.poll(() => bars(desk)).toBe(start + 1);
  await expect(chord).toHaveValue('Am');
  await chord.press('Enter');
  await expect.poll(() => chords(laptop)).toEqual([null, 'Am', ...Array(start - 1).fill(null)]);

  // The laptop's caret is on the new bar: the one after it is the desk's.
  await chord.fill('Bm');
  await laptop.keyboard.press('Control+ArrowRight');
  await laptop.keyboard.press('Control+Delete');
  await expect.poll(() => bars(desk)).toBe(start);
  await chord.press('Enter');
  await expect(desk.getByText('no longer in the song, so nothing was changed')).toBeVisible();
  expect(await chords(desk)).toEqual(Array(start).fill(null));
});
