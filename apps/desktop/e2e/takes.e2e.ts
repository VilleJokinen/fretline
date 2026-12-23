// A phone has no Tracks view: the open song's takes are listened to and deleted in the Takes sheet.
// Records with Chromium's fake microphone. The shared-song test needs the local sync server.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, device, shareSong, signIn } from './accounts.ts';
import { setBands, SYNC_E2E } from './sync.ts';

const PHONE = { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true };
const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  },
});

/** Record a little over a second once the song can play. The first try must work, a just-changed song included. */
async function quickTake(page: Page) {
  await expect.poll(() => app(page, (a) => [!!a.score, a.soundFontReady, a.rec.status].join()), { timeout: 15_000 }).toBe('true,true,idle');
  await page.waitForTimeout(500);
  await app(page, (a) => a.toggleRecording());
  await expect.poll(() => app(page, (a) => [a.playing, a.rec.status, a.rec.message, a.toast].join('|'))).toMatch(/^true\|recording/);
  await page.waitForTimeout(1500);
  await app(page, (a) => a.toggleRecording());
  await expect.poll(() => app(page, (a) => a.rec.status), { timeout: 15_000 }).toBe('idle');
}
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Takes' });
const menu = async (page: Page, item: RegExp) => {
  await page.locator('.topbar button').last().click();
  await page.getByRole('dialog').getByRole('button', { name: item }).click();
};
const takes = (page: Page) => app<number>(page, (a) => a.mixer.reduce((n: number, t: any) => n + a.rec.takesOf(t.index).length, 0));

async function importSong(page: Page) {
  await page.waitForFunction(() => (window as any).fretline?.score);
  const chooser = page.waitForEvent('filechooser');
  if (!(await page.locator('.library').isVisible())) await page.locator('.topbar button').first().click();
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'takes.json', mimeType: 'application/json', buffer: readFileSync(FIXTURE) });
  await expect.poll(() => app(page, (a) => a.current?.source === 'imported' && !!a.score && a.soundFontReady)).toBe(true);
}

async function record(page: Page) {
  const before = await takes(page);
  await menu(page, /^Record a take/);
  await expect.poll(() => app(page, (a) => a.rec.status)).toBe('recording');
  await page.waitForTimeout(1200);
  await page.getByRole('group', { name: 'Recording' }).getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => takes(page)).toBe(before + 1);
}

test.describe('on a phone', () => {
  test.use(PHONE);

  test('record, listen, delete, undo, and Back closes the list', async ({ page }) => {
    await page.goto('/');
    await importSong(page);
    // No takes, no button.
    await page.locator('.topbar button').last().click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Record a take' })).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', { name: /^Takes/ })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await record(page);
    await page.locator('.toast').getByRole('button', { name: 'Show takes' }).click();
    await expect(sheet(page)).toBeVisible();
    for (const b of await sheet(page).getByRole('button').all()) {
      const box = (await b.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }

    await sheet(page)
      .getByRole('button', { name: /^Listen to Take 1/ })
      .click();
    await expect.poll(() => app(page, (a) => [a.playing, a.rec.replaced.size])).toEqual([true, 1]);
    await sheet(page)
      .getByRole('button', { name: /^Pause Take 1/ })
      .click();
    await expect.poll(() => app(page, (a) => a.playing)).toBe(false);
    await sheet(page)
      .getByRole('button', { name: /^Play the synth instead/ })
      .click();
    await expect.poll(() => app(page, (a) => a.rec.replaced.size)).toBe(0);

    await sheet(page)
      .getByRole('button', { name: /^Delete Take 1/ })
      .click();
    await expect(sheet(page)).toContainText('This song has no takes.');
    await expect.poll(() => takes(page)).toBe(0);
    await sheet(page).getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => takes(page)).toBe(1);

    await page.goBack();
    await expect(sheet(page)).toBeHidden();
    await menu(page, /^Takes/);
    await expect(sheet(page)).toBeVisible();
    // The sheet's history entry is made just after it opens (platform/backCloses.ts).
    await page.waitForTimeout(300);
    await page.goBack();
    await expect(sheet(page)).toBeHidden();
  });
});

