// A band's first time (docs/29): the owner shares a song from a signed-out app, signing in and
// meeting the Bands step inside the Share window; a bandmate with nothing installed opens
// the invite link in a browser, sees who invited them to what, signs in there and joins. Against
// the local sync server from e2e/sync.ts (CI, or locally with E2E_SYNC=1).
// SCREENSHOTS=<dir> saves each step as a PNG (for reviews).
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, device } from './accounts.ts';
import { clearRateLimits, lastCode, setBands, SYNC_E2E, SYNC_URL } from './sync.ts';
import * as songs from './songs.ts';

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const TITLE = 'First Rehearsal';
const run = Date.now().toString(36);
const mail = (who: string) => `${who}-${run}@example.test`;
const shot = (p: Page, name: string) =>
  process.env.SCREENSHOTS ? p.screenshot({ path: join(process.env.SCREENSHOTS, `${name}.png`) }) : Promise.resolve();

/** Sign in with the form inside the open dialog. */
async function signInHere(p: Page, email: string) {
  clearRateLimits();
  const dialog = p.locator('dialog[open]');
  const before = lastCode(email)?.count ?? 0;
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByRole('button', { name: 'Send code' }).click();
  await expect.poll(() => lastCode(email)?.count ?? 0, { timeout: 10_000 }).toBeGreaterThan(before);
  await dialog.getByLabel('Sign-in code').fill(lastCode(email)!.code);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect.poll(() => app(p, (a) => a.account.status)).toBe('signedIn');
}

