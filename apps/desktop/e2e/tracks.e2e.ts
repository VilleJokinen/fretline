// Tracks (docs/design/09-tracks-and-recording.md): the ruler of the song's parts, which works like the map above the dock,
// the toolbar, and the lanes and their heads. Recording is in recording.e2e.ts, imported audio in backing.e2e.ts.
import { expect, test, type Page } from '@playwright/test';
import * as songs from './songs.ts';

const app = <T = any>(page: Page, code: string): Promise<T> => page.evaluate(`((a) => ${code})(window.fretline)`) as Promise<T>;
const loop = (page: Page) => app(page, 'a.loop && [a.loop.firstBar, a.loop.lastBar, a.loop.enabled]');

const PARTS = `\\title "Parts" \\tempo 120 \\track "Lead" \\staff {tabs} \\tuning (E4 B3 G3 D3 A2 E2) \\ro
  \\section "Intro" 1.3*4 | 1.3*4 | \\section "Verse" 2.3*4 | 2.3*4 | 2.3*4 | 2.3*4 | \\section "Chorus" 3.3*4 | 3.3*4
  \\track "Low" \\staff {tabs} \\tuning (G2 D2 A1 E1) 1.3*4 | 1.3*4 | 2.3*4 | 2.3*4 | 2.3*4 | 2.3*4 | 3.3*4 | 3.3*4`;

async function open(page: Page, tex = PARTS) {
  await songs.start(page);
  await songs.importFile(page, { name: 'parts.atex', mimeType: 'text/plain', buffer: Buffer.from(tex) });
  await expect.poll(() => app(page, 'a.score?.title'), { timeout: 15_000 }).toBe(/"(.*?)"/.exec(tex)![1]);
  await app(page, "a.setMode('tracks')");
  await expect(view(page)).toBeVisible();
  await expect(tools(page)).toBeVisible();
  await expect.poll(() => app(page, 'a.tracks.totalMs')).toBeGreaterThan(0);
}
const view = (page: Page) => page.getByRole('region', { name: 'Backing tracks' });
const tools = (page: Page) => page.getByRole('toolbar', { name: 'Tracks' });
const part = (page: Page, name: string) => page.locator('.ruler').getByRole('button', { name });
/** The middle of a part, or `share` of the way through it. */
async function at(page: Page, name: string, share = 0.5): Promise<[number, number]> {
  const box = (await part(page, name).boundingBox())!;
  return [box.x + box.width * share, box.y + box.height / 2];
}

test('the ruler: a click picks a part for the loop, a drag picks bars, and there is no second map', async ({ page }) => {
  await open(page);
  await expect(page.locator('.sections')).toHaveCount(0);
  await expect(page.locator('.ruler .number')).toHaveText(['1', '2', '3', '4', '5', '6', '7', '8']);
  await part(page, 'Pick Verse, bars 3–6').click();
  expect(await loop(page)).toEqual([2, 5, false]);
  // Picked is dashed; looped has a line around it, and the part in full colour.
  await expect(page.locator('.ruler .picked')).toHaveClass(/off/);
  await app(page, 'a.toggleLoop()');
  await expect(page.locator('.ruler .picked')).not.toHaveClass(/off/);
  await expect(part(page, 'Loop Verse')).toHaveClass(/full/);
  await expect(part(page, 'Loop Chorus')).not.toHaveClass(/full/);

  // From the fourth bar into the seventh. The loop stays on, and the drag's end is not a click.
  await page.mouse.move(...(await at(page, 'Loop Verse', 0.3)));
  await page.mouse.down();
  await page.mouse.move(...(await at(page, 'Loop Chorus', 0.2)), { steps: 5 });
  await page.mouse.up();
  expect(await loop(page)).toEqual([3, 6, true]);
});

