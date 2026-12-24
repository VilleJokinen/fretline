# Security review: sync server and the app code that talks to it

Reviewed 2026-12-22, before the first deploy. Scope: everything in `apps/sync` that faces the internet (accounts, sign-in codes, sessions, entitlements, band rooms, invites, takes, notes, the Polar webhook, cloud backup, admin routes, health), and the desktop and browser app code that calls it (`apps/desktop/src/account`, `apps/desktop/src/shared`, the Tauri config, capabilities and commands). Open pull requests were read but not reviewed in full. Where a finding touches one, it is noted on that PR.

Findings are ranked by severity. A fixed finding is described in full. An open finding has only a one-line summary here; its details go into the pull request that fixes it.

## Summary

| #   | Severity | Finding                                                                                          | Status                                  |
| --- | -------- | ------------------------------------------------------------------------------------------------ | --------------------------------------- |
| 1   | Critical | Any invite let its holder take over an existing member, the owner included                       | Fixed (#252)                            |
| 2   | High     | Sign-in code tries and rate limits didn't hold under parallel requests; IPv6 counted per address | Fixed (#253)                            |
| 3   | High     | Room routes ran without accounts when accounts couldn't load                                     | Fixed (#254)                            |
| 4   | Medium   | Anyone with enough addresses can use up the whole server's daily sign-in mail                    | Fixed (#402)                            |
| 5   | Medium   | GDPR delete leaves the member's takes, notes and edit authorship in band rooms                   | Open: needs a policy decision           |
| 6   | Medium   | Deleted accounts survive in backups and could come back with a restore                           | Open: noted on #213                     |
| 7   | Medium   | A room's allowed size is larger than a Durable Object can store                                  | Fixed (#403)                            |
| 8   | Low      | API responses didn't say `nosniff`; uploaded audio is served from the API origin                 | Fixed (#256)                            |
| 9   | Low      | The desktop CSP allows connections to any `*.workers.dev` host and any localhost port            | Accepted: stays for self-hosted servers |
| 10  | Low      | WebSockets that never say hello stay open                                                        | Fixed (#404)                            |
| 11  | Low      | Rate-limit keys hashed email addresses without a salt                                            | Fixed (#263)                            |
| 12  | Low      | Dependencies with known advisories                                                               | Fixed (#260), some accepted             |

Checked and found sound: SQL injection, CORS, webhook signatures and idempotency, entitlement signatures, token storage, logging, secrets in the repository and its history, the Tauri capabilities and commands, and the authorization of room, takes, notes, backup and admin routes. See [What was checked](#what-was-checked).

## Fixed

### 1. Any invite let its holder take over an existing member (critical, #252)

`Room.join()` looked up the profile id sent with the join. When a member with that id already existed, it gave the caller a new device key **for that member**, with that member's role. Every member sees every profile id, in the members list and the WebSocket `welcome`. So anyone with any invite, a viewer invite included, could join with the owner's profile id and become the owner: delete the room, remove members, hand the room to themselves.

With accounts on, the only check was that the existing member wasn't tied to a _different_ account. Members of rooms made before accounts are tied to none, so they were all exposed for the 90-day legacy grace. A server without accounts had no check at all.

Fix: a join whose profile id is already in the room is refused (409). The same account on a new device still gets its member back, matched by account. A member from before accounts links from the device they joined with.

### 2. Sign-in codes could be guessed many times over (high, #253)

A code allows five wrong tries. But `useCode()` read `tries`, compared the code and wrote `tries + 1` back as separate D1 statements, and every rate limit had the same read-then-write shape. A burst of parallel guesses all saw the same count. The per-IP verify limit counted each IPv6 address separately, so one /64 gave an attacker an effectively unlimited supply of addresses. The result was hundreds of guesses per mailed code against a 6-digit code, for any email address. The right code could also be used by two requests at once.

Fix: a try is spent atomically before comparing (`UPDATE … SET tries = tries + 1 WHERE … AND tries < 5 RETURNING`). The code is deleted by its hash, so only one request can use it. Rate limits count first with `INSERT … ON CONFLICT DO UPDATE … RETURNING n` and refuse when over. IPv6 counts per /64. The caller's own IP limit is checked before the per-address limits, so a refused caller can't use up a victim's codes. Tests run the guesses through a database that finishes calls in random order.

### 3. Room routes ran without accounts when accounts couldn't load (high, #254)

The Worker loaded accounts for room calls with `accountsFor(env).catch(() => null)`. With the accounts database bound, that throws only when the `ENTITLEMENT_KEY` secret is missing, and the `null` then ran every room call under the rules of a server **without** accounts. Anyone could make rooms (no Bands check), and joins needed no account. One forgotten secret at deploy or key rotation would have opened the paid server, with nothing else visibly wrong.

Fix: room calls answer 503 when accounts are configured but can't load.

### 8. No `nosniff` on API responses (low, #256)

Takes are audio that members upload, served back from the API's own origin as `audio/wav`. Nothing told browsers not to sniff it. Every response now carries `X-Content-Type-Options: nosniff`, a sandboxing CSP with `frame-ancestors 'none'`, `Referrer-Policy: no-referrer` and `Cross-Origin-Resource-Policy: cross-origin`.

### 11. Unsalted email hashes in rate-limit keys (low, #263)

The per-address sign-in limits keyed their D1 counters on a bare SHA-256 of the email address. Anyone with a copy of the database could confirm which addresses had asked for codes by hashing guesses. The keys now use the same server salt as the IP keys.

### 12. Dependencies (#260)

`bun audit` and `cargo audit`, 2026-12-22:

| Package            | Advisory                                                      | Where                              | Done                                                                                                                                           |
| ------------------ | ------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| serde_json 1.0.154 | RUSTSEC-2026-0649, -0650, -0659                               | desktop                            | → 1.0.157                                                                                                                                      |
| serde 1.0.229      | yanked                                                        | desktop                            | → 1.0.230                                                                                                                                      |
| tmp 0.0.33         | GHSA-ph9p-34f9-6g65, GHSA-7c78-jf6q-g5cm                      | MCP bundle CLI (build only)        | override → 0.2.7                                                                                                                               |
| css-what 7.0.0     | GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff | site build (svgo)                  | override → 8.1.0                                                                                                                               |
| zod 3.25.76        | GHSA-mrhx-c7xc-m3w5                                           | `@anthropic-ai/mcpb` (build only)  | accepted: no fixed 3.x, mcpb needs v3, and it only validates our own manifest                                                                  |
| time 0.3.41        | RUSTSEC-2026-0009                                             | desktop, via tauri (cookie, plist) | accepted: tract-onnx 0.21 pins `time < 0.3.42`; tract 0.23 is the planned way out (see `Cargo.toml`). The app parses no untrusted time strings |
| quick-xml 0.38.4   | RUSTSEC-2026-0194, -0195                                      | desktop, via plist (tauri)         | accepted: needs plist ≥ 1.11, which needs the newer `time`. plist only reads the app's own Info.plist                                          |
| heapless 0.8.0     | unsound warnings                                              | desktop, via flacenc               | goes away with #220, which removes flacenc                                                                                                     |

The server's own dependencies (`@fretline/song-core`, zod 4.6.7) have no open advisories.

## Open

Details for these go into the pull request that fixes each one.

- **Finding 4 (medium).** Fixed in #402: part of the day’s sign-in mail is kept for existing users, with daily limits per network.
- **Finding 5 (medium).** Deleting an account removes the member from its band rooms, but the takes, notes and edit history they made stay with the band. Decide what GDPR delete means for shared band content and say it in the privacy policy.
- **Finding 6 (medium).** Backups (#213) and D1 Time Travel keep deleted accounts for up to 35 days, and a restore could bring one back.
- **Finding 7 (medium).** Fixed in #403: a room holds at most 8 GB of songs and history.
- **Finding 9 (low).** Stays: self-hosted servers live on `*.workers.dev` or localhost, and the app’s script policy runs only its own code.
- **Finding 10 (low).** Fixed in #404: a socket that hasn’t said hello after 30 seconds is closed.

## What was checked

**Authentication and authorization.** Every route in `worker.ts`, `accounts/routes.ts`, `backup/routes.ts`, `admin/admin.ts` and `billing/routes.ts`, and every path of `RoomApi.handle`, `Hub.message` and the Durable Object's `/internal/` paths:

- Room calls need a device key, except `join` (needs an invite, and with accounts a session) and `device` (needs a session whose account is a member).
- The headers only the Worker may set (`X-Room`, `X-Account`, `X-Accounts-On`, `X-Room-Writable`) are stripped from client requests before forwarding.
- `/internal/` paths can't be reached from outside: the Worker forwards only paths under `/api/rooms`.
- Owner-only actions (delete room, invites list and revoke, transfer, remove others) check the role. Viewers can't edit, add songs or takes, or invite.
- Backup and admin calls are scoped to the session's or the looked-up account. The admin token is compared in constant time, and every admin failure answers 404.

**Insecure direct object references.** Room ids are Durable Object ids. Knowing one gives nothing without a device key or an invite. Takes live in R2 under `<room id>/<song>/<take>.wav`, where the room id comes from the Durable Object itself, never from the request. Backups live under `backup/<account id>/…`, with the account taken from the session. Song, take and note ids are checked against fixed patterns before they reach a key or a query.

**Sign-in codes and enumeration.** Codes are 6 digits from `crypto.getRandomValues` with rejection sampling, stored as SHA-256 of email and code, expire after 10 minutes, and allow 5 tries (finding 2). "Send code" answers the same whether or not an account exists. The verify errors don't reveal whether an account exists either: a code is mailed to any valid address.

**Sessions and tokens.** Session tokens are 32 random bytes, stored only as SHA-256 hashes, and dropped after 180 days unused (no absolute limit, which is a deliberate choice in docs/28). At most 20 sessions per account. On the desktop the token sits in Windows Credential Manager under two fixed names; the browser build keeps it in `localStorage`. The app sends the session only to the server the account lives on, never to the server named in an invite link. Request logs carry a route template, method, status and time, never ids, emails, headers or bodies.

**Entitlement certificates.** Ed25519 over the base64url payload. The app trusts only the public keys built into it (`TRUSTED_KEYS`, by key id) and checks that the certificate's `sub` is the signed-in account. Dev builds also trust the dev server's key. Key rotation works by key id: ship a release that trusts the next key before the server signs with it. By design (docs/28), a certificate works offline indefinitely, is not bound to a device, and judges Bands by the local clock. The server enforces Bands itself for everything that matters: rooms, and backup writes.

**Polar webhook.** Standard Webhooks HMAC-SHA256 with constant-time compare, both of Polar's secret formats, ±5 minutes on the timestamp, and a 256 KB body cap. Each `webhook-id` is handled once, older `modified_at` updates are ignored, and entitlements are recomputed from all purchases, so a replay or reordering changes nothing. The email fallback only ever grants to whoever proves the address by sign-in code.

**Input validation and size limits.** Bodies are capped: 10 KB for accounts and admin, 256 KB for the webhook, 30 MB for rooms, and a 10 MB song plus base64 for backup. Take uploads need a `Content-Length` and are streamed to R2 through a `FixedLengthStream` of that size, at most 90 MB. Song ops pass song-core's `validOp`, with batch, song, log, note, member, invite and take limits. Profiles, carets, notes and take metadata are rebuilt from known fields only.

**SQL.** Every query in the Durable Object and in D1 uses bound parameters. The only interpolated identifiers are fixed table names in `deleteAll`.

**CORS.** Only the origins in `ALLOWED_ORIGINS` get CORS headers. Production lists no localhost origins (#246). Billing and admin send no CORS headers at all. Authentication is by bearer token, never cookies, so an allowed origin can't act for a user without their token.

**GDPR.** Account delete removes sessions, codes, the account row, cloud backup rows and R2 objects, and the account's room memberships (ownership passes on, or the room is deleted with its takes). Purchases keep their Polar ids without an account. Findings 5 and 6 cover what is left.

**Desktop app.** The CSP allows scripts only from the app itself (`'self'` plus `'wasm-unsafe-eval'`), so injected HTML can't run script. The capability file grants only core window permissions. The app's own commands check what they are given: account secrets are limited to two names, opened pages must be `https://`, mail links must be `mailto:`, and exports go only to folders the app made. Invite links are parsed strictly (room id is 64 hex characters, token is base64url), so they can't steer requests to other paths.

**Secrets.** No keys, tokens or webhook secrets are in the repository or its history. The only secret-shaped string is a test fixture (`whsec_legacyformatsecret…`). `.dev.vars` is git-ignored and `.dev.vars.example` holds no values.
