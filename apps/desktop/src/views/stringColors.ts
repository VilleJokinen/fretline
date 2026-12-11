/** Per-string colours shared by the fretboard, the highway and the tab (docs/07 rule 8). String 1 is the highest. */
import { STRING_COLORS, contrastRatio } from '../theme/theme.ts';

export { STRING_COLORS };

export function stringColor(string: number): string {
  return STRING_COLORS[Math.max(0, Math.min(STRING_COLORS.length - 1, string - 1))]!;
}

/** Black or white, whichever reads better on the string's colour. */
export function onStringColor(string: number): '#000000' | '#ffffff' {
  const c = stringColor(string);
  return contrastRatio(c, '#000000') >= contrastRatio(c, '#ffffff') ? '#000000' : '#ffffff';
}
