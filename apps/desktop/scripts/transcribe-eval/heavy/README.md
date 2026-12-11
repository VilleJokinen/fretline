# Heavy transcription models

An offline comparison of the shipped note model (Basic Pitch, with and without the app's Normal
filters) against two heavier ones that could come as an optional download: the Riley/GAPS guitar
CRNNs and YourMT3+. Results and the recommendation are in
[docs/19](../../../../../docs/19-transcription-pipeline.md#heavy-models-measured). Nothing here is
shipped; the weights are downloaded from their authors, not committed.

```sh
cd apps/desktop/scripts/transcribe-eval/heavy
uv venv -p 3.11 ../.cache/heavy/venv            # or python3.11 -m venv
uv pip install -p ../.cache/heavy/venv --extra-index-url https://download.pytorch.org/whl/cpu \
  --index-strategy unsafe-best-match -r requirements.txt
../.cache/heavy/venv/bin/python -I setup.py --guitarset   # ~1.3 GB weights + ~700 MB GuitarSet
cd ../../../../..
bun apps/desktop/scripts/transcribe-eval/heavy/models.ts                  # synth and GuitarSet, all models
bun apps/desktop/scripts/transcribe-eval/heavy/models.ts synth --models bp-normal,crnn-gaps+echo
GS_FILTER='^0[0-5]_' bun apps/desktop/scripts/transcribe-eval/heavy/models.ts guitarset --md  # all 360 excerpts
```

- `models.ts`: renders the synthetic scenes (`../synth.ts`) to WAV, reads GuitarSet's `note_midi`
  annotations, runs every model and scores it with the same onset-only note F1 as `../run.ts`
  (same pitch, onset within 50 ms, one to one). Prints per-scene (synth) or per-style and
  comp/solo (GuitarSet) F1, totals with precision and recall, and time per minute of audio.
  `--md` prints Markdown tables. Writes `.cache/heavy/results.json`.
- `transcribe.py`: loads one heavy model and transcribes a list of WAVs to note JSON, cached per
  file in `.cache/heavy/out/<model>/`. Delete a model's folder to re-run it (for timing, run it
  with nothing else on the machine).
- `bench.py <file.wav>`: time per minute of audio for each model, after a warm-up, one model
  at a time (run with nothing else on the machine).
- `setup.py`: downloads the weights at pinned revisions (Hugging Face) and, with `--guitarset`,
  GuitarSet's annotations and mono mic audio (Zenodo, CC BY 4.0).

Models:

| Name | What |
|---|---|
| `bp-raw` | Basic Pitch (`nmp.onnx`), raw decoding |
| `bp-normal` | Basic Pitch with the app's Normal filters: what Transcribe to tab does today |
| `crnn-fl` | Riley et al. (ICASSP 2024) high-resolution guitar CRNN, MAESTRO pre-training, FrançoisLeduc fine-tune |
| `crnn-gaps` | The same architecture trained on GAPS (Riley et al., ISMIR 2024) |
| `ymt3-moe` | YourMT3+ YPTF.MoE+Multi (noPS), the paper's best and the demo's default |
| `ymt3-plus` | YourMT3+ YMT3+ (T5 encoder) |
| `crnn-fl-app` (`-app-strict`, `-app-loose`, `-app-raw`) | The CRNN's raw outputs through the app's own decoding and `CRNN_PRESETS` (song-core `transcribe/crnn.ts`), as Transcribe to tab runs it; `-app-raw`: decoding only |
| `<model>-onnx` | A CRNN exported to ONNX and run with onnxruntime (same notes as PyTorch) |
| `<model>+echo` | Heavy-model notes through the app's delay-echo filter only (the other filters read Basic Pitch activations) |

Heavy-model notes are limited to MIDI 40–88 like Basic Pitch's, and one note per pitch per 30 ms is
kept (YourMT3 can emit a note on two instruments). All of YourMT3's non-drum notes count, whatever
instrument it names.

Caveats: the synthetic scenes are Karplus–Strong strings, not a guitar; GuitarSet is clean
acoustic guitar. Neither is Ville's playing through the G2X Four. Basic Pitch and YourMT3+ were
trained on part of GuitarSet (their splits aren't reproducible), and `crnn-gaps` may have been
too; only `crnn-fl` is certainly zero-shot on it.
