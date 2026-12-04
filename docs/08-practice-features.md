# 08 — Practice features

The reason to build this instead of using an existing tab player.

## Loop practice

- Loop a bar range, a section (double-click its marker) or the whole song.
- A loop **pass** = one playthrough of the loop range. Passes are counted and shown (`pass 7`).
- The user can grade the pass that just finished with one key: `G` good / `B` bad. If they don't grade it, it's recorded as `ungraded`. Grading is optional, but it's what makes stats meaningful until pitch detection exists.

## Speed trainer

Ramps tempo automatically while looping.

| Setting | Default | Source |
|---|---|---|
| Start speed | `meta.practice.startTempo` / song tempo, else 60 % | song, then user |
| Target speed | `meta.practice.targetTempo` / song tempo, else 100 % | song, then user |
| Step | `meta.practice.stepPercent`, else +5 % | |
| Advance rule | `every pass` \| `every N passes` \| `after N good passes` | user, default `after 2 good passes` if grading is on, else `every 2 passes` |
| On bad pass | `hold` \| `step back` | default `hold` |
| On target reached | `stop` \| `keep looping at target` \| `push +5 % beyond` | default `keep looping` |

Implementation: listen to the loop wrap (`playerFinished` with `isLooping`, verify event semantics in pinned version), decide, set `playbackSpeed`, resync the clock. The trainer is a pure state machine in `practice/speedTrainer.ts`:

```ts
type TrainerState = { speed: number; passesAtSpeed: number; goodAtSpeed: number; reachedTarget: boolean };
function onPass(state: TrainerState, grade: 'good' | 'bad' | 'ungraded', cfg: TrainerConfig): TrainerState
```

It's unit-tested without audio.

## Sessions

A **session** starts on first play after ≥ 5 min idle or on opening a song, and ends after 5 min idle, on song switch, or on app close.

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

`get_practice_stats` (MCP) and the in-app stats panel compute:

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

Aggregation is linear in log size. Logs are compacted when > 5 MB: old events are rolled into a `stats/<songId>.summary.json` and the tail is kept.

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

## Practice goals (M4 stretch)

- Per song: target BPM with a progress bar (`maxCleanBpm / targetTempo`).
- Daily minutes goal, with a streak shown in the library header. No notifications, no nagging.

## Later: automatic grading (M6)

Pitch and onset detection on the guitar input could replace manual grading:

- Capture input from the audio interface (WebAudio `getUserMedia`, or native via Rust for lower latency).
- Onset detection plus monophonic pitch (YIN / CREPE-tiny); chords via chroma matching.
- Compare against expected notes in a ±50 ms window after latency compensation.
- High-gain distortion makes pitch detection hard. A clean DI signal is needed, which multi-effects units often can't output while also sending the processed sound over USB. Get this answered in a spike before committing.
