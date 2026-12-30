// Tablet and phone layouts (docs/07-rendering-and-ui.md#screen-sizes): nothing is clipped or
// off screen, and touch targets are big enough.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBand, ROOM } from './fake-band.ts';
import * as songs from './songs.ts';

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

/** A side panel slides in: what is measured is where it ends. */
const slidIn = (page: Page) =>
  page.locator('.side .panel').evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)).then(() => {}));

for (const size of SIZES) {
  test.describe(`${size.name} (${size.width}×${size.height})`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: size.touch });
    const phone = size.name.startsWith('phone');

    test('player, pages and panels fit', async ({ page }) => {
      await open(page);
      expect(await problems(page, size.touch)).toEqual([]);
      for (const name of ['Play', 'Back to the start'])
        await expect(page.locator('.transport').getByRole('button', { name, exact: true })).toBeInViewport();

      // Phone: play, back to the start, loop and speed share one line.
      if (size.width < 600) {
        const tops = await page.locator('.transport').evaluate((t) =>
          ['.play', '.loop', '.speed'].map((s) => {
            const r = t.querySelector(s)!.getBoundingClientRect();
            return Math.round(r.top + r.height / 2);
          }),
        );
        expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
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
      if (!phone) await expect(page.locator('.transport').getByRole('button', { name: 'Again' })).toBeVisible();
      expect(await problems(page, size.touch)).toEqual([]);

      // The pages, and on a phone the sheet with the navigation.
      await page.getByRole('button', { name: 'Songs', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
      expect(await problems(page, size.touch, '.pages')).toEqual([]);
      await songs.show(page);
      expect(await problems(page, size.touch, '.pages')).toEqual([]);
      if (phone) {
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        expect(await problems(page, size.touch, 'dialog[open]')).toEqual([]);
        await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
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
        await expect(menu.getByText('Editing needs a tablet or a computer.')).toBeVisible();
        expect(await problems(page, size.touch, 'dialog[open]')).toEqual([]);
        await menu.getByRole('button', { name: /^Mix/ }).click();
        await expect(page.locator('.side .panel')).toBeVisible();
      }
    });
  });
}
