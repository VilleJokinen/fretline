# 06 — Playback & audio

## Engine

By default Fretline uses **alphaSynth**, alphaTab's built-in SoundFont synthesizer (an opt-in second engine, SpessaSynth, is described [below](#spessasynth-engine-experimental)). It runs in an AudioWorklet in the WebView, generates audio from the MIDI that alphaTab produces for the loaded score, and reports position back to the main thread.

Consequences:

- Tempo changes are free and pitch-preserving. There's no time-stretching because there's no audio file.
- Each track is a MIDI channel, so mute, solo, volume and instrument changes are instant.
- Sound quality is bounded by the SoundFont.

## alphaTab player configuration

```ts
const api = new AlphaTabApi(el, {
  core: { useWorkers: true, fontDirectory: '/font/' },
  display: { layoutMode: LayoutMode.Page /* or Horizontal */, scale: 1.0 },
  player: {
    playerMode: PlayerMode.EnabledSynthesizer, // verify enum name in pinned version
    soundFont: '/soundfont/default.sf2',
    enableCursor: true,
    enableAnimatedBeatCursor: true,
    enableUserInteraction: true, // click-to-seek
    scrollMode: ScrollMode.Continuous,
  },
});
```

APIs used (from the [alphaTab API reference](https://alphatab.net/docs/reference/types/alphatabapi/)):

| Need                 | API                                                                  |
| -------------------- | -------------------------------------------------------------------- |
| Load song            | `api.tex(alphaTexString)` or `api.load(arrayBuffer)` for GP/MusicXML |
| Play / pause / stop  | `play()`, `pause()`, `playPause()`, `stop()`                         |
| Seek                 | `tickPosition` / `timePosition`                                      |
| Speed                | `playbackSpeed` (0.125–8.0)                                          |
| Loop                 | `isLooping` + `playbackRange = { startTick, endTick }`               |
| Count-in / metronome | `countInVolume`, `metronomeVolume`                                   |
| Mixer                | `changeTrackMute`, `changeTrackSolo`, `changeTrackVolume`            |
| Position events      | `playerPositionChanged`, `playedBeatChanged`, `playerFinished`       |
| Range events         | `playbackRangeChanged`                                               |

All alphaTab calls go through `player/AlphaTabPlayer.ts`. No other module imports alphaTab directly, so an alphaTab upgrade touches one file plus the converter.

## SoundFonts

- **Built-in:** the SONiVOX EAS bank that ships with alphaTab (`sonivox.sf2`, 1.35 MB, Apache-2.0). Small, so the installer stays small; its guitars are thin.
- **Better sounds (optional download):** Settings → Audio → "Download better sounds" fetches GeneralUser GS 2.0.3 by S. Christian Collins (32 MB `.sf2`) from the `soundfont-generaluser-gs-2.0.3` pre-release on GitHub, checks its SHA-256 (pinned in `src-tauri/src/soundfonts.rs`) and stores it in `soundfonts/`. The pre-release is made by the manual **Sound pack** workflow (`.github/workflows/sound-pack.yml`); its license asks for a local copy instead of links to the author's files. Chosen over MuseScore General: that one ships as `.sf3` (Ogg Vorbis), which alphaTab decodes in JS on every load, and the uncompressed full bank is far larger.
- **User SoundFonts:** "Add a SoundFont…" copies any `.sf2`/`.sf3` into `soundfonts/`. Pick one in the Sounds dropdown; "Remove this one" deletes it.
- `settings.audio.soundFont` holds `default` (built-in) or a file name in `soundfonts/`. A missing file falls back to the built-in bank with a notice.
- **Load strategy:** the chosen SoundFont is read before the player is created and passed in as bytes, so the built-in bank isn't loaded first. Switching songs never reloads it; switching SoundFonts pauses, resets and loads the new one (`AlphaTabPlayer.loadSoundFont`).
- Every track's sound (its `instrument` preset or GM program) comes from the chosen SoundFont, so a General MIDI bank is expected.

## Reverb

alphaSynth (TinySoundFont) has no reverb or chorus, and it mixes every track inside one AudioWorklet with one stereo output. So Fretline has one reverb room on the mix, in `player/reverb.ts`. Its amount is the **song's reverb** (Tracks → Song reverb, kept in the song's `view.json` as `reverb`); a song without one uses **Settings → Audio → Default reverb** (0–100 %, off by default).

- **Per-track reverb** (Tracks → Reverb, 0–100 % of the song's reverb, default 100 %, `view.json` `reverbSend`): a `TrackSend` per track scales the track's dry level (`1 − 0.25·amount·send`) and what it sends into the room (`ReverbBus.direct` / `ReverbBus.send`). It needs the track to reach Web Audio on its own: recorded takes and the SpessaSynth engine's channels. On alphaSynth the synth tracks are already summed, so in playback they all get the full song reverb; the mixer dims their reverb sliders and says so. Exports honour every track's send (below).

- alphaTab connects its worklet to `ctx.destination` and makes a new worklet on every play. The reverb bus shadows `destination` on that context instance (`Object.defineProperty`), so alphaTab connects into the bus, and the bus feeds the real destination. This leans on alphaTab internals (`api.player.output.context`, the `ctx.destination` connect); recheck on an alphaTab upgrade.
- Dry path: gain only, no added latency, so latency compensation is unchanged. Wet path: a `ConvolverNode` with a generated 2.2 s stereo impulse response, connected only while the amount is above 0.
- Per-track effects (amp, distortion, chorus, delay on one guitar) aren't possible on alphaSynth: the mix is already summed. They would need a forked worklet with one output per channel, or a second synced synth. Distorted guitar comes from the SoundFont's distortion/overdrive presets instead.

## Pan

Tracks → Pan (−100 % left … 100 % right, double-click centres; `view.json` `pan`, only where it differs from the song's own). A Song JSON track's `pan` (alphaTex `balance`) is where it starts.

- **alphaSynth** pans only through MIDI CC10, which alphaTab writes once per track from `playbackInfo.balance` (0–16). `AlphaTabPlayer` rewrites those CC10 events in `api.midiLoad` with the mixer's pan (7-bit, `panCc`). A changed pan needs a new MIDI, and loading one stops playback, so the app waits until a pan drag settles (250 ms), then pauses, regenerates and plays on. Not while recording.
- **SpessaSynth** gets MIDI with every track centred and pans each channel live with a `StereoPannerNode` after the amp sim.
- **Takes** pan with a `StereoPannerNode` per track (equal power, mono in).
- **Export** (docs/16#export): synth stems are rendered with the mixer's pans written into the export MIDI (balance), so stems are panned as heard. Take stems stay mono files; the mix places them with equal-power gains (`panGains`). The mix also gets the song's reverb with each track's send, convolved offline in 30 s chunks (`addReverbOffline`, same impulse response). Stems are written dry.

## SpessaSynth engine (experimental)

Settings → Audio → Experimental → "New audio engine (SpessaSynth)" (`settings.audio.experimentalEngine`, off by default, applies on restart; ADR-0008). Per-track effects, in `player/spessaEngine.ts` and `player/amp.ts`:

- alphaTab runs in `PlayerMode.EnabledExternalMedia`: it still renders, owns the cursor, loop range and speed, but plays nothing. `AlphaTabPlayer` sets `SpessaEngine` as the external-media handler; the engine reports its position every 15 ms through `output.updatePosition`.
- alphaTab's time axis without sync points is playback time (song time ÷ speed), so the engine divides by the rate when reporting and multiplies on `seekTo`.
- The MIDI is generated from the score again in SMF1 mode (`AlphaSynthMidiFileHandler(midi, true)`): alphaTab's own player uses MIDI 2.0 per-note bends, which a .mid can't hold. Multi-note bends may be off.
- SpessaSynth's worklet has 18 outputs: 0 is its mix with its own reverb/chorus, 2–17 are each MIDI channel's dry signal (the same signal it sums into 0). Fretline uses 2–17: one gain per channel (mute/solo/volume), the amp sim, the track's pan, then its reverb send into the master gains and the reverb bus. The metronome channel stays centred and dry.
- **Amp sim** (`settings.audio.ampSim`, on by default with the engine): tracks on GM distortion (30) or overdrive (29) are played as clean electric (27) through `createAmp` (pre-EQ, tanh WaveShaper with 4× oversampling, cab EQ). The score keeps its program.
- **Metronome:** alphaTab plays its metronome only through its own synth, so one click per beat of every played bar is written into the MIDI on the first channel no track uses (GM woodblock, high note on the downbeat). That channel's gain follows the metronome setting. With all 15 melodic channels taken there is no metronome.
- **Count-in:** `play()` schedules one bar of clicks on the audio clock (`noteOn` with a time), then starts the sequencer by timer after the bar (a few ms of jitter). alphaTab sees no position change meanwhile, so `countingIn` works as before.
- **SoundFont switch:** replaces the bank (`addSoundBank` with the same id) and reloads the MIDI so every channel picks its preset again. No restart needed.
- SpessaSynth quirks: a seek while paused can be dropped, so `play()` seeks again after starting; a seek exactly onto the song's last note-on is treated as finished and restarts from 0, so seeks land 5 ms early. `skipToFirstNoteOn` is off so time 0 is the song start.
- Size: +1.3 MB of JS (engine chunk 0.5 MB, worklet processor 0.85 MB), loaded only when the engine is on. `stb-vorbis` (a SpessaSynth dependency declared as `latest`) is pinned through `overrides` in the root `package.json`.

## Timing model

The audio clock is the master clock. The visuals follow it.

alphaTab's `playerPositionChanged` reports the current time and tick, but not on every frame. Custom views need a smooth per-frame time, so `clock.ts` interpolates:

```ts
class PlaybackClock {
  private anchorAudioMs = 0; // song time at last sync
  private anchorPerfMs = 0; // performance.now() at last sync
  private speed = 1;
  private playing = false;

  sync(audioMs: number) {
    this.anchorAudioMs = audioMs;
    this.anchorPerfMs = performance.now();
  }
  setSpeed(s: number) {
    this.sync(this.now());
    this.speed = s;
  }
  setPlaying(p: boolean) {
    this.sync(this.now());
    this.playing = p;
  }

  now(): number {
    if (!this.playing) return this.anchorAudioMs;
    return this.anchorAudioMs + (performance.now() - this.anchorPerfMs) * this.speed;
  }
}
```

Rules:

- `sync()` on every position event, seek, loop wrap, speed change and play/pause.
- If an incoming position is **behind** the interpolated time by < 15 ms, ease towards it over ~100 ms instead of jumping, to avoid visible back-steps. Any larger error snaps.
- Song time ↔ tick conversion uses alphaTab's tempo map (from the loaded MIDI), not the song's base tempo, because tempo changes exist.
- **Verified in M2 (alphaTab 1.9.0):** `PositionChangedEventArgs.currentTime` is scaled by `playbackSpeed` (at 50 % it reports twice the song time). The clock therefore syncs from `currentTick` mapped through the tempo map (`player/timeline.ts`), never from `currentTime`. Position events arrive about every 10 ms; the interpolation error at sync is ~1 ms median, < 10 ms p95.
- alphaTab's own cursor is hidden with CSS but left enabled, because click-to-seek and drag-to-select a loop range depend on it. Fretline draws its own box around the beat and washes the current and next bar from `boundsLookup` + `tickCache.findBeat`, at the latency-compensated time.

### Output latency compensation

What you **see** must match what you **hear**. Audio leaves the speakers `outputLatency` ms after it's generated.

- Read `AudioContext.outputLatency` + `baseLatency` from alphaTab's Web Audio output (`api.player.output.context`, not public API; ~50 ms in WebView2 on the dev machine) and apply it automatically. On top of that, allow a manual offset in Settings → Audio → Timing (−100…+200 ms) with a calibration panel behind **Calibrate…**: a flashing beat plus a click, where the user nudges until they line up.
- All visuals render at `clock.now() − latencyOffset`.

## Audio routing (reference setup)

The reference user plays through a multi-effects unit that is also the PC's USB audio interface (e.g. Zoom G2X Four into Reaper).

- **Recommended:** set the OS default output (or Fretline's output device, if `setOutputDevice` is supported; verify) to the interface. Headphones on the unit then carry **both** the processed guitar (hardware direct monitoring, ~0 ms) and Fretline's backing (WebView output latency). The guitar never passes through the PC, so there's no added latency on the instrument.
- Fretline captures the interface's input only while recording a take ([16](16-recording.md), native `cpal` capture). It never monitors it: the guitar still reaches your ears through the unit's direct monitoring.
- WebView2 audio goes through WASAPI shared mode, which typically adds roughly 10–30 ms of output latency. That's fine for playback, compensated visually, and irrelevant to the guitar signal.

## Transport features

| Feature      | Behaviour                                                                                                                                                                                                                                                            |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Play / pause | `Space`. Resumes from cursor                                                                                                                                                                                                                                         |
| Count-in     | Toggle `C`. 1 bar at current speed, before play and before each loop pass (configurable: first pass only / every pass)                                                                                                                                               |
| Click        | Toggle `M` (the metronome). A tick on every beat, accent on downbeat, own volume                                                                                                                                                                                     |
| Speed        | `↑`/`↓` ±5 %, `Shift+↑/↓` ±1 %. Range 25–200 %. Shown as % and effective BPM                                                                                                                                                                                         |
| Loop         | Select bars first (drag in the tab or on the progress bar, click a part, or `[` / `]` at the cursor bar), then `L` or the Loop button turns looping on and off. Selecting never turns looping on by itself, and neither do the speed trainer or Claude's `open_song` |
| Seek         | `←`/`→` previous/next bar; `Shift+←/→` previous/next section; `Home` or the button beside Play goes back to the start of the loop, or of the song without one                                                                                                        |
| Mixer        | Per track: mute, solo, volume. `1`–`8` solo track N, `Shift+1–8` mute                                                                                                                                                                                                |
| Mute me      | `P` toggles muting your own part (★ in Mix; at first all `lead`/`rhythm` tracks), so the band plays without it                                                                                                                                                       |
| Stop         | `Esc` stops. The cursor returns to where playback started (configurable)                                                                                                                                                                                             |

## Loop edge cases

- Loop boundaries snap to bar starts by default. `Alt+[`/`Alt+]` set them at beat precision.
- Notes still sounding at the loop end (let-ring, bends, vibrato) get cut when playback wraps. This is acceptable in v1. alphaTab handles the note-offs on seek.
- Count-in inside a loop plays **before** the loop start. The cursor waits at the loop start during the count-in.
- alphaTab 1.9 only counts in when playback starts, and its own looping wraps without one. For "every pass" Fretline turns alphaTab's looping off, lets playback stop at the loop end (`playerFinished`, then a stopped state) and starts it again from the loop start. "First pass only" uses alphaTab's seamless looping.
- alphaTab 1.9 bug: pausing during a count-in leaves the player unable to start again until `stop()`. `AlphaTabPlayer.pause()` stops and restores the position instead while a count-in is running.

## Future: better-sounding backing (post-v1)

Three options, in order of effort:

1. **MIDI export → DAW.** Built ([03](03-song-format.md#exported-formats)). Use real drum and amp plugins in Reaper.
2. **Sample-based drum engine** in Rust (`cpal`), driven by the same MIDI, with a quality free drum sample set. alphaTab's synth then mutes the drum channel. This needs a shared clock between the Rust engine and the WebView, which is the hardest part.
3. **Audio stem sync.** Play a real audio file (e.g. Demucs-separated stems of the user's own recording) and sync the tab to it with alphaTab's external-media player mode (verify availability in the pinned version) plus a sync-point editor.

Each needs its own ADR before work starts.
