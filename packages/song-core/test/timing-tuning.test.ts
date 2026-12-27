import { describe, expect, test } from 'bun:test';
import {
  barTicks,
  beatTicks,
  beatUnits,
  describeUnits,
  restValuesFor,
  TUPLET_RATIOS,
  unitsToQuarters,
  UNITS_PER_TICK,
} from '../src/timing.ts';
import { BASS_TUNINGS, firstAscendingString, GUITAR_TUNINGS, parsePitch, pitchName, tuningWords } from '../src/tuning.ts';

describe('timing', () => {
  test('plain, dotted and tuplet durations', () => {
    expect(beatTicks({ d: 1 })).toBe(3840);
    expect(beatTicks({ d: 4 })).toBe(960);
    expect(beatTicks({ d: 64 })).toBe(60);
    expect(beatTicks({ d: 4, dots: 1 })).toBe(1440);
    expect(beatTicks({ d: 4, dots: 2 })).toBe(1680);
    expect(beatTicks({ d: 8, tuplet: [3, 2] })).toBe(320);
  });

  test('every supported duration is an exact integer in units', () => {
    for (const d of [1, 2, 4, 8, 16, 32, 64])
      for (const dots of [0, 1, 2])
        for (const tuplet of [undefined, ...TUPLET_RATIOS]) {
          const exact = ((3840 * UNITS_PER_TICK) / d) * [1, 1.5, 1.75][dots]! * (tuplet ? tuplet[1] / tuplet[0] : 1);
          expect(beatUnits({ d, dots, tuplet })).toBe(exact);
          expect(Number.isInteger(exact)).toBe(true);
        }
  });

  test('complete tuplet groups fill their nominal span exactly', () => {
    for (const [n, den] of TUPLET_RATIOS) {
      const group = n * beatUnits({ d: 16, tuplet: [n, den] });
      expect(group).toBe(den * beatUnits({ d: 16 }));
    }
  });

  test('bar lengths', () => {
    expect(barTicks([4, 4])).toBe(3840);
    expect(barTicks([7, 8])).toBe(3360);
    expect(barTicks([6, 8])).toBe(2880);
    expect(barTicks([5, 4])).toBe(4800);
  });

  test('describeUnits and quarters', () => {
    expect(describeUnits(beatUnits({ d: 8 }))).toBe('an eighth note');
    expect(describeUnits(beatUnits({ d: 4, dots: 1 }))).toBe('a dotted quarter note');
    expect(describeUnits(beatUnits({ d: 8, tuplet: [3, 2] }))).toBe('0.333 quarter notes');
    expect(unitsToQuarters(beatUnits({ d: 2 }))).toBe(2);
  });

  test('restValuesFor fills a 7/8 bar', () => {
    expect(restValuesFor(3360 * UNITS_PER_TICK)).toEqual([2, 4, 8]);
  });
});

describe('tuning', () => {
  test('a tuning in words: its name, or its notes, and the capo', () => {
    const of = (name: string) => GUITAR_TUNINGS[name]!.map(parsePitch) as number[];
    expect(tuningWords(of('Standard E'))).toBe('E standard');
    expect(tuningWords(of('Drop D'), 2)).toBe('Drop D, capo 2');
    expect(tuningWords(BASS_TUNINGS['Standard']!.map(parsePitch) as number[])).toBe('E standard');
    expect(tuningWords(['C4', 'A3', 'G3', 'D3', 'A2', 'D2'].map(parsePitch) as number[])).toBe('D A D G A C');
  });
  test('parsePitch', () => {
    expect(parsePitch('C4')).toBe(60);
    expect(parsePitch('C#2')).toBe(37);
    expect(parsePitch('Db2')).toBe(37);
    expect(parsePitch('A0')).toBe(21);
    expect(parsePitch('B-1')).toBe(11);
    for (const bad of ['H4', 'C', 'c4', 'C##4', 'E10', '']) expect(parsePitch(bad)).toBeNull();
  });

  test('pitchName round-trips', () => {
    for (let m = 12; m < 120; m++) expect(parsePitch(pitchName(m))).toBe(m);
    expect(pitchName(37)).toBe('C#2');
  });

  test('presets descend from string 1', () => {
    for (const t of [...Object.values(GUITAR_TUNINGS), ...Object.values(BASS_TUNINGS)]) {
      expect(firstAscendingString(t.map((p) => parsePitch(p)!))).toBe(0);
    }
    expect(firstAscendingString([40, 45, 50])).toBe(2);
  });
});