test('the ruler: a click on the bar numbers moves the playhead, a right click has the bar’s menu', async ({ page }) => {
  await open(page);
  const [x, y] = await at(page, 'Pick Chorus', 0.25);
  await page.mouse.click(x, y + 25);
  await expect.poll(() => app(page, 'a.bar')).toBe(6);
  expect(await loop(page)).toBeNull();
  // The line follows with the next frame.
  const off = async () => {
    const line = (await page.locator('.bt .playhead').boundingBox())!;
    return Math.abs(line.x + line.width / 2 - x);
  };
  await expect.poll(off).toBeLessThan(4);

  const verse = await at(page, 'Pick Verse', 0.3);
  await page.mouse.click(...verse, { button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: 'Loop this bar' }).click();
  expect(await loop(page)).toEqual([3, 3, true]);
});

test('the ruler with the keyboard: zoomed in, a part comes into view with the focus, and the lanes go with it', async ({ page }) => {
  await open(page);
  await app(page, 'a.tracks.setZoom(0.8)');
  await part(page, 'Pick Intro').focus();
  await expect.poll(() => app(page, 'Math.round(a.tracks.x(0))')).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(part(page, 'Pick Chorus')).toBeFocused();
  await expect(part(page, 'Pick Chorus').locator('.name')).toBeInViewport();
  // The ruler is moved, never scrolled by itself: it shows the same place as the lanes.
  expect(await page.locator('.ruler .clipped').evaluate((e) => e.scrollLeft)).toBe(0);
  const [start, left] = await app<[number, number]>(
    page,
    '[a.tracks.x(a.timeline.bars[6].startMs), a.tracks.scroller.getBoundingClientRect().left]',
  );
  expect(Math.abs((await part(page, 'Pick Chorus').boundingBox())!.x - left - start)).toBeLessThan(2);
  await page.keyboard.press('Enter');
  expect(await loop(page)).toEqual([6, 7, false]);
  // Fit song shows all of it again.
  await tools(page).getByRole('button', { name: 'Fit song' }).click();
  for (const name of ['Intro', 'Chorus']) await expect(part(page, `Pick ${name}`)).toBeInViewport({ ratio: 0.99 });
});

test('a song without parts has one grey block with a number every four bars', async ({ page }) => {
  await open(page, `\\title "Plain" \\tempo 120 \\track "Lead" \\staff {tabs} \\ro ${Array(40).fill('1.3*4').join(' | ')}`);
  await expect(page.locator('.ruler .part')).toHaveCount(1);
  await expect(part(page, 'Pick the whole song, bars 1–40')).toHaveText('');
  await expect(page.locator('.ruler .number')).toHaveText(['1', '5', '9', '13', '17', '21', '25', '29', '33', '37']);
  await expect(page.locator('.washes span')).toHaveCount(0);
});

test('a lane’s head: mute, solo and volume in sight, pan, sound and tuning behind ⋯', async ({ page }) => {
  await open(page);
  await view(page).getByRole('button', { name: 'Mute Lead', exact: true }).click();
  await view(page).getByRole('button', { name: 'Solo Low', exact: true }).click();
  expect(await app(page, 'a.mixer.map((t) => [t.mute, t.solo])')).toEqual([
    [true, false],
    [false, true],
  ]);
  const more = view(page).getByRole('button', { name: 'More for Low' });
  await more.focus();
  await page.keyboard.press('Enter');
  const pop = page.getByRole('dialog', { name: 'Low' });
  await expect(pop.getByRole('button', { name: 'Tracks and tuning' })).toBeVisible();
  await pop.getByRole('combobox', { name: 'Low sound' }).selectOption({ label: 'Synth bass' });
  // An arrow key here is the slider's, not the lanes'.
  await pop.getByRole('slider', { name: 'Low pan' }).press('ArrowLeft');
  expect(await app(page, 'a.mixer[1].pan')).toBeCloseTo(-0.05);
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(more).toBeFocused();
  // The ring says which track the next take goes on.
  await expect(view(page).getByRole('button', { name: 'Arm Lead for recording' })).toHaveAttribute('aria-pressed', 'true');
});

