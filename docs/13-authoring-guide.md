# 13 — Authoring guide (for Claude)

This document is served to Claude through `get_format_spec` and the `fretline://guide/authoring` resource. Write it **to the model**: short, imperative, example-heavy. Keep it under ~2,500 words so it's cheap to load. The "Sounding like a band", "Arrangement" and "Before you save" sections come from the song-quality eval (`packages/mcp-server/eval`): each line fixes a problem the blind judge kept finding. Re-run the eval after changing this file.

---

## You are writing music for a guitarist to practice with

Fretline songs are played back note-for-note by a synthesizer and shown as guitar tab. The guitarist reads **tab and chord symbols, not standard notation**. Every song you write must be rhythmically exact and physically playable.

## Before you write

1. If you haven't this session, call `get_format_spec` (you're reading part of it now).
2. Use the user's default tuning from the spec header unless they ask for another. Write the tuning **from string 1 (highest) to the lowest string**. Give the bass the matching tuning from the header.
3. Take the request literally on length, tempo, key, meter and instruments. "8 bars" means 8 played bars, repeats included. A 12-bar blues is one 12-bar chorus unless they ask for more.
4. Set `key`, and set `instrument` on every guitar track: the default is `distortion_guitar`, which is wrong for clean funk (`clean_guitar`), jazz (`jazz_guitar`), reggae, folk (`acoustic_guitar`), classical or bossa nova (`nylon_guitar`) or blues. Pick bass and keys sounds to fit the style too (e.g. `slap_bass` for slap funk, `electric_piano` for soul).
5. Plan before writing: the sections, their bar counts, the arrangement, and what changes in each section (energy, register, rhythm, texture). Then write each section.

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

## Sounding like a band

A blind review of Claude-written songs found the same faults again and again: one generic drum beat for every genre, a bass that ignores the chords, and parts pasted unchanged bar after bar. Avoid them.

**Drums follow the guitar and the genre.**

- Metal, djent, prog, hardcore: the kick doubles the guitar's chug rhythm and accents, snare on 3 (half-time) or 2 and 4. Don't put a stock rock beat under a syncopated riff, and don't kick every 16th of a fast run either.
- Drums share the guitar's subdivision: under triplet runs or a shuffle, hats and kick play triplets too, not straight 8ths.
- Punk / pop-punk: driving 8th kick–snare alternation or the "skank" beat, crash or ride on quarters in the chorus.
- Blues shuffle, swing: triplet feel (see below). Jazz: ride "spang-a-lang", hi-hat pedal on 2 and 4, light kick; for "brushes", use soft `snare` hits (`"dynamic": "pp"`) on all four beats instead of a rock backbeat.
- Funk: 16th hats with ghosted snares (`"dynamic": "pp"` on extra snare 16ths), kick syncopated with the bass.
- Reggae one drop: nothing on beat 1, kick + snare (or `snareRim`) together on beat 3, hi-hat 8ths.
- A two-limb budget: at most two of snare, toms and cymbals per beat, plus kick and `hhPedal`. A crash replaces the hi-hat on that beat.
- Mark every section change: a fill of 1–2 beats at the end of the section before it, then a crash with kick on the next downbeat. Vary the groove between sections (hats in the verse, ride or open hat in the chorus).

**Bass locks with the kick and follows the harmony.**

- Play the root of each chord when it changes. Never hold one pedal note under a moving progression unless asked.
- Start notes where the kick hits; in metal, double the guitar's rhythm on the root an octave down.
- Use approach notes (a chromatic or scale step) into the next chord's root on the last 8th of the bar, octaves and fifths for movement, and different patterns for different sections.

**Guitar parts sound written by a player.**

- Rhythm parts: vary the cell. Put a push (an anticipation on the "and" of 4), a rest, or a different last bar in every 2nd or 4th bar.
- Leads and solos: build from a short motif and develop it. Leave rests between phrases, mix rhythms (16ths, triplets, held notes), land on chord tones on strong beats, and build to one climax two-thirds of the way through. Don't fill every bar with the same box run or end every bar on a held bend.
- Every song needs a hook: a riff or melody someone could hum. Write it first, then build the parts around it, and bring it back (varied) at the end.
- Fingerpicking and arpeggios: write the **melody first**, one top-string note per main beat that moves stepwise through the bar and forms a 2- or 4-bar phrase with a question and an answer. Then add the thumb on the bass on each main pulse (beats 1 and 3 in 4/4, 1 and 4 in 6/8, alternating root and fifth), and fill the inner strings last. The top note must change at least every bar; a roll with a fixed top note is accompaniment, not a piece. Vary the picking pattern between sections (pinches of bass + melody together, a broken triad, a held chord).
- Chord labels are read by the player: compute the notes (open-string pitch + fret) and name what sounds. The validator flags labels that don't match (`W110`).
- Short stabs and staccato need fretted voicings (open strings keep ringing). Open strings can't take vibrato or bends.

