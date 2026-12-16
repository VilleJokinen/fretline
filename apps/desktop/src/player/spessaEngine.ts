/**
 * Experimental audio engine (spike, docs/06#spessasynth-engine): SpessaSynth plays the
 * MIDI alphaTab generates, while alphaTab runs in external-media mode and only draws
 * the score and cursor from the positions this engine reports.
 *
 * Why: alphaSynth sums every track in one worklet output, so per-track effects are
 * impossible. SpessaSynth's worklet has a dry stereo output per MIDI channel (outputs
 * 2–17; the same signal it mixes into output 0), so each channel gets its own gain and,
 * for distorted guitars, an amp sim. Output 0 (with SpessaSynth's own reverb/chorus)
 * is not used. Each channel then goes through its track's pan and its own send into
 * Fretline's reverb bus (reverb.ts), so pan and reverb are per track here.
 */
import { Sequencer, WorkletSynthesizer } from 'spessasynth_lib';
import processorUrl from 'spessasynth_lib/dist/spessasynth_processor.min.js?url';
import { createAmp, type AmpVoice } from './amp.ts';
import { reverbFor, type TrackSend } from './reverb.ts';

/** First worklet output carrying a MIDI channel's dry signal. */
const CHANNEL_OUTPUT_BASE = 2;
const CHANNELS = 16;
/**
 * SpessaSynth treats a seek that lands exactly on the song's last note-on as "finished" and
 * restarts from 0 on play. Seeking a hair earlier avoids it (spike workaround).
 */
const SEEK_EARLY_S = 0.005;
/** How often the playing position is pushed to alphaTab. */
const POSITION_INTERVAL_MS = 15;
/** A reported position this far from the last seek target means the seek has not landed yet. */
const SEEK_SETTLE_MS = 250;
/** Give up waiting for a seek to land after this long. */
const SEEK_SETTLE_TIMEOUT_MS = 500;

/** Exposes the worklet node, which SpessaSynth keeps protected, to connect channel outputs. */
class ChannelSynth extends WorkletSynthesizer {
  get node(): AudioWorkletNode {
    return this.worklet;
  }
}

export interface EngineTrack {
  /** MIDI channels the track plays on (alphaTab's primary and secondary channel). */
  channels: number[];
  /** Amp sim for this track, or null for none. */
  amp: AmpVoice | null;
}

export class SpessaEngine {
  readonly context: AudioContext;
  private synth: ChannelSynth | null = null;
  private seq: Sequencer | null = null;
  /** Master volume, twice: for the dry signal and for what goes into the reverb. */
  private readonly master: { dry: GainNode; wet: GainNode };
  private readonly channelIn: GainNode[] = [];
  /** Per channel, after the amp: the track's pan, then its reverb send. */
  private readonly channelPan: StereoPannerNode[] = [];
  private readonly channelSend: TrackSend[] = [];
  private pans = new Map<number, number>();
  private reverbSends = new Map<number, number>();
  private channelAmps: (AudioNode | null)[] = new Array<AudioNode | null>(CHANNELS).fill(null);
  private tracks: EngineTrack[] = [];
  private mutes = new Set<number>();
  private solos = new Set<number>();
  private volumes = new Map<number, number>();
  private timer = 0;
  private durationMs = 0;
  /** Where playback should start from while paused, kept until SpessaSynth confirms it. */
  private targetMs = 0;
  /** True between loading a song and SpessaSynth reporting it loaded (seeks sent before are lost). */
  private loading = false;
  /** play() came while loading (an edit reloads the MIDI during playback): start once the song is in. */
  private playAfterLoad = false;
  /** When the last seek was sent to the worklet, until a reported position shows it landed. */
  private seekSent: number | null = null;
  private rate = 1;
  private pendingLoad: { smf: ArrayBuffer; tracks: EngineTrack[]; durationMs: number; metronomeChannel: number | null } | null = null;
  /** Channel the MIDI's metronome clicks are on (null when every channel is taken). */
  private metronomeChannel: number | null = null;
  private metronome = { on: false, volume: 1 };
  private countIn: { beats: number; beatSeconds: number } | null = null;
  private countInTimer = 0;
  private countingIn = false;
  /**
   * Receives the position while playing (alphaTab's updatePosition). Without sync points alphaTab's
   * time axis is playback time, i.e. song time divided by the speed, so that is what is reported.
   */
  onPosition: (ms: number) => void = () => {};

  /** Usable at once (mixer settings are kept); sound starts once {@link init} resolves. */
  constructor() {
    this.context = new AudioContext({ latencyHint: 'interactive' });
    const bus = reverbFor(this.context);
    this.master = { dry: this.context.createGain(), wet: this.context.createGain() };
    this.master.dry.connect(bus.direct);
    this.master.wet.connect(bus.send);
    for (let i = 0; i < CHANNELS; i++) {
      const g = this.context.createGain();
      const pan = this.context.createStereoPanner();
      const send = bus.createSend(this.master.dry, this.master.wet);
      pan.connect(send.input);
      g.connect(pan);
      this.channelIn.push(g);
      this.channelPan.push(pan);
      this.channelSend.push(send);
    }
  }

