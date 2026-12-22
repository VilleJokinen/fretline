// A D1Like over bun:sqlite, so tests can call handlers that take the Worker's env.

import { Database } from 'bun:sqlite';
import type { D1Like } from '../src/accounts/db.ts';

type V = string | number | null;

export function fakeD1(d = new Database(':memory:')): D1Like & { raw: Database } {
  const stmt = (q: string, b: V[] = []) => ({
    bind: (...v: unknown[]) => stmt(q, v as V[]),
    all: async <T>() => ({ results: d.query(q).all(...b) as T[] }),
    run: async () => ({ meta: { changes: d.query(q).run(...b).changes } }),
    exec: () => d.query(q).run(...b),
  });
  return {
    raw: d,
    prepare: (q: string) => stmt(q),
    batch: async (stmts) => {
      d.transaction(() => stmts.forEach((s) => (s as unknown as { exec(): void }).exec()))();
      return [];
    },
  };
}
