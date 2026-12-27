// What needs the user is one line at the top, one at a time, the most urgent first (docs/07#notices).
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBand } from './fake-band.ts';
import * as songs from './songs.ts';

const MINIMAL = readFileSync(join(import.meta.dirname, '../../../packages/fixtures/valid/minimal.json'), 'utf8');
const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const lines = (page: Page) => page.locator('[data-notice]');
const kind = (page: Page) => expect.poll(() => lines(page).evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.notice)));
const UPDATE = { version: '9.9.9', currentVersion: '1.0.0', notes: '* A new thing by @someone in https://example.test/1' };

/** In a song of one's own, without the beginner's tip. */
async function inSong(page: Page) {
  await songs.start(page);
  await app(page, (a) => a.updateSettings((s: any) => (s.display.practiceHint = false)));
  await songs.importFile(page, { name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(MINIMAL) });
  await expect.poll(() => app(page, (a) => a.place === 'song' && !!a.score && a.soundFontReady), { timeout: 15_000 }).toBe(true);
}
const update = (page: Page) => page.evaluate((u) => ((window as any).fretline.update = u), UPDATE);

test('one at a time, and each one answered lets the next through', async ({ page }) => {
  await inSong(page);
  await kind(page).toEqual([]);
  // Nothing to say takes no room from the tab.
  const top = (at: string) =>
    page
      .locator(at)
      .first()
      .evaluate((el) => el.getBoundingClientRect().top);
  expect(await top('#score .stage')).toBe(await top('#score'));
  await update(page);
  await kind(page).toEqual(['update']);
  await app(page, (a) => (a.saveError = 'The disk is full.'));
  await kind(page).toEqual(['save']);
  await expect(lines(page)).toContainText('Your edits aren’t saved The disk is full.');
  // On the pages the same, without the ink that belongs to the page.
  await page.keyboard.press('Control+b');
  await kind(page).toEqual(['save']);
  await expect(lines(page)).toContainText('Minimal: The disk is full.');
  await expect(lines(page).locator('button.primary')).toHaveCount(0);
  await app(page, (a) => (a.saveError = null));
  await kind(page).toEqual(['update']);
  await lines(page).getByRole('button', { name: 'Later' }).click();
  // The song that was brought in is only in this browser.
  await kind(page).toEqual(['backup']);
  // The button that answered is gone; the keyboard goes on from the page.
  await expect(page.locator('#page')).toBeFocused();
  await lines(page).getByRole('button', { name: 'Got it' }).click();
  await kind(page).toEqual([]);
});

test('an update: what is new, skipping it, and what went wrong', async ({ page }) => {
  await inSong(page);
  await update(page);
  await expect(lines(page)).toContainText('9.9.9 is ready You have 1.0.0.');
  await expect(lines(page).getByText('A new thing')).toHaveCount(0);
  await lines(page).getByRole('button', { name: 'What’s new' }).click();
  await expect(lines(page).getByRole('listitem')).toHaveText(['A new thing']);
  await app(page, (a) => (a.updateError = 'The download was cut off.'));
  await expect(lines(page)).toContainText('The download was cut off.');
  await app(page, (a) => ((a.updateStatus = 'installing'), (a.updateProgress = { downloaded: 2 ** 20, total: 2 ** 21 })));
  await expect(lines(page)).toContainText('1.0 / 2.0 MB');
  await expect(lines(page).getByRole('button')).toHaveCount(0);
  await app(page, (a) => (a.updateStatus = 'idle'));
  await lines(page).getByRole('button', { name: 'Skip this version' }).click();
  await kind(page).toEqual([]);
  expect(await app(page, (a) => a.settings.updates.skipVersion)).toBe('9.9.9');
});

test('what can wait comes when the music stops, and the tab keeps its place', async ({ page }) => {
  await inSong(page);
  await app(page, (a) => a.playPause());
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await update(page);
  await page.waitForTimeout(500);
  await kind(page).toEqual([]);
  await app(page, (a) => a.playPause());
  await kind(page).toEqual(['update']);
  // Once there it stays.
  await app(page, (a) => a.playPause());
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await kind(page).toEqual(['update']);
});

