// Joining a band against the local sync server: a link that was taken back, being in the band already, being taken out of it
// and let in again, and a band whose plan has ended. Runs in CI, locally with E2E_SYNC=1.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, device, shareSong, signIn } from './accounts.ts';
import { setBands, SYNC_E2E } from './sync.ts';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');

const dialog = (p: Page) => p.locator('dialog[open]');
async function paste(p: Page, link: string) {
  if (!(await dialog(p).count())) await songs.join(p);
  await dialog(p).getByRole('textbox', { name: 'Invite link' }).fill(link);
}
const press = (p: Page, name: string | RegExp) => dialog(p).getByRole('button', { name, exact: true }).click();

test('a link taken back, joining, being in it already, taken out and let in again, and a plan that has ended', async ({ browser }) => {
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const mail = (who: string) => `join-${who}-${run}@example.test`;
  const owner = await device(browser, 'Olli');
  await songs.importFile(owner, { name: 'band.json', mimeType: 'application/json', buffer: readFileSync(FIXTURE) });
  await expect.poll(() => app(owner, (a) => a.current?.source)).toBe('imported');
  await signIn(owner, mail('owner'));
  setBands(mail('owner'), Date.now() + 864e5);
  await app(owner, (a) => ((a.account.o.dev = true), a.account.refresh(true)));
  await shareSong(owner, await app<string>(owner, (a) => a.current.title));
  await expect.poll(() => app(owner, (a) => a.shared.state), { timeout: 15_000 }).toBe('online');
  const newLink = async () => {
    await app(owner, async (a) => ((a.shared.links = new Map()), await a.shared.newLink(a.shared.conn.shared.id)));
    return app<string>(owner, (a) => a.shared.link);
  };
  const dead = await newLink();
  await app(owner, async (a) => {
    await a.shared.loadInvites();
    for (const i of a.shared.invites) await a.shared.revokeInvite(i.id);
  });
  const link = await newLink();
  expect(link).not.toBe(dead);

  const mate = await device(browser, 'Mate');
  await signIn(mate, mail('mate'));
  await paste(mate, dead);
  await expect(dialog(mate).getByRole('heading', { name: 'Join Olli’s band' })).toBeVisible();
  await press(mate, 'Join');
  await expect(dialog(mate).getByRole('alert')).toContainText('This link has ended.');
  await press(mate, 'Use another link');
  await paste(mate, link);
  await press(mate, 'Join');
  await expect.poll(() => app(mate, (a) => a.shared.state), { timeout: 15_000 }).toBe('online');

  // The same link again.
  await paste(mate, link);
  await expect(dialog(mate).getByRole('heading', { name: 'You’re in Olli’s band already' })).toBeVisible();
  await press(mate, /^Open /);
  await expect.poll(() => app(mate, (a) => a.shared.state), { timeout: 15_000 }).toBe('online');

  // Taken out by the owner, which ends every link there was; a new one lets the mate in again.
  await app(owner, async (a) => a.shared.removeMember(a.shared.members.find((m: any) => m.name === 'Mate').id));
  await expect.poll(() => app(mate, (a) => a.shared.state), { timeout: 15_000 }).toBe('gone');
  await paste(mate, link);
  await expect(dialog(mate).getByRole('heading', { name: 'Join Olli’s band' })).toBeVisible();
  await press(mate, 'Join');
  await expect(dialog(mate).getByRole('alert')).toContainText(
    'This link has ended. A link lets up to 10 people in, for a week. Ask Olli for a new one.',
  );
  await press(mate, 'Use another link');
  const newer = await newLink();
  await paste(mate, newer);
  await press(mate, 'Join');
  await expect(dialog(mate)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => app(mate, (a) => a.shared.state), { timeout: 15_000 }).toBe('online');

  // Its owner's plan ends: nobody new can come in, and the window says whose turn it is.
  setBands(mail('owner'), Date.now() - 40 * 864e5);
  const late = await device(browser, 'Late');
  await signIn(late, mail('late'));
  await paste(late, newer);
  await press(late, 'Join');
  await expect(dialog(late).getByRole('alert')).toContainText('Nobody new can join this band now. Its plan has ended.');
  await expect(dialog(late).getByRole('button', { name: 'Try again' })).toBeVisible();
});
