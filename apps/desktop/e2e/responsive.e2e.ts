// Tablet and phone layouts (docs/07-rendering-and-ui.md#screen-sizes): nothing is clipped or
// off screen, and touch targets are big enough.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBand, ROOM } from './fake-band.ts';
import * as songs from './songs.ts';
import { swipe } from './touch.ts';

const SIZES = [
  { name: 'phone 320', width: 320, height: 640, touch: true },
  { name: 'phone 375', width: 375, height: 812, touch: true },
  { name: 'phone 390', width: 390, height: 844, touch: true },
  { name: 'phone landscape', width: 812, height: 375, touch: true },
  { name: 'tablet portrait', width: 768, height: 1024, touch: true },
  { name: 'tablet landscape', width: 1024, height: 768, touch: true },
  { name: 'small desktop', width: 1024, height: 640, touch: false },
  { name: 'desktop', width: 1440, height: 900, touch: false },
];

/**
 * Visible controls that are cut off or off screen (inside something that scrolls, only the
 * scroller has to fit), and, on touch, those under 44 px. Section chips are sized to the
 * song's timing, so only their height counts, as with the map on Home.
 */
const problems = (page: Page, touch: boolean, root = '.app') =>
  page.evaluate(
    ({ touch, root }) => {
      const out: string[] = [];
      const over = document.documentElement.scrollWidth - window.innerWidth;
      if (over > 0) out.push(`page overflows by ${over} px`);
      const scope = document.querySelector(root)!;
      for (const el of scope.querySelectorAll<HTMLElement>('button, select, input, summary')) {
        if (el.closest('.skip, [inert]') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 1) continue;
        const name = el.getAttribute('aria-label') || el.textContent?.trim() || el.getAttribute('title') || el.className;
        let scrolls = false;
        let [left, right] = [0, window.innerWidth];
        for (let a = el.parentElement; a && !scrolls; a = a.parentElement) {
          // A fixed sheet escapes its ancestors' clipping.
          const s = getComputedStyle(a);
          if (/auto|scroll/.test(s.overflowX + s.overflowY)) scrolls = true;
          else if (/hidden|clip/.test(s.overflowX) && a !== document.body && a !== document.documentElement) {
            const b = a.getBoundingClientRect();
            left = Math.max(left, b.left);
            right = Math.min(right, b.right);
          }
          if (s.position === 'fixed') break;
        }
        if (!scrolls && (r.left < left - 1 || r.right > right + 1 || r.top < -1 || r.bottom > window.innerHeight + 1))
          out.push(`clipped: ${name} (${Math.round(r.left)}..${Math.round(r.right)} × ${Math.round(r.top)}..${Math.round(r.bottom)})`);
        const type = (el as HTMLInputElement).type;
        if (touch && type !== 'checkbox' && type !== 'radio') {
          const narrowOk = el.matches('.span, .part[title]');
          if (r.height < 43.5 || (!narrowOk && r.width < 43.5)) out.push(`small: ${name} ${Math.round(r.width)}×${Math.round(r.height)}`);
        }
      }
      return out;
    },
    { touch, root },
  );

const SONG = readFileSync(join(import.meta.dirname, '../../../packages/fixtures/valid/all-techniques.json'), 'utf8');

const open = async (page: Page) => {
  await songs.start(page);
  await expect
    .poll(() => page.evaluate(() => !!(window as any).fretline?.score && (window as any).fretline.soundFontReady), { timeout: 20_000 })
    .toBe(true);
  // The browser build's one-time sound pack offer is not part of the layout under test.
  await page.evaluate(() => ((window as any).fretline.toast = null));
};

test('shrinking to a phone while editing leaves Edit mode and says why', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as any).fretline.setMode('edit', 0));
  await expect(page.locator('.edit-toolbar')).toBeVisible({ timeout: 15_000 });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator('.edit-toolbar')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveText('Editing needs a tablet or a computer.');
});

