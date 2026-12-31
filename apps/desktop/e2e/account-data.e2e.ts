// Download my data and Delete account in Settings → Account and plan, against the local sync server
// (e2e/sync.ts): the file is readable, and the songs on the device stay. Runs in CI, locally with E2E_SYNC=1.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { app, device, openSettings, signIn } from './accounts.ts';
import { clearRateLimits, lastCode, sql, SYNC_E2E } from './sync.ts';
import * as songs from './songs.ts';

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');

const email = `data-${Date.now().toString(36)}@example.test`;

test('download my data, then delete the account: the songs stay', async ({ browser }) => {
  test.setTimeout(90_000);
  const p = await device(browser, 'Leaver');
  await signIn(p, email);
  const titles = () => app<string[]>(p, (a) => a.entries.map((e: any) => e.title).sort());
  await expect.poll(async () => (await titles()).length).toBeGreaterThan(0);
  const before = await titles();

  const dialog = await openSettings(p, 'Account and plan');
  const download = p.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download my data' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('account-data.json');
  const text = readFileSync(await file.path(), 'utf8');
  expect(text.split('\n').length).toBeGreaterThan(10);
  expect(JSON.parse(text)).toMatchObject({ account: { email }, sessions: [{}], rooms: [], backup: {} });

  await dialog.getByRole('button', { name: 'Delete account' }).click();
  await expect(dialog.getByText('Shared songs you own pass to')).toBeVisible();
  clearRateLimits();
  const mailed = lastCode(email)!.count;
  await dialog.getByRole('button', { name: 'Mail me a code to delete it' }).click();
  await expect.poll(() => lastCode(email)!.count).toBeGreaterThan(mailed);
  await dialog.getByLabel('Delete code').fill(lastCode(email)!.code);
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await expect(dialog.getByText('Your account is deleted. Your songs are still here.')).toBeVisible();
  expect(await titles()).toEqual(before);
  await songs.reload(p);
  await expect.poll(() => app(p, (a) => a.account.status)).toBe('signedOut');
  await expect.poll(titles).toEqual(before);
  expect(sql(`SELECT id FROM accounts WHERE email = '${email}'`)).toEqual([]);
});
