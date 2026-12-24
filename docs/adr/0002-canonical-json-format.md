# ADR-0002 — Canonical Song JSON; alphaTex as build artifact

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Claude needs to write songs that are rhythmically exact. alphaTex is compact and alphaTab parses it natively, but it relies on implicit state (carried-over durations, positional metadata), its syntax is still evolving between alphaTab versions, and its errors refer to text positions, not musical locations.

## Decision

The canonical format is **Fretline Song JSON v1** ([03](../03-song-format.md)): explicit durations per beat, named tracks, sections, arrangement, patterns. `song-core/to-alphatex.ts` converts it to alphaTex at load time. alphaTex is never stored as the source of truth for authored songs.

## Alternatives considered

| Option                                           | Pros                                                                                                                 | Cons                                                                                                  |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Claude writes alphaTex directly                  | No converter; very compact                                                                                           | Implicit durations = frequent rhythm errors; parse errors hard to map; syntax drift                   |
| MusicXML                                         | Standard, rich                                                                                                       | Extremely verbose (token cost); awkward for tab-specific techniques                                   |
| Guitar Pro format                                | Industry standard                                                                                                    | Binary/zip XML; not writable by an LLM                                                                |
| Build alphaTab `Score` objects via its model API | No text syntax dependency                                                                                            | Couples us to internal model classes; harder to debug than readable alphaTex                          |
| **Song JSON → alphaTex**                         | LLM-friendly, validatable, structured errors, MCP tools get JSON input natively, readable intermediate for debugging | Converter to maintain; JSON is more verbose than alphaTex (mitigated by patterns/arrangement/`times`) |

## Consequences

- The validator can produce musical, path-based errors ([04](../04-validation.md)).
- Converter correctness is guarded by golden tests and a round-trip parse through alphaTab.
- If M0 shows Claude handles alphaTex better than expected, this ADR gets revisited **before** M1.
