# 38 — Design

How the app looks, what each button is for and what things are called. Every step of the redesign has its own brief in [`docs/design/`](design/), with a target picture. When a brief and this page disagree, this page wins. When code and this page disagree, fix one of them in the same pull request.

## The idea

A song is its parts. Each part (verse, chorus, solo) has one colour, and that colour means the same part everywhere: on the map above the play button, on the tab, on the loop button, in Focus, on the start page and in the song list. Everything that is not a song part is black, white or grey.

You know where you are in the song without reading. One look at the song list shows the shape of every song. That is what people will remember about the app.

## Five rules that settle arguments

1. **Colour is a song part.** Nothing else gets a colour: not tracks, not buttons, not "good" and "bad", not a selected row. Tracks are told apart by icon and name. People have an avatar with their own colour, always with their initial or name.
2. **Ink means now, on, or the main thing.** Ink is near white on dark and near black on light. A screen, panel or window has at most one ink-filled main button. The round play button is the player's own and does not count.
3. **Red is recording, deleting, or something that failed.** Never a warning, never decoration. While recording, the Stop button is the only red thing on screen.
4. **The song is the biggest thing on screen.** Controls stay at the edges. Nothing covers the notes except the small view control at the bottom right and a menu the user opened.
5. **Say it in a word.** Every button shows a word. Only these may be an icon alone: play and pause, back to the start, search, close, more (⋯), plus and minus. They have a tooltip and an accessible name.

## Colours

One set of names for the interface and the score. They live in `src/theme/theme.ts` and nowhere else: no raw colours in components.

| Name       | Dark      | Light     | Used for                                                                     |
| ---------- | --------- | --------- | ---------------------------------------------------------------------------- |
| `frame`    | `#161719` | `#e2e3e5` | The window behind everything: top bar, map, dock, side navigation            |
| `page`     | `#212225` | `#ffffff` | The card the tab lies on, panels, pages, windows                             |
| `raise`    | `#2e3035` | `#ffffff` | Menus, pop-ups, the view control: things that float                          |
| `key`      | `#2a2c30` | `#d3d5d8` | A quiet button, a chip in the dock                                           |
| `key2`     | `#3a3d42` | `#c3c6ca` | The same button under the pointer, or switched on                            |
| `line`     | `#3a3d42` | `#d3d5d8` | Dividing lines                                                               |
| `field`    | `#6d7076` | `#7e8187` | The edge of a text field                                                     |
| `ink`      | `#f4f4f1` | `#17181a` | Text, icons, main button, "on"                                               |
| `dim`      | `#a9abb0` | `#54575d` | Second-line text, resting icons                                              |
| `faint`    | `#8b8e94` | `#62656b` | Small headings and bar numbers outside the score, only on `frame` and `page` |
| `on-ink`   | `#17181a` | `#ffffff` | Text on ink                                                                  |
| `on-paint` | `#17181a` | `#17181a` | Text on a part colour, in both themes                                        |
| `record`   | `#ff5a4f` | `#cf2e22` | The record dot and the Stop button                                           |
| `danger`   | `#ff8a80` | `#b2251a` | The words "Delete", "Remove", "Leave", and error text                        |

- Text is `ink` or `dim`. `dim` never goes on `key2` in the light theme (4.23:1).
- A field's edge is at least 3:1 against both its own fill (`frame`) and the `page` around it.
- Shadows only under things that float: menus, pop-ups, windows, toasts. Dark: `0 1px 0 rgba(255,255,255,.05) inset, 0 14px 40px rgba(0,0,0,.45)`. Light: `0 0 0 1px rgba(20,22,26,.09), 0 14px 40px rgba(20,22,26,.2)`.
- No borders around buttons, cards or rows. A surface is told from the next by its shade.
- No gradients, no glow, no transparency behind text.

### Score colours

|                                                       | Dark      | Light     |
| ----------------------------------------------------- | --------- | --------- |
| Fret numbers, notes, chords, title, artist and tuning | `#f3f3f0` | `#17181a` |
| Second voice                                          | `#b6b8bc` | `#585b61` |
| Staff lines                                           | `#5a5d63` | `#a6a9ae` |
| Bar lines                                             | `#7d8087` | `#6f7278` |
| Bar numbers                                           | `#a6aab0` | `#606369` |

Bar numbers are at least 4.5:1 on `page` and on the loop and current-bar washes of every part colour (below). The beat wash is left out: it only lies around the beat's notes.

## The colours of song parts

