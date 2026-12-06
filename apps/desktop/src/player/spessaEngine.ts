/**
 * Experimental audio engine (spike, docs/06#spessasynth-engine): SpessaSynth plays the
 * MIDI alphaTab generates, while alphaTab runs in external-media mode and only draws
 * the score and cursor from the positions this engine reports.
 *
 * Why: alphaSynth sums every track in one worklet output, so per-track effects are
 * impossible. SpessaSynth's worklet has a dry stereo output per MIDI channel (outputs
 * 2–17; the same signal it mixes into output 0), so each channel gets its own gain and,
 * for distorted guitars, an amp sim. Output 0 (with SpessaSynth's own reverb/chorus)
 * is not used; Fretline's reverb bus sits after the channel mix as before.
 */
import { Sequencer, WorkletSynthesizer } from 'spessasynth_lib';
import processorUrl from 'spessasynth_lib/dist/spessasynth_processor.min.js?url';
import { createAmp, type AmpVoice } from './amp.ts';
import { reverbFor } from './reverb.ts';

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
  private readonly master: GainNode;
  private readonly channelIn: GainNode[] = [];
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
  private rate = 1;
  private pendingLoad: { smf: ArrayBuffer; tracks: EngineTrack[]; durationMs: number } | null = null;
  /**
   * Receives the position while playing (alphaTab's updatePosition). Without sync points alphaTab's
   * time axis is playback time, i.e. song time divided by the speed, so that is what is reported.
   */
  onPosition: (ms: number) => void = () => {};

  /** Usable at once (mixer settings are kept); sound starts once {@link init} resolves. */
  constructor() {
    this.context = new AudioContext({ latencyHint: 'interactive' });
    // Install the reverb bus first so the mix below connects into it (reverb.ts shadows destination).
    reverbFor(this.context);
    this.master = this.context.createGain();
    this.master.connect(this.context.destination);
    for (let i = 0; i < CHANNELS; i++) {
      const g = this.context.createGain();
      g.connect(this.master);
      this.channelIn.push(g);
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
      seq.currentTime = Math.max(0, this.targetMs / 1000 - SEEK_EARLY_S);
    });
    this.synth = synth;
    this.seq = seq;
    const pending = this.pendingLoad;
    this.pendingLoad = null;
    if (pending) this.load(pending.smf, pending.tracks, pending.durationMs);
  }

  /** Load a new MIDI file (SMF bytes) and the track → channel/amp map. Stops playback. */
  load(smf: ArrayBuffer, tracks: EngineTrack[], durationMs: number): void {
    this.tracks = tracks;
    this.durationMs = durationMs;
    const seq = this.seq;
    if (!seq) {
      this.pendingLoad = { smf, tracks, durationMs };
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
        amp.output.connect(this.master);
        this.channelAmps[ch] = amp.output;
      } else {
        input.connect(this.master);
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
  private applyGains(): void {
    const now = this.context.currentTime;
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
    return this.master.gain.value;
  }
  set masterVolume(value: number) {
    this.master.gain.value = value;
  }
  seekTo(ms: number): void {
    // alphaTab passes playback time (see onPosition); the sequencer wants song time.
    this.targetMs = Math.max(0, ms * this.rate);
    const seq = this.seq;
    if (seq && !this.loading) seq.currentTime = Math.max(0, this.targetMs / 1000 - SEEK_EARLY_S);
  }
  play(): void {
    const seq = this.seq;
    void this.context.resume();
    if (seq && !this.loading) {
      // SpessaSynth resumes from its own paused time and can drop a seek made while paused, so seek again after starting.
      const resumeAt = seq.currentTime * 1000;
      seq.play();
      if (Math.abs(resumeAt - this.targetMs) > 20) seq.currentTime = Math.max(0, this.targetMs / 1000 - SEEK_EARLY_S);
    }
    clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      const s = this.seq;
      if (s && !this.loading && !s.paused) this.onPosition((s.currentTime * 1000) / this.rate);
    }, POSITION_INTERVAL_MS);
  }
  pause(): void {
    clearInterval(this.timer);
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
