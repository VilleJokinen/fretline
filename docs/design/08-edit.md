# Step 8 — Edit

Writing tab gets one toolbar that shows the notation itself, and one details panel for the note, the beat, the bar and the part.

|        |                                         |
| ------ | --------------------------------------- |
| Needs  | [6](06-menus.md), [7](07-side-panel.md) |
| Size   | large                                   |
| Target | [edit](img/edit.webp)                   |
| Today  | `03-own-edit`, `03-own-edit-inspector`  |

![Target: edit](img/edit.webp)

## The vision

Writing a tab should look like the tab. You see a quarter note and press it; you see `5 7` with a slur and it makes a hammer-on. Nothing you need while writing is more than one click away, and nothing you don't need is in the way.

## What you see

Two rows of about thirty same-looking chips and three rows of fields become one row of tools and a panel on the right that always shows what the caret is on.

## Build it like this

1. **Toolbar** (`EditToolbar.svelte`): one row, 66 high, tiles with notation and a word.
   Lengths 1 to 1/32, Dot, Triplet | Rest, Tie | Bend, Palm mute, Hammer-on, Slide, Vibrato, Let ring, Ghost, Harmonic, Accent | Undo, Redo.
   The length you will type next is on. 1/64 is under "More". A technique the note has is on.
2. **When it does not fit**, tiles fold into "More" from the right end of the techniques: Accent, Harmonic, Ghost, Let ring, Vibrato, in that order. Lengths, Rest, Undo and Redo never fold. At 1024 the row is still one row.
3. **Drums** show the kit instead of techniques (kick, snare, hats, toms, cymbals by name). **Keys** show Note, Tie, Accent.
4. **Details panel** (from `EditInspector.svelte`, 316 wide, switched with Details in the dock or Enter):
   - **The part**, a card in its colour: name, "2 of 7", Rename, Repeat, arrows that move the part earlier or later. ⋯ has: add a part after, play again, duplicate, make unique, remove. "Plays 2 times, edits change every time" when it does.
   - **Note:** bend (none, ½, full, more), pick, tremolo.
   - **Beat:** chord, loudness, text.
   - **Bar:** speed, time, "Bar before", "Bar after"; ⋯ has marker text, duplicate, delete.
5. **Dock in Edit:** play, time, loop, speed as always. In the middle, where the caret is and what typing does: "D string, fret 5" and "typing replaces notes"; a click changes between replace and insert. On the right: Count-in, Click, Solo track, Fretboard, History, Details.
6. **Saved state** in the top bar: "Saving", "Saved", "2 things to fix" (opens the list and jumps to the bar), "Not saved" in red with "Try again".
7. **Empty song:** in the empty card, "Type a number to write a fret. Arrows move. Space plays." with the keys drawn. It goes after the first note.
8. Harmonize stays under ⋯ in the toolbar when its setting is on.

## Must still be there

Every tool, key and field listed in `docs/20-tab-editor-usability.md`, and decisions made there: replacing is the normal way of typing, no ready-made key sets, no guided tour. Selecting bars, copy and paste, the bend editor, chords, notes for the band from Edit, whole mix in playback with "Only this track" (now "Solo track"), bandmates' carets and names.

## Checks

- `editor` (24 tests), `modes`, `saving`, `long-song`, `shared-undo`, `coop`, `a11y`.
- `bench:edit` before and after: typing a note is as fast as today.
- The tool list and the shortcut list come from the same table (`editor/` commands), so a tooltip never shows a wrong key.

## Done when

- A guitarist who has never used the app can write four bars with a hammer-on and a bend without opening help.
- Every control of today's three field rows is in the panel or a ⋯ menu. Tick them off one by one in the pull request.
