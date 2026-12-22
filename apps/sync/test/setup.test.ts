// scripts/setup.ts against a fake Cloudflare: dry run creates nothing, --apply creates what's
// missing, and every gap (id, secrets, MAIL_FROM, migrations, trusted key) is reported.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jsonIn, parseJsonc, parsePending, planFor, setup, PLACEHOLDER_ID, type Cloudflare, type Plan } from '../scripts/setup.ts';

const config = parseJsonc(readFileSync(join(import.meta.dir, '..', 'wrangler.jsonc'), 'utf8'));
const UUID = '1b2c3d4e-0000-4000-8000-000000000001';

function fake(state: {
  loggedIn?: boolean;
  d1?: string[];
  r2?: string[];
  secrets?: string[] | null;
  pending?: string[];
  rules?: string[];
}) {
  const calls: string[] = [];
  const d1 = new Set(state.d1 ?? []);
  const r2 = new Set(state.r2 ?? []);
  const rules = new Set(state.rules ?? ['expire-35d']);
  const cf: Cloudflare = {
    whoami: async () => (state.loggedIn === false ? null : 'ville@example.com'),
    d1List: async () => [...d1].map((name) => ({ name, uuid: UUID })),
    r2List: async (j) => {
      expect(j).toBe('eu');
      return [...r2];
    },
    d1Create: async (name, j) => {
      calls.push(`d1 create ${name} ${j}`);
      d1.add(name);
    },
    r2Create: async (name, j) => {
      calls.push(`r2 create ${name} ${j}`);
      r2.add(name);
    },
    r2Rules: async (name) => (r2.has(name) ? [...rules] : null),
    r2AddExpiry: async (name, j, rule, days) => {
      calls.push(`r2 lifecycle ${name} ${j} ${rule} ${days}`);
      rules.add(rule);
    },
    secretNames: async () => (state.secrets === undefined ? [] : state.secrets),
    pendingMigrations: async () => state.pending ?? [],
  };
  return { cf, calls };
}

function withId(plan: Plan, id: string, mailFrom = 'Placeholder <signin@mail.example.com>'): Plan {
  return { ...plan, d1: plan.d1.map((d) => ({ ...d, database_id: id })), vars: { ...plan.vars, MAIL_FROM: mailFrom } };
}

const ALL_SECRETS = ['ENTITLEMENT_KEY', 'RESEND_API_KEY', 'POLAR_WEBHOOK_SECRET', 'ADMIN_TOKEN'];
const quiet = { log: () => {} };

