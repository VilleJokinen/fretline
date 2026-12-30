// Accounts in the e2e tests: devices (browser contexts) pointed at the local sync server, and
// signing in with the code from its dev mail log (e2e/sync.ts).
import { expect, type Browser, type Page } from '@playwright/test';
import { clearRateLimits, lastCode, SYNC_URL } from './sync.ts';
import { openSettings as settings } from './modes.ts';
import * as songs from './songs.ts';

/** Run `f` on the page's `window.fretline` (the App). `f` is sent as source: it can't use outer variables. */
export const app = <T = any>(p: Page, f: (a: any) => unknown): Promise<T> => p.evaluate(`(${f.toString()})(window.fretline)`) as Promise<T>;
/** A fresh browser context: one device, set up for the local sync server. */
export async function device(browser: Browser, name: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await songs.start(page);
  await page.evaluate(
    ([n, url]) =>
      (window as any).fretline.updateSettings((s: any) => {
        s.display.tabEditor = true;
        s.sharing.server = url;
        s.profile.name = n;
      }),
    [name, SYNC_URL],
  );
  return page;
}

export async function openSettings(p: Page, section: string) {
  await settings(p);
  // Over a song it is a window, else a page.
  const dialog = p.locator('dialog[open], #page');
  await dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: section, exact: true }).click();
  return dialog;
}

/** Sign in through Settings → Account and plan with the code from the dev mail log. */
export async function signIn(p: Page, email: string) {
  clearRateLimits();
  const before = lastCode(email)?.count ?? 0;
  const dialog = await openSettings(p, 'Account and plan');
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByRole('button', { name: 'Send code' }).click();
  await expect.poll(() => lastCode(email)?.count ?? 0, { timeout: 10_000 }).toBeGreaterThan(before);
  await dialog.getByLabel('Sign-in code').fill(lastCode(email)!.code);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(dialog.getByText(email)).toBeVisible();
  await expect.poll(() => app(p, (a) => a.account.status)).toBe('signedIn');
  await app(p, (a) => (a.settingsOpen = false));
}

/** Make a song shared through the Start a band dialog (signed in, with Bands), and be in it. */
export async function shareSong(p: Page, title: string) {
  await songs.menu(p, title, 'With your band');
  await p.locator('dialog[open]').getByRole('button', { name: 'Share and get invite link' }).click();
  await songs.toSong(p);
}
