/**
 * Stage view maths: the practice-mode zoom fit, the beat under the cursor and the count-in.
 * Pure functions, so the view only reads the clock and draws.
 */
import { TICKS_PER_QUARTER } from '../player/timeline.ts';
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

/** A beat position: `beat` counts from 0, `phase` is how far through it (0..1). */
export interface BeatPosition {
  beat: number;
  beats: number;
  phase: number;
}

/** Ticks in one beat of a time signature's denominator (a quarter is {@link TICKS_PER_QUARTER}). */
export const beatTicks = (denominator: number): number => (TICKS_PER_QUARTER * 4) / Math.max(1, denominator);

/**
 * The beat of a bar at `tick`. A short bar (a pickup) has fewer beats than its time signature says;
 * the count follows what is written.
 */
export function beatInBar(bar: { startTick: number; endTick: number; timeSignature: [number, number] }, tick: number): BeatPosition {
  const len = beatTicks(bar.timeSignature[1]);
  const beats = Math.max(1, Math.round((bar.endTick - bar.startTick) / len));
  const pos = Math.max(0, (tick - bar.startTick) / len);
  const beat = Math.min(beats - 1, Math.floor(pos));
  return { beat, beats, phase: Math.min(1, pos - beat) };
}

/**
 * Length of one count-in beat in wall-clock ms. Matches the player: one bar of the time
 * signature's numerator at the bar's tempo (quarters per minute), at the playback speed.
 */
export function countInBeatMs(tempo: number, denominator: number, speed: number): number {
  return ((60000 / Math.max(1, tempo)) * (4 / Math.max(1, denominator))) / Math.max(0.01, speed);
}

/** The count-in beat `elapsedMs` after it started, or null before it is heard and once it is over. */
export function countInAt(elapsedMs: number, beats: number, beatMs: number): BeatPosition | null {
  if (!(beatMs > 0) || beats < 1 || elapsedMs < 0) return null;
  const pos = elapsedMs / beatMs;
  if (pos >= beats) return null;
  const beat = Math.floor(pos);
  return { beat, beats, phase: pos - beat };
}
