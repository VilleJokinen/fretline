# 20. Tab editor usability review

Status: research, 2026-12-11. Items 1–12 are implemented: quick wins 1–7 in PRs 137–143, then 10 (PR 144), 8 (PR 145), 9 (PR 146), 11 (PR 147) and 12 as an optional mode with overwrite still the default (PR 148). Ville chose not to do 13 and 14 for now. Item 10's Shift+click chord entry isn't needed: clicking another string on the same beat already adds to the chord.

**Verdict.** The editor is fast for someone who already knows Guitar Pro: its keys copy GP's, bars can never be wrong, every edit autosaves, and undo and history are solid. It is **not** intuitive for a first-time user. Two flaws in the core note entry flow make the first minute confusing:

1. The note length doesn't carry forward.
2. You can't type past the end of the song.

On top of that, almost nothing tells you what keys exist. The best fixes are small, and items 1 to 6 are each about a day or less.

## How this was checked

- **Code read:** `apps/desktop/src/editor/{keys,editor}.ts`, `EditToolbar.svelte`, `EditInspector.svelte`, `ShortcutHelp.svelte`, `song-core/src/edit/*`, and the tab editor section of [07](07-rendering-and-ui.md#tab-editor-preview).
- **Driven in the browser:** the web build (`bun run build:web`, `vite preview`) under Playwright.
  - Created a new song with Ctrl+N.
  - Typed notes the way a new user would, then the way the code expects.
  - Opened F1, Ctrl+K and the inspector.
- **Other editors:** Guitar Pro 8, MuseScore 4 (tab staff), Soundslice, Songsterr, TuxGuitar and Ultimate Guitar, from their docs (sources at the end).
  - TuxGuitar's online help is behind a bot wall, and Ultimate Guitar documents no step-entry editor, so neither is used as evidence below.

## What a new user hits (measured)

| #   | What I did                                      | What happened                                                                                                              | Expected (GP / Soundslice)                                                             |
| --- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| A   | New 4/4 song, typed `5 → 7 → 8 → 5`             | Each fret became a **whole note** in its own bar (bars 1 to 4)                                                             | Four notes in bar 1                                                                    |
| B   | Pressed Alt+3 (quarter) first, then `5 → 7 → 8` | Bar 1 = **quarter, half, quarter**, because Alt+3 split the whole rest into ¼ + ½ + ¼ and each fret took its rest's length | Four quarters: GP fills a short bar "with a duration matching the previous note value" |
| C   | Caret on the last beat of bar 16, pressed →     | Nothing (stays 16/16)                                                                                                      | GP and Soundslice add a bar                                                            |
| D   | F1 in Edit mode                                 | The **player** shortcut sheet; no editor key is listed anywhere in the app except button tooltips                          | Soundslice: shortcut panel plus command search that shows each shortcut                |
| E   | Ctrl+K, typed "bar"                             | Player actions only (next bar, loop start…); no editor commands                                                            | Soundslice editor search finds every command                                           |
| F   | Fresh empty song                                | Status line already shows **⚠ 1 warning** (W106 "track never plays a note")                                                | No warning                                                                             |
| G   | Opened a demo song, looked at Edit              | Greyed out; the tooltip says the example songs can't be edited                                                             | GP opens any file; Songsterr turns any tab into your own draft                         |
| H   | Typed a fret                                    | Silent                                                                                                                     | GP: Alt+←/→ steps through notes and plays them; most editors sound the note            |

![Bar 1 after Alt+3 then 5, 7, 8: quarter, half, quarter, plus a whole note in bar 2 from scenario A](img/editor-usability/today-quarter-then-typing.png)

_Bar 1 got quarter, half and quarter rather than three quarters. The toolbar's highlighted length is the caret beat's, so it can't tell you what the next note will get._

Cause of A and B: the rhythm model keeps bars full by filling freed time with the largest rests that fit (`rhythm.ts`). A fret typed on a rest inherits that rest's length. There is no "current note length" (a pen) that survives between beats. Cause of C: `moveCaret` returns null past the last beat, and its comment says "the UI appends a bar instead", but `editor.ts` never does.

## Comparison

|                     | Fretline                                                | Guitar Pro 8                                                        | MuseScore 4 tab                                                  | Soundslice                                                                           | Songsterr                                                    |
| ------------------- | ------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Enter a fret        | Digit at caret, two digits within 600 ms                | Same ("short delay" for two digits)                                 | Digits; two digits in sequence; known bug: first key 7/8 gives 0 | Digit 0–36 at caret                                                                  | Press E, click a note, type digits                           |
| Note length         | Per beat (Alt+1–7, +/−); **not carried forward**        | +/− and palette; short bar auto-filled with the previous note value | Chosen **before** entry (Shift+digit, numpad) and kept           | +/−, left-panel buttons                                                              | –                                                            |
| Past the last beat  | Dead end                                                | → adds a bar                                                        | Adds bars                                                        | → creates a bar when the bar is full; in a non-full bar it inserts a rest            | –                                                            |
| Wrong-length bars   | Impossible (always full, overflow dropped with a toast) | Allowed, drawn **red**                                              | Allowed, flagged                                                 | Allowed                                                                              | –                                                            |
| Techniques          | 8 letters + B cycles bends; toolbar buttons             | One letter each + Edition palette                                   | Palettes                                                         | Menu panel + search                                                                  | –                                                            |
| Finding commands    | Tooltips; docs page                                     | Menus + palette + tooltips                                          | Palettes, shortcut list                                          | **Command search showing shortcuts**, shortcut panel, presets (GP, Finale, Sibelius) | –                                                            |
| Hear while entering | Space plays from caret                                  | Space; Alt+←/→ previews notes                                       | Plays notes as entered                                           | Plays                                                                                | –                                                            |
| Mouse               | Click = caret, Shift+click = select                     | Click = caret; fretboard/keyboard views **enter notes**             | Click a string = fret 0                                          | Click                                                                                | Click a note                                                 |
| Save / history      | Autosave + revision history + restore                   | Manual save                                                         | Manual save                                                      | Autosave                                                                             | Autosaved private draft, revisions with before/after compare |

Fretline is already ahead on error prevention (no invalid bars), autosave, history and Claude co-editing. It is behind on entry flow and discoverability.

A note on "always full" bars. It prevents GP's red-bar mess, but it has a cost: lengthening a note eats the next note silently, apart from a toast. The fix is not to drop the model. It is to make the cost visible: preview or flash what will be removed, and keep the toast's "Undo".

## Ranked improvements

Size: S ≈ under a day, M ≈ 1–3 days, L ≈ a week. Ranked by how much confusion each removes per hour of work.

### Quick wins

1. **Carry the note length forward (pen length).** (S–M)
   - The editor keeps a `pen` length: the last one the user chose or typed.
   - Typing a fret on a rest that is longer than the pen splits it: the note gets the pen length, and the remainder stays rest.
   - The toolbar shows "Next note: ¼" next to the length buttons, so it is clear what a digit will produce.
   - This is GP's "auto-complete with the previous note value" behaviour, and it fixes scenarios A and B. It is the single biggest win.
2. **→ past the last beat appends a bar** (same meter and tempo, one undo step), as GP and Soundslice do. A one-liner in `editor.ts` plus a test. Fixes C. (S)
3. **Editor keys in F1 / ? while editing.** In Edit mode the sheet shows editor keys grouped as Notes, Length, Techniques, Selection, and Bars & song, with a link to the player keys. Generate it from one table shared with `keys.ts` so it can't drift. Fixes D. (S) Mockup below.
4. **Editor commands in Ctrl+K while editing.** Insert bar, delete bar, transpose, bend types, add track, time signature…, each with its shortcut shown, as in Soundslice's search. Fixes E. (S–M)
5. **Hear the note on entry.** Play the beat at the caret after a fret edit, and on Alt+←/→ as in GP, through alphaTab's `playBeat`/`playNote` (both exist in the installed alphaTab). Add a toggle in Settings, on by default. Fixes H. (S)
6. **Empty-song hint strip.** On a song with no notes, show a one-line strip under the toolbar: "type a fret · ↑↓ string · → next beat · Alt+1–7 length · ? all keys", with a Hide control. Also stop showing W106 for a track that is empty because the song is new. Fixes F. (S) Mockup below.
7. **Make demos editable as a copy.** Edit on a demo makes "<title> (copy)" in the library and opens it, reusing `convertToEditable`. The greyed button becomes a way in. Fixes G. (S)

### Medium

8. **Show what a rhythm edit will remove.** Before a length change, paste or insert rest drops sounding notes, flash those notes red for about 300 ms. The toast stays ("2 notes removed · Undo"). This keeps the always-full guarantee without silent loss. (M)
9. **Bend and technique popover.** B currently cycles five bend types blind. Shift+B, or clicking Bend, could open a small picker instead: ½, full, bend-release, pre-bend, and the format's other bend shapes. Do the same for slide types if the format distinguishes them. GP and Soundslice expose these in a panel. (M)
10. **Mouse entry from the fretboard panel.** With Edit mode on, clicking a fret on `Fretboard.svelte` sets that string and fret at the caret. Shift+click adds to the chord. This is GP's fretboard view, and the most beginner-friendly entry there is. (M)
11. **Hover target plus drag-select.** While editing, show a faint ghost box where a click will land (beat × string), and let a drag select beats, as drag already loops bars outside Edit mode. MuseScore's click-on-string entry shows that people expect the mouse to work. (M)

### Bigger

12. **Insert mode** (toggle with the Insert key, shown as a toolbar state). Typing inserts a beat and pushes the bar's later beats along, cutting at the barline with the flash from item 8. This is the other half of how GP users write ("Insert a beat"). Overwrite stays the default, per Ville's Q9 decision. (M–L)
13. **Shortcut presets.** Offer Guitar Pro and MuseScore-style keymaps beside Fretline's default, as Soundslice does (four presets). The main differences are:
    - GP uses `/` for triplet and `-`/`+` the opposite way round.
    - MuseScore picks the length before entry with Shift+digit.

    Mostly a table plus settings UI, but every key needs tests. (L)

14. **First-run walkthrough.** A five-step overlay the first time someone opens Edit mode, covering fret, length, next beat, technique and play. Only after 1–6 are done, because those remove most of the need. (M)

### Not recommended

- **Allowing incomplete bars like GP.** The always-full model is a real advantage: it means no red bars, Claude never sees broken bars, and validation stays simple. Items 1, 8 and 12 address its downsides instead.
- **Real-time MIDI or audio entry inside the editor.** Transcription already covers recording-to-tab, so keep the editor step-entry only.

## Mockups

![Hint strip and "Next note" pen indicator on an empty song](img/editor-usability/mock-hint-strip.png)

_Items 1 and 6: a "Next note: ¼" pen next to the length buttons, and a hideable hint strip shown only while the song is empty._

![Editor keys sheet opened with F1 in Edit mode](img/editor-usability/mock-editor-keys.png)

_Item 3: F1 in Edit mode lists the editor's keys. Every key in it exists today. The sheet shows how much is already there and hidden._

## Sources

- Guitar Pro 8 note input: https://www.guitar-pro.com/docs/gp8/score/note/note-input
- Guitar Pro 8 bars (auto-complete, red bars, → adds a bar): https://www.guitar-pro.com/docs/gp8/score/bars
- Guitar Pro 8 shortcuts: https://www.guitar-pro.com/docs/gp8/appendix/shortcuts
- MuseScore 4 tablature entry (two-digit frets, first-key 7/8 issue): https://handbook.musescore.org/idiomatic-notation/guitar/entering-and-editing-tablature-notation, https://musescore.org/en/node/345377
- Soundslice keyboard shortcuts and command search: https://www.soundslice.com/help/en/creating/basics/62/keyboard-shortcuts/
- Soundslice shortcut presets: https://www.soundslice.com/blog/100/new-customize-your-keyboard-shortcuts/
- Soundslice editor redesign (text labels, top panel, search): https://soundslice.com/blog/250/introducing-our-editor-redesign
- Soundslice tab entry: https://www.soundslice.com/help/en/creating/tablature/59/overview/
- Songsterr editor (E to edit, drafts, revisions): https://www.songsterr.com/help
- GP two-digit fret complaints: https://forum.troygrady.com/t/typing-higher-frets-in-guitar-pro-any-shortcuts/75641
