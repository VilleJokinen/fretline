# ADR-0015 — FLAC for shared takes, with our own small encoder

- **Status:** accepted
- **Date:** 2026-12-21

## Context

Takes of shared songs go to Cloudflare R2 through the sync server ([22](../22-shared-projects.md#takes)). They were uploaded as the WAV the app records (mono, 48 kHz, 24-bit, about 8.6 MB a minute), and take storage is the main per-band hosting cost. FLAC is lossless and was always the plan; it waited because the browser build had no encoder.

Both builds need to encode (upload) and decode (download), and a take recorded in one build must play in the other. Takes uploaded as WAV by older versions must keep playing. Takes stay WAV on the device: playback, export, bundles and the recordings folder are unchanged.

The desktop app already exported FLAC with `flacenc` 0.5.1. Measuring it on a 4-minute take showed a bug: it caps the Rice parameter at 14 (it never uses FLAC's 5-bit Rice parameters), so loud, noise-like 24-bit frames are coded with huge unary quotients. The 34.6 MB test take came out as a **9.4 GB** stream, and symphonia could not read flacenc's streams whose length isn't a multiple of the block size (flacenc counts the short last block in STREAMINFO's minimum block size).

## Decision

- **Shared takes travel as FLAC and are stored as WAV.** Upload encodes the stored WAV; download decodes to WAV before writing it. Readers tell FLAC from WAV by the first four bytes (`fLaC` / `RIFF`), so WAV takes from older versions are stored as they come.
- **Desktop: our own encoder in Rust, symphonia to decode** (`src-tauri/src/flac.rs`, commands `recording_read_flac` and `recording_write_flac`, so the audio crosses the IPC bridge once, compressed). The encoder is about 250 lines: fixed blocks of 4096 samples, each channel on its own with the best of FLAC's fixed predictors (orders 0–4, picked by summed |residual| as libFLAC does), and partitioned Rice codes with 4- or 5-bit parameters, plus constant and verbatim subframes. That is roughly `flac -1`. Symphonia (MPL-2.0) already ships for backing tracks. FLAC export uses the same encoder now, and `flacenc` is gone.
- **Browser: the same encoder, and a full decoder, in TypeScript** (`src/recording/flac.ts`). The decoder reads any FLAC up to 8 channels (LPC, stereo decorrelation, wasted bits, escape codes) and checks every frame's CRC-16. The encoder makes the same decisions as the Rust one, so both write the same bytes for the same samples; a test checks this against a shared fixture.
- **No server change.** The server stores the request body as it comes and checks only its length (over 44 bytes, at most 90 MB). See "Server" below.

Licence and size: both encoders and the TS decoder are our own code under the project's GPL-3.0-or-later. Rust: no new crate, one fewer (`flacenc`). Browser: no dependency; `flac.ts` is 10.3 KB minified, 4.4 KB gzipped.

### Measured

A 4-minute mono 48 kHz 24-bit take (plucked-string notes with a −90 dBFS noise floor, synthetic: real recordings will differ), on the development PC:

|                                       | Size                 | Encode | Decode |
| ------------------------------------- | -------------------- | ------ | ------ |
| WAV                                   | 34.6 MB              |        |        |
| FLAC, desktop (Rust, release profile) | 22.2 MB (64 %)       | 0.37 s | 0.20 s |
| FLAC, browser build (TS, run in Bun)  | 22.2 MB (same bytes) | 0.68 s | 0.46 s |
| `flacenc` 0.5.1, default settings     | 9.4 GB               |        |        |

The 24-bit noise floor sets the ratio: a recording's lowest bits are noise that no lossless coder can shrink. LPC (`flac -5` and up) would save a few more percent; not worth a bigger encoder.

### Server

The sync server (`apps/sync`, not changed here) works as it is. Optional follow-ups for it:

- `GET …/takes/:song/:take` answers `Content-Type: audio/wav` for every take. Answering `audio/flac` when the body starts with `fLaC` (or storing the upload's `Content-Type` with the R2 object) would be accurate; the app doesn't read the header.
- The R2 key ends in `.wav` (`blobKey`). Harmless; changing it would orphan existing takes.
- The 90 MB per-take limit and its message ("about 10 minutes", "over 90 MB") were sized for WAV; as FLAC that is roughly 15 minutes or more. The limit can stay; the wording could.

## Alternatives considered

| Option                                              | Pros                          | Cons                                                                                                         |
| --------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Keep `flacenc` on desktop (Apache-2.0)              | Already a dependency, LPC     | The Rice-parameter bug above makes loud 24-bit takes enormous; STREAMINFO quirk breaks symphonia             |
| libFLAC through `libflac-sys` (BSD-3-Clause)        | Reference encoder, best ratio | C build in CI (CMake), bigger binary, and the browser still needs a second codec                             |
| libflac.js / a WASM build of libFLAC in the browser | Reference encoder             | Several hundred KB of WASM to load for the web build                                                         |
| `decodeAudioData` in the browser for download       | Built in                      | Resamples to the audio context's rate and returns floats: not the stored samples. No encoder in the platform |
| `claxon` (Apache-2.0) to decode on desktop          | Small, used in tests already  | Symphonia already ships and decodes FLAC                                                                     |
| Opus or another lossy codec                         | Far smaller                   | Takes are recordings people mix and export; lossy upload means the bandmate's copy differs from the original |

## Consequences

- Shared takes use about two thirds of the storage and upload time of WAV, or less for quieter recordings. Room quotas (10 GB) last correspondingly longer.
- Bandmates on a version from before this change can't play FLAC takes ("not a WAV file"); they still store the bytes, and once updated the app converts such a file to WAV when it loads it.
- The two encoders must stay in step: the byte-equality test fails if one changes without the other. The TS decoder is tested against LPC and stereo streams from flacenc kept as fixtures.
- FLAC export no longer depends on `flacenc` and can't produce oversized files.
