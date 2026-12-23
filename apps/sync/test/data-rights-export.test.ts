// What the account export holds (docs/28 §8).

import { afterEach, describe, expect, test } from 'bun:test';
import { ALICE, dataWorld, fullAccount, type DataWorld } from './data-world.ts';
import { profile } from './rooms-world.ts';

let w: DataWorld;
afterEach(() => w.restore());

describe('the export', () => {
  test('has everything kept about the account', async () => {
    w = await dataWorld();
    const a = await fullAccount(w);
    const { status, body } = await w.call('GET', '/api/account/export', { token: a.alice.token });
    expect(status).toBe(200);
    expect(body.account).toMatchObject({ id: a.alice.id, email: ALICE, pro: true });
    expect(body.sessions.map((s: { label: string }) => s.label).sort()).toEqual(['Browser (Firefox)', 'Windows app']);
    expect(body.purchases.map((p: { id: string }) => p.id).sort()).toEqual(['order_alice', 'sub_alice']);
    expect(body.polarCustomerIds).toEqual(['cus_alice']);
    expect(body.pendingCode).toMatchObject({ purpose: 'signin' });
    expect(body.recordingQuotaBytes).toBe(50_000_000_000);
    expect(body.rooms.map((r: { room: string }) => r.room).sort()).toEqual([a.owned.room, a.joined.room].sort());
    for (const r of body.rooms) {
      expect(r.member).toMatchObject({ id: profile('alice').id, name: 'alice' });
      expect(r.takes.map((t: { id: string }) => t.id)).toEqual(['alice-take']);
      expect(r.notes.map((n: { text: string }) => n.text)).toEqual(['faster here']);
      expect(r.edits).toBe(1);
      expect(r.devices).toHaveLength(1);
    }
    expect(body.rooms.find((r: { room: string }) => r.room === a.joined.room).invites).toHaveLength(1);
    expect(body.backup.songs.map((s: { id: string; data: string }) => [s.id, atob(s.data)])).toEqual([
      ['binned', '{"song":"binned"}'],
      ['kept', '{"song":"kept"}'],
    ]);
    expect(body.backup.takes.map((t: { id: string }) => t.id)).toEqual(['t1']);
    // Nothing that would let someone in, and nothing about the bandmates.
    const text = JSON.stringify(body);
    expect(text).not.toContain(a.alice.token);
    expect(text).not.toContain('bob@example.com');
    expect(text).not.toContain('bob-take');
  });

  test('support’s export is the same', async () => {
    w = await dataWorld();
    const a = await fullAccount(w);
    const mine = (await w.call('GET', '/api/account/export', { token: a.alice.token })).body;
    const theirs = (await w.admin('/api/admin/export', { email: ALICE })).body;
    expect({ ...theirs, exported: '' }).toEqual({ ...mine, exported: '' });
  });
});
