// Damaged messages and songs on both ends of the sync (docs/11-testing.md#damaged-input): what a
// client can send the server, and what a server (or a damaged room) can send the app.

import { Database } from 'bun:sqlite';
import { insertBar, validate, type Song } from '@fretline/song-core';
import { keysToObject, LiveDoc, shareKeys, type ClientMsg, type ServerMsg } from '@fretline/song-core/live';
import { SharedConnection, type SharedSong } from '../../desktop/src/shared/client.ts';
import { baseSong, loadFixtures } from '../../../packages/song-core/test/helpers.ts';
import { damageJson, damageText, type Rng } from '../../../packages/fixtures/damage/mutate.ts';
import type { Targets } from '../../../packages/fixtures/damage/runner.ts';
import { Hub, type Conn } from '../src/hub.ts';
import { Notes } from '../src/notes.ts';
import { Room, type Sql } from '../src/room.ts';
import { checkTakeMeta } from '../src/takes.ts';

const profile = (n: string) => ({ id: n.padEnd(16, '0'), name: n, color: '#4c9be8' });

function sqlite(): Sql {
  const db = new Database(':memory:');
  return { exec: (q, ...b) => db.query(q).all(...b) as never, tx: (fn) => db.transaction(fn)() };
}

/** One edit, as the editor makes it. */
const edited = (song: Song): Song => insertBar(song, { bar: 0, trackId: song.tracks[0]!.id, beat: 0, string: 1 }).song;

/** Songs to share: every fixture, and the small one the sync tests use. */
let songs: Song[] | null = null;
function seeds(): Song[] {
  songs ??= [baseSong(), ...loadFixtures('valid').map((f) => validate(f.json).song!)];
  return songs;
}

/** A song shown to the user must be one that opens, also after saving. */
function opens(song: Song, where: string): void {
  const r = validate(JSON.stringify(song));
  if (!r.ok) throw new Error(`${where}: the song no longer opens: ${r.diagnostics[0]?.message}`);
}

const openKeys = (keys: Record<string, unknown>, where: string) =>
  opens(new LiveDoc(new Map(Object.entries(keys)) as never, 0, { user: 'x' }, 'c').song, where);

/** Keys and values as a server might hold or send them. */
function damageKeys(rng: Rng, keys: Record<string, unknown>): Record<string, unknown> {
  const out = { ...keys };
  const names = Object.keys(out);
  for (let n = 1 + rng.int(4); n > 0; n--) {
    const k = rng.pick(names);
    const kind = rng.int(5);
    if (kind === 0) delete out[k];
    else if (kind === 1) out[damageText(rng, k)] = out[k];
    else if (kind === 2) out[k] = out[rng.pick(names)];
    else out[k] = damageJson(rng, out[k]) ?? null;
  }
  return JSON.parse(JSON.stringify(out)) as Record<string, unknown>;
}

async function server(rng: Rng) {
  const room = new Room(sqlite(), () => 1_800_000_000_000);
  const key = await room.create(profile('ville'));
  const owner = (await room.member(key))!;
  const song = rng.pick(seeds());
  room.addSong(owner, 'song1', keysToObject(shareKeys(song)));
  room.addSong(owner, 'other', keysToObject(shareKeys(baseSong())));
  return { room, key, owner, song };
}

const stored = (room: Room, song: string) => (room.catchUp(song, 0)[0] as Extract<ServerMsg, { t: 'snapshot' }>).keys;

