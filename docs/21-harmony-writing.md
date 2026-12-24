# 21. Automatic harmony writing (research)

Status: research 2026-12-12; Ville's decisions and the build plan added 2026-12-13 (see "Decisions" and "Build plan" at the end). Nothing is built yet.

**Verdict.** Yes, Fretline can write harmonies automatically, and most of it doesn't need Claude. "Harmony" means two different features, and they need different engines:

|           | (a) Harmony line                                                                                  | (b) Backing parts                                                      |
| --------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| What      | A second line that follows the melody in 3rds, 6ths, 5ths…, e.g. a twin-guitar lead               | New parts under a melody or riff: rhythm guitar, bass, keys            |
| Engine    | **Deterministic, in `song-core`.** It's the job a harmonizer pedal does, plus fretboard fingering | **Claude via MCP**, grounded by a deterministic key and chord analysis |
| Must know | The scale (7 pitch classes), the interval, which track and bars                                   | The chords per bar, the key, the style                                 |
| Effort    | ~2 weeks to an editor command and an MCP tool (H1–H4)                                             | ~1 week more on top of H1 (H5)                                         |

**Start with (a).** It's well defined, it runs offline and instantly in the app (and the web build), it's testable with exact expected notes, and it fits a guitar practice app: twin-guitar harmonies are something players want to learn. Claude already writes bass, drums and keys when it creates a song. What (b) is missing is the ability to add parts to a song that _already exists_ (written in the editor, imported from Guitar Pro or transcribed), and that needs the same analysis core that (a) builds first.

## What Fretline already has

Checked in the code on 2026-12-12:

