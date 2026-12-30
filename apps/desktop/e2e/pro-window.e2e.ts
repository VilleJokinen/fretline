// The Pro window (docs/31): what a locked feature shows when it is pressed, and what stands in the way of getting it. The
// purchase itself is tested against the local sync server in plans.e2e.ts.
import { expect, test, type Page } from '@playwright/test';
import { LAUNCH_OFFER, price, PRICES, PRO_ADDS } from '../../../plans.ts';
import { PRO_FEATURES, type ProFeature } from '../src/account/pro.ts';
import * as songs from './songs.ts';

const app = (page: Page, code: string) => page.evaluate<unknown>(`(() => { const a = window.fretline; return ${code}; })()`);

/** Pro is needed, as from launch, and this build knows a server. */
async function locked(page: Page, server = 'http://127.0.0.1:9') {
  await songs.start(page);
  await app(page, `(a.updateSettings((s) => (s.sharing.server = '${server}')), a.proGating = true)`);
}

for (const [feature, info] of Object.entries(PRO_FEATURES) as [ProFeature, (typeof PRO_FEATURES)[ProFeature]][])
  test(`${feature}: what it does, what else comes with Pro, the price, and what stays free`, async ({ page }) => {
    await locked(page);
    expect(await app(page, `a.requirePro('${feature}')`)).toBe(false);
    const dialog = page.getByRole('dialog', { name: info.heading });
    await expect(dialog.getByRole('heading', { name: info.heading })).toBeVisible();
    await expect(dialog).toContainText(info.blurb);
    await expect(dialog.locator(`[data-picture="${feature}"]`)).toBeVisible();
    const others = Object.keys(PRO_ADDS).filter((f) => f !== feature);
    await expect(dialog.getByRole('listitem')).toHaveText(others.slice(0, 3).map((f) => PRO_ADDS[f as ProFeature]));
    await expect(dialog.getByText(price(LAUNCH_OFFER ? PRICES.proLaunch : PRICES.pro), { exact: true })).toBeVisible();
    await expect(dialog).toContainText('stay free');
    await expect(dialog.getByRole('button', { name: 'Get Pro' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Not now' }).click();
    await expect(dialog).toHaveCount(0);
  });

test('signed out, it signs in here first, with a way back', async ({ page }) => {
  await locked(page);
  await app(page, "a.requirePro('stats')");
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Get Pro' }).click();
  await expect(dialog.getByLabel('Email')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('button', { name: 'Get Pro' })).toBeFocused();
  await dialog.getByRole('button', { name: 'I have Pro, sign in' }).click();
  await expect(dialog.getByLabel('Email')).toBeFocused();
  await dialog.getByRole('button', { name: 'Back' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('offline it says so, and sells nothing', async ({ page }) => {
  await locked(page);
  await app(page, "(a.requirePro('recording'), a.online = false)");
  const dialog = page.locator('dialog[open]');
  await expect(dialog.getByRole('alert')).toContainText('You’re offline');
  await expect(dialog.getByRole('button', { name: 'Get Pro' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Not now' })).toBeEnabled();
});

test('a version without accounts shows no price', async ({ page }) => {
  await locked(page, '');
  await app(page, "a.requirePro('wavExport')");
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText('Not for sale here yet');
  await expect(dialog).not.toContainText('€');
  await dialog.getByRole('button', { name: 'Account and plan' }).click();
  await expect(page.getByRole('heading', { name: 'Account and plan' }).first()).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(1);
});

test('once Pro is on the account the window says so', async ({ page }) => {
  await locked(page);
  await app(
    page,
    "(a.requirePro('recording'), a.account.saved = { accountId: 'acc', email: 'robin@example.test' }, a.account.email = 'robin@example.test', a.account.status = 'signedIn', a.account.cert = { pro: true, bandsUntil: null, sub: 'acc' })",
  );
  const dialog = page.locator('dialog[open]');
  await expect(dialog.getByRole('status')).toHaveText('You have Pro');
  await expect(dialog).not.toContainText('€');
  await dialog.getByRole('button', { name: 'Done' }).click();
  expect(await app(page, "a.requirePro('recording')")).toBe(true);
});
