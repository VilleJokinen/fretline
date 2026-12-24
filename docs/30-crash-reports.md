# 30 — Crash reports, Report a problem and Send feedback (design)

Status: **local capture and Report a problem built** (Ville took the recommended answer to all five questions in section 7, 2026-12-21). Automatic upload (section 6) is not built.

Code: `src-tauri/src/diag.rs` (logs, panic hook, Rust scrubber, `diag_*` commands), `src/support/` (`scrub.ts`, `diagnostics.ts`, `feedback.ts`, `send.ts`, `address.ts`), `src/components/HelpSection.svelte`, `src/components/FeedbackForm.svelte`. Shared scrubber cases: `apps/desktop/test/scrub-cases.json`.

## In one paragraph

The app keeps a small local crash log and a log of recent lines, both scrubbed of personal data when they are written. Settings → Help → **Report a problem** turns them, plus the app version, OS, build and audio setup, into a short plain-text report that the user reads in full before anything leaves the machine. Two buttons: **Copy** and **Email support** (a prefilled mail to one placeholder address). Nothing is uploaded automatically. Automatic upload comes later, off by default and asked once; section 6 compares a hosted service with an endpoint on our own Worker and recommends the Worker.

## Goals and non-goals

- MUST: capture Rust panics, JS errors and unhandled promise rejections, in the desktop and browser builds.
- MUST: the user sees, word for word, everything that would be sent. GDPR: songs and recordings are personal data, and so are names in paths and email addresses.
- MUST: scrubbing is code with tests, not a promise. Logs on disk are already scrubbed, so a log file the user attaches by hand is safe too.
- MUST: work offline and without an account.
- MUST: support address in exactly one place, and never shown to a user while it is a placeholder.
- Non-goal now: any upload, any third-party SDK, any outside account.
- Non-goal: native crash dumps (a driver crashing inside the process). See _Limits_.

## 1. What is captured

| What                             | Desktop (Tauri)                                                                                                                                                                                                                                                                | Browser build                                                                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust panics                      | `std::panic::set_hook`, chained to the default hook. Writes message, `file:line`, thread name and a short backtrace to `logs/crash.log` before the panic unwinds (release builds use `panic = "unwind"`; the hook runs first).                                                 | —                                                                                                                                                                                                                                |
| JS errors                        | `window` `error` and `unhandledrejection` listeners: message, stack (first 20 frames), source `file:line`. Sent to Rust (`diag_log`) so they land in the same files.                                                                                                           | Same listeners; kept in `localStorage` (`fretline.diag`, last 50 entries).                                                                                                                                                       |
| Recent log lines                 | `logs/app.log` (rotated 2 × 1 MB, as `mcp.log` is); the report reads its last 200 lines, so lines from before a crash survive the restart. Today's `eprintln!` calls go through it. `console.error`/`console.warn` from the UI are copied into it (at most 60 lines a minute). | In-memory ring of the last 200 lines (`console.error`/`warn` and our own log calls); the errors are also in `localStorage`.                                                                                                      |
| Audio                            | cpal host (WASAPI today), the input device's name, sample rate, channels, sample format, buffer size, ring overruns since open, the last stream error. Output: `AudioContext` sample rate, `baseLatency`, `outputLatency`.                                                     | `AudioContext` values, the input track's `getSettings()` (sample rate, channels, echo cancellation, noise suppression, auto gain), whether the constraint ladder fell back (docs/16), device label only if permission was given. |
| App                              | Version, build (`desktop` / `web`), Tauri and WebView2 version, commit if known.                                                                                                                                                                                               | Version, build `web`, browser name and version (from the user agent).                                                                                                                                                            |
| OS                               | OS, version/build number, architecture.                                                                                                                                                                                                                                        | Platform from the user agent.                                                                                                                                                                                                    |
| Settings that matter for support | Latency offset, chosen input channel, SoundFont pack installed or not, signed in yes/no (never who).                                                                                                                                                                           | Same where they exist.                                                                                                                                                                                                           |

Each crash entry carries a timestamp and the app version. `crash.log` keeps the last 20 entries (rolled when written). On the next start the app notices a crash newer than the last one it showed and offers a one-line toast: _Fretline closed unexpectedly. Report a problem…_ (optional, section 7 Q4).

## 2. What is never captured

- Song content: no song JSON, notes, lyrics, titles or artists. Log lines name songs by id (ULID), never by title. Error messages that wrap song data must not include it (rule for code review; the scrubber cannot know a title).
- Recordings and backing audio: no samples, no file names of takes or clips (they are ids too).
- File paths that contain a user name.
- Account session token, entitlement certificate, room keys, invite tokens, invite links.
- Email addresses, the user's or anyone's.
- IP addresses, machine name, Windows user name, hardware serials.

## 3. How scrubbing works

One function per language, `scrub(text) → text`, run **when a line is written** (to the ring, `app.log`, `crash.log`, `localStorage`) and **again when the report is built** (cheap, and catches anything that slipped in). Rules, in order:

