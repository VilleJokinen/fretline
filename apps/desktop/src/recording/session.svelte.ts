/**
 * Recording takes over the open song (docs/16): the Record panel's state, the
 * recording run, the song's takes and which of them replace synth parts.
 */
import { describeInputError } from './webInput.ts';
import type { App } from '../app.svelte.ts';
import { tickToMs } from '../player/timeline.ts';
import type { GuitarModelStatus, InputDevice, InputLevel, OpenedInput, RecorderBackend } from './backend.ts';
import {
  analyzeCalibration,
  CLICK_COUNT,
  CLICK_GAP_MS,
  CLICK_LEAD_MS,
  CLICK_TAIL_MS,
  clickOffsetsMs,
  clickSamples,
  needsConfirm,
  type CalibrationResult,
} from './calibrate.ts';
import { autoAlign as alignOnsets } from './autoAlign.ts';
import { TunerSmoother, tuningMidis } from './tuner.ts';
import { checkShift, sensitivityCounts, takeActivations, transcribeTake, type TranscribeTakeInput } from './transcribe.ts';
import { pitchName, type Activations, type CrnnOutputs, type Sensitivity } from '@fretline/song-core';
import { alignTake, exportStamp, fit, MixAccumulator, stemFileName, type Stem } from './mix.ts';
import { addReverbOffline } from '../player/reverb.ts';
import { peak, placeRecording } from './place.ts';
import { PUNCH_FADE_MS, splice } from './splice.ts';
import { TakePlayer, type TakeVoice } from './takePlayer.ts';
import { renderBackingStem } from '../backing/export.ts';
import {
  activeTake,
  addTake,
  emptyTakes,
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
import { deleteTake, downloadTake, updateTake, uploadTake, type SharedSong } from '../shared/client.ts';
import { AnchorEstimator, clockOffset, median, outputMap, type ClockSample } from './timing.ts';
import { detectOnsets } from './onsets.ts';
import { decodeWav, encodeWav, f32FromBytes } from './wav.ts';

const INDEX = 'takes.json';
/** Audio kept before the playback start, so a nudge earlier still has something to play. */
const PRE_ROLL_KEEP_MS = 1000;
/** Fewer position events than this and the run's timing can't be trusted. */
const MIN_EVENTS = 10;
/** Below this peak a take is almost certainly the wrong input (or a muted one). */
const SILENT_PEAK = 0.002;
/** Exports run this long past the song's end, for ringing notes and late takes. */
const EXPORT_TAIL_MS = 2000;

export type RecordStatus = 'idle' | 'starting' | 'recording' | 'saving';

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
  /** Stop when the song reaches this time (ms), if finite. */
  stopAtMs: number;
  keepToMs: number;
  restore: { speed: number };
  /** Punch-in: played bars replaced (inclusive), their song-time range, and the take punched into. */
  punch: { first: number; last: number; fromMs: number; toMs: number; base: Take | null } | null;
  unsub: (() => void)[];
  device: string;
}

export class RecordSession {
  /** The Record panel is open (the input is open while it is). */
  open = $state(false);
  devices = $state.raw<InputDevice[]>([]);
  input = $state.raw<OpenedInput | null>(null);
  inputError = $state<string | null>(null);
  level = $state.raw<InputLevel>({ peak: 0, rms: 0 });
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
  /** The last Auto-align that moved an offset, for Undo. */
  alignUndo = $state.raw<{ key: string; id: string; before: number; after: number } | null>(null);
  exportTracks = $state(true);
  exportMix = $state(true);
  /** Takes whose audio is loaded (id → samples at TAKE_RATE). */
  private readonly audio = new Map<string, Float32Array>();
  private readonly voices = new Map<string, TakeVoice>();
  private songId: string | null = null;
  private loadSeq = 0;
  /** The last read of a song's takes.json; Undo waits for it. */
  private indexRead: Promise<unknown> = Promise.resolve();
  private readonly deleted = new Set<DeletedTake>();
  private run: Run | null = null;
  private unlisten: (() => void)[] = [];
  readonly player = new TakePlayer();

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

