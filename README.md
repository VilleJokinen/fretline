# Fretline

> Working name. Rename with a project-wide find/replace before the first release.

A fast desktop practice player for guitar tabs and backing tracks. Songs can be written by Claude and delivered straight into the app over MCP (Model Context Protocol), or imported from Guitar Pro / MusicXML / alphaTex files.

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

## Quick start (once code exists)

```bash
bun install
bun run dev            # starts the Tauri app with hot reload
bun run test           # song-core + mcp-server tests
bun run build:mcp      # compiles fretline-mcp binary
```

Connect it to Claude: see [docs/05-mcp-server.md#installing](docs/05-mcp-server.md#installing).

## Documentation

Start at [docs/README.md](docs/README.md).

## Status

Pre-alpha. M0 (feasibility spike, [spike/m0](spike/m0/README.md)) is done except for the listening verdict. M1 (`packages/song-core`: schema, validator, expander, alphaTex converter, round-trip) is done. M3's MCP server (`packages/mcp-server`) works with the running app (songs Claude writes open in Fretline); each release carries it as a Claude Desktop extension and as a standalone binary, and Settings → Claude installs either one. M2 (player app in `apps/desktop`) is feature-complete and in its week of real practice: run the desktop app with `bun run tauri dev` from `apps/desktop`, or the frontend alone in a browser with `bun run dev:web`. See the roadmap.

## License

[GPL-3.0-or-later](LICENSE).
