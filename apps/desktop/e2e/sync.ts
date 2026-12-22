// The local sync server for the co-op e2e tests (docs/11-testing.md#e2e): `wrangler dev` with accounts,
// the dev mail transport (sign-in codes printed to its log) and a local D1 database that the tests
// change directly (Bands, rate limits). Started by playwright.config.ts when SYNC_E2E is on.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** On in CI; locally with E2E_SYNC=1 (needs `bunx wrangler` to be downloadable once). */
export const SYNC_E2E = !!(process.env.CI || process.env.E2E_SYNC);
export const SYNC_PORT = Number(process.env.E2E_SYNC_PORT ?? 8797);
export const SYNC_URL = `http://127.0.0.1:${SYNC_PORT}`;
/** Wrangler's state (Durable Objects, D1) and its log, wiped each time the server starts. */
export const SYNC_DIR = join(tmpdir(), `fretline-e2e-sync-${SYNC_PORT}`);
export const SYNC_LOG = join(SYNC_DIR, 'wrangler.log');
export const SYNC_STATE = join(SYNC_DIR, 'state');
export const SYNC_APP = join(import.meta.dirname, '../../sync');
export const WRANGLER = ['wrangler@4.173.1'];

/** The newest code mailed to `email` and how many it has had, from the dev mail log. */
export function lastCode(email: string): { code: string; count: number } | null {
  const log = readFileSync(SYNC_LOG, 'utf8');
  const re = new RegExp(`\\[dev mail\\] to ${email.replace(/[.+]/g, '\\$&')}:[\\s\\S]*?(\\d{6})`, 'g');
  const all = [...log.matchAll(re)];
  return all.length ? { code: all.at(-1)![1]!, count: all.length } : null;
}

/** Run SQL on the server's local accounts database. */
export function sql(command: string): unknown[] {
  let out: string;
  try {
    out = execFileSync(
      'bunx',
      [...WRANGLER, 'd1', 'execute', 'fretline-accounts', '--local', '--persist-to', SYNC_STATE, '--json', '--command', command],
      { cwd: SYNC_APP, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
    );
  } catch (e) {
    // Wrangler prints the SQL error as JSON on stdout and exits 1.
    const text = (e as { stdout?: string }).stdout ?? '';
    throw new Error(`d1 execute failed: ${command}\n${text || String(e)}`, { cause: e });
  }
  return (JSON.parse(out) as { results: unknown[] }[])[0]?.results ?? [];
}

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Bands until `until` (ms) for the account with this email; null takes it away. */
export function setBands(email: string, until: number | null): void {
  sql(
    `UPDATE accounts SET bands_until = ${until === null ? 'NULL' : Math.round(until)}, ent_version = ent_version + 1 WHERE email = ${quote(email)}`,
  );
}

/** The per-address and per-IP mail limits would stop a full run from one machine after ten codes. */
export function clearRateLimits(): void {
  // The server makes its tables on first use: nothing to clear before the first mail.
  if (sql("SELECT name FROM sqlite_master WHERE name = 'rate'").length) sql('DELETE FROM rate');
}
