// End-to-end smoke test against a running server: two members, live edits both ways, a
// dropped connection that catches up. Not part of `bun test` (it needs a server):
//
//   cd apps/sync && bun run dev            # wrangler dev on :8787
//   bun apps/sync/test/smoke.ts http://127.0.0.1:8787

import { setFret } from '@fretline/song-core';
import { LIVE_PROTOCOL, LiveDoc, keysToObject, newProfile, shareKeys, type ServerMsg } from '@fretline/song-core/live';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

const base = process.argv[2] ?? 'http://127.0.0.1:8787';
const post = async (path: string, body: unknown) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = (await r.json()) as Record<string, unknown>;
  if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(j)}`);
  return j;
};

function client(room: string, key: string, have: Record<string, number>) {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/rooms/${room}/ws`);
  const inbox: ServerMsg[] = [];
  const waiters: (() => void)[] = [];
  ws.onmessage = (e) => {
    inbox.push(JSON.parse(String(e.data)));
    waiters.splice(0).forEach((w) => w());
  };
  const opened = new Promise<void>((r) => (ws.onopen = () => r()));
  const next = async <T extends ServerMsg['t']>(t: T, ms = 5000): Promise<Extract<ServerMsg, { t: T }>> => {
    const end = Date.now() + ms;
    for (;;) {
      const i = inbox.findIndex((m) => m.t === t);
      if (i >= 0) return inbox.splice(i, 1)[0] as Extract<ServerMsg, { t: T }>;
      if (Date.now() > end) throw new Error(`timeout waiting for ${t}; got ${inbox.map((m) => m.t).join(',')}`);
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 200);
      });
    }
  };
  return {
    ws,
    next,
    async hello() {
      await opened;
      ws.send(JSON.stringify({ t: 'hello', key, protocol: LIVE_PROTOCOL, have }));
      return next('welcome');
    },
    send: (m: unknown) => ws.send(JSON.stringify(m)),
  };
}

const ville = newProfile('Ville');
const mikko = newProfile('Mikko');
const keys = shareKeys(baseSong());
const t0 = performance.now();
const made = (await post('/api/rooms', { profile: ville, song: { id: 's1', keys: keysToObject(keys) } })) as {
  room: string;
  key: string;
  invite: { token: string };
};
console.log('created room', made.room.slice(0, 12), `${(performance.now() - t0).toFixed(0)} ms`);
const joined = (await post(`/api/rooms/${made.room}/join`, { invite: made.invite.token, profile: mikko })) as { key: string };

const a = client(made.room, made.key, { s1: 0 });
const b = client(made.room, joined.key, { s1: 0 });
console.log('welcome', (await a.hello()).members.length, 'members');
await b.hello();
const docA = new LiveDoc(new Map(Object.entries((await a.next('snapshot')).keys)), 0, { user: ville.id }, 'a');
const docB = new LiveDoc(new Map(Object.entries((await b.next('snapshot')).keys)), 0, { user: mikko.id }, 'b');
const tid = docA.song.tracks[0]!.id;

const ea = docA.edit(setFret(docA.song, { trackId: tid, bar: 0, beat: 0, string: 1 }, 5).song)!;
const eb = docB.edit(setFret(docB.song, { trackId: tid, bar: 0, beat: 0, string: 2 }, 7).song)!;
const t1 = performance.now();
a.send({ t: 'ops', song: 's1', batch: ea.batch });
b.send({ t: 'ops', song: 's1', batch: eb.batch });
for (let i = 0; i < 2; i++) {
  docA.receive((await a.next('batch')).b);
  docB.receive((await b.next('batch')).b);
}
console.log('round trip of two concurrent edits', `${(performance.now() - t1).toFixed(0)} ms`);
if (JSON.stringify(docA.song) !== JSON.stringify(docB.song)) throw new Error('diverged');

// b drops; a edits; b reconnects with its last seq and catches up from the log.
b.ws.close();
const ea2 = docA.edit(setFret(docA.song, { trackId: tid, bar: 0, beat: 0, string: 3 }, 9).song)!;
a.send({ t: 'ops', song: 's1', batch: ea2.batch });
docA.receive((await a.next('batch')).b);
const b2 = client(made.room, joined.key, { s1: docB.seq });
await b2.hello();
docB.receive((await b2.next('batch')).b);
if (JSON.stringify(docA.song) !== JSON.stringify(docB.song)) throw new Error('diverged after reconnect');

// A bad key is turned away.
const bad = client(made.room, 'z'.repeat(43), {});
await bad.hello().catch(() => undefined);
console.log('bad key:', (await bad.next('error')).code);

a.ws.close();
b2.ws.close();
bad.ws.close();
console.log('OK: converged', docA.seq, 'batches');
