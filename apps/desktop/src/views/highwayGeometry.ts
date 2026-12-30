/**
 * Highway maths shared by the WebGL renderer and its tests: look-ahead window,
 * perspective projection, and the static instance buffers built once per song.
 */
import { tickToMs, type Timeline } from '../player/timeline.ts';
import type { NoteTrack } from './noteTrack.ts';

/** Look-ahead at 100 % speed (docs/07). */
export const LOOKAHEAD_MS = 3000;
export const MIN_WINDOW_MS = 750;
export const MAX_WINDOW_MS = 6000;
/** Strength of the perspective: 0 is flat. */
export const PERSPECTIVE = 1.6;
/** The strike line's height in the view, from the top. */
export const STRIKE_AT = 0.81;
/** How far past the strike line (ms) a played note is still drawn, fading out. */
export const FADE_MS = 250;

/** Song time shown across the highway: scales with speed so spacing stays readable. */
export function windowMs(speed: number): number {
  return Math.min(MAX_WINDOW_MS, Math.max(MIN_WINDOW_MS, LOOKAHEAD_MS * speed));
}

/** Depth (0 at the strike line, 1 at the horizon) → vertical position (0 at the strike line, 1 at the horizon) and width scale. */
export function project(depth: number, k = PERSPECTIVE): { y: number; scale: number } {
  const scale = 1 / (1 + k * depth);
  return { y: (1 - scale) / (1 - 1 / (1 + k)), scale };
}

/** Floats per note instance. */
export const NOTE_STRIDE = 8;
/** [timeMs, durMs, lane, glyph, string, tie, darkText, 0] */
export const GLYPH_DEAD = 25;

/** Lane 0 is the lowest string, on the left (the player's view). */
export function laneOf(string: number, strings: number): number {
  return strings - string;
}

export function buildNoteInstances(track: NoteTrack): Float32Array {
  let count = 0;
  for (const b of track.beats) count += b.notes.length;
  const out = new Float32Array(count * NOTE_STRIDE);
  let o = 0;
  for (const b of track.beats) {
    for (const n of b.notes) {
      out[o++] = b.ms;
      out[o++] = b.durMs;
      out[o++] = laneOf(n.string, track.strings);
      out[o++] = n.dead ? GLYPH_DEAD : Math.min(24, n.fret);
      out[o++] = n.string;
      out[o++] = n.tie ? 1 : 0;
      out[o++] = 0;
      out[o++] = 0;
    }
  }
  return out;
}

/** Bar lines (1) and beat lines (0) in played order: [ms, kind] pairs. */
export function buildLineInstances(tl: Timeline): Float32Array {
  const out: number[] = [];
  for (const bar of tl.bars) {
    const [num, den] = bar.timeSignature;
    const beatTicks = (960 * 4) / den;
    out.push(bar.startMs, 1);
    for (let i = 1; i < num; i++) {
      const tick = bar.startTick + i * beatTicks;
      if (tick < bar.endTick) out.push(tickToMs(tl, tick), 0);
    }
  }
  return new Float32Array(out);
}

/** Atlas layout for the fret numbers: 8 columns × 4 rows, cell = glyph index (0–24, 25 = ×). */
export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 4;
