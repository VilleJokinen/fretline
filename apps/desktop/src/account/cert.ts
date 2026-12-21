// Checking entitlement certificates offline (docs/28 §5). The server signs them with Ed25519
// (apps/sync/src/accounts/cert.ts); the app holds only the public keys.

export interface CertPayload {
  v: 1;
  kid: string;
  sub: string;
  email: string;
  pro: boolean;
  bandsUntil: number | null;
  ver: number;
  iat: number;
  refreshAfter: number;
}

/**
 * Public keys (raw Ed25519, base64url) trusted in every build, by key id. Empty until the
 * production key is made (`bun apps/sync/scripts/entitlement-key.ts`); until then only dev builds,
 * which trust their server's key, can see Pro.
 */
export const TRUSTED_KEYS: Readonly<Record<string, string>> = {};

function unb64url(s: string): Uint8Array<ArrayBuffer> {
  const t = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(t.length));
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
}

/** Read the payload without checking it (to know its key id or refresh time). */
export function peekCert(cert: string): CertPayload | null {
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64url(cert.split('.')[0] ?? ''))) as CertPayload;
    return p && p.v === 1 && typeof p.sub === 'string' ? p : null;
  } catch {
    return null;
  }
}

/** The payload if the signature checks out with a trusted key, else null. */
export async function verifyCert(cert: string, keys: Readonly<Record<string, string>>): Promise<CertPayload | null> {
  const [p, s, extra] = cert.split('.');
  if (!p || !s || extra !== undefined) return null;
  const payload = peekCert(cert);
  const pub = payload ? keys[payload.kid] : undefined;
  if (!payload || !pub) return null;
  try {
    const key = await crypto.subtle.importKey('raw', unb64url(pub), { name: 'Ed25519' }, false, ['verify']);
    return (await crypto.subtle.verify({ name: 'Ed25519' }, key, unb64url(s), new TextEncoder().encode(p))) ? payload : null;
  } catch {
    return null;
  }
}
