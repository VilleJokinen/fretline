# ADR-0003 — TypeScript core + Bun; Rust only for the shell

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Validation and conversion logic must run identically in the app (WebView) and in the MCP server. The round-trip check needs alphaTab's parser, which is a JS library.

## Decision

`song-core` and `mcp-server` are **TypeScript**. **Bun** is the toolchain: workspaces, tests, and `bun build --compile` to ship the MCP server as a single executable sidecar. Rust is limited to the Tauri shell (paths, fs watching, heartbeat, settings, window).

## Alternatives considered

| Option                                 | Pros                                                                                              | Cons                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Rust core (shared crate, rmcp for MCP) | Fast, single static binary, one language for backend                                              | Validator duplicated or shipped to the UI via IPC; can't reuse alphaTab's parser for round-trip; slower iteration |
| Node + pnpm                            | Most compatible                                                                                   | Need Node runtime or extra bundling for the sidecar                                                               |
| **TS + Bun**                           | One implementation everywhere; alphaTab parser reusable; fast tests; built-in single-file compile | Bun-specific quirks; compiled binary is ~50–100 MB                                                                |

## Consequences

- Validation work is tiny (ms). Performance doesn't need Rust here.
- Sidecar binary size is acceptable for a desktop app. Revisit if installer size becomes an issue.
- If Bun causes problems with the MCP SDK or alphaTab in headless mode, falling back to Node + `node --experimental-sea-config` (single executable applications) is the plan B.
