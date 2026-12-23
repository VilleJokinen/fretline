# Fretline sync server

The small server behind shared songs ([docs/22](../../docs/22-shared-projects.md), [ADR-0011](../../docs/adr/0011-live-editing-and-bar-ids.md)). A Cloudflare Worker with one Durable Object per room. A room holds its members, their device keys, invite links, its songs as keyed values, and each song's edit log, all in the Durable Object's own SQLite storage.

The server only orders edits. It checks every op's shape with song-core's `validOp`, gives each batch the next sequence number per song, stores it and forwards it. It never repairs a song: every client flattens the same keys with the same song-core.

## Run it locally

```sh
cd apps/sync
bun run dev                                   # wrangler dev on http://127.0.0.1:8787
bun ../../apps/sync/test/smoke.ts http://127.0.0.1:8787   # from apps/sync: two members, live edits, reconnect
```

Against a deployed server (staging after every deploy, then production), with the environment's `ADMIN_TOKEN`:

```sh
cd apps/sync
export FRETLINE_ADMIN_TOKEN=…                                   # from your password manager
bun run smoke https://fretline-sync-staging.<you>.workers.dev you@example.com
```

It signs in two new accounts (`you+smoke-<time>-a@…` and `-b@…`; it asks for each mailed code), grants the first Bands for a day, makes a room, joins it with the second, edits live both ways, uploads and downloads a take, then deletes the room and both accounts, also when a step fails, and checks nothing is left. Exit code 0 when every step passed.

Unit tests (`bun test apps/sync`) run the room and account logic on bun:sqlite and need no server.

`bun run dev` also turns on accounts with a local D1 database and the dev mail transport: sign-in codes are printed in the terminal instead of mailed, and certificates are signed with a throwaway key.

## Environments and secrets

`wrangler.jsonc` has two deployable environments, each its own Worker with its own rooms (Durable Objects), D1 database, R2 buckets and secrets, all in the EU jurisdiction:

|              | Worker                     | D1                             | R2                                                         | Used by                                     |
| ------------ | -------------------------- | ------------------------------ | ---------------------------------------------------------- | ------------------------------------------- |
| `staging`    | `fretline-sync-staging`    | `fretline-accounts-staging`    | `fretline-takes-staging`, `fretline-backups-staging`       | dev builds, the smoke test, trying a deploy |
| `production` | `fretline-sync-production` | `fretline-accounts-production` | `fretline-takes-production`, `fretline-backups-production` | release builds                              |

The top level of `wrangler.jsonc` is for local development only; its D1 id is a placeholder, so a deploy without `--env` fails. Deploy with `bun run deploy:staging` or `bun run deploy:production`.

Secrets, per environment (`bunx wrangler@4.173.1 secret put <NAME> --env <staging|production>`; never in git):