/** A side panel slides in, or rises on a phone: what is measured is where it ends. */
const slidIn = (page: Page) =>
  page.locator('.side').evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => {}));

for (const size of SIZES) {
  test.describe(`${size.name} (${size.width}×${size.height})`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: size.touch });
    const phone = size.name.startsWith('phone');

    test('player, pages and panels fit', async ({ page }) => {
      await open(page);
      expect(await problems(page, size.touch)).toEqual([]);
      for (const name of ['Play', 'Back to the start'])
        await expect(page.locator('.transport').getByRole('button', { name, exact: true })).toBeInViewport();

      // Phone: loop and speed side by side, 56 high, over the 68 px play button. Lying down all of it is one row, 56 high.
      if (phone) {
        const at = await page.locator('.transport').evaluate((t) =>
          ['.play', 'button.loop', '.speed', '.sections'].map((s) => {
            const r = t.querySelector(s)!.getBoundingClientRect();
            return { mid: r.top + r.height / 2, high: r.height };
          }),
        );
        const [play, loop, speed, map] = at as [(typeof at)[0], (typeof at)[0], (typeof at)[0], (typeof at)[0]];
        expect(Math.abs(loop.mid - speed.mid)).toBeLessThanOrEqual(1);
        if (size.width < 600) {
          expect([play.high, loop.high, speed.high]).toEqual([68, 56, 56]);
          expect(play.mid).toBeGreaterThan(loop.mid + 56);
          expect(map.mid).toBeLessThan(loop.mid - 44);
        } else {
          expect((await page.locator('.transport').boundingBox())!.height).toBe(56);
          for (const p of at) expect(Math.abs(p.mid - play.mid)).toBeLessThanOrEqual(1);
        }
      }

      // The widest transport: an imported song (it records stats) with a loop on asks how each pass went.
      await page.evaluate(async (song) => {
        const app = (window as any).fretline;
        await app.importFiles([new File([song], 'loop-test.json')]);
      }, SONG);
      await expect
        .poll(() => page.evaluate(() => (window as any).fretline.current?.source === 'imported' && !!(window as any).fretline.score))
        .toBe(true);
      await page.evaluate(() => {
        const app = (window as any).fretline;
        app.setLoop(0, 1, true);
        app.passCount = 4;
        app.awaitingGrade = true;
        app.toast = null;
      });
      for (const name of ['Again', 'Good'])
        await expect(page.locator('.transport').getByRole('button', { name })).toBeInViewport({ ratio: 1 });
      expect(await problems(page, size.touch)).toEqual([]);

      // The pages.
      await page.getByRole('button', { name: 'Songs', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
      expect(await problems(page, size.touch, '.pages')).toEqual([]);
      await songs.show(page);
      expect(await problems(page, size.touch, '.pages')).toEqual([]);
      if (phone)
        for (const name of ['Bands', 'Settings', 'Home']) {
          await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click();
          await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
          expect(await problems(page, size.touch, '.pages'), name).toEqual([]);
        }
      await songs.toSong(page);

      await page.evaluate(() => (window as any).fretline.run('stats'));
      await expect(page.locator('.side .panel')).toBeVisible();
      await slidIn(page);
      expect(await problems(page, size.touch)).toEqual([]);
      await page.evaluate(() => (window as any).fretline.run('stats'));
    });

    test('nothing is clipped on a band’s page, on Home with a band, and in the notices', async ({ page }) => {
      await fakeBand(page);
      await page.goto('/');
      await expect(page.getByRole('region', { name: 'Mika’s band' })).toBeVisible({ timeout: 10_000 });
      await page.evaluate(() => ((window as any).fretline.update = { version: '9.9.9', currentVersion: '1.0.0', notes: '* News' }));
      await expect(page.locator('#page [data-notice]')).toBeVisible();
      expect(await problems(page, size.touch, '.pages')).toEqual([]);
      await page.evaluate((room) => (window as any).fretline.showBand(room), ROOM);
      await expect(page.getByRole('region', { name: 'Members' })).toContainText('Joni');
      expect(await problems(page, size.touch, '.pages')).toEqual([]);
      await page.evaluate(() => {
        const a = (window as any).fretline;
        a.showSong();
        a.updateSettings((s: any) => (s.display.practiceHint = false));
      });
      await expect(page.locator('#score [data-notice]')).toBeVisible();
      expect(await problems(page, size.touch)).toEqual([]);
    });

    test('tracks, settings, palette and menu fit', async ({ page }) => {
      await open(page);
      await page.evaluate(() => (window as any).fretline.run('toggleMixer'));
      await expect(page.locator('.side .panel')).toBeVisible();
      await slidIn(page);
      expect(await problems(page, size.touch, '.side .panel')).toEqual([]);
      await page.evaluate(() => (window as any).fretline.run('toggleMixer'));

      await page.evaluate(() => ((window as any).fretline.settingsOpen = true));
      for (const section of [
        'Look',
        'Sound',
        'Practice',
        'Recording',
        'Shortcuts',
        'Account and plan',
        'Bands',
        'Backup',
        'Claude',
        'About and updates',
        'Advanced',
      ]) {
        await page.locator('dialog[open] nav').getByRole('button', { name: section }).click();
        const spill = await page.evaluate(() => {
          const d = document.querySelector('dialog[open]')!;
          const body = d.querySelector('.body')!;
          const r = d.getBoundingClientRect();
          return {
            body: body.scrollWidth - body.clientWidth,
            left: r.left < 0,
            right: r.right > innerWidth,
            bottom: r.bottom > innerHeight,
          };
        });
        expect(spill, section).toEqual({ body: 0, left: false, right: false, bottom: false });
      }
      await page.evaluate(() => ((window as any).fretline.settingsOpen = false));

      await page.evaluate(() => ((window as any).fretline.paletteOpen = true));
      expect(await problems(page, false, 'dialog[open]')).toEqual([]);
      await page.keyboard.press('Escape');

      // The editor is a tablet and desktop feature; its toolbar has to fit there too.
      if (!phone) {
        await page.evaluate(() => (window as any).fretline.setMode('edit', 0));
        await expect(page.locator('.edit-toolbar')).toBeVisible({ timeout: 15_000 });
        await page.evaluate(() => ((window as any).fretline.toast = null));
        expect(await problems(page, size.touch)).toEqual([]);
      }

      if (phone) {
        await page.getByRole('button', { name: 'More', exact: true }).click();
        const menu = page.getByRole('dialog');
        for (const name of [
          /^Count-in/,
          /^Click/,
          /^Mute me/,
          /^Trainer/,
          /^Mix/,
          /^Progress/,
          /^Focus/,
          /^Record/,
          /^You play/,
          /^Share/,
          /^Search/,
          /^Settings/,
        ])
          await expect(menu.getByRole('button', { name })).toBeVisible();
        await menu.getByRole('button', { name: 'Edit on a bigger screen' }).click();
        await expect(menu.getByText('Editing needs a tablet or a computer.')).toBeVisible();
        expect(await problems(page, size.touch, 'dialog[open]')).toEqual([]);
        await menu.getByRole('button', { name: /^Mix/ }).click();
        await expect(page.locator('.side .panel')).toBeVisible();
      }
    });
  });
}

