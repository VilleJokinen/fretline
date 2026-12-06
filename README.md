# Fretline

[![CI](https://github.com/VilleJokinen/fretline/actions/workflows/ci.yml/badge.svg)](https://github.com/VilleJokinen/fretline/actions/workflows/ci.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/VilleJokinen/fretline)](https://github.com/VilleJokinen/fretline/releases/latest)

A fast desktop practice player for guitar tabs and backing tracks. Songs can be written by Claude and delivered straight into the app over MCP (Model Context Protocol), or imported from Guitar Pro / MusicXML / alphaTex files.

![Fretline playing a Claude-written riff in Drop D](docs/img/player.png)

```
Claude (Desktop / Code) ──MCP──▶ fretline-mcp ──files──▶ Fretline app ──▶ tab + synth playback
```

## Why

- Existing tab players (Guitar Pro, TuxGuitar, Songsterr) play tabs fine, but none of them close the loop with an AI author: *"write me a Drop C# palm-mute exercise at 120 → 180 BPM"* and have it open, playable, a few seconds later.
- The practice tools in most players are an afterthought. Fretline is built around looping, speed training and practice stats, and feeds those stats back to Claude so it can write targeted exercises.

## Core features (v1)

- Tab rendering with a smooth playback cursor (powered by [alphaTab](https://alphatab.net)).
- Multi-track SoundFont playback: guitar, bass, drums, keys. Per-track mute / solo / volume.
- Tempo control from 12.5 % to 200 % with no pitch change (it's synthesized from notes, not stretched audio).
- A-B looping, section looping, count-in, metronome, speed trainer.
- First-class alternate tunings (Drop C#, Drop D, Eb, 7-string…).
- MCP server: Claude can create, validate, update, list and open songs, and read practice stats.
- Strict song validator that returns machine-readable errors so Claude can fix its own mistakes.

See [docs/10-roadmap.md](docs/10-roadmap.md) for what comes after v1 (fretboard and highway views, pitch detection, stem sync).

## Install

Download from the [latest release](https://github.com/VilleJokinen/fretline/releases/latest):

| Platform | File |
|---|---|
| Windows 10/11 x64 | `Fretline_<version>_x64-setup.exe` (or the `.msi`) |
| macOS 11+, Apple Silicon and Intel | `Fretline_<version>_universal.dmg` |
| Linux x86_64 | `Fretline_<version>_amd64.AppImage` (`chmod +x`, then run) or `Fretline_<version>_amd64.deb` |

Nothing is code-signed yet:

- **Windows:** SmartScreen shows "Windows protected your PC". Click **More info → Run anyway**.
- **macOS:** Gatekeeper says the app can't be opened. Open the dmg, drag Fretline to Applications, then right-click it → **Open** → **Open** (once). On macOS 15 and later: try to open it, then **System Settings → Privacy & Security → Open Anyway**. Or run `xattr -dr com.apple.quarantine /Applications/Fretline.app`.
- **Linux:** needs WebKitGTK 4.1 (Ubuntu 22.04+, Debian 12+, Fedora 38+). The AppImage updates itself; the `.deb` does not, so install the next `.deb` by hand.

Every release also ships a `SHA256SUMS` file if you want to verify the MCP server downloads. Audio latency and rendering speed are only tuned and tested on Windows; macOS and Linux are built and unit-tested in CI but have had little hands-on testing.

## Connect Claude

First time? Follow the [step-by-step setup guide](docs/setup-guide.md) (Claude Desktop and better sounds).

The MCP server is not bundled in the installer (it would grow it ~10x). Fretline downloads it from the matching GitHub release the first time you ask: open **Settings → Claude** in the app.

**Claude Desktop:** click **Install in Claude Desktop**. It downloads `fretline.mcpb` and opens Claude Desktop's install dialog. Or download `fretline.mcpb` from the release and double-click it.

**Claude Code:** click **Download server** in Settings → Claude, then run the command Settings shows, which looks like:

```bash
claude mcp add fretline -- "C:\Users\<you>\AppData\Local\fi.villejokinen.fretline\mcp\fretline-mcp.exe"
```

The standalone binaries are also on each release (`fretline-mcp-<os>-<arch>.gz`) if you want to run the server elsewhere. Details, manual config and tool list: [docs/05-mcp-server.md](docs/05-mcp-server.md#installing).

Then ask Claude something like *"Write me a Drop C# palm-mute exercise that starts at 120 BPM and open it in Fretline"*. The song appears in the library and opens in the player.

![Looping a section with the speed trainer](docs/img/speed-trainer.png)

## Song format

Songs are plain JSON (`fretline.song`, version 1), designed to be easy for an LLM to write and cheap to validate. Sections, patterns and an arrangement keep long songs compact; every beat states its own duration.

```json
{
  "format": "fretline.song",
  "version": 1,
  "meta": { "title": "Minimal", "author": "claude", "license": "original" },
  "tempo": 100,
  "timeSignature": [4, 4],
  "tracks": [{ "id": "gtr", "name": "Guitar", "kind": "guitar", "tuning": ["E4", "B3", "G3", "D3", "A2", "E2"] }],
  "sections": [
    {
      "id": "a",
      "name": "A",
      "bars": [
        {
          "tracks": {
            "gtr": {
              "beats": [
                { "d": 4, "notes": [{ "s": 6, "f": 0 }] },
                { "d": 4, "notes": [{ "s": 6, "f": 3 }] },
                { "d": 4, "notes": [{ "s": 6, "f": 5 }] },
                { "d": 4, "rest": true }
              ]
            }
          }
        }
      ]
    }
  ]
}
```

`d` is the note value (4 = quarter, 8 = eighth), `s` the string (1 = highest) and `f` the fret. Tracks can be guitar, bass, drums or keys, in any tuning. The full spec is [docs/03-song-format.md](docs/03-song-format.md), the validator's error codes are in [docs/04-validation.md](docs/04-validation.md), and working examples are in [packages/fixtures/valid](packages/fixtures/valid). Invalid songs get machine-readable errors back, so Claude can fix its own mistakes.

## Stack at a glance

| Layer | Choice |
|---|---|
| Desktop shell | Tauri 2 (Rust) |
| UI | TypeScript + Svelte 5, Vite |
| Notation + synth | alphaTab (`@coderline/alphatab`), pinned version |
| Song format | Fretline Song JSON v1 → converted to alphaTex at load |
| Core logic | `packages/song-core` (TypeScript, Zod) shared by app and MCP server |
| MCP server | `@modelcontextprotocol/server` (TS SDK v2), stdio, compiled to a single binary with Bun |
| Tooling | Bun (workspaces, tests, compile), Cargo |

Reasoning lives in [docs/adr/](docs/adr/).

## Repository layout

```
fretline/
├─ apps/desktop/            Tauri app (Svelte frontend + src-tauri)
├─ packages/song-core/      schema, validator, alphaTex converter, types
├─ packages/mcp-server/     MCP stdio server (uses song-core)
├─ packages/fixtures/       example + golden-test songs
├─ docs/                    everything you're about to read
└─ .github/workflows/       CI
```

## Development

Prerequisites: [Bun](https://bun.sh) 1.x; for the desktop shell also Rust (stable) and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/).

```bash
bun install
bun run dev:web        # frontend only, in a browser (http://localhost:5181)
bun run dev            # full Tauri desktop app with hot reload
bun run test           # song-core + mcp-server tests
bun run lint && bun run typecheck
bun run build:mcp      # compile the fretline-mcp binary
bun run build          # desktop installers for the OS you run it on
```

More in [docs/12-dev-setup.md](docs/12-dev-setup.md); contribution rules in [CONTRIBUTING.md](CONTRIBUTING.md).

## Documentation

Start at [docs/README.md](docs/README.md).

## Status

Early release (v0.1.0). M0 (feasibility spike, [spike/m0](spike/m0/README.md)) is done except for the listening verdict. M1 (`packages/song-core`: schema, validator, expander, alphaTex converter, round-trip) is done. M3's MCP server (`packages/mcp-server`) works with the running app (songs Claude writes open in Fretline); each release carries it as a Claude Desktop extension and as a standalone binary, and Settings → Claude installs either one. M2 (player app in `apps/desktop`) is feature-complete and in its week of real practice: run the desktop app with `bun run tauri dev` from `apps/desktop`, or the frontend alone in a browser with `bun run dev:web`. See the roadmap.

## License

[GPL-3.0-or-later](LICENSE).
