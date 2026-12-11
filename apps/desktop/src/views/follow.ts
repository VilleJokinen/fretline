/** Where the horizontal score should scroll to keep the cursor in view. */

/** Continuous follow keeps the cursor at 30 % from the left. */
export const FOLLOW_AT = 0.3;
/** Page-flip (reduced motion): flip when the cursor passes 90 % of the width; the new page starts with it at 10 %. */
export const FLIP_AT = 0.9;
export const FLIP_TO = 0.1;

/** New scrollLeft, or null to leave the view alone. */
export function followScrollLeft(cursorX: number, scrollLeft: number, width: number, reducedMotion: boolean): number | null {
  if (!reducedMotion) return Math.max(0, cursorX - width * FOLLOW_AT);
  const rel = cursorX - scrollLeft;
  if (rel >= width * FLIP_TO * 0.5 && rel <= width * FLIP_AT) return null;
  return Math.max(0, cursorX - width * FLIP_TO);
}
