// Support tools (POST /api/admin/*), for Ville only: look up an account by email, see what it owns
// and which rooms it is in, grant or take away Pro and Bands, and run a GDPR export or delete for
// someone who asks by mail. Protected by the ADMIN_TOKEN secret (at least 32 characters, compared
// in constant time); without it every admin call answers 404, as if the routes did not exist.
// Emails travel only in POST bodies (never URLs), and logs carry the action alone.
//
//   POST /api/admin/lookup  { email }                                → { account, purchases, sessions, rooms, backup }
//   POST /api/admin/grant   { email, product: 'pro' | 'bands', days? } → { purchase, account }
//   POST /api/admin/revoke  { email, product }                        → { changed, account }
//   POST /api/admin/export  { email }                                → the same JSON as the account's own export
//   POST /api/admin/delete  { email, confirm }                        → { ok } (`confirm` must repeat the email)
//   POST /api/admin/counts  { weeks? }                               → { weeks, failed, partial }: totals only (counts.ts)
//
// `scripts/admin.ts` calls these from a terminal.

import { AccountError, type Accounts, type Me } from '../accounts/accounts.ts';
import type { Db } from '../accounts/db.ts';
import type { RoomIndex } from '../accounts/rooms.ts';
import type { Backups } from '../backup/backup.ts';
import type { Billing } from '../billing/billing.ts';
import type { Counts } from '../counts.ts';

export const ADMIN_TOKEN_MIN = 32;

export interface AdminDeps {
  token: string | undefined;
  db: Db;
  accounts: Accounts;
  billing: Billing;
  backups: Backups;
  index: RoomIndex;
  /** What account deletion does to rooms (the same hook as a user's own delete). */
  deletingRooms: (accountId: string) => Promise<void>;
  /** Each room's data about the account (the same hook as a user's own export). */
  exportRooms?: (accountId: string) => Promise<Record<string, unknown>>;
  /** Weekly totals over every room. */
  counts?: (weeks: unknown) => Promise<Counts>;
}

type Json = (body: unknown, status?: number) => Response;

function sameText(a: string, b: string): boolean {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

export function adminAuthorized(token: string | undefined, header: string | null): boolean {
  if (!token || token.length < ADMIN_TOKEN_MIN || !header?.startsWith('Bearer ')) return false;
  return sameText(header.slice(7), token);
}

async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 10_000) throw new AccountError(413, 'Too large.');
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    throw new AccountError(400, 'Not JSON.');
  }
}

async function find(accounts: Accounts, email: unknown): Promise<Me> {
  const me = await accounts.byEmail(email);
  if (!me) throw new AccountError(404, 'No account with that email.');
  return me;
}

export async function handleAdmin(req: Request, parts: string[], deps: AdminDeps | null, json: Json): Promise<Response> {
  // Unconfigured or wrong token: the same 404, so the routes can't be probed.
  if (!deps || !adminAuthorized(deps.token, req.headers.get('Authorization'))) return json({ error: 'Not found.' }, 404);
  if (req.method !== 'POST' || parts.length !== 3) return json({ error: 'Not found.' }, 404);
  const action = parts[2]!;
  try {
    const b = await body(req);
    const { accounts, billing, backups, index, db } = deps;
    let out: unknown;
    switch (action) {
      case 'lookup': {
        const me = await find(accounts, b.email);
        const sessions = await db.all(
          'SELECT label, created, last_used FROM sessions WHERE account = ? ORDER BY last_used DESC',
          me.account.id,
        );
        const list = await backups.list(me);
        out = {
          account: me.account,
          purchases: await billing.purchasesOf(me.account.id),
          sessions: sessions.map((s) => ({ label: s.label, created: s.created, lastUsed: s.last_used })),
          rooms: await index.roomsOf(me.account.id),
          backup: {
            songs: list.songs.filter((s) => !s.deleted).length,
            deleted: list.songs.filter((s) => s.deleted).length,
            takes: list.takes.length,
            used: list.used,
            quota: list.quota,
          },
        };
        break;
      }
      case 'grant': {
        const me = await find(accounts, b.email);
        if (b.product !== 'pro' && b.product !== 'bands') throw new AccountError(400, 'product must be pro or bands.');
        const days = typeof b.days === 'number' && b.days > 0 && b.days <= 3660 ? b.days : 365;
        const until = b.product === 'bands' ? Date.now() + days * 24 * 3600_000 : null;
        const purchase = await billing.grant(me.account.id, b.product, until);
        out = { purchase, account: (await accounts.byEmail(me.account.email))!.account };
        break;
      }
      case 'revoke': {
        const me = await find(accounts, b.email);
        if (b.product !== 'pro' && b.product !== 'bands') throw new AccountError(400, 'product must be pro or bands.');
        const changed = await billing.revoke(me.account.id, b.product);
        out = { changed, account: (await accounts.byEmail(me.account.email))!.account };
        break;
      }
      case 'export': {
        const me = await find(accounts, b.email);
        out = { ...(await accounts.exportData(me)), ...((await deps.exportRooms?.(me.account.id)) ?? {}) };
        break;
      }
      case 'delete': {
        const me = await find(accounts, b.email);
        if (typeof b.confirm !== 'string' || b.confirm.trim().toLowerCase() !== me.account.email)
          throw new AccountError(400, 'Repeat the email in confirm to delete.');
        await accounts.removeAccount(me, () => deps.deletingRooms(me.account.id));
        out = { ok: true };
        break;
      }
      case 'counts': {
        if (!deps.counts) return json({ error: 'Not found.' }, 404);
        out = await deps.counts(b.weeks);
        break;
      }
      default:
        return json({ error: 'Not found.' }, 404);
    }
    console.log(`admin ${action}`);
    return json(out);
  } catch (e) {
    if (e instanceof AccountError) return json({ error: e.message }, e.status);
    if (e instanceof Error && /^Bands needs/.test(e.message)) return json({ error: e.message }, 400);
    console.log(`admin ${action} failed`);
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}
