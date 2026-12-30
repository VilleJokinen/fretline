// Buying and managing the plan (docs/31) against the local sync server (e2e/sync.ts): Get Pro opens
// the checkout for this account, a purchase recorded on the server reaches the app with Restore
// purchase, and the Pro gate (switched on here) opens. Runs in CI, locally with E2E_SYNC=1.
import { expect, test } from '@playwright/test';
import { app, device, openSettings, signIn } from './accounts.ts';
import { sql, SYNC_E2E } from './sync.ts';

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');

const email = `buyer-${Date.now().toString(36)}@example.test`;

test('Get Pro, a purchase on the server, Restore purchase: Pro unlocks', async ({ browser }) => {
  const p = await device(browser, 'Buyer');
  // Answer for the checkout site: the popup event waits for its first response, and on a slow network the
  // real example.com used up the test's whole time limit.
  await p.context().route('https://example.com/**', (r) => r.fulfill({ contentType: 'text/html', body: 'checkout' }));
  await signIn(p, email);
  // The e2e build is a production build, which trusts no server key yet (cert.ts). Trust the local
  // server's key the way dev builds do: it is fetched on the next refresh.
  await app(p, (a) => (a.account.o.dev = true));
  const id = await app<string>(p, (a) => a.account.accountId);
  expect(id).toBeTruthy();

  // Gating on, as at launch: recording asks for Pro.
  await app(p, (a) => (a.proGating = true));
  expect(await app(p, (a) => a.requirePro('recording'))).toBe(false);
  await expect(p.getByRole('dialog', { name: /Recording and takes is part of Pro/ })).toBeVisible();
  await p.getByRole('button', { name: 'Not now' }).click();

  const dialog = await openSettings(p, 'Account and plan');
  await expect(dialog.getByRole('heading', { name: 'Plan', exact: true })).toBeVisible();
  const [popup] = await Promise.all([p.waitForEvent('popup'), dialog.getByRole('button', { name: 'Get Pro' }).click()]);
  expect(popup.url()).toBe(`https://example.com/checkout/pro?customer_external_id=${id}`);
  await popup.close();
  await expect(dialog.getByText('Finish the purchase in your browser')).toBeVisible();

  // Nothing bought yet.
  await dialog.getByRole('button', { name: 'Restore purchase' }).click();
  await expect(dialog.getByText(`No purchase found for ${email}`)).toBeVisible();

  // The store's webhook would do this.
  sql(`UPDATE accounts SET pro = 1, ent_version = ent_version + 1 WHERE email = '${email}'`);
  await dialog.getByRole('button', { name: 'Restore purchase' }).click();
  await expect(dialog.getByText('Up to date: Pro on this account.')).toBeVisible();
  await expect(dialog.getByText('Plan: Pro')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Get Pro' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Manage subscription' })).toBeVisible();
  expect(await app(p, (a) => [a.account.pro, a.proFeaturesLocked, a.requirePro('recording')])).toEqual([true, false, true]);
  await p.context().close();
});
