/**
 * Every colour in the app (docs/38-design.md#colours). The same names drive the CSS custom properties and
 * alphaTab's display resources, so both stay in sync. Components use these names and no colours of their own
 * (test/tokens.test.ts); test/theme.test.ts checks the contrast of each pair.
 */
import type { Theme, ThemeChoice } from '../settings/settings.ts';

export interface ThemeTokens {
  /** The window behind everything: top bar, map, dock, side navigation. */
  frame: string;
  /** What the tab lies on, panels, pages, windows. */
  page: string;
  /** Things that float: menus, pop-ups, the view control. */
  raise: string;
  /** A quiet button. */
  key: string;
  /** The same button under the pointer, or switched on. */
  key2: string;
  /** Dividing lines. */
  line: string;
  /** Edge of a text field: ≥ 3:1 against frame and page (WCAG 1.4.11). */
  field: string;
  /** Text, icons, the main button, "on". */
  ink: string;
  /** Second-line text, resting icons. Not on key2 in the light theme (4.23:1). */
  dim: string;
  /** Small headings outside the score, only on frame and page. */
  faint: string;
  onInk: string;
  /** Text on a part colour or a person's colour. */
  onPaint: string;
  /** The record dot, the Stop button and what is being recorded. */
  record: string;
  /** Delete, remove, leave, and error text. */
  danger: string;
  /** Under things that float, and nothing else. */
  shadow: string;
  /** Over the app behind a window or a drawer. */
  scrim: string;
  /** Score colours. The first is for notes, fret numbers, chords, title, artist and tuning. */
  scoreGlyph: string;
  scoreSecondary: string;
  scoreStaffLine: string;
  scoreBarSeparator: string;
  scoreBarNumber: string;
  /**
   * How much of a part's colour lies over what is under it, mixed in OKLab (`mix`): over `page` the bars in the loop
   * (with no loop, the next bar), the bar being played and the beat being played; over `frame` a part on the map that
   * isn't the one meant.
   */
  washLoop: string;
  washBar: string;
  washBeat: string;
  mapQuiet: string;
}

export const THEMES: Record<Theme, ThemeTokens> = {
  dark: {
    frame: '#161719',
    page: '#212225',
    raise: '#2e3035',
    key: '#2a2c30',
    key2: '#3a3d42',
    line: '#3a3d42',
    field: '#6d7076',
    ink: '#f4f4f1',
    dim: '#a9abb0',
    faint: '#8b8e94',
    onInk: '#17181a',
    onPaint: '#17181a',
    record: '#ff5a4f',
    danger: '#ff8a80',
    shadow: '0 1px 0 rgba(255, 255, 255, 0.05) inset, 0 14px 40px rgba(0, 0, 0, 0.45)',
    scrim: 'rgba(0, 0, 0, 0.5)',
    scoreGlyph: '#f3f3f0',
    scoreSecondary: '#b6b8bc',
    scoreStaffLine: '#5a5d63',
    scoreBarSeparator: '#7d8087',
    scoreBarNumber: '#a6aab0',
    washLoop: '13%',
    washBar: '19%',
    washBeat: '25%',
    mapQuiet: '26%',
  },
  light: {
    frame: '#e2e3e5',
    page: '#ffffff',
    raise: '#ffffff',
    key: '#d3d5d8',
    key2: '#c3c6ca',
    line: '#d3d5d8',
    field: '#7e8187',
    ink: '#17181a',
    dim: '#54575d',
    faint: '#62656b',
    onInk: '#ffffff',
    onPaint: '#17181a',
    record: '#cf2e22',
    danger: '#b2251a',
    shadow: '0 0 0 1px rgba(20, 22, 26, 0.09), 0 14px 40px rgba(20, 22, 26, 0.2)',
    scrim: 'rgba(0, 0, 0, 0.5)',
    scoreGlyph: '#17181a',
    scoreSecondary: '#585b61',
    scoreStaffLine: '#a6a9ae',
    scoreBarSeparator: '#6f7278',
    scoreBarNumber: '#606369',
    washLoop: '20%',
    washBar: '32%',
    washBeat: '46%',
    mapQuiet: '42%',
  },
};

/** The typeface, for what is drawn rather than styled: the score and the canvases. app.css sets the same one. */
export const FONT = "'Schibsted Grotesk', system-ui, 'Segoe UI', Roboto, sans-serif";

/** The same with medium as its normal weight, for the score, which knows only normal and bold (app.css). */
export const SCORE_FONT = "'Schibsted Grotesk Score', system-ui, 'Segoe UI', Roboto, sans-serif";

