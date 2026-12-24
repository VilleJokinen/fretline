# 17 — Recording: later plans

Three items decided on 2026-12-09 to leave out of R1–R4. None is scheduled; this page is what to know before starting one. Context: [16 Recording](16-recording.md), [15 Audio input and transcription](15-audio-input-and-transcription.md), [ADR-0010](adr/0010-native-recording-and-takes.md).

| Item                                                                                  | Effort                                       | Needs the reference PC                     | Depends on                    |
| ------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------ | ----------------------------- |
| [Automatic latency calibration](#automatic-latency-calibration)                       | 2–3 days                                     | Yes (a loopback or acoustic path)          | R2 timing chain               |
| [MP3 / FLAC export](#mp3--flac-export)                                                | FLAC 1 day, MP3 2 days                       | No for encoding, yes for a listening check | R4 export                     |
| [Automatic timing fix for takes](#automatic-timing-fix-for-takes) (offset step built) | 1 week for the offset step, more for per-bar | Yes, for real takes                        | Onset detection (15 phase A2) |

Suggested order: calibration first (it makes every later take start closer to right and gives the onset code a test bench), then FLAC, then the timing fix. MP3 only if someone asks.

## Automatic latency calibration

**Status: built** (Tracks → Input… → Input latency → Calibrate; `src/recording/calibrate.ts`). Not yet verified on the reference PC: see the checklist in the PR. Differences from the plan below: the click is a 5 ms Hann-windowed 1 kHz burst correlated in phase and quadrature (so it does not depend on the click's phase), 10 clicks at uneven gaps of 450–560 ms; clicks with a weak peak or more than 5 ms from the median are dropped (at least 5 must remain); a result differing more than 3 ms from the stored offset asks _Use_ / _Keep_ instead of replacing it; the manual slider and _Use for new takes_ are unchanged.

Hardening (2026-12-22):

- **Uneven gaps.** With a steady 500 ms beat, a latency near a whole beat finds the _previous_ click in every window and reads as a confident, wrong ~0 ms. With uneven gaps a wrong match lands at a different delay for each click, the outlier rule drops it, and the result is "no single answer" instead of a wrong offset.
- **Wider search, −20…+400 ms** (was +200): Bluetooth and outputs whose latency WebView2 under-reports. The shortest gap (450 ms) keeps the next click out of each window.
- **Failures say which case it is** (`calibrationProblem`): input silent; no clicks found (no path from output to input); only k of 10 found (too quiet, use a cable); found but inconsistent (noisy path).
- **Progress**: "click 3 of 10… keep quiet" while it runs.
- **Remembered per input** (`settings.recording.calibrations`: offset, spread, clicks used, date), shown as "calibrated <date>" or "(not calibrated)" and moved along when the input's id changes. Report a problem can include it.
- **How to calibrate** steps in the popover: same interface for output and input, a cable or headphones on the pickup, keep quiet, run twice and expect agreement within 1 ms.
- The e2e test's fake recorder measures on the app's own clock mapping (#228), so it is exact and repeatable in CI.

**Problem.** The per-take offset exists because no API reports the full input latency (converter, driver buffering, USB). Today the user nudges it by ear for the first take on a device; the app remembers it per input device (`recording.offsets`).

**Idea.** Measure it once per device with a click, and use the result as the starting offset.

1. Play a short click burst (a 1 kHz, 5 ms impulse train, 8 clicks, 500 ms apart) through the player's `AudioContext` at known song-clock times, using the same anchor and `getOutputTimestamp()` mapping a take uses.
2. Record the input at the same time through the normal capture path, so the capture clock mapping is the one real takes use.
3. Cross-correlate the recording with the click template. The peak lag of each click, minus its scheduled heard time, is that click's latency. Take the median and report the spread.
4. Store the median as the device's default offset (`recording.offsets[deviceId]`) and show "Offset 14 ms, spread 0.6 ms".

**Signal path.** Two ways to get the click back into the input, offered in the dialog:

- **Loopback** (interface with a loopback or direct-monitor return, or a cable from output to input). Cleanest; measures the full output-to-input round trip.
- **Acoustic** (headphones next to the guitar's pickup, or a microphone). Adds the sound travel time and is noisier; accept it, and warn when the spread is over 2 ms.

The click path includes the output latency, which a real take also has to wait for, so the measurement is "input latency + whatever `getOutputTimestamp()` gets wrong". That is the number a take needs.

**Where it goes.** `src/recording/calibrate.ts` (template, cross-correlation, median/spread; pure, unit-tested with synthetic delays and noise) and a button next to _Use for new takes_ (now in Tracks → Input…). No Rust change: it reuses the recorder as is.

**Open questions.**

- Does WebView2 on Windows report a usable `getOutputTimestamp()`? Calibration is only as good as that mapping (already on the reference-PC checklist in 16).
- Should the result replace a manually tuned offset? Proposal: ask when the two differ by more than 3 ms.

**Exit.** Five calibrations in a row on the G2X Four agree within ±1 ms, and a take recorded with the calibrated offset needs no nudge by ear.

## MP3 / FLAC export

**Status.** FLAC is built (Settings → General → Exports → Export format, default WAV). MP3 is not, see below.

**Scope.** The export dialog gets a format choice for stems and the mix. WAV stays the default and the only format used for takes inside the library. (Shared takes travel to the sync server as FLAC and are stored as WAV again on arrival, [ADR-0015](adr/0015-flac-for-shared-takes.md).)

**FLAC.** Lossless, so it replaces WAV where size matters. Encode in Rust with our own small encoder (fixed predictors and Rice codes, about `flac -1`; [ADR-0015](adr/0015-flac-for-shared-takes.md) says why `flacenc` was dropped). The webview sends the stem as it does now (24-bit PCM through the existing write command); `export_write` sees a `.flac` file name and encodes those WAV bytes in Rust (`src-tauri/src/flac.rs`), so there is no new command. Memory stays one stem at a time. **No tags:** the encoder writes no Vorbis comments; the track name is in the file name. Adding tags means a small metadata-block writer of our own.

**MP3.** Needs an encoder, and the choice is the real decision:

| Option                                                      | License                   | Verdict                                                    |
| ----------------------------------------------------------- | ------------------------- | ---------------------------------------------------------- |
| LAME as a separate library (`mp3lame-sys` or a bundled DLL) | LGPL, usable from GPL-3.0 | Best quality; adds a C build step to CI on three platforms |
| `shine` / `minimp3`-style pure Rust                         | permissive                | Easy to build, audibly worse at low bitrates               |

Recommendation: ship FLAC first. Do MP3 with LAME at 320 kbps CBR / V0 only when someone needs a small file to send; until then the existing answer is "export WAV and convert".

**Not planned.** OGG/Opus (no request), and normalising or dithering on export beyond the clip guard that exists.

**Exit.** (Met except tags: a Rust test decodes the FLAC with `claxon` and compares every sample to the PCM input. Lining up in a DAW is unchecked on a real PC.) A FLAC export decodes to a file identical to the WAV export (compare samples in a test), tags show up in a player, and the files line up sample for sample in a DAW like the WAVs do.

## Automatic timing fix for takes

Two different problems share this name. Do them in this order; the second is optional.

### 1. Automatic offset (global shift)

**Status: built** (Tracks → a take → _Auto-align_; `src/recording/onsets.ts`, `src/recording/autoAlign.ts`). Not yet tried on real takes: see the checklist in the PR. Differences from the plan below: onsets are log spectral flux at ~24 kHz (21 ms frames, 5 ms hop), then placed on a high-passed envelope (30 % of the rise) so a note over a ringing one is timed to within a couple of ms; the score is an F-measure of take onsets (strength-weighted) and expected notes, with a 10 % penalty at ±150 ms so a steady 16th riff picks the small shift; expected notes with no take onset within 200 ms are left out (gaps, partial takes); the confidence shown is that F-measure at the final shift. Expected notes are one per beat from the alphaTab score in played order (rests, tied-only beats and grace notes left out), so imported files work too. A result applies at once and _Undo Auto-align_ puts the old offset back.

**Problem.** A take sits a constant amount early or late of the grid even after calibration, because the player lagged the click or the headphone mix did.

**Idea.** Detect onsets in the take (spectral flux on the mono signal, with a threshold relative to the local level), build the expected onset list from the tab's played notes (`expand()` already gives each beat's time), and find the shift that best matches them:

1. Score every candidate shift in −150…+150 ms at 1 ms steps by how many take onsets fall within ±25 ms of an expected one, weighted by onset strength.
2. Take the best shift, refine to the median difference of the matched pairs.
3. Offer it as a button _Auto-align_ on the take with the confidence (matched share). Below 60 % matched, say so and change nothing. The take's offset field moves; the audio is untouched and the change is one undo step.

**Where it goes.** `src/recording/onsets.ts` (shared with transcription phase A2 in 15, so write it once and test it against the fixtures with synthetic plucks) and `autoAlign.ts`.

**Limits.** Drum-free single-note lines work best. Chords and heavy palm muting blur onsets: the expected list can use only the first onset per beat. A part played very differently from the tab (improvisation) should fail the confidence check, not guess.

### 2. Per-bar timing fix (tab follows the take, or the take follows the tab)

**Problem.** A loose performance drifts against the grid inside the take.

**Options.**

- _Tab follows the take._ Move the tab's timing with sync points (alphaTab supports them), so the score scrolls with the performance. The song stays unchanged; the sync points live next to the takes. This is the "Tab follows the recording" item in 16 and the cheaper one.
- _Take follows the tab._ Time-stretch regions of the take onto the grid. Needs the time-stretch worklet from "Takes at other speeds" in 16; do not start before that exists, and keep the original untouched (write a new take).

**Recommendation.** Start with sync points and treat time-stretching as a separate decision after the offset step has been used on real takes.

**Exit (step 1).** On three real takes, Auto-align lands within 5 ms of what the user would choose by ear, or declines. Exit for step 2 is decided after that.
