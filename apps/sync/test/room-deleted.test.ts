// A deleted room's Durable Object can stay alive after `storage.deleteAll()`, which drops its
// tables. Later calls (a bandmate's stale app, a retry) must get 404, not a crash.

import { describe, expect, test } from 'bun:test';
import { dumpRoom, restoreRoom } from '../src/backup.ts';
import { Hub } from '../src/hub.ts';
import { Notes } from '../src/notes.ts';
import { RoomApi } from '../src/room-api.ts';
import { Room } from '../src/room.ts';
import { Takes } from '../src/takes.ts';
import { profile, roomSql, songKeys } from './rooms-world.ts';

describe('a deleted room', () => {
  test('answers 404 once its storage is wiped, as deleteAll leaves it', async () => {
    const sql = roomSql();
    const room = new Room(sql);
    const notes = new Notes(sql);
    // What ctx.storage.deleteAll() does to a SQLite-backed Durable Object: no tables at all.
    const wipe = async () => {
      for (const { name } of sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'")) sql.exec(`DROP TABLE "${String(name)}"`);
    };
    const api = new RoomApi(room, new Hub(room, () => [], undefined, null, notes), new Takes(sql, 'r1', null), notes, wipe);
    const call = (method: string, path: string, body: unknown) =>
      api.handle(new Request(`http://room/api/rooms/r1${path}`, { method, headers: { 'X-Room': 'r1' }, body: JSON.stringify(body) }));

    const made = (await (
      await api.handle(
        new Request('http://room/api/rooms', {
          method: 'POST',
          headers: { 'X-Room': 'r1' },
          body: JSON.stringify({ profile: profile('ville'), song: { id: 's1', keys: songKeys() } }),
        }),
      )
    ).json()) as { key: string };
    expect((await call('DELETE', '', { key: made.key })).status).toBe(200);
    const after = await call('POST', '/members', { key: made.key });
    expect(after.status).toBe(404);
    expect(await after.json()).toEqual({ error: 'No such room.' });
  });

  test('can be restored from a backup while the Durable Object is still alive', async () => {
    const sql = roomSql();
    await new Room(sql).create(profile('ville'));
    new Notes(sql);
    new Takes(sql, 'r1', null);
    const dump = [...dumpRoom(sql, 'r1', 1)].flat().join('\n');
    for (const { name } of sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'")) sql.exec(`DROP TABLE "${String(name)}"`);
    restoreRoom(sql, dump);
    expect(new Room(sql).exists).toBe(true);
  });
});
