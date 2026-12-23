// Makes the Ed25519 key pair for entitlement certificates (docs/28 §5). Run once, by Ville:
//   bun apps/sync/scripts/entitlement-key.ts
// Put the private key in the Worker (`bunx wrangler@4.173.1 secret put ENTITLEMENT_KEY --env <env>`), never in
// git, and the public key in the app's TRUSTED_KEYS (apps/desktop/src/account/cert.ts).

import { newKeyPair } from '../src/accounts/cert.ts';

const { privateKey, publicKey } = await newKeyPair();
console.log(`Private key (ENTITLEMENT_KEY secret, keep it secret):\n${privateKey}\n`);
console.log(`Public key (for the app):\n${publicKey}`);
