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
   * Playback marks. The washes are a grey as light as the part colours, at the strengths 38 gives for a
   * part colour over the page (loop and next bar 13 and 20 %, the bar being played 19 and 32 %), until the
   * parts have their colours (docs/design/03-part-colours.md). In ink the bar numbers couldn't be read on them.
   */
  cursor: string;
  barTint: string;
  nextBarTint: string;
  loopTint: string;
  /** A part of the song in the Tracks ruler. */
  section: string;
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
    cursor: '#f4f4f1',
    barTint: '#3b3c3f',
    nextBarTint: '#333437',
    loopTint: '#333437',
    section: '#3a3d42',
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
    cursor: '#17181a',
    barTint: '#e6e7e8',
    nextBarTint: '#f0f0f1',
    loopTint: '#f0f0f1',
    section: '#c3c6ca',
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

/** The colours of song parts, for nothing else (docs/38-design.md#the-colours-of-song-parts). Text on them is onPaint. */
export const PART_COLORS: Record<Theme, Record<'sand' | 'blue' | 'violet' | 'coral' | 'green' | 'yellow' | 'pink', string>> = {
  dark: { sand: '#d9d3c4', blue: '#8ec2e0', violet: '#bda7e8', coral: '#f28b6c', green: '#92d0ab', yellow: '#ecc65f', pink: '#f0a9bb' },
  light: { sand: '#cfc7b2', blue: '#7fbbde', violet: '#b49ce6', coral: '#f0805e', green: '#83c99f', yellow: '#e9bd4c', pink: '#ee9ab0' },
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