test('in Focus only what would be lost', async ({ page }) => {
  await inSong(page);
  await update(page);
  await kind(page).toEqual(['update']);
  await app(page, (a) => a.togglePracticeMode());
  await kind(page).toEqual([]);
  await app(page, (a) => (a.saveError = 'The disk is full.'));
  await kind(page).toEqual(['save']);
});

for (const [name, width] of [
  ['phone 320', 320],
  ['phone 375', 375],
  ['tablet', 768],
  ['desktop', 1440],
] as const) {
  test(`fits a ${name}, with large text too`, async ({ page }) => {
    await inSong(page);
    await page.setViewportSize({ width, height: 800 });
    await update(page);
    await kind(page).toEqual(['update']);
    if (width === 1440) expect((await lines(page).boundingBox())!.height).toBe(44);
    for (const zoom of ['', '200%']) {
      await page.evaluate((z) => (document.documentElement.style.fontSize = z), zoom);
      const line = (await lines(page).boundingBox())!;
      expect(line.x).toBeGreaterThanOrEqual(0);
      expect(line.x + line.width).toBeLessThanOrEqual(width);
      for (const b of await lines(page).getByRole('button').all()) {
        const box = (await b.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(line.x + line.width + 0.5);
      }
    }
  });
}

test('on a page the head, the line and what is under it are evenly apart', async ({ page }) => {
  await fakeBand(page);
  await page.goto('/');
  await update(page);
  for (const go of [(a: any) => a.go('home'), (a: any) => a.go('songs'), (a: any) => a.showBand(a.shared.rooms[0].room)]) {
    await app(page, go);
    await expect(page.locator('#page .songs').first()).toBeVisible();
    const [over, under] = await lines(page).evaluate((el) => {
      const at = el.getBoundingClientRect();
      const next = el.closest('.notices')!.nextElementSibling!;
      return [
        at.top - document.querySelector('#page header')!.getBoundingClientRect().bottom,
        next.getBoundingClientRect().top - at.bottom,
      ];
    });
    expect(under).toBe(over);
    expect(under).toBeGreaterThanOrEqual(16);
  }
});

/** In a band's song, as far as the band's server is concerned with it here: it lets this user in as `role`. */
async function inBandSong(page: Page, role: 'editor' | 'viewer') {
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const you = { id: 'me', name: 'Robin', color: '#4c9be8', role };
    ws.onMessage((m) => {
      if (JSON.parse(String(m)).t !== 'hello') return;
      const songs = [0, 1, 2].map((i) => ({ id: `song${i}`, seq: 1 }));
      ws.send(JSON.stringify({ t: 'welcome', you, members: [you], online: ['me'], songs, canEdit: role !== 'viewer' }));
    });
  });
  await fakeBand(page, role);
  await page.goto('/');
  await songs.open(page, 'Low Ceiling');
  await expect.poll(() => app(page, (a) => `${a.place} ${a.shared.state} ${!!a.songData}`), { timeout: 15_000 }).toBe('song online true');
}

test('in a song, a listener is told why it can’t be edited, also while an update waits', async ({ page }) => {
  await inBandSong(page, 'viewer');
  await expect(lines(page)).toContainText('Listen-only');
  await update(page);
  await page.waitForTimeout(300);
  await kind(page).toEqual(['viewer']);
});

test('Claude’s draft is discarded without a question, with Undo', async ({ page }) => {
  await inBandSong(page, 'editor');
  await page.evaluate(() => {
    const a = (window as any).fretline;
    const base = JSON.parse(JSON.stringify(a.songData));
    const at = new Date().toISOString();
    const draft = { songId: a.current.id, base, song: { ...base, tempo: 90 }, rev: 2, edits: 2, createdAt: at, updatedAt: at };
    a.drafts.all = { [draft.songId]: draft };
  });
  await kind(page).toEqual(['draft']);
  await lines(page).getByRole('button', { name: 'Discard' }).click();
  await kind(page).toEqual([]);
  await expect(page.locator('.toast')).toContainText('The band’s song is unchanged');
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await kind(page).toEqual(['draft']);
  await expect(lines(page)).toContainText('tempo');
});
