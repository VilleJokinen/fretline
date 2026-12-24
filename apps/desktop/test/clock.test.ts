import { describe, expect, test } from 'bun:test';
import { EASE_DURATION_MS, PlaybackClock } from '../src/player/clock.ts';

function fakeClock() {
  let t = 1000;
  const clock = new PlaybackClock(() => t);
  return { clock, advance: (ms: number) => (t += ms) };
}

describe('PlaybackClock', () => {
  test('frozen while paused', () => {
    const { clock, advance } = fakeClock();
    clock.sync(500);
    advance(200);
    expect(clock.now()).toBe(500);
  });

  test('extrapolates with speed while playing', () => {
    const { clock, advance } = fakeClock();
    clock.sync(0, true);
    clock.setPlaying(true);
    advance(100);
    expect(clock.now()).toBe(100);
    clock.setSpeed(0.5);
    advance(100);
    expect(clock.now()).toBe(150);
  });

  test('pausing keeps the shown value', () => {
    const { clock, advance } = fakeClock();
    clock.setPlaying(true);
    advance(250);
    clock.setPlaying(false);
    advance(1000);
    expect(clock.now()).toBe(250);
  });

  test('what is heard is late, but never before where the music began', () => {
    const { clock, advance } = fakeClock();
    clock.sync(4000, true);
    expect(clock.heard(234)).toBe(4000);
    clock.setPlaying(true);
    advance(100);
    expect(clock.heard(234)).toBe(4000);
    advance(900);
    expect(clock.heard(234)).toBe(4766);
    // The loop wraps: it waits at the loop's start, and a small correction later changes nothing about that.
    clock.sync(4000, true);
    expect(clock.heard(234)).toBe(4000);
    advance(110);
    clock.sync(4100);
    expect(clock.heard(234)).toBe(4000);
    advance(500);
    expect(clock.heard(234)).toBeCloseTo(4366);
    // Stopped, there is no sound to wait for.
    clock.setPlaying(false);
    expect(clock.heard(234)).toBeCloseTo(4600);
    // Going on from there starts there.
    clock.setPlaying(true);
    expect(clock.heard(234)).toBeCloseTo(4600);
  });

  test('small back-step is eased out, never shown as a jump back', () => {
    const { clock, advance } = fakeClock();
    clock.setPlaying(true);
    advance(100);
    clock.sync(90); // audio says 10 ms behind the interpolation
    expect(clock.now()).toBe(100);
    let prev = clock.now();
    for (let i = 0; i < 12; i++) {
      advance(10);
      const v = clock.now();
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
    // After the ease window the clock is exactly on the audio timeline.
    expect(clock.now()).toBeCloseTo(90 + 120, 6);
    expect(EASE_DURATION_MS).toBe(100);
  });

  test('large back-step and seeks snap', () => {
    const { clock, advance } = fakeClock();
    clock.setPlaying(true);
    advance(100);
    clock.sync(50);
    expect(clock.now()).toBe(50);
    clock.sync(40, true);
    expect(clock.now()).toBe(40);
  });

  test('forward corrections snap', () => {
    const { clock, advance } = fakeClock();
    clock.setPlaying(true);
    advance(100);
    clock.sync(110);
    expect(clock.now()).toBe(110);
  });
});
