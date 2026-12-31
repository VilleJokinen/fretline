// Play, Edit and Tracks modes (docs/27). Edit shows only the track picked from its menu and never
// changes which tracks Play shows: each test here failed in some way before the modes were split.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { editTrack, toPlay } from './modes.ts';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json'); // gtr, bass, drums

const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const drawn = (page: Page) => app(page, (a) => [...a.player.renderedTracks].sort());
const playShown = (page: Page) => app(page, (a) => a.mixer.filter((m: any) => m.shown).map((m: any) => m.index));

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await songs.start(page);
  await page.waitForFunction(() => !!(window as any).fretline);
  await app(page, (a) => a.updateSettings((s: any) => (s.display.tabEditor = true)));
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Modes E2E';
  await songs.importFile(page, { name: 'modes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe('Modes E2E');
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  return errors;
}

test('the Edit menu lists every track; Edit draws only the chosen one and Play keeps its own tracks', async ({ page }) => {
  const errors = await open(page);
  await app(page, (a) => {
    a.updateTrack(0, { shown: true });
    a.updateTrack(1, { shown: true });
  });
  await expect.poll(() => drawn(page)).toEqual([0, 1]);

  await page.getByRole('tab', { name: /^Edit/ }).click();
  const items = page.getByRole('menuitemradio');
  await expect(items).toHaveCount(3);
  await expect(items.nth(1)).toContainText('Bass');
  await items.nth(1).click();
  await expect.poll(() => app(page, (a) => a.editing)).toBe(true);
  expect(await app(page, (a) => a.editTrack)).toBe(1);
  expect(await app(page, (a) => a.editCaret.trackId)).toBe('bass');
  await expect.poll(() => drawn(page)).toEqual([1]);
  await expect(page.getByRole('tab', { name: /^Edit: / })).toHaveAccessibleName(/Bass/);
  // Play's own choice is untouched.
  expect(await playShown(page)).toEqual([0, 1]);

  await toPlay(page);
  await expect.poll(() => app(page, (a) => a.editing)).toBe(false);
  await expect.poll(() => drawn(page)).toEqual([0, 1]);
  expect(errors).toEqual([]);
});

test('Show in score while editing changes Play only; the edited track stays drawn', async ({ page }) => {
  const errors = await open(page);
  await app(page, (a) => a.updateTrack(0, { shown: true }));
  await editTrack(page, 'Bass');
  await expect.poll(() => drawn(page)).toEqual([1]);
  // Before docs/27 this re-drew Play's tracks over the editor and lost the caret's track.
  await app(page, (a) => a.updateTrack(2, { shown: true }));
  await page.waitForTimeout(200);
  expect(await drawn(page)).toEqual([1]);
  await expect(page.locator('.caret')).toBeVisible();
  // Leaving Edit shows Play's tracks, including the change made meanwhile.
  await toPlay(page);
  expect(await playShown(page)).toContain(2);
  await expect.poll(async () => (await drawn(page)).join()).toBe((await playShown(page)).join());
  expect(errors).toEqual([]);
});

test('switching track from the menu while editing, and E coming back to it', async ({ page }) => {
  const errors = await open(page);
  await editTrack(page, 'Bass');
  await page.getByRole('button', { name: 'Choose the track to edit' }).click();
  await expect(page.getByRole('menuitemradio', { name: /Bass/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemradio').filter({ hasText: 'Drums' }).click();
  await expect.poll(() => app(page, (a) => a.editCaret.trackId)).toBe('drums');
  await expect.poll(() => drawn(page)).toEqual([2]);
  await toPlay(page);
  await page.keyboard.press('e');
  await expect.poll(() => app(page, (a) => a.editing)).toBe(true);
  expect(await app(page, (a) => a.editCaret.trackId)).toBe('drums');
  // The word Edit goes straight there too; the list says which was last.
  await toPlay(page);
  await page.getByRole('button', { name: 'Choose the track to edit' }).click();
  await expect(page.getByRole('menuitemradio', { name: /Drums/ })).toContainText('last edited');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Edit' }).click();
  await expect.poll(() => app(page, (a) => a.editing && a.editCaret.trackId)).toBe('drums');
  expect(errors).toEqual([]);
});

test('Esc never leaves a mode; Ctrl+1/2/3 switch; practice mode goes back to Play', async ({ page }) => {
  const errors = await open(page);
  // Ctrl+2 with nothing edited yet opens the track menu.
  await page.keyboard.press('Control+2');
  await expect(page.getByRole('menu', { name: 'Edit which track?' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Edit which track?' })).toBeHidden();
  expect(await app(page, (a) => a.mode)).toBe('play');

  await editTrack(page);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect(await app(page, (a) => a.mode)).toBe('edit');

  await page.keyboard.press('Control+3');
  await expect.poll(() => app(page, (a) => a.mode)).toBe('tracks');
  await expect(page.getByRole('region', { name: 'Backing tracks' })).toBeVisible();
  await expect(page.locator('.edit-toolbar')).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect(await app(page, (a) => a.mode)).toBe('tracks');

  await page.keyboard.press('Control+2');
  await expect.poll(() => app(page, (a) => a.mode)).toBe('edit');
  await app(page, (a) => a.togglePracticeMode());
  await expect.poll(() => app(page, (a) => a.mode)).toBe('play');
  expect(await app(page, (a) => a.practiceMode)).toBe(true);
  await app(page, (a) => a.togglePracticeMode());

  await page.keyboard.press('Control+1');
  expect(await app(page, (a) => a.mode)).toBe('play');
  expect(errors).toEqual([]);
});

test('the mode tabs fit the 1024×640 minimum window', async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 1024, height: 640 });
  for (const name of ['Play', 'Tracks']) await expect(page.getByRole('tab', { name, exact: true })).toBeInViewport();
  await editTrack(page, 'Bass');
  const tab = page.getByRole('tab', { name: /^Edit/ });
  await expect(tab).toBeInViewport();
  const top = page.locator('.topbar');
  expect(await top.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('M1: Ctrl+PageDown cycles tracks, leaving and coming back keeps the caret and undo', async ({ page }) => {
  const errors = await open(page);
  await editTrack(page, 'Rhythm Guitar');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('7');
  const onGtr = await app(page, (a) => ({ ...a.editCaret }));
  await page.keyboard.press('Control+PageDown');
  await expect.poll(() => app(page, (a) => a.editCaret.trackId)).toBe('bass');
  await expect.poll(() => drawn(page)).toEqual([1]);
  await toPlay(page);
  await editTrack(page, 'Rhythm Guitar');
  expect(await app(page, (a) => ({ ...a.editCaret }))).toEqual(onGtr);
  expect(await app(page, (a) => a.editCanUndo)).toBe(true);
  await page.keyboard.press('Control+PageUp'); // wraps from the first track to the last
  await expect.poll(() => app(page, (a) => a.editCaret.trackId)).toBe('drums');
  expect(errors).toEqual([]);
});

test('M1: Solo track solos the edited track while editing, and ends with Edit', async ({ page }) => {
  const errors = await open(page);
  await app(page, (a) => {
    const p = a.player;
    (window as any).__solo = {};
    const orig = p.setSolo.bind(p);
    p.setSolo = (i: number, on: boolean) => (((window as any).__solo[i] = on), orig(i, on));
  });
  await editTrack(page, 'Bass');
  const solo = page.locator('.transport').getByRole('button', { name: 'Solo track' });
  await solo.click();
  await expect(solo).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => app(page, () => ({ ...(window as any).__solo }))).toEqual({ 0: false, 1: true, 2: false });
  await page.keyboard.press('Control+PageDown');
  await expect.poll(() => app(page, () => ({ ...(window as any).__solo }))).toEqual({ 0: false, 1: false, 2: true });
  await toPlay(page);
  await expect.poll(() => app(page, () => ({ ...(window as any).__solo }))).toEqual({ 0: false, 1: false, 2: false });
  expect(errors).toEqual([]);
});

test('M4: Edit keeps its own zoom and Page/Strip; Play gets its own back, and the heartbeat says which mode', async ({ page }) => {
  const errors = await open(page);
  const look = () => app(page, (a) => ({ zoom: a.zoom, view: a.view, scale: a.player.api.settings.display.scale }));
  // The highway has no size: the tab's is set before it.
  await app(page, (a) => (a.setZoom(1.2), a.setView('highway')));
  await editTrack(page, 'Bass');
  // From the highway, Edit starts on the page (the highway has no editor).
  expect(await look()).toEqual({ zoom: 1.2, view: 'page', scale: 1.2 });
  await app(page, (a) => (a.setView('horizontal'), a.setZoom(0.8)));
  await toPlay(page);
  expect(await look()).toEqual({ zoom: 1.2, view: 'highway', scale: 1.2 });
  await editTrack(page, 'Bass');
  expect(await look()).toEqual({ zoom: 0.8, view: 'horizontal', scale: 0.8 });
  expect(await app(page, (a) => a.runtimeState().mode)).toBe('edit');
  await toPlay(page);
  expect(await app(page, (a) => a.runtimeState().mode)).toBe('play');
  expect(errors).toEqual([]);
});

test('the part you play: another track becomes yours, the bass can be shown too', async ({ page }) => {
  const errors = await open(page);
  const part = page.getByRole('button', { name: /the part you play$/ });
  await part.click();
  const menu = page.getByRole('menu', { name: 'You play' });
  await menu.getByRole('menuitemcheckbox', { name: /^Bass/ }).click();
  await expect(part).toHaveAccessibleName(/^Bass/);
  await expect.poll(() => drawn(page)).toEqual([1]);
  expect(await app(page, (a) => a.mixer.filter((m: any) => m.mine).map((m: any) => m.index))).toEqual([1]);
  await part.click();
  await menu.getByRole('menuitemcheckbox', { name: 'Show drums too' }).click();
  await expect.poll(() => drawn(page)).toEqual([1, 2]);
  // A switch leaves the menu open.
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(part).toBeFocused();
  await app(page, (a) => a.updateTrack(0, { mine: true }));
  await expect(part).toHaveAccessibleName(/\+1/);
  expect(errors).toEqual([]);
});

test('a bar in Play has a menu: loop it, play or edit from there; Tracks and tuning goes back to Play', async ({ page }) => {
  const errors = await open(page);
  const bar = (i: number) =>
    page.evaluate((n) => {
      const b = (window as any).fretline.player.barBounds(n).bar;
      const s = document.querySelector('.scroller .host')!.getBoundingClientRect();
      return { x: s.left + b.x + b.w / 2, y: s.top + b.y + b.h / 2 };
    }, i);
  await page.waitForFunction(() => !!(window as any).fretline.player.barBounds(1));
  // The second written bar: the first one is played four times.
  const at = await bar(1);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(page.getByRole('menu', { name: 'Bar 5' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Loop this bar' }).click();
  expect(await app(page, (a) => [a.loop.firstBar, a.loop.lastBar, a.loop.enabled])).toEqual([4, 4, true]);
  await page.locator('#score').focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: /^Edit from here/ }).click();
  await expect.poll(() => app(page, (a) => a.editing && a.editCaret.bar)).toBe(1);
  await toPlay(page);
  await page.getByRole('heading', { level: 1 }).getByRole('button').click();
  await page.getByRole('menuitem', { name: 'Tracks and tuning' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => app(page, (a) => a.mode)).toBe('play');
  expect(errors).toEqual([]);
});