  async init(soundFont: ArrayBuffer): Promise<void> {
    await this.context.audioWorklet.addModule(processorUrl);
    const synth = new ChannelSynth(this.context);
    await synth.isReady;
    await synth.soundBankManager.addSoundBank(soundFont, 'main');
    for (let i = 0; i < CHANNELS; i++) synth.node.connect(this.channelIn[i]!, CHANNEL_OUTPUT_BASE + i);
    const seq = new Sequencer(synth, { skipToFirstNoteOn: false });
    seq.loopCount = 0;
    seq.eventHandler.addEvent('songChange', 'fretline', () => {
      this.loading = false;
      // Looping is alphaTab's job (it seeks back); SpessaSynth's own song loop would jump on its own.
      seq.loopCount = 0;
      this.seek(seq);
      if (this.playAfterLoad) {
        this.playAfterLoad = false;
        this.startSequencer();
      }
    });
    this.synth = synth;
    this.seq = seq;
    const pending = this.pendingLoad;
    this.pendingLoad = null;
    if (pending) this.load(pending.smf, pending.tracks, pending.durationMs, pending.metronomeChannel);
  }

  /** Load a new MIDI file (SMF bytes) and the track → channel/amp map. Stops playback. */
  load(smf: ArrayBuffer, tracks: EngineTrack[], durationMs: number, metronomeChannel: number | null = null): void {
    this.tracks = tracks;
    this.durationMs = durationMs;
    this.metronomeChannel = metronomeChannel;
    this.applyPans();
    const seq = this.seq;
    if (!seq) {
      this.pendingLoad = { smf, tracks, durationMs, metronomeChannel };
      this.applyGains();
      return;
    }
    this.pause();
    this.loading = true;
    seq.loadNewSongList([{ binary: smf, fileName: 'fretline.mid' }]);
    seq.playbackRate = this.rate;
    this.routeAmps();
    this.applyGains();
  }

  setAmp(track: number, amp: AmpVoice | null): void {
    const t = this.tracks[track];
    if (!t) return;
    t.amp = amp;
    this.routeAmps();
  }

  private routeAmps(): void {
    for (let ch = 0; ch < CHANNELS; ch++) {
      const input = this.channelIn[ch]!;
      input.disconnect();
      this.channelAmps[ch] = null;
      const track = this.tracks.find((t) => t.channels.includes(ch));
      if (track?.amp) {
        const amp = createAmp(this.context, track.amp);
        input.connect(amp.input);
        amp.output.connect(this.channelPan[ch]!);
        this.channelAmps[ch] = amp.output;
      } else {
        input.connect(this.channelPan[ch]!);
      }
    }
  }

  // ── Mixer ──────────────────────────────────────────────────────────────

  setMute(track: number, on: boolean): void {
    if (on) this.mutes.add(track);
    else this.mutes.delete(track);
    this.applyGains();
  }
  setSolo(track: number, on: boolean): void {
    if (on) this.solos.add(track);
    else this.solos.delete(track);
    this.applyGains();
  }
  setVolume(track: number, v: number): void {
    this.volumes.set(track, v);
    this.applyGains();
  }
  /**
   * Pan −1 (left) … 1 (right). The MIDI this engine gets has every track centred
   * (AlphaTabPlayer.loadEngineMidi), so this is the only pan.
   */
  setPan(track: number, pan: number): void {
    this.pans.set(track, pan);
    this.applyPans();
  }
  /** Reverb send 0 (dry) … 1 (the song's reverb in full). */
  setReverbSend(track: number, amount: number): void {
    this.reverbSends.set(track, amount);
    this.applyPans();
  }
  private applyPans(): void {
    const now = this.context.currentTime;
    for (let ch = 0; ch < CHANNELS; ch++) {
      const i = this.tracks.findIndex((t) => t.channels.includes(ch));
      // Channels no track owns (the metronome) stay centred and dry.
      this.channelPan[ch]!.pan.setTargetAtTime(i < 0 ? 0 : (this.pans.get(i) ?? 0), now, 0.01);
      this.channelSend[ch]!.amount = i < 0 ? 0 : (this.reverbSends.get(i) ?? 1);
    }
  }
  /** Replace the SoundFont. Reload the MIDI afterwards so every channel picks its preset again. */
  async setSoundFont(soundFont: ArrayBuffer): Promise<void> {
    this.pause();
    await this.synth?.soundBankManager.addSoundBank(soundFont, 'main');
  }

  setMetronome(on: boolean, volume: number): void {
    this.metronome = { on, volume };
    this.applyGains();
  }

  /** Count-in for the next {@link play}: one bar of clicks, then the song starts. Null for none. */
  prepareCountIn(countIn: { beats: number; beatSeconds: number } | null): void {
    this.countIn = countIn;
  }

