# 19 — Audio-to-tab pipeline: stage by stage (plan)

Status: plan, 2026-12-11. Adapted from an external technical report Ville commissioned (a survey of commercial tools and papers up to late 2026). It does not replace [15](15-audio-input-and-transcription.md) (what is built) or [18](18-transcription-accuracy-research.md) (ranked plan for real takes); it adds the stage-by-stage design, the licensing picture and a longer roadmap. Transcribe to tab sits behind **Settings > Experimental** (PR 120).

**Short answer:** the report's staged pipeline matches what Fretline already has (notes, then fingering, then a grid), and its cheapest ideas ship in the app as it is: a better string/fret search, echo suppression, bends and vibrato from the pitch contour, a tuning check, and confidence plus alternatives in the editor. Its heavy models (BS-RoFormer separation, a guitar CRNN, YourMT3+) can come as an **optional download** for the desktop app, like the sound pack, preferably exported to ONNX and run with GPU acceleration rather than as a Python/CUDA install. Two things limit that: several of the best weights can't be redistributed by Fretline (non-commercial training data or no licence), and the very best models are unreleased. For the user's own takes the gain is in the note model, and that needs amp-augmented fine-tuning, which needs data (Ville's takes or a DI corpus).

**Measured since (2026-12-11, [below](#heavy-models-measured)):** Riley et al.'s guitar CRNN (`guitar-fl`) beats the shipped Basic Pitch path by 14 points of note F1 on real clean guitar (GuitarSet, 93.1 vs. 79.2) and on the same audio through heavy drive (74.4 vs. 60.8), exports to ONNX with identical notes, runs under the app's tract, and its weights are MIT-labelled on the author's Hugging Face. It is the one worth an optional ~99 MB download. YourMT3+ is no better and can't be exported as is.

**Removed (2026-12-21, [below](#removed-2026-12-21)):** `guitar-fl` shipped as an optional download from 0.8.0 to 0.13.0 and has been taken out again, because its training data only allows non-commercial use and Fretline is to be sold (docs/25). Basic Pitch is the only note model. The measurements below stay for the record.

## How to read the evidence

The report labels its claims, and this doc keeps the labels:

- **[measured]**: a published number. Papers use incompatible metrics (onset-only note F1, note F1 with offsets, frame-level tab F1, tab accuracy given correct notes, zero-shot vs. cross-validation), so two numbers are only comparable when this doc says so.
- **[vendor]**: a number from a company that sells the product.
- **[inference]**: reasoning from the evidence, not measured.
- **[design]**: an engineering proposal with no published source.

All Fretline numbers so far are from **synthetic** Karplus–Strong takes (`apps/desktop/scripts/transcribe-eval`) and are labelled as such.

## What the field knows

- **Commercial tools don't publish how they work.** Songsterr's AI tabs have no paper, patent or blog post. Klangio is the only vendor with public internals, through its founder's papers: separate the guitar, detect notes, track beats, quantize, then assign string and fret with a small T5 told the tuning and capo by the user ([Fretting-Transformer](https://arxiv.org/html/2506.14223v1)). Songsterr and Klangio both ask the user for tuning and capo up front. **Lesson: asking is fine.** Fretline already knows both, because a take is recorded over a song with a tuning.
- **The ceiling is low.** The only paper that measures every stage (TART, [2609.11904](https://arxiv.org/pdf/2609.11904)) reaches about 54 % end-to-end tab F1 on isolated guitar, with ~18 points lost to note-detection errors before fingering starts. **[measured]** Nobody has published tab accuracy on full band mixes.
- **Shared failure modes** reported by users of every tool: too many open strings, the same riff fingered differently each time, delay echoes written as notes, missed bends and palm mutes, missed down-tunings, rhythm shifted by whole beats, and poor results on dense mixes.
- **Distortion is the dominant failure mode** for note detection. TabCNN falls from 0.748 to 0.447 tab F1 on amped guitar and recovers to 0.585 with effects-augmented training ([DAFx24](https://arxiv.org/pdf/2405.14679)); GOAT's amp-trained model scores 0.800 on amped audio vs. 0.714 for its DI-trained one ([GOAT](https://arxiv.org/html/2509.22655v1)). **[measured]** This agrees with docs/18 (EGDB-PG: 54.6 → 78.9).
- **Errors compound.** A missed or extra note also breaks the fingering of its neighbours, so a note error costs more downstream than a fingering error. **[inference]**

## Fretline's constraints, and where the report doesn't fit

The report was written for "quality only, cost and speed secondary" on Ville's RTX 4070. Fretline is a different shape:

| Report assumes | Fretline is | Consequence |
|---|---|---|
| A local Python/PyTorch CUDA process beside the app | A Tauri app with a bundled 230 KB Basic Pitch model run by tract in Rust, and a **web build** (onnxruntime-web) with no native process at all | Heavy models are fine as an **optional desktop download** (like the sound pack). Prefer ONNX export run by onnxruntime with DirectML/CUDA (hundreds of MB) over a bundled Python + PyTorch + CUDA runtime (2–3 GB, NVIDIA only). The bundled model stays the default and the only one on the web build. Measure each model offline in the eval harness before building its download. |
| Input is often a third-party full mix | Input is **the user's own take**, recorded over a song in the library, through the interface's processed patch | Separation, beat tracking and tuning *detection* are mostly unneeded for own takes: the song gives the grid, the tuning and the capo. They matter only for transcribing other people's recordings (gated on [Q11](14-glossary-and-open-questions.md#open-questions), phase B below). |
| Clean DI is available, or can be recorded | The reference interface (Zoom G2X Four) sends **only the processed patch** over USB, no dry DI (Q8, answered) | Recording a DI corpus needs a separate DI box or an all-bypass patch. Users are told to record on a clean patch. |
| Personal, non-commercial use can use research-only data | The repo is **public, GPL-3.0-or-later**, with released installers | Research-only or NC weights and datasets can't ship and shouldn't be committed. They can be used on Ville's own machine for experiments, and nothing trained on them ships. |
| A tab of the song is unknown | Usually the take is of a song **whose tab is known** (the armed track) | The tab is a far stronger prior than any model. docs/18 steps 3–4 (align the tab, verify against it) stay the biggest win for that case. |

## What can ship (licences)

Verify each before relying on it; several readings come from a third-party audit ([TabVision LICENSES.md](https://github.com/pgil256/tab_vision/blob/main/LICENSES.md)), not the primary source.

| Asset | Licence / access | In a released Fretline? |
|---|---|---|
| Basic Pitch (model in the app today) | Apache-2.0 | ✅ shipped |
| tract, onnxruntime(-web) | MIT / Apache-2.0 | ✅ shipped |
| alphaTab | MPL-2.0 | ✅ shipped |
| Beat This! (beat tracker) | MIT code and weights; some training audio copyrighted | ✅ low risk, if ever needed (phase B) |
| python-audio-separator | MIT (runner only) | Tool only; the checkpoints are the question |
| BS-RoFormer / community separation checkpoints | Unstated | ❌ until a licence is stated |
| Demucs `htdemucs_6s` | Code MIT, weights unclear | ⚠️ download-on-demand at most, after checking |
| GuitarSet | CC BY 4.0 | ✅ for training and eval (with attribution) |
| Guitar-TECHS, EGSet12 | CC BY 4.0 | ✅ |
| DAFx24 effects-augmented TabCNN weights | CC BY | ✅ but TabCNN is outdated as a note model |
| Riley high-res CRNN weights (`guitar-fl`) | **MIT** on the author's [Hugging Face model card](https://huggingface.co/xavriley/midi-transcription-models) (checked 2026-12-11); code MIT (Kong's `piano_transcription_inference`). Pre-trained on MAESTRO (CC BY-NC-SA), fine-tuned on FrançoisLeduc (commercially bought scores aligned to recordings) | ⚠️ the licence allows it; the training data is the same kind of question Basic Pitch already carries (it was trained on MAESTRO too). Exports to ONNX 1:1 (measured) |
| GAPS dataset | Data CC BY-NC-SA, audio on YouTube | ❌ for training |
| GAPS checkpoint (`guitar-gaps`) | **MIT** on the same model card; trained on GAPS | ⚠️ as above, with NC-SA training data |
| YourMT3+ code and checkpoints | Apache-2.0 on the [HF Space](https://huggingface.co/spaces/mimbres/YourMT3) card, but the GitHub repo's LICENSE is **GPL-3.0** (both fine for a GPL app); trained on MAESTRO, Slakh, GuitarSet, MusicNet, ENST, URMP and more | ⚠️ licence fine, provenance mixed; no ONNX export as is (measured) |
| DadaGP, SynthTab, GOAT data, IDMT-SMT-Guitar, EGDB | Research-only, NC, or no licence | ❌ (local experiments only; IDMT is evaluation-only) |
| GOAT re-amping code | Public | ✅ code; NAM captures and cab IRs each need their own licence check for ML training |
| MuScriptor, Guitab | CC BY-NC(-SA) | ❌ (already ruled out in docs/18) |
| Harmonica, TART, AudioFret, Fretting-Transformer, MIDI-to-Tab, Wachter quantizer | Unreleased | — reimplement or wait |

"Research purposes only" never permits redistributing weights in a released app, even a free one. For weights Fretline can't redistribute, the download can fetch them from the author's own host onto the user's machine for personal use, the way UVR and similar tools do; that is a grey zone and needs a per-model decision, shown to the user with the model's licence.

## The pipeline, stage by stage

Mapped onto Fretline. **Own take** is today's path; **phase B** is third-party recordings.

| # | Stage | Fretline today | Next (buildable now) | Later / needs data |
|---|---|---|---|---|
| 0 | Context: tuning, capo, part | From the armed track (Song JSON `tuning`, `capo`) | Tuning check: warn when the take sounds shifted from the tab (Drop C# vs. standard, a half step down, a capo) | — |
| 1 | Separation | Not needed (the take is the guitar alone) | — | Phase B: separation, then pan split for double-tracked guitars |
| 2 | Beats | The song's own grid (the take is recorded over it) | — | Phase B: Beat This! (MIT) on the full mix |
| 3 | Reference pitch | — | Cent offset of the take (median of strong notes) for the tuning check | — |
| 4 | Notes | Basic Pitch + `clean.ts` filters + tab guide (docs/15) | Echo/delay suppression | Fine-tune Basic Pitch on amp-rendered clean data (docs/18 step 7); ensemble with a second model as an offline check |
| 5 | Per-string audio evidence | — | — | Small string head; transfers badly across guitars **[measured]**, so only as a weighted cost, never the deciding vote |
| 6 | Techniques | None | Bends, vibrato, slides from Basic Pitch's pitch contour output | Palm mute, hammer-on/pull-off, harmonics need a trained classifier and labelled data |
| 7 | String/fret | Viterbi over fingerings with stretch, position and movement costs (`fingering.ts`) | Hard span limit, open-string cost, repeated-riff consistency, N-best alternatives per note | Learned fretter (T5-class) needs a tab corpus Fretline can use; DP stays as the repair step |
| 8 | Rhythm | Song grid; per-beat 16ths or 8th triplets (`draft.ts`) | Viterbi over beats that keeps a triplet feel going | Learned quantizer only if this disappoints |
| 9 | Output | Song JSON draft, validated | Per-note confidence and alternatives kept next to the draft | GP7 export via alphaTab if wanted |
| 10 | Correction | Tab editor + Claude over MCP | Low-confidence notes marked in the editor; pick an alternative position | Opt-in, local edit log as training and tuning data |

### Context and tuning (stage 0, 3)

The report's advice is "ask the user, then verify". Fretline already asks: the armed track carries the tuning and capo. What's missing is the verify step **[design]**:

1. Cent offset: median deviation, in cents, of strong found notes from the nearest semitone. Near ±50 cents means the guitar or the take is a quarter tone off.
2. Semitone shift: correlate the take's pitch histogram (or, with a tab, the found notes against the tab notes) at shifts of −5…+2 semitones. A clear best shift that isn't 0 means the guitar is tuned differently from the tab (Drop C# guitar on a standard-tuning tab: −1 on every string except the lowest, which is −3).
3. Show it as a suggestion ("This take sounds a semitone below the tab. Transcribe for C# standard?"), never a silent override.

A capo and fretted notes sound the same, and E♭ standard sounds the same as "standard, song in E♭". Only fingering cost separates them, so these stay suggestions.

### Notes (stage 4)

Basic Pitch stays the shipped model. It is clearly behind the best guitar models (on GuitarSet the GAPS checkpoint reports 91.2 onset F1 and Riley et al. 87.3 zero-shot, against roughly 79 for Basic Pitch in docs/15's sources; on distorted guitar Basic Pitch scores 0.55 on GOAT vs. Harmonica's 0.75 **[vendor]**) **[measured]**, but none of the better ones can ship: GAPS's weights are trained on NC data, Riley's are PyTorch with unclear provenance, and Harmonica and TART are unreleased. (Since measured: Riley's and the GAPS weights are MIT-labelled on Hugging Face and export to ONNX; see [Heavy models, measured](#heavy-models-measured).) The distorted-guitar fix is the one docs/18 already ranks: amp-augmented fine-tuning, which keeps the 230 KB ONNX model and the tract path.

Additions from the report:

- **Echo/delay suppression [design]:** a later note on the same pitch, at a near-constant gap after an earlier one, quieter, and without its own clear attack, is an echo and is dropped. Users report delay echoes written as notes in every tool. Cheap, and testable with a synthetic delay.
- **Ensembling [design]:** a second model (YourMT3+, Apache-2.0 on HF, GPL-3.0 on GitHub) run offline in the eval harness, to flag notes only one model finds. Not shippable as is (large PyTorch), so it's an experiment, not a stage.
- **DI corpus [design]:** if Ville records with a DI box, playing known tabs over a click gives exact labels; re-amping through many NAM captures (GOAT's code) gives the augmented set. This is docs/18 step 7's data, made with his own gear. It needs a DI box, since the G2X Four can't send dry audio.

### Techniques (stage 6)

Split the report's way:

- **Continuous, from the pitch contour [design]:** Basic Pitch already outputs a contour at a third of a semitone per bin; the app currently ignores it. Bend: the pitch rises at least ~0.75 semitone above the start and holds or returns; quantize to ¼, ½, full, 1½ and release (Song JSON bend presets). Vibrato: periodic modulation at ~4–8 Hz with a minimum depth. Slide: a continuous glide between two notes with no new attack, which also separates slides from hammer-ons and pull-offs.
- **Discrete (palm mute, hammer-on/pull-off, harmonics, dead notes):** need a trained per-note classifier. TART reports macro F1 95.9 on its own pooled set, but its v1 managed 76 % on IDMT with under 100 examples for some classes **[measured, optimistic]**. Fretline has no usable labelled data, so this waits. A hammer-on or pull-off can only be on the same string, so it must be decided after or together with fingering.

### String and fret (stage 7)

Published tab accuracy given correct notes **[measured]**: Guitar Pro 8's built-in 56–77 %, A* 63–79 %, MIDI-to-Tab 73.6 % (with 12-fret chord stretches), Fretting-Transformer 72–82 %, a note-event T5 77 → 85 % with pitch-constrained decoding (an upper bound by its authors' own account). None has released weights, and all the learned ones are trained on DadaGP (research-only), so **a tuned DP is the shippable answer**. The report's v1 DP design matches `fingering.ts`, plus:

- **Hard span limit:** a fretted span over 5 frets is impossible, over 4 costs extra. Today a wide span is only expensive.
- **Open strings:** a tunable cost, probably slightly positive. "Too many open strings" is the most common complaint about every tool.
- **Repeated-riff consistency:** find repeated (pitch, rhythm) passages, solve each pattern once with costs summed over its occurrences, use that fingering everywhere. "Same riff fingered three ways" is the second most common complaint.
- **Chord-shape prior:** power chords, barre and open shapes cost less.
- **Alternatives:** keep the N best positions per note with their cost gaps, so the editor can offer them.
- **Any tuning, any string count:** condition on open-string pitches (Fretline already does), so Drop C# and 7-strings need nothing special. Fretting-Transformer's tuning tokens only cover four standard-ish tunings, another reason not to chase it.

Tuning the weights: against tabs with known fingering (GuitarSet's string labels, the eval songs, Fretline's library songs) by removing the strings and frets, re-assigning from pitches, and scoring tab accuracy, span violations, position jumps per bar and riff consistency.

**An LLM as the fretter: no** (report and this doc agree). A DP finds the exact optimum of its cost in milliseconds and can't make a 6-fret stretch or finger a riff three ways; an LLM can, it loses the audio evidence, and on famous songs it may "correct" toward a remembered version. Claude's place is the correction layer it already has: editing the draft over MCP, and later tools like "make bars 9–16 match bars 1–8" or "move the solo to 12th position" that call the DP with constraints. An LLM phrase-hint layer is an experiment to run only if the DP plateaus.

### Rhythm (stage 8)

For own takes the grid is the song's, which removes the report's hardest rhythm problems (tempo, downbeats, odd bars). What's left is choosing subdivisions: today each beat picks 16ths or 8th triplets independently. The report's beat-grid Viterbi adds a cost for switching subdivision family between beats, so a triplet or swing feel holds, and allows 32nds for fast runs. Measurable on synthetic takes with known rhythm.

### Output and correction (stages 9, 10)

Song JSON stays the single source of truth; the validator guarantees the draft loads. The report's "confidence per field and alternative positions" don't belong in Song JSON. They can live in a sidecar next to the draft (per note: pitch confidence, string alternatives with costs), read by the editor to colour uncertain notes and offer "other positions" on a note, and dropped once the user edits the note. An edit log (prediction vs. correction) is the only training data that grows with use and that Fretline would fully own; it must be opt-in and local, since it records the user's audio regions.

## Phase B: other people's recordings

The report's scope includes full-mix transcription (separation, pan split, Beat This!, tuning detection). In Fretline that is phase A4 in docs/15, gated on Q11 (own recordings only, or also third-party songs, local and opt-in?). It stays a separate, later phase until Ville answers. If he says yes, the report's order holds: separation quality matters more than any later stage (BS-RoFormer ~9.0 dB vs. Demucs ~5.2 dB guitar SDR on the MVSEP leaderboard **[measured, vendor-run benchmark]**), choose checkpoints on "bleedless" over "fullness" because false notes are worse than missed ones **[inference]**, transcribe one side of a double-tracked pair rather than the sum, and measure on note F1, not SDR. The blocker is licensing: no high-quality separation checkpoint has a stated licence that allows shipping.

## Evaluation plan

| Stage | Metric | Data available now | Needs Ville |
|---|---|---|---|
| Notes | Onset-only note F1 (mir_eval style, 50 ms) | Synthetic takes (`transcribe-eval`), incl. drive and delay | 8 eval songs, clean + usual patch (16 takes) |
| String/fret, from correct notes | Tab accuracy, span violations, position jumps per bar, riff consistency | Eval songs and library songs with strings/frets removed; GuitarSet (CC BY) if downloaded | His corrected tabs |
| String/fret, end-to-end | Tab F1 (pitch, onset and string/fret) | Synthetic | Real takes |
| Techniques | Per-class F1 | Synthetic bends/vibrato/slides | Real takes with techniques |
| Rhythm | Onset F1 after quantization, note-value accuracy | Synthetic | Real takes |
| Product | Edits per bar | — | His use, with the opt-in edit log |

Rules carried over from the report: never tune on the evaluation songs you report; report each stage separately so "very bad" can be split into pitch, rhythm and fingering errors (docs/18 step 1).

## Roadmap

**Now (synthetic-verifiable, small PRs):**

1. String/fret DP: hard span limit, open-string cost, riff consistency, N-best alternatives; a fingering eval from known tabs.
2. Echo/delay suppression, with a delay scene in the synthetic eval.
3. Tuning check on takes (cent offset, semitone shift against the tab), shown as a suggestion.
4. Bends, vibrato and slides from the pitch contour.
5. Beat-grid Viterbi for subdivisions.
6. Confidence and alternatives sidecar, surfaced in the editor.

**Waiting on Ville's real takes (docs/18 steps 1–5):** real-take eval mode, clean vs. usual patch A/B, tab alignment (global offset + DTW), verify-against-tab mode, per-take thresholds. Every filter and weight above gets re-tuned on these.

**Later, with data:** amp-augmented fine-tune of Basic Pitch (needs a DI corpus or CC BY data plus licensed captures), palm-mute classifier, opt-in edit log, MCP tools that re-solve fingering with constraints.

**Phase B, if Q11 is yes:** separation, pan split, Beat This!, full-mix tuning detection.

**Watch for releases:** Harmonica, TART/AudioFret, Fretting-Transformer, the note-event T5 (2607.26440, code promised), the Wachter quantizer, Noise2Fret's licence. Each is a drop-in for one stage only if its licence allows shipping and it exports to ONNX at a size Fretline can carry.

## Heavy models, measured

2026-12-11, `apps/desktop/scripts/transcribe-eval/heavy` (reproducible: weights downloaded at pinned revisions, not committed). Same score as the synthetic eval: onset-only note F1, exact pitch, onset within 50 ms, one to one. **None of this is Ville's playing**: the synthetic scenes are Karplus–Strong strings, GuitarSet is clean acoustic guitar (player 05, 60 excerpts, 8 715 notes, 26 min), and the drive and delay sets are GuitarSet run through a crude tanh drive (20× gain, 4 kHz low-pass) or a 350 ms delay. **[measured, ours]**

| Note F1 | Basic Pitch raw | **Basic Pitch + Normal (shipped)** | CRNN `guitar-fl` | CRNN `guitar-gaps` | YourMT3+ MoE | YMT3+ |
|---|---:|---:|---:|---:|---:|---:|
| Synthetic, 11 scenes (386 notes) | 58.0 | **86.6** | 87.2 | 87.5 | 67.8 | 65.1 |
| … with the app's echo filter on heavy notes | | | 94.8 | 95.8 | 72.5 | |
| GuitarSet, clean (8 715 notes) | 75.5 | **79.2** | 93.1 | 90.4 | 93.7 ¹ | 92.7 ¹ |
| GuitarSet comp / solo | 72.9 / 83.9 | 74.8 / 90.7 | 92.9 / 94.0 | 89.5 / 93.3 | 93.5 / 94.2 ¹ | 92.4 / 93.6 ¹ |
| GuitarSet + heavy drive (60 excerpts) | 57.0 | **60.8** | 74.4 | 67.3 | 74.4 ¹ | — |
| GuitarSet + drive, comp / solo | 49.0 / 76.8 | 48.6 / 87.0 | 69.3 / 89.5 | 60.2 / 86.5 | 69.3 / 92.2 ¹ | — |
| GuitarSet solos + delay (30 excerpts) | 48.7 | **71.1** | 48.8 | 52.1 | 46.2 | — |
| … with the app's echo filter on heavy notes | | | 64.8 | 68.6 | 62.2 | |

¹ YourMT3+ (and Basic Pitch) trained on GuitarSet; YourMT3's split is unseeded, so player 05 was likely in its training data. `guitar-fl` never saw GuitarSet, so its 93.1 is zero-shot (the paper reports 87.3 on all players with its own metric settings). `guitar-gaps`'s training data for this checkpoint isn't stated; its 90.4 is below the paper's 91.2 supervised figure, so it is probably the GAPS-only (zero-shot) model.

Per scene (synthetic), `guitar-gaps` scores 100/100/98.9 on the clean, noisy and fast melodies, 92.2 on strummed chords (Basic Pitch 74.4), 92.1 on crunch, 82.8 on gaps with noise; on the delay scenes it writes the echoes as notes (50.0, 58.5) until the echo filter removes them (100, 98.0). On GuitarSet the CRNNs' gain is mostly recall: Basic Pitch + Normal finds 72.7 % of the notes at 87.0 % precision, `guitar-fl` 94.6 % at 91.7 %. Chords (comp) gain the most: 74.8 → 92.9 clean, 48.6 → 69.3 driven.

What the numbers say:

- **The note model is the bottleneck, and a better one exists and is usable.** `guitar-fl` gains 14 points on clean and driven real guitar with no tuning of Fretline's filters to it. That is more than any filter change has bought.
- **YourMT3+ isn't worth it.** On GuitarSet it ties `guitar-fl` while having trained on it; on synthetic strings it falls apart (67.8); it's 47 M parameters behind a 560 MB checkpoint, autoregressive, and doesn't export (below).
- **Delay is a filter problem, not a model problem.** Heavy models transcribe echoes because they are real notes in the audio. The app's echo filter (tuned on Basic Pitch) recovers most of it (68.6 vs. 71.1); the rest of Basic Pitch's lead comes from filters that read its activations. A heavy-model path needs its own echo and level tuning, and the tab guide.
- **Distortion still costs everyone ~20 points**, mostly on chords. A better model narrows the gap, it doesn't close it; amp-augmented fine-tuning (docs/18 step 7) stays relevant, now on top of `guitar-fl` instead of Basic Pitch.

| | Basic Pitch (shipped) | CRNN (`guitar-fl` / `guitar-gaps`) | YourMT3+ MoE | YMT3+ |
|---|---|---|---|---|
| Weights | 230 KB ONNX | 99 MB `.pth` → **99 MB ONNX** (24.7 M params, fp32) | 47 M params, 560 MB checkpoint | 540 MB checkpoint |
| ONNX export | shipped | **works**: opset 17, outputs match PyTorch to 1e-6, identical notes on the eval | **fails**: STFT needs moving out, then the MoE's top-k routing breaks in onnxruntime; the decoder is an autoregressive loop that would move to Rust | not tried (T5, more exportable) |
| tract 0.21 (the app's runtime) | shipped | **runs**, same outputs as onnxruntime | — | — |
| CPU s per minute of audio (4-core 2.3 GHz cloud Xeon, measured alone) | 0.7 (onnxruntime) | PyTorch 15.9, onnxruntime 8.3, tract ~52 (single-threaded) | 44.5 | 6.7 |
| GPU | — | not measured here (no GPU); onnxruntime with DirectML/CUDA would apply | — | — |
| Licence (weights / code) | Apache-2.0 | MIT / MIT; NC training data (MAESTRO; GAPS for `guitar-gaps`) | Apache-2.0 (HF) or GPL-3.0 (GitHub); mixed training data | same |

### Recommendation

Ship **`guitar-fl`** (Riley et al., ICASSP 2024) as an optional desktop download, Basic Pitch staying the default and the web build's model. `guitar-gaps` is the fallback (better on the synthetic echo scenes, 3–7 points worse on real guitar). Nothing else measured is worth a download.

Cost:

- **Download:** ~99 MB ONNX (≈88 MB compressed), or about half as fp16 (not yet measured for accuracy). Int8 dynamic quantization only touches the GRU and dense layers here (the conv weights pass through a computed reshape), so it doesn't shrink it.
- **Runtime, cheapest:** tract, already in the app: no new dependency, ~50 s per minute of audio on one core of this machine (a desktop core is faster; a 3-minute take is a couple of minutes, in the background). Segments are 10 s and independent, so running them on a few threads cuts that proportionally.
- **Runtime, fast:** the `ort` crate with onnxruntime (CPU ~8 s per minute on 4 cores; DirectML or CUDA on Ville's RTX 4070 should be well under that, unmeasured) at the price of a ~15–25 MB native library per platform.
- **Pipeline work:** the CRNN's decoding (onset/offset regression → notes, ~150 lines of Python in `piano_transcription_inference`) ported to TypeScript or Rust; 16 kHz input; the echo, level and guide steps re-tuned for its notes on the eval.
- **Licence step:** the weights are MIT, so a converted ONNX can be hosted with the sound pack's release flow with the MIT notice; the download dialog should name the model and say it was trained on non-commercial data, the same caveat Basic Pitch carries silently. Fetching the `.pth` from the author's Hugging Face and converting needs PyTorch on the user's machine, so hosting the ONNX is the practical route. Ville's call.

The real-take eval still decides how much of this holds for Ville's playing: his 8 songs, clean and on his usual patch, added as a set to `heavy/models.ts` once they're shared. GuitarSet + tanh is not a G2X Four.

### Built (2026-12-11, since removed)

Ville chose to build it. Everything in this section was removed again on 2026-12-21; see [Removed](#removed-2026-12-21). **Settings > General > Experimental**, with Transcribe to tab on, offers the note model: Basic Pitch (built in) or the guitar model, downloaded on request.

- **Hosting:** the manual **Guitar model** workflow (`.github/workflows/transcribe-model.yml`) fetches `guitar-fl.pth` from the author's Hugging Face at a pinned revision, converts it with `apps/desktop/scripts/guitar-model/export.py` (pinned versions make the ONNX byte-identical), checks its SHA-256 against `crnn.rs`, and publishes it with a NOTICE (licence, training data) to the `transcribe-model-guitar-fl-b7bec65` pre-release, like the sound pack.
- **Download:** `src-tauri/src/crnn.rs` stores it in `<data dir>/models/` (98.7 MB), resumes an interrupted download from its `.part` file with an HTTP range request, and keeps it only if the SHA-256 matches.
- **Runtime:** tract, as for Basic Pitch: no new native library. The 10 s segments run on all cores (`std::thread::scope`); 32 s of audio took 18.5 s on 4 busy cloud cores, so expect 10–30 s per minute of audio on a desktop. Outputs match onnxruntime to 1e-5. The `ort` crate (onnxruntime, DirectML/CUDA) would be faster but adds a 15–25 MB native library per platform; not worth it for a background step that runs once per take.
- **Decoding:** `song-core/transcribe/crnn.ts`, a port of the reference's regression post-processing; it gives the same notes as the Python reference on every eval file. Notes skip Basic Pitch's onset snapping (the CRNN regresses starts to under 10 ms) and get their own presets (`CRNN_PRESETS`): no level, overtone or retrigger filters (each cost F1), and an echo filter that accepts a 1 dB drop but asks a delay to explain a fifth of the take's notes. The tab guide works as with Basic Pitch.
- **Measured with the app's own path** (`heavy/models.ts`, `crnn-fl-app`): synthetic 95.1 (Basic Pitch + Normal 86.9), GuitarSet 93.1 (79.1), GuitarSet + drive 74.4 (60.6), GuitarSet solos + delay 71.3 (70.9). Strict trades recall for precision as with Basic Pitch (delay 74.3, drive 74.9, GuitarSet 93.6).
- **Web build:** not offered (98 MB in a browser, and no native threads).

### Removed (2026-12-21)

`guitar-fl` was pre-trained on MAESTRO (CC BY-NC-SA 4.0) and fine-tuned on François Leduc's commercially sold transcriptions, and the app's own Settings text said that data only allows non-commercial use. Rather than ask the authors for permission, Ville chose to leave it out (docs/25). Removed with it: the Settings option, the download and runtime (`crnn.rs`), the decoding and presets (`song-core/transcribe/crnn.ts`), the export script and the **Guitar model** workflow, the `crnn-fl` entries of `heavy/` and its entry in the third-party notices. tract stays for Basic Pitch.

On its next start the desktop app deletes a downloaded model (and a partial download) from `<data dir>/models/`, and the folder if that leaves it empty. A saved `recording.transcribeModel` setting is ignored, so transcription runs on Basic Pitch without an error. The `transcribe-model-guitar-fl-b7bec65` pre-release on GitHub still hosts the ONNX file until it is deleted by hand.

A better note model is still the biggest gain on the table. A replacement must have weights and training data that allow commercial use; `guitar-gaps` (GAPS) needs the same check before it could be considered.

## Realistic ceiling

Clean, single, well-recorded parts should become strong drafts that need a few edits. **[inference]** Two distorted guitars in the same register, fast palm-muted chugs, unannounced tunings, heavy delay or modulation, artificial harmonics and whammy dives will need editing in Fretline as in every commercial tool.

## Sources

Papers: [Fretting-Transformer](https://arxiv.org/html/2506.14223v1), [beat-based quantization](https://arxiv.org/abs/2508.19262), [MIDI-to-Tab](https://arxiv.org/html/2408.05024v1), [note-event T5](https://arxiv.org/pdf/2607.26440), [TART v2](https://arxiv.org/pdf/2609.11904), [TART v1](https://arxiv.org/html/2510.02597v1), [Riley et al.](https://arxiv.org/html/2402.15258v1), [GAPS](https://arxiv.org/html/2408.08653v2), [Harmonica](https://arxiv.org/pdf/2609.04640), [Noise2Fret](https://arxiv.org/html/2608.30854v1), [SynthTab](https://arxiv.org/html/2309.09085v4), [DAFx24](https://arxiv.org/pdf/2405.14679), [GOAT](https://arxiv.org/html/2509.22655v1), [FretNet](https://arxiv.org/abs/2212.03023v2), [Guitar-TECHS](https://arxiv.org/html/2501.03720v1), [Beat This!](https://arxiv.org/html/2407.21658v1).
Tools and data: [Basic Pitch](https://github.com/spotify/basic-pitch), [YourMT3+](https://huggingface.co/collections/mimbres/multi-instrument-automatic-music-transcription), [python-audio-separator](https://github.com/nomadkaraoke/python-audio-separator), [MVSEP guitar leaderboard](https://mvsep.com/quality_checker/leaderboard/guitar), [Guitar-TECHS on Zenodo](https://zenodo.org/records/14963133).
Commercial: [Songsterr help](https://www.songsterr.com/help), [Klangio research](https://klang.io/research/), [MusicRadar Klangio review](https://www.musicradar.com/music-tech/klang-io-promises-to-turn-audio-into-notated-transcriptions-lead-sheets-and-guitar-tabs-but-does-it-actually-work-klang-io-transcription-studio-review).
