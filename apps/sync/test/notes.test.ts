// Notes pinned to bars, on bun:sqlite.

import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { keysToObject, shareKeys, type ServerMsg } from '@fretline/song-core/live';
import { Hub, type Conn } from '../src/hub.ts';
import { NOTE_LIMITS, Notes } from '../src/notes.ts';
import { Room, type Sql } from '../src/room.ts';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

function sqlite(): Sql {
  const db = new Database(':memory:');
  return { exec: (q, ...b) => db.query(q).all(...b) as never, tx: (fn) => db.transaction(fn)() };
}

const profile = (n: string) => ({ id: n.padEnd(16, '0'), name: n, color: '#4c9be8' });

async function setup() {
  const sql = sqlite();
  const room = new Room(sql);
  let t = 1000;
  const notes = new Notes(sql, () => t++);
  const ownerKey = await room.create(profile('ville'));
  const owner = (await room.member(ownerKey))!;
  room.addSong(owner, 'song1', keysToObject(shareKeys(baseSong())));
  const { token } = await room.invite(owner);
  const band = await room.join(token, profile('band'));
  const viewerInv = await room.invite(owner, { role: 'viewer' });
  const viewer = await room.join(viewerInv.token, profile('view'));
  return { sql, room, notes, owner, ownerKey, band: band.member, bandKey: band.key, viewer: viewer.member };
}

describe('notes', () => {
  test('anyone writes a note; text is cleaned; unknown fields dropped', async () => {
    const { notes, viewer } = await setup();
    const n = notes.write(viewer, 'song1', { id: 'n1', bar: 'b1', track: 'gtr', text: '  slower   here\r\n\n\n\nok ', evil: 1 } as never);
    expect(n).toEqual({ id: 'n1', bar: 'b1', track: 'gtr', text: 'slower here\n\nok', by: viewer.id, at: 1000 });
    expect(notes.list('song1')).toEqual([n]);
  });

  test('only the writer edits the text; anyone resolves; writer or owner deletes', async () => {
    const { notes, band, owner, viewer } = await setup();
    notes.write(band, 'song1', { id: 'n1', bar: 'b1', text: 'hi' });
    expect(() => notes.write(viewer, 'song1', { id: 'n1', text: 'mine' })).toThrow('Only whoever wrote');
    expect(notes.write(band, 'song1', { id: 'n1', text: 'hello' })).toMatchObject({ text: 'hello', edited: 1002 });
    expect(notes.write(viewer, 'song1', { id: 'n1', resolved: true }).resolved).toEqual({ by: viewer.id, at: 1003 });
    expect(notes.write(band, 'song1', { id: 'n1', resolved: false }).resolved).toBeUndefined();
    expect(() => notes.remove(viewer, 'song1', 'n1')).toThrow('Only whoever wrote');
    notes.remove(owner, 'song1', 'n1');
    expect(notes.list('song1')).toEqual([]);
  });

  test('limits and bad input', async () => {
    const { notes, band, sql } = await setup();
    expect(() => notes.write(band, 'song1', { id: '../x', bar: 'b1', text: 'x' })).toThrow('Bad note id');
    expect(() => notes.write(band, 'song1', { id: 'n1', bar: 'b 1', text: 'x' })).toThrow('Bad bar');
    expect(() => notes.write(band, 'song1', { id: 'n1', bar: 'b1', text: '   ' })).toThrow('needs some text');
    expect(() => notes.write(band, 'song1', { id: 'n1', bar: 'b1', text: 'x'.repeat(NOTE_LIMITS.text + 1) })).toThrow('at most');
    for (let i = 0; i < NOTE_LIMITS.perSong; i++)
      sql.exec('INSERT INTO notes (song, id, at, info) VALUES (?, ?, ?, ?)', 'song1', `x${i}`, i, '{}');
    expect(() => notes.write(band, 'song1', { id: 'n1', bar: 'b1', text: 'x' })).toThrow('at most 500');
  });

  test('notes follow catch-up and changes over the live connection; refusals go to the sender only', async () => {
    const { room, notes, bandKey, ownerKey } = await setup();
    const inbox: ServerMsg[] = [];
    const other: ServerMsg[] = [];
    const conn: Conn = { state: null, send: (m) => inbox.push(structuredClone(m)), close: () => {} };
    const conn2: Conn = { state: null, send: (m) => other.push(structuredClone(m)), close: () => {} };
    const hub = new Hub(room, () => [conn, conn2], undefined, null, notes);
    await hub.message(conn, JSON.stringify({ t: 'hello', key: bandKey, protocol: 1, have: { song1: 0 } }));
    await hub.message(conn2, JSON.stringify({ t: 'hello', key: ownerKey, protocol: 1, have: { song1: 0 } }));
    expect(inbox.filter((m) => m.t === 'notes')).toEqual([{ t: 'notes', song: 'song1', notes: [] }]);
    await hub.message(conn, JSON.stringify({ t: 'note', song: 'song1', note: { id: 'n1', bar: 'b1', text: 'Tighter', agent: 'claude' } }));
    expect(other.filter((m) => m.t === 'notes').at(-1)).toMatchObject({ notes: [{ id: 'n1', text: 'Tighter', agent: 'claude' }] });
    await hub.message(conn2, JSON.stringify({ t: 'note', song: 'song1', note: { id: 'n1', text: 'mine' } }));
    expect(other.at(-1)).toMatchObject({ t: 'noteError', id: 'n1' });
    expect(inbox.at(-1)).toMatchObject({ t: 'notes' });
    await hub.message(conn2, JSON.stringify({ t: 'noteDelete', song: 'song1', id: 'n1' }));
    expect(inbox.at(-1)).toEqual({ t: 'notes', song: 'song1', notes: [] });
  });

  test('removing a song deletes its notes', async () => {
    const { notes, band } = await setup();
    notes.write(band, 'song1', { id: 'n1', bar: 'b1', text: 'x' });
    notes.removeSong('song1');
    expect(notes.list('song1')).toEqual([]);
  });
});
