# 26 — Backing tracks

Status: **B0–B7 done** (decode, import and storage, playback, the Backing view, alignment, export, bundles, browser build). Next: stretch / slowed practice (needs a time-stretcher). Mock: the project's backing-track mock (2026-12-18).

Import your own audio (a song, a stem, a loop), line it up with the tab, and play it with the tab, your takes and the click.

## Decisions (Ville, 2026-12-18)

- v1 is **offset only, at 100 % speed**. Time-stretch and tempo mapping come later.
- The tab is **never rewritten** from audio.
- **Several clips per song.** A third top-level view, _Backing tracks_, next to Player and Editor.
- Backing audio **is included** in `.fretline` bundles, together with takes.
- Limits: **15 min and 200 MB per file**. Formats: MP3, WAV, FLAC, OGG (Vorbis), M4A (AAC).

## Model

```
library/<song id>/backing/          (shared/<id>/backing/ for a shared song)
├─ clips.json         # the clip list (below), written atomically
├─ 01JG…mp3           # the imported file, copied untouched, named by clip id
└─ 01JG….peaks        # waveform peaks cache
```

Import (B1, `src-tauri/src/backing.rs`): the file is copied in 1 MB chunks into the backing folder under a temp name (from a path for the file picker, or in 4 MB pieces from the webview for a dropped file), then decoded once to check it and write the peaks (min/max of the mono mix per 256 frames, i8). Only then does it get its clip id. Errors come back as JSON with a code: `unsupported` (extension, container or codec), `too-large` (bytes, checked before copying), `too-long` (from the header when it has one, else while decoding), `damaged` (where decoding stopped; the staged file stays so _Keep the first m:ss_ can finish it with `keepPartial`). Temp files left by a crash are swept at start-up. The library watcher ignores the folder, and the folder moves to the trash and back with the song.

Clip (`src/backing/clips.ts`): `{ id, name, file, peaks, codec, sampleRate, channels, frames, durationMs, bytes, addedAt, offsetMs, trimInMs, trimOutMs, gainDb, fadeMs, repeat, mute, solo, volume, pan }`. It lives next to the song like `recordings/`, not in Song JSON, so the song file and its revisions are untouched.

## Milestones

| Step                | Scope                                                                                                                               | Exit                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| B0 spike            | Decode route, memory, alphaTab sync points                                                                                          | This section                               |
| B1 import + storage | Rust: copy in chunks, validate type/size/duration, decode, write peaks; `clips.json`; error states; trash with the song             | cargo + bun tests per format and per error |
| B2 playback         | Clips on the player's AudioContext with the takes' anchor estimator; mute/solo/volume/pan/gain/fade/trim/repeat; silent below 100 % | On the beat over 5 min, loop wrap and seek |
| B3 view             | Top-level _Backing tracks_ view as in the mock                                                                                      | e2e at 1024×640                            |
| B4 alignment        | Drag + snap, nudge, Mark beat, Tap along, Auto-detect first beat, grid error, undo                                                  | ±10 ms on test clips                       |
| B5 export           | `Backing.wav` stem and part of `Mix.wav`                                                                                            | Lines up in a DAW                          |
| B6 bundles          | Clips in `.fretline`; bundle import streamed through Rust first                                                                     | A 2 GB bundle imports                      |
| B7 web              | File picker/drop, IndexedDB, `decodeAudioData`                                                                                      | Parity minus what the browser can't decode |

## B0 spike: results

Measured on Linux (the cloud dev box), release build, a 15:00 stereo 44.1 kHz test file in each format. **Not yet measured on Windows** (Ville's PC); numbers there should be similar since neither path uses OS codecs, but confirm the M4A row in WebView2.

| Format       | File   | Rust (symphonia 0.5, streaming) | Chromium `decodeAudioData`    |
| ------------ | ------ | ------------------------------- | ----------------------------- |
| WAV 16-bit   | 159 MB | 0.9 s, 3 MB peak RSS            | yes                           |
| FLAC         | 71 MB  | 1.2 s, 4 MB                     | yes                           |
| MP3 192k     | 22 MB  | 1.8 s, 4 MB                     | 1.9 s                         |
| OGG Vorbis   | 15 MB  | 1.2 s, 4 MB                     | yes                           |
| M4A AAC 192k | 22 MB  | 1.0 s, 4 MB                     | 1.7 s (Chrome build with AAC) |

Accuracy against the WAV original, found by cross-correlation: FLAC bit-exact; Vorbis 34 dB SNR, MP3 26 dB (lossy codecs, as expected); AAC 39 dB.

**Start of audio (matters for alignment).** With symphonia's gapless mode on, MP3 (LAME header) and Vorbis start at sample 0, like the browser. AAC in MP4 does not: symphonia 0.5 parses the MP4 edit list but doesn't apply it, so the decoder's 1024 priming frames (23 ms) stay at the front, while Chromium trims them. The Rust side reads the `elst` media time itself and drops that many frames, so a clip's offset means the same thing on the desktop and in the browser (and in a bundle moved between them).

**Memory.** Decoding streams packet by packet (≈4 MB), so Rust never holds a whole file. Playback needs an `AudioBuffer`, which Web Audio keeps as 32-bit float: 21 MB per minute of stereo 44.1 kHz, 318 MB for a 15 min clip. `decodeAudioData` also needs the whole encoded file in the webview first (up to 200 MB more, briefly).

### Verdict

- **Desktop decodes in Rust with symphonia** (MPL-2.0, already allowed by docs/25). Same result on every OS, M4A doesn't depend on the webview's codecs, the encoded file never crosses IPC, and import can validate (type, duration, damaged files) and draw peaks before anything reaches the webview. The webview pulls decoded audio in chunks of about 1 M frames (8 MB of planar float) from a decoder session in Rust and fills an `AudioBuffer` at the file's own rate; Web Audio resamples it on playback.
- **The web build decodes with `decodeAudioData`** (B7, `src/backing/webBacking.ts`). Files are stored whole as Blobs in IndexedDB (`fretline-backing`, keyed `<song id>/<file>`) with `clips.json` and the peaks (computed in the page, same format). Clips are decoded at 48 kHz on import and on playback, so `frames` always matches. Differences from the desktop: the encoded file is held whole while it decodes, which codecs work depends on the browser (Firefox and Safari differ on M4A/FLAC; an unreadable file gets the "can't be imported" card), a damaged file can't be partly kept, and the browser may evict site data (the app asks for persistent storage on first import). As with recorded takes, removing a song doesn't delete its backing files from IndexedDB yet.
- **Memory rule:** only clips that can be heard are decoded. A muted clip, or one silenced by another clip's solo, drops its buffer; unmuting decodes it again (1–2 s for a long file, shown as "Loading…" on the lane). Two full-length clips stay under 700 MB. Mono or 16-bit buffers would halve that but Web Audio has no 16-bit buffers, so it isn't worth it now.
- **alphaTab sync points (for v2), from the 1.9 API, not run:** alphaTab's backing-track mode (`PlayerMode.EnabledBackingTrack`) replaces the synth with one `HTMLAudioElement` and drives the cursor from that file's time through per-bar sync points. That doesn't fit Fretline: it plays one file only, silences the synth (and so the SpessaSynth engine and our mixer), and can't mix takes. Its `FlatSyncPoint` list (bar, occurrence, position, ms) is still a good shape for v2's tempo map, which would drive our own time-stretcher instead.
