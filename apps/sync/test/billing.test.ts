// Polar webhooks → entitlements (E3), with fixture payloads written from Polar's API reference.

import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Accounts } from '../src/accounts/accounts.ts';
import { importSigner, newKeyPair } from '../src/accounts/cert.ts';
import { d1, type D1Like } from '../src/accounts/db.ts';
import { DevMailer } from '../src/accounts/mail.ts';
import { ROOM_LIMITS, RoomIndex } from '../src/accounts/rooms.ts';
import { Billing } from '../src/billing/billing.ts';
import { handleBilling } from '../src/billing/routes.ts';
import { signWebhook, verifyWebhook } from '../src/billing/webhook.ts';
import { fakeD1 } from './d1-shim.ts';

const SECRET = 'whsec_' + btoa('test-secret-not-a-real-one-32byt');
const LEGACY_SECRET = 'whsec_legacyformatsecret0123456789';
const PRO = '3f1c2b7e-8a44-4f0e-9d61-2b5f7c0a9e11';
const ORDER = '9b4e2f1a-3c5d-4e7f-8a9b-0c1d2e3f4a5b';
const SUB = '5e7a9c1b-2d4f-4a6c-8e0b-1c3d5e7f9a2b';
const at = (iso: string) => Date.parse(iso);

function fixture(name: string, account: string | null): string {
  const text = readFileSync(new URL(`./fixtures/polar/${name}.json`, import.meta.url), 'utf8');
  return text.replace(/"__ACCOUNT__"/g, account === null ? 'null' : JSON.stringify(account));
}

const keys = await newKeyPair();

