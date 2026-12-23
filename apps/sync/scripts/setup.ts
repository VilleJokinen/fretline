// Sets up one environment of the sync server on Cloudflare (README, "First deploy"):
//
//   bun scripts/setup.ts staging              # dry run: shows what exists, what's missing, what it would do
//   bun scripts/setup.ts staging --apply      # creates the missing D1 database and R2 buckets
//
// It reads the environment from wrangler.jsonc, then:
// 1. checks Wrangler is logged in,
// 2. creates the D1 database and R2 buckets that don't exist yet (EU jurisdiction; only with --apply),
//    and gives the backups bucket its 35-day expiry rule,
// 3. prints the database id to paste into wrangler.jsonc, and checks it is there,
// 4. checks every secret in `secrets.required` is set on the Worker and `MAIL_FROM` is filled in,
// 5. lists D1 migrations not applied yet.
// It never deploys, never sets a secret and never deletes anything. Exit code 0 when the
// environment is ready to deploy, 1 when something is left to do (each item says what), 2 on misuse.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const WRANGLER = ['bunx', 'wrangler@4.173.1'];
export const PLACEHOLDER_ID = '00000000-0000-0000-0000-000000000000';
/** The backups bucket's lifecycle rule (README, "Environments and secrets"). */
export const BACKUP_RULE = 'expire-35d';
export const BACKUP_DAYS = 35;
const ROOT = join(import.meta.dir, '..');

// ---- wrangler.jsonc ----

/** JSON with comments and trailing commas, as wrangler.jsonc is written. */
export function parseJsonc(text: string): unknown {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      out += text.slice(start, i + 1);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2) + 1;
      if (i === 0) throw new Error('unterminated comment');
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

interface D1Binding {
  binding: string;
  database_name: string;
  database_id: string;
  jurisdiction?: string;
}
interface R2Binding {
  binding: string;
  bucket_name: string;
  jurisdiction?: string;
}
interface EnvConfig {
  name: string;
  d1_databases?: D1Binding[];
  r2_buckets?: R2Binding[];
  vars?: Record<string, string>;
  secrets?: { required?: string[] };
}

export interface Plan {
  env: string;
  worker: string;
  d1: D1Binding[];
  r2: R2Binding[];
  secrets: string[];
  vars: Record<string, string>;
}

export function planFor(config: unknown, env: string): Plan {
  const envs = (config as { env?: Record<string, EnvConfig> }).env ?? {};
  const e = envs[env];
  if (!e) throw new Error(`wrangler.jsonc has no environment "${env}" (has: ${Object.keys(envs).join(', ') || 'none'})`);
  return {
    env,
    worker: e.name,
    d1: e.d1_databases ?? [],
    r2: e.r2_buckets ?? [],
    secrets: e.secrets?.required ?? [],
    vars: e.vars ?? {},
  };
}

// ---- Cloudflare, through Wrangler ----

export interface Cloudflare {
  /** The account's email or name, or null when Wrangler isn't logged in. */
  whoami(): Promise<string | null>;
  d1List(): Promise<{ name: string; uuid: string }[]>;
  r2List(jurisdiction: string | undefined): Promise<string[]>;
  d1Create(name: string, jurisdiction: string | undefined): Promise<void>;
  r2Create(name: string, jurisdiction: string | undefined): Promise<void>;
  /** The names of a bucket's lifecycle rules, or null when they couldn't be read. */
  r2Rules(name: string, jurisdiction: string | undefined): Promise<string[] | null>;
  r2AddExpiry(name: string, jurisdiction: string | undefined, rule: string, days: number): Promise<void>;
  /** The Worker's secret names, or null when the Worker hasn't been deployed yet. */
  secretNames(env: string): Promise<string[] | null>;
  /** Migrations not applied yet, or null when that couldn't be checked. */
  pendingMigrations(database: string, env: string): Promise<string[] | null>;
}

