# 12 — Development setup

## Prerequisites

| Tool | Version | Why |
|---|---|---|
| Bun | latest 1.x | Workspaces, scripts, tests, MCP binary compile |
| Rust | stable (via rustup) | Tauri shell |
| Tauri 2 prerequisites | see tauri.app "Prerequisites" | WebView2 (preinstalled on Windows 11), MSVC build tools on Windows |
| Node.js | LTS (optional) | Only if a tool refuses to run under Bun |
| Claude Desktop and/or Claude Code | latest | MCP testing |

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
│     │  ├─ font/                  # alphaTab music font (copied from package)
│     │  └─ soundfont/default.sf2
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
bun run build:sidecar               # same, as the Tauri sidecar → apps/desktop/src-tauri/binaries/fretline-mcp-<triple>(.exe)
bun run build                       # tauri build: sidecar + frontend + installers in src-tauri/target/release/bundle
bun run bench                       # perf benchmarks
```

The sidecar must carry the Rust target triple suffix (e.g. `fretline-mcp-x86_64-pc-windows-msvc.exe`), as Tauri's `externalBin` convention requires. `packages/mcp-server/scripts/build-sidecar.ts` reads the triple from `rustc -vV` (also trying `~/.cargo/bin`), else guesses it from the platform; `TAURI_ENV_TARGET_TRIPLE` overrides it. `tauri dev` and `tauri build` rebuild it first (`beforeDevCommand` / `beforeBuildCommand`), and Tauri copies it next to the app executable as `fretline-mcp.exe`. `cargo build` / `clippy` / `test` fail until it exists once, so run `bun run build:sidecar` after a fresh clone.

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

| Job | OS | Steps |
|---|---|---|
| `ts` | ubuntu-latest | install, lint, typecheck, test, bench (report only) |
| `rust` | windows-latest | clippy, cargo test |
| `build` | windows-latest (+ ubuntu, macos on tags) | build:mcp, tauri build, upload artifacts |
| `e2e` | windows-latest, nightly | tauri-driver E2E suite |

## Releases

1. Bump versions (`package.json` files, `tauri.conf.json`, `Cargo.toml`) with one script.
2. Tag `vX.Y.Z` → CI builds installers → draft GitHub Release with changelog.
3. Sign Windows binaries if/when a certificate is available. Unsigned builds trigger SmartScreen warnings. Document that in the release notes until then.
