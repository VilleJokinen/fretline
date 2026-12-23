// Smoke test against a deployed sync server (README, "First deploy"): health, sign-in, a room made
// by a test account with Bands, a second account joining, live edits both ways and after a reconnect,
// a take uploaded and downloaded, then everything it made deleted again. Run it after each deploy, staging first:
//
//   export FRETLINE_ADMIN_TOKEN=…          # the environment's ADMIN_TOKEN secret
//   bun scripts/smoke-deployed.ts https://fretline-sync-staging.<you>.workers.dev you@example.com
//
// It signs in two new accounts, you+smoke-<time>-a@… and …-b@… (plus addresses, so both codes
// arrive in your own inbox), and asks for each code. Bands is granted to the first with the admin
// tools; both accounts are deleted at the end, also when a step fails. Exit code 0 when every step
// passed, 1 when one failed (cleanup still runs), 2 on misuse.

import type { Counts } from '../src/counts.ts';
import { setFret } from '@fretline/song-core';
import { LIVE_PROTOCOL, LiveDoc, keysToObject, newProfile, shareKeys, type ServerMsg } from '@fretline/song-core/live';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

/** `you@example.com` → `you+smoke-<tag>@example.com` (`you+x@…` → `you+x-smoke-<tag>@…`). */
export function testAddress(base: string, tag: string): string {
  const at = base.lastIndexOf('@');
  if (at < 1 || at === base.length - 1) throw new Error(`not an email address: ${base}`);
  const [local, domain] = [base.slice(0, at), base.slice(at + 1)];
  return `${local}${local.includes('+') ? '-' : '+'}smoke-${tag}@${domain}`;
}

export interface SmokeIo {
  fetch: typeof fetch;
  /** Asks for the sign-in code mailed to `email`. */
  code(email: string): Promise<string>;
  log(line: string): void;
  WebSocket: typeof WebSocket;
}

type Body = Record<string, unknown>;

