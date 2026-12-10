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
  squeaks, fret buzz, sympathetic open strings, long decay tails, vibrato, drive, and pauses full
  of muted-string thumps. Nine scenes; deterministic.
- `activations.py`: Basic Pitch (the app's bundled `nmp.onnx`) with onnxruntime, framed exactly as
  `src-tauri/src/transcribe.rs`. Results are cached in `.cache/` (git-ignored).
- `run.ts`: runs `findNotes` (the app's code path from activations to notes) and scores it: a found
  note matches a played one with the same pitch and an onset within 50 ms, one to one (mir_eval's
  onset-only note F1). `normal+tab` uses the played notes as the tab guide; `normal+off` a tab the
  take strays from (a fifth of the notes on other pitches, a tenth missing, a tenth extra). `harm.FP` counts wrong notes an octave or a 12th from a played note.

Synthetic strings are not a real guitar: use the numbers to compare settings, then check on real
takes.
