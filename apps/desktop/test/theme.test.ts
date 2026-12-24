/** The colours of docs/38-design.md: each text on each background it is used on, in both themes. */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrastRatio, FONT, PART_COLORS, SCORE_FONT, THEMES, type ThemeTokens } from '../src/theme/theme.ts';

const APP = join(import.meta.dir, '..');
const read = (file: string) => readFileSync(join(APP, file), 'utf8');

/** `share` of `a` over `b`, mixed as CSS `color-mix(in oklab, …)` does. */
function mix(a: string, b: string, share: number): string {
  const lab = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const [x, y] = [lab(a), lab(b)];
  const [L, A, B] = x.map((v, i) => v * share + y[i]! * (1 - share)) as [number, number, number];
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const out = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  });
  return `#${out.join('')}`;
}

type Name = keyof ThemeTokens;
/** Text, the backgrounds it goes on, and the least contrast. */
const PAIRS: [Name, Name[], number][] = [
  ['ink', ['frame', 'page', 'raise', 'key', 'key2'], 4.5],
  ['dim', ['frame', 'page', 'raise', 'key'], 4.5],
  ['faint', ['frame', 'page'], 4.5],
  ['danger', ['frame', 'page', 'raise', 'key'], 4.5],
  ['onInk', ['ink', 'record'], 4.5],
  // Edges and icons.
  ['field', ['frame', 'page'], 3],
  ['record', ['frame', 'page', 'raise', 'key'], 3],
  ['cursor', ['page', 'barTint', 'loopTint'], 3],
  // The score.
  ['scoreGlyph', ['page', 'loopTint', 'nextBarTint', 'barTint'], 7],
  ['scoreSecondary', ['page', 'loopTint', 'nextBarTint', 'barTint'], 4.5],
  ['scoreBarNumber', ['page', 'loopTint', 'nextBarTint', 'barTint'], 4.5],
];

for (const theme of ['dark', 'light'] as const) {
  const t = THEMES[theme];
  describe(`${theme} theme`, () => {
    for (const [text, backgrounds, least] of PAIRS)
      for (const background of backgrounds)
        test(`${text} on ${background} is at least ${least}:1`, () => {
          expect(contrastRatio(t[text], t[background])).toBeGreaterThanOrEqual(least);
        });

    test('the main button under the pointer keeps its text readable', () => {
      expect(read('src/app.css')).toContain('--ink-hover: color-mix(in oklab, var(--ink) 84%, var(--page));');
      expect(contrastRatio(t.onInk, mix(t.ink, t.page, 0.84))).toBeGreaterThanOrEqual(4.5);
    });

    test('the washes are one grey at the strengths of a part colour', () => {
      const [paint, loop, bar] = theme === 'dark' ? ['#bdbec2', 0.13, 0.19] : (['#b4b6ba', 0.2, 0.32] as const);
      expect(t.loopTint).toBe(mix(paint as string, t.page, loop as number));
      expect(t.nextBarTint).toBe(t.loopTint);
      expect(t.barTint).toBe(mix(paint as string, t.page, bar as number));
    });

    test('text on the colours of song parts', () => {
      for (const paint of Object.values(PART_COLORS[theme])) expect(contrastRatio(t.onPaint, paint)).toBeGreaterThanOrEqual(6.7);
    });

    test('the first paint has the same background and text', () => {
      const boot = read('public/theme-boot.js');
      expect(boot).toContain(t.page);
      expect(boot).toContain(t.ink);
    });
  });
}

test('dim does not go on key2 in the light theme', () => {
  expect(contrastRatio(THEMES.dark.dim, THEMES.dark.key2)).toBeGreaterThanOrEqual(4.5);
  // If this ever passes, docs/38-design.md can drop the rule.
  expect(contrastRatio(THEMES.light.dim, THEMES.light.key2)).toBeLessThan(4.5);
});

test('the window, the installed app and the browser bar start in the dark page colour', () => {
  for (const file of ['src-tauri/tauri.conf.json', 'public/manifest.webmanifest', 'index.html'])
    expect(read(file)).toContain(THEMES.dark.page);
});

test('the score and the interface name the same typeface', () => {
  const css = read('src/app.css');
  expect(css).toContain(`--font: ${FONT};`);
  expect(SCORE_FONT).toBe(FONT.replace("Grotesk'", "Grotesk Score'"));
  expect(css).toContain(`font-family: ${SCORE_FONT.split(',')[0]};`);
});
