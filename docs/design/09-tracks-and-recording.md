# Step 9 — Tracks and recording

Recording becomes the main thing in Tracks. Lanes are quiet, the song's parts are the ruler, and the chosen take has its own panel.

|        |                                                                         |
| ------ | ----------------------------------------------------------------------- |
| Needs  | [7](07-side-panel.md)                                                   |
| Size   | large                                                                   |
| Target | [tracks](img/tracks.webp), [states](img/states.webp)                    |
| Today  | `03-own-tracks-empty`, `03-own-tracks-recording`, `03-own-tracks-takes` |

![Target: tracks](img/tracks.webp)

![Target: states](img/states.webp)

## The vision

You have an idea and a guitar in your hands. One big white button says "Record guitar". Everything else waits until you have something recorded.

## What you see

The coloured parts run along the top as the ruler, so the map is not drawn twice. Under it each instrument has its lane with its takes. The colours that told tracks apart (dots, notes and takes) go: colour is a song part, and a track has an icon and a name. Click a take, and the panel on the right has all you can do with it.

## Build it like this

1. **Split** `BackingView.svelte` (1370 lines) into `components/tracks/`: Toolbar, Ruler, LaneHead, Lane, TakePanel, ClipPanel, InputCard. Its drawing and dragging code moves, it is not rewritten.
2. **Toolbar**, one row of tiles: Import | Move, Mark beat, Snap | Undo, Redo — and at the right end zoom, Fit song, Export mix.
3. **Ruler:** part blocks 24 high that work like the map (click picks a part for the loop, drag picks bars), with bar numbers under them. A click on the numbers moves the playhead, as today. The map above the dock is not shown here.
4. **Lane head** 236 wide: icon, name, record ring, Mute, Solo, volume, ⋯ (pan, use the synth part, sound, tuning). The ring is red when that track is the one to be recorded.
5. **Lanes:** waveforms in ink on `key2`, the take that plays is brighter and says so, others are lower and dimmer. A track without takes shows its notes as small marks. A faint wash of each part's colour runs down through the lanes.
6. **Take panel:** name (editable), track, date, length. "Play this take" switch. Timing in ms with − and +, Undo. "Line up with the tab", "Write it as tab" (sensitivity and options open under it), "Export as WAV", "Use this timing for new takes", "Delete take".
7. **Audio clip panel** for imported audio: Place (offset, nudge, Find the beat, Mark first beat, Tap along, Reset), Speed (the file's BPM, ½ and 2×), Trim (start, end, fade, level, repeat), "Use as take of", Remove.
8. **Input card** at the bottom of the panel: what is plugged in, a level bar, Change, Tune, Test timing. Change opens the full recording window (device, channel, level test, latency, punch-in, export) with everything `RecordInput.svelte` has.
9. **Recording:** the white button turns into a red "Stop, 0:12". The lane fills with the waveform while you play. Count-in shows large numbers over the ruler. The separate recording strip goes; its level bar moves next to Stop, in Play too.
10. **Empty:** no takes and no audio: "Record yourself over the song" with the record button, and "or bring in a backing track" with Import. If recording can't start, the button's place says why and what to do.

## Must still be there

Everything in `docs/16-recording.md` and `docs/26-backing-tracks.md`: take rescue after a crash, unsaved takes, clip light, input test, punch-in, latency test, FLAC and WAV, keys in Tracks, dragging with snap, "silent below 100 % speed", files' storage place, bandmates' takes, browser recording's note.

## Checks

- `recording` (16 tests), `backing`, `takes`, `webrecorder`, `errors`, `share`, `storage-full`, `offline`, `a11y`.
- By hand in the real Windows app with a sound card: record, stop, unplug the input while recording, close the window while recording. These can't be tested in the browser build.
- Drawing 6 lanes of a 5-minute song while playing holds the frame time.

## Done when

- From opening Tracks to recording: one click.
- While recording, the Stop button is the only red thing on screen.
