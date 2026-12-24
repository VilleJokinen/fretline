# Step 10 — Focus, Strip, Highway and Fretboard

The four other ways to see the song get the same colours and the same calm, and fill the space they have.

|        |                                                                             |
| ------ | --------------------------------------------------------------------------- |
| Needs  | [4](04-top-bar-and-dock.md)                                                 |
| Size   | medium                                                                      |
| Target | [focus](img/focus.webp), [strip](img/strip.webp)                            |
| Today  | `02-play-practice`, `02-play-strip`, `02-play-highway`, `02-play-fretboard` |

![Target: focus](img/focus.webp)

![Target: strip](img/strip.webp)

## The vision

Focus is the screen you leave on while you stand up and play. From two metres you can read the part, the beat and the speed, and the whole room can see what comes next.

## What you see

**Focus:** a band in the current part's colour across the top with its name at 52 px, four beat dots, the bar and the speed. The tab is large. The map is thin at the bottom. After a pass, two big buttons: Again and Good.
**Strip:** one line of large tab in the middle of the screen instead of a thin line at the top of an empty one.
**Highway** and **Fretboard** in the new greys.

## Build it like this

1. **Focus** (`StageView.svelte`): the band is 112 high; its colour changes when the part changes, at once. "Looping, pass 4. Then" with the next part's tag. Beat dots follow the meter. Count-in shows one number at 200 px in the middle. Trainer: "Going to 100 %" under the speed. Below: play, back, speed, the question, size, Leave focus.
2. **Strip:** the line is centred in the card and scaled so the staff takes about a third of its height, 175 % in the picture. Flags sit at the line's top edge and stay at the left while their part plays. The card shows the fretboard under it when that is on.
3. **Highway** (`views/highwayGl.ts`): colours from the theme, no raw ones. String colours always, because there the string is the information. The current part's name at the strike line as a flag.
4. **Fretboard:** a strip 120 high on its own card under the tab. Notes now are filled, notes next are outlined. With String colours on, by string; off, in the part's colour. In Edit a click still writes the fret.

## Must still be there

F11 and the desktop window's own full screen, Esc only stops, G and B, Fit zoom, count-in, trainer target, reduced motion (Strip turns pages), the fretboard's range of frets, "Lowest string at the top", clicking the fretboard in Edit.

## Checks

- `highway`, `fretboard`, `stringcolors`, `scroll`, `keyboard`, `a11y`.
- `bench:e2e`: highway and strip frame times before and after.
- Read Focus from two metres at 1080p.

## Done when

- Strip has no empty two thirds.
- In Focus nothing on screen is about anything but playing.