test('start a band: explain, sign in, Bands, invite; the bandmate joins from the browser', async ({ browser }) => {
  test.setTimeout(90_000);
  const owner = await device(browser, 'Ville');
  await owner.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  // Without a song of their own to start with, the navigation says what is needed first.
  await songs.show(owner);
  await owner.getByRole('button', { name: 'Start or join a band' }).click();
  await expect(owner.getByRole('menuitem', { name: /^Start a band/ })).toContainText('write or import a song first');
  await expect(owner.getByRole('menuitem', { name: 'Join with a link' })).toBeVisible();
  await owner.keyboard.press('Escape');

  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = TITLE;
  await songs.importFile(owner, { name: 'first.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(owner, (a) => a.current?.title)).toBe(TITLE);

  // Start from the navigation: the window explains first and sends nothing yet. The name is known, so signing in is first.
  await songs.show(owner);
  await owner.getByRole('button', { name: 'Start or join a band' }).click();
  await owner.getByRole('menuitem', { name: `Start a band with ${TITLE}` }).click();
  const dialog = owner.locator('dialog[open]');
  await expect(dialog.getByRole('heading', { name: `Start a band with ${TITLE}` })).toBeVisible();
  await expect(dialog.getByText('Edit together, live.')).toBeVisible();
  await expect(dialog.getByText('€36 a year')).toBeVisible();
  await expect(dialog.getByRole('listitem').filter({ hasText: /Sign in|Bands|Share/ })).toHaveText([/Sign in/, /Bands/, /Share/]);
  await expect(dialog.getByRole('button', { name: 'Share and get invite link' })).toHaveCount(0);
  // One step back is the song's Share window, where the same button leads in again.
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: `Share ${TITLE}` })).toBeVisible();
  await dialog.getByRole('button', { name: 'Start a band with this song' }).click();
  await shot(owner, '1-start-signed-out');

  // Sign in right there; the Bands step follows, with the price and the way to get it. (The e2e build
  // is a production build: trust the local server's signing key as dev builds do, as plans.e2e.ts.)
  await signInHere(owner, mail('owner'));
  await app(owner, async (a) => ((a.account.o.dev = true), await a.account.refresh(true)));
  await expect(dialog.getByText('Sharing songs with your band needs Bands.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Get Bands' })).toBeEnabled();
  await shot(owner, '2-start-needs-bands');

  // Bought in the browser: "check again" picks it up and sharing goes ahead.
  setBands(mail('owner'), Date.now() + 30 * 86_400_000);
  await dialog.getByRole('button', { name: 'I have Bands, check again' }).click();
  await expect(dialog.getByText(`Signed in as ${mail('owner')}`)).toBeVisible();
  await dialog.getByRole('button', { name: 'Share and get invite link' }).click();

  // The window goes on with the band's song and its link: who it's from and what it is ride along in it; a message is
  // ready to paste.
  const invite = owner.getByRole('dialog', { name: `Share ${TITLE}` });
  await expect(invite.getByRole('textbox', { name: 'Invite link' })).toBeVisible();
  await expect.poll(() => app(owner, (a) => a.shared.link)).toBeTruthy();
  const link = await app<string>(owner, (a) => a.shared.link);
  expect(new URLSearchParams(link.slice(link.indexOf('#') + 1)).get('n')).toBe('Ville');
  await invite.getByRole('button', { name: 'Copy invite link' }).click();
  await expect(invite.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  expect(await owner.evaluate(() => navigator.clipboard.readText())).toBe(await app<string>(owner, (a) => a.shared.link));
  await invite.getByRole('button', { name: 'Copy a message for the group chat' }).click();
  await expect(invite.getByRole('button', { name: 'Message copied' })).toBeVisible();
  const message = await owner.evaluate(() => navigator.clipboard.readText());
  expect(message).toContain(`“${TITLE}”`);
  expect(message).toContain(link);
  expect(message).toContain('nothing to install');
  await shot(owner, '3-invite');
  await owner.keyboard.press('Escape');
  // The link is there as soon as the room is made; the live connection to it opens a moment later.
  await expect.poll(() => app(owner, (a) => `${a.current?.source} ${a.shared.state}`)).toBe('shared online');

  // The bandmate has never used the app: a fresh browser, no name, signed out, opens the link.
  const band = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await songs.start(band);
  await band.evaluate((url) => (window as any).fretline.updateSettings((s: any) => (s.sharing.server = url)), SYNC_URL);
  await band.goto(`/?invite${link.slice(link.indexOf('#'))}`);
  const join = band.locator('dialog[open]');
  await expect(join.getByRole('heading', { name: 'Join Ville’s band' })).toBeVisible();
  await expect(join.getByText(`Ville invited you to “${TITLE}”`)).toBeVisible();
  await expect(join.getByText('works right here in your browser')).toBeVisible();
  // No link to paste, no Join until signed in, and a name to give the band.
  await expect(join.getByRole('textbox', { name: 'Invite link' })).toHaveCount(0);
  await expect(join.getByRole('button', { name: 'Join', exact: true })).toHaveCount(0);
  await join.getByLabel('Your name in the band').fill('Mikko');
  await shot(band, '4-bandmate-opens-link');

  await signInHere(band, mail('mikko'));
  await join.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => app(band, (a) => `${a.current?.title} ${a.shared.state}`), { timeout: 15_000 }).toBe(`${TITLE} online`);
  // The owner sees Mikko by name.
  await expect.poll(() => app(owner, (a) => a.shared.members.map((m: any) => m.name).sort())).toEqual(['Mikko', 'Ville']);
  await shot(band, '5-bandmate-joined');

  // Another bandmate opens the same link on a phone. It can't edit, so nothing promises that; it plays
  // the song and leaves a note, which the others see.
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  await songs.start(phone);
  await phone.evaluate((url) => (window as any).fretline.updateSettings((s: any) => (s.sharing.server = url)), SYNC_URL);
  await phone.goto(`/?invite${link.slice(link.indexOf('#'))}`);
  const phoneJoin = phone.locator('dialog[open]');
  await expect(phoneJoin.getByText('Editing needs a tablet or a computer.')).toBeVisible();
  await phoneJoin.getByLabel('Your name in the band').fill('Sam');
  await signInHere(phone, mail('sam'));
  await phoneJoin.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => app(phone, (a) => `${a.current?.title} ${a.shared.state}`), { timeout: 15_000 }).toBe(`${TITLE} online`);
  const toast = phone.locator('.toast');
  await expect(toast).toContainText('Press play to hear the song');
  await expect(toast).not.toContainText('Press Edit');
  await shot(phone, '6-phone-joined');
  await toast.getByRole('button', { name: 'Add a note' }).click();
  await phone.getByRole('textbox', { name: 'New note' }).fill('Palm mute here?');
  await phone.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(phone.getByRole('list', { name: 'Open notes' })).toContainText('Palm mute here?');
  await shot(phone, '7-phone-note');
  await expect.poll(() => app(owner, (a) => a.shared.openNotes.map((n: any) => n.text))).toEqual(['Palm mute here?']);
  // Later the notes are in the phone's menu.
  await phone.getByRole('complementary').getByRole('button', { name: 'Close' }).click();
  await phone.getByRole('button', { name: 'More', exact: true }).click();
  await phone.getByRole('button', { name: /^Notes from the band/ }).click();
  await expect(phone.getByRole('list', { name: 'Open notes' })).toContainText('Palm mute here?');
  for (const p of [owner, band, phone]) await p.context().close();
});
