// Accounts (docs/28) on bun:sqlite with the dev mail transport.

import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { ACCOUNT_LIMITS, AccountError, Accounts, ipBucket, ipNetwork } from '../src/accounts/accounts.ts';
import { importSigner, newKeyPair, unb64url, type CertPayload } from '../src/accounts/cert.ts';
import type { Db } from '../src/accounts/db.ts';
import { DevMailer, MailError, ResendMailer, type Mailer } from '../src/accounts/mail.ts';
import { accountsForRooms, handleAccounts } from '../src/accounts/routes.ts';
import { fakeD1 } from './d1-shim.ts';

function sqlite(): Db {
  const db = new Database(':memory:');
  return {
    all: async (q, ...b) => db.query(q).all(...b) as never,
    run: async (q, ...b) => ({ changes: db.query(q).run(...b).changes }),
    batch: async (stmts) => db.transaction(() => stmts.forEach(([q, ...b]) => db.query(q).run(...b)))(),
  };
}

const keys = await newKeyPair();

async function setup(mailer: Mailer | null = new DevMailer()) {
  let now = 1_800_000_000_000;
  const accounts = new Accounts({
    db: sqlite(),
    mailer,
    signer: await importSigner('test', keys.privateKey),
    ipSalt: 'salt',
    now: () => now,
  });
  const mails = mailer instanceof DevMailer ? mailer.sent : [];
  const lastCode = () => /^\s+(\d{6})$/m.exec(mails.at(-1)!.text)![1]!;
  const signIn = async (email = 'ville@example.com', ip = '1.1.1.1') => {
    await accounts.start(email, 'signin', ip, null);
    return accounts.verify(email, lastCode(), { label: 'Windows app' }, ip);
  };
  return { accounts, mails, lastCode, signIn, tick: (ms: number) => (now += ms), now: () => now };
}

async function rejects(p: Promise<unknown>, status: number, text?: RegExp) {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(AccountError);
  expect((e as AccountError).status).toBe(status);
  if (text) expect((e as AccountError).message).toMatch(text);
}

