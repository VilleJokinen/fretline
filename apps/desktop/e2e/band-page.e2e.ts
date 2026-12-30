// A band's page and its news on Home (docs/07#a-band): what this device knows, what can be done, and its states in words.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBand, ROOM } from './fake-band.ts';
import * as songs from './songs.ts';

const MINIMAL = readFileSync(join(import.meta.dirname, '../../../packages/fixtures/valid/minimal.json'), 'utf8');
const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const notice = (page: Page) => page.locator('#page [data-notice]');

async function onPage(page: Page, name = 'Mika’s band') {
  await page.goto('/');
  await nav(page).getByRole('button', { name }).click();
  await expect(heading(page, name)).toBeVisible();
}

test('songs with who changed them last, members, and the order by name', async ({ page }) => {
  const band = await fakeBand(page);
  await onPage(page);
  await expect(nav(page).getByRole('button', { name: 'Mika’s band' })).toHaveAttribute('aria-current', 'page');
  await expect(songs.row(page, 'Low Ceiling')).toContainText('Joni changed it 10 minutes ago');
  await expect(songs.row(page, 'Paper Boats')).toContainText('You changed it last week');
  await expect(songs.row(page, 'Salt and Rope')).toContainText('Not changed yet');
  await expect(songs.titles(page)).toHaveText(['Low Ceiling', 'Paper Boats', 'Salt and Rope']);
  const members = page.getByRole('region', { name: 'Members' }).getByRole('listitem');
  await expect(members).toHaveText([/You\s*Changed Paper Boats last week/, /Mika\s*Owner/, /Joni\s*Changed Low Ceiling 10 minutes ago/]);
  await expect(notice(page)).toHaveCount(0);
  // Asked at the start and for this visit, not again with each answer.
  await page.waitForTimeout(1000);
  expect(band.asked.filter((x) => x === 'POST songs/list').length).toBeLessThanOrEqual(2);
  await page.getByRole('button', { name: 'Name', exact: true }).click();
  await expect(songs.titles(page)).toHaveText(['Low Ceiling', 'Paper Boats', 'Salt and Rope']);
  // To a song, and back to the band.
  await songs.opener(page, 'Paper Boats').click();
  await expect.poll(() => app(page, (a) => `${a.place} ${a.current?.title}`)).toBe('song Paper Boats');
  await page.keyboard.press('Control+b');
  await expect(heading(page, 'Mika’s band')).toBeVisible();
});

test('the band’s news on Home, and the way to its page', async ({ page }) => {
  await fakeBand(page);
  await page.goto('/');
  const news = page.getByRole('region', { name: 'Mika’s band' });
  await expect(news.getByRole('listitem')).toHaveText([/Joni changed Low Ceiling\s*10 minutes ago/, /You changed Paper Boats\s*last week/]);
  await news.getByRole('button', { name: /Low Ceiling/ }).click();
  await expect.poll(() => app(page, (a) => `${a.place} ${a.current?.title}`)).toBe('song Low Ceiling');
  await page.keyboard.press('Control+b');
  await news.getByRole('button', { name: 'Mika’s band' }).click();
  await expect(heading(page, 'Mika’s band')).toBeVisible();
});

