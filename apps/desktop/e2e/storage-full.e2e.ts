// A browser with full storage can't keep a finished take: it must stay in memory, with ways out.
// Records with Chromium's fake microphone.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { app } from './accounts.ts';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  },
});

async function importSong(page: Page) {
  await songs.start(page);
  await page.waitForFunction(() => (window as any).fretline?.score);
  await songs.importFile(page, { name: 'full.json', mimeType: 'application/json', buffer: readFileSync(FIXTURE) });
  await expect.poll(() => app(page, (a) => a.current?.source === 'imported' && !!a.score && a.soundFontReady)).toBe(true);
}

/** Refuse every write of recordings, as a full disk does, until `off`. */
const refuse = (page: Page, on: boolean) =>
  page.evaluate((on) => {
    const w = window as any;
    w.realPut ??= IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = on
      ? function (this: IDBObjectStore, ...args: any[]) {
          if (this.transaction.db.name === 'fretline-recordings') throw new DOMException('full', 'QuotaExceededError');
          return w.realPut.apply(this, args);
        }
      : w.realPut;
  }, on);

async function quickTake(page: Page) {
  await app(page, (a) => a.toggleRecording());
  await expect.poll(() => app(page, (a) => a.rec.status)).toBe('recording');
  await page.waitForTimeout(1500);
  await app(page, (a) => a.toggleRecording());
  await expect.poll(() => app(page, (a) => a.rec.status), { timeout: 15_000 }).toBe('idle');
}

const banner = (page: Page) => page.getByRole('region', { name: 'Take not saved' });
const takes = (page: Page) => app<number>(page, (a) => a.mixer.reduce((n: number, t: any) => n + a.rec.takesOf(t.index).length, 0));
const asksBeforeClosing = (page: Page) =>
  page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });

for (const [size, use] of [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['phone', { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true }],
] as const) {
  test.describe(size, () => {
    test.use(use);

    test('a take that doesn’t fit is kept until saved, downloaded or discarded', async ({ page }) => {
      await importSong(page);
      const title = await app<string>(page, (a) => a.current.title);
      await refuse(page, true);
      await quickTake(page);
      await expect(banner(page)).toContainText(title);
      expect(await takes(page)).toBe(0);
      expect(await asksBeforeClosing(page)).toBe(true);

      // Another song, and another try at recording: the take stays.
      await app(page, (a) => a.open(a.entries.find((e: any) => e.source === 'builtin')));
      await expect(banner(page)).toContainText(title);
      await app(page, (a) => a.open(a.entries.find((e: any) => e.source === 'imported')));
      await expect.poll(() => app(page, (a) => a.current?.source === 'imported' && !!a.score)).toBe(true);
      await app(page, (a) => a.toggleRecording());
      await expect.poll(() => app(page, (a) => a.toast)).toContain('not saved yet');
      expect(await app(page, (a) => a.rec.status)).toBe('idle');

      // Still full: nothing is lost by trying.
      await banner(page).getByRole('button', { name: 'Save again' }).click();
      await expect.poll(() => app(page, (a) => a.toast)).toContain('storage is full');
      await expect(banner(page)).toBeVisible();

      const download = page.waitForEvent('download');
      await banner(page).getByRole('button', { name: 'Download WAV' }).click();
      const file = await download;
      expect(file.suggestedFilename()).toMatch(/\.wav$/);
      expect(statSync(await file.path()).size).toBeGreaterThan(100_000);
      await page.screenshot({ path: test.info().outputPath(`banner-${size}.png`) });

      await refuse(page, false);
      await banner(page).getByRole('button', { name: 'Save again' }).click();
      await expect(banner(page)).toBeHidden();
      expect(await takes(page)).toBe(1);
      expect(await asksBeforeClosing(page)).toBe(false);

      // Discarding asks first.
      await refuse(page, true);
      await app(page, (a) => a.dismissToast());
      await quickTake(page);
      await banner(page).getByRole('button', { name: 'Discard' }).click();
      await expect(banner(page).getByRole('button', { name: 'No, keep the unsaved take' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(banner(page).getByRole('button', { name: 'Discard' })).toBeFocused();
      await banner(page).getByRole('button', { name: 'Discard' }).click();
      await banner(page).getByRole('button', { name: 'Yes, discard the unsaved take' }).click();
      await expect(banner(page)).toBeHidden();
      expect(await takes(page)).toBe(1);
    });
  });
}

test('in Tracks the notice about the take stands over the lanes and can be used, and See the take leads to it', async ({ page }) => {
  await importSong(page);
  await app(page, (a) => a.setMode('tracks'));
  await refuse(page, true);
  await quickTake(page);
  const save = banner(page).getByRole('button', { name: 'Save again' });
  // Playwright's trial click fails when something lies over it.
  await save.click({ trial: true });
  await banner(page).getByRole('button', { name: 'Download WAV' }).click({ trial: true });
  const [notice, lanes] = await Promise.all([banner(page).boundingBox(), page.locator('.bt').boundingBox()]);
  expect(lanes!.y).toBeGreaterThanOrEqual(notice!.y + notice!.height);
  await page.getByRole('button', { name: 'See the take' }).click();
  await expect(save).toBeFocused();
  await refuse(page, false);
  await page.keyboard.press('Enter');
  await expect(banner(page)).toHaveCount(0);
  expect(await takes(page)).toBe(1);
});

test('a really full browser is recognised', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  // Before the first write: the browser keeps the free space it saw for a while.
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: test.info().project.use.baseURL!, quotaSize: 3 << 20 });
  await importSong(page);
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
  await app(page, (a) => a.toggleRecording());
  await expect.poll(() => app(page, (a) => a.rec.status)).toBe('recording');
  await page.waitForTimeout(1500);
  await app(page, (a) => a.toggleRecording());
  await expect(banner(page)).toBeVisible({ timeout: 15_000 });
  expect(await app(page, (a) => a.rec.message)).toContain('storage is full');
});

