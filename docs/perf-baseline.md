# Performance baseline

Measured with `bench/e2e.ts` on the web build in headless Chromium (4-core cloud VM, Xeon 2.8 GHz), before the
M5 performance pass. The bench serves the build the way GitHub Pages does (gzip, 10-minute cache). Two profiles:

- **local**: no throttling. Hides download time; good for CPU cost.
- **slow**: `--net 20 --cpu 4`, a 20 Mbit/s connection with 40 ms round trips and a CPU slowed 4×, as a stand-in for a
  first visit on an ordinary laptop.

```bash
bun run build:web && bun bench/e2e.ts --runs 5
```

```bash
bun bench/e2e.ts --runs 3 --net 20 --cpu 4
```

Numbers are medians, in ms unless noted. Runs vary by about ±15 % on this machine, so compare before and after on the
same machine in one sitting.

| Metric                     | What                                                                             |     local |     slow |
| -------------------------- | -------------------------------------------------------------------------------- | --------: | -------: |
| `libraryVisible`           | navigation → first library row                                                   |       549 |     2633 |
| `firstRender`              | navigation → first song shown (cold start)                                       |       926 |     3260 |
| `soundFontReady`           | navigation → SoundFont loaded                                                    |       999 |     3746 |
| `startupKB`                | bytes over the wire until the first song is shown and playable, workers included |      2263 |     2263 |
| `firstSound`               | Play pressed as soon as the song shows → the cursor moves                        |        12 |       33 |
| `open200`                  | open a 200-bar × 4-track song → rendered                                         |       273 |      925 |
| `open300`                  | open a 300-bar × 8-track song → rendered                                         |       436 |     2107 |
| `edit300`                  | keystroke → re-render, fret edit in bar 101 of the 300-bar song                  |       320 |     1698 |
| `switchSmall`              | open a small song after a long one                                               |        44 |      211 |
| `reopen200`                | open the 200-bar song again                                                      |       242 |     1135 |
| `longTasks` / `longTaskMs` | main-thread tasks > 50 ms during 10 s of playback                                |     0 / 0 |  6 / 444 |
| `frameP99` / `frameMax`    | rAF frame gaps during playback                                                   | 16.8 / 33 | 83 / 200 |
| `heapMB`                   | JS heap after the run (main thread)                                              |       165 |       43 |

## Where the time goes (cold start, local)

- The entry chunk is 890 KB (297 KB gzipped) and costs about 310 ms of main-thread time before alphaTab is even
  requested. It holds every dialog and panel (Settings 74 KB, backing tracks 62 KB, recording 43 KB, harmonise, stats,
  notes, history, track setup) whether or not they are opened.
- alphaTab (1.27 MB, 321 KB gzipped) is requested only when the score view mounts, about 250 ms after the entry
  script arrived, and costs about 260 ms to parse, compile and set up.
- The reverb's impulse response (2.2 s of stereo noise) is computed on the main thread when the player is ready,
  about 70 ms, though reverb is off by default.
- Importing a Guitar Pro or MusicXML file loads a second copy of alphaTab (1.2 MB): song-core's import resolves to a
  different install of the same version.
- The SoundFont (1.3 MB) is fetched by the synth worker at startup, in parallel with the score.

## After

Each change lists its own before/after numbers in its pull request. Current numbers are in the table below, updated
by each performance PR.

