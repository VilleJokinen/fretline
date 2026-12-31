# 16 — Recording takes and audio export

Status: **built** (R1–R4), waiting on the reference-PC checks below. Design decision: [ADR-0010](adr/0010-native-recording-and-takes.md). This delivers the recording half of phase A1 in [15](15-audio-input-and-transcription.md#phases); the tuner is described there too, transcription is phase A2.

## What it does

1. Open a song from the library, pick a guitar or bass track and press Record. The song plays (tabs, synth backing, metronome and count-in as usual) and Fretline records your audio interface's input (for example a Zoom G2X Four as a Windows input device).
2. The recording becomes a **take** of that track. The active take **replaces the synth part** of the track in playback. Mute, solo and volume of the track apply to the take.
3. Each take has a **timing offset** in ms that you nudge until it sits on the beat, or let *Line up with the tab* find from the notes in the take (docs/17). That cancels input latency.
4. A track keeps **several takes**. Choose which one is active, or none to hear the synth again.
5. **Punch-in:** set a loop range, turn Punch on and record again. Fretline plays from one bar before the range, records, and makes a new take where only the range is replaced (short crossfades at both ends). The old take stays.
6. **Export** writes WAV files: one per track (the active take, or the synth part for tracks without one) and a combined mix. All files start at the song's start and have the same length, so they line up in any DAW.

Monitoring is not Fretline's job. You hear your guitar through the interface's own headphone output (direct monitoring), and Fretline's playback through the same headphones (set the interface as the Windows output device, see [06](06-playback-and-audio.md#audio-routing-reference-setup)).

## Scope

| In | Later (see [Future work](#future-work)) |
|---|---|
| Native capture (Rust, `cpal`; WASAPI shared mode on Windows), input device and channel choice, level meter | Automatic latency calibration |
| Recording at 100 % speed, from the cursor or as punch-in on the loop range | Playing takes at other speeds (time-stretch) |
| Takes per track: several, one active, rename, delete, offset | Tab following the recorded timing |
| Takes replace the synth part in playback, with mixer controls | MP3/FLAC/OGG export |
| WAV export: per track and combined, sample-aligned | Multiple inputs at once |
| Takes on any track, drum tracks included (added 2026-12-13) | Recording into built-in demo songs |

Recording needs the desktop app and a song in the library (Song JSON or import). The browser build and the built-in demos have no Record button.

## Formats and storage

- Takes: **WAV, 48 kHz, mono, 24-bit PCM**. Input at another rate is resampled to 48 kHz (windowed sinc). Stereo inputs are mixed to mono, or one channel is used (*Change* in the Input card of Tracks).
- Stored per song, next to the song file, so they move to the trash and back with the song:

```
library/<song id>/recordings/
├─ takes.json            # take list per track (below)
├─ 01JF0…wav             # one file per take, named by take id (ULID)
└─ 01JF1…wav
```

```jsonc
{
  "version": 1,
  "tracks": {
    "gtr": {                       // Song JSON track id; "#2" (track index) for imports
      "active": "01JF1…",          // null: the synth plays
      "takes": [
        {
          "id": "01JF1…", "name": "Take 2", "file": "01JF1….wav",
          "createdAt": "2026-12-09T15:01:12Z",
          "startMs": 1830.4,       // song time of the file's first sample, as measured
          "offsetMs": -14,         // user nudge; the take plays at startMs + offsetMs
          "durationMs": 61234,
          "device": "Zoom G2X Four",
          "punch": { "from": 8, "to": 11, "base": "01JF0…" }   // punch-in takes only, written bars, inclusive
        }
      ]
    }
  }
}
```

- The library watcher only reacts to `song.json`, `meta.json` and `source.*` at the top of a song folder, so writing recordings never reloads the song.
- `takes.json` has one writer (the app) and is written atomically like every other file ([09](09-storage.md#atomic-writes)). WAVs are written to a temp name and renamed.
- A take is tied to a track id, not to the song's revision. Editing the tab afterwards does not move or drop takes; a take whose track was deleted stays on disk and is listed under "Takes of removed tracks" until deleted.

## Timing model

Two clocks have to agree: the audio the user hears (WebView, alphaTab or SpessaSynth on the WebView's `AudioContext`) and the audio the user plays (Rust, interface input). Both are mapped onto one host clock, `performance.now()` in the UI.

| Link | How it is measured |
|---|---|
| Captured frame → host time | The Rust callback stores (frames so far, `Instant` at the buffer's capture time) for every input buffer. cpal's capture timestamp corrects for the buffer length. A least-squares line over all buffers gives the time of frame 0 and the real input rate, which removes callback jitter. |
| Rust clock → `performance.now()` | `audio_clock_now` round trips at the start of each recording, keeping the one with the shortest round trip (both clocks are QueryPerformanceCounter on Windows, so only the offset is unknown; error ≈ half the round trip, well under 1 ms). |
| Song time → `AudioContext` time | Every position event while playing gives (song ms, `ctx.currentTime`). The median of `ctxMs − songMs` over the run (count-in and seeks excluded) is the run's anchor. |
| `AudioContext` time → when it is heard | `ctx.getOutputTimestamp()` maps a context time to the `performance.now()` at which it leaves the speakers, which includes output latency. Fallback: `outputLatency + baseLatency`. |

So a captured frame gets its song time as `frameHostMs − (ctxAnchor + outputMap)`. Playback schedules a take's sample for song time S at context time `S + ctxAnchor` of the current run, using the **same** anchor estimator. Any constant bias in how alphaTab reports positions therefore appears in both and cancels. What is left is the input latency that no API reports (converter, driver buffering, USB), which is what the per-take offset is for. It is the same for every take on one device, so the last offset used is kept per input device and becomes the starting offset of new takes.

Takes play from `AudioBufferSourceNode`s on the player's own `AudioContext`, so they run on the same sample clock as the synth and cannot drift from it. A take player restarts its sources (10 ms crossfade) when the anchor moves by more than 15 ms, which happens only after an audio dropout. The first ~30 ms after Play can be silent for the take while the first position events arrive.

**Clock drift between devices.** When the output device and the input device are different hardware (headphones on the PC, guitar on the interface), their sample clocks differ by up to about 100 ppm, roughly 6 ms over 60 s. The fitted input rate corrects the input side against the host clock. With the interface as both input and output (the recommended setup) there is no drift at all.

### Speed

Takes play only at 100 % speed. At other speeds the track's synth part plays instead and the take's panel says so: resampling would change the pitch, and time-stretching is future work. Recording always runs at 100 % (Record sets it and puts the old speed back after).

## Recording flow

```mermaid
sequenceDiagram
    participant UI as Tracks view (Svelte)
    participant R as Rust recorder (cpal)
    participant P as Player (alphaTab)
    UI->>R: input_open(device, channel)  (meter starts)
    UI->>R: audio_clock_now ×15  (clock offset)
    UI->>R: record_begin
    UI->>P: speed 1, loop off / punch range, play (count-in as set)
    P-->>UI: position events → anchor samples
    UI->>P: stop at song end, at punch end, or by the user
    UI->>R: record_end → f32 samples + buffer timestamps
    UI->>UI: fit, song time of frame 0, trim, resample, (punch: splice)
    UI->>R: recording_write(song, take.wav), takes.json
```

- The input stream opens when the Tracks tab opens, so the device is already running when Record is pressed, and the meter shows the level before you play. It closes when you leave Tracks (after a recording that is still running has been saved). Recording from Play opens it just for the take.
- **What was asked of the input last counts**, so that the input that records is the one the app shows. An opening that was overtaken (Tracks was left, or another input picked) changes nothing when it is done. In the browser it may be waiting for an answer about the microphone for ever, so the next opening doesn't wait for it, and an answer that comes late is dropped with what it opened (`webRecorder.ts`). On the desktop the inputs open and close one after the other, so that a device is let go before it is opened again. An input that has waited three seconds for the one before it says so and is tried again. A driver can hang, so after 15 seconds the next one goes on without the one before it; if that one is done after all, the recorder closes it and leaves alone what was opened since (`turn` in `recorder.rs`). Record with no input open yet waits until it is open or can't be, however long the browser's question takes: pressed again it says what it waits for, and leaving the song or Tracks ends the waiting. An input that is opened again, because it was lost or another was picked, is waited for three seconds at most, and then Record says so. Nothing is opened or closed under a take: an input picked meanwhile opens after it, or when Record is pressed again.
- Samples are kept in memory while recording (mono f32: 11.5 MB per minute) and handed to the UI once. Five minutes is about 58 MB. They are also written to disk as they arrive, so a crash doesn't lose the take ([Never losing a take](#never-losing-a-take)).
- Audio before the playback start (minus 1 s of pre-roll margin) is dropped.
- Input overruns (the drain thread fell behind) and driver dropouts are counted, and the lost time is filled with silence (see [Dropouts](#dropouts)). A take with overruns is kept and flagged.
- **Punch-in** needs an active take on the armed track and a loop range. Playback starts one bar before the range and stops one bar after it; the active take is muted while recording. The new take copies the old one and replaces `[range start, range end)` in song time, with 10 ms equal-power crossfades. It inherits the old take's offset: the recording is placed using the old offset so both parts line up. Without an active take, Punch just records the range.

## Export

Export (*Export mix* over the lanes in Tracks, with "Each track" and "Mix") writes to `Downloads/Fretline/<song title> <date time>/` and shows the folder:

| File | Content |
|---|---|
| `01 <track name>.wav` … | Each non-muted track. A track with an active take: the take, mono 24-bit. Without: the synth part, rendered with alphaTab's audio exporter in the chosen SoundFont, stereo 24-bit. |
| `Mix.wav` | Every exported track summed with the mixer's volumes, stereo 24-bit. If the sum would clip, the whole mix is scaled down to −0.3 dBFS peak and the dialog says by how much. |

To give someone the song with its takes (not a mix), share it as a `.fretline` bundle instead (docs/09#song-bundles).

Export holds one stem at a time: each is rendered, written, added to the running mix and dropped, so a song with many tracks does not need gigabytes of memory. Only audible tracks are exported (mute and solo apply) and only the active take of each track, so leave out what you don't need before exporting.

All files are 48 kHz, start at song time 0 and have the same length (song length plus a 2 s tail), so they line up sample for sample when dropped into a DAW. Takes are placed with their offset. The synth stems use alphaSynth even when SpessaSynth is the playback engine, so the amp sim and reverb are not in the export.

## When the input fails

Audio interfaces fail in many ways, and most support mail will be about them. The recorder (`recorder.rs`) sorts what cpal reports into kinds (`FaultKind`), and the UI (`recording/faults.ts`, `session.svelte.ts`) turns each into a message with a next step. Open errors come back as `"<kind>: <message>"`; stream errors arrive as `recorder:error` events `{ kind, message, atMs }`.

| What happens | How it shows up | What Fretline does |
|---|---|---|
| Unplugged mid-take | cpal `DeviceNotAvailable` (WASAPI `AUDCLNT_E_DEVICE_INVALIDATED`) → `deviceLost` | Stops playback, saves the take up to there ("… was disconnected, so the recording stopped there. Take 3 saved"), then reconnects. |
| Unplugged while idle or during playback | `deviceLost` | Says so; retries every 1.5–5 s while Tracks is open and reopens when the device is back. Playback goes on: output is the WebView's, not the recorder's. |
| Default input changed (on "System default") | WASAPI reports `StreamInvalidated` for a stream on the default device → `invalidated` | Reopens at once, on the new default. Mid-take: the take is saved first. |
| Another app has exclusive mode | `DeviceBusy` (`AUDCLNT_E_DEVICE_IN_USE`) → `busy` | Explains exclusive mode and the Windows setting that allows it; keeps retrying. |
| Windows microphone privacy off | `PermissionDenied` → `permission` | Names the Settings switch. |
| No audio arrives, no error (USB hub reset, driver hang, Bluetooth profile switch) | Watchdog: no frames for 2 s → `stalled`, `resumed` when they return | Same as unplugged. |
| Dropout (driver discontinuity, or the drain thread fell behind) | `Xrun` → counted as `glitches`; ring overruns counted as `overruns` | Takes are repaired, see [Dropouts](#dropouts). Not shown as an error. |
| Default format unusable or unsupported | `default_input_config` fails, or building the stream fails with it | Tries up to 8 other supported formats: 48 kHz first (no resampling), then 44.1/96/88.2/192/32 kHz; f32, i32, i24, i16 before the rest. Every integer and float format cpal has is read (24-bit included). The device stays in the list even without a default format. |
| Input and output at different rates | Normal | Takes are resampled to 48 kHz from the fitted input rate; playback runs on the WebView's clock. Nothing to fix. |
| Mono interface, or many inputs | `channels` 1 or 8+ | The channel can be any input (`"3"` is input 3, `left`/`right` kept for old settings). A channel the device doesn't have falls back (mono: its one channel; else the mix) and the Input card says so. |
| Bluetooth headset mic | Name like "Hands-Free" at ≤ 16 kHz | Warns that it switches the headphones to call quality. If the profile switch drops the stream, it is a `stalled` or `deviceLost` fault as above. |
| Device id changed between runs (another USB port, Windows renumbering: "Microphone (2- Zoom G2X Four)") | Saved id not in the list | Finds it by name, ignoring Windows' numbering, unless two devices match; adopts the new id and copies its latency offset. Not found: opens the default, says so, and switches back when the saved one is plugged in. |

The last 12 faults are kept for Report a problem ([30](30-crash-reports.md)) and written to `app.log`.

### Dropouts

The callback only counts frames it actually hands on, so a dropped buffer shows as a jump in the buffer stamps: time went on but frames didn't. When the recorder reports lost audio (`overruns` or `glitches` > 0), `gaps.ts` finds each jump that is over 3 ms and stays (the median of 6 stamps after it against the 6 before, so one late callback doesn't count) and puts the missing time back as silence. Everything after a dropout then plays in time; the take's message says how many were filled. The browser build's stamps are message arrival times, too jittery for this, so it only uses them for the line fit.

### Never losing a take

- **Written as it records.** `record_begin` gets the take's id; the recorder streams the samples to `<data>/spool/<id>.f32` and the stamps to `<id>.stamps` on a writer thread of its own (a slow disk can't make the input fall behind), flushed every batch and synced every 3 s. From about half a second of playing on, every 2 s, and once more when the take ends, the UI writes `<id>.json`: the song, the track, the take id, its offset and how recorder time maps to song time.
- **Saved: dropped.** Once the take's WAV and `takes.json` are written, the spool is deleted.
- **Not saved, and the copy isn't whole: kept in memory.** `record_end` says in `spooled` whether all of the take is in the spool: false when it couldn't be opened, or a write or the last sync failed (a full disk). Only when it is, and `<id>.json` is written too, does the message say that the audio is kept on disk. Otherwise the take waits in memory with a notice, as in the browser: *Save again*, *Export WAV* (to a folder that is asked for, so it can be another disk) and *Discard*. Until it is saved or discarded, Record says so, recovery leaves what there is of the copy alone, *Update and restart* refuses, and closing the window asks first. It asks too when a take that was ended by closing is still being saved after 1.5 s; closing again while the question is on screen leaves. The rest of the copy goes when the take is saved or discarded. If the app is ended all the same, it is what the take is recovered from, with the take's WAV if that got written. A take that can't be made of what was recorded waits in memory too, since recovery couldn't make one either. If the recorder doesn't hand over the take, the spool is all there is, and the message mentions it only if it can be recovered from.
- **Not saved: recovered.** A crash, a failed save, a power cut (up to the last 3 s), or the app being ended mid-take leaves the spool. When the app starts and when Tracks opens, each spool is placed with its saved mapping, gaps filled, and added to its own song as "Take N (recovered)", not made active (it may be cut short). What counts is `takes.json` as it is on disk: a take id that is in it (the crash came after the save) is just dropped. When only the list in memory has the take, because its audio was written and the list wasn't (a full disk), that list is stored first, and the spool stays until that works. The take's own WAV can be there too, and hold more than the copy: a full disk cuts the copy short, and a punch-in's copy has only the part that was played. A complete WAV is then what is listed, and one that was cut while it was written gives way to the copy; no audio file is replaced by a shorter one. Where a punch-in's whole take begins is in its `<id>.json` (`whole`); without that the played part is stored beside it as `<id>-part.wav`. A take whose deletion can still be undone is left alone; its spool goes with its audio. A spool without a mapping (less than about half a second of playback) goes after a minute; one that can't be added stays for as long as its song is in the library. Without its song it goes 14 days after it was recorded, so at once when it is older than that.
- Closing the window while recording finishes and saves the take before the app quits, or asks when that takes long or fails.

## Test your input

A short check in the recording window (*Change* in the Input card), for the first recording on a new interface and for support ("run Test your input and tell me what it says"). `recording/inputTest.ts`.

1. **Don't play** (2 s): the noise floor (median RMS) and the quiet peaks.
2. **Play hard** (5 s): the loudest peak, and each input's peak.

The first finding that applies is shown, with what to do:

| Verdict | When | Says |
|---|---|---|
| Nothing arrives | Peak under −50 dBFS on every input | Check cable, gain, device, Windows microphone privacy |
| Other input | Another input is the loud one: the recorded one is silent or quieter, or the take mixes all inputs and one carries the guitar 12+ dB above the rest | "Your guitar is on input 2", with **Use input 2** |
| Clipping | Any peak ≥ −0.2 dBFS | Turn the interface gain down; clipping can't be fixed later |
| Too quiet | Loudest peak under −24 dBFS | Turn the gain up until the hardest playing peaks around −12…−6 dB |
| Noisy | Noise over −55 dBFS RMS and peaks less than 30 dB above it | Amp/pedal noise, hum, mute strings, noise gate |
| Good | Otherwise | Peak and noise in dB |

## Recording controls

**R** opens Tracks (R again goes back to Play). **Shift+R** and **Record** in the dock start and stop a recording of the armed track, in Play and in Tracks. Recording from Play stays in Play. While it runs, Record is a red **Stop** with the take's length and the input's level beside it, and the only red thing on the screen: the ring of the armed track, a clipping meter and messages are in ink meanwhile (`.app.taking` in `App.svelte`). On a phone a small strip has Stop. In Tracks:

- The dock's main button says what it records, *Record guitar*. When it can't, its place says why ([07](07-rendering-and-ui.md#the-song)).
- With a count-in, **the beats stand over the ruler** in large numbers, where the take will begin (`practice/countIn.ts`, which Focus uses too).
- **The lane fills with the waveform** while you play. It is drawn from the input's level, 20 times a second, on a canvas of its own (`drawLive` in `tracks/draw.ts`), so that the other lanes aren't drawn again. A punch-in shows only the bars that are replaced. The take that played before is dimmed: it is quiet meanwhile.
- A song with no takes and no audio says *Record yourself over the song*, with Record, *or bring in a backing track*, with Import.
- The ring on a track arms it.
- The **panel** beside the lanes shows the take you click: *Play this take*, its timing, *Line up with the tab*, *Write it as tab*, *Export as WAV*, *Copy to clips*, *Delete take* (with Undo; the audio file is removed when the message goes away or the app closes). ± moves its timing by 1 ms, with Shift by 5, up to ±500 ms. *Use this timing for new takes* keeps it as the starting offset of new takes on that input (`recording.offsets`, per device). In a small window the panel opens over the lanes, when a take is clicked or with More → *Take and input*.
- The **Input card** at the bottom of the panel shows the input and its level. *Change*, *Tune* and *Test timing* open the **recording window**, and *Export mix* over the lanes does too:
  - **Input**: the device (system default or a named one) and the channel, *All inputs mixed* or *Input 1* … *Input N* for every input the device has ("Input 1 (left)" on a 2-in interface). Stored in `settings.json` under `recording` (`channel` is `"mix"` or the input number; `"left"`/`"right"` from older versions read as 1 and 2). The browser build offers inputs 1 and 2. Then the meter, *Test your input*, the track to record (any; for drums the tuner and *Write it as tab* are hidden) and *Record only the loop* (punch-in).
  - **Level meter**: the recorded channel's peak in dBFS over −60…0 dB, with ticks at −12 and −6 dB, a peak-hold line and readout (1.5 s), and a **CLIP** light that latches when the recorded input reaches −0.2 dBFS (with *All inputs mixed*: any input) until clicked. Under it, on a device with 2–16 inputs, a small meter per input (peaks before the channel pick, from the recorder's `channels` in `recorder:level`); clicking one records from that input.
  - **Tuner** ([15](15-audio-input-and-transcription.md#tuner-a1-built)), **Timing** (the latency test, [17](17-recording-later-plans.md)) and **Export**.

### Ending a take

Nothing that was played is ever dropped, however the take ends. `RecordSession.endTake()` finishes and saves it before the app does what was asked.

| What you do | While counting in | While you play |
|---|---|---|
| Stop, `Shift+R`, Space, Play | Stops. "Stopped before the first bar, so there is no take." | The take is saved |
| Back to the start, `Home` | The same, with the playhead where it was | The take is saved, and the playhead goes back to where the take began (for a punch-in where playback began), not to the start of the song |
| `Esc` | Goes on. It closes a menu or pop-up that is open, else says how to stop | The same |
| A jump (the ruler, the map, the tab) | The take begins there instead | The take is saved |
| Another song, Songs, closing the window | Stops, with the message | The take is saved first. Going to the songs asks before that |
| The input is lost | Stops, and says that it was before the first bar | The take is saved up to there |

- Pressed while the take starts or is being saved, Back to the start and Record do nothing. Play and Space do nothing while it starts: the take plays the song itself, with `App.playTake()`, which never pauses.
- When the song that played doesn't stop within 3 seconds, the take isn't started, and the message says so.
- A lost input that is being reopened is waited for, 3 seconds at most: the browser may be asking for the microphone. After that the take isn't started, and the message says what it waits for.
- **A song that stands still.** `RecordSession.watch()` looks four times a second. A sleeping `AudioContext` is woken at once during the count-in. When the song hasn't moved 2 seconds after it should have, it is played once more; when that doesn't help, or it stands still for 2 seconds later on, the take ends, is saved, and the message says what happened.
- **Recorded, but the song never moved.** Only a stop during the count-in (or in the first half second after it) means "there is no take". Later, all of it is kept, placed from where the song was to begin, and the message says to check where it begins. When the song was played once more, that is where it was to begin the first time, also for a stop in the second count-in. A punch-in like that is saved whole and does not take the place of the take that plays.
- When a lost input comes back, "Reconnected to …" is added to the message about the take, so that both can be read.
- A take shorter than half a second counts too: whatever was heard of the song is kept.
- A punch-in that ends before its bars began says "Nothing was played in bars 4–5, so there is no take." One that ends inside them has silence for the rest of them; the take it was made from stays as it is.
- When saving fails, the take stays: on the desktop on disk if all of it is there ([Never losing a take](#never-losing-a-take)), otherwise and in the browser in memory, with a notice that has *Save again* and *Download WAV* (*Export WAV* on the desktop).
- The browser version has nothing on disk while it records. Closing or reloading its tab asks first; whoever leaves anyway loses the take.

## Milestones

| Step | Scope | Exit |
|---|---|---|
| R1 | Rust capture (`cpal`): device list, open/close input, meter events, record begin/end, host clock; file commands for `recordings/`. TS: WAV codec, resampler, timing fit, take model, with unit tests. | `cargo test` and `bun test` green on CI (Windows, Linux, macOS builds) |
| R2 | Record panel (input, channel, meter), take player in both engines, takes list (active, rename, delete, offset nudge), Tracks popover badge | Record a take on the reference PC and hear it replace the synth part, in time after nudging |
| R3 | Punch-in on the loop range | Punch a 4-bar range with no audible seam |
| R4 | Export WAV: per track and mix | Exported files line up sample-exactly in Reaper |

### Must be verified on the reference PC (cloud CI has no audio devices)

When these pass, mark the G2X Four as **Works** in [help/audio-interfaces.md](help/audio-interfaces.md). Add a row there for every interface a user reports through Report a problem.

- The G2X Four shows up as an input in WASAPI shared mode and records 5 minutes with no overruns.
- Input latency: record a click (metronome into the interface, or tap the strings on the click) and check the offset needed. Expected 5–25 ms; it should be the same within ±2 ms across 5 takes. Larger spread means the timing chain above has jitter somewhere.
- Takes stay in time over a 5-minute song (no drift), with the G2X as both input and output.
- `getOutputTimestamp()` returns sensible values in WebView2 (non-zero `performanceTime`).

## Future work

Recorded in the [roadmap](10-roadmap.md#recording-r1r4). Plans for the first three are in [17](17-recording-later-plans.md).

- **Automatic latency calibration.** Play a click through the output, record it back (loopback cable, or the guitar's pickup held near the headphones), cross-correlate, set the device's default offset. Also: auto-align a finished take against the tab's note onsets (onset detection, then the median difference to the expected onsets).
- **Tab follows the recording.** Detect onsets in a take and move the tab's timing (or write alphaTab sync points) so the score follows a loose performance instead of the strict grid. Overlaps with [15](15-audio-input-and-transcription.md) phase A2/A3.
- **Other export formats:** MP3, OGG (FLAC is done, see 17). MP3 needs an encoder whose license fits GPL-3.0 (LAME is LGPL, fine as a separate library).
- **Takes at other speeds** with a time-stretch worklet (for example Signalsmith Stretch, MIT), so slow practice still uses your own recordings.
- Comping (pick bars from several takes), take waveform view, recording several inputs at once.
- Using a take's analysis to suggest practice (listing takes is the `list_takes` MCP tool).
