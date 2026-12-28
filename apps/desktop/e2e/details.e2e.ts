// Edit's details panel (docs/design/08-edit.md#build-it-like-this): when it is there, what it changes, and for which place.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { editTrack, toPlay } from './modes.ts';
import * as songs from './songs.ts';

const HARBOUR_LIGHTS = readFileSync(join(import.meta.dirname, '../scripts/design-shots/harbour-lights.json'), 'utf8');
const app = (page: Page, what: string) => page.evaluate<any>(`(async () => { const a = window.fretline; return (${what}); })()`);
const details = (page: Page) => page.getByRole('complementary', { name: 'Details' });
const group = (page: Page, name: string | RegExp) => details(page).getByRole('region', { name });
const tile = (page: Page) => page.locator('.transport').getByRole('button', { name: 'Details' });
const song = (page: Page) => app(page, 'JSON.stringify(a.editor.song)');
const bars = (page: Page, part = 'verse') => app(page, `a.editor.song.sections.find((s) => s.id === '${part}').bars`);
/** How many steps undo goes back. */
const steps = (page: Page) => app(page, 'a.editor.history.done.length');

async function open(page: Page, width = 1440, height = 900, track: string | null | undefined = undefined) {
  await page.setViewportSize({ width, height });
  await songs.start(page);
  await expect.poll(() => app(page, '!!a.score && a.soundFontReady'), { timeout: 20_000 }).toBe(true);
  await page.evaluate((song) => void (window as any).fretline.importFiles([new File([song], 'harbour-lights.json')]), HARBOUR_LIGHTS);
  await expect.poll(() => app(page, "a.current?.title === 'Harbour Lights' && !!a.score && !a.rendering")).toBe(true);
  await app(page, 'void (a.dismissToast(), a.updateSettings((s) => (s.display.practiceHint = false)))');
  if (track !== null) await editTrack(page, track);
}
/** The caret on bar 4: the second of the verse, frets 5 and 3. */
async function onBar4(page: Page) {
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+ArrowRight');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.at-caret b')).toHaveText('D string, fret 5');
}

