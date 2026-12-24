# 28 — Accounts (design)

Status: decided by Ville 2026-12-21 (section 11); the D1 scope (sections 9 and 10) is built. E3 (the Polar webhook) is built: see `apps/sync/README.md`, Payments.

## In one paragraph

An optional account, signed in with a one-time code sent by email. The free app never asks for one. Pro (one-time purchase) and Bands (yearly or monthly) need one; so does joining a band's shared songs, so a bandmate can get back in from a new computer. Accounts live in the existing sync Worker (`apps/sync`) in a **D1** database in the EU. A signed-in app holds a long-lived session token and a small **signed entitlement** that it can check offline, so Pro keeps working without a network for as long as the user likes. Songs are never behind an account: losing the account, the server or the network can switch off paid features, never anyone's songs.

## Goals and non-goals

- MUST: free app works exactly as today with no account. Nothing that works today requires sign-in after this change.
- MUST: one sign-in flow for the desktop app (Windows, Tauri) and the browser build.
- MUST: Pro keeps working offline after one sign-in, indefinitely.
- MUST: GDPR export and delete from inside the app.
- MUST: leave room for room ownership (D3), quotas (D4) and Polar purchases (E3).
- Non-goal: passwords, social sign-in (Google/GitHub), teams/organisations, 2FA. A one-time code to the email inbox is already a second factor's worth for this product.
- Non-goal: DRM. The app is GPL and anyone can patch out a check. The offline entitlement keeps honest users working; it does not stop a determined copier. Server-side features (Bands, hosted co-op) are what the server can actually enforce.

## 1. Sign-in method

### Recommendation: a 6-digit one-time code

|                                                        | One-time code                            | Magic link                                                                                                                                                                                  |
| ------------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop app                                            | Type the code into the app. Works as-is. | The link opens the default browser, not the app. Needs a custom URL scheme (`tauri-plugin-deep-link`), registry entries, single-instance hand-off, and fails if the mail is read on a phone |
| Browser build                                          | Same flow                                | Works, but signs in the browser that opened the link, which may not be the tab that asked                                                                                                   |
| Mail read on another device                            | Works (read on phone, type on PC)        | Doesn't work                                                                                                                                                                                |
| Mail scanners (Outlook Safe Links, corporate gateways) | Harmless                                 | Pre-fetch links and can use up one-time tokens                                                                                                                                              |
| Phishing resistance                                    | Weaker: a fake site can ask for the code | Slightly better                                                                                                                                                                             |
| Effort                                                 | Small                                    | Medium, plus Windows installer work                                                                                                                                                         |

A code is the only option that works the same in both builds and across devices. The mail can also carry a button for the browser build later (the code in a URL fragment, `#code=…`), but v1 ships the code alone.

### Flow

1. The user enters an email in Settings → Account. The app calls `POST /api/auth/start { email }`.
2. The server answers `202 { ok: true }` whether or not an account exists (no account enumeration), and mails a 6-digit code. The code is valid for **10 minutes** and **5 tries**; a new code replaces the old one.
3. The user types the code. The app calls `POST /api/auth/verify { email, code, device }`. If no account exists for the email, it is created now (sign-up and sign-in are the same flow).
4. The server returns a **session token** and a fresh **entitlement certificate** (section 5).

The mail says what the code is for, that it expires in 10 minutes, and "if you didn't ask for this, ignore this mail". The subject line holds no code (some phones show subjects on the lock screen); the code is in the body.

### New device, sign-out, delete

- **New device or lost computer.** Sign in again with the same email. That is the whole recovery story: the inbox is the credential. Lost access to the inbox means writing to support, and Ville checks by hand (purchase receipts from Polar are the usual proof). There are no recovery questions or backup codes.
- **Sign out.** Revokes this device's session on the server and deletes the token and certificate locally. Works offline too: local data is deleted at once, and the server revoke is retried the next time the app is online (a revoked-later token is harmless, it just expires unused).
- **Sign out everywhere.** In the account screen: revokes every session of the account. For a lost laptop.
- **Delete account.** Needs a fresh code (step 1 with `purpose: 'delete'`), so a stolen session token alone can't delete an account. Deletes everything section 8 lists. Local songs are untouched; local Pro switches off.
- **Change email.** Not in v1; done through support (Ville edits the row). Designed later as "send a code to the new address, verify, swap".

