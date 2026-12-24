# 18 — Making "Transcribe to tab" accurate on real takes (research)

Status: research, 2026-12-10. No code yet. Follows [15](15-audio-input-and-transcription.md#transcribe-a-take-a2-built) (A2 built, PRs 108, 110, 111). The wider stage-by-stage plan is [19](19-transcription-pipeline.md).

**Problem:** on real takes from the Zoom G2X Four (processed patch only, no dry DI), Transcribe to tab is still very bad, though it adds fewer wrong notes since the filters (PR 110) and the tab guide (PR 111).

**Short answer:** the biggest gains are not a better model. They are (1) measuring on real takes, which has never been done, (2) treating a take of a known song as _alignment and verification against the tab_ instead of blind transcription, and (3) recording on a clean patch. A model fine-tuned on amp-rendered guitar is the right fix for distorted takes, but it costs one to two weeks and some GPU time, so it comes after the numbers.

## What we know and what we don't

- Every number in docs/15 comes from synthetic Karplus–Strong takes. Real distorted guitar has compressed attacks, strong upper harmonics and intermodulation, which none of the filters were tuned on.
- "Very bad" can mean three different failures, each with a different fix: wrong or missing **pitches** (model and filters), right pitches at the wrong **rhythm** (onsets, grid, quantizer), or right notes on the wrong **string/fret** (fingering). We don't yet know which one dominates. In the literature the string/fret step is the weakest: TART's end-to-end tab F1 is 54 % even though its note F1 is 81 % ([TART](https://www.alphaxiv.org/abs/2609.11904v1)).
- Distortion costs a lot for a model that wasn't trained on it. A piano-trained transcriber falls from 74.4 to 42.6 onset F1 between low-gain and high-gain amp renders of the same playing ([EGDB-PG, 2504.07406](https://arxiv.org/html/2504.07406v1)). Basic Pitch was trained on mostly clean, acoustic material, so expect the same kind of drop.
- The tab guide (PR 111) matches a found note to a tab note only at the **exact same pitch within ±70 ms**, with no time warping and no global offset search. If the take drifts from the click, the input latency isn't calibrated, or the guitar is a little out of tune or tuned differently from the tab, the guide silently matches nothing and the take falls back to blind transcription. This is a plausible cause of "still very bad" even with the guide on.

## Ranked plan

Gain is relative to today on Ville's real takes. Effort: S ≈ a day, M ≈ 2–5 days, L ≈ 1–2 weeks.

| #   | Step                                                                                | Expected gain                                                                       | Effort               | Risk                                                    |
| --- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------- |
| 1   | Real-take eval set, ground truth from the tab                                       | None by itself; makes every other step measurable and tells which failure dominates | S                    | Low                                                     |
| 2   | Clean patch vs his usual patch, A/B on the eval set                                 | Large if he records distorted today                                                 | Zero code            | None                                                    |
| 3   | Align the tab to the take (global offset + DTW) before guide matching               | Large for tab-known takes                                                           | S–M                  | Low                                                     |
| 4   | Verify-against-tab mode: output the tab with played / missed / wrong / extra marked | Very large for the practice case; it is the A3 scorer run offline                   | M                    | Low; changes what the output is                         |
| 5   | Per-take threshold fitting from the aligned tab                                     | Moderate, for the notes the tab doesn't have                                        | S once 1 and 3 exist | Overfit to one take (acceptable, it is per take)        |
| 6   | Cheap preprocessing experiments: loudness normalization, low-pass before the model  | Small to moderate, unknown                                                          | S                    | Low                                                     |
| 7   | Fine-tune Basic Pitch on amp-rendered guitar plus his own aligned takes             | Moderate to large on distorted takes, small on clean                                | L, plus GPU cost     | Medium: the model is tiny and may not have the capacity |
| 8   | Try a heavier model offline (YourMT3+) to see the ceiling                           | Unknown on distorted guitar                                                         | M                    | High effort to integrate (Python sidecar)               |
| 9   | Better blind fingering: position prior learned from his own tabs                    | Moderate on how the tab looks, none on pitches                                      | S–M                  | Low                                                     |

### 1. Real-take eval set (do this first)

A take is recorded over a song, so its ground truth is already known: the armed track's notes, placed in take time (song time minus take start, minus the calibrated input latency). That gives labeled real data with no hand transcription, as long as he played the part correctly.

- Ville records 6–10 short takes (30–60 s) of library songs he plays reliably: single-note riffs, a lead line, strummed chords, power chords. Each one twice, on a clean patch and on the patch he actually uses.
- Extend `apps/desktop/scripts/transcribe-eval` with a `real` mode that reads `library/<id>/recordings/` and the song JSON, builds the ground truth from the tab, and scores Raw / Loose / Normal / Strict / Normal+tab.
- Report three numbers separately: note F1 (pitch + onset, as now), onset-only F1 (any pitch), and tab F1 (string + fret). That splits "very bad" into pitch, rhythm and fingering errors.
- Bars he flubbed: drop them by hand in a small sidecar JSON per take, or later let step 3's alignment flag them.
- Takes stay on his PC or in a git-ignored folder; they are his recordings, not test fixtures in the repo.

### 2. Clean patch A/B

Zero code, decided by step 1's numbers. If clean takes score far better, the honest product answer for now is the hint already in the panel ("record on a clean patch for transcription"), made more prominent, possibly with a second "transcription take" on a clean patch while practising with the distorted one.

### 3. Align the tab to the take before matching

Replace the fixed ±70 ms window with:

1. A global offset: cross-correlate the take's onset strength (`onsets.ts`) with the tab's note times, search ±300 ms. Fixes uncalibrated latency.
2. Local warping: DTW between Basic Pitch's note activations and a piano roll rendered from the tab (or chroma of both), then refine each tab note to the nearest activation peak. This is standard audio-to-score alignment; the same coarse DTW + onset-refinement recipe was used to label real guitar recordings well enough to train on ([2402.15258](https://arxiv.org/html/2402.15258v1)).
3. Pitch tolerance: estimate the take's tuning offset (median cents of strong notes from the tuner's YIN) and allow ±1 semitone matches when the whole take is shifted (detuned or tuned down).

Pure TypeScript in `song-core`, testable without the model. Also makes the onset snap and grid better, because tab note times become the grid.

### 4. Verify against the tab

When the tab is known, the question "what did I play?" is mostly "which tab notes did I play, which did I miss, what did I add?". For each aligned tab note, check the model's note activation at that pitch in a window around it (and the onset activation): played if above a low threshold, missed if not. Notes found outside the tab need a strong onset and must not be an overtone of a sounding tab note, as today. Output the tab itself with marks (missed, wrong pitch, extra), keeping the tab's strings, frets, rhythm and techniques.

This avoids open-ended transcription entirely for the common case and is the same machinery as A3 play-along scoring (docs/15), so it pays twice. It is a product change: today the design rule is "the tab is never copied". The draft would now start from the tab and show deviations. That is Ville's call; the blind mode stays for songs with no tab.

### 5. Per-take threshold fitting

With an aligned tab, fit the onset threshold, the overtone ratio and the level gate per take to maximize agreement on the tab notes, then use those settings for the notes the tab doesn't have. Cheap once 1 and 3 exist; replaces guessing Strict / Normal / Loose.

### 6. Cheap preprocessing experiments

Run on the eval set; keep only what moves F1.

- Loudness normalization of the take before the model: it helped most in the EGDB-PG study when the model hadn't seen many tones ([2504.07406](https://arxiv.org/html/2504.07406v1)).
- A low-pass (around 4–6 kHz) or gentle high-shelf cut before the model, to reduce distortion harmonics that become overtone ghosts.
- Onset snapping tuned on real takes: distortion compresses attacks, so the spectral-flux onsets in `onsets.ts` may miss notes or fire on noise.

### 7. Fine-tune Basic Pitch for amp tones

The approach with the best published evidence for distorted guitar: re-render clean DI datasets through many amp models and train on that. In the EGDB-PG study, adding amp-rendered GuitarSet raised high-gain onset F1 from 54.6 to 78.9 and also helped on amps not seen in training ([2504.07406](https://arxiv.org/html/2504.07406v1)). Effects-based augmentation for tab transcription is also argued in [Pedroza's CCRMA talk](https://artful-design.stanford.edu/events/leveraging-electric-guitar-tones-and-effects-improve-robustness-in-guitar-tablature-transcrip).

- Data: GuitarSet (hex DI, CC BY 4.0), EGDB DI tracks, [Guitar-TECHS](https://arxiv.org/html/2501.03720v1) (DI + amp, CC BY 4.0, 5 h), rendered through 100+ amp and pedal captures with [Open-Amp](https://arxiv.org/html/2411.14972v1) (GuitarML Proteus captures) or NAM captures. Check EGDB's and each capture pack's license before use.
- Plus his own takes from step 1, labeled by step 3's alignment: few, but exactly his gear and patch. The jazz-guitar domain adaptation work trained on alignment labels the same way ([2402.15258](https://arxiv.org/html/2402.15258v1)).
- Tooling: upstream Basic Pitch has the dataset pipeline with GuitarSet merged ([PR 124](https://www.github.com/spotify/basic-pitch/pull/124)); check whether a training loop is published before starting, else use a PyTorch port ([basic-pitch-torch](https://github.com/gudgud96/basic-pitch-torch)) and export ONNX. The result keeps the app's pipeline (230 KB ONNX, tract) unchanged.
- Cost: training a model this small is hours on one rented GPU (likely tens of dollars, ask before spending), plus a few days of data work.
- Risk: Basic Pitch is deliberately tiny. It may not have the capacity to become distortion-invariant; the EGDB-PG gains were on a much larger transformer. Measure on step 1's set and stop if the gain is small.

### 8. Heavier models: test offline, integrate only with a big win

| Model                                                             | Weights license          | Fit                                                                                                                                                 |
| ----------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| [YourMT3+](https://huggingface.co/mimbres/YourMT3)                | Apache-2.0               | Usable. Large PyTorch model with an autoregressive decoder, so a Python sidecar download, not tract. Run it in the eval harness on his takes first. |
| hFT-Transformer / TIT (EGDB-PG paper)                             | TIT weights not released | Best published distorted-guitar numbers, but nothing to download.                                                                                   |
| [Guitab](https://huggingface.co/danmor/guitab)                    | CC BY-NC-SA 4.0          | Can't ship in a GPL app (non-commercial terms). Trained for acoustic fingerstyle; standard tuning only. Skip.                                       |
| MuScriptor                                                        | CC BY-NC                 | Same license problem. Skip.                                                                                                                         |
| TART, Noise2Fret ([2608.30854](https://arxiv.org/abs/2608.30854)) | No code released         | Skip for now.                                                                                                                                       |

Commercial reference: [Klangio Guitar2Tabs](https://klang.io/blog/solo-electric-guita/) claims distorted electric support and gives a free 20 s preview. Uploading one 20 s distorted take there is a cheap way to see whether a distortion-trained model does much better on his gear. It sends his audio to a third party, so it's his choice; no integration planned.

### 9. Better blind fingering

For songs with no tab, learn the fingering Viterbi's position cost from his own library tabs (where on the neck he tends to play, which strings for which register). Moves notes to plausible strings; does nothing for wrong pitches.

## What likely won't work

- **Undoing distortion** to recover a clean signal: no robust method exists, and the original DI is gone. Don't try.
- **Source separation of the take:** the USB take is the guitar alone. There is nothing to separate.
- **Denoising:** the direct USB signal has little noise; the wrong notes come from harmonics, not hiss.
- **More hand-written filters on synthetic data:** each new filter trades recall for precision on Karplus–Strong strings that don't distort like a real amp. Without real-take numbers it is tuning blind.
- **Key or scale priors:** small help on blind takes; when the tab is known, the tab is a far stronger prior.
- **Swapping in a big general model and hoping:** no released model was trained on high-gain guitar. Measure before integrating.

## Recommended first step

Step 1 plus step 2: Ville records 6–10 short takes of songs he plays well, each on a clean patch and on his usual patch, and either uploads the WAVs with the song names or leaves them in the library. Then the `real` eval mode scores them and says whether pitch, rhythm or fingering is the main failure. Steps 3 and 4 are the likely next build regardless, since most of his takes are of songs with a known tab.
