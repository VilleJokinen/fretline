# 15 — Audio input, transcription and analysis (plan)

Status: **A1 built** (recording in [16](16-recording.md), tuner and level meter in Tracks → Input…). A2 built (transcribe a take to a draft tab, below), waiting on real takes. A0's DI question is answered: the reference interface (Zoom G2X Four) sends only the processed patch over USB, so transcription is built for the take as recorded and asks for a clean patch. It expands the M6 items "Pitch/onset detection grading" and "Audio stem sync" in the [roadmap](10-roadmap.md#m6--advanced-pick-based-on-what-m2m5-taught-you) and the "automatic grading" section in [08](08-practice-features.md#later-automatic-grading-m6).

**Question:** can Fretline record guitar, transcribe it to tabs and run other audio analysis, locally or in the cloud?

**Answer:** yes. None of it needs a high-end GPU. Quality differs a lot by task: tuner, recording and play-along scoring are solid; transcribing a user's own clean playing is good enough for a draft; transcribing a full commercial mix is poor and stays a rough draft at best.

## Scope and the non-goals it touches

| Non-goal in [01](01-vision.md#non-goals-v1) | Effect of this plan                                                                                                                                                                                                                            |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transcribing commercial songs               | Unchanged for the AI authoring path. This plan transcribes **the user's own recordings**. Stem separation plus transcription of third-party songs is the last phase, opt-in, local-only, and needs an explicit decision (Q11) before any work. |
| Live guitar processing                      | Unchanged. Fretline records and analyzes the signal. It never sits in the monitoring path. Input monitoring is not a goal.                                                                                                                     |

## Capability assessment

| Capability                                                 | Difficulty | Approach                                                                                                                                                                            |
| ---------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recording                                                  | Trivial    | Native (Rust, `cpal`), chosen for device and channel selection: built as takes over a song, see [16](16-recording.md) and ADR-0010.                                                 |
| Tuner, monophonic pitch                                    | Easy       | YIN / pYIN, or CREPE-tiny. Real-time on CPU.                                                                                                                                        |
| Play-along scoring                                         | Medium     | Onset + pitch detection, then align played notes to the tab with DTW. The expected notes are known, which is far easier than open transcription. Replaces manual `G` / `B` grading. |
| Beat, tempo, chords                                        | Medium     | Beat This! for beats. A chord model (BTC or Chordino) for chords. Usable, imperfect.                                                                                                |
| Source separation                                          | Medium     | Demucs (`htdemucs_6s` has a guitar stem) or Mel-Band RoFormer. About real time on CPU, seconds on a GPU.                                                                            |
| Audio to notes (polyphonic)                                | Hard       | Spotify Basic Pitch (small, ONNX, CPU). Expect note F1 around 0.7–0.8 on clean solo guitar, much worse on distorted chords.                                                         |
| Audio to tabs (string and fret)                            | Hard       | One pitch has several fretboard positions. Needs a playability model (Viterbi over fingering cost) or a guitar-specific model trained on GuitarSet.                                 |
| Technique detection (bends, slides, palm mute, hammer-ons) | Very hard  | Research-grade. Not planned.                                                                                                                                                        |

Hard limit: a distorted full mix will not yield a correct tab. Output is a draft the user fixes in the [tab editor](10-roadmap.md#tab-editor-e0e5), with Claude helping over MCP.

## Pipeline for recorded audio to tab

```mermaid
flowchart LR
    REC[Record / import WAV] --> SEP[Separate guitar stem<br/>optional]
    SEP --> PITCH[Notes: onset + pitch<br/>Basic Pitch]
    REC --> PITCH
    REC --> BEAT[Beats + tempo]
    PITCH --> Q[Quantize to tick grid<br/>960 / quarter]
    BEAT --> Q
    Q --> FRET[String/fret assignment<br/>Viterbi over fingering cost]
    FRET --> JSON[Song JSON draft<br/>validated by song-core]
    JSON --> EDIT[Tab editor + Claude fix-up]
```

The output target is Song JSON ([03](03-song-format.md)), not alphaTex. It passes through the existing validator, so a bad transcription surfaces as validation warnings and not as a broken song.

## Local vs cloud

|         | Local                                        | Cloud                                      |
| ------- | -------------------------------------------- | ------------------------------------------ |
| Models  | ONNX Runtime in the app, or a Python sidecar | Hosted worker (GPU)                        |
| Cost    | Free                                         | Per-job GPU cost                           |
| Privacy | Audio never leaves the machine               | Audio is uploaded                          |
| Legal   | None for own recordings                      | Hosting copyrighted uploads is a liability |
| Offline | Yes                                          | No                                         |
| GPU     | Optional, speeds up separation only          | Yes                                        |

**Decision:** local by default. A cloud path is optional and later, tied to the remote MCP work in M6. It must never be required.

## Architecture options

1. **ONNX Runtime in the Tauri shell.** Basic Pitch, YIN and beat models all export to ONNX. One binary, no Python. Preferred for phases A1–A3.
2. **Python sidecar** for Demucs and RoFormer, which are heavy and awkward to port. Downloaded on demand like SoundFonts, never bundled. Needed only for phase A4.
3. **Pure TypeScript in `song-core`** for the deterministic parts (quantizer, fingering, DTW alignment). These are testable with golden files and have no model dependency.

## Phases

| Phase                     | Scope                                                                                                                                                                                                                                                         | Exit                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| A0 Spike                  | Answer [Q8](14-glossary-and-open-questions.md#open-questions) (clean DI over USB). Record 10 clips of the user's own playing (clean, crunch, high gain, single notes, chords). Run Basic Pitch and YIN offline and measure note F1 against hand-written tabs. | Go/no-go on each later phase with numbers. Stop here if high-gain accuracy is unusable without a DI signal. |
| A1 Record and tune        | Input device selection, record to WAV in the data dir, tuner, input level meter. Built: recording as takes over a song ([16](16-recording.md)); tuner (below).                                                                                                | Record 5 minutes with no dropouts on the reference PC. Tuner within ±3 cents on a clean tone.               |
| A2 Transcribe own playing | Recording to Song JSON draft: notes, beat grid, quantizer, fingering. Opens in the editor. Exposed over MCP as a tool so Claude can clean up the draft.                                                                                                       | On the A0 clips, median draft needs ≤ 20 % of notes edited.                                                 |
| A3 Play-along scoring     | Live onset and pitch compared with the tab at ±50 ms after latency compensation. Writes `auto` grades to the existing stats.                                                                                                                                  | Auto grade agrees with manual `G` / `B` on 90 % of 50 passes.                                               |
| A4 Stems and full-song    | Demucs stems, external-media sync (existing M6 item), optional full-mix transcription. Local only. Blocked on Q11.                                                                                                                                            | Decided at A0, not before.                                                                                  |

Each phase ships behind an Experimental setting, like the tab editor, until it has had real use.

## Tuner (A1, built)

Tracks → Input… shows a tuner under the input meter whenever it is open.

- Pitch: YIN in Rust (`src-tauri/src/pitch.rs`) on the newest ~110 ms of input, every 50 ms meter tick, sent with the `recorder:level` event as `pitch: { hz, clarity }`. It runs at ~24 kHz (input averaged down) with the final period refined at the input rate: within 1 cent on synthetic string tones from 31 Hz (5-string bass low B) to 1319 Hz, about 0.7 ms of CPU per estimate.
- Display (`src/recording/tuner.ts`): a median over the last 5 readings, restarted when the pitch jumps by more than 50 cents; readings under 0.85 clarity are ignored; the last reading stays, dimmed, for 1.5 s. Cents are shown against the nearest open string of the armed track's tuning (Song JSON `tuning`, else standard guitar or bass), and green within ±3 cents. Imported (non-JSON) songs use standard tuning.
- Not behind an Experimental setting: it only reads the input that the panel already opens.
- Exit check on the reference PC: within ±3 cents of a hardware tuner on a clean patch. Distorted patches still read, but clean is steadier.

## Transcribe a take (A2, built)

Tracks → click a take → **Transcribe to tab**. Fretline makes a new library song, _"<song> (<take> transcription)"_, tagged `transcription` and `draft`, and opens it in the editor.

| Step      | Where                                   | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Audio     | `src/recording/transcribe.ts`           | The take's WAV, resampled to 22 050 Hz.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Model     | `src-tauri/src/transcribe.rs`           | Basic Pitch (ICASSP 2022 `nmp.onnx`, 230 KB, Apache-2.0, in `src-tauri/models/basic-pitch/`) run with [tract](https://github.com/sonos/tract) 0.21, a pure-Rust ONNX runtime (MIT/Apache-2.0; 0.21's debug-only consistency checks trip on this graph, so `Cargo.toml` turns debug assertions off for `tract-core`, and 0.23 fixes that but is ~4 MB bigger): 2 s windows with 30 frames of overlap, as Basic Pitch's own inference. Output matches onnxruntime to 4 decimals. About 4 s of CPU per minute of audio (cloud container, release build).                                                                                                                                                                |
| Notes     | `song-core/src/transcribe/notes.ts`     | Port of Basic Pitch's `output_to_notes_polyphonic`, with thresholds from the Sensitivity preset (below), shortest note 58 ms instead of 128 ms so fast picking survives, range limited to the track's strings and frets (from the capo up).                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Filters   | `song-core/src/transcribe/clean.ts`     | Remove notes that weren't played (below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Timing    | `transcribe.ts`                         | Note starts move to the take's own onsets (`onsets.ts`) when one is within 40 ms; the model's frames are 11.6 ms. Then take time → song time (take start + offset) → ticks via the song's timeline.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Grid      | `song-core/src/transcribe/draft.ts`     | 16ths, or 8th-note triplets for a beat whose onsets clearly sit on triplets. Onsets in one slot form a chord. A note lasts to its own end, or to the next note when the gap is short (ringing), cut at the bar line and at triplet beats. Durations are split so they don't cross a beat unless they start on one; continuations are ties.                                                                                                                                                                                                                                                                                                                                                                           |
| Fingering | `song-core/src/transcribe/fingering.ts` | Viterbi over every playable fingering of each chord or note: cost for stretch beyond 3 frets (spans over 5 only when nothing else fits), high positions, strings skipped inside a chord, open strings mixed into a chord up the neck, plus hand movement between groups weighted by how little time there is. Open strings leave the hand where it was. Repeated passages (same pitches and rhythm, 4+ groups) get one fingering everywhere. `fingerPassage` also returns up to 3 alternative fingerings per group with their extra cost. Weights in `WEIGHTS`, tuned with `transcribe-eval/fingering.ts` (docs/19). Notes outside the instrument's range, or more notes than strings, are dropped (quietest first). |
| Song      | `draft.ts`                              | Bars from the first to the last with notes, in sections of 32, with the source bars' tempo and meter changes. One track, the armed track's kind and tuning, clean guitar or finger bass sound. Always passes the validator (property-tested).                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

The input is the take as recorded: the reference interface sends only the processed patch (no dry DI, Q8), so the panel says to record on a clean patch. No Experimental setting: it only ever makes a new song, never changes the original.

Size: tract and the model add about 8.5 MB to the uncompressed app binary, about 2–3 MB compressed (measured on Linux; the Windows installer was 4.0 MB in 0.6.2). Ville chose bundling over a download on first use (2026-12-10).

### Wrong-note filters

Raw Basic Pitch on guitar finds nearly every played note but adds about one wrong note per played note. On the synthetic eval (`apps/desktop/scripts/transcribe-eval`, 9 scenes, 342 notes) the wrong notes were, in order: overtones of a played note (an octave, a 12th, two octaves up), a ringing note picked up again when another string is struck, notes guessed from leftover energy with no attack (Basic Pitch's "melodia trick"), and muted-string or fret noise. `cleanNotes` removes each kind:

| Filter                      | Removes                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Onset threshold, no melodia | Notes without a clear attack in the model's onset output.                                                                                                                                                                                                                                                                                                                                                                           |
| Level gate                  | Attacks far below the take's loud playing, or close to its noise floor (5th percentile of 20 ms levels): an input deadzone that follows the take's own level instead of a fixed dB value.                                                                                                                                                                                                                                           |
| Decay                       | Sounds that fall more than 15–18 dB within 120 ms of the attack: muted thumps, pick and fret noise.                                                                                                                                                                                                                                                                                                                                 |
| Retrigger                   | A note on the pitch of one that ends right where it starts, with a weak onset, while another string is struck: merged into the ringing note.                                                                                                                                                                                                                                                                                        |
| Overtone ghosts             | A note 12, 19, 24, 28, 31, 34 or 36 semitones above a note sounding at the time, with under 75 % of its activation. Fifths and fourths are never touched (power chords).                                                                                                                                                                                                                                                            |
| Delay echoes                | When the take has a steady echo time (at least 4 quieter same-pitch repeats, and 12 % of its notes, within ±6 ms of one gap), a note repeating an earlier one at that gap, or 2× or 3× it (±12 ms), with an attack 3 / 4 / 6 dB quieter (Strict / Normal / Loose). A delay pedal is sample-exact; a player isn't, so played repeats survive. Synthetic delay scenes: Normal F1 60.6 → 90.9 and 63.2 → 87.3, other scenes unchanged. |
| Polyphony                   | More than 6 notes starting together: the quietest go.                                                                                                                                                                                                                                                                                                                                                                               |
| Weak activation             | Notes under a share of the take's typical strong note (Strict and Normal).                                                                                                                                                                                                                                                                                                                                                          |

Sensitivity presets (`PRESETS`), with synthetic-eval results (precision / recall / F1):

| Preset                   | Settings                                                                                         | P    | R    | F1   |
| ------------------------ | ------------------------------------------------------------------------------------------------ | ---- | ---- | ---- |
| Raw Basic Pitch (before) | onset 0.5, melodia, no filters                                                                   | 48.5 | 95.0 | 64.2 |
| Loose                    | onset 0.5, overtones under 60 %, no level gates                                                  | 72.8 | 88.6 | 79.9 |
| **Normal** (default)     | onset 0.6, overtones under 75 %, gate 30 dB under the playing / 6 dB over the floor, decay 18 dB | 90.1 | 82.7 | 86.3 |
| Strict                   | onset 0.7, overtones under 90 %, gate 24 / 10 dB, decay 15 dB, notes ≥ 70 ms                     | 93.9 | 76.3 | 84.2 |

**Tab as a guide.** A take is recorded over a song, so the armed track's tab says what was meant to be played. With _Use the tab as a guide_ on (default, when the track has notes), decoding runs looser (onset 0.4), and a found note that matches a tab note (same pitch, within 70 ms, one to one) passes every filter and keeps the tab's string in the fingering. Notes the tab doesn't have need an onset 0.1 above the preset's, and are dropped when they are an overtone of a tab note sounding then. The tab is never copied: tab notes the model doesn't hear are not added. Eval: Normal with an exact tab 93.7 / 95.0 / 94.3; with a tab the take strays from (a fifth of its notes on other pitches, a tenth missing, a tenth extra) 90.6 / 90.6 / 90.6.

**Tuning check.** After the model runs, the take's notes (found blind, down to a 5th below the track's lowest string) are compared with the armed track's tab at every shift from −7 to +5 semitones (`guideShift`). When one shift clearly beats the tab as tuned (8+ matches, a quarter of the tab notes, twice the matches at 0), the panel says so ("Sounds 1 semitone lower than the tab (tuned down?)") with a checkbox, on by default, to transcribe for that tuning: the guide is shifted to match, and the draft gets the shifted tuning, so it keeps the tab's frets. Whole-instrument shifts only (E♭ / D standard, a capo); a drop tuning shows up as its other strings' shift. Synthetic eval with a tab a whole step above the take: Normal+tab F1 78.3 without the check, 93.3 with it (same as a matching tab).

**Bends and vibrato.** Every single note (no other note within 40 ms) gets a pitch track (`pitchTrack` in `song-core/src/transcribe/techniques.ts`: YIN over a narrow period range around the note, decimated so its period is ~40 samples, every 10 ms) from its attack to the next note that has a pick attack or is too far in pitch to be its bend. A rise of 75+ cents that glides (no gaps, no steps over 70 cents) and holds is a bend, rounded to half / full / 1½ / 2 steps, with a release when it falls back; a regular 3.5–9 Hz wobble of 25+ cents is vibrato. The bend's target (and its return) usually shows up as a note of its own without a pick attack, and is merged into the bent note. The draft writes `bend` and `tech: ["v"]`. Synthetic lead scene: Normal F1 66.7 → 95.7 (the bend targets were wrong notes), bends 6 of 6 found with the right size and release, vibrato 10 of 10 with none false across all scenes. About 0.3 s per 600 notes.

**Panel.** Transcribe to tab runs the model once, then shows Strict / Normal / Loose with the notes each finds and the guide checkbox; Create draft makes the song. Changing either redoes only the filters (no model run). Both are saved in settings (`recording.transcribeSensitivity`, `recording.transcribeGuide`). Basic Pitch is the only note model; the optional guitar CRNN that versions up to 0.13 offered was removed (docs/19, "Removed").

Strummed chords lose the most: a played octave inside a chord looks like an overtone, so Normal keeps 59 % of chord notes (with no wrong ones) against 86 % raw. Use Loose for chord-heavy takes. The numbers are from synthetic strings; tune on real takes before trusting them further.

Not done: technique detection beyond bends and vibrato (slides, hammer-ons, palm mutes), notes held across bar lines, exposing it over MCP (Claude can already read and fix the draft song with the normal song tools), the A2 exit measurement on real clips. Next steps for accuracy on real takes: [18](18-transcription-accuracy-research.md); stage-by-stage pipeline, licences and roadmap: [19](19-transcription-pipeline.md). Heavier models (MT3/YourMT3+-class, ~90 % onset F1 on GuitarSet vs Basic Pitch's 79 %) are a possible optional download later; measure on real takes first.

## Risks

- **Accuracy expectations.** Polyphonic and distorted guitar is the weak spot. Tell users it produces a draft.
- **Latency.** WebView audio latency varies by platform. Scoring needs the existing latency offset setting plus a calibration step.
- **DI signal.** Many multi-effects units cannot send dry and processed audio over USB at once ([Q8](14-glossary-and-open-questions.md#open-questions)). Without a dry signal, high-gain pitch detection may be unusable.
- **Licenses.** The app is GPL-3.0-or-later. Demucs is MIT and Basic Pitch is Apache-2.0, both fine. madmom's pretrained models are CC BY-NC-SA, so prefer Beat This! and verify every model's license before bundling or downloading it.
- **Size.** Models are downloaded on demand, never bundled, to keep the installer near its current 5–6 MB.
- **Copyright.** Third-party recordings are the user's responsibility, and no audio is uploaded by default.

## Testing

- Golden fixtures: short WAV clips with hand-made expected Song JSON. Report note F1 and onset error in ms, not just pass/fail.
- Quantizer, fingering and DTW get unit tests in `song-core`, with no model needed.
- Models run behind an interface so tests can use recorded model output.
- Latency calibration is a manual test on the reference PC.
