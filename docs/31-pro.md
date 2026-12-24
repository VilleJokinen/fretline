# 31 — Pro features and the launch switch

Status: built behind `PRO_GATING_ENABLED = false` (`apps/desktop/src/account/pro.ts`). Nothing changes for users until it is switched on.

## What is Pro

| Pro (one-time purchase, needs an account)                                                                                        | Free (no account)                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Recording and takes (Record, Shift+R)                                                                                            | Player, import, loop, speed trainer, count-in                                                                    |
| Transcribe a take to tab                                                                                                         | Tab editor                                                                                                       |
| WAV export of the mix and stems                                                                                                  | Claude connection (MCP), except the stats tool                                                                   |
| Practice history and stats (the stats panel)                                                                                     | Daily goal and streak in the library                                                                             |
| Exercises from practice stats (`get_practice_stats`, the `from_practice_stats` prompt)                                           | Playing, exporting and deleting existing takes; exporting any song as Guitar Pro, MIDI, alphaTex or its own file |
| Cloud backup of personal songs (`account/backup.svelte.ts`; the server checks Bands, not Pro, separately from the launch switch) |                                                                                                                  |

Pro is read from the account's signed entitlement certificate (docs/28 §5): `app.account.pro`. It works offline.

## Never lock anyone out

- A locked feature opens the upgrade prompt (`UpgradeDialog.svelte`); it never hides songs or recordings.
- Existing takes still play, export one by one (Export in the take inspector), copy to backing and delete.
- Practice stats keep being written for everyone, so a user who buys Pro sees their whole history.
- Shared songs: a bandmate's takes play for everyone.

## How it is wired

- `proLocked(gating, pro)` in `pro.ts` is the one rule. `App.proGating` starts as the constant; tests set it.
- `App.requirePro(feature)` returns true or opens the prompt. It guards `toggleRecording`, `RecordSession.start`, `RecordSession.transcribe` and `RecordSession.exportWav`. The stats panel shows a Pro card instead of the numbers.
- The heartbeat (`runtime/app.json`) carries `plan: { gated, pro }`. The MCP server reads it, even when stale, and `get_practice_stats` answers with an upgrade note when `gated && !pro`. No heartbeat, or one from an older app: not gated.

## Buying and managing (Settings → Account)

- Signed in: a **Plan** block with **Get Pro** (hidden once owned), **Get Bands** (hidden while Bands is active), **Manage subscription** (once Pro or Bands was bought) and **Restore purchase**.
- The links come from one constant, `CHECKOUT_URL` in `apps/desktop/src/account/checkout.ts` (placeholder `https://example.com/checkout/`): `<base>pro`, `<base>bands` and `<base>manage`, each with `?customer_external_id=<account id>` (`ACCOUNT_PARAM`). That is how the Polar webhook finds the account (apps/sync/src/billing/polar.ts).
- Desktop opens them in the default browser (`account_open_page`, https only); the browser build opens a tab.
- When the window gets focus again after a page was opened, the app fetches a fresh certificate once. **Restore purchase** does the same on demand and says what it found ("Up to date: Pro on this account." or "No purchase found for <email>…"). Offline it says so; Pro keeps working.
- Signed out: the account section says to sign in first, because a purchase belongs to an account. The upgrade prompt's button goes to checkout when signed in, else to sign-in.

## Launch checklist

1. Put the production public key in `TRUSTED_KEYS` (`account/cert.ts`).
2. Set the repository variable `SYNC_SERVER_PRODUCTION` (GitHub → Settings → Secrets and variables → Actions → Variables) to the production sync server's address; release and web builds read it as `VITE_SYNC_SERVER`, which becomes `DEFAULT_SYNC_SERVER` (`apps/desktop/src/shared/client.ts`). While it is empty, signing in needs a server address typed in Settings → Sharing, so a buyer would hit a dead end.
3. Set `PRO_GATING_ENABLED = true`.
4. Set `CHECKOUT_URL` to the real store and check that Pro, Bands and Manage pages accept `?customer_external_id=`.
