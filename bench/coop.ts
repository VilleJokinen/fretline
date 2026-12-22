/// <reference lib="dom" />
// Five people editing one long shared song at once (docs/22), against the local sync server.
// Report only: not in CI (it takes minutes and measures time). docs/perf-baseline.md has the numbers.
//
//   VITE_TEST_SONGS=1 bun run build:web && bun bench/coop.ts [--bars 300|1000] [--secs 30] [--cpu 4]
//       [--browsers 1..5] [--dist path] [--profile out.cpuprofile] [--json out.json]
//
// The first editor is the app in headless Chromium, and it is the one measured. The others are the
// app's own connection code (SharedConnection, LiveDoc, the edit ops) in this process, so that one
// machine doesn't have to draw five scores: in a band everyone has their own. `--browsers 5` runs
// five real apps instead, for the end-to-end check; its times mostly show five apps sharing a CPU.
//
// Each editor types bursts of 8 notes, 3 a second, with 1.5 s between bursts (about 2 notes a second),
// each on their own strings: one on another guitar track, one on the bass, and two on the measured
// editor's track, one of them in the same bars. Phases:
//   watch      the measured editor has Edit mode open and types nothing: cost of bandmates' edits alone
//   type       all five type
//   structure  bandmates insert bars, one at a time
// then a client that missed all of it catches up, a new one joins, and all songs are compared. Last,
// the server's own work on an edit is timed in this process, without network or Workers runtime.
import { Database } from 'bun:sqlite';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { beatsAt, insertBar, setFret, validate, writtenBars, type Caret, type Song } from '../packages/song-core/src/index.ts';
import { Hub, type Conn } from '../apps/sync/src/hub.ts';
import { Room } from '../apps/sync/src/room.ts';
import {
  anchorOf,
  keysToObject,
  LIVE_PROTOCOL,
  LiveDoc,
  newProfile,
  shareKeys,
  type Profile,
} from '../packages/song-core/src/live/index.ts';
import { generateLongSong } from '../packages/fixtures/scripts/generate-long.ts';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const BARS = Number(opt('bars') ?? 300);
const SECS = Number(opt('secs') ?? 30);
const CPU = opt('cpu') ? Number(opt('cpu')) : undefined;
const BROWSERS = Number(opt('browsers') ?? 1);
const EDITORS = 5;
const DIST = resolve(opt('dist') ?? join(import.meta.dir, '../apps/desktop/dist'));
if (!existsSync(join(DIST, 'index.html'))) throw new Error(`No build at ${DIST}; run VITE_TEST_SONGS=1 bun run build:web first.`);

// The sync server allows one web origin, and keeps its files in a folder named after its port.
process.env.E2E_PORT ??= '4189';
process.env.E2E_SYNC_PORT ??= '8798';
const { clearRateLimits, setBands, lastCode, SYNC_URL } = await import('../apps/desktop/e2e/sync.ts');
const { createShared, joinShared, newInvite, parseInvite, SharedConnection } = await import('../apps/desktop/src/shared/client.ts');
type SharedSong = import('../apps/desktop/src/shared/client.ts').SharedSong;

/** `BARS` written bars × 8 tracks. The 1000-bar one is the stress song, each section played twice. */
function song(): Song {
  const s = generateLongSong() as { meta: { title: string }; sections: { repeat?: number }[] };
  s.sections = s.sections.slice(0, Math.ceil(BARS / 25));
  // The last section once: a song can't play more than 2000 bars, and bandmates insert some.
  s.sections.forEach((x, i) => (BARS < 1000 || i === s.sections.length - 1) && delete x.repeat);
  s.meta.title = `Bench ${BARS} Bars`;
  return validate(s).song!;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await sleep(5);
  }
}
const pick = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))] ?? NaN;

// ── Servers ─────────────────────────────────────────────────────────────────

const web = Bun.serve({
  port: Number(process.env.E2E_PORT),
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    const file = Bun.file(join(DIST, path === '/' ? '/index.html' : path));
    return (await file.exists()) ? new Response(file) : new Response('not found', { status: 404 });
  },
});
const sync = spawn('bun', ['e2e/sync-server.ts'], { cwd: join(import.meta.dir, '../apps/desktop'), env: process.env, stdio: 'ignore' });

