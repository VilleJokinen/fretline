/**
 * Recording takes over the open song (docs/16): the Record panel's state, the
 * recording run, the song's takes and which of them replace synth parts.
 */
import { loadable } from '../platform/chunks.ts';
import { describeInputError, inputFaultOf } from './webInput.ts';
import type { App } from '../app.svelte.ts';
import { tickToMs } from '../player/timeline.ts';
import { isFlac } from './flac.ts';
import { isRefusedAudio, storeTake, takeForUpload } from './takeCodec.ts';
import type { InputDevice, InputFault, InputFaultKind, InputLevel, OpenedInput, RecorderBackend, RecordingInfo } from './backend.ts';
import type { InputReport } from '../support/inputReport.ts';
import { describeFault, inputWarnings, isFatal, parseRecorderError, resolveDevice } from './faults.ts';
import { fillGaps, findGaps } from './gaps.ts';
import { CLIP, judgeInputTest, PLAY_MS, QUIET_MS, recordedInput, type LevelSample, type TestResult } from './inputTest.ts';
import type { CalibrationRecord, InputChannel } from '../settings/settings.ts';
import { parseSpoolMeta, unpackSpool, type SpoolMeta } from './spool.ts';
import type { CalibrationResult } from './calibrate.ts';
import { TunerSmoother, tuningMidis } from './tuner.ts';
import type { TranscribeTakeInput } from './transcribe.ts';
import { pitchName, type Activations, type Sensitivity } from '@fretline/song-core';
import { alignTake, exportStamp, fit, MixAccumulator, stemFileName, type Stem } from './mix.ts';
import { addReverbOffline } from '../player/reverb.ts';
import { DEMO_CANT } from './messages.ts';
import { peak, placeRecording } from './place.ts';
import { resample } from './resample.ts';
import { PUNCH_FADE_MS, splice } from './splice.ts';
import { TakePlayer, type TakeVoice } from './takePlayer.ts';
import { renderBackingStem } from '../backing/export.ts';
import {
  activeTake,
  addTake,
  emptyTakes,
  findTake,
  mergeRemoteTakes,
  newTakeId,
  nextTakeName,
  parseTakes,
  removeTake,
  renameTake,
  restoreTake,
  serializeTakes,
  setActive,
  setOffset,
  TAKE_RATE,
  trackKey,
  trackTakes,
  type RemoteTake,
  type Take,
  type TakesFile,
} from './takes.ts';
import { deleteTake, downloadTake, ShareError, updateTake, uploadTake, type SharedSong } from '../shared/client.ts';
import { AnchorEstimator, clockOffset, median, outputMap, songMsAtRecorderMs, type ClockSample, type RunMapping } from './timing.ts';
import { detectOnsets } from './onsets.ts';
import { decodeWav, encodeWav, f32FromBytes } from './wav.ts';
import { PRODUCT_NAME } from '../product.ts';

const INDEX = 'takes.json';
/** Audio kept before the playback start, so a nudge earlier still has something to play. */
const PRE_ROLL_KEEP_MS = 1000;
/** Position events after which a take's place is steady enough to be written next to its spool. */
const MIN_EVENTS = 10;
/** The song should have begun this long ago, or has stood still for this long: something is wrong. */
const STILL_MS = 2000;
/** How late a song may begin after the count-in, or without one, for a stop then to be one before anything was played. */
const LATE_MS = 500;
/** The song began this far from where the take was started: the user went there during the count-in. */
const MOVED_MS = 1000;
/** Record, and an input that has to wait for another one, give up after this long. */
const WAIT_MS = 3000;
const LATE = Symbol('late');

/** Pause, and resolve once the player says it isn't playing: true, or false when it hasn't said so after `ms`. */
export function stopped(
  p: { pause(): void; onState: { on(fn: (e: { playing: boolean }) => void): () => void } },
  playing: () => boolean,
  ms = 3000,
): Promise<boolean> {
  return new Promise((resolve) => {
    let off = () => {};
    const done = (yes: boolean) => {
      off();
      clearTimeout(timer);
      resolve(yes);
    };
    const timer = setTimeout(() => done(!playing()), ms);
    off = p.onState.on((e) => {
      if (!e.playing) done(true);
    });
    p.pause();
    if (!playing()) done(true);
  });
}
/** Below this peak a take is almost certainly the wrong input (or a muted one). */
const SILENT_PEAK = 0.002;
/** Exports run this long past the song's end, for ringing notes and late takes. */
const EXPORT_TAIL_MS = 2000;
/** How often the placement of a take in progress is written next to its spool. */
const SPOOL_META_MS = 2000;
/** A spool that can't be recovered (its song is gone) is dropped after this long. */
const SPOOL_KEEP_SECS = 14 * 24 * 3600;

/**
 * Samples and stamps as captured, with lost audio put back as silence (gaps.ts). Only when the
 * recorder says audio was lost: the browser's stamps are message times and too jittery to trust.
 */
function rawRecording(info: RecordingInfo, bytes: ArrayBuffer, alwaysLookForGaps = false) {
  const samples = f32FromBytes(bytes);
  const lost = info.overruns + (info.glitches ?? 0);
  const gaps = lost > 0 || alwaysLookForGaps ? findGaps(info.stamps, info.sampleRate) : [];
  const filled = fillGaps(samples, info.stamps, gaps);
  const gapMs = (gaps.reduce((n, g) => n + g.frames, 0) / info.sampleRate) * 1000;
  return {
    raw: {
      samples: filled.samples,
      sampleRate: info.sampleRate,
      stamps: filled.stamps,
      beganAtMs: info.beganAtMs,
      overruns: info.overruns,
    },
    gaps: gaps.length,
    gapMs,
  };
}

/** What keeps Record from starting: the dock says it in the button's place, with what can be done about it. */
export type Hindrance = 'song' | 'demo' | 'unsaved' | 'sounds' | 'track' | 'input' | 'busy';

/** The loudest of each stretch of the take being recorded, to draw while it grows: song time (ms) and peak, in turn. */
export interface LiveTake {
  track: number;
  /** The song time that is kept: a punch-in keeps only its bars. */
  fromMs: number;
  toMs: number;
  levels: number[];
}

export type RecordStatus = 'idle' | 'starting' | 'recording' | 'saving';

/** A finished take the browser would not store: it is only in memory until saved, downloaded or discarded. */
export interface UnsavedTake {
  songId: string;
  songTitle: string;
  key: string;
  take: Take;
  samples: Float32Array;
  /** The browser has no room for it; else something else went wrong. */
  full: boolean;
}

/** Under this much free space the browser is warned about before a take: a minute of one. */
const LOW_ROOM_BYTES = 60 * TAKE_RATE * 3;

/** A removed take whose audio is still on disk, so Undo can put it back. */
interface DeletedTake {
  songId: string;
  key: string;
  take: Take;
  /** Where it was in the track's list. */
  index: number;
  wasActive: boolean;
  /** The track's active take right after the removal. */
  activeAfter: string | null;
}

interface Run {
  songId: string;
  track: number;
  key: string;
  clock: { offset: number; rttMs: number };
  anchor: AnchorEstimator;
  outputSamples: { contextTime: number; performanceTime: number }[];
  hostMinusCtx: number[];
  playFromMs: number;
  /** Where the playhead was when the take began, which Back to the start goes to. */
  fromTick: number;
  /** There is a count-in before the first bar. */
  countIn: boolean;
  /** Stop when the song reaches this time (ms), if finite. */
  stopAtMs: number;
  keepToMs: number;
  restore: { speed: number };
  /** Punch-in: played bars replaced (inclusive), their song-time range, and the take punched into. */
  punch: { first: number; last: number; fromMs: number; toMs: number; base: Take | null } | null;
  unsub: (() => void)[];
  device: string;
  /** The take's id, also the name of its spool on disk. */
  takeId: string;
  /** When the spool's placement was last written (performance.now). */
  metaAt: number;
  /** Why the take was ended early (the input went, the song stood still), for the saved message. */
  lost: string | null;
  /** When the player was asked to play, or said that it does (performance.now); null before that. */
  playedAt: number | null;
  /** The song should have begun by now, and hasn't. */
  stuck: boolean;
  live: LiveTake;
}

export class RecordSession {
  /** The Record panel is open (the input is open while it is). */
  open = $state(false);
  devices = $state.raw<InputDevice[]>([]);
  input = $state.raw<OpenedInput | null>(null);
  inputError = $state<string | null>(null);
  /** What `inputError` is about, for the short words in the dock. */
  inputFault = $state<InputFaultKind | null>(null);
  /** The input failed (or the saved one is missing) and Fretline is trying to reopen it. */
  reconnecting = $state(false);
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** The saved input wasn't there, so another one is open. */
  private fellBack = false;
  private recovering = false;
  level = $state.raw<InputLevel>({ peak: 0, rms: 0 });
  /** The input reached full scale since the clip light was last cleared. */
  clipped = $state(false);
  /** "Test your input" in progress or its result (docs/16#test-your-input). */
  inputTest = $state.raw<{ step: 'quiet' | 'play'; endsAt: number } | { step: 'done'; result: TestResult } | null>(null);
  private testSamples: { quiet: LevelSample[]; play: LevelSample[] } | null = null;
  private testTimer: ReturnType<typeof setTimeout> | null = null;
  /** Steadied tuner pitch in Hz, null when nothing is ringing (see tuner.ts). */
  tunerHz = $state<number | null>(null);
  /** The tuner shows a held reading: the note has stopped. */
  tunerStale = $state(false);
  private smoother = new TunerSmoother();
  /** Track index that records. */
  armed = $state(-1);
  status = $state<RecordStatus>('idle');
  /** Record only the loop range (punch-in), with a bar of pre-roll and post-roll. */
  punch = $state(false);
  /** Last result or problem, shown in the panel. */
  message = $state<string | null>(null);
  takes = $state.raw<TakesFile>(emptyTakes());
  unsaved = $state.raw<UnsavedTake | null>(null);
  /** Bumped when loaded take audio changes, so `replaced` is reactive. */
  private version = $state(0);
  /** Export progress text while exporting, else null. */
  exporting = $state<string | null>(null);
  /** Folder of the last export, for "Show folder". */
  exportedTo = $state<string | null>(null);
  /** An automatic latency calibration is running. */
  calibrating = $state(false);
  /** The last calibration of the current input, for "Offset −14 ms, spread 0.6 ms". */
  calibration = $state.raw<(CalibrationResult & { device: string }) | null>(null);
  /** A calibration that differs from the stored offset by more than a few ms, waiting for the user's choice. */
  pendingCalibration = $state.raw<(CalibrationResult & { device: string }) | null>(null);
  /** Take being auto-aligned, or null. */
  aligning = $state<string | null>(null);
  /** The last lining up that moved an offset, for Undo. */
  alignUndo = $state.raw<{ key: string; id: string; before: number; after: number } | null>(null);
  exportTracks = $state(true);
  exportMix = $state(true);
  /** Takes whose audio is loaded (id → samples at TAKE_RATE). */
  private readonly audio = new Map<string, Float32Array>();
  /** Takes whose audio the decoder refused, and why: not fetched again while the app runs. */
  private readonly refused = new Map<string, string>();
  private readonly voices = new Map<string, TakeVoice>();
  songId: string | null = null;
  private loadSeq = 0;
  /** The last read of a song's takes.json; Undo waits for it. */
  private indexRead: Promise<unknown> = Promise.resolve();
  /** The open song's takes.json is being read. */
  private reading = false;
  private readonly deleted = new Set<DeletedTake>();
  /** Every take that was deleted, from before it leaves the list on: what is left of one on disk isn't recovered. */
  private readonly removed = new Set<string>();
  private run: Run | null = null;
  /** The input's level and faults: heard from the first opening on. A closed input has none. */
  private listening: Promise<(() => void)[]> | null = null;
  readonly player = new TakePlayer();
  /** The input failed while a take was starting: why. */
  private lostAtStart: string | null = null;
  /** A take has ended, in whatever way: whether it was stored. `message` says what became of it. */
  onEnded: (kept: boolean) => void = () => {};

  constructor(
    private readonly app: App,
    private readonly backend: RecorderBackend,
  ) {}

  /** The open song can have takes: it is in the library (not a built-in demo). */
  get available(): boolean {
    const cur = this.app.current;
    return !!cur && cur.source !== 'builtin' && !!this.app.score;
  }

  /** Tracks that can record: all of them, drums included (takes are plain audio). */
  get recordable(): number[] {
    return this.app.mixer.map((t) => t.index);
  }

  /** The armed track is a drum track: no tuner, no transcription (both are pitch based). */
  get armedIsDrums(): boolean {
    return !!this.app.mixer[this.armed]?.isPercussion;
  }

  keyOf(index: number): string {
    return trackKey(this.app.songData?.tracks[index]?.id, index);
  }

  takesOf(index: number): Take[] {
    return trackTakes(this.takes, this.keyOf(index)).takes;
  }

  activeOf(index: number): Take | null {
    return activeTake(this.takes, this.keyOf(index));
  }

  get deviceKey(): string {
    return this.input?.id ?? this.app.settings.recording.device ?? 'default';
  }

  /** The calibration that set the current input's offset, if any. */
  get storedCalibration(): CalibrationRecord | null {
    return this.app.settings.recording.calibrations[this.deviceKey] ?? null;
  }

  /** Offset new takes on the current input start with. */
  get defaultOffset(): number {
    return this.app.settings.recording.offsets[this.deviceKey] ?? 0;
  }

