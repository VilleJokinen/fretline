// The one place at the side of the tab (docs/38-design.md#the-window): mix, progress, band. With real keys and the mouse.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBand } from './fake-band.ts';
import { editTrack } from './modes.ts';
import * as songs from './songs.ts';

const HARBOUR_LIGHTS = readFileSync(join(import.meta.dirname, '../scripts/design-shots/harbour-lights.json'), 'utf8');

const app = (page: Page, what: string) => page.evaluate<any>(`(async () => { const a = window.fretline; return (${what}); })()`);
const state = (page: Page) => expect.poll(() => app(page, 'a.panel'));
const panel = (page: Page, name?: string) => page.getByRole('complementary', name ? { name, exact: true } : {});

async function open(page: Page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await songs.start(page);
  await expect.poll(() => app(page, '!!a.score && a.soundFontReady'), { timeout: 20_000 }).toBe(true);
  await page.evaluate((song) => void (window as any).fretline.importFiles([new File([song], 'harbour-lights.json')]), HARBOUR_LIGHTS);
  await expect.poll(() => app(page, "a.current?.title === 'Harbour Lights' && !!a.score && !a.rendering")).toBe(true);
  await app(page, 'void (a.dismissToast(), a.updateSettings((s) => (s.display.practiceHint = false)))');
}
/** In Tracks the mix is behind More in the dock. */
async function moreMix(page: Page) {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Mix' }).click();
}
/** From the search, as Edit's dock has no button for it. */
async function searchMix(page: Page) {
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search' }).fill('mix');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
}
const box = async (page: Page, css: string) => (await page.locator(css).boundingBox())!;

test('one place: a panel makes room beside the tab, another takes its place, and closing gives the room back', async ({ page }) => {
  await open(page);
  const mix = page.getByRole('button', { name: 'Mix', exact: true });
  const progress = page.getByRole('button', { name: 'Progress, practice stats' });
  const wide = await box(page, '#score');
  await mix.click();
  await expect(panel(page, 'Mix')).toBeVisible();
  await expect(mix).toHaveAttribute('aria-expanded', 'true');
  await page.waitForTimeout(250);
  const [tab, side] = [await box(page, '#score'), await box(page, '.side .panel')];
  expect([side.width, Math.round(side.x - tab.x - tab.width), side.y, side.height]).toEqual([344, 10, tab.y, tab.height]);
  await progress.click();
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page, 'Progress')).toBeVisible();
  await page.keyboard.press('x');
  await expect(panel(page, 'Mix')).toBeVisible();
  await page.keyboard.press('x');
  await expect(panel(page)).toHaveCount(0);
  expect((await box(page, '#score')).width).toBe(wide.width);
  // In Edit and Tracks it is narrower. In Focus there is none, and its key does nothing there.
  await mix.click();
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  await expect.poll(async () => (await box(page, '.side .panel')).width).toBe(316);
  await page.getByRole('tab', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Focus, practice mode' }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press('s');
  await page.getByRole('button', { name: 'Leave focus' }).click();
  await expect(panel(page, 'Mix')).toBeVisible();
  // It goes with the song.
  await page.locator('.topbar .songs').click();
  await songs.toSong(page);
  await state(page).toBe(null);
});

test('Esc closes it from the tab when nothing plays; while the song plays it stops the song', async ({ page }) => {
  await open(page);
  await page.keyboard.press('x');
  await page.locator('#score').focus();
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, 'a.playing')).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => app(page, 'a.playing')).toBe(false);
  await state(page).toBe('mix');
  await page.keyboard.press('Escape');
  await state(page).toBe(null);
});