const stopAll = () => {
  sync.kill('SIGTERM');
  void web.stop(true);
};
process.on('exit', stopAll);
await until('the sync server', () =>
  fetch(`${SYNC_URL}/api/auth/key`)
    .then((r) => r.ok)
    .catch(() => false),
);

const post = async (path: string, body: unknown) => {
  const r = await fetch(SYNC_URL + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return (await r.json()) as Record<string, unknown>;
};
const run = Date.now().toString(36);
/** An account's session, signed in with the code from the dev mail log. */
async function account(name: string): Promise<{ server: string; token: string; email: string }> {
  const email = `${name}-${run}@example.test`;
  await post('/api/auth/start', { email });
  await until(`${name}'s code`, () => !!lastCode(email));
  const r = await post('/api/auth/verify', { email, code: lastCode(email)!.code, device: { label: 'bench' } });
  return { server: SYNC_URL, token: String(r.token), email };
}

// ── The band ────────────────────────────────────────────────────────────────

const names = ['Ann', 'Ben', 'Cat', 'Dan', 'Eve'];
const profiles = names.map((n) => newProfile(n));
const start = song();
const accounts = [];
for (const n of names) accounts.push(await account(n.toLowerCase()));
setBands(accounts[0]!.email, Date.now() + 30 * 86_400_000);
let t0 = performance.now();
const { shared: first } = await createShared(SYNC_URL, profiles[0]!, start, undefined, accounts[0]);
const shareMs = performance.now() - t0;
const records: SharedSong[] = [first];
const link = await newInvite(first);
for (let i = 1; i < EDITORS; i++) records.push((await joinShared(parseInvite(link)!, profiles[i]!, accounts[i]))[0]!);
clearRateLimits();

/** When each batch was made (id → ms): the clock of its latency. All on this machine, so one clock. */
const madeAt = new Map<string, number>();
const sizes = { batch: [] as number[], presence: [] as number[], snapshot: 0 };

/** Where each editor works: a guitar track elsewhere, the bass beside, and two on the measured editor's track. */
const MID = Math.floor(BARS / 3);
const places: { track: string; bar: number; string: number }[] = [
  { track: 'gtr2', bar: MID, string: 4 },
  { track: 'gtr1', bar: 9, string: 3 },
  { track: 'bass', bar: MID, string: 2 },
  { track: 'gtr2', bar: MID + 4, string: 5 },
  { track: 'gtr2', bar: MID, string: 6 },
];

/** Seeded, so every run types the same rhythm. */
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}
const NOTE_MS = 1000 / 3;
const BURST = 8;
const PAUSE_MS = 1500;
/** Call `note` in bursts until `end`. */
async function typing(who: number, end: number, note: (r: () => number) => unknown): Promise<void> {
  const r = random(who + 1);
  await sleep(r() * 1000);
  while (Date.now() < end) {
    for (let i = 0; i < BURST && Date.now() < end; i++) {
      const next = Date.now() + NOTE_MS * (0.7 + 0.6 * r());
      await note(r);
      await sleep(Math.max(0, next - Date.now()));
    }
    await sleep(PAUSE_MS);
  }
}

/** A bandmate without a screen: the app's connection, typing through the editor's own ops. */
class Mate {
  conn: InstanceType<typeof SharedConnection>;
  caret: Caret;
  /** Edit made → applied to this client's song, for the others' edits. */
  applied: number[] = [];
  /** Edit made → the server's echo of it arrived. */
  echo: number[] = [];
  applyMs: number[] = [];

  constructor(
    readonly who: number,
    record: SharedSong,
    profile: Profile,
    from?: LiveDoc,
  ) {
    const at = places[who]!;
    this.caret = { trackId: at.track, bar: at.bar, beat: 0, string: at.string };
    const socket = (url: string) => {
      const ws = new WebSocket(url);
      const send = ws.send.bind(ws);
      ws.send = (data) => {
        const text = String(data);
        if (text.startsWith('{"t":"ops"')) sizes.batch.push(text.length);
        else if (text.startsWith('{"t":"presence"')) sizes.presence.push(text.length);
        send(text);
      };
      // Before the connection's own handler, which is set after this returns.
      ws.addEventListener('message', (e) => {
        const text = String(e.data);
        if (text.startsWith('{"t":"snapshot"')) sizes.snapshot = text.length;
        if (!text.startsWith('{"t":"batch"')) return;
        const id = (JSON.parse(text) as { b: { id: string } }).b.id;
        const made = madeAt.get(id);
        if (made === undefined) return;
        const own = this.conn.doc?.pending.some((p) => p.id === id);
        if (own) this.echo.push(Date.now() - made);
        else {
          const t = performance.now();
          queueMicrotask(() => {
            this.applyMs.push(performance.now() - t);
            this.applied.push(Date.now() - made);
          });
        }
      });
      return ws;
    };
    this.conn = new SharedConnection(
      record,
      profile,
      { song: () => {}, state: () => {}, members: () => {}, presence: () => {}, notice: (m) => console.warn(`${names[who]}: ${m}`) },
      socket,
    );
    if (from) this.conn.doc = from;
  }

