// Focus and the strip (docs/38-design.md): one song part at a time, read from a few steps away.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pickView } from './modes.ts';
import * as songs from './songs.ts';

const HARBOUR_LIGHTS = readFileSync(join(import.meta.dirname, '../scripts/design-shots/harbour-lights.json'), 'utf8');

const app = <T>(page: Page, code: string) => page.evaluate(`(() => { const a = window.fretline; return (${code}); })()`) as Promise<T>;

async function open(page: Page): Promise<void> {
  await songs.start(page);
  await expect.poll(() => app(page, '!!a.score && a.soundFontReady'), { timeout: 15_000 }).toBe(true);
  await page.evaluate(async (song) => (window as any).fretline.importFiles([new File([song], 'harbour-lights.json')]), HARBOUR_LIGHTS);
  await expect.poll(() => app(page, "a.current?.title === 'Harbour Lights' && !!a.score && !a.rendering")).toBe(true);
  await app(page, 'a.dismissToast()');
}
const focus = (page: Page) => page.getByRole('button', { name: 'Focus, practice mode' }).click();
const band = (page: Page) => page.getByRole('region', { name: 'Focus' });
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;

test('Focus has the part, the beat, the bar and the speed, and nothing of the rest of the app', async ({ page }) => {
  await open(page);
  await app(page, 'void (a.loopSection(1, true), a.setSpeed(0.7))');
  await focus(page);
  const parts = await app<string[]>(page, 'a.timeline.sections.map((s) => s.name)');
  await expect(band(page).getByRole('heading')).toContainText(parts[1]!);
  await expect(band(page)).toContainText('Looping, pass 1.');
  await expect(band(page).getByRole('group', { name: 'Speed now' })).toContainText('70 %');
  await expect(page.locator('.topbar')).toHaveCount(0);
  await expect(page.locator('.transport')).toHaveCount(0);
  // The row that plays is the first one under the band.
  await app(page, 'a.seekBar(11)');
  await expect.poll(async () => (await box(page, '.tint.current')).y - (await box(page, '.scroller')).y).toBeLessThan(60);
  await app(page, 'a.seekBar(a.timeline.bars.length - 1)');
  await expect(band(page).getByRole('group', { name: 'Bar' })).toContainText(String(await app<number>(page, 'a.timeline.bars.length')));
  await page.getByRole('button', { name: 'Leave focus' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('.transport')).toBeVisible();
});

test('its size fits by itself, can be changed, and goes back; the song keeps its own', async ({ page }) => {
  await open(page);
  await app(page, 'a.setZoom(1.2)');
  const zoom = () => app<number>(page, 'a.zoom');
  await focus(page);
  await expect.poll(zoom).toBeGreaterThan(1.4);
  const fits = await zoom();
  await page.getByRole('button', { name: 'Smaller' }).click();
  await expect.poll(zoom).toBeCloseTo(fits - 0.1);
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await expect.poll(zoom).toBe(fits);
  await expect(page.getByRole('button', { name: 'Fit', exact: true })).toHaveCount(0);
  await page.keyboard.press('F11');
  await expect.poll(zoom).toBe(1.2);
});

for (const [name, width, height] of [
  ['a window', 1440, 900],
  ['a small window', 1024, 640],
  ['a phone', 375, 812],
  ['a phone on its side', 812, 375],
] as const)
  test(`the question about a pass moves nothing on ${name}, and all of it is in the window`, async ({ page }) => {
    await open(page);
    await page.setViewportSize({ width, height });
    await app(page, 'void (a.loopSection(0, true), a.togglePracticeMode())');
    await expect(band(page)).toBeVisible();
    const places = async () => [await box(page, '.controls'), await box(page, '.controls .play'), await box(page, '.controls .sections'), await box(page, '.band')].map(({ y, height: h }) => [y, h]); // prettier-ignore
    const before = await places();
    await app(page, 'void (a.passCount = 2, a.awaitingGrade = true)');
    const good = page.getByRole('button', { name: /^Good/ });
    await expect(good).toBeInViewport({ ratio: 1 });
    expect(await places()).toEqual(before);
    for (const b of await page.locator('.controls button:visible').all()) await expect(b).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(colorScheme);
      await page.waitForTimeout(300);
      expect((await new AxeBuilder({ page }).include('.band').include('.controls').analyze()).violations).toEqual([]);
    }
  });

test('the strip fills its card, the flag of the part that plays stays at the left, and its zoom is its own', async ({ page }) => {
  await open(page);
  const zoom = () => app<number>(page, 'a.zoom');
  await app(page, 'a.setZoom(1.1)');
  await pickView(page, 'Strip');
  await expect.poll(zoom).toBeGreaterThan(1.5);
  await app(page, 'a.seekBar(a.timeline.sections[1].firstBar + 1)');
  const card = await box(page, '.scroller');
  await expect.poll(async () => (await box(page, '.tint.current')).height).toBeCloseTo(card.height, -1);
  // The flag of the second part, with its first bar gone by.
  await expect.poll(async () => Math.round((await page.locator('.flag').nth(1).boundingBox())!.x - card.x)).toBe(18);
  const fits = await zoom();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(zoom).toBeCloseTo(fits - 0.1);
  await pickView(page, 'Page');
  await expect.poll(zoom).toBe(1.1);
  await pickView(page, 'Strip');
  await expect.poll(zoom).toBeCloseTo(fits - 0.1);
  await page.getByRole('button', { name: /^Zoom .* reset$/ }).click();
  await expect.poll(zoom).toBe(fits);
  // With less room it is drawn smaller.
  await page.keyboard.press('f');
  await expect.poll(zoom).toBeLessThan(fits);
});