test('the bar at the top of the tab stays there when a panel opens and closes, and the music goes on', async ({ page }) => {
  await open(page, 1440, 700);
  const top = () =>
    app(
      page,
      `(() => { const s = document.querySelector('.scroller');
        for (let bar = 0; ; bar++) { const y = a.player.barBounds(bar)?.system; if (!y) return -1; if (y.y + y.h / 2 >= s.scrollTop) return bar; } })()`,
    ) as Promise<number>;
  await app(page, 'void a.seekBar(12)');
  await page.locator('.scroller').evaluate((s) => (s.scrollTop = 420));
  await page.waitForTimeout(300);
  const before = await top();
  expect(before).toBeGreaterThan(0);
  const drawn = () => app(page, 'a.renderVersion');
  let version = await drawn();
  const settled = async () => {
    await expect.poll(drawn).toBeGreaterThan(version);
    await page.waitForTimeout(300);
    version = await drawn();
  };
  await page.keyboard.press('x');
  await settled();
  const row = await app(
    page,
    `(() => { const at = (b) => a.player.barBounds(b).system.y; return at(${before}) === at(${await top()}); })()`,
  );
  expect(row).toBe(true);
  await page.keyboard.press('x');
  await settled();
  expect(await top()).toBe(before);

  await page.keyboard.press('Space');
  await expect.poll(() => app(page, 'a.clock.now()'), { timeout: 10_000 }).toBeGreaterThan(200);
  for (const key of ['x', 's', 's']) {
    const at = await app(page, '[a.clock.now(), performance.now()]');
    await page.keyboard.press(key);
    await page.waitForTimeout(700);
    const to = await app(page, '[a.clock.now(), performance.now(), a.playing]');
    expect(to[2]).toBe(true);
    // The song went as far as the time did.
    expect(Math.abs(to[0] - at[0] - (to[1] - at[1]))).toBeLessThan(150);
  }
});

for (const [width, height] of [
  [1024, 640],
  [800, 700],
  [600, 800],
] as const)
  test(`${width} x ${height}: the panel lies over the card, and the view control stays in reach beside it`, async ({ page }) => {
    await open(page, width, height);
    const before = await box(page, '#score');
    await page.keyboard.press('x');
    await expect(panel(page, 'Mix')).toBeVisible();
    await page.waitForTimeout(250);
    expect((await box(page, '#score')).width).toBe(before.width);
    const [view, side] = [await box(page, '.stage > .view'), await box(page, '.side .panel')];
    expect(view.x).toBeGreaterThanOrEqual(before.x);
    expect(view.x + view.width).toBeLessThanOrEqual(side.x);
    const zoom = await app(page, 'a.zoom');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    expect(await app(page, 'a.zoom')).toBeGreaterThan(zoom);
    // Every control of the open row can be reached.
    const row = panel(page, 'Mix').locator('.trk.open');
    for (const it of await row.locator('button, input, select').all()) {
      await it.scrollIntoViewIfNeeded();
      await expect(it).toBeInViewport({ ratio: 1 });
      await it.click({ trial: true });
    }
    await page.getByRole('button', { name: 'Focus, practice mode' }).click();
    await expect.poll(() => app(page, 'a.practiceMode')).toBe(true);
  });

