/**
 * The only module that imports alphaTab (docs/06). Everything else talks to
 * this wrapper, so an alphaTab upgrade touches this file plus the converter.
 */
import * as alphaTab from '@coderline/alphatab';
import { DRUM_LANES, KEYS_RANGE, pitchRow, rowPitch } from '@fretline/song-core';
import type { Theme, ViewMode } from '../settings/settings.ts';
import { SCORE_FONT, THEMES } from '../theme/theme.ts';
import { AMP_VOICES, type AmpVoice } from './amp.ts';
import { remapMutedNotes } from './mutedNotes.ts';
import { reverbFor } from './reverb.ts';
import { ScoreBuilder, sendOnlyDrawn } from './scoreBuilder.ts';
// Type-only: the engine (and SpessaSynth) is imported on demand, so inspectFile stays importable without it.
import type { SpessaEngine, EngineTrack } from './spessaEngine.ts';
import { tabStringColor } from '../views/stringColors.ts';
import { buildNoteTrack, byPitch, drumRow, type NoteMark, type NoteTrack, type RawBeat, type RawPlayedBar } from '../views/noteTrack.ts';
import { SentRanges } from './ownRanges.ts';
import { buildTimeline, interpolationFraction, tickInPass, tickToMs, type RawBar, type Timeline } from './timeline.ts';

export const SOUNDFONT_URL = '/soundfont/sonivox.sf2';
export const FONT_DIR = '/font/';
/** WebView2 supports WOFF2, so only that file is shipped (vite.config.ts). */
const FONT_SOURCES = new Map([[alphaTab.FontFileFormat.Woff2, `${FONT_DIR}Bravura.woff2`]]);

export interface TrackInfo {
  index: number;
  name: string;
  isPercussion: boolean;
  /** GM program, 0-based. */
  program: number;
}

export interface LoadedScore {
  title: string;
  artist: string;
  tracks: TrackInfo[];
  timeline: Timeline;
}

/** A file alphaTab parsed into something that can't be played. */
export class DamagedError extends Error {}

/** Past these a number in a file is damage, not music. */
const MAX_NUMERATOR = 128;
const MAX_BEAT_TICKS = 128 * 4 * 960;
const MAX_SONG_TICKS = 2 ** 30;
const MAX_TEMPO = 10_000;
const MAX_BEND = 1000;
const MAX_FRET = 1000;

/**
 * Whether every bar, tempo, beat and bend is something that can be played. A damaged file can give
 * lengths of NaN, Infinity or thousands of millions, and playing those hangs the app.
 */
function isPlayable(score: alphaTab.model.Score): boolean {
  const within = (x: number, min: number, max: number) => x >= min && x <= max;
  const points = (list: alphaTab.model.BendPoint[] | null | undefined) =>
    !list || list.every((p) => within(p.value, -MAX_BEND, MAX_BEND) && within(p.offset, 0, MAX_BEND));
  // −1 (or nothing) is a beat outside any tuplet.
  const tuplet = (x: number | undefined) => x === undefined || within(x, -1, MAX_NUMERATOR);
  let ticks = 0;
  for (const bar of score.masterBars) {
    if (!within(bar.timeSignatureNumerator, 1, MAX_NUMERATOR) || !within(bar.timeSignatureDenominator, 1, MAX_NUMERATOR)) return false;
    if (!bar.tempoAutomations.every((a) => a.value >= 1 && a.value <= MAX_TEMPO)) return false;
    ticks += bar.calculateDuration();
  }
  if (!within(ticks, 0, MAX_SONG_TICKS)) return false;
  return score.tracks.every((t) =>
    t.staves.every((s) =>
      s.bars.every((b) =>
        b.voices.every((v) =>
          v.beats.every(
            (x) =>
              // Grace notes make real files go below zero: one before the beat starts ahead of its bar,
              // and several can take more time than the beat they lean on has.
              within(x.playbackStart, -MAX_BEAT_TICKS, MAX_SONG_TICKS) &&
              within(x.playbackDuration, -MAX_BEAT_TICKS, MAX_BEAT_TICKS) &&
              tuplet(x.tupletNumerator) &&
              tuplet(x.tupletDenominator) &&
              points(x.whammyBarPoints) &&
              x.notes.every(
                (n) =>
                  points(n.bendPoints) &&
                  // A note on no string (0) is given no time to start at.
                  (!n.isStringed || n.string >= 1) &&
                  // Drum notes have no fret (it reads NaN), and their number is an articulation.
                  (!n.isStringed || within(n.fret, -MAX_FRET, MAX_FRET)) &&
                  (s.isPercussion || within(n.realValueWithoutHarmonic, 0, 127)),
              ),
          ),
        ),
      ),
    ),
  );
}

/** The bars in the order they play, from the ticks alphaTab made with the song's MIDI. */
export function playedBars(ticks: alphaTab.midi.MidiTickLookup): RawBar[] {
  return ticks.masterBars.map((mb) => ({
    masterBarIndex: mb.masterBar.index,
    startTick: mb.start,
    endTick: mb.end,
    tempo: mb.tempo,
    tempoChanges: mb.tempoChanges.map((c) => ({ tick: c.tick < mb.start ? mb.start + c.tick : c.tick, tempo: c.tempo })),
    section: mb.masterBar.section ? mb.masterBar.section.text || mb.masterBar.section.marker || null : null,
    timeSignature: [mb.masterBar.timeSignatureNumerator, mb.masterBar.timeSignatureDenominator],
  }));
}

/** Title and artist read from an import file; see {@link inspectFile}. */
export interface FileInfo {
  title: string;
  artist: string;
}

/** The file would take longer to play than any song: opening it would fill the memory. */
export class TooLongError extends Error {}

/** Beats a file may play, repeats included: far above any real song (at 120 bpm, a day and more). */
const MAX_PLAYED_BEATS = 200_000;

/**
 * How many beats the score plays with its repeats, or a little more. Counted without playing it
 * through: a file can ask for any number of repeats, one inside another too, and any beats in a bar.
 */
function playedBeats(score: alphaTab.model.Score): number {
  const groups = new Set(score.masterBars.map((b) => b.repeatGroup).filter((g) => g?.closings.length));
  const passes = score.masterBars.map(() => 1);
  for (const g of groups) {
    const counts = g.closings.map((c) => Math.max(1, c.repeatCount));
    // Alternate endings share one count; other closings each repeat all that came before them.
    const times = g.masterBars.some((b) => b.alternateEndings) ? Math.max(...counts) : counts.reduce((n, c) => n * c, 1);
    for (let i = g.opening!.index; i <= g.closings.at(-1)!.index; i++) passes[i]! *= times;
  }
  return score.masterBars.reduce((n, b, i) => n + passes[i]! * Math.max(1, b.timeSignatureNumerator), 0);
}

/** Parse a file the way the player will, without rendering it. Throws when it can't be read or played. */
export function readScore(format: 'atex' | 'gp' | 'musicxml', bytes: Uint8Array): alphaTab.model.Score {
  const settings = new alphaTab.Settings();
  settings.core.logLevel = alphaTab.LogLevel.None;
  let score: alphaTab.model.Score;
  if (format === 'atex') {
    const importer = new alphaTab.importer.AlphaTexImporter();
    importer.initFromString(new TextDecoder().decode(bytes), settings);
    score = importer.readScore();
  } else {
    score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  }
  if (!score.tracks.length || !score.masterBars.length) throw new Error('the file has no tracks or bars');
  if (!isPlayable(score)) throw new DamagedError('damaged: some of its bars, notes or tempos can’t be played');
  if (playedBeats(score) > MAX_PLAYED_BEATS) throw new TooLongError('far too long to play: its repeats or bar lengths are damaged');
  return score;
}

/**
 * Read an import file, so that one alphaTab can't read is rejected at the door (docs/01 principle 2)
 * instead of entering the library and failing on open. Throws on failure.
 */
