import { describe, expect, test } from 'bun:test';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PART_COLORS, THEMES } from '../../desktop/src/theme/theme.ts';
import { routeFromFile } from '../src/lib/routes.ts';
import { SHOTS_DIR } from '../src/lib/shots.ts';
import { THEME_CSS, themeVars } from '../src/lib/theme.ts';
import { FOOTER_NAV, NAV } from '../src/site.config.ts';

const SRC = join(import.meta.dirname, '../src');
const sources = globSync('**/*.{astro,css}', { cwd: SRC }).map((file) => ({ file, text: readFileSync(join(SRC, file), 'utf8') }));

describe('colours', () => {
  test("are the app's, in both themes", () => {
    for (const theme of ['dark', 'light'] as const) {
      const vars = themeVars(theme);
      expect(vars['--ink']).toBe(THEMES[theme].ink);
      expect(vars['--on-ink']).toBe(THEMES[theme].onInk);
      expect(vars['--part-blue']).toBe(PART_COLORS[theme].blue);
      for (const [name, value] of Object.entries(vars)) expect(THEME_CSS).toContain(`${name}:${value}`);
    }
  });

  test('no page writes a colour of its own, but for the shadow under a picture', () => {
    const own = sources.flatMap(({ file, text }) => {
      const css = file.endsWith('.css') ? text : [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
      return [...css.replace(/--shot-shadow:[^;]*;/g, '').matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\([^)]*\)/gi)].map(
        (m) => `${file}: ${m[0]}`,
      );
    });
    expect(own).toEqual([]);
  });

  test('every custom property a page uses is set somewhere', () => {
    const all = sources.map((s) => s.text).join('\n');
    const set = new Set([...Object.keys(themeVars('dark')), ...[...all.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]!)]);
    const unknown = [...all.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]!).filter((name) => !set.has(name));
    expect(unknown).toEqual([]);
  });
});

test('the header and the footer lead to pages that exist, and the footer has all of the header', () => {
  const pages = globSync('pages/**/*.astro', { cwd: SRC }).map((f) => routeFromFile(`/${f.replaceAll('\\', '/')}`));
  const footer: string[] = FOOTER_NAV.map((n) => n.href);
  for (const { href } of FOOTER_NAV) expect(pages).toContain(href);
  for (const { href } of NAV) expect(footer).toContain(href);
});

test('every picture of the app exists and says what it shows', () => {
  const shots = sources.flatMap(({ text }) => [...text.matchAll(/<Shot\b[\s\S]*?\/>/g)].map((m) => m[0]));
  expect(shots.length).toBeGreaterThan(0);
  for (const shot of shots) {
    expect(shot).toMatch(/\balt=("[^"]{20,}"|\{)/);
    const file = /\bfile="([^"]+)"/.exec(shot)?.[1];
    if (file) expect(existsSync(join(SHOTS_DIR, file))).toBe(true);
  }
});

test("the Store page's pictures have sizes the Store takes, and captions that fit", () => {
  const dir = join(SRC, '../../desktop/msix/store-listing');
  const rows = [...readFileSync(join(dir, 'README.md'), 'utf8').matchAll(/^\| `(\d-[a-z]+\.png)` \| (.+) \|$/gm)];
  expect(rows.map((m) => m[1]!)).toEqual(globSync('[0-9]-*.png', { cwd: dir }).sort());
  const size = (file: string) => {
    const png = readFileSync(join(dir, file));
    return [png.readUInt32BE(16), png.readUInt32BE(20)] as const;
  };
  for (const [, file, caption] of rows) {
    const [w, h] = size(file!);
    expect(w).toBeWithin(1366, 3841);
    expect(h).toBeWithin(768, 2161);
    expect(caption!.length).toBeLessThanOrEqual(200);
  }
  expect(size('icon-300.png')).toEqual([300, 300]);
  expect(size('hero-1920x1080.png')).toEqual([1920, 1080]);
});
