/**
 * What Focus counts: the beat under the cursor and the count-in.
 * Pure functions, so the view only reads the clock and draws.
 */
import { TICKS_PER_QUARTER } from '../player/timeline.ts';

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