  /** The take being recorded, as far as it is. Not reactive: `level` changes with it. */
  get live(): LiveTake | null {
    return this.status === 'recording' || this.status === 'saving' ? (this.run?.live ?? null) : null;
  }

  /** How long the take being recorded is, in ms of the song. Not reactive: ask again. */
  get takeMs(): number {
    // Also after another place was picked during the count-in: the take begins there.
    if (this.app.player?.countingIn) return 0;
    return this.run && this.status === 'recording' ? Math.max(0, this.app.clock.now() - this.run.playFromMs) : 0;
  }

  // ── Panel and input ──────────────────────────────────────────────────

  /** The input is being opened, and the browser may be asking whether it may. */
  opening = $state(false);
  private opened: Promise<void> = Promise.resolve();

  /** Resolves when the input is open, or can't be. */
  setOpen(open: boolean): Promise<void> {
    // Record pressed while Tracks is still opening the input: the take waits for it, or for the one that was picked since.
    if (open && this.open) return this.opened.then(() => (this.opening ? this.settled() : undefined));
    const done = this.changeOpen(open);
    if (open) this.opened = done;
    return done;
  }
  private async changeOpen(open: boolean): Promise<void> {
    if (open === this.open) return;
    this.open = open;
    // Hiding the panel while recording only hides it: the input closes when the take is saved.
    if (!open && this.status !== 'idle') return;
    if (open && this.input) return;
    if (open) {
      this.arm();
      this.opening = true;
      await (this.listening ??= Promise.all([this.backend.onLevel((l) => this.onLevel(l)), this.backend.onError((f) => this.onFault(f))]));
      if (this.open && !this.input) await this.openInput();
      if (this.open) void this.recoverSpools().then((m) => m && (this.message = m));
    } else {
      this.stopReconnect();
      this.cancelTest();
      this.overtake();
      this.opening = false;
      this.input = null;
      this.level = { peak: 0, rms: 0 };
      this.smoother.reset();
      this.tunerHz = null;
      await this.inOrder(() => this.backend.close()).catch(() => {});
    }
  }

  /** The session is idle again: close the input if Tracks was left meanwhile, which only hid it. */
  private async closeIfLeft(): Promise<void> {
    if (this.open) return;
    this.open = true;
    await this.setOpen(false);
  }

  /** Pick the track to record on, unless one of this song's is picked already: your own part, a pitched one if there is. */
  private arm(): void {
    if (this.recordable.includes(this.armed)) return;
    const mine = this.app.mixer.find((t) => t.mine && !t.isPercussion);
    this.armed = mine?.index ?? this.recordable[0] ?? -1;
  }

  private onLevel(l: InputLevel): void {
    if (!this.input) return;
    this.level = l;
    if (this.run?.anchor.count && this.status === 'recording') this.run.live.levels.push(this.app.clock.now(), l.peak);
    // The take's input clipped (for the mix: any input, which distorts the mix too).
    const picked = this.input ? recordedInput(this.app.settings.recording.channel, this.input.channels) : null;
    const ch = l.channels;
    if (l.peak >= CLIP || (ch && (picked === null ? ch.some((p) => p >= CLIP) : (ch[picked - 1] ?? 0) >= CLIP))) this.clipped = true;
    const t = this.inputTest;
    if (this.testSamples && t && t.step !== 'done') this.testSamples[t.step].push({ peak: l.peak, rms: l.rms, channels: l.channels });
    const now = performance.now();
    this.tunerHz = this.smoother.push(l.pitch, now);
    this.tunerStale = this.smoother.stale(now);
  }

  /** Open-string pitches (MIDI, string 1 first) of the armed track, for the tuner. */
  get tunerStrings(): number[] {
    const t = this.app.songData?.tracks[this.armed];
    return tuningMidis(t?.tuning, t?.kind);
  }

  /** Problems with the open input that don't stop it: a Bluetooth call-mode mic, a missing channel. */
  get inputNotes(): string[] {
    return inputWarnings(this.input, this.app.settings.recording.channel);
  }

  /** The recording-input part of Report a problem (support/inputReport.ts). Never throws. */
  async reportInfo(): Promise<InputReport> {
    const b = this.backend;
    const safe = <T>(p: Promise<T> | undefined, or: T): Promise<T> => (p ? p.catch(() => or) : Promise.resolve(or));
    const [devices, listed, faults, spools, nowMs] = await Promise.all([
      safe(b.inputReport?.(), null),
      b.inputReport ? Promise.resolve([]) : safe(b.inputs(), [] as InputDevice[]),
      safe(b.faults?.(), [] as InputFault[]),
      safe(b.spools?.(), []),
      safe(b.clockNow(), 0).then((n) => n || null),
    ]);
    const r = this.app.settings.recording;
    return {
      devices,
      listed,
      input: this.input,
      inputError: this.inputError,
      channel: r.channel,
      savedDevice: !!r.device,
      fellBack: this.fellBack,
      offsetMs: this.defaultOffset,
      calibration: this.storedCalibration,
      faults,
      spools: spools.filter((s) => s.id !== this.run?.takeId).length,
      nowMs,
    };
  }

  // ── When the input fails (docs/16#when-the-input-fails) ──────────────

  private onFault(f: InputFault): void {
    if (f.kind === 'glitch' || f.kind === 'notice') return;
    if (f.kind === 'resumed') {
      if (!this.reconnecting) this.inputError = null;
      return;
    }
    const name = this.input?.name ?? null;
    this.inputError = describeFault(f.kind, f.message, name);
    this.inputFault = f.kind;
    if (!isFatal(f.kind)) return;
    const run = this.run;
    if (run && this.status === 'recording') {
      // Keep what was recorded up to here: stop and save it, then reconnect.
      run.lost =
        f.kind === 'deviceLost' ? `${name ? `“${name}”` : 'The input'} was disconnected, so the recording stopped there.` : this.inputError;
      void this.finish().then(() => {
        if (this.message) this.endedByInput = { said: this.message, shown: this.message };
        this.scheduleReconnect(1000);
      });
      return;
    }
    if (this.status === 'starting') this.lostAtStart = this.inputError;
    // While a take starts or is saved this waits until that is done.
    this.scheduleReconnect(f.kind === 'invalidated' ? 300 : 1500);
  }