1. **Known secrets by value** (UI only). `registerSecret()` takes values the app holds that must never appear; the report registers the signed-in email. Any occurrence becomes `<token>` / `<email>`. Tokens and room keys are long random strings, so rule 3 catches them on both sides without registering.
2. **Invite links and token-looking query parameters.** `?…&i=…`, `token=`, `key=`, `code=`, `Authorization: Bearer …` → value replaced with `<token>`.
3. **Long opaque strings.** Runs of 24+ base64url characters or 32+ hex characters → `<token>`. ULIDs (26 Crockford base32, our song/take ids) are kept: they are random and not personal, and support needs them.
4. **Email addresses.** `local@domain.tld` → `<email>`.
5. **Paths.** The home directory (and the data directory) as the OS reports them → `~` / `<data>`. Then generic patterns for anything left: `C:\Users\<name>\`, `/Users/<name>/`, `/home/<name>/` → `<user>` in place of the name. Both slash styles, any case of the drive letter, and the `\\?\` prefix.

Tests: one shared JSON file of cases (input → expected) read by both `cargo test` and `bun test`, so the Rust and TS scrubbers can't drift. Cases cover each rule, a token inside a URL inside a stack trace, a Windows path with spaces, an email in an error message, and "leaves ULIDs, versions and `file:line` alone".

The report screen shows the scrubbed text in a read-only box. What the user sees is exactly what Copy copies and what Email puts in the mail.

### Audio device names

Device names can carry a person's name ("Ville's AirPods", "iPhone de Marie"). `anonymizeDeviceName` (`support/inputReport.ts`) replaces a capitalised word before a possessive (with an optional first name before it, at the start or after "(" or a quote) and a capitalised word after _de / di / da / von / van / du_ with `<name>`, in device names, the input error and fault messages. Interface and driver names ("Zoom G2X Four", "Microphone (2- Focusrite USB Audio)", "Headset (WH-1000XM4 Hands-Free AG Audio)") are left alone. Anything it misses the user still sees and can edit out (the box is editable for exactly this; the report is what is in the box when they press a button).

Device **ids** are never included: on Windows they hold endpoint GUIDs unique to the machine and say nothing to support that the name and format don't.

## 4. The report

Plain text, about 40–80 lines, meant to be read:

```
Fretline problem report
App: 0.14.0 desktop (Windows 11 26300, x64, WebView2 131)
Time: 2026-12-21 14:02 UTC

What happened (written by you):
…

Audio:
  input: Focusrite USB (WASAPI), 48000 Hz, 2 ch, f32, buffer 480, overruns 0
  output: 48000 Hz, base latency 10 ms, output latency 42 ms
  latency offset: 35 ms, input channel: 1

