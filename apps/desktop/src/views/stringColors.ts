/** Per-string colours shared by the fretboard, the highway and the tab (docs/07 rule 8). String 1 is the highest. */
import type { Theme } from '../settings/settings.ts';
import { STRING_COLORS, THEMES, contrastRatio } from '../theme/theme.ts';

export { STRING_COLORS };

export function stringColor(string: number): string {
  return STRING_COLORS[Math.max(0, Math.min(STRING_COLORS.length - 1, string - 1))]!;
}

/** Black or white, whichever reads better on the string's colour. */
export function onStringColor(string: number): '#000000' | '#ffffff' {
  const c = stringColor(string);
  return contrastRatio(c, '#000000') >= contrastRatio(c, '#ffffff') ? '#000000' : '#ffffff';
}

/** Minimum contrast of a coloured fret number against the score background (WCAG AA for text). */
export const TAB_COLOR_CONTRAST = 4.5;

const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0');
function mix(a: string, b: string, t: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => hex(p(a, i) * (1 - t) + p(b, i) * t)).join('')}`;
}

/**
 * The string's colour for fret numbers in the tab. The pale and dark Okabe–Ito colours
 * don't read as text on every background (yellow on the light theme, blue on the dark one),
 * so each is moved toward the text colour just far enough to reach {@link TAB_COLOR_CONTRAST}.
 */
export function tabStringColor(string: number, theme: Theme): string {
  const bg = THEMES[theme].bg;
  const toward = theme === 'dark' ? '#ffffff' : '#000000';
  const base = stringColor(string);
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const c = mix(base, toward, Math.min(t, 1));
    if (contrastRatio(c, bg) >= TAB_COLOR_CONTRAST) return c;
  }
  return toward;
}
