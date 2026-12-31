// Questions inside windows: Escape answers them without closing the window. Also what sharing says after
// Bands has ended, and closing the desktop window with unsent shared edits (through the close hook).
// Needs the local sync server.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, device, shareSong, signIn } from './accounts.ts';
import { editTrack, openSettings } from './modes.ts';
import { setBands, SYNC_E2E, SYNC_URL } from './sync.ts';
import * as songs from './songs.ts';

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');
// One at a time: each test reads and writes the server's database from outside.
test.describe.configure({ mode: 'default' });

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const DAY = 86_400_000;
const mail = (who: string) => `${who}-${Date.now().toString(36)}@example.test`;

async function importSong(p: Page, title: string) {
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = title;
  await songs.importFile(p, { name: `${title}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(p, (a) => a.current?.title)).toBe(title);
}

async function share(p: Page, title: string) {
  await shareSong(p, title);
  await expect.poll(() => app(p, (a) => `${a.current?.source} ${a.shared.state}`), { timeout: 15_000 }).toBe('shared online');
}

/** A signed-in account with Bands, trusting the local server's certificate as dev builds do. */
async function subscriber(p: Page, email: string) {
  await signIn(p, email);
  setBands(email, Date.now() + 30 * DAY);
  await app(p, (a) => ((a.account.o.dev = true), a.account.refresh(true)));
  await expect.poll(() => app(p, (a) => a.account.bandsUntil)).toBeGreaterThan(Date.now());
}

test('Escape answers the question and leaves Settings open', async ({ browser }) => {
  test.setTimeout(60_000);
  const p = await device(browser, 'Ville');
  await importSong(p, 'Asked');
  await subscriber(p, mail('asked'));
  await openSettings(p);
  const dialog = p.locator('dialog[open]');
  const section = (name: string) =>
    dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name, exact: true }).click();
  await section('Backup');
  await dialog.getByRole('button', { name: 'Back up now' }).click();
  await expect(dialog.getByText('1 song backed up')).toBeVisible();
  const sw = dialog.getByRole('switch', { name: /Back up my songs/ });
  const off = dialog.getByRole('group', { name: 'Turn off cloud backup' });

  await sw.click();
  await expect(off).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(off).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(sw).toBeFocused();
  await expect(sw).toBeChecked();

  await sw.click();
  await off.getByRole('button', { name: /delete copies/ }).click();
  await p.keyboard.press('Escape');
  await expect(dialog.getByRole('group', { name: 'Delete all copies' })).toBeHidden();
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Show the list' }).click();
  const del = dialog.getByRole('button', { name: 'Delete Asked from the backup' });
  await del.click();
  await p.keyboard.press('Escape');
  await expect(del).toBeFocused();
  await expect(dialog).toBeVisible();

  await section('Account and plan');
  await dialog.getByRole('button', { name: 'Delete account' }).click();
  await dialog.getByRole('button', { name: 'Mail me a code to delete it' }).click();
  await expect(dialog.getByLabel('Delete code')).toBeFocused();
  await p.keyboard.press('Escape');
  await expect(dialog.getByLabel('Delete code')).toBeHidden();
  await expect(dialog).toBeVisible();

  // With nothing asked, Escape goes back to the section, and then closes Settings as before.
  await dialog.getByRole('button', { name: 'Back to Account and plan' }).focus();
  await p.keyboard.press('Escape');
  await expect(dialog.getByRole('button', { name: 'Delete account' })).toBeFocused();
  await section('Backup');
  await sw.focus();
  await p.keyboard.press('Escape');
  await expect(p.locator('dialog[open]')).toHaveCount(0);
  await p.context().close();
});

test('after Bands ends, sharing into the band says so before the button', async ({ browser }) => {
  const p = await device(browser, 'Ville');
  const email = mail('lapsed');
  await subscriber(p, email);
  await importSong(p, 'First');
  await share(p, 'First');
  await p.keyboard.press('Escape');
  setBands(email, null);
  await app(p, (a) => a.account.refresh(true));
  await importSong(p, 'Second');
  await songs.menu(p, 'Second', 'Share');
  const dialog = p.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Share it with a band' }).click();
  await expect(dialog.getByText('Your Bands has ended, so this band is read-only.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Add to your band' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Renew Bands' })).toBeEnabled();
  setBands(email, Date.now() + 30 * DAY);
  await dialog.getByRole('button', { name: 'I have Bands, check again' }).click();
  await expect(dialog.getByRole('button', { name: 'Add to your band' })).toBeEnabled();
  await p.context().close();
});

test('desktop: closing with an unsent shared edit is refused, then let through', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await context.addInitScript(() => {
    (window as any).__fretlineTestBeforeClose = (fn: () => Promise<boolean>) => ((window as any).closeWindow = fn);
  });
  const p = await context.newPage();
  await songs.start(p);
  await p.evaluate(
    (url) =>
      (window as any).fretline.updateSettings(
        (s: any) => ((s.display.tabEditor = true), (s.sharing.server = url), (s.profile.name = 'Ville')),
      ),
    SYNC_URL,
  );
  const close = () => p.evaluate(() => (window as any).closeWindow() as Promise<boolean>);
  await subscriber(p, mail('closing'));
  await importSong(p, 'Closing');
  await share(p, 'Closing');
  await p.keyboard.press('Escape');
  expect(await close()).toBe(true);

  await editTrack(p);
  await p.evaluate(() => ((window as any).fretline.shared.conn.ws.send = () => {}));
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('7');
  await expect.poll(() => app(p, (a) => a.shared.unsentEdits)).toBeGreaterThan(0);
  expect(await close()).toBe(false);
  await expect.poll(() => app(p, (a) => a.toast)).toContain('haven’t reached the band');
  expect(await close()).toBe(true);

  // Once the message has gone, the next close asks again: the edit at stake may be another one.
  await app(p, (a) => a.dismissToast());
  expect(await close()).toBe(false);
  expect(await close()).toBe(true);
  await context.close();
});

test('Escape on removing a bandmate keeps the invite window open', async ({ browser }) => {
  test.setTimeout(60_000);
  const owner = await device(browser, 'Ville');
  const mate = await device(browser, 'Mate');
  await subscriber(owner, mail('keeper'));
  await signIn(mate, mail('mate'));
  await importSong(owner, 'Together');
  await share(owner, 'Together');
  await expect.poll(() => app(owner, (a) => a.shared.link)).toBeTruthy();
  const link = await app<string>(owner, (a) => a.shared.link);
  await songs.join(mate);
  await mate.getByRole('textbox', { name: 'Invite link' }).fill(link);
  await mate.getByRole('button', { name: 'Join', exact: true }).click();
  const dialog = owner.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Who can edit' }).click();
  for (const name of ['Remove Mate', 'Make Mate the owner']) {
    await dialog.getByRole('button', { name }).click();
    await expect(dialog.getByRole('button', { name: 'No', exact: true })).toBeFocused();
    await owner.keyboard.press('Escape');
    await expect(dialog.getByRole('button', { name })).toBeVisible();
  }
  await owner.context().close();
  await mate.context().close();
});
