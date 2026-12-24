---
title: Recording troubleshooting
description: What each recording message in Fretline means and what to do about it — inputs that disconnect, silence, clipping, dropouts, calibration and recovered takes.
---

# Recording troubleshooting

Fretline tells you in the **Input** panel (**Tracks → Input…**) and under the record controls when something is wrong with the input. Find the message below. If nothing here helps, send a report: **Settings → Help → Report a problem** includes everything about your inputs that we need.

**You don't lose a take when something goes wrong.** Fretline writes the recording to disk while you play. If the input disconnects, the take is saved up to that point. If Fretline crashes or the computer turns off, the take comes back as _Take N (recovered)_ the next time you open Fretline or the Tracks panel.

## The input disconnected or stopped

### "… was disconnected or switched off. Plug it back in: Fretline reconnects by itself."

The interface was unplugged, switched off, or its USB connection dropped. Plug it back in and wait a moment: Fretline finds it again, even in another USB port, and keeps its latency offset. If you were recording, the take is saved up to where the input went away.

If it happens on its own: try another USB port (directly on the computer, not a hub), another cable, and turn off USB power saving (Device Manager → Universal Serial Bus controllers → each _USB Root Hub_ → Power Management → untick "Allow the computer to turn off this device").

### "… stopped sending audio. Check the cable and the USB hub; a Bluetooth headset may have switched to call mode."

The input is still listed but no sound has arrived for 2 seconds. Usually a loose cable, a USB hub that can't supply enough power, or a Bluetooth headset that changed mode. Fretline says "… is sending audio again" when it recovers.

### "Windows reset … (the default device changed, or its format was changed in Sound settings). Reconnecting…"

You (or another app) changed the default input or the device's format in Windows. Fretline reopens the input by itself. To avoid it during a session, pick your interface by name instead of _System default_.

### "… isn't connected, so … is open. Fretline switches back when it is plugged in."

The input you chose last time isn't there. Fretline uses the default input for now and switches back as soon as yours appears.

## Another app is using the input exclusively

### "Another app is using … exclusively (a DAW, a call, a game)."

Some apps (DAWs, video calls, some games) take the input for themselves. Either close that app, or let apps share the input:

1. Open **Settings → System → Sound → More sound settings**, tab **Recording**.
2. Double-click your interface, tab **Advanced**.
3. Untick **Allow applications to take exclusive control of this device**. Press OK.

Fretline keeps trying and reconnects when the input is free.

## Windows blocks the microphone

### "Windows blocks microphone access for desktop apps."

Turn on **Settings → Privacy & security → Microphone → Let desktop apps access your microphone**, then close and reopen the Input panel. (Windows counts every input, including a guitar interface, as a microphone.)

## The level is wrong

Run **Test your input** in the Input panel: 2 seconds of silence, then 5 seconds of playing as hard as you will in the song.

| It says                                                                                    | Do this                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **"Nothing reaches Fretline."**                                                            | Check the cable, the interface's input gain, that the right input device is chosen, and the Windows microphone setting above. On a multi-effects unit, check the patch isn't muted and its USB level is up.                                                      |
| **"Your guitar is on input N, not input M."** / **"Nothing on …, but input N hears you."** | Press **Use input N**, or click the small meter of the input that moves.                                                                                                                                                                                         |
| **"Too loud: the input clipped …"**                                                        | Turn the gain down on the interface (or the patch / USB output level on an effects unit) until the hardest notes peak around −12 to −6 dB. Clipping can't be fixed afterwards. Turning Fretline's track volume down doesn't help: the input has already clipped. |
| **"Quiet: peaks only reach …"**                                                            | Turn the interface's gain up until the hardest notes peak around −12 to −6 dB.                                                                                                                                                                                   |
| **"Noisy: … of noise when you're not playing."**                                           | Hum and hiss: mute the strings, move away from the monitor and power supplies, try a noise gate on the effects unit, check the cable.                                                                                                                            |
| **"Good level …"**                                                                         | Ready to record.                                                                                                                                                                                                                                                 |

The **CLIP** light next to the level meter stays red after the input clips, so you can't miss it. Click it to clear.

### "… is a Bluetooth headset microphone (… kHz)."

Bluetooth headsets switch to call mode to use their microphone, which sounds like a phone call and also makes playback worse. Record through a cable into a USB interface or the computer's input.

### "The input runs at … kHz, which loses the top of the guitar's sound."

Windows runs the input at a low sample rate. In **More sound settings → Recording → your device → Advanced**, choose 48000 Hz (or 44100 Hz) if it's offered.

### "This input has N channels, so input M isn't there; the channels are mixed."

The channel you chose doesn't exist on this device (for example _Input 2_ on a mono USB mic). Pick one of the inputs it has.

## Dropouts

### "A dropout (… ms) … filled with silence, so the rest stays in time."

The computer didn't keep up for a moment and some audio was lost. Fretline puts silence where it was, so everything after it still lines up with the song. If it happens often: close other heavy apps, plug the interface directly into the computer, use mains power on a laptop, and turn off Windows' battery saver.

## Calibration

Calibration measures how late the input hears the computer's sound, so takes start in time. It plays 10 clicks and listens for them.

**Set-up:** Fretline's sound must come back into the input. Either connect the interface's output to its input with a cable, or hold the headphones against the guitar's pickup with the guitar's volume up. Then press **Calibrate** and keep quiet for 6 seconds. Run it twice: the two results should agree within 1 ms.

| It says                                                            | Do this                                                                                                                                                                                         |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **"The input heard nothing."**                                     | The input is silent: check the input and channel (Test your input helps) and the Windows microphone setting.                                                                                    |
| **"No clicks reached the input."**                                 | The input works but the clicks don't come back to it. Check the cable from output to input, that Fretline plays through this interface (it's the Windows output device), and the output volume. |
| **"Only N of 10 clicks were heard clearly."**                      | Turn the output up, use a cable instead of headphones, and keep quiet while it runs.                                                                                                            |
| **"The clicks came back at different delays each time …"**         | The path is noisy (often headphones held to the pickup). Use a cable, mute the strings.                                                                                                         |
| **"Measured …, but this input's offset is … Pick which to keep."** | The new measurement differs from the offset you had. If you didn't change anything on purpose, run it once more: if it agrees with itself, press **Use**.                                       |

Calibrate again after changing the interface's buffer size or sample rate, or after a driver update.

### Takes are still a little early or late

Each take has an offset slider in the Tracks panel; nudge it until the take sits in time. **Auto-align** lines a take up with the tab's notes for you.

## Recovered takes

### "Take N (recovered)"

Fretline was closed, crashed, or the computer turned off while recording, and the take was rescued from disk. It's added to the song but not made active, so nothing changes until you choose it. Listen to it and keep or delete it.

### "The take was not saved: … Its audio is kept on disk, and Fretline adds it back as a recovered take …"

Saving failed (for example a full disk). Free some space and reopen the Tracks panel or restart Fretline; the take comes back as a recovered take. Unrecoverable leftovers are cleaned up after 14 days.

## Still stuck?

**Settings → Help → Report a problem.** Describe what you did and what happened, press **Prepare report**, read it, and press **Email support** (or **Copy**, while support by email isn't set up). The _Recording input_ part lists your inputs, their formats, the one in use and the last problems the input had. Nothing is sent until you send it.
