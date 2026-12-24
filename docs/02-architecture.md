# 02 — Architecture

## System overview

```mermaid
flowchart LR
    subgraph Claude["Claude Desktop / Claude Code"]
        LLM[Claude]
    end

    subgraph MCP["fretline-mcp (stdio process, spawned by Claude)"]
        Tools[MCP tools]
        CoreA[song-core]
    end

    subgraph Disk["Fretline data dir"]
        Lib[(library/)]
        Stats[(stats/)]
        RT[(runtime/<br/>heartbeat + commands)]
    end

    subgraph App["Fretline desktop app (Tauri)"]
        Rust[Rust shell<br/>fs watch, paths, settings]
        UI[Svelte UI]
        CoreB[song-core]
        AT[alphaTab<br/>renderer + synth]
        Views[Custom views<br/>fretboard / highway]
    end

    LLM <-- JSON-RPC over stdio --> Tools
    Tools --> CoreA
    Tools -- atomic write --> Lib
    Tools -- read --> Stats
    Tools -- write command --> RT
    Rust -- watch --> Lib
    Rust -- watch --> RT
    Rust -- events --> UI
    UI --> CoreB
    CoreB -- alphaTex --> AT
    AT -- position events --> Views
    UI -- practice events --> Stats
    Rust -- heartbeat --> RT
```

There are two processes and no network sockets. The MCP server and the app communicate only through the data directory. See [ADR-0004](adr/0004-file-based-ipc.md).

## Components

### `packages/song-core` (TypeScript, no runtime dependencies besides Zod)

The heart of the system, shared by the app and the MCP server.

| Module           | Responsibility                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `schema.ts`      | Zod schema for Song JSON v1; exports TS types and a JSON Schema (for MCP tool `inputSchema`) |
| `validate.ts`    | Structural + musical validation → `Diagnostic[]` ([04](04-validation.md))                    |
| `timing.ts`      | Tick math: durations, dots, tuplets, bar lengths (960 ticks per quarter)                     |
| `tuning.ts`      | Pitch parsing (`"C#2"` → MIDI 37), tuning presets, string/fret → pitch                       |
| `expand.ts`      | Resolves `arrangement`, section `repeat`, and `pattern` refs into a flat timeline            |
| `to-alphatex.ts` | Song JSON → alphaTex string. The **only** module that knows alphaTex syntax                  |
| `migrate.ts`     | Upgrades older format versions to current                                                    |
| `ids.ts`         | ULID generation + validation                                                                 |

`song-core` MUST be pure: no filesystem, no DOM, no timers. That makes it trivially testable and safe to run in both Bun and the WebView.

### `packages/mcp-server`

A stdio MCP server built with the official TypeScript SDK (v2, `@modelcontextprotocol/server`). It:

- exposes tools, resources and prompts ([05](05-mcp-server.md));
- validates every song with `song-core` before writing;
- writes songs atomically into `library/`;
- drops command files into `runtime/commands/` for the app (e.g. "open song X at section Y");
- reads `stats/` for `get_practice_stats`.

