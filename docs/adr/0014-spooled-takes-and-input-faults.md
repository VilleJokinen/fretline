# ADR-0014 — Takes written while recording, and typed input faults

- **Status:** accepted
- **Date:** 2026-12-22

## Context

Recording has been verified on one interface. Sold as a Pro feature, it will meet many: USB interfaces that get unplugged, drivers that hang or drop buffers, other apps taking exclusive mode, Bluetooth headsets, devices whose id changes between runs. Before this change a take lived only in memory until the end of the run, so a crash, a failed save or a closed window lost it, and every stream error reached the UI as a bare string it could not act on.

## Decision

- **Spool.** `record_begin` takes the take id. The recorder streams mono f32 samples and buffer stamps to `<data>/spool/<id>.f32` / `.stamps` on a writer thread; the UI writes `<id>.json` (song, track, offset, time mapping) every 2 s. The spool is deleted after the take is saved and recovered otherwise (docs/16#never-losing-a-take). New commands: `record_spool_meta`, `record_spools`, `record_spool_read`, `record_spool_discard`.
- **Typed faults.** `recorder:error` carries `{ kind, message, atMs }` with kinds from cpal's `ErrorKind` plus a watchdog (`stalled`, `resumed`). Open errors are `"<kind>: <message>"`. `record_faults` returns the last 12 for Report a problem.
- **Frame counting.** Stamps count only frames handed on, so a dropout is a time jump the UI can fill with silence.

## Alternatives considered

| Option                                                    | Pros                                                                                                           | Cons                                                                                                                               |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Spool raw f32 next to the in-memory copy** (chosen)     | Placement and resampling stay in one place (the UI); recovery reuses them; no extra encoding on the audio path | Raw f32 is 11.5 MB a minute on disk while recording                                                                                |
| Write the final WAV incrementally                         | One file                                                                                                       | The take's start and rate are only known after the run (line fit), so it would be rewritten anyway; a punch-in needs the base take |
| Keep memory only, autosave every N seconds through the UI | No new commands                                                                                                | Copies all samples over IPC repeatedly; still loses the last N seconds                                                             |

## Consequences

- Spools live outside the library, so the library watcher, backups and bundles never see them.
- The browser build has no spool (the backend methods are optional); its takes are still in memory only.
- A crash copy costs disk space only while a take is unsaved.
