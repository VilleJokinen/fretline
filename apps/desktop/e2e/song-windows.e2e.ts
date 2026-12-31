// The windows about one song, each doing its job from start to finish: New song, Tracks and tuning, History, Tags, and Join
// with a made-up server's answers (join.e2e.ts has a real one).
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBand, ROOM } from './fake-band.ts';
import { pickMore } from './modes.ts';
import * as songs from './songs.ts';

const app = (page: Page, code: string) => page.evaluate(`(async () => { const a = window.fretline; ${code} })()`) as Promise<any>;
const window_ = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name });
const RIFF = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

/** A song of one's own is open. */
async function own(page: Page): Promise<void> {
  await songs.start(page);
  await songs.importFile(page, { name: 'riff.json', mimeType: 'application/json', buffer: readFileSync(RIFF) });
  await expect.poll(() => app(page, 'return a.current?.source;')).toBe('imported');
}
/** Its next version, as another program or an earlier visit wrote it. */
const version = (page: Page, change: string) =>
  app(
    page,
    `const now = await a.library.read(a.current.id);
     const song = JSON.parse(typeof now.data === 'string' ? now.data : new TextDecoder().decode(now.data));
     const revision = song.meta.revision ?? 1;
     (${change})(song);
     Object.assign(song.meta, { revision: revision + 1, updatedBy: 'user', updatedAt: new Date().toISOString() });
     await a.library.saveSong(a.current.id, JSON.stringify(song), revision, false);`,
  );

