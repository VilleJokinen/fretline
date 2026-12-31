// Windows that have steps: Esc goes back one, wherever the focus is, and the focus stays in the window when the control that
// had it goes away. And Settings' sections are large enough for a finger.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBand } from './fake-band.ts';
import * as songs from './songs.ts';

const app = (page: Page, code: string) => page.evaluate(`(async () => { const a = window.fretline; ${code} })()`) as Promise<any>;
const dialog = (page: Page) => page.locator('dialog[open]');
const RIFF = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
async function own(page: Page) {
  await songs.start(page);
  await songs.importFile(page, { name: 'riff.json', mimeType: 'application/json', buffer: readFileSync(RIFF) });
  await expect.poll(() => app(page, 'return a.current?.source;')).toBe('imported');
}
/** The focus is on a control inside `at` a moment after the last thing done. */
async function focusIn(page: Page, at: string) {
  await page.waitForTimeout(150);
  await expect(page.locator(`${at} :is(button, input, select, a, summary):focus`)).toHaveCount(1);
}

test('Settings in a window: Esc after a press on the heading goes back a step, then closes', async ({ page }) => {
  await songs.start(page);
  await app(page, "a.openSettings('advanced');");
  await dialog(page).getByRole('button', { name: 'Change' }).click();
  const heading = dialog(page).getByRole('heading', { name: 'Sync server' });
  await heading.click();
  await page.keyboard.press('Escape');
  await expect(dialog(page).getByRole('heading', { name: 'Advanced' })).toBeVisible();
  await focusIn(page, 'dialog[open]');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
});

test('Settings as a page: Esc after a press on the heading goes back a step', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await app(page, "a.openSettings('advanced');");
  const at = page.locator('#page');
  await at.getByRole('button', { name: 'Change' }).click();
  await at.getByRole('heading', { name: 'Sync server' }).click();
  await page.keyboard.press('Escape');
  await expect(at.getByRole('heading', { name: 'Advanced' })).toBeVisible();
  await focusIn(page, '#page');
});