test('open beside the tab until it is closed, and as it was left the next time; Play keeps its own panel', async ({ page }) => {
  await open(page);
  await expect(details(page)).toBeVisible();
  expect(Math.round((await details(page).boundingBox())!.width)).toBe(316);
  await expect(tile(page)).toHaveAttribute('aria-expanded', 'true');
  // It is Edit's: Play has none, and Tracks has its own.
  await toPlay(page);
  await expect(page.locator('.side')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mix', exact: true }).click();
  await editTrack(page);
  await expect(details(page)).toBeVisible();
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Next take' })).toBeVisible();
  await expect(details(page)).toHaveCount(0);
  await toPlay(page);
  // The mix was open in Play, and is again.
  await expect(page.getByRole('complementary', { name: 'Mix' })).toBeVisible();
  await page.getByRole('button', { name: 'Mix', exact: true }).click();
  await expect(page.locator('.side')).toHaveCount(0);

  // Another panel takes its place, and the other way round.
  await editTrack(page);
  await app(page, "void a.openPanel('mix')");
  await expect(details(page)).toHaveCount(0);
  await tile(page).click();
  await expect(details(page)).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Mix' })).toHaveCount(0);
  // To the songs and back.
  await app(page, 'void a.go()');
  await app(page, 'void a.showSong()');
  await expect(details(page)).toBeVisible();

  await tile(page).click();
  await expect(details(page)).toHaveCount(0);
  await toPlay(page);
  await editTrack(page);
  await expect(tile(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(details(page)).toHaveCount(0);
  // Settings are written a moment later.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.stringify({ ...localStorage }).includes('editDetails\\\\\\":false') ||
          JSON.stringify({ ...localStorage }).includes('editDetails\\":false'),
      ),
    )
    .toBe(true);
  await page.locator('#score').focus();
  await page.keyboard.press('Enter');
  await expect(details(page)).toBeVisible();
  expect(await app(page, 'a.settings.display.editDetails')).toBe(true);
});

test('in a small window it starts closed, lies over the tab with a ×, and is not remembered', async ({ page }) => {
  await open(page, 1024, 640);
  await expect(tile(page)).toBeVisible();
  await expect(details(page)).toHaveCount(0);
  await tile(page).click();
  await expect(details(page)).toBeVisible();
  const panel = (await details(page).boundingBox())!;
  const view = (await page.getByRole('group', { name: 'View' }).boundingBox())!;
  expect(view.x + view.width).toBeLessThanOrEqual(panel.x);
  await details(page).getByRole('button', { name: 'Close' }).click();
  await expect(details(page)).toHaveCount(0);
  expect(await app(page, 'a.settings.display.editDetails')).toBe(true);
});

test('what is typed goes to the bar it was typed for, once, also when the caret moves on', async ({ page }) => {
  await open(page);
  await onBar4(page);
  const before = await steps(page);
  const tempo = details(page).getByLabel('Tempo');
  await expect(tempo).toHaveValue('118');
  await tempo.fill('90');
  // A press on another bar in the tab: written where it was typed, then the caret goes.
  const at = await app(
    page,
    '(() => { const b = a.player.caretBox(0, 0, 2, 4), r = document.querySelector(".scroller .host").getBoundingClientRect(); return [r.x + b.x + b.w / 2, r.y + b.y]; })()',
  );
  await page.mouse.click(at[0], at[1]);
  await expect(group(page, 'Bar 1')).toBeVisible();
  expect((await bars(page)).map((b: any) => b.tempo)).toEqual([undefined, 90, undefined, undefined]);
  expect(await steps(page)).toBe(before + 1);
  await expect(tempo).toHaveValue('118');
  // The keys are the tab's again.
  await page.keyboard.press('ArrowRight');
  expect(await app(page, '[a.editCaret.bar, a.editCaret.beat]')).toEqual([0, 3]);
  // Undo goes to where it was.
  await page.keyboard.press('Control+z');
  expect((await bars(page))[1].tempo).toBeUndefined();
  await expect(group(page, 'Bar 4')).toBeVisible();

  // Esc leaves the field as it was, and the panel open.
  const chord = details(page).getByLabel('Chord');
  await chord.fill('Zz');
  await chord.press('Escape');
  await expect(page.locator('#score')).toBeFocused();
  await expect(details(page)).toBeVisible();
  await expect(chord).toHaveValue('C5');
  expect(await steps(page)).toBe(before);
  // ↑ counts and is one step when Enter writes it; nonsense says why and changes nothing.
  await tempo.click();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  expect(await steps(page)).toBe(before);
  await page.keyboard.press('Enter');
  expect((await bars(page))[1].tempo).toBe(120);
  expect(await steps(page)).toBe(before + 1);
  await tempo.fill('fast');
  await tempo.press('Enter');
  await expect(page.locator('.toasts')).toContainText('20–400');
  await expect(tempo).toHaveValue('120');
  // Empty: as before it.
  await tempo.fill('');
  await tempo.press('Enter');
  expect((await bars(page))[1].tempo).toBeUndefined();
});

test('a connected program changes the song while something is typed: it still goes to its bar, or nowhere', async ({ page }) => {
  await open(page);
  await onBar4(page);
  // As when the file changed on disk.
  const change = (code: string) =>
    app(
      page,
      `(async () => {
        await a.flushSave();
        const s = structuredClone(a.editor.song);
        ((s) => { ${code} })(s);
        s.meta.updatedBy = 'claude';
        await a.library.saveSong(a.current.id, JSON.stringify(s), await a.storedRevision(a.current.id), false);
        await a.onChangedWhileEditing(a.current);
      })()`,
    );
  const chord = details(page).getByLabel('Chord');
  await chord.fill('Am');
  await change("s.sections.find((x) => x.id === 'verse').bars.unshift({})");
  await expect.poll(async () => (await bars(page)).length).toBe(5);
  await expect(chord).toHaveValue('Am');
  await chord.press('Enter');
  expect((await bars(page)).map((b: any) => b.tracks?.gtr?.beats?.[0]?.chord)).toEqual([undefined, 'E5', 'Am', 'G5', 'D5']);

  await chord.fill('Bm');
  const at = await app(page, 'a.editInfo.sectionBar - 1');
  await change(`s.sections.find((x) => x.id === 'verse').bars.splice(${at}, 1)`);
  const now = await song(page);
  await chord.press('Enter');
  await expect(page.locator('.toasts')).toContainText('no longer in the song, so nothing was changed');
  expect(await song(page)).toBe(now);
});

test('bends, pick and tremolo; the time as one step; a press leaves the keys to the tab, Tab does not', async ({ page }) => {
  await open(page);
  await onBar4(page);
  const note = () => app(page, '({ bend: a.editInfo.bend, pick: a.editInfo.pick, tremolo: a.editInfo.tremolo, fret: a.editInfo.fret })');
  await group(page, 'Note').getByRole('button', { name: 'Full, whole step' }).click();
  await group(page, 'Note').getByRole('button', { name: 'Upstroke' }).click();
  await group(page, 'Note').getByRole('button', { name: '1/16' }).click();
  expect(await note()).toMatchObject({ bend: { type: 'full' }, pick: 'up', tremolo: 16 });
  await group(page, 'Note').getByRole('button', { name: 'More bends' }).click();
  await page.getByRole('dialog', { name: 'Bend' }).getByRole('button', { name: 'Pre-bend, whole step' }).click();
  expect((await note()).bend).toEqual({ type: 'prebend', amount: 'full' });
  await expect(group(page, 'Note').getByRole('button', { name: /^More bends, one of them is on/ })).toBeVisible();
  await page.keyboard.press('7');
  expect((await note()).fret).toBe(7);

  await group(page, 'Bar 4').getByRole('button', { name: /^Time/ }).click();
  const before = await steps(page);
  const time = page.getByRole('dialog', { name: 'Time' });
  await time.getByLabel('Another').fill('11/16');
  await time.getByLabel('Another').press('Enter');
  await expect(time).toHaveCount(0);
  expect(await app(page, 'a.editInfo.timeSignature')).toEqual([11, 16]);
  expect(await steps(page)).toBe(before + 1);
  await expect(details(page).getByRole('button', { name: 'Time 11/16' })).toBeVisible();
  await expect(page.locator('#score')).toBeFocused();

  // With the keyboard: the button is pressed, and what isn't a press writes nothing.
  const down = group(page, 'Note').getByRole('button', { name: 'Downstroke' });
  await group(page, 'Note').getByRole('button', { name: 'Any direction' }).focus();
  await page.keyboard.press('Tab');
  await expect(down).toBeFocused();
  const was = await song(page);
  for (const key of ['5', 'x', 'r', 'p', 'Delete', 'Backspace', 'Shift+Delete', '.', '+']) await page.keyboard.press(key);
  expect(await song(page)).toBe(was);
  await page.keyboard.press('Enter');
  expect((await note()).pick).toBe('down');
  await expect(down).toBeFocused();
  // Esc from a button goes back to the tab first, and then closes the panel.
  await page.keyboard.press('Escape');
  await expect(page.locator('#score')).toBeFocused();
  await expect(details(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details(page)).toHaveCount(0);
});

test('the marker is written from ⋯, the loudness from its menu, and an Esc in between changes nothing', async ({ page }) => {
  await open(page);
  await onBar4(page);
  const marker = page.getByRole('textbox', { name: 'Marker text' });
  const openMarker = async () => {
    await details(page).getByRole('button', { name: 'More for the bar' }).click();
    await page.getByRole('menuitem', { name: 'Marker text' }).click();
    await expect(marker).toBeFocused();
  };
  await openMarker();
  await marker.fill('Build up');
  await marker.press('Escape');
  await expect(marker).toHaveCount(0);
  await expect(details(page)).toBeVisible();
  expect((await bars(page))[1].marker).toBeUndefined();
  await openMarker();
  await marker.fill('Build up');
  await marker.press('Enter');
  expect((await bars(page))[1].marker).toBe('Build up');
  await details(page)
    .getByRole('button', { name: /^Loudness/ })
    .click();
  await page.getByRole('menuitemradio', { name: /^mf/ }).click();
  expect(await app(page, 'a.editInfo.dynamic')).toBe('mf');
  await expect(details(page).getByRole('button', { name: 'Loudness mf' })).toBeVisible();
  // After the mouse the next key is the tab's.
  await page.keyboard.press('9');
  expect(await app(page, 'a.editInfo.fret')).toBe(9);
});

test('nothing moves in it wherever the caret goes, and what can’t be used says why', async ({ page }) => {
  await open(page);
  await onBar4(page);
  const layout = () =>
    details(page).evaluate((el) =>
      [...el.querySelectorAll('section, .line, .head')].map((e) => Math.round(e.getBoundingClientRect().top)).join(' '),
    );
  const as = await layout();
  const bend = group(page, 'Note').getByRole('button', { name: 'Half step' });
  const down = group(page, 'Note').getByRole('button', { name: 'Downstroke' });
  await expect(bend).toBeEnabled();

  await page.keyboard.press('ArrowUp');
  await expect(group(page, 'Note')).toContainText('no note on this string');
  await expect(bend).toBeDisabled();
  await expect(down).toBeEnabled();
  expect(await layout()).toBe(as);

  await page.keyboard.press('r');
  await expect(group(page, 'Note')).toContainText('a rest');
  await expect(down).toBeDisabled();
  expect(await layout()).toBe(as);

  await page.keyboard.press('Control+Shift+ArrowLeft');
  await expect(group(page, 'Beat')).toContainText('only at the caret');
  await expect(group(page, /^Bar/)).toContainText('only the caret’s bar');
  expect(await layout()).toBe(as);

  // A part that plays once.
  await page.keyboard.press('Escape');
  await app(page, "void (a.editor.place({ ...a.editCaret, bar: 0, beat: 0 }), a.runEdit({ kind: 'move', move: 'nextBeat' }))");
  await expect(group(page, 'Part')).toContainText(/Intro.*1 of 7.*Plays once/);
  expect(await layout()).toBe(as);

  await editTrack(page, 'Drums');
  await expect(group(page, 'Note')).toContainText('not for drums');
  await expect(bend).toBeDisabled();
  await expect(details(page).getByLabel('Chord')).toBeEnabled();
  expect(await layout()).toBe(as);

  await app(page, "void a.runEdit({ kind: 'addTrack', trackKind: 'keys' })");
  await expect(group(page, 'Note')).toContainText('not for keys');
  expect(await layout()).toBe(as);
});

test('who can’t edit any more reads why, and nothing can be pressed', async ({ page }) => {
  await open(page);
  await app(
    page,
    `void (() => {
      Object.defineProperty(a.shared, 'editable', { get: () => false });
      Object.defineProperty(a.shared, 'blocker', { get: () => 'You can only listen to this song.' });
      a.current = { ...a.current, source: 'shared' };
    })()`,
  );
  await expect(group(page, 'Part')).toContainText('You can only listen to this song.');
  for (const c of await details(page).locator('button, input').all()) await expect(c).toBeDisabled();
});

test('when the connection goes, the message says that what was being typed wasn’t kept', async ({ page }) => {
  await open(page);
  const cut = () =>
    app(
      page,
      `void (() => {
        Object.defineProperty(a.shared, 'editable', { get: () => false, configurable: true });
        a.current = { ...a.current, source: 'shared' };
        a.sharedStateChanged('offline');
      })()`,
    );
  await details(page).getByLabel('Chord').fill('Am');
  await cut();
  await expect(page.locator('.toasts')).toContainText('Connection lost, and what you were typing wasn’t kept. Editing');
  await expect(details(page)).toHaveCount(0);
});
