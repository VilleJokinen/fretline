# Step 1 — New look everywhere

The whole app gets the new colours, typeface, icons, buttons, sliders and windows at once. Nothing moves.

|        |                                                                                                                                                                                              |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needs  | [0](00-rules-and-pictures.md)                                                                                                                                                                |
| Size   | large, mostly mechanical                                                                                                                                                                     |
| Target | [m1-play](img/m1-play.webp), [m1-settings](img/m1-settings.webp), [m1-edit](img/m1-edit.webp), [m1-tracks](img/m1-tracks.webp), [parts](img/parts.webp), [parts-light](img/parts-light.webp) |
| Today  | `02-play-loop`, `05-settings-audio`, `03-own-edit-inspector`, `03-own-tracks-takes`                                                                                                          |

![Target: m1-play](img/m1-play.webp)

![Target: m1-settings](img/m1-settings.webp)

![Target: m1-edit](img/m1-edit.webp)

![Target: m1-tracks](img/m1-tracks.webp)

![Target: parts](img/parts.webp)

![Target: parts-light](img/parts-light.webp)

## The vision

The same app, but calm. Orange disappears. Black, white and grey do the work, and what is on or playing is white. After this step there is one way to make a button, and every later step only puts parts together.

The four `m1-…` pictures are today's real app with the new values applied, so they can be reached exactly (but for the colours 38 has adjusted since). They are dark only: compare the light theme with `parts-light` and the values in 38.

## What you see

Every screen looks new. Every button is where it was, with the same name and the same key.

## Build it like this

1. **Names.** Replace the values in `src/theme/theme.ts` with the names in the rules and rename them through the app: `bg` → `page`, `surface` → `frame`, `surface2` → `key` (but `raise` for things that float: menus, pop-ups, the view control), `border` → `line`, `controlBorder` → `field`, `text` → `ink`, `textDim` → `dim`, `accent` → `ink`, `accentText` → `on-ink`, `good` → `ink`. Where orange was only decoration (selected rows, headings, links), use `key2` or plain ink instead of a white fill. There are about 700 places: rename by script, then go through every `accent` by eye (138).
2. **Playback marks** (`cursor`, `barTint`, `nextBarTint`, `loopTint`, `section`): neutral ink at the strengths in the rules until step 3 gives them colour.
3. **Typeface.** The two variable files, Latin and Latin Extended, from the package `@fontsource-variable/schibsted-grotesk` go into `src/theme/fonts/` with the licence beside them. Not into `public/font/`: the build empties that folder and git ignores it. Load them with `@font-face` and a `unicode-range` each, preload the Latin one in `index.html`, make sure the offline list in `vite.config.ts` has both, and add them to the notices in `licenses/`. Set every text font of the score in `AlphaTabPlayer.ts`, and wait for the font before the first drawing, or the score measures the wrong widths.
4. **Icons.** `scripts/icons.ts` writes the used Phosphor icons to `src/ui/icons/`, read from the package `@phosphor-icons/core`. Replace the 20 hand-written ones (Transport 9, TopBar 5, Tracks 2, StageView 2, Settings, Library) and the letter buttons `×`, `↶`, `↷`, `⋮`.
5. **Parts.** `src/ui/`: Button, IconButton, Tile, ChoiceBar, Switch, Slider, Field, Select, Menu, Popup, Panel, Window, Toast, Notice, Tag, Avatar, Icon, MiniMap, Tooltip. All are built in this step. Those no screen uses yet cost nothing at start, because nothing imports them. A page for development only, not in the shipped build, shows them all, to compare with `parts` and `parts-light`. Real HTML controls underneath: a slider is still an `input type="range"`. `app.css` styles plain elements the same way, so screens that are not rebuilt yet match too.
6. **Windows.** One look for every `dialog`: corner 18, heading 17, main button at the bottom right, dark behind it.
7. **First paint.** `theme-boot.js`, `tauri.conf.json` and `manifest.webmanifest` get the new background.
8. **Leftovers.** Four colour names are used in five places but never defined: `--surface-2` in the editor toolbar (its background is missing today) and in the library, `--warning`, `--warn` and `--error`. Give them real ones. Move the raw colours to the theme, from every component and view and not only the big ones: on 23 December 2026 there were about 125 in 44 files (hex, `rgb()`, `hsl()` and named colours, the string colours not counted), the most in BackingView (28), TopBar (9), StageView (7), Library (7), highwayGl (7) and ScoreView (6).
9. **Small text.** Text under 12 px (47 font sizes) is raised to the sizes in 38. A control may become a pixel or two bigger, but none changes place, order or name.

## Must still be there

Every control, name, key and position. Light, dark and system themes. The string colours. The alphaTab credit in the score.

## Checks

- New `theme.test.ts`: every pair of text and background in the rules, both themes.
- New `tokens.test.ts`: fails when a component has a raw colour, a font size under 12 or an undefined colour name.
- `theme.e2e.ts` gets the new backgrounds. All other end-to-end tests pass **unchanged**: that proves nothing moved.
- `bench:bundle` and `bench:e2e` before and after: the start and first page budgets hold with the font.

## Done when

- The four target pictures match, in the light theme too.
- No orange is left, except in the Okabe–Ito string colours and the track colours. Those (the orange, green and blue dots, notes and takes in Tracks, as in `m1-tracks`, and the dots in the Edit menu) stay in this step. The Edit menu's go with [step 6](06-menus.md), Tracks' with [step 9](09-tracks-and-recording.md).

## Watch out

**The start bundle is full.** On 23 December 2026 `bench:bundle` measured 271.3 KB of the 271.7 KB allowed on `main`, with Bun 1.5.0, the version CI installed that day. Bun 1.4.5 gives 273.8 KB for the same code. The new parts and icons don't fit until room is made: load windows, panels, menus and their icons when they are first opened. If the budget still has to grow, the pull request says by how much and why.

This touches nearly every component, so nothing else that changes the interface may run beside it. Old unfinished branches are checked for leftovers first.
