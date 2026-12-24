// Windows contrast themes (src/forced-colors.css): the system takes our colours away, so what is told apart by its shade
// needs an edge, what is on a system colour, and the controls are the system's own.
import { expect, test, type Locator, type Page } from '@playwright/test';

const app = (page: Page, code: string) => page.evaluate(`(() => { const a = window.fretline; ${code} })()`);
const css = (at: Locator, property: string, pseudo?: string) =>
  at.evaluate((el, [p, ps]) => getComputedStyle(el, ps).getPropertyValue(p!), [property, pseudo] as const);

test.use({ contextOptions: { forcedColors: 'active' } });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => !!(window as any).fretline?.score), { timeout: 15_000 }).toBe(true);
  expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
});

/** The colour the system gives a keyword here. */
const system = (page: Page, name: string) =>
  page.evaluate((color) => {
    const el = document.body.appendChild(document.createElement('i'));
    el.style.cssText = `background: ${color}`;
    const is = getComputedStyle(el).backgroundColor;
    el.remove();
    return is;
  }, name);

test('forced colours: sliders, lists, switches and radios are the system’s own', async ({ page }) => {
  await app(page, "a.settingsPage = 'audio'; a.settingsOpen = true;");
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  const slider = dialog.getByRole('slider').first();
  const radio = dialog.getByRole('radio', { checked: true });
  const toggle = dialog.getByRole('switch').first();
  for (const control of [slider, radio, toggle, page.locator('.library select')]) expect(await css(control, 'appearance')).toBe('auto');
  expect(await css(slider, 'clip-path', '::-webkit-slider-thumb')).toBe('none');
  expect(await css(page.locator('.library select'), 'background-image')).toBe('none');
  // Our marks are not laid over them.
  for (const control of [radio, toggle]) expect(await css(control, 'content', '::after')).toBe('none');
});

test('forced colours: windows, menus, pop-ups and cards have an edge, and what is chosen stands out', async ({ page }) => {
  const highlight = await system(page, 'Highlight');
  const edge = async (at: Locator) => {
    await expect(at).toBeVisible();
    expect(await css(at, 'border-top-width')).toBe('1px');
    expect(await css(at, 'border-top-style')).toBe('solid');
  };
  await app(page, 'a.openExport(a.current);');
  await edge(page.locator('dialog[open]'));
  await edge(page.locator('.option').last());
  expect(await css(page.locator('.option.on'), 'outline-color')).toBe(highlight);
  await page.keyboard.press('Escape');

  await app(page, 'a.tracksOpen = true;');
  await edge(page.getByRole('group', { name: 'Mix' }));
  await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: /^More actions for / })
    .first()
    .click();
  await edge(page.getByRole('menu'));
  await page.keyboard.press('Escape');

  const views = page.getByRole('group', { name: 'Score view' });
  expect(await css(views.getByRole('button', { name: 'Page' }), 'background-color')).toBe(highlight);
  expect(await css(views.getByRole('button', { name: 'Strip' }), 'background-color')).not.toBe(highlight);
  expect(await css(page.getByRole('tab', { name: 'Play', exact: true }), 'background-color')).toBe(highlight);
});