  private applyGains(): void {
    const now = this.context.currentTime;
    for (let ch = 0; ch < CHANNELS; ch++) {
      if (!this.tracks.some((t) => t.channels.includes(ch))) this.channelIn[ch]?.gain.setTargetAtTime(0, now, 0.01);
    }
    if (this.metronomeChannel !== null) {
      const g = this.metronome.on || this.countingIn ? this.metronome.volume : 0;
      this.channelIn[this.metronomeChannel]?.gain.setTargetAtTime(g, now, 0.005);
    }
    this.tracks.forEach((t, i) => {
      const audible = !this.mutes.has(i) && (this.solos.size === 0 || this.solos.has(i));
      const g = audible ? (this.volumes.get(i) ?? 1) : 0;
      for (const ch of t.channels) this.channelIn[ch]?.gain.setTargetAtTime(g, now, 0.01);
    });
  }

  // ── alphaTab IExternalMediaHandler ─────────────────────────────────────

  get backingTrackDuration(): number {
    return this.durationMs;
  }
  get playbackRate(): number {
    return this.rate;
  }
  set playbackRate(value: number) {
    this.rate = value;
    if (this.seq) this.seq.playbackRate = value;
  }
  get masterVolume(): number {
    return this.master.dry.gain.value;
  }
  set masterVolume(value: number) {
    this.master.dry.gain.value = value;
    this.master.wet.gain.value = value;
  }
  seekTo(ms: number): void {
    // alphaTab passes playback time (see onPosition); the sequencer wants song time.
    this.targetMs = Math.max(0, ms * this.rate);
    const seq = this.seq;
    if (seq && !this.loading) this.seek(seq);
  }

  private seek(seq: Sequencer): void {
    seq.currentTime = Math.max(0, this.targetMs / 1000 - SEEK_EARLY_S);
    this.seekSent = performance.now();
  }
  play(): void {
    void this.context.resume();
    const countIn = this.countIn;
    this.countIn = null;
    if (countIn && this.synth && this.metronomeChannel !== null) {
      this.playCountIn(countIn, this.synth, this.metronomeChannel);
      return;
    }
    this.startSequencer();
  }

  /** Clicks scheduled on the audio clock; the song starts on the beat after the bar (timer, ~ms jitter). */
  private playCountIn(countIn: { beats: number; beatSeconds: number }, synth: ChannelSynth, ch: number): void {
    this.countingIn = true;
    this.applyGains();
    synth.programChange(ch, 114);
    const t0 = this.context.currentTime + 0.05;
    for (let b = 0; b < countIn.beats; b++) {
      const t = t0 + b * countIn.beatSeconds;
      const key = b === 0 ? 84 : 79;
      synth.noteOn(ch, key, b === 0 ? 110 : 85, { time: t });
      synth.noteOff(ch, key, { time: t + countIn.beatSeconds / 4 });
    }
    const startAt = t0 + countIn.beats * countIn.beatSeconds;
    clearTimeout(this.countInTimer);
    this.countInTimer = window.setTimeout(
      () => {
        this.countingIn = false;
        this.applyGains();
        this.startSequencer();
      },
      (startAt - this.context.currentTime) * 1000,
    );
  }

  private startSequencer(): void {
    const seq = this.seq;
    if (seq && this.loading) this.playAfterLoad = true;
    if (seq && !this.loading) {
      // SpessaSynth resumes from its own paused time and can drop a seek made while paused, so seek again after starting.
      const resumeAt = seq.currentTime * 1000;
      seq.play();
      if (Math.abs(resumeAt - this.targetMs) > 20) this.seek(seq);
    }
    clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      const s = this.seq;
      if (!s || this.loading || s.paused) return;
      const ms = s.currentTime * 1000;
      // A seek (or the one after a reload) lands in the worklet a moment later; until it does,
      // currentTime can still report the old place (after an edit's reload: the song start).
      if (this.seekSent !== null) {
        if (Math.abs(ms - this.targetMs) > SEEK_SETTLE_MS && performance.now() - this.seekSent < SEEK_SETTLE_TIMEOUT_MS) return;
        this.seekSent = null;
      }
      this.onPosition(ms / this.rate);
    }, POSITION_INTERVAL_MS);
  }
  pause(): void {
    this.playAfterLoad = false;
    clearInterval(this.timer);
    clearTimeout(this.countInTimer);
    if (this.countingIn) {
      this.countingIn = false;
      this.applyGains();
    }
    const seq = this.seq;
    if (!seq) return;
    seq.pause();
    if (!this.loading) this.targetMs = seq.currentTime * 1000;
  }

  get outputLatencyMs(): number {
    const total = (this.context.outputLatency || 0) + (this.context.baseLatency || 0);
    return Number.isFinite(total) ? Math.round(total * 1000) : 0;
  }

  destroy(): void {
    clearInterval(this.timer);
    this.synth?.destroy();
    void this.context.close();
  }
}