test('little room for a take is warned about before recording', async ({ page }) => {
  await importSong(page);
  // Stubbed: Chromium's own estimate pads the quota, so it can't be filled for real.
  await page.evaluate(() => (navigator.storage.estimate = async () => ({ quota: 5_000_000, usage: 1_000_000 })));
  await app(page, (a) => a.toggleRecording());
  await expect.poll(() => app(page, (a) => a.toast)).toContain('room for about 27 s');
  await expect.poll(() => app(page, (a) => a.rec.status)).toBe('recording');
  await page.waitForTimeout(1500);
  await app(page, (a) => a.toggleRecording());
  await expect.poll(() => takes(page), { timeout: 15_000 }).toBe(1);
});

/** The browser build as the desktop app with a full disk. The recorder takes `endMs` more to hand over a take. */
async function asDesktop(page: Page, endMs = 0) {
  await page.addInitScript(() => {
    (window as any).__fretlineTestBeforeClose = (fn: () => Promise<boolean>) => ((window as any).closeWindow = fn);
  });
  await importSong(page);
  // The desktop's recorder writes a copy of the take as it records: there is no room for that either.
  await page.evaluate((endMs) => {
    const a = (window as any).fretline;
    Object.defineProperty(a, 'inBrowser', { value: false });
    const { backend } = a.rec;
    const end = backend.end.bind(backend);
    Object.assign(backend, {
      end: async () => {
        const got = await end();
        await new Promise((done) => setTimeout(done, endMs));
        return { ...got, info: { ...got.info, spooled: false } };
      },
      spools: async () => [],
      spoolRead: async () => new ArrayBuffer(0),
      spoolDiscard: async () => {},
      spoolMeta: async () => {
        throw new Error('No space left on device');
      },
    });
  }, endMs);
  await refuse(page, true);
}
const close = (page: Page) => page.evaluate(() => (window as any).closeWindow() as Promise<boolean>);
async function recordAWhile(page: Page) {
  await app(page, (a) => a.toggleRecording());
  await expect.poll(() => app(page, (a) => a.rec.status)).toBe('recording');
  await page.waitForTimeout(1500);
}

test('the desktop app with a full disk: the take waits under Save again, and closing the window or updating asks first', async ({
  page,
}) => {
  await asDesktop(page);
  expect(await close(page)).toBe(true);

  // Closed while it records: the take is ended, can't be stored, and the window stays.
  await recordAWhile(page);
  expect(await close(page)).toBe(false);
  await expect.poll(() => app(page, (a) => a.toast)).toBe('Your last take isn’t saved. Close the window again to leave without it.');
  expect(await app(page, (a) => a.rec.message)).not.toContain('kept on disk');
  await expect(banner(page)).toContainText('Free some space');
  await expect(banner(page)).not.toContainText(/browser|download/i);
  await expect(banner(page).getByRole('button', { name: 'Export WAV' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('banner-desktop-app.png') });
  expect(await app(page, (a) => a.restartBlocker())).toBe('Your last take isn’t saved yet. Save it again or discard it first.');
  // Closed again while it says so: that is the answer. Later it asks again.
  expect(await close(page)).toBe(true);
  await app(page, (a) => a.dismissToast());
  expect(await close(page)).toBe(false);

  // While it is being saved again, it can't be discarded.
  await refuse(page, false);
  await app(page, (a) => {
    const { backend } = a.rec;
    const write = backend.write.bind(backend);
    backend.write = async (...args: unknown[]) => {
      await new Promise<void>((done) => ((window as any).letWrite = done));
      backend.write = write;
      return write(...args);
    };
  });
  await banner(page).getByRole('button', { name: 'Save again' }).click();
  await expect(banner(page).getByRole('button', { name: 'Discard' })).toBeDisabled();
  await page.waitForFunction(() => (window as any).letWrite);
  await page.evaluate(() => (window as any).letWrite());
  await expect(banner(page)).toBeHidden();
  expect(await takes(page)).toBe(1);
  expect(await app(page, (a) => a.restartBlocker())).toBeNull();
  expect(await close(page)).toBe(true);
});

test('the desktop app is closed while it records, and the take is slow to end: the window stays until it is told again', async ({
  page,
}) => {
  await asDesktop(page, 6000);
  await recordAWhile(page);
  expect(await close(page)).toBe(false);
  const why = 'Your take is still being saved. Close the window again to leave without it.';
  await expect.poll(() => app(page, (a) => a.toast)).toBe(why);
  // Closed again while it says so: also when the message goes before the wait is over.
  const again = close(page);
  await app(page, (a) => a.dismissToast());
  expect(await again).toBe(true);

  // Not closed after all: the take comes, doesn't fit, and is there.
  await expect(banner(page)).toBeVisible({ timeout: 15_000 });
  await app(page, (a) => a.dismissToast());
  expect(await close(page)).toBe(false);
  await expect.poll(() => app(page, (a) => a.toast)).toContain('Your last take isn’t saved.');
});