  /** Offset new takes on the current input start with. */
  get defaultOffset(): number {
    return this.app.settings.recording.offsets[this.deviceKey] ?? 0;
  }

  // ── Panel and input ──────────────────────────────────────────────────

  async setOpen(open: boolean): Promise<void> {
    if (open === this.open) return;
    this.open = open;
    // Hiding the panel while recording only hides it: the input closes when the take is saved.
    if (!open && this.status !== 'idle') return;
    if (open && this.input) return;
    if (open) {
      if (this.armed < 0 || !this.recordable.includes(this.armed)) {
        const mine = this.app.mixer.find((t) => t.mine && !t.isPercussion); // prefer a pitched track
        this.armed = mine?.index ?? this.recordable[0] ?? -1;
      }
      this.unlisten.push(await this.backend.onLevel((l) => this.onLevel(l)), await this.backend.onError((m) => (this.inputError = m)));
      void this.refreshDevices();
      await this.openInput();
    } else {
      for (const u of this.unlisten.splice(0)) u();
      this.input = null;
      this.level = { peak: 0, rms: 0 };
      this.smoother.reset();
      this.tunerHz = null;
      await this.backend.close().catch(() => {});
    }
  }

  private onLevel(l: InputLevel): void {
    this.level = l;
    const now = performance.now();
    this.tunerHz = this.smoother.push(l.pitch, now);
    this.tunerStale = this.smoother.stale(now);
  }

  /** Open-string pitches (MIDI, string 1 first) of the armed track, for the tuner. */
  get tunerStrings(): number[] {
    const t = this.app.songData?.tracks[this.armed];
    return tuningMidis(t?.tuning, t?.kind);
  }

  async refreshDevices(): Promise<void> {
    try {
      this.devices = await this.backend.inputs();
    } catch (e) {
      this.inputError = `Couldn't list input devices: ${errText(e)}`;
    }
  }

  async openInput(): Promise<void> {
    const r = this.app.settings.recording;
    this.inputError = null;
    try {
      this.input = await this.backend.open(r.device, r.channel);
      if (r.device && this.input.id !== r.device)
        this.message = 'The saved input isn’t available, so the default input is open. Pick another in the list.';
      // Browsers only show device names once permission is granted, so list again now.
      void this.refreshDevices();
    } catch (e) {
      this.input = null;
      this.inputError = `Couldn't open the input: ${describeInputError(e)}`;
    }
  }

  async setDevice(device: string | null, channel = this.app.settings.recording.channel): Promise<void> {
    this.app.updateSettings((s) => {
      s.recording.device = device;
      s.recording.channel = channel;
    });
    if (this.open) await this.openInput();
  }

  // ── Takes of the open song ───────────────────────────────────────────