- **Song format** ([03](03-song-format.md)): up to 8 tracks. Each track has **one voice**, its own `tuning`, `capo` and `frets`. `key` is optional and **display only**. Chord symbols are an optional `chord` label on a beat. Of the 12 valid fixtures, 3 set `key` and 7 have any chord labels. Imported and transcribed songs usually have neither, so they must be inferred.
- **Pitch from tab**: tuning + fret + capo gives MIDI. `song-core/src/tuning.ts` parses pitches, and `expand.ts` gives every played beat in order.
- **Chord symbols**: `song-core/src/chords.ts` parses symbols (root, bass, quality) and checks labels against notes (W110). It doesn't infer chords from notes.
- **Fingering**: `song-core/src/transcribe/fingering.ts` (`fingerPassage`, `assignFingering`) turns pitches into string and fret for a whole passage with a Viterbi search that costs stretch, high position and hand movement. A harmony line reuses it unchanged.
- **Editor ops** (`song-core/src/edit`): `addTrack`, range selection, `transpose`, and an undo history. Every op returns a new song, so a "Harmonize" op slots into undo, autosave and the "flash removed notes" diff.
- **MCP** ([05](05-mcp-server.md)): `get_song`, `get_selection` (the editor's selection with bar paths), `patch_song`/`update_song` with `baseRevision`, `review_song`, `critique_song`. Claude's writes show a toast with Undo, and the History dialog can restore. The app refuses MCP writes while the editor has unsaved edits (`E_EDITING`).
- **Song-quality eval** (`packages/mcp-server/eval`): a blind judge already scores Claude's backing parts. Its top faults were generic drums, a bass that ignores the chords, and repeats pasted unchanged. A deterministic backing generator would make the same faults.

## (a) Harmony line: how it works

The model is the "intelligent" harmonizer pedal: the player sets a key, a scale and an interval per voice, and every note is moved that many _scale steps_, so a 3rd is major or minor depending on where it falls (Eventide's Diatonic and Quadravox algorithms work this way, with 2 and 4 voices). Fretline adds what a pedal can't: it sees the whole passage, the chords and the fretboard.

1. **Read the source.** Take the selected bars of the source track, expanded in play order, as `(time, duration, MIDI, techniques)`. Rests stay rests.
2. **Pick the scale.** From `song.key` if set, else inferred (see below), per section if the key changes.
3. **Move each note** by the interval in scale steps: 3rd = 2 steps, 4th = 3, 5th = 4, 6th = 5, up or down. Octave and unison are plain shifts.
4. **Handle non-scale notes.** A chromatic passing note gets the same semitone interval as the note before it (parallel), so the harmony moves chromatically with the melody. Option: leave it out (rest) instead.
5. **Check against the chords** where they are known (labels or inferred), on strong beats only. If the harmony note is a minor 2nd or minor 9th from a chord tone, or from the melody note, flag it. With "chord aware" on, move it to the nearest chord tone instead (Band-in-a-Box does this when chords change).
6. **Keep the register.** If the line goes above the track's top fret or below its lowest string, flip the whole **phrase** an octave (a 3rd above becomes a 6th below), never single notes. Phrases are split at rests and held notes.
7. **Leave pedal tones alone** (option, on by default for riffs): a note repeated between the moving notes, typically an open string, is doubled at the unison or left out, not harmonized. Otherwise a chug riff becomes mud.
8. **Finger it** with `fingerPassage` on the target track's tuning. Notes joined by `h`, `sl` or `ss` in the source must land on one string in the harmony too, so the search keeps them there or drops the technique.
9. **Carry the techniques.** Copy `pm`, `lr`, `v`, accents, ties, dynamics. **Bends need recomputing:** a melody whole-step bend from scale degree 2 to 3 becomes a harmony bend that may be only a half step. The bend amount is the harmony target minus the harmony start, in quarter-tones. Slides and hammer-ons keep their destination rule. Harmonics and dead notes are copied unchanged.
10. **Write it** (see "How it lands").

A useful fact for the inputs below: **diatonic harmony only needs the set of seven notes, not the tonic.** C major and A minor give the same 3rds. Telling relative major and minor apart (the hardest part of key detection) only matters for the chord-aware step and for (b). Harmonic minor does matter: a minor-key melody that uses the raised 7th over the V chord needs that note in the scale. The histogram picks it up when the melody plays it; the user can override it per bar.

## (b) Backing parts: how it works

Writing a bass, rhythm guitar or keys part that sounds like a player wrote it is a style problem, and Claude is better at it than rules. The eval shows Claude's backing parts score about 6/10 when it writes the whole song. The deterministic part is the **analysis that grounds it**:

1. **Key per section**: Krumhansl–Schmuckler style key profiles on a duration-weighted pitch-class histogram of all pitched tracks, with a confidence score.
2. **Chords per bar or half bar**: existing `chord` labels win. Elsewhere, score chord templates (major, minor, power, sus, 7th) against the notes in the window, weighted by duration and beat strength, and smooth with a Viterbi pass that prefers chords in the key and fewer changes. This works for chordal and arpeggiated parts. It's weak on single-note metal riffs where the harmony is implied (a riff on the low E pedal with moving notes on top), which should come back as low confidence (`E5`?) instead of a wrong guess.
3. **Claude writes the part** from that analysis: a new MCP tool `analyze_harmony` returns key, chords per bar with confidence, and the existing tracks' rhythm grid (the kick and the riff). Claude writes the new track with `update_song`, then the existing `critique_song` pass. A new `add_part` prompt next to `backing_track` tells it how.

A deterministic generator is possible (bass on the root of each chord where the kick hits, pad voicings by nearest voice leading, power chords from a shape table). It would be instant and free, but it would make exactly the faults the eval judge flagged. Build it only if Ville wants a "quick bass from chords" button without Claude (H6).

## What it needs beforehand

| Input                                        | (a)                                                       | (b)     | Inferred automatically?                                                                                            | Fallback                                                             |
| -------------------------------------------- | --------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Which track is the melody                    | yes                                                       | yes     | Mostly: the editor selection's track; else the `role: "lead"` track; else the track with the highest average pitch | Ask when two tracks qualify                                          |
| Which bars                                   | yes                                                       | yes     | The selection, else the whole track                                                                                | –                                                                    |
| Scale (7 notes)                              | yes                                                       | yes     | Yes, from `song.key` or the pitch histogram. Reliable on 8+ bars of melody; shaky on a 1–2 bar riff                | Show the inferred key with a confidence mark; one click to change it |
| Tonic and mode (C major vs A minor, Dorian…) | only chord-aware                                          | yes     | Partly: the last note, the lowest bass note and the chord on strong beats point to it. Wrong on modal music        | Ask for (b) when confidence is low                                   |
| Key changes                                  | yes                                                       | yes     | Per-section analysis catches them at section boundaries; not mid-section                                           | Per-bar override                                                     |
| Chords                                       | optional (clash check)                                    | **yes** | Labels if present, else inferred (see above)                                                                       | Show them as editable labels before writing                          |
| Interval and direction                       | yes                                                       | –       | No: it's a choice. Default 3rd above                                                                               | Dialog with presets                                                  |
| Number of voices                             | yes                                                       | –       | No. Default 1 (twin guitar); 2 for three-part                                                                      | –                                                                    |
| Style or genre                               | small: picks the interval (metal 3rds/5ths, country 6ths) | **yes** | Partly from tags (`meta.tags`), tempo and instruments                                                              | Ask Claude, or a style list                                          |
| Target instrument and tuning                 | yes                                                       | yes     | Default: a copy of the source track (same tuning, instrument)                                                      | Tracks dialog                                                        |
| Register limits                              | yes                                                       | yes     | From `frets` and the tuning; harmony doesn't cross the melody                                                      | –                                                                    |
| Playability                                  | yes                                                       | yes     | From `meta.difficulty` and the source's position                                                                   | –                                                                    |
| Same rhythm or a counter-line                | yes                                                       | –       | Same rhythm is deterministic; a counter-melody needs Claude                                                        | –                                                                    |
| Where the result goes                        | yes                                                       | yes     | Default: a new track                                                                                               | Option: double stops in the same track                               |

The format has one voice per track, so "in the same track" only works as **double stops**: both notes in the same beats, playable by one hand (3rds and 6ths on adjacent strings are a common lead technique). Anything with its own rhythm must be a new track. The 8-track limit means a song that's full can't take a harmony track; the dialog says so.

## How it lands in the song

**In the app (a):** in Edit mode, select bars on a guitar track → **Harmonize…** (toolbar and Ctrl+K). The dialog shows the inferred key and chords (editable), the interval presets (3rd above, 3rd below, 6th below, 5th above, octave, custom), voices, "chord aware", "keep pedal tones" and the target (new track, existing track, double stops). **Preview** plays the result soloed with the melody before anything is written. **Apply** is one edit op, `harmonizeLine(song, source, range, opts)` in `song-core/src/harmony/`, so it's one undo step, autosaves, and shows in History. The new track is `kind: "guitar"`, `role: "lead"`, named e.g. "Harmony (3rds)", with the source's tuning and instrument, panned opposite the source; bars outside the range are omitted (full-bar rests). Flagged clashes become warnings (new `W1xx` codes) that the status line and diagnostics show at the note, so review in the editor is the normal edit flow.

**Through Claude:** a `harmonize` MCP tool calls the same op, so "add a harmony in 3rds to the chorus solo" works from Claude Desktop or Claude Code, including on the user's selection via `get_selection`. Claude can then refine the result with `patch_song` the way a player would: switch to 4ths or unison at the end of a phrase, drop the harmony out on a fast run, or answer the melody instead of shadowing it. The authoring guide gets a short "twin-guitar harmony" section for that. All Claude writes go through the existing revision check, the change toast with Undo, and `E_EDITING`.

**(b)** lands the same way: a new track written by Claude, reviewed and edited in the editor, with Undo on the toast.

## How other tools do it

| Tool                                                                                 | Harmony line                                                                                                                                                                                                                                                  | Backing parts                                                                                                     | Input it requires                                       |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Guitar Pro 8                                                                         | None. Its assistants are let ring, palm mute, bar arranger, finger positioning, copy/swap voices, bar duration check                                                                                                                                          | None                                                                                                              | –                                                       |
| Soundslice                                                                           | None found                                                                                                                                                                                                                                                    | None found                                                                                                        | –                                                       |
| MuseScore 4                                                                          | Not built in. Community plugins: Barbershop Harmonizer, SATB lead-sheet harmonizer, and LLM "plain English" arranging plugins                                                                                                                                 | Plugins only                                                                                                      | The SATB plugin needs chord symbols in a fixed spelling |
| Band-in-a-Box                                                                        | Harmony menu: pick a harmony from a preset list for the melody or the soloist; with "Change Harmony with New Chords" the notes move to the nearest chord tone. The Guitarist feature turns a melody into a chord-melody guitar part at a chosen fret position | Its core feature: a full band from chord symbols and a style                                                      | Chord symbols typed in by the user, a style             |
| Logic Pro Session Players                                                            | –                                                                                                                                                                                                                                                             | Bass and keyboard players follow the Chord track or region chords; without chords they play the key's tonic chord | Chords (Chord track), key, style                        |
| Harmonizer pedals (Eventide H90 Diatonic/Quadravox, EHX Intelligent Harmony Machine) | 2–4 voices, each a diatonic interval                                                                                                                                                                                                                          | –                                                                                                                 | Key, scale, interval per voice                          |

What this says for Fretline: every tool that is chord-aware makes the user **type the chords first**, and the pedals need only **key and scale**. None infers chords silently. Fretline can do better than "type your chords" by inferring them and showing them for a one-click check, and no guitar tab editor (Guitar Pro, Soundslice) offers harmony generation at all.

## Risks

- **Wrong key** gives wrong 3rds all through the passage. Mitigation: confidence shown in the dialog, the preview, and the fact that relative keys don't matter for (a).
- **Clashes** with the chord or the bass (minor 2nds, minor 9ths, a major 3rd over a minor chord). Mitigation: the chord-aware check and W codes on the notes.
- **Chromatic and blues phrases.** Blue notes, bends to the b3/3, and mixed major/minor pentatonic don't fit one diatonic scale; parallel motion sounds right on some and wrong on others. This is where Claude's refine step earns its cost.
- **Unplayable fingerings.** A harmony a 3rd up can force big position shifts the melody doesn't have. `fingerPassage` already costs those; if a phrase is still bad, the octave flip or a 6th below often sits in the same position as the melody.
- **Bends** need a new amount per note (above). Getting this wrong is loud.
- **Mud.** Harmonies under a distorted melody, and dense 3rds in a low register, sound muddy on the SoundFonts. Default to harmonies above the melody and keep the "keep pedal tones" option on for riffs.
- **Quality ceiling.** Strict diatonic 3rds everywhere sound mechanical; real twin-guitar parts mix 3rds, 4ths, 5ths and unison. The deterministic op is a correct first draft, not the final word.
- **Bad source notes.** Transcribed takes carry wrong notes into the harmony. The analysis should ignore very short notes and low-confidence bars.
- **Measuring it.** Unit tests on hand-written melodies with known expected harmony (Fretline originals only). For Claude's refine step and (b), new cases in the song-quality eval, ~$20–25 per before/after round.

## Ranked plan

| #   | Step                                | What                                                                                                                                                                                        | Effort          |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| H1  | Analysis core                       | `song-core/src/harmony/`: pitches from tab, key and scale per section with confidence, chords per bar from labels and notes. Unit tests                                                     | 3–4 days        |
| H2  | Harmony line op                     | `harmonizeLine`: diatonic intervals, chromatic handling, chord-aware option, octave flip per phrase, pedal tones, fingering, techniques and bends, new track or double stops, clash W codes | 4–5 days        |
| H3  | Editor UI                           | Harmonize dialog on a selection, inferred key/chords shown and editable, preview, apply as one undo step. Behind the Experimental toggle at first                                           | 3 days          |
| H4  | MCP                                 | `harmonize` and `analyze_harmony` tools, docs/05 and an authoring-guide section on twin-guitar harmony so Claude can refine                                                                 | 2 days          |
| H5  | Claude backing parts                | `add_part` prompt for bass/keys/rhythm guitar on an existing song, grounded by `analyze_harmony`, then `critique_song`. Eval cases                                                          | 3–4 days + eval |
| H6  | Optional: rule-based backing        | "Quick bass from chords" and a pad from chords without Claude                                                                                                                               | ~4 days         |
| –   | Format change (only if H1 needs it) | Structured key per section, so a corrected key or chords persist                                                                                                                            | 1–2 days        |

H1–H4 is about two and a half weeks and gives (a) in both the app and Claude. H5 builds on H1.

## Decisions (Ville, 2026-12-13)

1. **Harmony lines first**, mainly 3rds, but other intervals must be possible too. Backing parts (b) come later.
2. **Both engines, as options**: the app's own rule-based harmony, and Claude refining it.
3. **The user picks the target**: an existing track or a new track. If the chosen track already has notes in those bars, the app asks: overwrite them, or create a new track instead.
4. **Key and chords**: when the user corrects the inferred key or chords, the app asks whether to save them in the song.
5. **Style defaults**: rock/metal twin guitars, 3rd above by default; 4th, 5th, 6th, octave and custom a click away.
6. **Two guitars for now** (one harmony voice). Three-part harmony later; see the cost below.
7. **Behind Settings → Experimental for the first release.**
8. **Works on every song**: written, imported (via its editable copy) and transcribed. Transcribed takes only get lower accuracy, because their wrong notes get harmonized too.

**What three-part harmony would cost.** The core op takes a list of voices from the start (H2), so the extra is about 1–2 days: keep the two added lines from crossing or landing on the same note, a second target picker in the dialog, a check that the song has room for two more tracks, and tests. Cheap to add once two-part works.

## Build plan

One PR per slice, each merged when CI is green. Pure TypeScript in `song-core`, so the web build gets it too. Opus for H1–H2 (music rules and the fingering edge cases), Sonnet for H3–H4.

### H1. Analysis core (3–4 days)

- `packages/song-core/src/harmony/`: `pitches.ts` (a track's notes in play order as `{bar, tick, ticks, midi[], beat path, techniques}` from tuning + fret + capo), `key.ts` (key and scale per section from a duration-weighted pitch-class histogram of all pitched tracks, Krumhansl–Schmuckler profiles, a confidence 0–1, harmonic minor when the raised 7th is played), `chords.ts` (chords per bar or half bar: `chord` labels first, else template scoring smoothed by Viterbi; low confidence on single-note riffs), `index.ts`.
- Format, additive (no version bump): optional `sections[].key`, so a corrected key per section can be saved when the user says yes. `song.key` stays the song-wide fallback; chords are saved as the existing beat `chord` labels. docs/03 and the validator updated.
- Tests: the three fixtures that set `key` (Am, Em, Bm) as ground truth, plus small hand-written Fretline melodies with a known key, a key change, a relative-minor case and a single-note riff.

### H2. Harmony line op (4–5 days)

- `harmonizeLine(song, opts)` in `song-core/src/harmony/line.ts`, an edit op like the others (returns a new song, refuses with `EditError`). Options: `source` track, `range` (bars or the editor selection), `voices: [{ steps or semitones, direction }]` (UI sends one for now), `scale` override per section, `chordAware`, `keepPedalTones` (default on), `chromatic: "parallel" | "rest"`, `target: { new: true } | { track, overwrite: true }`.
- Steps as in "(a) Harmony line: how it works": scale steps, parallel chromatic notes, chord-aware fix on strong beats, octave flip per phrase, pedal tones, `fingerPassage` on the target tuning with legato pairs kept on one string, techniques copied, bend amounts recomputed.
- New track: `kind: "guitar"`, `role: "lead"`, "Harmony (3rds)", source tuning and instrument, panned opposite. Refused when the song has 8 tracks.
- New warnings for clashes (minor 2nd/9th against a chord tone or the melody on a strong beat), and for notes the fingering had to drop.
- `hasNotesIn(song, track, range)` so the UI can ask before overwriting.
- Tests: exact expected notes for 3rds/6ths/5ths in major and minor, chromatic passages, a bend, a slide pair, a pedal-tone riff, the octave flip, overwrite vs new track, the 8-track refusal.

### H3. Editor UI (3 days)

- Settings → General → Experimental → "Harmonize" (off by default).
- Edit mode, selection on a guitar or bass track → **Harmonize…** (toolbar, Ctrl+K, F1 sheet). Dialog: interval presets, above/below, the inferred key per section with its confidence (editable), the inferred chords (editable), chord-aware and pedal-tone options, and the target: a list of the song's guitar tracks plus "New track".
- If the target has notes in the range: "This track has notes in bars N–M. Overwrite them, or put the harmony on a new track?"
- Apply is one undo step; the song plays with the harmony right away, and the existing removed-notes flash shows what an overwrite replaced. A "Keep / Undo" strip stays until the next edit.
- If the user changed the key or chords: "Save the key and chords in the song?" (Yes writes `sections[].key` / `song.key` and `chord` labels; No uses them for this harmony only.)
- **Refine with Claude** button: the app can't call Claude itself (in-app Claude API is "later"), so it copies a prompt like Ask Claude does (Ctrl+Shift+C): refine the harmony on track X, bars N–M, via `get_selection`, `analyze_harmony` and `patch_song`. When the in-app API exists, this button calls it directly.
- E2E test in the web build; docs/07 editor paragraph (one line, conflicts with parallel editor PRs).

### H4. MCP (2 days)

- `analyze_harmony { id, track?, fromBar?, toBar? }` (read-only): key per section with confidence, chords per bar, and which track looks like the melody.
- `harmonize { id, baseRevision, source, fromBar, toBar, interval, direction?, target: "new" | trackId, overwrite?, chordAware? }`: wraps `harmonizeLine`, so Claude gets the same result as the app, then can refine with `patch_song`. It refuses an overwrite unless `overwrite: true` is passed.
- docs/05 (tool table and count), a "Twin-guitar harmony" section in docs/13 (mix 3rds with 4ths/5ths, unison or octave at phrase ends, drop out on fast runs, answer instead of shadow), mcp-server tests.
- Optional later: an eval case or two in `packages/mcp-server/eval` for the refine step (~$20–25 per round).

### H5. Claude backing parts

- `add_part` prompt (`part`, `id?` default the open song, `style?`, `bars?`): read the song with `get_song`, `analyze_harmony` (key and chords) and `review_song` (where the kick and the riff hit), add one track with `patch_song` without touching the others, then `critique_song` with `track`.
- `critique_song { track? }`: for a part added to an existing song, the brief asks how that part fits the band (kick, chords, room for the melody, its own shape per section) and allows changes to that track only.
- docs/13 "Adding a backing part to an existing song" (bass, keys, rhythm guitar and drum rules), so a plain request without the prompt follows the same steps.
- Eval: six `part-*` cases in `packages/mcp-server/eval` (bass ×3, keys, rhythm guitar, drums) seeded from fixtures with the part removed; scored on the user's tracks staying unchanged, one new track of the asked kind, and `partFitsChord`. `--via-prompt` runs them through the prompt's text.

### Later

- H6 rule-based backing (see "Ranked plan").
- Three-part harmony: about 1–2 days on top of H3 (see above).

## Sources

- [Guitar Pro 8: Assistants](https://www.guitar-pro.com/docs/gp8/score/assistant/note-score-assistants)
- [Band-in-a-Box 2026 manual, chapter 15 (Harmony preferences: "Change Harmony with New Chords")](https://www.pgmusic.com/manuals/bbw2026full/chapter15.htm) and [chapter 9 (Soloist, Melodist, Guitarist)](https://www.pgmusic.com/manuals/bbw2026full/chapter9.htm)
- [Logic Pro: Session Players and chords](https://support.apple.com/guide/logicpro/lgcp70dd5af3/mac)
- [Eventide H90 pitch algorithms (Diatonic, Quadravox)](https://cdn.eventideaudio.com/manuals/h90/1.7.5/content/algorithms/pitch.html)
- [EHX Intelligent Harmony Machine](https://guitarworld.com/news/ehx-intelligent-harmony-machine)
- MuseScore plugins: [Barbershop Harmonizer](https://musescore.org/en/project/barbershop-harmonizer), [SATB-style lead sheet harmonizer](https://musescore.org/en/project/satb-style-lead-sheet-harmonizer), [AiHud Notation Copilot](https://musescore.org/en/project/aihud-notation-copilot)