/**
 * Resolves once the typeface is there: the score measures its texts with it before the first drawing. It is
 * preloaded (index.html), so this seldom waits. A missing or slow file holds the score back for `patience` at most:
 * then the system's typeface takes over. alphaTab would go on waiting, because before it draws it asks for
 * `document.fonts.ready`, which comes only when nothing is loading any more; so that is answered for it. When the file
 * arrives later the texts change to it, with the widths they were given until the score is drawn again.
 */
export async function fontReady(patience = 3000): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const late = new Promise((done) => setTimeout(done, patience, 'late'));
  const first = await Promise.race([
    Promise.all([document.fonts.load(`400 14px ${SCORE_FONT}`), document.fonts.load(`700 14px ${SCORE_FONT}`)]).catch(() => {}),
    late,
  ]);
  if (first === 'late') Object.defineProperty(document.fonts, 'ready', { configurable: true, value: Promise.resolve(document.fonts) });
}

/** Where public/theme-boot.js reads the choice from, so the first paint already has the right theme. */
export const THEME_CHOICE_KEY = 'fretline.themeChoice';

export function rememberThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_CHOICE_KEY, choice);
  } catch {
    /* blocked or full: the next start may paint the system's theme for a moment */
  }
}

export const resolveTheme = (choice: ThemeChoice, systemLight: boolean): Theme =>
  choice === 'system' ? (systemLight ? 'light' : 'dark') : choice;

/** Text on a string's colour: whichever of the two reads better (views/stringColors.ts). */
export const BLACK = '#000000';
export const WHITE = '#ffffff';

/**
 * The colours of song parts, for nothing else (docs/38-design.md#the-colours-of-song-parts). Text on them is onPaint.
 * `none` is the grey of bars that belong to no part. Which part has which colour: partColor.ts.
 */
export const PART_COLORS = {
  dark: {
    sand: '#d9d3c4',
    blue: '#8ec2e0',
    violet: '#bda7e8',
    coral: '#f28b6c',
    green: '#92d0ab',
    yellow: '#ecc65f',
    pink: '#f0a9bb',
    none: '#bdbec2',
  },
  light: {
    sand: '#cfc7b2',
    blue: '#7fbbde',
    violet: '#b49ce6',
    coral: '#f0805e',
    green: '#83c99f',
    yellow: '#e9bd4c',
    pink: '#ee9ab0',
    none: '#b4b6ba',
  },
} as const satisfies Record<Theme, Record<string, string>>;

/** The same colours as thin lines: dark enough on white in the light theme, unchanged in the dark one. */
export const PART_LINES: Record<Theme, Record<keyof typeof PART_COLORS.dark, string>> = {
  dark: PART_COLORS.dark,
  light: {
    sand: '#7d735c',
    blue: '#2878a6',
    violet: '#7452bd',
    coral: '#c2482a',
    green: '#28804f',
    yellow: '#8f6800',
    pink: '#b83e61',
    none: '#62656b',
  },
};

/** Track colours in Tracks and the Edit menu. They go with steps 6 and 9 of the redesign: colour is a song part. */
export const TRACK_COLORS = ['#e69f00', '#2fbf8f', '#56b4e9', '#cc79a7', '#f0e442', '#d55e00', '#0072b2', '#9aa3ad'] as const;

/** Okabe–Ito string colours, string 1 (high) → 7. */
export const STRING_COLORS = ['#E69F00', '#56B4E9', '#F0E442', '#009E73', '#CC79A7', '#D55E00', '#0072B2'] as const;

export function applyThemeCss(theme: Theme, root: HTMLElement = document.documentElement): void {
  const t = THEMES[theme];
  root.dataset.theme = theme;
  for (const [k, v] of Object.entries(t)) {
    root.style.setProperty(`--${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, v);
  }
  for (const [k, v] of Object.entries(PART_COLORS[theme])) root.style.setProperty(`--part-${k}`, v);
  for (const [k, v] of Object.entries(PART_LINES[theme])) root.style.setProperty(`--part-line-${k}`, v);
  root.style.colorScheme = theme;
  root.ownerDocument?.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.page);
}

/** WCAG relative-luminance contrast ratio between two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** `share` of `a` over `b`, mixed as CSS `color-mix(in oklab, …)` does. */
export function mix(a: string, b: string, share: number): string {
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

/** Everything a part's colour turns the page into on the tab, for every colour: what the notes must be readable on. */
export function partWashes(theme: Theme): string[] {
  const { page, washLoop, washBar, washBeat } = THEMES[theme];
  return Object.values(PART_COLORS[theme]).flatMap((c) =>
    [washLoop, washBar, washBeat].map((share) => mix(c, page, parseFloat(share) / 100)),
  );
}
