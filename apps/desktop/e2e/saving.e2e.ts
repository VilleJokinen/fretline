// Not losing work in the browser build: full storage, closing the tab, changes made outside Edit.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { editTrack, toPlay } from './modes.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const app = <T = any>(p: Page, f: (a: any) => unknown): Promise<T> => p.evaluate(`(${f.toString()})(window.fretline)`) as Promise<T>;

async function importSong(page: Page, title: string) {
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = title;
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'edit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe(title);
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
}

/** The song as the library has it. */
const stored = (page: Page, title: string) =>
  page.evaluate(async (title) => {
    const a = (window as any).fretline;
    const r = await a.library.read((await a.library.list()).find((e: any) => e.title === title).id);
    return JSON.parse(typeof r.data === 'string' ? r.data : new TextDecoder().decode(r.data));
  }, title);
const fretOn = (s: any, string: number) => s.sections[0].bars[0].tracks.gtr.beats[0].notes.find((n: any) => n.s === string)?.f;

/** Type fret 9 on string 2 of the first beat. */
async function typeNine(page: Page) {
  await editTrack(page);
  await expect.poll(() => app(page, (a) => a.editing)).toBe(true);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('9');
}

/** Saves fail as with full storage, until `off`. */
const failSaves = (page: Page, on: boolean) =>
  page.evaluate((on) => {
    const lib = (window as any).fretline.library;
    if (on) lib.saveSong = async () => Promise.reject(new Error('The disk is full.'));
    else delete lib.saveSong;
  }, on);

test('a save the browser has no room for is reported, not taken for saved', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  // Before the first write: the browser keeps the free space it saw for a while.
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: test.info().project.use.baseURL!, quotaSize: 3 << 20 });
  await page.goto('/');
  await importSong(page, 'Full');
  await page.evaluate(async () => {
    const open = indexedDB.open('filler', 1);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onupgradeneeded = () => open.result.createObjectStore('s', { autoIncrement: true });
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const put = (n: number) =>
      new Promise<boolean>((resolve) => {
        const tx = db.transaction('s', 'readwrite');
        tx.objectStore('s').put(crypto.getRandomValues(new Uint8Array(n)));
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
      });
    for (let size = 1 << 16; size > 256;) if (!(await put(size))) size >>= 1;
  });
  await typeNine(page);
  await expect.poll(() => app(page, (a) => a.saveStatus), { timeout: 10_000 }).toBe('failed');
  expect(fretOn(await stored(page, 'Full'), 2)).not.toBe(9);
});

test('edits that couldn’t be saved survive leaving Edit and are kept when another song is opened', async ({ page }) => {
  await page.goto('/');
  await importSong(page, 'Other');
  await importSong(page, 'Mine');
  await failSaves(page, true);
  await typeNine(page);
  await toPlay(page);
  await expect.poll(() => app(page, (a) => a.saveStatus)).toBe('failed');
  // Opening another song would drop them: it stays here.
  await app(page, (a) => a.open(a.entries.find((e: any) => e.title === 'Other')));
  expect(await app(page, (a) => a.current.title)).toBe('Mine');
  // Room again: going back into Edit and out saves them, without another edit.
  await failSaves(page, false);
  await editTrack(page);
  await toPlay(page);
  await expect.poll(async () => fretOn(await stored(page, 'Mine'), 2)).toBe(9);
  await app(page, (a) => a.open(a.entries.find((e: any) => e.title === 'Other')));
  expect(await app(page, (a) => a.current.title)).toBe('Other');
});

test('tags set on the open song survive the next edit', async ({ page }) => {
  await page.goto('/');
  await importSong(page, 'Tagged');
  await app(page, (a) => a.setSongTags(a.current, ['warmup']));
  expect((await stored(page, 'Tagged')).meta.tags).toEqual(['warmup']);
  await typeNine(page);
  await toPlay(page);
  await expect.poll(async () => fretOn(await stored(page, 'Tagged'), 2)).toBe(9);
  expect((await stored(page, 'Tagged')).meta.tags).toEqual(['warmup']);
});

test('an edit made just before the tab closes is saved', async ({ page, context }) => {
  await page.goto('/');
  await importSong(page, 'Closing');
  await typeNine(page);
  await page.close({ runBeforeUnload: false });
  const again = await context.newPage();
  await again.goto('/');
  await expect.poll(() => app(again, (a) => a.entries.some((e: any) => e.title === 'Closing'))).toBe(true);
  expect(fretOn(await stored(again, 'Closing'), 2)).toBe(9);
});

/**
 * As in the desktop app, where the window waits for the app before it closes, and `store.stored` says
 * whether a value reached the disk. `closeWindow` answers whether the window would close.
 */