test('Mix: your part, mute, solo, volume, sound, pan, reverb and the tab, with the mouse and the keys', async ({ page }) => {
  await open(page);
  await page.keyboard.press('x');
  const mix = panel(page, 'Mix');
  const track = (i: number) => app(page, `JSON.parse(JSON.stringify(a.mixer[${i}]))`);
  // Your part is open; pressing another opens that instead.
  await expect(mix.getByRole('button', { name: 'You play Guitar' })).toHaveAttribute('aria-pressed', 'true');
  await expect(mix.getByRole('button', { name: /^Drums\s*Synth/ })).toBeVisible();
  await mix.getByRole('button', { name: /^Bass/ }).click();
  await expect(mix.getByRole('button', { name: 'You play Guitar' })).toHaveCount(0);
  const mine = mix.getByRole('button', { name: 'You play Bass' });
  await mine.click();
  expect([(await track(1)).mine, (await track(0)).mine]).toEqual([true, true]);
  await mine.click();
  expect((await track(1)).mine).toBe(false);
  await mix.getByRole('button', { name: 'Mute Bass' }).click();
  await mix.getByRole('button', { name: 'Solo Drums' }).click();
  expect([(await track(1)).mute, (await track(2)).solo]).toEqual([true, true]);
  // The keys do the same.
  await page.keyboard.press('Shift+Digit2');
  await page.keyboard.press('3');
  await page.keyboard.press('1');
  await expect.poll(async () => [(await track(0)).solo, (await track(1)).mute, (await track(2)).solo]).toEqual([true, false, false]);
  await page.keyboard.press('1');
  // Volume to 150, and 100 with a double-click.
  const volume = mix.getByRole('slider', { name: 'Bass volume' });
  await volume.focus();
  await page.keyboard.press('End');
  expect((await track(1)).volume).toBe(1.5);
  await expect(volume).toHaveAttribute('aria-valuetext', '150');
  await volume.dblclick();
  expect((await track(1)).volume).toBe(1);
  const pan = mix.getByRole('slider', { name: 'Bass pan' });
  await pan.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
  expect((await track(1)).pan).toBeCloseTo(-0.3);
  await expect(pan).toHaveAttribute('aria-valuetext', '30 % left');
  await pan.dblclick();
  expect((await track(1)).pan).toBe(0);
  const reverb = mix.getByRole('slider', { name: 'Bass reverb' });
  await reverb.focus();
  await page.keyboard.press('Home');
  expect((await track(1)).reverb).toBe(0);
  const sound = mix.getByRole('combobox', { name: 'Bass sound' });
  expect(await sound.locator('optgroup').evaluateAll((all) => all.map((g) => (g as HTMLOptGroupElement).label))).toEqual([
    'Guitar',
    'Bass',
    'Keys & more',
  ]);
  await sound.selectOption('slap_bass');
  await expect.poll(async () => (await track(1)).program).toBe(36);
  await mix.getByRole('switch', { name: 'Show Bass in the tab' }).click();
  await expect.poll(async () => (await track(1)).shown).toBe(true);
  // The song's reverb, and back to the one in Settings.
  const all = mix.getByRole('slider', { name: 'Song reverb' });
  const byDefault = await all.inputValue();
  await all.focus();
  await page.keyboard.press('End');
  expect(await app(page, 'a.songReverb')).toBe(1);
  await mix.getByRole('button', { name: /^Use the default reverb/ }).click();
  expect(await app(page, 'a.songReverb')).toBe(null);
  await expect(all).toHaveValue(byDefault);
  // Kept with the song.
  await page.waitForTimeout(500);
  await songs.reload(page);
  await expect.poll(async () => (await app(page, 'a.mixer.length')) && (await track(1)).reverb).toBe(0);
});

test('1024 x 640: the panel lies on top in every view, and the take and the mix take turns', async ({ page }) => {
  await open(page, 1024, 640);
  // Six points of the panel, down both its sides: nothing else lies there.
  const onTop = () =>
    page.locator('.side .panel').evaluate((e) => {
      const r = e.getBoundingClientRect();
      return [0.1, 0.5, 0.9].every((y) =>
        [0.1, 0.9].every((x) => e.contains(document.elementFromPoint(r.x + x * r.width, r.y + y * r.height))),
      );
    });
  const mix = page.getByRole('button', { name: 'Mix', exact: true });
  for (const view of ['horizontal', 'highway', 'page']) {
    await app(page, `void a.setView('${view}')`);
    await mix.click();
    await expect.poll(onTop).toBe(true);
    await mix.click();
  }
  for (const mode of ['edit', 'tracks']) {
    if (mode === 'edit') await editTrack(page);
    else await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
    await expect.poll(() => app(page, 'a.mode')).toBe(mode);
    const press = () => (mode === 'edit' ? searchMix(page) : moreMix(page));
    await press();
    await expect.poll(onTop).toBe(true);
    await press();
  }
  // It lies on the lanes here, so it isn't there until it is asked for.
  await expect(page.locator('.side')).toHaveCount(0);
  await app(page, "void a.togglePanel('take')");
  await expect(panel(page, 'Next take')).toBeVisible();
  await expect.poll(onTop).toBe(true);
  await moreMix(page);
  await expect(panel(page, 'Next take')).toHaveCount(0);
  await expect.poll(onTop).toBe(true);
});

