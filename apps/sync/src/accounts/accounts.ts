// Accounts (docs/28): sign-in by an emailed 6-digit code, long-lived sessions, signed entitlement
// certificates, export and delete. Pure logic over the async `Db` seam, so tests run it on
// bun:sqlite. Tokens and codes are stored only as SHA-256 hashes and never logged.

import { CERT_REFRESH_MS, signCert, type Signer } from './cert.ts';
import { SCHEMA, type Db, type DbRow, type Stmt } from './db.ts';
import { codeMail, MailError, type Mailer } from './mail.ts';
import { PRODUCT_NAME } from '../../../../product-name.ts';

export class AccountError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Purpose = 'signin' | 'delete';

export const ACCOUNT_LIMITS = {
  codeMs: 10 * 60_000,
  codeTries: 5,
  /** A session not used for this long is gone. No absolute limit. */
  sessionIdleMs: 180 * 24 * 3600_000,
  /** `last_used` is written at most this often. */
  touchMs: 24 * 3600_000,
  sessionsPerAccount: 20,
  mailPerEmail15m: 3,
  mailPerEmailDay: 10,
  mailPerIpHour: 10,
  verifyPerIpHour: 30,
  /** Default whole-server cap; Resend's free plan stops at 100 a day. */
  mailPerDay: 90,
  /** The part of the daily cap (1 in this many) kept for addresses that have an account or a purchase. */
  mailReserveShare: 3,
  /** Codes a day for new addresses asked from one network (IPv4 /24, IPv6 /48). */
  mailNewPerNetworkDay: 10,
  /** Codes a day asked from one network, whoever they are for. */
  mailPerNetworkDay: 30,
} as const;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export interface AccountInfo {
  id: string;
  email: string;
  created: number;
  pro: boolean;
  bandsUntil: number | null;
}

export interface SessionInfo {
  id: string;
  label: string;
  created: number;
  lastUsed: number;
  current: boolean;
}

export interface Me {
  account: AccountInfo;
  /** Hash of the caller's session token. */
  session: string;
}

export async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function randomToken(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function randomId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => B32[x & 31]).join('');
}

/** Six digits, uniform. */
function randomCode(): string {
  const b = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(b);
    if (b[0]! < 4_294_000_000) return String(b[0]! % 1_000_000).padStart(6, '0');
  }
}