async function desktopClose(page: Page) {
  await page.addInitScript(() => {
    (window as any).__fretlineTestBeforeClose = (fn: () => Promise<boolean>) => ((window as any).closeWindow = fn);
  });
}
const closeWindow = (page: Page) => page.evaluate(() => (window as any).closeWindow());

test('desktop: edits whose save fails as the window closes are back at the next start', async ({ page }) => {
  await desktopClose(page);
  await page.goto('/');
  await importSong(page, 'Closing');
  await failSaves(page, true);
  await typeNine(page);
  expect(await closeWindow(page)).toBe(true);
  expect(fretOn(await stored(page, 'Closing'), 2)).not.toBe(9);
  await page.reload();
  await expect.poll(async () => fretOn(await stored(page, 'Closing'), 2)).toBe(9);
  expect(await page.evaluate(() => localStorage.getItem('fretline.unsaved'))).toBe('[]');
});

test('desktop: a save that hangs doesn’t hold the window open or lose the edits', async ({ page }) => {
  await desktopClose(page);
  await page.goto('/');
  await importSong(page, 'Hanging');
  await page.evaluate(() => ((window as any).fretline.library.saveSong = () => new Promise(() => {})));
  await typeNine(page);
  const t0 = Date.now();
  expect(await closeWindow(page)).toBe(true);
  expect(Date.now() - t0).toBeLessThan(4000);
  await page.reload();
  await expect.poll(async () => fretOn(await stored(page, 'Hanging'), 2)).toBe(9);
});

test('desktop: with no way to keep the edits, the window stays open once and says why', async ({ page }) => {
  await desktopClose(page);
  await page.goto('/');
  await importSong(page, 'Full disk');
  await failSaves(page, true);
  await page.evaluate(() => ((window as any).fretline.store.stored = async () => false));
  await typeNine(page);
  expect(await closeWindow(page)).toBe(false);
  await expect(page.getByText('Close the window again to leave without them')).toBeVisible();
  // Asked once: the second time it closes. New edits are asked about again.
  expect(await closeWindow(page)).toBe(true);
  await page.keyboard.press('8');
  expect(await closeWindow(page)).toBe(false);
  await failSaves(page, false);
  expect(await closeWindow(page)).toBe(true);
  expect(fretOn(await stored(page, 'Full disk'), 2)).toBe(8);
});

test('desktop: closing twice in a row doesn’t skip the warning', async ({ page }) => {
  await desktopClose(page);
  await page.goto('/');
  await importSong(page, 'Twice');
  await failSaves(page, true);
  await page.evaluate(() => ((window as any).fretline.store.stored = async () => false));
  await typeNine(page);
  expect(await page.evaluate(() => Promise.all([(window as any).closeWindow(), (window as any).closeWindow()]))).toEqual([false, false]);
});

test('a sound picked for a track survives the next edit, and one picked in Edit is kept', async ({ page }) => {
  await page.goto('/');
  await importSong(page, 'Sound');
  // Only the desktop library stores sounds in the song: give the browser one the same way.
  await page.evaluate(() => {
    const lib = (window as any).fretline.library;
    lib.setInstrument = async (id: string, track: number, instrument: string) => {
      const r = await lib.read(id);
      const song = JSON.parse(new TextDecoder().decode(r.data));
      song.tracks[track].instrument = instrument;
      await lib.saveSong(id, JSON.stringify(song), song.meta.revision ?? 1, true);
    };
  });
  await app(page, (a) => a.setTone(0, 'nylon_guitar'));
  expect((await stored(page, 'Sound')).tracks[0].instrument).toBe('nylon_guitar');
  await typeNine(page);
  await toPlay(page);
  await expect.poll(async () => fretOn(await stored(page, 'Sound'), 2)).toBe(9);
  expect((await stored(page, 'Sound')).tracks[0].instrument).toBe('nylon_guitar');
  await editTrack(page);
  await app(page, (a) => a.setTone(0, 'jazz_guitar'));
  await toPlay(page);
  await expect.poll(async () => (await stored(page, 'Sound')).tracks[0].instrument).toBe('jazz_guitar');
});

test('songs still open and edits are saved with localStorage full', async ({ page }) => {
  await page.goto('/');
  await importSong(page, 'One');
  await importSong(page, 'Two');
  await page.evaluate(() => {
    let size = 1 << 20;
    for (let i = 0; size > 0; i++) {
      try {
        localStorage.setItem(`fill${i}`, 'x'.repeat(size));
      } catch {
        size >>= 1;
      }
    }
  });
  await page.locator('.library').getByText('One', { exact: true }).click();
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe('One');
  await expect.poll(() => app(page, (a) => !!a.score)).toBe(true);
  await typeNine(page);
  await toPlay(page);
  await expect.poll(async () => fretOn(await stored(page, 'One'), 2)).toBe(9);
});
