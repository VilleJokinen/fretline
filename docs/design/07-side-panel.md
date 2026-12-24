# Step 7 — Side panel: mix, progress, band

Mix, Progress and Band share one place on the right. The tab makes room instead of being covered, so you can play while they are open.

|        |                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------- |
| Needs  | [4](04-top-bar-and-dock.md)                                                                             |
| Size   | medium                                                                                                  |
| Target | [play-mix](img/play-mix.webp), [play-progress](img/play-progress.webp), [play-band](img/play-band.webp) |
| Today  | `02-play-mix`, `02-play-stats`, `09-band-people`, `09-band-notes`                                       |

![Target: play-mix](img/play-mix.webp)

![Target: play-progress](img/play-progress.webp)

![Target: play-band](img/play-band.webp)

## The vision

You turn the bass up while the song plays, and you never lose sight of the notes. The right side is where you look when you want to know more; the tab is always there.

## What you see

One panel, 344 wide, beside the tab. Mix and Progress in the dock and the avatars in the top bar open it. Opening one replaces the other.

## Build it like this

1. **The slot** (`App.svelte`): a second card to the right of the tab. The tab wraps to the new width and keeps the same bar at the top. Closing gives the width back. Below 1100 px the panel lies over the right side of the card. `app.panel` is `null`, `mix`, `progress`, `band`, or from steps 8 and 9 `details` and `take`. Today's `statsOpen`, the Mix pop-over and the band pop-over go.
2. **Mix** (from `Tracks.svelte`): the tracks as rows with icon, name, what you hear ("Joni, take 3", "Synth"), Mute, Solo, a volume slider and its number (100 is normal). The open row also has "You play this", Sound, Pan, Reverb and "Show in the tab". Song reverb at the bottom. In a band: "Saved with the song. Your bandmates keep their own mix."
3. **Progress** (from `StatsPanel.svelte`): one big number ("53 of 118 BPM, clean all the way through"), the goal with Change, clean speed per part as bars in the parts' colours, one advice card that says why and has the button that does it ("Loop bars 19–20"), then sessions, time played, last time. "Clean means three good passes in a row." New song: "Loop a part and answer Again or Good after each pass. Your clean speed grows here." Demo song: one button, "Make it my song", which copies it so progress is kept.
4. **Band** (from `BandButton.svelte` and `NotesDialog.svelte`): who is here and where in the song with "Go there"; notes in the order of the song, each with its part's tag, Done and Go there, "3 done" folded away, "Add at bar 4"; latest changes and History. For a song that is not shared, the avatars are not shown; Share is how it starts.
5. Sliders move sound at once and are saved when released, as today.

## Must still be there

Mix: own part, sound groups, solo, mute, show, volume 0 to 150, pan with double-click to centre, reverb with "use default", keys 1–8 and Shift+1–8, X. Progress: today's pass count, trainer target, goal, per part passes and good rate (on the row's tooltip and in its opened form), weak bars, S. Band: note writing with a bar, edit, delete, resolve and reopen, read-only and offline states, and the marks for people joining and leaving.

## Checks

- Opening and closing the panel does not jump the tab or stop the music. No sound gaps while the tab is drawn again: measure with `bench:e2e`.
- `app`, `a11y`, `keyboard`, `shared`, `coop`, `responsive`, `questions` tests.
- 1024 × 640: every control in the open Mix row can be reached.

## Done when

- With the panel open you can still loop, change speed and read the tab.
- Notes, band members and changes are found in one place.
