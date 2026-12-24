# 11 — Testing

## Pyramid

| Layer                                             | Tooling                                            | Runs                                        |
| ------------------------------------------------- | -------------------------------------------------- | ------------------------------------------- |
| Unit (song-core, practice state machines, clock)  | `bun test`                                         | every push                                  |
| Fixture / golden (validator + converter)          | `bun test`                                         | every push                                  |
| Round-trip (alphaTex → alphaTab parser, headless) | `bun test`                                         | every push                                  |
| MCP contract (tool schemas, responses)            | `bun test` with in-memory MCP client               | every push                                  |
| MCP over stdio (all tools, real process)          | `bun test` with the SDK stdio client               | every push                                  |
| Rust shell                                        | `cargo test`                                       | every push                                  |
| E2E UI (browser build: load, play, loop, import)  | Playwright, headless Chromium (`bun run test:e2e`) | every push (CI job `e2e`, not required yet) |
| E2E app (Tauri shell, MCP open)                   | WebdriverIO + `tauri-driver`                       | nightly / pre-release (not built yet)       |
| Performance                                       | custom bench scripts + Chrome tracing              | nightly + before release                    |
| Manual musical QA                                 | checklist below                                    | before every release                        |

`bun run test` (what CI runs) runs the test files in parallel, one worker per core, and then `perf.test.ts` on its own, so that its timings are not taken beside other work. A CPU-heavy test therefore gets a timeout with room for a shared core; the timeout only has to catch a hang.

## Fixtures (`packages/fixtures`)

```
fixtures/
├─ valid/
│  ├─ minimal.json
│  ├─ riff-drop-c-sharp.json
│  ├─ tuplets-and-dots.json
│  ├─ odd-meter-7-8.json
│  ├─ tempo-and-ts-changes.json
│  ├─ all-techniques.json
│  ├─ drums-all-pieces.json
│  ├─ seven-string.json
│  ├─ (long-2000-bars)           # generated in memory by fixtures/scripts/generate-long.ts
│  └─ claude-m0-*.json           # real Claude output from the M0 spike
├─ invalid/
│  ├─ E010-bar-too-long.json
│  ├─ E010-bar-too-short.json
│  ├─ E011-incomplete-triplet.json
│  └─ …                          # ≥ 1 per error code
└─ golden/
   ├─ riff-drop-c-sharp.atex     # expected converter output
   └─ …
```

Each invalid fixture carries its expectation inline:

```jsonc
{ "$expect": [{ "code": "E010", "path": "/sections/0/bars/0/tracks/gtr/beats" }], "format": "fretline.song", … }
```

The test asserts the exact codes and paths, not message text. That way messages can be improved without breaking tests.

**Golden tests:** converter output for valid fixtures is compared to `golden/*.atex`. Regenerate with `bun run test:update-golden` and review the diff in the PR. An alphaTab upgrade is the main reason goldens change.

**Real-model fixtures:** every Claude-generated song that broke something gets added to `valid/` or `invalid/` with the fix. Over time this becomes the best regression suite.

## Data from earlier releases

Updating must lose nothing. Each release since v0.6.0 has a fixture of what it saved, made by running that release's own code; a fixture is never rewritten.

- `apps/desktop/test/fixtures/upgrade/<tag>.json`: the browser build's library, settings, view state, stats, takes, backing clips and shared-song copy. After a release, add one with `bun apps/desktop/test/upgrade/generate.ts <tag>`. Checked by `test/upgrade.test.ts` and, in a real browser, `e2e/upgrade.e2e.ts`.
- `apps/desktop/src-tauri/tests/fixtures/upgrade-<tag>/`: desktop data folders (`src/upgrade_tests.rs`). Only needed again when the files on disk change.
- `apps/sync/test/fixtures/upgrade/v0.10.0.json`: a room's storage and an app's messages (`apps/sync/test/upgrade.test.ts`). `migrations.test.ts` runs the D1 migrations on a database with rows.

## Property-based tests

With `fast-check`:

- Random valid bars (random durations that sum to the bar length) always validate and always round-trip.
- `expand()` output length equals Σ(section bars × repeat) over the arrangement.
- `ticks(duration)` is additive and tuplet groups always sum to their nominal span.