export async function smoke(serverUrl: string, baseEmail: string, adminToken: string, io: SmokeIo): Promise<boolean> {
  const base = serverUrl.replace(/\/+$/, '');
  const tag = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const emails = { a: testAddress(baseEmail, `${tag}-a`), b: testAddress(baseEmail, `${tag}-b`) };
  const made = { accounts: [] as string[], room: null as null | { id: string; key: string }, sockets: [] as WebSocket[] };
  let failed = false;

  async function call(method: string, path: string, body?: unknown, auth?: string, expect = 200): Promise<Body> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) headers.Authorization = `Bearer ${auth}`;
    const r = await io.fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    if (r.status !== expect) throw new Error(`${method} ${path}: ${r.status} (expected ${expect}) ${text.slice(0, 300)}`);
    return text ? (JSON.parse(text) as Body) : {};
  }

  async function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const t0 = performance.now();
    try {
      const out = await fn();
      io.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
      return out;
    } catch (e) {
      io.log(`✗ ${name}: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    }
  }

  async function signIn(email: string): Promise<string> {
    await call('POST', '/api/auth/start', { email }, undefined, 202);
    let v: Body | undefined;
    for (let tries = 3; !v; tries--) {
      const code = (await io.code(email)).trim();
      try {
        v = await call('POST', '/api/auth/verify', { email, code, device: { label: 'Smoke test' } });
      } catch (e) {
        // A mistyped code: ask again (the server allows 5 tries).
        if (tries <= 1 || !(e instanceof Error) || !e.message.includes(': 400 ')) throw e;
        io.log(`  ${e.message.replace(/^.*?\{"error":"(.*?)".*$/s, '$1')}`);
      }
    }
    const account = v.account as { id?: string } | undefined;
    if (typeof v.token !== 'string' || !account?.id || typeof v.cert !== 'string')
      throw new Error('verify returned no token, account or certificate');
    made.accounts.push(email);
    return v.token;
  }

  function live(room: string, key: string, have: Record<string, number>) {
    const ws = new io.WebSocket(`${base.replace(/^http/, 'ws')}/api/rooms/${room}/ws`);
    made.sockets.push(ws);
    const inbox: ServerMsg[] = [];
    let wake = () => {};
    ws.onmessage = (e) => {
      inbox.push(JSON.parse(String(e.data)) as ServerMsg);
      wake();
    };
    const opened = new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('WebSocket failed to open'));
    });
    const next = async <T extends ServerMsg['t']>(t: T, ms = 10_000): Promise<Extract<ServerMsg, { t: T }>> => {
      const end = Date.now() + ms;
      for (;;) {
        const i = inbox.findIndex((m) => m.t === t);
        if (i >= 0) return inbox.splice(i, 1)[0] as Extract<ServerMsg, { t: T }>;
        if (Date.now() > end) throw new Error(`timed out waiting for "${t}"; got ${inbox.map((m) => m.t).join(', ') || 'nothing'}`);
        await new Promise<void>((r) => {
          wake = r;
          setTimeout(r, 200);
        });
      }
    };
    return {
      next,
      send: (m: unknown) => ws.send(JSON.stringify(m)),
      async hello() {
        await opened;
        ws.send(JSON.stringify({ t: 'hello', key, protocol: LIVE_PROTOCOL, have }));
        return next('welcome');
      },
    };
  }

  io.log(`Smoke test of ${base}\n`);
  try {
    await step('health: Worker up, database answers', async () => {
      const h = await call('GET', '/api/health');
      if (h.ok !== true || h.db !== 'ok') throw new Error(`health says ${JSON.stringify(h)}`);
    });
    await step('signing key published', async () => {
      const k = await call('GET', '/api/auth/key');
      if (typeof k.kid !== 'string' || typeof k.publicKey !== 'string') throw new Error(`no key: ${JSON.stringify(k)}`);
      io.log(`  key id ${k.kid}`);
    });
    const tokenA = await step(`sign in ${emails.a}`, () => signIn(emails.a));
    await step('grant Bands to the test account (admin)', async () => {
      await call('POST', '/api/admin/grant', { email: emails.a, product: 'bands', days: 1 }, adminToken);
    });

    const owner = newProfile('Smoke A');
    const keys = shareKeys(baseSong());
    const room = await step('create a room with a song', async () => {
      const r = await call('POST', '/api/rooms', { profile: owner, song: { id: 's1', keys: keysToObject(keys) } }, tokenA);
      const invite = r.invite as { token?: string } | undefined;
      if (typeof r.room !== 'string' || typeof r.key !== 'string' || !invite?.token)
        throw new Error(`unexpected reply ${JSON.stringify(r)}`);
      made.room = { id: r.room, key: r.key };
      return { id: r.room, key: r.key, invite: invite.token };
    });
    await step("the room is in the owner's account", async () => {
      const r = await call('GET', '/api/account/rooms', undefined, tokenA);
      if (!(r.rooms as { room: string }[]).some((x) => x.room === room.id)) throw new Error('not listed');
    });

    const tokenB = await step(`sign in ${emails.b}`, () => signIn(emails.b));
    const joiner = newProfile('Smoke B');
    const joined = await step('second account joins with the invite', async () => {
      const r = await call('POST', `/api/rooms/${room.id}/join`, { invite: room.invite, profile: joiner }, tokenB);
      if (typeof r.key !== 'string' || r.readOnly !== false) throw new Error(`unexpected reply ${JSON.stringify(r)}`);
      return { key: r.key };
    });

    await step('live sync: edits both ways converge, also after a reconnect', async () => {
      const a = live(room.id, room.key, { s1: 0 });
      const b = live(room.id, joined.key, { s1: 0 });
      const welcome = await a.hello();
      if (welcome.members.length !== 2) throw new Error(`expected 2 members, got ${welcome.members.length}`);
      await b.hello();
      const docA = new LiveDoc(new Map(Object.entries((await a.next('snapshot')).keys)), 0, { user: owner.id }, 'a');
      const docB = new LiveDoc(new Map(Object.entries((await b.next('snapshot')).keys)), 0, { user: joiner.id }, 'b');
      const track = docA.song.tracks[0]!.id;
      const ea = docA.edit(setFret(docA.song, { trackId: track, bar: 0, beat: 0, string: 1 }, 5).song)!;
      const eb = docB.edit(setFret(docB.song, { trackId: track, bar: 0, beat: 0, string: 2 }, 7).song)!;
      a.send({ t: 'ops', song: 's1', batch: ea.batch });
      b.send({ t: 'ops', song: 's1', batch: eb.batch });
      for (let i = 0; i < 2; i++) {
        docA.receive((await a.next('batch')).b);
        docB.receive((await b.next('batch')).b);
      }
      if (JSON.stringify(docA.song) !== JSON.stringify(docB.song)) throw new Error('the two copies differ');

      // b drops, a edits on, b comes back and catches up from the log.
      made.sockets[made.sockets.length - 1]!.close();
      const later = docA.edit(setFret(docA.song, { trackId: track, bar: 0, beat: 0, string: 3 }, 9).song)!;
      a.send({ t: 'ops', song: 's1', batch: later.batch });
      docA.receive((await a.next('batch')).b);
      const back = live(room.id, joined.key, { s1: docB.seq });
      await back.hello();
      docB.receive((await back.next('batch')).b);
      if (JSON.stringify(docA.song) !== JSON.stringify(docB.song)) throw new Error('the copies differ after reconnecting');
    });

    const audio = new Uint8Array(48_044).map((_, i) => (i * 31) & 0xff);
    await step('upload a take and download it again', async () => {
      const meta = { track: 'smoke', name: 'Smoke take', startMs: 0, offsetMs: 0, durationMs: 500 };
      const put = await io.fetch(`${base}/api/rooms/${room.id}/takes/s1/smoke1`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${joined.key}`,
          'X-Take': JSON.stringify(meta),
          'Content-Type': 'audio/wav',
          'Content-Length': String(audio.length),
        },
        body: audio,
      });
      if (put.status !== 200) throw new Error(`PUT take: ${put.status} ${(await put.text()).slice(0, 300)}`);
      const got = await io.fetch(`${base}/api/rooms/${room.id}/takes/s1/smoke1`, { headers: { Authorization: `Bearer ${room.key}` } });
      if (got.status !== 200) throw new Error(`GET take: ${got.status}`);
      const back = new Uint8Array(await got.arrayBuffer());
      const differs = back.length === audio.length ? back.findIndex((v, i) => v !== audio[i]) : 0;
      if (differs >= 0) throw new Error(`downloaded ${back.length} bytes, uploaded ${audio.length}; first difference at byte ${differs}`);
    });
    await step('the weekly counts see it (admin)', async () => {
      const c = (await call('POST', '/api/admin/counts', { weeks: 2 }, adminToken)) as unknown as Counts;
      // Over two weeks, so a test that crosses Monday midnight still adds up.
      const sum = (k: 'bands' | 'songsEditedTogether' | 'takesShared') => c.weeks.reduce((n, w) => n + w[k], 0);
      if (!(sum('bands') >= 1 && sum('songsEditedTogether') >= 1 && sum('takesShared') >= 1))
        throw new Error(`totals too low: ${JSON.stringify(c)}`);
    });
    await step('delete the take', async () => {
      await call('DELETE', `/api/rooms/${room.id}/takes/s1/smoke1`, { key: joined.key });
    });
  } catch {
    failed = true;
  }

  io.log('\nCleanup');
  for (const ws of made.sockets) ws.close();
  if (made.room) {
    const r = made.room;
    await step('delete the room (and its takes)', () => call('DELETE', `/api/rooms/${r.id}`, { key: r.key })).catch(() => (failed = true));
  }
  for (const email of made.accounts)
    await step(`delete ${email}`, () => call('POST', '/api/admin/delete', { email, confirm: email }, adminToken)).catch(
      () => (failed = true),
    );
  if (made.room && made.accounts.length) {
    const id = made.room.id;
    await step('nothing left behind', async () => {
      for (const email of made.accounts) await call('POST', '/api/admin/lookup', { email }, adminToken, 404);
      await call('POST', `/api/rooms/${id}/members`, { key: made.room!.key }, undefined, 404);
    }).catch(() => (failed = true));
  }

  io.log(failed ? '\nFAILED: see the ✗ lines above.' : '\nOK: every step passed and everything made was deleted.');
  return !failed;
}

if (import.meta.main) {
  const [url, email] = process.argv.slice(2);
  const token = process.env.FRETLINE_ADMIN_TOKEN;
  if (!url || !email || !/^https?:\/\//.test(url)) {
    console.error('usage: FRETLINE_ADMIN_TOKEN=… bun scripts/smoke-deployed.ts <server url> <your email>');
    process.exit(2);
  }
  if (!token) {
    console.error(
      "Set FRETLINE_ADMIN_TOKEN to the environment's ADMIN_TOKEN secret first (it grants Bands and deletes the test accounts).",
    );
    process.exit(2);
  }
  const ok = await smoke(url, email, token, {
    fetch,
    WebSocket,
    log: (l) => console.log(l),
    code: async (to) => {
      const answer = prompt(`  Code mailed to ${to}:`);
      if (!answer) throw new Error('no code entered');
      return answer;
    },
  });
  process.exit(ok ? 0 : 1);
}