test('after a slider or a switch the player’s keys work; the ones it uses itself stay its own', async ({ page }) => {
  await open(page);
  await page.keyboard.press('x');
  const volume = panel(page, 'Mix').getByRole('slider', { name: 'Guitar volume' });
  const at = (await volume.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 4, at.y + at.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(volume).toBeFocused();
  await page.keyboard.press('2');
  expect(await app(page, 'a.mixer[1].solo')).toBe(true);
  const [bar, was] = await app(page, '[a.bar, a.mixer[0].volume]');
  for (const key of ['ArrowRight', 'End', 'PageDown']) await page.keyboard.press(key);
  expect(await app(page, 'a.bar')).toBe(bar);
  expect(await app(page, 'a.mixer[0].volume')).not.toBe(was);
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, 'a.playing')).toBe(true);
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, 'a.playing')).toBe(false);
  // Space is a switch's own.
  const shown = panel(page, 'Mix').getByRole('switch', { name: 'Show Guitar in the tab' });
  await app(page, 'void a.updateTrack(1, { shown: true })');
  await shown.focus();
  await page.keyboard.press('Space');
  await expect(shown).not.toBeChecked();
  expect(await app(page, 'a.playing')).toBe(false);
  await page.keyboard.press('2');
  expect(await app(page, 'a.mixer[1].solo')).toBe(false);
  // What is typed in a field is only the field's.
  await page.keyboard.press('s');
  await practised(page, [['verse', 1, 4, 100, 'ggg']]);
  await panel(page).getByRole('button', { name: 'Change the goal' }).click();
  await page.keyboard.type('2');
  expect(await app(page, 'a.mixer[1].solo')).toBe(false);
});

test('the focus stays in reach when a panel closes, changes or loses the control that had it', async ({ page }) => {
  await open(page);
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('.side'));
  await page.keyboard.press('x');
  await panel(page, 'Mix').getByRole('slider', { name: 'Guitar volume' }).focus();
  await page.keyboard.press('s');
  await expect(panel(page, 'Progress')).toBeFocused();
  await page.keyboard.press('s');
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('#score')).toBeFocused();

  // Your part, switched off, stays the open row.
  await page.keyboard.press('x');
  await app(page, 'void a.updateTrack(1, { mine: true })');
  const mine = panel(page, 'Mix').getByRole('button', { name: 'You play Guitar' });
  await mine.click();
  await expect(mine).toHaveAttribute('aria-pressed', 'false');
  await expect(mine).toBeFocused();

  // The goal's field has the focus, and Esc leaves the field.
  await page.keyboard.press('s');
  await practised(page, [['verse', 1, 4, 100, 'ggg']]);
  await panel(page).getByRole('button', { name: 'Change the goal' }).click();
  await expect(panel(page).getByRole('spinbutton', { name: 'Goal' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel(page).getByRole('button', { name: 'Change the goal' })).toBeFocused();

  await songs.open(page, 'Glass Harbor');
  await expect.poll(() => app(page, "a.current?.title === 'Glass Harbor' && !!a.score && !a.rendering")).toBe(true);
  await page.getByRole('button', { name: 'Progress, practice stats' }).click();
  await panel(page).getByRole('button', { name: 'Make it my song' }).focus();
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Progress')).toContainText('Your clean speed grows here.');
  await expect.poll(inside).toBe(true);
});

test('Esc closes the panel in Edit and Tracks too, after what is selected and never while the song plays', async ({ page }) => {
  await open(page);
  await editTrack(page);
  await expect.poll(() => app(page, 'a.editing')).toBe(true);
  await searchMix(page);
  await expect(panel(page, 'Mix')).toBeVisible();
  await page.locator('#score').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => app(page, '!!a.editSelection')).toBe(true);
  await page.keyboard.press('Escape');
  expect(await app(page, '[!!a.editSelection, a.panel]')).toEqual([false, 'mix']);
  await page.keyboard.press('Escape');
  expect(await app(page, '[a.panel, a.mode]')).toEqual([null, 'edit']);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  await moreMix(page);
  await page.locator('#score').focus();
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, 'a.playing')).toBe(true);
  await page.keyboard.press('Escape');
  expect(await app(page, '[a.panel, a.playing]')).toEqual(['mix', true]);
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, 'a.playing')).toBe(false);
  await page.keyboard.press('Escape');
  expect(await app(page, '[a.panel, a.mode]')).toEqual([null, 'tracks']);
});

