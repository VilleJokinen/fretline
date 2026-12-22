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

| Metric | local | slow |
|---|---:|---:|
| (same as the baseline so far) | | |
