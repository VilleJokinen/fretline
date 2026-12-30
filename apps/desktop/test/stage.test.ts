import { describe, expect, test } from 'bun:test';
import { TICKS_PER_QUARTER } from '../src/player/timeline.ts';
import { beatInBar, countInAt, countInBeatMs } from '../src/practice/stage.ts';
import { FRET_PX_AT_ZOOM_1, STAGE_FRET_PX, stageFretPx, stageZoom, stripFit } from '../src/views/fit.ts';

describe('stage zoom fit', () => {
  test('aims for fret numbers of about 30 px when the system fits', () => {
    // A 200 px system at zoom 1 in 700 px of free height: fret size decides.
    const z = stageZoom({ zoom: 1, systemHeight: 200, available: 700 });
    expect(z).toBe(2.1);
    expect(z * FRET_PX_AT_ZOOM_1).toBeGreaterThanOrEqual(28);
    expect(z * FRET_PX_AT_ZOOM_1).toBeLessThanOrEqual(STAGE_FRET_PX + 2);
  });

  test('measures the system per unit of zoom, whatever zoom it was rendered at', () => {
    expect(stageZoom({ zoom: 0.5, systemHeight: 100, available: 700 })).toBe(2.1);
    expect(stageZoom({ zoom: 2, systemHeight: 400, available: 700 })).toBe(2.1);
  });

  test('shrinks to keep one staff system inside the free height', () => {
    // 300 px per unit of zoom, 500 px free: 500 * 0.94 / 300 = 1.566…, floored to 1.5.
    const z = stageZoom({ zoom: 1, systemHeight: 300, available: 500 });
    expect(z).toBe(1.5);
    expect(z * 300).toBeLessThanOrEqual(500);
  });

  test('steps of 0.1, inside the zoom range', () => {
    expect(stageZoom({ zoom: 1, systemHeight: 2000, available: 300 })).toBe(0.5);
    expect(stageZoom({ zoom: 1, systemHeight: 10, available: 900, fretPx: 60 })).toBe(2.5);
    const z = stageZoom({ zoom: 1, systemHeight: 270, available: 640 });
    expect(Math.round(z * 10)).toBe(z * 10);
  });

  test('falls back to the fret target when nothing is measured yet', () => {
    expect(stageZoom({ zoom: 1, systemHeight: 0, available: 600 })).toBe(2.1);
    expect(stageZoom({ zoom: 1, systemHeight: 200, available: 0 })).toBe(2.1);
  });
});

describe('beat in bar', () => {
  const q = TICKS_PER_QUARTER;
  const bar44 = { startTick: 4 * q, endTick: 8 * q, timeSignature: [4, 4] as [number, number] };

  test('counts quarter beats in 4/4', () => {
    expect(beatInBar(bar44, 4 * q)).toEqual({ beat: 0, beats: 4, phase: 0 });
    expect(beatInBar(bar44, 5.5 * q)).toEqual({ beat: 1, beats: 4, phase: 0.5 });
    expect(beatInBar(bar44, 8 * q - 1).beat).toBe(3);
  });

  test('counts eighths in 6/8', () => {
    const bar68 = { startTick: 0, endTick: 3 * q, timeSignature: [6, 8] as [number, number] };
    expect(beatInBar(bar68, 0).beats).toBe(6);
    expect(beatInBar(bar68, 2.5 * q).beat).toBe(5);
  });

  test('a pickup bar has only the beats it holds', () => {
    const pickup = { startTick: 0, endTick: q, timeSignature: [4, 4] as [number, number] };
    expect(beatInBar(pickup, 0.5 * q)).toEqual({ beat: 0, beats: 1, phase: 0.5 });
  });

  test('stays inside the bar at its edges', () => {
    expect(beatInBar(bar44, 0).beat).toBe(0);
    expect(beatInBar(bar44, 9 * q).beat).toBe(3);
  });
});

describe('count-in timing', () => {
  test('one beat lasts a quarter at the tempo, scaled by speed', () => {
    expect(countInBeatMs(120, 4, 1)).toBe(500);
    expect(countInBeatMs(120, 4, 0.5)).toBe(1000);
    expect(countInBeatMs(120, 8, 1)).toBe(250);
    expect(countInBeatMs(90, 4, 1)).toBeCloseTo(666.67, 1);
  });

  test('shows 1 2 3 4 across one bar, then ends', () => {
    const at = (ms: number) => countInAt(ms, 4, 500)?.beat;
    expect(at(0)).toBe(0);
    expect(at(499)).toBe(0);
    expect(at(500)).toBe(1);
    expect(at(1250)).toBe(2);
    expect(at(1999)).toBe(3);
    expect(countInAt(2000, 4, 500)).toBeNull();
  });

  test('nothing before it is heard (output latency) or with a broken tempo', () => {
    expect(countInAt(-20, 4, 500)).toBeNull();
    expect(countInAt(100, 4, 0)).toBeNull();
    expect(countInAt(100, 0, 500)).toBeNull();
  });

  test('reports how far through the beat it is', () => {
    expect(countInAt(750, 4, 500)).toEqual({ beat: 1, beats: 4, phase: 0.5 });
  });
});

describe('the strip’s zoom', () => {
  const six = { staves: 65, row: 170 };
  test('the staff with its beams takes a good third of the card', () => {
    // As in the drawing: 430 px with the fretboard under it.
    expect(stripFit({ ...six, height: 430 })).toBe(1.8);
    expect(stripFit({ ...six, height: 230 })).toBe(0.9);
  });
  test('the whole line fits, and the zoom stays in its range', () => {
    expect(stripFit({ staves: 65, row: 400, height: 430 })).toBe(1);
    expect(stripFit({ ...six, height: 2000 })).toBe(2.5);
    expect(stripFit({ ...six, height: 20 })).toBe(0.5);
    expect(stripFit({ ...six, height: 0 })).toBe(1);
  });
  test('several tracks fit with what is above and below their row', () => {
    // Guitar, bass and drums at 1440 × 900 and 1024 × 640.
    for (const height of [700, 464]) {
      const zoom = stripFit({ staves: 97, row: 384, around: 80, height });
      expect(zoom * 384 + 80).toBeLessThanOrEqual(height);
      expect((zoom + 0.1) * 384 + 80).toBeGreaterThan(height);
    }
  });
});

test('Focus is larger on a taller card, within limits', () => {
  expect(stageFretPx(200)).toBe(22);
  expect(stageFretPx(656)).toBeCloseTo(26.8, 1);
  expect(stageFretPx(1200)).toBe(34);
});