const HOUR = 3_600_000;
/** Passes over bars of a part: `grades` as "ggbg". */
async function practised(page: Page, passes: [section: string, first: number, last: number, bpm: number, grades: string][]) {
  await page.evaluate(
    ({ passes, at }) => {
      const a = (window as any).fretline;
      let t = at;
      const line = (e: object) => `${JSON.stringify({ t: new Date((t += 1000)).toISOString(), ...e })}\n`;
      let log = line({ e: 'session_start' });
      for (const [section, fromBar, toBar, bpm, grades] of passes)
        for (const g of grades) log += line({ e: 'pass', range: { section, fromBar, toBar }, bpm, grade: g === 'g' ? 'good' : 'bad' });
      localStorage.setItem(`fretline.stats.${a.current.id}`, log + line({ e: 'session_end', playedMs: 200 * 60_000 }));
      a.statsVersion++;
    },
    { passes, at: Date.now() - HOUR / 60 },
  );
}

test('Progress: how fast, the goal, each part, what to do next, and its button does it', async ({ page }) => {
  await open(page);
  await page.keyboard.press('s');
  const progress = panel(page, 'Progress');
  await expect(progress).toContainText('Loop a part and answer Again or Good after each pass. Your clean speed grows here.');
  await practised(page, [
    ['verse', 1, 4, 100, 'ggg'],
    ['solo', 1, 2, 60, 'bbgbgb'],
    ['solo', 1, 4, 53, 'ggg'],
  ]);
  await expect(progress).toContainText('53of 118 BPM, clean in what you have practised');
  await expect(progress).toContainText('3 h 20');
  // Each part: what its row says at once, and what it opens to.
  const solo = progress.getByRole('button', { name: /^Solo/ });
  await expect(solo).toContainText('53 BPM');
  await expect(progress.getByRole('button', { name: /^Bridge/ })).toContainText('–');
  await solo.hover();
  await expect(page.locator('.tip')).toHaveText('9 passes, 56 % good');
  await solo.click();
  await expect(progress).toContainText('9 passes, 56 % good. Tried at 60 BPM.');
  await expect(progress).toContainText('Weak bars: 19–20 (67 % again)');
  // The goal: your own, and back.
  await expect(progress).toContainText('Goal: full speed');
  await progress.getByRole('button', { name: 'Change the goal' }).click();
  const field = progress.getByRole('spinbutton', { name: 'Goal' });
  await field.fill('90');
  await field.press('Enter');
  await progress.getByRole('button', { name: 'Done' }).click();
  await expect(progress).toContainText('Goal: 90 BPM');
  await expect(progress).toContainText('of 90 BPM');
  await progress.getByRole('button', { name: 'Change the goal' }).click();
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await state(page).toBe('progress');
  await progress.getByRole('button', { name: 'Change the goal' }).click();
  await progress.getByRole('button', { name: 'Full speed' }).click();
  await expect(progress).toContainText('Goal: full speed');
  // The advice.
  const next = progress.getByRole('region', { name: 'What to practise next' });
  await expect(next).toContainText('Next: the solo, bars 19–20');
  await expect(next).toContainText('4 of your last 6 passes stumbled here. Start at 53 BPM and let the trainer raise it.');
  await next.getByRole('button', { name: 'Loop bars 19–20' }).click();
  expect(await app(page, '[a.loop.firstBar, a.loop.lastBar, a.loop.enabled, Math.round(a.speed * 118), !!a.trainer]')).toEqual([
    18,
    19,
    true,
    53,
    true,
  ]);
  await expect(progress).toContainText('The trainer is at 45 % of 100 %.');
  await app(page, 'void (a.passCount = 4)');
  await expect(progress).toContainText('4 passes this session.');
});

