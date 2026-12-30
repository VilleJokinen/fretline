// Which theme the app starts in: a new user follows the system, saved settings keep their look, and a
// theme chosen in Settings wins. The app's script is held back to see the first paint on its own.
import { expect, test, type Page } from '@playwright/test';
import { openSettings } from './modes.ts';
import * as songs from './songs.ts';

const BG = { dark: 'rgb(33, 34, 37)', light: 'rgb(255, 255, 255)' } as const;
const theme = (page: Page) =>
  page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor]);
const ready = (page: Page) => page.waitForFunction(() => !!(window as any).fretline?.score);

/** What is painted before the app's own script has run, then with it running. */
async function startsAs(page: Page, want: keyof typeof BG) {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/assets/index-*.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  // The stylesheet too: nothing is painted before it has arrived.
  await page.waitForFunction(
    () => !!document.querySelector('#app') && !!document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.sheet,
  );
  expect(await theme(page)).toEqual([want, BG[want]]);
  expect(await page.evaluate(() => 'fretline' in window)).toBe(false);
  release();
  await ready(page);
  expect(await theme(page)).toEqual([want, BG[want]]);
  await page.unroute('**/assets/index-*.js');
}

/** Storage as an earlier version left it, put there once (not again on reload). */
async function saved(page: Page, entries: Record<string, unknown>) {
  await page.addInitScript((data) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    for (const [k, v] of Object.entries(data)) localStorage.setItem(`fretline.${k}`, JSON.stringify(v));
  }, entries);
}

async function choose(page: Page, name: 'Same as system' | 'Dark' | 'Light') {
  await openSettings(page);
  const button = page.getByRole('group', { name: 'Theme' }).getByRole('button', { name, exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

for (const system of ['light', 'dark'] as const) {
  test(`a new user starts ${system} on a ${system} system, from the first paint`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: system });
    await startsAs(page, system);
    await songs.reload(page);
    await ready(page);
    expect(await theme(page)).toEqual([system, BG[system]]);
  });
}

test('a new user follows the system when it changes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await songs.start(page);
  await ready(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => theme(page)).toEqual(['dark', BG.dark]);
});

for (const [what, entries] of [
  ['saved settings', { settings: { version: 1, theme: 'dark' } }],
  ['saved settings from before themes', { settings: { version: 1 } }],
  ['the app used without saved settings', { welcomeDone: true }],
] as const) {
  test(`${what} stay dark on a light system`, async ({ page }) => {
    await saved(page, entries);
    await page.emulateMedia({ colorScheme: 'light' });
    await startsAs(page, 'dark');
  });
}

for (const [chosen, system] of [
  ['Light', 'dark'],
  ['Dark', 'light'],
] as const) {
  test(`${chosen} chosen in Settings wins over a ${system} system`, async ({ page }) => {
    const want = chosen.toLowerCase() as keyof typeof BG;
    await page.emulateMedia({ colorScheme: system });
    await songs.start(page);
    await ready(page);
    await choose(page, chosen);
    expect(await theme(page)).toEqual([want, BG[want]]);
    await startsAs(page, want);
    await page.emulateMedia({ colorScheme: want });
    await page.emulateMedia({ colorScheme: system });
    expect(await theme(page)).toEqual([want, BG[want]]);
  });
}
