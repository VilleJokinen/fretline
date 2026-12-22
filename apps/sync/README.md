# Fretline sync server

The small server behind shared songs ([docs/22](../../docs/22-shared-projects.md), [ADR-0011](../../docs/adr/0011-live-editing-and-bar-ids.md)). A Cloudflare Worker with one Durable Object per room. A room holds its members, their device keys, invite links, its songs as keyed values, and each song's edit log, all in the Durable Object's own SQLite storage.

The server only orders edits. It checks every op's shape with song-core's `validOp`, gives each batch the next sequence number per song, stores it and forwards it. It never repairs a song: every client flattens the same keys with the same song-core.

## Run it locally

```sh
cd apps/sync
bun run dev                                   # wrangler dev on http://127.0.0.1:8787
bun ../../apps/sync/test/smoke.ts http://127.0.0.1:8787   # from apps/sync: two members, live edits, reconnect
```

Unit tests (`bun test apps/sync`) run the room and account logic on bun:sqlite and need no server.

`bun run dev` also turns on accounts with a local D1 database and the dev mail transport: sign-in codes are printed in the terminal instead of mailed, and certificates are signed with a throwaway key.

## Deploy (Ville, once)

Nothing is deployed by CI. It needs your Cloudflare account:

1. Create a free Cloudflare account, if you don't have one. The Workers free plan includes SQLite Durable Objects.
2. `cd apps/sync && bunx wrangler@4.173.1 login`
3. Create the bucket for shared takes: `bunx wrangler@4.173.1 r2 bucket create fretline-takes --jurisdiction eu`. R2 is free up to 10 GB.
4. Only without accounts (step 5), to stop strangers from creating rooms on your server: `bunx wrangler@4.173.1 secret put CREATE_TOKEN` and enter a long random string. Fretline then asks for it the first time someone makes a song shared. Joining with an invite never needs it. With accounts it is ignored: making a room needs Bands instead ([docs/29](../../docs/29-band-rooms.md)).
5. Accounts (docs/28), optional; skip this step and the rest works as before:
   - `bunx wrangler@4.173.1 d1 create fretline-accounts --jurisdiction eu`, and put the printed id in `wrangler.jsonc` (`database_id`).
   - `bun scripts/entitlement-key.ts`; put the private key in the Worker with `bunx wrangler@4.173.1 secret put ENTITLEMENT_KEY`, and the public key in `TRUSTED_KEYS` in `apps/desktop/src/account/cert.ts` (as `"prod-1": "<key>"`) for the next app release.
   - Payments: see [Payments (Polar)](#payments-polar) below.
   - Make a free Resend account, verify a sending domain (DNS records), make an API key: `bunx wrangler@4.173.1 secret put RESEND_API_KEY`. Set `MAIL_FROM` in `wrangler.jsonc`, e.g. `"Fretline <signin@mail.example.com>"`.
6. `bun run deploy`. Wrangler prints the address, e.g. `https://fretline-sync.<you>.workers.dev`. Put it in Fretline's Settings → Sharing → Server (L3), or give it a custom domain in the Cloudflare dashboard (Workers → fretline-sync → Domains), e.g. `sync.villejokinen.fi`.
7. If the web build moves, update `ALLOWED_ORIGINS` in `wrangler.jsonc` and deploy again.

Rooms are created in the EU jurisdiction (`JURISDICTION` in `wrangler.jsonc`). Changing the song format's live protocol (`LIVE_PROTOCOL` in song-core) needs a deploy at the same time as the app release.

## HTTP API

All bodies are JSON. `key` is a device key, returned when a room is created or joined. Keep it secret: it is the device's login to the room.

| Call | Body | Returns |
|---|---|---|
| `POST /api/rooms` (with accounts: session with Bands, else `402`; without: header `Authorization: Bearer <CREATE_TOKEN>` if set) | `{ profile, song?: { id, keys } }` | `{ room, key, member, invite }` |
| `POST /api/rooms/:room/join` (with accounts: session) | `{ invite, profile }` | `{ room, key, member, songs, readOnly }` |
| `POST /api/rooms/:room/device` (session) | | a new key for the account's member: `{ room, key, member, songs, readOnly }` |
| `POST /api/rooms/:room/link` (session) | `{ key }` | ties a member from before accounts to the account: `{ member }` |
| `POST /api/rooms/:room/owner` | `{ key, member }` (owner; with accounts the new owner needs one) | `{ members }` |
| `POST /api/rooms/:room/invites` | `{ key, role?, uses?, days? }` | `{ token, expires, uses, role }` |
| `POST /api/rooms/:room/invites/list` | `{ key }` (owner) | `{ invites: [{ id, role, uses, expires }] }` |
| `DELETE /api/rooms/:room/invites/:id` | `{ key }` (owner) | `{ invites }` |
| `POST /api/rooms/:room/songs` | `{ key, id, keys }` | `{ ok }` |
| `DELETE /api/rooms/:room/songs/:song` | `{ key }` | `{ ok }` |
| `DELETE /api/rooms/:room/members/:id` | `{ key }` (the owner removes anyone; anyone removes themselves) | `{ ok }` |
| `POST /api/rooms/:room/history/:song` | `{ key }` | `{ sessions, members }`: editing sessions, newest first (`{ user, agent?, from, to, start, end, batches }`) |
| `POST /api/rooms/:room/history/:song/:seq` | `{ key }` | `{ keys }`: the song as it was right after batch `seq` |
| `POST /api/rooms/:room/members` | `{ key }` | `{ members }` |
| `POST /api/rooms/:room/me` | `{ key, profile }` (new name or colour) | `{ member }` |
| `DELETE /api/rooms/:room` | `{ key }` (owner) | `{ ok }` |
| `GET /api/rooms/:room/ws` | WebSocket upgrade | see below |
| `PUT /api/rooms/:room/takes/:song/:take` (header `Authorization: Bearer <key>`, `X-Take: { track, name, startMs, offsetMs, durationMs, punch? }`) | the take's WAV | the take's info |
| `GET /api/rooms/:room/takes/:song/:take` (header `Authorization: Bearer <key>`) | | the WAV |
| `POST /api/rooms/:room/takes/:song/:take` | `{ key, name?, offsetMs? }` (whoever recorded it, or the owner) | the take's info |
| `DELETE /api/rooms/:room/takes/:song/:take` | `{ key }` (whoever recorded it, or the owner) | `{ ok }` |

`profile` is `{ id, name, color }` from settings.json. Invites default to 7 days and 10 uses (at most 30 days and 50 uses). Roles: owner, editor (the default) and viewer.

## Health

`GET /api/health` → `200 { ok: true, time, db }`, or `503 { ok: false, … }` when the accounts database doesn't answer within 3 seconds. `db` is `ok`, `fail`, or `off` (no accounts). Nothing else about the server is shown. Point an uptime monitor at it (for example a free Better Stack or UptimeRobot check every few minutes, alerting on any status other than 200).

## Logs

Every request writes one JSON line: `{ t: "req", method, route, status, ms }`, plus `error` (the error's kind, such as `TypeError`) when a handler threw. `route` is a template (`/api/rooms/:id/songs/:id`): any path segment that is not a known API word becomes `:id`, so ids and emails never reach the logs. No IP addresses, headers, query strings, bodies or user agents are logged. Other log lines are fixed messages (`polar webhook order.paid: linked`, `admin lookup`, `account mail failed`). Turn on Workers Logs in the dashboard (Workers → fretline-sync → Settings → Observability) to search them; don't turn on request header or body capture in Logpush.

## Accounts API

Optional accounts for Pro and Bands ([docs/28](../../docs/28-accounts.md)). `session` is `Authorization: Bearer <session token>`. Without the `ACCOUNTS` database these answer 404; without a signing key or mail transport, 503.

| Call | Body | Returns |
|---|---|---|
| `GET /api/auth/key` | | `{ kid, publicKey }`: the certificate signing key |
| `POST /api/auth/start` | `{ email, purpose?: 'signin' \| 'delete' }` (`delete` needs the account's session) | `202 { ok }`, or `429` |
| `POST /api/auth/verify` | `{ email, code, device: { label } }` | `{ token, account, cert }` |
| `POST /api/auth/signout` (session) | `{ all?: boolean }` | `{ ok }` |
| `GET /api/account` (session) | | `{ account, sessions }` |
| `POST /api/account/cert` (session) | | `{ cert }` |
| `GET /api/account/export` (session) | | everything kept about the account (GDPR) |
| `GET /api/account/rooms` (session) | | `{ rooms: [{ room, member, role }] }`: the rooms the account is in |
| `DELETE /api/account` (session) | `{ code }` (a delete code) | `{ ok }` |

Codes are 6 digits, last 10 minutes and allow 5 tries. Mail is limited per address (3 per 15 minutes, 10 a day), per IP (10 an hour) and for the whole server (`MAIL_PER_DAY`, 90). Sessions end after 180 days unused. A daily cron removes expired codes, old counters and idle sessions.

### Rooms with accounts

When the server has accounts, the Worker checks the session before a room sees a call and passes on only what it vouched for (`X-Account`, `X-Accounts-On`, `X-Room-Writable`; a client's own copies are dropped). A room is read-only when its owner's Bands ended more than 7 days ago, or, for a room made before accounts that no Bands owner has claimed, 90 days after accounts went live. Read-only rooms refuse edits, notes, takes, invites and new members, and `welcome` says `readOnly: true`; playing, copying, leaving, removing and handing over still work. Signing out everywhere revokes the account's room keys, and deleting the account passes each room it owns to the longest-standing member with an account (editors first), or deletes the room. Details: [docs/29](../../docs/29-band-rooms.md).

## Cloud backup

Signed-in Pro or Bands accounts back up their own library songs (not the examples, not shared songs) so a new computer or a cleared browser gets them back. Code: `src/backup/`; the app side is `apps/desktop/src/account/backup.svelte.ts`. The list is in D1 (`backup_songs`, `backup_takes`), the bytes in the takes bucket under `backup/<account>/…`. Every call needs the session.

| Call | Body | Returns |
|---|---|---|
| `GET /api/backup` | | `{ songs, takes, used, quota, canWrite }` |
| `PUT /api/backup/songs/:id` | `{ title, artist?, format, fileName, base, data }` (`data` base64; `base` the hash the client last saw, `null` for a new song) | `{ song }`, or `409 { hash }` when the stored song changed since `base` |
| `GET /api/backup/songs/:id` | | `{ song, data }` |
| `DELETE /api/backup/songs/:id` | | `{ ok }`: restorable for 30 days, then purged by the daily cron; its takes go at once |
| `PUT /api/backup/takes/:song/:take` | the WAV; header `X-Take`: JSON info | `{ take }` |
| `GET /api/backup/takes/:song/:take` | | the WAV |
| `DELETE /api/backup/takes/:song/:take` | | `{ ok }` |

Writing needs Pro, or Bands within its 7-day grace (`402` otherwise); reading and deleting never do, so a lapsed plan can always restore. Quota: 500 MB with Pro, 5 GB with Bands, counting songs, takes and deleted songs not yet purged (`413` when full). One song at most 10 MB, 5000 songs; one take 90 MB, 200 per song. Song ids are the client's (`[A-Za-z0-9_-]{1,64}`), so they say nothing about the song. The account export includes every backed-up song with its contents and the list of takes; deleting the account deletes the whole backup first.

The app backs up 15 seconds after a library change or an editor save, and on start. A device that has never backed up for the account restores first (new computer, cleared browser). Conflicts keep both: a write based on an old hash gets `409`, the other device's version comes in as "<title> (other device)", and this one goes up as a new song. Songs deleted in the app are deleted from the backup, unless every song disappeared at once (cleared storage). Takes are stored by the server but not yet sent by the app.

## Payments (Polar)

Polar is the merchant of record: it runs checkout, invoices, VAT and refunds, and tells this server what was bought with a webhook. Code: `src/billing/`. Pro is a one-time product, Bands a subscription (yearly and monthly are two products, both Bands).

| Call | Auth | Returns |
|---|---|---|
| `POST /api/billing/polar` | Standard Webhooks signature (`webhook-id`, `webhook-timestamp`, `webhook-signature`) with `POLAR_WEBHOOK_SECRET` | `202 { ok, outcome }`; `403` bad signature or timestamp more than 5 minutes off; `400` not an event; `503` no secret set; `500` server error (Polar retries) |

What each event does:

| Event | Effect |
|---|---|
| `order.paid` (Pro, `billing_reason: purchase`) | Pro on |
| `order.refunded` with `status: refunded`, or `refund.created`/`.updated` with `status: succeeded` and `revoke_benefits: true` | Pro off, for good (a manual grant can give it back). A partial refund keeps Pro |
| `subscription.active`, `.updated` (renewals), `.uncanceled` | Bands until `current_period_end` |
| `subscription.canceled` | Bands stays until the period end |
| `subscription.past_due` | Bands keeps the old period end; rooms stay editable 7 days past it while Polar retries the card |
| `subscription.revoked` | Bands ends now (the 7-day room grace still applies) |
| Orders for subscriptions, other products, other events | Acknowledged and ignored |

Each delivery is handled once (by `webhook-id`, kept 30 days). Updates older than the stored one (by `modified_at`) are ignored, so retries and out-of-order deliveries are safe. `pro` and `bands_until` are always recomputed from the account's rows in `purchases`, which also hold manual grants.

Which account: the checkout's `external_customer_id` (the app passes the account id; Polar stores it as the customer's `external_id`), else `account_id` in the checkout's `metadata` or `customer_metadata`, else an account already tied to the same Polar customer, else an account with the customer's email. A purchase with no account yet keeps the email until that address signs in; the sign-in claims it and the first certificate already has Pro. After an account is deleted its purchases keep their Polar ids without an account; give Pro back by hand if the person signs up again.

### Setting it up in Polar (Ville, once)

1. In Polar (sandbox first: sandbox.polar.sh), make the products: **Pro** (one-time, €29), **Bands yearly** (€36/year) and **Bands monthly** (€4/month). On each, add the metadata `entitlement` = `pro` or `bands`. That is enough for the server to tell them apart; alternatively list the ids in `POLAR_PRODUCTS` in `wrangler.jsonc` (`"<pro id>=pro,<bands yearly id>=bands,<bands monthly id>=bands"`), which wins over the metadata.
2. Settings → Webhooks → Add endpoint: URL `https://<server>/api/billing/polar`, format **Raw**, and the events `order.paid`, `order.updated`, `order.refunded`, `refund.created`, `refund.updated`, `subscription.created`, `subscription.active`, `subscription.updated`, `subscription.canceled`, `subscription.uncanceled`, `subscription.past_due`, `subscription.revoked`.
3. Copy the secret it shows (`whsec_…`; shown once) and `bunx wrangler@4.173.1 secret put POLAR_WEBHOOK_SECRET`. Paste it exactly as shown; both of Polar's key formats are accepted.
4. Checkout (the app side, not built here): create the checkout with `external_customer_id: <account id>` so the purchase finds its account without relying on the email.
5. Test: buy Pro in the sandbox with a test card, check Polar's delivery log shows `202` with `outcome: linked`, and that Settings → Account shows Pro after a refresh. Refund it in Polar and check Pro goes away on the next certificate refresh (at most 7 days, or at once from the account screen).
6. If the endpoint was down: Polar retries 10 times over a few hours, then disables the endpoint after 10 failed events in a row and mails the org. Re-enable it under Settings → Webhooks and press Redeliver on the failed events; duplicates are harmless.

Optionally restrict the route to Polar's IPs with a Cloudflare WAF rule (the list is in Polar's docs, Webhooks → Delivery). The signature check is what actually protects it.

## Admin (support tools)

For support mail: look up an account, see what it owns and which rooms it is in, grant or take away Pro and Bands (manual refunds, goodwill, a lost receipt), and run a GDPR export or delete for someone who asks by mail. Code: `src/admin/admin.ts`; script: `scripts/admin.ts`.

Set up once: `bun scripts/admin.ts token` prints a random token; `bunx wrangler@4.173.1 secret put ADMIN_TOKEN` and paste it. Keep it in a password manager. Without the secret (or with one under 32 characters) every `/api/admin/*` call answers `404`, as does a wrong token, so the routes can't be probed. The routes send no CORS headers, so no web page can call them.

```sh
export FRETLINE_ADMIN_TOKEN=…   # from the password manager; not on the command line, so not in shell history
bun scripts/admin.ts https://sync.example.com lookup someone@example.com
bun scripts/admin.ts https://sync.example.com grant  someone@example.com pro
bun scripts/admin.ts https://sync.example.com grant  someone@example.com bands 365   # days, default 365
bun scripts/admin.ts https://sync.example.com revoke someone@example.com pro       # or bands
bun scripts/admin.ts https://sync.example.com export someone@example.com > export.json
bun scripts/admin.ts https://sync.example.com delete someone@example.com           # asks you to type the email again
```

| Call (all `POST /api/admin/…`, `Authorization: Bearer <ADMIN_TOKEN>`) | Body | Returns |
|---|---|---|
| `lookup` | `{ email }` | `{ account, purchases, sessions, rooms, backup }` (backup: counts and bytes, no contents) |
| `grant` | `{ email, product: 'pro' \| 'bands', days? }` | `{ purchase, account }`: a `manual:…` purchase, kept by every recompute |
| `revoke` | `{ email, product }` | `{ changed, account }`: Pro purchases become refunded and stay so (a new `grant` gives Pro back); Bands ends now with no grace |
| `export` | `{ email }` | the account's own export (`GET /api/account/export`) |
| `delete` | `{ email, confirm }` (`confirm` repeats the email) | `{ ok }`: the same as the user deleting their account (rooms passed on or deleted, backup deleted, purchases kept without the account) |

Notes:

- Refund a Polar purchase in Polar first; its webhook takes Pro away by itself. Use `revoke` when it didn't (endpoint down) or for a refund made outside Polar. Revoking Bands doesn't cancel the subscription: cancel it in Polar, or the next renewal gives Bands back.
- Someone who deleted their account and signs up again doesn't get a past Pro back automatically: check the Polar receipt and `grant` it.
- Change of email (docs/28 §8, support only): not in the tool. `bunx wrangler@4.173.1 d1 execute fretline-accounts --remote --command "UPDATE accounts SET email = '<new>' WHERE email = '<old>'"`, after checking the new address isn't already an account.
- Logs say `admin <action>` and nothing else.

## WebSocket

Messages are `ClientMsg` and `ServerMsg` in `packages/song-core/src/live/protocol.ts`. The first message is `hello { key, protocol, have }`, where `have` maps the songs to follow to the last sequence seen (0 = none). The server answers `welcome`, then each song's missing batches, or a `snapshot` when the client has nothing or is more than 2000 batches behind. After that:

- `ops { song, batch }` → `batch` to everyone following the song, the sender included (its echo confirms it), or `reject` to the sender alone.
- `presence { song, at }` → to the others following the song.
- `takes { song, takes }` from the server after catch-up and whenever a take is added, changed or deleted.
- `note { song, note }` adds or changes a note on a bar, `noteDelete { song, id }` deletes one → `notes { song, notes }` to everyone following the song (also sent after catch-up), or `noteError` to the sender alone. Anyone, viewers too, writes and resolves notes; only the writer edits the text; the writer or the owner deletes.
- `open` / `close` follow or unfollow a song; `ping` → `pong`.

Limits: 50,000 ops and 4 MB per batch, 24 MB of keys per song, 200 songs and 32 members per room, about 40 messages per second per connection. Notes: 500 per song, 2000 characters each. Takes: 90 MB each (about 10 minutes of the app's mono 24-bit WAV), 500 per song, 10 GB per room.

## Testing the app against a local server

The app's e2e tests start their own server (`apps/desktop/e2e/sync-server.ts`, a throwaway database each run) in CI, and locally with `E2E_SYNC=1`:

```sh
cd apps/desktop
E2E_SYNC=1 bunx playwright test e2e/coop.e2e.ts e2e/shared.e2e.ts
```

`coop.e2e.ts` covers accounts and band rooms (sign-in, Bands, invites, removal, handover, read-only, sign out everywhere); `shared.e2e.ts` covers editing together, takes, history, notes and copies. See docs/11-testing.md#e2e.
