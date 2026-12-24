# Step 0 — Rules, briefs and pictures in the project

The design rules, these briefs and the target pictures go into the project, with a script that takes the same before and after pictures every time.

|        |                                                              |
| ------ | ------------------------------------------------------------ |
| Needs  | nothing                                                      |
| Size   | small                                                        |
| Target | [parts](img/parts.webp), [parts-light](img/parts-light.webp) |

![Target: parts](img/parts.webp)

![Target: parts-light](img/parts-light.webp)

## The vision

Anyone who opens the project can answer "what should this look like, and why?" without asking. Every later step is checked against the same pictures.

## What you see

Nothing changes in the app.

## Build it like this

1. `docs/38-design.md`: the design rules.
2. `docs/design/00-…md` to `13-…md`: one brief per pull request. `docs/design/img/` has the target pictures at 1440 px wide as WebP (about 2 MB together), `docs/design/mockups/` the pages they were taken from, for exact sizes.
3. `docs/adr/0016-bundled-font-and-icons.md`: why the app gets its own typeface (Schibsted Grotesk, open licence) and an icon set (Phosphor, open licence), what was considered, and what it adds to the download.
4. `docs/README.md` lists the new page. `docs/07-rendering-and-ui.md` gets one line at the top: looks are in 38, layouts here change step by step.
5. `apps/desktop/scripts/design-shots.ts`, run with `bun run design:shots <folder>`: starts the built browser version with an original demo song that has seven parts, two takes, practice history and a band, and saves the screens at 1440 × 900, dark. Play, Edit, Tracks, the song list, a window and Settings are also taken in light, at 1024 × 640 and at 375 × 812, and the website's home and price pages are built and taken too. It works on any branch, so "before" is main and "after" is the branch.

## Must still be there

Everything. No file in `apps/desktop/src` changes.

## Checks

- The script makes the same pictures twice in a row (clock, dates and random values are fixed). The picture taken during a recording is the one that moves.
- It takes about a minute, with four pages at a time.
- `bun run lint` passes on the new files.

## Done when

- A person who is new to this can read 38 and brief 1 and say what to do first.
