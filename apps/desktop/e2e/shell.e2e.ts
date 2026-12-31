// The window around the tab (docs/38-design.md#the-window): the top bar, the card, the control on it, and messages.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { editTrack } from './modes.ts';
import * as songs from './songs.ts';

const HARBOUR_LIGHTS = readFileSync(join(import.meta.dirname, '../scripts/design-shots/harbour-lights.json'), 'utf8');

const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const box = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!;

/** Harbour Lights, open in a window of this size. */
async function open(page: Page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await songs.start(page);
  await expect.poll(() => app(page, (a) => !!a.score && a.soundFontReady), { timeout: 20_000 }).toBe(true);
  await page.evaluate(async (song) => (window as any).fretline.importFiles([new File([song], 'harbour-lights.json')]), HARBOUR_LIGHTS);
  await expect.poll(() => app(page, (a) => a.current?.title === 'Harbour Lights' && !!a.score && !a.rendering)).toBe(true);
  await app(page, (a) => a.dismissToast());
}

const songMenu = (page: Page) => page.getByRole('heading', { level: 1 }).getByRole('button');

test('the rows are 56, the card, 58 and 86; the card has 10 px around it', async ({ page }) => {
  await open(page);
  expect(await box(page, '.topbar')).toMatchObject({ y: 0, height: 56 });
  expect(await box(page, 'main')).toEqual({ x: 10, y: 56, width: 1420, height: 700 });
  expect(await box(page, '.sections')).toMatchObject({ x: 10, y: 766, height: 48 });
  expect(await box(page, '.transport .row')).toMatchObject({ y: 814, height: 86 });
  expect(await page.locator('main').evaluate((m) => getComputedStyle(m).borderRadius)).toBe('14px');
  // A page has the navigation beside it, and the card is as high as the window.
  await page.getByRole('button', { name: 'Songs', exact: true }).click();
  expect(await box(page, '#page')).toEqual({ x: 212, y: 10, width: 1218, height: 880 });
});

test('the top bar names the song, the tab doesn’t; what is exported still has both', async ({ page }) => {
  await open(page);
  await expect(songMenu(page)).toHaveAccessibleName('Harbour Lights Night Ferry');
  await expect(page.locator('#score svg text', { hasText: 'Guitar Standard Tuning' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /the part you play$/ })).toHaveAccessibleName('Guitar, E standard: the part you play');
  await expect(page.locator('#score svg text', { hasText: /Harbour Lights|Night Ferry/ })).toHaveCount(0);
  expect(await app(page, (a) => [a.player.api.score.title, a.player.api.score.artist])).toEqual(['Harbour Lights', 'Night Ferry']);
});

