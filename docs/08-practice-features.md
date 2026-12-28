# 08 — Practice features

The reason to build this instead of using an existing tab player.

## Loop practice

- Loop a bar range, a section (double-click its marker) or the whole song.
- A loop **pass** = one playthrough of the loop range. Passes are counted and shown (`pass 7`).
- The user can grade the pass that just finished with one key: `G` good / `B` bad. If they don't grade it, it's recorded as `ungraded`. Grading is optional, but it's what makes stats meaningful until pitch detection exists.
- A finished pass waits for its grade until the next pass finishes or the session ends, then goes into the log as one line (no `grade` field = ungraded). With grading turned off in settings, passes are logged as soon as they finish.
- Only full passes count: one that starts away from the loop start, or is interrupted by a seek or a loop change, is not recorded. Passes are recorded for library songs only; the built-in demos aren't in the data dir, so the MCP server couldn't read their stats.

## Speed trainer

Ramps tempo automatically while looping. Its settings are a sentence in the trainer's pop-up in the dock, and in Settings → Practice; both change the same values. What a song brings itself can be changed in the pop-up for as long as the song is open.

| Setting | Default | Source |
|---|---|---|
| Start speed | `meta.practice.startTempo` / song tempo, else 60 % | song, then user |
| Target speed | `meta.practice.targetTempo` / song tempo, else 100 % | song, then user |
| Step | `meta.practice.stepPercent`, else +5 % | |
| Advance rule | `every pass` \| `every N passes` \| `after N good passes` | user, default `after 2 good passes` if grading is on, else `every 2 passes` |
| On bad pass | `hold` \| `step back` | default `hold` |
| On target reached | `stop` \| `keep looping at target` \| `push +5 % beyond` | default `keep looping` |

Implementation: listen to the loop wrap, decide, set `playbackSpeed`, resync the clock. In alphaTab 1.9.0 `playerFinished` fires on every wrap while `isLooping` is on, and once at the range end when the app restarts each pass for the count-in, so both modes use the same hook. A grade arrives after its pass has wrapped, while the next pass is already playing. If that pass started less than 2 s ago (or is still counting in), the trainer's new speed applies at once and the pass restarts from the loop start; otherwise it applies at the next wrap. Either way a pass is never played at two speeds, and only passes played at the trainer's current speed count towards its next step. A manual speed change while training restarts the count from the new speed. The step is in percentage points of the song tempo (`+5 %` = +0.05 speed). The trainer is a pure state machine in `practice/speedTrainer.ts`:

```ts
type TrainerState = { speed: number; passesAtSpeed: number; goodAtSpeed: number; reachedTarget: boolean };
function onPass(state: TrainerState, grade: 'good' | 'bad' | 'ungraded', cfg: TrainerConfig): TrainerState
```

It's unit-tested without audio.

## Sessions

A **session** starts on the first play of an opened song, or the first play after ≥ 5 min idle, and ends after 5 min without playback, on song switch, or on app close. Opening a song without playing it doesn't create a session. A reload of the same song (edited outside the app) keeps the session.

## Stats model

### Event log (source of truth)

`stats/<songId>.jsonl`, append-only, one JSON object per line:

```jsonc
{"t":"2026-12-04T09:41:12.120Z","e":"session_start","rev":3}
{"t":"…","e":"pass","range":{"section":"riff","fromBar":1,"toBar":1},"speed":0.85,"bpm":119,"ms":1714,"grade":"good"}
{"t":"…","e":"speed","from":0.85,"to":0.9,"reason":"trainer"}
{"t":"…","e":"session_end","playedMs":612000}
```

Ranges are stored as **section + bar**, not ticks, so they survive tempo edits and are meaningful to Claude.

### Aggregates (computed on demand)

`get_practice_stats` (MCP) and the Progress panel compute:

```jsonc
{
  "song": { "id": "01J…", "title": "Low Tide Chug" },
  "totals": { "sessions": 9, "playedMinutes": 74, "lastPracticed": "2026-12-04" },
  "sections": [
    {
      "section": "riff",
      "passes": 212,
      "goodRate": 0.78,
      "maxCleanBpm": 152,          // highest BPM with ≥ 3 consecutive good passes
      "maxAttemptedBpm": 160,
      "trend7d": "+12 bpm",
      "badHotspots": [{ "fromBar": 3, "toBar": 3, "badRate": 0.41 }]
    }
  ],
  "suggestedFocus": ["riff bar 3 above 140 bpm"]
}
```

