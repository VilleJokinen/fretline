# Step 3 — The song gets its colours

Every part of the song has its colour on the map, on the tab, in the loop button and in the Tracks ruler. A box marks the notes to play now.

|        |                                                          |
| ------ | -------------------------------------------------------- |
| Needs  | [1](01-new-look.md)                                      |
| Size   | medium                                                   |
| Target | [play](img/play.webp), [play-light](img/play-light.webp) |
| Today  | `02-play-loop`, `06-light-play`                          |

![Target: play](img/play.webp)

![Target: play-light](img/play-light.webp)

## The vision

This is the moment the app becomes itself. You glance down and know: blue is the verse, coral is the chorus, and the chorus comes in two bars.

## What you see

The map becomes a row of coloured blocks. Each part starts on the tab with a flag in its colour. The loop is a soft wash of the part's colour. Instead of a line that runs over the fret numbers, a box frames the notes you should be playing.

## Build it like this

1. `src/theme/partColor.ts`: the five naming rules in 38, with `partColors(names)` for a whole song. Used everywhere; no screen decides a colour itself.
2. **Map** (`SectionBar.svelte`): blocks 48 high, 3 px apart, corner 7, widths by played time as today. In the loop: full colour with an ink frame 4 px outside. With no loop, the part being played has the full colour, without a frame. All others: 26 % colour, ink text. A picked range with the loop switched off: dashed ink frame. Second line: clean speed against full speed as a thin bar with its percentage, when there is practice history. It is read once when the song opens and again after a graded pass, and left out where practice history is not part of the plan. The playhead is a 3 px ink line with a `frame` edge.
3. **Names:** "Verse 2" instead of "Verse (2)"; "×4" stays, with "2/4" while playing. Change `sectionLabel` once and everything follows.
4. **Flags** (`ScoreView.svelte`): 22 high at 112 % zoom, where the section text the score draws is, at least as wide as that text if there is room, with the same label as the map. They don't cover other texts or each other: a long name is cut. They move with the score and are part of its scrolling layer. The score's own text stays in the drawing, invisible, so the space is kept.
5. **Wash:** loop, current bar and beat at the strengths in the rules. With no loop, the next bar is washed too, in **its own** part's colour, because players read ahead.
6. **Beat box** instead of the line: around the beat's notes with their stems and beams, from just above the palm mute line to just below the beams, as in the target: at 100 % zoom up to 43 px above the staff and 38 px below it, and always inside the bar's wash. Corner 6, 2 px edge. It changes place when the beat changes, moved with a transform, never through component state. On a rest it stays on the rest.
7. **Loop button** in the dock and the **Tracks ruler**: the part's colour, same labels.
8. **String colours:** switched on, they need 4.5:1 on every wash too. Today `tabStringColor` (`views/stringColors.ts`) only adjusts them against the plain background, so it has to change.
9. **Two or more parts in one loop:** each bar keeps its own part's colour. The loop button is ink-filled and says "Verse 1 to Chorus 1".
10. **No parts:** one grey block with a number every four bars.

## Must still be there

Click a part to pick it, drag to pick bars, Shift+click, the keys `[` `]` `L`. Bandmates' marks on the map. Notes, draft marks, selection and caret on the tab. The spoken description of the tab.

## Checks

- Unit tests: 30 real part names, Finnish ones too, and what colour each gets.
- Contrast tests: fret numbers 7:1 on every wash of every colour in both themes, string-coloured numbers 4.5:1.
- `firstrun.e2e.ts` looks for "Verse (1)": update it to "Verse 1". Add a test that the box sits around the right beat in Page and Strip.
- `bench:e2e` before and after: frame time under 8 ms.

## Done when

- In the demo, the same part has the same colour on the map, the flag, the loop button and the ruler.
- A black and white print of the screen is still understandable.
