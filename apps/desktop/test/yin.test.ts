import { describe, expect, test } from 'bun:test';
import { detectPitch, historyLen } from '../src/recording/yin.ts';

const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

/** Plucked-string-like tone: harmonics falling off as 1/k, fundamental weaker than the 2nd. */
function stringTone(hz: number, rate: number, secs: number): Float32Array {
  const n = Math.floor(rate * secs);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let s = 0.25 * Math.sin(2 * Math.PI * hz * t);
    for (let k = 2; k < 8; k++) s += (0.4 / k) * Math.sin(2 * Math.PI * hz * k * t + k);
    x[i] = 0.3 * s;
  }
  return x;
}

describe('yin', () => {
  test('guitar and bass open strings within a cent', () => {
    for (const rate of [44_100, 48_000, 96_000]) {
      for (const hz of [30.87, 41.2, 82.41, 110, 146.83, 196, 246.94, 329.63, 659.26, 1318.5]) {
        const x = stringTone(hz, rate, 0.2);
        const p = detectPitch(x.subarray(x.length - historyLen(rate)), rate);
        expect(p).not.toBeNull();
        expect(Math.abs(cents(p!.hz, hz))).toBeLessThan(1);
        expect(p!.clarity).toBeGreaterThan(0.9);
      }
    }
  });
  test('a slightly flat string reads flat', () => {
    const hz = 110 * 2 ** (-7 / 1200);
    const p = detectPitch(stringTone(hz, 48_000, 0.2), 48_000)!;
    expect(Math.abs(cents(p.hz, 110) + 7)).toBeLessThan(1);
  });
  test('silence and noise have no pitch', () => {
    expect(detectPitch(new Float32Array(8000), 48_000)).toBeNull();
    let seed = 1;
    const noise = new Float32Array(8000).map(() => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return (seed >>> 8) / (1 << 24) - 0.5;
    });
    expect(detectPitch(noise, 48_000)).toBeNull();
    expect(detectPitch(new Float32Array(10).fill(0.1), 48_000)).toBeNull();
  });
});
