# ADR-0001 — Tauri 2 + alphaTab instead of a native engine

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Fretline needs tab rendering with every guitar technique, multi-track playback, a cursor synced to audio, tempo control and looping. Building notation layout and a synth from scratch would take months. The priorities are performance, clear visuals and practice features.

## Decision

Use **Tauri 2** as the desktop shell and **alphaTab** (`@coderline/alphatab`) for notation rendering and SoundFont playback. Custom views (fretboard, highway) are written in Canvas/WebGL2 and driven by alphaTab's playback position.

## Alternatives considered

| Option                                     | Pros                                                                                         | Cons                                                                                |
| ------------------------------------------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Native Rust (wgpu/egui + cpal + own synth) | Max performance, low-latency audio, full control                                             | Months of notation layout work; tab rendering quality hard to match                 |
| JUCE (C++)                                 | Pro audio, VST hosting                                                                       | Same notation problem; C++ velocity; licensing                                      |
| Electron + alphaTab                        | Mature, consistent Chromium                                                                  | ~150 MB+ bundle, higher RAM; no benefit over Tauri for this app                     |
| Tauri + alphaTab                           | Small bundle, Rust where useful, notation solved, synth built in, MIT/MPL-friendly ecosystem | WebView differences across OSes; WebAudio output latency; bound to alphaTab's model |

## Consequences

- Fastest path to a usable player (M2 in weeks, not months).
- Audio output latency is WebView/WASAPI-shared-mode bound (≈10–30 ms). Fine for playback, compensated visually; rules out live guitar processing in-app (a non-goal anyway).
- Rendering consistency differs between WebView2 (primary) and WebKit. Windows is the guaranteed target.
- alphaTab upgrades are isolated behind `player/AlphaTabPlayer.ts` and `song-core/to-alphatex.ts`.
- If a native audio engine is ever needed (better drums, pitch detection), it gets added _alongside_ alphaTab in Rust, with a new ADR for clock sync.
