// The D1 migrations (apps/sync/migrations, applied by `wrangler d1 migrations apply`) must give the
// same schema the code creates on first use. A table, column, index or foreign key added to the
// code without a new numbered migration (or the other way round) fails here.

import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { SCHEMA } from '../src/accounts/db.ts';
import { ROOM_SCHEMA } from '../src/accounts/rooms.ts';
import { BACKUP_SCHEMA } from '../src/backup/backup.ts';
import { BILLING_SCHEMA } from '../src/billing/billing.ts';

const ROOT = join(import.meta.dir, '..');
const DIR = join(ROOT, 'migrations');
/** Every statement the Worker runs against D1 before using it. */
const CODE = [...SCHEMA, ...ROOM_SCHEMA, ...BILLING_SCHEMA, ...BACKUP_SCHEMA];

const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();

function migrated(): Database {
  const db = new Database(':memory:');
  for (const f of files) db.run(readFileSync(join(DIR, f), 'utf8'));
  return db;
}

function fromCode(): Database {
  const db = new Database(':memory:');
  for (const q of CODE) db.run(q);
  return db;
}

type Row = Record<string, unknown>;

/** Everything about the schema that matters, without the SQL text's whitespace. */
function shape(db: Database) {
  const tables = (
    db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Row[]
  ).map((r) => r.name as string);
  return Object.fromEntries(
    tables.map((t) => [
      t,
      {
        columns: db.query(`PRAGMA table_info(${t})`).all(),
        foreignKeys: (db.query(`PRAGMA foreign_key_list(${t})`).all() as Row[]).map(({ table, from, to, on_update, on_delete }) => ({
          table,
          from,
          to,
          on_update,
          on_delete,
        })),
        indexes: (db.query(`PRAGMA index_list(${t})`).all() as Row[])
          .map((i) => ({
            name: String(i.origin) === 'c' ? i.name : `(${String(i.origin)})`,
            unique: i.unique,
            partial: i.partial,
            columns: (db.query(`PRAGMA index_info("${String(i.name)}")`).all() as Row[]).map((c) => c.name),
          }))
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      },
    ]),
  );
}

describe('D1 migrations', () => {
  test('are numbered 0001, 0002, … with no gaps', () => {
    expect(files.length).toBeGreaterThan(0);
    files.forEach((f, i) => expect(f).toMatch(new RegExp(`^${String(i + 1).padStart(4, '0')}_[a-z0-9_]+\\.sql$`)));
  });

  test('give the same schema the code creates', () => {
    expect(shape(migrated())).toEqual(shape(fromCode()));
  });

  test("the code's own CREATE statements change nothing on a migrated database", () => {
    const db = migrated();
    const before = db.query('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name').all();
    for (const q of CODE) db.run(q);
    expect(db.query('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name').all()).toEqual(before);
  });

  test('apply cleanly to a database the Worker already set up', () => {
    const db = fromCode();
    for (const f of files) db.run(readFileSync(join(DIR, f), 'utf8'));
    expect(shape(db)).toEqual(shape(fromCode()));
  });

  test('cover every D1 table and index named anywhere in src/', () => {
    // Durable Object storage (room.ts, notes.ts, takes.ts) has its own schema, not in D1: those
    // files don't use the D1 seam in accounts/db.ts.
    const names = new Set<string>();
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const d1Files = walk(join(ROOT, 'src')).filter(
      (f) => f.endsWith('.ts') && /from '\.{1,2}\/(accounts\/)?db\.ts'|D1Like|type Db\b/.test(readFileSync(f, 'utf8')),
    );
    expect(d1Files.map((f) => relative(ROOT, f).split(sep).join('/'))).toContain('src/accounts/db.ts');
    for (const f of d1Files)
      for (const m of readFileSync(f, 'utf8').matchAll(/CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS (\w+)/g)) names.add(m[1]!);
    const have = new Set(
      (migrated().query("SELECT name FROM sqlite_master WHERE type IN ('table', 'index')").all() as Row[]).map((r) => r.name),
    );
    expect([...names].filter((n) => !have.has(n))).toEqual([]);
  });
});
