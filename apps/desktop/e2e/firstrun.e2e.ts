// First run without Claude (fresh profile): open a demo, loop a part and slow it down, guided by the
// loop-and-speed hint, which then stays away. Each Playwright test starts with empty storage.
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import * as songs from './songs.ts';

const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const hint = (page: Page) => page.getByRole('note', { name: 'How to practise a part' });

/** What the page threw: an update loop in the hint would show up here and nowhere else. */
function errors(page: Page): string[] {
  const out: string[] = [];
  page.on('pageerror', (e) => out.push(String(e)));
  return out;
}
const ready = (page: Page) => expect.poll(() => app(page, (a) => !!a.score && a.soundFontReady), { timeout: 15_000 }).toBe(true);

test('a new user plays, loops a part and turns on the trainer, with the next step always on screen', async ({ page }) => {
  const thrown = errors(page);
  await songs.start(page);
  await ready(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await page.getByRole('button', { name: /^Pick Chorus 1/ }).click();
  // Space would pause the song now, so the hint doesn't ask for it.
  await expect(hint(page)).toContainText('Now loop it');
  await expect(hint(page)).not.toContainText('Space');
  await page.locator('button.loop').click();
  await expect(page.getByRole('button', { name: /^Loop Chorus 1/ })).toBeVisible();
  await page.getByRole('button', { name: 'Trainer' }).click();
  await page.getByRole('dialog', { name: 'Trainer' }).getByRole('switch', { name: 'Trainer' }).click();
  await expect(hint(page)).toContainText("That's it");
  await expect.poll(() => app(page, (a) => [a.playing, a.loop.enabled, !!a.trainer, a.speed < 1])).toEqual([true, true, true, true]);
  // The hint follows the speed from here on.
  await page.getByRole('button', { name: 'Slower' }).click();
  expect(thrown).toEqual([]);
});

test('the same with the keyboard only', async ({ page }) => {
  const thrown = errors(page);
  await songs.start(page);
  await ready(page);
  // Going to the song put the focus on the score.
  await expect(page.locator('#score')).toBeFocused();
  const chorus = page.getByRole('button', { name: /^(Pick|Loop) Chorus 1/ });
  for (let i = 0; i < 12 && !(await chorus.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(chorus).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('l');
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => app(page, (a) => [a.playing, a.loop.enabled, a.speed])).toEqual([true, true, 0.95]);
  await expect(chorus).toBeFocused();
  await page.keyboard.press('t');
  await expect.poll(() => app(page, (a) => !!a.trainer)).toBe(true);
  expect(thrown).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });

  test('the tips are there in words that fit a phone', async ({ page }) => {
    await songs.start(page);
    await ready(page);
    await expect(hint(page)).toContainText('tap a part');
    await page.getByRole('button', { name: /^Pick Verse 1/ }).click();
    await expect(hint(page)).toContainText('press Loop, then play');
    await page.locator('button.loop').click();
    await expect(hint(page)).toContainText('Trainer behind ⋮');
    // The loop's pop-up lies at the bottom edge, over the dock.
    await page.keyboard.press('Escape');
    await expect(hint(page).locator('kbd')).toHaveCount(0);
    await page.getByRole('button', { name: 'Slower' }).click();
    await expect(hint(page)).toContainText('95 %');
  });

  test('a message with a button fits the screen', async ({ page }) => {
    await songs.start(page);
    await ready(page);
    await app(page, (a) =>
      a.notify('The built-in sounds are basic. Get fuller guitars and drums (31 MB, one time).', { label: 'Download', run: () => {} }),
    );
    const toast = (await page.locator('.toast').boundingBox())!;
    const button = page.locator('.toast button');
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(toast.x + toast.width);
    expect(await button.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  });
});

test('Space before the sounds are in says so instead of playing silence', async ({ page }) => {
  let letGo = () => {};
  const held = new Promise<void>((r) => (letGo = r));
  await page.route(/sonivox\.sf2/, async (route) => {
    await held;
    await route.continue();
  });
  await songs.start(page);
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  await page.keyboard.press('Space');
  await expect(page.getByText('The sounds are still loading')).toBeVisible();
  expect(await app(page, (a) => a.playing)).toBe(false);
  letGo();
  await ready(page);
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
});

test('a new user loops a section at 70 % in a few clicks, and the hint goes for good', async ({ page }) => {
  await songs.start(page);
  // The starter demo opens, not a technique sheet.
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe('Glass Harbor');
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);

  await expect(hint(page)).toContainText('Practise a part');
  await page
    .getByRole('group', { name: /^Sections/ })
    .getByRole('button')
    .nth(1)
    .click();
  await expect(hint(page)).toContainText('Now loop it');
  await page.locator('button.loop').click();
  await expect(hint(page)).toContainText('Slow it down');
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Slower' }).click();
  await expect(hint(page)).toContainText('70 %');
  expect(await app(page, (a) => [a.speed, a.loop.enabled])).toEqual([0.7, true]);

  // Done once: not shown again, on this song or after a restart.
  await songs.reload(page);
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  await expect(hint(page)).toHaveCount(0);
});

