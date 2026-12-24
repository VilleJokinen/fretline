# 03 — Song format: Fretline Song JSON v1

The canonical format for every song Fretline authors or receives over MCP. Files are named `song.json` and live in `library/<songId>/` ([09](09-storage.md)).

Design goals, in priority order:

1. **Easy for an LLM to write correctly.** Explicit fields, no positional magic, no implicit carry-over of durations between beats.
2. **Compact enough for long songs.** Sections, arrangement reuse, repeats and patterns keep a 3-minute song within a single tool call.
3. **Lossless conversion to alphaTex** for everything in the spec.
4. **Validatable**: every rule in [04](04-validation.md) can be checked without rendering.

## Top-level structure

```jsonc
{
  "format": "fretline.song",       // MUST be exactly this
  "version": 1,                    // format version, integer
  "meta": { ... },                 // title, author, tags, practice info
  "tempo": 140,                    // initial BPM (quarter note), 20–400
  "timeSignature": [4, 4],         // initial time signature
  "key": "C#m",                    // OPTIONAL: shown in the app, and the song-wide key for harmony tools
  "tracks": [ ... ],               // 1–8 tracks
  "patterns": { ... },             // OPTIONAL reusable bar content
  "sections": [ ... ],             // 1–64 sections
  "arrangement": ["intro", "verse", "chorus", "verse", "chorus", "outro"]  // OPTIONAL
}
```

If `arrangement` is omitted, sections play once each in array order.

## `meta`

| Field                     | Type                                            | Req     | Notes                                                                                                                                 |
| ------------------------- | ----------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                      | ULID string                                     | no      | Assigned by the server on create; ignored on input if it conflicts                                                                    |
| `title`                   | string ≤ 120                                    | **yes** |                                                                                                                                       |
| `artist`                  | string ≤ 120                                    | no      | For originals, the user or "Claude"                                                                                                   |
| `author`                  | `"claude" \| "user" \| "import"`                | no      | Default `"user"` when absent                                                                                                          |
| `description`             | string ≤ 2000                                   | no      | What this is and how to practice it                                                                                                   |
| `tags`                    | string[] ≤ 16                                   | no      | Lowercase, kebab-case: `palm-mute`, `alternate-picking`, `drop-c-sharp`                                                               |
| `difficulty`              | 1–5                                             | no      | 1 = beginner, 5 = advanced                                                                                                            |
| `practice`                | object                                          | no      | See below                                                                                                                             |
| `license`                 | `"original" \| "user-owned" \| "public-domain"` | no      | Claude-authored songs MUST use `"original"`                                                                                           |
| `createdAt` / `updatedAt` | ISO 8601                                        | no      | Set by the server                                                                                                                     |
| `revision`                | integer ≥ 1                                     | no      | Set by the server: 1 on create, +1 per write. Ignored on input                                                                        |
| `updatedBy`               | `"claude"` \| `"user"`                          | no      | Who wrote this revision. Set by the writer (MCP server: `claude`; app: `user`)                                                        |
| `editedBy`                | array of `"claude"` \| `"user"`                 | no      | Others who changed the song after its `author`, e.g. `["user"]` on a Claude song edited in the app (shown as "edited" in the library) |

`meta.practice`:

```jsonc
{
  "focus": ["speed", "palm-mute"], // free tags, used by stats + Claude
  "startTempo": 100, // speed trainer start
  "targetTempo": 160, // speed trainer goal
  "stepPercent": 5, // OPTIONAL, default 5
  "notes": "Keep the picking hand loose; accent the chord stabs.",
}
```

## `tracks[]`

