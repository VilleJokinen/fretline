// The account store's SQL seam (docs/28). Async, so the same code runs on D1 in the Worker and on
// bun:sqlite in tests.

export type DbValue = string | number | null;
export type DbRow = Record<string, DbValue>;
export type Stmt = [query: string, ...bindings: DbValue[]];

export interface Db {
  all(query: string, ...bindings: DbValue[]): Promise<DbRow[]>;
  run(query: string, ...bindings: DbValue[]): Promise<{ changes: number }>;
  /** Run every statement in one transaction. */
  batch(stmts: Stmt[]): Promise<void>;
}

/** The part of Cloudflare's D1Database used here (structural, so the app's tests can import this file). */
export interface D1Like {
  prepare(query: string): D1Stmt;
  batch(stmts: D1Stmt[]): Promise<unknown>;
}
interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export function d1(db: D1Like): Db {
  return {
    all: async (q, ...b) =>
      (
        await db
          .prepare(q)
          .bind(...b)
          .all<DbRow>()
      ).results,
    run: async (q, ...b) => ({
      changes: (
        await db
          .prepare(q)
          .bind(...b)
          .run()
      ).meta.changes,
    }),
    batch: async (stmts) => {
      if (stmts.length) await db.batch(stmts.map(([q, ...b]) => db.prepare(q).bind(...b)));
    },
  };
}

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    created INTEGER NOT NULL,
    pro INTEGER NOT NULL DEFAULT 0,
    bands_until INTEGER,
    ent_version INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    hash TEXT PRIMARY KEY,
    account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    created INTEGER NOT NULL,
    last_used INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account)',
  `CREATE TABLE IF NOT EXISTS codes (
    email TEXT PRIMARY KEY,
    hash TEXT NOT NULL,
    purpose TEXT NOT NULL,
    expires INTEGER NOT NULL,
    tries INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS rate (
    k TEXT NOT NULL,
    win INTEGER NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY (k, win)
  )`,
  `CREATE TABLE IF NOT EXISTS purchases (
    id TEXT PRIMARY KEY,
    account TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    product TEXT NOT NULL,
    status TEXT NOT NULL,
    period_end INTEGER,
    updated INTEGER NOT NULL
  )`,
];
