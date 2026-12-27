// The dock (docs/38-design.md#the-window): what its buttons say, and that nothing moves while it says it.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const HARBOUR_LIGHTS = readFileSync(join(import.meta.dirname, '../scripts/design-shots/harbour-lights.json'), 'utf8');

const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;

async function open(page: Page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await songs.start(page);
  await expect.poll(() => app(page, (a) => !!a.score && a.soundFontReady), { timeout: 20_000 }).toBe(true);
  await page.evaluate(async (song) => (window as any).fretline.importFiles([new File([song], 'harbour-lights.json')]), HARBOUR_LIGHTS);
  await expect.poll(() => app(page, (a) => a.current?.title === 'Harbour Lights' && !!a.score && !a.rendering)).toBe(true);
  await app(page, (a) => a.dismissToast());
}
const dock = (page: Page) => page.getByRole('contentinfo', { name: 'Transport' });

test('every button says what it is, and the loop, the speed and the trainer what they do', async ({ page }) => {
  await open(page);
  const names = await dock(page)
    .locator('.row button')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
  expect(names).toEqual([
    'Play',
    'Back to the start',
    'Loop Click a part above',
    'Slower',
    'Faster',
    'Trainer Off',
    'Count-in',
    'Click, metronome',
    'Mute me, play along',
    'Mix',
    'Progress, practice stats',
    'Record',
  ]);
  await expect(page.getByRole('group', { name: 'Position' })).toContainText('Bar 1 of 26');
  await app(page, (a) => (a.loopSection(1, true), a.toggleTrainer(), a.setSpeed(0.7)));
  await expect(dock(page).getByRole('button', { name: 'Verse 1 Looping bars 3–6' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dock(page).getByRole('button', { name: 'Trainer +5 % after 2 good' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Speed' })).toHaveText(/70 %\s*83 BPM/);
});

test('back to the start goes to the loop’s start, or the song’s, and the music goes on', async ({ page }) => {
  await open(page);
  const back = dock(page).getByRole('button', { name: 'Back to the start' });
  await app(page, (a) => a.seekBar(8));
  await back.click();
  expect(await app(page, (a) => a.bar)).toBe(0);
  await app(page, (a) => (a.setLoop(2, 5, true), a.seekBar(4)));
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await expect(dock(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await back.click();
  expect(await app(page, (a) => [a.bar, a.playing])).toEqual([2, true]);
});

for (const width of [1440, 1280, 1180, 1024, 900, 600]) {
  test(`after a pass it asks how that went, and nothing else moves (${width} px)`, async ({ page }) => {
    await open(page, width);
    await app(page, (a) => a.loopSection(1, true));
    const places = () =>
      dock(page)
        .locator('.row button, .readout')
        .evaluateAll((els) =>
          els.map((e) => {
            const r = e.getBoundingClientRect();
            const name = (e.getAttribute('aria-label') ?? e.textContent!).trim().replace(/^Verse 1.*/, 'the loop');
            return { name, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          }),
        );
    const others = (list: Awaited<ReturnType<typeof places>>) => list.filter((p) => !/^(Trainer|Again|Good)/.test(p.name));
    const before = await places();
    await app(page, (a) => ((a.passCount = 4), (a.awaitingGrade = true)));
    const ask = page.getByRole('group', { name: 'How was pass 4?' });
    await expect(ask.getByRole('button')).toHaveCount(2);
    await expect(dock(page).locator('button.loop')).toContainText('pass 4?');
    const after = await places();
    expect(others(after)).toEqual(others(before));
    // Again and Good lie on nothing.
    for (const p of after.filter((p) => /^(Again|Good)/.test(p.name)))
      for (const q of after)
        if (q !== p)
          expect(p.left >= q.right || p.right <= q.left || p.top >= q.bottom || p.bottom <= q.top, `${p.name} on ${q.name}`).toBe(true);
  });
}

for (const width of [1180, 1280, 1440, 1024])
  test(`the loop and the trainer show their words whole in every state (${width} px)`, async ({ page }) => {
    await open(page, width);
    /** The chips whose text is wider than its place, by the text's own width: scrollWidth hides a cut of under a pixel. */
    const cut = () =>
      dock(page)
        .locator('.chip .words > span')
        .evaluateAll((els) =>
          els.flatMap((e) => {
            const range = document.createRange();
            range.selectNodeContents(e);
            const chip = e.closest('.chip')!;
            const text = range.getBoundingClientRect().width;
            const room =
              chip.getBoundingClientRect().right - parseFloat(getComputedStyle(chip).paddingRight) - 1 - e.getBoundingClientRect().left;
            // A pixel to spare.
            return text > room - 1 ? [`${e.textContent!.trim()}: ${text} in ${room}`] : [];
          }),
        );
    const wrong: string[] = [];
    const look = async (code: string) => {
      await page.evaluate(`(() => { const a = window.fretline; ${code} })()`);
      await page.waitForTimeout(50);
      wrong.push(...(await cut()));
    };
    const steps = (max: number) =>
      [
        'a.clearLoop();',
        'a.setLoop(2, 5, false);',
        'a.setLoop(2, 5, true);',
        'a.setLoop(18, 21, true);',
        `a.setLoop(${max - 3}, ${max - 1}, true);`,
        ...(width >= 1180 ? [`a.setLoop(0, ${max - 1}, true);`] : []),
      ] as string[];
    for (const step of steps(26)) await look(step);
    for (const n of [4, 12, 100]) {
      await look(`a.setLoop(2, 5, true); a.passCount = ${n}; a.awaitingGrade = true;`);
    }
    await look('a.awaitingGrade = false; a.toggleTrainer();');
    for (const cfg of ["advance: 'afterNGood', n: 10, step: 0.25", "advance: 'everyN', n: 10, step: 0.25", "advance: 'everyPass'"])
      await look(`a.trainerCfg = { ...a.trainerCfg, ${cfg} };`);
    await look('a.trainerCfg = { ...a.trainerCfg, onTarget: "keep" }; a.setSpeed(1);');
    await look('a.setSpeed(1.5);');
    // More than two hundred bars.
    await page.evaluate(async (song) => {
      const s = JSON.parse(song);
      s.meta.title = 'Long';
      s.arrangement = Array.from({ length: 9 }, () => s.arrangement).flat();
      await (window as any).fretline.importFiles([new File([JSON.stringify(s)], 'long.json')]);
    }, HARBOUR_LIGHTS);
    await expect.poll(() => app(page, (a) => a.current?.title === 'Long' && a.timeline?.bars.length)).toBe(234);
    for (const code of ['a.setLoop(210, 213, true);', 'a.setLoop(210, 210, true);', 'a.passCount = 100; a.awaitingGrade = true;'])
      await look(code);
    expect(wrong).toEqual([]);
  });

test('a double-click on an answer doesn’t press the trainer that comes back', async ({ page }) => {
  await open(page);
  await app(page, (a) => a.loopSection(1, true));
  for (const [width, name] of [
    [1440, 'Good'],
    [1440, 'Again'],
    [1024, 'Good'],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await app(page, (a) => ((a.passCount = 4), (a.awaitingGrade = true)));
    // Its grade isn't waited for in the recorder here, so the question goes away by hand between the two presses.
    await app(page, (a) => (a.grade = () => (a.awaitingGrade = false)));
    await dock(page).getByRole('button', { name }).dblclick();
    await expect(dock(page).getByRole('button', { name: /^Trainer/ })).toBeVisible();
    expect(await app(page, (a) => !!a.trainer)).toBe(false);
  }
  await page.waitForTimeout(700);
  await dock(page)
    .getByRole('button', { name: /^Trainer/ })
    .click();
  expect(await app(page, (a) => !!a.trainer)).toBe(true);
});

test('a real pass is asked about once, B and G answer it, and the focus goes on to the trainer', async ({ page }) => {
  await open(page);
  // What the live region says, each time it changes.
  await page.evaluate(() => {
    const said: string[] = ((window as any).said = []);
    const region = document.querySelector('.transport > [aria-live]')!;
    new MutationObserver(() => region.textContent && said.push(region.textContent)).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  await app(page, (a) => (a.setSpeed(2), a.setLoop(0, 0, true), a.seekBar(0)));
  await page.keyboard.press('Space');
  const ask = page.getByRole('group', { name: 'How was pass 1?' });
  await expect(ask).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('b');
  await expect(ask).toHaveCount(0);
  expect(await app(page, (a) => a.lastGrade)).toBe('bad');
  expect(await app(page, () => (window as any).said)).toEqual(['How was pass 1? Again or good?']);
  const two = page.getByRole('group', { name: 'How was pass 2?' });
  await expect(two).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Space');
  await two.getByRole('button', { name: 'Good' }).press('Enter');
  expect(await app(page, (a) => a.lastGrade)).toBe('good');
  await expect(dock(page).getByRole('button', { name: /^Trainer/ })).toBeFocused();
  // Grading off: no question.
  await app(page, (a) => (a.updateSettings((s: any) => (s.practice.grading = false)), (a.passCount = 5), (a.awaitingGrade = true)));
  await expect(page.getByRole('group', { name: /How was/ })).toHaveCount(0);
});

for (const theme of ['dark', 'light'] as const)
  test(`the question and the trainer can be read (${theme})`, async ({ page }) => {
    await open(page);
    await app(page, (a) => (a.loopSection(1, true), a.toggleTrainer()));
    await page.evaluate((t) => (window as any).fretline.updateSettings((s: any) => (s.theme = t)), theme);
    const check = async () => (await new AxeBuilder({ page }).include('.transport').analyze()).violations.map((v) => v.id);
    expect(await check()).toEqual([]);
    await app(page, (a) => ((a.passCount = 4), (a.awaitingGrade = true)));
    await expect(page.getByRole('group', { name: 'How was pass 4?' })).toBeVisible();
    expect(await check()).toEqual([]);
  });

test('the time is written four times a second, not on every frame', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await page.waitForTimeout(500);
  const changes = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let n = 0;
        const watch = new MutationObserver((list) => (n += list.length));
        watch.observe(document.querySelector('.transport .row')!, {
          childList: true,
          characterData: true,
          attributes: true,
          subtree: true,
        });
        setTimeout(() => (watch.disconnect(), resolve(n)), 3000);
      }),
  );
  // Three seconds: the seconds, and a bar or two. On every frame it would be over 150.
  expect(changes).toBeGreaterThan(0);
  expect(changes).toBeLessThanOrEqual(12);
});
