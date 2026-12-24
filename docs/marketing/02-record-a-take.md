# Clip 2: Record your part (a take over the song)

**Length:** 40 s · **Message:** plug in, press record, play along with the song; your take replaces the synth guitar and lines up with the band. · **Pitch line:** _Record your part._

## Setup

Desktop app only (the browser version has no recording). One camera angle is optional but strong: a 3 s shot of hands on the guitar and the audio interface at the start, then the screen.

### Prep

1. **Audio:** guitar → audio interface (any USB interface or multi-effects with USB audio) → PC. Set the interface as the Windows input **and** output device, and monitor your guitar through the interface's headphone out, not through the app (docs/16 "Monitoring"). In OBS, capture the app's output on one track and the interface's input on another (see the last check below).
2. Library → right-click **Glass Harbor** → **Make a copy to edit**, open it, **Ctrl+2** → **Info** → Artist: your band's name → Save. **Ctrl+1** back to Play.
3. Press **R** to open **Tracks**. On the **Guitar** row press **●** to arm it. Open **Input…**: choose the interface and the channel your guitar is on; play a few notes and check the meter moves and the tuner reads right. Tune up.
4. Still in **Input…**, run **Calibrate** if it has not been done on this PC, or set the input latency you know. A take that is late on camera undoes the whole message.
5. Turn **Count-in** on (C) and the **Click** off (it would end up in the screen recording).
6. Do a practice take, listen back, delete it (take inspector → Delete). Record the real one only when the practice take sat on the beat.
7. Press **R** to go back to Play. Leave the cursor at bar 1.

## Shot list

| Time      | Screen                                                                            | Action (exact)                                                                                                                                                                                              | Caption                               | Voice-over (optional)                                   |
| --------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------- |
| 0:00–0:04 | Camera: guitar cable into the interface, or the screen with the song in Play mode | —                                                                                                                                                                                                           | **Plug in your guitar.**              | "Plug in."                                              |
| 0:04–0:10 | Screen, Tracks tab                                                                | Press **R** (Tracks opens). The Guitar row is armed (●). Play a chord: the input meter jumps.                                                                                                               | **Pick the track. Check your level.** | "Pick your track. There's your signal."                 |
| 0:10–0:26 | Screen                                                                            | Press **Shift+R**. Count-in clicks, the song starts from bar 1 with drums and bass, the tab cursor moves, you play the Intro and Verse along (16 s at 118 BPM ≈ 8 bars). At 0:26 press **Shift+R** to stop. | **Press record. Play along.**         | "Hit record and play along with the band."              |
| 0:26–0:30 | Screen                                                                            | The new take appears as a lane under **Guitar**, active. Hover it for a beat.                                                                                                                               | **Your take, in the song.**           |                                                         |
| 0:30–0:34 | Screen                                                                            | **Space** from bar 1: your recorded guitar plays with the drums and bass instead of the synth guitar.                                                                                                       | **Hear yourself with the band.**      | "And there it is, with the band, instead of the synth." |
| 0:34–0:40 | End card                                                                          |                                                                                                                                                                                                             | _{{PRODUCT}} · Record your part._     |                                                         |

## Check before recording

- [ ] The take sits on the beat at playback. If not, nudge its offset in the take inspector before the playback shot, or run Auto-align, and re-shoot 0:30–0:34.
- [ ] Input level peaks around −12 dBFS on the meter: no clipping, not too quiet.
- [ ] Nothing in the Input… popover shows a device name you'd rather not show (rename the device in Windows' sound settings if needed).
- [ ] Your live guitar is audible in 0:10–0:26. While recording, the app plays only the backing; your guitar goes to your headphones through the interface, not to the app's output. Capture the interface's input on a second OBS audio track and mix it in for that segment.

## Variants

- **Punch-in (later, 20 s):** set a loop on the Chorus, turn **Punch** on in Input…, record only the chorus again: "Fix just the part you missed."
- **Share it:** right-click the song → **Share as .fretline…** → Recorded takes: **Active only** → Share. "Send your bandmate the song with your take."
