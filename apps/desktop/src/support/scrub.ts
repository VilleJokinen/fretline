/**
 * Removes personal data from diagnostics text before it is stored or shown (docs/29 §3).
 * The Rust shell has the same rules (src-tauri/src/diag.rs); test/scrub-cases.json is run
 * against both, so keep them in step.
 */

/** Values the app holds that must never appear, e.g. the session token and the signed-in email. */
const secrets = new Set<string>();

/** Register a value to be replaced wherever it appears. Short values are ignored (too many false hits). */
export function registerSecret(value: string | null | undefined): void {
  if (value && value.length >= 6) secrets.add(value);
}

/** For tests. */
export function clearSecrets(): void {
  secrets.clear();
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

const RULES: [RegExp, string | ((m: string) => string)][] = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>'],
  [/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <token>'],
  [/([?&#;](?:i|token|key|code|secret|session|sig|auth)=)[^&#\s"'<>]+/gi, '$1<token>'],
  [/("(?:token|key|secret|session|cert|password|authorization)"\s*:\s*")[^"]*"/gi, '$1<token>"'],
  [/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/"'<>:\r\n]+([\\/])/gi, '$1<user>$2'],
  [/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"'<>:]+/gi, '$1<user>'],
  [/(\/(?:Users|home)\/)[^/\s"'<>:]+/g, '$1<user>'],
  // Long opaque runs (base64url, hex) that contain a digit: tokens, keys, room ids. ULIDs stay.
  [/[A-Za-z0-9_-]{24,}/g, (m) => (ULID.test(m) || !/\d/.test(m) ? m : '<token>')],
];

export function scrub(text: string): string {
  let out = text;
  for (const s of secrets) out = out.split(s).join(s.includes('@') ? '<email>' : '<token>');
  for (const [re, to] of RULES) out = typeof to === 'string' ? out.replace(re, to) : out.replace(re, to);
  return out;
}
