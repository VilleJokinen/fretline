// The editor's toolbar, its half of the dock, and the saved state (docs/design/08-edit.md), with real keys and the mouse.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { editTrack, pickMore, toPlay } from './modes.ts';
import * as songs from './songs.ts';

const HARBOUR_LIGHTS = readFileSync(join(import.meta.dirname, '../scripts/design-shots/harbour-lights.json'), 'utf8');
const app = (page: Page, what: string) => page.evaluate<any>(`(async () => { const a = window.fretline; return (${what}); })()`);
const tools = (page: Page) => page.getByRole('toolbar', { name: 'Tab editor' });
const tile = (page: Page, name: string | RegExp) => tools(page).getByRole('button', { name, exact: true });
const dock = (page: Page) => page.locator('.transport');

async function open(page: Page, width = 1440, height = 900, track?: string) {
  await page.setViewportSize({ width, height });
  await songs.start(page);
  await expect.poll(() => app(page, '!!a.score && a.soundFontReady'), { timeout: 20_000 }).toBe(true);
  await page.evaluate((song) => void (window as any).fretline.importFiles([new File([song], 'harbour-lights.json')]), HARBOUR_LIGHTS);
  await expect.poll(() => app(page, "a.current?.title === 'Harbour Lights' && !!a.score && !a.rendering")).toBe(true);
  await app(page, 'void (a.dismissToast(), a.updateSettings((s) => (s.display.practiceHint = false)))');
  await editTrack(page, track);
  await expect(tools(page)).toBeVisible();
}
/** The first beat with a note, under the caret: bar 3 starts with frets 2 and 0 on the lowest strings. */
async function onNote(page: Page) {
  await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('Control+ArrowRight');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.at-caret b')).toHaveText('A string, fret 2');
}
/** The beat under the caret. */
const beat = (page: Page) => app(page, '({ d: a.editInfo.d, tech: [...a.editInfo.tech], fret: a.editInfo.fret, rest: a.editInfo.rest })');
const song = (page: Page) => app(page, 'JSON.stringify(a.editor.song)');

const FOLDED = ['Accent', 'Harmonic', 'Ghost', 'Let ring', 'Vibrato', 'Slide', 'Hammer-on', 'Palm mute', 'Bend', 'Tie'];
for (const [width, folded] of [
  [1440, 0],
  [1280, 0],
  [1024, 4],
  [900, 6],
  [768, 8],
  [600, 10],
] as const)
  test(`one row at ${width} px: what doesn’t fit is under More, from the right`, async ({ page }) => {
    await open(page, width, 700);
    await onNote(page);
    const row = await tools(page).evaluate((bar) => {
      const at = [...bar.querySelectorAll('.tile')].map((e) => {
        const r = e.getBoundingClientRect();
        // Its word is whole.
        const word = e.querySelector('span:last-of-type')!.getBoundingClientRect();
        return {
          top: r.top,
          left: r.left,
          right: r.right,
          cut: word.left < r.left || word.right > r.right ? `${e.textContent} ${word.width} in ${r.width}` : '',
        };
      });
      return {
        height: bar.getBoundingClientRect().height,
        tops: new Set(at.map((r) => r.top)).size,
        apart: at.every((r, i) => !i || r.left >= at[i - 1]!.right),
        inside: at.every((r) => r.left >= 0 && r.right <= innerWidth),
        cut: at.map((r) => r.cut).filter(Boolean),
      };
    });
    expect(row).toEqual({ height: 66, tops: 1, apart: true, inside: true, cut: [] });
    for (const name of [/^1\/32/, 'Dotted', 'Triplet', 'Rest', 'Undo', 'Redo']) await expect(tile(page, name)).toBeVisible();
    for (const [i, name] of FOLDED.entries()) await expect(tile(page, name)).toHaveCount(i < folded ? 0 : 1);

    await tile(page, 'More').click();
    const menu = page.getByRole('menu');
    await expect(menu.getByText('1/64', { exact: true })).toBeVisible();
    for (const [i, name] of FOLDED.entries()) await expect(menu.getByText(name, { exact: true })).toHaveCount(i < folded ? 1 : 0);
    await page.keyboard.press('Escape');
  });

