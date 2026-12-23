// A band playing through the app's own SharedConnection: members edit the same and different
// songs on slow and dropping networks, sleep and come back, join, leave and share takes. After
// the run every member's song is compared with the server's, every edit is accounted for, and
// undo is checked. See apps/sync/README.md, "A band under load".

import { deleteBar, deleteNote, EditError, insertBar, setBarMarker, setDuration, setFret, type Caret } from '@fretline/song-core';
import { flatten, project, revertOps } from '@fretline/song-core/live';
import { validate, type Profile, type Song } from '@fretline/song-core';
import * as client from '../../src/shared/client.ts';
import {
  addToRoom,
  createShared,
  joinShared,
  leaveShared,
  newInvite,
  parseInvite,
  SharedConnection,
  uploadTake,
  type SharedSong,
} from '../../src/shared/client.ts';
import { prng, type Clock } from './clock.ts';
import type { Stored } from './stored.ts';
import { Network, type Server, type Traffic } from './net.ts';

export interface BandOptions {
  members: number;
  /** Playing time (virtual, or real against a real server). */
  minutes: number;
  seed: number;
  songs?: number;
  bars?: number;
  /** Mean seconds between one member's actions. */
  pace?: number;
  /** How long a member sleeps, in minutes. */
  sleepMinutes?: number;
  /** A quiet rehearsal for measuring: no drops, sleeps, leaving or joining. */
  calm?: boolean;
  /** Scales the pauses the run takes to settle (below 1 against a real server, in real time). */
  settle?: number;
  /** Called when playing starts (the band made and everyone in) and when it stops. */
  mark?: (at: 'start' | 'end') => unknown;
}

export interface BandResult {
  /** Broken promises: songs that differ after reconnecting, edits doubled, lost or stuck. */
  problems: string[];
  /** Things that happened, so a run that did nothing can't pass. */
  did: Record<string, number>;
  /** Edits that never reached the server because the app let go of them first, by how. */
  lost: Record<string, number>;
  /** Undo batches that wrote over a bandmate's newer value. */
  undoOverwrites: number;
  /** Members who, on a good network, showed a different song as online and never found out. */
  stale: number;
  traffic: Traffic;
  stored: Stored;
  batches: number;
  ops: number;
  /** A fingerprint of the final songs and the log, to compare two runs of one seed. */
  fingerprint: string;
}

interface Step {
  before: Song;
  after: Song;
}

interface Sent {
  id: string;
  song: string;
  by: string;
  undo?: Record<string, unknown>;
}

interface Member {
  profile: Profile;
  net: Network;
  records: SharedSong[];
  conn: SharedConnection | null;
  left: Unsent | null;
  history: Step[];
  asleep: boolean;
  gone: boolean;
}

/** A server in this process has no address; the app's calls still need one. */
const HERE = 'http://127.0.0.1:1';

/** The app's keeper of songs left with unsent edits, where it has one (`SharedSongs.disconnect`). */
interface Unsent {
  release(conn: SharedConnection): void;
  // What it hands over only goes back into a connection. `never` fits whatever type the app gives it.
  take(id: string): never[];
}
const Unsent = (client as unknown as { Unsent?: new () => Unsent }).Unsent;
const Connection = SharedConnection as unknown as new (
  ...args: [...ConstructorParameters<typeof SharedConnection>, carried?: never[]]
) => SharedConnection;