| Colour | Dark      | Light     | Line on white | Names that get it                             |
| ------ | --------- | --------- | ------------- | --------------------------------------------- |
| Sand   | `#d9d3c4` | `#cfc7b2` | `#7d735c`     | intro, outro, ending, coda, count-in, lead-in |
| Blue   | `#8ec2e0` | `#7fbbde` | `#2878a6`     | verse                                         |
| Violet | `#bda7e8` | `#b49ce6` | `#7452bd`     | pre-chorus, pre                               |
| Coral  | `#f28b6c` | `#f0805e` | `#c2482a`     | chorus, refrain, hook                         |
| Green  | `#92d0ab` | `#83c99f` | `#28804f`     | bridge, middle, interlude, breakdown          |
| Yellow | `#ecc65f` | `#e9bd4c` | `#8f6800`     | solo, lead                                    |
| Pink   | `#f0a9bb` | `#ee9ab0` | `#b83e61`     | riff, groove, vamp, break                     |

How a name finds its colour (`src/theme/partColor.ts`):

1. Lower case, trim, drop a number, `×4`, `(2)` and punctuation at the end. "Verse 2" and "verse" are the same part.
2. If a word from the table is in the name, that colour. Looked up in this order: lead-in, pre-chorus, solo, chorus, verse, bridge, intro, riff. "Guitar solo" is yellow, "Pre chorus" is violet, not coral.
3. Any other name takes the next colour the song has not used yet, in the order green, pink, violet, yellow, blue, coral, sand. This also covers names in other languages. The same name keeps its colour through the song.
4. More names than colours: begin again. The name is always written, so nothing depends on colour alone.
5. A song without parts has no colour. It gets one grey block with its bar numbers. Bars before the first part are grey too (`none` in `theme.ts`, `#bdbec2` dark and `#b4b6ba` light).

Text on a part colour is `on-paint` (6.7:1 or better). On the map, the loop (or with no loop, the part being played) has the full colour. The other blocks are the colour at 26 % over `frame` (42 % in the light theme) with `ink` text.

These shares, and the washes below, are mixed in OKLab, as CSS `color-mix(in oklab, …)` does and the drawings do. Mixed in sRGB the colours come out different.

On the tab a part colour is laid over `page`:

|                                                                                 | Dark | Light |
| ------------------------------------------------------------------------------- | ---- | ----- |
| Bars in the loop; with no loop, the next bar                                    | 13 % | 20 %  |
| The bar being played                                                            | 19 % | 32 %  |
| The beat being played: a box with a 2 px edge around its notes, stems and beams | 25 % | 46 %  |

On all three, the fret numbers of the first voice stay at 7:1 or better, and those of the second voice at 4.5:1 or better. String colours, when switched on, stay at 4.5:1 or better on all three.

## Type

One typeface, **Schibsted Grotesk** (open licence), bundled as a variable font (Latin and Latin Extended). The score uses it too for titles, chords and fret numbers. Notation signs stay in Bravura.

| Size | Weight           | For                                                                     |
| ---- | ---------------- | ----------------------------------------------------------------------- |
| 12.5 | 500              | Second lines, key names, units. Tile labels are 12. Nothing is smaller. |
| 13.5 | 500              | Explanations under a setting, news lines                                |
| 14   | 500, buttons 600 | Everything else                                                         |
| 15   | 600              | The title of a row, the name on a chip                                  |
| 17   | 700              | Panel and window headings, the song title in the top bar                |
| 21   | 700              | The time                                                                |
| 26   | 700              | Page heading                                                            |
| 34   | 700              | The song on the start page. Focus uses 52.                              |

Numbers that change while you watch use equal-width digits, but never on the colon: put it in its own span, or it gets a gap on both sides.

## Space and shape

- Everything sits on a 4 px grid. The window has a 10 px edge of `frame` around the card.
- Corners: card 14, window 18, dock chip and menu 12, button 9 (large 10, small 8), map block 7, flag 5, tag 4.

| Height       |                                           |
| ------------ | ----------------------------------------- |
| Top bar      | 56                                        |
| Button       | 36, large 40, small 30                    |
| Section map  | 48 plus 10 above                          |
| Dock         | 86, with 52 px chips and 66 × 58 px tiles |
| Play         | 56 round; back to the start 44 round      |
| Menu row     | 36                                        |
| Touch screen | nothing under 44                          |

## Parts to build with

All in `src/ui/`. A screen puts these together and adds only layout. If a screen needs something that is not here, add it here first. `app.css` gives plain elements the same look, for the screens that are not built from them yet. To see them all with their states, in both themes: `bun run dev:web`, then `/parts.html` (`/parts.html?theme=light`). It is not in the shipped build.

