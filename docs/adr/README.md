# Architecture decision records

| ADR                                            | Title                                                                         | Status   |
| ---------------------------------------------- | ----------------------------------------------------------------------------- | -------- |
| [0001](0001-tauri-and-alphatab.md)             | Tauri 2 + alphaTab instead of a native engine                                 | accepted |
| [0002](0002-canonical-json-format.md)          | Canonical Song JSON; alphaTex as build artifact                               | accepted |
| [0003](0003-typescript-core-and-bun.md)        | TypeScript core + Bun; Rust only for the shell                                | accepted |
| [0004](0004-file-based-ipc.md)                 | File-based IPC between MCP server and app                                     | accepted |
| [0005](0005-local-stdio-mcp-first.md)          | Local stdio MCP first, remote later                                           | accepted |
| [0006](0006-svelte-for-ui-chrome.md)           | Svelte 5 for UI chrome                                                        | accepted |
| [0007](0007-tauri-updater.md)                  | In-app updates with the Tauri updater from GitHub releases                    | accepted |
| [0008](0008-spessasynth-audio-engine.md)       | SpessaSynth as an opt-in audio engine for per-track effects                   | accepted |
| [0009](0009-editor-render-path.md)             | Tab editor render path: Song JSON ops, alphaTab incremental render, own caret | accepted |
| [0010](0010-native-recording-and-takes.md)     | Native audio capture for recorded takes                                       | accepted |
| [0011](0011-live-editing-and-bar-ids.md)       | Live shared editing: server-ordered key ops and stable bar ids                | accepted |
| [0012](0012-msix-for-the-microsoft-store.md)   | MSIX package for the Microsoft Store, built with makeappx                     | accepted |
| [0013](0013-astro-for-the-product-site.md)     | Astro for the product website                                                 | accepted |
| [0014](0014-spooled-takes-and-input-faults.md) | Takes written while recording, and typed input faults                         | accepted |
| [0015](0015-flac-for-shared-takes.md)          | FLAC for shared takes, with our own small encoder                             | accepted |
| [0016](0016-bundled-font-and-icons.md)         | Our own typeface and icon set, bundled                                        | accepted |

New ADR: copy [0000-template.md](0000-template.md), take the next number, open a PR.
