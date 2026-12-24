# ADR-0005 — Local stdio MCP first, remote later

- **Status:** accepted
- **Date:** 2026-12-04

## Context

MCP servers can be local (stdio, spawned by Claude Desktop / Claude Code) or remote (Streamable HTTP, reachable from claude.ai web and mobile). The user would like to use Claude from their phone too.

## Decision

v1 ships **only a local stdio server**. Remote MCP is an M6 option.

## Alternatives considered

| Option                                  | Pros                                                     | Cons                                                               |
| --------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------ |
| **Local stdio**                         | Zero infra, no auth, no hosting cost, direct file access | Desktop Claude clients only                                        |
| Remote (e.g. Cloudflare Worker + R2/D1) | Works from phone and web                                 | OAuth, hosting, a sync path back to the PC, privacy of the library |
| Both from day one                       | Max reach                                                | Doubles the surface area before the core is proven                 |

## Consequences

- The phone workflow isn't supported in v1. Songs written on the phone in plain chat can be pasted or imported as Song JSON.
- Tool contracts are designed transport-agnostic, so a remote server can reuse `song-core` and the same tool definitions.