Recording input:
  open: Zoom G2X Four, 48000 Hz, 2 ch, i24
  device setting: a saved device, channel: input 2
  offset: -12.4 ms, calibrated 2026-12-20 (-12.4 ms, spread 0.3 ms, 10/10 clicks)
  input faults (newest first):
    deviceLost 12 s ago: The requested device is no longer available
    glitch 61 s ago: audio dropped out (xrun)
  devices (2):
    * Headset (<name>'s AirPods): default 16000 Hz, 1 ch, f32
    Zoom G2X Four: default 48000 Hz, 2 ch, i24, buffer 64–2048
        supports 2 ch i24 44100–96000; 1 ch f32 48000

Last crash (2026-12-21 13:58): panicked at src/recorder.rs:212: …

Recent errors (newest first, max 10):
…

Recent log (last 40 lines):
…
```

### Recording input (built)

`support/inputReport.ts` turns `RecordSession.reportInfo()` into the _Recording input_ lines: the open input and the format chosen (and whether it is the device's default, docs/16 fallback), the device and channel settings, whether the saved device was missing, the offset and its calibration, takes waiting to be recovered, the recorder's last 8 faults (`record_faults`, newest first, with how long ago), and every input device (`record_input_report`: default format, buffer-size range, supported ranges merged by channels and format, at most 12 per device and 12 devices; `*` is the system default). In the browser the device list is names only. Gathering never throws: a backend call that fails leaves its part empty.

## 5. Where it goes now

- **Settings → Help** is a new section (small change to the section list in `SettingsDialog.svelte`; the screen itself is its own component). It holds _Report a problem_, the version, and where the logs live (desktop: _Open logs folder_).
- **Report a problem**: a text field "What happened?", the generated report below it (editable), and two buttons:
  - **Copy** puts the whole report on the clipboard.
  - **Email support** copies too, then opens `mailto:` with a subject (`Problem report — Fretline 0.14.0`) and a body made of the user's description and the report. `mailto:` URLs over ~2 000 characters break on some Windows mail handlers, so when the report is longer the body holds the description plus _"The full report is on your clipboard: paste it here."_ Desktop opens the link with the shell opener; the browser build sets `location.href`.
- **Send feedback** (built), below Report a problem and as _Send feedback…_ in the command palette (Ctrl+K). Two questions, _What were you doing?_ and _What would you like?_, and an optional reply address. As soon as something is typed, a read-only box shows the whole text: the answers, the reply address if given, and the app version and build (`desktop` or `web`). No logs, audio setup or operating system. **Copy feedback** and **Email feedback** work like the report's buttons (`support/send.ts`). The answers are scrubbed like a report, so a pasted invite link loses its token; the reply address is kept. It works offline and without an account.
  - There is no server endpoint for it. A mail from the user's own mailbox already shows them what leaves, needs no storage, rate limits or deletion on our side, and gives a way to answer. The cost is that someone without a mail program has to paste the text somewhere.
- **Support address**: set in one file, `support-address.ts` at the repository root. The app, the site (footer, help, press, legal pages, launch post) and the Claude plugin read it from there. It is a placeholder today, and `SUPPORT_EMAIL` is `null` while it is: the app hides **Email support** and says to copy the report instead, the site says support by email isn't set up yet, and unfinished drafts keep showing `{{SUPPORT_EMAIL}}`.

### Setting the support address

1. Make a mailbox you read, and send it a test mail.
2. Put the address in `ADDRESS` in `support-address.ts`. Nothing else holds a copy.
3. Run `bun test support-address`. It checks that the surfaces agree and that no other file has its own support address.
4. Release the app (desktop and browser builds) and rebuild the site. Copies of the app installed before that keep saying it isn't set up.
5. Fill in the mailbox provider in `legal/privacy.md` (`{{SUPPORT_MAIL_PROVIDER}}`, `{{SUPPORT_MAIL_REGION}}`, `{{SUPPORT_RETENTION}}`).

## 6. Later: opt-in automatic upload (not built now)

Off by default. Asked once, after the first crash the user sees (not at first run): _"Send crash reports automatically? They contain the same scrubbed text you can see in Report a problem."_ Yes / No, changeable in Settings → Help. Nothing is sent without that yes.

|                                | Hosted (Sentry)                                                                                                                                                                      | Endpoint on our Worker (`apps/sync`)                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Cost                           | Free Developer plan: one user, ~5 000 errors/month                                                                                                                                   | Inside the Workers plan we already use; a few KB per report in D1 or R2                                |
| EU hosting                     | Yes, Germany region on every plan, chosen when the org is created and fixed after. US company, no EU contracting entity: needs a DPA and a line in the privacy policy as a processor | Same Cloudflare account and EU jurisdiction choice as accounts (docs/28); no new processor             |
| Tauri support                  | Rust SDK plus a community Tauri 2 plugin (`tauri-plugin-sentry`, labelled experimental); minidumps through a second crash-reporter process                                           | Nothing to add: the app POSTs the report text it already builds                                        |
| What gets sent                 | SDK events: breadcrumbs, device context, IP by default. We must configure it down and still trust the SDK to match the preview                                                       | Exactly the text the user previewed. The "you see everything" rule stays true by construction          |
| Native crashes (driver faults) | Yes, with minidumps                                                                                                                                                                  | No, panics and JS errors only                                                                          |
| Grouping, alerts, dashboards   | Built in                                                                                                                                                                             | None at first: a list in a small admin view or a daily mail. Group by first stack line later if needed |
| New account / sign-up          | Yes                                                                                                                                                                                  | No                                                                                                     |
| Effort                         | Medium (SDK, config, scrub hooks, privacy text)                                                                                                                                      | Small (one route, rate limit, size cap, delete after 90 days)                                          |

**Recommendation: the Worker endpoint.** At the app's size the volume is small, the strongest privacy promise ("what you see is what is sent") holds without trusting a third-party SDK, and there is no new processor to list or account to open. The real gap is native driver crashes; if support mail shows those are common, add Sentry's minidump path then, behind the same opt-in.

## Limits

- A native crash inside an audio driver (access violation in the WASAPI/ASIO code) kills the process without running the panic hook. The report can still show the last log lines (written before the crash) and the audio setup. Covering these needs a minidump writer in a second process (section 6).
- `panic = "unwind"`: a panic ends the task or thread it happens in, and the app keeps running. In a command on the blocking pool the caller gets an error (decoding says which file). A long-running background thread that panics stays stopped until restart, and one on the main thread still closes the app. The hook writes the entry synchronously first.
- The browser build loses the in-memory ring on reload; only the errors kept in `localStorage` survive.

## 7. Choices for Ville

1. **Upload, later:** Worker endpoint (recommended) or Sentry?
2. **Placeholder address:** `support@example.invalid` in one constant (recommended), or hide the Email button until the real address exists? _Since changed: the button is hidden until the address is set (section 5)._
3. **Editable report box** so a user can remove a device name before sending (recommended), or read-only?
4. **After a crash:** one-line toast on next start offering _Report a problem_ (recommended), or only the Help screen?
5. **Log file on desktop:** `logs/app.log` 2 × 1 MB plus `logs/crash.log` last 20 entries (recommended), or memory only?