/** Where in the song's time a control is, not how large it is made. */
const BY_TIME = /^(small|clipped): Pick /;

for (const [width, height] of [
  [768, 1024],
  [1024, 768],
] as const)
  test.describe(`a tablet, ${width}×${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

    test('everything in Edit, Tracks and Focus is large enough for a finger', async ({ page }) => {
      await open(page);
      await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.tabEditor = true)));
      const found = async () => (await problems(page, true)).filter((p) => !BY_TIME.test(p));
      const small = async (root: string) => (await problems(page, true, root)).filter((p) => p.startsWith('small'));
      await page.evaluate(() => (window as any).fretline.setMode('edit', 0));
      await expect(page.locator('.edit-toolbar')).toBeVisible({ timeout: 15_000 });
      await page.evaluate(() => (window as any).fretline.openPanel('details'));
      await expect(page.locator('.side .panel')).toBeVisible();
      await slidIn(page);
      expect(await found(), 'Edit').toEqual([]);
      await page.evaluate(() => (window as any).fretline.setMode('tracks'));
      await expect(page.locator('.bt')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Move the playhead' })).toBeVisible();
      expect(await found(), 'Tracks').toEqual([]);
      // The dock's tiles are a row of their own under the player.
      const at = async (l: string) => (await page.locator(l).first().boundingBox())!;
      const [play, tile] = [await at('.transport .play'), await at(`.transport button:has-text("Count-in")`)];
      if (width < 900) expect(tile.y).toBeGreaterThan(play.y + play.height - 1);
      await page.evaluate(() => (window as any).fretline.setMode('play'));
      await page.evaluate(() => (window as any).fretline.togglePracticeMode());
      await expect(page.getByRole('button', { name: 'Leave focus' })).toBeVisible();
      expect(await small('.app'), 'Focus').toEqual([]);
    });
  });

test.describe('the map on a phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test('is a row to swipe: it follows the song, waits for the finger, and a tap picks a part', async ({ page }) => {
    await open(page);
    const row = page.locator('.map-row');
    const left = () => row.evaluate((r) => Math.round(r.scrollLeft));
    const parts = row.getByRole('button');
    const widths = await parts.evaluateAll((all) => all.map((b) => b.getBoundingClientRect().width));
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(64);
    expect(await row.evaluate((r) => r.scrollWidth - r.clientWidth)).toBeGreaterThan(20);
    const last = (await parts.count()) - 1;
    const seek = (share: number) =>
      page.evaluate((x) => {
        const a = (window as any).fretline;
        a.seekTick(Math.round(a.timeline.bars.at(-1).endTick * x));
      }, share);

    await seek(0.99);
    await expect(parts.nth(last)).toBeInViewport({ ratio: 0.9 });
    await expect.poll(left).toBeGreaterThan(20);
    await page.waitForTimeout(500);
    const box = (await row.boundingBox())!;
    const y = box.y + box.height / 2;
    // Back to the first part with the finger. It stays there, though the song is at its end, and nothing was picked.
    await swipe(page, [40, y], [315, y]);
    await expect.poll(left).toBeLessThan(5);
    await page.waitForTimeout(900);
    expect(await left()).toBeLessThan(5);
    await expect(row.locator('.loop')).toHaveCount(0);
    // Further than it goes: the page stays (the browser's own Back begins like this).
    await swipe(page, [40, y], [315, y]);
    expect(await row.evaluate((r) => getComputedStyle(r).overscrollBehaviorX)).toBe('contain');
    await expect(page.locator('.topbar')).toBeVisible();
    await parts.first().tap();
    await expect(row.locator('.loop')).toBeInViewport();
    // Another place in the song is shown at once.
    await seek(0.86);
    await expect.poll(left).toBeGreaterThan(20);

    // While it plays, the row waits for a moment after the finger, then goes along again.
    await page.evaluate(() => (window as any).fretline.setSpeed(0.25));
    await page.getByRole('button', { name: 'Play', exact: true }).tap();
    await expect.poll(() => page.evaluate(() => (window as any).fretline.playing)).toBe(true);
    await swipe(page, [40, y], [315, y]);
    await expect.poll(left).toBeLessThan(5);
    await page.waitForTimeout(1500);
    expect(await left()).toBeLessThan(5);
    await expect.poll(left, { timeout: 6000 }).toBeGreaterThan(20);
  });
});