  private send(after: Song): void {
    const now = Date.now();
    if (!this.conn.edit(after)) return;
    madeAt.set(this.conn.doc!.pending.at(-1)!.id, now);
  }

  note(r: () => number): void {
    const s = this.conn.doc!.song;
    const wb = writtenBars(s);
    const c = this.caret;
    const { beats } = beatsAt(s, wb, c.trackId, c.bar);
    const now = beats[c.beat]?.notes?.find((n) => n.s === c.string)?.f;
    let f = Math.floor(r() * 12);
    if (f === now) f = (f + 1) % 12;
    this.send(setFret(s, c, f).song);
    this.caret = c.beat + 1 < beats.length ? { ...c, beat: c.beat + 1 } : { ...c, beat: 0, bar: (c.bar + 1) % wb.length };
    this.conn.presence(anchorOf(this.conn.doc!.song, this.caret));
  }

  insertBar(bar: number): void {
    this.send(insertBar(this.conn.doc!.song, { ...this.caret, bar, beat: 0 }, 'after').song);
  }
}

// ── The app ─────────────────────────────────────────────────────────────────

interface Log {
  sent: { id: string; at: number }[];
  got: { id: string; seq: number; at: number }[];
  /** One per score drawn: the song version (seq, own edits sent) it was asked for with, and when it was done. */
  renders: { seq: number; own: number; asked: number; done: number; shown: number }[];
  long: number[];
  key: number;
}
declare const window: Window & { __coop: Log; fretline: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'] });

async function device(who: number): Promise<{ page: Page; joinMs: number }> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error(`${names[who]}'s page:`, e));
  await page.addInitScript(() => {
    const log: Log = { sent: [], got: [], renders: [], long: [], key: 0 };
    window.__coop = log;
    addEventListener('keydown', () => (log.key = Date.now()), { capture: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => log.long.push(e.duration))).observe({ type: 'longtask' });
    const Native = globalThis.WebSocket;
    globalThis.WebSocket = class extends Native {
      constructor(url: string | URL) {
        super(url);
        this.addEventListener('message', (e) => {
          const text = String(e.data);
          if (!text.startsWith('{"t":"batch"')) return;
          const { b } = JSON.parse(text);
          log.got.push({ id: b.id, seq: b.seq, at: Date.now() });
        });
      }
      override send(data: string) {
        if (data.startsWith('{"t":"ops"')) log.sent.push({ id: JSON.parse(data).batch.id, at: log.key });
        super.send(data);
      }
    };
  });
  await page.goto(`http://localhost:${web.port}/`);
  await page.waitForFunction(() => window.fretline?.renderVersion > 0 && window.fretline.soundFontReady);
  if (CPU && who === 0) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU });
  const joinMs = await page.evaluate(
    async ([profile, record, url]) => {
      const app = window.fretline;
      app.updateSettings((s: { display: { tabEditor: boolean }; sharing: { server: string }; profile: unknown }) => {
        s.display.tabEditor = true;
        s.sharing.server = url;
        s.profile = profile;
      });
      app.shared.add([record]);
      await app.refreshLibrary();
      const t = performance.now();
      await app.open(app.entries.find((e: { id: string }) => e.id === (record as { id: string }).id));
      // Drawn: the placeholder first, then the song once it has arrived (it opens like a new one, with its mixer).
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const loaded = () => app.shared.conn?.doc && app.score && app.mixer.length === app.shared.conn.doc.song.tracks.length;
      // Done when it stays done: loading the song can start a render, or open it once more.
      for (;;) {
        while (!loaded() || app.rendering) await frame();
        const [done, v] = [performance.now(), app.renderVersion];
        while (performance.now() < done + 1000 && loaded() && !app.rendering && app.renderVersion === v) await frame();
        if (performance.now() >= done + 1000) return done - t;
      }
    },
    [profiles[who], records[who], SYNC_URL] as const,
  );
  const at = places[who]!;
  await page.evaluate(async (at) => {
    const app = window.fretline;
    const v = app.renderVersion;
    app.enterEdit(app.songData.tracks.findIndex((t: { id: string }) => t.id === at.track));
    while (app.renderVersion === v || app.rendering) await new Promise((r) => setTimeout(r, 20));
    app.editor.place({ trackId: at.track, bar: at.bar, beat: 0, string: at.string });
    app.editCaret = app.editor.caret;
    // Every score asked for, in order: alphaTab's worker draws them one by one.
    const out = window.__coop.renders;
    const p = app.player;
    const render = p.renderEdit.bind(p);
    p.renderEdit = (...a: unknown[]) => {
      out.push({ seq: app.shared.conn.doc.seq, own: window.__coop.sent.length, asked: Date.now(), done: 0, shown: 0 });
      render(...a);
    };
    p.onRendered.on(() => {
      const r = out.find((x) => !x.done);
      if (!r) return;
      r.done = Date.now();
      requestAnimationFrame(() => (r.shown = Date.now()));
    });
  }, at);
  return { page, joinMs };
}

