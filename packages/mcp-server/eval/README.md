# Song-quality eval

Measures how good the songs are that Claude writes through the Fretline MCP server, so changes to the
format spec, authoring guide (`docs/13`), tool descriptions and validator warnings can be judged by
results rather than by feel. Generation speed is deliberately not measured.

It spends real API money through the logged-in `claude` CLI: about $0.2 per Sonnet run, $0.4 per Opus
run (more for the full-song case), and about $0.1 per judged song.

```sh
# 1. Write songs: every case in cases.json, headless Claude Code against this working tree's server.
bun packages/mcp-server/eval/run.ts --label after --models sonnet,opus --jobs 6
# 2. Optional: blind LLM judge (scores 1–10 plus the 3 worst problems per song).
bun packages/mcp-server/eval/judge.ts after
# 3. Compare labels.
bun packages/mcp-server/eval/score.ts baseline after [--detail]
```

Each run gets its own `FRETLINE_HOME` under `eval/out/<label>/<case>__<model>__<n>/` (ignored by git),
with the transcript, the library and `judge.json`. Claude only gets the `mcp__fretline__*` tools.

The server runs from this working tree, so don't edit `src/` or `song-core` while a run is going. To
measure a baseline of another commit, check it out in a separate worktree and run from there.

## What is scored

- **Adherence** (`cases.json` `expect`): tuning, tracks, techniques, length, tempo, meter, instrument
  sound, key, practice tempos, and for the edit case that the original sections survive.
- **Heuristics**: kick/bass and kick/guitar lock, bass on the chord root and below the harmony, chord
  labels vs notes, notes in key, backbeat and timekeeping, crash on section starts, drum limb limits,
  muddy distortion chords, bar variety and a clean ending. They are context-free, so read them per case
  (a reggae one-drop should have a low kick/bass number).
- **Judge**: a blind Opus review of a text tab rendering against the request. Its `problems` lists are
  where most of the authoring-guide rules came from; read them with `--detail` or in `judge.json`.

One run per case is noisy (the judge differs by about ±1 between two runs of the same case), so
compare means over the whole set, or use `--runs 2`.

## Results

2026-12-04, 16 cases, one run each (Sonnet baseline run twice). Baseline = `main` before the guide
rewrite; after = the guide's band, arrangement and exercise rules, the pre-save checklist, `W110`/`W112`,
and warnings listed in write results.

| | Sonnet before (2 runs) | Sonnet after | Opus before | Opus after |
|---|---:|---:|---:|---:|
| judge overall (1–10) | 4.94 / 4.80 | 5.69 | 5.69 | 6.00 |
| judge arrangement | 4.00 / 3.80 | 5.00 | 4.63 | 5.44 |
| judge guitar | 4.88 / 4.73 | 5.69 | 5.63 | 6.00 |
| judge fit | 6.69 / 6.33 | 7.00 | 7.25 | 7.50 |
| adherence | 97 % / 96 % | 99 % | 99 % | 99 % |
| guitar onsets on a kick | 0.29 / 0.35 | 0.49 | 0.35 | 0.51 |
| distinct bars (variety) | 0.56 / 0.52 | 0.76 | 0.45 | 0.76 |
| cost per run | $0.19 | $0.37 | $0.42 | $0.66 |

Songs got longer and more varied, so they cost about twice as much to write. Remaining faults the judge
still names most: little melody in fingerpicked parts, drum feel not matching the guitar's subdivision
(straight 8ths under triplets; addressed in the guide after this run, not yet measured), and choruses
that don't lift.
