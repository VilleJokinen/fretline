// Undo and redo in the app's editor on a shared song, with another member or a second device of
// the same member editing: undo takes back only what this device did.

import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { setFret, type Song } from '@fretline/song-core';
import { LIVE_PROTOCOL, LiveDoc, keysToObject, shareKeys, type Batch, type ServerMsg } from '@fretline/song-core/live';
import { EditorSession } from '../../desktop/src/editor/editor.ts';
import type { SharedConnection } from '../../desktop/src/shared/client.ts';
import { sharedStep } from '../../desktop/src/shared/undo.ts';
import { Room, type Sql } from '../src/room.ts';
import { baseSong } from '../../../packages/song-core/test/helpers.ts';

function sqlite(): Sql {
  const db = new Database(':memory:');
  return { exec: (q, ...b) => db.query(q).all(...b) as never, tx: (fn) => db.transaction(fn)() };
}
const profile = (n: string) => ({ id: n.padEnd(16, '0'), name: n, color: '#4c9be8' });

/** A room and devices whose batches reach the server, and each other, only when the test says. */
async function band() {
  const room = new Room(sqlite());
  const ville = (await room.member(await room.create(profile('ville'))))!;
  const mikko = (await room.join((await room.invite(ville)).token, profile('mikko'))).member;
  const keys = shareKeys(baseSong());
  room.addSong(ville, 's', keysToObject(keys));

  const device = (member: typeof ville, client: string) => {
    const doc = new LiveDoc(keys, 0, { user: member.id }, client);
    const outbox: Batch[] = [];
    const inbox: Extract<ServerMsg, { t: 'batch' }>['b'][] = [];
    const conn = {
      doc,
      revert: (ops: Batch['ops']) => {
        const r = doc.revert(ops);
        if (r) outbox.push(r.batch);
      },
    } as unknown as SharedConnection;
    const ed = new EditorSession(doc.song, 'gtr', { string: 1 });
    const d = {
      member,
      outbox,
      inbox,
      /** Type a fret, as App.runEdit does for a shared song. */
      fret(f: number, string = 1) {
        const before = ed.song;
        const caret = { ...ed.caret, string };
        const after: Song = setFret(before, caret, f).song;
        ed.history.seal();
        ed.history.record({ before, after, caretBefore: caret, caretAfter: caret, label: 'Note' });
        outbox.push(doc.edit(after)!.batch);
        ed.adopt(doc.song);
        ed.history.retarget(doc.song);
      },
      step(kind: 'undo' | 'redo') {
        const r = sharedStep(ed, conn, kind);
        return r?.changed ?? false;
      },
      /** Take in what the server has sent. */
      pull() {
        for (const b of inbox.splice(0)) doc.receive(b);
        ed.adopt(doc.song);
      },
      note(string = 1) {
        return doc.song.sections[0]!.bars[0]!.tracks!['gtr']!.beats![0]!.notes!.find((n) => n.s === string)?.f;
      },
    };
    devices.push(d);
    return d;
  };
  const devices: { inbox: unknown[] }[] = [];
  /** The server orders a device's waiting batches. */
  const push = (d: ReturnType<typeof device>) => {
    for (const b of d.outbox.splice(0)) {
      const r = room.order(d.member, LIVE_PROTOCOL, 's', JSON.parse(JSON.stringify(b)));
      expect(r.ok).toBe(true);
      for (const x of devices) x.inbox.push((r.msg as Extract<ServerMsg, { t: 'batch' }>).b);
    }
  };
  /** Everything sent reaches everyone. */
  const sync = (...ds: ReturnType<typeof device>[]) => {
    for (const d of ds) push(d);
    for (const d of ds) d.pull();
  };
  return { a: device(ville, 'phone'), a2: device(ville, 'desk'), b: device(mikko, 'mikko'), push, sync };
}

describe('another device of the same member', () => {
  test('its change already here is left', async () => {
    const { a, a2, sync } = await band();
    a.fret(3);
    sync(a, a2);
    a2.fret(9);
    sync(a, a2);
    expect(a.step('undo')).toBe(false);
    sync(a, a2);
    expect(a.note()).toBe(9);
  });

  test('its change still on the way is left', async () => {
    const { a, a2, push, sync } = await band();
    a.fret(3);
    sync(a, a2);
    a2.fret(9);
    push(a2);
    a.step('undo');
    sync(a, a2);
    expect(a.note()).toBe(9);
    expect(a2.note()).toBe(9);
  });
});

