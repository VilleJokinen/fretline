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

## Backing parts for an existing song (`part-*` cases)

Six cases (docs/21, H5) seed the library with a fixture, some without a track (`drop`), and ask Claude
to add one part: bass on a pop-rock song, a gallop riff and a 7/8 riff, keys, a clean rhythm guitar on
a backing track, and drums. `--via-prompt` sends the `add_part` prompt's text instead of the plain
request (what the user gets by picking the prompt in their client):

```sh
bun packages/mcp-server/eval/run.ts --label parts --cases part-bass-rock,part-bass-gallop,part-bass-7-8,part-keys,part-gtr-backing,part-drums --models sonnet,opus --via-prompt
```

They are scored on: exactly one new track of the asked kind, the seed's tracks and bar count unchanged,
the part playing in at least 75 % of bars, and `partFitsChord` (share of the part's on-beat notes that are
chord tones of the seed's chords: its labels, else `analyzeHarmony`'s inferred ones; low on single-note
riffs, where inferred chords are unsure). The judge is told that only the new track is Claude's and
scores that part in the song.

## What is scored

- **Adherence** (`cases.json` `expect`): tuning, tracks, techniques, length, tempo, meter, instrument
  sound, key, practice tempos, for the edit case that the original sections survive, and for the
  `part-*` cases that the user's tracks survive.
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

### Round 2 (2026-12-05)

Guide rules for a hook written first, fingerpicked melody (melody first, top note moves every bar),
a concrete chorus-lift recipe, drums on the guitar's subdivision, and descriptions that match the
notes. New heuristics: `melodicBars` (guitar bars whose top line has 3+ pitches) and `chorusLift`
(onsets per bar, chorus ÷ verse).

| | Sonnet round 1 | Sonnet round 2 (2 runs) | Opus round 1 | Opus round 2 |
|---|---:|---:|---:|---:|
| judge overall | 5.69 | 5.63 / 5.73 | 6.00 | 6.19 |
| judge arrangement | 5.00 | 5.25 / 5.00 | 5.44 | 5.75 |
| judge rhythm section | 5.69 | 5.75 / 5.47 | 5.88 | 6.44 |
| folk 6/8 (the melody case) | 5 | 6 / 6 | 5 | 6 |
| chorusLift | 0.90 | 0.99 / 0.87 | 0.94 | 0.96 |

The targeted cases moved (folk 5 → 6, backing track and full song up by about 1 for Opus), but the
whole-set change is within run-to-run noise for Sonnet. Guide text seems to be near its ceiling; the
next gains likely need tooling, e.g. a `review_song` tool that renders the song as text tab with
per-bar facts (top line, kick/guitar overlap, repeats) for Claude to self-critique before saving.

### Round 3: self-review before saving (2026-12-05)

A `review_song` tool shows a song as rhythm grids per bar and track, the guitar's top line and bass by
name, facts per section and flags. Round 3 told Claude to review every draft before `create_song`
(46 of 48 runs did; about half changed the song after the review). Baseline = round 2.

| | Sonnet round 2 (2 runs) | Sonnet + review (2 runs) | Opus round 2 | Opus + review |
|---|---:|---:|---:|---:|
| judge overall | 5.63 / 5.73 | 5.44 / 5.31 | 6.19 | 6.07 |
| judge arrangement | 5.25 / 5.00 | 4.94 / 4.75 | 5.75 | 5.20 |
| bassFitsChord | 0.79 / 0.79 | 0.81 / 0.81 | 0.73 | 0.79 |
| cost per song | $0.40 | $0.40 | $0.77 | $0.88 |

No gain: scores fell slightly (within noise for Sonnet), and fixing flags seems to trade arrangement
ideas for mechanical fixes. So the tool ships for reviewing or editing an existing song, and the
default writing flow stays as in round 2. A different shape may still help (e.g. reviewing only the
flags with no grids, or a review by a second model), but this one doesn't.

Note found in round 4: Claude Code shows a tool's `structuredContent` to the model instead of its text
when both are set, so in round 3 Claude saw the flags as JSON but never the grids. Text-first tools
(`review_song`, `critique_song`) now return text only.

### Round 4: critique and revise after saving (2026-12-06)

`critic.ts` copies a finished label, has a critic write a producer's critique of each song (three
changes to hook, groove and shape, from the text tab and grids) and resumes the writer's own session
(`--fork-session`) to apply it. `pairwise.ts` asks a blind judge which of two versions is better, twice
with the order swapped (vote −4…+4), which is less noisy than comparing two 1–10 scores.

| experiment (vs its own first draft) | revised preferred | draft preferred | even |
|---|---:|---:|---:|
| Opus critic, 16 cases × 2 models | 29 | 2 | 1 |
| writer critiques itself from the same brief, 16 runs | 14 | 1 | 1 |
| head to head: Opus critic vs self-critique, 16 runs | 9 | 7 | 0 |

A second model adds little over the brief and costs about 3× per song, so the brief ships as the
`critique_song` tool, which `create_song` points to as the next step. Shipped flow, 10 cases × 2 models,
against round 2 (`iter2`):

| | Sonnet | Opus |
|---|---|---|
| revised after the critique | 8 of 10 | 7 of 10 |
| final vs its own draft (final–draft–even) | 7–0–3 | 5–1–4 |
| final vs round 2 (final–round 2–even) | 6–4–0, mean vote +0.1 | 7–2–1, mean vote +1.2 |
| cost per song (round 2) | $0.58 ($0.44) | $0.90 ($0.77) |

Same-code noise for this comparison (round 2 vs its rerun, Sonnet) was 6–4. A first version that also
said "then critique_song" in the server instructions and the tool description made the first drafts
worse (they lost 3–14 to round 2), as if Claude wrote a quicker draft knowing a revision would come;
so the revision step is announced only in `create_song`'s result.
