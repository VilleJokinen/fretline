# M0 feasibility spike

Throwaway code for the M0 question in [docs/10-roadmap.md](../../docs/10-roadmap.md#m0--feasibility-spike-1-weekend): is Claude-written Song JSON good enough to build on?

## Run it

```powershell
cd spike/m0
npm install
node convert.mjs songs/*.json   # validate + convert to out/*.atex + alphaTab round-trip
node serve.mjs                  # then open http://localhost:5178 to read and listen
```

Node 22 is enough. Bun is not needed for the spike.

## Songs

| File | Brief | Tests |
|---|---|---|
| `01-riff.json` | Drop D gallop riff | 16ths, palm mute, power chords, patterns, `repeat` |
| `02-speed-exercise.json` | A minor pentatonic, 8ths then 16ths | pick direction, practice metadata, two loopable sections |
| `03-backing-track.json` | Am–F–C–G backing, no guitar | keys track, bass lines, drum fill pattern |
| `04-three-section-song.json` | Intro / verse / chorus in E minor | `arrangement` reuse, triplets, let ring, rest beats with `times` |
| `05-seven-eight.json` | Drop C# riff in 7/8 (2+2+3) | odd meter, dotted notes, bass pattern |

## Results so far

**Rhythm and structure: 5/5 valid on the first attempt** (0 errors, 0 warnings, no correction round). Every song converts to alphaTex, parses in alphaTab 1.9.0 with zero diagnostics, and alphaTab's own bar durations match the checker's.

Caveat: these were written by Claude Code with the full format spec in context, which is close to the MCP scenario (`get_format_spec`), but not the "plain Claude chat" the roadmap describes.

**Still open: the listening test.** The M0 exit criterion also needs the songs to "sound like music, not noise". That needs a human ear. Play each song on the listen page and record a verdict below.

| Song | Sounds like music? | Notes |
|---|---|---|
| 01-riff | | |
| 02-speed-exercise | | |
| 03-backing-track | | |
| 04-three-section-song | | |
| 05-seven-eight | | |

## Findings that affect the docs and M1

1. **alphaTex syntax in alphaTab 1.9 differs from the examples in doc 03.**
   - Note effects sit on the note, before the duration: `0.6{pm}.8`. Beat effects come after the duration: `(3.6 3.5).4{ch "F5" tu 3}`. Doc 03's `0.6.8 { pm }` fails with AT205 "Unrecognized property 'pm'".
   - Metadata arguments want parentheses: `\ts (7 8)` (without them, warning AT301).
   - Drums: plain MIDI numbers like `(36 42).8` are rejected (AT218, fretted note on a percussion staff). Declaring names with `\articulation kick 36` and then writing `(kick hhClosed).8` works, so the Song JSON drum names can be used as-is.
   - Confirmed working: `\ro`, `\rc N`, `\section "Name"`, `{d}`, `{tu 3}`, `{ch "X"}`, `{sd}`/`{su}`, `\instrument <GM number>`, `\instrument percussion`, `\staff {tabs}` / `{score}`, `\tuning (E4 …)`, scientific pitch names for keys.
2. **Headless parsing works in plain Node** (`AlphaTexImporter.initFromString` + `readScore`), with structured lexer/parser/semantic diagnostics (code, message, line, column). Stage 8 / `E900` is feasible as designed, and the alphaTab beat `playbackDuration` gives an independent rhythm cross-check.
3. **Spec gap: `chord` + `times`.** A beat with a chord symbol and `"times": 6` would print the symbol six times. The spike converter shows it on the first expanded beat only. Doc 03 should say so.
4. Tunings with sharps display as flats in alphaTab's tuning header (`D#4` shows as `Eb`). Cosmetic, for M2.