test('Progress reads the practice log once for each change, and a goal being typed is never another song’s', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const a = (window as any).fretline;
    const load = a.loadStats.bind(a);
    a.loadStats = () => (((window as any).reads = ((window as any).reads ?? 0) + 1), load());
  });
  const reads = () => page.evaluate(() => (window as any).reads ?? 0);
  // What reads them besides the panel (the map) is done first.
  await practised(page, [['verse', 1, 4, 100, 'ggg']]);
  await page.waitForTimeout(800);
  const before = await reads();
  await page.keyboard.press('s');
  await expect(panel(page, 'Progress')).toContainText('of 118 BPM');
  await page.waitForTimeout(1500);
  expect((await reads()) - before).toBe(1);

  await panel(page).getByRole('button', { name: 'Change the goal' }).click();
  await page.keyboard.type('77');
  await app(page, "void a.open(a.entries.find((e) => e.title === 'Glass Harbor'))");
  await expect.poll(() => app(page, "a.current?.title === 'Glass Harbor' && !!a.score && !a.rendering")).toBe(true);
  expect(await app(page, 'a.goalBpm')).toBe(null);
  await app(page, 'void a.copyExampleToKeep()');
  await expect.poll(() => app(page, "a.current?.title === 'Glass Harbor (copy)' && !!a.score")).toBe(true);
  // From a song of your own to another one.
  await panel(page).getByRole('button', { name: 'Change the goal' }).click();
  await page.keyboard.type('77');
  await app(page, "void a.open(a.entries.find((e) => e.title === 'Harbour Lights'))");
  await expect.poll(() => app(page, "a.current?.title === 'Harbour Lights' && !!a.score && !a.rendering")).toBe(true);
  await expect(panel(page).getByRole('spinbutton', { name: 'Goal' })).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await app(page, 'a.goalBpm')).toBe(null);
});

test('Progress of a demo: one button makes it your song', async ({ page }) => {
  await songs.start(page);
  await songs.open(page, 'Glass Harbor');
  await expect.poll(() => app(page, '!!a.score && !a.rendering')).toBe(true);
  await page.getByRole('button', { name: 'Progress, practice stats' }).click();
  await panel(page).getByRole('button', { name: 'Make it my song' }).click();
  await expect.poll(() => app(page, '`${a.current?.source} ${a.current?.title} ${a.editing}`')).toBe('imported Glass Harbor (copy) false');
  await expect(panel(page, 'Progress')).toContainText('Your clean speed grows here.');
});

/** A band's song as if its server answered: who is in it, where they are, and two notes. */
async function inBand(page: Page) {
  const song = JSON.parse(HARBOUR_LIGHTS);
  song.meta.title = 'Minimal';
  // A shared song's bars have ids: notes and carets are kept by them.
  let id = 0;
  for (const s of song.sections) for (const b of s.bars) b.id = `b${id++}`;
  await fakeBand(page, 'editor', JSON.stringify(song));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).fretline?.entries.some((e: any) => e.title === 'Low Ceiling'));
  await app(page, "void a.open(a.entries.find((e) => e.title === 'Low Ceiling')).then(() => a.showSong())");
  await expect.poll(() => app(page, "a.current?.title === 'Low Ceiling' && !!a.score && !!a.songData && !!a.shared.conn")).toBe(true);
  await app(
    page,
    `void (() => {
      const sh = a.shared;
      sh.conn.close();
      const m = (id, name, color, role = 'editor') => ({ id, name, color, role });
      sh.members = [m('mika', 'Mika', '#e07bb5', 'owner'), m('joni', 'Joni', '#5cb85c'), m('me', 'Robin', '#4c9be8')];
      sh.online = ['mika', 'me'];
      const bar = (i) => a.songData.sections[0].bars[i].id;
      sh.carets = { mika: { barId: bar(1), trackId: a.songData.tracks[0].id, unit: 0, string: 1 } };
      const now = Date.now();
      // Joni's is from noon yesterday, whatever the time is now.
      sh.notes = [
        { id: 'n2', bar: bar(1), text: 'Let it ring', by: 'mika', at: now - 3 * 3600e3 },
        { id: 'n1', bar: bar(0), text: 'Softer here', by: 'me', at: now - 60e3 },
        { id: 'n0', bar: bar(0), text: 'Tune down', by: 'joni', at: new Date().setHours(-12, 0, 0, 0), resolved: { by: 'me', at: now - 7200e3 } },
      ];
      sh.takes = [];
      sh.loadActivity = async () => {};
      sh.sessions = [{ user: 'mika', from: 1, to: 6, start: now - 7300e3, end: now - 7200e3, batches: 5, name: 'Mika', color: '#e07bb5' }];
      sh.conn.note = (n) => { window.sent = [...(window.sent ?? []), n]; return true; };
      sh.conn.deleteNote = (id) => { window.sent = [...(window.sent ?? []), { gone: id }]; return true; };
      sh.state = 'online';
      a.dismissToast();
    })()`,
  );
}

