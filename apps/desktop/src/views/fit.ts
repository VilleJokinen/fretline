/** How large the tab is drawn where the zoom follows the room there is: in Focus and in the strip. Pure functions. */
import { ZOOM_RANGE } from '../settings/settings.ts';

/** alphaTab draws fret numbers in a 14 px font at zoom 1 (RenderingResources.tablatureFont). */
export const FRET_PX_AT_ZOOM_1 = 14;
/** Fret number height the stage view aims for: readable from about a metre. */
export const STAGE_FRET_PX = 30;
/** Share of the free height one staff system may take, so it never touches the edges. */
const FILL = 0.94;

export interface StageFit {
  /** Zoom the score is rendered at now. */
  zoom: number;
  /** Height of one rendered staff system at that zoom, px. */
  systemHeight: number;
  /** Height free for the score, px. */
  available: number;
  /** Fret number height to aim for, px. */
  fretPx?: number;
  range?: readonly [number, number];
}

/**
 * Zoom for the stage view: fret numbers at {@link STAGE_FRET_PX}, unless one staff system would no
 * longer fit the free height; then the largest zoom at which it does. Steps of 0.1, like the zoom control.
 */
export function stageZoom({ zoom, systemHeight, available, fretPx = STAGE_FRET_PX, range = ZOOM_RANGE }: StageFit): number {
  const want = fretPx / FRET_PX_AT_ZOOM_1;
  const perZoom = zoom > 0 ? systemHeight / zoom : 0;
  const fits = perZoom > 0 && available > 0 ? (available * FILL) / perZoom : want;
  const z = Math.floor(Math.min(want, fits) * 10 + 1e-6) / 10;
  return Math.min(range[1], Math.max(range[0], z));
}

/** The same for Focus at a card's height: a taller window is a larger screen, or one further away. */
export const stageFretPx = (height: number): number => Math.min(34, Math.max(22, height / 24.5));

/** How much of the card's height a strip's staves take, with their stems and beams, and all of the line at most. */
const STRIP_STAVES = 0.385;
const STRIP_LINE = 0.95;
/** The stems and beams under the staves, at 100 %. */
const BEAMS = 26;

/**
 * Zoom for the strip: its line is as large as the card is high, and all of it is in the card. `staves` (one track's) and `row`
 * are heights at 100 %; `around` is what the drawing has above and below the row, the same number of px at every zoom.
 */
export function stripFit({ staves, row, around = 0, height }: { staves: number; row: number; around?: number; height: number }): number {
  if (height <= 0) return 1;
  const line = Math.max(1, row);
  const z = Math.min((height * STRIP_STAVES) / (staves + BEAMS), (height * STRIP_LINE) / line, (height - around) / line);
  return Math.min(ZOOM_RANGE[1], Math.max(ZOOM_RANGE[0], Math.floor(z * 10 + 1e-6) / 10));
}