| Field        | Type                                      | Req                  | Notes                                                                                                                                            |
| ------------ | ----------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`         | `[a-z][a-z0-9-]{0,23}`                    | **yes**              | Referenced from bars                                                                                                                             |
| `name`       | string ≤ 40                               | **yes**              | Displayed                                                                                                                                        |
| `kind`       | `"guitar" \| "bass" \| "drums" \| "keys"` | **yes**              | Controls which note syntax is valid                                                                                                              |
| `instrument` | enum                                      | no                   | Sound preset; default per kind (table below). Any preset may be used on any non-drum track. The app's Tracks panel writes the user's choice here |
| `tuning`     | pitch[]                                   | guitar/bass: **yes** | Ordered **string 1 (highest) → lowest**, same as tab and alphaTex                                                                                |
| `tuningName` | string                                    | no                   | e.g. `"Drop C#"`, display only                                                                                                                   |
| `capo`       | 0–12                                      | no                   | Default 0                                                                                                                                        |
| `frets`      | 12–30                                     | no                   | Max fret for validation, default 24                                                                                                              |
| `role`       | `"lead" \| "rhythm" \| "backing"`         | no                   | `lead`/`rhythm` = parts the user plays; UI offers "mute my part"                                                                                 |
| `volume`     | 0–1                                       | no                   | Default 0.8                                                                                                                                      |
| `pan`        | −1…1                                      | no                   | Default 0                                                                                                                                        |

**Pitches** are scientific pitch notation: letter, optional `#` or `b`, octave. `C#2`, `Eb4`, `A1`. Middle C = `C4` = MIDI 60.

**Instrument presets** (mapped to General MIDI programs by `to-alphatex.ts`):

| `instrument`        | GM program                 | Default for |
| ------------------- | -------------------------- | ----------- |
| `clean_guitar`      | 27 Electric Guitar (clean) |             |
| `overdrive_guitar`  | 29 Overdriven Guitar       |             |
| `distortion_guitar` | 30 Distortion Guitar       | `guitar`    |
| `muted_guitar`      | 28 Electric Guitar (muted) |             |
| `acoustic_guitar`   | 25 Acoustic Guitar (steel) |             |
| `nylon_guitar`      | 24 Acoustic Guitar (nylon) |             |
| `jazz_guitar`       | 26 Electric Guitar (jazz)  |             |
| `finger_bass`       | 33 Electric Bass (finger)  |             |
| `pick_bass`         | 34 Electric Bass (pick)    | `bass`      |
| `acoustic_bass`     | 32 Acoustic Bass           |             |
| `fretless_bass`     | 35 Fretless Bass           |             |
| `slap_bass`         | 36 Slap Bass 1             |             |
| `synth_bass`        | 38 Synth Bass 1            |             |
| `piano`             | 0 Acoustic Grand Piano     | `keys`      |
| `electric_piano`    | 4 Electric Piano 1         |             |
| `organ`             | 16 Drawbar Organ           |             |
| `synth_lead`        | 81 Lead 2 (sawtooth)       |             |
| `pad`               | 89 Pad 2 (warm)            |             |
| `strings`           | 48 String Ensemble 1       |             |
| `drums`             | percussion channel         | `drums`     |

**Tuning presets** (in `tuning.ts`; Claude can use the name in `tuningName`, but `tuning` must always be explicit):

| Name                  | 6-string, string 1 → 6    |
| --------------------- | ------------------------- |
| Standard E            | `E4 B3 G3 D3 A2 E2`       |
| Eb Standard           | `Eb4 Bb3 Gb3 Db3 Ab2 Eb2` |
| Drop D                | `E4 B3 G3 D3 A2 D2`       |
| Drop C#               | `D#4 A#3 F#3 C#3 G#2 C#2` |
| Drop C                | `D4 A3 F3 C3 G2 C2`       |
| D Standard            | `D4 A3 F3 C3 G2 D2`       |
| B Standard (7-string) | `E4 B3 G3 D3 A2 E2 B1`    |

| Name     | 4-string bass, string 1 → 4 |
| -------- | --------------------------- |
| Standard | `G2 D2 A1 E1`               |
| Drop C#  | `F#2 C#2 G#1 C#1`           |
| Drop D   | `G2 D2 A1 D1`               |

## `sections[]`

```jsonc
{
  "id": "verse",                 // [a-z][a-z0-9-]{0,31}, unique
  "name": "Verse",               // shown as a section marker
  "repeat": 2,                   // OPTIONAL, 1–16, default 1; rendered with repeat signs
  "key": "E",                    // OPTIONAL: this section's key, when it differs from the song's
  "bars": [ Bar, Bar, ... ]      // 1–64 bars
}
```

