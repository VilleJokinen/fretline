// The accounts database as SQL (D5): the daily cron writes it to the BACKUPS bucket, and it
// restores into an empty D1 database with `wrangler d1 execute <db> --file <dump>.sql`. D1 Time
// Travel (30 days, built in) is the first way back; this covers a deleted database and keeps a
// copy outside D1. Sign-in codes and rate counters are left out: they live minutes to days.

import { SCHEMA, type Db, type DbValue } from './db.ts';
import { ROOM_SCHEMA } from './rooms.ts';
import { BACKUP_SCHEMA } from '../backup/backup.ts';
import { BILLING_SCHEMA } from '../billing/billing.ts';
import { PRODUCT_NAME } from '../../../../product-name.ts';

export const BACKED_UP = [
  'accounts',
  'sessions',
  'purchases',
  'purchase_links',
  'polar_events',
  'rooms',
  'room_members',
  'server_meta',
  'quotas',
  // The index of the cloud backup: the files are in R2, and unreachable without these rows.
  'backup_songs',
  'backup_takes',
  'backup_files',
] as const;

const PAGE = 1000;

function literal(v: DbValue): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('Not a number a dump can hold.');
    return String(v);
  }
  return `'${String(v).replace(/'/g, "''")}'`;
}

/** The tables, as `CREATE TABLE IF NOT EXISTS` and `INSERT` statements, one per line. */
export async function dumpAccounts(db: Db, now: number): Promise<string> {
  const out = [`-- ${PRODUCT_NAME} accounts backup, ${new Date(now).toISOString()}`];
  for (const q of [...SCHEMA, ...ROOM_SCHEMA, ...BILLING_SCHEMA, ...BACKUP_SCHEMA]) {
    await db.run(q);
    out.push(`${q.replace(/\s+/g, ' ').trim()};`);
  }
  for (const t of BACKED_UP) {
    let last = 0;
    for (;;) {
      const rows = await db.all(`SELECT rowid AS _rowid, * FROM ${t} WHERE rowid > ? ORDER BY rowid LIMIT ${PAGE}`, last);
      for (const r of rows) {
        last = Number(r._rowid);
        const cols = Object.keys(r).filter((c) => c !== '_rowid');
        out.push(`INSERT OR REPLACE INTO ${t} (${cols.join(', ')}) VALUES (${cols.map((c) => literal(r[c] as DbValue)).join(', ')});`);
      }
      if (rows.length < PAGE) break;
    }
  }
  return out.join('\n') + '\n';
}

export const accountsBackupKey = (now: number) => `accounts/${new Date(now).toISOString().slice(0, 10)}.sql`;
