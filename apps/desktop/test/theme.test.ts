/** The colours of docs/38-design.md: each text on each background it is used on, in both themes. */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  contrastRatio,
  FONT,
  mix,
  PART_COLORS,
  PART_LINES,
  partWashes,
  SCORE_FONT,
  STRING_COLORS,
  THEMES,
  type ThemeTokens,
} from '../src/theme/theme.ts';
import { tabStringColor } from '../src/views/stringColors.ts';

const APP = join(import.meta.dir, '..');
const read = (file: string) => readFileSync(join(APP, file), 'utf8');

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
  // The score.
  ['scoreGlyph', ['page'], 7],
  ['scoreSecondary', ['page'], 4.5],
  ['scoreBarNumber', ['page'], 4.5],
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

    test('the strengths of a part colour are the ones in docs/38', () => {
      const [loop, bar, beat, quiet] = theme === 'dark' ? [13, 19, 25, 26] : [20, 32, 46, 42];
      expect([t.washLoop, t.washBar, t.washBeat, t.mapQuiet]).toEqual([`${loop}%`, `${bar}%`, `${beat}%`, `${quiet}%`]);
      const { page } = t;
      expect(partWashes(theme).slice(3, 6)).toEqual([loop, bar, beat].map((n) => mix(PART_COLORS[theme].blue, page, n! / 100)));
    });

    for (const [i, [name, paint]] of Object.entries(PART_COLORS[theme]).entries()) {
      const [loop, bar, beat] = partWashes(theme).slice(i * 3) as [string, string, string];
      test(`${name}: the score is readable on its washes`, () => {
        for (const wash of [loop, bar, beat]) {
          expect(contrastRatio(t.scoreGlyph, wash)).toBeGreaterThanOrEqual(7);
          expect(contrastRatio(t.scoreSecondary, wash)).toBeGreaterThanOrEqual(4.5);
          for (let s = 1; s <= STRING_COLORS.length; s++) expect(contrastRatio(tabStringColor(s, theme), wash)).toBeGreaterThanOrEqual(4.5);
        }
        for (const wash of [loop, bar]) expect(contrastRatio(t.scoreBarNumber, wash)).toBeGreaterThanOrEqual(4.5);
      });
      test(`${name}: text on it and on the quiet map, and its lines`, () => {
        const quiet = mix(paint, t.frame, parseFloat(t.mapQuiet) / 100);
        const line = PART_LINES[theme][name as keyof typeof PART_COLORS.dark];
        expect(contrastRatio(t.onPaint, paint)).toBeGreaterThanOrEqual(6.7);
        expect(contrastRatio(t.ink, quiet)).toBeGreaterThanOrEqual(4.5);
        // The beat box on the bar being played and on the page; the clean speed on the map (SectionBar.svelte).
        for (const under of [bar, t.page]) expect(contrastRatio(line, under)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(mix(line, t.ink, 0.92), quiet)).toBeGreaterThanOrEqual(3);
      });
    }

    test('a draft is an edge without a fill, which shows on every wash', () => {
      // A fill over the washes takes string colours and bar numbers under 4.5:1.
      const rule = /:global\(\.drafted\) \{([^}]*)\}/.exec(read('src/components/ScoreView.svelte'))![1]!;
      expect(rule).toContain('border: 2px solid var(--ink);');
      expect(rule).not.toContain('background');
      for (const wash of [t.page, ...partWashes(theme)]) expect(contrastRatio(t.ink, wash)).toBeGreaterThanOrEqual(3);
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
