import { describe, expect, test } from 'bun:test';
import * as alphaTab from '@coderline/alphatab';
import { parseAlphaTex } from '../src/roundtrip.ts';
import { scoreToSong } from '../src/import-score.ts';
import { toAlphaTex } from '../src/to-alphatex.ts';
import { baseSong } from './helpers.ts';

/** Pitch-wheel values alphaTab plays for the song's notes, as [position 0–60 in the note, quarter-tones]. */
function playedBend(song: any): [number, number][] {
  const score = parseAlphaTex(toAlphaTex(song).tex).score!;
  const bends: [number, number][] = [];
  const handler = new Proxy({} as any, {
    get: (_t, k) =>
      k === 'addNoteBend' ? (_tr: number, tick: number, _c: number, _k: number, v: number) => bends.push([tick, v]) : () => {},
  });
  const settings = new alphaTab.Settings();
  settings.core.logLevel = alphaTab.LogLevel.None;
  new alphaTab.midi.MidiFileGenerator(score, settings, handler).generate();
  const ticks = 3840; // a whole note at 960 per quarter
  // 8192 = centre; alphaTab uses a 16-semitone range, so a quarter-tone is 8192 / 16 / 2
  return bends.map(([t, v]) => [Math.round((t / ticks) * 60), Math.round((v - 8192) / 256)]);
}

const valueAt = (pts: [number, number][], pos: number) => pts.filter(([p]) => p <= pos).at(-1)![1];

function songWithBend(bend: unknown, whammy?: unknown) {
  const song = baseSong();
  song.sections[0].bars[0].tracks.gtr.beats[0] = { d: 1, notes: [{ s: 3, f: 7, bend }], ...(whammy ? { whammy } : {}) };
  return song;
}

describe('custom bends play every point (alphaTab drops middle points of 3–4 point bends)', () => {
  test('bend up in the first half, hold in the second', () => {
    const played = playedBend(
      songWithBend({
        type: 'custom',
        points: [
          [0, 0],
          [30, 4],
          [60, 4],
        ],
      }),
    );
    expect(valueAt(played, 30)).toBe(4);
    expect(valueAt(played, 45)).toBe(4);
    expect(valueAt(played, 15)).toBeGreaterThanOrEqual(1);
    expect(valueAt(played, 15)).toBeLessThanOrEqual(3);
  });

  test('hold, then bend late (4 points with equal middles)', () => {
    const played = playedBend(
      songWithBend({
        type: 'custom',
        points: [
          [0, 0],
          [20, 0],
          [40, 0],
          [60, 4],
        ],
      }),
    );
    expect(valueAt(played, 38)).toBe(0);
    expect(valueAt(played, 60)).toBe(4);
  });

  test('presets and straight custom lines are written unchanged', () => {
    expect(toAlphaTex(songWithBend({ type: 'full' })).tex).toContain('be (0 0 60 4)');
    expect(toAlphaTex(songWithBend({ type: 'bendRelease', amount: 'full' })).tex).toContain('be (0 0 20 4 40 4 60 0)');
    expect(
      toAlphaTex(
        songWithBend({
          type: 'custom',
          points: [
            [0, 0],
            [30, 2],
            [60, 4],
          ],
        }),
      ).tex,
    ).toContain('be (0 0 30 2 60 4)');
  });

  test('a padded bend imports back as the points the song had', () => {
    const points = [
      [0, 0],
      [30, 4],
      [60, 4],
    ];
    const score = parseAlphaTex(toAlphaTex(songWithBend({ type: 'custom', points })).tex).score!;
    const back = scoreToSong(score) as any;
    const note = (Object.values(back.song.sections[0].bars[0].tracks)[0] as any).beats[0].notes[0];
    expect(note.bend).toEqual({ type: 'custom', points });
  });

  test('custom whammy keeps its middle point', () => {
    const tex = toAlphaTex(
      songWithBend(undefined, {
        type: 'custom',
        points: [
          [0, 0],
          [50, -2],
          [60, -8],
        ],
      }),
    ).tex;
    expect(tex).toContain('0 0 50 -2 60 -8 60 -8 60 -8');
  });
});
