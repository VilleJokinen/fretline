# Eval practice songs

Eight easy guitar exercises (30–60 s, 72–84 bpm, standard tuning, guitar only, no techniques) to
record real takes against, so the transcription eval has ground truth: the tab is what you played.

| File | What you play |
|---|---|
| `01-open-string-riff` | single notes on the A string (open, 2, 3, 5) |
| `02-two-string-melody` | slow melody on the B and high E strings |
| `03-chromatic-run` | 5-6-7-8 on every string, up then down |
| `04-power-chords` | E5 A5 D5 / E5 G5 A5 on the low strings |
| `05-open-chords` | Em Am C G strums |
| `06-pentatonic-scale` | A minor pentatonic, position 1, up and down |
| `07-arpeggio` | Am C G Em picked one string at a time |
| `08-plain-riff` | low E / A string riff, eighths with rests |

## Import

Library → **Import** (Ctrl+O) and pick a `.json` file, or drop the files on the window. They
arrive as ordinary songs titled "Eval 1: …" to "Eval 8: …", tagged `eval`.

## Record the takes

For each song, twice:

1. Pick a **clean patch** on the amp/G2X, open the song, pick the guitar track in the Record panel and press Record.
   Play it once through at the song tempo with the count-in.
2. Then the same again on your **usual patch** (the one you normally play with).
3. After each take press **Line up with the tab** so the take lines up with the tab.

Keep both takes per song (16 takes). Don't fix mistakes by re-recording: wrong notes are useful
test data, just play on.

## Share

Click the ⇪ button on the song's library row, press **All** under Recorded takes (so both the clean
and the usual take go in, not just the active one) and save. That writes one `.fretline` file per
song, with the tab, the take WAVs and their alignment. Send the eight bundles.

## Regenerate

`bun apps/desktop/scripts/transcribe-eval/songs/build.ts` rewrites the JSON files; `bun test
apps/desktop/scripts/transcribe-eval/songs` validates them and checks the 30–60 s length.
