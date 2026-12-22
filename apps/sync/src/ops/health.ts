// GET /api/health: for an uptime monitor. Says whether the Worker runs and, when the server has
// accounts, whether the database answers. Reveals no configuration, ids or counts. 200 when
// healthy, 503 when a check fails, so a monitor can alert on the status alone.

import type { D1Like } from '../accounts/db.ts';

export interface HealthEnv {
  ACCOUNTS?: D1Like;
}

export type Check = 'ok' | 'fail' | 'off';

/** The time limit for the database check. */
export const HEALTH_TIMEOUT_MS = 3000;

async function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timeout')), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

export async function health(
  env: HealthEnv,
  now = Date.now(),
): Promise<{ status: number; body: { ok: boolean; time: string; db: Check } }> {
  let db: Check = 'off';
  if (env.ACCOUNTS) {
    try {
      await within(env.ACCOUNTS.prepare('SELECT 1 AS ok').bind().all(), HEALTH_TIMEOUT_MS);
      db = 'ok';
    } catch {
      db = 'fail';
    }
  }
  const ok = db !== 'fail';
  return { status: ok ? 200 : 503, body: { ok, time: new Date(now).toISOString(), db } };
}