test('Got it hides the hint for good', async ({ page }) => {
  await songs.start(page);
  await expect(hint(page)).toBeVisible({ timeout: 15_000 });
  await hint(page).getByRole('button', { name: 'Got it' }).click();
  await expect(hint(page)).toHaveCount(0);
  expect(await app(page, (a) => a.settings.display.practiceHint)).toBe(false);
});

test('a first visit shows a demo song and three ways to begin, until there is a song of one’s own', async ({ page }) => {
  await page.goto('/');
  const home = songs.list(page);
  const hero = home.getByRole('region', { name: 'A song to begin with' });
  await expect(hero.getByRole('heading', { name: 'Glass Harbor' })).toBeVisible();
  await expect(hero).toContainText('A demo song. Every part of a song has its own colour');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(home.getByRole('region', { name: 'This week' })).toHaveCount(0);
  // The other demos, which can be hidden and come back.
  await expect(songs.row(page, 'Iron Gate Gallop')).toContainText('For galloping palm mutes');
  await home.getByRole('button', { name: 'Hide the demo songs' }).click();
  await expect(home.locator('.songs .title')).toHaveCount(0);
  await expect(hero.getByRole('heading', { name: 'Glass Harbor' })).toBeVisible();
  await home.getByRole('button', { name: 'Show the demo songs' }).click();
  await expect(songs.row(page, 'Iron Gate Gallop')).toBeVisible();

  // The three ways do what they say.
  await home.getByRole('button', { name: 'Join your band' }).click();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Invite link' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(home.getByRole('button', { name: 'Join your band' })).toBeFocused();
  await home.getByRole('button', { name: 'Write a new song' }).click();
  await expect(page.getByRole('dialog', { name: 'New song' })).toBeVisible();
  await page.keyboard.press('Escape');
  const chooser = page.waitForEvent('filechooser');
  await home.getByRole('button', { name: 'Bring your own tab' }).click();
  await (await chooser).setFiles(join(import.meta.dirname, '../../../packages/fixtures/valid/minimal.json'));
  await expect.poll(() => app(page, (a) => `${a.place} ${a.current?.title}`)).toBe('song Minimal');
  await page.keyboard.press('Control+b');
  await expect(home.getByRole('region', { name: 'The last song' })).toContainText('Minimal');
  await expect(home.getByRole('region', { name: 'This week' })).toBeVisible();
  await expect(home.getByRole('button', { name: 'Join your band' })).toHaveCount(0);
});

test('with the demo songs hidden, someone without songs still starts with the same one', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fretline.settings', JSON.stringify({ library: { showExamples: false } })));
  await page.goto('/');
  const hero = songs.list(page).getByRole('region', { name: 'A song to begin with' });
  await expect(hero.getByRole('heading', { name: 'Glass Harbor' })).toBeVisible();
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe('Glass Harbor');
});

test('a part of the demo song loops with one click, and playing it needs one too', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const hero = page.getByRole('region', { name: 'A song to begin with' });
  await hero.getByRole('button', { name: 'Loop Chorus 1' }).click();
  await expect.poll(() => app(page, (a) => [a.place, a.playing, a.loop?.enabled])).toEqual(['song', true, true]);
  await page.keyboard.press('Control+b');
  await hero.getByRole('button', { name: 'Play it' }).click();
  await expect.poll(() => app(page, (a) => [a.place, a.playing])).toEqual(['song', true]);
});
