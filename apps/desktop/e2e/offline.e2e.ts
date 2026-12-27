// The browser version without a connection (docs/32): everything works after one visit, and what is
// missing before that says so and recovers. The only file besides export.e2e.ts with the service worker on.
import { expect, test, type Page } from '@playwright/test';
import { openSettings } from './modes.ts';
import * as songs from './songs.ts';

test.use({ serviceWorkers: 'allow' });

const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const ready = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => !!(window as any).fretline?.score && (window as any).fretline.soundFontReady), { timeout: 20_000 })
    .toBe(true);
/** Files of this build the worker doesn't have. */
const missing = (page: Page) =>
  page.evaluate(async () => {
    const files = (await (await fetch('/offline.json')).json()) as string[];
    const kept = await Promise.all(files.map((f) => caches.match(new URL(f, location.origin).href, { ignoreVary: true })));
    return files.filter((_, i) => !kept[i]);
  });

test('after one visit, songs play and windows open with no connection', async ({ page, context }) => {
  await songs.start(page);
  await ready(page);
  await expect.poll(() => missing(page), { timeout: 20_000 }).toEqual([]);
  await context.setOffline(true);
  await songs.reload(page);
  await ready(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => app(page, (a) => a.bar), { timeout: 10_000 }).toBeGreaterThan(0);
  await page.keyboard.press('Space');
  await openSettings(page);
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Tracks' }).click();
  await expect(page.getByRole('button', { name: 'Import audio…' }).first()).toBeVisible();
});

test('sound output missing offline: says why instead of playing silence, and recovers', async ({ page, context }) => {
  await songs.start(page);
  await ready(page);
  await expect.poll(() => missing(page), { timeout: 20_000 }).toEqual([]);
  const dropped = await page.evaluate(async () => {
    let n = 0;
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const r of await cache.keys()) if (r.url.includes('worklet')) n += Number(await cache.delete(r));
    }
    return n;
  });
  expect(dropped).toBe(1);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'You’re offline' });
  await expect(alert).toContainText('Connect to the internet once');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(false);
  // Back online the message says so, and a reload gets the sounds.
  await context.setOffline(false);
  const loaded = page.waitForEvent('load');
  await page.getByRole('alert').filter({ hasText: 'Reload the page to get them' }).getByRole('button', { name: 'Reload' }).click();
  await loaded;
  await songs.toSong(page);
  await ready(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => app(page, (a) => a.bar), { timeout: 10_000 }).toBeGreaterThan(0);
});