The app also wants the first thing to practise as data: `practiceFocus(stats)` in song-core gives `{ part, firstBar, lastBar, cleanBpm }`, or null when nothing is suggested. It is the worst hotspot of the part that is furthest behind: one without a clean run, else the one with the slowest. `part` is the section as the log names it, the bars are 1-based inside it, and `cleanBpm` is null without a clean run. `loadStats` in the app returns it as `focus`; `get_practice_stats` doesn't have it.

Aggregation is linear in log size. Logs are compacted when > 5 MB: old events are rolled into a `stats/<songId>.summary.json` and the newest ~1 MB of the log is kept.

- The summary holds per-UTC-day counts (sessions, played time, passes, good/bad per section and bar range, max BPM), each section's clean-BPM milestones (time + BPM each time `maxCleanBpm` rose) and its open run of good passes, so every aggregate above comes out the same after compaction. With `since`, compacted days count whole (day granularity); the raw tail is exact.
- One fold (`foldStats` in song-core) builds the summary and counts the live log, so the two can't drift apart.
- The app checks the size returned by each append. Compaction runs in the same write queue as appends: read log + summary, `planCompaction`, then the shell writes the new summary and drops the log's head, both atomically. `summary.through` is the newest event rolled in; the cut is placed so every kept event is newer, and readers skip log lines at or before it. A crash between the two writes therefore double-counts nothing, and the next compaction carries on.
- Readers (MCP server, Progress) read the log first, then the summary.

## The feedback loop with Claude

```mermaid
flowchart LR
    P[Practice<br/>loops + grades] --> S[(stats)]
    S --> G[get_practice_stats]
    G --> C[Claude]
    C -->|make_exercise / from_practice_stats| N[New targeted exercise]
    N --> P
```

Example: stats say "riff bar 3 falls apart above 140 BPM; bad passes cluster on the F#5 → D#5 change". Claude writes a 4-bar exercise isolating that chord change with a 110 → 150 trainer range, tags it `focus: riff-bar-3`, and opens it.

The MCP prompt `from_practice_stats` encodes this flow. The authoring guide ([13](13-authoring-guide.md#exercises)) tells Claude how to build good exercises.

## In the app

The Progress panel (`S`, `ProgressPanel.svelte`) shows, from the top:

- The clean speed of the song against the goal, with *all the way through* only when every part has a clean run.
- The goal, with *Change*: your own BPM, or back to the song's.
- The clean speed of each part, in the part's colour. The tooltip says how many passes and how many of them were good; the opened line adds the fastest speed tried and the weak bars. History is kept by the part's name, so two verses share it.
- One advice: the part that is furthest off, its bars that go wrong most, and how many of the last six passes there stumbled (`lately` in `practice/furthest.ts`). Its button loops those bars and starts the trainer at the speed it says.
- Sessions, time played, last time, and the passes of this session with where the trainer is.

A demo song keeps no history: *Make it my song* makes a copy that does.

## Practice goals (M4 stretch)

- Per song: a target BPM in Progress, and how close the song is to it (`maxCleanBpm / targetTempo`). The target is the user's own (set in Progress, stored as `goalBpm` in the song's `view.json`), else `meta.practice.targetTempo`. Progress uses the **slowest section with a clean run**, since the song is only as fast as its hardest part; per-section progress is listed too. `get_practice_stats` returns the same as `goal: { targetBpm, source: 'user' | 'song', cleanBpm, progress, sections }` (omitted without a target), computed by `goalProgress` in song-core.
- The last seven days: minutes per local day, today last (`lastWeek` in song-core, `app.week`; Home shows [this week](07-rendering-and-ui.md#home) from it), counted like the daily goal below and read just after the first paint. Without a daily goal only the logs of songs practised in that time are read.
- Daily minutes goal (*Set a daily goal* on Home, or Settings → Practice; 0 = off, the default), with today's minutes and a streak shown on Home. Minutes come from `session_end` events across all library songs, counted on the local day the session ended, plus the session in progress. Compacted history only has UTC days and is used as is. The streak counts days in a row that met the goal, ending today, or yesterday while today isn't met yet. No notifications, no nagging.

## Later: automatic grading (M6)

Pitch and onset detection on the guitar input could replace manual grading:

- Capture input from the audio interface (WebAudio `getUserMedia`, or native via Rust for lower latency).
- Onset detection plus monophonic pitch (YIN / CREPE-tiny); chords via chroma matching.
- Compare against expected notes in a ±50 ms window after latency compensation.
- High-gain distortion makes pitch detection hard. A clean DI signal is needed, which multi-effects units often can't output while also sending the processed sound over USB. Get this answered in a spike before committing.
