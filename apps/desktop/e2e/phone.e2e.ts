// The pages on a phone (docs/design/12-phone-and-tablet.md): the navigation along the bottom and Back between the pages, the
// bands with and without one, and the first screen of an invite link.
import { expect, test, type Page } from '@playwright/test';
import { fakeBand } from './fake-band.ts';
import { longPress } from './touch.ts';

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

const song = async (page: Page) => {
  await fakeBand(page);
  await page.goto('/');
  await page.waitForFunction(() => (window as any).fretline?.score && (window as any).fretline.soundFontReady);
  await app(page, 'a.showSong(); a.toast = null; a.updateSettings((s) => (s.display.practiceHint = false));');
  await expect(page.locator('.transport .sections button').first()).toBeVisible();
  await expect.poll(() => layer(page)).toBe(1);
};
const place = (page: Page) => page.evaluate(() => (window as any).fretline.place);

for (const [name, open, sheet] of [
  ['Mix', (page: Page) => app(page, "a.openPanel('mix')"), '.panel'],
  ['Loop', (page: Page) => page.locator('button.loop').tap(), '.pop'],
  ['More', (page: Page) => page.getByRole('button', { name: 'More', exact: true }).tap(), 'dialog[open]'],
] as const)
  test(`${name} stays when the phone is turned, and Back closes it and not the song`, async ({ page }) => {
    await song(page);
    await open(page);
    await expect(page.locator(sheet)).toBeVisible();
    await expect.poll(() => layer(page)).toBe(2);
    await page.locator('.topbar').evaluate((e) => ((window as any).topbar = e));
    await page.setViewportSize({ width: 812, height: 375 });
    await page.waitForTimeout(300);
    // The player is the same one, not a new one.
    expect(await page.evaluate(() => (window as any).topbar.isConnected)).toBe(true);
    await expect(page.locator(sheet)).toBeVisible();
    await page.goBack();
    await expect(page.locator(sheet)).toHaveCount(0);
    expect(await place(page)).toBe('song');
    await expect.poll(() => layer(page)).toBe(1);

    // To a tablet's size and back the player is another one. What is open still goes first, and the keys have a place.
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page);
    await expect(page.locator(sheet)).toBeVisible();
    await expect.poll(() => layer(page)).toBe(2);
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.locator('.topbar .modes')).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByRole('button', { name: 'More', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
    if (name === 'More') return;
    await page.goBack();
    await expect(page.locator(sheet)).toHaveCount(0);
    expect(await place(page)).toBe('song');
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  });

test('as large as a tablet, an open sheet still keeps the keys, and they have a place when it goes', async ({ page }) => {
  await song(page);
  const tag = () => page.evaluate(() => document.activeElement?.tagName);
  await page.locator('button.loop').tap();
  await expect(page.locator('.pop')).toBeVisible();
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.locator('.topbar .modes')).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement!.closest('.pop') || document.activeElement === document.body)).toBe(true);
  }
  await expect(page.locator('.pop')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.pop')).toHaveCount(0);
  await expect.poll(tag).not.toBe('BODY');

  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: /the part you play$/ }).tap();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect.poll(() => layer(page)).toBe(2);
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.locator('.topbar .modes')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect.poll(tag).not.toBe('BODY');
  expect(await place(page)).toBe('song');
});

test('a long press on a bar or a song opens its menu, which stays when the finger lifts', async ({ page }) => {
  await song(page);
  const menu = page.getByRole('menu');
  for (const held of [700, 1500]) {
    const bar = (await page.locator('#score').boundingBox())!;
    await longPress(page, bar.x + 190, bar.y + 170, held, () => expect(menu).toBeVisible());
    await page.waitForTimeout(300);
    await expect(menu).toBeVisible();
    // The next tap is a tap, also at once: above the sheet it closes it.
    await page.touchscreen.tap(190, 30);
    await expect(menu).toHaveCount(0);
  }
  // The finger is where the menu comes up: nothing in it is pressed.
  await page.evaluate(() => {
    (window as any).pressed = 0;
    addEventListener('click', (e) => (e.target as Element).closest('[role^="menuitem"]') && (window as any).pressed++);
  });
  await app(page, "a.go('songs')");
  const row = page.locator('.songs .open').last();
  await row.scrollIntoViewIfNeeded();
  const at = (await row.boundingBox())!;
  await longPress(page, at.x + 60, at.y + at.height / 2, 700, () => expect(menu).toBeVisible());
  await page.waitForTimeout(300);
  await expect(menu).toBeVisible();
  expect(await page.evaluate(() => (window as any).pressed)).toBe(0);
  await menu.getByRole('menuitem').first().tap();
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).pressed)).toBe(1);
});