test('in a shared song a bandmate deletes only their own take, for everyone', async ({ browser }) => {
  test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');
  test.setTimeout(90_000);
  const run = Date.now().toString(36);
  const owner = await device(browser, 'Olli');
  await importSong(owner);
  await signIn(owner, `takes-owner-${run}@example.test`);
  setBands(`takes-owner-${run}@example.test`, Date.now() + 864e5);
  await app(owner, (a) => ((a.account.o.dev = true), a.account.refresh(true)));
  await shareSong(owner, await app<string>(owner, (a) => a.current.title));
  await expect.poll(() => app(owner, (a) => a.shared.state), { timeout: 15_000 }).toBe('online');
  await app(owner, (a) => a.shared.invite(a.shared.conn.shared.id));
  await expect.poll(() => app(owner, (a) => a.shared.link)).toBeTruthy();
  const link = await app<string>(owner, (a) => a.shared.link);
  await owner.keyboard.press('Escape');
  await owner.context().grantPermissions(['microphone']);
  await quickTake(owner);
  await expect.poll(() => takes(owner)).toBe(1);

  const mate = await device(browser, 'Mate');
  await signIn(mate, `takes-mate-${run}@example.test`);
  await mate.locator('.library').getByRole('button', { name: 'Join…' }).click();
  await mate.getByRole('textbox', { name: 'Invite link' }).fill(link);
  await mate.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => app(mate, (a) => a.shared.state), { timeout: 15_000 }).toBe('online');
  await mate.context().grantPermissions(['microphone']);
  await mate.setViewportSize(PHONE.viewport);
  await expect.poll(() => takes(mate), { timeout: 15_000 }).toBe(1);
  await app(mate, (a) => (a.takesOpen = true));
  await expect(sheet(mate)).toContainText('recorded by Olli');
  await expect(sheet(mate)).toContainText('Only they or the song’s owner can delete it.');
  await expect(sheet(mate).getByRole('button', { name: /^Delete/ })).toHaveCount(0);
  await mate.keyboard.press('Escape');

  await quickTake(mate);
  await expect.poll(() => takes(owner), { timeout: 15_000 }).toBe(2);
  await app(mate, (a) => (a.takesOpen = true));
  await expect(sheet(mate)).toContainText('Deleting removes it for everyone, with no undo.');
  // Two steps: the first tap asks, No and Escape back out, and nothing is gone before Yes.
  const del = sheet(mate).getByRole('button', { name: /^Delete Take/ });
  const question = sheet(mate).getByRole('group', { name: /^Delete Take \d for everyone\?$/ });
  const no = sheet(mate).getByRole('button', { name: /^No, keep Take/ });
  await del.click();
  await expect(question).toContainText('Delete for everyone?');
  await expect(no).toBeFocused();
  await no.click();
  await expect(question).toHaveCount(0);
  await expect(del).toBeFocused();
  await del.click();
  await mate.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(sheet(mate)).toBeVisible();
  await expect(del).toBeFocused();
  // A question left open is gone the next time the sheet opens.
  await del.click();
  await sheet(mate).getByRole('button', { name: 'Close' }).click();
  await expect(sheet(mate)).toBeHidden();
  await mate.waitForTimeout(100);
  await app(mate, (a) => (a.takesOpen = true));
  await expect(question).toHaveCount(0);
  expect(await takes(owner)).toBe(2);
  await del.click();
  await sheet(mate)
    .getByRole('button', { name: /^Yes, delete Take/ })
    .click();
  await expect.poll(() => takes(owner), { timeout: 15_000 }).toBe(1);
  // The Tracks view on a wide screen asks the same.
  await app(owner, (a) => a.setMode('tracks'));
  await owner
    .getByRole('button', { name: /Take \d/ })
    .first()
    .click();
  const inspector = owner.locator('.take-inspector');
  await inspector.getByRole('button', { name: /^Delete take/ }).click();
  await expect(inspector.getByRole('group', { name: /for everyone\?$/ })).toBeVisible();
  await inspector.getByRole('button', { name: /^No, keep/ }).click();
  expect(await takes(owner)).toBe(1);
  await owner.context().close();
  await mate.context().close();
});