const pages: Page[] = [];
let joinMs = 0;
for (let i = 0; i < BROWSERS; i++) {
  const d = await device(i);
  pages.push(d.page);
  if (i === 0) joinMs = d.joinMs;
}
const mates: Mate[] = [];
for (let i = BROWSERS; i < EDITORS; i++) mates.push(new Mate(i, records[i]!, profiles[i]!));
await until('everyone online', () => mates.every((m) => m.conn.editable));
await sleep(3000);

const me = pages[0]!;
const cdp = await me.context().newCDPSession(me);
await cdp.send('Performance.enable');
const taskMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')!.value * 1000;
const seqOf = (p: Page) => p.evaluate(() => window.fretline.shared.conn.doc.seq as number);
const newest = () => Math.max(...mates.map((m) => m.conn.doc!.seq));
const oldDoc = new LiveDoc(
  new Map(mates[0]?.conn.doc?.confirmed ?? []),
  mates[0]?.conn.doc?.seq ?? 0,
  { user: profiles[EDITORS - 1]!.id },
  'late',
);

/** Everything sent has arrived everywhere and is drawn. */
async function settled(ms = 300_000): Promise<void> {
  await until(
    'all edits everywhere',
    async () => {
      if (mates.some((m) => m.conn.doc!.pending.length)) return false;
      const seqs = [...(await Promise.all(pages.map(seqOf))), ...mates.map((m) => m.conn.doc!.seq)];
      if (new Set(seqs).size > 1) return false;
      return (
        await Promise.all(
          pages.map((p) =>
            p.evaluate(() => {
              const a = window.fretline;
              const last = window.__coop.renders.at(-1);
              return (
                !a.shared.conn.doc.pending.length && (!last || (last.shown > 0 && last.seq >= (window.__coop.got.at(-1)?.seq ?? 0) - 1))
              );
            }),
          ),
        )
      ).every(Boolean);
    },
    ms,
  );
}

interface Phase {
  secs: number;
  remote: number;
  own: number;
  /** Edit made by a bandmate → on this screen. */
  screen: number[];
  /** Of that: until the message reached this app. */
  arrive: number[];
  /** Own key → on this screen. */
  key: number[];
  renders: number;
  task: number;
  long: number[];
  settle: number;
}

