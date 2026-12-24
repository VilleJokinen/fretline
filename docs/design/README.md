# The redesign, step by step

The app, the website and the icon get the look described in [38 — Design](../38-design.md). It is built in 14 steps. Each step is one pull request and has its own brief here: what it should feel like, what to build, what must still be there, how to check it and when it is done.

Steps are built one at a time, in this order. Each one starts from the newest `main`.

| Step                                      |                                                                                                                                                                                                    | Size                     | Needs                                                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------- |
| [0](00-rules-and-pictures.md)             | **Rules, briefs and pictures in the project.** The design rules, these briefs and the target pictures go into the project, with a script that takes the same before and after pictures every time. | small                    | nothing                                                                                 |
| [1](01-new-look.md)                       | **New look everywhere.** The whole app gets the new colours, typeface, icons, buttons, sliders and windows at once. Nothing moves.                                                                 | large, mostly mechanical | [0](00-rules-and-pictures.md)                                                           |
| [2](02-song-shapes.md)                    | **Each song knows its shape.** The app works out every song's parts, key and speed, and keeps this week's practice ready, so lists can show them at once.                                          | small                    | [0](00-rules-and-pictures.md)                                                           |
| [3](03-part-colours.md)                   | **The song gets its colours.** Every part of the song has its colour on the map, on the tab, in the loop button and in the Tracks ruler. A box marks the notes to play now.                        | medium                   | [1](01-new-look.md)                                                                     |
| [4](04-top-bar-and-dock.md)               | **Top bar and dock.** The top bar and the bottom dock are rebuilt in one clear order. The tab lies on one card. View, zoom and Focus move to a small control on the tab.                           | large                    | [3](03-part-colours.md)                                                                 |
| [5](05-start-page.md)                     | **Start page and songs.** The app opens on a start page with your last song, all songs, your bands and this week's practice. In a song, the tab gets the full width.                               | large                    | [2](02-song-shapes.md), [4](04-top-bar-and-dock.md)                                     |
| [6](06-menus.md)                          | **The player's menus.** Every menu gets icons, keys and plain words: the song menu, the part you play, Edit, Page, loop, speed, trainer, right-click and search.                                   | medium                   | [4](04-top-bar-and-dock.md)                                                             |
| [7](07-side-panel.md)                     | **Side panel: mix, progress, band.** Mix, Progress and Band share one place on the right. The tab makes room instead of being covered, so you can play while they are open.                        | medium                   | [4](04-top-bar-and-dock.md)                                                             |
| [8](08-edit.md)                           | **Edit.** Writing tab gets one toolbar that shows the notation itself, and one details panel for the note, the beat, the bar and the part.                                                         | large                    | [6](06-menus.md), [7](07-side-panel.md)                                                 |
| [9](09-tracks-and-recording.md)           | **Tracks and recording.** Recording becomes the main thing in Tracks. Lanes are quiet, the song's parts are the ruler, and the chosen take has its own panel.                                      | large                    | [7](07-side-panel.md)                                                                   |
| [10](10-focus-strip-highway-fretboard.md) | **Focus, Strip, Highway and Fretboard.** The four other ways to see the song get the same colours and the same calm, and fill the space they have.                                                 | medium                   | [4](04-top-bar-and-dock.md)                                                             |
| [11](11-windows-and-settings.md)          | **Windows and Settings.** Share, export, upgrade, new song, tuning, history and all other windows get one form. Settings becomes a page with plain sections.                                       | large                    | [5](05-start-page.md), [6](06-menus.md)                                                 |
| [12](12-phone-and-tablet.md)              | **Phone and tablet.** On a phone the browser version gets its own start page, a player with thumb-sized buttons, and one sheet for the rest.                                                       | medium                   | [5](05-start-page.md), [7](07-side-panel.md), [10](10-focus-strip-highway-fretboard.md) |
| [13](13-icon-website-pictures.md)         | **Icon, website and shop pictures.** The new icon on the desktop, a home page that shows the coloured song, a clear price page, and new pictures everywhere.                                       | medium                   | all steps before it                                                                     |

## How a step goes

1. Read [38](../38-design.md), the brief and its target pictures. Then read the docs and the code the brief names, before changing anything.
2. Branch `feat/redesign-NN-<name>` from `main`. Take the "before" pictures there with `bun run design:shots <folder>`.
3. Build what the brief says, all of it, and nothing else. An idea or a bug outside the brief goes into the text of the pull request, not into the code.
4. Take the "after" pictures and go through "Done means" at the end of 38.
5. Open the pull request: what changed, every difference from the target picture with its reason, and the brief's "Must still be there" list ticked off one by one.
6. Someone who did not build it holds it next to the target picture, tries that list again, and reads the code.
7. The before and after pictures are approved before the merge. Then it is squash-merged. `main` can be released after every step.

## Start size

The JavaScript the app loads at start was 271.3 KB of the 271.7 KB allowed when this began (`bun run bench:bundle`, 23 December 2026). That was with Bun 1.5.0, which CI installed that day: it takes the latest Bun. Bun 1.4.5 gives 273.8 KB for the same code, over the budget, so measure with the version CI uses. Every step makes its own room: what the first screen doesn't show is loaded when it is opened. If a step still needs a higher budget, its pull request says by how much and why.

## What is what

- **Target** pictures (`img/`) show the finished screen at one screen pixel per picture pixel: 1440 px wide, `small` at 1024 px. The songs and people in them are made up. The four pictures named `m1-…` are the real app with step 1's values applied. The pictures were made before some of 38's colours were adjusted slightly for contrast (field edges, delete text, bar numbers and second voice): 38 wins.
- **Today** names pictures that `bun run design:shots` takes, so it shows the screen as it is on the branch you are on. The script's header says which names are which screen. A step that moves or renames what the script uses updates the script in the same pull request: a picture it can't take is reported by name.
- **`mockups/`** holds the pages the target pictures were taken from. Look here for an exact size, gap or shade: `look.css` (colours, buttons, top bar, map, dock, panels), `home.css` (start page), `site.css` (website). Open a page in a browser to measure it; the music font needs `bun install`, the typeface and icons load from the internet. They are drawings, not code to copy into the app. Where a drawing and 38 disagree, 38 wins.

## Settled

These were chosen on purpose. Don't reopen them in a step.

- Colour means a part of the song and nothing else. Tracks have icons and names, no colours.
- Play, Edit and Tracks stay in the top right corner.
- The app opens on the start page. The last song is already loaded, one click away. In a song the tab has the full width.
- Going back to Songs pauses the music. Ctrl+K still switches songs without leaving the player.
- A box frames the notes to play now. It replaces the line that moved over the fret numbers.
- The new names in 38: Songs, Click, Mute me, Focus, Progress. Search finds the old ones too.
- The fretboard uses the part's colour unless string colours are on. The Highway always shows string colours.
- Right-click works on a bar in Play, not only in Edit.
- Nothing is taken away. Every function, shortcut and file format stays.

When step 13 is merged this folder has done its job. 38 stays.
