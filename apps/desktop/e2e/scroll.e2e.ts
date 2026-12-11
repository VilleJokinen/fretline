// Scrolling regressions: horizontal view must be freely scrollable, and edits must not reset the view.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

async function load(page: Page, view: 'page' | 'horizontal', engine = false) {
  await page.goto('/');
  if (engine) {
    await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.audio.experimentalEngine = true)));
    await page.reload();
  }
  await page.evaluate(
    (v) => (window as any).fretline.updateSettings((s: any) => ((s.display.tabEditor = true), (s.display.defaultView = v))),
    view,
  );
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Scroll E2E';
  const sec = song.sections[0];
  const bars = sec.bars;
  while (sec.bars.length < 60) sec.bars.push(structuredClone(bars[sec.bars.length % bars.length]));
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import' }).click();
  await (await chooser).setFiles({ name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.current?.title)).toBe('Scroll E2E');
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score), { timeout: 15_000 }).toBe(true);
}

test('horizontal view: a scrolled position sticks while paused', async ({ page }) => {
  await load(page, 'horizontal');
  const scroller = page.locator('.scroller');
  // alphaTab lays the 60 bars out after the score exists; until then there is nothing to scroll to.
  await expect.poll(async () => scroller.evaluate((el) => el.scrollWidth - el.clientWidth), { timeout: 15_000 }).toBeGreaterThan(6000);
  await scroller.evaluate((el) => (el.scrollLeft = 3000));
  await page.waitForTimeout(500);
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(2900);
  await scroller.evaluate((el) => (el.scrollLeft = 6000));
  await page.waitForTimeout(300);
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(5900);
});

for (const view of ['page', 'horizontal'] as const) {
  test(`${view} view: an edit keeps the scroll position`, async ({ page }) => {
    await load(page, view);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing)).toBe(true);
    const scroller = page.locator('.scroller');
    // Put the caret far into the song, then edit there.
    for (let i = 0; i < 40; i++) await page.keyboard.press('Control+ArrowRight');
    await page.waitForTimeout(500);
    const pos = () => scroller.evaluate((el) => [el.scrollLeft, el.scrollTop]);
    const before = await pos();
    expect(before[0]! + before[1]!).toBeGreaterThan(300);
    const v = await page.evaluate(() => (window as any).fretline.renderVersion);
    await page.keyboard.press('5');
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.renderVersion)).toBeGreaterThan(v);
    await page.waitForTimeout(500);
    const after = await pos();
    expect(Math.abs(after[0]! - before[0]!)).toBeLessThan(200);
    expect(Math.abs(after[1]! - before[1]!)).toBeLessThan(200);
  });
}

// alphaTab reloads the MIDI for every edited score, which stops the player and puts it back at tick 0
// (AlphaSynth.loadMidiFile). The song position must survive an edit, paused or playing, in both views.
const tick = (page: Page) => page.evaluate((): number => (window as any).fretline.player.tickPosition);
const cursorTick = (page: Page) => page.evaluate((): number => (window as any).fretline.currentTick());

const positionCases = [
  ...(['page', 'horizontal'] as const).flatMap((view) => [false, true].map((playing) => ({ view, playing, engine: false }))),
  // SpessaSynth runs alphaTab's player on the main thread, so the reload's events arrive synchronously.
  { view: 'horizontal' as const, playing: true, engine: true },
];
for (const { view, playing, engine } of positionCases) {
  {
    test(`${view} view: an edit keeps the song position (${playing ? 'playing' : 'paused'}${engine ? ', SpessaSynth' : ''})`, async ({
      page,
    }) => {
      await load(page, view, engine);
      await expect.poll(async () => page.evaluate(() => (window as any).fretline.player.isReady), { timeout: 20_000 }).toBe(true);
      await page.evaluate(() => (window as any).fretline.seekBar(30));
      const start = await page.evaluate(() => (window as any).fretline.timeline.bars[30].startTick);
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing)).toBe(true);
      if (playing) {
        await page.keyboard.press('Space');
        await expect.poll(async () => page.evaluate(() => (window as any).fretline.playing)).toBe(true);
        await page.waitForTimeout(300);
      }
      const scroller = page.locator('.scroller');
      const pos = () => scroller.evaluate((el) => [el.scrollLeft, el.scrollTop]);
      // Let the seek's smooth scroll finish.
      await page.waitForTimeout(800);
      const before = await pos();
      // Watch for the cursor going back to the start at any point, not just after the edit settles.
      await page.evaluate(() => {
        const w = window as any;
        w.__minTick = Infinity;
        const f = () => {
          w.__minTick = Math.min(w.__minTick, w.fretline.currentTick());
          w.__raf = requestAnimationFrame(f);
        };
        f();
      });
      // Fret 5 on two beats, then tie the second to the first with the toolbar button.
      for (const edit of ['5', 'ArrowRight', '5', 'Tie']) {
        const v = await page.evaluate(() => (window as any).fretline.renderVersion);
        if (edit === 'Tie') await page.getByRole('button', { name: 'Tie', exact: true }).click();
        else await page.keyboard.press(edit);
        if (edit === 'ArrowRight') continue;
        await expect.poll(async () => page.evaluate(() => (window as any).fretline.renderVersion)).toBeGreaterThan(v);
        await page.waitForTimeout(400);
      }
      const minTick = await page.evaluate(() => (cancelAnimationFrame((window as any).__raf), (window as any).__minTick));
      expect(minTick).toBeGreaterThanOrEqual(start - 1);
      expect(await tick(page)).toBeGreaterThanOrEqual(start);
      expect(await cursorTick(page)).toBeGreaterThanOrEqual(start - 1);
      expect(await page.evaluate(() => (window as any).fretline.playing)).toBe(playing);
      if (playing) {
        // Still moving forward.
        const t0 = await tick(page);
        await page.waitForTimeout(400);
        expect(await tick(page)).toBeGreaterThan(t0);
      } else {
        const after = await pos();
        expect(Math.abs(after[0]! - before[0]!)).toBeLessThan(200);
        expect(Math.abs(after[1]! - before[1]!)).toBeLessThan(200);
      }
    });
  }
}