## 2. Data model

All in D1 (section 3). Ids are 16 random lowercase base32 characters, like profile ids. Times are milliseconds since the epoch. Tokens and codes are stored only as SHA-256 hashes, as device keys and invites already are (`room.ts`).

```sql
CREATE TABLE accounts (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,          -- trimmed and lowercased; dots and +tags kept
  created       INTEGER NOT NULL,
  -- Entitlements, set only by the purchase code (E3) or by Ville by hand.
  pro           INTEGER NOT NULL DEFAULT 0,    -- 1 = owns Pro (one-time)
  bands_until   INTEGER,                       -- end of the paid Bands period, NULL = never had it
  ent_version   INTEGER NOT NULL DEFAULT 0     -- bumped on every entitlement change
);

CREATE TABLE sessions (
  hash          TEXT PRIMARY KEY,              -- SHA-256 of the session token
  account       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  label         TEXT NOT NULL,                 -- "Windows app", "Browser (Firefox)": shown in the account screen
  created       INTEGER NOT NULL,
  last_used     INTEGER NOT NULL               -- updated at most once a day
);

CREATE TABLE codes (
  email         TEXT PRIMARY KEY,              -- one live code per email
  hash          TEXT NOT NULL,                 -- SHA-256 of email + code
  purpose       TEXT NOT NULL,                 -- 'signin' | 'delete'
  expires       INTEGER NOT NULL,
  tries         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE rate (                            -- sliding counters for section 7
  k             TEXT NOT NULL,                 -- 'mail:<email hash>', 'ip:<ip hash>', 'day'
  window        INTEGER NOT NULL,              -- start of the window
  n             INTEGER NOT NULL,
  PRIMARY KEY (k, window)
);

-- E3 (built, apps/sync/src/billing): one row per Polar order or subscription, or manual grant.
CREATE TABLE purchases (
  id            TEXT PRIMARY KEY,              -- Polar order/subscription id
  account       TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  product       TEXT NOT NULL,                 -- 'pro' | 'bands'
  status        TEXT NOT NULL,                 -- 'paid' | 'refunded' | 'active' | 'canceled'
  period_end    INTEGER,
  updated       INTEGER NOT NULL
);
```

Entitlements are columns on the account rather than a separate table: there are two of them, and the certificate is built from one row read. `purchases` is the record of why they are set; E3's webhook updates `purchases` and recomputes `pro` / `bands_until` in the same transaction.

### Band membership (D3, designed now, built later)