It ships outside the installer, from each GitHub release ([05](05-mcp-server.md#installing)): as an MCP Bundle (plain JS run by Claude Desktop's own Node.js) and as a self-contained `bun build --compile` executable for other clients, so users don't need Node or Bun installed. Settings → Claude downloads either one.

### `apps/desktop/src-tauri` (Rust)

Deliberately thin:

- resolves the data directory (and honours a `FRETLINE_HOME` override);
- watches `library/` and `runtime/commands/` (Tauri fs plugin with the `watch` feature, or the `notify` crate) and emits debounced events to the UI;
- writes the heartbeat file every 2 s while the app runs;
- persists window state and settings;
- exposes a few commands to the UI: `list_library`, `read_song`, `import_file`, `export_file`, `reveal_in_explorer`, `mcp_config_snippet`.

### `apps/desktop/src` (Svelte 5 + TypeScript)

| Area                                 | Notes                                                                               |
| ------------------------------------ | ----------------------------------------------------------------------------------- |
| `player/`                            | Wraps the `AlphaTabApi`: load, render, transport, loop, speed, mixer, cursor        |
| `views/fretboard/`, `views/highway/` | Custom canvas/WebGL2 views driven by the shared playback clock                      |
| `practice/`                          | Speed trainer, session recorder, stats writer                                       |
| `library/`                           | Sidebar, search, tags, import                                                       |
| `settings/`                          | Audio, SoundFonts, tunings, theme, Claude connection                                |
| `shortcuts/`                         | Central keymap, remappable                                                          |
| `clock.ts`                           | The **playback clock**: interpolates alphaTab position events into a per-frame time |

The UI framework only handles chrome (panels, lists, dialogs). Hot paths (score rendering, cursor, fretboard, highway) run outside Svelte's reactivity, in alphaTab or in `requestAnimationFrame` loops that read the clock directly.

## Key data flows

### 1. Claude creates a song and opens it

```mermaid
sequenceDiagram
    participant C as Claude
    participant M as fretline-mcp
    participant D as data dir
    participant A as App (Rust)
    participant U as App (UI)

    C->>M: create_song({song, open: true})
    M->>M: song-core.validate(song)
    alt has errors
        M-->>C: isError + diagnostics[]
        C->>M: create_song(fixed song)
    end
    M->>D: write library/<id>/song.json.tmp → rename
    M->>D: write runtime/commands/<ulid>.json {open <id>}
    M-->>C: {id, revision, appRunning, warnings[]}
    A-->>D: fs watch fires (debounced 100 ms)
    A->>U: event library:changed, command:open
    U->>U: song-core → alphaTex → alphaTab.tex()
    U->>U: render + ready to play
```

If the app isn't running (stale heartbeat), the tool still succeeds and says so. The command file stays queued and runs on next launch only if it is younger than 10 minutes.

### 2. Playback and visuals

```mermaid
flowchart LR
    Synth[alphaSynth<br/>AudioWorklet] -- playerPositionChanged<br/>(coarse, ~every few ms–tens of ms) --> Clock
    Clock[clock.ts<br/>interpolates with performance.now] --> Cursor[alphaTab cursor]
    Clock --> FB[Fretboard view]
    Clock --> HW[Highway view]
    Clock --> PR[Practice recorder]
```

The clock stores the last `(audioTimeMs, perfNow)` pair and the current `playbackSpeed`, and each frame returns `audioTimeMs + (performance.now() - perfNow) * speed`. It resyncs on every position event, seek, loop wrap and speed change. See [06](06-playback-and-audio.md#timing-model).

### 3. Practice stats back to Claude

UI → `stats/<songId>.jsonl` (append-only events) → `get_practice_stats` aggregates → Claude writes a targeted exercise with `create_song`.

## Process model and threading

| Thread / process          | Work                                                    |
| ------------------------- | ------------------------------------------------------- |
| Rust main                 | Window, IPC, fs watching, heartbeat                     |
| WebView main thread       | UI chrome, input, rAF loops for custom views            |
| alphaTab render worker(s) | Layout + drawing of the score (`core.useWorkers: true`) |
| AudioWorklet              | Synthesis. Never blocked by the main thread             |
| fretline-mcp              | Separate process, lifetime owned by Claude              |

Rule: **nothing on the WebView main thread may take > 8 ms** during playback. Long work (import parsing, stats aggregation over large logs) goes to a Web Worker or to Rust.

## Platform targets

- **Primary:** Windows 11 x64 (WebView2).
- **Browser build:** macOS, Linux, tablets and phones. No MCP server and no file-backed library.
- **Paused:** Linux (WebKitGTK) and macOS (WKWebView) desktop builds. Shipped from 0.2.0 to 0.13.0; neither CI nor releases build them now. The platform code stays in the source but is untested.

## Technology choices (summary)

| Decision                                                   | ADR                                          |
| ---------------------------------------------------------- | -------------------------------------------- |
| Tauri 2 + alphaTab instead of a native engine              | [0001](adr/0001-tauri-and-alphatab.md)       |
| Canonical Song JSON, alphaTex as build artifact            | [0002](adr/0002-canonical-json-format.md)    |
| TypeScript + Bun for core and MCP, Rust only for the shell | [0003](adr/0003-typescript-core-and-bun.md)  |
| File-based IPC between MCP server and app                  | [0004](adr/0004-file-based-ipc.md)           |
| Local stdio MCP first, remote later                        | [0005](adr/0005-local-stdio-mcp-first.md)    |
| Svelte 5 for UI chrome                                     | [0006](adr/0006-svelte-for-ui-chrome.md)     |
| In-app updates with the Tauri updater                      | [0007](adr/0007-tauri-updater.md)            |
| SpessaSynth as an opt-in audio engine                      | [0008](adr/0008-spessasynth-audio-engine.md) |
| Tab editor render path                                     | [0009](adr/0009-editor-render-path.md)       |