## Damaged input

Every way a file or outside data gets into the app is tried with randomly damaged input: bytes cut, flipped, repeated and swapped; fields missing, of the wrong type, huge or negative. The app must open it or refuse it with a message a person understands. It must not hang, take memory without bound, crash, change another song or save something it can't open again.

The seeds are the files in `packages/fixtures`, files the app writes from them, the audio fixtures and the small SoundFont alphaTab ships. Nothing is downloaded.

| Where                                          | What it damages                                                                                                                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/desktop/test/damaged/imports.targets.ts` | Guitar Pro (`.gp`, and noise behind a `.gp3`–`.gp5`, `.gpx` header), MusicXML and `.mxl`, alphaTex, Song JSON: song summary, import check, playback, editable copy, export       |
| `apps/desktop/test/damaged/data.targets.ts`    | song bundles, library backups, takes and backing indexes, spool, peaks, WAV and FLAC takes, SoundFonts, settings, view state, practice stats, commands from Claude, invite links |
| `apps/sync/test/damaged.targets.ts`            | messages to the sync server, shared songs and take details it is sent, snapshots and messages the app gets back                                                                  |
| `apps/desktop/src-tauri/src/damaged_tests.rs`  | backing audio (WAV, FLAC, MP3, Ogg, M4A) and take audio through the desktop's decoders                                                                                           |

A small number of cases runs with `bun test` (about 15 seconds) and `cargo test`. The long run:

```bash
bun run test:damaged                  # 40 times the cases, several minutes
cd apps/desktop/src-tauri
DAMAGE_SCALE=1000 cargo test --release damaged
```

Cases are made from a fixed seed, so a run repeats. A failure names its target and case number; run that one alone with `DAMAGE_ONLY=<target>:<case>` (with the same `DAMAGE_SCALE`). `DAMAGE_SEED=<n>` tries other damage. Each TypeScript case has 10 s (`DAMAGE_LIMIT_MS`), each Rust case 20 s. The TypeScript cases run in a worker (`packages/fixtures/damage/`), which is stopped on a hang.

When a case fails, fix it where the data comes in and add a small test of that case next to the reader's other tests. Don't refuse files that open and work today.

Not covered: real `.gp3`–`.gp5` and `.gpx` files (there are none to start from), and the browser's own audio decoder (backing tracks in the browser build).

## MCP contract tests

- Spin up the server with an in-memory transport and a temp `FRETLINE_HOME`.
- For each tool: valid call → expected `structuredContent` shape; invalid call → `isError` with diagnostics.
- Concurrency: two `update_song` calls with the same `baseRevision` → exactly one succeeds.
- Path safety: ids like `../../etc`, `CON`, overly long strings → rejected, nothing written outside the temp dir.
- Snapshot the tool list (names, descriptions, input schemas) so description changes show up in PR review. They're the model's manual.

## E2E

### Browser build (Playwright)

`apps/desktop/e2e/*.e2e.ts`, run with `bun run test:e2e` (first time: `bunx playwright install chromium`). Playwright builds the app and serves it with `vite preview`; the browser build uses the bundled fixtures as its library and IndexedDB for imports. It is built with `VITE_TEST_SONGS=1`, which lists the technique-sheet test songs (fixtures with no difficulty); release builds hide them unless Settings → General → Developer → Show test songs is on. It covers:

- every bundled example renders with no page or console errors;
- library search, import (valid; invalid and unsupported files refused with a message), persistence across reload, removal;
- play / pause (Space) / stop, speed, zoom, loop toggle, looping a section at 50 %;
- settings dialog (theme persists across reload; every section fits the dialog at the 1024×640 minimum window with nothing spilling sideways) and the stats panel;
- the window around the tab (`shell.e2e.ts`): the rows and the card, the song's menu and Share, the view control, where messages go, and that the tab doesn't jump when the card gets wider or narrower;
- tablet and phone layouts (`responsive.e2e.ts`): at widths from 320 to 1440 px no control is clipped or off screen, and touch targets are at least 44 px.
- accessibility (`a11y.e2e.ts`): axe-core (WCAG 2.1 A and AA) in both themes on Play, Edit (and its track menu), Tracks, the stats panel, every Settings section, the New song, Song info, Shortcuts, command palette and Pro upgrade dialogs and the library row menu; on the desktop also Mix, Welcome, the editor's properties, Track setup and Harmonize; at phone size the library drawer, player, ⋮ menu, Mix and Settings; plus keyboard checks (skip link, Tab order, dialogs return focus, the score is a focusable region; `windows.e2e.ts` checks that Settings opens with the focus on the open section and that no control is lost behind a window's buttons, `forced-colors.e2e.ts` a Windows contrast theme, and `loading.e2e.ts` what keys and buttons do while a window or menu is still loading or doesn't come). Theme contrast is also unit-tested (`theme.test.ts`), and `tokens.test.ts` fails on a raw colour, a text under 12 px or an undefined colour name in a component.
- exporting (`export.e2e.ts`, docs/03#exported-formats): own songs and demos in every format with requests to other servers blocked, the exported Guitar Pro file imported again, and an export with no connection from the offline copy of the app.
- co-op editing with accounts (`coop.e2e.ts`, docs/28, docs/29), one browser context per account or device: sign-in with an emailed code, making a band room (refused without Bands), an invited account joining, live edits converging, a removed member keeping a personal copy, handing the room over, read-only once the owner's Bands has lapsed (and editable again after renewing), and sign out everywhere ending a second device's access;
- a band's first time (`band-start.e2e.ts`, docs/29): the Start a band dialog explains sharing, signs the owner in inside it, shows Bands with its price, then shares; the invite dialog copies a group-chat message; a bandmate with nothing set up opens the link in a fresh browser, sees who invited them to which song, gives a name, signs in there and joins. `SCREENSHOTS=<dir>` saves each step;
- buying the plan (`plans.e2e.ts`, docs/31): Get Pro opens the checkout with the account id, Restore purchase finds nothing, then picks up a purchase recorded on the server, and the Pro gate (switched on in the test) opens;
- shared songs (`shared.e2e.ts`, docs/22): carets, undo of your own change only, shared takes, history restore, notes on bars, copies.

The last three need the local sync server. `playwright.config.ts` starts it (`e2e/sync-server.ts`: `wrangler dev` with accounts, the dev mail transport and a throwaway local D1 database) in CI, and locally with `E2E_SYNC=1`:

```sh
cd apps/desktop
E2E_SYNC=1 bunx playwright test e2e/coop.e2e.ts e2e/shared.e2e.ts
```

The tests read sign-in codes from the server's log and set Bands (and clear the mail rate limits) in its local database with `wrangler d1 execute --local` (`e2e/sync.ts`). Each run uses new email addresses.

The app exposes itself as `window.fretline`, which the tests read for state instead of scraping the score.

### Tauri shell (planned)

Using `tauri-driver` + WebdriverIO, on Windows in CI. Only step 5 below is not already covered by the browser E2E:

1. Launch with temp `FRETLINE_HOME` containing fixtures.
2. Open `riff-drop-c-sharp`, assert rendered (alphaTab `postRenderFinished` fired; a known DOM/canvas marker exists).
3. Play 2 s, assert `playerPositionChanged` advanced.
4. Set loop on section, speed 50 %, assert range and speed applied.
5. Drop a command file into `runtime/commands/`, assert the app switches song within 1 s.

Audio output isn't asserted in CI. It's checked in manual QA.

## Performance tests

- `bench/convert.ts`: conversion and validation timings on the generated 2000-bar song and the doc 03 example. `packages/song-core/test/perf.test.ts` checks the doc 04 targets without depending on the machine: the 2000-bar case is timed back to back with a calibration workload (JSON.parse of the same song) and fails above 3× its ratio in `bench/baseline.json`, which catches an algorithmic slowdown on any machine, busy or not; the small doc 03 example keeps its absolute 5 ms target, which has ~10× headroom even overloaded. `PERF_STRICT=1` also asserts the doc 04 targets in milliseconds (run on the reference PC before a release). Medians are logged. Fixed millisecond budgets otherwise live in the perf gate below, not in `bun test`; CPU-heavy unit tests get a timeout that only has to catch a hang. The regression gate is `bench/perf-gate.ts`, below.
- `bench/perf-gate.ts` (`bun run bench:gate`, CI job `perf`): fails on > 20 % regression. Metrics: validation and conversion of the 2000-bar song, and the playback clock's anchor (`AnchorEstimator`, read on every position event) over 3000 events, and reopening the 2000-bar song (the cached `prepare`). In CI it measures the checkout and the PR base side by side in the same process, alternating round by round, so runner speed and noise cancel out (shared runners varied ~35 % in speed between runs, which made a stored baseline unusable there). Locally it compares against `bench/baseline.json`, stored as ratios to a calibration workload (`bun run bench:update` rewrites it; the local baseline is only meaningful on the machine it was generated on). Each metric is the best of several rounds of medians, and a failure is re-measured twice before it counts.
- `apps/desktop/scripts/bundle-size.ts` (`bun run bench:bundle`, CI job `perf`): builds the web app and checks the JavaScript a cold start loads (the entry chunk and the score player with alphaTab, gzipped) against `bench/bundle-budget.json` with 10 % headroom, that alphaTab is bundled once, and that on-demand modules (ONNX Runtime, SpessaSynth, score import) stay out of the startup chunks. Byte counts don't vary between runs, so it can't be flaky. `bun run bench:bundle --update` rewrites the budget after an intended change.
- `bench/e2e.ts` (`bun run bench:e2e`, report only): the web build in headless Chromium, served like GitHub Pages serves it (gzip, short cache). Cold start → library visible, first render and SoundFont ready, bytes fetched; first playback sound; opening a 200-bar × 4-track and a 300-bar × 8-track song; an edit's keystroke → re-render on the 300-bar song; 10 s of playback (long tasks, rAF gaps); JS heap. `--net <Mbit/s>` and `--cpu <n>` throttle the network and CPU; `--profile out.cpuprofile` saves a CPU profile of the playback window. Compare before/after on the same machine; it is not the reference PC or WebView2. The numbers before the M5 performance pass are in [perf-baseline.md](perf-baseline.md).
- `bench/edit.ts` (`bun run bench:edit`, report only): one person typing notes and inserting bars in a long song (`--bars`, 1000 × 8 tracks by default): the longest main-thread task until the edit is drawn, the longest one after it, and the time until it is on screen. `--split` divides the time over parsing, MIDI and the rest from a CPU profile. Numbers in [perf-baseline.md](perf-baseline.md#typing-in-a-long-song).
- `bench/coop.ts` (`bun run bench:coop`, report only, takes a few minutes): five people editing one shared song against the local sync server, one of them the web build in headless Chromium and the others the app's own connection code without a screen. Edit → on a bandmate's screen, own key → screen, main-thread time per edit, the server's own time, message sizes, joining and catching up, and whether all five end with the same song (the run fails if not). `--bars 300|1000`, `--secs`, `--cpu <n>`, `--browsers 5` for five real apps, `--dist` to measure an older build. Numbers in [perf-baseline.md](perf-baseline.md#five-people-editing-one-song). A five-client convergence test without timing runs in `bun test` (`apps/sync/test/client.test.ts`).
- `bench/playback-trace`: 60 s playback with Chrome tracing enabled (WebView2 supports remote debugging). Parse frame times and long tasks, then assert p99 < 8 ms on the reference PC. Nightly runs only report the numbers (CI runners are noisy). Release checks must pass on the reference PC.

## Manual musical QA checklist (pre-release)

- [ ] Drop C# song: tuning badge correct; open strings sound C#.
- [ ] Palm mute, let ring, bends, slides, vibrato, harmonics all **visible** and **audible**.
- [ ] Triplets and dotted rhythms sound right against the metronome.
- [ ] 7/8 bar: metronome accents and count-in match the meter.
- [ ] Tempo change mid-song: cursor stays locked to audio.
- [ ] Loop a section at 50 %, 100 %, 150 % for 5 min each: no drift, no clicks at the loop point beyond expected note-offs.
- [ ] Speed trainer ramps and holds as configured.
- [ ] Latency calibration: visual flash and click aligned after calibration.
- [ ] Claude Desktop: create → open flow works with the app open **and** closed.
- [ ] Import a real GP file: renders and plays.