| Part          | Looks                                                                    | Use it for                                                    |
| ------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Main button   | Ink fill                                                                 | The one thing most people came to do here                     |
| Quiet button  | `key` fill                                                               | Other things you can do                                       |
| Plain button  | No fill, `dim`                                                           | Cancel, Not now, links to somewhere else                      |
| Danger button | No fill, `danger` text                                                   | Delete, remove, leave                                         |
| Tile          | Icon over a word, 66 × 58                                                | Tools that switch on and off, in the dock and the toolbars    |
| Chip          | 52 high, icon, two lines                                                 | The dock's loop, speed and trainer                            |
| Choice bar    | 2 to 4 words in one trough, one filled with ink                          | One of a few: Play, Edit, Tracks; Dark, Light, Same as system |
| Switch        | Ink when on                                                              | Takes effect at once                                          |
| Checkbox      |                                                                          | Part of a form that ends in a button                          |
| Slider        | 4 px line, 16 px knob, number to its right                               | Volume, reverb, zoom. Double-click goes back to normal.       |
| Field, select | `frame` fill, `field` edge                                               | Typing, long lists of choices                                 |
| Tag           | Part colour, 18 high                                                     | Naming a song part inside text                                |
| Flag          | Part colour, 22 high at 112 % zoom, growing and shrinking with the score | Naming a song part on the tab                                 |
| Mini map      | 16 high blocks                                                           | A song's shape in a list                                      |
| Avatar        | 28 round, initial                                                        | A person                                                      |

**Which kind of surface:**

|            | When                                                     | Closes with                 |
| ---------- | -------------------------------------------------------- | --------------------------- |
| Menu       | A list of things to do or pick from                      | A click, Esc, click outside |
| Pop-up     | Two or three settings of the button it hangs from        | Esc, click outside          |
| Side panel | You need it while you play: mix, progress, band, details | Its button again, Esc, ×    |
| Window     | One job from start to finish, and the music can wait     | Its buttons, Esc            |
| Page       | Somewhere you go: Home, All songs, a band, Settings      | The navigation              |

A side panel is 344 wide, 316 in Edit and Tracks. Only one at a time. A window never opens a second window: it changes its content.

**A window** has no edge, and a `scrim` (black at 50 %) behind it. The heading and the buttons stay while the content scrolls. The main button is at the bottom right, with Cancel or Not now as a plain button beside it. It has a × only when it has no buttons at the bottom. The focus goes to the first control, or to the field or button that most people came for, and back to what opened the window when it closes. The command palette and Settings have the same surface, with a layout of their own. On a phone the player's menu and the takes lie at the bottom edge and close with a tap above them too.

**One chosen among several** (a sound, a file type, an input) is on: `key2` fill and ink text, no edge.

**A button's states**

|                          |                                                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| Pointer over             | One step lighter: none to `key`, `key` to `key2`. The main button is 84 % ink.                        |
| Focus from the keyboard  | 2.5 px ink ring, 2 px away                                                                            |
| Pressed                  | The same as pointer over, no movement                                                                 |
| On                       | `key2` fill, filled icon, ink word, and a 22 × 3 ink bar at a tile's lower edge                       |
| Can't be used            | 42 % opacity. In a menu full strength `dim`, with the reason in words at the end of the row.          |
| On, and can't be pressed | 80 % opacity, for a button and a switch: it still has to be read, as "Synth" on a track without takes |
| Working                  | The word changes ("Saving", "Exporting 40 %"), the width stays, a second press does nothing           |

**Messages**

- **Done, with a way back:** a toast at the bottom with Undo. Never ask "are you sure?" when it can be undone. Ask only when it can't, and say what is lost.
- **Needs you:** one line under the top bar with one main button. Only one line at a time; the most urgent wins.
- **Waiting:** the shape of what is coming in `key`. No spinner. After 10 seconds, say what takes the time.
- **Failed:** what is wrong, then what to do, then a button that does it.
- **Empty:** what goes here and the button that puts it there.

## Icons

Phosphor (open licence): regular at rest, filled when on, bold under 16 px. 17 px in a button, 18 in a menu, 21 in a tile. Only the icons in use are bundled, as small components in `src/ui/icons/`, made by `scripts/icons.ts` from a list (`bun run icons`). Drums and bass are our own drawings in the same line width. In the editor a button shows the notation itself (a real quarter note, `5 7` with a slur) with its name under it.

