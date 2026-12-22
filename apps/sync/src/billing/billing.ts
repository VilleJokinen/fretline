// Purchases and the entitlements they give (docs/28 §2, E3). Polar webhooks and manual grants
// both land in `purchases`; an account's `pro` and `bands_until` are always recomputed from its
// purchases, so replaying, reordering or repeating events gives the same result.
//
// Product → entitlement: Pro is a one-time order, Bands a subscription. `bands_until` is the end of
// the paid period; the 7-day grace after it (Polar's payment retries) is applied where Bands is
// checked (`ROOM_LIMITS.bandsGraceMs` in accounts/rooms.ts), not stored here.

import { SCHEMA, type Db, type DbRow, type Stmt } from '../accounts/db.ts';

export const BILLING_SCHEMA = [
  // Webhook deliveries already handled, by `webhook-id` (the same on every retry).
  `CREATE TABLE IF NOT EXISTS polar_events (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    outcome TEXT NOT NULL,
    received INTEGER NOT NULL
  )`,
  // Who a purchase belongs to on Polar's side. `email` is kept only while the purchase has no
  // account, so it can be claimed when that address signs in; it is cleared once linked.
  `CREATE TABLE IF NOT EXISTS purchase_links (
    purchase TEXT PRIMARY KEY,
    customer TEXT,
    email TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS purchase_links_email ON purchase_links (email)',
  'CREATE INDEX IF NOT EXISTS purchase_links_customer ON purchase_links (customer)',
  'CREATE INDEX IF NOT EXISTS purchases_account ON purchases (account)',
];

export type Product = 'pro' | 'bands';
/** pro: paid | refunded. bands: active | canceled (ends at period end) | past_due | revoked. */
export type PurchaseStatus = 'paid' | 'refunded' | 'active' | 'canceled' | 'past_due' | 'revoked';

export interface PurchaseUpdate {
  id: string;
  product: Product;
  status: PurchaseStatus;
  periodEnd: number | null;
  /** When the source last changed (Polar's `modified_at`); older updates are ignored. */
  modified: number;
  /** Who it belongs to, strongest first. */
  account?: string | null;
  accountHints?: string[];
  customer?: string | null;
  email?: string | null;
}

export interface Purchase {
  id: string;
  account: string | null;
  product: Product;
  status: PurchaseStatus;
  periodEnd: number | null;
  updated: number;
}

const DAY = 24 * 3600_000;
/** Handled webhook ids are kept this long; Polar retries for well under a day. */
export const EVENT_KEEP_MS = 30 * DAY;

const toPurchase = (r: DbRow): Purchase => ({
  id: r.id as string,
  account: (r.account as string | null) ?? null,
  product: r.product as Product,
  status: r.status as PurchaseStatus,
  periodEnd: (r.period_end as number | null) ?? null,
  updated: r.updated as number,
});

export function normalBillingEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const e = v.trim().toLowerCase();
  return e.length > 0 && e.length <= 254 && e.includes('@') ? e : null;
}

export class Billing {
  private ready: Promise<void> | null = null;

  constructor(
    private readonly db: Db,
    private readonly now: () => number = () => Date.now(),
  ) {}

  schema(): Promise<void> {
    this.ready ??= this.db.batch([...SCHEMA, ...BILLING_SCHEMA].map((q): Stmt => [q])).catch((e) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }

  // ── Webhook idempotency ────────────────────────────────────────────────────────────────────

  async seen(eventId: string): Promise<boolean> {
    await this.schema();
    return (await this.db.all('SELECT 1 FROM polar_events WHERE id = ?', eventId)).length > 0;
  }

  async markSeen(eventId: string, type: string, outcome: string): Promise<void> {
    await this.db.run(
      'INSERT INTO polar_events (id, type, outcome, received) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING',
      eventId,
      type.slice(0, 60),
      outcome.slice(0, 60),
      this.now(),
    );
  }

  // ── Purchases ──────────────────────────────────────────────────────────────────────────────

  async purchase(id: string): Promise<Purchase | null> {
    await this.schema();
    const r = (await this.db.all('SELECT * FROM purchases WHERE id = ?', id))[0];
    return r ? toPurchase(r) : null;
  }

  async purchasesOf(account: string): Promise<Purchase[]> {
    await this.schema();
    return (await this.db.all('SELECT * FROM purchases WHERE account = ? ORDER BY updated', account)).map(toPurchase);
  }

  private async accountExists(id: unknown): Promise<string | null> {
    if (typeof id !== 'string' || !/^[a-z2-7]{16}$/.test(id)) return null;
    return (await this.db.all('SELECT id FROM accounts WHERE id = ?', id)).length ? id : null;
  }

  /** The account a purchase belongs to: as stored, else by id hints, Polar customer, then email. */
  private async resolve(u: PurchaseUpdate, existing: Purchase | null): Promise<string | null> {
    if (existing?.account) return existing.account;
    for (const hint of [u.account, ...(u.accountHints ?? [])]) {
      const a = await this.accountExists(hint);
      if (a) return a;
    }
    if (u.customer) {
      const r = await this.db.all(
        'SELECT p.account FROM purchase_links l JOIN purchases p ON p.id = l.purchase WHERE l.customer = ? AND p.account IS NOT NULL LIMIT 1',
        u.customer,
      );
      if (r[0]) return r[0].account as string;
    }
    const email = normalBillingEmail(u.email);
    if (email) {
      const r = await this.db.all('SELECT id FROM accounts WHERE email = ?', email);
      if (r[0]) return r[0].id as string;
    }
    return null;
  }

  /**
   * Record a purchase change and recompute the owner's entitlements. Returns what happened:
   * 'stale' (older than what is stored), 'linked' or 'unlinked' (no account yet).
   */
  async apply(u: PurchaseUpdate): Promise<'stale' | 'linked' | 'unlinked'> {
    await this.schema();
    const existing = await this.purchase(u.id);
    if (existing && existing.updated > u.modified) return 'stale';
    // A refunded Pro stays refunded: only a manual grant gives it back.
    const status = existing?.product === 'pro' && existing.status === 'refunded' ? 'refunded' : u.status;
    const account = await this.resolve(u, existing);
    const email = account ? null : normalBillingEmail(u.email);
    await this.db.batch([
      [
        `INSERT INTO purchases (id, account, product, status, period_end, updated) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET account = excluded.account, status = excluded.status,
           period_end = excluded.period_end, updated = excluded.updated`,
        u.id,
        account,
        existing?.product ?? u.product,
        status,
        u.periodEnd,
        u.modified,
      ],
      [
        `INSERT INTO purchase_links (purchase, customer, email) VALUES (?, ?, ?)
         ON CONFLICT (purchase) DO UPDATE SET customer = COALESCE(excluded.customer, customer), email = excluded.email`,
        u.id,
        u.customer ?? null,
        email,
      ],
    ]);
    if (existing?.account && existing.account !== account) await this.recompute(existing.account);
    if (account) await this.recompute(account);
    return account ? 'linked' : 'unlinked';
  }

  /** A purchase's status changes without a full update (a refund naming the order). */
  async setStatus(id: string, status: PurchaseStatus, modified: number): Promise<boolean> {
    const p = await this.purchase(id);
    if (!p) return false;
    await this.db.run('UPDATE purchases SET status = ?, updated = MAX(updated, ?) WHERE id = ?', status, modified, id);
    if (p.account) await this.recompute(p.account);
    return true;
  }

  /** On sign-in: purchases made with this email before the account existed become its own. */
  async claim(account: string, emailIn: string): Promise<number> {
    await this.schema();
    const email = normalBillingEmail(emailIn);
    if (!email) return 0;
    const ids = (
      await this.db.all(
        'SELECT l.purchase FROM purchase_links l JOIN purchases p ON p.id = l.purchase WHERE l.email = ? AND p.account IS NULL',
        email,
      )
    ).map((r) => r.purchase as string);
    if (!ids.length) return 0;
    await this.db.batch(
      ids.flatMap((id): Stmt[] => [
        ['UPDATE purchases SET account = ? WHERE id = ? AND account IS NULL', account, id],
        ['UPDATE purchase_links SET email = NULL WHERE purchase = ?', id],
      ]),
    );
    await this.recompute(account);
    return ids.length;
  }

  /** Set `pro` and `bands_until` from the account's purchases; bumps `ent_version` on change. */
  async recompute(account: string): Promise<{ pro: boolean; bandsUntil: number | null }> {
    const ps = await this.purchasesOf(account);
    const pro = ps.some((p) => p.product === 'pro' && p.status === 'paid');
    let bandsUntil: number | null = null;
    for (const p of ps) {
      if (p.product !== 'bands' || p.periodEnd === null) continue;
      bandsUntil = Math.max(bandsUntil ?? 0, p.periodEnd);
    }
    const r = (await this.db.all('SELECT pro, bands_until FROM accounts WHERE id = ?', account))[0];
    if (!r) return { pro, bandsUntil };
    if ((r.pro === 1) !== pro || ((r.bands_until as number | null) ?? null) !== bandsUntil) {
      await this.db.run(
        'UPDATE accounts SET pro = ?, bands_until = ?, ent_version = ent_version + 1 WHERE id = ?',
        pro ? 1 : 0,
        bandsUntil,
        account,
      );
    }
    return { pro, bandsUntil };
  }

  /**
   * Support: give Pro, or Bands until a time, by hand. Stored as a purchase (`manual:…`) so the
   * recompute keeps it. Returns the purchase id.
   */
  async grant(account: string, product: Product, until: number | null = null): Promise<string> {
    await this.schema();
    if (product === 'bands' && (until === null || until <= this.now())) throw new Error('Bands needs an end time in the future.');
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    const id = `manual:${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
    await this.db.run(
      'INSERT INTO purchases (id, account, product, status, period_end, updated) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      account,
      product,
      product === 'pro' ? 'paid' : 'active',
      product === 'pro' ? null : until,
      this.now(),
    );
    await this.recompute(account);
    return id;
  }

  /**
   * Support (refund by hand, abuse): take Pro or Bands away now, whatever gave it. Pro purchases
   * become refunded (they stay so); Bands purchases end now. A later Polar renewal can give Bands
   * back, as Polar is where subscriptions are cancelled.
   */
  async revoke(account: string, product: Product): Promise<number> {
    await this.schema();
    const now = this.now();
    const r =
      product === 'pro'
        ? await this.db.run(
            "UPDATE purchases SET status = 'refunded', updated = MAX(updated, ?) WHERE account = ? AND product = 'pro'",
            now,
            account,
          )
        : await this.db.run(
            "UPDATE purchases SET status = 'revoked', period_end = MIN(COALESCE(period_end, ?), ?), updated = MAX(updated, ?) WHERE account = ? AND product = 'bands'",
            now,
            now - 7 * DAY,
            now,
            account,
          );
    await this.recompute(account);
    return r.changes;
  }

  /** Daily: forget old webhook ids. */
  async purge(): Promise<void> {
    await this.schema();
    await this.db.run('DELETE FROM polar_events WHERE received < ?', this.now() - EVENT_KEEP_MS);
  }
}
