# ADR-0008 — SpessaSynth as an opt-in audio engine for per-track effects

- **Status:** accepted (opt-in; alphaSynth stays the default)
- **Date:** 2026-12-06

## Context

alphaSynth, alphaTab's built-in synth, sums every track inside one AudioWorklet output. That rules out per-track effects, and an amp sim on the guitar alone is the biggest audible gain we found. In an A/B listening test, a clean guitar through a simple amp sim beat the GM distortion preset clearly. alphaSynth also ignores SF2 modulators, sustain and filter CCs. alphaTab 1.10's alphas change nothing in the synth.

## Decision

Add [SpessaSynth](https://github.com/spessasus/spessasynth_lib) (`spessasynth_lib` 4.4.12, Apache-2.0) as a second engine, chosen in Settings → Audio → Experimental (off by default, applies on restart). alphaTab runs in `PlayerMode.EnabledExternalMedia`, so it still renders, owns the cursor, the loop range and the speed, and reads its position from the engine. SpessaSynth plays the MIDI alphaTab generates (SMF1 mode). Its per-channel worklet outputs feed one gain node per channel (mute, solo, volume) and, for distortion/overdrive tracks, an amp-sim chain. The metronome is written into the MIDI on a free channel. The count-in is a bar of clicks scheduled on the audio clock before the sequencer starts. Details: `docs/06-playback-and-audio.md`.

## Alternatives considered

| Option                                           | Pros                                                                                      | Cons                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| SpessaSynth via external media (chosen)          | Live per-channel outputs; full SF2 (modulators, SF3, reverb/chorus); native playback rate | +1.3 MB of JS (loaded only when on); transport, metronome and count-in are ours to keep in sync; two seek quirks worked around |
| Pre-rendered stems (`api.exportAudio` per track) | Stays on alphaSynth                                                                       | ~0.38 MB RAM per second per stem; every speed change and edit re-renders                                                       |
| Fork alphaSynth's worklet for multiple outputs   | Single engine                                                                             | Fork to maintain on every alphaTab upgrade                                                                                     |
| Wait for alphaTab upstream                       | No work                                                                                   | Nothing planned in 1.10                                                                                                        |

## Consequences

- Two audio paths to keep working until one is retired; e2e covers both (`e2e/spessa.e2e.ts`).
- Multi-note bends may play slightly differently: alphaTab's own player uses MIDI 2.0 per-note bends, which a .mid can't hold.
- `stb-vorbis`, which SpessaSynth declares as `latest`, is pinned through `overrides` in the root `package.json`.
- An alphaTab upgrade must recheck the external-media time axis (playback time, i.e. song time divided by speed, when there are no sync points).
