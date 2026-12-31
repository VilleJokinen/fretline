// Co-op editing with accounts (docs/28, docs/29) in separate browser contexts, one per account or
// device, against the local sync server from e2e/sync.ts (started by playwright.config.ts: always in
// CI, locally with E2E_SYNC=1). Sign-in codes come from the server's dev mail log; Bands is set in its
// local D1 database, as a purchase would. One story in order: a failure skips the steps after it.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { editTrack, toPlay } from './modes.ts';
import { app, device, openSettings, shareSong, signIn, whoCanEdit } from './accounts.ts';
import { setBands, SYNC_E2E } from './sync.ts';
import * as songs from './songs.ts';

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');
test.describe.configure({ mode: 'serial' });

const DAY = 86_400_000;
const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const TITLE = 'Coop E2E';
/** Unique per run, so a reused server or a retry never meets yesterday's accounts. */
const run = Date.now().toString(36);
const mail = (who: string) => `${who}-${run}@example.test`;
const shot = (p: Page, name: string) =>
  process.env.SCREENSHOTS ? p.screenshot({ path: join(process.env.SCREENSHOTS, `${name}.png`) }) : Promise.resolve();

const fretAt = (p: Page, beat: number, string: number) =>
  app(p, (a) => a.songData?.sections[0].bars[0].tracks.gtr.beats).then((b: any) => b?.[beat]?.notes.find((n: any) => n.s === string)?.f);

/** The owner's Share dialog for the open song, with a fresh invite link. */
async function inviteLink(p: Page): Promise<string> {
  await app(p, (a) => a.shared.invite(a.shared.conn.shared.id));
  await expect.poll(() => app(p, (a) => a.shared.link)).toBeTruthy();
  const link = await app<string>(p, (a) => a.shared.link);
  await p.keyboard.press('Escape');
  return link;
}

async function joinWith(p: Page, link: string) {
  await songs.join(p);
  await p.getByRole('textbox', { name: 'Invite link' }).fill(link);
  await p.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => app(p, (a) => `${a.current?.title} ${a.shared.state}`), { timeout: 15_000 }).toBe(`${TITLE} online`);
}

/** Open the shared song (after a reload, once the library has loaded). */
async function openShared(p: Page) {
  await expect.poll(() => app(p, (a) => a.listed.some((e: any) => e.source === 'shared')), { timeout: 15_000 }).toBe(true);
  await app(p, async (a) => a.open(a.listed.find((e: any) => e.source === 'shared')));
}

const role = (p: Page) => app<string | undefined>(p, (a) => a.shared.members.find((m: any) => m.id === a.shared.myId)?.role);

let owner: Page; // Ville: buys Bands, makes the room
let band: Page; // Bandmate: joins, becomes the owner
let guest: Page; // Guest: joins, is removed
let band2: Page; // Bandmate's second device

test.beforeAll(async ({ browser }) => {
  owner = await device(browser, 'Ville');
  band = await device(browser, 'Bandmate');
  guest = await device(browser, 'Guest');
});
test.afterAll(async () => {
  for (const p of [owner, band, guest, band2]) await p?.context().close();
});

test('sign in with an emailed code', async () => {
  await signIn(owner, mail('ville'));
  await signIn(band, mail('band'));
  await signIn(guest, mail('guest'));
  expect(await app(owner, (a) => a.account.email)).toBe(mail('ville'));
});