for (const hand of ['a press on the heading', 'the focus nowhere'])
  test(`Share: Esc with ${hand} answers the question, then goes back, then closes`, async ({ page }) => {
    await fakeBand(page, 'owner');
    await songs.start(page);
    await songs.menu(page, 'Paper Boats', 'Share');
    await dialog(page).getByRole('button', { name: 'Who can edit' }).click();
    const remove = dialog(page).getByRole('button', { name: 'Remove Joni' });
    const lose = () =>
      hand === 'the focus nowhere'
        ? page.evaluate(() => (document.activeElement as HTMLElement).blur())
        : dialog(page).getByRole('heading', { name: 'Who can edit' }).click();
    await remove.click();
    await lose();
    await page.keyboard.press('Escape');
    await expect(remove).toBeFocused();
    await remove.click();
    await dialog(page).getByRole('button', { name: 'No', exact: true }).click();
    await expect(remove).toBeFocused();
    await lose();
    await page.keyboard.press('Escape');
    await expect(dialog(page).getByRole('heading', { name: 'Share Paper Boats' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
  });

test('Share: the focus stays when a link is revoked and when the connection goes', async ({ page }) => {
  await fakeBand(page, 'owner');
  await songs.start(page);
  await songs.menu(page, 'Paper Boats', 'Share');
  await dialog(page).getByRole('button', { name: 'Copy invite link' }).focus();
  await app(page, 'a.online = false;');
  await focusIn(page, 'dialog[open]');
  await app(page, 'a.online = true;');
  await app(
    page,
    "a.shared.loadInvites = async () => (a.shared.invites = [{ id: 'x', role: 'editor', uses: 9, expires: Date.now() + 864e5 }]);",
  );
  await dialog(page).getByRole('button', { name: 'Who can edit' }).click();
  await dialog(page).getByRole('button', { name: 'Revoke' }).focus();
  await app(page, 'a.shared.invites = [];');
  await expect(dialog(page).getByRole('button', { name: 'Revoke' })).toHaveCount(0);
  await focusIn(page, 'dialog[open]');
  await page.keyboard.press('Escape');
  await expect(dialog(page).getByRole('heading', { name: 'Share Paper Boats' })).toBeVisible();
});

test('Tracks and tuning: the focus stays after a tuning by hand and after a track is removed', async ({ page }) => {
  await own(page);
  await app(page, "a.updateSettings((s) => (s.display.tabEditor = true)); a.setMode('edit', 0);");
  await expect.poll(() => app(page, 'return a.editing;'), { timeout: 15_000 }).toBe(true);
  await app(page, 'a.trackSetupOpen = true;');
  const tuning = dialog(page).getByLabel('Rhythm Guitar tuning', { exact: true });
  await tuning.selectOption('Another tuning');
  await dialog(page).getByLabel('Rhythm Guitar string 6').fill('B1');
  await dialog(page).getByRole('button', { name: 'Apply tuning' }).click();
  await expect(tuning).toBeFocused();
  await tuning.selectOption('Another tuning');
  await dialog(page).getByRole('heading', { name: 'Tracks and tuning' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog(page).getByLabel('Rhythm Guitar string 6')).toHaveCount(0);
  await expect(tuning).toBeFocused();
  const remove = dialog(page)
    .getByRole('button', { name: /^Remove / })
    .last();
  const name = (await remove.getAttribute('aria-label'))!;
  await remove.click();
  await expect(dialog(page).getByRole('button', { name, exact: true })).toHaveCount(0);
  await focusIn(page, 'dialog[open]');
});

test('Settings: the focus stays when a key is put back and when a SoundFont is removed', async ({ page }) => {
  await songs.start(page);
  await app(page, "a.updateSettings((s) => (s.shortcuts = { metronome: 'KeyY' })); a.openSettings('shortcuts');");
  await dialog(page)
    .getByRole('button', { name: /^Reset Click/ })
    .click();
  await expect(dialog(page).getByRole('button', { name: /^Click: a tick on every beat: / })).toBeFocused();
  await app(page, "a.soundFontFiles = [{ name: 'mine.sf2', size: 2e6 }]; a.openSettings('sound');");
  await dialog(page)
    .getByRole('button', { name: /^Remove / })
    .focus();
  await app(page, 'a.soundFontFiles = [];');
  await expect(dialog(page).getByRole('button', { name: /^Remove / })).toHaveCount(0);
  await focusIn(page, 'dialog[open]');
});

test('Delete account: Esc at the code leaves the question, with the focus on the button that asks for it', async ({ page }) => {
  await songs.start(page);
  await app(
    page,
    `a.account.refresh = async () => {}; a.account.cancelDelete = () => void (a.account.deleting = false);
     a.account.status = 'signedIn'; a.account.email = 'robin@example.com'; a.openSettings('account/delete');`,
  );
  await expect(dialog(page).getByRole('button', { name: 'Mail me a code to delete it' })).toBeVisible();
  await app(page, 'a.account.deleting = true;');
  await expect(dialog(page).getByRole('textbox', { name: 'Delete code' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog(page).getByRole('button', { name: 'Mail me a code to delete it' })).toBeFocused();
});

test('Join: when the link turns out to have ended, the focus is on the button that helps', async ({ page }) => {
  await songs.start(page);
  const link = `https://example.com/?invite#s=${encodeURIComponent('http://127.0.0.1:9')}&r=${'c'.repeat(64)}&i=${'x'.repeat(24)}&n=Mika&t=Low+Ceiling`;
  await app(
    page,
    `a.account.session = async () => null; a.account.status = 'signedIn'; a.updateSettings((s) => (s.profile.name = 'Robin'));
     a.shared.pendingLink = '${link}'; a.shared.joinOpen = true;`,
  );
  await dialog(page).getByRole('button', { name: 'Join', exact: true }).focus();
  await app(page, "Object.assign(a.shared, { errorStatus: 403, error: 'This invite has expired or been used up.' });");
  await expect(dialog(page).getByRole('button', { name: 'Use another link' })).toBeFocused();
});

test('History with many versions scrolls inside: the heading and Done stay, and the focus goes to Undo and on', async ({ page }) => {
  await own(page);
  await app(
    page,
    `for (let i = 0; i < 20; i++) {
       const now = await a.library.read(a.current.id);
       const song = JSON.parse(typeof now.data === 'string' ? now.data : new TextDecoder().decode(now.data));
       const revision = song.meta.revision ?? 1;
       song.tempo = 100 + i;
       Object.assign(song.meta, { revision: revision + 1, updatedBy: 'user', updatedAt: new Date().toISOString() });
       await a.library.saveSong(a.current.id, JSON.stringify(song), revision, false);
     }
     await a.openHistory();`,
  );
  const restore = dialog(page).getByRole('button', { name: /^Restore version/ });
  await restore.last().scrollIntoViewIfNeeded();
  expect(
    await dialog(page)
      .locator('.body')
      .evaluate((el) => el.scrollTop),
  ).toBeGreaterThan(0);
  await expect(dialog(page).getByRole('heading', { name: /^History/ })).toBeInViewport({ ratio: 1 });
  await expect(dialog(page).getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 1 });
  await restore.last().click();
  const undo = dialog(page).getByRole('button', { name: 'Undo' });
  await expect(undo).toBeFocused();
  await expect(undo).toBeInViewport();
  await undo.click();
  await expect(undo).toHaveCount(0);
  await focusIn(page, 'dialog[open]');
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const width of [320, 768, 1024])
    test(`Settings' sections are 44 high at ${width}, on the page and in the window`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
      const heights = () =>
        page
          .getByRole('navigation', { name: 'Settings sections' })
          .getByRole('button')
          .evaluateAll((all) => all.map((b) => b.getBoundingClientRect().height));
      await app(page, "a.openSettings('look');");
      await expect(page.locator('#page').getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
      const onPage = await heights();
      expect(onPage).toHaveLength(11);
      expect(Math.min(...onPage)).toBeGreaterThanOrEqual(44);
      await app(page, 'a.settingsOpen = false;');
      await songs.toSong(page);
      await app(page, "a.openSettings('look');");
      await expect(dialog(page)).toBeVisible();
      const inWindow = await heights();
      expect(inWindow).toHaveLength(11);
      expect(Math.min(...inWindow)).toBeGreaterThanOrEqual(44);
    });
});
