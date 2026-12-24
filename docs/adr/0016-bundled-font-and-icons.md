# ADR-0016 — Our own typeface and icon set, bundled

- **Status:** accepted
- **Date:** 2026-12-23

## Context

The app uses the system's typeface (`system-ui, 'Segoe UI', Roboto`), so it looks different on every computer, and the score measures its texts in whatever the system has. Its 20 icons are drawn by hand in six components, with letters such as `×`, `↶` and `⋮` as buttons beside them.

The [design](../38-design.md) needs one typeface at eight sizes from 12.5 to 34 px, plus a 52 px part name that is read from two metres, and about 80 icons in one line width that also come filled. Both must work offline, in the desktop app and in the browser version, and be allowed in a product that is sold.

## Decision

- **Typeface: Schibsted Grotesk**, SIL Open Font License 1.1. Two variable WOFF2 files, weights 400 to 900, in `apps/desktop/src/theme/fonts/` with the licence beside them (`public/font/` is emptied by the build and ignored by git): Latin, which is preloaded, and Latin Extended, which loads when a text needs it. Both are in the browser version's offline list. The score uses it for titles, chords, bar numbers and fret numbers. Notation signs stay in Bravura.
- **Icons: Phosphor** 2.1.1, MIT. `apps/desktop/scripts/icons.ts` holds the list of icons in use and writes them to `src/ui/icons/` as small components: regular, filled for "on", bold under 16 px. The package is only read by that script. Drums and bass, which Phosphor lacks, are our own drawings on the same grid.
- Nothing is loaded from a font or icon service at run time. The website uses the same files.

Both licences go into the app's notices.

### What it adds

|                                   | Size                                 |
| --------------------------------- | ------------------------------------ |
| Schibsted Grotesk, Latin          | 46.8 KB WOFF2                        |
| Schibsted Grotesk, Latin Extended | 20.9 KB WOFF2                        |
| One Phosphor icon                 | 0.3 to 0.4 KB SVG before compression |

The fonts are files of their own and do not count towards the start JavaScript. The icons do: the start bundle is close to its limit (271.3 of 271.7 KB allowed, gzipped, on 23 December 2026), so an icon that only a window or a menu needs is loaded with that window or menu.

## Alternatives considered

| Option                                    | Pros                          | Cons                                                                                      |
| ----------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------- |
| Keep the system's typeface                | Nothing to download           | A different look on every system; text widths in the score differ too; nothing of our own |
| Hanken Grotesk, Onest, Host Grotesk (OFL) | Clean, good figures           | Hard to tell from the default of many other apps                                          |
| Atkinson Hyperlegible Next (OFL)          | Made for low vision           | The slashed zero is hard to tell from 8 on a small fret number                            |
| Barlow, Sofia Sans Semi Condensed (OFL)   | Narrow, fits more in the dock | Thin at 12.5 px, tiring in longer texts                                                   |
| Besley (OFL)                              | Has character                 | Serif figures are slower to read on a staff                                               |
| Draw all icons ourselves                  | Exactly ours                  | About 80 icons in two styles to draw and keep consistent                                  |
| Lucide (ISC), Tabler (MIT)                | Well made, small              | Filled forms show what is switched on: Lucide has none, Tabler only for part of its icons |
| An icon font                              | One file                      | Every icon is loaded whether used or not; screen readers may read the characters          |

## Consequences

- Text is the same everywhere, so pictures, tests and the score's layout match between computers.
- The score must wait for the font before its first drawing, or it measures the wrong widths. If a file is missing, the system's typeface takes over.
- A new icon is one line in the list and one run of the script. An icon that isn't in Phosphor has to be drawn on its grid.
- Languages outside Latin fall back to the system's typeface.
