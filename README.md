# Fretline

[![CI](https://github.com/VilleJokinen/fretline/actions/workflows/ci.yml/badge.svg)](https://github.com/VilleJokinen/fretline/actions/workflows/ci.yml)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/VilleJokinen/fretline)](https://github.com/VilleJokinen/fretline/releases/latest)

A desktop practice player for guitar and bass tabs with backing tracks. Claude can write songs and exercises straight into the app over MCP (Model Context Protocol). You can also import Guitar Pro, MusicXML and alphaTex files.

![A song playing in Fretline: the tab with its parts named in their colours and Verse 1 looped at 70 %, over the map of the song and the controls](docs/img/player.png)

```
Claude (Desktop / Code) ──MCP──▶ fretline-mcp ──files──▶ Fretline app ──▶ tab + synth playback
```

## Why

- Existing tab players (Guitar Pro, TuxGuitar, Songsterr) play tabs fine, but none of them close the loop with an AI author: *"write me a Drop C# palm-mute exercise at 120 → 180 BPM"* and have it open, playable, moments later.
- The practice tools in most players are an afterthought. Fretline is built around looping, speed training and practice stats, and feeds those stats back to Claude so it can write targeted exercises.

## Features

**Player**

- Tab rendering with a box around the notes to play now and a colour for each part of the song, in a **Page**, **Strip** or **Highway** view (**V** cycles them; powered by [alphaTab](https://alphatab.net)).
- Multi-track playback: guitar, bass, drums, keys. The **Mix** panel (**X**) sets solo, mute, volume, pan, reverb and sound, and marks your own part (★) so **Mute me** (**P**) silences it. **F** shows a fretboard under the score.
- Speed from 25 % to 200 % with no pitch change (it's synthesized from notes, not stretched audio).
- Alternate tunings (Drop D, Drop C#, Eb, 7-string and others).
- The map of the song under the score, a block for each part: click one to go there and pick it for the loop.
- **Ctrl+K** search for the song's parts, your songs and everything the app can do. Every action has a rebindable shortcut, and **F1** shows them all.

**Practice**

- A-B and section loops, count-in, a click and a speed trainer (**T**) that raises the tempo pass by pass.
- Loops never turn on by themselves: dragging across bars or clicking a section only picks it, and the Loop button (**L**, or **Loop <section>** in the palette) turns looping on. The speed trainer needs a loop that's already on.
- Grade each loop pass good or bad (**G** / **B**).
- Progress per song (**S**), a target BPM per song, and an optional daily minutes goal with a streak.
- Focus (**F11**) fills the screen with the part, the beat and the tab, large enough to read with the guitar in your hands.

**Sounds**

- Each track gets its own sound in Mix (clean, overdrive or distortion guitar, acoustic, nylon, several basses, keys, pads, strings). Song JSON files remember the choice.
- Settings → Sound can download a fuller sound pack (GeneralUser GS, 31 MB), load your own `.sf2`/`.sf3` SoundFonts, and set the default reverb.
- Experimental: the SpessaSynth audio engine (Settings → Advanced). It adds per-track effects, starting with an amp sim on distorted guitars. Off by default; applies after a restart.

**Songs**

- A start page with your last song, its parts and the one that needs work, and a page with every song: search, tags, sort, rename, and removal with Undo (removed songs are kept in the trash for 30 days).
- **Share** → **For another app** (a song’s ⋯ menu, or `Ctrl+Shift+E`) saves any song, shared ones and demos too, as Guitar Pro, MIDI, alphaTex or its own file. No account, plan or server needed ([formats](docs/03-song-format.md#exported-formats)).
- **Share** (the same menu) saves a song as one `.fretline` file, optionally with your recorded takes, into the export folder. Double-click a `.fretline` (or import it) to add it as a new song. Fretline runs as a single instance, so opening a file focuses the open window.
- **Import** Guitar Pro (`.gp`, `.gpx`, `.gp3`–`.gp5`), MusicXML (`.musicxml`, `.mxl`, `.xml`), alphaTex (`.atex`), Song JSON and `.fretline` files. Imported tabs play as they are; editing one makes a copy.
- Claude's new songs show a "new" badge until you open them. A song that Claude edits while it's open reloads in place.

**Claude (MCP server)**

- Tools to write, check and manage songs: `create_song`, `update_song`, `upsert_section`, `patch_song`, `validate_song`, `review_song`, `critique_song`, `analyze_harmony`, `harmonize`, `add_note`, `get_song`, `list_songs`, `delete_song` and `open_song`.
- Tools to read your practice and app state: `get_practice_stats`, `get_app_status`, `get_selection` (the beats you've selected in the tab editor), `get_format_spec`, `set_sound` for sound settings, `control_playback` and `set_mixer` to play, loop, change speed and mix, and `list_takes`.
- Prompts for common requests: write a song, make an exercise, make a backing track, or build an exercise from your practice stats.
- A strict validator returns machine-readable errors, so Claude fixes its own mistakes. Every write keeps the previous 20 revisions in the song's `history/`.

**Updates**

- Checks GitHub releases at startup and installs updates in the app (Settings → About and updates).

### Tab editor

Edit Claude's tabs, or your own Song JSON songs, right in the player. Open a song and press **E** (or the **Edit** tab, and pick a track). It is on by default since 0.6.1; **Settings → Advanced** turns it off.

- Arrow keys move the caret, and digits type frets.
- Letters toggle techniques, for example **P** for palm mute and **H** for hammer-on.
- **Alt+1…7** set note lengths, and **Ctrl+Z** / **Ctrl+Y** undo and redo.
- **Space** plays from the caret. **Esc** clears the selection; **E** or the **Play** tab leaves Edit mode.

Edits save automatically. Each editing session adds one entry to the song's history, so the version from before you started editing is kept.

Drum tracks can be edited too: **↑/↓** picks the drum (the controls at the bottom name it), **X** or a digit toggles a hit, **A** accents the beat. So can keys tracks: **↑/↓** moves a semitone (C8 to A0), **X** or a digit toggles that note in the beat, **Ctrl+↑/↓** transposes.

- A toolbar with note lengths, techniques and, for drums, the kit by name. The controls at the bottom say where the caret is, and the top bar whether the song is saved and what there is to fix (click it to jump there).
- A details panel beside the tab (**Enter**) for the note (bend, pick, tremolo), the beat (chord, loudness, text), the bar (tempo, time signature, marker, insert, duplicate, delete) and the part (rename, repeat, move, add, duplicate, remove).
- Range selection (**Shift+arrows**), copy, cut, paste and duplicate, transpose (**Ctrl+↑/↓**), and loop the selection (**Ctrl+L**).
- **Tracks and tuning** (under **More**) to add, remove, rename and retune tracks, and **Ctrl+N** to start a blank song.
- A **History** dialog (**Ctrl+Shift+H**) that shows who changed each revision, and restores any of them.
- Claude co-editing: Claude waits while you have unsaved edits, can read your selection with `get_selection`, and **Ask Claude** (**Ctrl+Shift+C**) copies a prompt about your selection to paste into Claude.

See [ADR-0009](docs/adr/0009-editor-render-path.md) and the [roadmap](docs/10-roadmap.md).

### Recording and takes

Play along with a song and record your guitar in the app. Press **R** (or the **Tracks** tab), press **●** on the track to record, choose your input (**Change** in the panel on the right), then press **Shift+R** to start and stop.

- Captures from your audio input device, with a per-device latency offset. Fretline doesn't monitor the input: use your interface's direct monitoring.
- Each recording is a **take** that replaces the synth part of its track on playback. A track can have several takes; pick the active one. Takes play at 100 % speed.
- **Record only the loop** records just the looped bars of a take again.
- A **tuner** (**Tune** in the panel) shows the note and how far each string is from the track's tuning.
- **Export mix** in Tracks writes WAV files that all start at song time 0 (the desktop app can write FLAC instead: **Settings → Recording**). In the desktop app they go to the export folder (default `Downloads\Fretline`; change it in **Settings → Recording**). In Chrome and Edge the browser version can save audio to a folder you choose; other browsers download it.
- **Write it as tab** is experimental and off until you turn it on in **Settings → Advanced**. It makes a new song with a rough draft tab of a take, on your computer, with Spotify's [Basic Pitch](https://github.com/spotify/basic-pitch) model (Apache-2.0). Chords and distortion come out with many wrong notes.
- Recording hasn't been fully checked on any interface yet. See [audio interfaces](docs/help/audio-interfaces.md) and [recording troubleshooting](docs/help/recording-troubleshooting.md).

### Backing tracks

In **Tracks**, import your own audio (MP3, WAV, FLAC, OGG or M4A, up to 15 minutes and 200 MB per file) and line it up with the tab. It plays with the tab, your takes and the click.

### Shared songs, accounts and backup

- **Shared songs:** open the ⋯ menu of one of your Song JSON songs → **Share** → **Start a band with this song** (needs Bands), and send your bandmates the invite link. Everyone edits the same tab and hears each other's takes. Bandmates can join from a browser with a free account. See the [pilot guide](docs/35-pilot.md).
- **Accounts** are optional: you need one only for shared songs, cloud backup, Pro and Bands. You sign in with a code sent to your email (**Settings → Account and plan**).
- **Cloud backup:** with Bands and signed in, copies of your own songs (not recordings) are kept in your account. Pro does not include it: storing copies costs money every month, and Pro is paid once. **Settings → Backup** restores or deletes them, and turns the backup off.
- All of these need a sync server. If your copy of the app has none set up, **Settings → Account and plan** says that sign-in isn't available yet. To run your own, see [apps/sync](apps/sync/README.md).

## Install

Download from the [latest release](https://github.com/VilleJokinen/fretline/releases/latest):

| Platform | File |
|---|---|
| Windows 10/11 x64 | `Fretline_<version>_x64-setup.exe` (or the `.msi`) |

On macOS, Linux, tablets and phones, use the [browser version](https://fretline.villejokinen.fi/). Songs are stored in that browser, so use **Settings → Backup** now and then. After one visit it also works offline. Claude can't connect to it. Releases up to 0.13.0 also have macOS and Linux desktop builds; newer ones are Windows only for now.

The installers are not code-signed yet, so SmartScreen shows "Windows protected your PC". Click **More info → Run anyway**.

Every release also ships a `SHA256SUMS` file if you want to verify the MCP server downloads.

## Connect Claude

First time? The [step-by-step setup guide](docs/setup-guide.md) walks through connecting Claude Desktop and getting better sounds.

The MCP server is not bundled in the installer, which stays about 6 MB. Fretline downloads it from the matching GitHub release when you ask: open **Settings → Claude** in the app.

**Claude Desktop:** click **Install in Claude Desktop**. It downloads `fretline.mcpb` (under 1 MB; Claude Desktop runs it with its own Node.js) and opens Claude Desktop's install dialog. Or download `fretline.mcpb` from the release and open it from Claude Desktop's extension settings.

**Claude Code:** click **Download server** in Settings → Claude (about 55 MB, a self-contained binary), then run the command Settings shows, which looks like:

```bash
claude mcp add fretline -- "C:\Users\<you>\AppData\Local\fi.villejokinen.fretline\mcp\fretline-mcp.exe"
```

The standalone binaries are also on each release (`fretline-mcp-<os>-<arch>.gz`) if you want to run the server elsewhere. Details, manual config and tool list: [docs/05-mcp-server.md](docs/05-mcp-server.md#installing).

Then ask Claude something like *"Write me a Drop C# palm-mute exercise that starts at 120 BPM and open it in Fretline"*. The song appears in the library and opens in the player.

![Verse 1 looped at 70 %, with the trainer’s window open: start at 65 %, go up 5 % after 3 passes, stop at 100 %](docs/img/speed-trainer.png)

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
├─ apps/desktop/            Tauri app (Svelte frontend + src-tauri), also the browser version
├─ apps/site/               website
├─ apps/sync/               sync server for shared songs, accounts and backup
├─ packages/song-core/      schema, validator, alphaTex converter, types
├─ packages/mcp-server/     MCP stdio server (uses song-core)
├─ packages/fixtures/       example + golden-test songs
├─ plugin/                  Claude directory plugin
├─ legal/                   legal texts (drafts)
├─ docs/                    everything you're about to read
└─ .github/workflows/       CI
```

## Development

Prerequisites: [Bun](https://bun.sh) 1.x; for the desktop shell also Rust (stable) and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/).

```bash
bun install
bun run dev:web        # frontend only, in a browser (http://localhost:5181)
bun run dev            # full Tauri desktop app with hot reload
bun run test           # unit tests for all packages and apps
bun run lint && bun run typecheck
bun run build:mcp      # compile the fretline-mcp binary
bun run build          # desktop installers for the OS you run it on
```

More in [docs/12-dev-setup.md](docs/12-dev-setup.md); contribution rules in [CONTRIBUTING.md](CONTRIBUTING.md).

## Documentation

Start at [docs/README.md](docs/README.md).

## Status

Version 0.13.0: early, but used for real practice. The desktop app is Windows only for now; other platforms use the browser version.

| Milestone | State |
|---|---|
| M1 song-core (schema, validator, converter) | Done |
| M2 player app | Feature-complete, exit week of real practice pending |
| M3 MCP server + Claude Desktop / Code install | Done |
| M4 practice (stats, grading, speed trainer, goals) | Built, 2-week real-use exit pending |
| M5 views and performance (fretboard, highway) | Fretboard panel and highway view built |
| Tab editor (E0–E5) | Built in 0.5.0, on by default since 0.6.1; in real-use testing |
| Recording (R1–R4) | Built in 0.6.0 (capture, takes, punch-in, WAV export); hardware verification pending |

Details in the [roadmap](docs/10-roadmap.md) and the [changelog](CHANGELOG.md).

## License

Copyright © 2026 Ville Jokinen. [GPL-3.0-or-later](LICENSE).

Third-party components keep their own licences. Every build lists them with their full licence texts and notices in `THIRD_PARTY_NOTICES.txt` (next to the installed app, served with the web build, and in the MCP server release), also shown in Settings → About and updates. The bundled Basic Pitch model (`apps/desktop/src-tauri/models/basic-pitch/`) is © 2022 Spotify AB under the Apache License 2.0. See [`licenses/`](licenses/) for how the file is built and checked.
