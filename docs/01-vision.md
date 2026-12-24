# 01 — Vision & scope

## Problem

Practicing guitar with AI help currently looks like this: ask a chatbot for a riff, get ASCII tab with no rhythm information, squint at it, guess the timing, and play along to nothing. ASCII tab can't be played back, can't be looped, and usually has the wrong rhythm.

Dedicated tab players fix playback but have no way to _receive_ material from an AI, and their practice tooling is thin.

## Product statement

**Fretline turns "Claude, write me X" into a playable, loopable, trackable practice session in seconds, and gets out of the way while you play.**

## Primary user

A self-taught electric guitarist who:

- reads tab and chord symbols, not standard notation;
- plays in alternate tunings (Drop C# as the reference case) on a Floyd Rose guitar;
- records into a DAW (Reaper) through a multi-effects unit used as a USB audio interface;
- wants to get faster and cleaner, and wants targeted exercises for weak spots (speed, tapping);
- uses Claude daily, on desktop and phone.

## Goals

1. **Performance.** Instant start, instant song load, a cursor that never stutters, zero audio dropouts. Budgets are in [07](07-rendering-and-ui.md#performance-budgets).
2. **Clear visuals.** Tab readable at a glance from about 1 m away on a 1080p+ screen while holding a guitar. Every technique is visibly marked. Nothing decorative competes with the notes.
3. **Practice features.** Looping, speed training, count-in and stats are first-class features, not menu items.
4. **AI-native input.** A format and MCP API designed for an LLM to write correctly, with errors it can fix without human help.
5. **Open formats.** Imports Guitar Pro / MusicXML / alphaTex and exports Guitar Pro / MIDI / alphaTex ([03](03-song-format.md#exported-formats)), so nothing is locked in.

## Non-goals (v1)

- **A full notation editor.** Claude writes songs; the in-app tab editor (preview since 0.4.3, complete in 0.5.0, on by default since 0.6.1) is for fixing and extending them by hand: guitar and bass tabs only, no drums or keys editing, no staff notation, no Guitar Pro import into the editor yet.
- **Transcribing commercial songs.** Claude is not reliable at reproducing real songs and must not reproduce copyrighted transcriptions. Fretline's AI path targets original riffs, exercises, arrangements and backing tracks. Users can still import their own legally obtained GP files. Transcribing the user's own recordings is planned separately ([15](15-audio-input-and-transcription.md)).
- **Live guitar processing.** The user's hardware already does that. Fretline never sits in the guitar's monitoring path in v1. (The experimental SpessaSynth engine does include an amp sim, but only on the _played-back_ distortion and overdrive tracks, see [06](06-playback-and-audio.md#spessasynth-engine-experimental).)
- **Mobile app.** The Claude phone app can't reach a local MCP server. A remote MCP + sync path is a post-v1 option (see roadmap M6).
- **Realistic audio.** SoundFont playback is a practice aid, not a production mix. Export MIDI to a DAW for that.

## Design principles

1. **The audio clock is the master clock.** Everything visual derives its position from playback time, never the other way round.
2. **Validate at the door.** Nothing invalid enters the library. Every error is precise, located and actionable.
3. **One canonical format.** Fretline Song JSON is the source of truth for AI-authored songs. alphaTex is a build artifact.
4. **Keyboard first.** Both hands are on the guitar, so every practice action has a single-key shortcut and the defaults survive a foot controller mapping later.
5. **Local first.** No accounts, no network needed, no telemetry. Files live in a folder the user can back up.
6. **Thin shell, shared core.** Business logic lives in `song-core`, used identically by the app and the MCP server.

## Success criteria for v1

- From a cold Claude Desktop chat, "write me a 16-bar Drop C# riff with drums and bass at 140 BPM and open it" saves the song with **≤ 1** validation round-trip in 80 % of attempts. Claude takes as long as it needs to write the song; there is no time limit on that part. Once the song is saved, it is rendered and ready to play in the running app within **1 s**.
- Loading a 200-bar, 4-track song renders the first screen in **< 300 ms** on the reference PC (i5-13400F, RTX 4070, 32 GB).
- Over a 30-minute practice session with constant looping and tempo changes: **0** audio dropouts and **no** visible cursor jitter.
- The user practices with it at least 3×/week for a month (the honest test).

## Risks

| Risk                                                 | Impact                         | Mitigation                                                                                                  |
| ---------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Claude writes rhythmically broken or unplayable tabs | Core value fails               | M0 spike before building; strict validator; authoring guide; playability warnings                           |
| SoundFont backing tracks sound bad                   | Low motivation to use          | Allow user SoundFonts; MIDI export; later sample-based drums or stem sync                                   |
| alphaTex syntax changes between alphaTab versions    | Converter breaks               | Pin version; golden tests; converter isolated in one module ([ADR-0002](adr/0002-canonical-json-format.md)) |
| Large songs exceed comfortable LLM output size       | Truncated or failed tool calls | Sections + arrangement reuse, patterns, `upsert_section` chunked authoring                                  |
| Local MCP only works on desktop Claude               | No phone workflow              | Accept for v1; remote MCP is an M6 option                                                                   |