/** A song of `bars` bars of eighth notes, one guitar. */
function startSong(title: string, bars: number): Song {
  const bar = (i: number) => ({
    tracks: { gtr: { beats: Array.from({ length: 8 }, (_, j) => ({ d: 8, notes: [{ s: 1 + ((i + j) % 6), f: (i * 3 + j) % 12 }] })) } },
  });
  const res = validate({
    format: 'fretline.song',
    version: 1,
    meta: { title, author: 'user' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
    sections: Array.from({ length: Math.ceil(bars / 8) }, (_, s) => ({
      id: `s${s}`,
      name: `Part ${s + 1}`,
      bars: Array.from({ length: Math.min(8, bars - s * 8) }, (_, i) => bar(s * 8 + i)),
    })),
  });
  return res.song!;
}

export async function playBand(
  server: Server & { inspect(): Stored | Promise<Stored> },
  clock: Clock,
  opts: BandOptions,
): Promise<BandResult> {
  const random = prng(opts.seed);
  const int = (n: number) => Math.floor(random() * n);
  const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
  const pace = (opts.pace ?? 4) * 1000;
  const traffic: Traffic = { up: 0, upBytes: 0, down: 0, downBytes: 0, connects: 0 };
  const did: Record<string, number> = {};
  const count = (what: string) => (did[what] = (did[what] ?? 0) + 1);
  const problems: string[] = [];
  /** Batches still unconfirmed when the app closed their connection. */
  const letGo = new Map<string, string>();
  const sent = new Map<string, Sent>();
  let people = 0;

  const wait = (ms: number) => clock.run(ms * (opts.settle ?? 1));
  const everyone: Member[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = server.fetch;

  const newMember = (): Member => {
    const n = ++people;
    const m: Member = {
      profile: { id: `m${n}x`.padEnd(16, '0'), name: `Member ${n}`, color: '#4c9be8' },
      net: new Network(clock, server, random, traffic),
      records: [],
      conn: null,
      left: Unsent ? new Unsent() : null,
      history: [],
      asleep: false,
      gone: false,
    };
    everyone.push(m);
    return m;
  };

  const open = (m: Member, record: SharedSong) => {
    m.history = [];
    m.conn = new Connection(
      record,
      m.profile,
      {
        song: () => {},
        state: () => {},
        members: () => {},
        presence: () => {},
        notice: (text) => {
          if (text.startsWith('An edit didn’t go through')) count(`refused: ${text}`);
        },
      },
      m.net.connect,
      m.left?.take(record.id),
    );
  };

  /** Close the open song, noting what was still unconfirmed. */
  const close = (m: Member, how: string) => {
    for (const b of m.conn?.doc?.pending ?? []) letGo.set(b.id, how);
    if (m.conn && m.left && how === 'switching songs') m.left.release(m.conn);
    else m.conn?.close();
    m.conn = null;
  };

  try {
    // The owner makes the band and puts its songs in it; the others join with its link.
    const owner = newMember();
    const songs = opts.songs ?? 3;
    const bars = opts.bars ?? 32;
    const made = await createShared(server.url ?? HERE, owner.profile, startSong('Song 1', bars));
    owner.records = [made.shared];
    for (let i = 2; i <= songs; i++) owner.records.push(await addToRoom(made.shared, startSong(`Song ${i}`, bars)));
    const members = [owner];
    let link = made.link;
    let uses = 0;
    const join = async () => {
      if (++uses > 9) {
        link = await newInvite(owner.records[0]!);
        uses = 1;
      }
      const m = newMember();
      m.records = await joinShared(parseInvite(link)!, m.profile);
      members.push(m);
      count('join');
      return m;
    };
    for (let i = 1; i < opts.members; i++) await join();
    // Half the band starts on the first song, the rest spread out.
    members.forEach((m, i) => open(m, m.records[i % 2 === 0 ? 0 : int(m.records.length)]!));
    await wait(5000);

    const editable = (m: Member) => !m.asleep && !m.gone && !!m.conn?.editable && !!m.conn.doc;

    const note = (m: Member, undo?: Record<string, unknown>) => {
      const batch = m.conn!.doc!.pending.at(-1)!;
      sent.set(batch.id, { id: batch.id, song: m.conn!.shared.song, by: m.records[0]!.me ?? m.profile.id, ...(undo ? { undo } : {}) });
    };

    const edit = (m: Member) => {
      const conn = m.conn!;
      const before = conn.doc!.song;
      const all = before.sections.flatMap((s) => s.bars);
      // People work near each other: half the edits land in the first four bars.
      const c: Caret = {
        trackId: 'gtr',
        bar: int(random() < 0.5 ? Math.min(4, all.length) : all.length),
        beat: int(8),
        string: 1 + int(6),
      };
      const r = random();
      let after: Song;
      try {
        if (r < 0.7) after = setFret(before, c, int(13)).song;
        else if (r < 0.8) after = deleteNote(before, c).song;
        else if (r < 0.9) after = setDuration(before, c, pick([4, 8, 16]), 0).song;
        else if (r < 0.94) after = setBarMarker(before, c, pick(['a', 'b', 'c'])).song;
        else if (r < 0.97 && all.length < opts.bars! * 1.5) after = insertBar(before, c, 'after').song;
        else if (all.length > 8) after = deleteBar(before, c).song;
        else return;
      } catch (e) {
        if (e instanceof EditError) return;
        throw e;
      }
      const step = conn.edit(after);
      if (!step || step === 'tooBig') return;
      note(m);
      m.history.push({ before, after: conn.doc!.song });
      if (m.history.length > 20) m.history.shift();
      // Typing moves the caret, and the app tells the band.
      const bar = conn.doc!.song.sections.flatMap((x) => x.bars)[c.bar];
      if (bar) conn.presence({ barId: bar.id!, trackId: 'gtr', unit: c.beat * 120_960, string: c.string });
      count('edit');
    };

    /** As the app undoes in a shared song (App.sharedUndo). */
    const undo = (m: Member) => {
      const conn = m.conn!;
      const h = m.history.pop();
      if (!h) return;
      const keys = conn.doc!.keys;
      const ops = revertOps(project(h.after, keys), project(h.before, keys), keys);
      if (!ops.length) return void count('undo skipped');
      const wrote = project(h.after, keys);
      // `revert` where the app has it, as App.sharedUndo does.
      const step = ((conn as { revert?: typeof conn.ops }).revert ?? conn.ops).call(conn, ops);
      if (!step || step === 'tooBig') return;
      note(m, Object.fromEntries(ops.map((op) => [op.k, wrote.get(op.k)])));
      count('undo');
    };

    const act = async (m: Member) => {
      if (m.asleep || m.gone) return;
      const r = random();
      if (!m.conn) return;
      if (editable(m) && r < 0.62) return edit(m);
      if (editable(m) && r < 0.7) return undo(m);
      if (r < 0.82) {
        if (!editable(m)) return;
        const bar = pick(m.conn.doc!.song.sections.flatMap((s) => s.bars));
        m.conn.presence({ barId: bar.id!, trackId: 'gtr', unit: 0, string: 1 + int(6) });
        return void count('caret');
      }
      if (r < 0.85) {
        const record = pick(m.records);
        if (record.song === m.conn.shared.song) return;
        close(m, 'switching songs');
        open(m, record);
        return void count('switch song');
      }
      if (r < 0.87 && editable(m)) {
        const bar = pick(m.conn.doc!.song.sections.flatMap((s) => s.bars));
        if (m.conn.note({ id: `n${++people}x`.padEnd(12, '0'), bar: bar.id!, text: 'Try this palm muted' })) count('note');
        return;
      }
      if (r < 0.875 && editable(m)) {
        const audio = new Uint8Array(2000 + int(2000));
        audio.set([0x66, 0x4c, 0x61, 0x43]); // "fLaC"
        await uploadTake(
          m.conn.shared,
          `t${++people}x`.padEnd(12, '0'),
          {
            track: 'gtr',
            name: 'Take',
            startMs: 0,
            offsetMs: 0,
            durationMs: 30_000,
          },
          audio,
        );
        return void count('take');
      }
      if (opts.calm) return;
      if (r < 0.93) {
        m.net.latency = random() < 0.5 ? 40 : 300 + int(2000);
        return void count('network speed');
      }
      if (r < 0.97) {
        m.net.drop();
        if (random() < 0.5) {
          m.net.down = true;
          clock.after(1000 + int(40_000), () => (m.net.down = false));
        }
        return void count('drop');
      }
      if (r < 0.98) {
        // Lid closed. The server loses the socket; most browsers hear of it on waking, some don't.
        m.asleep = true;
        const silent = random() < 0.4;
        if (silent) m.net.vanish();
        else {
          m.net.down = true;
          m.net.drop();
        }
        count(silent ? 'sleep, socket left dead' : 'sleep');
        clock.after((opts.sleepMinutes ?? 60) * 60_000, () => {
          m.asleep = false;
          m.net.down = false;
          if (!silent) m.conn?.reconnectNow();
        });
        return;
      }
      if (r < 0.985 && m !== owner && members.filter((x) => !x.gone).length > 1) {
        const record = m.records[0]!;
        close(m, 'leaving the band');
        m.gone = true;
        await leaveShared(record, m.profile);
        count('leave');
        clock.after(30_000 + int(120_000), async () => {
          const n = await join();
          open(n, pick(n.records));
          schedule(n);
        });
      }
    };

    await opts.mark?.('start');
    let playing = true;
    const schedule = (m: Member) => {
      // Exponential think time, mean `pace`.
      clock.after(Math.max(20, -Math.log(1 - random()) * pace), async () => {
        if (!playing || m.gone) return;
        await act(m);
        schedule(m);
      });
    };
    members.forEach(schedule);
    await clock.run(opts.minutes * 60_000);

    await opts.mark?.('end');
    // Everyone stops, wakes and gets a good network; dead sockets give up.
    playing = false;
    await clock.run((opts.sleepMinutes ?? 60) * 60_000);
    for (const m of members) {
      m.net.down = false;
      m.net.latency = 40;
    }
    await wait(20 * 60_000);
    for (const m of members) if (!m.gone) m.conn?.reconnectNow();
    await wait(60_000);

    // ── Checks ──────────────────────────────────────────────────────────
    let stored = await server.inspect();
    const songOf = (id: string) =>
      JSON.stringify(flatten(new Map(Object.entries(stored.state[id] ?? {}).map(([k, v]) => [k, JSON.parse(v)]))));
    let stale = 0;
    for (const m of members)
      if (!m.gone && m.conn?.state === 'online' && JSON.stringify(m.conn.doc?.song) !== songOf(m.conn.shared.song)) stale++;
    // Then everyone reconnects, so the rest is about what catching up makes of it.
    for (const m of members) m.net.drop();
    await wait(90_000);
    const final = new Map<string, string>();
    // Each member opens each song in turn: what they end with must be the server's.
    for (const record of owner.records) {
      for (const m of members) {
        if (m.gone) continue;
        const mine = m.records.find((r) => r.song === record.song) ?? record;
        if (m.conn?.shared.song !== record.song) {
          close(m, 'switching songs');
          open(m, { ...mine, key: m.records[0]!.key });
        }
      }
      await wait(30_000);
      stored = await server.inspect();
      const want = songOf(record.song);
      final.set(record.song, want);
      for (const m of members) {
        if (m.gone) continue;
        const conn = m.conn!;
        if (conn.state !== 'online') problems.push(`${m.profile.name} is ${conn.state} on a good network`);
        else if (JSON.stringify(conn.doc?.song) !== want) {
          problems.push(`${m.profile.name} ends with a different ${record.title}`);
          if (process.env.BAND_DEBUG) {
            const srv = stored.state[record.song]!;
            const mine = conn.doc!.keys;
            for (const k of new Set([...Object.keys(srv), ...mine.keys()]))
              if (JSON.stringify(mine.get(k)) !== srv[k])
                console.log(
                  ' key',
                  k,
                  'mine',
                  JSON.stringify(mine.get(k)),
                  'server',
                  srv[k],
                  'seq',
                  conn.doc!.seq,
                  stored.log
                    .filter((r) => r.song === record.song && r.ops.some((o) => o.k === k))
                    .slice(-4)
                    .map((r) => `${r.seq}:${r.id}:${JSON.stringify(r.ops.find((o) => o.k === k)!.v)}`),
                );
            console.log(
              ' same keys as server:',
              JSON.stringify(flatten(mine)) === want,
              'log end',
              stored.log.filter((r) => r.song === record.song).length,
            );
          }
        }
        if (conn.doc?.pending.length) problems.push(`${m.profile.name} is stuck with ${conn.doc.pending.length} unsent edits`);
      }
    }
    // No edit is in the log twice, every log entry is one a member made, and numbering has no gaps.
    const seen = new Set<string>();
    const seqs = new Map<string, number>();
    for (const row of stored.log) {
      if (seen.has(`${row.song} ${row.id}`)) problems.push(`batch ${row.id} applied twice`);
      seen.add(`${row.song} ${row.id}`);
      if (!sent.has(row.id) || sent.get(row.id)!.by !== row.by) problems.push(`batch ${row.id} in the log was never sent by ${row.by}`);
      if (row.seq !== (seqs.get(row.song) ?? 0) + 1) problems.push(`${row.song}: seq ${row.seq} out of order`);
      seqs.set(row.song, row.seq);
    }
    // Every edit made is in the log, or the app let go of it, or the server said why not.
    const lost: Record<string, number> = {};
    let unexplained = 0;
    for (const e of sent.values()) {
      if (seen.has(`${e.song} ${e.id}`)) continue;
      const how = letGo.get(e.id);
      if (how) lost[how] = (lost[how] ?? 0) + 1;
      else unexplained++;
    }
    const refused = Object.entries(did).reduce((a, [k, n]) => a + (k.startsWith('refused:') ? n : 0), 0);
    if (unexplained > refused) problems.push(`${unexplained - refused} edits are gone without a word`);

    // Undo: did an undo write over a value a bandmate had set since?
    let undoOverwrites = 0;
    let ops = 0;
    const last = new Map<string, { by: string; v: string }>();
    for (const row of stored.log) {
      const undone = sent.get(row.id)?.undo;
      for (const op of row.ops) {
        ops++;
        const k = `${row.song} ${op.k}`;
        const was = last.get(k);
        if (undone && was && was.by !== row.by && was.v !== JSON.stringify(undone[op.k])) undoOverwrites++;
        last.set(k, { by: row.by, v: JSON.stringify(op.v) });
      }
    }
    // The server's song is the log played over the song as it was shared.
    for (const [k, w] of last) {
      const [song, key] = k.split(' ') as [string, string];
      const now = stored.state[song]?.[key];
      if (now !== w.v) problems.push(`${key}: the server holds something else than the last edit`);
    }
    return {
      problems,
      did,
      lost,
      undoOverwrites,
      stale,
      traffic,
      stored,
      batches: stored.log.length,
      ops,
      fingerprint: String(Bun.hash([...final.values()].join('\n') + stored.log.map((r) => r.id).join(' '))),
    };
  } finally {
    for (const m of everyone) m.conn?.close();
    globalThis.fetch = realFetch;
  }
}