async function setup() {
  let now = at('2027-01-10T10:00:10Z');
  const ACCOUNTS = fakeD1();
  const db = d1(ACCOUNTS);
  const mailer = new DevMailer();
  const accounts = new Accounts({
    db,
    mailer,
    signer: await importSigner('t', keys.privateKey),
    ipSalt: 's',
    now: () => now,
    onSignIn: async (id, email) => void (await new Billing(db, () => now).claim(id, email)),
  });
  const env = { ACCOUNTS, POLAR_WEBHOOK_SECRET: SECRET, POLAR_PRODUCTS: `${PRO}=pro` };
  let n = 0;
  const deliver = async (body: string, o: { id?: string; secret?: string; ts?: number; sig?: string; env?: typeof env } = {}) => {
    const id = o.id ?? `msg_${++n}`;
    const ts = o.ts ?? Math.floor(now / 1000);
    const sig = o.sig ?? (await signWebhook(o.secret ?? SECRET, id, ts, body));
    const req = new Request('https://sync.example/api/billing/polar', {
      method: 'POST',
      headers: { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': sig, 'Content-Type': 'application/json' },
      body,
    });
    const res = await handleBilling(req, ['api', 'billing', 'polar'], o.env ?? env, now);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const signIn = async (email = 'ville@example.com') => {
    await accounts.start(email, 'signin', 'ip', null);
    const code = /^\s+(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
    return accounts.verify(email, code, { label: 't' }, 'ip');
  };
  const ent = async (id: string) =>
    (await db.all('SELECT pro, bands_until, ent_version FROM accounts WHERE id = ?', id))[0] as {
      pro: number;
      bands_until: number | null;
      ent_version: number;
    };
  return { env, db, accounts, deliver, signIn, ent, set: (t: number) => (now = t), now: () => now };
}

type S = Awaited<ReturnType<typeof setup>>;
let s: S;
beforeEach(async () => {
  s = await setup();
});

describe('signature', () => {
  test('a Standard Webhooks secret and a pre-2026-09 secret both verify', async () => {
    const h = (id: string, ts: number, sig: string) =>
      new Headers({ 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': sig });
    for (const secret of [SECRET, LEGACY_SECRET]) {
      const sig = await signWebhook(secret, 'msg_1', 1_800_000_000, '{"a":1}');
      expect(await verifyWebhook(secret, h('msg_1', 1_800_000_000, sig), '{"a":1}', 1_800_000_000_000)).toEqual({ ok: true, id: 'msg_1' });
    }
    // The legacy key form: HMAC keyed by the UTF-8 bytes of the whole whsec_ string.
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('msg_2.1800000000.{}')));
    const legacy = `v1,${btoa(String.fromCharCode(...mac))}`;
    expect((await verifyWebhook(SECRET, h('msg_2', 1_800_000_000, `v1,bm9wZQ== ${legacy}`), '{}', 1_800_000_000_000)).ok).toBe(true);
  });

  test('a wrong signature, secret, body or old timestamp is refused with 403', async () => {
    const body = fixture('order.paid', null);
    expect((await s.deliver(body, { secret: 'whsec_' + btoa('someone-else') })).status).toBe(403);
    expect((await s.deliver(body, { sig: 'v1,AAAA' })).status).toBe(403);
    expect((await s.deliver(body, { ts: Math.floor(s.now() / 1000) - 600 })).status).toBe(403);
    const sig = await signWebhook(SECRET, 'x', Math.floor(s.now() / 1000), body);
    expect((await s.deliver(body.replace('2900', '1'), { id: 'x', sig })).status).toBe(403);
    await new Billing(s.db).schema();
    expect((await s.db.all('SELECT * FROM purchases')).length).toBe(0);
  });

  test('no secret configured answers 503; other paths 404; GET 405', async () => {
    const req = (m = 'POST', path = 'polar') =>
      new Request(`https://x/api/billing/${path}`, { method: m, body: m === 'POST' ? '{}' : undefined });
    expect((await handleBilling(req(), ['api', 'billing', 'polar'], { ACCOUNTS: s.env.ACCOUNTS })).status).toBe(503);
    expect((await handleBilling(req('POST', 'stripe'), ['api', 'billing', 'stripe'], s.env)).status).toBe(404);
    expect((await handleBilling(req('GET'), ['api', 'billing', 'polar'], s.env)).status).toBe(405);
  });

  test('logs carry no ids, emails or secrets', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {});
    const { account } = await s.signIn();
    await s.deliver(fixture('order.paid', account.id));
    await s.deliver(fixture('order.paid', null), { sig: 'v1,AAAA' });
    const text = log.mock.calls.flat().join('\n');
    log.mockRestore();
    expect(text).toContain('order.paid');
    for (const bad of [account.id, 'ville@example.com', ORDER, SECRET, 'msg_']) expect(text).not.toContain(bad);
  });
});

describe('Pro (one-time order)', () => {
  test('order.paid with external_customer_id gives Pro; a repeat delivery is a no-op', async () => {
    const { account } = await s.signIn();
    const r = await s.deliver(fixture('order.paid', account.id), { id: 'msg_paid' });
    expect(r).toEqual({ status: 202, body: { ok: true, outcome: 'linked' } });
    const e = await s.ent(account.id);
    expect(e.pro).toBe(1);
    const again = await s.deliver(fixture('order.paid', account.id), { id: 'msg_paid' });
    expect(again.body.duplicate).toBe(true);
    expect((await s.ent(account.id)).ent_version).toBe(e.ent_version);
    const cert = await s.accounts.freshCert((await s.accounts.session((await s.signIn()).token))!);
    expect(JSON.parse(atob(cert.split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/'))).pro).toBe(true);
  });

  test('falls back to the email when the checkout had no account id', async () => {
    const { account } = await s.signIn('Ville@Example.com');
    await s.deliver(fixture('order.paid', null));
    expect((await s.ent(account.id)).pro).toBe(1);
  });

  test('account_id in metadata links too; an unknown external id falls through to email', async () => {
    const { account } = await s.signIn('other@example.com');
    const body = JSON.parse(fixture('order.paid', 'nosuchaccount234')) as { data: { metadata: Record<string, string> } };
    body.data.metadata.account_id = account.id;
    await s.deliver(JSON.stringify(body));
    expect((await s.ent(account.id)).pro).toBe(1);
  });

  test('a purchase before sign-up is claimed when that email signs in', async () => {
    const r = await s.deliver(fixture('order.paid', null));
    expect(r.body.outcome).toBe('unlinked');
    const { account, cert } = await s.signIn('ville@example.com');
    expect(account.pro).toBe(true);
    expect(JSON.parse(atob(cert.split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/'))).pro).toBe(true);
    // The email is kept only while unlinked.
    expect((await s.db.all('SELECT email FROM purchase_links'))[0]!.email).toBeNull();
  });

  test('order.refunded takes Pro away; a partial refund keeps it; refunded stays refunded', async () => {
    const { account } = await s.signIn();
    await s.deliver(fixture('order.paid', account.id));
    await s.deliver(fixture('order.partially_refunded', account.id));
    expect((await s.ent(account.id)).pro).toBe(1);
    await s.deliver(fixture('order.refunded', account.id));
    expect((await s.ent(account.id)).pro).toBe(0);
    // A late, older order.paid is stale; even a newer one doesn't undo a refund.
    expect((await s.deliver(fixture('order.paid', account.id))).body.outcome).toBe('stale');
    const newer = fixture('order.paid', account.id).replace(
      /"modified_at": "2027-01-10T10:00:04.000000Z"/,
      '"modified_at": "2027-02-01T00:00:00.000000Z"',
    );
    await s.deliver(newer);
    expect((await s.ent(account.id)).pro).toBe(0);
  });

  test('refund.created that revokes benefits takes Pro away; one that does not keeps it', async () => {
    const { account } = await s.signIn();
    await s.deliver(fixture('order.paid', account.id));
    const keep = fixture('refund.created', null).replace('"revoke_benefits": true', '"revoke_benefits": false');
    expect((await s.deliver(keep)).body.outcome).toBe('refund:kept');
    expect((await s.ent(account.id)).pro).toBe(1);
    expect((await s.deliver(fixture('refund.created', null))).body.outcome).toBe('refund:applied');
    expect((await s.ent(account.id)).pro).toBe(0);
  });

  test('refund before the order arrives, then the order: ends refunded', async () => {
    const { account } = await s.signIn();
    await s.deliver(fixture('order.refunded', account.id));
    await s.deliver(fixture('order.paid', account.id));
    expect((await s.ent(account.id)).pro).toBe(0);
  });

  test('unknown products and other event types are acknowledged and ignored', async () => {
    const { account } = await s.signIn();
    const other = fixture('order.paid', account.id).replaceAll(PRO, '00000000-0000-4000-8000-000000000000');
    expect((await s.deliver(other)).body.outcome).toBe('ignored:product');
    expect((await s.deliver(fixture('checkout.updated', null))).body.outcome).toBe('ignored:type');
    expect((await s.ent(account.id)).pro).toBe(0);
  });

  test('bad JSON after a good signature is 400', async () => {
    expect((await s.deliver('not json')).status).toBe(400);
  });
});

describe('Bands (subscription)', () => {
  const E1 = at('2028-01-10T10:00:00Z');
  const E2 = at('2029-01-10T10:00:00Z');

  test('active → renewal → bands_until follows the period end', async () => {
    const { account } = await s.signIn();
    await s.deliver(fixture('subscription.active', account.id));
    expect((await s.ent(account.id)).bands_until).toBe(E1);
    s.set(at('2028-01-10T10:00:15Z'));
    await s.deliver(fixture('subscription.updated.renewal', account.id));
    expect((await s.ent(account.id)).bands_until).toBe(E2);
  });

  test('canceled keeps Bands to the period end; uncanceled carries on', async () => {
    const { account } = await s.signIn();
    await s.deliver(fixture('subscription.active', account.id));
    await s.deliver(fixture('subscription.canceled', account.id));
    expect((await s.ent(account.id)).bands_until).toBe(E1);
    expect((await s.db.all('SELECT status FROM purchases WHERE id = ?', SUB))[0]!.status).toBe('canceled');
    await s.deliver(fixture('subscription.uncanceled', account.id));
    expect((await s.db.all('SELECT status FROM purchases WHERE id = ?', SUB))[0]!.status).toBe('active');
  });

  test('past due keeps the period end, so the 7-day grace covers the retries; revoked ends it', async () => {
    const { account } = await s.signIn();
    const index = new RoomIndex(s.db, s.now);
    await s.deliver(fixture('subscription.active', account.id));
    s.set(at('2028-01-10T10:05:30Z'));
    await s.deliver(fixture('subscription.past_due', account.id));
    expect((await s.ent(account.id)).bands_until).toBe(E1);
    s.set(E1 + ROOM_LIMITS.bandsGraceMs - 60_000);
    expect(await index.hasBands(account.id)).toBe(true);
    s.set(at('2028-01-24T10:05:30Z'));
    await s.deliver(fixture('subscription.revoked', account.id));
    const revoked = (await s.ent(account.id)).bands_until!;
    expect(revoked).toBeLessThanOrEqual(at('2028-01-24T10:05:00Z'));
    expect(await index.hasBands(account.id)).toBe(false);
  });

  test('events out of order: an older active after revoked is stale', async () => {
    const { account } = await s.signIn();
    s.set(at('2028-01-24T10:05:30Z'));
    await s.deliver(fixture('subscription.revoked', account.id));
    expect((await s.deliver(fixture('subscription.active', account.id))).body.outcome).toBe('stale');
    expect((await s.db.all('SELECT status FROM purchases WHERE id = ?', SUB))[0]!.status).toBe('revoked');
  });

  test('Pro and Bands together, both in the GDPR export', async () => {
    const { account } = await s.signIn();
    await s.deliver(fixture('order.paid', account.id));
    await s.deliver(fixture('subscription.active', account.id));
    const e = await s.ent(account.id);
    expect(e.pro).toBe(1);
    expect(e.bands_until).toBe(E1);
    const exp = await s.accounts.exportData((await s.accounts.session((await s.signIn()).token))!);
    expect((exp.purchases as unknown[]).length).toBe(2);
  });
});

describe('deliveries at the same time', () => {
  /** The same database, with every call finishing after a random wait, as D1's do under parallel requests. */
  function racyEnv(): typeof s.env {
    const later = () => new Promise((r) => setTimeout(r, Math.random() * 3));
    const real = s.env.ACCOUNTS;
    type Prepared = ReturnType<D1Like['prepare']>;
    const slow = (st: Prepared): Prepared & { real: Prepared } => ({
      real: st,
      bind: (...v) => slow(st.bind(...v)),
      all: async <T>() => (await later(), st.all<T>()),
      run: async () => (await later(), st.run()),
    });
    const ACCOUNTS = {
      raw: real.raw,
      prepare: (q: string) => slow(real.prepare(q)),
      batch: async (stmts: Prepared[]) => (await later(), real.batch(stmts.map((x) => (x as ReturnType<typeof slow>).real))),
    };
    return { ...s.env, ACCOUNTS };
  }
  const E2 = at('2029-01-10T10:00:00Z');

  test('a renewal and an older event of the same subscription: the renewal stays', async () => {
    for (let i = 0; i < 60; i++) {
      s = await setup();
      const { account } = await s.signIn();
      const env = racyEnv();
      await Promise.all([
        s.deliver(fixture('subscription.updated.renewal', account.id), { env }),
        s.deliver(fixture('subscription.active', account.id), { env }),
      ]);
      expect((await s.ent(account.id)).bands_until).toBe(E2);
    }
  });

  test('Pro and Bands bought together: both count', async () => {
    for (let i = 0; i < 60; i++) {
      s = await setup();
      const { account } = await s.signIn();
      const env = racyEnv();
      await Promise.all([
        s.deliver(fixture('order.paid', account.id), { env }),
        s.deliver(fixture('subscription.active', account.id), { env }),
      ]);
      const e = await s.ent(account.id);
      expect([e.pro, e.bands_until === null]).toEqual([1, false]);
    }
  });

  test('a refund and the payment before it: refunded stays refunded', async () => {
    for (let i = 0; i < 60; i++) {
      s = await setup();
      const { account } = await s.signIn();
      const env = racyEnv();
      await Promise.all([s.deliver(fixture('order.refunded', account.id), { env }), s.deliver(fixture('order.paid', account.id), { env })]);
      expect((await s.ent(account.id)).pro).toBe(0);
    }
  });

  test('the first sign-in while the purchase arrives: it is claimed whichever comes first', async () => {
    for (let i = 0; i < 40; i++) {
      s = await setup();
      const env = racyEnv();
      const account = 'abcdefghijklmnop';
      const signIn = async () => {
        await new Promise((r) => setTimeout(r, Math.random() * 6));
        await s.db.run('INSERT INTO accounts (id, email, created) VALUES (?, ?, 1)', account, 'ville@example.com');
        await new Billing(d1(env.ACCOUNTS), s.now).claim(account, 'ville@example.com');
      };
      await new Billing(s.db).schema();
      await Promise.all([s.deliver(fixture('order.paid', null), { env }), signIn()]);
      expect((await s.ent(account)).pro).toBe(1);
    }
  });
});

test('the database fails while a purchase is claimed: the next sign-in still gets Pro', async () => {
  await s.deliver(fixture('order.paid', null));
  const real = s.db;
  await real.run('INSERT INTO accounts (id, email, created) VALUES (?, ?, 1)', 'abcdefghijklmnop', 'ville@example.com');
  let writes = 0;
  // Dies after the first write it makes.
  const dying = {
    all: async (q: string, ...b: (string | number | null)[]) => {
      if (writes > 0) throw new Error('D1 is down');
      return real.all(q, ...b);
    },
    run: async (q: string, ...b: (string | number | null)[]) => {
      if (writes++ > 0) throw new Error('D1 is down');
      return real.run(q, ...b);
    },
    batch: async (stmts: Parameters<typeof real.batch>[0]) => {
      if (!/CREATE/.test(stmts[0]![0]) && writes++ > 0) throw new Error('D1 is down');
      return real.batch(stmts);
    },
  };
  await new Billing(dying, s.now).claim('abcdefghijklmnop', 'ville@example.com').catch(() => {});
  const { account } = await s.signIn('ville@example.com');
  expect(account.pro).toBe(true);
});

test('a product the server didn’t know yet: sent again after the fix, it counts', async () => {
  const { account } = await s.signIn();
  const products = s.env.POLAR_PRODUCTS;
  s.env.POLAR_PRODUCTS = '';
  const body = fixture('order.paid', account.id).replace(/"entitlement": "[a-z]+"/g, '"x": "y"');
  expect((await s.deliver(body, { id: 'msg_again' })).body.outcome).toBe('ignored:product');
  s.env.POLAR_PRODUCTS = products;
  // Polar's "redeliver" sends the same webhook-id.
  expect((await s.deliver(body, { id: 'msg_again' })).body.outcome).toBe('linked');
  expect((await s.ent(account.id)).pro).toBe(1);
});

describe('housekeeping', () => {
  test('handled event ids are forgotten after 30 days', async () => {
    await s.deliver(fixture('checkout.updated', null));
    const b = new Billing(s.db, () => s.now() + 31 * 24 * 3600_000);
    await b.purge();
    expect((await s.db.all('SELECT * FROM polar_events')).length).toBe(0);
  });
});

test('deleting the account keeps the purchase, without the account', async () => {
  const { account } = await s.signIn();
  await s.deliver(fixture('order.paid', account.id));
  const me = (await s.accounts.session((await s.signIn()).token))!;
  await s.accounts.start('ville@example.com', 'delete', 'ip', me);
  const mailer = (s.accounts as unknown as { o: { mailer: DevMailer } }).o.mailer;
  const code = /^\s+(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  await s.accounts.deleteAccount(me, code, 'ip');
  const rows = await s.db.all('SELECT account, status FROM purchases');
  expect(rows).toEqual([{ account: null, status: 'paid' }]);
  expect((await s.db.all('SELECT email FROM purchase_links'))[0]!.email).toBeNull();
});
