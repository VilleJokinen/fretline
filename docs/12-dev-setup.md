# 12 — Development setup

## Prerequisites

| Tool                              | Version                         | Why                                                                                                                                                                                                                                                     |
| --------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bun                               | latest 1.x, the version CI uses | Workspaces, scripts, tests, MCP binary compile. Bundle sizes differ between versions: 1.4.5 builds a start bundle 2.5 KB bigger than 1.5.0, over the budget                                                                                             |
| Rust                              | stable (via rustup)             | Tauri shell                                                                                                                                                                                                                                             |
| Tauri 2 prerequisites             | see tauri.app "Prerequisites"   | WebView2 (preinstalled on Windows 11) and MSVC build tools on Windows; Xcode command line tools on macOS; `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev patchelf libasound2-dev` (ALSA, for recording) on Debian/Ubuntu |
| Node.js                           | LTS (optional)                  | Only if a tool refuses to run under Bun                                                                                                                                                                                                                 |
| Claude Desktop and/or Claude Code | latest                          | MCP testing                                                                                                                                                                                                                                             |

## Repo layout

```
fretline/
├─ apps/
│  └─ desktop/
│     ├─ src/                      # Svelte UI
│     │  ├─ player/                # AlphaTabPlayer.ts, clock.ts, transport
│     │  ├─ views/                 # fretboard/, highway/
│     │  ├─ practice/              # speedTrainer.ts, sessions.ts, stats.ts
│     │  ├─ library/
│     │  ├─ settings/
│     │  ├─ shortcuts/
│     │  └─ main.ts
│     ├─ public/
│     │  ├─ font/                  # Bravura.woff2 + licenses (copied from alphaTab by vite.config.ts, gitignored)
│     │  └─ soundfont/sonivox.sf2  # (same)
│     ├─ src-tauri/
│     │  ├─ src/                   # main.rs, watch.rs, paths.rs, heartbeat.rs, commands.rs
│     │  ├─ binaries/              # fretline-mcp-<target-triple>(.exe), built by script
│     │  ├─ capabilities/          # Tauri permission files
│     │  └─ tauri.conf.json
│     └─ vite.config.ts
├─ packages/
│  ├─ song-core/
│  │  └─ src/ schema.ts validate.ts timing.ts tuning.ts expand.ts to-alphatex.ts migrate.ts ids.ts paths.ts
│  ├─ mcp-server/
│  │  └─ src/ index.ts tools/ resources/ prompts/ io.ts
│  └─ fixtures/
├─ bench/
├─ docs/
├─ .github/workflows/ci.yml
├─ package.json                    # workspaces: ["apps/*", "packages/*"]
└─ bunfig.toml
```

## Commands

```bash
bun install                         # all workspaces

bun run dev                         # Tauri dev: Vite + Rust, hot reload
bun run dev:web                     # frontend only, in a browser (http://localhost:5181)
cd apps/desktop; bun run tauri dev  # desktop app (set FRETLINE_HOME to a dev data dir first)
cd apps/desktop; bun run tauri build --no-bundle   # release exe, no installers
cd apps/desktop; bun run tauri build               # + MSI and NSIS installers in src-tauri/target/release/bundle (first run downloads WiX and NSIS)
bun run build:web                   # frontend production build (apps/desktop/dist)
bun run dev:mcp                     # MCP server from source (stdio)
bun run inspect:mcp                 # MCP Inspector against the source server

bun run test                        # all TS tests
bun run test:update-golden          # regenerate converter goldens (review the diff!)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml

bun run lint                        # eslint + prettier --check + clippy
bun run typecheck                   # tsc --noEmit across workspaces

bun run build:mcp                   # standalone binary → packages/mcp-server/dist/fretline-mcp(.exe)
bun run release:mcp [version]       # MCP release assets → packages/mcp-server/dist/release (docs/05#installing)
bun run build                       # tauri build: frontend + installers in src-tauri/target/release/bundle
bun run package:msix                # Microsoft Store MSIX → src-tauri/target/msix ([33](33-microsoft-store.md)); --test for a signed sideload build
bun run bench                       # perf benchmarks
bun run design:shots <folder>       # the same pictures of the app and website every time (docs/design); CHROME_PATH for another Chrome
```

