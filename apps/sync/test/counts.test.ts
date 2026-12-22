// Weekly totals (src/counts.ts, docs/35) on bun:sqlite.
import { beforeEach, describe, expect, test } from 'bun:test';
import { LIVE_PROTOCOL } from '@fretline/song-core/live';
import { d1, type Db } from '../src/accounts/db.ts';
import { RoomIndex } from '../src/accounts/rooms.ts';
import { countWeeks, MAX_ROOMS, roomWeeks, WEEK, weekStart, weeksToCount } from '../src/counts.ts';
import { Room, type ProfileIn, type Sql } from '../src/room.ts';
import { Takes } from '../src/takes.ts';
import { fakeD1 } from './d1-shim.ts';
import { MemBlobs, roomSql } from './rooms-world.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 23, 12); // a Wednesday
const MONDAY = Date.UTC(2026, 11, 21);
const person = (c: string): ProfileIn => ({ id: c.repeat(16), name: `Name ${c}`, color: '#112233' });

/** A room with an owner (a) and an editor (b), a clock, and ways to edit and record. */
async function makeRoom() {
  let t = NOW;
  const sql: Sql = roomSql();
  const room = new Room(sql, () => t);
  const takes = new Takes(sql, 'r', new MemBlobs(), () => t);
  const a = (await room.member(await room.create(person('a'))))!;
  const b = (await room.join((await room.invite(a)).token, person('b'))).member;
  let n = 0;
  const song = (id: string) => room.addSong(a, id, { 'meta/title': `Secret title ${id}` });
  return {
    sql,
    a,
    b,
    room,
    takes,
    song,
    edit(by: typeof a, id: string, at: number, agent?: 'claude') {
      t = at;
      const r = room.order(by, LIVE_PROTOCOL, id, {
        id: `x${++n}`,
        author: { agent },
        ops: [{ k: 'meta/title', v: `t${n}` }],
      });
      expect(r.ok).toBe(true);
    },
    async take(by: typeof a, id: string, at: number) {
      t = at;
      const take = `t${++n}`;
      await takes.add(by, id, take, { track: 'gtr', name: 'Mine', startMs: 0, durationMs: 10 }, new Uint8Array(100), 100);
      return take;
    },
  };
}

test('weeks start on Monday, 00:00 UTC', () => {
  expect(weekStart(NOW)).toBe(MONDAY);
  expect(weekStart(MONDAY)).toBe(MONDAY);
  expect(weekStart(MONDAY - 1)).toBe(MONDAY - WEEK);
});

test('never asks for weeks the history no longer covers', () => {
  expect(weeksToCount(undefined, 90 * DAY)).toBe(8);
  expect(weeksToCount(30, 90 * DAY)).toBe(12);
  expect(weeksToCount('4; DROP TABLE log', 90 * DAY)).toBe(8);
  expect(weeksToCount(4, DAY)).toBe(1);
  expect(weeksToCount(-1, 90 * DAY)).toBe(8);
});

describe('one room', () => {
  test('a song counts as edited together when two members edited it in the same week', async () => {
    const r = await makeRoom();
    for (const s of ['both', 'alone', 'apart']) r.song(s);
    r.edit(r.a, 'both', MONDAY);
    r.edit(r.b, 'both', NOW);
    r.edit(r.a, 'alone', NOW);
    r.edit(r.a, 'alone', NOW, 'claude'); // the same person, through the Claude connection
    r.edit(r.a, 'apart', MONDAY - 1);
    r.edit(r.b, 'apart', MONDAY);
    expect(roomWeeks(r.sql, MONDAY - WEEK, 2)).toEqual([
      { edits: 1, together: 0, takes: 0 },
      { edits: 5, together: 1, takes: 0 },
    ]);
  });

  test('takes count in the week they were shared; a deleted one no longer does', async () => {
    const r = await makeRoom();
    r.song('s');
    await r.take(r.a, 's', MONDAY - DAY);
    const gone = await r.take(r.b, 's', NOW);
    await r.take(r.b, 's', NOW);
    await r.takes.remove(r.b, 's', gone);
    expect(roomWeeks(r.sql, MONDAY - WEEK, 2).map((w) => w.takes)).toEqual([1, 1]);
  });
});

describe('every room', () => {
  let db: Db;
  let index: RoomIndex;
  beforeEach(() => {
    db = d1(fakeD1());
    index = new RoomIndex(db, () => NOW);
  });

  test('adds up rooms, counts one owner as one band, and returns totals only', async () => {
    const rooms = new Map<string, Awaited<ReturnType<typeof makeRoom>>>();
    for (const [id, owner] of [
      ['r1', 'acc1'],
      ['r2', 'acc1'],
      ['r3', 'acc2'],
      ['idle', 'acc3'],
    ] as const) {
      const r = await makeRoom();
      r.song('s');
      rooms.set(id, r);
      await index.created(id, owner, r.a.id);
    }
    rooms.get('r1')!.edit(rooms.get('r1')!.a, 's', NOW);
    rooms.get('r1')!.edit(rooms.get('r1')!.b, 's', NOW);
    await rooms.get('r2')!.take(rooms.get('r2')!.a, 's', NOW);
    rooms.get('r3')!.edit(rooms.get('r3')!.a, 's', MONDAY - DAY);

    const c = await countWeeks(db, async (id, from, n) => roomWeeks(rooms.get(id)!.sql, from, n), 2, NOW);
    expect(c).toEqual({
      weeks: [
        { week: '2026-12-21', bands: 1, rooms: 2, songsEditedTogether: 1, takesShared: 1 },
        { week: '2026-12-14', bands: 1, rooms: 1, songsEditedTogether: 0, takesShared: 0 },
      ],
      failed: 0,
      partial: false,
    });
  });

  test('a room that fails is reported, not hidden; a deleted one (no numbers) is fine', async () => {
    await index.created('ok', 'acc1', 'm');
    await index.created('bad', 'acc2', 'm');
    await index.created('deleted', 'acc3', 'm');
    const c = await countWeeks(
      db,
      async (id) => {
        if (id === 'bad') throw new Error('boom');
        return id === 'ok' ? [{ edits: 1, together: 0, takes: 0 }] : [];
      },
      1,
      NOW,
    );
    expect(c).toMatchObject({ failed: 1, partial: false, weeks: [{ bands: 1, rooms: 1 }] });
  });

  test('says when there are more rooms than one call counts', async () => {
    expect((await countWeeks(db, async () => [], 1, NOW)).weeks).toHaveLength(1); // a new database: no tables yet
    for (let i = 0; i <= MAX_ROOMS; i++) await db.run('INSERT INTO rooms (id, owner, created) VALUES (?, ?, ?)', `r${i}`, 'a', i);
    let asked = 0;
    const c = await countWeeks(db, async () => (asked++, []), 1, NOW);
    expect(asked).toBe(MAX_ROOMS);
    expect(c.partial).toBe(true);
  });
});
