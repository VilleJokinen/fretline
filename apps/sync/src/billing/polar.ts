// Polar webhook events → purchase updates (E3). Polar is the merchant of record; it sends
// `{ type, timestamp, api_version, data }` with `data` an Order, Subscription or Refund.
//
// - Pro: a one-time order (`billing_reason: "purchase"`). `order.paid` → paid; `order.refunded`
//   with `status: "refunded"` → refunded (a partial refund keeps Pro).
// - Bands: a subscription. `subscription.active`/`.updated`/`.uncanceled` (renewals arrive as
//   `.updated` with a new `current_period_end`) → active until the period end; `.canceled` → stays
//   until the period end; `.past_due` → keeps the period end, the 7-day grace covers retries;
//   `.revoked` → ends now.
// - `refund.created`/`.updated` with `status: "succeeded"` and `revoke_benefits` → refunded.
//
// Products are recognised by id (`POLAR_PRODUCTS`, "uuid=pro,uuid=bands") or by the product's
// metadata `entitlement: "pro" | "bands"` set in Polar's dashboard. Accounts are found by the
// checkout's `external_customer_id` (the customer's `external_id`), then `account_id` in the
// order/subscription or customer metadata, then the Polar customer seen before, then the email.

import type { Billing, Product, PurchaseStatus, PurchaseUpdate } from './billing.ts';

type Obj = Record<string, unknown>;

export interface PolarEvent {
  type: string;
  timestamp?: string;
  data: Obj;
}

export type Outcome =
  | 'linked'
  | 'unlinked'
  | 'stale'
  | 'ignored:type'
  | 'ignored:product'
  | 'ignored:status'
  | 'ignored:subscription-order'
  | 'refund:applied'
  | 'refund:kept'
  | 'refund:unknown-order';

const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 200 ? v : null);

function ms(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

export function parseProducts(spec: string | undefined): Map<string, Product> {
  const out = new Map<string, Product>();
  for (const part of (spec ?? '').split(',')) {
    const [id, kind] = part.split('=').map((s) => s.trim());
    if (id && (kind === 'pro' || kind === 'bands')) out.set(id, kind);
  }
  return out;
}

function productOf(data: Obj, products: Map<string, Product>): Product | null {
  const product = obj(data.product);
  const id = str(data.product_id) ?? str(product.id);
  if (id && products.has(id)) return products.get(id)!;
  const ent = obj(product.metadata).entitlement;
  return ent === 'pro' || ent === 'bands' ? ent : null;
}

/** Owner hints from an Order or Subscription. */
function owner(data: Obj): Pick<PurchaseUpdate, 'account' | 'accountHints' | 'customer' | 'email'> {
  const c = obj(data.customer);
  return {
    account: str(c.external_id),
    accountHints: [obj(data.metadata).account_id, obj(c.metadata).account_id].filter((x): x is string => typeof x === 'string'),
    customer: str(data.customer_id) ?? str(c.id),
    email: str(c.email),
  };
}

function modified(ev: PolarEvent): number {
  return ms(ev.data.modified_at) ?? ms(ev.timestamp) ?? ms(ev.data.created_at) ?? 0;
}

function subscriptionStatus(type: string, data: Obj): PurchaseStatus | null {
  if (type === 'subscription.revoked') return 'revoked';
  switch (data.status) {
    case 'active':
    case 'trialing':
      return data.cancel_at_period_end === true ? 'canceled' : 'active';
    case 'past_due':
      return 'past_due';
    case 'canceled':
      // Canceled at period end keeps access until then; ended means gone.
      return str(data.ended_at) ? 'revoked' : 'canceled';
    case 'unpaid':
    case 'incomplete_expired':
      return 'revoked';
    default:
      // incomplete, paused, trial_ended…: nothing paid for yet, or nothing to grant.
      return null;
  }
}

export async function handlePolarEvent(ev: PolarEvent, billing: Billing, products: Map<string, Product>, now: number): Promise<Outcome> {
  const data = ev.data;
  const type = ev.type;

  if (type.startsWith('order.')) {
    if (type === 'order.created') return 'ignored:status';
    if (str(data.subscription_id) || (data.billing_reason && data.billing_reason !== 'purchase')) return 'ignored:subscription-order';
    const product = productOf(data, products);
    if (product !== 'pro') return 'ignored:product';
    const id = str(data.id);
    if (!id) return 'ignored:status';
    let status: PurchaseStatus;
    if (data.status === 'refunded') status = 'refunded';
    else if (data.status === 'paid' || data.status === 'partially_refunded' || data.paid === true) status = 'paid';
    else return 'ignored:status';
    return billing.apply({ id, product, status, periodEnd: null, modified: modified(ev), ...owner(data) });
  }

  if (type.startsWith('subscription.')) {
    const product = productOf(data, products);
    if (product !== 'bands') return 'ignored:product';
    const id = str(data.id);
    const status = subscriptionStatus(type, data);
    if (!id || !status) return 'ignored:status';
    const end = ms(data.current_period_end) ?? ms(data.ends_at);
    const periodEnd = status === 'revoked' ? Math.min(ms(data.ended_at) ?? now, end ?? now) : (end ?? now);
    return billing.apply({ id, product, status, periodEnd, modified: modified(ev), ...owner(data) });
  }

  if (type === 'refund.created' || type === 'refund.updated') {
    const order = str(data.order_id);
    if (!order) return 'refund:unknown-order';
    if (data.status !== 'succeeded' || data.revoke_benefits !== true) return 'refund:kept';
    const p = await billing.purchase(order);
    if (!p) return 'refund:unknown-order';
    if (p.product !== 'pro') return 'refund:kept'; // Bands ends through subscription.revoked.
    await billing.setStatus(order, 'refunded', modified(ev));
    return 'refund:applied';
  }

  return 'ignored:type';
}

export function parseEvent(text: string): PolarEvent | null {
  try {
    const v = JSON.parse(text) as unknown;
    const o = obj(v);
    if (typeof o.type !== 'string' || !o.data || typeof o.data !== 'object') return null;
    return { type: o.type, timestamp: typeof o.timestamp === 'string' ? o.timestamp : undefined, data: obj(o.data) };
  } catch {
    return null;
  }
}
