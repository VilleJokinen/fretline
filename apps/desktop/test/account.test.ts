// The app's account store (docs/28 §10) against the real account server code, in process.

import { Database } from 'bun:sqlite';
import { beforeAll, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { Accounts } from '../../sync/src/accounts/accounts.ts';
import { importSigner, newKeyPair } from '../../sync/src/accounts/cert.ts';
import type { Db } from '../../sync/src/accounts/db.ts';
import { DevMailer } from '../../sync/src/accounts/mail.ts';
import { handleAccounts } from '../../sync/src/accounts/routes.ts';
import { httpAccountApi } from '../src/account/api.ts';
import { peekCert, verifyCert } from '../src/account/cert.ts';
import { MemoryStore } from '../src/settings/settings.ts';

plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let mod: typeof import('../src/account/account.svelte.ts');
beforeAll(async () => {
  mod = await import('../src/account/account.svelte.ts');
});

function sqlite(): Db {
  const db = new Database(':memory:');
  return {
    all: async (q, ...b) => db.query(q).all(...b) as never,
    run: async (q, ...b) => ({ changes: db.query(q).run(...b).changes }),
    batch: async (stmts) => db.transaction(() => stmts.forEach(([q, ...b]) => db.query(q).run(...b)))(),
  };
}

const SERVER = 'http://localhost:8787';

async function setup(mailPerDay?: number) {
  const keys = await newKeyPair();
  const mailer = new DevMailer();
  let now = 1_800_000_000_000;
  const accounts = new Accounts({
    db: sqlite(),
    mailer,
    signer: await importSigner('dev', keys.privateKey),
    ipSalt: 's',
    mailPerDay,
    now: () => now,
  });
  let online = true;
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
  let held: { arrived: () => void; gate: Promise<void> } | null = null;
  const fetcher = async (url: string, init: RequestInit) => {
    if (!online) throw new TypeError('offline');
    const req = new Request(url, init);
    const path = new URL(url).pathname;
    const res = await handleAccounts(req, path.split('/').filter(Boolean), async () => accounts, json);
    if (held && path.endsWith('/cert')) {
      const h = held;
      held = null;
      h.arrived();
      await h.gate;
    }
    return res;
  };
  /** Hold back the next certificate the server answers with, until `release()`. */
  const holdNextCert = () => {
    let release!: () => void;
    let arrived!: () => void;
    const answered = new Promise<void>((ok) => (arrived = ok));
    held = { arrived, gate: new Promise<void>((ok) => (release = ok)) };
    return { answered, release };
  };
  const store = new MemoryStore();
  const tokens = new mod.MemoryTokens();
  const make = (dev = true, wait?: (ms: number) => Promise<void>) =>
    new mod.Account(store, tokens, {
      server: () => SERVER,
      deviceLabel: 'Test app',
      dev,
      api: (base) => httpAccountApi(base, fetcher),
      now: () => now,
      ...(wait ? { wait } : {}),
    });
  const code = () => /^\s+(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  const signIn = async (a: InstanceType<typeof mod.Account>, email = 'ville@example.com') => {
    await a.sendCode(email);
    expect(a.step).toBe('code');
    expect(await a.verify(code())).toBe(true);
  };
  return {
    accounts,
    keys,
    store,
    tokens,
    make,
    code,
    signIn,
    mailer,
    holdNextCert,
    setOnline: (v: boolean) => (online = v),
    tick: (ms: number) => (now += ms),
  };
}

describe('account store', () => {
  test('mail for new addresses used up: the code step says so, through a wrong code', async () => {
    // Six codes a day, four of them for new addresses.
    const d = (await setup(6)).make();
    for (let n = 0; n < 5; n++) await d.sendCode(`m${n}@example.com`);
    expect(d.step).toBe('code');
    expect(d.notice).toBe(mod.MAIL_LIMITED);
    await d.verify('000000');
    expect(d.notice).toBe(mod.MAIL_LIMITED);
    d.cancelCode();
    expect(d.notice).toBe('');
  });

  test('signed out by default; no server means no sign-in', async () => {
    const store = new MemoryStore();
    const a = new mod.Account(store, new mod.MemoryTokens(), { server: () => '', deviceLabel: 'x' });
    await a.load();
    expect(a.status).toBe('signedOut');
    expect(a.pro).toBe(false);
    expect(a.hasServer).toBe(false);
  });

  test('an older certificate that arrives late does not undo a newer one', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    // Let the refresh that signing in starts finish (it lists the devices last).
    while (!a.sessions.length) await Bun.sleep(1);
    const me = await t.accounts.auth(await t.tokens.get('session'));
    // A refresh asked for before the purchase (sign-in starts one), answered only after it.
    const slow = t.holdNextCert();
    const early = a.refresh(true);
    await slow.answered;
    await t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.refresh(true);
    expect(a.pro).toBe(true);
    slow.release();
    await early;
    expect(a.pro).toBe(true);
    // Nor in what the next start reads.
    const b = t.make();
    t.setOnline(false);
    await b.load();
    expect(b.pro).toBe(true);
  });

  test('sign in, Pro from the certificate, and it survives a restart offline', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    expect(a.status).toBe('signedIn');
    expect(a.email).toBe('ville@example.com');
    expect(a.pro).toBe(false);
    expect(await t.tokens.get('session')).toBeTruthy();

    const me = await t.accounts.auth(await t.tokens.get('session'));
    await t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.refresh(true);
    expect(a.pro).toBe(true);

    // A year later, offline, on a fresh start: Pro still on.
    t.setOnline(false);
    t.tick(365 * 24 * 3600_000);
    const b = t.make();
    await b.load();
    expect(b.status).toBe('signedIn');
    expect(b.pro).toBe(true);
  });

  test('a release build trusts no server key: signed in, but no Pro until the real key ships', async () => {
    const t = await setup();
    const a = t.make(false);
    await t.signIn(a);
    const me = await t.accounts.auth(await t.tokens.get('session'));
    await t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.refresh(true);
    expect(a.status).toBe('signedIn');
    expect(a.pro).toBe(false);
    // With the key in the trusted list it checks out.
    const saved = t.store.get('account') as { cert: string };
    expect(await verifyCert(saved.cert, { dev: t.keys.publicKey })).not.toBeNull();
  });

  test('Restore purchase fetches the certificate now and says what it found', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    const me = await t.accounts.auth(await t.tokens.get('session'));
    expect(a.accountId).toBe(me.account.id);
    await a.restore();
    expect(a.pro).toBe(false);
    expect(a.notice).toContain('No purchase found for ville@example.com');

    await t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.restore();
    expect(a.pro).toBe(true);
    expect(a.notice).toBe('Up to date: Pro on this account.');

    t.setOnline(false);
    await a.restore();
    expect(a.pro).toBe(true);
    expect(a.error).toContain("Can't reach the server");
    expect(a.busy).toBe(false);
  });

  test('Restore purchase with a certificate this build can’t check says so, not “no purchase”', async () => {
    const t = await setup();
    const a = t.make(false); // a release build: the dev server's key isn't trusted
    await t.signIn(a);
    const me = await t.accounts.auth(await t.tokens.get('session'));
    await t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.restore();
    expect(a.pro).toBe(false);
    expect(a.notice).toBe('');
    expect(a.error).toContain('can’t check it. Update the app');
  });

  test('coming back from a checkout page refreshes the plan once', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    const opened: string[] = [];
    Object.assign(t.tokens, { openPage: async (url: string) => void opened.push(url) });
    await a.openPage('https://example.com/checkout/pro?account=x');
    expect(opened).toEqual(['https://example.com/checkout/pro?account=x']);
    expect(a.awaitingPurchase).toBe(true);
    const me = await t.accounts.auth(await t.tokens.get('session'));
    await t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.backFromCheckout();
    expect(a.pro).toBe(true);
    expect(a.awaitingPurchase).toBe(false);
    a.notice = '';
    await a.backFromCheckout(); // a later focus does nothing
    expect(a.notice).toBe('');
  });

  test('back from the checkout before the purchase has arrived: looks again until it has', async () => {
    const t = await setup();
    const waits: number[] = [];
    let arrive: (() => Promise<void>) | null = null;
    const a = t.make(true, async (ms) => {
      waits.push(ms);
      if (waits.length === 2) await arrive?.();
    });
    await t.signIn(a);
    const me = await t.accounts.auth(await t.tokens.get('session'));
    Object.assign(t.tokens, { openPage: async () => {} });
    await a.openPage('https://example.com/checkout/pro');
    // Looked in on the app while still paying: nothing is said about there being no purchase.
    await a.backFromCheckout();
    expect(a.pro).toBe(false);
    expect([a.notice, a.error]).toEqual(['', '']);
    expect(a.awaitingPurchase).toBe(true);
    // Paid, and back. The store tells the server a few seconds later.
    waits.length = 0;
    arrive = () => t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.backFromCheckout();
    expect(a.pro).toBe(true);
    expect(a.notice).toBe('Up to date: Pro on this account.');
    expect(a.awaitingPurchase).toBe(false);
  });

  test('a certificate signed with a key this build doesn’t know doesn’t take Pro away', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    const me = await t.accounts.auth(await t.tokens.get('session'));
    await t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.refresh(true);
    expect(a.pro).toBe(true);
    // The server moves on to its next key; this copy of the app is older than that.
    const next = await importSigner('next', (await newKeyPair()).privateKey);
    (t.accounts as unknown as { o: { signer: unknown } }).o.signer = next;
    await a.refresh(true);
    expect(a.pro).toBe(true);
    await a.restore();
    expect(a.pro).toBe(true);
    const b = t.make();
    await b.load();
    expect(b.pro).toBe(true);
    // A refund still counts, whoever signed it.
    await t.accounts.setEntitlements(me.account.id, { pro: false, bandsUntil: null });
    await a.refresh(true);
    expect(a.pro).toBe(false);
  });

  test('the credential store can’t be read at a start: still signed in, with Pro', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    const me = await t.accounts.auth(await t.tokens.get('session'));
    await t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.refresh(true);
    const get = t.tokens.get.bind(t.tokens);
    t.tokens.get = async () => {
      throw new Error('credential store: busy');
    };
    const b = t.make();
    await b.load();
    expect(b.status).toBe('signedIn');
    expect(b.pro).toBe(true);
    t.tokens.get = get;
    const c = t.make();
    await c.load();
    expect(c.status).toBe('signedIn');
    expect(await t.tokens.get('session')).toBeTruthy();
  });

  test('no account id while signed out', async () => {
    const a = new mod.Account(new MemoryStore(), new mod.MemoryTokens(), { server: () => SERVER, deviceLabel: 'x' });
    await a.load();
    expect(a.accountId).toBeNull();
    await a.restore();
    expect(a.notice).toBe('');
  });

  test('a refund reaches the app at the next online refresh', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    const me = await t.accounts.auth(await t.tokens.get('session'));
    await t.accounts.setEntitlements(me.account.id, { pro: true, bandsUntil: null });
    await a.refresh(true);
    expect(a.pro).toBe(true);
    await t.accounts.setEntitlements(me.account.id, { pro: false, bandsUntil: null });
    // Not due yet: no refresh on start.
    const b = t.make();
    await b.load();
    expect(b.pro).toBe(true);
    t.tick(8 * 24 * 3600_000);
    const c = t.make();
    await c.load();
    await c.refresh(false);
    expect(c.pro).toBe(false);
    expect(peekCert((t.store.get('account') as { cert: string }).cert)!.pro).toBe(false);
  });

  test('a wrong code shows the server’s message and keeps the form', async () => {
    const t = await setup();
    const a = t.make();
    await a.sendCode('ville@example.com');
    const wrong = t.code() === '000000' ? '111111' : '000000';
    expect(await a.verify(wrong)).toBe(false);
    expect(a.error).toMatch(/4 tries left/);
    expect(a.step).toBe('code');
    expect(a.status).toBe('signedOut');
  });

  test('offline sign-out clears the device at once and revokes later', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    const token = (await t.tokens.get('session'))!;
    t.setOnline(false);
    await a.signOut();
    expect(a.status).toBe('signedOut');
    expect(await t.tokens.get('session')).toBeNull();
    expect(t.store.get('account')).toBeNull();
    expect(await t.accounts.session(token)).not.toBeNull();
    t.setOnline(true);
    await t.make().load();
    await Bun.sleep(0);
    expect(await t.accounts.session(token)).toBeNull();
    expect(await t.tokens.get('revoke')).toBeNull();
  });

  test('signed out elsewhere: the next refresh signs this device out', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    const other = t.make();
    await t.signIn(other);
    // Both instances share storage here; sign out everywhere from a third session's view.
    const me = await t.accounts.auth(await t.tokens.get('session'));
    await t.accounts.signOut(me, true);
    await a.refresh(true);
    expect(a.status).toBe('signedOut');
    expect(a.notice).toMatch(/signed out/);
  });

  test('download my data and delete the account', async () => {
    const t = await setup();
    const a = t.make();
    await t.signIn(a);
    const text = await a.exportData();
    expect(JSON.parse(text!).account.email).toBe('ville@example.com');
    expect(text).not.toContain((await t.tokens.get('session'))!);
    await a.startDelete();
    expect(a.deleting).toBe(true);
    expect(t.mailer.sent.at(-1)!.subject).toMatch(/deleting/);
    expect(await a.confirmDelete(t.code())).toBe(true);
    expect(a.status).toBe('signedOut');
    expect(a.notice).toMatch(/songs are still here/);
    // Signing in again makes a new account.
    await t.signIn(t.make(), 'ville@example.com');
  });
});

describe('error words', () => {
  test('unexplained server errors say what to do', async () => {
    const { statusMessage } = await import('../src/account/api.ts');
    const { syncStatusMessage } = await import('../src/shared/client.ts');
    for (const f of [statusMessage, syncStatusMessage]) {
      expect(f(404)).toContain('Settings → Advanced');
      expect(f(429)).toContain('Wait');
      expect(f(502)).toContain('(502)');
      expect(f(502).toLowerCase()).toContain('try again');
      expect(f(403)).toContain('(403)');
    }
  });

  test('a server that never answers times out as unreachable', async () => {
    const { httpAccountApi } = await import('../src/account/api.ts');
    const hang = (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) =>
        init.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError'))),
      );
    const api = httpAccountApi('https://slow.example', hang, 50);
    await expect(api.start('a@b.c', 'signin')).rejects.toMatchObject({ status: 0 });
  });

  test('a server without accounts answers 404 in plain words', async () => {
    const { httpAccountApi } = await import('../src/account/api.ts');
    const api = httpAccountApi('https://old.example', async () => new Response('Not found', { status: 404 }));
    await expect(api.start('a@b.c', 'signin')).rejects.toThrow('doesn’t offer accounts');
  });
});
