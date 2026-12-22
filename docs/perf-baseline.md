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

| Metric | What | local | slow |
|---|---|---:|---:|
| `libraryVisible` | navigation → first library row | 549 | 2633 |
| `firstRender` | navigation → first song shown (cold start) | 926 | 3260 |
| `soundFontReady` | navigation → SoundFont loaded | 999 | 3746 |
| `startupKB` | bytes over the wire until the first song is shown and playable, workers included | 2263 | 2263 |
| `firstSound` | Play pressed as soon as the song shows → the cursor moves | 12 | 33 |
| `open200` | open a 200-bar × 4-track song → rendered | 273 | 925 |
| `open300` | open a 300-bar × 8-track song → rendered | 436 | 2107 |
| `edit300` | keystroke → re-render, fret edit in bar 101 of the 300-bar song | 320 | 1698 |
| `switchSmall` | open a small song after a long one | 44 | 211 |
| `reopen200` | open the 200-bar song again | 242 | 1135 |
| `longTasks` / `longTaskMs` | main-thread tasks > 50 ms during 10 s of playback | 0 / 0 | 6 / 444 |
| `frameP99` / `frameMax` | rAF frame gaps during playback | 16.8 / 33 | 83 / 200 |
| `heapMB` | JS heap after the run (main thread) | 165 | 43 |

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

| Metric | baseline local | after local | baseline slow | after slow |
|---|---:|---:|---:|---:|
| `libraryVisible` | 549 | 470 | 2633 | 2557 |
| `firstRender` | 926 | 822 | 3260 | 2918 |
| `soundFontReady` | 999 | 859 | 3746 | 3256 |
| `startupKB` | 2263 | 2216 | 2263 | 2216 |
| `firstSound` | 12 | 5 | 33 | 30 |
| `open200` | 273 | 215 | 925 | 753 |
| `open300` | 436 | 400 | 2107 | 1311 |
| `edit300` | 320 | 192 | 1698 | 1025 |
| `switchSmall` | 44 | 30 | 211 | 367 |
| `reopen200` | 242 | 138 | 1135 | 827 |
| `heapMB` | 165 | 101 | 43 | 67 |

What changed, with each PR's own before/after numbers:

- #257: the reverb's impulse response and the history/notes date formatters are made on first use, not at startup.
- #261: alphaTab is bundled once (score import no longer loads a second 1.2 MB copy); CI checks the startup bundle size.
- #264: an edit is drawn before the song's MIDI is regenerated (about half of an edit's cost on a long song).
- #267: the playback clock's anchor keeps its samples sorted instead of sorting up to 4000 of them per position event
  (about 0.85 s of main-thread time per 10 s of playback at 4× CPU slowdown).
- #269: dialogs and side panels load the first time they open; startup JavaScript 297 → 247 KB gzipped.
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

| Edit → on screen, ms | before | after |
|---|---:|---:|
| 300 bars, bandmate's edit, only bandmates type | 5911 / 7179 | 546 / 868 |
| 300 bars, bandmate's edit, all five type | 16345 / 23397 | 555 / 881 |
| 300 bars, own key, all five type | 8824 / 13137 | 397 / 725 |
| 300 bars slow, bandmate's edit, only bandmates type | 93676 / 102756 | 1971 / 3406 |
| 300 bars slow, bandmate's edit, all five type | 108703 / 117196 | 3038 / 4415 |
| 300 bars slow, own key, all five type | 49341 / 98477 | 2009 / 2756 |
| 1000 bars, bandmate's edit, only bandmates type | tab crashed | 1938 / 3437 |
| 1000 bars, bandmate's edit, all five type | tab crashed | 2371 / 3145 |
| 1000 bars, own key, all five type | tab crashed | 1736 / 2516 |

| Main thread, all five type | before | after |
|---|---:|---:|
| 300 bars: ms per edit / % busy | 153 / 99 | 75 / 66 |
| 300 bars slow: ms per edit / % busy | 702 / 100 | 113 / 96 |
| 1000 bars: ms per edit / % busy | tab crashed | 111 / 88 |
| 300 bars: scores drawn / edits | 279 / 279 | 75 / 284 |

| Everything else (not changed by the fix) | 300 bars | 1000 bars |
|---|---:|---:|
| server's own work on an edit, ms (in process, without network or the Workers runtime) | 0.14 / 0.24 | 0.28 / 0.42 |
| edit → local server → own echo, ms | 16 / 37 | 37 / 123 |
| one edit sent / one caret sent, bytes | 160 / 124 | 160 / 124 |
| everything on joining (snapshot), KB | 1816 | 5998 |
| join: open → song drawn, ms (one run) | 1293 | 2816 |
| catch up after about 500 / 330 missed edits, without drawing, ms (one run) | 348 | 1394 |

In every run that finished, all five, a client that missed everything and one that joined last had the same, valid song.
Five real apps on this one machine (`--browsers 5`, five scores drawn on four cores) also ended with the same song.

What was wrong and what changed:

- Every bandmate's edit drew the whole score again, one drawing per edit. That took longer than the gap between two edits,
  so drawings queued without limit. Now they share drawings ([docs/22](22-shared-projects.md#remote-edits)), and the
  song's MIDI is made once the band pauses.
- A shared song of 1000 bars × 8 tracks didn't open at all for a bandmate: the app wrote it out beat by beat, over the
  2 MB song limit. (The 1000-bar "before" runs have that one fix, or there would be nothing to measure.)

Still slow: one drawing of the 1000-bar song blocks the main thread for up to about 0.9 s, and a new bar anywhere up to
1.7 s, because the whole score is parsed and handed to the render worker each time. Pointing out the first changed bar for bandmates' edits made
no measurable difference.