async function phase(name: string, typists: number[], secs: number, act?: () => Promise<void>): Promise<Phase> {
  await me.evaluate(() => {
    const l = window.__coop;
    l.sent.length = l.got.length = l.renders.length = l.long.length = 0;
  });
  const before = await taskMs();
  const from = Date.now();
  const end = from + secs * 1000;
  await Promise.all([
    ...typists.map((who) => {
      const mate = mates.find((m) => m.who === who);
      if (mate) return typing(who, end, (r) => mate.note(r));
      const page = pages[who]!;
      return typing(who, end, async (r) => {
        await page.keyboard.press(String(Math.floor(r() * 10)));
        await page.keyboard.press('ArrowRight');
      });
    }),
    act?.(),
  ]);
  const stopped = Date.now();
  await settled();
  const settle = Date.now() - stopped;
  await sleep(200);
  const task = (await taskMs()) - before;
  const log = await me.evaluate(() => window.__coop);
  // Other apps' edits (--browsers) carry their own clock.
  for (const p of pages.slice(1)) for (const s of await p.evaluate(() => window.__coop.sent)) madeAt.set(s.id, s.at);
  const own = new Set(log.sent.map((s) => s.id));
  const drawn = (ok: (r: Log['renders'][number]) => boolean) => log.renders.find(ok)?.shown;
  const screen: number[] = [];
  const arrive: number[] = [];
  for (const g of log.got) {
    const made = madeAt.get(g.id);
    if (own.has(g.id) || made === undefined) continue;
    arrive.push(g.at - made);
    const shown = drawn((r) => r.seq >= g.seq);
    if (shown) screen.push(shown - made);
  }
  const key = log.sent.flatMap((s, i) => {
    const shown = drawn((r) => r.own > i);
    return shown ? [shown - s.at] : [];
  });
  const out = {
    secs: (Date.now() - from) / 1000,
    remote: arrive.length,
    own: log.sent.length,
    screen,
    arrive,
    key,
    renders: log.renders.length,
    task,
    long: log.long,
    settle,
  };
  console.log(`${name}: ${out.remote} edits by bandmates, ${out.own} own`);
  return out;
}

const mateIds = Array.from({ length: EDITORS - 1 }, (_, i) => i + 1);
if (opt('profile')) {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
}
const watch = await phase('watch', mateIds, SECS);
if (opt('profile')) await Bun.write(opt('profile')!, JSON.stringify((await cdp.send('Profiler.stop')).profile));
const type = await phase('type', [0, ...mateIds], SECS);
const structure = mates.length
  ? await phase('structure', [], 0, async () => {
      for (let i = 0; i < 5; i++) {
        mates[i % mates.length]!.insertBar(5 + i * 7);
        await sleep(3000);
      }
    })
  : null;

// ── Catching up, joining, and the same song everywhere ──────────────────────

let catchUpMs = NaN;
let behind = 0;
let lateJoinMs = NaN;
const songs: [string, string][] = [];
for (const [i, p] of pages.entries()) {
  songs.push([`${names[i]} (app)`, await p.evaluate(() => JSON.stringify(window.fretline.shared.conn.doc.song))]);
  songs.push([`${names[i]} (editor)`, await p.evaluate(() => JSON.stringify(window.fretline.editor.song))]);
}
for (const m of mates) songs.push([names[m.who]!, JSON.stringify(m.conn.doc!.song)]);
if (mates.length) {
  const last = mates.pop()!;
  const seq = Math.max(last.conn.doc!.seq, newest());
  last.conn.close();
  behind = seq - oldDoc.seq;
  t0 = performance.now();
  const late = new Mate(last.who, records[last.who]!, profiles[last.who]!, oldDoc);
  await until('the late client caught up', () => late.conn.doc!.seq >= seq);
  songs.push(['caught up', JSON.stringify(late.conn.doc!.song)]);
  catchUpMs = performance.now() - t0;
  late.conn.close();
  t0 = performance.now();
  const fresh = new Mate(last.who, records[last.who]!, profiles[last.who]!);
  await until('a new client joined', () => !!fresh.conn.doc);
  songs.push(['joined last', JSON.stringify(fresh.conn.doc!.song)]);
  lateJoinMs = performance.now() - t0;
  fresh.conn.close();
}
const same = songs.every(([, s]) => s === songs[0]![1]);
const valid = !validate(JSON.parse(songs[0]![1])).diagnostics.some((d) => d.severity === 'error');

// ── The server's own work ───────────────────────────────────────────────────

