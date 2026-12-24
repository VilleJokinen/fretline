# ADR-0009 — Tab editor render path: Song JSON ops, alphaTab incremental render, own caret

- **Status:** accepted
- **Date:** 2026-12-07

## Context

The planned tab editor (Edit mode in the player) changes Song JSON on every keystroke and must show the result in alphaTab, which has no editing API. The question for the E0 spike: is re-rendering through alphaTab fast enough per keystroke, or does the editor need its own drawing surface? Two other unknowns: how to map a click to (beat, string), and how to map an alphaTab beat back to the authored Song JSON beat.

alphaTab 1.9.0 offers `renderScore(score, tracks, renderHints)` with `RenderHints { firstChangedMasterBar, reuseViewport }`, documented for live editing (layout only; MIDI is regenerated separately with `loadMidiForScore`). `BoundsLookup` gives beat and note bounds; there is no per-string lookup.

## Measurements

`bench/editor-e0.ts` drives `apps/desktop/spike-editor.html` (spike code in `apps/desktop/spike/`, not part of the app) in headless Chromium. Songs are built from `claude-m0-three-section-song.json` (3 tracks), with N distinct written bars, 1180 px wide. Each row is 20 single-fret edits in the middle bar. Time runs until `postRenderFinished`.

- Incremental path: `toAlphaTex` + `AlphaTexImporter` + `renderScore(…, { firstChangedMasterBar, reuseViewport: true })`.
- Full path: `api.tex()`, which is what the player does today.

Cloud container, 4 vCPU (slower than the reference PC), ms:

| Bars | Layout | Lazy    | Tracks rendered | Incremental p50 (p95 sum) | Full `tex` p50 (p95) |
| ---- | ------ | ------- | --------------- | ------------------------- | -------------------- |
| 10   | Page   | on      | 1               | 8 (34)                    | 6 (14)               |
| 100  | Page   | on      | 1               | 30 (71)                   | 30 (31)              |
| 100  | Page   | **off** | 1               | 66 (106)                  | 79 (99)              |
| 100  | Page   | on      | all 3           | 30 (86)                   | 38 (61)              |
| 100  | Strip  | on      | 1               | 25 (66)                   | 18 (30)              |
| 300  | Page   | on      | 1               | 55 (89)                   | 72 (93)              |
| 300  | Page   | on      | all 3           | 96 (151)                  | 113 (170)            |
| 300  | Strip  | on      | all 3           | 107 (142)                 | 110 (128)            |

The incremental p95 is the sum of the stage p95s, so it overstates the true p95. Convert is at most 5 ms, and parse is 2–21 ms.

Correctness checks:

- After three incremental edits, the score is pixel-identical to a full `tex` render of the same song in Strip view. In Page view, the only difference is the anti-aliasing of the alphaTab watermark.
- Caret hit test: 714 of 714 clicks resolve to the right beat and string. The clicks are at every note centre and ±0.4 string gaps, in both Page and Strip views.
- Source map: 238 of 238 rendered notes map back through `toAlphaTex`'s source map (written bar + alphaTex beat index → authored path) to an authored beat holding that string and fret.

## Decision

1. **No custom editing surface.** The gate (keystroke to repaint ≤ 100 ms p95 on 100 bars) passes with margin, even on a slower machine than the reference PC.
2. **Edit path:** EditOp on Song JSON → `toAlphaTex` → our own `AlphaTexImporter` parse → `renderScore(score, tracks, { firstChangedMasterBar, reuseViewport: true })`.
   - Below about 100 bars it costs the same as `api.tex`.
   - Above that it is 15–25 % faster.
   - It keeps the viewport, so nothing flashes.
   - It hands us the `Score` for hit testing.
   - `api.tex` stays the correct fallback.
3. **Keep lazy loading on** (the alphaTab default, which the player already uses). Turning it off doubles the cost.
4. **Edit mode renders the edited track only by default.** Showing all tracks is an option.
5. **Songs over about 200 written bars:** coalesce keystrokes into one render per 50 ms. The caret overlay and the typed digit update at once, so input never waits on layout.
6. **MIDI** (`loadMidiForScore`) is regenerated debounced (≈300 ms) and before play, never per keystroke.
7. **Caret:** a DOM overlay positioned from `BoundsLookup`.
   - The tab bar's `realBounds` run exactly from the top string line to the bottom one (13 px gap at scale 1).
   - So string row = `round((y − bar.y) / (bar.h / (strings − 1)))`, with row 0 = Song JSON string 1.
   - No calibration is needed. Note bounds (`core.includeNoteBounds`) are only needed for note-precise clicks.
8. **Mapping back to Song JSON goes through indices, never object identity:** `beat.voice.bar.masterBar.index` + `beat.index` → `sourceMap.beats[trackId][bar][beat]`. Beat objects are recreated on every render.

## Alternatives considered

| Option                                        | Pros                                                                  | Cons                                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Own parse + `renderScore` with hints (chosen) | Fastest on long songs, no viewport clear, Score available for mapping | Relies on RenderHints (new in 1.8.3); `api.tex` is the fallback                         |
| `api.tex` per edit                            | Already used by the player, simplest                                  | Clears the viewport; slower above ~100 bars                                             |
| Mutate alphaTab's Score in place              | Skips convert + parse (≤ 26 ms)                                       | alphaTab warns direct changes can break rendering; two models to sync                   |
| Custom SVG tab surface                        | Full control                                                          | Months of work; editor would look different from the player. Not needed per the numbers |

## Consequences

- The editor has a measurable budget, so `bench/editor-e0.ts` becomes the edit-latency bench. Re-run it on the reference PC before E2 ships and after every alphaTab upgrade.
- An alphaTab upgrade must recheck two things: that RenderHints still produce identical output, and that tab `BarBounds` still span string line to string line.
- The 2000-bar maximum is not covered: a 300-bar, 3-track song is already about 100 ms here. Long songs rely on coalescing and on rendering the edited track only.
