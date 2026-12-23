/**
 * Writes test/fixtures/upgrade/<tag>.json: a room's storage as that release's server left it, and
 * what its app sends, both made by running that version's own code. Run by hand:
 *
 *   git fetch --tags && bun apps/sync/test/upgrade/generate.ts v0.10.0
 *
 * A fixture that is already there must not be rewritten. v0.10.0 is the first release with a sync
 * server; its tables and protocol stayed the same up to v0.13.0.
 */
import { Database } from 'bun:sqlite';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../../../..');
const OUT = join(import.meta.dir, '../fixtures/upgrade');

const tag = process.argv[2];
if (!tag) throw new Error('name the tag to generate, e.g. v0.10.0');

const dir = mkdtempSync(join(tmpdir(), `upgrade-${tag}-`));
const tar = execFileSync(
  'git',
  ['archive', tag, 'packages/song-core', 'packages/fixtures', 'apps/sync', 'package.json', 'tsconfig.base.json'],
  {
    cwd: ROOT,
    maxBuffer: 1 << 28,
  },
);
execFileSync('tar', ['-x', '-C', dir], { input: tar });
mkdirSync(join(dir, 'node_modules/@fretline'), { recursive: true });
symlinkSync(join(dir, 'packages/song-core'), join(dir, 'node_modules/@fretline/song-core'));
symlinkSync(realpathSync(join(ROOT, 'packages/song-core/node_modules/zod')), join(dir, 'node_modules/zod'));

const core = await import(join(dir, 'packages/song-core/src/index.ts'));
const live = await import(join(dir, 'packages/song-core/src/live/index.ts'));
const { Room } = await import(join(dir, 'apps/sync/src/room.ts'));
const { Hub } = await import(join(dir, 'apps/sync/src/hub.ts'));
const { Notes } = await import(join(dir, 'apps/sync/src/notes.ts'));
const { Takes } = await import(join(dir, 'apps/sync/src/takes.ts'));

const db = new Database(':memory:');
const sql = {
  exec: (q: string, ...b: never[]) => db.query(q).all(...b) as never,
  tx: <T>(fn: () => T) => db.transaction(fn)(),
};
const profile = (n: string) => ({ id: n.padEnd(16, '0'), name: n, color: '#4c9be8' });

const room = new Room(sql);
const notes = new Notes(sql);
new Takes(sql, 'room', null);
const ownerKey: string = await room.create(profile('ville'));
const owner = await room.member(ownerKey);
const { token: invite } = await room.invite(owner, { role: 'editor' });
const { token: spare } = await room.invite(owner, { role: 'editor' });
const { key: bandKey } = await room.join(invite, profile('mikko'));

const song = core.validate(readFileSync(join(dir, 'packages/fixtures/valid/minimal.json'), 'utf8')).song;
const keys = live.keysToObject(live.shareKeys(song));
room.addSong(owner, 'song1', keys);

const sent: { t: string }[] = [];
const conn = { state: null, send: (m: { t: string }) => sent.push(m), close: () => {} };
const hub = new Hub(room, () => [conn], undefined, null, notes);
await hub.message(conn, JSON.stringify({ t: 'hello', key: ownerKey, protocol: live.LIVE_PROTOCOL, have: { song1: 0 } }));
const doc = new live.LiveDoc(new Map(Object.entries(keys)), 0, { user: owner.id }, 'old');
const track = song.tracks[0].id;
const batches = [];
for (const fret of [7, 9]) {
  const edit = doc.edit(core.setFret(doc.song, { bar: 0, trackId: track, beat: 0, string: 6 }, fret).song);
  batches.push(edit.batch);
}
// The first edit reached the server; the second is what the app still has to send.
await hub.message(conn, JSON.stringify({ t: 'ops', song: 'song1', batch: batches[0] }));
const bar = [...Object.keys(keys)].find((k) => k.startsWith('bar/'))!.slice(4);
await hub.message(conn, JSON.stringify({ t: 'note', song: 'song1', note: { id: 'note00000001', bar, text: 'Slower here' } }));
sql.exec(
  'INSERT INTO takes (song, id, by, bytes, at, info) VALUES (?, ?, ?, ?, ?, ?)',
  ...([
    'song1',
    '01TAKE0000000000000000000A',
    owner.id,
    52,
    1_765_000_000_000,
    JSON.stringify({ track, name: 'Take 1', startMs: 0, offsetMs: 5, durationMs: 4000 }),
  ] as never[]),
);
const errors = sent.filter((m) => m.t === 'error' || m.t === 'reject' || m.t === 'noteError');
if (errors.length) throw new Error(JSON.stringify(errors));

/** The database as statements that make it again. */
const dump: string[] = [];
const quote = (v: unknown) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
for (const o of db.query('SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type DESC, name').all() as {
  type: string;
  name: string;
  sql: string;
}[]) {
  dump.push(o.sql);
  if (o.type !== 'table') continue;
  for (const row of db.query(`SELECT * FROM ${o.name}`).all() as Record<string, unknown>[])
    dump.push(`INSERT INTO ${o.name} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(quote).join(', ')})`);
}

mkdirSync(OUT, { recursive: true });
writeFileSync(
  join(OUT, `${tag}.json`),
  JSON.stringify({ tag, ownerKey, bandKey, spare, owner: owner.id, keys, unsent: batches[1], sql: dump }, null, 1) + '\n',
);
rmSync(dir, { recursive: true, force: true });
console.log(tag, dump.length, 'statements');
