// POST /api/billing/polar: Polar's webhook (E3). Checks the Standard Webhooks signature with the
// POLAR_WEBHOOK_SECRET secret, handles each event id once, and answers 202 so Polar stops retrying.
// A server error answers 500 without recording the event, so Polar's retry runs it again.
// Logs carry the event type and outcome only: never the body, headers, emails or ids.

import { d1, type D1Like } from '../accounts/db.ts';
import { Billing } from './billing.ts';
import { handlePolarEvent, parseEvent, parseProducts } from './polar.ts';
import { verifyWebhook } from './webhook.ts';

export interface BillingEnv {
  ACCOUNTS?: D1Like;
  /** The endpoint's secret as Polar shows it (`whsec_…`). Without it the webhook answers 503. */
  POLAR_WEBHOOK_SECRET?: string;
  /** Product ids → entitlement: "uuid=pro,uuid=bands". Product metadata `entitlement` also works. */
  POLAR_PRODUCTS?: string;
}

const MAX_BODY = 256 * 1024;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function handleBilling(req: Request, parts: string[], env: BillingEnv, now = Date.now()): Promise<Response> {
  if (parts[2] !== 'polar' || parts.length !== 3) return json({ error: 'Not found.' }, 404);
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (!env.ACCOUNTS) return json({ error: 'This server has no accounts.' }, 404);
  if (!env.POLAR_WEBHOOK_SECRET) return json({ error: 'Webhook not configured.' }, 503);
  if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BODY) return json({ error: 'Too large.' }, 413);
  const text = await req.text();
  if (text.length > MAX_BODY) return json({ error: 'Too large.' }, 413);

  const check = await verifyWebhook(env.POLAR_WEBHOOK_SECRET, req.headers, text, now);
  if (!check.ok) {
    console.log(`polar webhook refused: ${check.reason}`);
    return json({ error: 'Bad signature.' }, 403);
  }
  const ev = parseEvent(text);
  if (!ev) return json({ error: 'Not an event.' }, 400);

  try {
    const billing = new Billing(d1(env.ACCOUNTS), () => now);
    if (await billing.seen(check.id)) return json({ ok: true, duplicate: true }, 202);
    const outcome = await handlePolarEvent(ev, billing, parseProducts(env.POLAR_PRODUCTS), now);
    // Not remembered for a product this server doesn't know: once POLAR_PRODUCTS is right, Polar's
    // "redeliver" (the same id) must count, or the buyer never gets what they paid for.
    if (outcome !== 'ignored:product') await billing.markSeen(check.id, ev.type, outcome);
    console.log(`polar webhook ${ev.type.slice(0, 40)}: ${outcome}`);
    return json({ ok: true, outcome }, 202);
  } catch {
    console.log('polar webhook failed');
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}
