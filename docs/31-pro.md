# 31 — Pro features and the launch switch

Status: built behind `PRO_GATING_ENABLED = false` (`apps/desktop/src/account/pro.ts`). Nothing changes for users until it is switched on.

## What is Pro

| Pro (one-time purchase, needs an account) | Free (no account) |
|---|---|
| Recording and takes (Record, Shift+R) | Player, import, loop, speed trainer, count-in |
| Transcribe a take to tab | Tab editor |
| WAV export of the mix and stems | Claude connection (MCP), except the stats tool |
| Practice history and stats (the stats panel) | Daily goal and streak in the library |
| Exercises from practice stats (`get_practice_stats`, the `from_practice_stats` prompt) | Playing, exporting and deleting existing takes |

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

## Launch checklist

1. Put the production public key in `TRUSTED_KEYS` (`account/cert.ts`).
2. Set `PRO_GATING_ENABLED = true`.
3. Check the upgrade prompt's checkout link (Settings → Account).
