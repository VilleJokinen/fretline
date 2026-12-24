---
title: Exporting your songs
description: Save any song from Fretline as a Guitar Pro, MIDI or other file, and see what each format keeps.
---

# Exporting your songs

Every song you can open in Fretline exports as a standard Guitar Pro or MIDI file. It happens on your own computer, so it needs no account, no plan and no server, and it works offline.

1. Press **⋮** on the song in the library (or right-click it) and choose **Export…**, or open it and press `Ctrl+Shift+E`.
2. Pick a file type and press **Export**.

The file goes to your export folder (**Settings → General → Exports**, normally `Downloads\Fretline`). It never replaces a file that is already there.

## Which file to pick

| File                        | Good for                                                         | Keeps                                                                                   | Leaves out                                                                                |
| --------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Guitar Pro (`.gp`)          | Guitar Pro 7 and later, and other tab programs                   | Notes, techniques, tunings, tempos, time signatures, repeats, section names, all tracks | Detailed bend curves are simplified. Key, tags, difficulty, practice notes and drum flams |
| MIDI (`.mid`)               | A DAW or notation program                                        | Every note as it plays, one track per instrument, tempos, time signatures               | The tab itself: strings, frets, technique marks, sections. Repeats are written out        |
| alphaTex (`.atex`)          | alphaTab and programs built on it                                | The same as Guitar Pro, with exact bend curves                                          | Key, tags, difficulty, practice notes and drum flams                                      |
| Song JSON (`.json`)         | Moving a song to another copy of Fretline, or keeping everything | Everything in the song                                                                  | Recordings                                                                                |
| Original file               | Songs you imported from Guitar Pro, MusicXML or alphaTex         | The file you imported, unchanged                                                        |                                                                                           |
| Fretline song (`.fretline`) | Sending a song with its recordings to someone who has Fretline   | The song, your takes and backing tracks                                                 |                                                                                           |

You get the last one with **Share as .fretline…** in the same menu. The others are in the Export window, which shows the types that fit the song.

Fretline can't save MusicXML. Notation programs that don't open Guitar Pro files usually open MIDI.

## Shared songs

You can export a shared song too, even when you are offline or the band's plan has ended. Fretline uses the last copy it has, so you need to have opened the song on this computer at least once.

## Audio

Audio is separate from song files: **Tracks → Input… → Export**, or **Export mix incl. backing…** at the bottom of Tracks, saves the mix and each track as WAV (the desktop app can also write FLAC: **Settings → General → Exports**). The mix and the separate tracks are part of Pro. A take you have already recorded can always be exported on its own.

## In the browser

Song files download like any other file. For audio, Chrome and Edge can also save into a folder you choose (**Settings → General → Exports**). The browser keeps your songs in its own storage, so also use **Settings → Backup** now and then: it saves all your own songs, with their recordings, in one file.

## Cloud backup

With Bands, copies of your own songs (not recordings) are also kept in your account while you are signed in. Pro does not include this; a file you export yourself is your backup. **Settings → Account** shows them, with **Restore** and **Delete** for each, and has the switch that turns the backup off on that device.
