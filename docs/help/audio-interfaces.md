---
title: Audio interfaces
description: Which audio interfaces work with Fretline's recording, what to choose in the Input panel, and how to tell us about yours.
---

# Audio interfaces

Fretline records from any input Windows lists under **Settings → System → Sound → Input**: a USB audio interface, a multi-effects unit with USB audio, a USB microphone, or the computer's own microphone jack. It uses the input the same way any app does (WASAPI shared mode), so it needs no special driver and it can share the input with other apps.

## Tried so far

| Interface                                   | Status                          | Shows up as                                                                      | Pick in Fretline                                    | Notes                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zoom G2X Four (guitar multi-effects, USB-C) | Reference device: being checked | "Zoom G2X Four" (Windows may add a number, e.g. "Microphone (2- Zoom G2X Four)") | The device; channel _All inputs mixed_ or _Input 1_ | Sends only the processed patch over USB, not the dry guitar: record on a clean patch if you want to transcribe the take. The spec sheet lists 2 in / 2 out at 44.1 kHz; Fretline converts to 48 kHz itself, so leave Windows' format as it is. Use its headphone output to hear yourself without delay. |

**Status** means:

- **Works**: recorded in Fretline for at least 5 minutes with no dropouts, calibration agreed within 1 ms over 5 runs, takes stayed in time.
- **Reference device: being checked**: the unit Fretline is developed with; the full check above isn't finished yet.
- **Reported working**: a user sent a report from it and it recorded fine.
- **Known problems**: listed with a workaround.

This list is short because it only holds interfaces someone has actually recorded with. Most USB interfaces that need no driver on Windows ("class compliant") should work the same way. If yours isn't here, try it and [tell us](#tell-us-about-your-interface).

## Choosing the input

Open a song, go to **Tracks → Input…**.

1. **Input**: your interface. _System default_ follows whatever Windows uses, which can change when you plug in headphones; picking the interface by name is safer.
2. **Channel**: which of the interface's inputs to record.
   - _All inputs mixed_ records every input together. Fine for one guitar into a 2-input interface.
   - _Input 1_, _Input 2_, … record just that input. Pick the one your guitar cable is plugged into. On an interface with a guitar input and a microphone input, this keeps the mic's room noise out of the take.
   - The small meters under the level meter show every input at once: play, see which one moves, click it.
3. Press **Test your input** and follow it (7 seconds). It tells you if the guitar is on another input, or if the level is too low, too high or noisy.
4. Press **Calibrate** once per interface, so takes start in time. See [Recording troubleshooting → Calibration](recording-troubleshooting.md#calibration).

## Interfaces that need care

- **Bluetooth headsets and earbuds.** Their microphone only works in "call" mode, which drops to 16 kHz phone quality and also makes playback sound worse. Fretline warns about this. Record through a cable instead.
- **Interfaces with their own control software** (mixer apps, "direct monitoring", loopback): if the software routes the computer's playback back into the input, your takes will contain the backing track. Turn loopback off for recording (but a loopback path is exactly what **Calibrate** needs: turn it on for calibration, off again after).
- **DAWs and other audio apps** can take an input exclusively. Fretline then says another app is using it. See [Recording troubleshooting](recording-troubleshooting.md#another-app-is-using-the-input-exclusively).
- **ASIO-only interfaces**: Fretline does not use ASIO. Almost every interface also has a Windows (WASAPI) driver; if yours lists only in its ASIO control panel and not in Windows' Sound settings, it won't appear in Fretline.

## In the browser

The browser version records through the browser's own audio path. It offers inputs 1 and 2 (or both mixed), has more delay than the desktop app (Calibrate takes care of it), and can't pick buffer size or driver. The browser asks for microphone permission the first time; until you allow it, inputs have no names.

## Tell us about your interface

Whether it works or not, a report helps the next person with the same interface:

1. Record a short take, run **Test your input** and **Calibrate** once.
2. Open **Settings → Help → Report a problem**, write the interface's name and how it went, and press **Prepare report**.
3. The report includes a _Recording input_ section: your inputs, the formats they support, the one Fretline chose, the calibration, and any recent input problems. Names in Bluetooth device names are replaced with `<name>`. Read it, then press **Email support** (or **Copy**, while support by email isn't set up).