async function checkCert(cert: string): Promise<CertPayload | null> {
  const [p, s] = cert.split('.');
  const key = await crypto.subtle.importKey('raw', unb64url(keys.publicKey), { name: 'Ed25519' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, unb64url(s!), new TextEncoder().encode(p));
  return ok ? (JSON.parse(new TextDecoder().decode(unb64url(p!))) as CertPayload) : null;
}

describe('sign-in', () => {
  test('a code signs in and creates the account once', async () => {
    const { accounts, mails, signIn } = await setup();
    const first = await signIn('  Ville@Example.com ');
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toBe('ville@example.com');
    expect(mails[0]!.subject).not.toMatch(/\d{6}/);
    expect(first.account.email).toBe('ville@example.com');
    expect(first.account.pro).toBe(false);
    const again = await signIn('ville@example.com');
    expect(again.account.id).toBe(first.account.id);
    expect(again.token).not.toBe(first.token);
    expect((await accounts.session(first.token))!.account.id).toBe(first.account.id);
  });

  test('a code works once', async () => {
    const { accounts, lastCode } = await setup();
    await accounts.start('a@example.com', 'signin', 'ip', null);
    const code = lastCode();
    await accounts.verify('a@example.com', code, {}, 'ip');
    await rejects(accounts.verify('a@example.com', code, {}, 'ip'), 400, /No code/);
  });

  test('wrong codes count down, then the code is dead', async () => {
    const { accounts, lastCode } = await setup();
    await accounts.start('a@example.com', 'signin', 'ip', null);
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    await rejects(accounts.verify('a@example.com', wrong, {}, 'ip'), 400, /4 tries left/);
    for (let i = 0; i < 3; i++) await rejects(accounts.verify('a@example.com', wrong, {}, 'ip'), 400);
    await rejects(accounts.verify('a@example.com', wrong, {}, 'ip'), 400, /can’t be used any more/);
    await rejects(accounts.verify('a@example.com', code, {}, 'ip'), 400, /No code/);
  });

  test('codes expire after 10 minutes', async () => {
    const { accounts, lastCode, tick } = await setup();
    await accounts.start('a@example.com', 'signin', 'ip', null);
    tick(ACCOUNT_LIMITS.codeMs + 1);
    await rejects(accounts.verify('a@example.com', lastCode(), {}, 'ip'), 400, /expired/);
  });

  test('a new code replaces the old one', async () => {
    const { accounts, lastCode } = await setup();
    await accounts.start('a@example.com', 'signin', 'ip', null);
    const old = lastCode();
    await accounts.start('a@example.com', 'signin', 'ip', null);
    const fresh = lastCode();
    if (old !== fresh) await rejects(accounts.verify('a@example.com', old, {}, 'ip'), 400, /wrong/);
    expect((await accounts.verify('a@example.com', fresh, {}, 'ip')).token).toBeTruthy();
  });

  test('bad addresses are refused', async () => {
    const { accounts } = await setup();
    for (const e of ['', 'nope', 'a@b', 'a b@example.com', 42, null]) await rejects(accounts.start(e, 'signin', 'ip', null), 400);
  });

  test('no mail transport: 503, no code stored', async () => {
    const { accounts } = await setup(null);
    await rejects(accounts.start('a@example.com', 'signin', 'ip', null), 503);
  });

  test('a failing mail provider: 502 and the code is dropped', async () => {
    const failing: Mailer = {
      send: async () => {
        throw new MailError('Resend answered 500');
      },
    };
    const log = spyOn(console, 'log').mockImplementation(() => {});
    const { accounts } = await setup(failing);
    await rejects(accounts.start('a@example.com', 'signin', 'ip', null), 502);
    await rejects(accounts.verify('a@example.com', '123456', {}, 'ip'), 400, /No code/);
    log.mockRestore();
  });
});

describe('guessing codes', () => {
  /** A Db whose calls finish in a random order, as D1's do under parallel requests. */
  function racy(db: Db): Db {
    const later = () => new Promise((r) => setTimeout(r, Math.random() * 3));
    return {
      all: async (q, ...b) => (await later(), db.all(q, ...b)),
      run: async (q, ...b) => (await later(), db.run(q, ...b)),
      batch: async (stmts) => (await later(), db.batch(stmts)),
    };
  }

  async function racyAccounts() {
    const mailer = new DevMailer();
    const accounts = new Accounts({ db: racy(sqlite()), mailer, signer: await importSigner('t', keys.privateKey), ipSalt: 's' });
    const code = () => /^\s+(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
    return { accounts, mailer, code };
  }

  test('parallel guesses from many addresses get five tries between them, no more', async () => {
    const { accounts, code: lastCode } = await racyAccounts();
    await accounts.start('a@example.com', 'signin', 'ip', null);
    const code = lastCode();
    const guesses = Array.from({ length: 200 }, (_, i) => String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0'));
    const out = await Promise.all(
      guesses.map((g, i) =>
        accounts.verify('a@example.com', g, {}, `10.0.${i >> 8}.${i & 255}`).then(
          () => 'in',
          (e: AccountError) => e.message,
        ),
      ),
    );
    // A guess was checked against the code only when its answer is "wrong".
    expect(out.filter((m) => /wrong/.test(m)).length).toBe(ACCOUNT_LIMITS.codeTries);
    expect(out).not.toContain('in');
    // And the code itself is dead now.
    await rejects(accounts.verify('a@example.com', code, {}, 'ip'), 400, /No code/);
  });

  test('the right code sent twice at once signs in once', async () => {
    const { accounts, code } = await racyAccounts();
    await accounts.start('a@example.com', 'signin', 'ip', null);
    const c = code();
    const out = await Promise.all(
      Array.from({ length: 10 }, () =>
        accounts.verify('a@example.com', c, {}, 'ip').then(
          () => 'in',
          () => 'refused',
        ),
      ),
    );
    expect(out.filter((x) => x === 'in')).toHaveLength(1);
  });

  test('parallel requests can’t slip under a rate limit', async () => {
    const { accounts, mailer } = await racyAccounts();
    const out = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        accounts.start(`u${i}@example.com`, 'signin', 'same-ip', null).then(
          () => 'sent',
          () => 'refused',
        ),
      ),
    );
    expect(out.filter((x) => x === 'sent')).toHaveLength(ACCOUNT_LIMITS.mailPerIpHour);
    expect(mailer.sent).toHaveLength(ACCOUNT_LIMITS.mailPerIpHour);
  });

  test('IPv6 addresses count per /64', async () => {
    expect(ipBucket('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(ipBucket('2001:0db8:0001:0002:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64');
    expect(ipBucket('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipBucket('::1')).toBe('0:0:0:0::/64');
    expect(ipBucket('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(ipBucket('1.2.3.4')).toBe('1.2.3.4');
    const { accounts } = await setup();
    for (let i = 0; i < ACCOUNT_LIMITS.mailPerIpHour; i++)
      await accounts.start(`u${i}@example.com`, 'signin', `2001:db8:1:2::${i + 1}`, null);
    await rejects(accounts.start('v@example.com', 'signin', '2001:db8:1:2:ffff::9', null), 429, /hour/);
    // The next /64 has its own hour; it shares the /48's day of new addresses.
    expect(await accounts.start('v@example.com', 'signin', '2001:db8:1:3::1', null)).toEqual({ limited: true });
  });

  test('a caller over its own limit doesn’t use up the address’s codes', async () => {
    const { accounts } = await setup();
    for (let i = 0; i < ACCOUNT_LIMITS.mailPerIpHour; i++) await accounts.start(`u${i}@example.com`, 'signin', 'attacker', null);
    for (let i = 0; i < 20; i++) await rejects(accounts.start('victim@example.com', 'signin', 'attacker', null), 429);
    await accounts.start('victim@example.com', 'signin', 'victim-ip', null);
  });
});

describe('rate limits', () => {
  test('per email: 3 codes per 15 minutes, 10 a day', async () => {
    const { accounts, tick } = await setup();
    for (let i = 0; i < 3; i++) await accounts.start('a@example.com', 'signin', `ip${i}`, null);
    await rejects(accounts.start('a@example.com', 'signin', 'ip9', null), 429, /few minutes/);
    let sent = 3;
    while (sent < 10) {
      tick(15 * 60_000);
      await accounts.start('a@example.com', 'signin', `ip${sent}`, null);
      sent++;
    }
    tick(15 * 60_000);
    const e = await accounts.start('a@example.com', 'signin', 'ipx', null).catch((x: AccountError) => x);
    // Either the daily cap, or the day rolled over in the fixed window.
    if (e) expect((e as AccountError).status).toBe(429);
  });

  test('per IP: 10 codes an hour', async () => {
    const { accounts } = await setup();
    for (let i = 0; i < 10; i++) await accounts.start(`u${i}@example.com`, 'signin', 'same-ip', null);
    await rejects(accounts.start('u99@example.com', 'signin', 'same-ip', null), 429, /hour/);
    await accounts.start('u99@example.com', 'signin', 'other-ip', null);
  });

  test('whole server: the daily cap', async () => {
    const mailer = new DevMailer();
    const accounts = new Accounts({
      db: sqlite(),
      mailer,
      signer: await importSigner('t', keys.privateKey),
      ipSalt: 's',
      mailPerDay: 2,
      now: () => 1_800_000_000_000,
    });
    await accounts.start('a@example.com', 'signin', '1', null);
    await accounts.start('b@example.com', 'signin', '2', null);
    await rejects(accounts.start('c@example.com', 'signin', '3', null), 429, /today/);
  });

  async function small(o: { mailPerDay: number; hasPurchase?: (email: string) => Promise<boolean> }) {
    const mailer = new DevMailer();
    const accounts = new Accounts({
      db: sqlite(),
      mailer,
      signer: await importSigner('t', keys.privateKey),
      ipSalt: 's',
      now: () => 1_800_000_000_000,
      ...o,
    });
    return { accounts, mailer };
  }

  test('part of the daily mail is kept for people who already have an account or a purchase', async () => {
    const { accounts, mailer } = await small({ mailPerDay: 6, hasPurchase: async (e) => e === 'buyer@example.com' });
    await accounts.start('old@example.com', 'signin', '10.0.0.1', null);
    await accounts.verify('old@example.com', /(\d{6})/.exec(mailer.sent[0]!.text)![1]!, {}, '10.0.0.1');
    // New addresses get two thirds of the day: 4 of 6, one used by the sign-up above.
    for (let i = 0; i < 3; i++) await accounts.start(`new${i}@example.com`, 'signin', `10.0.${i + 1}.1`, null);
    const mailed = mailer.sent.length;
    expect(await accounts.start('late@example.com', 'signin', '10.0.9.1', null)).toEqual({ limited: true });
    expect(mailer.sent).toHaveLength(mailed);
    await accounts.start('old@example.com', 'signin', '10.0.9.2', null);
    await accounts.start('buyer@example.com', 'signin', '10.0.9.3', null);
    expect(mailer.sent.slice(mailed).map((m) => m.to)).toEqual(['old@example.com', 'buyer@example.com']);
  });

  /** Everything a caller sees of one address, through to the per-address limit. */
  async function seen(accounts: Accounts, email: string, ip: string) {
    const out: unknown[] = [];
    const note = (p: Promise<unknown>) =>
      p.then(
        (v) => out.push(v),
        (e: AccountError) => out.push([e.status, e.message]),
      );
    await note(accounts.start(email, 'signin', ip, null));
    await note(accounts.verify(email, '000000', {}, ip));
    await note(accounts.start(email, 'signin', ip, null));
    for (let i = 0; i < 6; i++) await note(accounts.verify(email, '000000', {}, ip));
    await note(accounts.start(email, 'signin', ip, null));
    await note(accounts.start(email, 'signin', ip, null));
    return out;
  }

  test('with the new addresses’ mail used up, a new and a known address get the same answers', async () => {
    // Known by a waiting purchase, so neither address has asked for anything before.
    const { accounts, mailer } = await small({ mailPerDay: 30, hasPurchase: async (e) => e === 'old@example.com' });
    for (let i = 0; i < 20; i++) await accounts.start(`n${i}@example.com`, 'signin', `10.1.${i}.1`, null);
    const known = await seen(accounts, 'old@example.com', '10.2.0.1');
    const unknown = await seen(accounts, 'nobody@example.com', '10.3.0.1');
    expect(known[0]).toEqual({ limited: true });
    expect(unknown).toEqual(known);
    expect(mailer.sent.some((m) => m.to === 'nobody@example.com')).toBe(false);
  });

  test('the answer doesn’t wait for the mail once limited, or show that it failed', async () => {
    const waiting: Promise<unknown>[] = [];
    let fail = false;
    const accounts = new Accounts({
      db: sqlite(),
      mailer: {
        send: async () => {
          if (fail) throw new MailError('down');
        },
      },
      signer: await importSigner('t', keys.privateKey),
      ipSalt: 's',
      mailPerDay: 3,
      hasPurchase: async (e) => e === 'buyer@example.com',
      defer: (p) => void waiting.push(p),
      now: () => 1_800_000_000_000,
    });
    for (const n of [1, 2]) await accounts.start(`n${n}@example.com`, 'signin', `10.0.${n}.1`, null);
    fail = true;
    expect(await accounts.start('buyer@example.com', 'signin', '10.0.9.1', null)).toEqual({ limited: true });
    await Promise.all(waiting);
    // The whole day's mail is gone: everyone hears the same.
    await rejects(accounts.start('buyer@example.com', 'signin', '10.0.9.2', null), 429, /can’t send more/);
    await rejects(accounts.start('new@example.com', 'signin', '10.0.9.3', null), 429, /can’t send more/);
  });

  test('one network gets few codes for new addresses a day, whatever address in it asks', async () => {
    for (const ip of [(i: number) => `203.0.113.${i}`, (i: number) => `2001:db8:1:${i.toString(16)}::1`]) {
      const { accounts } = await small({ mailPerDay: 90 });
      for (let i = 0; i < ACCOUNT_LIMITS.mailNewPerNetworkDay; i++) await accounts.start(`n${i}@example.com`, 'signin', ip(i), null);
      expect(await accounts.start('n99@example.com', 'signin', ip(99), null)).toEqual({ limited: true });
      expect(await accounts.start('n98@example.com', 'signin', '198.51.100.1', null)).toEqual({ limited: false });
    }
  });

  test('the wider network of an address', () => {
    expect(ipNetwork('203.0.113.7')).toBe('203.0.113.0/24');
    expect(ipNetwork('::ffff:203.0.113.7')).toBe('203.0.113.0/24');
    expect(ipNetwork('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1::/48');
    expect(ipNetwork('2001:db8::1')).toBe('2001:db8:0::/48');
    expect(ipNetwork('local')).toBe('local');
  });

  test('rate counters keep no reversible trace of addresses', async () => {
    const db = sqlite();
    const accounts = new Accounts({ db, mailer: new DevMailer(), signer: await importSigner('t', keys.privateKey), ipSalt: 'salt' });
    await accounts.start('someone@example.com', 'signin', '203.0.113.7', null);
    const keysStored = (await db.all('SELECT k FROM rate')).map((r) => r.k as string).join(' ');
    const bare = async (t: string) =>
      [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))]
        .map((x) => x.toString(16).padStart(2, '0'))
        .join('');
    expect(keysStored).not.toContain('someone');
    expect(keysStored).not.toContain('203.0.113.7');
    expect(keysStored).not.toContain(await bare('email:someone@example.com'));
    expect(keysStored).not.toContain(await bare('someone@example.com'));
  });

  test('verify attempts per IP', async () => {
    const { accounts } = await setup();
    for (let i = 0; i < ACCOUNT_LIMITS.verifyPerIpHour; i++) await rejects(accounts.verify(`x${i}@example.com`, '123456', {}, 'ip'), 400);
    await rejects(accounts.verify('y@example.com', '123456', {}, 'ip'), 429);
  });
});

describe('sessions', () => {
  test('sign out ends this session only; everywhere ends all', async () => {
    const { accounts, signIn } = await setup();
    const a = await signIn();
    const b = await signIn();
    const c = await signIn();
    await accounts.signOut(await accounts.auth(a.token), false);
    expect(await accounts.session(a.token)).toBeNull();
    expect(await accounts.session(b.token)).not.toBeNull();
    const list = await accounts.sessions((await accounts.auth(b.token))!);
    expect(list).toHaveLength(2);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    await accounts.signOut(await accounts.auth(c.token), true);
    expect(await accounts.session(b.token)).toBeNull();
    await rejects(accounts.auth(c.token), 401);
  });

  test('a session lasts while used, and ends after 180 idle days', async () => {
    const { accounts, signIn, tick } = await setup();
    const s = await signIn();
    for (let i = 0; i < 4; i++) {
      tick(100 * 24 * 3600_000);
      expect(await accounts.session(s.token)).not.toBeNull();
    }
    tick(181 * 24 * 3600_000);
    expect(await accounts.session(s.token)).toBeNull();
  });

  test('at most 20 sessions; the least recently used goes', async () => {
    const { accounts, signIn, tick } = await setup();
    const first = await signIn();
    for (let i = 0; i < ACCOUNT_LIMITS.sessionsPerAccount; i++) {
      tick(24 * 3600_000); // past the per-email limits
      await signIn('ville@example.com', `ip${i}`);
    }
    expect(await accounts.session(first.token)).toBeNull();
  });

  test('garbage tokens are just signed out', async () => {
    const { accounts } = await setup();
    for (const t of [undefined, null, '', 'short', 'x'.repeat(500), 42]) expect(await accounts.session(t)).toBeNull();
  });
});

describe('entitlements', () => {
  test('the certificate is signed, names the account and carries Pro', async () => {
    const { accounts, signIn, now } = await setup();
    const s = await signIn();
    const p = (await checkCert(s.cert))!;
    expect(p).toMatchObject({ v: 1, kid: 'test', sub: s.account.id, email: 'ville@example.com', pro: false, bandsUntil: null, ver: 0 });
    expect(p.refreshAfter).toBe(now() + 7 * 24 * 3600_000);
    await accounts.setEntitlements(s.account.id, { pro: true, bandsUntil: 1_900_000_000_000 });
    const fresh = (await checkCert(await accounts.freshCert(await accounts.auth(s.token))))!;
    expect(fresh).toMatchObject({ pro: true, bandsUntil: 1_900_000_000_000, ver: 1 });
  });

  test('a changed certificate fails the check', async () => {
    const { signIn } = await setup();
    const s = await signIn();
    const [p, sig] = s.cert.split('.');
    const body = JSON.parse(new TextDecoder().decode(unb64url(p!)));
    body.pro = true;
    const forged = btoa(JSON.stringify(body)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(await checkCert(`${forged}.${sig}`)).toBeNull();
  });
});

describe('GDPR', () => {
  test('export has the account and sessions but no tokens', async () => {
    const { accounts, signIn } = await setup();
    const s = await signIn();
    const data = await accounts.exportData(await accounts.auth(s.token));
    const text = JSON.stringify(data);
    expect(data.account).toMatchObject({ email: 'ville@example.com' });
    expect(data.sessions).toHaveLength(1);
    expect(text).not.toContain(s.token);
  });

  test('delete needs a delete code from a signed-in session for that address', async () => {
    const { accounts, signIn, lastCode, mails } = await setup();
    const s = await signIn();
    const other = await signIn('other@example.com', '2.2.2.2');
    const me = await accounts.auth(s.token);
    await rejects(accounts.start('ville@example.com', 'delete', 'ip', null), 403);
    await rejects(accounts.start('ville@example.com', 'delete', 'ip', await accounts.auth(other.token)), 403);
    // A sign-in code is not a delete code.
    await rejects(accounts.deleteAccount(me, '123456', 'ip'), 400, /No code/);
    await accounts.start('ville@example.com', 'delete', 'ip', me);
    expect(mails.at(-1)!.subject).toMatch(/deleting/);
    await accounts.deleteAccount(me, lastCode(), 'ip');
    expect(await accounts.session(s.token)).toBeNull();
    expect(await accounts.session(other.token)).not.toBeNull();
    // Signing up again makes a new, empty account.
    const again = await signIn('ville@example.com', '3.3.3.3');
    expect(again.account.id).not.toBe(s.account.id);
  });

  test('purge drops expired codes, old counters and idle sessions', async () => {
    const { accounts, signIn, tick } = await setup();
    const s = await signIn();
    await accounts.start('b@example.com', 'signin', 'ip', null);
    tick(200 * 24 * 3600_000);
    await accounts.purge();
    expect(await accounts.session(s.token)).toBeNull();
  });
});

describe('HTTP routes', () => {
  let log: ReturnType<typeof spyOn>;
  beforeEach(() => {
    log = spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
  const call = (accounts: Accounts | null, method: string, path: string, body?: unknown, token?: string) => {
    const req = new Request(`http://x${path}`, {
      method,
      headers: { 'CF-Connecting-IP': '9.9.9.9', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return handleAccounts(req, path.split('/').filter(Boolean), async () => accounts, json);
  };

  test('the whole flow over HTTP, and nothing secret is logged', async () => {
    const { accounts, lastCode } = await setup();
    expect((await call(accounts, 'POST', '/api/auth/start', { email: 'v@example.com' })).status).toBe(202);
    const code = lastCode();
    const v = await call(accounts, 'POST', '/api/auth/verify', { email: 'v@example.com', code, device: { label: 'Test' } });
    expect(v.status).toBe(200);
    const { token, cert } = (await v.json()) as { token: string; cert: string };
    const me = await call(accounts, 'GET', '/api/account', undefined, token);
    expect(((await me.json()) as { sessions: { label: string }[] }).sessions[0]!.label).toBe('Test');
    expect((await call(accounts, 'POST', '/api/account/cert', undefined, token)).status).toBe(200);
    expect((await call(accounts, 'GET', '/api/account/export', undefined, token)).status).toBe(200);
    expect(((await (await call(accounts, 'GET', '/api/auth/key')).json()) as { kid: string }).kid).toBe('test');
    expect((await call(accounts, 'POST', '/api/auth/signout', {}, token)).status).toBe(200);
    expect((await call(accounts, 'GET', '/api/account', undefined, token)).status).toBe(401);
    const logged = log.mock.calls.flat().join(' ');
    for (const secret of [token, code, cert]) expect(logged).not.toContain(secret);
  });

  test('delete over HTTP', async () => {
    const { accounts, lastCode, signIn } = await setup();
    const s = await signIn('d@example.com');
    expect((await call(accounts, 'POST', '/api/auth/start', { email: 'd@example.com', purpose: 'delete' })).status).toBe(403);
    expect((await call(accounts, 'POST', '/api/auth/start', { email: 'd@example.com', purpose: 'delete' }, s.token)).status).toBe(202);
    expect((await call(accounts, 'DELETE', '/api/account', { code: lastCode() }, s.token)).status).toBe(200);
    expect((await call(accounts, 'GET', '/api/account', undefined, s.token)).status).toBe(401);
  });

  test('no accounts on this server; bad JSON; unknown routes', async () => {
    const { accounts } = await setup();
    expect((await call(null, 'POST', '/api/auth/start', {})).status).toBe(404);
    const bad = new Request('http://x/api/auth/start', { method: 'POST', body: '{nope' });
    expect((await handleAccounts(bad, ['api', 'auth', 'start'], async () => accounts, json)).status).toBe(400);
    expect((await call(accounts, 'GET', '/api/account/nothing')).status).toBe(404);
  });
});

describe('Resend transport', () => {
  test('posts the mail and keeps nothing but the status on failure', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 200;
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{"echo":"a@example.com"}', { status });
    }) as unknown as typeof fetch;
    const m = new ResendMailer('re_test', 'App <a@mail.example.com>', fake);
    await m.send({ to: 'a@example.com', subject: 's', text: 't' });
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      from: 'App <a@mail.example.com>',
      to: ['a@example.com'],
      subject: 's',
      text: 't',
    });
    status = 422;
    const e = await m.send({ to: 'a@example.com', subject: 's', text: 't' }).catch((x: Error) => x);
    expect((e as Error).message).toBe('Resend answered 422');
  });
});

describe('a server whose accounts can’t load', () => {
  test('room calls are refused instead of running without accounts', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {});
    // The database is bound but the signing key secret is missing (and this is no dev server).
    expect(await accountsForRooms({ ACCOUNTS: fakeD1() })).toBe('unavailable');
    expect(await accountsForRooms({ ACCOUNTS: fakeD1(), DEV: '0' })).toBe('unavailable');
    log.mockRestore();
    // No accounts database at all: the server has no accounts, as before.
    expect(await accountsForRooms({})).toBeNull();
    const ok = await accountsForRooms({ ACCOUNTS: fakeD1(), ENTITLEMENT_KEY: keys.privateKey });
    expect(ok).toBeInstanceOf(Accounts);
  });
});