| Secret                 | What it is for                                                                                 | How to make it                                                                                                                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ENTITLEMENT_KEY`      | Signs the Pro/Bands certificates the app checks offline ([docs/28](../../docs/28-accounts.md)) | `bun scripts/entitlement-key.ts`. A separate key per environment: production's public key goes in `TRUSTED_KEYS` (`apps/desktop/src/account/cert.ts`) as `"prod-1"`; staging's (`staging-1`) never does, so staging certificates don't work in release builds |
| `RESEND_API_KEY`       | Sends sign-in codes                                                                            | Resend dashboard → API Keys → Create, permission "Sending access", limited to the sending domain. Also set `MAIL_FROM` in that environment's `vars`                                                                                                           |
| `POLAR_WEBHOOK_SECRET` | Checks a purchase webhook came from Polar                                                      | Polar → Settings → Webhooks → the endpoint's `whsec_…` secret (sandbox for staging, live for production). See [Payments](#payments-polar)                                                                                                                     |
| `ADMIN_TOKEN`          | Support tools (`scripts/admin.ts`)                                                             | `bun scripts/admin.ts token`; keep it in a password manager                                                                                                                                                                                                   |

`bun run setup <staging|production>` checks all of this (dry run; `--apply` creates missing databases and buckets and adds the backups bucket's expiry rule below) and lists what is left to do.

Without `ENTITLEMENT_KEY` or `RESEND_API_KEY` accounts answer 503; without `POLAR_WEBHOOK_SECRET` the webhook does; without `ADMIN_TOKEN` the support tools answer 404. Each environment lists them under `secrets.required`.

`ADMIN_TOKEN` also opens the operator's backup and restore calls under `/admin/` ([Upkeep, backups and restore](#upkeep-backups-and-restore-d5)); without it they answer 404 too.

The backups bucket of each environment needs a lifecycle rule so old copies (and those of deleted rooms and accounts) go after 35 days: `bunx wrangler@4.173.1 r2 bucket lifecycle add fretline-backups-<staging|production> expire-35d --expire-days 35 --jurisdiction eu`.

For local development none are needed. To try one locally, copy `.dev.vars.example` to `.dev.vars` (ignored by git) and uncomment the line.

### Database migrations

The accounts database's schema is in `migrations/`, numbered `0001_…sql`, `0002_…sql`, and applied by Wrangler, which records what it applied in the database's `d1_migrations` table:

```sh
bun run migrate:staging       # bunx wrangler@4.173.1 d1 migrations apply fretline-accounts-staging --env staging --remote
bun run migrate:production
```

Apply them before deploying code that needs them. `bunx wrangler@4.173.1 d1 migrations list <database> --env <env> --remote` shows what is still unapplied. The Worker also runs its own `CREATE … IF NOT EXISTS` statements on first use, and the migrations use `IF NOT EXISTS` too, so the order of the first deploy and the first migration doesn't matter.

A schema change in `src/` needs a new numbered file (never edit an applied one): `bunx wrangler@4.173.1 d1 migrations create fretline-accounts <name>` makes the next one. `test/migrations.test.ts` fails when the migrations and the code's `CREATE` statements don't give the same tables, columns, indexes and foreign keys. A column added to an existing table needs `ALTER TABLE … ADD COLUMN` in both. Durable Object storage (rooms) is not in D1 and migrates itself.

## Runbook

Something is wrong right now? Start at [Incidents](../../docs/36-incidents.md): it says what to do first and links back here for the commands.

Everything below runs from `apps/sync`. `<env>` is `staging` or `production`; do staging first, every time. The Workers Free plan is enough for staging and a pilot; switch the account to Workers Paid ($5/month) at the first sale, before production has real users.

### First deploy, step by step

1. **Cloudflare account.** Sign up at dash.cloudflare.com and verify the email. Under Workers & Pages, pick a `workers.dev` subdomain when asked (it becomes part of the server address).
2. **Log in from the terminal:** `bunx wrangler@4.173.1 login`. A browser window asks you to allow Wrangler; allow it. `bunx wrangler@4.173.1 whoami` shows the account.
3. **See what's missing:** `bun run setup staging`. It changes nothing (dry run) and ends with a numbered list of what is left to do.
4. **Create the database and buckets:** `bun run setup staging --apply`. It creates `fretline-accounts-staging` (D1) and the R2 buckets, all in the EU, gives the backups bucket its 35-day expiry rule, and prints a line like `"database_id": "1b2c…",`.
5. **Edit `wrangler.jsonc`**, in `env.staging`: paste that `database_id`, and set `MAIL_FROM` (for example `"Placeholder staging <signin@mail.example.com>"`). The domain must be verified in Resend first: Resend → Domains → Add, then add the DNS records it shows wherever the domain's DNS is. The id is not a secret; commit it.
6. **Create the tables:** `bun run migrate:staging`, and answer yes.
7. **Deploy:** `bun run deploy:staging`. Wrangler prints the address, `https://fretline-sync-staging.<subdomain>.workers.dev`. `curl <address>/api/health` answers `{"ok":true,…,"db":"ok"}`.
8. **Secrets.** Make each one and paste it when Wrangler asks (see [Environments and secrets](#environments-and-secrets)); each `secret put` goes live at once:
   - `bun scripts/entitlement-key.ts`, then `bunx wrangler@4.173.1 secret put ENTITLEMENT_KEY --env staging` with the private key. Keep the pair in your password manager.
   - Resend → API Keys → Create (Sending access, this domain only), then `secret put RESEND_API_KEY --env staging`.
   - `bun scripts/admin.ts token`, then `secret put ADMIN_TOKEN --env staging`; save it in your password manager.
   - Polar **sandbox** → Settings → Webhooks → Add endpoint `<address>/api/billing/polar` (steps in [Setting it up in Polar](#setting-it-up-in-polar-ville-once)), then `secret put POLAR_WEBHOOK_SECRET --env staging` with its `whsec_…`.
9. **Check:** `bun run setup staging` should end with `Ready.`
10. **Smoke test:** `export FRETLINE_ADMIN_TOKEN=<staging admin token>` and `bun run smoke <address> you@example.com`. Every line should be ✓. For dev builds of the app to use staging by default, put `VITE_SYNC_SERVER=<address>` in `apps/desktop/.env.development.local` (see `apps/desktop/.env.example`).
11. **Production:** steps 3–10 with `production`, plus:
    - Make a **new** entitlement key pair for production. Its public key goes in `TRUSTED_KEYS` in `apps/desktop/src/account/cert.ts` as `"prod-1": "<public key>"`; `bun run setup production` checks it is there. Release builds trust only that key.
    - Use Polar's **live** (not sandbox) webhook secret.
    - Optional: a custom domain, Workers & Pages → `fretline-sync-production` → Settings → Domains & Routes → Add → Custom domain (for example `sync.example.com`; the domain must be on Cloudflare).
    - Make it the app's default server: GitHub → Settings → Secrets and variables → Actions → Variables → `SYNC_SERVER_PRODUCTION` = the production address. Release and web builds read it (`VITE_SYNC_SERVER`); builds made before that have no default. The web build's origin must be in production's `ALLOWED_ORIGINS`.
    - Set the [cost alerts](#cost-alerts).

### Deploying an update

1. If `migrations/` has a new file: `bun run migrate:<env>` first. Migrations only add (new tables, new columns with defaults), so the running code keeps working on the new schema.
2. `bun run deploy:<env>`.
3. `bun run smoke <address> you@example.com`.

Staging first; production only after staging's smoke test passed. When the live protocol (`LIVE_PROTOCOL` in song-core) changes, deploy production at the same time as the app release.

### Rollback

- **Code:** `bunx wrangler@4.173.1 deployments list --env <env>` lists recent deployments with their version ids. `bunx wrangler@4.173.1 rollback <version-id> --env <env> -m "why"` puts an earlier version back in seconds (without an id: the previous one). `secret put` counts as a version too, so check in the list that you go back past the bad deploy. Then run the smoke test. The dashboard does the same: Workers & Pages → the Worker → Deployments → ⋯ → Rollback.
- **Migrations are not rolled back.** That is why they only add: old code ignores a new table or column. Never edit or delete an applied migration; fix forward with a new one.
- **Data (accounts database):** D1 Time Travel restores the whole database to any minute in the last 7 days (Workers Free) or 30 days (Workers Paid). It overwrites everything written since, purchases and sign-ins included, so it is for real damage only:
  1. `bunx wrangler@4.173.1 d1 time-travel info fretline-accounts-<env> --env <env>` prints the current bookmark. Write it down: restoring to it undoes the restore.
  2. `bunx wrangler@4.173.1 d1 time-travel restore fretline-accounts-<env> --env <env> --timestamp 2027-01-15T10:00:00Z`.
  3. Smoke test. Purchases since then come back when Polar redelivers (Polar → Webhooks → Redeliver; they are idempotent), or grant them by hand with `scripts/admin.ts`.
- **Rooms** (Durable Objects) are not covered by a deploy rollback or by D1 Time Travel: rewind a room or restore its snapshot with the [Restore runbook](#restore-runbook). **R2 objects** (takes, cloud backups) have no undo.

### Taking the server offline on purpose

To stop a leak or damage while you work out what happened. Nothing is deleted. Apps show shared songs as offline and keep working on each device; new sign-ins, shared edits and cloud backup stop.

1. Dashboard: Workers & Pages → `fretline-sync-<env>` → Settings → Domains & Routes → `workers.dev` → Disable. Disable Preview URLs too, and remove the custom domain if there is one (note its name first).
2. `curl <address>/api/health` should no longer answer `{"ok":true…`. Open WebSockets can live on for a while: a deploy ends them, but see step 4.
3. Webhooks from Polar fail meanwhile. Polar retries and may switch the endpoint off: see step 6 of [Setting it up in Polar](#setting-it-up-in-polar-ville-once).
4. **A deploy switches `workers.dev` back on** (`workers_dev: true` in `wrangler.jsonc`). To deploy a fix while staying offline, set it to `false` for that environment first, and add `"preview_urls": false`.
5. Back online: enable the same entries again (or set `workers_dev` back and deploy), then run the smoke test.

Never use `wrangler delete` or delete the Worker in the dashboard to stop it: that deletes the rooms.

### Rotating secrets

Each `secret put` replaces the value at once, without a deploy. Do staging first, then production, and run the smoke test after each.

- **`ADMIN_TOKEN`:** `bun scripts/admin.ts token`, `secret put ADMIN_TOKEN --env <env>`, update the password manager. The old token stops working at once. Rotate it if it was ever pasted somewhere it shouldn't be.
- **`RESEND_API_KEY`:** Resend → API Keys → Create a new key; `secret put RESEND_API_KEY --env <env>`; sign in once (the smoke test does) to see mail still arrives; then delete the old key in Resend.
- **`POLAR_WEBHOOK_SECRET`:** in Polar → Settings → Webhooks → the endpoint, reset or regenerate the secret if Polar offers it; otherwise delete the endpoint and add it again with the same URL, format and events. Then at once `secret put POLAR_WEBHOOK_SECRET --env <env>`. Deliveries in between fail with `403` and Polar retries them; afterwards check the delivery log and press Redeliver on any that still failed (duplicates are harmless).
- **`ENTITLEMENT_KEY`** needs an app release, because release builds only trust the public keys they ship with:
  1. `bun scripts/entitlement-key.ts` for a new pair. Add its public key to `TRUSTED_KEYS` as the next id (`"prod-2"`), keeping `"prod-1"`, and ship an app release.
  2. Once most people have updated: set `ENTITLEMENT_KID` to `prod-2` in `env.production.vars`, deploy, then `secret put ENTITLEMENT_KEY --env production` with the new private key. New certificates are signed with `prod-2`; apps refresh theirs within a week.
  3. A release or two later, remove `"prod-1"` from `TRUSTED_KEYS`.

  If the private key leaked, skip the waiting: do all three at once. People on the old app version then lose Pro until they update.

- **Staging's** entitlement key is trusted by dev builds only (they ask the server for its key), so rotate it by just making a new pair and `secret put`.

If a secret leaked, rotating it only stops further use. What it could have been used for until then: [Incidents, leaked secret](../../docs/36-incidents.md#leaked-secret).

Each `secret put` makes a new version of the Worker, so a [rollback](#rollback) to a version from before a rotation can bring the old value back. After such a rollback, `secret put` the new value again.

### Checking backups

Once a month, and after anything scary:

- **Accounts database (D1):** Time Travel is always on, nothing to set up. `bunx wrangler@4.173.1 d1 time-travel info fretline-accounts-production --env production` should print a bookmark for now. For a copy outside Cloudflare: `bunx wrangler@4.173.1 d1 export fretline-accounts-production --env production --remote --output accounts.sql`. It holds email addresses: keep it encrypted (an encrypted disk image or the password manager's file storage), never in git or a shared folder, and delete old copies.
- **Takes and cloud backups (R2, `fretline-takes-production`):** R2 keeps one copy of each object and has no undo for a delete. In the dashboard, R2 → the bucket → Metrics: the object count and size should grow steadily, not drop.
- **Server backups (`fretline-backups-production`):** the nightly cron writes `accounts/<date>.sql`, and each room's alarm a snapshot under `rooms/` ([Upkeep, backups and restore](#upkeep-backups-and-restore-d5)). R2 → the bucket → Objects: the newest `accounts/` dump should be from today or yesterday. `bun run setup production` checks the 35-day expiry rule is still there.
- **A restore actually works:** now and then, run the drill in [Restore runbook](#restore-runbook) ("Checking a backup in a fresh local server"), and after any change to the dump format.

### What to watch in the dashboard

Workers & Pages → `fretline-sync-production`:

- **Metrics:** requests, errors and CPU time. Errors should be near zero; a jump after a deploy means roll back.
- **Logs** (Workers Logs, on in `wrangler.jsonc`): one JSON line per request (see [Logs](#logs)). Filter on `status` 500 and up, and on `account mail failed` or `polar webhook`.
- **Settings → Triggers:** the daily cron at 03:17 UTC; its past runs should succeed.
- **Durable Objects** (Workers & Pages → Durable Objects): requests and stored data for the rooms.

Also: **D1** → `fretline-accounts-production` → Metrics (rows read and written, size), **R2** → each bucket → Metrics (size, operations), **Resend** → Logs (bounces and failures), **Polar** → Webhooks → delivery log (anything not `202`), and an uptime monitor on `/api/health` (see [Health](#health)). On Workers Free, the account's Usage page shows how close each product is to its daily limit; when anything gets near, switch to Workers Paid.

### Cost alerts

Set these on the day the account moves to Workers Paid (on Free nothing is billed by usage). Manage Account → Billing → Billable Usage → Budget alerts (or Notifications → Add → Budget Alert), account-wide, one alert each at **$5**, **$10** and **$20** of usage, sent to your email. Cloudflare may already have made a $10 one; keep it as the $10 alert. They count usage only, not the $5 plan fee, and they only send mail: they never stop the server.

Spending limits (Billing → Spend limits) can stop a product when reached. Don't put a blocking limit on Workers or Durable Objects in production: hitting it takes the server down for everyone. If you want a hard cap, make it far above the $20 alert, so the alerts come first.

What usage costs: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/), [R2](https://developers.cloudflare.com/r2/pricing/).

## HTTP API

All bodies are JSON. `key` is a device key, returned when a room is created or joined. Keep it secret: it is the device's login to the room.

| Call                                                                                                                                              | Body                                                             | Returns                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/rooms` (with accounts: session with Bands, else `402`; without: header `Authorization: Bearer <CREATE_TOKEN>` if set)                  | `{ profile, song?: { id, keys } }`                               | `{ room, key, member, invite }`                                                                                                                                                                                                                                                               |
| `POST /api/rooms/:room/join` (with accounts: session)                                                                                             | `{ invite, profile }`                                            | `{ room, key, member, songs, readOnly }`                                                                                                                                                                                                                                                      |
| `POST /api/rooms/:room/device` (session)                                                                                                          |                                                                  | a new key for the account's member: `{ room, key, member, songs, readOnly }`                                                                                                                                                                                                                  |
| `POST /api/rooms/:room/link` (session)                                                                                                            | `{ key }`                                                        | ties a member from before accounts to the account: `{ member }`                                                                                                                                                                                                                               |
| `POST /api/rooms/:room/owner`                                                                                                                     | `{ key, member }` (owner; with accounts the new owner needs one) | `{ members }`                                                                                                                                                                                                                                                                                 |
| `POST /api/rooms/:room/invites`                                                                                                                   | `{ key, role?, uses?, days? }`                                   | `{ token, expires, uses, role }`                                                                                                                                                                                                                                                              |
| `POST /api/rooms/:room/invites/list`                                                                                                              | `{ key }` (owner)                                                | `{ invites: [{ id, role, uses, expires }] }`                                                                                                                                                                                                                                                  |
| `DELETE /api/rooms/:room/invites/:id`                                                                                                             | `{ key }` (owner)                                                | `{ invites }`                                                                                                                                                                                                                                                                                 |
| `POST /api/rooms/:room/songs`                                                                                                                     | `{ key, id, keys }`                                              | `{ ok }`                                                                                                                                                                                                                                                                                      |
| `POST /api/rooms/:room/songs/list`                                                                                                                | `{ key }`                                                        | `{ songs, members }`: every song with its newest version (`{ id, seq, user?, agent?, at? }`); `user`, `agent` and `at` say who made it and when, and are missing while nobody has edited the song since it was shared. Reads one log row per song, so it is the cheap way to see what changed |
| `DELETE /api/rooms/:room/songs/:song`                                                                                                             | `{ key }`                                                        | `{ ok }`                                                                                                                                                                                                                                                                                      |
| `DELETE /api/rooms/:room/members/:id`                                                                                                             | `{ key }` (the owner removes anyone; anyone removes themselves)  | `{ ok }`                                                                                                                                                                                                                                                                                      |
| `POST /api/rooms/:room/history/:song`                                                                                                             | `{ key }`                                                        | `{ sessions, members }`: editing sessions, newest first (`{ user, agent?, from, to, start, end, batches }`)                                                                                                                                                                                   |
| `POST /api/rooms/:room/history/:song/:seq`                                                                                                        | `{ key }`                                                        | `{ keys }`: the song as it was right after batch `seq`                                                                                                                                                                                                                                        |
| `POST /api/rooms/:room/members`                                                                                                                   | `{ key }`                                                        | `{ members }`                                                                                                                                                                                                                                                                                 |
| `POST /api/rooms/:room/me`                                                                                                                        | `{ key, profile }` (new name or colour)                          | `{ member }`                                                                                                                                                                                                                                                                                  |
| `DELETE /api/rooms/:room`                                                                                                                         | `{ key }` (owner)                                                | `{ ok }`                                                                                                                                                                                                                                                                                      |
| `GET /api/rooms/:room/ws`                                                                                                                         | WebSocket upgrade                                                | see below                                                                                                                                                                                                                                                                                     |
| `PUT /api/rooms/:room/takes/:song/:take` (header `Authorization: Bearer <key>`, `X-Take: { track, name, startMs, offsetMs, durationMs, punch? }`) | the take's WAV                                                   | the take's info                                                                                                                                                                                                                                                                               |
| `GET /api/rooms/:room/takes/:song/:take` (header `Authorization: Bearer <key>`)                                                                   |                                                                  | the WAV                                                                                                                                                                                                                                                                                       |
| `POST /api/rooms/:room/takes/:song/:take`                                                                                                         | `{ key, name?, offsetMs? }` (whoever recorded it, or the owner)  | the take's info                                                                                                                                                                                                                                                                               |
| `DELETE /api/rooms/:room/takes/:song/:take`                                                                                                       | `{ key }` (whoever recorded it, or the owner)                    | `{ ok }`                                                                                                                                                                                                                                                                                      |
| `POST /api/rooms/:room/usage`                                                                                                                     | `{ key }`                                                        | `{ scope: 'band' \| 'room', used, limit, takes: { count, bytes }, data }`: recordings against the quota (bytes)                                                                                                                                                                               |

`profile` is `{ id, name, color }` from settings.json. Invites default to 7 days and 10 uses (at most 30 days and 50 uses). Roles: owner, editor (the default) and viewer.

## Health

`GET /api/health` → `200 { ok: true, time, db }`, or `503 { ok: false, … }` when the accounts database doesn't answer within 3 seconds. `db` is `ok`, `fail`, or `off` (no accounts). Nothing else about the server is shown. Point an uptime monitor at it (for example a free Better Stack or UptimeRobot check every few minutes, alerting on any status other than 200).

## Logs

Every request writes one JSON line: `{ t: "req", method, route, status, ms }`, plus `error` (the error's kind, such as `TypeError`) when a handler threw. `route` is a template (`/api/rooms/:id/songs/:id`): any path segment that is not a known API word becomes `:id`, so ids and emails never reach the logs. No IP addresses, headers, query strings, bodies or user agents are logged. Other log lines are fixed messages (`polar webhook order.paid: linked`, `admin lookup`, `account mail failed`). Workers Logs is on for both environments (`observability` in `wrangler.jsonc`); search them in the dashboard (Workers & Pages → `fretline-sync-<env>` → Logs); don't turn on request header or body capture in Logpush.

## Accounts API

Optional accounts for Pro and Bands ([docs/28](../../docs/28-accounts.md)). `session` is `Authorization: Bearer <session token>`. Without the `ACCOUNTS` database these answer 404; without a signing key or mail transport, 503.

| Call                                | Body                                                                               | Returns                                                                                                                                                        |
| ----------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/auth/key`                 |                                                                                    | `{ kid, publicKey }`: the certificate signing key                                                                                                              |
| `POST /api/auth/start`              | `{ email, purpose?: 'signin' \| 'delete' }` (`delete` needs the account's session) | `202 { ok }`, or `429`                                                                                                                                         |
| `POST /api/auth/verify`             | `{ email, code, device: { label } }`                                               | `{ token, account, cert }`                                                                                                                                     |
| `POST /api/auth/signout` (session)  | `{ all?: boolean }`                                                                | `{ ok }`                                                                                                                                                       |
| `GET /api/account` (session)        |                                                                                    | `{ account, sessions }`                                                                                                                                        |
| `POST /api/account/cert` (session)  |                                                                                    | `{ cert }`                                                                                                                                                     |
| `GET /api/account/export` (session) |                                                                                    | everything kept about the account (GDPR), with `rooms`: each room's member, takes recorded, notes written and number of edits, and what the rooms it owns hold |
| `GET /api/account/rooms` (session)  |                                                                                    | `{ rooms: [{ room, member, role }] }`: the rooms the account is in                                                                                             |
| `DELETE /api/account` (session)     | `{ code }` (a delete code)                                                         | `{ ok }`                                                                                                                                                       |

Codes are 6 digits, last 10 minutes and allow 5 tries. Mail is limited per address (3 per 15 minutes, 10 a day), per IP (10 an hour) and for the whole server (`MAIL_PER_DAY`, 90). Sessions end after 180 days unused. A daily cron removes expired codes, old counters and idle sessions.

### Rooms with accounts

When the server has accounts, the Worker checks the session before a room sees a call and passes on only what it vouched for (`X-Account`, `X-Accounts-On`, `X-Room-Writable`; a client's own copies are dropped). A room is read-only when its owner's Bands ended more than 7 days ago, or, for a room made before accounts that no Bands owner has claimed, 90 days after accounts went live. Read-only rooms refuse edits, notes, takes, invites and new members, and `welcome` says `readOnly: true`; playing, copying, leaving, removing and handing over still work. Signing out everywhere revokes the account's room keys, and deleting the account passes each room it owns to the longest-standing member with an account (editors first), or deletes the room. Details: [docs/29](../../docs/29-band-rooms.md).

## Cloud backup

Signed-in Pro or Bands accounts back up their own library songs (not the examples, not shared songs) so a new computer or a cleared browser gets them back. Code: `src/backup/`; the app side is `apps/desktop/src/account/backup.svelte.ts`. The list is in D1 (`backup_songs`, `backup_takes`), the bytes in the takes bucket under `backup/<account>/…`. Every upload is a file of its own there, noted in `backup_files`, and becomes the song's or take's file in one transaction that checks the version, the quota and the song once more: of two devices saving at once, one gets the `409`. Files left by a stopped Worker go with the daily purge. Every call needs the session.

| Call                                   | Body                                                                                                                           | Returns                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `GET /api/backup`                      |                                                                                                                                | `{ songs, takes, used, quota, canWrite }`                                             |
| `DELETE /api/backup`                   |                                                                                                                                | `{ ok }`: every song deleted, as `DELETE` of each                                     |
| `PUT /api/backup/songs/:id`            | `{ title, artist?, format, fileName, base, data }` (`data` base64; `base` the hash the client last saw, `null` for a new song) | `{ song }`, or `409 { hash }` when the stored song changed since `base`               |
| `GET /api/backup/songs/:id`            |                                                                                                                                | `{ song, data }`                                                                      |
| `DELETE /api/backup/songs/:id`         |                                                                                                                                | `{ ok }`: restorable for 30 days, then purged by the daily cron; its takes go at once |
| `PUT /api/backup/takes/:song/:take`    | the WAV; header `X-Take`: JSON info                                                                                            | `{ take }`                                                                            |
| `GET /api/backup/takes/:song/:take`    |                                                                                                                                | the WAV                                                                               |
| `DELETE /api/backup/takes/:song/:take` |                                                                                                                                | `{ ok }`                                                                              |

Writing needs Pro, or Bands within its 7-day grace (`402` otherwise); reading and deleting never do, so a lapsed plan can always restore. Quota: 500 MB with Pro, 5 GB with Bands, counting songs, takes and deleted songs not yet purged (`413` when full). One song at most 10 MB, 5000 songs; one take 90 MB, 200 per song. Song ids are the client's (`[A-Za-z0-9_-]{1,64}`), so they say nothing about the song. The account export includes every backed-up song with its contents and the list of takes; deleting the account deletes the whole backup first.

The app backs up 15 seconds after a library change or an editor save, and on start. A device that has never backed up for the account restores first (new computer, cleared browser). Conflicts keep both: a write based on an old hash gets `409`, the other device's version comes in as "<title> (other device)", and this one goes up as a new song. A song here that isn't tied to a copy but has the same title and bytes as one is tied to it instead of being sent or restored again. Songs deleted in the app are deleted from the backup, unless all of them, or more than three and over half, disappeared at once (cleared storage): those copies stay for good, until deleted in the list. Takes are stored by the server but not yet sent by the app.

**The switch** (Settings → Account) is per device and on by default; a notice above the library list says so once per account. Off, the app sends no song and no deletion from that device. Turning it off can also delete every copy (`DELETE /api/backup`); a device that still has the backup on puts its songs back. The app keeps what each song was tied to, so turning it on again uses the same copies, sends what changed meanwhile through the conflict rule above, and leaves the copies of songs deleted here in the meantime alone. **The list** under the switch shows every copy, with Restore and Delete, also without a plan. Deleting the copy of a song that is still on the device keeps that song out of the backup from that device until the user presses Back up again.

## Payments (Polar)

Polar is the merchant of record: it runs checkout, invoices, VAT and refunds, and tells this server what was bought with a webhook. Code: `src/billing/`. Pro is a one-time product, Bands a subscription (yearly and monthly are two products, both Bands).

| Call                      | Auth                                                                                                             | Returns                                                                                                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/billing/polar` | Standard Webhooks signature (`webhook-id`, `webhook-timestamp`, `webhook-signature`) with `POLAR_WEBHOOK_SECRET` | `202 { ok, outcome }`; `403` bad signature or timestamp more than 5 minutes off; `400` not an event; `503` no secret set; `500` server error (Polar retries) |

What each event does:

| Event                                                                                                                         | Effect                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `order.paid` (Pro, `billing_reason: purchase`)                                                                                | Pro on                                                                                          |
| `order.refunded` with `status: refunded`, or `refund.created`/`.updated` with `status: succeeded` and `revoke_benefits: true` | Pro off, for good (a manual grant can give it back). A partial refund keeps Pro                 |
| `subscription.active`, `.updated` (renewals), `.uncanceled`                                                                   | Bands until `current_period_end`                                                                |
| `subscription.canceled`                                                                                                       | Bands stays until the period end                                                                |
| `subscription.past_due`                                                                                                       | Bands keeps the old period end; rooms stay editable 7 days past it while Polar retries the card |
| `subscription.revoked`                                                                                                        | Bands ends now (the 7-day room grace still applies)                                             |
| Orders for subscriptions, other products, other events                                                                        | Acknowledged and ignored                                                                        |

Each delivery is handled once (by `webhook-id`, kept 30 days). Updates older than the stored one (by `modified_at`) are ignored, so retries and out-of-order deliveries are safe. `pro` and `bands_until` are always recomputed from the account's rows in `purchases`, which also hold manual grants.

Which account: the checkout's `external_customer_id` (the app passes the account id; Polar stores it as the customer's `external_id`), else `account_id` in the checkout's `metadata` or `customer_metadata`, else an account already tied to the same Polar customer, else an account with the customer's email. A purchase with no account yet keeps the email until that address signs in; the sign-in claims it and the first certificate already has Pro. After an account is deleted its purchases keep their Polar ids without an account; give Pro back by hand if the person signs up again.

### Setting it up in Polar (Ville, once)

1. In Polar (sandbox first: sandbox.polar.sh), make the products: **Pro** (one-time, €29), **Bands yearly** (€36/year) and **Bands monthly** (€4/month). On each, add the metadata `entitlement` = `pro` or `bands`. That is enough for the server to tell them apart; alternatively list the ids in `POLAR_PRODUCTS` in `wrangler.jsonc` (`"<pro id>=pro,<bands yearly id>=bands,<bands monthly id>=bands"`), which wins over the metadata.
2. Settings → Webhooks → Add endpoint: URL `https://<server>/api/billing/polar`, format **Raw**, and the events `order.paid`, `order.updated`, `order.refunded`, `refund.created`, `refund.updated`, `subscription.created`, `subscription.active`, `subscription.updated`, `subscription.canceled`, `subscription.uncanceled`, `subscription.past_due`, `subscription.revoked`.
3. Copy the secret it shows (`whsec_…`; shown once) and `bunx wrangler@4.173.1 secret put POLAR_WEBHOOK_SECRET --env <staging|production>`. Paste it exactly as shown; both of Polar's key formats are accepted.
4. Checkout (the app side, not built here): create the checkout with `external_customer_id: <account id>` so the purchase finds its account without relying on the email.
5. Test: buy Pro in the sandbox with a test card, check Polar's delivery log shows `202` with `outcome: linked`, and that Settings → Account shows Pro after a refresh. Refund it in Polar and check Pro goes away on the next certificate refresh (at most 7 days, or at once from the account screen).
6. If the endpoint was down: Polar retries 10 times over a few hours, then disables the endpoint after 10 failed events in a row and mails the org. Re-enable it under Settings → Webhooks and press Redeliver on the failed events; duplicates are harmless.

Optionally restrict the route to Polar's IPs with a Cloudflare WAF rule (the list is in Polar's docs, Webhooks → Delivery). The signature check is what actually protects it.

## Admin (support tools)

For support mail: look up an account, see what it owns and which rooms it is in, grant or take away Pro and Bands (manual refunds, goodwill, a lost receipt), run a GDPR export or delete for someone who asks by mail, and in an [incident](../../docs/36-incidents.md) sign an account or a whole room out, or take a song out of a room. Code: `src/admin/admin.ts`; script: `scripts/admin.ts`.

Set up once: `bun scripts/admin.ts token` prints a random token; `bunx wrangler@4.173.1 secret put ADMIN_TOKEN --env <staging|production>` and paste it. Keep it in a password manager. Without the secret (or with one under 32 characters) every `/api/admin/*` call answers `404`, as does a wrong token, so the routes can't be probed. The routes send no CORS headers, so no web page can call them.

```sh
export FRETLINE_ADMIN_TOKEN=…   # from the password manager; not on the command line, so not in shell history
bun scripts/admin.ts https://sync.example.com lookup someone@example.com
bun scripts/admin.ts https://sync.example.com grant  someone@example.com pro
bun scripts/admin.ts https://sync.example.com grant  someone@example.com bands 365   # days, default 365
bun scripts/admin.ts https://sync.example.com revoke someone@example.com pro       # or bands
bun scripts/admin.ts https://sync.example.com export someone@example.com > export.json
bun scripts/admin.ts https://sync.example.com delete someone@example.com           # asks you to type the email again
bun scripts/admin.ts https://sync.example.com signout someone@example.com          # everywhere, room keys too
bun scripts/admin.ts https://sync.example.com room <room>                          # its songs, and who can get in
bun scripts/admin.ts https://sync.example.com signout-room <room>
bun scripts/admin.ts https://sync.example.com remove-song <room> <song id>
bun scripts/admin.ts https://sync.example.com counts 4                             # weekly totals, default 8 weeks
```

`signout`, `signout-room` and `remove-song` print what they will do and stop there. Run them again with `--yes` to do it.

| Call (all `POST /api/admin/…`, `Authorization: Bearer <ADMIN_TOKEN>`) | Body                                                      | Returns                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lookup`                                                              | `{ email }`                                               | `{ account, purchases, sessions, rooms, backup }` (backup: counts and bytes, no contents)                                                                                                                                                  |
| `grant`                                                               | `{ email, product: 'pro' \| 'bands', days? }`             | `{ purchase, account }`: a `manual:…` purchase, kept by every recompute                                                                                                                                                                    |
| `revoke`                                                              | `{ email, product }`                                      | `{ changed, account }`: Pro purchases become refunded and stay so (a new `grant` gives Pro back); Bands ends now with no grace                                                                                                             |
| `export`                                                              | `{ email }`                                               | the account's own export (`GET /api/account/export`)                                                                                                                                                                                       |
| `delete`                                                              | `{ email, confirm }` (`confirm` repeats the email)        | `{ ok }`: the same as the user deleting their account (rooms passed on or deleted, backup deleted, purchases kept without the account)                                                                                                     |
| `signout`                                                             | `{ email }`                                               | `{ sessions, rooms }`: how many devices and rooms the account was signed out of                                                                                                                                                            |
| `room`                                                                | `{ room }`                                                | `{ songs: [{ id, title, takes, bytes }], members, guests, devices, invites }`: guests are members without an account, the last four are counts                                                                                             |
| `signout-room`                                                        | `{ room, confirm }` (`confirm` repeats the room)          | `{ members, guests, devices, invites }`, as they were before                                                                                                                                                                               |
| `remove-song`                                                         | `{ room, song, confirm }` (`confirm` repeats the song id) | `{ removed: { id, title, takes, bytes }, used }`: `used` is what the room's takes hold now                                                                                                                                                 |
| `counts`                                                              | `{ weeks? }`                                              | `{ weeks: [{ week, bands, rooms, songsEditedTogether, takesShared }], failed, partial }`: totals over all rooms, worked out on request and not stored. What each number means: [docs/35](../../docs/35-pilot.md#part-2-reading-the-counts) |

Notes:

- Refund a Polar purchase in Polar first; its webhook takes Pro away by itself. Use `revoke` when it didn't (endpoint down) or for a refund made outside Polar. Revoking Bands doesn't cancel the subscription: cancel it in Polar, or the next renewal gives Bands back.
- Someone who deleted their account and signs up again doesn't get a past Pro back automatically: check the Polar receipt and `grant` it.
- Change of email (docs/28 §8, support only): not in the tool. `bunx wrangler@4.173.1 d1 execute fretline-accounts-production --env production --remote --command "UPDATE accounts SET email = '<new>' WHERE email = '<old>'"`, after checking the new address isn't already an account.
- Logs say `admin <action>` and nothing else.

## WebSocket

Messages are `ClientMsg` and `ServerMsg` in `packages/song-core/src/live/protocol.ts`. The first message is `hello { key, protocol, have }`, where `have` maps the songs to follow to the last sequence seen (0 = none). The server answers `welcome`, then each song's missing batches, or a `snapshot` when the client has nothing or is more than 2000 batches behind. After that:

- `ops { song, batch }` → `batch` to everyone following the song, the sender included (its echo confirms it), or `reject` to the sender alone.
- `presence { song, at }` → to the others following the song.
- `takes { song, takes }` from the server after catch-up and whenever a take is added, changed or deleted.
- `note { song, note }` adds or changes a note on a bar, `noteDelete { song, id }` deletes one → `notes { song, notes }` to everyone following the song (also sent after catch-up), or `noteError` to the sender alone. Anyone, viewers too, writes and resolves notes; only the writer edits the text; the writer or the owner deletes.
- `open` / `close` follow or unfollow a song; `ping` → `pong`.

Limits: 50,000 ops and 4 MB per batch, 7.5 MB for a batch together with the old values it replaces (one row of the edit log; Cloudflare stores at most 8 MB per row), 24 MB of keys per song, 200 songs per room, about 40 messages per second per connection. Notes: 500 per song, 2000 characters each. Takes: 90 MB each (about 10 minutes of the app's mono 24-bit WAV), 500 per song. People per room and the recordings quota: see Quotas.

## Quotas (D4)

Recordings are the one cost that grows with use (R2, about $0.015 per GB-month), so they have a quota. Set in `wrangler.jsonc` `vars`:

| Var                | Default | What                                                                                                                                                                                                                                                                                          |
| ------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TAKES_QUOTA_GB`   | 10      | Recordings a **band** keeps. A band is everything its owner shares: the quota covers all the rooms the owner's account owns together, so sharing more songs doesn't multiply it. A room with no owner account (no accounts on the server, or an old unclaimed room) has this much on its own. |
| `MEMBERS_PER_ROOM` | 16      | People in one shared song (at most 32).                                                                                                                                                                                                                                                       |
| `ROOMS_PER_OWNER`  | 100     | Shared songs one account owns.                                                                                                                                                                                                                                                                |
| `HISTORY_DAYS`     | 90      | Edit history kept per song (see Upkeep).                                                                                                                                                                                                                                                      |

- One band gets more room by hand: `bunx wrangler@4.173.1 d1 execute fretline-accounts-production --env production --remote --command "INSERT OR REPLACE INTO quotas (account, takes_bytes) VALUES ('<account id>', 50000000000)"`.
- Full: the upload answers `507 "Your band has used its 10 GB for recordings. Delete some old takes to share new ones."`, which the app shows on the take. The Share link dialog shows the band's use from `POST …/usage`, and warns from 90 %.
- How it is counted: each room reports its takes' bytes (`X-Room-Bytes`) on every take change; the Worker keeps them in `rooms.bytes` in D1 and, on an upload, tells the room how much of the band's quota the other rooms leave it (`X-Takes-Quota`, `X-Takes-Room-Max`, set only by the Worker). Two uploads at the same moment to different rooms can go over by at most one take each.
- Rate limits on top of docs/29's: 300 take uploads a day per room, 300 old versions an hour per room (each replays the log). Accounts only.

## Upkeep, backups and restore (D5)

**History.** Each room sets a daily alarm. It drops edit batches older than `HISTORY_DAYS`, but always keeps each song's latest 2000 (what a reconnecting client catches up from). The song itself is in `state` and never needs the log. History shows versions from the oldest kept batch on; older ones answer `410 "That version is older than the history kept (90 days)."`. A client further behind than the oldest kept batch gets a snapshot. A batch resent after more than 90 days and 2000 later edits would no longer be recognised as a duplicate; no client holds unsent edits that long.

**What is backed up, and where.**

| Data                    | First way back                                                            | Second copy                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts (D1)           | D1 Time Travel: any minute of the last 30 days, built in                  | The cron's nightly SQL dump: `fretline-backups-<env>/accounts/<date>.sql`                                                                    |
| Rooms (Durable Objects) | Durable Object point-in-time recovery, 30 days (`/admin/…/rewind`)        | Daily snapshot when the room changed, and weekly when it didn't: `fretline-backups-<env>/rooms/<room>/<time>/` (parts and a `manifest.json`) |
| Takes' audio (R2)       | Not copied. R2 keeps objects durably; a take deleted by its owner is gone |                                                                                                                                              |

The lifecycle rule ([Environments and secrets](#environments-and-secrets)) removes copies after 35 days, so deleted rooms and accounts leave the backups within 35 days (docs/28 §8).

**Operator API.** `Authorization: Bearer <ADMIN_TOKEN>`. Not for the app; 404 without the secret.

| Call                                         | Body                        | Returns                                                                        |
| -------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------ |
| `GET /admin/rooms/:room/export`              |                             | the room as NDJSON (header, one line per row, end line)                        |
| `POST /admin/rooms/import`                   | a dump                      | restores it into a **new** room: `{ room, from, rows, members, missingAudio }` |
| `POST /admin/rooms/:room/import[?replace=1]` | a dump                      | into this room (must be empty unless `replace=1`)                              |
| `POST /admin/rooms/:room/backups`            | `{}`                        | `{ snapshots }`, newest first                                                  |
| `POST /admin/rooms/:room/restore`            | `{ snapshot, replace? }`    | restores an R2 snapshot into this room                                         |
| `POST /admin/rooms/:room/backup`             | `{}`                        | snapshot now                                                                   |
| `POST /admin/rooms/:room/upkeep`             | `{}`                        | prune and snapshot now (what the alarm does)                                   |
| `POST /admin/rooms/:room/rewind`             | `{ at }` (ms, last 30 days) | Durable Object point-in-time recovery: the room restarts as it was at `at`     |
| `POST /admin/accounts/backup`                | `{}`                        | the accounts SQL dump to R2 now                                                |

A restore keeps members, device keys, invites, songs, history, takes and notes, so every device carries on with its old key. Connected apps are disconnected and catch up from the restored room. Takes whose audio is no longer in R2 are unlisted (`missingAudio`). A room restored under a new id replaces the old one in the accounts index; its takes' audio stays under the old room's R2 prefix, so never restore a copy under a new id while the old room is still in use (deleting one would delete the other's audio).

### Restore runbook

Pick the case that fits, from the top: the first ones undo least. Keep the `ADMIN_TOKEN` in the environment, not on the command line: `$env:FRETLINE_ADMIN_TOKEN = '…'` (PowerShell).

1. **One room broke or lost something** (a bad edit, deleted songs): rewind it to just before. `curl -X POST https://<server>/admin/rooms/<room>/rewind -H "Authorization: Bearer $env:FRETLINE_ADMIN_TOKEN" -d '{"at": <ms>}'`. Bandmates' apps reconnect and catch up.
2. **Rewind isn't possible** (over 30 days, or the room was deleted): list its snapshots (`POST /admin/rooms/<room>/backups`), then `POST /admin/rooms/<room>/restore { "snapshot": "rooms/<room>/<time>/", "replace": true }`. A deleted room restores into its own id the same way (without `replace`). Bandmates whose app already turned it into a personal copy get it back with **Settings → Account → Get my shared songs**.
3. **The accounts database broke**: `bunx wrangler@4.173.1 d1 time-travel restore fretline-accounts-<env> --env <env> --timestamp <ISO time>` (D1 Time Travel; first the three steps under [Rollback](#rollback), and an export of the database as it is now, see [Checking backups](#checking-backups)). Afterwards delete again every account that is in the restored database but not in that export: its owner deleted it in between. Past the Time Travel window, or the database is gone: create a new one and put its id in `wrangler.jsonc`, then `bunx wrangler@4.173.1 r2 object get fretline-backups-<env>/accounts/<date>.sql --file accounts.sql --jurisdiction eu` and `bunx wrangler@4.173.1 d1 execute fretline-accounts-<env> --env <env> --remote --file accounts.sql`. The dump creates the tables and replaces rows with the same key, so it also fills an empty database made by the Worker. Sessions come back too: nobody has to sign in again.
4. **Everything** (a new Cloudflare account): accounts first (3), then each room from its newest snapshot with `bun scripts/room-backup.ts import` into a new room. The rooms get new ids, so bandmates use **Settings → Account → Get my shared songs** to fetch them again; the takes' audio has to be copied between the R2 buckets by hand first, or the takes are unlisted.
5. After any restore: `POST /admin/rooms/<room>/upkeep` writes a fresh snapshot.

A take's audio or a cloud backup deleted from R2 has no copy on the server. The original is usually still in the app of whoever recorded it or owns the song.

**Checking a backup in a fresh local server** (do this after changing the dump format, and now and then):

```sh
cd apps/sync
bun run dev                                            # server A on :8787, ADMIN_TOKEN dev-admin
bunx wrangler@4.173.1 dev --port 8788 --inspector-port 9230 --persist-to .wrangler/restore-check \
  --var JURISDICTION:none --var DEV:1 --var MAIL_TRANSPORT:dev --var ADMIN_TOKEN:dev-admin   # server B, empty
FRETLINE_ADMIN_TOKEN=dev-admin bun scripts/room-backup.ts copy --from http://127.0.0.1:8787 --room <room> \
  --to http://127.0.0.1:8788 --key <a device key of that room> --out room.ndjson
```

`copy` exports the room, imports it into a new room on B, exports that again and compares every row, then connects to B as the member whose device key you gave and checks each song arrives exactly as it was. It exits 1 on any difference. `export` and `import` do the halves on their own.

**Last drill (2026-12-21, wrangler 4.173.1, local):** a room on A with two signed-in accounts, 12 live edits from both, a take and a note. `copy` to an empty B: 36 rows, all matching, in 116 ms; over WebSocket with the bandmate's old device key the song matched key for key (14 keys). On B after restoring the accounts dump (13 rows) into its D1: history (2 sessions) and an old version opened, the room was editable (not read-only, owner's Bands came back with the accounts), a reconnect from the old sequence got only the new edit, and a new edit was ordered as 13. The take was listed with its audio missing (B has its own R2); `copy` now unlists such takes and says so. On A: a snapshot restore with `replace` brought back a deleted take's listing (its audio was gone, now unlisted on restore); the nightly cron wrote the accounts dump; `rewind` answered that wrangler dev has no point-in-time recovery; a wrong admin token got 404.

### Taking one song out of a room

For a content report that you have decided on ([Incidents](../../docs/36-incidents.md#content-report)). The owner of the room can do it in the app; this is for when they don't. `lookup` in the [support tools](#admin-support-tools) lists an account's rooms, `room` a room's songs.

```sh
export FRETLINE_ADMIN_TOKEN=…
bun scripts/admin.ts https://<server> room <room>                          # ids and titles
bun scripts/admin.ts https://<server> remove-song <room> <song id>         # says what will go
bun scripts/admin.ts https://<server> remove-song <room> <song id> --yes
```

The song goes with its history, its notes and its takes, audio included, and the members who are connected are told at once. If the call fails, run `room` again: with the song gone from the list, look in R2 → `fretline-takes-<env>` → `<room>/<song id>/` for audio that is left, and delete it.

The song stays in the server's backups until they expire: 35 days for the snapshots in R2, 30 days for point-in-time recovery. After restoring the room from before the removal, take the song out again. Each member's app keeps its last copy as a personal song; those are out of reach.

### Signing everyone out of a room

For stolen device keys: `bun scripts/admin.ts https://<server> signout-room <room>`, then the same with `--yes`. It cancels every device key and open invite and disconnects everyone; members, songs and takes stay. The app of a member who is signed in asks for a new key by itself, so **[sign a taken-over account out](#signing-an-account-out-for-someone) first**, or the thief's device gets back in too. A device that is signed out keeps its last copy as a personal song, and gets the shared one back with sign-in and **Settings → Account → Get my shared songs**. Members without an account need a new invite.

### Signing an account out for someone

They can do it themselves: **Settings → Account → Sign out everywhere**. If they can't sign in: `bun scripts/admin.ts https://<server> signout <email>`, then the same with `--yes`. It does the same as the button: ends every session, cancels the account's keys to its rooms and disconnects its devices. If the call fails, run it again.

Every account at once: `bunx wrangler@4.173.1 d1 execute fretline-accounts-production --env production --remote --command "DELETE FROM sessions"`. This does not cancel room keys.

### On a server without accounts

The support tools need the accounts database. Without it, take a song out or sign everyone out through a backup file. Edits made between the export and the import are lost, so do it in one go, and delete the takes' audio in R2 yourself.

```sh
bun scripts/room-backup.ts export --server https://<server> --room <room> --out room.ndjson
bun scripts/room-edit.ts songs room.ndjson                               # ids and titles
bun scripts/room-edit.ts remove-song room.ndjson edited.ndjson <song id> # or: sign-out room.ndjson edited.ndjson
bun scripts/room-backup.ts import --server https://<server> --file edited.ndjson --room <room> --replace
```

## Testing the app against a local server

The app's e2e tests start their own server (`apps/desktop/e2e/sync-server.ts`, a throwaway database each run) in CI, and locally with `E2E_SYNC=1`:

```sh
cd apps/desktop
E2E_SYNC=1 bunx playwright test e2e/coop.e2e.ts e2e/shared.e2e.ts
```

`coop.e2e.ts` covers accounts and band rooms (sign-in, Bands, invites, removal, handover, read-only, sign out everywhere); `shared.e2e.ts` covers editing together, takes, history, notes and copies. See docs/11-testing.md#e2e.
