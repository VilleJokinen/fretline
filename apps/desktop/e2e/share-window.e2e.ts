// The Share window's cards (docs/29): each says what stands in the way and has the button that does something about it, and the
// other cards go on working. Sharing for real is tested against the local sync server (band-start, coop, shared, questions).
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBand, ROOM } from './fake-band.ts';
import * as songs from './songs.ts';

const app = (page: Page, code: string) => page.evaluate<unknown>(`(() => { const a = window.fretline; return ${code}; })()`);
const dialog = (page: Page) => page.locator('dialog[open]');
const card = (page: Page, name: string | RegExp) => dialog(page).getByRole('region', { name });
/** Never two: which button is the one to press has to be plain. */
const mainButtons = (page: Page) => expect(dialog(page).locator('button.primary')).toHaveCount(1);

const MINIMAL = readFileSync(join(import.meta.dirname, '../../../packages/fixtures/valid/minimal.json'), 'utf8');
async function ownSong(page: Page) {
  const buffer = Buffer.from(MINIMAL.replace('"Minimal"', '"My Tune"'));
  await songs.importFile(page, { name: 'mine.json', mimeType: 'application/json', buffer });
  await expect.poll(() => app(page, 'a.current?.title')).toBe('My Tune');
}

test('a demo song: a copy can be shared, and other apps can have it as it is', async ({ page }) => {
  await songs.start(page);
  await app(page, "a.openShare(a.entries.find((e) => e.source === 'builtin'))");
  await expect(card(page, 'With your band')).toContainText('Make a copy');
  await mainButtons(page);
  await expect(card(page, 'For another app').getByRole('button', { name: 'Guitar Pro' })).toBeEnabled();
  await card(page, 'With your band').getByRole('button', { name: 'Make a copy' }).click();
  // The window goes on with the copy.
  await expect.poll(() => app(page, 'a.share?.entry?.source')).toBe('imported');
  await expect(card(page, 'With your band').getByRole('button', { name: 'Start a band with this song' })).toBeVisible();
});

test('signed out: the walk asks for a name and signing in, one step at a time', async ({ page }) => {
  await songs.start(page);
  await app(page, "a.updateSettings((s) => ((s.sharing.server = 'http://127.0.0.1:9'), (s.profile.name = '')))");
  await ownSong(page);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Start a band with this song' }).click();
  const name = dialog(page).getByLabel('Your name in the band');
  await expect(name).toBeFocused();
  await expect(dialog(page).getByRole('button', { name: 'Next' })).toBeDisabled();
  await mainButtons(page);
  await name.fill('Robin');
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByLabel('Email')).toBeFocused();
  await expect(dialog(page).locator('[aria-current="step"]')).toContainText('Sign in');
  // Back a step at a time, and then out.
  await page.keyboard.press('Escape');
  await expect(name).toHaveValue('Robin');
  await page.keyboard.press('Escape');
  await expect(card(page, 'As a file')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
});

test('offline: the band waits, and the song can still be saved', async ({ page }) => {
  await songs.start(page);
  await ownSong(page);
  await app(page, '(a.online = false, a.openShare())');
  await expect(card(page, 'With your band')).toContainText('You’re offline');
  await expect(card(page, 'With your band').getByRole('button', { name: 'Start a band with this song' })).toBeDisabled();
  await mainButtons(page);
  const download = page.waitForEvent('download');
  await card(page, 'As a file').getByRole('button', { name: 'Save' }).click();
  expect((await download).suggestedFilename()).toBe('My Tune.fretline');
});

test('a band’s song: the link, who can edit, and what is left out of reach', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await fakeBand(page, 'editor');
  await songs.start(page);
  await songs.menu(page, 'Paper Boats', 'Share');
  const band = card(page, 'With Mika’s band');
  await band.getByRole('button', { name: 'Copy invite link' }).click();
  await expect(band.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`r=${ROOM}`);
  await band.getByRole('button', { name: 'Who can edit' }).click();
  await expect(dialog(page).getByRole('list').first().getByRole('listitem')).toHaveCount(3);
  await dialog(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(band).toBeVisible();
  // Out of reach: said on its card, with the way on.
  await app(page, 'a.online = false');
  await expect(band).toContainText('You’re offline');
  await expect(band.getByRole('button', { name: 'Try again' })).toBeEnabled();
  await expect(card(page, 'For another app').getByRole('button', { name: 'MIDI' })).toBeEnabled();
  await mainButtons(page);
});

test('someone who only listens is told whom to ask', async ({ page }) => {
  await fakeBand(page, 'viewer');
  await songs.start(page);
  await songs.menu(page, 'Paper Boats', 'Share');
  const band = card(page, 'With Mika’s band');
  await expect(band).toContainText('Ask Mika for an editing invite');
  await expect(band.getByRole('button', { name: 'Copy invite link' })).toHaveCount(0);
  await mainButtons(page);
  await band.getByRole('button', { name: 'Make a copy' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => app(page, "a.listed.some((e) => e.source === 'imported' && e.title === 'Paper Boats (copy)')")).toBe(true);
});

test('a band’s song as a file: a copy first, and the window goes on with it', async ({ page }) => {
  await fakeBand(page, 'editor');
  await songs.start(page);
  await songs.open(page, 'Paper Boats');
  await expect.poll(() => app(page, 'a.current?.title')).toBe('Paper Boats');
  await app(page, 'a.openShare()');
  await card(page, 'As a file').getByRole('button', { name: 'Make a copy' }).click();
  await expect(page.getByRole('dialog', { name: 'Share Paper Boats (copy)' })).toBeVisible();
  const download = page.waitForEvent('download');
  await card(page, 'As a file').getByRole('button', { name: 'Save' }).click();
  expect((await download).suggestedFilename()).toBe('Paper Boats (copy).fretline');
});

test('an imported tab is edited once before a band can have it', async ({ page }) => {
  await songs.start(page);
  await songs.importFile(page, { name: 'riff.atex', mimeType: 'text/plain', buffer: Buffer.from('\\title "Riff" . :4 3.3 5.3 7.3 5.3 |') });
  await expect.poll(() => app(page, 'a.current?.format')).not.toBe('json');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(card(page, 'With your band')).toContainText('edited once');
  await card(page, 'With your band').getByRole('button', { name: 'Open it in Edit' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => app(page, 'a.mode')).toBe('edit');
});