Measured on 2026-12-22, same machine and commands as the baseline, with all of the performance PRs below applied
(#257, #261, #264, #267, #269, #272). Local is the median of 5 runs, slow of 3; slow startup numbers move by about
±300 ms between runs, so read them as a trend.

| Metric           | baseline local | after local | baseline slow | after slow |
| ---------------- | -------------: | ----------: | ------------: | ---------: |
| `libraryVisible` |            549 |         470 |          2633 |       2557 |
| `firstRender`    |            926 |         822 |          3260 |       2918 |
| `soundFontReady` |            999 |         859 |          3746 |       3256 |
| `startupKB`      |           2263 |        2216 |          2263 |       2216 |
| `firstSound`     |             12 |           5 |            33 |         30 |
| `open200`        |            273 |         215 |           925 |        753 |
| `open300`        |            436 |         400 |          2107 |       1311 |
| `edit300`        |            320 |         192 |          1698 |       1025 |
| `switchSmall`    |             44 |          30 |           211 |        367 |
| `reopen200`      |            242 |         138 |          1135 |        827 |
| `heapMB`         |            165 |         101 |            43 |         67 |

What changed, with each PR's own before/after numbers:

- #257: the reverb's impulse response and the history/notes date formatters are made on first use, not at startup.
- #261: alphaTab is bundled once (score import no longer loads a second 1.2 MB copy); CI checks the startup bundle size.
- #264: an edit is drawn before the song's MIDI is regenerated (about half of an edit's cost on a long song).
- #267: the playback clock's anchor keeps its samples sorted instead of sorting up to 4000 of them per position event
  (about 0.85 s of main-thread time per 10 s of playback at 4× CPU slowdown).
- #269: dialogs and side panels load the first time they open; startup JavaScript 297 → 247 KB gzipped.
- Redesign step 1: the everyday windows, the menus and the panels are two files (`components/windows.ts`, `components/panels.ts`),
  fetched when the page is quiet after the first paint, so they still open at once. The harmony and transcription code loads when
  it is used. Startup JavaScript 271 → 237 KB gzipped, with the new icons and parts.
- #272: going back to a recently opened song skips validating and converting it again.
- #278: the library's "last practiced" tooltip is formatted on hover, removing a long task on the first Play.

Guards in CI (`perf` job): the bundle budget (`bun run bench:bundle`) and the perf gate's `anchor:3000-events` and
`reopen:2000-bars` metrics. The e2e bench stays report-only.

Tried and dropped (no measurable gain): preloading alphaTab and the music font, loading the SoundFont after the
first render, deferring MIDI generation on open (slower: the player needs it right away), passing a tighter
`firstChangedMasterBar` hint, and coalescing edits typed while a render is in flight (the worker already serialises
them; two-key bursts settled no sooner).

## Five people editing one song

Measured with `bench/coop.ts` (`bun run bench:coop`) on 2026-12-22, on the same kind of machine, against the local sync
server, so without internet delay. One editor is the app in headless Chromium; the other four are the app's own
connection code without a screen, as in a band everyone draws their own score. Each types bursts of 8 notes, 3 a second,
with 1.5 s between bursts: about 7 to 8 edits a second from the four bandmates together. Two of them work on the track the
measured editor has open. 300 bars × 8 tracks, or 1000 written bars × 8 tracks (about 2000 played). "Slow" is
`--cpu 4`. Times are median / p95. Phases last 30 s (300 bars) or 20 s; without a limit on the backlog, "before" would
be worse the longer the band types.

| Edit → on screen, ms                                |          before |       after |
| --------------------------------------------------- | --------------: | ----------: |
| 300 bars, bandmate's edit, only bandmates type      |     5911 / 7179 |   546 / 868 |
| 300 bars, bandmate's edit, all five type            |   16345 / 23397 |   555 / 881 |
| 300 bars, own key, all five type                    |    8824 / 13137 |   397 / 725 |
| 300 bars slow, bandmate's edit, only bandmates type |  93676 / 102756 | 1971 / 3406 |
| 300 bars slow, bandmate's edit, all five type       | 108703 / 117196 | 3038 / 4415 |
| 300 bars slow, own key, all five type               |   49341 / 98477 | 2009 / 2756 |
| 1000 bars, bandmate's edit, only bandmates type     |     tab crashed | 1938 / 3437 |
| 1000 bars, bandmate's edit, all five type           |     tab crashed | 2371 / 3145 |
| 1000 bars, own key, all five type                   |     tab crashed | 1736 / 2516 |

| Main thread, all five type          |      before |    after |
| ----------------------------------- | ----------: | -------: |
| 300 bars: ms per edit / % busy      |    153 / 99 |  75 / 66 |
| 300 bars slow: ms per edit / % busy |   702 / 100 | 113 / 96 |
| 1000 bars: ms per edit / % busy     | tab crashed | 111 / 88 |
| 300 bars: scores drawn / edits      |   279 / 279 | 75 / 284 |

| Everything else (not changed by the fix)                                              |    300 bars |   1000 bars |
| ------------------------------------------------------------------------------------- | ----------: | ----------: |
| server's own work on an edit, ms (in process, without network or the Workers runtime) | 0.14 / 0.24 | 0.28 / 0.42 |
| edit → local server → own echo, ms                                                    |     16 / 37 |    37 / 123 |
| one edit sent / one caret sent, bytes                                                 |   160 / 124 |   160 / 124 |
| everything on joining (snapshot), KB                                                  |        1816 |        5998 |
| join: open → song drawn, ms (one run)                                                 |        1293 |        2816 |
| catch up after about 500 / 330 missed edits, without drawing, ms (one run)            |         348 |        1394 |

In every run that finished, all five, a client that missed everything and one that joined last had the same, valid song.
Five real apps on this one machine (`--browsers 5`, five scores drawn on four cores) also ended with the same song.

What was wrong and what changed:

- Every bandmate's edit drew the whole score again, one drawing per edit. That took longer than the gap between two edits,
  so drawings queued without limit. Now they share drawings ([docs/22](22-shared-projects.md#remote-edits)), and the
  song's MIDI is made once the band pauses.
- A shared song of 1000 bars × 8 tracks didn't open at all for a bandmate: the app wrote it out beat by beat, over the
  2 MB song limit. (The 1000-bar "before" runs have that one fix, or there would be nothing to measure.)

What was still slow after that, drawing one edit of a very long song, is the next section.

## Typing in a long song

Measured with `bench/edit.ts` (`bun run bench:edit`) on 2026-12-23 on a Windows desktop PC that was doing other work too, so
the numbers don't compare with the tables above. Before and after ran in turns. Two runs, each the median of 5 edits, 8
tracks, one editor, in ms. "Blocked" is the longest main-thread task until the edit is drawn; 0 means none over 50 ms.

|                    | blocked, before |    after | drawn, before |    after | longest later task, before |    after |
| ------------------ | --------------: | -------: | ------------: | -------: | -------------------------: | -------: |
| 1000 bars, note    |        334, 308 |  93, 102 |      529, 514 | 162, 192 |                   179, 200 | 224, 307 |
| 1000 bars, new bar |        405, 446 | 170, 197 |      641, 664 | 278, 315 |                   183, 255 | 217, 206 |
| 300 bars, note     |          92, 95 |     0, 0 |      163, 164 |   54, 58 |                     52, 55 |   60, 64 |
| 300 bars, new bar  |        113, 133 |    0, 65 |      189, 213 |  80, 103 |                     66, 70 | 108, 111 |
| 25 bars, note      |            0, 0 |     0, 0 |        29, 29 |   14, 15 |                       0, 0 |     0, 0 |
| 25 bars, new bar   |            0, 0 |     0, 0 |        21, 21 |   17, 17 |                       0, 0 |     0, 0 |

(The 300-bar and 25-bar runs are from before the last step below, completing the hidden tracks one by one before the MIDI.)

Five people editing (`bench/coop.ts --secs 20`), same PC and day, one run each, median / p95 in ms:

| Edit → on screen                                |      before |     after |
| ----------------------------------------------- | ----------: | --------: |
| 300 bars, bandmate's edit, only bandmates type  |   333 / 506 |  89 / 187 |
| 300 bars, bandmate's edit, all five type        |   377 / 595 | 111 / 171 |
| 300 bars, own key, all five type                |   236 / 404 |  90 / 128 |
| 1000 bars, bandmate's edit, only bandmates type | 1085 / 1612 | 395 / 620 |
| 1000 bars, bandmate's edit, all five type       | 1417 / 2215 | 435 / 755 |
| 1000 bars, own key, all five type               | 1075 / 1407 | 277 / 534 |
| 1000 bars, a bandmate's new bar                 | 1093 / 1559 | 661 / 701 |

Where the time of one note went at 1000 bars (CPU profile, ms): MIDI 230, parsing the alphaTex 115, garbage collection 115,
encoding the score for the render worker 100, the song check 100 (250 ms after the edit), writing the alphaTex 29.

What changed:

- Only the tracks an edit changed are parsed (`player/scoreBuilder.ts`); the others are taken over from the last score. The
  tracks on screen come first, and the rest follow once the edit is drawn, one per task.
- The render worker gets the notes of the drawn tracks only.
- When making the MIDI takes over 60 ms, it waits for a 1.5 s pause in the typing. After a change to the bars
  themselves it doesn't wait, as the timeline and the bar list come from it. Playing, seeking or going to a bar makes it at once.
- The alphaTex is written from the bars the editor has already expanded.

This relies on how alphaTab 1.9.0 works inside, which it doesn't promise: tracks share nothing but the bars. A test compares
updated scores with freshly parsed ones, object by object, over random edits, and another fails when the alphaTab version
changes, saying what to check. At run time, anything unexpected ends in parsing the whole song and sending the whole score.

Still slow at 1000 bars: the MIDI is one task of about 200 to 300 ms, as alphaTab makes it for the whole song in one go; making it
per track would mean merging the results ourselves. The song check takes about 100 ms, 250 ms after an edit, and once more
inside an inserted bar.

## Big libraries

`bench/library.ts` (browser build): songs of 40 written bars × 4 tracks (236 kB of Song JSON) with 5 old revisions,
4-core Windows PC, median of 3, ms.

```bash
VITE_TEST_SONGS=1 bun run build:web && bun bench/library.ts
```

| Metric                                                  | 50 songs | 300 songs | 1000 songs |
| ------------------------------------------------------- | -------: | --------: | ---------: |
| reload → library list                                   |      258 |       785 |       2620 |
| one reading of the library                              |      116 |       667 |       2252 |
| longest frozen stretch while reading it, before → after |   65 → 0 |   381 → 0 |   1212 → 0 |
| rename a song                                           |      146 |       782 |       2259 |
| open a song                                             |       42 |        43 |         45 |
| a search keystroke                                      |       67 |        65 |         79 |
| save one edit                                           |       12 |        12 |         12 |
| JS heap after garbage collection (MB)                   |       12 |        16 |         28 |

The library is now read one record at a time, so the page stays responsive. The time itself still grows with the
library: each record holds the song's old revisions, and reading the list unpacks them all.

### Song summaries filling in

1000 songs (870 of 40 bars × 4 tracks, 20 of 200 bars × 8 tracks, 110 Guitar Pro files) without a summary
([09](09-storage.md#song-summaries)), browser build, 4-core Linux container, Chrome 159 without a display:

- About 26 songs a second; all of them within a minute. 196 kB in storage, read in 2 ms at the next start. With the
  Highway open, which takes every frame, 1.3 a second (drawn without a graphics card here).
- Frames at 60 Hz while they fill in and nobody touches the page: p95 17.5 ms, p99 37 ms, 10 of 600 over 34 ms. The
  longest task was 60–130 ms in different runs: reading a Guitar Pro file.
- While the list scrolls the work waits: p95 20–20.5 ms, the longest frame 22–25 ms, no long task (before this: 19.3 ms
  and 21.2 ms).
- `summaryOf` for 200 bars × 8 tracks: 0.6 ms in Chrome, 0.4 ms in Bun; 2000 bars: 3 ms.

## Long sessions

`bench/session.ts` (browser build) repeats in one page: open a song, loop and play, edit, undo, record a take, open and
close History. 300 cycles (6 minutes), counted after garbage collection:

|                                        | after 4 | after 100 | after 300 |
| -------------------------------------- | ------: | --------: | --------: |
| JS heap (MB)                           |      11 |      12.8 |      13.3 |
| DOM nodes                              |    3132 |      3379 |      3379 |
| running intervals / pending timeouts   |   4 / 0 |     4 / 0 |     4 / 0 |
| live observers / open sockets          |   6 / 0 |     6 / 0 |     6 / 0 |
| audio contexts not closed              |       2 |         2 |         2 |
| audio contexts in memory / audio nodes |  6 / 23 | 102 / 220 | 302 / 620 |
| event listeners                        |     246 |       342 |       542 |

The growth left is one closed context, its two nodes and one listener each time the recording input is opened.
Chromium keeps a closed `AudioContext` until the page goes (about 0.2–0.45 MB each in headless Chromium, also on a
blank page), so only reusing one context for the input would avoid it.

### The check looks only at changed bars

The song check now takes the schema's word for bars it has seen (`validateSnapshot`). `bench/edit.ts`, 1000 bars,
same PC, before and after in turns, ms (three runs each; one further run after was an outlier at 208 / 357):

| Insert a bar        |  before |   after |
| ------------------- | ------: | ------: |
| blocked until drawn | 161–166 | 109–111 |
| drawn after         | 236–243 | 179–184 |

Shared songs use the same check when they are rebuilt, so a bandmate's new bar checks each bar's schema once instead of
twice: main thread per such edit at 1000 bars 1293 ms before, 1137 ms after (`bench/coop.ts`, one run each, 5 edits).
