# 10 — Roadmap

Each milestone has a hard exit criterion. Don't start the next one until it's met. Sizes are rough solo-developer estimates for evenings and weekends.

```mermaid
gantt
    dateFormat  YYYY-MM-DD
    axisFormat  %b
    section Foundation
    M0 Spike            :m0, 2026-12-05, 3d
    M1 song-core        :m1, after m0, 14d
    section App
    M2 Player           :m2, after m1, 21d
    M3 MCP              :m3, after m1, 10d
    section Value
    M4 Practice         :m4, after m2, 14d
    M5 Views + perf     :m5, after m4, 21d
    M6 Advanced         :m6, after m5, 30d
```

**Where things stand (0.5.0, 2026-12-07):** M1 and M3 are done. M2 and M4 are built and wait for their real-use exit runs. M5 (fretboard, highway view, performance pass) has not started. The tab editor, which was an optional M6 item, was built ahead of M5 as milestones E0–E5 (see [Tab editor](#tab-editor-e0e5)). The Gantt dates are the original plan, not a schedule.

## M0 — Feasibility spike (1 weekend)

**Question:** Is Claude-written music good enough to build on?

- Write the authoring guide draft ([13](13-authoring-guide.md)) and a hand-written JSON Schema.
- In a plain Claude chat, have Claude write 5 songs in Song JSON: a riff, a speed exercise, a backing track, a 3-section song, a 7/8 riff.
- Hand-convert or quick-script them to alphaTex and paste into the alphaTab playground. Listen and read.

**Exit:** ≥ 4/5 songs are rhythmically correct after ≤ 1 correction round and sound like music, not noise. If this fails, rethink the format (e.g. let Claude write alphaTex directly) before writing any app code.

## M1 — `song-core` (≈ 2 weeks)

- Zod schema + TS types + JSON Schema export.
- Validator: all `E` rules, plus `W100`–`W106`.
- `expand.ts`, `timing.ts`, `tuning.ts`.
- `to-alphatex.ts` with source map.
- Round-trip check against alphaTab's parser in Bun (stage 8).
- Fixtures: every error code, 10+ valid songs including the M0 songs.

**Exit:** `bun test` green. Every valid fixture converts and parses with zero alphaTab errors. Validator perf targets met ([04](04-validation.md#performance-target)).

## M2 — Player app (≈ 3 weeks)

- Tauri 2 scaffold, Svelte 5, Vite, alphaTab integration (fonts and SoundFont assets bundled).
- Library sidebar, import (GP, MusicXML, atex, Song JSON), fs watching.
- Page + horizontal tab views, dark/light theme.
- Transport: play/pause/stop, seek, speed, loop (bar + section), count-in, metronome, mixer, "mute my part".
- Playback clock + latency offset setting.
- Keyboard shortcuts.
- Settings persistence.

**Exit:** You practice the M0 songs and one imported GP file for a full week using only Fretline. Perf budgets for load and frame time met on the reference PC.

**Status:** feature-complete for M2, waiting on the week of real practice. The desktop app (`bun run tauri dev` in `apps/desktop`) reads the library from the data dir, watches it and reloads a song edited outside the app in place, and keeps settings and per-song view state in files. The same frontend also runs in a browser (`bun run dev:web`) with IndexedDB imports and localStorage. A release exe builds with `tauri build --no-bundle` (6.6 MB) and runs under the production CSP. Installers build with `bun run tauri build` (about 5–6 MB, unsigned; the MCP server is downloaded separately, see 05#installing). Count-in before every loop pass works. Not done: perf budgets not measured on the reference PC. The heartbeat and command queue shipped with M3. Since then the app also gained a Ctrl+K command palette, a redesigned top bar, dock and settings dialog, a welcome dialog, per-track sounds, SoundFont downloads, reverb, the opt-in SpessaSynth engine with an amp sim ([ADR-0008](adr/0008-spessasynth-audio-engine.md)) and in-app updates ([ADR-0007](adr/0007-tauri-updater.md)).

## M3 — MCP server (≈ 1.5 weeks, can overlap with M2)

- All tools in [05](05-mcp-server.md), resources, prompts.
- Heartbeat + command queue integration with the app.
- `.mcpb` bundle and `bun build --compile` binaries, published with each GitHub release and installed from Settings.
- Settings → Connect to Claude (config snippet + copy).
- Tested with MCP Inspector, Claude Desktop and Claude Code.

**Status:** server done in `packages/mcp-server`: all tools, resources and prompts, revisions + history, trash, rate limit, logs, compiled binary (`bun run build:mcp`). The app writes the heartbeat and handles `open` commands; checked end to end (server over stdio → running app opens the song at the requested section). The server ships with each GitHub release (`.mcpb` for Claude Desktop, binaries for Claude Code), and Settings → Claude installs it and shows the config snippets. Tested in MCP Inspector 2.17 (every tool, resource and prompt; `bun run inspect:mcp`) and Claude Code. Exit-criterion run in headless Claude Code, 10 cold attempts of the v1 riff prompt: 10/10 saved and queued to open with 0 validation round-trips, Writing took 69–163 s per song (median ≈ 78 s). That time isn't limited: the criterion only times the app side. Save to ready-to-play check passed on the reference PC (i5-13400F, release exe of 02db462, app running with its window visible, temporary `FRETLINE_HOME`): 10 `create_song` calls each of the Drop C# riff fixture and the 18-bar three-section fixture, 45–258 ms after the song file was written (medians 107 and 185 ms), at most 301 ms after the tool call. Claude Desktop check passed with the v0.1.0 release (extension installed from Settings → Claude, model Haiku 5.5): one cold run of the v1 riff prompt saved a 16-bar song (an 8-bar section played twice) with no validation errors or warnings, and the running app opened it.

**Exit:** The v1 success criterion in [01](01-vision.md#success-criteria-for-v1): ≤ 1 validation round-trip in 80 % of 10 attempts, and each saved song ready to play in the running app within 1 s. Claude's writing time is not limited.

## M4 — Practice (≈ 2 weeks)

- Pass counting, G/B grading, speed trainer state machine.
- Sessions + `stats/*.jsonl` + aggregation.
- Stats panel per song.
- `get_practice_stats` + `from_practice_stats` prompt.

**Status:** built, waiting on the 2-week exit run. Loop passes are counted per session and graded with `G`/`B`; the speed trainer (`T`) follows the rules in [08](08-practice-features.md#speed-trainer); sessions and passes are appended to `stats/<songId>.jsonl` by the Rust shell (localStorage in the browser build); the stats panel (`S`) shows the same aggregates as `get_practice_stats`. Logs past 5 MB are compacted into `stats/<songId>.summary.json` with identical aggregates. Practice goals (stretch): a target BPM per song with progress in the stats panel and `get_practice_stats`, and a daily minutes goal with a streak in the library header.

**Exit:** Over 2 weeks of real use, Claude generates at least 3 stats-driven exercises that you actually use.

## M5 — Views & performance pass (≈ 3 weeks)

- Fretboard panel.
- Highway view (WebGL2).
- String-colour option in tab.
- Full perf suite in CI; profiling pass; fix regressions.
- Accessibility pass (contrast, reduced motion, focus order).

**Exit:** All budgets in [07](07-rendering-and-ui.md#performance-budgets) met. No frame > 16 ms in a 10-minute highway run.

## Tab editor (E0–E5)

Built in 0.4.3 and 0.5.0 instead of waiting for M6 ("GUI editing"). Design and measurements: [ADR-0009](adr/0009-editor-render-path.md); the user-facing behaviour is in [07](07-rendering-and-ui.md#tab-editor-preview). On by default since 0.6.1 (Settings → General → Editor turns it off).

| Step | Scope                                                                                                                                              | Shipped      |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| E0   | Spike: alphaTab incremental render per keystroke, click → beat mapping                                                                             | ADR-0009     |
| E1   | Edit core in `song-core`: pure ops on Song JSON, copy-on-write, caret                                                                              | 0.4.3        |
| E2   | Edit mode UI: caret, keyboard entry, undo, autosave, toolbar, status line, beat inspector, New song                                                | 0.4.3, 0.5.0 |
| E3   | Claude co-editing: heartbeat `editor` field, `E_EDITING` guard, `updatedBy`/`editedBy`, History dialog and Undo toast, `get_selection`, Ask Claude | 0.5.0        |
| E4   | Structure: bar, section and track operations; compaction on save                                                                                   | 0.5.0        |
| E5   | Selection: range selection, clipboard, transpose, string moves, loop selection                                                                     | 0.5.0        |

Guitar Pro (and MusicXML, alphaTex) songs are edited through a conversion to Song JSON (see [03](03-song-format.md#imported-formats)). Drum and keys tracks are editable (drum lanes per piece, keys rows per semitone). Not done: in-app Claude API integration, and the reference-PC rerun of the edit-latency bench (`bench/editor-e0.ts`).

**Exit (to make it default-on):** real use of the editor for at least a week, with the edit-latency bench re-run on the reference PC.

## Recording (R1–R4)

Record your own guitar or bass over a song, use the take in place of the synth part, export WAV. Design: [16](16-recording.md), [ADR-0010](adr/0010-native-recording-and-takes.md). Delivers the recording half of phase A1 in [15](15-audio-input-and-transcription.md).

| Step | Scope                                                                                                | Status                         |
| ---- | ---------------------------------------------------------------------------------------------------- | ------------------------------ |
| R1   | Native capture (Rust `cpal`), host clock, recordings files; TS WAV codec, resampler, timing fit      | built                          |
| R2   | Record panel, takes (several per track, active, offset nudge), takes replace synth parts in playback | built, needs reference-PC test |
| R3   | Punch-in on the loop range                                                                           | built                          |
| R4   | WAV export: each track and a combined mix, sample-aligned                                            | built                          |

**Later (decided 2026-12-09, not scheduled; plans in [17](17-recording-later-plans.md)):**

| Item                                                 | Notes                                                                                                                                           |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Automatic latency calibration                        | Loopback click + cross-correlation sets the device's default offset; auto-align a take to the tab's onsets. Manual offset per take until then   |
| Tab follows recorded timing                          | Onset detection moves the tab (or writes sync points) to match a loose take. Overlaps phases A2/A3 in [15](15-audio-input-and-transcription.md) |
| MP3 / FLAC / OGG export                              | WAV only at first                                                                                                                               |
| Takes at other speeds                                | Time-stretch worklet; until then takes play only at 100 % and the synth fills in                                                                |
| Comping, waveform view, multi-input recording, drums |                                                                                                                                                 |

**Verify on the reference PC:** G2X Four in WASAPI shared mode, offset spread across takes ±2 ms, no drift over 5 minutes, `getOutputTimestamp()` in WebView2 ([16](16-recording.md#must-be-verified-on-the-reference-pc-cloud-ci-has-no-audio-devices)).

## M6 — Advanced (pick based on what M2–M5 taught you)

| Feature                                        | Notes                                                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| MIDI + alphaTex export                         | Built, with Guitar Pro ([03](03-song-format.md#exported-formats))                                                     |
| GP → Song JSON conversion                      | Makes imported songs editable by Claude                                                                               |
| Better drums                                   | Rust sample engine; needs a clock-sync ADR                                                                            |
| Audio stem sync                                | Demucs stems + external-media mode + sync-point editor. Phase A4 in [15](15-audio-input-and-transcription.md)         |
| Pitch/onset detection grading                  | Spike first: DI signal availability. Planned as phases A0–A3 in [15](15-audio-input-and-transcription.md)             |
| Recording, tuner, transcription of own playing | Recording: [R1–R4](#recording-r1r4). Tuner and transcription: [15](15-audio-input-and-transcription.md), phases A1–A2 |
| Foot controller / MIDI CC mapping              | Reuses action ids                                                                                                     |
| Remote MCP + sync                              | Cloudflare Worker + R2/D1, OAuth. Makes the phone app work                                                            |
| MCP Bundle (`.mcpb`)                           | Done in 0.1.x–0.4: one-click install into Claude Desktop                                                              |
| GUI editing                                    | Done as the [tab editor](#tab-editor-e0e5) for guitar, bass, drums and keys.                                          |

## Releases

Versions did not follow the milestone numbers. What shipped:

| Version     | Date       | Contents                                                                                    |
| ----------- | ---------- | ------------------------------------------------------------------------------------------- |
| 0.1.0       | 2026-12-04 | First public release: player, practice tools, MCP server, library                           |
| 0.2.0       | 2026-12-06 | In-app updates, macOS and Linux builds, `review_song`, song-quality eval                    |
| 0.3.x       | 2026-12-06 | `critique_song`, UI redesign (top bar, dock, Tracks popover)                                |
| 0.4.0–0.4.2 | 2026-12-06 | Per-track sounds, SoundFont download, reverb, `set_sound`, sidebar settings, welcome dialog |
| 0.4.3       | 2026-12-07 | Tab editor preview (E0–E2 core), SpessaSynth engine with amp sim (opt-in)                   |
| 0.5.0       | 2026-12-07 | Complete tab editor (E2–E5, E3 co-editing), `get_selection`                                 |

Windows has the most testing. The next milestone is M5, which has not started; M2 and M4 close when their real-use exit runs are done. See the [changelog](../CHANGELOG.md) for details.
