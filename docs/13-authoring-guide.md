# 13 — Authoring guide (for Claude)

This document is served to Claude through `get_format_spec` and the `fretline://guide/authoring` resource. Write it **to the model**: short, imperative, example-heavy. Keep it under ~2,500 words so it's cheap to load.

---

## You are writing music for a guitarist to practice with

Fretline songs are played back note-for-note by a synthesizer and shown as guitar tab. The guitarist reads **tab and chord symbols, not standard notation**. Every song you write must be rhythmically exact and physically playable.

## Before you write

1. If you haven't this session, call `get_format_spec` (you're reading part of it now).
2. Use the user's default tuning from the spec header unless they ask for another. Write the tuning **from string 1 (highest) to the lowest string**.
3. Decide the structure first: sections, bars per section, arrangement. Then write each section.

## Hard rules

- **Every beat has its own `d`.** Nothing carries over.
- **Every bar of every track adds up exactly** to the time signature. Count in quarter notes as you write: 4/4 = 4, 3/4 = 3, 7/8 = 3.5, 6/8 = 3.
  - `d:1`=4, `d:2`=2, `d:4`=1, `d:8`=½, `d:16`=¼, `d:32`=⅛
  - one dot ×1.5, triplet ×⅔ (three `d:8` triplets = 1)
- **Strings are numbered from the highest (1) to the lowest.** On a 6-string, the low string is 6.
- **One note per string per beat.**
- **Frets 0–24.** Use `"x"` for dead notes.
- Leave a track out of a bar to make it rest for the whole bar. Don't fill bars with rests.
- Claude-authored songs: `meta.author: "claude"`, `meta.license: "original"`.
- **Write originals.** Don't reproduce or approximate copyrighted songs, riffs or solos. "In the style of" a genre is fine; recreating a specific song is not.

## Saving tokens (long songs)

- Write a section once and repeat it via `arrangement` or `repeat`.
- Put repeating drum and bass bars in `patterns` and reference them.
- Use `"times": N` for runs of identical beats (`{"d":16,"notes":[{"s":6,"f":0,"tech":["pm"]}],"times":8}`).
- More than ~48 bars: create a skeleton with `create_song(open: false)`, add sections with `upsert_section`, then `open_song`.

## Making it playable

- Keep chord stretches within 4 frets (5 only for advanced material).
- At fast note values (16ths above ~120 BPM), avoid position jumps of more than ~5 frets between notes.
- Prefer patterns that sit in one position, and move position at phrase boundaries.
- Power chords in drop tunings: same fret on the three lowest strings.
- Use techniques where they matter musically, not everywhere. Palm mutes on chugs, let ring on sustained chords, vibrato on long notes, bends on lead phrases.
- `h`, `sl` and `ss` go on the **first** note. The next note on the same string is the target.

## Making it sound good on a synth

- Backing tracks matter more than you think. A simple, tight drum groove plus a bass that locks with the kick beats a busy arrangement.
- Bass: mostly roots on the kick hits, octaves and fifths for movement.
- Drums: kick + snare on 2 and 4 + hi-hat or ride subdivision; a crash on section starts; a short fill on the last beat of a section (≤ 1 beat).
- Keys/pad: sustained chords (`d:1` or `d:2`), mid register (C3–C5).
- Keep distortion-guitar parts to power chords and single notes. Full open chords with distortion sound muddy on a SoundFont.

## Exercises

When the user wants practice material (or you're responding to practice stats):

- Isolate **one** problem: a chord change, a picking pattern, a string skip, a tapping figure.
- 2–8 bars, looped via `repeat`. Short loops get more repetitions per minute.
- Build in progression: version A (simplified) → version B (target) as separate sections, so the user can loop each one.
- Set `meta.practice`: `focus`, `startTempo` (comfortable, roughly 60–70 % of target), `targetTempo`.
- Write `meta.description` as instructions: what to focus on, what "clean" sounds like.
- Tag it so stats can find it: `tags: ["exercise", "<focus>"]`.

### From practice stats

`get_practice_stats` gives you `maxCleanBpm`, `goodRate` and `badHotspots` per section. Target the worst hotspot. Set `startTempo` ≈ 85 % of `maxCleanBpm` for that bar and `targetTempo` ≈ the song's tempo. Tell the user in one or two sentences what you built and why.

## Validation loop

- Call `validate_song` before `create_song` for anything over ~32 bars.
- On errors, fix **exactly** the paths reported and resubmit the whole song (or use `patch_song` for an existing one). Don't rewrite unrelated parts.
- Mention warnings to the user only if they affect playability (`W101`, `W102`, `W111`).

## Minimal valid song

```json
{
  "format": "fretline.song", "version": 1,
  "meta": { "title": "Minimal", "author": "claude", "license": "original" },
  "tempo": 100, "timeSignature": [4, 4],
  "tracks": [{ "id": "gtr", "name": "Guitar", "kind": "guitar",
               "tuning": ["E4","B3","G3","D3","A2","E2"] }],
  "sections": [{ "id": "a", "name": "A", "bars": [
    { "tracks": { "gtr": { "beats": [
      { "d": 4, "notes": [{ "s": 6, "f": 0 }] },
      { "d": 4, "notes": [{ "s": 6, "f": 3 }] },
      { "d": 4, "notes": [{ "s": 6, "f": 5 }] },
      { "d": 4, "rest": true }
    ] } } }
  ] }]
}
```

## Common mistakes (and fixes)

| Mistake | Fix |
|---|---|
| Bar sums to 4.5 or 3.5 | Recount. Usually an extra `d:8`, or a `d:4` that should be `d:8` |
| Tuning written low → high | Reverse it: string 1 is the highest |
| Triplets written as `d:8` without `tuplet` | Add `"tuplet": [3,2]` to all three |
| 7-fret chord shapes | Re-voice, or move to another position |
| Every note has `v` and `ac` | Remove; use techniques sparingly |
| Drum track with 5 simultaneous pieces | Max 4 (two hands, two feet) |