test('the song’s name opens its menu, and Rename writes in its place', async ({ page }) => {
  await open(page);
  const menu = page.getByRole('menu', { name: 'Harbour Lights' });
  await songMenu(page).click();
  await expect(menu.getByRole('menuitem', { name: /^Export/ })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Open', exact: true })).toHaveCount(0);
  // Pressed again, it closes.
  await songMenu(page).click();
  await expect(menu).toHaveCount(0);

  await songMenu(page).press('Enter');
  await menu.getByRole('menuitem', { name: 'Tags' }).click();
  await expect(page.getByRole('dialog', { name: 'Tags for Harbour Lights' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(songMenu(page)).toBeFocused();

  const field = page.getByRole('textbox', { name: 'New title for Harbour Lights' });
  await songMenu(page).press('Enter');
  await menu.getByRole('menuitem', { name: 'Rename' }).press('Enter');
  await expect(field).toBeFocused();
  await page.keyboard.type('Not this');
  await page.keyboard.press('Escape');
  await expect(songMenu(page)).toBeFocused();
  await expect(songMenu(page)).toContainText('Harbour Lights');
  await songMenu(page).press('Enter');
  await menu.getByRole('menuitem', { name: 'Rename' }).press('Enter');
  await field.fill('Pier Lights');
  await page.keyboard.press('Enter');
  await expect(songMenu(page)).toContainText('Pier Lights');
  expect(await app(page, (a) => a.current.title)).toBe('Pier Lights');
});

test('Rename selects the old name, and a press elsewhere ends it, in the top bar and in the list', async ({ page }) => {
  await open(page);
  const field = page.getByRole('textbox', { name: /^New title for/ });
  await songMenu(page).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(field).toBeFocused();
  await page.keyboard.type('Pier Lights');
  await page.locator('.scroller').click({ position: { x: 300, y: 300 } });
  await expect(field).toHaveCount(0);
  await expect(songMenu(page)).toContainText('Pier Lights');
  await songs.menu(page, 'Pier Lights', 'Rename');
  await expect(field).toBeFocused();
  await page.keyboard.type('Quay Lights');
  await page.getByRole('heading', { level: 1 }).click();
  await expect(field).toHaveCount(0);
  await expect(songs.row(page, 'Quay Lights')).toBeVisible();
  await songs.toSong(page);
  await expect(songMenu(page)).toContainText('Quay Lights');
});

for (const touch of [false, true])
  test.describe(touch ? 'on a touch screen' : 'with a mouse', () => {
    test.use({ hasTouch: touch, isMobile: touch });
    test('in Edit the title keeps a readable width in a narrow window', async ({ page }) => {
      for (const width of [600, 700, 768, 800, 899]) {
        await open(page, width);
        await editTrack(page);
        await expect(page.locator('.edit-toolbar')).toBeVisible();
        const right = (sel: string) =>
          page.locator(sel).evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]));
        const [title] = await right('.topbar .title');
        expect(title![1]! - title![0]!, `${width}`).toBeGreaterThanOrEqual(90);
        // "Harbour Lights" is whole.
        expect(
          await page.locator('.topbar .title').evaluate((e) => {
            const range = document.createRange();
            range.selectNodeContents(e);
            return e.getBoundingClientRect().width - range.getBoundingClientRect().width;
          }),
          `${width}`,
        ).toBeGreaterThan(0.5);
        const next = (await right('.topbar > *')).filter(([l, r]) => r! > l! && l! > title![0]!);
        for (const [l] of next) expect(l!, `${width}`).toBeGreaterThanOrEqual(title![1]!);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    });
  });

test('Share is one window with the ways there are, and gives the focus back', async ({ page }) => {
  await open(page);
  const share = page.getByRole('button', { name: 'Share', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Share Harbour Lights' });
  await share.press('Enter');
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['With your band', 'As a file', 'For another app']);
  // Each thing that led to a window of its own is a step inside, with a way back; only the last Escape closes.
  await dialog.getByRole('button', { name: /^(Start a band with this song|Share it with a band)$/ }).press('Enter');
  await expect(page.locator('dialog[open]').getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('region', { name: 'As a file' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(share).toBeFocused();
});

test('the control on the tab: view, zoom and Focus; in Edit the highway says why it can’t', async ({ page }) => {
  await open(page);
  const control = page.getByRole('group', { name: 'View' });
  const [card, at] = [await box(page, 'main'), (await control.boundingBox())!];
  expect([card.x + card.width - at.x - at.width, card.y + card.height - at.y - at.height]).toEqual([16, 16]);

  const view = control.getByRole('button', { name: /score view$/ });
  await view.press('Enter');
  await page.getByRole('menuitemradio', { name: 'Highway' }).press('Enter');
  await expect(page.locator('.highway')).toBeVisible();
  await expect(view).toBeFocused();
  // The way back is there too.
  await expect(view).toHaveAccessibleName('Highway, score view');
  await expect(control.getByRole('button', { name: 'Zoom in' })).toHaveCount(0);
  await view.press('Enter');
  await page.getByRole('menuitemradio', { name: 'Page' }).press('Enter');
  await expect(page.locator('.highway')).toHaveCount(0);

  await editTrack(page);
  await expect(page.locator('.edit-toolbar')).toBeVisible();
  await expect(page.locator('.topbar').getByText('Saved', { exact: true })).toBeVisible();
  await view.click();
  const highway = page.getByRole('menuitemradio', { name: /^Highway/ });
  await expect(highway).toHaveText(/only in Play/);
  await highway.click({ force: true });
  expect(await app(page, (a) => a.view)).toBe('page');
  await page.keyboard.press('Escape');

  await control.getByRole('button', { name: 'Focus, practice mode' }).click();
  await expect.poll(() => app(page, (a) => [a.mode, a.practiceMode].join())).toBe('play,true');
});

for (const width of [1440, 1024, 800]) {
  test(`a message is centred over the card and leaves the control on the tab free (${width} px)`, async ({ page }) => {
    await open(page, width);
    await app(page, (a) =>
      a.notify('Removed “A Song With Quite a Long Name” from the library. It is in the trash for now.', { label: 'Undo', run() {} }),
    );
    const [toast, card, map, control] = [
      await box(page, '.toast'),
      await box(page, 'main'),
      await box(page, '.sections'),
      await box(page, '.view'),
    ];
    expect(Math.abs(toast.x + toast.width / 2 - card.x - card.width / 2)).toBeLessThanOrEqual(1);
    const beside = toast.x + toast.width < control.x;
    if (width === 1440) expect(map.y - toast.y - toast.height).toBe(16);
    expect(beside || toast.y + toast.height < control.y).toBe(true);
    // Tracks has no such control and no map: straight above the card's lower edge.
    await app(page, (a) => a.setMode('tracks'));
    await expect
      .poll(async () => {
        const [main, message] = [await box(page, 'main'), await box(page, '.toast')];
        return main.y + main.height - message.y - message.height;
      })
      .toBe(width < 1180 ? 8 : 6);
  });
}

test('a window made wider and narrower again doesn’t make the tab jump, nor does a visit to the songs', async ({ page }) => {
  await open(page, 1200);
  await app(page, (a) => a.setZoom(1.5));
  const scroller = page.locator('.scroller');
  /** The first row that is in view, by its first bar, and how far down it is. */
  const top = () =>
    app(page, (a) => {
      const el = document.querySelector('.scroller')!;
      for (let bar = 0; ; bar++) {
        const s = a.player.barBounds(bar)?.system;
        if (!s) return null;
        if (s.y + s.h / 2 >= el.scrollTop) return { bar, at: Math.round(s.y - el.scrollTop), width: Math.round(s.w) };
      }
    });
  await expect.poll(async () => scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(900);
  await page.waitForTimeout(300);
  await scroller.evaluate((el) => (el.scrollTop = 620));
  await page.waitForTimeout(200);
  const before = (await top())!;
  const scrolled = await scroller.evaluate((el) => el.scrollTop);
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(200);
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(200);
  expect(await top()).toEqual(before);
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(scrolled);
  for (let i = 0; i < 2; i++) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(async () => (await top())!.width).toBeGreaterThan(before.width + 100);
    await page.waitForTimeout(400);
    const wide = (await top())!;
    // The row now holds more bars, so it may begin earlier, but it has the same bar in it at the same height.
    expect(Math.abs(wide.at - before.at)).toBeLessThanOrEqual(1);
    expect(await app(page, (a) => a.player.barBounds(0) !== null)).toBe(true);
    const row = await page.evaluate((bar) => (window as any).fretline.player.barBounds(bar).system.y, before.bar);
    expect(Math.abs(row - (await scroller.evaluate((el) => el.scrollTop)) - before.at)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect.poll(async () => (await top())!.width).toBe(before.width);
    await page.waitForTimeout(400);
    expect(await top()).toEqual(before);
    expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - scrolled)).toBeLessThanOrEqual(1);
  }
});
