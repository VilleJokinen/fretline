// A deleted account's purchases, when Polar still sends events about them (docs/28 §8).

import { afterEach, describe, expect, test } from 'bun:test';
import { ALICE, dataWorld, deleteAccount, fullAccount, type DataWorld } from './data-world.ts';

let w: DataWorld;
afterEach(() => w.restore());

describe('purchases of a deleted account', () => {
  test('a purchase event that arrives afterwards doesn’t bring the email back', async () => {
    w = await dataWorld();
    const a = await fullAccount(w);
    await deleteAccount(w, a.alice);
    await w.polar('subscription.updated', a.bandsSub());
    await w.polar('subscription.canceled', { ...a.bandsSub(), status: 'canceled' });
    expect(w.find(ALICE)).toEqual([]);
    const again = await w.signIn(ALICE);
    expect((await w.call('GET', '/api/account', { token: again.token })).body.account).toMatchObject({ pro: false, bandsUntil: null });
  });
});
