// The short band run (the long one: apps/sync/README.md, "A band under load"). The app's own
// SharedConnection against the server's room code, with a simulated network and clock.

import { describe, expect, test } from 'bun:test';
import { playBand, type BandOptions } from './band/band.ts';
import { VirtualClock } from './band/clock.ts';
import { localServer } from './band/local.ts';

async function run(opts: BandOptions) {
  const clock = new VirtualClock(opts.seed);
  try {
    return await playBand(
      localServer(() => clock.now()),
      clock,
      opts,
    );
  } finally {
    clock.restore();
  }
}

const rough = (members: number): BandOptions => ({ members, minutes: 20, seed: 1, sleepMinutes: 5 });

describe('a band under load', () => {
  for (const members of [2, 5, 10])
    test(`${members} members on rough networks end with the same songs and no edit goes missing`, async () => {
      const r = await run(rough(members));
      expect(r.problems).toEqual([]);
      // The run did what it says it does.
      expect(r.did['edit']).toBeGreaterThan(50);
      expect(r.did['undo']).toBeGreaterThan(0);
      expect(r.did['drop']).toBeGreaterThan(0);
      expect(r.did['join']).toBeGreaterThanOrEqual(members - 1);
      expect(r.batches).toBeGreaterThan(50);
    }, 20_000);

  test('a seed gives the same run again', async () => {
    const a = await run(rough(5));
    const b = await run(rough(5));
    expect(b.fingerprint).toBe(a.fingerprint);
    expect(b.traffic).toEqual(a.traffic);
  }, 20_000);
});
