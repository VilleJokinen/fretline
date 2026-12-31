// The pages on a phone (docs/design/12-phone-and-tablet.md): the navigation along the bottom and Back between the pages, the
// bands with and without one, and the first screen of an invite link.
import { expect, test, type Page } from '@playwright/test';
import { fakeBand } from './fake-band.ts';

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

const layer = (page: Page) => page.evaluate(() => history.state?.layer ?? 0);
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const tab = (page: Page, name: string) => nav(page).getByRole('button', { name, exact: true });
const app = (page: Page, code: string) => page.evaluate(`(async () => { const a = window.fretline; ${code} })()`);

test('Home, Songs, Bands and Settings are along the bottom, and Back goes one step at a time and leaves nothing behind', async ({
  page,
}) => {
  await fakeBand(page);
  await page.goto('about:blank');
  await page.goto('/');
  await expect(heading(page, 'Home')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(0);
  for (const [name, title] of [
    ['Songs', 'All songs'],
    ['Bands', 'Bands'],
    ['Settings', 'Settings'],
  ] as const) {
    await tab(page, name).tap();
    await expect(heading(page, title)).toBeVisible();
    await expect(tab(page, name)).toHaveAttribute('aria-current', 'page');
    await expect(nav(page).locator('[aria-current]')).toHaveCount(1);
    await expect.poll(() => layer(page)).toBe(1);
  }
  // Settings goes back to where it was opened from, and from any other page Back goes Home.
  await page.goBack();
  await expect(heading(page, 'Bands')).toBeVisible();
  await page.getByRole('button', { name: /^Mika’s band/ }).tap();
  await expect(heading(page, 'Mika’s band')).toBeVisible();
  await expect(tab(page, 'Bands')).toHaveAttribute('aria-current', 'true');
  await page.goBack();
  await expect(heading(page, 'Bands')).toBeVisible();
  await page.goBack();
  await expect(heading(page, 'Home')).toBeVisible();

  // From the band's news on Home, Back leads there again, and so does the arrow.
  for (const back of [() => page.goBack(), () => page.getByRole('button', { name: 'Back to Home' }).tap()]) {
    await page.getByRole('region', { name: 'Mika’s band' }).getByRole('button', { name: 'Mika’s band', exact: true }).tap();
    await expect(heading(page, 'Mika’s band')).toBeVisible();
    await expect.poll(() => layer(page)).toBe(1);
    await back();
    await expect(heading(page, 'Home')).toBeVisible();
    await expect.poll(() => layer(page)).toBe(0);
  }
  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

test('a tab opens a page at its top, and pressed again goes there', async ({ page }) => {
  await page.goto('/');
  const top = () => page.locator('#page').evaluate((p) => p.scrollTop);
  await expect(page.getByRole('heading', { name: 'Demo songs' })).toBeVisible();
  await page.locator('#page').evaluate((p) => p.scrollTo(0, 300));
  await expect.poll(top).toBeGreaterThan(100);
  await tab(page, 'Home').tap();
  await expect.poll(top).toBe(0);
  await page.locator('#page').evaluate((p) => p.scrollTo(0, 300));
  await tab(page, 'Settings').tap();
  await expect(heading(page, 'Settings')).toBeVisible();
  expect(await top()).toBe(0);
  await page.getByRole('button', { name: 'Help' }).tap();
  await expect(page.getByRole('menuitem', { name: 'Report a problem' })).toBeVisible();
});

test('without a band, Bands says what one is for and has the way into one', async ({ page }) => {
  await page.goto('/');
  await tab(page, 'Bands').tap();
  await expect(page.getByText('Your bands go here')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Start a band/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Join with a link' }).tap();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Invite link' })).toBeVisible();
});

test('the last song opens with a tap on its name, and a song of the list with a tap on its row', async ({ page }) => {
  await fakeBand(page);
  await page.goto('/');
  const place = () => page.evaluate(() => `${(window as any).fretline.place} ${(window as any).fretline.current?.title}`);
  await page.getByRole('button', { name: /^Open / }).tap();
  await expect.poll(place).toMatch(/^song /);
  await page.getByRole('button', { name: 'Songs', exact: true }).tap();
  await page.locator('.songs .open', { hasText: 'Low Ceiling' }).tap();
  await expect.poll(place).toBe('song Low Ceiling');
});

test.describe('an invite link', () => {
  const SERVER = 'http://127.0.0.1:9';
  const link = (names = '&n=Mika&t=Harbour+Lights') =>
    `/?invite#s=${encodeURIComponent(SERVER)}&r=${'c'.repeat(64)}&i=${'x'.repeat(24)}${names}`;
  const dialog = (page: Page) => page.getByRole('dialog');
  const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
  const signedIn =
    "a.account.session = async () => null; a.account.status = 'signedIn'; a.updateSettings((s) => (s.sharing.server = 'http://127.0.0.1:9'));";

  test('shows who invited you to what, your name and Join, and nothing before it', async ({ page }) => {
    // What is on screen, from the first moment.
    await page.addInitScript(() => {
      const seen: string[] = ((window as any).seenFirst = []);
      const look = () => {
        const el = document.elementFromPoint(innerWidth / 2, 30);
        const what = el?.closest('dialog')
          ? 'invite'
          : el?.closest('.app, .pages') && el.checkVisibility({ visibilityProperty: true })
            ? 'app'
            : '';
        if (what && seen.at(-1) !== what) seen.push(what);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.goto(link());
    await expect(dialog(page).getByRole('heading', { name: 'Mika invited you to Harbour Lights' })).toBeVisible();
    await page.waitForFunction(() => (window as any).fretline.score);
    expect(await page.evaluate(() => (window as any).seenFirst)).toEqual(['invite']);
    const box = (await dialog(page).boundingBox())!;
    expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, 375, 812]);
    await dialog(page).getByLabel('Your name in the band').fill('Robin');

    // Signing in comes after Join, and Back goes one step back.
    await button(page, 'Join').tap();
    await expect(dialog(page).getByRole('heading', { name: 'Sign in to join' })).toBeVisible();
    expect(await page.evaluate(() => (window as any).fretline.settings.profile.name)).toBe('Robin');
    await expect.poll(() => layer(page)).toBeGreaterThan(1);
    await page.goBack();
    await expect(button(page, 'Join')).toBeVisible();
    await expect(dialog(page).getByLabel('Your name in the band')).toHaveValue('Robin');
    await button(page, 'Not now').tap();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('.topbar')).toBeVisible();
  });

  test('joins by itself after signing in, and says when the link has ended', async ({ page }) => {
    const asked: string[] = [];
    await page.route(`${SERVER}/**`, (route) => {
      asked.push(new URL(route.request().url()).pathname);
      return route.fulfill({
        status: 403,
        json: { error: 'This invite has expired or been used up.' },
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    });
    await page.goto(link());
    await dialog(page).getByLabel('Your name in the band').fill('Robin');
    await button(page, 'Join').tap();
    await expect(dialog(page).getByRole('heading', { name: 'Sign in to join' })).toBeVisible();
    await app(page, signedIn);
    await expect(dialog(page).getByRole('alert')).toContainText('This link has ended.');
    expect(asked.filter((p) => p.endsWith('/join'))).toHaveLength(1);
    await expect(button(page, 'Use another link')).toBeFocused();
    await button(page, 'Use another link').tap();
    await expect(dialog(page).getByRole('textbox', { name: 'Invite link' })).toHaveValue('');
    expect((await dialog(page).boundingBox())!.height).toBe(812);
  });

  for (const [names, title] of [
    ['&n=Mika', 'Mika invited you to their band'],
    ['&t=Harbour+Lights', 'You’re invited to Harbour Lights'],
    ['', 'You’re invited to a band'],
  ] as const)
    test(`without ${names ? 'one of the names' : 'any name'}: ${title}`, async ({ page }) => {
      await page.goto(link(names));
      await expect(dialog(page).getByRole('heading', { name: title })).toBeVisible();
      await app(page, `${signedIn} a.online = false;`);
      await expect(dialog(page).getByRole('alert')).toContainText('You’re offline');
      await expect(button(page, 'Join')).toBeDisabled();
      await app(page, 'a.online = true;');
      await expect(button(page, 'Join')).toBeEnabled();
    });
});
