// The better sounds are offered in one line after the first song has been played: it says the size, downloads nothing on
// its own, stays until answered and takes "Not now" for an answer.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as songs from './songs.ts';

const SF2 = readFileSync(fileURLToPath(new URL('../public/soundfont/sonivox.sf2', import.meta.url)));
const PACK = '**/soundfonts/GeneralUser-GS-*.sf2';
const offer = (page: Page) => page.getByRole('region', { name: 'Better sounds' });
const ready = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => !!(window as any).fretline?.score && (window as any).fretline.soundFontReady), { timeout: 20_000 })
    .toBe(true);

/** Play long enough to hear how it sounds, and stop. */
const hear = async (page: Page) => {
  await page.evaluate(() => (window as any).fretline.playPause());
  await page.waitForTimeout(5500);
  await page.evaluate(() => (window as any).fretline.playPause());
};
/** The offer waits for the practice tip to be out of the way. */
const gotIt = async (page: Page) => {
  await page.getByRole('note', { name: 'How to practise a part' }).getByRole('button', { name: 'Got it' }).click();
};

/** Answer the pack's address and count how often it is asked for. */
async function pack(page: Page, status = () => 200) {
  const asked: string[] = [];
  await page.route(PACK, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: status(), body: SF2, contentType: 'application/octet-stream' });
  });
  return asked;
}

for (const [name, width, height] of [
  ['upright', 390, 760],
  ['sideways', 844, 390],
  ['small', 320, 568],
] as const) {
  test.describe(`on a phone, ${name}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

    test('the offer says the size, waits for an answer and covers nothing', async ({ page }) => {
      const asked = await pack(page);
      await songs.start(page);
      await ready(page);
      if (height > 500) await gotIt(page);
      await expect(offer(page)).toHaveCount(0);
      await hear(page);
      await expect(offer(page)).toContainText('31 MB');
      const box = (await offer(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      // Its own row, between the top bar and the tab.
      const bar = (await page.locator('.topbar').boundingBox())!;
      const tab = (await page.locator('.stage').first().boundingBox())!;
      expect(bar.y + bar.height).toBeLessThanOrEqual(box.y + 1);
      expect(box.y + box.height).toBeLessThanOrEqual(tab.y + 1);
      await expect(page.locator('.transport').getByRole('button', { name: 'Play', exact: true })).toBeInViewport();
      for (const button of await offer(page).getByRole('button').all()) {
        await expect(button).toBeInViewport();
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      // Unanswered, it is there again next time, once something was played.
      await songs.reload(page);
      await ready(page);
      await expect(offer(page)).toHaveCount(0);
      await hear(page);
      await expect(offer(page)).toBeVisible();
      expect(asked).toEqual([]);
    });
  });
}

test.describe('answering on a phone', () => {
  test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });

  test('"Not now" closes it for good and downloads nothing', async ({ page }) => {
    const asked = await pack(page);
    await songs.start(page);
    await ready(page);
    await gotIt(page);
    await hear(page);
    await offer(page).getByRole('button', { name: 'Not now' }).tap();
    await expect(offer(page)).toHaveCount(0);
    await songs.reload(page);
    await ready(page);
    await hear(page);
    await expect(offer(page)).toHaveCount(0);
    await expect(page.locator('.toast')).toHaveCount(0);
    expect(asked).toEqual([]);
  });

  test('a tap on Download fetches the sounds once and uses them; a failure keeps the offer', async ({ page }) => {
    let status = 500;
    const asked = await pack(page, () => status);
    await songs.start(page);
    await ready(page);
    await gotIt(page);
    await hear(page);
    const download = offer(page).getByRole('button', { name: 'Download 31 MB' });
    await download.tap();
    await expect(page.locator('.toast')).toContainText("Couldn't download the better sounds");
    await expect(download).toBeVisible();
    status = 200;
    await download.tap();
    await expect(offer(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).fretline.settings.audio.soundFont)).toContain('GeneralUser');
    expect(asked).toHaveLength(2);
    await songs.reload(page);
    await ready(page);
    await expect(offer(page)).toHaveCount(0);
  });
});

test('on a bigger screen the same line, also on Home, and it downloads nothing either', async ({ page }) => {
  const asked = await pack(page);
  await songs.start(page);
  await ready(page);
  await gotIt(page);
  await hear(page);
  await expect(offer(page)).toContainText('31 MB');
  expect((await offer(page).boundingBox())!.height).toBe(44);
  await page.keyboard.press('Control+b');
  await expect(offer(page)).toBeVisible();
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(asked).toEqual([]);
});

for (const [name, width] of [
  ['phone', 390],
  ['desktop', 1400],
] as const) {
  test(`the sounds wait for the first song and the practice tip on a ${name}`, async ({ page }) => {
    await pack(page);
    await page.setViewportSize({ width, height: 800 });
    await songs.start(page);
    await ready(page);
    await expect(page.getByRole('note', { name: 'How to practise a part' })).toBeVisible();
    await hear(page);
    await expect(offer(page)).toHaveCount(0);
    await gotIt(page);
    await expect(offer(page)).toBeVisible();
  });
}
