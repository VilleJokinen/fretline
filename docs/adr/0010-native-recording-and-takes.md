# ADR-0010 — Native audio capture for recorded takes

- **Status:** accepted
- **Date:** 2026-12-09

## Context

Users want to record their own guitar or bass while a song plays (tab, synth backing, metronome), use the recording in place of the synth part of that track, line it up by hand to cancel input latency, keep several takes, punch in over a bar range, and export the tracks as WAV ([16](../16-recording.md)). The reference user records through a multi-effects unit that is also a USB audio interface (Zoom G2X Four), with the unit's own headphone output for monitoring. Doc 15 had planned WebAudio `getUserMedia` first and native capture only if needed; the user chose native.

The hard part is timing: the input is captured in one place and the backing is played by alphaTab or SpessaSynth in the WebView, on clocks that are not shared.

## Decision

- **Capture in Rust with `cpal`** (Apache-2.0; WASAPI shared mode on Windows, CoreAudio, ALSA). An SPSC ring buffer (`rtrb`) carries samples from the audio callback to a drain thread that keeps them in memory, meters them and stores one timestamp per input buffer. The input stream is opened when the Record panel opens and closed when it closes (since docs/27 M3: when the Tracks tab opens and closes).
- **All DSP and timing math in TypeScript** (`apps/desktop/src/recording/`): line fit of buffer timestamps, song-time mapping, trimming, resampling to 48 kHz, punch-in splicing, WAV encode/decode, mixdown. Rust only captures and reads/writes files. This keeps the logic unit-testable with `bun test` and fixtures, like the rest of the app (ADR-0003).
- **One host clock.** Captured frames, position events and the audio output are all mapped to `performance.now()`. Takes are played on the player's own `AudioContext` with the same song-time anchor estimator that placed them, so constant biases cancel and only the unreported input latency is left for the manual per-take offset.
- **Takes are WAV files next to the song** (`library/<id>/recordings/`), 48 kHz mono 24-bit, with `takes.json` as the index. Takes replace a track's synth part only at 100 % speed.

## Alternatives considered

| Option                                                          | Pros                                                                                                                                                | Cons                                                                                                                                                                                   |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native `cpal` capture (chosen)                                  | Pick any input device and channel; no permission prompt in the WebView; independent of WebView audio processing; later ASIO/exclusive mode possible | New Rust dependency and a timing bridge to the WebView; needs `libasound2-dev` on Linux builds and a microphone usage string on macOS                                                  |
| WebAudio `getUserMedia` in the WebView                          | Same clock as playback; no Rust                                                                                                                     | WebView2 device selection is by opaque id and permission prompt; echo cancellation, noise suppression and AGC must be turned off and are not always honoured; WebKitGTK support varies |
| Record in a DAW, import WAV                                     | No work in Fretline                                                                                                                                 | The whole point is recording against the tab without a DAW                                                                                                                             |
| Play takes in Rust too (one audio engine for takes and capture) | Shared clock for capture and take playback                                                                                                          | Two outputs to sync with the WebView synth instead of one; the problem moves rather than goes away                                                                                     |

## Consequences

- Real-device behaviour (latency spread, drift, the G2X in shared mode) can only be checked on the reference PC; CI has no audio devices, so the Rust capture code is covered by unit tests of its pure parts only.
- Takes cannot play at other speeds until a time-stretch engine exists.
- Export renders synth stems with alphaSynth's offline exporter even when SpessaSynth plays, so amp sim and reverb are not in exported files.
- An alphaTab upgrade must recheck that position events still come from the audio thread at a steady rate (the anchor estimator depends on it).

## Update 2026-12-13

Drum tracks can record too. Takes are plain audio, so nothing in capture, storage, playback, export or sharing depends on pitch; only the tuner and Transcribe to tab are hidden for drums. Auto-align uses onset times only and works as before.