export function inspectFile(format: 'atex' | 'gp' | 'musicxml', bytes: Uint8Array): FileInfo {
  const score = readScore(format, bytes);
  return { title: score.title.trim(), artist: score.artist.trim() };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CursorPos {
  /** Between the beat's notes and the next beat's, by how much of the beat has been played. */
  x: number;
  /** The drawn beat being played: another object when the beat or the drawing changes. For {@link AlphaTabPlayer.beatBox}. */
  beat: alphaTab.rendering.BeatBounds;
  /** Written bar index the cursor is in. */
  masterBarIndex: number;
}

type Listener<T> = (value: T) => void;

class Emitter<T> {
  private listeners = new Set<Listener<T>>();
  on(fn: Listener<T>): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(value: T): void {
    for (const fn of this.listeners) fn(value);
  }
}

export interface PlayerOptions {
  theme: Theme;
  view: ViewMode;
  scale: number;
  /** SoundFont file contents; the built-in bank when absent. */
  soundFont?: Uint8Array;
  /** Audio engine: alphaTab's own synth, or the experimental SpessaSynth engine (spessaEngine.ts). */
  engine?: AudioEngine;
  /** SpessaSynth engine only: play distortion/overdrive tracks as clean guitar through an amp sim. */
  ampSim?: boolean;
}

export type AudioEngine = 'alphasynth' | 'spessasynth';

/** GM programs (0-based) the amp sim replaces, and the clean program played into it instead. */
const GM_CLEAN_GUITAR = 27;
const AMP_FOR_PROGRAM: Record<number, AmpVoice> = { 29: AMP_VOICES.crunch, 30: AMP_VOICES.high };
/** SpessaSynth engine metronome: GM woodblock (0-based), high note on the downbeat. */
const METRONOME = { program: 114, accent: 84, beat: 79, accentVelocity: 110, beatVelocity: 85 } as const;

function resources(theme: Theme) {
  const t = THEMES[theme];
  return {
    mainGlyphColor: t.scoreGlyph,
    secondaryGlyphColor: t.scoreSecondary,
    staffLineColor: t.scoreStaffLine,
    barSeparatorColor: t.scoreBarSeparator,
    barNumberColor: t.scoreBarNumber,
    scoreInfoColor: t.scoreGlyph,
  };
}

/** Our typeface for every text of the score, medium and bold, in alphaTab's sizes but none under 12. Notation signs stay in Bravura. */
function fonts() {
  const { FontStyle, FontWeight } = alphaTab.model;
  const font = (size: number, weight = FontWeight.Regular) =>
    new alphaTab.model.Font(SCORE_FONT, Math.max(12, size), FontStyle.Plain, weight);
  const { elementFonts, tablatureFont, graceFont, numberedNotationFont, numberedNotationGraceFont } = new alphaTab.RenderingResources();
  return {
    elementFonts: new Map(
      [...elementFonts].map(([element, { size }]) => [
        element,
        font(size, element === alphaTab.NotationElement.ScoreTitle ? FontWeight.Bold : undefined),
      ]),
    ),
    tablatureFont: font(tablatureFont.size, FontWeight.Bold),
    graceFont: font(graceFont.size, FontWeight.Bold),
    numberedNotationFont: font(numberedNotationFont.size),
    numberedNotationGraceFont: font(numberedNotationGraceFont.size),
  };
}

// The highway view is drawn over a horizontal score: alphaTab keeps rendering underneath for playback and the cursor clock.
const layoutOf = (view: ViewMode) => (view === 'page' ? alphaTab.LayoutMode.Page : alphaTab.LayoutMode.Horizontal);

/**
 * At 100 % zoom, in px. The box around the beat being played: how far it goes above and below the staff, so that the
 * notes stand in it with their stems and beams, its width, and its least half width.
 */
const BEAT_BOX = { above: 43, below: 38, width: 27, least: 7 } as const;
/**
 * A bar's wash is this much lower than its row, so that rows don't touch, but goes at least this far above and below the
 * staff, where a row has nothing there. The beams end 26 below the staff.
 */
const WASH = { inTop: 12, inBottom: 9, above: 14, below: 34 } as const;

/** Seeking by tick goes through ms and back; the reported tick can be off by a little. */
const RESTORE_TOLERANCE_TICKS = 10;
/** After an edit is drawn, the tracks that aren't shown are brought up to date this much later. */
const FILL_AFTER_MS = 200;
/** Making a song's MIDI takes long when it takes more than this. */
const LONG_MIDI_MS = 60;
/** After an edit to such a song, its MIDI waits for a pause in the typing this long. */
const MIDI_AFTER_TYPING_MS = 1500;
/** Stop waiting for the restored position after this long, so a lost event can't freeze the cursor. */
const RESTORE_TIMEOUT_MS = 1000;

export class AlphaTabPlayer {
  private readonly api: alphaTab.AlphaTabApi;
  private renderedTracks = new Set<number>([0]);
  private beatHint: alphaTab.midi.MidiTickLookupFindBeatResult | null = null;
  private timeline: Timeline | null = null;
  /** Range last set through setLoop, to tell our own range events from user drags. */
  private appliedRange: { startTick: number; endTick: number } | null = null;
  private sentRanges = new SentRanges();

  readonly onReady = new Emitter<void>();
  readonly onSoundFontProgress = new Emitter<number>();
  readonly onSoundFontLoaded = new Emitter<void>();
  readonly onLoaded = new Emitter<LoadedScore>();
  readonly onRenderStarted = new Emitter<void>();
  readonly onRendered = new Emitter<void>();
  /** The zoom of the drawing that the bounds are of. The one that was asked for last may still be on its way. */
  drawnScale = 1;
  readonly onState = new Emitter<{ playing: boolean; stopped: boolean }>();
  readonly onPosition = new Emitter<{ ms: number; tick: number; isSeek: boolean }>();
  readonly onFinished = new Emitter<void>();
  /** User drag-selected a range in the score. */
  readonly onRangeSelected = new Emitter<{ startTick: number; endTick: number } | null>();
  readonly onError = new Emitter<Error>();
  /** The sound output couldn't start: alphaTab says "playing", but nothing sounds or moves. */
  readonly onOutputFailed = new Emitter<void>();

  /** Set when the SpessaSynth engine is in use (created asynchronously). */
  private engine: SpessaEngine | null = null;
  private readonly useSpessa: boolean;
  private ampSim: boolean;

  constructor(element: HTMLElement, opts: PlayerOptions) {
    this.useSpessa = opts.engine === 'spessasynth';
    this.ampSim = opts.ampSim ?? true;
    this.theme = opts.theme;
    this.api = new alphaTab.AlphaTabApi(element, {
      core: { fontDirectory: FONT_DIR, smuflFontSources: FONT_SOURCES, useWorkers: true, logLevel: alphaTab.LogLevel.Warning },
      display: {
        layoutMode: layoutOf(opts.view),
        scale: opts.scale,
        staveProfile: alphaTab.StaveProfile.Default,
        resources: { ...resources(opts.theme), ...fonts() },
      },
      // The top bar names the song, the part you play and its tuning. This is only about the drawing: the score keeps both, and so does what is exported or shared.
      notation: {
        elements: new Map([
          [alphaTab.NotationElement.ScoreTitle, false],
          [alphaTab.NotationElement.ScoreArtist, false],
          [alphaTab.NotationElement.GuitarTuning, false],
          [alphaTab.NotationElement.TrackNames, false],
        ]),
      },
      player: {
        playerMode: this.useSpessa ? alphaTab.PlayerMode.EnabledExternalMedia : alphaTab.PlayerMode.EnabledSynthesizer,
        // A SoundFont from the data dir is passed as bytes below instead; SpessaSynth loads its own.
        soundFont: opts.soundFont || this.useSpessa ? null : SOUNDFONT_URL,
        // alphaTab's own cursor stays enabled for click-to-seek and range selection,
        // but is hidden with CSS: Fretline draws a latency-compensated cursor instead.
        enableCursor: true,
        enableAnimatedBeatCursor: false,
        enableElementHighlighting: false,
        enablePlaybackRangeSelection: true,
        scrollMode: alphaTab.ScrollMode.Off,
      },
    });

    const api = this.api;
    sendOnlyDrawn(api.renderer);
    api.playerReady.on(() => {
      this.attachEngine();
      this.applyReverb();
      this.playerReadyFired = true;
      // With SpessaSynth, alphaTab's player is ready at once; sound isn't until the engine is.
      if (!this.useSpessa || this.engineReady) this.onReady.emit();
    });
    api.soundFontLoad.on((e) => this.onSoundFontProgress.emit(e.total ? e.loaded / e.total : 0));
    // Before the first render of a score (and of every edit's reload): put the string colours on the notes.
    api.scoreLoaded.on((score) => {
      if (this.stringColors) this.paintStrings(score);
    });
    let drawing = 1;
    api.renderStarted.on(() => {
      drawing = api.settings.display.scale;
      this.onRenderStarted.emit();
    });
    api.postRenderFinished.on(() => {
      this.drawnScale = drawing;
      this.scheduleFill();
      this.scheduleMidi();
      this.onRendered.emit();
    });
    api.error.on((e) => this.onError.emit(e));
    // alphaTab loads its audio worklet on play and only logs when that fails (offline, for one).
    const log = new alphaTab.ConsoleLogger();
    alphaTab.Logger.log = {
      debug: (c, m, ...d) => log.debug(c, m, ...d),
      info: (c, m, ...d) => log.info(c, m, ...d),
      warning: (c, m, ...d) => log.warning(c, m, ...d),
      error: (c, m, ...d) => {
        log.error(c, m, ...d);
        if (m.startsWith('Audio Worklet operation failed')) this.onOutputFailed.emit();
      },
    };
    api.soundFontLoaded.on(() => {
      if (!this.useSpessa) this.onSoundFontLoaded.emit();
    });
    api.playerStateChanged.on((e) => {
      // The synth can take a count-in that was stopped as one that is over: it goes to the start and says that it plays, without a sound.
      if (this.countInStopped !== null && e.state === alphaTab.synth.PlayerState.Playing) {
        this.pausing = { from: this.countInStopped, to: this.countInStopped };
        return this.api.pause();
      }
      if (e.state === alphaTab.synth.PlayerState.Paused) this.placePaused(e.stopped);
      this.onState.emit({ playing: e.state === alphaTab.synth.PlayerState.Playing, stopped: e.stopped });
    });
    api.playerPositionChanged.on((e) => {
      // After an edit, alphaTab's MIDI reload reports the player back at the start before
      // renderEdit's restore lands; don't let the cursor (or page view) jump there and back.
      if (this.restoreTick !== null) {
        const late = performance.now() - this.restoreAt > RESTORE_TIMEOUT_MS;
        if (!late && Math.abs(e.currentTick - this.restoreTick) > RESTORE_TOLERANCE_TICKS) return;
        this.restoreTick = null;
      }
      // The count-in is over once the song position moves.
      if (this.countInFrom !== null && !e.isSeek && Math.abs(e.currentTick - this.countInFrom) > 1) this.countInFrom = null;
      this.onPosition.emit({ ms: e.currentTime, tick: e.currentTick, isSeek: e.isSeek });
    });
    api.playerFinished.on(() => this.onFinished.emit());
    api.playbackRangeChanged.on((e) => {
      const r = e.playbackRange ? { startTick: e.playbackRange.startTick, endTick: e.playbackRange.endTick } : null;
      // Setting playbackRange ourselves fires this event too; only report user selections,
      // otherwise loop → setLoop → event → loop spins forever.
      if (r && this.sentRanges.takeEcho(r)) return;
      const own = this.appliedRange;
      if (r === null ? own === null : own !== null && own.startTick === r.startTick && own.endTick === r.endTick) return;
      this.onRangeSelected.emit(r);
    });
    // alphaTab's own synth plays this MidiFile as it is, so the palm-mute remap goes in before it loads.
    api.midiLoad.on((file) => {
      if (this.useSpessa || !api.score) return;
      this.writeMidiPans(file, api.score);
      if (!this.mutedSound) return;
      try {
        remapMutedNotes(file, api.score, { tickShift: null, programOf: (t) => t.playbackInfo.program });
      } catch (e) {
        console.warn('palm-mute remap failed', e);
      }
    });
    api.midiLoaded.on((e) => {
      this.loadEngineMidi(e.endTime);
      this.emitLoaded();
    });
    if (this.useSpessa) this.startEngine(opts.soundFont);
    else if (opts.soundFont) api.loadSoundFont(opts.soundFont, false);
  }

  // ── SpessaSynth engine (experimental) ──────────────────────────────────

  private midiEndTime = 0;
  private engineReady = false;
  private playerReadyFired = false;

  /** Mixer state set before the engine exists, replayed onto it. */
  private readonly mixer = {
    mute: new Map<number, boolean>(),
    solo: new Map<number, boolean>(),
    volume: new Map<number, number>(),
    /** Track index → pan −1…1, where the mixer overrides the song's own. */
    pan: new Map<number, number>(),
    reverb: new Map<number, number>(),
  };
  /** Track index → MIDI pan (CC10) the loaded alphaSynth MIDI was written with (only overridden tracks). */
  private midiPans = new Map<number, number>();

  private startEngine(soundFont: Uint8Array | undefined): void {
    void (async () => {
      const { SpessaEngine } = await import('./spessaEngine.ts');
      const engine = new SpessaEngine();
      for (const [i, on] of this.mixer.mute) engine.setMute(i, on);
      for (const [i, on] of this.mixer.solo) engine.setSolo(i, on);
      for (const [i, v] of this.mixer.volume) engine.setVolume(i, v);
      for (const [i, v] of this.mixer.pan) engine.setPan(i, v);
      for (const [i, v] of this.mixer.reverb) engine.setReverbSend(i, v);
      engine.setMetronome(this.metronomeState.on, this.metronomeState.volume);
      this.engine = engine;
      this.loadEngineMidi(this.midiEndTime);
      const bytes = soundFont ?? new Uint8Array(await (await fetch(SOUNDFONT_URL)).arrayBuffer());
      await engine.init(bytes.slice().buffer);
      this.engineReady = true;
      this.attachEngine();
      this.applyReverb();
      this.onSoundFontLoaded.emit();
      if (this.playerReadyFired) this.onReady.emit();
    })().catch((e: unknown) => this.onError.emit(e instanceof Error ? e : new Error(String(e))));
  }

  /** Hand alphaTab's external-media output to the engine, once both exist. */
  private attachEngine(): void {
    const engine = this.engine;
    const output = this.api.player?.output as alphaTab.synth.IExternalMediaSynthOutput | undefined;
    if (!engine || !output || !('handler' in output) || output.handler === engine) return;
    engine.masterVolume = this.api.masterVolume;
    engine.playbackRate = this.api.playbackSpeed;
    output.handler = engine;
    engine.onPosition = (ms) => output.updatePosition(ms);
  }

  /** Send the score's MIDI to the engine as a Standard MIDI File. */
  private loadEngineMidi(endTime: number): void {
    this.midiEndTime = endTime;
    const engine = this.engine;
    const score = this.score;
    if (!engine || !score) return;
    const tracks: EngineTrack[] = [];
    const restore: [alphaTab.model.Track, number][] = [];
    const balances: [alphaTab.model.Track, number][] = [];
    for (const t of score.tracks) {
      // The engine pans each track itself (live), so the MIDI keeps every track centred.
      balances.push([t, t.playbackInfo.balance]);
      engine.setPan(t.index, this.mixer.pan.get(t.index) ?? songPanOf(t));
      t.playbackInfo.balance = 8;
      const amp = this.ampSim && !t.isPercussion ? (AMP_FOR_PROGRAM[t.playbackInfo.program] ?? null) : null;
      if (amp) {
        restore.push([t, t.playbackInfo.program]);
        t.playbackInfo.program = GM_CLEAN_GUITAR;
      }
      tracks.push({ channels: [...new Set([t.playbackInfo.primaryChannel, t.playbackInfo.secondaryChannel])], amp });
    }
    // alphaTab only plays its metronome through its own synth, so the clicks are written into the MIDI
    // on a channel no track uses; the engine turns that channel's gain up or down.
    const used = new Set(tracks.flatMap((t) => t.channels));
    let metronomeChannel: number | null = null;
    for (let ch = 0; ch < 16 && metronomeChannel === null; ch++) if (ch !== 9 && !used.has(ch)) metronomeChannel = ch;
    let smf: Uint8Array;
    try {
      const midi = new alphaTab.midi.MidiFile();
      midi.format = alphaTab.midi.MidiFileFormat.SingleTrackMultiChannel;
      // SMF1 mode: alphaTab's own player uses MIDI 2.0 per-note bends, which a .mid can't hold.
      const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true);
      const generator = new alphaTab.midi.MidiFileGenerator(score, this.api.settings, handler);
      generator.applyTranspositionPitches = false;
      generator.generate();
      if (this.mutedSound) remapMutedNotes(midi, score, { tickShift: handler.tickShift, programOf: (t) => t.playbackInfo.program });
      if (metronomeChannel !== null) this.addMetronome(midi, metronomeChannel, handler.tickShift);
      smf = midi.toBinary();
    } finally {
      for (const [t, program] of restore) t.playbackInfo.program = program;
      for (const [t, balance] of balances) t.playbackInfo.balance = balance;
    }
    engine.load(smf.slice().buffer, tracks, endTime, metronomeChannel);
  }

  /** One click per beat of every played bar (repeats included), as in alphaSynth's metronome. */
  private addMetronome(midi: alphaTab.midi.MidiFile, channel: number, tickShift: number): void {
    const cache = this.api.tickCache;
    if (!cache) return;
    const m = alphaTab.midi;
    midi.addEvent(new m.ProgramChangeEvent(0, 0, channel, METRONOME.program));
    for (const mb of cache.masterBars) {
      const beat = (midi.division * 4) / mb.masterBar.timeSignatureDenominator;
      for (let b = 0; b < mb.masterBar.timeSignatureNumerator; b++) {
        const tick = mb.start + b * beat;
        if (tick >= mb.end) break;
        const key = b === 0 ? METRONOME.accent : METRONOME.beat;
        const velocity = b === 0 ? METRONOME.accentVelocity : METRONOME.beatVelocity;
        midi.addEvent(new m.NoteOnEvent(0, tick + tickShift, channel, key, velocity));
        midi.addEvent(new m.NoteOffEvent(0, Math.round(tick + tickShift + beat / 4), channel, key, 0));
      }
    }
  }

  /** The bar at a tick: one count-in bar's beats and their length in seconds at the current speed. */
  private countInAt(tick: number): { beats: number; beatSeconds: number } | null {
    const cache = this.tickCache;
    const mb = cache?.masterBars.find((b) => tick >= b.start && tick < b.end) ?? cache?.masterBars[0];
    if (!mb) return null;
    const quarterSeconds = 60 / Math.max(1, mb.tempo);
    const beatSeconds = (quarterSeconds * 4) / mb.masterBar.timeSignatureDenominator / Math.max(0.01, this.api.playbackSpeed);
    return { beats: mb.masterBar.timeSignatureNumerator, beatSeconds };
  }

  private async swapEngineSoundFont(data: Uint8Array | null): Promise<void> {
    const engine = this.engine;
    if (!engine) return;
    try {
      this.api.pause();
      const tick = this.api.tickPosition;
      const bytes = data ?? new Uint8Array(await (await fetch(SOUNDFONT_URL)).arrayBuffer());
      await engine.setSoundFont(bytes.slice().buffer);
      this.loadEngineMidi(this.midiEndTime);
      this.api.tickPosition = tick;
      this.onSoundFontLoaded.emit();
    } catch (e) {
      this.onError.emit(e instanceof Error ? e : new Error(String(e)));
    }
  }

  private stringColors = false;
  private theme: Theme = 'dark';

  /** Colour the fret numbers in the tab by string (docs/07 rule 8). Applies to the open song and later ones. */
  setStringColors(on: boolean): void {
    if (this.stringColors === on) return;
    this.stringColors = on;
    const score = this.score;
    if (!score) return;
    this.paintStrings(score);
    this.rerender();
  }

  private paintStrings(score: alphaTab.model.Score): void {
    const sub = alphaTab.model.NoteSubElement.GuitarTabFretNumber;
    for (const track of score.tracks) {
      for (const staff of track.staves) {
        const strings = staff.tuning.length;
        if (!strings) continue;
        for (const bar of staff.bars)
          for (const voice of bar.voices)
            for (const beat of voice.beats)
              for (const note of beat.notes) {
                if (note.string < 1) continue;
                if (this.stringColors) {
                  note.style ??= new alphaTab.model.NoteStyle();
                  note.style.colors.set(sub, alphaTab.model.Color.fromJson(tabStringColor(strings - note.string + 1, this.theme)));
                } else note.style?.colors.delete(sub);
              }
      }
    }
  }

  private mutedSound = false;
  /**
   * Palm-muted and dead notes use the muted-guitar sound. The built-in synth picks it up when the next
   * song loads; the SpessaSynth engine reloads now (call while paused).
   */
  setMutedSound(on: boolean): void {
    if (this.mutedSound === on) return;
    this.mutedSound = on;
    if (!this.engine) return;
    this.api.pause();
    const tick = this.api.tickPosition;
    this.loadEngineMidi(this.midiEndTime);
    this.api.tickPosition = tick;
  }

  /** SpessaSynth engine: amp sim on distortion/overdrive tracks on or off. Call while paused. */
  setAmpSim(on: boolean): void {
    if (this.ampSim === on) return;
    this.ampSim = on;
    if (!this.engine) return;
    this.api.pause();
    const tick = this.api.tickPosition;
    this.loadEngineMidi(this.midiEndTime);
    this.api.tickPosition = tick;
  }

  get engineName(): AudioEngine {
    return this.useSpessa ? 'spessasynth' : 'alphasynth';
  }

  /** Swap the SoundFont (bytes, or the built-in bank for null). Call while paused. */
  loadSoundFont(data: Uint8Array | null): void {
    if (this.useSpessa) {
      void this.swapEngineSoundFont(data);
      return;
    }
    // Not `append`, so it replaces the old bank. `resetSoundFonts` first would report "loaded" for the
    // emptied one, and the app would offer to play before the new sounds are in.
    this.api.loadSoundFont(data ?? SOUNDFONT_URL, false);
  }

  // ── Loading ────────────────────────────────────────────────────────────

  loadTex(tex: string, tracks: number[]): void {
    this.reset(tracks);
    const before = this.api.score;
    this.api.tex(tex, tracks);
    this.builder.seed(tex, this.api.score === before ? null : this.api.score, this.api.settings);
  }

  /** Guitar Pro, MusicXML, or other binary formats alphaTab can import. */
  loadBytes(bytes: Uint8Array, tracks: number[]): boolean {
    this.reset(tracks);
    this.builder.seed('', null, this.api.settings);
    return this.api.load(bytes, tracks);
  }

  private reset(tracks: number[]): void {
    this.nameTracks(tracks.length);
    // Another song: it gets its own MIDI.
    this.midiPending = null;
    clearTimeout(this.midiTimer);
    this.midiTimer = undefined;
    this.renderedTracks = new Set(tracks);
    this.beatHint = null;
    this.timeline = null;
  }

  private emitLoaded(): void {
    const score = this.score;
    const cache = this.api.tickCache;
    if (!score || !cache) return;
    this.timeline = buildTimeline(playedBars(cache));
    this.onLoaded.emit({
      title: score.title,
      artist: score.artist,
      tracks: score.tracks.map((t) => ({
        index: t.index,
        name: t.name,
        isPercussion: t.isPercussion,
        program: t.playbackInfo.program,
      })),
      timeline: this.timeline,
    });
  }

  /** Fretted notes of a track in played order, for the fretboard and highway views; null for drums and keys. */
  noteTrack(trackIndex: number): NoteTrack | null {
    const score = this.score;
    const tl = this.timeline;
    const track = score?.tracks[trackIndex];
    const staff = track?.staves[0];
    if (!score || !tl || !track || !staff || track.isPercussion || !staff.tuning.length) return null;
    const played: RawPlayedBar[] = tl.bars.map((pb) => {
      const bar = staff.bars[pb.masterBarIndex];
      const beats: RawBeat[] = [];
      for (const voice of bar?.voices ?? []) {
        for (const b of voice.beats) {
          if (b.isRest || !b.notes.length) continue;
          beats.push({
            tick: b.playbackStart,
            durTicks: b.playbackDuration,
            notes: b.notes
              .filter((n) => n.string > 0 && n.fret >= 0)
              .map((n) => ({ string: n.string, fret: n.fret, dead: n.isDead, tie: n.isTieDestination })),
          });
        }
      }
      return { startTick: pb.startTick, beats };
    });
    return buildNoteTrack(trackIndex, staff.tuning.length, played, tl);
  }

  /** Every note a track strikes, in played order, as marks for its lane in Tracks. */
  noteMarks(trackIndex: number): NoteMark[] {
    const tl = this.timeline;
    const track = this.score?.tracks[trackIndex];
    if (!tl || !track) return [];
    const drums: NoteMark[] = [];
    const notes: { ms: number; pitch: number }[] = [];
    for (const pb of tl.bars)
      for (const staff of track.staves)
        for (const voice of staff.bars[pb.masterBarIndex]?.voices ?? [])
          for (const b of voice.beats) {
            if (b.isRest || !b.notes.length) continue;
            const ms = tickToMs(tl, pb.startTick + b.playbackStart);
            for (const n of b.notes) {
              if (n.isTieDestination) continue;
              if (!n.isPercussion) notes.push({ ms, pitch: n.realValue });
              else
                drums.push({
                  ms,
                  at: drumRow(track.percussionArticulations[n.percussionArticulation]?.outputMidiNumber ?? n.percussionArticulation),
                });
            }
          }
    return [...byPitch(notes), ...drums].sort((a, b) => a.ms - b.ms);
  }

  // ── Transport ──────────────────────────────────────────────────────────

  /** Tick where the current count-in started, while one is running. */
  private countInFrom: number | null = null;
  /** The last thing that happened is that a count-in was stopped: where the song stands since. */
  private countInStopped: number | null = null;
  /** Song position being put back after an edit's MIDI reload; position events elsewhere are dropped until it lands. */
  private restoreTick: number | null = null;
  private restoreAt = 0;

  play(): void {
    this.flushMidi();
    this.countInStopped = null;
    // A one-time beat (auditionBeat) may still be sounding: AlphaSynth refuses play() until it ends.
    // Pausing first lets play() drop it and go back to the song (a no-op when it already ended).
    if (this.auditioned) {
      this.auditioned = false;
      this.api.pause();
    }
    this.applyReverb();
    if (this.engine) {
      // alphaTab can't count in for external media; the engine plays the bar and starts late.
      const tick = this.api.tickPosition;
      const countIn = this.countInOn ? this.countInAt(tick) : null;
      this.countInMs = countIn ? countIn.beats * countIn.beatSeconds * 1000 : 0;
      this.engine.prepareCountIn(countIn);
      this.countInFrom = countIn ? tick : null;
    } else {
      this.countInFrom = this.api.countInVolume > 0 ? this.api.tickPosition : null;
      const countIn = this.countInFrom === null ? null : this.countInAt(this.countInFrom);
      this.countInMs = countIn ? countIn.beats * countIn.beatSeconds * 1000 : 0;
    }
    this.api.play();
  }
  pause(): void {
    // alphaTab 1.9: pausing during a count-in leaves the player unable to start
    // again until stop(). Stop instead and put the position back.
    if (this.countInFrom !== null) {
      const tick = this.countInFrom;
      this.countInFrom = null;
      this.countInStopped = tick;
      this.api.stop();
      this.api.tickPosition = tick;
      return;
    }
    if (this.api.playerState === alphaTab.synth.PlayerState.Playing) this.pausing = { from: this.api.tickPosition, to: null };
    this.api.pause();
  }
  /** pause() was called and the synth hasn't answered yet: where it was, and a seek made since. */
  private pausing: { from: number; to: number | null } | null = null;
  /**
   * When the synth has paused, alphaTab goes back to the start of the beat it was on, but by its first
   * time through the repeats, and over any seek made right after pause() (Stop's return to the start).
   */
  private placePaused(stopped: boolean): void {
    const p = this.pausing;
    this.pausing = null;
    if (!p || stopped) return;
    const now = this.api.tickPosition;
    const to = p.to ?? (this.timeline ? tickInPass(this.timeline, now, p.from) : now);
    if (to !== now) this.api.tickPosition = to;
  }
  stop(): void {
    this.flushMidi();
    this.countInStopped = this.countInFrom === null ? null : (this.appliedRange?.startTick ?? 0);
    this.countInFrom = null;
    this.api.stop();
  }
  get isReady(): boolean {
    if (this.useSpessa && !this.engineReady) return false;
    return this.api.isReadyForPlayback;
  }
  seekTick(tick: number): void {
    this.flushMidi();
    this.restoreTick = null;
    const to = Math.max(0, Math.round(tick));
    if (this.pausing) this.pausing.to = to;
    if (this.countInStopped !== null) this.countInStopped = to;
    this.api.tickPosition = to;
  }
  /** How long the count-in is that play() began with, 0 without one. */
  countInMs = 0;
  /** A count-in is playing: the song position hasn't moved yet. */
  get countingIn(): boolean {
    return this.countInFrom !== null;
  }
  get tickPosition(): number {
    return this.position;
  }

  /**
   * The song position. Right after a MIDI reload the synth worker still reports the reload's reset to
   * tick 0 until the restore lands (and alphaTab's own tickPosition follows it): the restore target is
   * the position then, so an edit in that moment keeps the right place.
   */
  private get position(): number {
    if (this.restoreTick !== null && performance.now() - this.restoreAt <= RESTORE_TIMEOUT_MS) return this.restoreTick;
    return this.api.tickPosition;
  }
  set speed(value: number) {
    this.api.playbackSpeed = value;
  }
  setLoop(range: { startTick: number; endTick: number } | null, enabled: boolean): void {
    this.appliedRange = range ? { ...range } : null;
    if (range) {
      const r = new alphaTab.synth.PlaybackRange();
      r.startTick = range.startTick;
      r.endTick = range.endTick;
      this.sentRanges.add(range);
      this.api.playbackRange = r;
    } else {
      this.api.playbackRange = null;
    }
    this.api.isLooping = enabled;
  }
  private countInOn = false;
  private metronomeState = { on: false, volume: 1 };
  set countIn(on: boolean) {
    this.countInOn = on;
    // With the SpessaSynth engine, count-in and metronome are played by the engine (alphaTab only plays them through its own synth).
    this.api.countInVolume = on && !this.useSpessa ? 1 : 0;
  }
  setMetronome(on: boolean, volume: number): void {
    this.metronomeState = { on, volume };
    this.engine?.setMetronome(on, volume);
    this.api.metronomeVolume = on && !this.useSpessa ? volume : 0;
  }
  /**
   * Output latency the audio context reports (outputLatency + baseLatency), in ms.
   * Reaches into alphaTab's Web Audio output, which isn't public API: 0 if unavailable.
   */
  get audioContext(): AudioContext | null {
    if (this.useSpessa) return this.engine?.context ?? null;
    return (this.api.player as unknown as { output?: { context?: AudioContext | null } } | null)?.output?.context ?? null;
  }

  private reverbAmount = 0;
  /** Whole-mix reverb, 0 (off) to 1. See reverb.ts for how it is inserted. */
  set reverb(amount: number) {
    this.reverbAmount = amount;
    this.applyReverb();
  }
  private compressorOn = false;
  /** Master-bus compressor, rides on the same bus as the reverb. */
  set compressor(on: boolean) {
    this.compressorOn = on;
    this.applyReverb();
  }
  private applyReverb(): void {
    const ctx = this.audioContext;
    // Nothing to do until the context exists, and no bus needed while reverb and compressor were never on.
    if (!ctx || (this.reverbAmount === 0 && !this.compressorOn && !this.reverbInstalled)) return;
    try {
      const bus = reverbFor(ctx);
      bus.amount = this.reverbAmount;
      bus.compressor = this.compressorOn;
      this.reverbInstalled = true;
    } catch (e) {
      console.warn('reverb unavailable', e);
    }
  }
  private reverbInstalled = false;

  get outputLatencyMs(): number {
    const ctx = this.audioContext;
    if (!ctx) return 0;
    const total = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    return Number.isFinite(total) ? Math.round(total * 1000) : 0;
  }
  set masterVolume(v: number) {
    this.api.masterVolume = v;
  }

  // ── Mixer ──────────────────────────────────────────────────────────────

  private track(i: number): alphaTab.model.Track[] {
    const t = this.score?.tracks[i];
    return t ? [t] : [];
  }
  setMute(i: number, on: boolean): void {
    this.mixer.mute.set(i, on);
    this.engine?.setMute(i, on);
    this.api.changeTrackMute(this.track(i), on);
  }
  setSolo(i: number, on: boolean): void {
    this.mixer.solo.set(i, on);
    this.engine?.setSolo(i, on);
    this.api.changeTrackSolo(this.track(i), on);
  }
  setVolume(i: number, v: number): void {
    this.mixer.volume.set(i, v);
    this.engine?.setVolume(i, v);
    this.api.changeTrackVolume(this.track(i), v);
  }

  /** The pan a track has in the song file (alphaTab balance), −1 … 1. */
  songPan(i: number): number {
    const t = this.score?.tracks[i];
    return t ? songPanOf(t) : 0;
  }

  /**
   * Pan a track, −1 (left) … 1 (right). The SpessaSynth engine pans live. alphaSynth only pans
   * through the MIDI it plays, so this returns true when the MIDI must be regenerated
   * ({@link reloadMidi}) for it to be heard.
   */
  setPan(i: number, pan: number): boolean {
    pan = Math.min(1, Math.max(-1, pan));
    this.mixer.pan.set(i, pan);
    this.engine?.setPan(i, pan);
    if (this.useSpessa) return false;
    return (this.midiPans.get(i) ?? panCc(this.songPan(i))) !== panCc(pan);
  }

  /** Reverb send of a track, 0 (dry) … 1. Only the SpessaSynth engine plays it per track ({@link perTrackReverb}). */
  setReverbSend(i: number, amount: number): void {
    this.mixer.reverb.set(i, amount);
    this.engine?.setReverbSend(i, amount);
  }

  /** Synth tracks get their own pan in Web Audio and their own reverb send (SpessaSynth engine only). */
  get perTrackReverb(): boolean {
    return this.useSpessa;
  }

  /** Forget the mixer's pans and sends (a different song is about to load). */
  clearMix(): void {
    this.mixer.pan.clear();
    this.mixer.reverb.clear();
  }

  /**
   * Regenerate the MIDI (after pan changes on alphaSynth). AlphaSynth.loadMidiFile stops and
   * rewinds, so, as in {@link renderEdit}, the position is put back and playback goes on if it was
   * playing. Mute/solo/volume live in the synth and survive it.
   */
  reloadMidi(): void {
    if (!this.score) return;
    this.flushMidi();
    const tick = this.position;
    const wasPlaying = this.api.playerState === alphaTab.synth.PlayerState.Playing && this.countInFrom === null;
    this.countInFrom = null;
    this.restoreTick = tick > 0 ? tick : null;
    this.restoreAt = performance.now();
    this.api.loadMidiForScore();
    this.api.tickPosition = tick;
    if (wasPlaying) this.api.play();
  }

  /** alphaSynth: write the mixer's pans into the MIDI it is about to play (CC10 of each track's channels). */
  private writeMidiPans(file: alphaTab.midi.MidiFile, score: alphaTab.model.Score): void {
    this.midiPans = new Map();
    const channels = new Map<number, number>();
    for (const [i, pan] of this.mixer.pan) {
      const t = score.tracks[i];
      if (!t) continue;
      const cc = panCc(pan);
      this.midiPans.set(i, cc);
      channels.set(t.playbackInfo.primaryChannel, cc);
      channels.set(t.playbackInfo.secondaryChannel, cc);
    }
    if (!channels.size) return;
    for (const e of file.events) {
      if (!(e instanceof alphaTab.midi.ControlChangeEvent) || e.controller !== alphaTab.midi.ControllerType.PanCoarse) continue;
      const cc = channels.get(e.channel);
      if (cc !== undefined) e.value = cc;
    }
  }

  /**
   * Change tracks' GM programs (track index → program). alphaTab bakes programs into the MIDI it
   * generates, so this regenerates it; that stops playback and rewinds, so the
   * position is put back. Call while paused. Mute/solo/volume live in the synth
   * and survive the reload.
   */
  setPrograms(programs: Record<number, number>): void {
    const score = this.score;
    if (!score) return;
    let changed = false;
    for (const [k, program] of Object.entries(programs)) {
      const t = score.tracks[Number(k)];
      if (!t || t.isPercussion || t.playbackInfo.program === program) continue;
      t.playbackInfo.program = program;
      changed = true;
    }
    // Regenerating the MIDI stops and rewinds: keep the position, and keep playing if it was.
    if (changed) this.reloadMidi();
  }

  /** One part needs no name on its staff: the top bar has it. Several do, to tell the staves apart. */
  private nameTracks(count: number): void {
    const { elements } = this.api.settings.notation;
    if (elements.get(alphaTab.NotationElement.TrackNames) === count > 1) return;
    elements.set(alphaTab.NotationElement.TrackNames, count > 1);
    this.api.updateSettings();
  }

  /** The fret a track's capo is on, 0 without one. */
  trackCapo(trackIndex: number): number {
    return this.score?.tracks[trackIndex]?.staves[0]?.capo ?? 0;
  }

  /** Which tracks are drawn. Playback always includes every track. */
  showTracks(indices: number[]): void {
    const score = this.score;
    if (!score) return;
    const tracks = indices.map((i) => score.tracks[i]).filter((t): t is alphaTab.model.Track => !!t);
    if (!tracks.length) return;
    this.renderedTracks = new Set(tracks.map((t) => t.index));
    this.beatHint = null;
    this.nameTracks(tracks.length);
    this.api.renderTracks(tracks);
  }

  // ── Display ────────────────────────────────────────────────────────────

  /** Layout settings for the next load, without re-rendering the current score. */
  configure(view: ViewMode, scale: number): void {
    const d = this.api.settings.display;
    if (d.layoutMode === layoutOf(view) && d.scale === scale) return;
    d.layoutMode = layoutOf(view);
    d.scale = scale;
    this.api.updateSettings();
  }

  setView(view: ViewMode, scale: number): void {
    this.api.settings.display.layoutMode = layoutOf(view);
    this.api.settings.display.scale = scale;
    this.rerender();
  }
  setScale(scale: number): void {
    this.api.settings.display.scale = scale;
    this.rerender();
  }
  setTheme(theme: Theme): void {
    this.theme = theme;
    if (this.stringColors && this.score) this.paintStrings(this.score);
    const res = this.api.settings.display.resources;
    for (const [k, v] of Object.entries(resources(theme))) {
      (res as unknown as Record<string, alphaTab.model.Color>)[k] = alphaTab.model.Color.fromJson(v)!;
    }
    this.rerender();
  }
  private rerender(): void {
    this.api.updateSettings();
    if (this.score) this.api.render();
    this.beatHint = null;
  }

  /**
   * Visual bounds of a written bar, its row and its staves (from the first one's top line to the last one's bottom line),
   * and of the wash that lies over the bar while it is played or looped.
   */
  barBounds(masterBarIndex: number): { bar: Rect; system: Rect; staves: Rect; wash: Rect } | null {
    const mb = this.api.boundsLookup?.findMasterBarByIndex(masterBarIndex);
    if (!mb) return null;
    const sys = mb.staffSystemBounds?.visualBounds ?? mb.visualBounds;
    const b = mb.visualBounds;
    const staves = mb.lineAlignedBounds;
    return {
      staves: { x: staves.x, y: staves.y, w: staves.w, h: staves.h },
      bar: { x: b.x, y: b.y, w: b.w, h: b.h },
      system: { x: sys.x, y: sys.y, w: sys.w, h: sys.h },
      wash: this.washOf(mb),
    };
  }

  /** Written bar under a point of the score (host coordinates), or null. */
  barAt(x: number, y: number): number | null {
    const n = this.score?.masterBars.length ?? 0;
    for (let i = 0; i < n; i++) {
      const b = this.barBounds(i)?.bar;
      if (b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return i;
    }
    return null;
  }

  private washOf(mb: alphaTab.rendering.MasterBarBounds): Rect {
    const scale = this.api.settings.display.scale;
    const sys = mb.staffSystemBounds?.visualBounds ?? mb.visualBounds;
    // From the first staff's top line to the last one's bottom line.
    const staff = mb.lineAlignedBounds;
    const top = Math.min(sys.y + WASH.inTop * scale, staff.y - WASH.above * scale);
    const bottom = Math.max(sys.y + sys.h - WASH.inBottom * scale, staff.y + staff.h + WASH.below * scale);
    return { x: mb.visualBounds.x, y: top, w: mb.visualBounds.w, h: bottom - top };
  }

  /** Beat cursor position at a (played) tick, interpolated towards the next beat. */
  cursorAt(tick: number): CursorPos | null {
    // Every frame: never forces a deferred MIDI. Until it's made, the cache from before the edit
    // still places the cursor on the score as drawn before the edit.
    const cache = this.midiPending ? this.midiPending.cache : this.api.tickCache;
    const bounds = this.api.boundsLookup;
    if (!cache || !bounds) return null;
    const found = cache.findBeat(this.renderedTracks, tick, this.beatHint);
    if (!found) return null;
    this.beatHint = found;
    const bb = bounds.findBeat(found.beat);
    if (!bb) return null;
    const mbb = bb.barBounds.masterBarBounds;
    const startX = bb.onNotesX;
    // found.start/end are absolute ticks; found.beatLookup.start/end are relative to the bar.
    const frac = interpolationFraction(tick, found.start, found.end);

    let endX = mbb.realBounds.x + mbb.realBounds.w;
    const next = found.nextBeat ? bounds.findBeat(found.nextBeat.beat) : null;
    if (next && next.barBounds.masterBarBounds.staffSystemBounds === mbb.staffSystemBounds && next.onNotesX > startX) {
      endX = next.onNotesX;
    }
    return {
      x: startX + (endX - startX) * frac,
      beat: bb,
      masterBarIndex: found.masterBar.masterBar.index,
    };
  }

  /**
   * The box around the notes of a beat: over all the staves shown, with room for stems and beams, and over notes on
   * ledger lines. It has the same height for every beat of a row, also for a rest or a note without a stem, and stays
   * inside the bar's wash. Not over the notes beside it, however close they are.
   */
  beatBox(beat: alphaTab.rendering.BeatBounds): Rect {
    const scale = this.api.settings.display.scale;
    const mb = beat.barBounds.masterBarBounds;
    const staffs = mb.lineAlignedBounds;
    const wash = this.washOf(mb);
    const x = beat.onNotesX;
    let top = Math.max(staffs.y - BEAT_BOX.above * scale, wash.y + 3 * scale);
    let bottom = Math.min(staffs.y + staffs.h + BEAT_BOX.below * scale, wash.y + wash.h - 2 * scale);
    let room = Infinity;
    for (const staff of mb.bars) {
      const { y, h } = staff.realBounds;
      const { isPercussion, showTablature } = staff.bar.staff;
      for (const b of staff.beats) {
        const away = Math.abs(b.onNotesX - x);
        if (away > 1) room = Math.min(room, away);
        else if (!showTablature && !isPercussion)
          for (const n of b.beat.notes) {
            const at = y + (staffLineOf(n) * h) / 8;
            top = Math.min(top, at - h / 8 - 3 * scale);
            bottom = Math.max(bottom, at + h / 8 + 3 * scale);
          }
      }
    }
    const half = Math.max(BEAT_BOX.least, Math.min(BEAT_BOX.width / 2, room / scale - BEAT_BOX.least)) * scale;
    return { x: x - half, y: top, w: half * 2, h: bottom - top };
  }

  /** The written bars a part starts on, with the text the score draws there. */
  sectionStarts(): { bar: number; text: string }[] {
    return (this.api.score?.masterBars ?? []).flatMap(({ index, section }) =>
      section?.text || section?.marker
        ? [{ bar: index, text: (section.marker ? `[${section.marker}] ${section.text}` : section.text).trim() }]
        : [],
    );
  }

  // ── Audio export (docs/16#export) ──────────────────────────────────────

  /**
   * Render the loaded song offline with alphaSynth, at normal speed from the song start:
   * stereo samples at `sampleRate`. `trackVolumes` maps track index → volume; tracks left out
   * are silent. Uses `soundFont` (the built-in bank when null), whatever engine plays.
   */
  async renderAudio(
    trackVolumes: Map<number, number>,
    soundFont: Uint8Array | null,
    sampleRate: number,
    onProgress?: (fraction: number) => void,
  ): Promise<[Float32Array, Float32Array]> {
    const score = this.score;
    if (!score) throw new Error('no song loaded');
    this.flushMidi();
    const opts = new alphaTab.synth.AudioExportOptions();
    opts.sampleRate = sampleRate;
    opts.masterVolume = 1;
    opts.metronomeVolume = 0;
    opts.useSyncPoints = false;
    opts.soundFonts = [soundFont ?? new Uint8Array(await (await fetch(SOUNDFONT_URL)).arrayBuffer())];
    for (const t of score.tracks) opts.trackVolume.set(t.index, trackVolumes.get(t.index) ?? 0);
    // The export makes its own MIDI from the score: put the mixer's pans in for it (alphaTab balance is 0–16).
    const balances: [alphaTab.model.Track, number][] = [];
    for (const [i, pan] of this.mixer.pan) {
      const t = score.tracks[i];
      if (!t) continue;
      balances.push([t, t.playbackInfo.balance]);
      t.playbackInfo.balance = panCc(pan) / 8;
    }
    let exporter: Awaited<ReturnType<alphaTab.AlphaTabApi['exportAudio']>>;
    try {
      exporter = await this.api.exportAudio(opts);
    } finally {
      for (const [t, b] of balances) t.playbackInfo.balance = b;
    }
    const chunks: Float32Array[] = [];
    let frames = 0;
    try {
      for (;;) {
        const chunk = await exporter.render(2000);
        if (!chunk) break;
        chunks.push(chunk.samples);
        frames += chunk.samples.length / 2;
        if (chunk.endTime > 0) onProgress?.(Math.min(1, chunk.currentTime / chunk.endTime));
      }
    } finally {
      exporter.destroy();
    }
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    let k = 0;
    for (const c of chunks) {
      for (let i = 0; i + 1 < c.length; i += 2, k++) {
        left[k] = c[i]!;
        right[k] = c[i + 1]!;
      }
    }
    return [left, right];
  }

  // ── Editing (ADR-0009) ─────────────────────────────────────────────────

  /**
   * Re-render after an edit: build the score ourselves ({@link ScoreBuilder} parses only the tracks that
   * changed) and hand alphaTab the new score with RenderHints, so only bars from `firstChangedBar` on are
   * laid out again and the viewport isn't cleared. alphaTab regenerates the MIDI itself for a new score object. While stopped, the MIDI
   * waits until `midiAfterMs` after the score is drawn, unless something needs it sooner.
   */
  renderEdit(tex: string, tracks: number[], firstChangedBar: number, midiAfterMs = 0): void {
    this.midiAfterMs = midiAfterMs;
    this.renderedTracks = new Set(tracks);
    this.beatHint = null;
    const wasPlaying = this.api.playerState === alphaTab.synth.PlayerState.Playing && this.countInFrom === null;
    const hints = { firstChangedMasterBar: Math.max(0, firstChangedBar), reuseViewport: true };
    const later = !wasPlaying && !this.engine;
    const score = this.builder.build(tex, this.api.settings, later ? tracks : undefined);
    if (later) {
      this.barsChanged = !this.builder.sameBars || (this.midiPending !== null && this.barsChanged);
      // Stopped: regenerating the whole song's MIDI (about half of an edit's cost on a long song) waits
      // until the edit is on screen. alphaTab would do it synchronously in renderScore, where it also
      // holds up the render worker's results. Typing fast regenerates once, for the last edit.
      if (!this.midiPending) {
        this.midiPending = { tick: this.position, cache: this.api.tickCache };
      }
      // A new score can report the player back at the start before its MIDI exists: hold the position.
      const tick = this.midiPending.tick;
      this.restoreTick = tick > 0 ? tick : null;
      this.restoreAt = performance.now();
      clearTimeout(this.midiTimer);
      this.midiTimer = undefined;
      const api = this.api as { loadMidiForScore(): void };
      api.loadMidiForScore = () => {};
      try {
        this.api.renderScore(score, tracks, hints);
      } finally {
        delete (api as Partial<typeof api>).loadMidiForScore;
      }
      return;
    }
    this.flushMidi();
    // A new score object makes alphaTab regenerate the MIDI, and AlphaSynth.loadMidiFile stops the
    // player and seeks it to tick 0. Keep the song position, and keep playing if it was.
    const tick = this.position;
    this.countInFrom = null;
    this.restoreTick = tick > 0 ? tick : null;
    this.restoreAt = performance.now();
    this.api.renderScore(score, tracks, hints);
    if (this.restoreTick === null && !wasPlaying) return;
    // The MIDI was regenerated synchronously above; an edit may have made the song shorter.
    const end = this.api.tickCache?.masterBars.at(-1)?.end ?? tick;
    const target = Math.min(tick, Math.max(0, end - 1));
    if (this.restoreTick !== null) this.restoreTick = target;
    this.api.tickPosition = target;
    if (wasPlaying) {
      this.engine?.prepareCountIn(null);
      this.api.play();
    }
  }

  /** An edit whose MIDI isn't generated yet: where the player was, and the tick cache from before it. */
  private midiPending: { tick: number; cache: alphaTab.midi.MidiTickLookup | null } | null = null;
  private midiTimer: ReturnType<typeof setTimeout> | undefined;
  private midiAfterMs = 0;
  /** The bars themselves changed since the MIDI was made: the timeline and the bar list are out of date until it is. */
  private barsChanged = false;
  /** How long making the MIDI took the last time. */
  private midiCostMs = 0;
  private readonly builder = new ScoreBuilder();
  private fillTimer: ReturnType<typeof setTimeout> | undefined;

  /** The open song's score, every track complete. Right after an edit alphaTab's own may lack tracks that aren't shown. */
  private get score(): alphaTab.model.Score | null {
    if (this.builder.missing) {
      this.builder.fill();
      if (this.stringColors && this.api.score) this.paintStrings(this.api.score);
    }
    return this.api.score;
  }

  /** Once an edit is drawn: complete the tracks that aren't shown, one at a time to stay out of the typing's way. */
  private scheduleFill(): void {
    clearTimeout(this.fillTimer);
    if (!this.builder.missing) return;
    const step = () => {
      if (this.fillOne()) this.fillTimer = setTimeout(step);
    };
    this.fillTimer = setTimeout(step, FILL_AFTER_MS);
  }

  /** Complete one track that isn't shown; false when none was missing. */
  private fillOne(): boolean {
    if (!this.builder.missing) return false;
    if (this.builder.missing > 1) this.builder.fill(1);
    else void this.score;
    return true;
  }

  /** When the last auditioned beat stops sounding (performance.now()): loading MIDI would cut it off. */
  private auditionEndsAt = 0;

  /** After an edit has rendered: generate its MIDI once nothing else is waiting, or the audition has played. */
  private scheduleMidi(): void {
    if (!this.midiPending || this.midiTimer !== undefined) return;
    // On a long song this blocks for longer than the edit itself: only once the typing pauses. A short song, or one
    // whose bars changed, gets it at once.
    const pause = this.midiCostMs > LONG_MIDI_MS && !this.barsChanged ? MIDI_AFTER_TYPING_MS : 0;
    const wait = Math.min(2000, Math.max(this.midiAfterMs, pause, this.auditionEndsAt - performance.now()));
    // The MIDI needs every track: complete them first, each in a task of its own.
    const step = () => {
      if (this.fillOne()) {
        this.midiTimer = setTimeout(step);
        return;
      }
      this.midiTimer = undefined;
      this.flushMidi();
    };
    this.midiTimer = setTimeout(step, wait);
  }

  /** Bring the MIDI and the timeline up to date with the last edit now, for a command that goes by bars or ticks. */
  settle(): void {
    if (!this.midiPending) return;
    this.flushMidi();
    // The timeline comes from the tick cache, which is there already; midiLoaded follows once the synth has the MIDI.
    this.emitLoaded();
  }

  /** Generate the MIDI an edit deferred (see {@link renderEdit}), now. Anything that needs it calls this first. */
  private flushMidi(): void {
    const pending = this.midiPending;
    if (!pending) return;
    this.midiPending = null;
    clearTimeout(this.midiTimer);
    this.midiTimer = undefined;
    if (!this.score) return;
    // AlphaSynth.loadMidiFile seeks to tick 0: put the position back. An edit may have made the song shorter.
    this.restoreTick = pending.tick > 0 ? pending.tick : null;
    this.restoreAt = performance.now();
    this.api.loadMidiForScore();
    this.midiCostMs = performance.now() - this.restoreAt;
    const end = this.api.tickCache?.masterBars.at(-1)?.end ?? pending.tick;
    const target = Math.min(pending.tick, Math.max(0, end - 1));
    if (this.restoreTick !== null) this.restoreTick = target;
    this.api.tickPosition = target;
  }

  /** The tick cache, with any deferred MIDI generated first. */
  private get tickCache(): alphaTab.midi.MidiTickLookup | null {
    this.flushMidi();
    return this.api.tickCache;
  }

  /**
   * Play one beat of the rendered score on its own (the editor's "hear notes as you type"). Only
   * while stopped: alphaTab's one-time playback would stop the song. alphaTab's own synth only;
   * the SpessaSynth engine doesn't take one-time MIDI.
   */
  auditionBeat(trackIndex: number, masterBar: number, beatIndex: number): boolean {
    if (this.useSpessa || this.api.playerState === alphaTab.synth.PlayerState.Playing) return false;
    // Typing must not wait for tracks that aren't shown: the edited one is always complete.
    const score = this.renderedTracks.has(trackIndex) ? this.api.score : this.score;
    const beat = score?.tracks[trackIndex]?.staves[0]?.bars[masterBar]?.voices[0]?.beats[beatIndex];
    if (!beat || beat.isRest) return false;
    this.countInStopped = null;
    this.api.playBeat(beat);
    this.auditioned = true;
    const tempo = score?.tempo ?? 120;
    this.auditionEndsAt = performance.now() + (beat.playbackDuration / 960) * (60_000 / Math.max(1, tempo)) + 250;
    return true;
  }
  private auditioned = false;

  private tabBar(trackIndex: number, masterBar: number) {
    const mb = this.api.boundsLookup?.findMasterBarByIndex(masterBar);
    return mb?.bars.find((b) => b.bar.staff.track.index === trackIndex) ?? null;
  }

  /**
   * Where the edit caret goes: the beat's column on the given string line of a track's tab staff.
   * The tab bar's realBounds run exactly from the top string line to the bottom one (ADR-0009). `room` is how far the next beat is.
   */
  caretBox(trackIndex: number, masterBar: number, beatIndex: number, string: number): (Rect & { room: number }) | null {
    const bar = this.tabBar(trackIndex, masterBar);
    const beat = bar?.beats.find((b) => b.beat.index === beatIndex && b.beat.voice.index === 0);
    if (!bar || !beat) return null;
    const staff = bar.bar.staff;
    const room = Math.min(...bar.beats.map((b) => Math.abs(b.onNotesX - beat.onNotesX) || Infinity));
    if (staff.isPercussion || !staff.showTablature) {
      // `string` is a drum lane or a key: its staff position. A score bar's realBounds run from
      // the top staff line to the bottom one, four spaces, so a step (half a space) is h / 8.
      const step = bar.realBounds.h / 8;
      const w = Math.max(beat.visualBounds.w, 16);
      const line = staff.isPercussion ? drumStaffLine(string) : keyStaffLine(string);
      return { x: beat.onNotesX - w / 2, y: bar.realBounds.y + line * step, w, h: step * 2, room };
    }
    const strings = bar.bar.staff.tuning.length || 1;
    const gap = strings > 1 ? bar.realBounds.h / (strings - 1) : 0;
    const w = Math.max(beat.visualBounds.w, 16);
    // The numbers sit a little over their line.
    return { x: beat.onNotesX - w / 2, y: bar.realBounds.y + (string - 1.1) * gap, w, h: gap, room };
  }

  /** Top line of a track's staff in a bar: where labels above the staff (bandmates' names) sit. */
  staffTop(trackIndex: number, masterBar: number): number | null {
    return this.tabBar(trackIndex, masterBar)?.realBounds.y ?? null;
  }

  /**
   * A bar's staff lines (top line to bottom line) on a track, or on the first track shown when
   * that one isn't (notes on bars, docs/22#notes). Null when the bar isn't rendered.
   */
  barBox(trackIndex: number | null, masterBar: number): Rect | null {
    const bar =
      (trackIndex !== null ? this.tabBar(trackIndex, masterBar) : null) ??
      this.api.boundsLookup?.findMasterBarByIndex(masterBar)?.bars[0] ??
      null;
    if (!bar) return null;
    const r = bar.realBounds;
    return { x: r.x, y: r.y, w: r.w, h: r.h };
  }

  /** Playback tick where a beat starts (its first pass, when the bar repeats), for playing from the caret. */
  beatTick(trackIndex: number, masterBar: number, beatIndex: number): number | null {
    const cache = this.tickCache;
    const beat = this.score?.tracks[trackIndex]?.staves[0]?.bars[masterBar]?.voices[0]?.beats[beatIndex];
    return cache && beat ? cache.getBeatStart(beat) : null;
  }

  /**
   * Ticks where a track's notes start, in played order (repeats included), one per beat:
   * what a recorded take of the track should line up with (docs/17). Rests,
   * beats of only tied notes, and grace notes are left out.
   */
  noteStartTicks(trackIndex: number): number[] {
    const track = this.score?.tracks[trackIndex];
    const cache = this.tickCache;
    if (!track || !cache) return [];
    const perBar = new Map<number, number[]>();
    const starts = (barIndex: number): number[] => {
      let out = perBar.get(barIndex);
      if (out) return out;
      const set = new Set<number>();
      for (const staff of track.staves)
        for (const voice of staff.bars[barIndex]?.voices ?? [])
          for (const beat of voice.beats) {
            if (beat.isRest || beat.graceType !== alphaTab.model.GraceType.None) continue;
            if (!beat.notes.length || beat.notes.every((n) => n.isTieDestination)) continue;
            set.add(beat.playbackStart);
          }
      out = [...set];
      perBar.set(barIndex, out);
      return out;
    };
    const ticks: number[] = [];
    for (const mb of cache.masterBars) for (const t of starts(mb.masterBar.index)) ticks.push(mb.start + t);
    return ticks.sort((a, b) => a - b);
  }

  /**
   * A fretted track's notes as attacks: song tick, sounding pitch (with the capo, without the
   * staff's display transposition) and string (1 = highest). Tie continuations, dead notes and
   * grace notes are left out. For transcription with the tab as a guide.
   */
  trackNotes(trackIndex: number): { tick: number; midi: number; s: number }[] {
    const track = this.score?.tracks[trackIndex];
    const cache = this.tickCache;
    if (!track || !cache) return [];
    const out: { tick: number; midi: number; s: number }[] = [];
    for (const mb of cache.masterBars)
      for (const staff of track.staves) {
        const strings = staff.tuning.length;
        if (!strings) continue;
        for (const voice of staff.bars[mb.masterBar.index]?.voices ?? [])
          for (const beat of voice.beats) {
            if (beat.isRest || beat.graceType !== alphaTab.model.GraceType.None) continue;
            for (const n of beat.notes) {
              if (n.isTieDestination || n.isDead || !n.isStringed) continue;
              out.push({ tick: mb.start + beat.playbackStart, midi: n.calculateRealValue(false, false), s: strings - n.string + 1 });
            }
          }
      }
    return out.sort((a, b) => a.tick - b.tick || a.midi - b.midi);
  }

  /** A track's string pitches (MIDI, string 1 = highest first), or null for unfretted tracks. */
  trackTuning(trackIndex: number): number[] | null {
    const t = this.score?.tracks[trackIndex]?.staves[0]?.tuning;
    return t && t.length ? [...t] : null;
  }

  /** The beat and string under a point of the score (in the score's coordinates), for clicks in edit mode. */
  hitTest(x: number, y: number): { trackIndex: number; masterBar: number; beat: number; string: number } | null {
    const lookup = this.api.boundsLookup;
    const beat = lookup?.getBeatAtPos(x, y);
    if (!lookup || !beat || beat.voice.index !== 0) return null;
    const bb = lookup.findBeat(beat);
    if (!bb) return null;
    const bar = bb.barBounds.realBounds;
    const where = { trackIndex: beat.voice.bar.staff.track.index, masterBar: beat.voice.bar.masterBar.index, beat: beat.index };
    const staff = beat.voice.bar.staff;
    if (staff.isPercussion || !staff.showTablature) {
      const step = Math.round((y - bar.y) / (bar.h / 8));
      return { ...where, string: staff.isPercussion ? drumLaneAt(step) : keyRowAt(step) };
    }
    const strings = beat.voice.bar.staff.tuning.length || 1;
    const gap = strings > 1 ? bar.h / (strings - 1) : 1;
    const row = Math.max(0, Math.min(strings - 1, Math.round((y - bar.y) / gap)));
    return { ...where, string: row + 1 };
  }

  destroy(): void {
    this.engine?.destroy();
    this.api.destroy();
  }
}

/**
 * Where alphaTab 1.9 draws each drum piece: steps (half staff spaces) below the top line, from
 * its General MIDI percussion articulations. Pieces can share a line (hi-hat closed and open).
 */
const DRUM_STAFF_LINE: Record<string, number> = {
  china: -3,
  crash: -2,
  splash: -2,
  hhClosed: -1,
  hhOpen: -1,
  crash2: -1,
  ride: 0,
  rideBell: 0,
  cowbell: 0,
  tomHigh: 1,
  snare: 3,
  snareRim: 3,
  tomMid: 4,
  tomLow: 5,
  tomFloor: 6,
  kick: 7,
  hhPedal: 9,
};

/** Staff position of a drum lane (1-based, DRUM_LANES order). */
export const drumStaffLine = (lane: number): number => DRUM_STAFF_LINE[DRUM_LANES[lane - 1] ?? 'snare'] ?? 3;

/** The lane drawn nearest a staff position: the first in lane order when pieces share a line. */
export function drumLaneAt(step: number): number {
  let best = 1;
  for (let lane = 1; lane <= DRUM_LANES.length; lane++)
    if (Math.abs(drumStaffLine(lane) - step) < Math.abs(drumStaffLine(best) - step)) best = lane;
  return best;
}

/** Diatonic index of a MIDI pitch (C-1 = 0), sharps on their natural: C major spelling, no key signature. */
const NATURAL_STEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const NATURAL_SEMITONE = [0, 2, 4, 5, 7, 9, 11];
const diatonic = (midi: number) => Math.floor(midi / 12) * 7 + NATURAL_STEP[midi % 12]!;
/** F5, the treble clef's top line: keys tracks are written in treble clef (to-alphatex writes no clef). */
const TREBLE_TOP = diatonic(77);

/** A clef's top line, as a diatonic index. Without one on the list: treble. */
const CLEF_TOP = new Map([
  [alphaTab.model.Clef.F4, diatonic(57)],
  [alphaTab.model.Clef.C3, diatonic(67)],
  [alphaTab.model.Clef.C4, diatonic(64)],
]);
/** Staff position of a note in standard notation. */
const staffLineOf = (n: alphaTab.model.Note) => (CLEF_TOP.get(n.beat.voice.bar.clef) ?? TREBLE_TOP) - diatonic(n.displayValue);

/** Staff position of a keys row (row 1 = C8, see song-core rowPitch). */
export const keyStaffLine = (row: number): number => TREBLE_TOP - diatonic(rowPitch(row));

/** The keys row of the natural note drawn at a staff position. */
export function keyRowAt(step: number): number {
  const d = TREBLE_TOP - step;
  const midi = Math.floor(d / 7) * 12 + NATURAL_SEMITONE[((d % 7) + 7) % 7]!;
  return pitchRow(Math.max(KEYS_RANGE.min, Math.min(KEYS_RANGE.max, midi)));
}

/** MIDI pan (CC10, 0–127, 64 = centre) of a pan −1 … 1. */
export function panCc(pan: number): number {
  return Math.min(127, Math.max(0, Math.round(64 + 64 * pan)));
}

/** A track's own pan from its alphaTab balance (0–16, 8 = centre), −1 … 1. */
function songPanOf(t: alphaTab.model.Track): number {
  return Math.min(1, Math.max(-1, (t.playbackInfo.balance - 8) / 8));
}