test('making a band room needs Bands; with Bands the song goes shared', async () => {
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = TITLE;
  await songs.importFile(owner, { name: 'coop.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(owner, (a) => a.current?.title)).toBe(TITLE);

  // This build can't check the dev server's certificate, so the server's 402 is what shows the Bands step.
  await shareSong(owner, TITLE);
  const dialog = owner.locator('dialog[open]');
  await expect(dialog.getByText('Sharing songs with your band needs Bands.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Share and get invite link' })).toHaveCount(0);
  await app(owner, (a) => (a.share = null));
  expect(await app(owner, (a) => a.current?.source)).not.toBe('shared');

  // Bought meanwhile: opening the dialog again fetches the account's plan, and sharing works.
  setBands(mail('ville'), Date.now() + 30 * DAY);
  await shareSong(owner, TITLE);
  await expect.poll(() => app(owner, (a) => `${a.current?.source} ${a.shared.state}`), { timeout: 15_000 }).toBe('shared online');
  await expect.poll(() => app(owner, (a) => a.shared.link)).toBeTruthy();
  expect(await role(owner)).toBe('owner');
  await owner.keyboard.press('Escape');
});

test('an invited account joins', async () => {
  await joinWith(band, await inviteLink(owner));
  await expect.poll(() => app(owner, (a) => a.shared.online.length)).toBe(2);
  expect(await role(band)).toBe('editor');
  // The owner sees them in People.
  await whoCanEdit(owner, TITLE);
  await expect(owner.locator('dialog[open]').getByText('Bandmate', { exact: true })).toBeVisible();
  // Back to the ways to share, and out.
  await owner.keyboard.press('Escape');
  await owner.keyboard.press('Escape');
});

test('live edits converge', async () => {
  await editTrack(owner);
  await owner.keyboard.press('ArrowDown');
  await owner.keyboard.press('7');
  await expect.poll(() => fretAt(band, 0, 2)).toBe(7);

  await editTrack(band);
  await band.keyboard.press('ArrowRight');
  await band.keyboard.press('ArrowDown');
  await band.keyboard.press('ArrowDown');
  await band.keyboard.press('5');
  await expect.poll(() => fretAt(owner, 1, 3)).toBe(5);
  // Both end on the same song.
  await expect
    .poll(async () => JSON.stringify(await app(owner, (a) => a.songData.sections)))
    .toBe(JSON.stringify(await app(band, (a) => a.songData.sections)));
  await toPlay(owner);
  await toPlay(band);
});

test('the song list’s summary of a shared song follows a bandmate’s edits', async () => {
  const bars = (p: Page) => app<number | null>(p, (a) => a.summaries.of(a.current.id)?.bars ?? null);
  await expect.poll(() => bars(owner)).toBeGreaterThan(0);
  const before = (await bars(owner))!;
  await editTrack(band);
  await app(band, (a) => a.runEdit({ kind: 'insertBar', where: 'after' }));
  await expect.poll(() => bars(owner)).toBeGreaterThan(before);
  await app(band, (a) => a.runEdit({ kind: 'undo' }));
  await expect.poll(() => bars(owner)).toBe(before);
  await toPlay(band);
});

test('a removed member keeps their last copy as a personal song', async () => {
  await joinWith(guest, await inviteLink(owner));
  await expect.poll(() => app(owner, (a) => a.shared.online.length)).toBe(3);
  await whoCanEdit(owner, TITLE);
  const dialog = owner.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Remove Guest' }).click();
  await dialog.getByRole('button', { name: 'Yes' }).click();
  await expect(dialog.getByText('Guest')).toHaveCount(0);
  // Back to the ways to share, and out.
  await owner.keyboard.press('Escape');
  await owner.keyboard.press('Escape');

  await expect
    .poll(() => app(guest, (a) => a.listed.some((e: any) => e.source !== 'shared' && e.title === 'Coop E2E (from shared)')), {
      timeout: 15_000,
    })
    .toBe(true);
  // The shared song leaves the list once the copy is saved.
  await expect.poll(() => app(guest, (a) => a.shared.list.length)).toBe(0);
  // They are told what happened and where their copy is.
  await expect(guest.getByText(`You’re no longer in the band for “${TITLE}”`, { exact: false })).toBeVisible();
  // Their copy has the band's edits.
  await app(guest, async (a) => a.open(a.listed.find((e: any) => e.title.endsWith('(from shared)'))));
  await expect.poll(() => fretAt(guest, 0, 2)).toBe(7);
});

test('the owner hands the room over', async () => {
  setBands(mail('band'), Date.now() + 30 * DAY);
  await whoCanEdit(owner, TITLE);
  const dialog = owner.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Make Bandmate the owner' }).click();
  await dialog.getByRole('button', { name: 'Yes' }).click();
  await expect.poll(() => role(owner)).toBe('editor');
  // Back to the ways to share, and out.
  await owner.keyboard.press('Escape');
  await owner.keyboard.press('Escape');
  await expect.poll(() => role(band)).toBe('owner');
  // Still editable for both: the new owner has Bands.
  expect(await app(owner, (a) => a.shared.editable)).toBe(true);
  // The new owner can invite; the old one no longer can remove anyone.
  expect(await inviteLink(band)).toContain('http');
  await whoCanEdit(owner, TITLE);
  await expect(owner.locator('dialog[open]').getByRole('button', { name: /^Remove / })).toHaveCount(0);
  // Back to the ways to share, and out.
  await owner.keyboard.press('Escape');
  await owner.keyboard.press('Escape');
});

test('the room is read-only once the owner’s Bands has lapsed', async () => {
  // Ended more than the 7-day grace ago. The rooms read it when a device connects.
  setBands(mail('band'), Date.now() - 8 * DAY);
  for (const p of [owner, band]) {
    await songs.reload(p);
    await openShared(p);
    await expect.poll(() => app(p, (a) => `${a.shared.state} ${a.shared.readOnly}`), { timeout: 15_000 }).toBe('online true');
    expect(await app(p, (a) => a.shared.editable)).toBe(false);
    expect(await app(p, (a) => a.shared.blocker)).toContain('read-only until its owner renews Bands');
  }
  // The banner says so in words, with the next step: the owner renews, the others can copy.
  const ownerBanner = band.locator('#score [data-notice]');
  await expect(ownerBanner).toContainText('Your Bands has ended');
  await expect(ownerBanner.getByRole('button', { name: 'Renew Bands' })).toBeVisible();
  const memberBanner = owner.locator('#score [data-notice]');
  await expect(memberBanner).toContainText('Editing is paused The band’s subscription has ended.');
  await expect(memberBanner).toContainText('Bandmate can renew it.');
  await expect(memberBanner.getByRole('button', { name: 'Renew Bands' })).toHaveCount(0);
  await shot(owner, 'banner-read-only-member');
  // Share says the same on the band's card, and has the same way on.
  for (const [p, says, button] of [
    [band, 'Your Bands has ended', 'Renew Bands'],
    [owner, 'Bandmate can renew it', 'Make a copy'],
  ] as const) {
    await app(p, (a) => a.openShare());
    const card = p.locator('dialog[open]').getByRole('region', { name: /^With / });
    await expect(card).toContainText(says);
    await expect(card.getByRole('button', { name: button })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Copy invite link' })).toHaveCount(0);
    await p.keyboard.press('Escape');
  }
  // Playing, exporting and copying still work, for the owner and the members alike.
  for (const p of [owner, band]) {
    await app(p, (a) => a.openExport());
    const download = p.waitForEvent('download');
    await p
      .getByRole('dialog', { name: `Share ${TITLE}` })
      .getByRole('button', { name: 'Save as Guitar Pro' })
      .click();
    const d = await download;
    expect(d.suggestedFilename()).toBe(`${TITLE}.gp`);
    expect(
      readFileSync(await d.path())
        .subarray(0, 2)
        .toString(),
    ).toBe('PK');
  }
  await songs.menu(band, TITLE, 'Make a copy');
  await expect.poll(() => app(band, (a) => a.listed.some((e: any) => e.title === 'Coop E2E (copy)'))).toBe(true);
  // Renewing makes it editable again.
  setBands(mail('band'), Date.now() + 30 * DAY);
  await songs.reload(band);
  await openShared(band);
  await expect
    .poll(() => app(band, (a) => `${a.shared.state} ${a.shared.readOnly} ${a.shared.editable}`), { timeout: 15_000 })
    .toBe('online false true');
  await expect(band.locator('#score [data-notice]')).toHaveCount(0);
});

test('offline: the banner says what still works, and it reconnects when the network is back', async () => {
  // The banner's own code comes after the first paint, and this page was just reloaded: without a network it can't come any more.
  await expect(band.locator('#score .notices')).toBeAttached();
  // The socket is left as it is: without a network it looks open, and the app has to notice by itself.
  await band.context().setOffline(true);
  await expect.poll(() => app(band, (a) => a.shared.state), { timeout: 15_000 }).toBe('offline');
  const banner = band.locator('#score [data-notice]');
  await expect(banner).toContainText('Offline');
  await expect(banner).toContainText('You can play and practise. Editing waits for the connection.');
  await expect(banner).toContainText(/Trying again in \d+ s/);
  await expect(banner.getByRole('button', { name: 'Try now' })).toBeVisible();
  await shot(band, 'banner-offline');
  // The network comes back: it reconnects at once, without waiting out the backoff.
  await band.context().setOffline(false);
  await expect.poll(() => app(band, (a) => a.shared.state), { timeout: 5_000 }).toBe('online');
  await expect(banner).toHaveCount(0);
});

test('the band’s recordings are full: the banner says new takes stay here, and where to make room', async () => {
  // Filling 10 GB in a test is out of reach: a take upload answered 507 sets this.
  await app(band, (a) => (a.shared.quotaFull = true));
  const banner = band.locator('#score [data-notice]');
  await expect(banner).toContainText('Your band’s recordings are full');
  await expect(banner.getByRole('button', { name: 'Open Tracks' })).toBeVisible();
  await shot(band, 'banner-quota');
  await app(band, (a) => (a.shared.quotaFull = false));
});

test('sign out everywhere ends every device’s access', async ({ browser }) => {
  // A second device signs in and gets the band's song from the account.
  band2 = await device(browser, 'Bandmate laptop');
  await signIn(band2, mail('band'));
  await expect.poll(() => app(band2, (a) => a.shared.list.length), { timeout: 15_000 }).toBe(1);
  await openShared(band2);
  await expect.poll(() => app(band2, (a) => a.shared.state), { timeout: 15_000 }).toBe('online');

  const dialog = await openSettings(band, 'Account and plan');
  await dialog.getByRole('button', { name: 'Show' }).click();
  await dialog.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect.poll(() => app(band, (a) => a.account.status)).toBe('signedOut');
  await band.keyboard.press('Escape');

  // The other device's room key is revoked, and its session with it.
  await expect.poll(() => app(band2, (a) => a.shared.state), { timeout: 15_000 }).not.toBe('online');
  await app(band2, (a) => a.account.refresh(true));
  await expect.poll(() => app(band2, (a) => a.account.status)).toBe('signedOut');
  // Ville is still in the room and online.
  await expect.poll(() => app(owner, (a) => a.shared.state)).toBe('online');
});
