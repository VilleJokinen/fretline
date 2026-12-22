import { expect, test } from 'bun:test';
import { RemoteDraw, type Clock } from '../src/shared/remote-draw.ts';

/** A clock moved by hand, and a drawing that takes `cost` ms. */
function setup(cost: number, atLeast = 0) {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: Clock = {
    now: () => now,
    set: (fn, ms) => (timers.set(next, { at: now + ms, fn }), next++),
    clear: (t) => void timers.delete(t as number),
  };
  const drawn: { at: number; from: number }[] = [];
  const state = { reports: true };
  const draw = (from = 0) => {
    drawn.push({ at: now, from: r.take(from) });
    if (state.reports) clock.set(() => r.finished(), cost);
  };
  const r = new RemoteDraw(draw, () => atLeast, clock);
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  };
  return { r, draw, drawn, advance, state };
}

test('a single edit by a bandmate is drawn at once', () => {
  const { r, drawn } = setup(100);
  r.request();
  expect(drawn).toEqual([{ at: 0, from: 0 }]);
});

test('edits that arrive during a drawing share the next one', () => {
  const { r, drawn, advance } = setup(100);
  r.request();
  advance(10);
  r.request();
  r.request();
  advance(1000);
  // Done at 100, then a pause as long as the drawing took.
  expect(drawn).toEqual([
    { at: 0, from: 0 },
    { at: 200, from: 0 },
  ]);
});

test('edits arriving faster than they can be drawn never queue up', () => {
  const { r, drawn, advance } = setup(300);
  for (let i = 0; i < 100; i++) {
    r.request();
    advance(50);
  }
  advance(2000);
  expect(drawn.length).toBeLessThanOrEqual(10);
  expect(drawn.at(-1)!.at).toBeLessThanOrEqual(5000 + 600);
});

test("the user's own edit is drawn at once and takes the waiting ones with it", () => {
  const { r, draw, drawn, advance } = setup(100);
  r.request();
  advance(10);
  r.request();
  draw(30);
  // Nothing of theirs is waiting now: only what the next edit changed is laid out again.
  draw(40);
  advance(1000);
  expect(drawn).toEqual([
    { at: 0, from: 0 },
    { at: 10, from: 0 },
    { at: 10, from: 40 },
  ]);
});

test('while playing, drawings keep their distance', () => {
  const { r, drawn, advance } = setup(100, 2000);
  for (let i = 0; i < 50; i++) {
    r.request();
    advance(100);
  }
  expect(drawn.map((d) => d.at)).toEqual([0, 2000, 4000]);
});

test('nothing waiting is drawn after another song opened', () => {
  const { r, drawn, advance } = setup(100);
  r.request();
  r.request();
  r.cancel();
  advance(5000);
  expect(drawn).toHaveLength(1);
});

test('a drawing that never reports back does not stop the next ones for good', () => {
  const { r, drawn, advance, state } = setup(100);
  state.reports = false;
  r.request();
  r.request();
  advance(20_000);
  expect(drawn).toHaveLength(2);
});

test('own edits made during a drawing share the next one, which follows without a pause', () => {
  const { r, draw, drawn, advance } = setup(100);
  draw(5);
  expect(r.busy).toBe(true);
  advance(10);
  r.request();
  r.request(true);
  advance(10);
  r.request(true);
  advance(1000);
  expect(drawn.map((d) => d.at)).toEqual([0, 100]);
  // Bandmates' edits wait for the pause again after it.
  r.request();
  advance(0);
  r.request();
  advance(150);
  expect(drawn.map((d) => d.at)).toEqual([0, 100, 1020]);
});