describe('editing a spot again after a bandmate changed it', () => {
  test('two undos give back their value and stop there', async () => {
    const { a, b, sync } = await band();
    a.fret(3);
    sync(a, b);
    b.fret(9);
    sync(a, b);
    a.fret(5);
    sync(a, b);
    a.step('undo');
    sync(a, b);
    expect(a.note()).toBe(9);
    a.step('undo');
    sync(a, b);
    expect(a.note()).toBe(9);
  });

  test('redo after both undos does not write over theirs', async () => {
    const { a, b, sync } = await band();
    a.fret(3);
    sync(a, b);
    b.fret(9);
    sync(a, b);
    a.fret(5);
    sync(a, b);
    a.step('undo');
    a.step('undo');
    sync(a, b);
    a.step('redo'); // the first edit: their 9 came after it
    sync(a, b);
    expect(a.note()).toBe(9);
    a.step('redo'); // the second, made on top of their 9
    sync(a, b);
    expect(a.note()).toBe(5);
  });

  test('their change on its way when it undoes is left', async () => {
    const { a, b, push, sync } = await band();
    a.fret(3);
    sync(a, b);
    a.fret(5);
    sync(a, b);
    b.fret(9);
    push(b);
    a.step('undo');
    a.step('undo');
    a.step('redo');
    a.step('redo');
    sync(a, b);
    expect(a.note()).toBe(9);
    expect(b.note()).toBe(9);
  });

  // Their 9 is gone under the 5 before anything is undone (last writer wins), so both undos take
  // back only what is this device's.
  test('their change written over by the second edit', async () => {
    const { a, b, push, sync } = await band();
    a.fret(3);
    sync(a, b);
    b.fret(9);
    push(b);
    a.fret(5);
    sync(a, b);
    a.step('undo');
    a.step('undo');
    sync(a, b);
    expect(a.note()).toBeUndefined();
    expect(b.note()).toBeUndefined();
  });
});

describe('what stays as before', () => {
  test('another device’s edit elsewhere doesn’t stop an undo', async () => {
    const { a, a2, push, sync } = await band();
    a.fret(3);
    sync(a, a2);
    a2.fret(7, 2);
    push(a2);
    expect(a.step('undo')).toBe(true);
    sync(a, a2);
    expect(a.note()).toBeUndefined();
    expect(a.note(2)).toBe(7);
    expect(a2.note(2)).toBe(7);
  });

  test('own edits still on their way undo and redo', async () => {
    const { a, b, sync } = await band();
    a.fret(3);
    a.fret(5);
    a.step('undo');
    a.step('undo');
    a.step('redo');
    a.step('redo');
    sync(a, b);
    expect(a.note()).toBe(5);
    expect(b.note()).toBe(5);
  });

  test('edit and undo both unsent while the other device changed the spot', async () => {
    const { a, a2, push, sync } = await band();
    a.fret(3);
    sync(a, a2);
    a.fret(5);
    a.step('undo'); // offline: neither has gone yet
    a2.fret(9);
    push(a2);
    sync(a, a2);
    // The 5 goes over their 9 as any late edit does, and the undo of it follows.
    expect(a.note()).toBe(3);
    expect(a2.note()).toBe(3);
  });

  test('a restore from History is not undone or redone over', async () => {
    const { a, b, sync } = await band();
    a.fret(3);
    sync(a, b);
    b.fret(9); // stands for a bandmate restoring an older version
    sync(a, b);
    a.step('undo');
    a.step('redo');
    a.step('undo');
    a.step('redo');
    sync(a, b);
    expect(a.note()).toBe(9);
  });
});

describe('redo', () => {
  test('after an undo that left their change, does not write over it', async () => {
    const { a, b, sync } = await band();
    a.fret(3);
    sync(a, b);
    b.fret(9);
    sync(a, b);
    expect(a.step('undo')).toBe(false);
    a.step('redo');
    sync(a, b);
    expect(a.note()).toBe(9);
  });

  test('then undo again does not write over it either', async () => {
    const { a, b, sync } = await band();
    a.fret(3);
    sync(a, b);
    b.fret(9);
    sync(a, b);
    a.step('undo');
    a.step('redo');
    a.step('undo');
    sync(a, b);
    expect(a.note()).toBe(9);
  });
});