The MCP server is not bundled with the app; Settings → Claude downloads it from the GitHub release matching the app version ([05](05-mcp-server.md#installing)). A dev build is `0.0.0`, which has no release: run the server from source or `bun run build:mcp` instead.

## Using a dev data dir

Never develop against your real library:

```bash
# PowerShell
$env:FRETLINE_HOME = "$PWD\.dev-home"; bun run dev
```

Debugging the desktop window: set `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` before launching, then open `http://127.0.0.1:9333` (or drive it over the Chrome DevTools Protocol).

Point the dev MCP server at the same folder in Claude Desktop's config (`env.FRETLINE_HOME`) so Claude writes into the dev library.

## Conventions

- **TypeScript:** `strict: true` plus `noUncheckedIndexedAccess`, no `any` in `song-core` source. ESM only. Pinned to TypeScript 6.x until typescript-eslint supports 7.
- **Formatting:** Prettier (TS/Svelte/JSON/MD), rustfmt.
- **Commits:** Conventional Commits (`feat(song-core): …`, `fix(player): …`). Enables changelog generation.
- **Branches:** `main` is always releasable. Feature branches → PR → squash merge.
- **ADRs:** any decision that changes a dependency, a format or an IPC contract needs an ADR in `docs/adr/` (copy `0000-template.md`).
- **Docs:** a PR that changes behaviour described in `docs/` must update the doc in the same PR.

## CI (`.github/workflows/ci.yml`)

| Job       | OS             | Steps                                              |
| --------- | -------------- | -------------------------------------------------- |
| `changes` | ubuntu-latest  | decides whether the pull request only changes docs |
| `ts`      | ubuntu-latest  | install, lint, typecheck, test                     |
| `rust`    | windows-latest | clippy, cargo test                                 |
| `build`   | windows-latest | tauri build, upload artifacts                      |
| `e2e`     | ubuntu-latest  | Playwright against the browser build               |
| `perf`    | ubuntu-latest  | performance against the base commit, bundle budget |

A pull request that only changes docs, `legal/`, the changelog or READMEs on the list in `ci/scope.mjs` runs `ts` in full (it has the tests that read those files) and skips every step of the other jobs. The jobs still start, on Linux, and report success, because some are required checks. [03](03-song-format.md) and [13](13-authoring-guide.md) are built into the MCP server, so they run everything, as does any file not on the list. On `main` everything always runs.

## Releases

`.github/workflows/release.yml`, on a pushed tag `vX.Y.Z`:

1. `server` (ubuntu): fails unless the tag matches `tauri.conf.json` → `version`; runs the tests and `bun run release:mcp`; creates a **draft** release with generated notes and the MCP assets (`fretline.mcpb`, `fretline-mcp-*.gz`, `SHA256SUMS`).
2. `app-windows`: fails unless the updater signing secrets are set, builds with `tauri.updater.conf.json` so the installers get a `.sig`, and uploads the MSI and NSIS setup to the draft. macOS and Linux jobs were removed after 0.13.0 ([02](02-architecture.md#platform-targets)); get them back from the `v0.13.0` tag if those builds return.
3. `manifest`: downloads the `.sig` files from the draft and writes `latest.json` (`apps/desktop/scripts/updater-manifest.ts`, notes from the draft's generated notes), then uploads it.
4. `publish`: marks the release published and latest once all jobs pass, and copies it to R2 when the secrets are set ([R2 mirror](#r2-mirror)). The app finds the server by its own version, so a version must not be reused.

To release: bump the version in `tauri.conf.json` (and `Cargo.toml`, `package.json` files), merge, then `git tag vX.Y.Z && git push origin vX.Y.Z`.

Not done yet: code signing (unsigned builds and server binaries trigger SmartScreen warnings; say so in the release notes). The Microsoft Store build is signed by the Store; it is built and uploaded by hand, not by this workflow ([33](33-microsoft-store.md)).

### Updates

Installed apps update themselves with the [Tauri updater](https://v2.tauri.app/plugin/updater/):

- About 4 s after startup (Settings → Updates → "Check for updates at startup", on by default) the Rust shell fetches `latest.json` from the hosts in `downloads.json`, in order ([Download hosts](#download-hosts)); today that is only `https://github.com/VilleJokinen/fretline/releases/latest/download/latest.json`. A newer version shows a banner with the release's change lines: **Update and restart**, **Later**, or **Skip this version** (stored as `updates.skipVersion`; Settings → **Check now** still offers it).
- **Update and restart** downloads the update for the way the app was installed and checks its signature against `plugins.updater.pubkey` in `tauri.conf.json`. The signature also has to name the announced version (`requireSignedVersion`), so an altered `latest.json` can't pass an older installer off as a new one; `tauri build` records it, and the release's `manifest` job fails when it is missing or different. Then it saves what the window's close would save (unsaved edits, practice stats, settings), since the installer ends the app without any close handler, and installs: on Windows the MSI or NSIS installer in passive mode (`windows-x86_64-msi` or `-nsis`, falling back to `windows-x86_64` = NSIS). The app then restarts. It waits while a take is recording or an edit to the open shared song hasn't reached the server. macOS and Linux installs stay on 0.13.0: newer releases have nothing for them.
- When something fails (no network, a server error, a broken or foreign `latest.json`, a cut-off or wrongly signed installer, a full disk) the banner says why, the app carries on and the button tries again. A host that stays silent for 60 s counts as failed. `updater_tests.rs` covers these against a local server and a key made for the test.
- Debug builds never check or install updates.
- `0.1.0` has no updater: users of it install the next version by hand once.

The signing key pair was made with `tauri signer generate`. The public key is in `tauri.conf.json`; the private key and its password are kept offline by the maintainer and stored as the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Losing the private key means installed apps can't verify any later update: they would have to reinstall by hand once a new key ships. Never commit it.

### Download hosts

Every address the app downloads from is built from `downloads.json` at the repo root, read by the Rust shell (`src-tauri/src/downloads.rs`, compiled in) and by the scripts (`apps/desktop/scripts/downloads.ts`):

```json
{ "primary": null, "github": "VilleJokinen/fretline" }
```

| What                              | Path below a host's base                                                | Used by                                          |
| --------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------ |
| `latest.json`                     | GitHub: `releases/latest/download/latest.json`; own host: `latest.json` | updater (`updater.rs`)                           |
| Installers named in `latest.json` | `<tag>/<file>`                                                          | updater                                          |
| MCP server, `.mcpb`, `SHA256SUMS` | `v<version>/<file>`                                                     | Settings → Claude (`mcp.rs`)                     |
| Sound pack                        | `soundfont-generaluser-gs-2.0.3/GeneralUser-GS-2.0.3.sf2`               | Settings → Sounds (`soundfonts.rs`), `pages.yml` |

The base for `<tag>/<file>` is `https://github.com/<github>/releases/download` on GitHub and `<primary>/releases` on the own host, so a GitHub release maps one to one onto a folder in the bucket. While `primary` is `null` nothing changes: GitHub is the only host. Once it is set:

- the app tries the own host first and GitHub second, for every download and for `latest.json`. Every file is checked against a SHA-256 the app already knows (or the release's `SHA256SUMS`, or the updater signature), so the fallback never trusts a host more.
- `updater-manifest.ts` writes installer URLs on the own host into `latest.json`, including the copy uploaded to GitHub. Older installed apps still read GitHub's `latest.json`, get sent to the own host for the installer, and after updating read the own host first.
- `tauri.conf.json` → `plugins.updater.endpoints` must list the same URLs (the app sets them at runtime; `test/downloads.test.ts` fails when the two differ). Print them with `bun apps/desktop/scripts/downloads.ts latest`.

Moving off GitHub, in order:

1. Buy the domain, create the R2 bucket with a custom domain, and fill it with the existing tags' files (at least the latest release and the sound pack).
2. Set `primary` (for example `https://downloads.example.com`), update the updater endpoints in `tauri.conf.json`, and release. That release goes to both hosts.
   Make sure `<primary>/latest.json` answers before the release. The app moves on to GitHub when a host is down, answers an error or answers something that isn't `latest.json` (a parked-domain page, say), but an old `latest.json` left on the own host is believed.
3. Wait until most installs run that release (or later) before the repo goes private: a private repo's release files answer 404 without a login. See [what old copies need](#what-old-copies-need).
4. Drop the GitHub entry only in a later release, once nothing reads it.

#### What old copies need

Releases up to 0.13.0 predate `downloads.json` and have GitHub addresses of `VilleJokinen/fretline` built in. Nothing in them can be changed, so these have to keep answering without a login:

| Old copies ask for                                                                    | Without it                                          |
| ------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `releases/latest/download/latest.json`                                                | they never update again, and nothing tells the user |
| `releases/download/soundfont-generaluser-gs-2.0.3/GeneralUser-GS-2.0.3.sf2`           | "better sounds" fails to download                   |
| `releases/download/v<their version>/SHA256SUMS`, `fretline.mcpb`, `fretline-mcp-*.gz` | connecting Claude fails                             |

The **last public release** is the one that moves them. It has `primary` set, so its `latest.json` names installers on the own host for `windows-x86_64`, `windows-x86_64-nsis` and `windows-x86_64-msi`, and it is signed with the same updater key. After the repo goes private, rename it, create a public repo under the old name and give it: that release, marked latest, with its `latest.json`; the sound pack release under its tag; and the MCP assets of each older version that should still be able to connect Claude. The release workflow publishes to the repo it runs in, so this public copy is made by hand, once; later releases reach moved copies through the own host.

### R2 mirror

With four repository secrets set, the release workflows also copy every release to a Cloudflare R2 bucket, in the layout [Download hosts](#download-hosts) expects. Without them those steps are skipped and nothing else changes. No job runs on its own: the copy is a step in workflows that already run.

| Secret                 | Value                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------- |
| `R2_ACCOUNT_ID`        | Cloudflare account ID (R2 overview page). The S3 endpoint is `https://<id>.r2.cloudflarestorage.com`. |
| `R2_ACCESS_KEY_ID`     | Access key of an R2 API token with **Object Read & Write** on this bucket only                        |
| `R2_SECRET_ACCESS_KEY` | Its secret                                                                                            |
| `R2_BUCKET`            | Bucket name                                                                                           |

Bucket layout:

```
latest.json                                  the updater's, no-cache; replaced only once a release is live on GitHub
latest/windows-x64-setup.exe                 newest NSIS setup, 5 min cache: the website's download button
releases/v0.14.0/Fretline_0.14.0_x64-setup.exe   every file of the GitHub release, immutable
releases/v0.14.0/latest.json ...
releases/soundfont-generaluser-gs-2.0.3/GeneralUser-GS-2.0.3.sf2
```

What copies what (all through `.github/scripts/r2-mirror.sh <tag> files|latest|all`, which downloads the GitHub release's files and uploads them with the AWS CLI on the runner):

- `release.yml` → `publish`: the release's files, then publishes the GitHub release, then `latest.json`, so the updater never sees a version whose installers aren't there yet. `server` fails at the start when `downloads.json` sets `primary` but a secret is missing, since that release's `latest.json` would point at files that never arrive.
- `sound-pack.yml`: its pre-release's files.
- `r2-mirror.yml` (run by hand, input `tag`, optional `latest`): copies an existing release, to fill a new bucket or retry a failed copy.

Setting up the bucket: create it in Cloudflare → R2, connect the custom domain that will be `primary` (Settings → Custom Domains; public access through `r2.dev` can stay off), create the API token, add the secrets, then run **Copy a release to R2** for the sound pack tag and the newest `v*` tag (with `latest` ticked). Check `https://<domain>/latest.json` and one installer URL in a browser before setting `primary`.

## Web version on GitHub Pages

`.github/workflows/pages.yml` builds the browser build (`bun run build:web`) and deploys it to GitHub Pages on every push to `main`. It is hosted at the root of a domain (for example `fretline.villejokinen.fi`), so Vite's default base `/` is correct. The web build has no desktop features: no file-backed library (songs live in IndexedDB), no audio recording, no MCP bridge, no updater. One-time setup: repo Settings > Pages > Source = GitHub Actions; custom domain `fretline.villejokinen.fi`; Cloudflare CNAME `fretline` to `villejokinen.github.io` (DNS only until the certificate is issued, then Enforce HTTPS).
