// Sends a signed test purchase to a server on this computer (README, "Run it locally"), so a Pro
// purchase can be tried without Polar. The secret is the one that server has in `.dev.vars`:
//
//   bun scripts/polar-send.ts http://127.0.0.1:8787 you@example.com
//
// It reads POLAR_WEBHOOK_SECRET from the environment, or else from `.dev.vars`.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signWebhook } from '../src/billing/webhook.ts';

const [server, email] = process.argv.slice(2);
if (!server || !email || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(server)) {
  console.error('usage: bun scripts/polar-send.ts <http://127.0.0.1:port> <email>');
  process.exit(2);
}
const vars = join(import.meta.dir, '..', '.dev.vars');
const secret =
  process.env.POLAR_WEBHOOK_SECRET ??
  (existsSync(vars) ? readFileSync(vars, 'utf8').match(/^\s*POLAR_WEBHOOK_SECRET\s*=\s*"?([^"\r\n]+)/m)?.[1] : undefined);
if (!secret) {
  console.error('Put a POLAR_WEBHOOK_SECRET=… line in .dev.vars and restart `bun run dev`.');
  process.exit(2);
}

const now = new Date();
const order = crypto.randomUUID();
const body = JSON.stringify({
  type: 'order.paid',
  timestamp: now.toISOString(),
  data: {
    id: order,
    created_at: now.toISOString(),
    modified_at: now.toISOString(),
    status: 'paid',
    billing_reason: 'purchase',
    customer_id: crypto.randomUUID(),
    customer: { email },
    product_id: crypto.randomUUID(),
    product: { metadata: { entitlement: 'pro' } },
  },
});
const id = `msg_${order}`;
const ts = Math.floor(now.getTime() / 1000);
const res = await fetch(`${server.replace(/\/$/, '')}/api/billing/polar`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'webhook-id': id,
    'webhook-timestamp': String(ts),
    'webhook-signature': await signWebhook(secret, id, ts, body),
  },
  body,
});
console.log(`${res.status} ${await res.text()}`);
process.exit(res.status === 202 ? 0 : 1);