  private stopReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnecting = false;
  }

  /** Try to reopen the input until it works (or the panel closes), backing off to every 5 s. */
  private scheduleReconnect(delay = 1500): void {
    if (!this.open || this.reconnectTimer) return;
    this.reconnecting = true;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (!this.open) return this.stopReconnect();
      if (this.status !== 'idle') return this.scheduleReconnect(delay);
      const hadError = this.inputError;
      const wasFallback = this.fellBack;
      await this.refreshDevices();
      // A take may have begun meanwhile, or Tracks been left: opening the input again would cut it.
      if (!this.open) return this.stopReconnect();
      if (this.status !== 'idle') return this.scheduleReconnect(delay);
      // On a fallback input, only reopen once the saved one is back.
      if (wasFallback && this.input && resolveDevice(this.savedDevice, this.devices).how === 'missing') return this.scheduleReconnect(3000);
      const ok = await this.openInput();
      // Something else was asked of the input meanwhile. It has a timer of its own if it fails.
      if (ok === null) return void (this.reconnecting = !!this.reconnectTimer);
      if (ok && !this.fellBack) {
        this.reconnecting = false;
        if (hadError || wasFallback) this.sayOfInput(`Reconnected to ${this.input?.name ?? 'the input'}.`);
      } else this.scheduleReconnect(Math.min(5000, delay * 1.5));
    }, delay);
  }

  /** What became of the take that the lost input ended: it stays readable when the input is said to be back. */
  private endedByInput: { said: string; shown: string } | null = null;
  private sayOfInput(text: string): void {
    const e = this.endedByInput;
    if (!e || this.message !== e.shown) return void (this.message = text);
    this.message = e.shown = `${e.said} ${text}`;
  }

  private get savedDevice(): { id: string | null; name: string | null } {
    const r = this.app.settings.recording;
    return { id: r.device, name: r.deviceName };
  }

  async refreshDevices(): Promise<void> {
    try {
      this.devices = await this.backend.inputs();
    } catch (e) {
      this.inputError = `Couldn't list input devices: ${errText(e)}`;
    }
  }

  /** Goes up with each opening and closing of the input. */
  private turn = 0;
  private giveWay = () => {};
  /** What is asked of the input last counts: an opening that still waits, for the browser's question say, changes nothing any more. */
  private overtake(): number {
    this.giveWay();
    return ++this.turn;
  }

  /** Open the saved input (found by name if its id changed), else the default. True when it is open, null when it was overtaken. */
  openInput(): Promise<boolean | null> {
    // Not under a take: once it is saved.
    if (this.status !== 'idle') {
      this.opening = false;
      this.putOff = true;
      this.scheduleReconnect(300);
      return Promise.resolve(null);
    }
    this.putOff = false;
    const turn = this.overtake();
    const wanted = () => turn === this.turn;
    const overtaken = new Promise<null>((done) => (this.giveWay = () => done(null)));
    const opened = this.openSaved(wanted).finally(() => {
      if (wanted()) this.opening = false;
    });
    return (this.opens = Promise.race([opened, overtaken]));
  }

  /** An input was picked during a take and isn't open yet. */
  private putOff = false;

  /** The last opening. A take waits for it. */
  private opens: Promise<unknown> = Promise.resolve();
  /** Resolves when no input is being opened any more. */
  private async settled(): Promise<void> {
    let last;
    do await (last = this.opens);
    while (last !== this.opens);
  }

  /** The last opening or closing on the desktop. */
  private last: Promise<unknown> = Promise.resolve();
  /** How long one may take before the next goes on without it: a driver can hang. The recorder itself gives up after 10 s. */
  stuckMs = 15_000;
  /**
   * On the desktop the inputs open and close one after the other, so that a device is let go before it is opened again. One
   * that is stuck is not waited for: if it is done after all, the recorder drops it. A browser's can wait for its question
   * for ever, so there none is waited for, and its recorder drops the late one too.
   */
  private inOrder<T>(job: () => Promise<T>): Promise<T> {
    if (!this.backend.spools) return job();
    const before = this.last;
    const done = before.then(job);
    this.last = before.then(() => Promise.race([done.catch(() => {}), new Promise((r) => setTimeout(r, this.stuckMs))]));
    return done;
  }

  /** Open an input when it is its turn. Not after three seconds of waiting for the one before it: then it says so and is tried again. */
  private openInOrder(device: string | null, wanted: () => boolean): Promise<OpenedInput | null> {
    return new Promise((resolve, reject) => {
      let waits = true;
      const timer = setTimeout(() => {
        waits = false;
        reject(LATE);
      }, WAIT_MS);
      this.inOrder(async () => {
        clearTimeout(timer);
        return waits && wanted() ? this.backend.open(device, this.app.settings.recording.channel) : null;
      }).then(resolve, reject);
    });
  }

  private async openSaved(wanted: () => boolean): Promise<boolean | null> {
    const r = this.app.settings.recording;
    this.inputError = null;
    let want = r.device;
    let missing = false;
    if (r.device) {
      if (!this.devices.length) await this.refreshDevices();
      // The browser lists devices without ids until it has permission: let it resolve the id itself.
      if (this.devices.length && this.devices.every((d) => d.id)) {
        const found = resolveDevice(this.savedDevice, this.devices);
        if (found.how === 'name') this.adoptDeviceId(r.device, found.id!);
        want = found.how === 'missing' ? null : found.id;
        missing = found.how === 'missing';
      }
    }
    if (!wanted()) return null;
    try {
      const input = await this.openInOrder(want, wanted);
      if (!wanted() || !input) return null;
      this.input = input;
      this.fellBack = missing || (!!r.device && this.input.id !== this.app.settings.recording.device);
      if (this.fellBack) {
        this.sayOfInput(
          `${r.deviceName ? `“${r.deviceName}”` : 'The saved input'} isn’t connected, so ${this.input.name} is open. ${PRODUCT_NAME} switches back when it is plugged in.`,
        );
        this.scheduleReconnect(3000);
      }
      // Browsers only show device names once permission is granted, so list again now.
      void this.refreshDevices();
      return true;
    } catch (e) {
      if (!wanted()) return null;
      this.input = null;
      this.level = { peak: 0, rms: 0 };
      const { kind, message } = parseRecorderError(e);
      this.inputFault = kind === 'other' ? inputFaultOf(e) : kind;
      this.inputError =
        e === LATE
          ? this.waitsFor
          : kind === 'other'
            ? `Couldn't open the input: ${describeInputError(e)}`
            : describeFault(kind, message, r.deviceName ?? null);
      if (e === LATE || (isFatal(kind) && kind !== 'permission')) this.scheduleReconnect(2000);
      return false;
    }
  }

  /** After what the user has allowed, closed or plugged in. */
  async retryInput(): Promise<void> {
    if (this.opening || this.status !== 'idle') return;
    this.opening = true;
    await this.openInput();
  }

  /** The saved input came back under a new id (another USB port): keep using it, and its offset. */
  private adoptDeviceId(oldId: string, newId: string): void {
    this.app.updateSettings((s) => {
      s.recording.device = newId;
      const offsets = s.recording.offsets;
      if (offsets[oldId] !== undefined && offsets[newId] === undefined) s.recording.offsets = { ...offsets, [newId]: offsets[oldId]! };
      const cals = s.recording.calibrations;
      if (cals[oldId] && !cals[newId]) s.recording.calibrations = { ...cals, [newId]: cals[oldId]! };
    });
  }

  // ── Test your input (docs/16#test-your-input) ───────────────────────

  /** Two seconds of silence, five of playing, then a verdict with what to change. */
  testInput(): void {
    if (!this.input || this.status !== 'idle' || this.calibrating) return;
    this.cancelTest();
    this.clipped = false;
    this.testSamples = { quiet: [], play: [] };
    this.inputTest = { step: 'quiet', endsAt: performance.now() + QUIET_MS };
    this.testTimer = setTimeout(() => {
      this.inputTest = { step: 'play', endsAt: performance.now() + PLAY_MS };
      this.testTimer = setTimeout(() => this.finishTest(), PLAY_MS);
    }, QUIET_MS);
  }

  private finishTest(): void {
    const s = this.testSamples;
    this.testTimer = null;
    this.testSamples = null;
    if (!s || !this.input) return void (this.inputTest = null);
    const result = judgeInputTest(s.quiet, s.play, this.app.settings.recording.channel, this.input.channels);
    this.inputTest = { step: 'done', result };
  }

  cancelTest(): void {
    if (this.testTimer) clearTimeout(this.testTimer);
    this.testTimer = null;
    this.testSamples = null;
    this.inputTest = null;
  }

  /** Record from another input of the open device (from the test's suggestion or the per-input meters). */
  async setChannel(channel: InputChannel): Promise<void> {
    this.cancelTest();
    this.clipped = false;
    await this.setDevice(this.app.settings.recording.device, channel);
  }

  async setDevice(device: string | null, channel = this.app.settings.recording.channel): Promise<void> {
    const r = this.app.settings.recording;
    const name = device ? (this.devices.find((d) => d.id === device)?.name ?? (device === r.device ? r.deviceName : null)) : null;
    this.app.updateSettings((s) => {
      s.recording.device = device;
      s.recording.deviceName = name;
      s.recording.channel = channel;
    });
    this.stopReconnect();
    if (this.open) await this.openInput();
  }

  // ── Takes of the open song ───────────────────────────────────────────

  /** The song's score is loaded: read its takes and load the active ones. */
  async songLoaded(): Promise<void> {
    const cur = this.app.current;
    const id = cur && cur.source !== 'builtin' ? cur.id : null;
    // Opening another song ends the take first (App.open). Whatever else changed the song, the take is kept in its own.
    if (this.run && this.run.songId !== id) await this.endTake();
    // A nudge that waits for the next one is stored before the takes are read again.
    this.saveNow();
    const seq = ++this.loadSeq;
    this.reading = false;
    if (id !== this.songId) {
      this.audio.clear();
      this.voices.clear();
      this.takes = emptyTakes();
      this.alignUndo = null;
    }
    this.songId = id;
    if (this.armed >= this.app.mixer.length) this.armed = -1;
    // Tracks can be open already, from before the song had its tracks: with none picked, Record would do nothing.
    if (this.open) this.arm();
    if (!id) return this.apply();
    try {
      // What was changed last is in it.
      const read = this.inTurn(id, () => this.backend.read(id, INDEX));
      this.indexRead = read;
      this.reading = true;
      const bytes = await read;
      if (seq !== this.loadSeq) return;
      this.reading = false;
      this.takes = parseTakes(bytes ? new TextDecoder().decode(bytes) : null);
      this.unread = false;
    } catch (e) {
      if (seq !== this.loadSeq) return;
      this.reading = false;
      console.error('reading takes failed', e);
      this.takes = emptyTakes();
      this.unread = true;
      this.message = `Couldn’t read this song’s takes: ${errText(e)}`;
    }
    const remote = this.sharedSong() && this.app.shared?.takes;
    if (remote) return this.remoteTakes(remote);
    await this.loadActive(seq);
  }

  // ── Shared songs (docs/22#takes): every take is on the server too ──────

  /** The open song's shared record, when it is a shared song. */
  private sharedSong(id = this.songId): SharedSong | null {
    return (id?.startsWith('shared-') && this.app.shared?.byId(id)) || null;
  }

  /** The last take list from the server, to tell our own changes from theirs. */
  private remote = new Map<string, RemoteTake>();
  private uploading = new Set<string>();

  /** Who may rename, move or delete a shared take: whoever recorded it, or the song's owner. */
  mayChange(t: Take): boolean {
    if (!t.shared) return true;
    return t.by === (this.sharedSong()?.me ?? this.app.settings.profile.id) || this.sharedSong()?.role === 'owner';
  }

  /** Deleting this take takes it from the whole band, with no Undo: ask before doing it. */
  deletesForEveryone(t: Take): boolean {
    return !!(t.shared && this.sharedSong());
  }

  private refuse(t: Take): void {
    const who = this.app.shared.members.find((m) => m.id === t.by)?.name ?? 'a bandmate';
    this.message = `${t.name} is ${who}’s take: only they can change it.`;
  }

  /** The server's take list for the open shared song arrived or changed. */
  async remoteTakes(list: RemoteTake[]): Promise<void> {
    const id = this.songId;
    const shared = this.sharedSong(id);
    if (!id || !shared || this.app.shared.conn?.shared.id !== id) return;
    let upload: Take[] = [];
    let gone: Take[] = [];
    try {
      await this.changeTakes(id, (now) => {
        if (id !== this.songId) return now;
        // Together with the merge: what differs from this list afterwards is our own change, and goes to the server.
        this.remote = new Map(list.map((t) => [t.id, t]));
        // Takes deleted by their owner: drop their audio here too.
        gone = Object.values(now.tracks)
          .flatMap((tt) => tt.takes)
          .filter((t) => t.shared && !this.remote.has(t.id));
        const merged = mergeRemoteTakes(now, list);
        upload = merged.upload;
        return merged.file;
      });
    } catch (e) {
      return console.error('storing the band’s takes failed', e);
    }
    if (id !== this.songId) return;
    for (const t of gone) {
      this.audio.delete(t.id);
      this.voices.delete(t.id);
      void this.backend.delete(id, t.file).catch(() => {});
    }
    for (const t of upload) void this.upload(id, shared, t);
    await this.loadActive();
  }

  /** Share a take recorded here (or one that was here before the song was shared). */
  private async upload(songId: string, shared: SharedSong, take: Take): Promise<void> {
    if (this.uploading.has(take.id)) return;
    this.uploading.add(take.id);
    try {
      const bytes = await takeForUpload(this.backend, songId, take.file);
      if (!bytes) return;
      const key = Object.entries(this.takes.tracks).find(([, tt]) => tt.takes.some((t) => t.id === take.id))?.[0];
      if (!key) return;
      await uploadTake(
        shared,
        take.id,
        {
          track: key,
          name: take.name,
          startMs: take.startMs,
          offsetMs: take.offsetMs,
          durationMs: take.durationMs,
          ...(take.punch ? { punch: take.punch } : {}),
        },
        bytes,
      );
      // The server's new take list follows on the connection and marks it shared.
      if (songId === this.songId) this.app.shared.quotaFull = false;
    } catch (e) {
      if (songId === this.songId) {
        this.message = `${take.name} isn’t shared yet: ${errText(e)}`;
        // The band's recordings are full: the banner says so and what to do, for as long as it lasts.
        if (e instanceof ShareError && e.status === 507) this.app.shared.quotaFull = true;
      }
    } finally {
      this.uploading.delete(take.id);
    }
  }

  /** Our own changes to shared takes (name, offset) go to the server. */
  private pushChanges(songId: string, file: TakesFile): void {
    const shared = this.sharedSong(songId);
    if (!shared) return;
    for (const tt of Object.values(file.tracks))
      for (const t of tt.takes) {
        const r = this.remote.get(t.id);
        if (!t.shared || !r || !this.mayChange(t)) continue;
        const patch: { name?: string; offsetMs?: number } = {};
        if (t.name !== r.name) patch.name = t.name;
        if (t.offsetMs !== r.offsetMs) patch.offsetMs = t.offsetMs;
        if (patch.name === undefined && patch.offsetMs === undefined) continue;
        this.remote.set(t.id, { ...r, ...patch });
        void updateTake(shared, t.id, patch).catch((e) => (this.message = `Couldn’t update ${t.name}: ${errText(e)}`));
      }
  }

  private async loadActive(seq = this.loadSeq): Promise<void> {
    const id = this.songId;
    if (!id) return;
    for (const tt of Object.values(this.takes.tracks)) {
      const t = tt.takes.find((x) => x.id === tt.active);
      if (!t || this.audio.has(t.id)) continue;
      const refused = this.refused.get(t.id);
      if (refused) {
        this.message = refused;
        continue;
      }
      try {
        let bytes = await this.backend.read(id, t.file);
        const shared = !bytes && t.shared ? this.sharedSong(id) : null;
        if (shared) {
          // A bandmate's take: fetch it once, then it plays from this device.
          this.message = `Fetching ${t.name}…`;
          bytes = await storeTake(this.backend, id, t.file, await downloadTake(shared, t.id));
          if (this.message === `Fetching ${t.name}…`) this.message = '';
        }
        if (seq !== this.loadSeq || id !== this.songId) return;
        if (!bytes) {
          this.message = `${t.name}'s audio file is missing.`;
          continue;
        }
        // A FLAC take an older version stored as it came from the server: keep it as WAV from now on.
        if (isFlac(bytes)) bytes = await storeTake(this.backend, id, t.file, bytes);
        const wav = decodeWav(bytes);
        this.audio.set(t.id, wav.channels[0]!);
      } catch (e) {
        this.message = `Couldn't load ${t.name}: ${errText(e)}`;
        if (isRefusedAudio(errText(e))) this.refused.set(t.id, this.message);
      }
    }
    this.apply();
  }

  /** A loaded take's samples (mono, TAKE_RATE), for drawing its waveform. */
  samplesOf(takeId: string): Float32Array | undefined {
    void this.version;
    return this.audio.get(takeId);
  }

  /** Track indices whose synth part a take replaces right now. */
  get replaced(): Set<number> {
    void this.version;
    const out = new Set<number>();
    if (this.app.speed !== 1) return out;
    for (const t of this.app.mixer) {
      const take = this.activeOf(t.index);
      if (take && this.audio.has(take.id)) out.add(t.index);
    }
    return out;
  }

  private voiceFor(take: Take): TakeVoice | null {
    const samples = this.audio.get(take.id);
    if (!samples) return null;
    const startMs = take.startMs + take.offsetMs;
    const v = this.voices.get(take.id);
    if (v && v.samples === samples && v.startMs === startMs) return v;
    const nv = { samples, sampleRate: TAKE_RATE, startMs };
    this.voices.set(take.id, nv);
    return nv;
  }

  /** Push active takes to the take player and the mixer. */
  apply(): void {
    const voices = new Map<number, TakeVoice>();
    for (const t of this.app.mixer) {
      const take = this.activeOf(t.index);
      const v = take ? this.voiceFor(take) : null;
      if (v) voices.set(t.index, v);
    }
    // While recording, the armed track's take is quiet: you hear yourself through the interface.
    if (this.run) voices.delete(this.run.track);
    this.player.setVoices(voices);
    if (!this.run) this.release();
    this.version++;
    this.player.silent = this.app.speed !== 1;
    this.app.refreshMixer();
  }

  /**
   * Keep only the takes that play decoded: a take is 11 MB a minute, and practicing a part records many
   * on one song. Choosing one again reads it back. Not while recording: a punch-in builds on its base.
   */
  private release(): void {
    const playing = new Set(Object.values(this.takes.tracks).map((t) => t.active));
    for (const id of this.audio.keys()) {
      if (playing.has(id)) continue;
      this.audio.delete(id);
      this.voices.delete(id);
    }
  }

  /** Mixer state for the takes: called from App.applyMixer. */
  applyGains(gains: Map<number, number>, master: number): void {
    for (const [i, g] of gains) this.player.setGain(i, g);
    this.player.setMasterVolume(master);
  }

  /** Mixer pan and reverb send per track, for the takes that play instead of the synth. */
  applyMix(mix: Map<number, { pan: number; reverb: number }>): void {
    for (const [i, m] of mix) {
      this.player.setPan(i, m.pan);
      this.player.setReverbSend(i, m.reverb);
    }
  }

  /** The open song's takes.json is there but couldn't be read: `takes` is empty, and saving it would lose them all. */
  private unread = false;

  /** A song's takes as saved: the open song's, read again when that failed before. Throws when they can't be read. */
  private async currentTakes(songId: string): Promise<TakesFile> {
    if (songId === this.songId) {
      // Again when the song was loaded once more meanwhile: `takes` is what that reading gives.
      do await this.indexRead.catch(() => {});
      while (songId === this.songId && this.reading);
      if (songId === this.songId && !this.unread) return this.takes;
    }
    const file = await this.readTakes(songId);
    if (songId === this.songId && this.unread) {
      this.takes = file;
      this.unread = false;
    }
    return file;
  }

  /** The last thing done with each song's takes.json. */
  private readonly turns = new Map<string, Promise<unknown>>();
  /** Reading and writing a song's takes.json, one after the other in the order they were asked for. */
  private inTurn<T>(songId: string, job: () => Promise<T>): Promise<T> {
    const done = (this.turns.get(songId) ?? Promise.resolve()).then(job);
    this.turns.set(
      songId,
      done.catch(() => {}),
    );
    return done;
  }

  private writeIndex(songId: string, file: TakesFile): Promise<void> {
    return this.backend.write(songId, INDEX, new TextEncoder().encode(serializeTakes(file)));
  }

  /**
   * Change a song's takes and store them. `change` gets them as they are at that moment and answers at once, so that nothing
   * done meanwhile is lost: the open song's change at once, another's when its file has been read.
   */
  private async changeTakes(songId: string, change: (now: TakesFile) => TakesFile): Promise<void> {
    while (songId === this.songId && this.reading) await this.indexRead.catch(() => {});
    if (songId === this.songId && !this.unread) {
      const file = (this.takes = change(this.takes));
      this.pushChanges(songId, file);
      return this.inTurn(songId, () => this.writeIndex(songId, file));
    }
    await this.inTurn(songId, async () => {
      const file = change(await this.readTakes(songId));
      if (songId === this.songId && this.unread) {
        this.takes = file;
        this.unread = false;
      }
      this.pushChanges(songId, file);
      await this.writeIndex(songId, file);
    });
  }

  /**
   * Add audio from elsewhere (a backing clip, docs/27 M5) as a new take of track `index`, playing
   * instead of the synth. The offset is 0: the audio is already where it plays.
   */
  async addTakeFrom(index: number, samples: Float32Array, startMs: number, name: string): Promise<Take | null> {
    const songId = this.songId;
    if (!songId) return null;
    if (this.status !== 'idle') {
      this.message = 'Wait for the recording to finish.';
      return null;
    }
    if (!samples.length) {
      this.message = 'That clip has no audio to use.';
      return null;
    }
    const id = newTakeId();
    const take: Take = {
      id,
      name,
      file: `${id}.wav`,
      createdAt: new Date().toISOString(),
      startMs: Math.round(startMs * 100) / 100,
      offsetMs: 0,
      durationMs: Math.round((samples.length / TAKE_RATE) * 1000),
    };
    try {
      await this.backend.write(songId, take.file, encodeWav({ sampleRate: TAKE_RATE, channels: [samples] }));
      if (songId !== this.songId) return null;
      const key = this.keyOf(index);
      await this.changeTakes(songId, (now) => addTake(now, key, take));
    } catch (e) {
      this.message = `The take was not saved: ${errText(e)}`;
      return null;
    }
    this.audio.set(id, samples);
    const shared = this.sharedSong(songId);
    if (shared) void this.upload(songId, shared, take);
    await this.loadActive();
    this.message = `${take.name} added to ${this.app.mixer[index]?.name ?? 'the track'}; it plays instead of the synth.`;
    return take;
  }

  /** A take's WAV file, for copying it to the backing clips. */
  async takeWav(takeId: string): Promise<Uint8Array | null> {
    const songId = this.songId;
    const t = findTake(this.takes, takeId);
    if (!songId || !t) return null;
    return (await this.backend.read(songId, t.file)) ?? null;
  }

  async choose(index: number, takeId: string | null): Promise<void> {
    if (!this.songId) return;
    const key = this.keyOf(index);
    await this.changeTakes(this.songId, (now) => setActive(now, key, takeId));
    await this.loadActive();
  }

  async nudge(index: number, takeId: string, offsetMs: number): Promise<void> {
    if (!this.songId) return;
    const t = this.takesOf(index).find((x) => x.id === takeId);
    if (t && !this.mayChange(t)) return this.refuse(t);
    const key = this.keyOf(index);
    const move = (now: TakesFile) => setOffset(now, key, takeId, offsetMs);
    // A hand nudge after lining up is the user's call now: Undo would throw it away.
    if (this.alignUndo?.id === takeId) this.alignUndo = null;
    this.takes = move(this.takes);
    this.apply();
    if (!this.reading) return this.scheduleSave();
    // The takes are being read again, without this: it is done once more in what comes.
    await this.moveTake(this.songId, move).catch((e) => (this.message = `Saving takes failed: ${errText(e)}`));
  }

  /** Change where a take plays, store it, and play it from there. */
  private async moveTake(songId: string, move: (now: TakesFile) => TakesFile): Promise<void> {
    try {
      await this.changeTakes(songId, move);
    } finally {
      this.apply();
    }
  }

  /** Offsets change in quick steps: save once they settle. */
  private saveTimer = 0;
  private scheduleSave(): void {
    const id = this.songId;
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      if (id && id === this.songId) this.saveNow();
    }, 400);
  }
  private saveNow(): void {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    if (this.songId) void this.changeTakes(this.songId, (now) => now).catch((e) => (this.message = `Saving takes failed: ${errText(e)}`));
  }

  async rename(index: number, takeId: string, name: string): Promise<void> {
    if (!this.songId) return;
    const t = this.takesOf(index).find((x) => x.id === takeId);
    if (t && !this.mayChange(t)) return this.refuse(t);
    const key = this.keyOf(index);
    await this.changeTakes(this.songId, (now) => renameTake(now, key, takeId, name));
  }

  /**
   * Take the take out of takes.json at once, but keep its audio until the Undo toast goes
   * away. takes.json never names a file that isn't there.
   */
  async remove(index: number, takeId: string): Promise<void> {
    const id = this.songId;
    if (!id) return;
    const key = this.keyOf(index);
    const before = trackTakes(this.takes, key);
    const shared = this.sharedSong(id);
    const t = before.takes.find((x) => x.id === takeId);
    if (shared && t?.shared) {
      // Deleting a shared take deletes it for everyone, at once (no Undo).
      if (!this.mayChange(t)) return this.refuse(t);
      try {
        await deleteTake(shared, t.id);
      } catch (e) {
        this.message = `Couldn’t delete ${t.name}: ${errText(e)}`;
        return;
      }
      this.remote.delete(t.id);
      this.removed.add(t.id);
      await this.changeTakes(id, (now) => removeTake(now, key, takeId).file);
      this.audio.delete(t.id);
      this.voices.delete(t.id);
      await this.backend.delete(id, t.file).catch(() => {});
      this.app.notify(`Deleted ${t.name} for everyone`);
      return this.loadActive();
    }
    const { removed } = removeTake(this.takes, key, takeId);
    if (!removed) return;
    let activeAfter: string | null = null;
    this.removed.add(takeId);
    try {
      await this.changeTakes(id, (now) => {
        const { file } = removeTake(now, key, takeId);
        activeAfter = trackTakes(file, key).active;
        return file;
      });
    } catch (e) {
      this.removed.delete(takeId);
      throw e;
    }
    this.audio.delete(removed.id);
    this.voices.delete(removed.id);
    const gone: DeletedTake = {
      songId: id,
      key,
      take: removed,
      index: before.takes.indexOf(removed),
      wasActive: before.active === removed.id,
      activeAfter,
    };
    this.deleted.add(gone);
    this.app.notify(`Deleted ${removed.name}`, {
      label: 'Undo',
      run: () => void this.restore(gone),
      dismiss: () => void this.purge(gone),
    });
    await this.loadActive();
  }

  /** Undo a removal. Works after a song switch too. */
  private async restore(gone: DeletedTake): Promise<void> {
    if (!this.deleted.delete(gone)) return;
    const { songId, key, take } = gone;
    this.removed.delete(take.id);
    try {
      await this.changeTakes(songId, (now) =>
        restoreTake(now, key, take, gone.index, gone.wasActive && trackTakes(now, key).active === gone.activeAfter),
      );
      if (songId === this.songId) await this.loadActive();
    } catch (e) {
      this.app.notify(`Couldn't restore ${take.name}: ${errText(e)}`);
    }
  }

  /** Delete a removed take's audio: Undo is gone. */
  private async purge(gone: DeletedTake): Promise<void> {
    if (!this.deleted.delete(gone)) return;
    await this.backend.delete(gone.songId, gone.take.file).catch((e) => console.error('deleting take audio failed', e));
    // One that was never stored has its recovery copy still.
    await this.backend.spoolDiscard?.(gone.take.id).catch(() => {});
  }

  /** The app is closing: delete what is still waiting for Undo. */
  async flushDeletes(): Promise<void> {
    await Promise.all([...this.deleted].map((d) => this.purge(d)));
  }

  /** Keep this take's offset as the starting offset for new takes on this input. */
  useOffsetAsDefault(take: Take): void {
    const key = this.deviceKey;
    this.app.updateSettings((s) => {
      s.recording.offsets = { ...s.recording.offsets, [key]: take.offsetMs };
    });
  }

  // ── Line up with the tab (docs/17#1-automatic-offset-global-shift) ──────────────

  /** Why a take can't be lined up now, or null. */
  get alignBlocker(): string | null {
    if (this.status !== 'idle') return 'Wait for the recording to finish.';
    if (this.aligning) return 'A take is being lined up.';
    if (!this.app.player || !this.app.timeline) return 'The score is still loading.';
    return null;
  }

  /**
   * Find the notes in a take and move its offset so they sit on the tab's grid. Only the offset
   * changes (Undo puts it back); below 60 % matched notes nothing changes.
   */
  /** Take being transcribed (its id), for the panel. */
  transcribing = $state<string | null>(null);

  /** Experimental setting; when off, no transcription UI is shown and the model never loads. */
  get transcribeEnabled(): boolean {
    return this.app.settings.display.transcription;
  }

  /** Why a take of the track (else of the armed one) can't be written as tab now, or null. */
  whyNotAsTab(index = this.armed): string | null {
    if (!this.transcribeEnabled) return '“Write it as tab” is off in Settings.';
    if (this.app.mixer[index]?.isPercussion) return 'Guitar and bass can be written as tab, drums can’t.';
    if (!this.backend.activations) return 'Writing a take as tab needs the desktop app.';
    if (this.status !== 'idle') return 'Not while recording.';
    if (this.transcribing) return 'A take is being written as tab.';
    if (!this.app.timeline) return 'The song is still loading.';
    return null;
  }

  /** What the armed track is, for transcription: kind, tuning (Song JSON names) and frets. */
  private instrumentOf(index: number): { kind: 'guitar' | 'bass'; tuning: string[]; tuningName?: string; frets?: number; capo?: number } {
    const t = this.app.songData?.tracks[index];
    if (t && (t.kind === 'guitar' || t.kind === 'bass') && t.tuning?.length)
      return { kind: t.kind, tuning: t.tuning, tuningName: t.tuningName, frets: t.frets, capo: t.capo };
    const midis = this.app.player?.trackTuning(index) ?? tuningMidis(undefined, 'guitar');
    // Lowest string at A1 or below: a bass (a 7-string guitar's low B is B1).
    return { kind: Math.min(...midis) <= 33 ? 'bass' : 'guitar', tuning: midis.map(pitchName) };
  }

  /**
   * The take being transcribed, after the model ran: notes found at each sensitivity, so the panel
   * can show them before a draft is made. Cleared by Create draft, Cancel, or another take.
   */
  transcription = $state<{
    takeId: string;
    index: number;
    counts: Record<Sensitivity, number>;
    guided: boolean;
    /** The take sounds shifted from the tab by this many semitones (tuned down, capo), if it clearly does. */
    shift: number | null;
    /** Transcribe for the shifted tuning (on by default when a shift is found; shown in the panel). */
    useShift: boolean;
  } | null>(null);
  /** The model's output for `transcription`, and the input it was made with. `lib`: transcribe.ts, loaded with the first take that is transcribed. */
  private transcribeRun: { input: TranscribeTakeInput; act: Activations; lib: typeof import('./transcribe.ts') } | null = null;

  /** Inputs for transcribing a take of track `index` with the current settings. */
  private transcribeInput(index: number, take: Take, samples: Float32Array, shift = 0): TranscribeTakeInput {
    const inst = this.instrumentOf(index);
    const song = this.app.current?.title ?? 'Song';
    const track = this.app.mixer[index]?.name ?? 'track';
    const r = this.app.settings.recording;
    const guide = r.transcribeGuide ? (this.app.player?.trackNotes(index) ?? []) : [];
    return {
      samples,
      rate: TAKE_RATE,
      startMs: take.startMs + take.offsetMs,
      timeline: this.app.timeline!,
      ...inst,
      sensitivity: r.transcribeSensitivity,
      shift,
      guide: guide.length ? guide : undefined,
      title: `${song} (${take.name} transcription)`,
      description:
        `Rough draft transcribed from ${take.name} of ${track} in "${song}". Automatic transcription gets notes wrong, ` +
        'especially chords and distorted sound: check it against the recording and fix it in the editor.',
      activations: this.backend.activations!.bind(this.backend),
    };
  }

  /** Whether the armed track has tab notes to guide a transcription. */
  hasGuide(index: number): boolean {
    return (this.app.player?.trackNotes(index).length ?? 0) > 0;
  }

  /** Run the model on a take and show how many notes each sensitivity finds (docs/15 A2). */
  async transcribe(index: number, takeId: string): Promise<void> {
    const id = this.songId;
    const take = trackTakes(this.takes, this.keyOf(index)).takes.find((t) => t.id === takeId);
    const blocker = this.whyNotAsTab(index);
    if (!blocker && !this.app.requirePro('transcription')) return;
    if (!id || !take || blocker) {
      if (blocker) this.message = blocker;
      return;
    }
    this.transcribing = take.id;
    this.transcription = null;
    this.message = `Writing ${take.name} as tab… (about 5 s per minute of audio)`;
    try {
      let samples = this.audio.get(take.id);
      if (!samples) {
        const bytes = await this.backend.read(id, take.file);
        if (!bytes) throw new Error('its audio file is missing');
        samples = decodeWav(bytes).channels[0]!;
      }
      await new Promise((r) => setTimeout(r, 30));
      let input = this.transcribeInput(index, take, samples);
      const lib = await this.part(() => import('./transcribe.ts'));
      if (!lib) return;
      const act = await lib.takeActivations(input);
      if (id !== this.songId) return;
      // Checked against the tab even when the guide is off: a tuned-down guitar is worth knowing.
      const shift = lib.checkShift(input.guide ? input : { ...input, guide: this.app.player?.trackNotes(index) }, act)?.shift ?? null;
      if (shift) input = this.transcribeInput(index, take, samples, shift);
      this.transcribeRun = { input, act, lib };
      this.transcription = {
        takeId: take.id,
        index,
        counts: lib.sensitivityCounts(input, act),
        guided: !!input.guide,
        shift,
        useShift: !!shift,
      };
      this.message = null;
    } catch (e) {
      this.message = `Couldn’t write ${take.name} as tab: ${(e as Error).message}`;
    } finally {
      this.transcribing = null;
    }
  }

  /** Change the sensitivity or the guide; the preview's counts follow. */
  setTranscribeOptions(o: { sensitivity?: Sensitivity; guide?: boolean; useShift?: boolean }): void {
    if (o.sensitivity || o.guide !== undefined)
      this.app.updateSettings((s) => {
        if (o.sensitivity) s.recording.transcribeSensitivity = o.sensitivity;
        if (o.guide !== undefined) s.recording.transcribeGuide = o.guide;
      });
    const t = this.transcription;
    const run = this.transcribeRun;
    if ((o.guide === undefined && o.useShift === undefined) || !t || !run) return;
    const take = trackTakes(this.takes, this.keyOf(t.index)).takes.find((x) => x.id === t.takeId);
    if (!take) return;
    const useShift = o.useShift ?? t.useShift;
    const input = this.transcribeInput(t.index, take, run.input.samples, useShift ? (t.shift ?? 0) : 0);
    this.transcribeRun = { ...run, input };
    this.transcription = { ...t, useShift, counts: run.lib.sensitivityCounts(input, run.act), guided: !!input.guide };
  }

  cancelTranscription(): void {
    this.transcription = null;
    this.transcribeRun = null;
  }

  /** Make the draft song from the previewed take at the chosen sensitivity and open it. */
  async createTranscription(): Promise<void> {
    const run = this.transcribeRun;
    const t = this.transcription;
    if (!run || !t) return;
    const id = this.songId;
    const sensitivity = this.app.settings.recording.transcribeSensitivity;
    try {
      const res = await run.lib.transcribeTake({ ...run.input, sensitivity }, run.act);
      const name = run.input.title;
      if (!res.written) {
        this.message = `No notes at this sensitivity. Try Loose, or a clean patch and single notes.`;
        return;
      }
      if (id !== this.songId) return;
      this.cancelTranscription();
      const from = res.firstBar + 1;
      const ok = await this.app.addSong(res.song, 'Couldn’t save the draft');
      if (ok) this.app.notify(`${name}: ${res.written} notes from bar ${from} of the original. It's a rough draft: check every bar.`);
    } catch (e) {
      this.message = `Couldn’t write the take as tab: ${(e as Error).message}`;
    }
  }

  /** A part of the app that is a file of its own. Null when it doesn't come, and `message` says so. */
  private async part<T>(load: () => Promise<T>): Promise<T | null> {
    try {
      return await loadable(load);
    } catch (e) {
      console.error('failed to load a part of the recorder', e);
      this.message = 'Couldn’t open that. Check your connection and try again.';
      return null;
    }
  }

  async autoAlign(index: number, takeId: string): Promise<void> {
    const id = this.songId;
    const key = this.keyOf(index);
    const take = findTake(this.takes, takeId);
    const blocker = this.alignBlocker;
    if (!id || !take || blocker) {
      if (blocker) this.message = blocker;
      return;
    }
    const tl = this.app.timeline!;
    const expected = this.app.player!.noteStartTicks(index).map((t) => tickToMs(tl, t));
    if (!expected.length) {
      this.message = 'This track has no notes to align to.';
      return;
    }
    this.aligning = take.id;
    this.message = `Finding the notes in ${take.name}…`;
    try {
      let samples = this.audio.get(take.id);
      if (!samples) {
        const bytes = await this.backend.read(id, take.file);
        if (!bytes) throw new Error('its audio file is missing');
        samples = decodeWav(bytes).channels[0]!;
      }
      const lib = await this.part(() => import('./autoAlign.ts'));
      if (!lib) return;
      // Let the panel show the message before the analysis takes the thread (about 0.6 s for 3 minutes).
      await new Promise((r) => setTimeout(r, 30));
      if (id !== this.songId) return;
      const at = take.startMs + take.offsetMs;
      const onsets = detectOnsets(samples, TAKE_RATE).map((o) => ({ ms: at + o.ms, strength: o.strength }));
      const res = lib.autoAlign(onsets, expected);
      const matched = `${Math.round(res.confidence * 100)} % of the notes matched`;
      if (!res.ok) {
        this.message = `“Line up with the tab” left ${take.name} as it was. ${res.reason ?? ''}`.trim();
        return;
      }
      // The take may have been nudged while the analysis ran: move it by the shift found.
      let before = NaN;
      let after = NaN;
      await this.moveTake(id, (now) => {
        const moved = setOffset(now, key, take.id, (before = findTake(now, take.id)?.offsetMs ?? NaN) + res.deltaMs);
        after = findTake(moved, take.id)?.offsetMs ?? NaN;
        return Math.abs(after - before) < 0.5 ? now : moved;
      });
      if (Number.isNaN(after) || id !== this.songId) return;
      if (Math.abs(after - before) < 0.5) {
        this.alignUndo = null;
        this.message = `${take.name} is already on the grid (${matched}).`;
        return;
      }
      // Moved by hand since: that is the user's call, as in nudge().
      this.alignUndo = findTake(this.takes, take.id)?.offsetMs === after ? { key, id: take.id, before, after } : null;
      this.message = `Lined up ${take.name} with the tab: offset ${fmtMs(before)} → ${fmtMs(after)} (${matched}).`;
    } catch (e) {
      this.message = `“Line up with the tab” failed: ${errText(e)}`;
    } finally {
      this.aligning = null;
    }
  }

  /** Put back the offset the last lining up replaced. */
  async undoAlign(): Promise<void> {
    const u = this.alignUndo;
    const id = this.songId;
    this.alignUndo = null;
    if (!u || !id) return;
    const take = findTake(this.takes, u.id);
    if (!take) return;
    await this.moveTake(id, (now) => setOffset(now, u.key, u.id, u.before));
    this.message = `${take.name}'s offset is back at ${fmtMs(u.before)}.`;
  }

  // ── Automatic latency calibration (docs/17) ──────────────────────────

  /** Why calibration can't start now, or null. */
  get calibrateBlocker(): string | null {
    if (!this.input) return this.inputError ?? 'No input is open.';
    if (this.status !== 'idle') return 'Wait for the recording to finish.';
    if (this.calibrating) return 'The timing test is running.';
    if (this.app.playing) return 'Pause playback first.';
    return null;
  }

  /**
   * Play 8 clicks through the player's audio output while the input records, find them in the
   * recording and set this input's starting offset from where they land. The clicks have to
   * reach the input: a cable from the output to the input, or headphones next to the pickup.
   */
  async calibrate(): Promise<void> {
    const app = this.app;
    const blocker = this.calibrateBlocker;
    if (blocker) {
      this.message = blocker;
      return;
    }
    const ctx = app.player?.audioContext;
    if (!ctx) {
      this.message = 'The audio output is not running yet: press play once, then test the timing.';
      return;
    }
    const device = this.deviceKey;
    this.calibrating = true;
    this.pendingCalibration = null;
    let began = false;
    const hostMinusCtx: number[] = [];
    const outputSamples: { contextTime: number; performanceTime: number }[] = [];
    let timer = 0;
    try {
      const lib = await this.part(() => import('./calibrate.ts'));
      if (!lib) return;
      this.message = `Testing the timing: playing ${lib.CLICK_COUNT} clicks… keep quiet.`;
      if (ctx.state !== 'running') await ctx.resume();
      const clock = await this.syncClocks();
      await this.backend.begin();
      began = true;
      const sample = () => {
        hostMinusCtx.push(performance.now() - ctx.currentTime * 1000);
        if (typeof ctx.getOutputTimestamp === 'function') {
          const ts = ctx.getOutputTimestamp();
          if (ts.contextTime !== undefined && ts.performanceTime !== undefined)
            outputSamples.push({ contextTime: ts.contextTime, performanceTime: ts.performanceTime });
        }
      };
      sample();
      timer = window.setInterval(sample, 100);
      const buf = ctx.createBuffer(1, Math.round((ctx.sampleRate * 5) / 1000) + 1, ctx.sampleRate);
      buf.getChannelData(0).set(lib.clickSamples(ctx.sampleRate).subarray(0, buf.length));
      const first = ctx.currentTime + lib.CLICK_LEAD_MS / 1000;
      const scheduled = lib.clickOffsetsMs().map((o) => first * 1000 + o);
      for (const ms of scheduled) {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(ms / 1000);
      }
      // Count the clicks as they are heard, so the wait reads as progress.
      const progress = scheduled.map((ms, k) =>
        setTimeout(
          () => {
            if (this.calibrating) this.message = `Testing the timing: click ${k + 1} of ${lib.CLICK_COUNT}… keep quiet.`;
          },
          Math.max(0, ms - ctx.currentTime * 1000),
        ),
      );
      await new Promise((r) => setTimeout(r, lib.CLICK_LEAD_MS + lib.CLICK_SPAN_MS + lib.CLICK_TAIL_MS));
      progress.forEach(clearTimeout);
      clearInterval(timer);
      sample();
      const { info, samples } = await this.backend.end();
      began = false;
      const fallback = median(hostMinusCtx) + (app.player?.outputLatencyMs ?? 0);
      const mapping = { clockOffset: clock.offset, ctxAnchor: 0, outputMap: outputMap(outputSamples, fallback) };
      const { raw } = rawRecording(info, samples);
      const run = lib.analyzeCalibration(raw, mapping, scheduled);
      const result = run.result;
      if (!result) {
        this.message = lib.calibrationProblem(run, peak(raw.samples) < SILENT_PEAK);
        return;
      }
      const found = { ...result, device };
      this.calibration = found;
      const existing = this.app.settings.recording.offsets[device];
      if (lib.needsConfirm(existing, result)) {
        this.pendingCalibration = found;
        this.message = `Measured ${fmtMs(result.offsetMs)}, but this input's offset is ${fmtMs(existing!)}. Pick which to keep.`;
      } else {
        this.applyCalibration(found);
      }
    } catch (e) {
      this.message = `The timing test failed: ${errText(e)}`;
    } finally {
      clearInterval(timer);
      if (began) await this.backend.end().catch(() => {});
      this.calibrating = false;
    }
  }

  /** Use the measured offset as this input's starting offset for new takes. */
  applyCalibration(c: CalibrationResult & { device: string } = this.pendingCalibration!): void {
    if (!c) return;
    this.app.updateSettings((s) => {
      s.recording.offsets = { ...s.recording.offsets, [c.device]: c.offsetMs };
      s.recording.calibrations = {
        ...s.recording.calibrations,
        [c.device]: { offsetMs: c.offsetMs, spreadMs: c.spreadMs, used: c.used, total: c.total, at: new Date().toISOString() },
      };
    });
    this.pendingCalibration = null;
    const spread = `spread ${c.spreadMs.toFixed(1)} ms over ${c.used} of ${c.total} clicks`;
    this.message = `Offset set to ${fmtMs(c.offsetMs)} for new takes (${spread}).${
      c.noisy ? ' The spread is over 2 ms, so this is rough: a cable gives a cleaner reading than headphones.' : ''
    }`;
  }

  /** Keep the stored offset and drop the measurement. */
  dismissCalibration(): void {
    this.pendingCalibration = null;
    this.message = 'Kept the existing offset.';
  }

  // ── Recording ────────────────────────────────────────────────────────

  /** The loop range as a punch range: played bars and song times, or null without a loop. */
  get punchRange(): { first: number; last: number; fromMs: number; toMs: number } | null {
    const tl = this.app.timeline;
    const l = this.app.loop;
    if (!tl || !l) return null;
    const a = tl.bars[l.firstBar];
    const b = tl.bars[l.lastBar];
    return a && b ? { first: l.firstBar, last: l.lastBar, fromMs: a.startMs, toMs: b.endMs } : null;
  }

  /** The input doesn't open: most often the browser's question about the microphone has no answer yet. */
  get waitsFor(): string {
    return this.app.inBrowser
      ? 'Waiting for the microphone. Answer the browser’s question about it, beside the address.'
      : 'Waiting for the input to open. If it takes long, pick another one in Tracks → Input → Change.';
  }

  /** Why Record can't start now, or null. */
  get blocker(): string | null {
    return this.hindrance?.text ?? null;
  }
  /** What a take that isn't saved can be done with besides: the desktop app writes it to a folder. */
  private get exportWord(): string {
    return this.app.inBrowser ? 'download' : 'export';
  }

  get hindrance(): { what: Hindrance; text: string } | null {
    const app = this.app;
    const cur = app.current;
    if (cur && cur.source !== 'builtin' && !app.score)
      return app.loadError
        ? { what: 'song', text: 'This song couldn’t be opened, so there is nothing to record on.' }
        : { what: 'busy', text: 'The song is still loading. Record again in a moment.' };
    if (!this.available)
      return {
        what: 'demo',
        text: DEMO_CANT,
      };
    if (this.unsaved) return { what: 'unsaved', text: `Save, ${this.exportWord} or discard the take that is not saved yet first.` };
    if (app.soundFontFailed) return { what: 'sounds', text: app.soundsProblem.text };
    if (app.soundFontReady === false) return { what: 'busy', text: 'The sounds are still loading. Record again in a moment.' };
    if (this.armed < 0) return { what: 'track', text: 'This song has no track to record.' };
    if (!this.input)
      return { what: this.opening ? 'busy' : 'input', text: this.inputError ?? (this.opening ? this.waitsFor : 'No input is open.') };
    if (app.editing) return { what: 'busy', text: 'Leave Edit mode to record.' };
    if (this.calibrating) return { what: 'busy', text: 'The timing test is running.' };
    return null;
  }

  async toggleRecord(): Promise<void> {
    if (this.status === 'recording') return this.finish();
    if (this.status === 'idle') return this.start();
  }

  async start(): Promise<void> {
    const app = this.app;
    if (this.status === 'idle' && !app.requirePro('recording')) return;
    const p = app.player;
    const tl = app.timeline;
    const songId = this.songId;
    if (this.status !== 'idle' || !p || !tl || !songId || this.blocker) {
      if (this.blocker) this.message = this.blocker;
      return;
    }
    if (this.putOff) {
      this.stopReconnect();
      void this.openInput();
    }
    this.status = 'starting';
    this.message = null;
    this.lostAtStart = null;
    let begun = false;
    // Wait until playback has really stopped. Right after a take, `app.playing` is still true until
    // the player reports the stop: playPause below would then pause instead of play, and that late
    // stop would end this run at once ("playback stopped too soon").
    if (app.playing && !(await stopped(p, () => app.playing))) {
      this.message = 'The song didn’t stop in time, so the take wasn’t started. Press Record again.';
      this.status = 'idle';
      return this.closeIfLeft();
    }
    // The input is being opened again (it was lost, or another was picked): not while a take is recorded from it. The browser
    // may be asking for the microphone, and that question can stay unanswered.
    const settled = await Promise.race([this.settled().then(() => true), new Promise<false>((r) => setTimeout(r, WAIT_MS, false))]);
    if (!settled || !this.input) {
      this.message = settled ? this.blocker : this.waitsFor;
      this.status = 'idle';
      return this.closeIfLeft();
    }
    const restore = { speed: app.speed };
    if (app.speed !== 1) app.setSpeed(1);
    app.suspendLoop(true);
    try {
      const range = this.punch ? this.punchRange : null;
      if (this.punch && !range) throw new Error('set a loop range to punch in');
      if (range) app.seekBar(Math.max(0, range.first - 1));
      const clock = await this.syncClocks();
      const fromTick = p.tickPosition;
      const playFromMs = tickToMs(tl, fromTick);
      const songEndMs = tl.bars.length ? tl.bars[tl.bars.length - 1]!.endMs : Infinity;
      const run: Run = {
        songId,
        track: this.armed,
        key: this.keyOf(this.armed),
        clock,
        anchor: new AnchorEstimator(1),
        outputSamples: [],
        hostMinusCtx: [],
        playFromMs,
        fromTick,
        countIn: app.settings.practice.countIn,
        stopAtMs: range ? (tl.bars[range.last + 1]?.endMs ?? range.toMs + 1000) : songEndMs + 1500,
        keepToMs: Infinity,
        restore,
        punch: range ? { ...range, base: this.activeOf(this.armed) } : null,
        unsub: [],
        device: this.input?.name ?? '',
        takeId: newTakeId(),
        metaAt: 0,
        lost: null,
        playedAt: null,
        stuck: false,
        live: { track: this.armed, fromMs: range?.fromMs ?? playFromMs, toMs: range?.toMs ?? Infinity, levels: [] },
      };
      this.run = run;
      let started = false;
      run.unsub.push(
        p.onPosition.on(({ tick, isSeek }) => this.onPosition(tick, isSeek)),
        // Only a stop of this run ends it: starting can report one first (a changed song's MIDI is
        // loaded right then, e.g. a bandmate's change), which is not playback stopping.
        p.onState.on(({ playing }) => {
          if (playing) {
            // Not when it was asked once more (watch): what was heard counts from where the song should have begun first.
            if (!started && !run.stuck) run.playedAt = performance.now();
            started = true;
          } else if (started && this.status === 'recording') void this.finish();
        }),
      );
      if (!this.backend.spools) void this.warnLowRoom();
      await this.backend.begin(run.takeId);
      begun = true;
      // The input can go, and the user can open another song or Edit, while all this is waited for.
      const why =
        this.lostAtStart ?? (this.songId !== songId ? 'another song was opened.' : app.playing ? 'the song was started.' : this.blocker);
      if (why) throw new Error(why);
      void this.writeSpoolMeta(run);
      this.status = 'recording';
      this.apply();
      run.playedAt = performance.now();
      app.playTake();
      this.watch(run);
    } catch (e) {
      this.message = `Couldn't start recording: ${errText(e)}`;
      const id = this.run?.takeId;
      if (begun) await this.backend.end().catch(() => {});
      if (begun && id) await this.backend.spoolDiscard?.(id).catch(() => {});
      await this.cleanup();
    }
  }

  /** How often the watch looks. Its looks are counted, not the time: a busy or sleeping computer isn't a song that stands still. */
  watchMs = 250;
  /**
   * The take is worth something only while the song goes on. When it hasn't begun a while after the count-in, the sound is
   * woken and played once more; when that doesn't help, or it stands still later, the take ends and says so.
   */
  private watch(run: Run): void {
    const patience = STILL_MS / 250;
    const countIn = () => Math.ceil((this.app.player?.countInMs ?? 0) / 250);
    let left = patience + countIn();
    let seen = 0;
    const timer = setInterval(() => {
      const p = this.app.player;
      const moved = run.anchor.seen;
      // Before the song begins the sound can be woken at once: there is nothing yet that it could move.
      if (!moved && p?.audioContext?.state === 'suspended') void p.audioContext.resume().catch(() => {});
      if (moved !== seen) {
        seen = moved;
        left = patience;
        return;
      }
      if (--left > 0) return;
      if (!moved && !run.stuck) {
        run.stuck = true;
        // What was played so far has to be found again if the app goes now.
        void this.writeSpoolMeta(run);
        if (!this.app.playing) this.app.playTake();
        // A slow player gets twice as long now.
        left = 2 * patience + (this.app.playing ? 0 : countIn());
        return;
      }
      run.lost = moved ? 'The song stood still, so the recording stopped there.' : 'The song didn’t start, so the recording was stopped.';
      void this.finish();
    }, this.watchMs);
    run.unsub.push(() => clearInterval(timer));
  }

  /**
   * The song never moved, but it should have by now, so something may have been played: where the song was to begin (host ms),
   * after the count-in. Null: it is a take like any other, or it was ended before its first bar.
   */
  private supposedStart(run: Run): number | null {
    if (run.anchor.count || run.playedAt === null) return null;
    const at = run.playedAt + (this.app.player?.countInMs ?? 0);
    return run.stuck || performance.now() - at > LATE_MS ? at : null;
  }

  private async syncClocks(): Promise<{ offset: number; rttMs: number }> {
    const samples: ClockSample[] = [];
    for (let i = 0; i < 15; i++) {
      const before = performance.now();
      const remote = await this.backend.clockNow();
      samples.push({ before, after: performance.now(), remote });
    }
    return clockOffset(samples);
  }

  private onPosition(tick: number, isSeek: boolean): void {
    const run = this.run;
    const app = this.app;
    const p = app.player;
    const tl = app.timeline;
    const ctx = p?.audioContext;
    if (!run || this.status !== 'recording' || !p || !tl || !ctx) return;
    // Seeks queued before playback started (the punch pre-roll, a click just before Record) arrive late: ignore them.
    if (isSeek && !run.anchor.count) return;
    if (isSeek) {
      // A seek breaks the run's timing: keep what was recorded before it.
      run.keepToMs = Math.min(run.keepToMs, run.anchor.count ? run.anchor.songMsAt(ctx.currentTime * 1000) : run.playFromMs);
      void this.finish();
      return;
    }
    if (p.countingIn || !app.playing) return;
    const songMs = tickToMs(tl, tick);
    const ctxMs = ctx.currentTime * 1000;
    // Another place was picked during the count-in: the take is what is played from there.
    if (!run.anchor.count && Math.abs(songMs - run.playFromMs) > MOVED_MS) {
      run.playFromMs = songMs;
      if (!run.punch) run.live.fromMs = songMs;
      run.fromTick = tick;
    }
    run.anchor.add(songMs, ctxMs);
    run.hostMinusCtx.push(performance.now() - ctxMs);
    if (run.anchor.count % 5 === 1 && typeof ctx.getOutputTimestamp === 'function') {
      const ts = ctx.getOutputTimestamp();
      if (ts.contextTime !== undefined && ts.performanceTime !== undefined)
        run.outputSamples.push({ contextTime: ts.contextTime, performanceTime: ts.performanceTime });
    }
    if (songMs >= run.stopAtMs) void this.finish();
    else if (run.anchor.count === MIN_EVENTS || (run.anchor.count > MIN_EVENTS && performance.now() - run.metaAt >= SPOOL_META_MS))
      void this.writeSpoolMeta(run);
  }

  /** The run's offset and the song range it keeps, as finish() computes them. */
  private runPlacement(run: Run, punch = run.punch): { offsetMs: number; keepFrom: number; keepTo: number } {
    const baseAudio = punch?.base ? this.audio.get(punch.base.id) : undefined;
    // Takes play at startMs + offset. A punch keeps the base take's offset (same input, same latency),
    // so the range to replace in the take's own time is the song range minus that offset.
    const offsetMs = punch?.base && baseAudio ? punch.base.offsetMs : this.defaultOffset;
    const keepFrom = punch ? punch.fromMs - offsetMs - PUNCH_FADE_MS : Math.max(0, run.playFromMs - PRE_ROLL_KEEP_MS);
    const keepTo = punch ? Math.min(run.keepToMs, punch.toMs - offsetMs + PUNCH_FADE_MS) : run.keepToMs;
    return { offsetMs, keepFrom, keepTo };
  }

  private runMapping(run: Run, supposed: number | null = null): RunMapping {
    if (supposed !== null) return { clockOffset: run.clock.offset, ctxAnchor: supposed - run.playFromMs, outputMap: 0 };
    const fallback = median(run.hostMinusCtx) + (this.app.player?.outputLatencyMs ?? 0);
    return { clockOffset: run.clock.offset, ctxAnchor: run.anchor.anchor, outputMap: outputMap(run.outputSamples, fallback) };
  }

  /**
   * Write where the take in progress belongs, and (once playback has run a little) how to place it,
   * next to its spool, so a crash leaves enough to recover it (docs/16#never-losing-a-take). `ended`: with what there is.
   * Whether it is written.
   */
  private async writeSpoolMeta(run: Run, ended = false, supposed = this.supposedStart(run), whole?: SpoolMeta['whole']): Promise<boolean> {
    const write = this.backend.spoolMeta;
    if (!write) return false;
    run.metaAt = performance.now();
    // Its bars are only a guess, so a punch-in keeps all of it.
    const p = this.runPlacement(run, supposed === null ? run.punch : null);
    const meta: SpoolMeta = {
      v: 1,
      songId: run.songId,
      key: run.key,
      takeId: run.takeId,
      createdAt: new Date().toISOString(),
      offsetMs: p.offsetMs,
      keepFromMs: p.keepFrom,
      ...(Number.isFinite(p.keepTo) ? { keepToMs: p.keepTo } : {}),
      ...(whole ? { whole } : {}),
      ...(run.device ? { device: run.device } : {}),
      ...(supposed !== null || run.anchor.count >= (ended ? 1 : MIN_EVENTS) ? { mapping: this.runMapping(run, supposed) } : {}),
    };
    try {
      await write.call(this.backend, run.takeId, JSON.stringify(meta));
      return true;
    } catch (e) {
      console.warn('writing the spool placement failed', e);
      return false;
    }
  }

  /** End the take that is being recorded, if there is one, and wait until it is stored. */
  async endTake(): Promise<void> {
    while (this.status !== 'idle') {
      if (this.status === 'recording') await this.finish();
      else await new Promise((done) => setTimeout(done, 50));
    }
  }

  /** Playback stands still again; `back`: where the take began. */
  private stopPlaying(run: Run, back: boolean): void {
    const app = this.app;
    // Another song's playback isn't the take's to stop.
    if (this.songId !== run.songId || app.current?.id !== run.songId) return;
    if (back) {
      app.player?.pause();
      app.seekTick(run.fromTick);
    } else if (app.playing) app.stop();
    // A take that has only just begun can be stopped before the player said that it plays.
    else if (!run.anchor.count) app.player?.pause();
  }

  /** Stop recording and save the take. `back`: with the playhead where it began. */
  async finish(back = false): Promise<void> {
    const run = this.run;
    if (!run || this.status !== 'recording') return;
    this.status = 'saving';
    let saved = false;
    let kept = false;
    let got: { info: RecordingInfo; samples: ArrayBuffer } | null = null;
    // What the message says about a copy on disk that brings the take back.
    let onDisk = '';
    const supposed = this.supposedStart(run);
    try {
      const ended = this.backend.end();
      // The sound stops at once, also when the recorder takes a moment to hand over the take: but not in the middle of the
      // player's own event, which this can come from.
      queueMicrotask(() => this.stopPlaying(run, back));
      got = await ended;
      const { info, samples } = got;
      if (!run.anchor.count && supposed === null) {
        // It was ended before the song began, so nobody has played anything yet.
        saved = true;
        this.message = run.lost
          ? `${run.lost} That was before the first bar, so there is no take.`
          : run.countIn
            ? 'Stopped before the first bar, so there is no take.'
            : 'Stopped before the song began, so there is no take.';
        return;
      }
      // If storing it fails, this is what it is recovered with.
      let copied = (await this.writeSpoolMeta(run, true, supposed)) && info.spooled === true;
      const mapping = this.runMapping(run, supposed);
      const { raw, gaps, gapMs } = rawRecording(info, samples);
      const punch = supposed === null ? run.punch : null;
      const baseAudio = punch?.base ? this.audio.get(punch.base.id) : undefined;
      const { offsetMs, keepFrom, keepTo } = this.runPlacement(run, punch);
      const placed = placeRecording(raw, mapping, keepFrom, keepTo);
      if (!placed.samples.length && punch) {
        saved = true;
        const bars = punch.first === punch.last ? `bar ${punch.first + 1}` : `bars ${punch.first + 1}–${punch.last + 1}`;
        this.message = `${run.lost ? `${run.lost} ` : ''}Nothing was played in ${bars}, so there is no take.`;
        return;
      }
      if (!placed.samples.length) throw new Error('nothing was recorded');
      let clip = { samples: placed.samples, startMs: placed.startMs };
      if (punch?.base && baseAudio)
        clip = splice({ samples: baseAudio, startMs: punch.base.startMs }, clip, punch.fromMs - offsetMs, punch.toMs - offsetMs, TAKE_RATE);
      const id = run.takeId;
      const startMs = Math.round(clip.startMs * 100) / 100;
      if (Number.isFinite(keepTo))
        copied = (await this.writeSpoolMeta(run, true, supposed, { startMs, frames: clip.samples.length })) && copied;
      const take: Take = {
        id,
        name: '', // Numbered when it is added to the song's takes.
        file: `${id}.wav`,
        createdAt: new Date().toISOString(),
        startMs,
        offsetMs,
        durationMs: Math.round((clip.samples.length / TAKE_RATE) * 1000),
      };
      if (punch?.base && baseAudio) take.punch = { from: punch.first, to: punch.last, base: punch.base.id };
      if (run.device) take.device = run.device;
      if (info.overruns > 0) take.overruns = info.overruns;
      try {
        // One whose place is a guess doesn't take the place of the take that plays.
        await this.keepTake(run.songId, run.key, take, clip.samples, supposed === null || !run.punch, copied);
      } catch (e) {
        if (copied)
          onDisk = ` Its audio is kept on disk, and ${PRODUCT_NAME} adds it back as a recovered take when you open Tracks or restart.`;
        else this.keepInMemory(run, take, clip.samples, e);
        throw e;
      }
      saved = kept = true;
      const notes: string[] = [
        ...(run.lost ? [run.lost] : []),
        take.punch
          ? `${take.name} saved: ${punch!.base!.name} with bars ${punch!.first + 1}–${punch!.last + 1} replaced.`
          : `${take.name} saved (${(take.durationMs / 1000).toFixed(1)} s).`,
      ];
      if (supposed !== null) notes.push('The song stood still meanwhile, so check where the take begins.');
      if (peak(placed.samples) < SILENT_PEAK)
        notes.push(
          this.app.inBrowser
            ? 'It is silent: check the input and channel (Tracks → Input → Change), and that the browser uses the right microphone.'
            : 'It is silent: check the input and channel, and that Windows lets desktop apps use the microphone.',
        );
      if (gaps > 0)
        notes.push(
          `${gaps === 1 ? 'A dropout' : `${gaps} dropouts`} (${Math.round(gapMs)} ms) ${gaps === 1 ? 'was' : 'were'} filled with silence, so the rest stays in time.`,
        );
      else if (info.overruns > 0) notes.push(`${info.overruns} samples were lost, so its timing after the gap is off.`);
      this.message = notes.join(' ');
    } catch (e) {
      if (!got && (await this.hasCopy(run)))
        onDisk = ` What reached the disk of it is kept, and ${PRODUCT_NAME} adds it back as a recovered take when you open Tracks or restart.`;
      if (got && !saved && !onDisk && !this.unsaved) this.keepRaw(run, got, supposed, e);
      this.message = `${run.lost ? `${run.lost} ` : ''}The take was not saved: ${saveError(e)}${onDisk}`;
    } finally {
      if (saved) void this.backend.spoolDiscard?.(run.takeId).catch(() => {});
      const closed = this.cleanup();
      this.onEnded(kept);
      await closed;
    }
  }

  /** Whether there is a copy on disk that this take can be recovered from, maybe not all of it. */
  private async hasCopy(run: Run): Promise<boolean> {
    const copies = (await this.backend.spools?.().catch(() => [])) ?? [];
    return copies.some((c) => c.id === run.takeId && c.bytes > 0 && !!parseSpoolMeta(c.meta)?.mapping);
  }

  /** A take that couldn't be stored and has no whole copy on disk (spool.rs): this is all there is of it. */
  private keepInMemory(run: Run, take: Take, samples: Float32Array, why: unknown): void {
    const songTitle = this.app.entries.find((s) => s.id === run.songId)?.title ?? 'Song';
    this.unsaved = { songId: run.songId, songTitle, key: run.key, take: { ...take, name: 'Take' }, samples, full: isFull(why) };
  }

  /** What the recorder gave, when making a take of it failed: all of it, the count-in too, about where it was heard. */
  private keepRaw(run: Run, got: { info: RecordingInfo; samples: ArrayBuffer }, supposed: number | null, why: unknown): void {
    if (!got.samples.byteLength) return;
    const heard = f32FromBytes(got.samples);
    const samples = got.info.sampleRate === TAKE_RATE ? heard : resample(heard, got.info.sampleRate, TAKE_RATE);
    const durationMs = Math.round((samples.length / TAKE_RATE) * 1000);
    const startMs = songMsAtRecorderMs(got.info.beganAtMs, this.runMapping(run, supposed));
    const take: Take = {
      id: run.takeId,
      name: '',
      file: `${run.takeId}.wav`,
      createdAt: new Date().toISOString(),
      // One that ended before the song began could not be seen in Tracks.
      startMs: startMs + durationMs > 0 ? Math.round(startMs * 100) / 100 : run.playFromMs,
      offsetMs: 0,
      durationMs,
    };
    this.keepInMemory(run, take, samples, why);
  }

  /**
   * Store a new take: its audio, then its entry in its own song's takes (the open song may be another). `copied`: all of it is
   * on disk besides, so that one that can't be listed is recovered from there.
   */
  private async keepTake(songId: string, key: string, take: Take, samples: Float32Array, plays = true, copied = false): Promise<void> {
    // Its audio first: takes.json never names a file that isn't there. Not when the takes can't be read, so it could not be listed.
    await this.currentTakes(songId);
    await this.backend.write(songId, take.file, encodeWav({ sampleRate: TAKE_RATE, channels: [samples] }));
    let before: string | null = null;
    // A list that couldn't be put right after the last try can have it already.
    let listed: Take | undefined;
    try {
      await this.changeTakes(songId, (now) => {
        before = trackTakes(now, key).active;
        listed = findTake(now, take.id);
        take.name = listed?.name ?? nextTakeName(now, key);
        return addTake(now, key, take, plays);
      });
    } catch (e) {
      if (!copied && !listed) {
        // Not listed and not stored: leave neither half behind. The desktop's audio stays: with what the copy on disk has, it
        // is there again should the app be ended.
        const without = (now: TakesFile): TakesFile => {
          const { file } = removeTake(now, key, take.id);
          return trackTakes(now, key).active === take.id ? setActive(file, key, before) : file;
        };
        if (songId === this.songId) this.takes = without(this.takes);
        // A change that waited behind the failed one can have stored the list with this take in it. Its audio goes only once
        // the stored list doesn't name it, and stays when that can't be read or written.
        await this.inTurn(songId, async () => {
          const stored = await this.readTakes(songId);
          if (findTake(stored, take.id)) await this.writeIndex(songId, without(stored));
          // The song can have been loaded again from that list.
          if (songId === this.songId) this.takes = without(this.takes);
          if (!this.backend.spools) await this.backend.delete(songId, take.file);
        }).catch(() => {});
      }
      throw e;
    }
    if (songId === this.songId) this.audio.set(take.id, samples);
    const shared = this.sharedSong(songId);
    if (shared) void this.upload(songId, shared, take);
  }

  private async warnLowRoom(): Promise<void> {
    const est = await navigator.storage?.estimate?.().catch(() => undefined);
    if (est?.quota === undefined || est.usage === undefined) return;
    const room = est.quota - est.usage;
    if (room < LOW_ROOM_BYTES)
      this.app.notify(
        `Storage is almost full: room for about ${Math.max(0, Math.floor(room / (TAKE_RATE * 3)))} s of recording. Delete takes you don’t need.`,
      );
  }

  /** Try storing the unsaved take again, after space was freed. */
  async saveUnsaved(): Promise<void> {
    const u = this.unsaved;
    if (!u || this.status !== 'idle') return;
    if (!this.app.entries.some((s) => s.id === u.songId)) {
      this.app.notify(`${u.songTitle} is no longer in the library. ${this.app.inBrowser ? 'Download' : 'Export'} the take to keep it.`);
      return;
    }
    this.status = 'saving';
    try {
      // A deleted take's audio is only removed when its Undo goes away: free it now.
      await Promise.all([...this.deleted].map((gone) => this.purge(gone)));
      const take = { ...u.take };
      await this.keepTake(u.songId, u.key, take, u.samples);
      this.unsaved = null;
      void this.backend.spoolDiscard?.(take.id).catch(() => {});
      this.message = `${take.name} saved.`;
      this.app.notify(`${take.name} saved in ${u.songTitle}.`);
      if (u.songId === this.songId) await this.loadActive();
    } catch (e) {
      this.message = `The take was not saved: ${saveError(e)}`;
      this.app.notify(this.message);
    } finally {
      this.status = 'idle';
      await this.closeIfLeft();
    }
  }

  async downloadUnsaved(): Promise<void> {
    const u = this.unsaved;
    if (!u) return;
    const name = `${u.songTitle} take ${u.take.createdAt.slice(0, 19)}.wav`.replace(/[\\/:*?"<>|]/g, '-');
    const wav = () => encodeWav({ sampleRate: TAKE_RATE, channels: [u.samples] });
    if (!this.backend.spools) return void (await this.backend.exportWrite('', name, wav()));
    // The desktop asks where to: the disk that is full is no place for it.
    try {
      const parent = await this.backend.pickExportFolder(this.app.settings.recording.exportFolder);
      if (!parent) return;
      const dir = await this.backend.exportDir(u.songTitle, exportStamp(), parent);
      await this.backend.exportWrite(dir, name, wav());
      this.app.notify(`Exported to ${dir}.`);
    } catch (e) {
      this.app.notify(`The take was not exported: ${errText(e)}`);
    }
  }

  discardUnsaved(): void {
    const u = this.unsaved;
    this.unsaved = null;
    this.message = null;
    // One that is just being saved after all keeps what is on disk.
    if (u && this.backend.spools && this.status === 'idle') void this.dropCopy(u);
  }

  /** What is on disk of a take that was discarded: part of a copy, or its audio without the list. */
  private async dropCopy({ songId, take }: UnsavedTake): Promise<void> {
    this.removed.add(take.id);
    await this.backend.spoolDiscard?.(take.id).catch(() => {});
    await this.inTurn(songId, async () => {
      if (!findTake(await this.readTakes(songId), take.id)) await this.backend.delete(songId, take.file);
    }).catch(() => {});
  }

  /** A song's takes.json, for a song that isn't the open one. */
  private async readTakes(songId: string): Promise<TakesFile> {
    const bytes = await this.backend.read(songId, INDEX);
    return parseTakes(bytes ? new TextDecoder().decode(bytes) : null);
  }

  /**
   * Add takes that were recorded but never saved (the app crashed, the save failed, the song was
   * closed mid-take) to their songs, from the copy written while recording. Returns a message, or null.
   */
  async recoverSpools(): Promise<string | null> {
    const b = this.backend;
    if (!b.spools || !b.spoolRead || !b.spoolDiscard || this.recovering) return null;
    this.recovering = true;
    const found: string[] = [];
    try {
      for (const e of await b.spools()) {
        // Being recorded, all of it in memory still, or deleted: Undo may still want it.
        if (e.id === this.run?.takeId || e.id === this.unsaved?.take.id || this.removed.has(e.id)) continue;
        const meta = parseSpoolMeta(e.meta);
        if (!meta?.mapping) {
          // Stopped before playback ran long enough to place it: there is nothing to put on the song.
          if (e.ageSecs > 60) await b.spoolDiscard(e.id).catch(() => {});
          continue;
        }
        try {
          // What counts is the stored list: a take whose list couldn't be written is only in the one in memory.
          const stored = await this.inTurn(meta.songId, () => this.readTakes(meta.songId));
          if (!findTake(stored, meta.takeId)) {
            let take = await this.storeListed(meta);
            if (!take) {
              const copy = await b.spoolRead(e.id);
              // Deleted while all this was read.
              if (this.removed.has(meta.takeId)) continue;
              take = await this.recoverOne(meta, copy);
            }
            if (take) {
              const title = this.app.entries.find((x) => x.id === meta.songId)?.title;
              found.push(`${take.name}${title && meta.songId !== this.songId ? ` in “${title}”` : ''}`);
            }
          }
          await b.spoolDiscard(e.id);
        } catch (err) {
          // The song is unreadable or the disk is full: try again next time. For a while, when the song is in the trash.
          console.warn('recovering a take failed', err);
          if (e.ageSecs > SPOOL_KEEP_SECS && !this.app.entries.some((x) => x.id === meta.songId))
            await b.spoolDiscard(e.id).catch(() => {});
        }
      }
    } catch (err) {
      console.warn('listing unsaved takes failed', err);
    } finally {
      this.recovering = false;
    }
    if (!found.length) return null;
    return `Recovered a take that wasn’t saved last time: ${found.join(', ')}. Pick it in Tracks to hear it.`;
  }

  /** A take that is in the list in memory, with its audio written: store that list. Null when it isn't there. */
  private async storeListed(meta: SpoolMeta): Promise<Take | null> {
    if (!findTake(this.takes, meta.takeId)) return null;
    let take: Take | undefined;
    await this.changeTakes(meta.songId, (now) => {
      take = findTake(now, meta.takeId);
      return now;
    });
    if (take) await this.loadActive();
    return take ?? null;
  }

  /** The audio that saving a take got as far as writing, and whether that is all of it. Null when there is none to hear. */
  private async writtenAudio(songId: string, file: string): Promise<{ samples: Float32Array; complete: boolean } | null> {
    const bytes = await this.backend.read(songId, file);
    if (!bytes) return null;
    try {
      const samples = decodeWav(bytes).channels[0]!;
      const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) + 8;
      return samples.length ? { samples, complete: size <= bytes.length } : null;
    } catch {
      return null;
    }
  }

  private async recoverOne(meta: SpoolMeta, buf: ArrayBuffer): Promise<Take | null> {
    const sp = unpackSpool(buf);
    let samples: Float32Array = new Float32Array(0);
    let startMs = meta.keepFromMs;
    if (sp.sampleRate && sp.samples.length) {
      const info: RecordingInfo = {
        frames: sp.samples.length,
        sampleRate: sp.sampleRate,
        overruns: 0,
        stamps: sp.stamps,
        beganAtMs: sp.stamps[0]?.[1] ?? 0,
      };
      const { raw } = rawRecording(info, sp.samples.buffer as ArrayBuffer, true);
      const placed = placeRecording(raw, meta.mapping!, meta.keepFromMs, meta.keepToMs ?? Infinity);
      if (placed.samples.length) ({ samples, startMs } = placed);
    }
    let file = `${meta.takeId}.wav`;
    // The take's own audio can be there, and more than the copy has: a full disk cuts that one short, and with a punch-in it is
    // only the part that was played. Then that is the take, if it is known where it begins; it is never replaced by less.
    const own = await this.writtenAudio(meta.songId, file);
    const whole = own?.complete && own.samples.length === meta.whole?.frames ? meta.whole : null;
    if (own && (whole || (meta.keepToMs === undefined && own.samples.length >= samples.length))) {
      samples = own.samples;
      if (whole) startMs = whole.startMs;
    } else {
      if (!samples.length) return null;
      if (own && own.samples.length > samples.length) file = `${meta.takeId}-part.wav`;
      await this.backend.write(meta.songId, file, encodeWav({ sampleRate: TAKE_RATE, channels: [samples] }));
    }
    const take: Take = {
      id: meta.takeId,
      name: '', // Numbered when it is added.
      file,
      createdAt: meta.createdAt,
      startMs: Math.round(startMs * 100) / 100,
      offsetMs: meta.offsetMs,
      durationMs: Math.round((samples.length / TAKE_RATE) * 1000),
    };
    if (meta.device) take.device = meta.device;
    // Not made active: it may be cut short, so the take that plays stays the user's choice.
    await this.changeTakes(meta.songId, (now) => {
      take.name = `${nextTakeName(now, meta.key)} (recovered)`;
      return addTake(now, meta.key, take, false);
    });
    if (meta.songId === this.songId) {
      this.audio.set(take.id, samples);
      const shared = this.sharedSong(meta.songId);
      if (shared) void this.upload(meta.songId, shared, take);
      this.apply();
    }
    return take;
  }

  private async cleanup(): Promise<void> {
    const run = this.run;
    this.run = null;
    if (run) {
      for (const u of run.unsub) u();
      if (this.app.speed !== run.restore.speed && this.app.current?.id === run.songId) this.app.setSpeed(run.restore.speed);
    }
    this.app.suspendLoop(false);
    // All of it is put back before the next take can begin.
    this.status = 'idle';
    this.apply();
    await this.closeIfLeft();
  }

  // ── Export (docs/16#export) ──────────────────────────────────────────

  /**
   * Write each audible track (its active take, or its synth part) and a mix as 48 kHz 24-bit
   * WAVs that all start at song time 0 and have the same length.
   */
  async exportWav(): Promise<void> {
    const app = this.app;
    if (!this.exporting && !app.requirePro('wavExport')) return;
    const p = app.player;
    const tl = app.timeline;
    if (!p || !tl || this.exporting || this.status !== 'idle' || (!this.exportTracks && !this.exportMix)) return;
    if (app.playing) p.pause();
    this.exportedTo = null;
    this.message = null;
    try {
      const frames = Math.round(((tl.totalMs + EXPORT_TAIL_MS) * TAKE_RATE) / 1000);
      const anySolo = app.mixer.some((t) => t.solo);
      const tracks = app.mixer.filter((t) => !t.mute && (!anySolo || t.solo));
      // Backing clips (docs/26): one more stem, placed like the takes.
      const backing = (await app.backing?.exportVoices()) ?? [];
      if (!tracks.length && !backing.length) throw new Error('every track is muted');
      const soundFont = await app.soundFontBytes();
      const dir = await this.backend.exportDir(
        app.current?.title || `${PRODUCT_NAME} song`,
        exportStamp(),
        this.app.settings.recording.exportFolder,
      );
      // FLAC: the same 24-bit WAV bytes go to the backend, which encodes them (docs/17).
      const ext = this.exportExt;
      // One stem at a time: render it, write it, add it to the mix, drop it. Holding every
      // stem at once is gigabytes for a song with many tracks and kills the webview.
      // The mix gets the song's reverb and each track's pan and send, as playback has them.
      const mix = this.exportMix ? new MixAccumulator(frames, app.reverbAmount) : null;
      for (const [n, t] of tracks.entries()) {
        this.exporting = `Rendering ${t.name} (${n + 1}/${tracks.length})…`;
        const take = this.activeOf(t.index);
        const audio = take ? this.audio.get(take.id) : undefined;
        let stem: Stem;
        if (take && audio) {
          stem = {
            volume: t.volume,
            pan: t.pan,
            reverb: t.reverb,
            channels: [alignTake(audio, take.startMs + take.offsetMs, frames, TAKE_RATE)],
          };
        } else {
          // Rendered with the track's pan (the player puts the mixer's pans into the export MIDI).
          const [l, r] = await p.renderAudio(new Map([[t.index, 1]]), soundFont, TAKE_RATE);
          stem = { volume: t.volume, reverb: t.reverb, channels: [fit(l, frames), fit(r, frames)] };
        }
        if (this.exportTracks) {
          this.exporting = `Writing ${t.name}…`;
          await this.backend.exportWrite(dir, stemFileName(n, t.name, ext), encodeWav({ sampleRate: TAKE_RATE, channels: stem.channels }));
        }
        mix?.add(stem);
      }
      let backingStem = false;
      if (backing.length) {
        this.exporting = 'Rendering the backing tracks…';
        const channels = await renderBackingStem(backing, frames, TAKE_RATE, tl.totalMs);
        if (channels) {
          backingStem = true;
          // Gains and pans are in the render; no reverb on a finished mix (as in playback).
          const stem: Stem = { volume: 1, reverb: 0, channels };
          if (this.exportTracks) {
            this.exporting = 'Writing the backing tracks…';
            await this.backend.exportWrite(
              dir,
              stemFileName(tracks.length, 'Backing', ext),
              encodeWav({ sampleRate: TAKE_RATE, channels }),
            );
          }
          mix?.add(stem);
        }
      }
      let note = '';
      if (mix) {
        this.exporting = 'Writing the mix…';
        if (mix.reverb > 0) this.exporting = 'Adding reverb to the mix…';
        const done = await mix.finish((sl, sr, ol, or, amount) => addReverbOffline(sl, sr, ol, or, amount, TAKE_RATE));
        await this.backend.exportWrite(dir, `Mix.${ext}`, encodeWav({ sampleRate: TAKE_RATE, channels: done.channels }));
        if (done.gain < 1) note = ` The mix was turned down ${(-20 * Math.log10(done.gain)).toFixed(1)} dB so it doesn't clip.`;
      }
      this.exportedTo = dir;
      if (backingStem) note = ` Backing tracks included${this.exportTracks ? ' as a stem and' : ''} in the mix.${note}`;
      this.message = `Exported ${this.exportTracks ? `${tracks.length} track${tracks.length === 1 ? '' : 's'}` : ''}${this.exportTracks && this.exportMix ? ' and ' : ''}${this.exportMix ? 'a mix' : ''}.${note}`;
    } catch (e) {
      this.message = `Export failed: ${errText(e)}`;
    } finally {
      this.exporting = null;
    }
  }

  /** Write one take as a WAV that starts at song time 0 (aligned like the full export), with no mix. */
  async exportTake(index: number, take: Take): Promise<void> {
    const app = this.app;
    const tl = app.timeline;
    const id = this.songId;
    if (!tl || !id || this.exporting || this.status !== 'idle') return;
    this.exportedTo = null;
    this.message = null;
    try {
      this.exporting = `Writing ${take.name}…`;
      let audio = this.audio.get(take.id);
      if (!audio) {
        const bytes = await this.backend.read(id, take.file);
        if (!bytes) throw new Error('its audio file is missing');
        audio = decodeWav(bytes).channels[0]!;
      }
      const frames = Math.round(((tl.totalMs + EXPORT_TAIL_MS) * TAKE_RATE) / 1000);
      const dir = await this.backend.exportDir(
        app.current?.title || `${PRODUCT_NAME} song`,
        exportStamp(),
        app.settings.recording.exportFolder,
      );
      const ext = this.exportExt;
      const channel = alignTake(audio, take.startMs + take.offsetMs, frames, TAKE_RATE);
      await this.backend.exportWrite(dir, stemFileName(index, take.name, ext), encodeWav({ sampleRate: TAKE_RATE, channels: [channel] }));
      this.exportedTo = dir;
      this.message = `Exported ${take.name}.`;
    } catch (e) {
      this.message = `Export failed: ${errText(e)}`;
    } finally {
      this.exporting = null;
    }
  }

  /** The browser build can't encode FLAC, choose a folder in every browser, or open one. */
  get canFlac(): boolean {
    return this.backend.caps?.flac ?? true;
  }
  /** The type of audio file an export writes. */
  get exportExt(): 'wav' | 'flac' {
    return this.canFlac ? this.app.settings.recording.exportFormat : 'wav';
  }
  get canPickFolder(): boolean {
    return this.backend.caps?.folderPicker ?? true;
  }
  get canReveal(): boolean {
    return this.backend.caps?.reveal ?? true;
  }

  /** Default export folder (Downloads/Fretline), for Settings to show. */
  defaultExportFolder = $state<string | null>(null);

  async loadDefaultExportFolder(): Promise<void> {
    if (this.defaultExportFolder) return;
    try {
      this.defaultExportFolder = await this.backend.exportDefaultFolder();
    } catch {
      /* the picker still works */
    }
  }

  async chooseExportFolder(): Promise<void> {
    try {
      const picked = await this.backend.pickExportFolder(this.app.settings.recording.exportFolder ?? this.defaultExportFolder);
      if (picked) this.app.updateSettings((s) => (s.recording.exportFolder = picked));
    } catch (e) {
      this.message = `Couldn't open the folder picker: ${errText(e)}`;
    }
  }

  resetExportFolder(): void {
    this.app.updateSettings((s) => (s.recording.exportFolder = null));
  }

  showExport(): void {
    if (this.exportedTo) void this.backend.reveal(this.exportedTo).catch((e) => (this.message = `Couldn't open the folder: ${errText(e)}`));
  }

  destroy(): void {
    void this.listening?.then((all) => all.forEach((unlisten) => unlisten()));
    this.player.destroy();
  }
}

const fmtMs = (ms: number) => `${ms > 0 ? '+' : ''}${ms.toFixed(ms % 1 ? 1 : 0)} ms`;

const isFull = (e: unknown) => (e as Error | null)?.name === 'QuotaExceededError';

/** Why a take could not be stored. */
function saveError(e: unknown): string {
  return isFull(e) ? 'the browser’s storage is full.' : errText(e);
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
