// HTTP routes for accounts (docs/28 §9): /api/auth/* and /api/account*. Bodies and headers are
// never logged: they carry codes and tokens.

import { AccountError, Accounts, sha256 } from './accounts.ts';
import { importSigner, newKeyPair, type Signer } from './cert.ts';
import { d1, type D1Like } from './db.ts';
import { RoomIndex } from './rooms.ts';
import { DevMailer, ResendMailer, type Mailer } from './mail.ts';
import { Billing } from '../billing/billing.ts';
import { Backups } from '../backup/backup.ts';
import type { Blobs } from '../takes.ts';
import { PRODUCT_NAME } from '../../../../product-name.ts';

export interface AccountsEnv {
  /** The accounts database (D1). Without it the server has no accounts. */
  ACCOUNTS?: D1Like;
  /** 'resend' or 'dev'. Unset: sign-in mail is refused (503). */
  MAIL_TRANSPORT?: string;
  RESEND_API_KEY?: string;
  /** Sender, e.g. "Fretline <signin@mail.example.com>". */
  MAIL_FROM?: string;
  /** Ed25519 private key, PKCS#8 base64url (secret). */
  ENTITLEMENT_KEY?: string;
  ENTITLEMENT_KID?: string;
  /** "1" only under `wrangler dev`: allows the dev mail transport and a throwaway signing key. */
  DEV?: string;
  APP_NAME?: string;
  MAIL_PER_DAY?: string;
}

type Json = (body: unknown, status?: number) => Response;

let cached: { key: string; signer: Promise<Signer> } | null = null;
let devMailer: DevMailer | null = null;

async function signer(env: AccountsEnv): Promise<Signer> {
  const kid = env.ENTITLEMENT_KID || (env.ENTITLEMENT_KEY ? 'prod-1' : 'dev');
  const key = env.ENTITLEMENT_KEY ?? (env.DEV === '1' ? 'dev' : '');
  if (!key) throw new AccountError(503, 'This server has no signing key for accounts.');
  if (cached?.key !== `${kid}:${key}`) {
    const pkcs8 = key === 'dev' ? newKeyPair().then((p) => p.privateKey) : Promise.resolve(key);
    cached = { key: `${kid}:${key}`, signer: pkcs8.then((k) => importSigner(kid, k)) };
  }
  return cached.signer;
}

function mailer(env: AccountsEnv): Mailer | null {
  if (env.MAIL_TRANSPORT === 'resend' && env.RESEND_API_KEY && env.MAIL_FROM) return new ResendMailer(env.RESEND_API_KEY, env.MAIL_FROM);
  if (env.MAIL_TRANSPORT === 'dev' && env.DEV === '1') return (devMailer ??= new DevMailer(true));
  return null;
}

/** `blobs`: where cloud backups keep their bytes (R2), so export and delete include them. */
export async function accountsFor(
  env: AccountsEnv,
  blobs: Blobs | null = null,
  defer?: (work: Promise<unknown>) => void,
): Promise<Accounts | null> {
  if (!env.ACCOUNTS) return null;
  const s = await signer(env);
  const db = d1(env.ACCOUNTS);
  return new Accounts({
    db,
    exportBilling: async (id) => ({ polarCustomerIds: await new Billing(db).customersOf(id) }),
    onSignIn: async (id, email) => void (await new Billing(db).claim(id, email)),
    exportExtra: async (id) => ({ backup: await new Backups(db, blobs).exportData(id) }),
    beforeDelete: async (id) => {
      await new Backups(db, blobs).deleteAll(id);
      await new RoomIndex(db).forgetAccount(id);
    },
    mailer: mailer(env),
    defer,
    signer: s,
    // The signing key doubles as the IP salt, so there is no second secret to keep.
    ipSalt: await sha256(`ip:${env.ENTITLEMENT_KEY ?? s.publicKey}`),
    appName: env.APP_NAME || PRODUCT_NAME,
    mailPerDay: Number(env.MAIL_PER_DAY) || undefined,
    hasPurchase: (email) => new Billing(db).hasUnclaimed(email),
    forgetPurchases: (id) => new Billing(db).forgetAccount(id),
  });
}