for (const theme of ['dark', 'light'] as const)
  test(`${theme}: the band: who is where, the notes in the order of the song, and what changed`, async ({ page }) => {
    await inBand(page);
    await app(page, `void a.setTheme('${theme}')`);
    const button = page.getByRole('button', { name: 'Band: Mika is here, 2 notes open' });
    // The number of open notes is there to see too.
    await expect(button).toContainText('2');
    await button.click();
    const band = panel(page, 'Mika’s band');
    await expect(band.getByRole('list', { name: 'Who is here' }).getByRole('listitem')).toHaveText([
      /Robin|You/,
      /Mika\s*Editing .*bar 2/,
      /Joni\s*Yesterday/,
    ]);
    const notes = band.getByRole('list', { name: 'Open notes' }).getByRole('listitem');
    await expect(notes).toHaveText([/You.*bar 1.*Softer here/s, /Mika.*bar 2.*Let it ring/s]);
    // Edit only on your own, delete too when the band isn't yours.
    await expect(notes.nth(0).getByRole('button')).toHaveText(['Done', 'Go there', 'Edit', 'Delete']);
    await expect(notes.nth(1).getByRole('button')).toHaveText(['Done', 'Go there']);
    await expect(band.getByRole('list', { name: 'Changes' })).toContainText('Mika made 5 changes, 2 hours ago');
    const { violations } = await new AxeBuilder({ page }).include('.side').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

    await notes.nth(1).getByRole('button', { name: 'Go there' }).click();
    await expect.poll(() => app(page, 'a.timeline.bars[a.bar].masterBarIndex')).toBe(1);
    await notes.nth(1).getByRole('button', { name: 'Done' }).click();
    await notes.nth(0).getByRole('button', { name: 'Edit' }).click();
    await band.getByRole('textbox', { name: 'Note text' }).fill('Much softer');
    await band.getByRole('button', { name: 'Save' }).click();
    await notes
      .nth(0)
      .getByRole('button', { name: /^Delete/ })
      .click();
    await band.getByRole('button', { name: '1 done' }).click();
    const done = band.getByRole('list', { name: 'Done notes' });
    await expect(done).toContainText('Done: You');
    await done.getByRole('button', { name: 'Reopen' }).click();
    // A new one, on the bar you are at.
    await band.getByRole('button', { name: 'Add at bar 2' }).click();
    await page.keyboard.type('New one');
    await band.getByRole('combobox', { name: 'Track' }).selectOption({ label: 'Bass' });
    await band.getByRole('button', { name: 'Add note' }).click();
    const sent = (await page.evaluate(() => (window as any).sent)) as object[];
    expect(sent).toMatchObject([
      { id: 'n2', resolved: true },
      { id: 'n1', text: 'Much softer' },
      { gone: 'n1' },
      { id: 'n0', resolved: false },
      { text: 'New one', bar: 'b1', track: 'bass' },
    ]);
  });