Rooms stay Durable Objects (their songs, log and live connections don't move). D1 gets the index the account side needs:

```sql
CREATE TABLE rooms (
  id            TEXT PRIMARY KEY,              -- Durable Object id
  owner         TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  created       INTEGER NOT NULL,
  bytes         INTEGER NOT NULL DEFAULT 0     -- D4: storage, reported by the room
);
CREATE TABLE room_members (
  room          TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  account       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  member        TEXT NOT NULL,                 -- the member id inside the room (profile id)
  role          TEXT NOT NULL,                 -- owner | editor | viewer (copy; the room is the source of truth)
  PRIMARY KEY (room, account)
);
```

- **Owner.** Creates the room; needs Bands. The room's quota (D4) and cost count against the owner.
- **Invited members.** Join with an invite link as today, plus a free account. The room's `members` row gains an `account` column. This is what lets a bandmate get back in from a new device: signed in, the app lists the account's rooms (`GET /api/account/rooms`) and asks each room for a new device key with the session, no new invite needed.
- **Owner transfer.** `POST /api/rooms/:room/owner { member }` by the owner, to a member who has an account (and Bands, if the room is over the free size). Swaps roles in the room and `rooms.owner` in D1. If the owner deletes their account without transferring, the room offers the transfer to the longest-standing editor with an account; if nobody takes it in 30 days, the room becomes read-only, then is deleted after a warning (D3 decides the exact steps).
- **Bands lapses.** The room becomes read-only: everyone can still open, play, practise and _make a copy_ of every song. Nothing is deleted while the band can still renew. This keeps the "never locked out of your songs" rule.

## 3. Where it runs

### Recommendation: the existing Worker in `apps/sync`, with D1

**Same Worker, not a sibling.** Rooms will need to check sessions (D3), and the Polar webhook (E3) updates the same accounts. One Worker means one deploy, one domain, one CORS list and direct access to both the rooms and the database. Code goes in `apps/sync/src/accounts/` with its own routes (`/api/auth/*`, `/api/account/*`), so it could be split into a sibling Worker behind a service binding later without changing the API. A sibling Worker now would add a second deploy and a binding for no gain at this size.

**D1, not a Durable Object.**

|                                                             | D1 (`ACCOUNTS` binding)                                                         | One "accounts" Durable Object                                               | A Durable Object per account                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------- |
| Find an account by email                                    | Indexed query                                                                   | Indexed query                                                               | `idFromName(email)`, but email change becomes a move |
| Cross-account queries (Polar by customer, admin, D4 totals) | Yes                                                                             | Yes                                                                         | No                                                   |
| Ville looking things up (support, GDPR requests)            | `wrangler d1 execute` or the dashboard                                          | Only through code                                                           | Only through code                                    |
| Backups                                                     | Time Travel: restore to any minute of the last 30 days, built in                | Point-in-time recovery, 30 days                                             | Same, per object                                     |
| EU data location                                            | `jurisdiction: "eu"` on create                                                  | EU jurisdiction                                                             | EU jurisdiction                                      |
| Throughput                                                  | Fine far past this app's size                                                   | One single-threaded object: fine for thousands of users, a bottleneck later | Scales                                               |
| Code style                                                  | Async (`prepare().bind().run()`)                                                | Same sync SQL as rooms                                                      | Same                                                 |
| Cost                                                        | Free tier: 5M row reads and 100k row writes a day, 5 GB. Workers Paid: far more | DO pricing                                                                  | DO pricing                                           |

D1 is the plain fit for "a table of accounts": global lookups, a console for support, and backups without code. The account logic is written against a small async SQL seam (like `Sql` in `room.ts`, but async), so tests run it on `bun:sqlite` exactly as the room tests do, and the store could move to a Durable Object without rewriting it.

Local development: `wrangler dev` runs D1 locally (SQLite on disk under `.wrangler/`), so nothing outside the machine is needed.

## 4. Email provider

Few users means a few hundred mails a month at most (one per sign-in on a new device). Any of these is free or nearly free at that size. Prices from the providers' pages in December 2026; check them again before signing up.

| Provider                     | Cost at this size                                                                                    | Setup                                                                                                                    | EU / GDPR                                                                                 | Notes                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Cloudflare Email Service** | Included in Workers Paid ($5/month, already planned): 3,000 mails a month, then a small per-mail fee | A `send_email` binding in `wrangler.jsonc`, plus SPF/DKIM records on the sending domain in the same Cloudflare dashboard | Cloudflare is already the processor for everything else; no new data processing agreement | No API key to keep, no second vendor. Newest of the four; confirm it is out of beta and sends to any address on the paid plan |
| Resend                       | Free: 3,000 a month, 100 a day                                                                       | Account, verify domain (DNS), API key as a Worker secret                                                                 | DPA available; check for an EU sending region                                             | Nicest developer experience; the 100/day cap is fine here                                                                     |
| Postmark                     | Free: 100 a month, hard stop; then $15/month for 10,000                                              | Account, domain, API key; manual approval of new accounts                                                                | US-hosted, DPA available                                                                  | Best deliverability reputation; free tier too small for a launch day                                                          |
| Amazon SES                   | About €0.10 per 1,000                                                                                | AWS account, leave the sandbox (manual request), domain, IAM keys, SigV4 signing in the Worker                           | EU regions (Stockholm, Frankfurt)                                                         | Cheapest at volume, most setup                                                                                                |

**Decision: Resend** (Ville, 2026-12-21). Its free plan covers this size and works on the Workers Free plan, so accounts don't wait for Workers Paid. Cloudflare Email Service is the natural move once the account is on Workers Paid (no second vendor, no API key). The code hides the provider behind one interface:

```ts
interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}
```

with two implementations built: `resend` (one `fetch` to its API, key in the `RESEND_API_KEY` secret) and `dev` (keeps mails in memory for tests and prints them in `wrangler dev`, section 9). A `cloudflare` one (the `send_email` binding) is a few lines when wanted. Switching provider is a config change.

Sending domain: a subdomain such as `mail.<product domain>`, so its reputation is separate from personal mail. Plain-text mail (with a minimal HTML copy) keeps it out of spam folders. The product name in the mail comes from config, since the name isn't final.

## 5. Sessions and the offline entitlement

### Two things the app holds

1. **Session token.** 32 random bytes, base64url, the app's login to the account server. Secret. Sent as `Authorization: Bearer <token>`, never in a URL. Valid until signed out, or after **180 days without use** (any call refreshes it). No absolute lifetime: a desktop user should not be signed out because a year passed.
2. **Entitlement certificate.** Not secret. A small signed statement of what the account owns:

   ```jsonc
   // payload, then "." and an Ed25519 signature, both base64url
   {
     "v": 1,
     "kid": "2026-1",
     "sub": "<account id>",
     "email": "ville@…",
     "pro": true,
     "bandsUntil": 1798761600000,
     "ver": 3,
     "iat": 1766300000000,
     "refreshAfter": 1766904800000,
   }
   ```

   Signed by the server with an Ed25519 private key (a Worker secret, `ENTITLEMENT_KEY`). The app ships the public keys (by `kid`) and checks the signature with WebCrypto, which supports Ed25519 in WebView2, current browsers and Bun. The check lives in shared TypeScript, so both builds use the same code.

### How long it lasts

- **Pro is checked offline, with no expiry.** A certificate with `pro: true` and a valid signature for the signed-in account turns Pro on, however old it is. Pro is a one-time purchase: it should behave like one. The app refreshes the certificate whenever it is online and `refreshAfter` (7 days after issue) has passed; that is how a refund or a chargeback reaches the app (the new certificate says `pro: false`). A user who never goes online again keeps Pro. That is the accepted cost; the alternative, an expiry, means a musician on a flight or a cabin with no network loses features they paid for.
- **Bands is checked by the server.** Bands is the hosted co-op, which needs the network anyway, so the server checks `bands_until` on every request that needs it (creating a room, D4 quotas). `bandsUntil` in the certificate is only for showing the plan in the UI.
- **The server's answer wins when online.** On start, if online and signed in, the app fetches a fresh certificate when `refreshAfter` has passed or the account screen is opened. A `401` (session revoked or account deleted) signs the app out and switches off Pro. Network errors change nothing.
- **Key rotation.** `kid` names the key. A new app version ships the new public key alongside the old; the server signs with the new one; refreshed certificates move over within a week of being online. Old keys stay trusted until Ville removes them in a later release.

### Where the app stores them

|                                 | Desktop (Tauri, Windows)                                                                                                                                                                | Browser build                                                                                                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session token                   | Windows Credential Manager via the `keyring` crate (encrypted with the user's Windows login, not readable by other users). Two Tauri commands: `account_token_get`, `account_token_set` | `localStorage`, as shared-song device keys already are. An XSS bug could read it; the app has no third-party scripts and renders no user HTML, and a stolen token can't delete the account or buy anything |
| Certificate and account summary | `account.json` in the data dir (not secret)                                                                                                                                             | `localStorage`                                                                                                                                                                                             |
| Account server                  | Settings → Sharing → Server (same Worker as shared songs)                                                                                                                               | Same                                                                                                                                                                                                       |

The web build can't use an HttpOnly cookie: the desktop app's origin (`tauri.localhost`) is cross-site to the server, and the browser build may not be same-site either. A bearer token works the same everywhere.

### Account server address

The account API lives on the same server as shared songs. While the default server address is empty, the Account section says "Accounts need a server: set one under Sharing" and offers nothing else. When the hosted server ships, its address becomes the default and the section just works.

## 6. Replacing `CREATE_TOKEN` and the room bearer check

Superseded by [docs/29](29-band-rooms.md), the D3 design; kept here for the record.

Designed here, changed in D3. Nothing in D1 changes how rooms work today.

**Today.** `worker.ts` lets anyone create a room, or only holders of one shared `CREATE_TOKEN` if it is set. Inside a room, `room.ts` checks a per-device key (`Room.auth(key)`) on every call and WebSocket `hello`; invites give new devices keys.

**After D3.**

- `POST /api/rooms` needs `Authorization: Bearer <session>` for an account with Bands (`bands_until > now`). The Worker checks the session in D1, then forwards to the new room with a header `X-Account: <id>`. The Worker always **deletes any `X-Account` the client sent** before setting its own, so only the Worker can vouch for an account. The room records the account on its owner, and D1 gets a `rooms` row.
- `POST /api/rooms/:room/join` needs a session (any account, free is fine) as well as the invite. The member row records the account; `room_members` gets a row.
- **Device keys stay.** They are the room's own, cheap, per-device credential, and the WebSocket keeps using them. What changes is how a device gets one: with an invite (first time) or with a session (`POST /api/rooms/:room/device`, for a signed-in member on a new device). Signing out of the account doesn't revoke room keys on its own; "Sign out everywhere" and account deletion do (the Worker asks each of the account's rooms to drop the account's devices).
- `CREATE_TOKEN` stays only as a fallback **for self-hosters**: if the Worker has no `ACCOUNTS` binding, it behaves as today. With accounts configured, `CREATE_TOKEN` is ignored and the Settings field disappears.
- Takes uploads and downloads keep their device-key bearer, unchanged.

Rooms made before D3 have no owner account. The first time their owner opens one while signed in, the app offers to "claim" it (the owner's device key plus a session ties the room to the account).

## 7. Security

### Rate limits on mail (`POST /api/auth/start`)

| Limit                                    | Value                                                               | Why                                                                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Per email                                | 3 per 15 minutes, 10 per day                                        | Stops mail-bombing one inbox                                                                                                                                 |
| Per IP (hashed)                          | 10 per hour                                                         | Stops one machine spraying addresses                                                                                                                         |
| Per network (IPv4 /24, IPv6 /48; hashed) | 30 per day, of which 10 for new addresses                           | One subscriber or host with many addresses counts as one                                                                                                     |
| New addresses, together                  | Two thirds of the server's day                                      | People with an account or a purchase can still sign in when the rest is used up                                                                              |
| Whole server                             | 90 per day (config `MAIL_PER_DAY`; Resend's free plan stops at 100) | Caps cost and protects the sending domain's reputation if the per-IP limit is dodged with many IPs                                                           |
| Code tries                               | 5 per code, then the code is dead                                   | 5 guesses in 1,000,000 per code; with 10 codes a day, a guesser's odds are 1 in 20,000 a day per inbox, and they also need the user to keep asking for codes |
| Verify per IP                            | 30 per hour                                                         | Stops spraying guesses across many emails                                                                                                                    |

Over a limit, the server answers `429` with a plain message ("Too many codes asked for. Try again in a few minutes."). The two limits on new addresses are the exception, so that they don't show which addresses have an account: once either is used up, every address gets `202 { ok: true, limited: true }`, only those with an account or a purchase are mailed (after the answer has gone), and a wrong code, a new code and the per-address limits behave alike for both. The app says so at the code step: "Sign-in emails are nearly used up for today. If you already have an account, a code is on its way. New here? Try again tomorrow." Under parallel requests at the very moment the last place goes, two answers can still differ. The counters live in D1's `rate` table, purged daily by a cron trigger. If abuse appears anyway, Cloudflare Turnstile (free) can be put in front of `start`; not in v1.

### Lifetimes

| Thing                   | Lifetime                                        | Stored as                                          |
| ----------------------- | ----------------------------------------------- | -------------------------------------------------- |
| Sign-in code            | 10 minutes, 5 tries, single use                 | SHA-256(email + code)                              |
| Delete code             | 10 minutes, 5 tries, single use                 | Same                                               |
| Session token           | Until sign-out; 180 days unused                 | SHA-256                                            |
| Sessions per account    | 20; the least recently used is dropped          |                                                    |
| Entitlement certificate | No expiry for Pro; refreshed weekly when online | Signed, not secret                                 |
| Rate counters           | 24 hours                                        | IP as SHA-256 with a server secret, not the raw IP |

Codes are compared in constant time. A code and its hash are deleted on use.

### Never log secrets

- Tokens, codes and certificates never go in URLs (Cloudflare logs URLs), only in headers and bodies.
- The account code never calls `console.log` with a request body, header, token, code or full email. Errors log a fixed message and the route.
- Workers Logs / Logpush, if turned on, must not record request headers or bodies.
- A test asserts that the account routes write nothing containing the token or code to the console.
- The dev mail transport (section 9) is the one place a code is printed, and it refuses to run unless the Worker is explicitly in dev mode.

### Other

- CORS: the existing `ALLOWED_ORIGINS` list applies to the new routes too.
- Email addresses are normalised (trim, lowercase) but not otherwise rewritten.
- `start` takes the same time whether the account exists or not.
- Admin access: Ville's Cloudflare login, and the support tools behind the `ADMIN_TOKEN` secret (lookup, grant, revoke, GDPR export and delete; `apps/sync/README.md`, Admin).

## 8. GDPR

Data held per account: email, creation time, entitlements, purchases (E3), sessions (label, created, last used), room memberships (D3). Sign-in codes and rate counters are short-lived and hashed.

- **Export.** `GET /api/account/export` returns one JSON file with all of the above (session tokens excluded: only hashes exist), and the cloud backup of the account's songs with their contents (Bands; `apps/sync/README.md`, Cloud backup). Deleting the account deletes the backup. The account screen has "Download my data". From D8 it also lists, for each room the account is in, its member (name, colour, role, joined), the takes it recorded (with song, name, length, size), the notes it wrote and how many edits it made, and for rooms it owns, their recordings' total size. Room contents (songs, takes' audio) stay in the band's room and are in the user's library already; the export lists them rather than copying them.
- **Delete.** `DELETE /api/account { code }` deletes the account, sessions and codes, and sets `purchases.account` to NULL (the Polar order id stays, with no personal data on our side; Polar, as merchant of record, keeps its own records as tax law requires). From D3: the account's room memberships are removed, and owned rooms go through the owner-transfer path in section 2. If the same email signs up again, a past Pro purchase can be re-linked by Polar customer email (E3).
- **What deletion leaves (D8 check).** The member row, its device keys and its index entries go; a room with nobody else is deleted with its takes' audio. In rooms that carry on, takes the person recorded and notes they wrote stay with the band (docs/29 §6) under a member id that no longer resolves to a name; the edit log keeps that id until the batch is pruned (older than 90 days and not among the song's latest 2000 edits; apps/sync README "Upkeep"). Backups hold the deleted data for at most 35 days (the R2 lifecycle rule), D1 Time Travel for 30.
- **Rectify.** Email change by support in v1.
- **Location.** D1 created with `jurisdiction: "eu"`; the mail provider is the one non-EU-only processor and must be listed in the privacy note.
- **Privacy note.** The app's privacy text (docs/22) grows a section on accounts: what is kept, why, for how long, the mail provider, and how to export and delete.

## 9. API (built in D1)

All JSON. `session` means `Authorization: Bearer <session token>`.

| Call                                | Body                                                                                  | Returns                                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/start`              | `{ email, purpose?: 'signin' \| 'delete' }` (`delete` needs a session for that email) | `202 { ok }`, or `429`                                                                                        |
| `POST /api/auth/verify`             | `{ email, code, device: { label } }`                                                  | `{ token, account, cert }`                                                                                    |
| `POST /api/auth/signout` (session)  | `{ all?: boolean }`                                                                   | `{ ok }`                                                                                                      |
| `GET /api/account` (session)        |                                                                                       | `{ account: { id, email, created, pro, bandsUntil }, sessions: [{ id, label, created, lastUsed, current }] }` |
| `POST /api/account/cert` (session)  |                                                                                       | `{ cert }`                                                                                                    |
| `GET /api/account/export` (session) |                                                                                       | the JSON export                                                                                               |
| `DELETE /api/account` (session)     | `{ code }` (a `delete` code)                                                          | `{ ok }`                                                                                                      |

`id` in the `sessions` list is an opaque id (a prefix of the hash) so one session can be revoked later from the list; v1 offers "Sign out everywhere" only.

### Dev and test transport

- `MAIL_TRANSPORT` var: `resend` or `dev`. Default: none, which makes `start` answer `503 "This server can't send sign-in mail."` so a misconfigured server fails closed.
- `dev` keeps the last mails in memory and prints `[dev mail] to <email>: <code>` to the `wrangler dev` terminal. It only runs when `DEV=1` is also set; `bun run dev:sync` sets both. Tests use the same transport and read codes from it.
- `ENTITLEMENT_KEY` in dev comes from `.dev.vars` (git-ignored), generated by a small script; tests generate a key pair per run. The app's dev builds trust a published **dev** public key with `kid: "dev"`; release builds don't.

## 10. Client (built in D1)

**Settings → Account**, a new section, above Sharing.

- Signed out: one line, "Optional. Needed only for Pro and Bands. Everything else works without an account." An email field and **Send code**; then a code field, **Sign in**, and **Send a new code**. Errors in plain words ("That code is wrong. 3 tries left.", "That code has expired. Send a new one.").
- Signed in: the email, the plan ("Free", "Pro", "Pro · Bands until 12 Jan 2028"), **Sign out**, **Sign out everywhere**, **Download my data**, **Delete account…** (a dialog that sends a delete code, says what is deleted and that local songs stay, and needs the code).
- No server set: the explanatory line and a link to the Sharing section.

**State.** A small `account.svelte.ts` store: `{ status: 'signedOut' | 'signedIn', email, accountId, cert, pro }`, loaded at start from storage, refreshed in the background when due. `app.account.pro` is what future Pro features check; nothing checks it in D1.

**MCP server.** No change; it never sees the token.

## 11. Decisions

Decided by Ville 2026-12-21: build as recommended, with Resend for mail.

1. Sign-in by a 6-digit emailed code.
2. D1 in the existing `apps/sync` Worker.
3. Resend for mail (not Cloudflare Email Service, which needs Workers Paid). The `resend` and `dev` transports are built; Ville sets up the domain and the `RESEND_API_KEY` secret when the server is deployed.
4. Pro works offline with no expiry, withdrawn only when an online refresh says so.
5. Sessions end after 180 days unused, with no absolute limit.
6. The desktop token is kept in Windows Credential Manager (`keyring` crate).
7. Deleting an account needs a fresh emailed code.
8. D1 builds sections 9 and 10 only. Room changes (section 6), Polar (E3) and quotas (D4) are later steps.

## Later steps this leaves room for

| Step                | What it adds                                                                          | Where this design leaves room                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| D3 rooms ↔ accounts | Owner and members by account, new-device room access, owner transfer, claim old rooms | `rooms`, `room_members`, `X-Account`, section 6                                                                    |
| D4 quotas           | Storage per owner                                                                     | `rooms.bytes`, Bands check at the Worker                                                                           |
| E3 Polar            | Webhook marks purchases                                                               | `purchases`, `pro`, `bands_until`, `ent_version`; Polar checkout passes the account id as the external customer id |
| Email change        | Self-service                                                                          | `codes.purpose`                                                                                                    |