async function wrangler(args: string[]): Promise<{ ok: boolean; out: string; err: string }> {
  const p = Bun.spawn([...WRANGLER, ...args], {
    cwd: ROOT,
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { ok: code === 0, out, err };
}

async function must(args: string[]): Promise<string> {
  const r = await wrangler(args);
  if (!r.ok) throw new Error(`wrangler ${args.join(' ')} failed:\n${(r.err || r.out).trim()}`);
  return r.out;
}

/** The first JSON value in Wrangler's output (it may print warnings around it). */
export function jsonIn(out: string): unknown {
  for (const i of [...out.matchAll(/[[{]/g)].map((m) => m.index)) {
    const close = out[i] === '[' ? ']' : '}';
    for (let j = out.lastIndexOf(close); j > i; j = out.lastIndexOf(close, j - 1)) {
      try {
        return JSON.parse(out.slice(i, j + 1));
      } catch {
        // a warning before or after the JSON: try another span
      }
    }
  }
  throw new Error(`no JSON in: ${out.slice(0, 200)}`);
}

/** `wrangler d1 migrations list` prints a table of unapplied files, or "No migrations to apply". */
export function parsePending(out: string): string[] {
  return [...new Set([...out.matchAll(/\b(\d{4}_[\w-]+\.sql)\b/g)].map((m) => m[1]!))];
}

export const realCloudflare: Cloudflare = {
  async whoami() {
    const r = await wrangler(['whoami', '--json']);
    if (!r.ok) return null;
    const me = jsonIn(r.out) as { email?: string; accounts?: { name: string }[] };
    return me.email ?? me.accounts?.[0]?.name ?? 'logged in';
  },
  async d1List() {
    return jsonIn(await must(['d1', 'list', '--json'])) as { name: string; uuid: string }[];
  },
  async r2List(jurisdiction) {
    const out = await must(['r2', 'bucket', 'list', ...(jurisdiction ? ['--jurisdiction', jurisdiction] : [])]);
    return [...out.matchAll(/^name:\s+(\S+)/gm)].map((m) => m[1]!);
  },
  async d1Create(name, jurisdiction) {
    await must(['d1', 'create', name, ...(jurisdiction ? ['--jurisdiction', jurisdiction] : [])]);
  },
  async r2Create(name, jurisdiction) {
    await must(['r2', 'bucket', 'create', name, ...(jurisdiction ? ['--jurisdiction', jurisdiction] : [])]);
  },
  async r2Rules(name, jurisdiction) {
    const r = await wrangler(['r2', 'bucket', 'lifecycle', 'list', name, ...(jurisdiction ? ['--jurisdiction', jurisdiction] : [])]);
    if (!r.ok) return null;
    // Printed as a table or "name: …" lines depending on the version; the rule name is what matters.
    return [...r.out.matchAll(/\b(expire-\d+d)\b/g)].map((m) => m[1]!);
  },
  async r2AddExpiry(name, jurisdiction, rule, days) {
    await must([
      'r2',
      'bucket',
      'lifecycle',
      'add',
      name,
      rule,
      '--expire-days',
      String(days),
      ...(jurisdiction ? ['--jurisdiction', jurisdiction] : []),
    ]);
  },
  async secretNames(env) {
    const r = await wrangler(['secret', 'list', '--env', env, '--format', 'json']);
    if (!r.ok) {
      if (/does not exist|not found|10007/i.test(r.err + r.out)) return null;
      throw new Error(`wrangler secret list failed:\n${(r.err || r.out).trim()}`);
    }
    return (jsonIn(r.out) as { name: string }[]).map((s) => s.name);
  },
  async pendingMigrations(database, env) {
    const r = await wrangler(['d1', 'migrations', 'list', database, '--env', env, '--remote']);
    return r.ok ? parsePending(r.out) : null;
  },
};

// ---- The run ----

export interface Report {
  /** True when nothing is left to do before `deploy`. */
  ready: boolean;
  /** What is still to do, each with the command or step that does it. */
  todo: string[];
}

export interface SetupOptions {
  apply: boolean;
  log?: (line: string) => void;
  /** Key ids release builds trust (TRUSTED_KEYS in apps/desktop/src/account/cert.ts). */
  trustedKeyIds?: string[];
}

export async function setup(plan: Plan, cf: Cloudflare, opts: SetupOptions): Promise<Report> {
  const log = opts.log ?? console.log;
  const todo: string[] = [];
  const env = plan.env;
  const flag = (j: string | undefined) => (j ? ` --jurisdiction ${j}` : '');

  log(`Environment: ${env} (Worker ${plan.worker})${opts.apply ? '' : '  [dry run: nothing is created; add --apply]'}\n`);

  const who = await cf.whoami();
  if (!who) {
    log('✗ Wrangler is not logged in. Run: bunx wrangler@4.173.1 login');
    todo.push('Log in: bunx wrangler@4.173.1 login, then run this again.');
    log('\nWhat this environment needs (checked once you are logged in):');
    for (const db of plan.d1) log(`  D1 ${db.database_name}${flag(db.jurisdiction)}`);
    for (const b of plan.r2) log(`  R2 ${b.bucket_name}${flag(b.jurisdiction)}`);
    for (const s of plan.secrets) log(`  secret ${s}`);
    return { ready: false, todo };
  }
  log(`✓ Logged in as ${who}`);

  // D1
  log('\nD1 databases');
  let databases = await cf.d1List();
  for (const db of plan.d1) {
    const cmd = `bunx wrangler@4.173.1 d1 create ${db.database_name}${flag(db.jurisdiction)}`;
    if (!databases.some((d) => d.name === db.database_name)) {
      if (opts.apply) {
        log(`+ Creating ${db.database_name}${flag(db.jurisdiction)}`);
        await cf.d1Create(db.database_name, db.jurisdiction);
        databases = await cf.d1List();
      } else {
        log(`✗ ${db.database_name} does not exist. Would run: ${cmd}`);
        todo.push(`Create the D1 database: run this script with --apply (or ${cmd}).`);
        continue;
      }
    } else log(`✓ ${db.database_name} exists`);
    const found = databases.find((d) => d.name === db.database_name);
    if (!found) {
      todo.push(`${db.database_name} was created but isn't listed yet; run this script again.`);
      continue;
    }
    if (db.database_id === found.uuid) log(`✓ wrangler.jsonc has its id (${found.uuid})`);
    else {
      log(`✗ wrangler.jsonc has the wrong id for ${db.database_name}. In env.${env}.d1_databases, set:`);
      log(`    "database_id": "${found.uuid}",`);
      todo.push(`Paste "database_id": "${found.uuid}" into env.${env}.d1_databases in wrangler.jsonc.`);
    }
  }

  // R2
  log('\nR2 buckets');
  const byJurisdiction = new Map<string | undefined, string[]>();
  for (const b of plan.r2) if (!byJurisdiction.has(b.jurisdiction)) byJurisdiction.set(b.jurisdiction, await cf.r2List(b.jurisdiction));
  for (const b of plan.r2) {
    const where = b.jurisdiction ? ` (${b.jurisdiction})` : '';
    if (byJurisdiction.get(b.jurisdiction)!.includes(b.bucket_name)) log(`✓ ${b.bucket_name}${where} exists`);
    else if (opts.apply) {
      log(`+ Creating ${b.bucket_name}${where}`);
      await cf.r2Create(b.bucket_name, b.jurisdiction);
    } else {
      const cmd = `bunx wrangler@4.173.1 r2 bucket create ${b.bucket_name}${flag(b.jurisdiction)}`;
      log(`✗ ${b.bucket_name}${where} does not exist. Would run: ${cmd}`);
      todo.push(`Create the R2 bucket: run this script with --apply (or ${cmd}).`);
    }
  }
  // Server backups keep 35 days (README, "Upkeep, backups and restore"): old snapshots and dumps, and
  // those of deleted rooms and accounts, must go.
  for (const b of plan.r2.filter((x) => x.binding === 'BACKUPS')) {
    const cmd = `bunx wrangler@4.173.1 r2 bucket lifecycle add ${b.bucket_name} ${BACKUP_RULE} --expire-days ${BACKUP_DAYS}${flag(b.jurisdiction)}`;
    const exists = byJurisdiction.get(b.jurisdiction)!.includes(b.bucket_name) || opts.apply;
    const rules = exists ? await cf.r2Rules(b.bucket_name, b.jurisdiction) : null;
    if (rules?.includes(BACKUP_RULE)) log(`✓ ${b.bucket_name} deletes copies after ${BACKUP_DAYS} days`);
    else if (opts.apply && rules !== null) {
      log(`+ Adding the ${BACKUP_DAYS}-day expiry rule to ${b.bucket_name}`);
      await cf.r2AddExpiry(b.bucket_name, b.jurisdiction, BACKUP_RULE, BACKUP_DAYS);
    } else {
      log(
        `✗ ${b.bucket_name} has no ${BACKUP_DAYS}-day expiry rule${rules === null && exists ? " (couldn't read its rules)" : ''}. Would run: ${cmd}`,
      );
      todo.push(`Give the backups bucket its expiry rule: run this script with --apply (or ${cmd}).`);
    }
  }
  if (plan.r2.length) {
    log('\n  Bindings for wrangler.jsonc (already there unless you renamed something):');
    log(
      `    "r2_buckets": ${JSON.stringify(plan.r2.map((b) => ({ binding: b.binding, bucket_name: b.bucket_name, jurisdiction: b.jurisdiction })))},`,
    );
  }

  // Vars
  log('\nSettings (vars)');
  if (!plan.vars.MAIL_FROM) {
    log(`✗ MAIL_FROM is empty: sign-in mail can't be sent.`);
    todo.push(
      `Set MAIL_FROM in env.${env}.vars in wrangler.jsonc, e.g. "Placeholder <signin@mail.example.com>", on a domain verified in Resend.`,
    );
  } else log(`✓ MAIL_FROM is ${plan.vars.MAIL_FROM}`);
  const kid = plan.vars.ENTITLEMENT_KID;
  if (env === 'production' && opts.trustedKeyIds) {
    if (kid && opts.trustedKeyIds.includes(kid)) log(`✓ Release builds trust the signing key id ${kid}`);
    else {
      log(`✗ Release builds don't trust the signing key id ${kid ?? '(ENTITLEMENT_KID unset)'}: Pro and Bands won't unlock.`);
      todo.push(
        `Put the public key from \`bun scripts/entitlement-key.ts\` in TRUSTED_KEYS in apps/desktop/src/account/cert.ts as "${kid ?? 'prod-1'}" (the private key is the ENTITLEMENT_KEY secret).`,
      );
    }
  }

  // Secrets
  log('\nSecrets');
  const have = await cf.secretNames(env);
  if (have === null) {
    log(`✗ The Worker ${plan.worker} doesn't exist yet, so it has no secrets. Set them before the first deploy;`);
    log(`  the first \`secret put\` asks to create the Worker: answer yes.`);
    for (const s of plan.secrets)
      todo.push(`Set ${s}: bunx wrangler@4.173.1 secret put ${s} --env ${env} (README, "Environments and secrets").`);
  } else
    for (const s of plan.secrets) {
      if (have.includes(s)) log(`✓ ${s} is set`);
      else {
        log(`✗ ${s} is not set. Run: bunx wrangler@4.173.1 secret put ${s} --env ${env}`);
        todo.push(`Set ${s}: bunx wrangler@4.173.1 secret put ${s} --env ${env} (README, "Environments and secrets").`);
      }
    }

  // Migrations
  log('\nD1 migrations');
  for (const db of plan.d1) {
    if (!databases.some((d) => d.name === db.database_name)) {
      log(`- ${db.database_name}: checked once the database exists`);
      continue;
    }
    const pending = db.database_id === PLACEHOLDER_ID ? null : await cf.pendingMigrations(db.database_name, env);
    if (pending === null) log(`- ${db.database_name}: couldn't check (paste the id first)`);
    else if (pending.length === 0) log(`✓ ${db.database_name}: all migrations applied`);
    else {
      log(`✗ ${db.database_name}: not applied yet: ${pending.join(', ')}. Run: bun run migrate:${env}`);
      todo.push(`Apply the D1 migrations: bun run migrate:${env}`);
    }
  }

  log('');
  if (todo.length === 0) log(`Ready. Deploy with: bun run deploy:${env}`);
  else {
    log('Still to do:');
    [...new Set(todo)].forEach((t, i) => log(`${i + 1}. ${t}`));
  }
  return { ready: todo.length === 0, todo: [...new Set(todo)] };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const env = args.find((a) => !a.startsWith('-'));
  const unknown = args.filter((a) => a.startsWith('-') && a !== '--apply');
  if (!env || unknown.length) {
    console.error('usage: bun scripts/setup.ts <staging|production> [--apply]');
    process.exit(2);
  }
  try {
    const plan = planFor(parseJsonc(readFileSync(join(ROOT, 'wrangler.jsonc'), 'utf8')), env);
    const cert = readFileSync(join(ROOT, '../desktop/src/account/cert.ts'), 'utf8');
    const trusted = cert.match(/TRUSTED_KEYS[^=]*=\s*\{([^}]*)\}/)?.[1] ?? '';
    const trustedKeyIds = [...trusted.matchAll(/["']?([\w-]+)["']?\s*:/g)].map((m) => m[1]!);
    const report = await setup(plan, realCloudflare, { apply: args.includes('--apply'), trustedKeyIds });
    process.exit(report.ready ? 0 : 1);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(2);
  }
}
