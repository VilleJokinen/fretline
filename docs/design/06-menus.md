# Step 6 — The player's menus

Every menu gets icons, keys and plain words: the song menu, the part you play, Edit, Page, loop, speed, trainer, right-click and search.

|        |                                                                                   |
| ------ | --------------------------------------------------------------------------------- |
| Needs  | [4](04-top-bar-and-dock.md)                                                       |
| Size   | medium                                                                            |
| Target | [menus](img/menus.webp), [palette](img/palette.webp)                              |
| Today  | `03-own-songmenu`, `03-own-editmenu`, `04-dialogs-palette`, `03-own-edit-context` |

![Target: menus](img/menus.webp)

![Target: palette](img/palette.webp)

## The vision

A menu reads like a short list a friend wrote for you. You see what each line does, its key, and if it can't be used, why.

## What you see

The song's name opens everything about the song. A new button beside it says which instrument you play. The loop, speed and trainer buttons open small pop-ups that read as sentences.

## Build it like this

1. **Menu model** (`menus/menu.ts`): add `icon`, `danger`, `note` (small text at the right) and a `heading` kind. One Menu part draws right-click menus, drop-down menus and ⋯ menus: 236 to 320 wide, rows 36 high, the row under the pointer ink-filled.
2. **Song menu:** Song info, Rename, Tags, Tracks and tuning, History | Share, Export, Make a copy, Show in folder | Settings, Shortcuts | Remove from library. The same function builds it for the title and for ⋯ in lists, so they never differ. Shared songs, demos and the browser version leave out what does not apply.
3. **The part you play:** "You play" with one row per track and its tuning; a click makes it yours and shows it. Under it, switches "Show bass too", "Show drums too". Several own parts stay possible through the Mix panel; the button then says "Guitar +1".
4. **Edit:** the tracks, with "last edited" beside one, and "Add or change tracks". Clicking the word Edit goes straight to the last edited track; the arrow opens the list.
5. **Page:** Page, Strip, Highway; switches Fretboard and String colours.
6. **Loop pop-up:** bar 3 to bar 6 with − and +, "Whole Verse 1", "Clear loop", "Count in before each pass".
7. **Speed pop-up:** 50 to 100 in steps of ten, and "70 % is 83 BPM" where both numbers can be typed.
8. **Trainer pop-up:** one sentence to fill in: "Start at 60 %, go up 5 % after 3 good passes, stop at 100 %." The switch at the top turns it on. "Ask me how each pass went" is the grading setting. What happens after a bad pass and at the target is under "More".
9. **Right-click on a bar in Play:** Play from here, Loop this bar, Loop the part, Start and End the loop here, Edit from here, Add a note for the band. Right-click in Edit keeps today's items with the new look.
10. **Search** (Ctrl+K, `CommandPalette.svelte`): groups "In this song", "Songs", "Do". The part's colour is a dot beside its name. Old names find the new ones: "metronome" finds Click.
11. **Tooltips:** name and key, after 500 ms. No explanations.

## Must still be there

All items of today's menus, also the ones left out of the drawing (Leave shared song, Copy invite link, Hide demo songs, Back up all songs, Sort by). Shift+right-click and text fields keep the system menu. Arrow keys, Home, End, typing a letter, Esc. The rules in `docs/23-context-menus.md`.

## Checks

- `menus/*.test.ts`: every item of every menu, with its key and its reason when it can't be used.
- `songmenu`, `modes`, `keyboard`, `a11y` tests. Menus near the edge of a 1024 × 640 window stay inside it.

## Done when

- No function is reachable only by right-click.
- Every menu line has an icon or none in that group has.
