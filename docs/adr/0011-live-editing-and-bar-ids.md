# ADR-0011 — Live shared editing: server-ordered key ops and stable bar ids

- **Status:** accepted
- **Date:** 2026-12-12

## Context

Ville wants shared projects that behave like Google Docs: about five bandmates edit any song at any time and everyone sees the latest version automatically, with no merge prompts, offline edits that sync later, and every bandmate's Claude as one more editor ([22](../22-shared-projects.md)). Song JSON addresses bars by array index (`/sections/2/bars/5`), so inserting a bar renumbers every later bar, and two people's concurrent edits can't be matched up by position.

## Decision

- **Server-ordered operations on a keyed view of Song JSON** (the Figma model). song-core projects a song into a flat map of keyed values (`bar/<barId>`, `beat/<barId>/<trackId>/<tick>`, `note/<barId>/<trackId>/<tick>/<string>`, …). Every editor op and every Claude write is diffed into `set`/`delete` ops on those keys. A small Cloudflare server (one Durable Object per project) gives every op a sequence number and broadcasts it; last write per key wins. Clients and the server flatten the keys back to Song JSON and run the same deterministic repair, so all converge to the same song. Song JSON stays the file format; the editor ops stay as they are.
- **Bars get an optional stable `id`** (`Bar.id`, 1–32 of `[A-Za-z0-9_-]`, unique in the song, validator codes E005/E004). Rules:
  - Every edit op keeps the id of every bar it keeps (checked by a property test over all structure, rhythm, note and range ops).
  - Ops never copy an id: `duplicateBar` and `duplicateSection` create bars without one.
  - `assignBarIds` (song-core `live/ids.ts`) gives bars without an id a random 10-character base-36 id and re-ids a repeated id on its later bars. Shared songs run it after every local edit; plain library songs don't need ids and don't get them.
  - Ids change nothing that renders or plays (`toAlphaTex` ignores them); `stripBarIds` removes them for export.
  - Claude doesn't author ids. The format spec tells it to keep an existing bar's `id` and give new bars none; the MCP server carries ids over on whole-song rewrites (L5).
- **Identity without accounts.** A local profile (`settings.json` → `profile`: 16-character random id, name, colour) made on first run. Ops are stamped with an `Author { user, agent? }`; the server maps each device key to its profile id, so nobody can stamp as someone else.

## Alternatives considered

| Option                                              | Pros                                                                              | Cons                                                                                                                        |
| --------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Server-ordered key ops (chosen)                     | Docs behaviour; no new dependency; Song JSON, validator, editor and MCP unchanged | Needs a server to order edits (needed anyway for "latest automatically"); repair rules decide how concurrent bar edits feel |
| CRDT library (Automerge, Yjs, Loro)                 | Merges without a central order                                                    | ~1 MB wasm in app, server and MCP; the CRDT doc replaces Song JSON as the truth; bars still need Fretline's repair          |
| Revision files + three-way merge                    | No server                                                                         | Conflict prompts, seconds of delay: not what Ville asked for                                                                |
| Bars addressed by index plus op transformation (OT) | No format change                                                                  | Every op type needs transform rules against every other; fragile                                                            |

## Consequences

- Song JSON gains one optional field; old songs load unchanged and get ids only when shared.
- Any new edit op that creates bars from existing ones must drop `id` on the copies (the property test in `live-ids.test.ts` catches it).
- Server and clients must run the same song-core repair: ops carry the song-core version and old clients become view-only until updated.
