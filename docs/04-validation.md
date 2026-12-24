# 04 — Validation

Validation is the product's immune system. Its main consumer is **Claude**, so every diagnostic must let an LLM fix the problem in one try without seeing a rendered score.

## Pipeline

```mermaid
flowchart LR
    In[Raw JSON] --> S1[1. Parse + schema<br/>Zod]
    S1 -->|ok| S2[2. References<br/>tracks, sections, patterns]
    S2 -->|ok| S3[3. Expand<br/>times, patterns, arrangement]
    S3 --> S4[4. Rhythm<br/>bar ticks, tuplets]
    S3 --> S5[5. Instrument<br/>strings, frets, pitches]
    S3 --> S6[6. Techniques<br/>ties, slides, hammer targets]
    S4 & S5 & S6 --> S7[7. Playability + style<br/>warnings only]
    S7 --> S8[8. Round-trip<br/>alphaTex → alphaTab parse]
    S8 --> Out[Diagnostic list]
```

- Stages 1–2 short-circuit: if the structure is broken, later stages would produce noise. Invalid durations and tuplets (`E012`) also short-circuit, because every later stage does tick math.
- Stages 4–7 run on **every** bar and collect all diagnostics. Partial feedback leads to many slow round-trips. An authored bar that is played several times (repeats, arrangement reuse) is reported once.
- Stage 8 runs alphaTab's own parser (headless, in Bun) on the generated alphaTex, then compares alphaTab's length of every bar with ours (alphaTab rounds 7- and 9-tuplets to whole ticks, so 1 tick per tuplet beat is tolerated). Any error there is a **converter bug** (code `E900`), never the author's fault, and gets logged loudly. It lives in `@fretline/song-core/roundtrip` (`validateFull`) so the core stays free of alphaTab.
- Output is capped at 50 diagnostics, errors first. If there are more, the last one is `I999 "N more diagnostics omitted; fix these first"`.
- `E001` for an unknown field adds a rename hint when the field is a common guess (`duration` → `d`, `string` → `s`, `fret` → `f`, …).

Severity:

| Level   | Prefix | Effect                                                               |
| ------- | ------ | -------------------------------------------------------------------- |
| Error   | `E`    | Song is rejected; nothing is written                                 |
| Warning | `W`    | Song is written; warnings returned so Claude can mention or fix them |
| Info    | `I`    | Notes, e.g. "expanded to 212 bars"                                   |

## Diagnostic shape

```ts
interface Diagnostic {
  code: string; // "E010"
  severity: 'error' | 'warning' | 'info';
  message: string; // one sentence, human + LLM readable
  hint?: string; // concrete fix suggestion
  path: string; // JSON pointer into the *input* document
  location?: {
    // musical location, when applicable
    section?: string; // section id
    bar?: number; // 1-based within the section
    track?: string;
    beat?: number; // 1-based within the bar, before `times` expansion
  };
  expected?: string | number;
  actual?: string | number;
}
```

Paths always point at the **authored** JSON (before expansion), so Claude can patch exactly that spot. Errors found in a pattern point at the pattern, not at every bar using it.

### Example

```json
{
  "code": "E010",
  "severity": "error",
  "message": "Bar 3 of section 'chorus', track 'gtr', lasts 4.5 quarter notes but 4/4 needs exactly 4.",
  "hint": "Remove one eighth note, or change the last beat from d:4 to d:8.",
  "path": "/sections/2/bars/2/tracks/gtr/beats",
  "location": { "section": "chorus", "bar": 3, "track": "gtr" },
  "expected": 3840,
  "actual": 4320
}
```

Messages express durations in **quarter notes** (people and LLMs think in beats). Raw ticks go in `expected`/`actual`.

## Rules

### Errors

| Code   | Rule                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------- |
| `E001` | Invalid JSON or schema violation (Zod issue translated into a path + message)                      |
| `E002` | `format` ≠ `"fretline.song"` or unsupported `version`                                              |
| `E003` | Size limits exceeded: > 2 MB raw, > 2000 expanded bars, > 8 tracks, > 64 sections                  |
| `E004` | Duplicate id (track, section or pattern)                                                           |
| `E005` | Invalid id syntax                                                                                  |
| `E006` | `meta.license` missing or not `"original"` when `meta.author` is `"claude"`                        |
| `E020` | Bar references unknown track id                                                                    |
| `E021` | `arrangement` references unknown section id                                                        |
| `E022` | Unknown pattern id                                                                                 |
| `E023` | Pattern `kind` doesn't match the track `kind`                                                      |
| `E024` | Track entry has both or neither of `beats` / `pattern`                                             |
| `E010` | Bar duration mismatch: sum of beat ticks ≠ bar ticks                                               |
| `E011` | Incomplete tuplet group                                                                            |
| `E012` | Unsupported tuplet ratio or duration value                                                         |
| `E013` | Pattern doesn't fit the time signature of a bar that uses it (path: the bar's `pattern` reference) |
| `E030` | String number out of range for the track's tuning                                                  |
| `E031` | Fret out of range (`< 0` or `> frets`)                                                             |
| `E032` | Two notes on the same string in one beat                                                           |
| `E033` | Invalid pitch name, or pitch outside the instrument range                                          |
| `E034` | Wrong note kind for the track (`drums` on a guitar track, `notes` on keys…)                        |
| `E035` | Unknown drum piece                                                                                 |
| `E036` | `rest: true` together with notes / drums / pitches                                                 |
| `E037` | Empty beat: no notes and not a rest                                                                |
| `E040` | Unknown technique token                                                                            |
| `E041` | Technique invalid for the track kind (e.g. `pm` on keys)                                           |
| `E042` | `tie` with no matching note in the previous beat                                                   |
| `E043` | Bend or whammy values out of range                                                                 |
| `E900` | Internal: generated alphaTex failed to parse (converter bug)                                       |