## Motion

Only motion that tells something: the beat box, the scroll, a panel that slides from the side it lives on (160 ms), a menu that appears (120 ms). Nothing bounces, pulses or loads in one by one. With reduced motion on, in the system or in Settings, panels and menus appear at once (`data-still` on the root element).

## Words

Say what happens, in as few words as possible. A button starts with a verb or is the name of the thing it opens. Capital only on the first word. No "…" at the end. British spelling: you _practise_ (verb), you have _practice_ (noun).

One name for each thing:

| Name                 | Instead of                                                                                | Accessible name                |
| -------------------- | ----------------------------------------------------------------------------------------- | ------------------------------ |
| Songs                | Library                                                                                   | Songs                          |
| Click                | Metronome                                                                                 | Click, metronome               |
| Mute me              | Play along                                                                                | Mute me, play along            |
| Focus                | Practice mode                                                                             | Focus, practice mode           |
| Progress             | Practice stats                                                                            | Progress, practice stats       |
| Share                | Make shared, Invite your band, Share as .fretline                                         | Share                          |
| Verse 2              | Verse (2), except where a part is itself written "Verse 1" and comes twice: "Verse 1 (2)" | Verse 2                        |
| Line up with the tab | Auto-align                                                                                | Line up with the tab           |
| Write it as tab      | Transcribe to tab                                                                         | Write it as tab                |
| Tracks and tuning    | Track setup                                                                               | Tracks and tuning, track setup |

The accessible name always contains the word on the button, so voice control works. Where the old word explains the new one it stays in the accessible name. Search finds both.

## The window

```
┌ ‹ Songs  Harbour Lights Night Ferry ⌄  [Guitar ⌄]        ⌕ (V)(M) Share  [Play|Edit ⌄|Tracks] ┐ 56
│ ┌ card: the tab ────────────────────────────────────────┐ ┌ side panel, 344, if open ┐         │
│ │                                                        │ │                          │         │
│ │                                  [Page ⌄ − 112 % + Focus]│                          │         │
│ └────────────────────────────────────────────────────────┘ └──────────────────────────┘         │
│ [Intro][ Verse 1  85 % ][ Chorus 1  90 % ][ Verse 2 ][ Bridge ][ Solo ][ Chorus 2 ]             │ 58
│ (▶) ⏮ 0:07 / 0:53     [⟲ Verse 1][− 70 % +][Trainer]     Count-in Click Mute me  Mix Progress ● │ 86
└─────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| Width                          | What changes                                                                                                          |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| 1280 and up                    | As drawn                                                                                                              |
| 1180 to 1279                   | The trainer is a tile, first of the group on the right, as in every window below this                                 |
| 1024 to 1179                   | "Songs" is only the arrow, the tuning and the word Share go, the map shows names without numbers, the total time goes |
| 600 to 1099                    | A side panel lies over the card instead of beside it. Below 900 (a touch screen: below 1024) the dock has two rows.   |
| Under 600, or at most 500 high | The phone player                                                                                                      |

The rows overlap: between 1024 and 1099 both the second and the third apply.

## The floor

- Text 4.5:1 or better, fret numbers of the first voice 7:1, edges and icons 3:1. `theme.test.ts` checks every pair in this page in both themes.
- Everything works from the keyboard, in the order it is seen. Focus is always visible. Esc closes what opened last, and focus goes back to the button that opened it.
- The axe tests find nothing in either theme.
- In a Windows contrast theme everything can still be told apart. The system draws all surfaces in one colour there, so each new surface gets an edge, and each new mark that is only a fill a system colour, in `src/forced-colors.css`. Sliders, switches, boxes and lists of choices are the system's own.
- Nothing is cut off from 320 px up, or at 200 % text size.
- The speed budgets in [07](07-rendering-and-ui.md#performance-budgets) hold. Nothing that changes on every frame goes through component state.

## Done means

For every step, besides its own list:

1. Side by side with its target picture at 1440 × 900, dark and light, it is the same screen. Differences are named in the pull request with the reason.
2. It also holds at 1024 × 640 and 375 × 812.
3. Everything on the brief's "must still be there" list has been tried by hand.
4. `bun run lint`, `bun run typecheck`, `bun run test` and the whole end-to-end suite pass.
5. A walk through the screen with only the keyboard, and one with the screen reader text.
6. Docs, help texts and the shortcut list use the new names.
7. No product name, raw colour or font size written into a component.
8. Before and after pictures from `bun run design:shots`, approved before the merge.