test('a tool under More works like its tile, says that it is on, and the keys go on in the tab', async ({ page }) => {
  await open(page, 1024, 640);
  await onNote(page);
  await pickMore(page, 'Accent');
  expect((await beat(page)).tech).toContain('ac');
  await tile(page, 'More').click();
  await expect(page.getByRole('menuitemcheckbox', { name: /^Accent/ })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await pickMore(page, '1/64');
  expect((await beat(page)).d).toBe(64);
  await page.keyboard.press('ArrowRight');
  expect(await app(page, 'a.editCaret.beat')).toBe(1);
  // The bends hang from More where Bend is folded.
  await page.keyboard.press('ArrowLeft');
  await page.setViewportSize({ width: 600, height: 800 });
  await pickMore(page, 'Bend');
  const picker = page.getByRole('dialog', { name: 'Bend' });
  await expect(picker).toBeVisible();
  const box = (await picker.boundingBox())!;
  expect(box.x >= 0 && box.x + box.width <= 600).toBe(true);
  await picker.getByRole('button', { name: 'Bend, whole step', exact: true }).click();
  expect(await app(page, 'a.editInfo.bend')).toEqual({ type: 'full' });
});

test('the length that is on is the one a note typed now gets', async ({ page }) => {
  await open(page);
  await app(
    page,
    "void a.createSong({ title: 'Blank', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'], tempo: 120, timeSignature: [4, 4], bars: 2 })",
  );
  await expect.poll(() => app(page, "a.current?.title === 'Blank' && a.editing")).toBe(true);
  // The bar is a whole rest; a note typed there is a quarter to start with.
  await expect(tile(page, '1/4, Quarter note')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('5');
  expect(await beat(page)).toMatchObject({ d: 4, fret: 5 });
  await tile(page, '1/8, Eighth note').click();
  await page.keyboard.press('ArrowRight');
  expect((await beat(page)).rest).toBe(true);
  await expect(tile(page, '1/8, Eighth note')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('7');
  expect(await beat(page)).toMatchObject({ d: 8, fret: 7 });
});

test('drums have the kit by name; a piece puts its hit on the beat and takes it away again', async ({ page }) => {
  await open(page, 1440, 900, 'Drums');
  await expect(tile(page, 'Palm mute')).toHaveCount(0);
  await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('Control+ArrowRight');
  const hits = () => app(page, '[...a.editInfo.drums.hits].sort()');
  const before = await hits();
  expect(before).not.toContain('tomFloor');
  await tile(page, 'Floor tom').click();
  expect(await hits()).toEqual([...before, 'tomFloor'].sort());
  await expect(tile(page, 'Floor tom')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.at-caret b')).toHaveText('Floor tom, hit');
  await tile(page, 'Floor tom').click();
  expect(await hits()).toEqual(before);
  await pickMore(page, 'China');
  expect(await hits()).toContain('china');
});

test('the dock says where the caret is and what typing does, and its buttons leave the keys to the tab', async ({ page }) => {
  await open(page);
  await onNote(page);
  const at = dock(page).locator('.at-caret');
  await expect(at).toHaveText(/typing replaces notes/);
  await at.click();
  await expect(at).toHaveText(/typing inserts notes/);
  const beats = () => app(page, 'a.editInfo.beats');
  const n = await beats();
  await page.keyboard.press('3');
  expect(await beats()).toBeGreaterThan(n - 1);
  expect(await app(page, 'a.editInsert')).toBe(true);
  await page.keyboard.press('Shift+Insert');
  await expect(at).toHaveText(/typing replaces notes/);

  for (const name of [/^Count-in/, /^Click,/, 'Solo track', 'Fretboard', 'Details']) {
    const button = dock(page).getByRole('button', { name });
    const was = await button.getAttribute('aria-pressed');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', was === 'true' ? 'false' : 'true');
  }
  // The details were open and the press closed them; Enter does the same.
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(details.getByRole('region', { name: 'Beat' })).toBeVisible();
  await expect(dock(page).getByRole('button', { name: 'Details' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  await expect(dock(page).getByRole('button', { name: 'Details' })).toHaveAttribute('aria-pressed', 'false');
  await dock(page).getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('dialog', { name: /History/ })).toBeVisible();
  await page.keyboard.press('Escape');

  // What you play is for Play; the list of tracks says how each is tuned.
  const part = page.getByRole('button', { name: /the part you play$/ });
  await expect(part).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose the track to edit' }).click();
  await expect(page.getByRole('menuitemradio', { name: /^Guitar/ })).toContainText('E standard · editing');
  await page.keyboard.press('Escape');
  await toPlay(page);
  await expect(part).toBeVisible();
  await expect(at).toHaveCount(0);
});

test('a tooltip in Edit shows the key that works there, or none', async ({ page }) => {
  await open(page);
  const tip = page.locator('.tip');
  await tile(page, 'Palm mute').hover();
  await expect(tip).toHaveText('Palm muteP');
  await dock(page).getByRole('button', { name: 'Click, metronome' }).hover();
  await expect(tip).toHaveText('Click');
  await dock(page).getByRole('button', { name: 'Fretboard' }).hover();
  await expect(tip).toHaveText('FretboardF');
});

test('Not saved in red, and Try again saves it', async ({ page }) => {
  await open(page);
  const bar = page.locator('.topbar');
  await expect(bar.getByText('Saved', { exact: true })).toBeVisible();
  await page.evaluate(() => ((window as any).fretline.library.saveSong = async () => Promise.reject(new Error('The disk is full.'))));
  await page.keyboard.press('7');
  await expect(bar.getByText('Not saved', { exact: true })).toBeVisible({ timeout: 10_000 });
  // Why is in the notice; what can be done about it is here only.
  await expect(page.locator('[data-notice="save"]')).toContainText('The disk is full.');
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(1);
  await page.evaluate(() => delete (window as any).fretline.library.saveSong);
  await bar.getByRole('button', { name: 'Try again' }).click();
  await expect(bar.getByText('Saved', { exact: true })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('an empty song says how to begin, until the first note', async ({ page }) => {
  await open(page);
  await app(
    page,
    "void a.createSong({ title: 'Blank', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'], tempo: 120, timeSignature: [4, 4], bars: 4 })",
  );
  const hint = page.getByRole('note', { name: 'How to start writing' });
  await expect(hint).toContainText(/Type a number.*to write a fret\..*Arrows.*move\..*Space.*plays\./);
  await page.keyboard.press('5');
  await expect(hint).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(hint).toBeVisible();
  await hint.getByRole('button', { name: /^All keys/ }).click();
  await expect(page.getByRole('dialog', { name: 'Editor keys' })).toBeVisible();
  await page.keyboard.press('Escape');
  await hint.getByRole('button', { name: 'Don’t show this again' }).click();
  await expect(hint).toHaveCount(0);
  expect(await app(page, 'a.settings.display.editorHint')).toBe(false);
});

test('on a slider or a switch reached with Tab nothing is typed into the song; after a click it is', async ({ page }) => {
  await open(page);
  await onNote(page);
  await app(page, "void a.openPanel('mix')");
  const mix = page.getByRole('complementary', { name: 'Mix' });
  const slider = mix.getByRole('slider', { name: 'Guitar volume' });
  await expect(slider).toBeVisible();
  const before = await song(page);
  await slider.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(slider).toBeFocused();
  for (const key of ['7', 'x', 'r', 'p', 'Delete', 'Backspace', 'Shift+Delete', '.']) await page.keyboard.press(key);
  expect(await song(page)).toBe(before);
  // The player's keys and the search work from there as before.
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await page.keyboard.press('Escape');
  // A click on it is only a click.
  await slider.click();
  await page.keyboard.press('7');
  expect((await beat(page)).fret).toBe(7);
});