  /** The song's score is loaded: read its takes and load the active ones. */
  async songLoaded(): Promise<void> {
    const cur = this.app.current;
    const id = cur && cur.source !== 'builtin' ? cur.id : null;
    if (this.run && this.run.songId !== id) await this.abort();
    const seq = ++this.loadSeq;
    if (id !== this.songId) {
      this.audio.clear();
      this.voices.clear();
      this.takes = emptyTakes();
      this.alignUndo = null;
    }
    this.songId = id;
    if (this.armed >= this.app.mixer.length) this.armed = -1;
    if (!id) return this.apply();
    try {
      const read = this.backend.read(id, INDEX);
      this.indexRead = read;
      const bytes = await read;
      if (seq !== this.loadSeq) return;
      this.takes = parseTakes(bytes ? new TextDecoder().decode(bytes) : null);
    } catch (e) {
      console.error('reading takes failed', e);
      this.takes = emptyTakes();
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
  private mayChange(t: Take): boolean {
    if (!t.shared) return true;
    return t.by === (this.sharedSong()?.me ?? this.app.settings.profile.id) || this.sharedSong()?.role === 'owner';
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
    this.remote = new Map(list.map((t) => [t.id, t]));
    await this.indexRead.catch(() => {});
    if (id !== this.songId) return;
    const { file, upload } = mergeRemoteTakes(this.takes, list);
    // Takes deleted by their owner: drop their audio here too.
    const gone = Object.values(this.takes.tracks)
      .flatMap((tt) => tt.takes)
      .filter((t) => t.shared && !this.remote.has(t.id));
    await this.saveTakes(id, file);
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
      const bytes = await this.backend.read(songId, take.file);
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
    } catch (e) {
      if (songId === this.songId) this.message = `${take.name} isn’t shared yet: ${errText(e)}`;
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
      try {
        let bytes = await this.backend.read(id, t.file);
        const shared = !bytes && t.shared ? this.sharedSong(id) : null;
        if (shared) {
          // A bandmate's take: fetch it once, then it plays from this device.
          this.message = `Fetching ${t.name}…`;
          bytes = await downloadTake(shared, t.id);
          await this.backend.write(id, t.file, bytes);
          if (this.message === `Fetching ${t.name}…`) this.message = '';
        }
        if (seq !== this.loadSeq || id !== this.songId) return;
        if (!bytes) {
          this.message = `${t.name}'s audio file is missing.`;
          continue;
        }
        const wav = decodeWav(bytes);
        this.audio.set(t.id, wav.channels[0]!);
      } catch (e) {
        this.message = `Couldn't load ${t.name}: ${errText(e)}`;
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
    this.version++;
    this.player.silent = this.app.speed !== 1;
    this.app.refreshMixer();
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

  private async saveTakes(songId: string, file: TakesFile): Promise<void> {
    if (songId === this.songId) this.takes = file;
    this.pushChanges(songId, file);
    await this.backend.write(songId, INDEX, new TextEncoder().encode(serializeTakes(file)));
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
      await this.saveTakes(songId, addTake(this.takes, this.keyOf(index), take));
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
    const t = Object.values(this.takes.tracks)
      .flatMap((tt) => tt.takes)
      .find((x) => x.id === takeId);
    if (!songId || !t) return null;
    return (await this.backend.read(songId, t.file)) ?? null;
  }

  async choose(index: number, takeId: string | null): Promise<void> {
    if (!this.songId) return;
    await this.saveTakes(this.songId, setActive(this.takes, this.keyOf(index), takeId));
    await this.loadActive();
  }

  async nudge(index: number, takeId: string, offsetMs: number): Promise<void> {
    if (!this.songId) return;
    const t = this.takesOf(index).find((x) => x.id === takeId);
    if (t && !this.mayChange(t)) return this.refuse(t);
    const file = setOffset(this.takes, this.keyOf(index), takeId, offsetMs);
    // A hand nudge after Auto-align is the user's call now: Undo would throw it away.
    if (this.alignUndo?.id === takeId) this.alignUndo = null;
    this.takes = file;
    this.apply();
    this.scheduleSave();
  }

  /** Offsets change in quick steps: save once they settle. */
  private saveTimer = 0;
  private scheduleSave(): void {
    const id = this.songId;
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      if (id && id === this.songId) void this.saveTakes(id, this.takes).catch((e) => (this.message = `Saving takes failed: ${errText(e)}`));
    }, 400);
  }

  async rename(index: number, takeId: string, name: string): Promise<void> {
    if (!this.songId) return;
    const t = this.takesOf(index).find((x) => x.id === takeId);
    if (t && !this.mayChange(t)) return this.refuse(t);
    await this.saveTakes(this.songId, renameTake(this.takes, this.keyOf(index), takeId, name));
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
      const { file } = removeTake(this.takes, key, takeId);
      this.remote.delete(t.id);
      await this.saveTakes(id, file);
      this.audio.delete(t.id);
      this.voices.delete(t.id);
      await this.backend.delete(id, t.file).catch(() => {});
      this.app.notify(`Deleted ${t.name} for everyone`);
      return this.loadActive();
    }
    const { file, removed } = removeTake(this.takes, key, takeId);
    if (!removed) return;
    await this.saveTakes(id, file);
    this.audio.delete(removed.id);
    this.voices.delete(removed.id);
    const gone: DeletedTake = {
      songId: id,
      key,
      take: removed,
      index: before.takes.indexOf(removed),
      wasActive: before.active === removed.id,
      activeAfter: trackTakes(file, key).active,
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
    try {
      if (songId === this.songId) await this.indexRead.catch(() => {});
      let current = this.takes;
      if (songId !== this.songId) {
        const bytes = await this.backend.read(songId, INDEX);
        current = parseTakes(bytes ? new TextDecoder().decode(bytes) : null);
      }
      const reactivate = gone.wasActive && trackTakes(current, key).active === gone.activeAfter;
      await this.saveTakes(songId, restoreTake(current, key, take, gone.index, reactivate));
      if (songId === this.songId) await this.loadActive();
    } catch (e) {
      this.app.notify(`Couldn't restore ${take.name}: ${errText(e)}`);
    }
  }

  /** Delete a removed take's audio: Undo is gone. */
  private async purge(gone: DeletedTake): Promise<void> {
    if (!this.deleted.delete(gone)) return;
    await this.backend.delete(gone.songId, gone.take.file).catch((e) => console.error('deleting take audio failed', e));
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

  // ── Auto-align (docs/17#1-automatic-offset-global-shift) ──────────────

  /** Why Auto-align can't run now, or null. */
  get alignBlocker(): string | null {
    if (this.status !== 'idle') return 'Wait for the recording to finish.';
    if (this.aligning) return 'Auto-align is running.';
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

  /** Why Transcribe can't run now, or null. */
  get transcribeBlocker(): string | null {
    if (!this.transcribeEnabled) return 'Transcription is off in Settings.';
    if (this.armedIsDrums) return 'Transcription works on guitar and bass, not drums.';
    if (!this.backend.activations) return 'Transcription needs the desktop app.';
    if (this.status !== 'idle') return 'Not while recording.';
    if (this.transcribing) return 'Already transcribing a take.';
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
  /** The model's output for `transcription`, and the input it was made with. */
  private transcribeRun: { input: TranscribeTakeInput; act: Activations | CrnnOutputs } | null = null;

  /** The downloadable guitar model (docs/19): null until checked or where it can't run. */
  guitarModel = $state<GuitarModelStatus | null>(null);
  /** Download progress 0..1 while downloading. */
  guitarModelProgress = $state<number | null>(null);

  /** Whether transcription runs on the guitar model: chosen in Settings and downloaded. */
  get usesGuitarModel(): boolean {
    return this.app.settings.recording.transcribeModel === 'guitar' && !!this.guitarModel?.installed && !!this.backend.crnn;
  }

  async refreshGuitarModel(): Promise<void> {
    if (!this.backend.guitarModelStatus) return;
    try {
      this.guitarModel = await this.backend.guitarModelStatus();
    } catch {
      this.guitarModel = null;
    }
  }

  /** Download the guitar model, then use it. */
  async downloadGuitarModel(): Promise<void> {
    const dl = this.backend.guitarModelDownload?.bind(this.backend);
    if (!dl || this.guitarModelProgress !== null) return;
    this.guitarModelProgress = 0;
    try {
      await dl((f) => (this.guitarModelProgress = f));
      this.app.updateSettings((s) => (s.recording.transcribeModel = 'guitar'));
      this.app.notify('The guitar model is installed and used for Transcribe to tab.');
    } catch (e) {
      this.app.notify(`Couldn't download the guitar model: ${(e as Error).message}`);
    } finally {
      this.guitarModelProgress = null;
      await this.refreshGuitarModel();
    }
  }

  async removeGuitarModel(): Promise<void> {
    try {
      await this.backend.guitarModelRemove?.();
      this.app.updateSettings((s) => (s.recording.transcribeModel = 'basic-pitch'));
    } catch (e) {
      this.app.notify(`Couldn't remove the guitar model: ${(e as Error).message}`);
    }
    await this.refreshGuitarModel();
  }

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
      crnn: this.usesGuitarModel ? this.backend.crnn!.bind(this.backend) : undefined,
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
    const blocker = this.transcribeBlocker;
    if (!id || !take || blocker) {
      if (blocker) this.message = blocker;
      return;
    }
    this.transcribing = take.id;
    this.transcription = null;
    this.message = this.usesGuitarModel
      ? `Transcribing ${take.name} with the guitar model… (10–30 s per minute of audio)`
      : `Transcribing ${take.name}… (about 5 s per minute of audio)`;
    try {
      let samples = this.audio.get(take.id);
      if (!samples) {
        const bytes = await this.backend.read(id, take.file);
        if (!bytes) throw new Error('its audio file is missing');
        samples = decodeWav(bytes).channels[0]!;
      }
      await new Promise((r) => setTimeout(r, 30));
      let input = this.transcribeInput(index, take, samples);
      const act = await takeActivations(input);
      if (id !== this.songId) return;
      // Checked against the tab even when the guide is off: a tuned-down guitar is worth knowing.
      const shift = checkShift(input.guide ? input : { ...input, guide: this.app.player?.trackNotes(index) }, act)?.shift ?? null;
      if (shift) input = this.transcribeInput(index, take, samples, shift);
      this.transcribeRun = { input, act };
      this.transcription = {
        takeId: take.id,
        index,
        counts: sensitivityCounts(input, act),
        guided: !!input.guide,
        shift,
        useShift: !!shift,
      };
      this.message = null;
    } catch (e) {
      this.message = `Couldn’t transcribe ${take.name}: ${(e as Error).message}`;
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
    this.transcribeRun = { input, act: run.act };
    this.transcription = { ...t, useShift, counts: sensitivityCounts(input, run.act), guided: !!input.guide };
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
      const res = await transcribeTake({ ...run.input, sensitivity }, run.act);
      const name = run.input.title;
      if (!res.written) {
        this.message = `No notes at this sensitivity. Try Loose, or a clean patch and single notes.`;
        return;
      }
      if (id !== this.songId) return;
      this.cancelTranscription();
      const from = res.firstBar + 1;
      const ok = await this.app.addSong(res.song, 'Couldn’t save the transcription');
      if (ok) this.app.notify(`${name}: ${res.written} notes from bar ${from} of the original. It's a rough draft: check every bar.`);
    } catch (e) {
      this.message = `Couldn’t transcribe: ${(e as Error).message}`;
    }
  }

  async autoAlign(index: number, takeId: string): Promise<void> {
    const id = this.songId;
    const key = this.keyOf(index);
    const take = trackTakes(this.takes, key).takes.find((t) => t.id === takeId);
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
      // Let the panel show the message before the analysis takes the thread (about 0.6 s for 3 minutes).
      await new Promise((r) => setTimeout(r, 30));
      if (id !== this.songId) return;
      const at = take.startMs + take.offsetMs;
      const onsets = detectOnsets(samples, TAKE_RATE).map((o) => ({ ms: at + o.ms, strength: o.strength }));
      const res = alignOnsets(onsets, expected);
      const matched = `${Math.round(res.confidence * 100)} % of the notes matched`;
      if (!res.ok) {
        this.message = `Auto-align left ${take.name} as it was. ${res.reason ?? ''}`.trim();
        return;
      }
      // The take may have been nudged while the analysis ran: move it by the shift found.
      const now = trackTakes(this.takes, key).takes.find((t) => t.id === take.id);
      if (!now) return;
      const before = now.offsetMs;
      const file = setOffset(this.takes, key, take.id, before + res.deltaMs);
      const after = trackTakes(file, key).takes.find((t) => t.id === take.id)!.offsetMs;
      if (Math.abs(after - before) < 0.5) {
        this.alignUndo = null;
        this.message = `${take.name} is already on the grid (${matched}).`;
        return;
      }
      this.takes = file;
      this.apply();
      await this.saveTakes(id, file);
      this.alignUndo = { key, id: take.id, before, after };
      this.message = `Auto-aligned ${take.name}: offset ${fmtMs(before)} → ${fmtMs(after)} (${matched}).`;
    } catch (e) {
      this.message = `Auto-align failed: ${errText(e)}`;
    } finally {
      this.aligning = null;
    }
  }

  /** Put back the offset the last Auto-align replaced. */
  async undoAlign(): Promise<void> {
    const u = this.alignUndo;
    const id = this.songId;
    this.alignUndo = null;
    if (!u || !id) return;
    const take = trackTakes(this.takes, u.key).takes.find((t) => t.id === u.id);
    if (!take) return;
    const file = setOffset(this.takes, u.key, u.id, u.before);
    this.takes = file;
    this.apply();
    await this.saveTakes(id, file);
    this.message = `${take.name}'s offset is back at ${fmtMs(u.before)}.`;
  }

  // ── Automatic latency calibration (docs/17) ──────────────────────────

  /** Why calibration can't start now, or null. */
  get calibrateBlocker(): string | null {
    if (!this.input) return this.inputError ?? 'No input is open.';
    if (this.status !== 'idle') return 'Wait for the recording to finish.';
    if (this.calibrating) return 'Calibration is running.';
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
      this.message = 'The audio output is not running yet: press play once, then calibrate.';
      return;
    }
    const device = this.deviceKey;
    this.calibrating = true;
    this.pendingCalibration = null;
    this.message = 'Calibrating: playing 8 clicks…';
    let began = false;
    const hostMinusCtx: number[] = [];
    const outputSamples: { contextTime: number; performanceTime: number }[] = [];
    let timer = 0;
    try {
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
      buf.getChannelData(0).set(clickSamples(ctx.sampleRate).subarray(0, buf.length));
      const first = ctx.currentTime + CLICK_LEAD_MS / 1000;
      const scheduled = clickOffsetsMs().map((o) => first * 1000 + o);
      for (const ms of scheduled) {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(ms / 1000);
      }
      await new Promise((r) => setTimeout(r, CLICK_LEAD_MS + (CLICK_COUNT - 1) * CLICK_GAP_MS + CLICK_TAIL_MS));
      clearInterval(timer);
      sample();
      const { info, samples } = await this.backend.end();
      began = false;
      const fallback = median(hostMinusCtx) + (app.player?.outputLatencyMs ?? 0);
      const mapping = { clockOffset: clock.offset, ctxAnchor: 0, outputMap: outputMap(outputSamples, fallback) };
      const raw = {
        samples: f32FromBytes(samples),
        sampleRate: info.sampleRate,
        stamps: info.stamps,
        beganAtMs: info.beganAtMs,
        overruns: info.overruns,
      };
      const result = analyzeCalibration(raw, mapping, scheduled);
      if (!result) {
        const silent = peak(raw.samples) < SILENT_PEAK;
        this.message = silent
          ? 'The input heard nothing. Check the input and channel, and that Windows lets desktop apps use the microphone.'
          : "Couldn't find the clicks in the input. Connect the output to the input (a cable, or headphones next to the pickup), turn the volume up and try again.";
        return;
      }
      const found = { ...result, device };
      this.calibration = found;
      const existing = this.app.settings.recording.offsets[device];
      if (needsConfirm(existing, result)) {
        this.pendingCalibration = found;
        this.message = `Measured ${fmtMs(result.offsetMs)}, but this input's offset is ${fmtMs(existing!)}. Pick which to keep.`;
      } else {
        this.applyCalibration(found);
      }
    } catch (e) {
      this.message = `Calibration failed: ${errText(e)}`;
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

  /** Why Record can't start now, or null. */
  get blocker(): string | null {
    if (!this.available) return 'Recording works on songs in your library, not the built-in examples.';
    if (this.armed < 0) return 'This song has no track to record.';
    if (!this.input) return this.inputError ?? 'No input is open.';
    if (this.app.editing) return 'Leave Edit mode to record.';
    if (this.calibrating) return 'Calibration is running.';
    return null;
  }

  async toggleRecord(): Promise<void> {
    if (this.status === 'recording') return this.finish();
    if (this.status === 'idle') return this.start();
  }

  async start(): Promise<void> {
    const app = this.app;
    const p = app.player;
    const tl = app.timeline;
    const songId = this.songId;
    if (this.status !== 'idle' || !p || !tl || !songId || this.blocker) {
      if (this.blocker) this.message = this.blocker;
      return;
    }
    this.status = 'starting';
    this.message = null;
    if (app.playing) p.pause();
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
        stopAtMs: range ? (tl.bars[range.last + 1]?.endMs ?? range.toMs + 1000) : songEndMs + 1500,
        keepToMs: Infinity,
        restore,
        punch: range ? { ...range, base: this.activeOf(this.armed) } : null,
        unsub: [],
        device: this.input?.name ?? '',
      };
      this.run = run;
      run.unsub.push(
        p.onPosition.on(({ tick, isSeek }) => this.onPosition(tick, isSeek)),
        p.onState.on(({ playing }) => {
          if (!playing && this.status === 'recording') void this.finish();
        }),
      );
      await this.backend.begin();
      this.status = 'recording';
      this.apply();
      app.playPause();
    } catch (e) {
      this.message = `Couldn't start recording: ${errText(e)}`;
      await this.cleanup();
    }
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
    run.anchor.add(songMs, ctxMs);
    run.hostMinusCtx.push(performance.now() - ctxMs);
    if (run.anchor.count % 5 === 1 && typeof ctx.getOutputTimestamp === 'function') {
      const ts = ctx.getOutputTimestamp();
      if (ts.contextTime !== undefined && ts.performanceTime !== undefined)
        run.outputSamples.push({ contextTime: ts.contextTime, performanceTime: ts.performanceTime });
    }
    if (songMs >= run.stopAtMs) void this.finish();
  }

  /** Stop recording and save the take. */
  async finish(): Promise<void> {
    const run = this.run;
    if (!run || this.status !== 'recording') return;
    this.status = 'saving';
    const app = this.app;
    try {
      const { info, samples } = await this.backend.end();
      if (app.playing) app.stop();
      if (run.anchor.count < MIN_EVENTS) throw new Error('playback stopped too soon to place the take');
      const fallback = median(run.hostMinusCtx) + (app.player?.outputLatencyMs ?? 0);
      const mapping = { clockOffset: run.clock.offset, ctxAnchor: run.anchor.anchor, outputMap: outputMap(run.outputSamples, fallback) };
      const raw = {
        samples: f32FromBytes(samples),
        sampleRate: info.sampleRate,
        stamps: info.stamps,
        beganAtMs: info.beganAtMs,
        overruns: info.overruns,
      };
      const punch = run.punch;
      const baseAudio = punch?.base ? this.audio.get(punch.base.id) : undefined;
      // Takes play at startMs + offset. A punch keeps the base take's offset (same input, same latency),
      // so the range to replace in the take's own time is the song range minus that offset.
      const offsetMs = punch?.base && baseAudio ? punch.base.offsetMs : this.defaultOffset;
      const keepFrom = punch ? punch.fromMs - offsetMs - PUNCH_FADE_MS : Math.max(0, run.playFromMs - PRE_ROLL_KEEP_MS);
      const keepTo = punch ? Math.min(run.keepToMs, punch.toMs - offsetMs + PUNCH_FADE_MS) : run.keepToMs;
      const placed = placeRecording(raw, mapping, keepFrom, keepTo);
      if (!placed.samples.length) throw new Error('nothing was recorded');
      let clip = { samples: placed.samples, startMs: placed.startMs };
      if (punch?.base && baseAudio)
        clip = splice({ samples: baseAudio, startMs: punch.base.startMs }, clip, punch.fromMs - offsetMs, punch.toMs - offsetMs, TAKE_RATE);
      const id = newTakeId();
      const take: Take = {
        id,
        name: nextTakeName(this.takes, run.key),
        file: `${id}.wav`,
        createdAt: new Date().toISOString(),
        startMs: Math.round(clip.startMs * 100) / 100,
        offsetMs,
        durationMs: Math.round((clip.samples.length / TAKE_RATE) * 1000),
      };
      if (punch?.base && baseAudio) take.punch = { from: punch.first, to: punch.last, base: punch.base.id };
      if (run.device) take.device = run.device;
      if (info.overruns > 0) take.overruns = info.overruns;
      await this.backend.write(run.songId, take.file, encodeWav({ sampleRate: TAKE_RATE, channels: [clip.samples] }));
      const base = run.songId === this.songId ? this.takes : emptyTakes();
      await this.saveTakes(run.songId, addTake(base, run.key, take));
      if (run.songId === this.songId) this.audio.set(id, clip.samples);
      const sharedSong = this.sharedSong(run.songId);
      if (sharedSong) void this.upload(run.songId, sharedSong, take);
      const notes: string[] = [
        take.punch
          ? `${take.name} saved: ${punch!.base!.name} with bars ${punch!.first + 1}–${punch!.last + 1} replaced.`
          : `${take.name} saved (${(take.durationMs / 1000).toFixed(1)} s).`,
      ];
      if (peak(placed.samples) < SILENT_PEAK)
        notes.push('It is silent: check the input and channel, and that Windows lets desktop apps use the microphone.');
      if (info.overruns > 0) notes.push(`${info.overruns} samples were lost, so its timing after the gap is off.`);
      this.message = notes.join(' ');
    } catch (e) {
      this.message = `The take was not saved: ${errText(e)}`;
    } finally {
      await this.cleanup();
    }
  }

  /** Stop without saving (the song changed under the recording). */
  async abort(): Promise<void> {
    if (!this.run) return;
    try {
      await this.backend.end();
    } catch {
      // Nothing to keep.
    }
    this.message = 'Recording stopped: the song changed.';
    await this.cleanup();
  }

  private async cleanup(): Promise<void> {
    const run = this.run;
    this.run = null;
    this.status = 'idle';
    if (!this.open) {
      // The panel was hidden during the recording: close the input now.
      this.open = true;
      await this.setOpen(false);
    }
    if (run) {
      for (const u of run.unsub) u();
      if (this.app.speed !== run.restore.speed) this.app.setSpeed(run.restore.speed);
    }
    this.app.suspendLoop(false);
    this.apply();
  }

  // ── Export (docs/16#export) ──────────────────────────────────────────

  /**
   * Write each audible track (its active take, or its synth part) and a mix as 48 kHz 24-bit
   * WAVs that all start at song time 0 and have the same length.
   */
  async exportWav(): Promise<void> {
    const app = this.app;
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
        app.current?.title || 'Fretline song',
        exportStamp(),
        this.app.settings.recording.exportFolder,
      );
      // FLAC: the same 24-bit WAV bytes go to the backend, which encodes them (docs/17).
      const ext = this.canFlac ? this.app.settings.recording.exportFormat : 'wav';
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
      const dir = await this.backend.exportDir(app.current?.title || 'Fretline song', exportStamp(), app.settings.recording.exportFolder);
      const ext = this.canFlac ? app.settings.recording.exportFormat : 'wav';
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
    for (const u of this.unlisten.splice(0)) u();
    this.player.destroy();
  }
}

const fmtMs = (ms: number) => `${ms > 0 ? '+' : ''}${ms.toFixed(ms % 1 ? 1 : 0)} ms`;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
