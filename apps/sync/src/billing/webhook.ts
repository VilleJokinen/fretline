// Standard Webhooks signatures (https://www.standardwebhooks.com), as Polar sends them: headers
// `webhook-id`, `webhook-timestamp` (seconds) and `webhook-signature` ("v1,<base64 HMAC-SHA256>",
// several separated by spaces while a secret rotates). The signed text is `${id}.${timestamp}.${body}`.
//
// Polar has two key forms, depending on when the endpoint's secret was made (docs: Webhooks →
// Delivery): since 8 Sep 2026 the `whsec_…` secret is a Standard Webhooks secret (base64 after the
// prefix); before that the key is the UTF-8 bytes of the whole `whsec_…` string. Both are tried, as
// Polar's own SDKs do, so the secret is pasted into the Worker exactly as Polar shows it.

export const WEBHOOK_TOLERANCE_S = 5 * 60;

export type WebhookCheck = { ok: true; id: string } | { ok: false; reason: 'headers' | 'timestamp' | 'signature' };

function b64(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const t = atob(s);
    const out = new Uint8Array(new ArrayBuffer(t.length));
    for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function keys(secret: string): Uint8Array<ArrayBuffer>[] {
  const out: Uint8Array<ArrayBuffer>[] = [];
  if (secret.startsWith('whsec_')) {
    const k = b64(secret.slice(6));
    if (k?.length) out.push(k);
  }
  const raw = new TextEncoder().encode(secret);
  out.push(new Uint8Array(raw));
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

async function hmac(key: Uint8Array<ArrayBuffer>, text: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text)));
}

/** Check a delivery. `body` must be the raw request text, unparsed. */
export async function verifyWebhook(secret: string, headers: Headers, body: string, nowMs: number): Promise<WebhookCheck> {
  const id = headers.get('webhook-id');
  const ts = headers.get('webhook-timestamp');
  const sig = headers.get('webhook-signature');
  if (!id || !ts || !sig || id.length > 200 || !/^\d{1,12}$/.test(ts)) return { ok: false, reason: 'headers' };
  if (Math.abs(nowMs / 1000 - Number(ts)) > WEBHOOK_TOLERANCE_S) return { ok: false, reason: 'timestamp' };
  const given = sig
    .split(' ')
    .map((p) => p.split(','))
    .filter(([v, s]) => v === 'v1' && s)
    .map(([, s]) => b64(s!))
    .filter((x): x is Uint8Array<ArrayBuffer> => !!x);
  if (!given.length) return { ok: false, reason: 'signature' };
  const signed = `${id}.${ts}.${body}`;
  for (const key of keys(secret)) {
    const want = await hmac(key, signed);
    if (given.some((g) => sameBytes(g, want))) return { ok: true, id };
  }
  return { ok: false, reason: 'signature' };
}

/** Sign a delivery (tests and the local `polar-send` script). */
export async function signWebhook(secret: string, id: string, tsSeconds: number, body: string): Promise<string> {
  const key = keys(secret)[0]!;
  const mac = await hmac(key, `${id}.${tsSeconds}.${body}`);
  return `v1,${btoa(String.fromCharCode(...mac))}`;
}