for (const [name, from] of [
  ['Loop', 'button.loop'],
  ['Speed', '.speed .value'],
] as const)
  test(`${name}: the focus is in the sheet, nothing behind it can be reached, and it goes back to its button`, async ({ page }) => {
    await song(page);
    await page.locator(from).tap();
    const sheet = page.getByRole('dialog', { name, exact: true });
    await expect(sheet).toBeVisible();
    const focus = () =>
      page.evaluate(() => ({ inside: !!document.activeElement!.closest('.pop'), field: document.activeElement!.matches('input') }));
    await expect.poll(focus).toEqual({ inside: true, field: false });
    const behind = () => page.locator('.transport .play, .topbar .more').evaluateAll((all) => all.map((e) => !!e.closest('[inert]')));
    expect(await behind()).toEqual([true, true]);
    await page.touchscreen.tap(190, 30);
    await expect(sheet).toHaveCount(0);
    await expect(page.locator(from)).toBeFocused();
    expect(await behind()).toEqual([false, false]);
    expect(await place(page)).toBe('song');
  });

test('a small phone has room for the loop’s bars', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await song(page);
  await page.locator('button.loop').tap();
  await expect(page.getByRole('spinbutton', { name: 'To bar' })).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.sheet-body').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
});

test.describe('text twice as large', () => {
  /** Text alone, as a browser that enlarges it does: every size that is set, doubled. The tab has its own zoom. */
  const enlarge = (page: Page) =>
    page.evaluate(() => {
      const texts = [...document.querySelectorAll<HTMLElement>('body *')].filter((e) => !e.closest('.host, .layer, svg'));
      // Once each: what is still there from the page before has it already, and what is inside it inherits it.
      for (const e of texts) e.style.fontSize = e.style.lineHeight = '';
      const all = texts.map((e) => ({ e, size: parseFloat(getComputedStyle(e).fontSize), line: getComputedStyle(e).lineHeight }));
      for (const { e, size, line } of all) {
        e.style.setProperty('font-size', `${size * 2}px`, 'important');
        if (line.endsWith('px')) e.style.setProperty('line-height', `${parseFloat(line) * 2}px`, 'important');
      }
    });
  /** Texts that are cut off, and what is wider than its place. The map and the strip of Settings' sections scroll. */
  const cut = (page: Page, root: string) =>
    page.locator(root).evaluate((scope) => {
      const out: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) out.push('the page is wider than the screen');
      for (const e of [scope, ...scope.querySelectorAll<HTMLElement>('*')]) {
        if (e.closest('.host, .layer, svg, .sr-only, [aria-hidden="true"], nav') || !e.checkVisibility({ visibilityProperty: true }))
          continue;
        const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
        const { overflowX, overflowY } = getComputedStyle(e);
        const wide = overflowX !== 'visible' && !e.matches('.map-row, input') && e.scrollWidth > e.clientWidth + 1;
        const high = text && /hidden|clip/.test(overflowY) && e.scrollHeight > e.clientHeight + 4;
        if (wide || high) out.push(`${e.className} “${e.textContent!.trim().slice(0, 30)}”`);
      }
      return out;
    });

  for (const [width, height] of [
    [375, 812],
    [812, 375],
  ] as const)
    test(`the player says everything at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await fakeBand(page);
      await page.goto('/');
      await page.waitForFunction(() => (window as any).fretline?.score && (window as any).fretline.soundFontReady);
      await app(page, 'a.showSong(); a.toast = null; a.updateSettings((s) => (s.display.practiceHint = false));');
      const dock = page.locator('.transport');
      await expect(dock.locator('.sections button').first()).toBeVisible();
      await enlarge(page);
      await page.waitForTimeout(200);
      for (const at of ['.topbar', '.transport']) expect(await cut(page, at), at).toEqual([]);
      for (const name of [/^Play$/, /^Loop/, /^Speed,/, /^Back to the start$/])
        await expect(dock.getByRole('button', { name })).toBeInViewport({ ratio: 0.99 });
      await expect(dock.getByRole('group', { name: 'Position' })).toBeInViewport({ ratio: 0.99 });
      // The tab is still there.
      expect((await page.locator('#score').boundingBox())!.height).toBeGreaterThan(100);
    });

  for (const [width, height] of [
    [375, 812],
    [320, 568],
  ] as const)
    test(`the sheets of the loop, the speed and the tab view say everything at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await song(page);
      const wide = (at: string) =>
        page
          .locator(at)
          .evaluate((s) => [...s.querySelectorAll('input[type="text"], button')].filter((e) => e.scrollWidth > e.clientWidth + 1).length);
      for (const from of ['button.loop', '.speed .value']) {
        await page.locator(from).tap();
        await expect(page.locator('.pop')).toBeVisible();
        await enlarge(page);
        expect(await cut(page, '.pop'), from).toEqual([]);
        expect(await wide('.pop'), from).toBe(0);
        await page.goBack();
        await expect(page.locator('.pop')).toHaveCount(0);
      }
      await page.getByRole('button', { name: 'More', exact: true }).tap();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /^Tab view/ })
        .tap();
      await expect(page.getByRole('button', { name: 'Highway' })).toBeVisible();
      await enlarge(page);
      expect(await cut(page, 'dialog[open]')).toEqual([]);
      expect(await wide('dialog[open]')).toBe(0);
      const line = await page.getByRole('button', { name: /^Zoom 1/ }).evaluate((e) => e.scrollHeight - e.clientHeight);
      expect(line).toBeLessThanOrEqual(1);
    });

  test('the navigation is four in a row or two and two', async ({ page }) => {
    await page.goto('/');
    for (const width of [320, 375, 412]) {
      await page.setViewportSize({ width, height: 812 });
      await expect(tab(page, 'Settings')).toBeVisible();
      await enlarge(page);
      const tops = await nav(page)
        .getByRole('button')
        .evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(new Set([1, 2]).has(new Set(tops).size), `${width}`).toBe(true);
      expect(tops[0]).toBe(tops[1]);
      expect(tops[2]).toBe(tops[3]);
      expect(await nav(page).evaluate((n) => n.scrollWidth - n.clientWidth)).toBe(0);
    }
  });

  test('the pages say everything at 320×568, and nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await fakeBand(page);
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Mika’s band' })).toBeVisible();
    for (const name of ['Home', 'Songs', 'Bands', 'Settings']) {
      await tab(page, name).tap();
      await expect(tab(page, name)).toHaveAttribute('aria-current', 'page');
      await page.waitForTimeout(150);
      await enlarge(page);
      await page.waitForTimeout(100);
      // A row of all songs is one line for each: a long name ends in dots there.
      const found = await cut(page, '#page');
      expect(
        found.filter((x) => !/^(title|meta|line) /.test(x)),
        name,
      ).toEqual([]);
      for (const other of ['Home', 'Songs', 'Bands', 'Settings']) await expect(tab(page, other)).toBeInViewport({ ratio: 1 });
    }
  });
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

  test('Back at once goes one step back, also when the player behind it came later', async ({ page }) => {
    let go = () => {};
    const wait = new Promise<void>((done) => (go = done));
    await page.route(/assets\/phone-.*\.js/, async (route) => (await wait, route.continue()));
    await page.goto(link());
    await button(page, 'Join').tap();
    await expect(dialog(page).getByRole('heading', { name: 'Sign in to join' })).toBeVisible();
    go();
    await expect(page.locator('.topbar .songs')).toBeAttached();
    await expect.poll(() => layer(page)).toBe(3);
    await page.goBack();
    await expect(button(page, 'Join')).toBeVisible();
    // Back in the same moment as Join.
    await expect.poll(() => layer(page)).toBe(2);
    await button(page, 'Join').evaluate((b: HTMLElement) => (b.click(), history.back()));
    await page.waitForTimeout(300);
    await expect(button(page, 'Join')).toBeVisible();
    await expect.poll(() => layer(page)).toBe(2);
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

  test('another link instead: the first one never comes back, and the new one waits for signing in', async ({ page }) => {
    const rooms: string[] = [];
    await page.route(`${SERVER}/**`, (route) => {
      const at = new URL(route.request().url()).pathname;
      if (at.endsWith('/join')) rooms.push(at.split('/')[3]![0]!);
      return route.fulfill({
        status: 403,
        json: { error: 'This invite has expired or been used up.' },
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    });
    await page.goto(link());
    await app(page, signedIn);
    await button(page, 'Join').tap();
    await button(page, 'Use another link').tap();
    // Signing out and in again looks for a link that waits (shared.svelte.ts).
    expect(await page.evaluate(() => (window as any).fretline.shared.pendingLink)).toBe('');
    // The other link, and signing in as the next step.
    await app(page, "a.account.status = 'signedOut';");
    await dialog(page)
      .getByRole('textbox', { name: 'Invite link' })
      .fill(`https://example.com${link('').replace(/c{64}/, 'd'.repeat(64))}`);
    await button(page, 'Join').tap();
    await expect(dialog(page).getByRole('heading', { name: 'Sign in to join' })).toBeVisible();
    await app(page, signedIn);
    await expect.poll(() => rooms).toEqual(['c', 'd']);
    await expect(dialog(page).getByRole('alert')).toBeVisible();
    await button(page, 'Cancel').tap();
    await expect(dialog(page)).toHaveCount(0);
    // "Join with a link" starts empty.
    await app(page, 'a.shared.joinOpen = true;');
    await expect(dialog(page).getByRole('textbox', { name: 'Invite link' })).toHaveValue('');
  });

  test('says so when the app itself can’t be fetched, and Reload tries again', async ({ page }) => {
    let broken = true;
    await page.route(/assets\/index-.*\.js/, (route) => (broken ? route.abort() : route.continue()));
    await page.goto(link());
    await expect(page.locator('#coming')).toContainText('Couldn’t open that.');
    broken = false;
    await page.getByRole('button', { name: 'Reload' }).tap();
    await expect(button(page, 'Join')).toBeVisible();
  });

  test('closed by the browser it goes one step back, and signing in later joins nothing', async ({ page }) => {
    let asked = 0;
    await page.route(`${SERVER}/**`, (route) => {
      if (route.request().url().endsWith('/join')) asked++;
      return route.fulfill({ status: 403, json: { error: 'No' }, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await page.goto(link());
    const cancel = () => dialog(page).evaluate((d: HTMLDialogElement) => d.requestClose());
    await dialog(page).getByLabel('Your name in the band').fill('Robin');
    await button(page, 'Join').tap();
    await expect(dialog(page).getByRole('heading', { name: 'Sign in to join' })).toBeVisible();
    await cancel();
    await expect(button(page, 'Join')).toBeVisible();
    await button(page, 'Join').tap();
    await expect(dialog(page).getByRole('heading', { name: 'Sign in to join' })).toBeVisible();
    // Without asking the page: what Chrome does when Back is pressed twice.
    await dialog(page).evaluate((d: HTMLDialogElement) => d.close());
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('.topbar')).toBeVisible();
    await app(page, signedIn);
    await page.waitForTimeout(500);
    expect(asked).toBe(0);
  });

  test('on a slow network its shape is there at once, and after 10 seconds what takes the time', async ({ page }) => {
    await page.clock.install();
    let go = () => {};
    const wait = new Promise<void>((done) => (go = done));
    await page.route(/JoinDialog.*\.js/, async (route) => (await wait, route.continue()));
    await page.goto(link());
    const coming = page.locator('#coming');
    await expect(coming).toBeVisible();
    await expect(page.locator('.transport')).toBeHidden();
    await expect(coming).toHaveText('');
    await page.clock.runFor(10_500);
    await expect(coming).toHaveText(/connection/);
    go();
    await expect(button(page, 'Join')).toBeVisible();
    await expect(coming).toBeHidden();
    await button(page, 'Not now').tap();
    await expect(page.locator('.topbar')).toBeVisible();
    await expect(coming).toBeHidden();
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