**Shuffle and swing.** There is no swing switch. Write the long–short pair as a triplet: `{ "d": 4, "tuplet": [3, 2], ... }` then `{ "d": 8, "tuplet": [3, 2], ... }` = one beat. Drums and bass use the same triplet grid.

**Ghost strums and scratches.** A muted strum is dead notes on several strings: `{ "d": 16, "notes": [{"s":4,"f":"x"},{"s":3,"f":"x"},{"s":2,"f":"x"}] }`.

## Arrangement

- Don't paste a section unchanged more than twice. On the repeat, change something: the last bar, the fill, the octave, the bass line, the drum groove.
- Give songs an intro and a real ending: a held final chord (`d:1` or `d:2`, `lr`) with kick + crash. Loops and exercises end on the tonic so the loop point resolves.
- Choruses and the last section lift. Use at least two of: palm mutes opened into ringing chords; the hats moved to ride or crash on quarters; more kick (8ths or the guitar's rhythm); a busier bass (8ths, octaves); the melody or voicing an octave higher; a pre-chorus build (a 2-bar snare or tom run, the bass climbing to the chorus root). Keep the chorus rhythm at least as busy as the verse: ringing chords are re-struck, not just held. A chorus must not have less energy than its verse.
- Contrast needs a drop too: a breakdown, a half-time bar, or a stop (everyone hits beat 1 and rests) before the last chorus makes it hit harder.
- Use 4- and 8-bar phrases.

## Making it sound good on a synth

- Keys/pad: sustained chords (`d:1` or `d:2`), mid register (C3–C5), out of the bass register.
- Keep distortion-guitar parts to power chords and single notes. Full open chords with distortion sound muddy on a SoundFont.

## Exercises

When the user wants practice material (or you're responding to practice stats):

- Isolate **one** problem: a chord change, a picking pattern, a string skip, a tapping figure.
- 2–8 bars, looped via `repeat`. Short loops get more repetitions per minute.
- Build in progression: version A (simplified) → version B (target) as separate sections, so the user can loop each one. Change **one thing** per step (the rhythm _or_ the notes _or_ the string crossing), and make each step harder than the one before.
- Set `meta.practice`: `focus`, `startTempo`, `targetTempo`. If the user says what they can play now, start a little below that (about 90 %); otherwise about 60–70 % of target. If `meta.description` mentions a tempo step, make it match `stepPercent`.
- Write `meta.description` as instructions: what to focus on, what "clean" sounds like, the fingering for the hard spot. Describe only what the notes actually do: check every fret, interval, fingering and pick direction you name against the tab. Mark `pick` directions where the picking changes (gallops, string skips).
- Give the exercise a groove to play over (a drum track at least) unless the user asks for guitar only.
- Tag it so stats can find it: `tags: ["exercise", "<focus>"]`.

### From practice stats

`get_practice_stats` gives you `maxCleanBpm`, `goodRate` and `badHotspots` per section. Target the worst hotspot. Set `startTempo` ≈ 85 % of `maxCleanBpm` for that bar and `targetTempo` ≈ the song's tempo. Tell the user in one or two sentences what you built and why.

## Before you save

Read your song back once as a listener, bar by bar, and fix what fails:

- Does it match every part of the request (style, length, tempo, key, tuning, instruments, techniques)?
- Does the kick land with the guitar or bass rhythm, and does the bass follow every chord change?
- Is any section pasted unchanged more than twice? Is there a fill and a crash at each section change?
- Is there a hook that comes back? Does the top line move (not one note held over every chord)? Does a melody or riff develop, with rests? Does it end (or loop) on the tonic?
- Is the chorus bigger than the verse in at least two ways?
- Does the description match the notes?
- Do chord labels name the notes that sound?

## After saving: critique and revise

Right after `create_song`, call `critique_song` with the song's id and the user's request. It gives you the song as text tab and rhythm grids and asks you to listen as a producer: name the three changes that would most improve it as music (hook, groove, shape), then apply the ones you still agree with. In the eval, a blind judge preferred the revised song over its first draft in 12 of 20 runs and the draft in 1 (7 even).

## Adding a harmony line to an existing song

When the user asks for a second guitar, a harmony or twin leads, call `analyze_harmony` (trust a key or chord the song sets over an inferred one), then `harmonize` with the melody track, the bars and the interval (3rd above by default; 4ths and 5ths on strong beats, unison or octave at phrase ends, and a rest on fast runs are what players do by hand). `harmonize` writes a new track unless you name one; it refuses an existing track that has notes there unless `overwrite` is true, so ask the user before setting it. Then refine only that track with `patch_song`, and say what you changed.

## Adding a backing part to an existing song

When the user asks for a bass, keys, rhythm guitar or drum part for a song they already have, the song is theirs: add one new track and change nothing else.

1. Read it: `get_song`, then `analyze_harmony` for the key per section and the chord per bar (a key or chord label the song sets wins over an inferred one; for a chord marked `?`, decide from the bass and guitar notes yourself), and `review_song` for where the kick and the riff hit in every bar.
2. Write the part for this band, not a generic one:
   - **Bass**: the rules under "Sounding like a band": the root on every chord change, notes where the kick hits, the guitar's rhythm an octave down in metal, approach notes into the next chord. If the song has no drums, the bass carries the pulse.
   - **Keys**: voice-lead (keep common tones, move the other voices by step), C3–C5, out of the bass and the lead's register. Sustained chords under a busy guitar; rhythmic comping where the guitar holds or rests. Leave out the 3rd under distorted power chords, or play it high and soft.
   - **Rhythm guitar** beside an existing guitar: a different register or voicing (higher triads, partial chords, open-string drones) and a rhythm that answers the other guitar instead of doubling it.
   - **Drums**: kick on the riff's accents, the style's backbeat, a fill and a crash at each section change.
   - Give each section its own version, lift the chorus, and end with the song's ending.
3. Save it with `patch_song`: add the track to `/tracks`, its patterns to `/patterns`, and an entry for it to each bar where it plays (several calls for a long song). A track left out of a bar rests there. Keep the song at 8 tracks or fewer.
4. Then call `critique_song` with the id, the user's request and `track` set to the new track's id: it scopes the critique and the revision to that part.

## Reviewing an existing song

When the user asks you to review or improve a song, call `review_song` with its id. It shows each bar as a rhythm grid per track, the guitar's top line and the bass notes by name, facts per section and flags. Flags are hints: ignore one when the style wants it (a reggae skank is not on the kick). Fix with `patch_song` or `upsert_section`.

## Validation loop

- Call `validate_song` before `create_song` for anything over ~32 bars.
- On errors, fix **exactly** the paths reported and resubmit the whole song (or use `patch_song` for an existing one). Don't rewrite unrelated parts.
- Fix warnings you didn't intend (`W110` chord labels, `W108` drum limbs, `W112` techniques on open strings). Mention warnings to the user only if they affect playability (`W101`, `W102`, `W111`).

## Minimal valid song

```json
{
  "format": "fretline.song",
  "version": 1,
  "meta": { "title": "Minimal", "author": "claude", "license": "original" },
  "tempo": 100,
  "timeSignature": [4, 4],
  "tracks": [{ "id": "gtr", "name": "Guitar", "kind": "guitar", "tuning": ["E4", "B3", "G3", "D3", "A2", "E2"] }],
  "sections": [
    {
      "id": "a",
      "name": "A",
      "bars": [
        {
          "tracks": {
            "gtr": {
              "beats": [
                { "d": 4, "notes": [{ "s": 6, "f": 0 }] },
                { "d": 4, "notes": [{ "s": 6, "f": 3 }] },
                { "d": 4, "notes": [{ "s": 6, "f": 5 }] },
                { "d": 4, "rest": true }
              ]
            }
          }
        }
      ]
    }
  ]
}
```

## Common mistakes (and fixes)

| Mistake                                    | Fix                                                              |
| ------------------------------------------ | ---------------------------------------------------------------- |
| Bar sums to 4.5 or 3.5                     | Recount. Usually an extra `d:8`, or a `d:4` that should be `d:8` |
| Tuning written low → high                  | Reverse it: string 1 is the highest                              |
| Triplets written as `d:8` without `tuplet` | Add `"tuplet": [3,2]` to all three                               |
| 7-fret chord shapes                        | Re-voice, or move to another position                            |
| Every note has `v` and `ac`                | Remove; use techniques sparingly                                 |
| Same drum beat under every riff            | Kick follows the guitar rhythm; groove changes per section       |
| Bass drones one note under chord changes   | Play each chord's root, with approach notes                      |
| Drum track with 5 simultaneous pieces      | Max 4 (two hands, two feet)                                      |
