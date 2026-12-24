# Step 4 — Top bar and dock

The top bar and the bottom dock are rebuilt in one clear order. The tab lies on one card. View, zoom and Focus move to a small control on the tab.

|        |                                                                           |
| ------ | ------------------------------------------------------------------------- |
| Needs  | [3](03-part-colours.md)                                                   |
| Size   | large                                                                     |
| Target | [play](img/play.webp), [small](img/small.webp), [states](img/states.webp) |
| Today  | `02-play-page`, `07-small-1024`                                           |

![Target: play](img/play.webp)

![Target: small](img/small.webp)

![Target: states](img/states.webp)

## The vision

You sit two metres away with a guitar. The four things you reach for (play, loop, speed, record) are big, always in the same place, and say in words what they are doing.

## What you see

**Top bar**, left to right: Songs, the song's name, then on the right: saved state, search, bandmates, Share, and Play | Edit | Tracks in the top right corner, as today.

**Dock**, left to right: play, back to the start, time and bar. In the middle: loop, speed, trainer. On the right: Count-in, Click, Mute me, then Mix, Progress, then Record.

**On the tab**, bottom right: Page, − 112 % +, Focus.

## Build it like this

1. **Shell** (`App.svelte`): `frame` behind everything, the tab on one card with corner 14 and 10 px around it. Rows: 56, the card, 58, 86.
2. **Top bar** (`TopBar.svelte`): the song's name is a button with a small arrow and opens the song's menu that exists today. "Songs" shows and hides today's song list on the left until step 5. The gear stays until steps 5 and 6 have given Settings its places. Share opens a small menu with the three ways that exist today (with a band, as a file, for another app) until step 11.
3. **Dock:** `Transport.svelte` (518 lines) is split into `components/dock/`: PlayCluster, LoopChip, SpeedChip, TrainerChip, DockTiles. Chips 52 high, tiles 66 × 58, sizes from the rules.
   - Time: `0:07 / 0:53` with "Bar 4 of 26" under it.
   - Loop: the part's name with "Looping bars 3–6" under it. Off: "Loop" with "Click a part above".
   - Speed: `70 %` with "83 BPM" between − and +. Clicking the middle opens the speed pop-up (step 6; until then today's field).
   - Trainer: "+5 % each 3 passes" or "Off".
4. **After a loop pass:** the loop chip's second line asks "How was pass 4?" and the trainer chip's place shows two buttons, **Again B** and **Good G**. Nothing else moves and the music goes on. They go away when answered or when the next pass ends.
5. **Record** turns into a red "Stop, 0:12" in the same place. The time's second line says "Recording guitar". A loop that is on waits while recording, and its chip says so (the picture has "Looping bars 3–6").
6. **View control** replaces `ZoomControl.svelte`, the View buttons in the top bar and the Practice button.
7. **Toast** 16 px above the map, centred over the card.
8. **At 1024:** as in the picture `small`. Between 600 and 899 the dock has two rows.

## Must still be there

All dock functions and keys: Space, Esc, L, `[` `]`, Shift+L, arrows, C, M, P, V, F, X, S, T, G, B, Shift+R, F11, Ctrl+K, Ctrl+1/2/3. Edit's list of tracks. Record from Play. The "Play", "Edit", "Tracks" order. Space still plays after a mouse click.

## Checks

- Accessible names keep the old word where the rules say so ("Click, metronome"), so most tests find their buttons unchanged. Update `app`, `keyboard`, `modes`, `responsive`, `recording`, `takes`, `spessa`, `highway`, `firstrun` where the place changed.
- 320, 375, 768, 1024, 1440 px, and 1440 at 200 % text: nothing cut off.
- Time updates four times a second as today, never on every frame.

## Done when

- A person who has never seen the app can say what every button in the dock does, without pointing at one.