/** Time from an edit's message to it being ordered, stored and passed to five people (Room and Hub on bun:sqlite). */
async function serverTimes(): Promise<number[]> {
  const db = new Database(':memory:');
  const room = new Room({ exec: (q, ...b) => db.query(q).all(...b) as never, tx: (fn) => db.transaction(fn)() }, () => Date.now());
  const key = await room.create(profiles[0]!);
  room.addSong((await room.member(key))!, 'bench', keysToObject(shareKeys(start)));
  const conns: Conn[] = Array.from({ length: EDITORS }, () => ({ state: null, send: (m) => void JSON.stringify(m), close: () => {} }));
  const hub = new Hub(room, () => conns);
  for (const c of conns) await hub.message(c, JSON.stringify({ t: 'hello', key, protocol: LIVE_PROTOCOL, have: { bench: 0 } }));
  const doc = new LiveDoc(shareKeys(start), 0, { user: profiles[0]!.id }, 'bench');
  const times: number[] = [];
  for (let i = 0; i < 500; i++) {
    const caret = { trackId: 'gtr2', bar: i % BARS, beat: 0, string: 6 };
    const e = doc.edit(setFret(doc.song, caret, (i % 11) + 1).song);
    if (!e) continue;
    const text = JSON.stringify({ t: 'ops', song: 'bench', batch: e.batch });
    const from = performance.now();
    await hub.message(conns[i % EDITORS]!, text);
    times.push(performance.now() - from);
  }
  return times.slice(50); // without the first ones, before the code is compiled
}
const server = await serverTimes();

const ms = (xs: number[]) => `${pick(xs, 0.5).toFixed(0)} / ${pick(xs, 0.95).toFixed(0)} / ${Math.max(...xs).toFixed(0)}`;
const rows: [string, string][] = [];
for (const [name, p] of [
  ['watch', watch],
  ['type', type],
  ['structure', structure],
] as const) {
  if (!p) continue;
  if (p.screen.length) rows.push([`${name}: bandmate's edit → on screen, median / p95 / max ms`, ms(p.screen)]);
  if (p.arrive.length) rows.push([`${name}:   of that, until it reached the app`, ms(p.arrive)]);
  if (p.key.length) rows.push([`${name}: own key → on screen, median / p95 / max ms`, ms(p.key)]);
  rows.push([`${name}: main thread, ms per edit`, (p.task / (p.remote + p.own)).toFixed(0)]);
  rows.push([`${name}: main thread busy, % of the time`, ((p.task / p.secs / 1000) * 100).toFixed(0)]);
  rows.push([`${name}: long tasks, count / longest ms`, `${p.long.length} / ${Math.max(0, ...p.long).toFixed(0)}`]);
  rows.push([`${name}: scores drawn for how many edits`, `${p.renders} / ${p.remote + p.own}`]);
  rows.push([`${name}: caught up after the last edit, ms`, String(p.settle)]);
}
const all = [...mates];
const echo = all.flatMap((m) => m.echo);
const applied = all.flatMap((m) => m.applied);
if (echo.length) rows.push(['edit → server → own echo, median / p95 / max ms', ms(echo)]);
if (applied.length) rows.push(["edit → in a bandmate's song (not drawn), median / p95 / max ms", ms(applied)]);
rows.push(["server's own work on an edit, median / p95 ms", `${pick(server, 0.5).toFixed(2)} / ${pick(server, 0.95).toFixed(2)}`]);
rows.push(['share the song, ms', shareMs.toFixed(0)]);
rows.push(['join in the app: open → song drawn, ms', joinMs.toFixed(0)]);
if (lateJoinMs) rows.push(['join, no drawing, ms', lateJoinMs.toFixed(0)]);
if (lateJoinMs) rows.push([`catch up ${behind} edits, no drawing, ms`, catchUpMs.toFixed(0)]);
if (sizes.batch.length) rows.push(['one edit sent, median / largest bytes', `${pick(sizes.batch, 0.5)} / ${Math.max(...sizes.batch)}`]);
if (sizes.presence.length) rows.push(['one caret sent, median bytes', String(pick(sizes.presence, 0.5))]);
if (lateJoinMs) rows.push(['snapshot on joining, KB', (sizes.snapshot / 1024).toFixed(0)]);
rows.push(['same song everywhere / valid', `${same} / ${valid}`]);
console.log(
  `\nco-op, ${EDITORS} editors (${BROWSERS} in a browser), ${BARS} bars × ${start.tracks.length} tracks, ${SECS} s a phase${CPU ? `, CPU ${CPU}× slower` : ''}`,
);
for (const [k, v] of rows) console.log(`  ${k.padEnd(68)} ${v}`);
if (opt('json')) await Bun.write(opt('json')!, JSON.stringify({ rows, watch, type, structure }, null, 1));
if (!same) for (const [n, s] of songs) console.log(`  ${n}: ${s.length} characters, ${Bun.hash(s)}`);
for (const m of mates) m.conn.close();
await browser.close();
stopAll();
process.exit(same && valid ? 0 : 1);