test('a name for the band, on this device only', async ({ page }) => {
  const band = await fakeBand(page);
  await onPage(page);
  await page.getByRole('button', { name: 'Rename the band' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename the band' });
  await expect(dialog).toContainText('Only you see this name');
  await dialog.getByRole('textbox').fill('Night Ferry');
  const asked = band.asked.length;
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Night Ferry')).toBeVisible();
  // Closed for good: the press that saved it doesn't open it again.
  await expect(page.getByRole('button', { name: 'Rename the band' })).toBeFocused();
  await page.waitForTimeout(200);
  await expect(dialog).toHaveCount(0);
  await expect(nav(page).getByRole('button', { name: 'Night Ferry' })).toBeVisible();
  expect(band.asked.slice(asked).filter((x) => !x.endsWith('songs/list'))).toEqual([]);
  await onPage(page, 'Night Ferry');
  await page.getByRole('button', { name: 'Rename the band' }).click();
  await dialog.getByRole('textbox').fill('');
  await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(heading(page, 'Mika’s band')).toBeVisible();
});

test('the invite link is copied with one press, and the window has it with members and links', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const band = await fakeBand(page);
  await onPage(page);
  await page.getByRole('button', { name: 'Copy invite link' }).click();
  await expect(page.locator('.toast')).toContainText('Invite link copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`r=${ROOM}`);
  await page.getByRole('button', { name: 'Copy invite link' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`r=${ROOM}`);
  // The same one again.
  expect(band.asked.filter((x) => x === 'POST invites')).toHaveLength(1);
  await page.getByRole('button', { name: 'Members and links' }).click();
  const dialog = page.getByRole('dialog', { name: 'Members and links' });
  await expect(dialog.getByRole('listitem')).toHaveCount(3);
  expect(band.asked.filter((x) => x === 'POST invites')).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Invite link' })).toHaveValue(/^http/);
  expect(band.asked.filter((x) => x === 'POST invites')).toHaveLength(2);
});

test('a song of the user’s own moves to the band', async ({ page }) => {
  const band = await fakeBand(page);
  await songs.start(page);
  await songs.importFile(page, {
    name: 'mine.json',
    mimeType: 'application/json',
    buffer: Buffer.from(MINIMAL.replace('"Minimal"', '"My Tune"')),
  });
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe('My Tune');
  await onPage(page);
  await page.getByRole('button', { name: 'Add a song' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a song to Mika’s band' });
  await expect(dialog.getByRole('button', { name: 'Add the song' })).toBeDisabled();
  await dialog.getByRole('radio', { name: 'My Tune' }).check();
  await dialog.getByRole('button', { name: 'Add the song' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(songs.row(page, 'My Tune')).toBeVisible();
  await expect(heading(page, 'Mika’s band')).toBeVisible();
  expect(band.asked).toContain('POST songs');
});

test('leaving says what is lost, and leads Home', async ({ page }) => {
  const band = await fakeBand(page);
  await onPage(page);
  await page.getByRole('button', { name: 'Leave the band' }).click();
  const dialog = page.getByRole('dialog', { name: 'Leave Mika’s band?' });
  await expect(dialog).toContainText('Its 3 songs go from this device');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Leave the band' })).toBeFocused();
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Leave the band' }).click();
  await expect(heading(page, 'Home')).toBeVisible();
  await expect(nav(page).getByRole('button', { name: 'Mika’s band' })).toHaveCount(0);
  expect(band.asked).toContain('DELETE members/me');
});

test('the owner hands it over first, or deletes it for everyone', async ({ page }) => {
  const band = await fakeBand(page, 'owner');
  await onPage(page, 'Your band');
  await page.getByRole('button', { name: 'Leave or delete the band' }).click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText('You own this band');
  await dialog.getByRole('button', { name: 'Members and links' }).click();
  await expect(dialog.getByRole('button', { name: 'Make Joni the owner' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Leave or delete the band' }).click();
  await dialog.getByRole('button', { name: 'Delete it for everyone' }).click();
  await expect(dialog).toContainText('deleted from the band for good');
  await dialog.getByRole('button', { name: 'Delete the band' }).click();
  await expect(heading(page, 'Home')).toBeVisible();
  expect(band.asked.at(-1)).toMatch(/^DELETE/);
});

test('its states in words: out of reach, offline, shut out, listen-only', async ({ page, context }) => {
  const band = await fakeBand(page);
  await onPage(page);
  await expect(page.getByRole('region', { name: 'Members' })).toContainText('Mika');
  band.status = 0;
  await onPage(page);
  await expect(notice(page)).toContainText('Can’t reach the band’s server');
  // What was heard before is still there.
  await expect(page.getByRole('region', { name: 'Members' })).toContainText('Joni');
  await expect(songs.row(page, 'Low Ceiling')).toContainText('Joni changed it');
  band.status = 200;
  await notice(page).getByRole('button', { name: 'Try now' }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => app(page, (a) => !!a.score)).toBe(true);
  await context.setOffline(true);
  await expect(notice(page)).toContainText('Offline');
  await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeDisabled();
  await context.setOffline(false);
  await expect(notice(page)).toHaveCount(0);
  band.status = 404;
  await onPage(page);
  await expect(notice(page)).toContainText('This device can’t get into the band any more');
  for (const name of ['Add a song', 'Invite', 'Copy invite link'])
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  await notice(page).getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Account and plan' })).toBeVisible();
});

test('someone who only listens can’t add or invite', async ({ page }) => {
  await fakeBand(page, 'viewer');
  await onPage(page);
  await expect(notice(page)).toContainText('Listen-only');
  for (const name of ['Add a song', 'Invite', 'Copy invite link'])
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Leave the band' })).toBeVisible();
  await songs.row(page, 'Low Ceiling').click({ button: 'right' });
  const menu = page.getByRole('menu').first();
  await expect(menu.getByRole('menuitem', { name: 'Make a copy' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Copy invite link' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // What can be done something about comes first; then that one can only listen.
  await page.evaluate(() => ((window as any).fretline.update = { version: '9.9.9', currentVersion: '1.0.0', notes: '' }));
  await expect(notice(page)).toContainText('9.9.9 is ready');
  await notice(page).getByRole('button', { name: 'Later' }).click();
  await expect(notice(page)).toContainText('Listen-only');
});

test('a listener who is shut out is told so', async ({ page }) => {
  const band = await fakeBand(page, 'viewer');
  band.status = 401;
  await onPage(page);
  await expect(notice(page)).toContainText('This device can’t get into the band any more');
});

test('without a connection a song’s menu says so on the lines that need one', async ({ page }) => {
  const band = await fakeBand(page);
  band.status = 0;
  await onPage(page);
  await page.getByRole('button', { name: 'More actions for Low Ceiling' }).click();
  const menu = page.getByRole('menu', { name: 'Low Ceiling' });
  for (const name of ['Song info', 'Tracks and tuning', 'History']) {
    await expect(menu.getByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true');
    await expect(menu.getByRole('menuitem', { name })).toContainText('needs a connection');
  }
});
