/**
 * Theme tokens. The same tokens drive the CSS custom properties and alphaTab's
 * display resources, so both stay in sync (docs/07).
 */
import type { Theme, ThemeChoice } from '../settings/settings.ts';

export interface ThemeTokens {
  bg: string;
  surface: string;
  surface2: string;
  border: string;
  /** Edge of text inputs: ≥ 3:1 against bg and surface (WCAG 1.4.11). */
  controlBorder: string;
  text: string;
  textDim: string;
  accent: string;
  accentText: string;
  danger: string;
  /** Good-pass green (Okabe–Ito based); bg text on it ≥ 4.5:1. */
  good: string;
  /** Score colours. */
  scoreGlyph: string;
  scoreSecondary: string;
  scoreStaffLine: string;
  scoreBarSeparator: string;
  scoreBarNumber: string;
  scoreInfo: string;
  /** Playback overlays. */
  cursor: string;
  barTint: string;
  nextBarTint: string;
  loopTint: string;
  section: string;
}

export const THEMES: Record<Theme, ThemeTokens> = {
  dark: {
    bg: '#121417',
    surface: '#1a1d22',
    surface2: '#23272e',
    border: '#2f343c',
    controlBorder: '#6b7380',
    text: '#e9ecef',
    textDim: '#9aa3ad',
    accent: '#e69f00',
    accentText: '#121417',
    danger: '#ef6b5b',
    good: '#2fbf8f',
    // #f1f3f5 on #121417 ≈ 16.9:1, well above the 7:1 floor for fret numbers.
    scoreGlyph: '#f1f3f5',
    scoreSecondary: '#aab3bd',
    scoreStaffLine: '#59616c',
    scoreBarSeparator: '#7b8490',
    scoreBarNumber: '#8f98a3',
    scoreInfo: '#e9ecef',
    cursor: 'rgba(230, 159, 0, 0.85)',
    barTint: 'rgba(86, 180, 233, 0.13)',
    nextBarTint: 'rgba(86, 180, 233, 0.05)',
    loopTint: 'rgba(230, 159, 0, 0.08)',
    section: '#56b4e9',
  },
  light: {
    bg: '#fbfbfa',
    surface: '#f1f1ee',
    surface2: '#e6e6e1',
    border: '#d3d3cc',
    controlBorder: '#80868e',
    text: '#16181b',
    textDim: '#5d636b',
    accent: '#8f5600',
    accentText: '#ffffff',
    danger: '#b3261e',
    good: '#007a59',
    // #111315 on #fbfbfa ≈ 18.5:1.
    scoreGlyph: '#111315',
    scoreSecondary: '#3d434a',
    scoreStaffLine: '#8d939a',
    scoreBarSeparator: '#5d636b',
    scoreBarNumber: '#5d636b',
    scoreInfo: '#16181b',
    cursor: 'rgba(143, 86, 0, 0.85)',
    barTint: 'rgba(0, 114, 178, 0.10)',
    nextBarTint: 'rgba(0, 114, 178, 0.04)',
    loopTint: 'rgba(143, 86, 0, 0.08)',
    section: '#0072b2',
  },
};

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

/** Okabe–Ito string colours, string 1 (high) → 7. */
export const STRING_COLORS = ['#E69F00', '#56B4E9', '#F0E442', '#009E73', '#CC79A7', '#D55E00', '#0072B2'] as const;

export function applyThemeCss(theme: Theme, root: HTMLElement = document.documentElement): void {
  const t = THEMES[theme];
  root.dataset.theme = theme;
  for (const [k, v] of Object.entries(t)) {
    root.style.setProperty(`--${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, v);
  }
  root.style.colorScheme = theme;
  root.ownerDocument?.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.bg);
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
