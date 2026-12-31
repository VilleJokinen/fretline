/**
 * The app's colours as CSS custom properties, read from the app's own theme when the site is built, so there is no
 * second list. Same names as in the app (docs/38-design.md#colours): `--frame`, `--on-ink`, `--part-blue`. The visitor's
 * system picks dark or light.
 */
import { PART_COLORS, THEMES } from '../../../desktop/src/theme/theme.ts';

type Theme = keyof typeof THEMES;

/** What the site has no use for: how a score is drawn, and mixes of colours on it. */
const NOT_HERE = /^(score|wash|map|scrim|record)/;
const other = (theme: Theme): Theme => (theme === 'dark' ? 'light' : 'dark');

export function themeVars(theme: Theme): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(THEMES[theme])) {
    if (!NOT_HERE.test(name)) vars[`--${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`] = value;
  }
  for (const [name, value] of Object.entries(PART_COLORS[theme])) vars[`--part-${name}`] = value;
  // Second-line text on an ink fill: ink is the other theme's background, more or less.
  vars['--dim-on-ink'] = THEMES[other(theme)].dim;
  // The pictures of the app are dark in both.
  vars['--shot'] = THEMES.dark.frame;
  return vars;
}

const block = (theme: Theme) =>
  `:root{${Object.entries(themeVars(theme))
    .map(([name, value]) => `${name}:${value}`)
    .join(';')}}`;

/** Dark, and light for those whose system is light. */
export const THEME_CSS = `${block('dark')}@media (prefers-color-scheme:light){${block('light')}}`;

/** What the browser paints around the page. */
export const FRAME = { dark: THEMES.dark.frame, light: THEMES.light.frame };