export const targets: Targets = {
  // Everything a client sends, damaged: the server must answer or ignore it, and keep its songs whole.
  'client-messages': {
    cases: 200,
    run: async (_i, rng) => {
      const { room, key, song } = await server(rng);
      const notes = new Notes((room as unknown as { sql: Sql }).sql);
      const sent: ServerMsg[] = [];
      const conn: Conn = { state: null, send: (m) => sent.push(m), close: () => {} };
      const hub = new Hub(
        room,
        () => [conn],
        () => 0,
        null,
        notes,
      );
      const doc = new LiveDoc(new Map(Object.entries(stored(room, 'song1'))), 0, { user: 'x' }, 'c');
      const batch = doc.edit(edited(doc.song))!.batch;
      const bar = doc.song.sections[0]!.bars[0]!.id!;
      const messages: ClientMsg[] = [
        { t: 'hello', key, protocol: 1, have: { song1: 0 } },
        { t: 'ops', song: 'song1', batch },
        { t: 'presence', song: 'song1', at: { barId: bar, trackId: song.tracks[0]!.id, unit: 0, string: 1 } },
        { t: 'note', song: 'song1', note: { id: 'n1', bar, text: 'hi' } },
        { t: 'noteDelete', song: 'song1', id: 'n1' },
        { t: 'open', song: 'other', have: 0 },
        { t: 'close', song: 'other' },
      ];
      const other = JSON.stringify(stored(room, 'other'));
      const damagedAt = rng.int(messages.length);
      for (const [n, m] of messages.entries()) {
        const text = JSON.stringify(m);
        const raw = n !== damagedAt ? text : rng.chance(0.85) ? JSON.stringify(damageJson(rng, m)) : damageText(rng, text);
        await hub.message(conn, raw ?? '');
      }
      openKeys(stored(room, 'song1'), 'server');
      // Damage can turn the song id of an edit into the other song's: then it was an edit of that song.
      const meant = sent.some((s) => s.t === 'batch' && s.song === 'other');
      if (!meant && JSON.stringify(stored(room, 'other')) !== other) throw new Error('another song changed');
    },
  },
  // A song being shared, damaged: refused with a message, or stored as something that opens.
  'share-song': {
    cases: 200,
    run: async (_i, rng) => {
      const { room, owner, song } = await server(rng);
      try {
        room.addSong(owner, 'new', damageKeys(rng, keysToObject(shareKeys(song))));
      } catch (e) {
        if ((e as Error).name !== 'RoomError' && (e as Error).constructor.name !== 'RoomError') throw e;
        return;
      }
      openKeys(stored(room, 'new'), 'shared song');
    },
  },
  'take-meta': {
    cases: 200,
    run: (_i, rng) => {
      const meta = { track: 'gtr', name: 'Take', startMs: 0, offsetMs: 0, durationMs: 1000, punch: { from: 0, to: 1, base: 'a' } };
      try {
        const out = checkTakeMeta(damageJson(rng, meta));
        for (const v of Object.values(out)) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`take meta: ${v}`);
      } catch (e) {
        if ((e as Error).constructor.name !== 'RoomError') throw e;
      }
    },
  },
  // A song's keys as a damaged room or a damaged download would give them to the app.
  snapshot: {
    cases: 200,
    run: (_i, rng) => openKeys(damageKeys(rng, keysToObject(shareKeys(rng.pick(seeds())))), 'snapshot'),
  },
  // Everything the server sends, damaged, through the app's own connection.
  'server-messages': {
    cases: 200,
    run: (_i, rng) => {
      LiveDoc.verify = false;
      const keys = keysToObject(shareKeys(rng.pick(seeds())));
      const other = new LiveDoc(new Map(Object.entries(keys)), 0, { user: 'them' }, 'd');
      const batch = other.edit(edited(other.song))!.batch;
      const you = { id: profile('band').id, name: 'band', color: '#4c9be8', role: 'editor' as const };
      const messages: ServerMsg[] = [
        { t: 'welcome', you, members: [you], online: [you.id], songs: [{ id: 'song1', seq: 0 }], canEdit: true },
        { t: 'snapshot', song: 'song1', seq: 0, keys },
        { t: 'batch', song: 'song1', b: { ...batch, seq: 1, at: 0 } },
        { t: 'reject', song: 'song1', id: batch.id, reason: 'No.' },
        { t: 'takes', song: 'song1', takes: [] },
        { t: 'notes', song: 'song1', notes: [] },
        { t: 'presence', song: 'song1', member: you.id, at: null },
        { t: 'members', members: [you], online: [] },
        { t: 'error', code: 'rate', message: 'Slow down.' },
      ];
      const socket = { readyState: 1, send: () => {}, close: () => {} } as unknown as WebSocket;
      const shared = { server: 'https://sync.test', room: 'r'.repeat(64), song: 'song1', key: 'k' } as SharedSong;
      let bad: unknown;
      const show = (song: Song) => {
        try {
          opens(song, 'app');
        } catch (e) {
          bad = e;
        }
      };
      const connection = new SharedConnection(
        shared,
        profile('band'),
        { song: show, state: () => {}, members: () => {}, presence: () => {}, notice: () => {} },
        () => socket,
      );
      const damagedAt = rng.int(messages.length);
      for (const [n, m] of messages.entries()) {
        const data = n !== damagedAt ? JSON.stringify(m) : JSON.stringify(damageJson(rng, m));
        socket.onmessage?.({ data: data ?? '' } as MessageEvent);
      }
      if (connection.doc) opens(connection.doc.song, 'after the messages');
      connection.close();
      if (bad) throw bad;
    },
  },
};