/** The part of an address rate limits count by: IPv4 as is, IPv6 by its /64 prefix. */
export function ipBucket(ip: string): string {
  if (!ip.includes(':')) return ip;
  // IPv4-mapped (::ffff:1.2.3.4): the IPv4 address.
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1);
  const [head, tail] = ip.toLowerCase().split('::') as [string, string | undefined];
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups
    .slice(0, 4)
    .map((g) => (parseInt(g, 16) || 0).toString(16))
    .join(':')}::/64`;
}

/** The wider network around an address, for the daily mail limits: IPv4 /24, IPv6 /48. */
export function ipNetwork(ip: string): string {
  const b = ipBucket(ip);
  if (b.endsWith('::/64')) return `${b.slice(0, -5).split(':').slice(0, 3).join(':')}::/48`;
  return /^\d+\.\d+\.\d+\.\d+$/.test(b) ? `${b.slice(0, b.lastIndexOf('.'))}.0/24` : b;
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,63}$/;

export function normalEmail(v: unknown): string {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (e.length > 254 || !EMAIL.test(e)) throw new AccountError(400, 'That doesn’t look like an email address.');
  return e;
}

function label(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  return s || 'Unknown device';
}

const toInfo = (r: DbRow): AccountInfo => ({
  id: r.id as string,
  email: r.email as string,
  created: r.created as number,
  pro: r.pro === 1,
  bandsUntil: (r.bands_until as number | null) ?? null,
});

export interface AccountsOptions {
  db: Db;
  mailer: Mailer | null;
  signer: Signer;
  /** Salt for hashing IP and email addresses in the rate counters. */
  ipSalt: string;
  appName?: string;
  mailPerDay?: number;
  now?: () => number;
  /** Whether an address without an account has bought something: it may use the reserved mail. */
  hasPurchase?: (email: string) => Promise<boolean>;
  /** Finish work after the answer has gone (a Worker's `waitUntil`). */
  defer?: (work: Promise<unknown>) => void;
  /** Before the account row goes: take its address off what billing keeps. */
  forgetPurchases?: (accountId: string) => Promise<void>;
  /** After a sign-in, before the certificate is made (billing claims purchases made with the email). */
  onSignIn?: (accountId: string, email: string) => Promise<void>;
  /** More data for the GDPR export (cloud backup). */
  exportExtra?: (accountId: string) => Promise<Record<string, unknown>>;
  /** What billing keeps beside the purchases, for the GDPR export. */
  exportBilling?: (accountId: string) => Promise<Record<string, unknown>>;
  /** Before the account row goes: delete what else is kept for it (cloud backup). */
  beforeDelete?: (accountId: string) => Promise<void>;
}

export class Accounts {
  private readonly db: Db;
  private readonly now: () => number;
  private ready: Promise<void> | null = null;

  constructor(private readonly o: AccountsOptions) {
    this.db = o.db;
    this.now = o.now ?? (() => Date.now());
  }

  private schema(): Promise<void> {
    this.ready ??= this.db.batch(SCHEMA.map((q): Stmt => [q])).catch((e) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }

  // ── Rate counters ────────────────────────────────────────────────────────────────────────

  private win(windowMs: number): number {
    return Math.floor(this.now() / windowMs) * windowMs;
  }

  /** Count one against a counter and return its new value, in one statement (no read-then-write race). */
  private async hit(k: string, windowMs: number): Promise<number> {
    const r = await this.db.all(
      'INSERT INTO rate (k, win, n) VALUES (?, ?, 1) ON CONFLICT (k, win) DO UPDATE SET n = n + 1 RETURNING n',
      k,
      this.win(windowMs),
    );
    return Number(r[0]?.n ?? 0);
  }

  /** Whether a counter has reached `max` in its current window (without counting). */
  async atLimit(k: string, windowMs: number, max: number): Promise<boolean> {
    const r = await this.db.all('SELECT n FROM rate WHERE k = ? AND win = ?', k, this.win(windowMs));
    return ((r[0]?.n as number | undefined) ?? 0) >= max;
  }

  /** Count one against a counter without checking it (e.g. a failed attempt). */
  async bump(k: string, windowMs: number): Promise<void> {
    await this.hit(k, windowMs);
  }

  /** Seconds until the current window of this length ends, when its counters start again. */
  retryAfter(windowMs: number): number {
    return Math.max(1, Math.ceil((this.win(windowMs) + windowMs - this.now()) / 1000));
  }

  /**
   * Count against each limit in order and throw 429 at the first one over. Counting comes first
   * and is atomic, so parallel requests can't all slip under a limit; a refused request counts
   * too, and stops before the later limits.
   */
  async limit(checks: [k: string, windowMs: number, max: number, message: string][]): Promise<void> {
    for (const [k, w, max, message] of checks) if ((await this.hit(k, w)) > max) throw new AccountError(429, message);
  }

  /**
   * As `limit` for one counter, for callers who are only checked later: the count is given back
   * when it is refused, and by the returned function when the caller turns out to be nobody.
   */
  async hold(k: string, windowMs: number, max: number, message: string): Promise<() => Promise<void>> {
    const win = this.win(windowMs);
    const giveBack = async () => {
      await this.db.run('UPDATE rate SET n = n - 1 WHERE k = ? AND win = ? AND n > 0', k, win);
    };
    if ((await this.hit(k, windowMs)) <= max) return giveBack;
    await giveBack();
    throw new AccountError(429, message);
  }

  /** IPv6 addresses count per /64 (one subscriber's usual block), IPv4 per address. */
  ipKey(ip: string): Promise<string> {
    return sha256(`${this.o.ipSalt}:${ipBucket(ip)}`);
  }

  // ── Sign-in ──────────────────────────────────────────────────────────────────────────────

  /**
   * Mail a code. Answers the same whether or not an account exists, also once the mail for new
   * addresses is used up (`limited`): then only known addresses are mailed, and nothing else the
   * caller can see differs.
   */
  async start(emailIn: unknown, purposeIn: unknown, ip: string, me: Me | null): Promise<{ limited: boolean }> {
    await this.schema();
    const email = normalEmail(emailIn);
    const purpose: Purpose = purposeIn === 'delete' ? 'delete' : 'signin';
    if (purpose === 'delete' && me?.account.email !== email) throw new AccountError(403, 'Sign in to delete this account.');
    if (!this.o.mailer) throw new AccountError(503, 'This server can’t send sign-in mail.');
    // Salted, like IP keys: a bare SHA-256 of an address is easy to reverse by guessing addresses.
    const e = await sha256(`${this.o.ipSalt}:email:${email}`);
    const i = await this.ipKey(ip);
    const net = await sha256(`${this.o.ipSalt}:net:${ipNetwork(ip)}`);
    const all = this.o.mailPerDay ?? ACCOUNT_LIMITS.mailPerDay;
    const known =
      (await this.db.all('SELECT 1 FROM accounts WHERE email = ?', email)).length > 0 || ((await this.o.hasPurchase?.(email)) ?? false);
    const full = 'The server can’t send more codes today. Try again tomorrow.';
    const network = 'Too many codes asked for from this network today. Try again tomorrow.';
    // New addresses can't use the whole day's mail: part of it is left for people already here.
    const newNet = `mailnewnet:${net}`;
    const newNetMax = ACCOUNT_LIMITS.mailNewPerNetworkDay;
    const newMax = all - Math.floor(all / ACCOUNT_LIMITS.mailReserveShare);
    await this.limit([
      // The caller's own limit first, so a refused caller doesn't use up the address's codes.
      [`mailip:${i}`, HOUR, ACCOUNT_LIMITS.mailPerIpHour, 'Too many codes asked for. Try again in an hour.'],
      [`mail15:${e}`, 15 * MIN, ACCOUNT_LIMITS.mailPerEmail15m, 'Too many codes asked for. Try again in a few minutes.'],
      [`mailday:${e}`, DAY, ACCOUNT_LIMITS.mailPerEmailDay, 'Too many codes asked for today. Try again tomorrow.'],
      [`mailnet:${net}`, DAY, ACCOUNT_LIMITS.mailPerNetworkDay, network],
    ]);
    // A new address takes one of the new ones' places; a known one only looks whether one is left.
    // Both come to the same answer, so the answer says nothing about the address.
    const spent =
      purpose === 'signin' &&
      (known
        ? (await this.atLimit(newNet, DAY, newNetMax)) || (await this.atLimit('mailnew', DAY, newMax))
        : (await this.hit(newNet, DAY)) > newNetMax || (await this.hit('mailnew', DAY)) > newMax);
    const send = known || !spent;
    // What isn't mailed doesn't use the day's mail, but hears the same when that is used up.
    if (send) await this.limit([['mailall', DAY, all, full]]);
    else if (await this.atLimit('mailall', DAY, all)) throw new AccountError(429, full);
    const code = randomCode();
    await this.db.run(
      'INSERT INTO codes (email, hash, purpose, expires, tries) VALUES (?, ?, ?, ?, 0) ON CONFLICT (email) DO UPDATE SET hash = excluded.hash, purpose = excluded.purpose, expires = excluded.expires, tries = 0',
      email,
      // An address that isn't mailed gets a code no one can type, so later steps answer as for any other.
      await sha256(send ? `${email}:${code}` : randomToken()),
      purpose,
      this.now() + ACCOUNT_LIMITS.codeMs,
    );
    const mail = async () => {
      if (send) await this.o.mailer!.send(codeMail(this.o.appName ?? PRODUCT_NAME, email, code, purpose));
    };
    const failed = (err: unknown) => console.log(err instanceof MailError ? `account mail failed: ${err.message}` : 'account mail failed');
    if (spent) {
      // Answered before the mail goes, and the same if it fails: waiting would tell the two apart.
      (this.o.defer ?? ((work) => void work))(mail().catch(failed));
      return { limited: true };
    }
    try {
      await mail();
    } catch (err) {
      await this.db.run('DELETE FROM codes WHERE email = ?', email);
      failed(err);
      throw new AccountError(502, 'Couldn’t send the mail. Try again later.');
    }
    return { limited: false };
  }

  /** Check a code and use it up. Throws with tries left on a wrong code. */
  private async useCode(email: string, codeIn: unknown, purpose: Purpose, ip: string): Promise<void> {
    await this.limit([[`verifyip:${await this.ipKey(ip)}`, HOUR, ACCOUNT_LIMITS.verifyPerIpHour, 'Too many tries. Try again in an hour.']]);
    const code = typeof codeIn === 'string' ? codeIn.replace(/\s+/g, '') : '';
    // Spend a try before comparing, in one statement: parallel guesses can't share a try.
    const row = (
      await this.db.all(
        'UPDATE codes SET tries = tries + 1 WHERE email = ? AND purpose = ? AND expires >= ? AND tries < ? RETURNING hash, tries',
        email,
        purpose,
        this.now(),
        ACCOUNT_LIMITS.codeTries,
      )
    )[0];
    if (!row) {
      const r = (await this.db.all('SELECT purpose, expires FROM codes WHERE email = ?', email))[0];
      if (!r || r.purpose !== purpose) throw new AccountError(400, 'No code is waiting for this address. Send a new one.');
      await this.db.run('DELETE FROM codes WHERE email = ?', email);
      if ((r.expires as number) < this.now()) throw new AccountError(400, 'That code has expired. Send a new one.');
      throw new AccountError(400, 'That code can’t be used any more. Send a new one.');
    }
    if (/^\d{6}$/.test(code) && sameText(await sha256(`${email}:${code}`), row.hash as string)) {
      // Only one request uses a code, even when the right one arrives twice at once.
      const used = await this.db.run('DELETE FROM codes WHERE email = ? AND hash = ?', email, row.hash as string);
      if (used.changes !== 1) throw new AccountError(400, 'No code is waiting for this address. Send a new one.');
      return;
    }
    const left = ACCOUNT_LIMITS.codeTries - (row.tries as number);
    if (left <= 0) {
      await this.db.run('DELETE FROM codes WHERE email = ? AND hash = ?', email, row.hash as string);
      throw new AccountError(400, 'That code is wrong, and it can’t be used any more. Send a new one.');
    }
    throw new AccountError(400, `That code is wrong. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
  }

  /** Sign in (or up) with a code: a new session and a certificate. */
  async verify(
    emailIn: unknown,
    code: unknown,
    device: unknown,
    ip: string,
  ): Promise<{ token: string; account: AccountInfo; cert: string }> {
    await this.schema();
    const email = normalEmail(emailIn);
    await this.useCode(email, code, 'signin', ip);
    const now = this.now();
    await this.db.run('INSERT INTO accounts (id, email, created) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING', randomId(), email, now);
    let row = (await this.db.all('SELECT * FROM accounts WHERE email = ?', email))[0]!;
    if (this.o.onSignIn) {
      await this.o.onSignIn(row.id as string, email);
      row = (await this.db.all('SELECT * FROM accounts WHERE id = ?', row.id as string))[0]!;
    }
    const token = randomToken();
    const dev = (device ?? {}) as Record<string, unknown>;
    await this.db.run(
      'INSERT INTO sessions (hash, account, label, created, last_used) VALUES (?, ?, ?, ?, ?)',
      await sha256(token),
      row.id as string,
      label(dev.label),
      now,
      now,
    );
    // Keep the newest sessions only.
    await this.db.run(
      'DELETE FROM sessions WHERE account = ? AND hash NOT IN (SELECT hash FROM sessions WHERE account = ? ORDER BY last_used DESC, created DESC LIMIT ?)',
      row.id as string,
      row.id as string,
      ACCOUNT_LIMITS.sessionsPerAccount,
    );
    return { token, account: toInfo(row), cert: await this.cert(row) };
  }

  // ── Sessions ─────────────────────────────────────────────────────────────────────────────

  /** The account behind a bearer token, or null. */
  async session(token: unknown): Promise<Me | null> {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
    await this.schema();
    const h = await sha256(token);
    const now = this.now();
    const r = (
      await this.db.all('SELECT a.*, s.last_used AS s_used FROM sessions s JOIN accounts a ON a.id = s.account WHERE s.hash = ?', h)
    )[0];
    if (!r) return null;
    if ((r.s_used as number) + ACCOUNT_LIMITS.sessionIdleMs < now) {
      await this.db.run('DELETE FROM sessions WHERE hash = ?', h);
      return null;
    }
    if ((r.s_used as number) + ACCOUNT_LIMITS.touchMs < now) await this.db.run('UPDATE sessions SET last_used = ? WHERE hash = ?', now, h);
    return { account: toInfo(r), session: h };
  }

  async auth(token: unknown): Promise<Me> {
    const me = await this.session(token);
    if (!me) throw new AccountError(401, 'Signed out. Sign in again.');
    return me;
  }

  async signOut(me: Me, all: boolean): Promise<void> {
    if (all) await this.db.run('DELETE FROM sessions WHERE account = ?', me.account.id);
    else await this.db.run('DELETE FROM sessions WHERE hash = ?', me.session);
  }

  async sessions(me: Me): Promise<SessionInfo[]> {
    const rows = await this.db.all(
      'SELECT hash, label, created, last_used FROM sessions WHERE account = ? ORDER BY last_used DESC',
      me.account.id,
    );
    return rows.map((r) => ({
      id: (r.hash as string).slice(0, 12),
      label: r.label as string,
      created: r.created as number,
      lastUsed: r.last_used as number,
      current: r.hash === me.session,
    }));
  }

  // ── Entitlements ─────────────────────────────────────────────────────────────────────────

  /** The public half of the signing key, for apps to check certificates. */
  publicKey(): { kid: string; publicKey: string } {
    return { kid: this.o.signer.kid, publicKey: this.o.signer.publicKey };
  }

  private async cert(r: DbRow): Promise<string> {
    const iat = this.now();
    return signCert(this.o.signer, {
      v: 1,
      kid: this.o.signer.kid,
      sub: r.id as string,
      email: r.email as string,
      pro: r.pro === 1,
      bandsUntil: (r.bands_until as number | null) ?? null,
      ver: r.ent_version as number,
      iat,
      refreshAfter: iat + CERT_REFRESH_MS,
    });
  }

  async freshCert(me: Me): Promise<string> {
    const r = (await this.db.all('SELECT * FROM accounts WHERE id = ?', me.account.id))[0];
    if (!r) throw new AccountError(401, 'Signed out. Sign in again.');
    return this.cert(r);
  }

  /** Set what an account owns (E3's webhook, or Ville by hand). */
  async setEntitlements(accountId: string, ent: { pro: boolean; bandsUntil: number | null }): Promise<void> {
    await this.schema();
    await this.db.run(
      'UPDATE accounts SET pro = ?, bands_until = ?, ent_version = ent_version + 1 WHERE id = ?',
      ent.pro ? 1 : 0,
      ent.bandsUntil,
      accountId,
    );
  }

  // ── GDPR ─────────────────────────────────────────────────────────────────────────────────

  async exportData(me: Me): Promise<Record<string, unknown>> {
    const purchases = await this.db.all('SELECT id, product, status, period_end, updated FROM purchases WHERE account = ?', me.account.id);
    const code = (await this.db.all('SELECT purpose, expires FROM codes WHERE email = ?', me.account.email))[0];
    return {
      exported: new Date(this.now()).toISOString(),
      account: me.account,
      sessions: (await this.sessions(me)).map(({ label, created, lastUsed }) => ({ label, created, lastUsed })),
      purchases: purchases.map((p) => ({ id: p.id, product: p.product, status: p.status, periodEnd: p.period_end, updated: p.updated })),
      // The code itself is stored only as a hash.
      ...(code ? { pendingCode: { purpose: code.purpose, expires: code.expires } } : {}),
      ...(await this.o.exportBilling?.(me.account.id)),
      ...(await this.o.exportExtra?.(me.account.id)),
    };
  }

  /** Delete the account after checking a fresh delete code. */
  async deleteAccount(me: Me, code: unknown, ip: string, before?: () => Promise<void>): Promise<void> {
    await this.useCode(me.account.email, code, 'delete', ip);
    await this.removeAccount(me, before);
  }

  /** The account for an address, as if signed in (support tools only; no session). */
  async byEmail(emailIn: unknown): Promise<Me | null> {
    await this.schema();
    const r = (await this.db.all('SELECT * FROM accounts WHERE email = ?', normalEmail(emailIn)))[0];
    return r ? { account: toInfo(r), session: '' } : null;
  }

  /** Whether the account is (still) there. */
  async exists(accountId: string): Promise<boolean> {
    return (await this.db.all('SELECT 1 FROM accounts WHERE id = ?', accountId)).length > 0;
  }

  /** Delete an account and everything kept for it (after a delete code, or by support). */
  async removeAccount(me: Me, before?: () => Promise<void>): Promise<void> {
    // Rooms first (docs/29 §6): ownership passes on, or the room goes, while the account still exists.
    await before?.();
    const id = me.account.id;
    await this.o.beforeDelete?.(id);
    await this.o.forgetPurchases?.(id);
    await this.db.batch([
      ['UPDATE purchases SET account = NULL WHERE account = ?', id],
      ['DELETE FROM sessions WHERE account = ?', id],
      ['DELETE FROM codes WHERE email = ?', me.account.email],
      // The counters that carry the account id. Those keyed by a hash of the address stay their two days.
      ['DELETE FROM rate WHERE k IN (?, ?, ?, ?, ?)', `join:${id}`, `device:${id}`, `rooms:${id}`, `uploadh:${id}`, `uploadd:${id}`],
      ['DELETE FROM accounts WHERE id = ?', id],
    ]);
    // Once more: a room joined or shared while the account was going is left too. The account is gone
    // by now, so a failure here can't be answered with "try again".
    await before?.().catch(() => console.log('account delete: a room joined meanwhile was not left'));
  }

  /** Daily clean-up: dead codes, old counters, idle sessions. */
  async purge(): Promise<void> {
    await this.schema();
    const now = this.now();
    await this.db.batch([
      ['DELETE FROM codes WHERE expires < ?', now],
      ['DELETE FROM rate WHERE win < ?', now - 2 * DAY],
      ['DELETE FROM sessions WHERE last_used < ?', now - ACCOUNT_LIMITS.sessionIdleMs],
    ]);
  }
}
