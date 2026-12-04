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

**Status:** feature-complete for M2, waiting on the week of real practice. The desktop app (`bun run tauri dev` in `apps/desktop`) reads the library from the data dir, watches it and reloads a song edited outside the app in place, and keeps settings and per-song view state in files. The same frontend also runs in a browser (`bun run dev:web`) with IndexedDB imports and localStorage. A release exe builds with `tauri build --no-bundle` (6.6 MB) and runs under the production CSP. Installers build with `bun run tauri build` (about 5–6 MB, unsigned; the MCP server is downloaded separately, see 05#installing). Count-in before every loop pass works. Not done: perf budgets not measured on the reference PC, heartbeat and command queue (M3).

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

## M6 — Advanced (pick based on what M2–M5 taught you)

| Feature | Notes |
|---|---|
| MIDI + alphaTex export | Probably pull into M2 if trivial |
| GP → Song JSON conversion | Makes imported songs editable by Claude |
| Better drums | Rust sample engine; needs a clock-sync ADR |
| Audio stem sync | Demucs stems + external-media mode + sync-point editor |
| Pitch/onset detection grading | Spike first: DI signal availability |
| Foot controller / MIDI CC mapping | Reuses action ids |
| Remote MCP + sync | Cloudflare Worker + R2/D1, OAuth. Makes the phone app work |
| MCP Bundle (`.mcpb`) | One-click install into Claude Desktop |
| GUI editing | Small edits: fret, duration, technique. Writes Song JSON |

## Release plan

- `0.1.0`: end of M2 (private, own use).
- `0.2.0`: end of M3. The first version worth showing anyone.
- `0.3.0`: M4. `0.4.0`: M5.
- Public GitHub release with Windows installer from `0.2.0`, if licensing questions ([14](14-glossary-and-open-questions.md)) are settled.
