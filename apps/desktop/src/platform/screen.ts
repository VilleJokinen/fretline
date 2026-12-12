/**
 * Layout classes by viewport size (docs/07-rendering-and-ui.md). App.svelte turns them
 * into the `narrow` and `phone` classes the components style against.
 */

/** Below this width the library and Record panel open over the score. */
export const NARROW_WIDTH = 1100;

/** A phone, in either orientation: the reduced player. */
export function isPhone(width: number, height: number): boolean {
  return width < 600 || (height <= 500 && width < 1024);
}

export const SMALL_SCREEN_EDIT = 'Editing needs a tablet or a computer.';