`key` (on the song and on a section) is a tonic and a mode, at most 24 characters: `"Am"`, `"F#"`, `"Bb major"`, `"C# minor"`, `"E dorian"`, `"A harmonic minor"` (modes: major, minor, harmonic minor, dorian, phrygian, lydian, mixolydian, locrian). Harmony tools ([21](21-harmony-writing.md)) use a section's `key`, else the song's, else infer the key from the notes; anything else in the field is ignored with `W113`. Set a section `key` only for a key change; the app writes one when the user corrects an inferred key and says to save it. Chords are not stored separately: they are the beat `chord` labels.

`arrangement` entries reference section ids and may repeat them. Total expanded length MUST be ≤ 2000 bars.

## Bar

```jsonc
{
  "id": "k3v9x0q2m8",            // OPTIONAL stable bar id, made by the app; don't write or change it
  "tempo": 150,                  // OPTIONAL tempo change at start of bar
  "timeSignature": [7, 8],       // OPTIONAL time signature change
  "marker": "Solo starts",       // OPTIONAL text marker
  "tracks": {
    "gtr":   { "beats": [ Beat, ... ] },
    "bass":  { "pattern": "bass-verse" },      // reference into top-level patterns
    "drums": { "pattern": "rock-8ths" }
  }
}
```

- Every track MUST appear in every bar, **or** be omitted to mean "a full-bar rest". Omission is the recommended way to leave an instrument silent.
- A track entry has **exactly one** of `beats` or `pattern`.
- `id` is set by the app on songs that are shared live ([22](22-shared-projects.md), [ADR-0011](adr/0011-live-editing-and-bar-ids.md)): 1–32 letters, digits, `_` or `-`, unique in the song. Authors leave it out; when rewriting a song that has bar ids, keep each bar's `id` on that bar and give a new or copied bar none.
- `tempo` and `timeSignature` persist until changed again. Inside a section `repeat`, they apply on every pass.
- A bar's time signature is fixed by its written position, as in the rendered score: the latest `timeSignature` at or before it, reading sections in arrangement order with repeats written once. So the first bar of a repeated section keeps its own meter on every pass, even if the section's last bar changed it. If a section can follow different meters, set `timeSignature` on its first bar.

## Patterns

```jsonc
"patterns": {
  "rock-8ths": { "kind": "drums", "beats": [ ... ] },
  "bass-verse": { "kind": "bass", "beats": [ ... ] }
}
```

A pattern is exactly one bar of beats for a given `kind`. It must fit the time signature of every bar that uses it (checked by the validator). Pattern ids follow the section id rules.

## Beat

The beat is the unit of rhythm: a moment in time with one duration, holding zero (rest) or more notes.

```jsonc
{
  "d": 8,                     // REQUIRED. 1,2,4,8,16,32,64 (whole … 64th)
  "dots": 1,                  // OPTIONAL 0–2
  "tuplet": [3, 2],           // OPTIONAL: 3 in the time of 2 (triplet)
  "rest": true,               // a rest; MUST NOT have notes/drums/pitches
  "notes": [ Note, ... ],     // guitar / bass
  "drums": ["kick", "hhClosed"],   // drums
  "pitches": ["C#3", "G#3", "C#4"],// keys
  "chord": "C#5",             // OPTIONAL chord symbol shown above the staff
  "pick": "down",             // OPTIONAL "down" | "up"
  "tremolo": 16,              // OPTIONAL tremolo picking: 8 | 16 | 32
  "whammy": { ... },          // OPTIONAL, see below
  "dynamic": "f",             // OPTIONAL ppp…fff
  "text": "let ring",         // OPTIONAL annotation
  "times": 4                  // OPTIONAL 1–64: repeat this beat N times (shorthand)
}
```

**Explicit durations.** Every beat carries its own `d`. Unlike alphaTex, nothing carries over from the previous beat. This is deliberate, because implicit durations are the most common source of LLM rhythm errors.

**`times`** expands to N identical beats (a `chord` symbol is shown on the first one only). `{ "d": 16, "notes": [{"s":6,"f":0,"tech":["pm"]}], "times": 8 }` is half a bar of palm-muted 16ths.

**Tuplets.** A beat with `"tuplet": [3, 2]` lasts 2/3 of its nominal duration. Tuplet groups MUST be complete: three `d:8` triplet beats in a row (or `times: 3`) take one quarter. Supported ratios: `[3,2] [5,4] [6,4] [7,4] [9,8]`.

### Duration math (ticks)

