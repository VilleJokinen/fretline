# Transcription eval

Measures how many wrong notes "Transcribe to tab" adds (precision) and how many played notes it
misses (recall) on synthetic guitar takes, so the filters in
`packages/song-core/src/transcribe/clean.ts` can be tuned with numbers.

```sh
pip install onnxruntime numpy   # once, to run the model outside the app
bun apps/desktop/scripts/transcribe-eval/run.ts                 # baseline, loose, normal, strict, normal+tab, normal+off
bun apps/desktop/scripts/transcribe-eval/run.ts normal          # one variant
ABLATE=1 bun apps/desktop/scripts/transcribe-eval/run.ts        # plus Normal with one setting changed at a time
```

- `synth.ts`: Karplus–Strong plucked strings with a noise floor, 50 Hz hum, pick clicks, finger
  squeaks, fret buzz, sympathetic open strings, long decay tails, vibrato, bends, drive, a delay pedal, and pauses full
  of muted-string thumps. Twelve scenes; deterministic.
- `activations.py`: Basic Pitch (the app's bundled `nmp.onnx`) with onnxruntime, framed exactly as
  `src-tauri/src/transcribe.rs`. Results are cached in `.cache/` (git-ignored).
- `run.ts`: runs `findNotes` (the app's code path from activations to notes) and scores it: a found
  note matches a played one with the same pitch and an onset within 50 ms, one to one (mir_eval's
  onset-only note F1). `normal+tab` uses the played notes as the tab guide; `normal+off` a tab the
  take strays from (a fifth of the notes on other pitches, a tenth missing, a tenth extra). `harm.FP` counts wrong notes an octave or a 12th from a played note. `tab-down2` plays against a tab a whole step above the take (tuned down), as is and with the tuning check. The last table scores bends (found, wrong, missed, exact size and release) and vibrato on notes that match a played one.

Synthetic strings are not a real guitar: use the numbers to compare settings, then check on real
takes.

## Fingering

```sh
bun apps/desktop/scripts/transcribe-eval/fingering.ts        # per passage, then totals
bun apps/desktop/scripts/transcribe-eval/fingering.ts -v     # plus every group fingered unlike the tab
W='{"move":2}' bun apps/desktop/scripts/transcribe-eval/fingering.ts   # try other weights (WEIGHTS in fingering.ts)
```

Tabs with known strings and frets (the valid fixtures, the eval songs and ten hand-written
passages in the script) are reduced to pitches, fingered by `assignFingering`, and scored: share
of notes on the tab's string and fret, chords spanning more than 5 frets, hand jumps of more than
4 frets within 300 ms, and repeats of a 4-group pattern fingered unlike its first occurrence.
Most of these tabs are Claude-written, and many passages can be played equally well in two
places (open position or the 5th fret), so the accuracy is for comparing versions, not a claim.
