// Windows contrast themes (src/forced-colors.css): the system takes our colours away, so what is told apart by its shade
// needs an edge, what is on a system colour, and the controls are the system's own.
import { expect, test, type Locator, type Page } from '@playwright/test';
import * as songs from './songs.ts';

const app = (page: Page, code: string) => page.evaluate(`(() => { const a = window.fretline; ${code} })()`);
const css = (at: Locator, property: string, pseudo?: string) =>
  at.evaluate((el, [p, ps]) => getComputedStyle(el, ps).getPropertyValue(p!), [property, pseudo] as const);

test.use({ contextOptions: { forcedColors: 'active' } });

test.beforeEach(async ({ page }) => {
  await songs.start(page);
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
  await app(page, "a.openSettings('sound');");
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  const slider = dialog.getByRole('slider').first();
  const radio = dialog.getByRole('radio', { checked: true });
  const toggle = dialog.getByRole('switch').first();
  for (const control of [slider, radio, toggle]) expect(await css(control, 'appearance')).toBe('auto');
  expect(await css(slider, 'clip-path', '::-webkit-slider-thumb')).toBe('none');
  // Our marks are not laid over them.
  for (const control of [radio, toggle]) expect(await css(control, 'content', '::after')).toBe('none');
  await page.keyboard.press('Escape');
  await app(page, "a.panel = 'mix';");
  const list = page.getByRole('complementary', { name: 'Mix' }).getByRole('combobox').first();
  expect(await css(list, 'appearance')).toBe('auto');
  expect(await css(list, 'background-image')).toBe('none');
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
  await edge(page.locator('dialog[open] .way').last());
  const format = page.locator('dialog[open]').getByRole('button', { name: 'Guitar Pro', exact: true });
  // Buttons fade to their colour.
  await expect.poll(() => css(format, 'background-color')).toBe(highlight);
  await page.keyboard.press('Escape');

  await app(page, "a.panel = 'mix';");
  await edge(page.getByRole('complementary', { name: 'Mix' }));
  await page.keyboard.press('Escape');
  await songs.menu(page, 'Glass Harbor');
  await edge(page.getByRole('menu'));
  await page.keyboard.press('Escape');
  // The page's card, and the page and the filter that are chosen.
  await edge(page.locator('#page'));
  const chosen = [
    page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'All songs' }),
    page.getByRole('button', { name: 'Everything' }),
  ];
  for (const it of chosen) expect(await css(it, 'background-color')).toBe(highlight);
  await page.keyboard.press('Control+b');

  const views = page.getByRole('group', { name: 'View' });
  await edge(views);
  await edge(page.locator('main'));
  await views.getByRole('button', { name: /score view$/ }).click();
  const menu = page.getByRole('menu', { name: 'Score view' });
  await edge(menu);
  expect(await css(menu.getByRole('menuitemradio', { name: 'Page' }), 'background-color')).toBe(highlight);
  expect(await css(menu.getByRole('menuitemradio', { name: 'Strip' }), 'background-color')).not.toBe(highlight);
  await page.keyboard.press('Escape');
  expect(await css(page.getByRole('tab', { name: 'Play', exact: true }), 'background-color')).toBe(highlight);
});

test('forced colours: the loop, the bar and the beat being played and the parts are still told apart', async ({ page }) => {
  const [highlight, text] = [await system(page, 'Highlight'), await system(page, 'CanvasText')];
  await app(page, "Object.defineProperty(a, 'recordsStats', { value: true }); a.loopSection(1, true);");
  // On the tab: a line over the loop, a frame around the bar, and the beat's own box.
  await expect(page.locator('.layer .loop').first()).toBeVisible();
  expect(await css(page.locator('.layer .loop').first(), 'border-top')).toBe(`3px solid ${text}`);
  expect(await css(page.locator('.tint.current'), 'border-top')).toBe(`2px solid ${highlight}`);
  expect(await css(page.locator('.beat'), 'border-top')).toBe(`2px solid ${highlight}`);
  // On the map: the parts keep their colours, always beside their names, and the loop its frame.
  const [intro, verse] = [page.locator('.sections .span').nth(0), page.locator('.sections .span').nth(1)];
  expect(await css(verse, 'background-color')).not.toBe(await css(intro, 'background-color'));
  expect(await css(intro, 'outline-style')).toBe('solid');
  expect(await css(page.locator('.sections .loop'), 'border-top')).toBe(`3px solid ${text}`);
  expect(await css(page.locator('.sections .head'), 'background-color')).toBe(highlight);
  expect(await css(page.locator('button.loop'), 'background-color')).toBe(await css(verse, 'background-color'));
  // The question after a pass: Good stands out from Again.
  await app(page, 'a.passCount = 4; a.awaitingGrade = true;');
  const answer = (name: string) => page.locator('.transport').getByRole('button', { name });
  expect(await css(answer('Good'), 'background-color')).not.toBe(await css(answer('Again'), 'background-color'));
  await app(page, 'a.awaitingGrade = false;');
  // Without a loop the part being played is the one in full colour.
  await app(page, 'a.toggleLoop(); a.seekBar(0);');
  await expect.poll(async () => (await css(verse, 'background-color')) === (await css(intro, 'background-color'))).toBe(false);
  await expect(intro).toHaveClass(/full/);
  await expect(verse).not.toHaveClass(/full/);
});

test('forced colours: the details keep the part in its colour, and what is on stands out', async ({ page }) => {
  await app(page, 'void a.enterEdit(0);');
  const details = page.getByRole('complementary', { name: 'Details' });
  const part = details.getByRole('region', { name: 'Part' });
  await expect(part).toBeVisible();
  expect(await css(part, 'outline-style')).toBe('solid');
  expect(await css(part, 'background-color')).not.toBe(await system(page, 'Canvas'));
  const [off, bend] = [details.getByRole('button', { name: 'Off', exact: true }), details.getByRole('button', { name: 'More bends' })];
  expect(await css(off, 'background-color')).toBe(await system(page, 'Highlight'));
  expect(await css(bend, 'background-color')).not.toBe(await system(page, 'Highlight'));
});

test('forced colours: the fretboard is drawn in the system’s colours', async ({ page }) => {
  await app(page, 'a.updateSettings((s) => (s.display.fretboard = true));');
  const canvas = page.locator('.fretboard canvas');
  await expect(canvas).toBeVisible();
  const parts = (color: string) => color.match(/[\d.]+/g)!.map(Number);
  const under = parts(await system(page, 'Canvas'));
  /** The share of the neck's pixels in a colour. The system's highlight can be see-through: then what it is over the page. */
  const share = (color: string) => {
    const [r, g, b, a = 1] = parts(color);
    const seen = [r!, g!, b!].map((c, i) => c * a + under[i]! * (1 - a));
    return canvas.evaluate((el: HTMLCanvasElement, seen) => {
      const d = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (seen.every((c, j) => Math.abs(d[i + j]! - c) <= 1)) n++;
      return n / (d.length / 4);
    }, seen);
  };
  const [paper, text, highlight] = [await system(page, 'Canvas'), await system(page, 'CanvasText'), await system(page, 'Highlight')];
  // The page's own shade, with the neck and its strings in the text's, and the notes in the colour of what is chosen.
  await expect.poll(() => share(paper)).toBeGreaterThan(0.5);
  expect(await share(text)).toBeGreaterThan(0.02);
  await expect.poll(() => share(highlight)).toBeGreaterThan(0.001);
  // It follows when the theme is switched off.
  await page.emulateMedia({ forcedColors: 'none' });
  await expect.poll(() => share(highlight)).toBe(0);
});
