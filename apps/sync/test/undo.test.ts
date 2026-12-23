// Undo in a shared song: a bandmate's change still on its way to the one undoing must survive it.

import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { setFret } from '@fretline/song-core';
import { LIVE_PROTOCOL, LiveDoc, keysToObject, shareKeys, type Batch, type Op, type ServerMsg } from '@fretline/song-core/live';
import { Room, type Sql } from '../src/room.ts';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

function sqlite(): Sql {
  const db = new Database(':memory:');
  return { exec: (q, ...b) => db.query(q).all(...b) as never, tx: (fn) => db.transaction(fn)() };
}

const profile = (n: string) => ({ id: n.padEnd(16, '0'), name: n, color: '#4c9be8' });

async function band() {
  const room = new Room(sqlite());
  const ville = (await room.member(await room.create(profile('ville'))))!;
  const invite = await room.invite(ville);
  const mikko = (await room.join(invite.token, profile('mikko'))).member;
  const keys = shareKeys(baseSong());
  room.addSong(ville, 's', keysToObject(keys));
  const a = new LiveDoc(keys, 0, { user: ville.id }, 'a');
  const b = new LiveDoc(keys, 0, { user: mikko.id }, 'b');
  /** Order a batch as its sender's; returns what goes out to everyone. */
  const send = (who: typeof ville, batch: Batch) => {
    const r = room.order(who, LIVE_PROTOCOL, 's', JSON.parse(JSON.stringify(batch)));
    expect(r.ok).toBe(true);
    return (r.msg as Extract<ServerMsg, { t: 'batch' }>).b;
  };
  const fret = (doc: LiveDoc, string: number, f: number) =>
    doc.edit(setFret(doc.song, { trackId: 'gtr', bar: 0, beat: 0, string }, f).song)!;
  const notes = (doc: LiveDoc) => doc.song.sections[0]!.bars[0]!.tracks!['gtr']!.beats![0]!.notes!.map((n) => `${n.s}:${n.f}`).sort();
  return { room, ville, mikko, a, b, send, fret, notes };
}

describe('undo while a bandmate’s change is on its way', () => {
  test('leaves their value, and both end with the same song', async () => {
    const { ville, mikko, a, b, send, fret, notes, room } = await band();
    const mine = fret(a, 1, 3);
    const first = send(ville, mine.batch);
    a.receive(first);
    b.receive(first);
    // Mikko changes that note; before it reaches Ville, Ville undoes.
    const theirs = send(mikko, fret(b, 1, 9).batch);
    const undo = a.revert(a.undoOps(mine.undo))!;
    const undone = send(ville, undo.batch);
    for (const doc of [a, b]) {
      doc.receive(theirs);
      doc.receive(undone);
    }
    expect(notes(a)).toEqual(['1:9', '6:0']);
    expect(notes(b)).toEqual(notes(a));
    expect(a.pending).toEqual([]);
    expect(room.seqOf('s')).toBe(3);
  });

  test('still undoes the rest of the step', async () => {
    const { ville, mikko, a, b, send, fret, notes } = await band();
    const two = a.local([...ops(a, fret, 1, 3), ...ops(a, fret, 2, 5)])!;
    const first = send(ville, two.batch);
    a.receive(first);
    b.receive(first);
    const theirs = send(mikko, fret(b, 1, 9).batch);
    const undone = send(ville, a.revert(a.undoOps(two.undo))!.batch);
    for (const doc of [a, b]) {
      doc.receive(theirs);
      doc.receive(undone);
    }
    expect(notes(a)).toEqual(['1:9', '6:0']);
    expect(notes(b)).toEqual(notes(a));
  });

  test('a batch without `since`, as older apps send, is applied whole', async () => {
    const { ville, mikko, a, b, send, fret } = await band();
    const mine = fret(a, 1, 3);
    send(ville, mine.batch);
    send(mikko, fret(b, 1, 9).batch);
    const old = a.local(a.undoOps(mine.undo))!;
    expect(send(ville, old.batch).ops).toEqual(old.batch.ops);
  });
});

/** The ops of one fret typed into `doc`, taken back out so two can go as one step. */
function ops(doc: LiveDoc, fret: (d: LiveDoc, s: number, f: number) => { batch: Batch }, string: number, f: number): Op[] {
  const { batch } = fret(doc, string, f);
  doc.reject(batch.id);
  return batch.ops;
}