test('New song: a bass with a dropped tuning in 3/4, seen as empty tab first and then in the song', async ({ page }) => {
  await songs.start(page);
  await songs.show(page);
  await page.getByRole('button', { name: 'New song' }).click();
  const dialog = window_(page, 'New song');
  const tab = dialog.getByRole('img', { name: /^Empty tab/ });
  await expect(tab).toHaveAccessibleName('Empty tab: 6 strings, E B G D A E from the top down, 4/4, 120 BPM, 16 bars');
  const height = (await dialog.boundingBox())!.height;
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Low Waltz');
  await dialog.getByRole('group', { name: 'Instrument' }).getByRole('button', { name: 'Bass' }).click();
  await dialog.getByRole('group', { name: 'Strings' }).getByRole('button', { name: '5' }).click();
  await expect(tab).toHaveAccessibleName(/^Empty tab: 5 strings, G D A E B /);
  await dialog.getByRole('group', { name: 'Strings' }).getByRole('button', { name: '4' }).click();
  await dialog.getByLabel('Tuning').selectOption('Drop C#');
  await dialog.getByLabel('Meter').selectOption('3/4');
  await dialog.getByRole('button', { name: 'Speed: one more' }).click();
  await dialog.getByRole('spinbutton', { name: 'Bars' }).fill('3');
  await dialog.getByRole('spinbutton', { name: 'Bars' }).blur();
  await expect(tab).toHaveAccessibleName('Empty tab: 4 strings, F♯ C♯ G♯ C♯ from the top down, 3/4, 121 BPM, 3 bars');
  await expect(tab.locator('.string')).toHaveCount(4);
  await expect(tab.locator('.pulse')).toHaveCount(9);
  // Nothing moves under the pointer while it is filled in.
  expect((await dialog.boundingBox())!.height).toBe(height);
  await dialog.getByRole('button', { name: 'Create song' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => app(page, 'return a.editing;'), { timeout: 15_000 }).toBe(true);
  expect(
    await app(
      page,
      'const s = a.editSong; return [s.meta.title, s.tempo, s.timeSignature, s.tracks[0].tuning, s.sections[0].bars.length];',
    ),
  ).toEqual(['Low Waltz', 121, [3, 4], ['F#2', 'C#2', 'G#1', 'C#1'], 3]);
  expect(await app(page, 'return a.player.trackTuning(0).length;')).toBe(4);
});

test('Tracks and tuning: Esc leaves a tuning by hand first, then the window; the edited track says why it stays', async ({ page }) => {
  await own(page);
  await app(page, "a.updateSettings((s) => (s.display.tabEditor = true)); a.setMode('edit', 0);");
  await expect.poll(() => app(page, 'return a.editing;'), { timeout: 15_000 }).toBe(true);
  await pickMore(page, 'Tracks and tuning');
  const dialog = window_(page, 'Tracks and tuning');
  await expect(dialog.getByRole('button', { name: 'Remove Rhythm Guitar' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Remove Rhythm Guitar' })).toHaveAccessibleDescription(/You are editing this track/);
  await dialog.getByLabel('Rhythm Guitar tuning').selectOption('Another tuning');
  const sixth = dialog.getByLabel('Rhythm Guitar string 6');
  await sixth.fill('H2');
  await expect(dialog.getByText('String 6: write a pitch like E2 or F#3.')).toBeVisible();
  await sixth.press('Escape');
  await expect(sixth).toHaveCount(0);
  await expect(dialog).toBeVisible();
  expect(await app(page, 'return a.editSong.tracks[0].tuning[5];')).toBe('C#2');
  await dialog.getByLabel('Rhythm Guitar capo').selectOption('Capo 3');
  expect(await app(page, 'return a.editSong.tracks[0].capo;')).toBe(3);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('Harmonize: Esc goes back from the question about the key, then closes; the harmony is one new track', async ({ page }) => {
  await own(page);
  await app(page, "a.updateSettings((s) => (s.display.tabEditor = s.display.harmonize = true)); a.setMode('edit', 0);");
  await expect.poll(() => app(page, 'return a.editing;'), { timeout: 15_000 }).toBe(true);
  const before = await app(page, 'return a.editSong.tracks.length;');
  await app(page, 'a.openHarmonize();');
  const dialog = window_(page, 'Harmonize');
  const question = window_(page, 'Save the key and chords in the song?');
  const key = dialog.getByLabel(/^Key of /).first();
  await key.fill('Gm');
  await dialog.getByRole('button', { name: 'Harmonize', exact: true }).click();
  await expect(question.getByRole('button', { name: 'Save in the song' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(key).toHaveValue('Gm');
  await dialog.getByRole('button', { name: 'Harmonize', exact: true }).click();
  await question.getByRole('button', { name: 'This harmony only' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect.poll(() => app(page, 'return a.editSong.tracks.length;')).toBe(before + 1);
  expect(await app(page, 'return a.editSong.key ?? null;')).toBe(null);
});

test('History names what each version changed, restores one, and takes that back', async ({ page }) => {
  await own(page);
  await version(page, '(s) => (s.sections[0].bars[0].tracks.gtr = { beats: [{ d: 1, notes: [{ s: 1, f: 12 }] }] })');
  await version(page, "(s) => { s.tempo = 99; s.meta.title = 'Slower Tide'; }");
  await version(page, "(s) => s.tracks.push({ id: 'organ', name: 'Organ', kind: 'keys' })");
  await app(page, 'await a.openHistory();');
  const dialog = window_(page, /^History/);
  const row = (n: number) => dialog.getByRole('listitem').filter({ hasText: `version ${n}` });
  await expect(row(4)).toContainText('Added Organ');
  await expect(row(4)).toContainText('Current');
  await expect(row(3)).toContainText('Speed 140 to 99 BPM; named “Slower Tide”');
  await expect(row(2)).toContainText('Rhythm Guitar in bar 1 of Riff');
  await expect(row(1)).toContainText('The first version');
  await row(1).getByRole('button', { name: 'Restore version 1' }).click();
  await expect(row(5)).toContainText('Current');
  await expect(row(5)).toContainText('Removed Organ; Rhythm Guitar in bar 1');
  expect(await app(page, 'return JSON.parse(new TextDecoder().decode((await a.library.read(a.current.id)).data)).tempo;')).toBe(140);
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(row(6)).toContainText('Current');
  expect(await app(page, 'return JSON.parse(new TextDecoder().decode((await a.library.read(a.current.id)).data)).tempo;')).toBe(99);
  await expect(dialog.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
});

test('Tags: typed, and those of other songs with one press', async ({ page }) => {
  await own(page);
  await app(page, "await a.setSongTags(a.current, ['warm-up']);");
  await app(page, 'a.tagsEntry = a.entries.find((e) => e.id === a.current.id);');
  const dialog = window_(page, 'Tags for Low Tide Chug');
  const field = dialog.getByLabel('Tags', { exact: true });
  await expect(field).toHaveValue('warm-up');
  await expect(field).toBeFocused();
  const mine = dialog.getByRole('button', { name: 'warm-up' });
  await expect(mine).toHaveAttribute('aria-pressed', 'true');
  await mine.click();
  await expect(field).toHaveValue('');
  await field.fill('gig in May, #riff');
  await mine.click();
  await expect(field).toHaveValue('gig in May, riff, warm-up');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => app(page, 'return a.entries.find((e) => e.id === a.current.id).tags;'))
    .toEqual(['gig in May', 'riff', 'warm-up']);
});

test.describe('Join says what is wrong and has the button that helps', () => {
  const SERVER = 'http://127.0.0.1:9';
  const link = (room: string) =>
    `https://example.com/?invite#s=${encodeURIComponent(SERVER)}&r=${room}&i=${'x'.repeat(24)}&n=Mika&t=Low+Ceiling`;
  const signIn =
    "a.account.session = async () => null; a.account.status = 'signedIn'; a.updateSettings((s) => (s.profile.name = 'Robin'));";

  test('a link that isn’t one, no connection, and one that has ended', async ({ page }) => {
    let answer = { status: 403, json: { error: 'This invite has expired or been used up.' } };
    await page.route(`${SERVER}/**`, (route) => route.fulfill({ ...answer, headers: { 'Access-Control-Allow-Origin': '*' } }));
    await songs.start(page);
    await app(page, signIn);
    await songs.join(page);
    const dialog = window_(page, /^Join/);
    const field = dialog.getByRole('textbox', { name: 'Invite link' });
    await expect(field).toBeFocused();
    await field.fill('https://example.com/nothing');
    await expect(field).toHaveAccessibleDescription(/That isn’t an invite link/);
    await expect(dialog.getByRole('button', { name: 'Join', exact: true })).toBeDisabled();
    await field.fill(link('c'.repeat(64)));
    await expect(dialog.getByRole('heading', { name: 'Join Mika’s band' })).toBeVisible();

    await app(page, 'a.online = false;');
    await expect(dialog.getByRole('alert')).toContainText('You’re offline');
    await expect(dialog.getByRole('button', { name: 'Join', exact: true })).toBeDisabled();
    await app(page, 'a.online = true;');

    await dialog.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText(
      'This link has ended. A link lets up to 10 people in, for a week. Ask Mika for a new one.',
    );
    const other = dialog.getByRole('button', { name: 'Use another link' });
    await expect(other).toBeFocused();
    await other.click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('');
    await expect(dialog.getByRole('alert')).toHaveCount(0);

    answer = { status: 404, json: { error: 'No such room.' } };
    await field.fill(link('d'.repeat(64)));
    await field.press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('This band isn’t there any more.');
  });

  test('in the band already: it opens the song instead', async ({ page }) => {
    await fakeBand(page);
    await songs.start(page);
    await songs.join(page);
    const dialog = page.locator('dialog[open]');
    await dialog.getByRole('textbox', { name: 'Invite link' }).fill(link(ROOM));
    await expect(dialog.getByRole('heading', { name: 'You’re in Mika’s band already' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Open Low Ceiling' }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => app(page, 'return a.current?.title;')).toBe('Low Ceiling');
  });
});
