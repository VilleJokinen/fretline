// On a phone, Back closes the top window, menu or sheet and leaves no history entries behind.
import { expect, test, type Page } from '@playwright/test';
import * as songs from './songs.ts';
import { swipe } from './touch.ts';

test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });

const ready = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => !!(window as any).fretline?.score && (window as any).fretline.soundFontReady), { timeout: 20_000 })
    .toBe(true);
const layer = (page: Page) => page.evaluate(() => history.state?.layer ?? 0);
const dialog = (page: Page) => page.locator('dialog[open]');

/** On Home, with the last song loaded behind it. */
async function start(page: Page) {
  await page.goto('about:blank');
  await page.goto('/');
  await ready(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await expect.poll(() => layer(page)).toBe(0);
}
const settings = (page: Page) => page.evaluate(() => ((window as any).fretline.settingsOpen = true));
/** A window that opens over a page too. */
const shortcuts = (page: Page) => page.evaluate(() => ((window as any).fretline.helpOpen = true));

test('Back goes from the song to the page, from All songs to Home, one step at a time, then leaves as before', async ({ page }) => {
  await start(page);
  const name = (n: string) => page.getByRole('heading', { level: 1, name: n });
  await page.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(1);
  await page.goBack();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect.poll(() => layer(page)).toBe(0);
  await songs.show(page);
  await expect.poll(() => layer(page)).toBe(1);
  await songs.opener(page, 'Iron Gate Gallop').tap();
  await expect(page.locator('.topbar')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(2);
  await settings(page);
  await expect.poll(() => layer(page)).toBe(3);
  await page.goBack();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.topbar')).toBeVisible();
  await page.goBack();
  await expect(name('All songs')).toBeVisible();
  await page.goBack();
  await expect(name('Home')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

test('Back in Settings goes from a part to its section, then to the page before', async ({ page }) => {
  await start(page);
  await songs.show(page);
  await expect.poll(() => layer(page)).toBe(1);
  await settings(page);
  const name = (level: number, n: string) => page.getByRole('heading', { level, name: n, exact: true });
  await expect(name(1, 'Settings')).toBeVisible();
  await page.evaluate(() => (window as any).fretline.openSettings('about/licences'));
  await expect(name(2, 'Licences')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(2);
  await page.goBack();
  await expect(name(2, 'About and updates')).toBeVisible();
  await page.goBack();
  await expect(name(1, 'All songs')).toBeVisible();
  await page.goBack();
  await expect(name(1, 'Home')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(0);
});

test('closing with Escape or the button leaves nothing behind', async ({ page }) => {
  await start(page);
  const length = () => page.evaluate(() => history.length);
  await shortcuts(page);
  await expect.poll(() => layer(page)).toBe(1);
  const after = await length();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => layer(page)).toBe(0);
  await shortcuts(page);
  await expect.poll(() => layer(page)).toBe(1);
  await dialog(page).getByRole('button', { name: 'Close' }).first().click();
  await expect.poll(() => layer(page)).toBe(0);
  expect(await length()).toBe(after);
  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

test('a link with a #hash is not taken for Back', async ({ page }) => {
  await start(page);
  await shortcuts(page);
  await expect.poll(() => layer(page)).toBe(1);
  await page.evaluate(() => (location.hash = 'somewhere'));
  await page.waitForTimeout(200);
  await expect(dialog(page)).toHaveCount(1);
  expect(await page.evaluate(() => location.hash)).toBe('#somewhere');
});

test.describe('the sheets of the player', () => {
  const app = (page: Page, code: string) => page.evaluate(`{ const a = window.fretline; ${code} }`);
  const more = (page: Page) => page.getByRole('button', { name: 'More', exact: true });
  const tile = (page: Page, name: RegExp) => page.getByRole('dialog', { name: 'More' }).getByRole('button', { name });
  const speed = (page: Page) => page.getByRole('button', { name: /^Speed, / });
  /** Every sheet, by the way a thumb opens it. */
  const SHEETS: [string, (page: Page) => Promise<void>, (page: Page) => ReturnType<Page['locator']>][] = [
    ['More', (p) => more(p).tap(), (p) => p.getByRole('dialog', { name: 'More' })],
    ['Loop', (p) => p.locator('button.loop').tap(), (p) => p.getByRole('dialog', { name: 'Loop' })],
    ['Speed', (p) => speed(p).tap(), (p) => p.getByRole('dialog', { name: 'Speed' })],
    [
      'the part you play',
      (p) => p.getByRole('button', { name: /the part you play$/ }).tap(),
      (p) => p.getByRole('menu', { name: 'You play' }),
    ],
    ['Trainer', async (p) => (await more(p).tap(), await tile(p, /^Trainer/).tap()), (p) => p.getByRole('dialog', { name: 'Trainer' })],
    ['Mix', async (p) => (await more(p).tap(), await tile(p, /^Mix/).tap()), (p) => p.getByRole('complementary', { name: 'Mix' })],
    [
      'Progress',
      async (p) => (await more(p).tap(), await tile(p, /^Progress/).tap()),
      (p) => p.getByRole('complementary', { name: 'Progress' }),
    ],
  ];
  const settled = (page: Page) => page.waitForTimeout(250);

  test.beforeEach(async ({ page }) => {
    await start(page);
    await songs.toSong(page);
    await expect(more(page)).toBeVisible();
    await app(page, 'a.toast = null; a.updateSettings((s) => (s.display.practiceHint = false));');
    await expect.poll(() => layer(page)).toBe(1);
  });

  for (const [name, open, sheet] of SHEETS)
    test(`${name} closes with a swipe down, Back, Esc and a tap above it`, async ({ page }) => {
      const length = await page.evaluate(() => history.length);
      for (const [way, close] of [
        ['swipe', async (top: number) => swipe(page, [195, top + 14], [200, top + 160])],
        ['Back', () => page.goBack()],
        ['Esc', () => page.keyboard.press('Escape')],
        ['tap', (top: number) => page.touchscreen.tap(195, top / 2)],
      ] as const) {
        await open(page);
        await expect(sheet(page), way).toBeVisible();
        await expect.poll(() => layer(page), way).toBe(2);
        await settled(page);
        const at = await page
          .locator('.grab')
          .last()
          .evaluate((g) => {
            const s = g.parentElement!.getBoundingClientRect();
            return { left: s.left, right: s.right, bottom: s.bottom, top: s.top, high: s.height / innerHeight };
          });
        expect([at.left, at.right, Math.round(at.bottom)], way).toEqual([0, 390, 760]);
        expect(at.high, way).toBeLessThanOrEqual(0.851);
        await close(at.top);
        await expect(sheet(page), way).toHaveCount(0);
        await expect.poll(() => layer(page), way).toBe(1);
        // The tap closed the sheet, and pressed nothing under it.
        expect(await page.evaluate(() => (window as any).fretline.place), way).toBe('song');
      }
      // One entry more than before at most: the one Back went over, which the next page takes.
      expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(length + 1);
    });

  test('Tab view is a step in More: Back and Esc go one step back', async ({ page }) => {
    await more(page).tap();
    const sheet = page.getByRole('dialog', { name: 'More' });
    const row = sheet.getByRole('button', { name: /^Tab view/ });
    for (const back of [
      () => page.goBack(),
      () => page.keyboard.press('Escape'),
      () => sheet.getByRole('button', { name: 'Back to More' }).tap(),
    ]) {
      await row.tap();
      await expect(sheet.getByRole('heading', { name: 'Tab view' })).toBeVisible();
      await expect.poll(() => layer(page)).toBe(3);
      await back();
      await expect(row).toBeFocused();
      await expect.poll(() => layer(page)).toBe(2);
    }
    await page.goBack();
    await expect(sheet).toHaveCount(0);
    await expect(more(page)).toBeFocused();
  });

  test('a list that is scrolled down, a slider, and a small move don’t close a sheet', async ({ page }) => {
    await more(page).tap();
    await tile(page, /^Mix/).tap();
    const mix = page.getByRole('complementary', { name: 'Mix' });
    await settled(page);
    const box = (await mix.getByRole('slider').first().boundingBox())!;
    const x = box.x + box.width / 2;
    await swipe(page, [x, box.y + box.height / 2], [x + 4, box.y + 220]);
    // A few pixels, held: it goes back up.
    const top = (await mix.boundingBox())!.y;
    await swipe(page, [195, top - 14], [195, top + 24], { hold: 120 });
    await settled(page);
    await expect(mix).toBeVisible();
    expect((await mix.boundingBox())!.y).toBeCloseTo(top, 0);
    // The list goes up, and back down to its top.
    const list = () => page.evaluate(() => Math.max(...[...document.querySelectorAll('.sheet *')].map((e) => e.scrollTop)));
    await swipe(page, [20, 650], [20, 420]);
    await expect.poll(list).toBeGreaterThan(20);
    await swipe(page, [20, 300], [20, 700]);
    await settled(page);
    await expect(mix).toBeVisible();
  });
});
