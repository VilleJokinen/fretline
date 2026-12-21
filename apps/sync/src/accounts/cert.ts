// Entitlement certificates (docs/28 §5): a JSON payload and an Ed25519 signature, both base64url,
// joined by ".". The app checks them offline with the public key; only the server holds the private
// key (the ENTITLEMENT_KEY secret, PKCS#8 base64url). `bun apps/sync/scripts/entitlement-key.ts`
// makes a key pair.

export interface CertPayload {
  v: 1;
  kid: string;
  sub: string;
  email: string;
  pro: boolean;
  bandsUntil: number | null;
  ver: number;
  iat: number;
  /** The app asks for a fresh certificate when online after this time. Pro never expires. */
  refreshAfter: number;
}

export const CERT_REFRESH_MS = 7 * 24 * 3600_000;

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64url(s: string): Uint8Array<ArrayBuffer> {
  const t = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(t.length));
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
}

export interface Signer {
  kid: string;
  key: CryptoKey;
  /** The public key, raw 32 bytes, base64url. */
  publicKey: string;
}

export async function importSigner(kid: string, pkcs8: string): Promise<Signer> {
  const key = await crypto.subtle.importKey('pkcs8', unb64url(pkcs8), { name: 'Ed25519' }, true, ['sign']);
  // The public half is in the JWK form of the private key.
  const jwk = (await crypto.subtle.exportKey('jwk', key)) as JsonWebKey;
  return { kid, key, publicKey: jwk.x! };
}

/** A throwaway key pair (dev servers without ENTITLEMENT_KEY, tests). */
export async function newKeyPair(): Promise<{ privateKey: string; publicKey: string }> {
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as unknown as CryptoKeyPair;
  const priv = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer);
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  return { privateKey: b64url(priv), publicKey: b64url(pub) };
}

export async function signCert(signer: Signer, payload: CertPayload): Promise<string> {
  const p = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, signer.key, new TextEncoder().encode(p));
  return `${p}.${b64url(new Uint8Array(sig))}`;
}