test('snap is a menu, and zoom has its buttons and slider', async ({ page }) => {
  await open(page);
  await tools(page).getByRole('button', { name: 'Snap: beat' }).click();
  await page.getByRole('menuitemcheckbox', { name: '10 ms' }).click();
  await expect(tools(page).getByRole('button', { name: 'Snap: 10 ms' })).toBeVisible();
  const zoom = () => app<number>(page, 'a.tracks.pxPerMs');
  const before = await zoom();
  await tools(page).getByRole('button', { name: 'Zoom in' }).click();
  expect(await zoom()).toBeGreaterThan(before);
  await tools(page).getByRole('button', { name: 'Zoom out' }).click();
  expect(await zoom()).toBeCloseTo(before, 6);
});

test('the toolbar stays in its row at 1024 and at 800 px', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await open(page);
  for (const width of [1024, 800]) {
    await page.setViewportSize({ width, height: 640 });
    const bar = await tools(page).evaluate((e) => ({ wide: e.scrollWidth - e.clientWidth, high: e.clientHeight }));
    expect(bar.high).toBe(66);
    if (width === 1024) expect(bar.wide).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

// ── The side panel ──────────────────────────────────────────────────────

const panel = (page: Page, name?: string) => page.getByRole('complementary', name ? { name, exact: true } : {});
const block = (page: Page, name: string) => view(page).getByRole('button', { name: new RegExp(`^${name},`) });
/** Two takes of the first track, one second each; the second one plays. */
async function takes(page: Page) {
  await expect.poll(() => app(page, 'a.rec.songId === a.current.id')).toBe(true);
  await page.evaluate(async () => {
    const { rec } = (window as any).fretline;
    for (const name of ['Take 1', 'Take 2'])
      await rec.addTakeFrom(
        0,
        Float32Array.from({ length: 48000 }, (_, i) => Math.sin(i / 20) / 3),
        0,
        name,
      );
  });
  await expect(block(page, 'Take 2')).toBeVisible();
}
const offsets = (page: Page) => app<number[]>(page, 'a.rec.takesOf(0).map((t) => t.offsetMs)');

test('the panel: open beside the lanes with the take that plays, closed as it was left, and back to what was open before', async ({
  page,
}) => {
  await open(page);
  // Nothing recorded yet: where the next take goes, and the input.
  await expect(panel(page, 'Next take')).toContainText('It goes on Lead.');
  await expect(panel(page, 'Next take').getByRole('region', { name: 'Input' })).toBeVisible();
  await takes(page);
  await app(page, "a.setMode('play')");
  await expect(panel(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Mix', exact: true }).click();
  await app(page, "a.setMode('tracks')");
  await expect(panel(page, 'Take 2')).toBeVisible();
  await expect(panel(page)).toHaveCount(1);
  // They take turns: the mix is there instead, and a click on a take brings the take back.
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Mix' }).click();
  await expect(panel(page, 'Take 2')).toHaveCount(0);
  await block(page, 'Take 1').click();
  await expect(panel(page, 'Take 1')).toBeVisible();
  await expect(panel(page, 'Mix')).toHaveCount(0);
  // Edit has its own, and Play has the mix again.
  await app(page, "a.setMode('play')");
  await expect(panel(page, 'Mix')).toBeVisible();
  await page.getByRole('button', { name: 'Mix', exact: true }).click();

  await app(page, "a.setMode('tracks')");
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect(panel(page)).toHaveCount(0);
  await app(page, "[a.setMode('play'), a.setMode('tracks')]");
  await expect(view(page)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  expect(await app(page, 'a.settings.display.tracksPanel')).toBe(false);
  await block(page, 'Take 1').click();
  await expect(panel(page, 'Take 1')).toBeVisible();
  // Esc closes it and stays in Tracks.
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(view(page)).toBeVisible();
});

test('the panel: play a take or the synth, its timing by button and by typing, and Undo from anywhere', async ({ page }) => {
  await open(page);
  await takes(page);
  await block(page, 'Take 1').click();
  const play = panel(page).getByRole('switch', { name: 'Play this take' });
  await expect(play).not.toBeChecked();
  await play.check();
  await expect.poll(() => app(page, 'a.rec.activeOf(0).name')).toBe('Take 1');
  await play.uncheck();
  await expect.poll(() => app(page, 'a.rec.activeOf(0)')).toBeNull();

  await panel(page)
    .getByRole('button', { name: 'Later' })
    .click({ modifiers: ['Shift'] });
  await panel(page).getByRole('button', { name: 'Earlier' }).click();
  expect((await offsets(page))[0]).toBe(4);
  const timing = panel(page).getByRole('spinbutton', { name: 'Timing in ms' });
  await expect(timing).toHaveValue('4 ms');
  await timing.fill('-12,5');
  await timing.press('Enter');
  expect((await offsets(page))[0]).toBe(-12.5);
  await expect(timing).toHaveValue('−12.5 ms');
  // Enter gives the keys back to the player; Undo works from there too.
  await expect(page.locator('#score')).toBeFocused();
  await page.waitForTimeout(1600);
  await timing.focus();
  await page.keyboard.press('ArrowUp');
  expect((await offsets(page))[0]).toBe(-11.5);
  // Esc leaves it as it was, and what makes no sense too.
  await timing.fill('99');
  await timing.press('Escape');
  await expect(panel(page)).toBeVisible();
  await timing.fill('soon');
  await timing.press('Enter');
  expect((await offsets(page))[0]).toBe(-11.5);
  await page.keyboard.press('Control+z');
  expect((await offsets(page))[0]).toBe(-12.5);
  await panel(page).getByRole('button', { name: 'Use this timing for new takes' }).click();
  expect(await app(page, 'a.rec.defaultOffset')).toBe(-12.5);
});

test('what is typed for a take is written to that take, also when another one is chosen meanwhile', async ({ page }) => {
  await open(page);
  await takes(page);
  await block(page, 'Take 1').click();
  await panel(page).getByRole('spinbutton', { name: 'Timing in ms' }).fill('30');
  await block(page, 'Take 2').click();
  await expect(panel(page, 'Take 2')).toBeVisible();
  expect(await offsets(page)).toEqual([30, 0]);
  // Also when it was not the user who chose the other one.
  await panel(page).getByRole('spinbutton', { name: 'Timing in ms' }).fill('7');
  await app(page, 'a.tracks.selectTake(0, a.rec.takesOf(0)[0].id)');
  await expect(panel(page, 'Take 1')).toBeVisible();
  expect(await offsets(page)).toEqual([30, 7]);

  await panel(page).getByRole('button', { name: 'Rename take' }).click();
  await expect(page.getByLabel('Take name')).toBeFocused();
  await page.keyboard.type('First');
  await block(page, 'Take 2').click();
  await expect(block(page, 'First')).toBeVisible();
  await expect(panel(page, 'Take 2')).toBeVisible();
  await expect(page.getByLabel('Take name')).toHaveCount(0);
});

test('a deleted take leaves the panel, and Undo puts it back in it', async ({ page }) => {
  await open(page);
  await takes(page);
  await block(page, 'Take 2').click();
  await panel(page).getByRole('button', { name: 'Delete take' }).focus();
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Next take')).toBeVisible();
  // The button is gone, and the keyboard is still in the panel.
  await expect(panel(page)).toBeFocused();
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(panel(page, 'Take 2')).toBeVisible();
});

test('the recording window: each button opens its part, it changes its content, and the focus goes back', async ({ page }) => {
  await open(page);
  const input = page.getByRole('region', { name: 'Input', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Recording', exact: true });
  const part = (name: string) => dialog.getByRole('group', { name: 'Part' }).getByRole('button', { name });
  // Without an input there is nothing to tune or to test.
  await expect(input.getByRole('button', { name: 'Tune' })).toBeDisabled();
  await expect(input.getByRole('button', { name: 'Test timing' })).toBeDisabled();
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      return audio.createMediaStreamDestination().stream;
    };
  });
  await app(page, 'a.rec.setOpen(false).then(() => a.rec.setOpen(true))');
  await expect(input.getByRole('button', { name: 'Tune' })).toBeEnabled();
  for (const [way, name] of [
    ['Change', 'Input'],
    ['Tune', 'Tuner'],
    ['Test timing', 'Timing'],
  ] as const) {
    await input.getByRole('button', { name: way }).click();
    await expect(part(name)).toHaveAttribute('aria-pressed', 'true');
    await expect(part(name)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(input.getByRole('button', { name: way })).toBeFocused();
    await expect(panel(page)).toBeVisible();
  }
  await tools(page).getByRole('button', { name: 'Export mix' }).click();
  await expect(dialog.getByRole('heading', { name: /^Export (WAV|FLAC)$/ })).toBeVisible();
  await part('Input').click();
  await expect(dialog.getByRole('combobox', { name: 'Channel' })).toBeVisible();
  // The track the next take goes on is the one with the ring.
  await dialog.getByRole('combobox', { name: 'Track' }).selectOption({ label: 'Low' });
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(panel(page, 'Next take')).toContainText('It goes on Low.');
  await expect(view(page).getByRole('button', { name: 'Arm Low for recording' })).toHaveAttribute('aria-pressed', 'true');
  // It belongs to Tracks: gone with it, and not back with it.
  await app(page, "a.openRecording('input')");
  await expect(dialog).toBeVisible();
  await app(page, "a.setMode('play')");
  await expect(dialog).toBeHidden();
  await app(page, "a.setMode('tracks')");
  await expect(panel(page)).toBeVisible();
  await expect(dialog).toBeHidden();
});

test('an import that takes a while says how far it is, and when it fails the keyboard is on what can be done', async ({ page }) => {
  await open(page);
  await page.evaluate(() => ((window as any).fretline.backing.importing = { name: 'long.wav', step: 'decode', progress: 0.42 }));
  const running = page.getByRole('dialog', { name: 'Adding “long.wav”' });
  await expect(running.getByRole('status')).toContainText('42 %');
  await expect(running.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.evaluate(() => {
    const { backing } = (window as any).fretline;
    backing.importing = { ...backing.importing, error: { title: 'Damaged', body: 'Stops early.', canKeepPartial: true, keepMs: 161000 } };
  });
  const failed = page.getByRole('alertdialog', { name: 'Damaged' });
  await expect(failed.getByRole('button', { name: 'Keep the first 2:41' })).toBeVisible();
  await expect(failed.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(failed).toBeHidden();
  expect(await app(page, 'a.backing.importing')).toBeNull();
});

test('the search finds what recording needs, also by its old names', async ({ page }) => {
  await open(page);
  await app(page, "a.setMode('play')");
  const dialog = page.getByRole('dialog', { name: 'Recording', exact: true });
  for (const [words, part] of [
    ['calibrate', 'Timing'],
    ['microphone', 'Input'],
  ] as const) {
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill(words);
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('button', { name: part, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
  }
});

test.describe('forced colours', () => {
  test.use({ contextOptions: { forcedColors: 'active' } });
  test('the parts keep their colours and an edge, and the playhead is the system’s', async ({ page }) => {
    await open(page);
    const css = (at: string, property: string) =>
      page
        .locator(at)
        .first()
        .evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), property);
    expect(await css('.ruler .part', 'outline-style')).toBe('solid');
    expect(await css('.ruler .part.full', 'background-color')).not.toBe(await css('.ruler .part:not(.full)', 'background-color'));
    const highlight = await page.evaluate(() => {
      const el = document.body.appendChild(document.createElement('i'));
      el.style.cssText = 'background: Highlight';
      return getComputedStyle(el).backgroundColor;
    });
    expect(await css('.bt .playhead', 'background-color')).toBe(highlight);
  });
});