/**
 * The accounts for a room call. Null only when the server has no accounts database at all. With
 * one that can't be loaded (no signing key: a missing secret), room calls must be refused rather
 * than run under the open rules of a server without accounts (anyone sharing, joining without an
 * account, no Bands check).
 */
export async function accountsForRooms(env: AccountsEnv): Promise<Accounts | null | 'unavailable'> {
  if (!env.ACCOUNTS) return null;
  try {
    return (await accountsFor(env)) ?? 'unavailable';
  } catch {
    console.log('accounts unavailable for rooms');
    return 'unavailable';
  }
}

async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 10_000) throw new AccountError(413, 'Too large.');
  try {
    const v = text ? JSON.parse(text) : {};
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    throw new AccountError(400, 'Not JSON.');
  }
}

const bearer = (req: Request) => req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? null;

/** `parts` is the path split on "/": api, auth|account, ... */
/** What the rooms do when an account signs out everywhere or is deleted (docs/29). */
export interface AccountRoomHooks {
  signedOutEverywhere(accountId: string): Promise<void>;
  deleting(accountId: string): Promise<void>;
  /** The account's rooms and what each holds about it, for the GDPR export. */
  exportData?(accountId: string): Promise<Record<string, unknown>>;
}

export async function handleAccounts(
  req: Request,
  parts: string[],
  getAccounts: () => Promise<Accounts | null>,
  json: Json,
  hooks?: (accounts: Accounts) => AccountRoomHooks,
  extra?: (route: string, accounts: Accounts) => Promise<Response | null>,
): Promise<Response> {
  try {
    const accounts = await getAccounts();
    if (!accounts) return json({ error: 'This server has no accounts.' }, 404);
    const ip = req.headers.get('CF-Connecting-IP') ?? 'local';
    const route = `${req.method} ${parts.slice(1).join('/')}`;
    switch (route) {
      case 'GET auth/key':
        return json(accounts.publicKey());
      case 'POST auth/start': {
        const b = await body(req);
        const me = b.purpose === 'delete' ? await accounts.session(bearer(req)) : null;
        const { limited } = await accounts.start(b.email, b.purpose, ip, me);
        return json({ ok: true, ...(limited ? { limited } : {}) }, 202);
      }
      case 'POST auth/verify': {
        const b = await body(req);
        return json(await accounts.verify(b.email, b.code, b.device, ip));
      }
      case 'POST auth/signout': {
        const b = await body(req);
        const me = await accounts.auth(bearer(req));
        await accounts.signOut(me, b.all === true);
        if (b.all === true) await hooks?.(accounts).signedOutEverywhere(me.account.id);
        return json({ ok: true });
      }
      case 'GET account': {
        const me = await accounts.auth(bearer(req));
        return json({ account: me.account, sessions: await accounts.sessions(me) });
      }
      case 'POST account/cert':
        return json({ cert: await accounts.freshCert(await accounts.auth(bearer(req))) });
      case 'GET account/export': {
        const me = await accounts.auth(bearer(req));
        const rooms = (await hooks?.(accounts).exportData?.(me.account.id)) ?? {};
        return json({ ...(await accounts.exportData(me)), ...rooms });
      }
      case 'DELETE account': {
        const me = await accounts.auth(bearer(req));
        const b = await body(req);
        await accounts.deleteAccount(me, b.code, ip, () => hooks?.(accounts).deleting(me.account.id) ?? Promise.resolve());
        return json({ ok: true });
      }
    }
    const more = await extra?.(route, accounts);
    if (more) return more;
    return json({ error: 'Not found.' }, 404);
  } catch (e) {
    if (e instanceof AccountError) return json({ error: e.message }, e.status);
    console.log('account route failed');
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}