960 ticks per quarter note.

```
base(d)   = 3840 / d                        // whole = 3840
dotted    = base × (1 + ½ + ¼ …) per dot    // 1 dot ×1.5, 2 dots ×1.75
tuplet    = dotted × den / num               // [3,2] → ×2/3
bar ticks = num × 3840 / den                 // 4/4 → 3840, 7/8 → 3360
```

The sum of a track's beat ticks in a bar MUST equal the bar's ticks exactly.

## Note (guitar / bass)

```jsonc
{
  "s": 6,                 // string number, 1 = highest-pitched string
  "f": 3,                 // fret 0…frets, or "x" for a dead note
  "tech": ["pm", "v"],    // OPTIONAL technique tokens
  "bend": { ... },        // OPTIONAL
  "tie": true             // OPTIONAL: continues the same string/fret from the previous beat
}
```

Rules: no two notes in one beat on the same string; a `tie` note MUST match a sounding note on the same string and fret in the previous beat of that track. The previous beat may be in the previous bar; a bar where the track is omitted breaks the tie.

### Technique tokens

| Token                           | Meaning                                                                | alphaTex (alphaTab 1.9.0) |
| ------------------------------- | ---------------------------------------------------------------------- | ------------------------- |
| `pm`                            | palm mute                                                              | `pm`                      |
| `lr`                            | let ring                                                               | `lr`                      |
| `h`                             | hammer-on / pull-off **from this note to the next** on the same string | `h`                       |
| `sl`                            | legato slide to next note                                              | `sl`                      |
| `ss`                            | shift slide to next note                                               | `ss`                      |
| `slideInBelow` / `slideInAbove` | slide into note                                                        | `sib` / `sia`             |
| `slideOutDown` / `slideOutUp`   | slide out of note                                                      | `sod` / `sou`             |
| `v` / `vw`                      | vibrato / wide vibrato                                                 | `v` / `vw`                |
| `g`                             | ghost note                                                             | `g`                       |
| `ac` / `hac`                    | accent / heavy accent                                                  | `ac` / `hac`              |
| `st`                            | staccato                                                               | `st`                      |
| `nh`                            | natural harmonic                                                       | `nh`                      |
| `ah`                            | artificial harmonic                                                    | `ah`                      |
| `ph`                            | pinch harmonic                                                         | `ph`                      |
| `th`                            | tapped harmonic                                                        | `th`                      |
| `tap`                           | left/right-hand tap                                                    | `tt`                      |

`h` and `sl`/`ss` are written on the **origin** note. The next note on the same string is the destination. The validator warns if the destination doesn't exist.

### Bends

```jsonc
"bend": { "type": "full" }                 // presets: "quarter" | "half" | "full" | "1.5" | "2"
"bend": { "type": "bendRelease", "amount": "full" }
"bend": { "type": "prebend", "amount": "half" }
"bend": { "type": "custom", "points": [[0, 0], [30, 4], [60, 4]] }
```

`points` are `[offset 0–60, value in quarter-tones]` (4 = whole step), matching alphaTab's bend model (verified in 1.9.0). Custom values range 0–12. Every point plays: alphaTab 1.9.0 would merge a 3- or 4-point custom bend or whammy into a preset glide, so the converter pads curved ones to 5 points.

### Whammy (beat-level)

```jsonc
"whammy": { "type": "dive", "amount": -8 }               // quarter-tones; negative = down
"whammy": { "type": "dip", "amount": -4 }
"whammy": { "type": "custom", "points": [[0,0],[30,-8],[60,0]] }
```

