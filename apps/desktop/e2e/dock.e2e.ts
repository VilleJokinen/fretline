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
    'Speed, 100 %, 118 BPM',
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
    expect(await app(page, (a) => a.dockPop)).toBeNull();
  }
  await page.waitForTimeout(700);
  await dock(page)
    .getByRole('button', { name: /^Trainer/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Trainer' })).toBeVisible();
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

test('the loop, the speed and the trainer have pop-ups that say what is so and change it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page);
  const pop = (name: string) => page.getByRole('dialog', { name });
  // Without a loop it offers the part the song is in; the first change loops it.
  await app(page, (a) => a.seekBar(2));
  await dock(page).locator('button.loop').click();
  await expect(pop('Loop').getByRole('spinbutton', { name: 'To bar' })).toHaveValue('6');
  expect(await app(page, (a) => a.loop)).toBeNull();
  await pop('Loop').getByRole('button', { name: 'To bar: one less' }).click();
  await pop('Loop').getByRole('spinbutton', { name: 'From bar' }).fill('4');
  await page.keyboard.press('Enter');
  expect(await app(page, (a) => [a.loop.firstBar, a.loop.lastBar, a.loop.enabled])).toEqual([3, 4, true]);
  await pop('Loop').getByRole('button', { name: 'Whole Verse 1' }).click();
  expect(await app(page, (a) => [a.loop.firstBar, a.loop.lastBar])).toEqual([2, 5]);
  await pop('Loop').getByRole('switch', { name: 'Count in before each pass' }).click();
  expect(await app(page, (a) => a.countsEachPass)).toBe(true);
  // Off gives back what was there: no count-in, or the one before the first pass.
  const counts = () => app(page, (a) => [a.settings.practice.countIn, a.settings.practice.loopCountIn]);
  const each = pop('Loop').getByRole('switch', { name: 'Count in before each pass' });
  await each.click();
  expect(await counts()).toEqual([false, 'everyPass']);
  await app(page, (a) => a.setLoopCountIn('firstPass'));
  await app(page, (a) => a.toggleCountIn());
  await each.click();
  expect(await counts()).toEqual([true, 'everyPass']);
  await each.click();
  expect(await counts()).toEqual([true, 'firstPass']);
  // Another button takes its place; Esc gives the focus back.
  const speed = dock(page).getByRole('button', { name: /^Speed, / });
  await speed.click();
  await expect(pop('Loop')).toHaveCount(0);
  await pop('Speed').getByRole('button', { name: '70 %' }).click();
  await expect(pop('Speed').getByRole('spinbutton', { name: 'Beats a minute' })).toHaveValue('83 BPM');
  const beats = pop('Speed').getByRole('spinbutton', { name: 'Beats a minute' });
  await beats.fill('62');
  await beats.press('Enter');
  // 53 % is the nearest, and the arrows go on from there.
  await expect(beats).toHaveValue('63 BPM');
  await beats.press('ArrowDown');
  await expect(beats).toHaveValue('61 BPM');
  await beats.fill('59');
  await page.keyboard.press('Enter');
  expect(await app(page, (a) => a.speed)).toBeCloseTo(0.5);
  await page.keyboard.press('Escape');
  await expect(pop('Speed')).toHaveCount(0);
  await expect(speed).toBeFocused();

  await dock(page)
    .getByRole('button', { name: /^Trainer/ })
    .press('Enter');
  const on = pop('Trainer').getByRole('switch', { name: 'Trainer' });
  await expect(on).toBeFocused();
  await pop('Trainer').getByRole('spinbutton', { name: 'Go up' }).fill('10');
  await on.click();
  expect(await app(page, (a) => [!!a.trainer, a.trainerCfg.step])).toEqual([true, 0.1]);
  await pop('Trainer').getByRole('switch', { name: 'Ask me how each pass went' }).click();
  await expect(pop('Trainer')).not.toContainText('good pass');
  await pop('Trainer').getByText('More', { exact: true }).click();
  await expect(pop('Trainer').getByRole('combobox', { name: 'After a bad pass' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pop('Trainer')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('menus and pop-ups stay inside a 1024 × 640 window', async ({ page }) => {
  await open(page, 1024);
  await page.setViewportSize({ width: 1024, height: 640 });
  await app(page, (a) => a.loopSection(1, true));
  const inside = async (what: string) => {
    const box = page.locator('[role="menu"], .pop').first();
    await expect(box, what).toBeVisible();
    await expect(box, what).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(box, what).toHaveCount(0);
  };
  for (const name of [
    /^Harbour Lights/,
    /the part you play$/,
    'Choose the track to edit',
    /score view$/,
    /^Verse 1 /,
    /^Speed, /,
    /^Trainer/,
  ]) {
    await page.getByRole('button', { name }).first().click();
    await inside(String(name));
  }
  // Share is a window, and its menu of formats lies over it.
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const share = page.locator('dialog[open]');
  await expect(share).toBeInViewport({ ratio: 1 });
  await share.getByRole('button', { name: 'More formats' }).click();
  await inside('More formats');
  await page.keyboard.press('Escape');
  await expect(share).toHaveCount(0);
  // At the edges of the tab.
  const tab = (await page.locator('#score').boundingBox())!;
  const bars = await page.evaluate(() => {
    const p = (window as any).fretline.player;
    return [2, 6].map((i) => p.barBounds(i).bar as { x: number; y: number; w: number; h: number });
  });
  for (const b of bars) {
    await page.mouse.click(tab.x + b.x + b.w - 6, tab.y + b.y + b.h / 2, { button: 'right' });
    await inside('a bar');
  }
});
