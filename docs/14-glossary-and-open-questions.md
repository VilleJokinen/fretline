# 14 — Glossary & open questions

## Glossary

| Term                | Meaning                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **alphaTab**        | Open-source library that renders music notation/tab and plays it via its built-in synth (alphaSynth)                     |
| **alphaTex**        | alphaTab's text-based music format. In Fretline it's a build artifact generated from Song JSON                           |
| **Song JSON**       | Fretline's canonical song format ([03](03-song-format.md))                                                               |
| **Section**         | Named group of bars (Intro, Verse…), the unit of looping and authoring                                                   |
| **Arrangement**     | Ordered list of section ids defining playback order with reuse                                                           |
| **Pattern**         | One bar of reusable beats for a track kind                                                                               |
| **Beat**            | A point in time with one duration holding 0..n notes                                                                     |
| **Tick**            | Time unit: 960 per quarter note                                                                                          |
| **Pass**            | One playthrough of the loop range                                                                                        |
| **Repeat**          | One playthrough of a section written as `×N` in the song (shown as `2/4`); not a pass                                    |
| **Grade**           | User's good/bad mark on a pass                                                                                           |
| **Speed trainer**   | Automatic tempo ramp while looping                                                                                       |
| **MCP**             | Model Context Protocol, the standard for connecting tools to LLM clients                                                 |
| **stdio transport** | MCP server spawned by the client and spoken to over stdin/stdout                                                         |
| **Heartbeat**       | File the app updates every 2 s so the MCP server knows it's running                                                      |
| **Command queue**   | Files the MCP server drops for the app to act on                                                                         |
| **Source map**      | Mapping from generated alphaTex beats back to Song JSON locations                                                        |
| **SoundFont**       | `.sf2`/`.sf3` sample bank used by the synth                                                                              |
| **Edit mode**       | The tab editor inside the player (experimental setting); changes Song JSON and autosaves                                 |
| **SpessaSynth**     | Opt-in second audio engine with per-track effects such as the amp sim ([ADR-0008](adr/0008-spessasynth-audio-engine.md)) |
| **`E_EDITING`**     | MCP error: the user has unsaved edits in the editor, retry after `get_song`                                              |

## Open questions

| #   | Question                                             | Options / notes                                                                                                                                                                                                          | Decide by            |
| --- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| Q1  | Project name                                         | **Decided:** "Fretline" (repo public since 2026-12-04)                                                                                                                                                                   | Before public repo   |
| Q2  | Project license                                      | **Decided: GPL-3.0-or-later** (see `LICENSE`)                                                                                                                                                                            | Before `0.2.0`       |
| Q3  | Default SoundFont                                    | **Decided (Dec 2026):** keep the 1.35 MB SONiVOX bank built in, and offer GeneralUser GS 2.0.3 (32 MB) as an optional download from Settings → Audio, see [06](06-playback-and-audio.md#soundfonts)                      | M2                   |
| Q4  | Pinned alphaTab version                              | **Decided (M1): 1.9.0**, pinned exactly in `package.json`. The docs site also has a "next" version with evolving alphaTex; track it, and expect golden files to change on upgrade                                        | M1                   |
| Q5  | ~~Zod schema as MCP `inputSchema` vs. loose schema~~ | **Resolved (M3): loose.** See [05](05-mcp-server.md#server-skeleton)                                                                                                                                                     | M3                   |
| Q6  | Arrangement expansion vs. alphaTex jumps             | v1 expands. Revisit if very long songs render slowly                                                                                                                                                                     | M5                   |
| Q7  | Grading UX without hands free                        | Keys G/B vs. foot switch vs. auto-grade on loop wrap unless "bad" pressed                                                                                                                                                | M4                   |
| Q8  | Clean DI for pitch detection                         | Can the user's interface send a dry signal over USB alongside the processed one?                                                                                                                                         | Before M6 pitch work |
| Q9  | Remote MCP auth                                      | Cloudflare Worker + OAuth vs. token in URL. Needed only for phone use                                                                                                                                                    | M6                   |
| Q10 | Svelte vs. React                                     | Svelte chosen ([ADR-0006](adr/0006-svelte-for-ui-chrome.md)). Revisit only if it blocks a needed library                                                                                                                 | M2 start             |
| Q11 | Transcribing third-party recordings                  | Own recordings only, or also stem separation plus transcription of commercial songs (local-only, opt-in)? Conflicts with a v1 non-goal in [01](01-vision.md#non-goals-v1). See [15](15-audio-input-and-transcription.md) | Before phase A4      |