describe('setup script', () => {
  test('reads both environments from wrangler.jsonc, in the EU', () => {
    for (const env of ['staging', 'production']) {
      const p = planFor(config, env);
      expect(p.worker).toBe(`fretline-sync-${env}`);
      expect(p.d1.map((d) => [d.database_name, d.jurisdiction])).toEqual([[`fretline-accounts-${env}`, 'eu']]);
      expect(p.r2.map((b) => b.jurisdiction)).toEqual(['eu', 'eu']);
      expect(p.secrets.sort()).toEqual([...ALL_SECRETS].sort());
    }
    expect(() => planFor(config, 'prod')).toThrow(/no environment "prod"/);
  });

  test('environments share no database, bucket or Worker', () => {
    const [s, p] = [planFor(config, 'staging'), planFor(config, 'production')];
    const names = (x: Plan) => [x.worker, ...x.d1.map((d) => d.database_name), ...x.r2.map((b) => b.bucket_name)];
    expect(names(s).filter((n) => names(p).includes(n))).toEqual([]);
  });

  test('dry run on an empty account creates nothing and lists every step', async () => {
    const { cf, calls } = fake({ secrets: null });
    const r = await setup(planFor(config, 'staging'), cf, { apply: false, ...quiet });
    expect(calls).toEqual([]);
    expect(r.ready).toBe(false);
    expect(r.todo.join('\n')).toContain('d1 create fretline-accounts-staging --jurisdiction eu');
    expect(r.todo.join('\n')).toContain('r2 bucket create fretline-takes-staging --jurisdiction eu');
    expect(r.todo.join('\n')).toContain('MAIL_FROM');
    for (const s of ALL_SECRETS) expect(r.todo.join('\n')).toContain(`secret put ${s} --env staging`);
  });

  test('--apply creates the missing resources in the EU and prints the id to paste', async () => {
    const { cf, calls } = fake({ r2: ['fretline-takes-staging'] });
    const lines: string[] = [];
    const r = await setup(planFor(config, 'staging'), cf, { apply: true, log: (l) => lines.push(l) });
    expect(calls).toEqual(['d1 create fretline-accounts-staging eu', 'r2 create fretline-backups-staging eu']);
    expect(lines.join('\n')).toContain(`"database_id": "${UUID}",`);
    expect(r.todo.some((t) => t.includes(UUID))).toBe(true);
  });

  test('the backups bucket gets its 35-day expiry rule, and only that bucket', async () => {
    const plan = withId(planFor(config, 'staging'), UUID);
    const state = { d1: ['fretline-accounts-staging'], r2: plan.r2.map((b) => b.bucket_name), secrets: ALL_SECRETS, rules: [] };
    const dry = fake(state);
    const r = await setup(plan, dry.cf, { apply: false, ...quiet });
    expect(dry.calls).toEqual([]);
    expect(r.todo).toEqual([
      'Give the backups bucket its expiry rule: run this script with --apply (or bunx wrangler@4.173.1 r2 bucket lifecycle add fretline-backups-staging expire-35d --expire-days 35 --jurisdiction eu).',
    ]);
    const live = fake(state);
    expect(await setup(plan, live.cf, { apply: true, ...quiet })).toEqual({ ready: true, todo: [] });
    expect(live.calls).toEqual(['r2 lifecycle fretline-backups-staging eu expire-35d 35']);
  });

  test('ready when everything exists, ids match, secrets are set and migrations applied', async () => {
    const plan = withId(planFor(config, 'staging'), UUID);
    const { cf, calls } = fake({ d1: ['fretline-accounts-staging'], r2: plan.r2.map((b) => b.bucket_name), secrets: ALL_SECRETS });
    const r = await setup(plan, cf, { apply: true, ...quiet });
    expect(r).toEqual({ ready: true, todo: [] });
    expect(calls).toEqual([]);
  });

  test('reports a missing secret, unapplied migrations and a placeholder id', async () => {
    const plan = withId(planFor(config, 'staging'), UUID);
    const { cf } = fake({
      d1: ['fretline-accounts-staging'],
      r2: plan.r2.map((b) => b.bucket_name),
      secrets: ['ENTITLEMENT_KEY', 'RESEND_API_KEY', 'ADMIN_TOKEN'],
      pending: ['0004_cloud_backup.sql'],
    });
    const r = await setup(plan, cf, { apply: false, ...quiet });
    expect(r.todo).toEqual([
      'Set POLAR_WEBHOOK_SECRET: bunx wrangler@4.173.1 secret put POLAR_WEBHOOK_SECRET --env staging (README, "Environments and secrets").',
      'Apply the D1 migrations: bun run migrate:staging',
    ]);
    const placeholder = await setup(withId(plan, PLACEHOLDER_ID), cf, { apply: false, ...quiet });
    expect(placeholder.todo[0]).toContain(`"database_id": "${UUID}"`);
  });

  test("production needs release builds to trust its signing key id; staging doesn't", async () => {
    const prod = withId(planFor(config, 'production'), UUID);
    const state = { d1: ['fretline-accounts-production'], r2: prod.r2.map((b) => b.bucket_name), secrets: ALL_SECRETS };
    expect((await setup(prod, fake(state).cf, { apply: false, trustedKeyIds: [], ...quiet })).todo[0]).toContain('TRUSTED_KEYS');
    expect((await setup(prod, fake(state).cf, { apply: false, trustedKeyIds: ['prod-1'], ...quiet })).ready).toBe(true);
    const staging = withId(planFor(config, 'staging'), UUID);
    const sState = { d1: ['fretline-accounts-staging'], r2: staging.r2.map((b) => b.bucket_name), secrets: ALL_SECRETS };
    expect((await setup(staging, fake(sState).cf, { apply: false, trustedKeyIds: [], ...quiet })).ready).toBe(true);
  });

  test('stops early, with the login command, when Wrangler is logged out', async () => {
    const { cf, calls } = fake({ loggedIn: false });
    const r = await setup(planFor(config, 'production'), cf, { apply: true, ...quiet });
    expect(calls).toEqual([]);
    expect(r.todo).toEqual(['Log in: bunx wrangler@4.173.1 login, then run this again.']);
  });

  test('parses Wrangler output', () => {
    expect(jsonIn('▲ [WARNING] proxy\n[{"name":"a","uuid":"b"}]\nbye')).toEqual([{ name: 'a', uuid: 'b' }]);
    expect(parsePending('Migrations to be applied:\n│ 0003_billing.sql │\n│ 0004_cloud_backup.sql │')).toEqual([
      '0003_billing.sql',
      '0004_cloud_backup.sql',
    ]);
    expect(parsePending('✅ No migrations to apply!')).toEqual([]);
    expect(parseJsonc('{ "a": "x // not a comment", /* c */ "b": [1, 2,], // end\n}')).toEqual({ a: 'x // not a comment', b: [1, 2] });
  });
});