Maps to alphaTex `tbe` (exact points) ([alphaTab beat properties](https://alphatab.net/docs/alphatex/beat-properties)). A Floyd Rose can raise pitch too, so positive values are allowed (max +8, min −48).

## Drums

`drums` is an array of piece names hit at the same time.

| Name       | GM note |     | Name       | GM note |
| ---------- | ------- | --- | ---------- | ------- |
| `kick`     | 36      |     | `ride`     | 51      |
| `snare`    | 38      |     | `rideBell` | 53      |
| `snareRim` | 37      |     | `crash`    | 49      |
| `hhClosed` | 42      |     | `crash2`   | 57      |
| `hhOpen`   | 46      |     | `china`    | 52      |
| `hhPedal`  | 44      |     | `splash`   | 55      |
| `tomHigh`  | 50      |     | `cowbell`  | 56      |
| `tomMid`   | 47      |     | `tomLow`   | 45      |
| `tomFloor` | 43      |     |            |         |

`to-alphatex.ts` declares each name with `\articulation <name> <GM note>` and writes drum hits by name (`(kick hhClosed).8`). alphaTab 1.9 doesn't accept plain GM numbers on a percussion staff.

Drum beats MAY use `"flam": true` and `"accent": true`. Accent becomes `{ac}` on each hit. Flam has no alphaTex equivalent yet and is ignored in rendering and playback.

## Keys

`pitches` is a chord (or single note) in scientific pitch. Range `A0`–`C8`. A rest is `{ "d": 4, "rest": true }`.

## Complete example

A short original Drop C# riff: guitar, bass, drums, one repeated section and an ending.

```json
{
  "format": "fretline.song",
  "version": 1,
  "meta": {
    "title": "Low Tide Chug",
    "artist": "Claude",
    "author": "claude",
    "license": "original",
    "description": "Palm-muted open-string chug with power-chord stabs. Keep the mutes tight and the stabs open.",
    "tags": ["drop-c-sharp", "palm-mute", "power-chords"],
    "difficulty": 2,
    "practice": { "focus": ["palm-mute", "timing"], "startTempo": 100, "targetTempo": 160 }
  },
  "tempo": 140,
  "timeSignature": [4, 4],
  "tracks": [
    {
      "id": "gtr",
      "name": "Rhythm Guitar",
      "kind": "guitar",
      "role": "rhythm",
      "instrument": "distortion_guitar",
      "tuningName": "Drop C#",
      "tuning": ["D#4", "A#3", "F#3", "C#3", "G#2", "C#2"]
    },
    { "id": "bass", "name": "Bass", "kind": "bass", "role": "backing", "tuning": ["F#2", "C#2", "G#1", "C#1"] },
    { "id": "drums", "name": "Drums", "kind": "drums", "role": "backing" }
  ],
  "patterns": {
    "beat-8ths": {
      "kind": "drums",
      "beats": [
        { "d": 8, "drums": ["kick", "hhClosed"] },
        { "d": 8, "drums": ["hhClosed"] },
        { "d": 8, "drums": ["snare", "hhClosed"] },
        { "d": 8, "drums": ["hhClosed"] },
        { "d": 8, "drums": ["kick", "hhClosed"] },
        { "d": 8, "drums": ["kick", "hhClosed"] },
        { "d": 8, "drums": ["snare", "hhClosed"] },
        { "d": 8, "drums": ["hhClosed"] }
      ]
    }
  },
  "sections": [
    {
      "id": "riff",
      "name": "Riff",
      "repeat": 4,
      "bars": [
        {
          "tracks": {
            "gtr": {
              "beats": [
                { "d": 8, "notes": [{ "s": 6, "f": 0, "tech": ["pm"] }], "times": 2 },
                {
                  "d": 8,
                  "chord": "E5",
                  "notes": [
                    { "s": 6, "f": 3 },
                    { "s": 5, "f": 3 },
                    { "s": 4, "f": 3 }
                  ]
                },
                { "d": 8, "notes": [{ "s": 6, "f": 0, "tech": ["pm"] }], "times": 2 },
                {
                  "d": 8,
                  "chord": "F#5",
                  "notes": [
                    { "s": 6, "f": 5 },
                    { "s": 5, "f": 5 },
                    { "s": 4, "f": 5 }
                  ]
                },
                {
                  "d": 4,
                  "chord": "D#5",
                  "notes": [
                    { "s": 6, "f": 2 },
                    { "s": 5, "f": 2 },
                    { "s": 4, "f": 2, "tech": ["v"] }
                  ]
                }
              ]
            },
            "bass": {
              "beats": [
                { "d": 4, "notes": [{ "s": 4, "f": 0 }] },
                { "d": 4, "notes": [{ "s": 4, "f": 3 }] },
                { "d": 8, "notes": [{ "s": 4, "f": 0 }] },
                { "d": 8, "notes": [{ "s": 4, "f": 5 }] },
                { "d": 4, "notes": [{ "s": 4, "f": 2 }] }
              ]
            },
            "drums": { "pattern": "beat-8ths" }
          }
        }
      ]
    },
    {
      "id": "end",
      "name": "Ending",
      "bars": [
        {
          "tracks": {
            "gtr": {
              "beats": [
                {
                  "d": 1,
                  "chord": "C#5",
                  "notes": [
                    { "s": 6, "f": 0, "tech": ["lr"] },
                    { "s": 5, "f": 0, "tech": ["lr"] },
                    { "s": 4, "f": 0, "tech": ["lr"] }
                  ]
                }
              ]
            },
            "bass": { "beats": [{ "d": 1, "notes": [{ "s": 4, "f": 0 }] }] },
            "drums": { "beats": [{ "d": 1, "drums": ["kick", "crash"] }] }
          }
        }
      ]
    }
  ]
}
```

Tick check for the riff guitar bar: 2×480 + 480 + 2×480 + 480 + 960 = 3840 ✔.

## Conversion to alphaTex

`to-alphatex.ts` produces one alphaTex document per song, for the pinned alphaTab version (1.9.0):

- score metadata: `\title`, `\artist`, `\tempo`;
- one `\track "Name" { volume V balance B }` per track (alphaTab's 0–16 scale: `volume` × 16, balance 8 = centre), then `\staff {tabs}` (guitar/bass) or `\staff {score}` (keys), `\instrument <GM program>`, `\tuning (…)` and `\capo N`. Drum tracks get `\instrument percussion` and one `\articulation` line per drum name;
- master-bar metadata is written on the first track's bars, always with parenthesized arguments: `\ts (7 8)`, `\tempo (90)`, `\section ("Verse")`, `\ro`, `\rc (4)`. Without parentheses alphaTab reads a following bare word (a drum name such as `kick`) as one more argument;
- `repeat` becomes `\ro` on the first bar and `\rc (N)` on the last bar, where N is the total number of plays;
- the arrangement is **expanded** (sections reused in the arrangement are written out again) because alphaTex has no jump-to-section construct that alphaTab plays back reliably;
- an omitted track gets rests that fill the bar (`r.2 r.4 r.8` in 7/8);
- every beat is written with an **explicit duration** (`.8`), never relying on carry-over;
- `times` and patterns are expanded;
- note effects go on the note, before the duration: `0.6{pm}.8`. Beat effects go after the duration: `(3.6 3.5).4{ch "E5" tu (3 2)}`;
- dotted = `{d}` / `{dd}`, tuplets = `{tu (3 2)}` with the explicit ratio, pick strokes `{sd}` / `{su}`, tremolo `{tp 16}`, dynamics `{dy mf}`, text `{txt "…"}`, bends `{be (offset value …)}`, whammy `{tbe (…)}`, ties `-.6`, dead notes `x.6`;
- a bar `marker` is shown as text on the first beat of the first track.

Illustrative output for the first beats of the riff guitar bar:

```
\ts (4 4) \section ("Riff") \ro 0.6{pm}.8 0.6{pm}.8 (3.6 3.5 3.4).8{ch "E5"} ...
```

The converter keeps a **source map**: written bar → `{sectionId, occurrence, sectionBar, barPath}`, track → bar → alphaTex beat → authored beat `{path, beatIndex, copy}`, and alphaTex line → `{trackId, bar}`. The UI uses it to tell Claude "bar 3 of Chorus" from a click, and the validator uses it to translate alphaTab parse errors back into Song JSON paths.

## Versioning

- `version` is bumped only for breaking changes. Additive optional fields don't bump it.
- `migrate.ts` MUST upgrade every older version in place on read. The original file is copied to `history/` first ([09](09-storage.md)).
- The app refuses files with a `version` higher than it understands and shows "update Fretline".

## Imported formats

Guitar Pro (`.gp`, `.gp5`, `.gpx`…), MusicXML and `.atex` are stored as-is in `library/<id>/source.<ext>` with a small `meta.json`, and alphaTab loads them directly. They can be played, looped and practiced but not edited through MCP. `get_song` returns metadata only for them. Editing one in the app converts it: **Edit** makes a Song JSON copy (`<title> (editable)`, `author: "import"`) with `packages/song-core/src/import-score.ts` and leaves the original untouched. The converter reads the first voice of the first staff of each track (guitar, bass with 4–6 strings, drums, keys) and keeps rhythm, tuplets, ties, techniques, bends, whammy, dynamics, chord names, tempo and time signature changes, section names, and repeats, alternate endings and jumps (the play order becomes the `arrangement`; a section played in one run becomes `repeat`). What it can't carry over (extra voices and staves, grace notes, lyrics, unsupported strings, pick slides) is counted and shown after the conversion.

## Exported formats

**Every song exports to a standard file** (Export… on any song in the library, `Ctrl+Shift+E` for the open one): your own songs, imported files, demos and shared songs. It runs on the device, from the library or the last copy of a shared song, with no server, account or plan (`apps/desktop/src/library/exportSong.ts`; Guitar Pro and MIDI are written by alphaTab through `packages/song-core/src/export-score.ts`). A shared song that was never opened on the device has no copy to export.

| Format                                                 | Read             | Written                                     | Survives a round trip                                                                                                                                                                    | Lost                                                                                  |
| ------------------------------------------------------ | ---------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Song JSON `.json`                                      | yes              | yes                                         | Everything                                                                                                                                                                               | Nothing (a shared song leaves out its room's bar ids)                                 |
| Fretline bundle `.fretline`                            | yes              | own songs                                   | The song file byte for byte, takes, backing tracks                                                                                                                                       | Practice stats, song history                                                          |
| Fretline backup `.fretline-backup`                     | browser build    | browser build                               | Every own song as a bundle                                                                                                                                                               | As above, and settings; shared songs are not in it                                    |
| Guitar Pro 7 `.gp`                                     | yes              | yes                                         | Notes, ties, rhythm, tuplets, techniques, tunings, capo, tempos, time signatures, repeats, section names, markers, chords, dynamics, text, sounds, volume and pan, title, artist, tracks | See below                                                                             |
| alphaTex `.atex`                                       | yes              | Song JSON songs                             | As Guitar Pro, with bend curves exact                                                                                                                                                    | See below                                                                             |
| MIDI `.mid`                                            | no               | yes                                         | One named track per part; every note at its time and pitch; tempos and time signatures; bends as pitch bend; instruments                                                                 | Strings, frets, technique marks, text, sections; repeats are written out as they play |
| WAV `.wav`                                             | as backing track | mix, stems, single takes                    | Audio (24-bit)                                                                                                                                                                           | Not a score. The mix and stems are Pro ([31](31-pro.md))                              |
| Older Guitar Pro `.gp3` `.gp4` `.gp5` `.gpx`, MusicXML | yes              | no, but the imported file exports unchanged |                                                                                                                                                                                          |                                                                                       |

FLAC is only used between the app and the sync server (shared takes) and for backing tracks; it is not an export.

What Guitar Pro and alphaTex files lose from a Song JSON song:

- `key`, `tags`, `difficulty`, `notes`, `license` and dates: neither has a place for them.
- Drum flams (`"flam": true`): the hit stays, as a plain one. The converter doesn't write them, so the player doesn't play them either.
- The arrangement as a list. Sections come back in playing order, and one used several times is written out again. It plays the same.
- Patterns and `times`: written out as bars and beats.
- A tap in a chord marks every note of the chord.
- Guitar Pro only: a bend or whammy curve with more than one middle value is reduced to its start, its furthest point and its end. The app says how many were simplified.
- Volume and pan are stored in 16 steps.

A Guitar Pro file read back into Fretline can also show a custom three-point bend as a straight one: the file is right, alphaTab simplifies it while reading. In MIDI, a note reached by a legato slide is the end of the bend before it, not a new note, as it sounds in the player. MIDI has 15 channels for pitched tracks; a file with more of them (not possible in Song JSON) shares some.

A test holds each of these claims: `packages/song-core/test/export-score.test.ts` (all valid fixtures through alphaTex, Guitar Pro and MIDI), `apps/desktop/test/export-song.test.ts` (own, imported, demo and shared songs with the network cut off), `bundle.test.ts`, `backup.test.ts`, and `apps/desktop/e2e/export.e2e.ts` (the browser build with no connection). MusicXML is not written: alphaTab has no writer for it.

The app writes the file to the export folder (`song_export_write`, never replacing a file); the browser build downloads it.