### Warnings

| Code   | Rule                                                                                                                                                                                                                                                                                                                                         |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `W100` | Tuning not in descending pitch order (string 1 should be highest). Usually means the array is reversed                                                                                                                                                                                                                                       |
| `W101` | Fret stretch > 5 frets within one beat (ignoring open strings)                                                                                                                                                                                                                                                                               |
| `W102` | Position jump > 7 frets between consecutive 16th notes or faster on one track                                                                                                                                                                                                                                                                |
| `W103` | `h` / `sl` / `ss` has no destination note on the same string in the next beat                                                                                                                                                                                                                                                                |
| `W104` | Hammer-on destination is the same fret as the origin. A lower destination is a pull-off, which `h` covers, so it is not reported                                                                                                                                                                                                             |
| `W105` | Tempo outside 40–300 BPM                                                                                                                                                                                                                                                                                                                     |
| `W106` | Track never plays a note                                                                                                                                                                                                                                                                                                                     |
| `W107` | Guitar/bass note below the instrument's open-string range after capo. _Not implemented: frets are written relative to the capo, so this can't happen as specified. Revisit or drop._                                                                                                                                                         |
| `W108` | Drum beat with > 4 simultaneous pieces, or > 2 hand-played pieces (anything but `kick` and `hhPedal`): a drummer has two hands and two feet                                                                                                                                                                                                  |
| `W109` | `meta.practice.startTempo` > `targetTempo`                                                                                                                                                                                                                                                                                                   |
| `W110` | Chord symbol doesn't match the notes under it: a power chord (`E5`) over other notes or not on its root, a missing root (unless the symbol has a 7th or extension, where rootless voicings are normal), or a third of the wrong quality. With a capo, either the sounding chord or the shape name is accepted. Unknown spellings are skipped |
| `W111` | Very dense part: > 16 notes per second at the authored tempo on a `lead`/`rhythm` track                                                                                                                                                                                                                                                      |
| `W112` | Vibrato (`v`, `vw`) or a bend on an open string (fret 0): it can't be done without a whammy bar                                                                                                                                                                                                                                              |
| `W113` | `key` (song or section) isn't a key the harmony tools can read, e.g. `"H minor"` or `"Am/C"`. Write a tonic and a mode: `"Am"`, `"F#"`, `"E dorian"` ([03](03-song-format.md#sections))                                                                                                                                                      |
| `W114` | _Harmonize op only, not the validator._ A harmony note a minor 2nd or 9th from the chord or the melody on a strong beat ([21](21-harmony-writing.md)). Path: the harmony note                                                                                                                                                                |
| `W115` | _Harmonize op only, not the validator._ A harmony note left out because the target track can't play it (out of range after the octave flip). Path: the harmony beat                                                                                                                                                                          |

### Info

| Code   | Meaning                                     |
| ------ | ------------------------------------------- |
| `I001` | Expanded length (bars, duration in seconds) |
| `I002` | Applied migration from version N            |
| `I999` | Diagnostics truncated                       |

## Playability heuristics (W101, W102, W111)

These are deliberately conservative. They exist because LLMs sometimes write tab that is rhythmically valid but physically absurd: 12-fret jumps in 32nds, 7-fret stretches. They are warnings, not errors, because shred players exist.

- Stretch is computed per beat over fretted (non-zero) notes: `max(f) − min(f)`.
- Jump is computed between consecutive beats' average fretted position on the same track, only when the beat duration ≤ a 16th at the bar's tempo.
- Density counts note onsets per second on player tracks.

## Performance target

Validating the example song in [03](03-song-format.md) MUST take < 5 ms. A 2000-bar, 8-track worst case MUST take < 100 ms on the reference PC. Stage 8 (round-trip) is the expensive one. It can be skipped in the app's live preview, but it MUST run in the MCP server before writing.

Measured at the end of M1 (`bun run bench`, Bun 1.4.5, dev laptop): example 0.2 ms; 2000 × 8 worst case ~75–90 ms median (Zod ≈ 30 ms, expansion ≈ 14 ms, checks the rest). That is within the target but without much margin; if it regresses, the first candidates are a cheaper schema pass and skipping beat checks for repeated authored bars earlier. Stage 8 on the worst case is ~250 ms, which is fine for the MCP server.

## Tests

Every rule has at least one failing fixture and one passing fixture in `packages/fixtures/invalid/<code>-*.json` and `packages/fixtures/valid/`. See [11](11-testing.md).
