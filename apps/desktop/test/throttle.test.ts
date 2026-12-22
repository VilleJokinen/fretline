import { describe, expect, test } from 'bun:test';
import { latestEvery } from '../src/shared/throttle.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('latestEvery', () => {
  test('sends the value as it is when the window closes, not when it opened', async () => {
    let caret: string | null = null;
    const sent: (string | null)[] = [];
    const t = latestEvery(20, () => sent.push(caret));
    t.poke(); // the window opens while there is no caret yet (not editing, or not online)
    caret = 'bar 1';
    t.poke();
    caret = 'bar 2'; // the last move inside the window
    t.poke();
    await wait(40);
    expect(sent).toEqual(['bar 2']);
  });

  test('at most once per window; a later poke opens a new one', async () => {
    let n = 0;
    const sent: number[] = [];
    const t = latestEvery(20, () => sent.push(n));
    for (n = 1; n <= 5; n++) t.poke();
    await wait(40);
    t.poke();
    await wait(40);
    expect(sent).toEqual([6, 6]);
  });

  test('cancel drops a pending send', async () => {
    const sent: number[] = [];
    const t = latestEvery(20, () => sent.push(1));
    t.poke();
    t.cancel();
    await wait(40);
    expect(sent).toEqual([]);
  });
});
