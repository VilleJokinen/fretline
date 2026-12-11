# Fretline

[![CI](https://github.com/VilleJokinen/fretline/actions/workflows/ci.yml/badge.svg)](https://github.com/VilleJokinen/fretline/actions/workflows/ci.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/VilleJokinen/fretline)](https://github.com/VilleJokinen/fretline/releases/latest)

A desktop practice player for guitar and bass tabs with backing tracks. Claude can write songs and exercises straight into the app over MCP (Model Context Protocol). You can also import Guitar Pro, MusicXML and alphaTex files.

![Fretline playing Glass Harbor, a Claude-written song, with the section timeline and transport at the bottom](docs/img/player.png)

```
Claude (Desktop / Code) ──MCP──▶ fretline-mcp ──files──▶ Fretline app ──▶ tab + synth playback
```

## Why

- Existing tab players (Guitar Pro, TuxGuitar, Songsterr) play tabs fine, but none of them close the loop with an AI author: *"write me a Drop C# palm-mute exercise at 120 → 180 BPM"* and have it open, playable, moments later.
- The practice tools in most players are an afterthought. Fretline is built around looping, speed training and practice stats, and feeds those stats back to Claude so it can write targeted exercises.

## Features

**Player**

- Tab rendering with a smooth playback cursor, in a **Page** or **Strip** view (powered by [alphaTab](https://alphatab.net)).
- Multi-track playback: guitar, bass, drums, keys. The **Tracks** popover sets solo, mute, volume and which tracks show, and marks your own part (★) so **play along** mutes it.
- Speed from 25 % to 200 % with no pitch change (it's synthesized from notes, not stretched audio).
- Alternate tunings (Drop D, Drop C#, Eb, 7-string and others).
- A section timeline under the score: click a section to loop it.
- **Ctrl+K** command palette for actions, sections and songs. Every action has a rebindable shortcut, and **F1** shows them all.

**Practice**

- A-B and section loops, count-in, metronome and a speed trainer (**T**) that raises the tempo pass by pass.
- Loops never turn on by themselves: selecting a range or clicking a section only sets it, and the Loop button (or **Loop <section>** in the palette) turns looping on. The speed trainer needs a loop that's already on.
- Grade each loop pass good or bad (**G** / **B**).
- Practice stats per song (**S**), a target BPM per song, and an optional daily minutes goal with a streak.
- Practice mode (**F11**) fills the screen with the score and a minimal transport.

**Sounds**

- Each track gets its own sound in the Tracks popover (clean, overdrive or distortion guitar, acoustic, nylon, several basses, keys, pads, strings). Song JSON files remember the choice.
- Settings → Audio can download a fuller sound pack (GeneralUser GS, 31 MB), load your own `.sf2`/`.sf3` SoundFonts, and add reverb to the whole mix.
- Experimental: the SpessaSynth audio engine (Settings → Audio → Experimental). It adds per-track effects, starting with an amp sim on distorted guitars. Off by default; applies after a restart.

**Library**

- Search, tags, sort, rename, and removal with Undo (removed songs are kept in the trash for 30 days).
- **Share** (⇪ in the library) saves a song as one `.fretline` file, optionally with your recorded takes, into the export folder. Double-click a `.fretline` (or import it) to add it as a new song. Fretline runs as a single instance, so opening a file focuses the open window.
- Claude's new songs show a "new" badge until you open them. A song that Claude edits while it's open reloads in place.

**Claude (MCP server)**

- Tools to write, check and manage songs: `create_song`, `update_song`, `upsert_section`, `patch_song`, `validate_song`, `review_song`, `critique_song`, `get_song`, `list_songs`, `delete_song` and `open_song`.
- Tools to read your practice and app state: `get_practice_stats`, `get_app_status`, `get_selection` (the beats you've selected in the tab editor), `get_format_spec`, `set_sound` for sound settings, `control_playback` and `set_mixer` to play, loop, change speed and mix, and `list_takes`.
- Prompts for common requests: write a song, make an exercise, make a backing track, or build an exercise from your practice stats.
- A strict validator returns machine-readable errors, so Claude fixes its own mistakes. Every write keeps the previous 20 revisions in the song's `history/`.

**Updates**

- Checks GitHub releases at startup and installs updates in the app (Settings → Updates).

### Tab editor

Edit Claude's tabs, or your own Song JSON songs, right in the player. Open a song and press **E** (or the **Edit** button). It is on by default since 0.6.1; **Settings → General → Editor** turns it off.

- Arrow keys move the caret, and digits type frets.
- Letters toggle techniques, for example **P** for palm mute and **H** for hammer-on.
- **Alt+1…7** set note lengths, and **Ctrl+Z** / **Ctrl+Y** undo and redo.
- **Space** plays from the caret, and **Esc** leaves Edit mode.

Edits save automatically. Each editing session adds one entry to the song's history, so the version from before you started editing is kept.

Since 0.5.0 the editor is feature-complete for guitar and bass tracks. Drum tracks can be edited too: **↑/↓** picks the drum (shown in the status line), **X** or a digit toggles a hit, **A** accents the beat. So can keys tracks: **↑/↓** moves a semitone (C8 to A0), **X** or a digit toggles that note in the beat, **Ctrl+↑/↓** transposes.

- A toolbar and status line with note lengths, techniques, warnings (click one to jump to it) and the save state.
- An inspector (**Enter**) for beats, bars (tempo, time signature, marker, insert, duplicate, delete) and sections (rename, repeat, move, add, duplicate).
- Range selection (**Shift+arrows**), copy, cut, paste and duplicate, transpose (**Ctrl+↑/↓**), and loop the selection (**Ctrl+L**).
- A **Tracks** dialog to add, remove, rename and retune tracks, and **Ctrl+N** to start a blank song.
- A **History** dialog (**Ctrl+Shift+H**) that shows who changed each revision, and restores any of them.
- Claude co-editing: Claude waits while you have unsaved edits, can read your selection with `get_selection`, and **Ask Claude** (**Ctrl+Shift+C**) copies a prompt about your selection to paste into Claude.

See [ADR-0009](docs/adr/0009-editor-render-path.md) and the [roadmap](docs/10-roadmap.md).

### Recording and takes

Play along with a song and record your guitar in the app (the **R** key opens the Record panel beside the score; **Shift+R** starts recording).

- Captures from your audio input device, with a per-device latency offset. Fretline doesn't monitor the input: use your interface's direct monitoring.
- Each recording is a **take** that replaces the synth part of its track on playback. A track can have several takes; pick the active one. Takes play at 100 % speed.
- **Punch-in** re-records just a selected range of a take.
- A **tuner** under the input meter shows the note and how far each string is from the track's tuning.
- **Transcribe to tab** turns a take into a new song with a rough draft tab of what you played, open in the editor to fix up. It runs locally with Spotify's [Basic Pitch](https://github.com/spotify/basic-pitch) model (Apache-2.0). It works best on single notes and a clean patch; chords and distortion come out with many wrong notes.
- **Export** writes each track and a mix as 48 kHz 24-bit WAV files, all starting at song time 0. Files go into a subfolder of the export folder (default `Downloads\Fretline`). Change the folder in **Settings → General → Exports**; **Open folder** shows it.
- Recording is only verified with a Line 6 G2X so far; other interfaces are untested.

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

First time? Fretline's welcome window offers both setup steps (Claude Desktop and better sounds), and the [step-by-step setup guide](docs/setup-guide.md) walks through them.

The MCP server is not bundled in the installer, which stays about 6 MB. Fretline downloads it from the matching GitHub release when you ask: open **Settings → Claude** in the app.

**Claude Desktop:** click **Install in Claude Desktop**. It downloads `fretline.mcpb` (under 1 MB; Claude Desktop runs it with its own Node.js) and opens Claude Desktop's install dialog. Or download `fretline.mcpb` from the release and open it from Claude Desktop's extension settings.

**Claude Code:** click **Download server** in Settings → Claude (about 55 MB, a self-contained binary), then run the command Settings shows, which looks like:

```bash
claude mcp add fretline -- "C:\Users\<you>\AppData\Local\fi.villejokinen.fretline\mcp\fretline-mcp.exe"
```

The standalone binaries are also on each release (`fretline-mcp-<os>-<arch>.gz`) if you want to run the server elsewhere. Details, manual config and tool list: [docs/05-mcp-server.md](docs/05-mcp-server.md#installing).

Then ask Claude something like *"Write me a Drop C# palm-mute exercise that starts at 120 BPM and open it in Fretline"*. The song appears in the library and opens in the player.

![Looping the first chorus with the speed trainer ramping from 76 % to 100 %](docs/img/speed-trainer.png)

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
| Notation + synth | alphaTab (`@coderline/alphatab` 1.9), pinned; SpessaSynth as an opt-in second engine |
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

Version 0.6.1: early, but used for real practice. Windows is the main platform. macOS and Linux builds are made and tested in CI, but they have had little hands-on use.

| Milestone | State |
|---|---|
| M1 song-core (schema, validator, converter) | Done |
| M2 player app | Feature-complete, exit week of real practice pending |
| M3 MCP server + Claude Desktop / Code install | Done |
| M4 practice (stats, grading, speed trainer, goals) | Built, 2-week real-use exit pending |
| M5 views and performance (fretboard, highway) | Not started |
| Tab editor (E0–E5) | Built in 0.5.0, on by default since 0.6.1; in real-use testing |
| Recording (R1–R4) | Built in 0.6.0 (capture, takes, punch-in, WAV export); hardware verification pending |

Details in the [roadmap](docs/10-roadmap.md) and the [changelog](CHANGELOG.md).

## License

[GPL-3.0-or-later](LICENSE). The bundled Basic Pitch model (`apps/desktop/src-tauri/models/basic-pitch/`) is © 2022 Spotify AB under the Apache License 2.0; its license and notice are next to it.