test('the band: a note on the bar whose marker was pressed, a draft that waits, your initial, and news in Focus', async ({ page }) => {
  await inBand(page);
  await page.getByRole('button', { name: /^Note from Mika/ }).click();
  const band = panel(page, 'Mika’s band');
  // You are at bar 1.
  await band.getByRole('button', { name: 'Add at bar 2' }).click();
  await expect(band.getByRole('spinbutton', { name: 'Bar' })).toHaveValue('2');
  await page.keyboard.type('Half a no');
  // The same letter for you among the people and on your note.
  const initial = (list: string) =>
    band.getByRole('list', { name: list }).getByRole('listitem').filter({ hasText: 'You' }).locator('.avatar');
  await expect(initial('Who is here')).toHaveText('R');
  await expect(initial('Open notes')).toHaveText('R');
  await band.getByRole('list', { name: 'Open notes' }).getByRole('button', { name: 'Edit' }).click();
  await expect(band.getByRole('textbox', { name: 'Note text' })).toBeFocused();
  await page.keyboard.type(' and slower');
  // Mix and back: both are as they were.
  await page.getByRole('button', { name: 'Mix', exact: true }).click();
  await page.getByRole('button', { name: /^Band:/ }).click();
  await expect(band.getByRole('textbox', { name: 'New note' })).toHaveValue('Half a no');
  await expect(band.getByRole('spinbutton', { name: 'Bar' })).toHaveValue('2');
  await expect(band.getByRole('textbox', { name: 'Note text' })).toHaveValue(/and slower/);
  // Another bar: the button follows.
  await app(page, 'void a.seekBar(4)');
  await expect(band.getByRole('button', { name: 'Add at bar 5' })).toBeVisible();
  // While the panel is there it shows a new note itself. In Focus there is a message.
  const news = (id: string) =>
    app(
      page,
      `void a.shared.announceNotes(a.shared.notes, [...a.shared.notes, { id: '${id}', bar: 'b2', text: 'Listen ${id}', by: 'mika', at: Date.now() }])`,
    );
  await news('one');
  await expect(page.getByText(/Listen one/)).toHaveCount(0);
  await app(page, 'void a.togglePracticeMode()');
  await news('two');
  await expect(page.getByText(/Mika left a note on bar 3: “Listen two”/)).toBeVisible();
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(band).toBeVisible();
  await expect(band.getByRole('button', { name: 'Add at bar 3' })).toBeVisible();
});

test('the band without a connection and in a room that is read-only, and someone who joins and leaves', async ({ page }) => {
  await inBand(page);
  await page.getByRole('button', { name: /^Band:/ }).click();
  const band = panel(page, 'Mika’s band');
  await app(page, "void (a.shared.state = 'offline')");
  await expect(band).toContainText('No connection.');
  for (const name of ['Add at bar 1', 'Edit']) await expect(band.getByRole('button', { name, exact: true })).toBeDisabled();
  await expect(band.getByRole('button', { name: 'Done', exact: true }).first()).toBeDisabled();
  await app(
    page,
    "void ((a.shared.state = 'online'), (a.shared.readOnly = a.shared.conn.readOnly = true), (a.shared.conn.canEdit = false))",
  );
  await expect(band).toContainText('read-only until its owner renews Bands');
  const avatars = page.getByRole('button', { name: /^Band:/ }).locator('.avatar');
  await expect(avatars).toHaveCount(2);
  await app(page, "void (a.shared.online = ['mika', 'joni', 'me'])");
  await expect(avatars).toHaveCount(3);
  await expect(band.getByRole('listitem').filter({ hasText: /^J\s*Joni/ })).toContainText('Here now');
  await app(page, "void ((a.shared.online = ['me']), (a.shared.carets = {}))");
  await expect(avatars).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Band: Only you here, 2 notes open' })).toBeVisible();
});

test('a phone: Mix, Progress and the band are sheets, and Back or a tap above closes them', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  await inBand(page);
  const more = page.getByRole('button', { name: 'More', exact: true });
  await more.click();
  await page.getByRole('button', { name: 'Mix', exact: true }).click();
  const mix = panel(page, 'Mix');
  await expect(mix).toBeInViewport();
  await page.waitForTimeout(250);
  const at = (await page.locator('.panel-sheet').boundingBox())!;
  expect([at.x, at.width, Math.round(at.y + at.height)]).toEqual([0, 390, 844]);
  // A press above it closes it.
  await page.touchscreen.tap(195, 30);
  await state(page).toBe(null);
  await more.click();
  await page.getByRole('button', { name: 'Progress, practice stats' }).click();
  await expect(panel(page, 'Progress')).toBeVisible();
  await page.waitForTimeout(300);
  await page.goBack();
  await state(page).toBe(null);
  await more.click();
  await page.getByRole('button', { name: /^Notes from the band/ }).click();
  const band = panel(page, 'Mika’s band');
  await band.getByRole('button', { name: 'Go there' }).last().click();
  // To the tab, which the panel lay over.
  await state(page).toBe(null);
  await page.context().close();
});
