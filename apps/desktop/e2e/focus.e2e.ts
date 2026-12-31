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

test('the strip has all of its staves in the card, however many tracks are shown', async ({ page }) => {
  await open(page);
  const over = () => page.locator('.scroller').evaluate((el) => el.scrollHeight - el.clientHeight);
  const zoom = () => app<number>(page, 'a.zoom');
  await pickView(page, 'Strip');
  await expect.poll(zoom).toBeGreaterThan(1.5);
  const one = await zoom();
  const first = page.viewportSize()!;
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1024, height: 640 },
  ]) {
    await page.setViewportSize(size);
    await app(page, 'a.setParts(new Set([0]), new Set(a.mixer.map((t) => t.index)))');
    await expect.poll(zoom).toBeLessThan(one);
    await expect.poll(() => app(page, '!a.rendering && a.player.drawnScale === a.zoom')).toBe(true);
    await expect.poll(over).toBeLessThanOrEqual(0);
  }
  // With one track again it is as large as that one can be.
  await page.setViewportSize(first);
  await app(page, 'a.setParts(new Set([0]), new Set([0]))');
  await expect.poll(zoom).toBe(one);
});

test('the strip fits again each time another track is shown instead', async ({ page }) => {
  await open(page);
  // Low enough that six lines fill the card before the largest size is reached, and four don't.
  await page.setViewportSize({ width: 1440, height: 700 });
  await pickView(page, 'Strip');
  await expect.poll(() => app<number>(page, 'a.zoom')).toBeGreaterThan(1.5);
  const only = async (track: number) => {
    await app(page, `a.setParts(new Set([${track}]), new Set([${track}]))`);
    await expect
      .poll(() =>
        app(
          page,
          `a.mixer.filter((t) => t.shown).map((t) => t.index).join() === '${track}' && !a.rendering && a.player.drawnScale === a.zoom`,
        ),
      )
      .toBe(true);
    // It may take a drawing or two more to find its size.
    await page.waitForTimeout(400);
    return app<number>(page, 'a.zoom');
  };
  const tracks = await app<number[]>(page, 'a.mixer.map((t) => t.index)');
  const sizes = new Map<number, number>();
  for (let round = 0; round < 3; round++)
    for (const t of tracks) {
      const size = await only(t);
      if (!sizes.has(t)) sizes.set(t, size);
      expect(size, `track ${t}, round ${round + 1}`).toBeCloseTo(sizes.get(t)!, 1);
    }
  expect(new Set(sizes.values()).size).toBeGreaterThan(1);
});

test('on the narrowest phones every button in Focus is still 44 px and in the window', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 640 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await open(page);
  await app(page, 'void a.togglePracticeMode()');
  await expect(band(page)).toBeVisible();
  // The blocks of the map are as wide as their parts are long.
  const buttons = page.locator('.controls button:visible:not(.sections *)');
  await expect(buttons.first()).toBeVisible();
  for (const b of await buttons.all()) {
    await expect(b).toBeInViewport({ ratio: 1 });
    const { width, height } = (await b.boundingBox())!;
    expect(Math.min(width, height), (await b.getAttribute('aria-label')) ?? (await b.innerText())).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await context.close();
});

test('the keys keep a place when the button they were on goes away: Fit, and the size in the highway', async ({ page }) => {
  await open(page);
  await focus(page);
  await page.getByRole('button', { name: 'Smaller' }).press('Enter');
  await page.getByRole('button', { name: 'Fit', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Larger' })).toBeFocused();
  await page.keyboard.press('v');
  await page.keyboard.press('v');
  await expect.poll(() => app(page, 'a.view')).toBe('highway');
  await expect(page.locator('#score')).toBeFocused();
});

test('the zoom keys do nothing in the highway in Focus, and the page fits after it', async ({ page }) => {
  await open(page);
  await focus(page);
  const zoom = () => app<number>(page, 'a.zoom');
  await expect.poll(zoom).toBeGreaterThan(1.4);
  const fits = await zoom();
  await app(page, "a.setView('highway')");
  await app(page, "void (a.run('zoomIn'), a.run('zoomOut'), a.run('zoomOut'), a.run('zoomReset'), a.run('zoomIn'))");
  expect(await app(page, 'a.stageZoomManual')).toBe(false);
  await app(page, "a.setView('page')");
  await expect(page.getByRole('button', { name: 'Fit', exact: true })).toHaveCount(0);
  await expect.poll(zoom).toBe(fits);
});
