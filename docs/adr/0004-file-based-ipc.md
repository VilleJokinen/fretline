# ADR-0004 — File-based IPC between MCP server and app

- **Status:** accepted
- **Date:** 2026-12-04

## Context

The MCP server is spawned by Claude, not by the app. It may run when the app is closed. It needs to write songs, ask the app to open them, and read practice stats.

## Decision

The two processes share the **data directory** and nothing else: atomic file writes into `library/`, a heartbeat file from the app, a command queue directory from the server, and append-only stats logs. No sockets, no ports. Details in [09](../09-storage.md).

## Alternatives considered

| Option                                                 | Pros                                                                                                         | Cons                                                                                               |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Local HTTP / WebSocket server in the app               | Immediate, request/response                                                                                  | Port management, auth token needed (any local process could call it), fails when the app is closed |
| Named pipes                                            | No ports                                                                                                     | Platform-specific code; still needs the app running                                                |
| MCP server embedded in the app (app is the MCP server) | Single process                                                                                               | Claude Desktop must spawn the full GUI app; stdio coupling to the UI lifecycle                     |
| **Shared files**                                       | Works with app closed (songs persist), no network attack surface, trivially debuggable, backup = copy folder | Latency ≈ watcher debounce (~100 ms); careful atomic writes needed                                 |

## Consequences

- "Open song" has ~100–300 ms latency. Irrelevant for this use.
- Both sides must implement atomic writes and tolerate partial or stale files.
- Future remote MCP can reuse the exact same contract by syncing the folder.
