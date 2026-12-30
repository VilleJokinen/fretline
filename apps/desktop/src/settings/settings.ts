/**
 * App settings (docs/09 `settings.json`) and per-song view state (`view.json`).
 * Pure merge/clamp logic here; persistence goes through a `KeyValueStore`.
 */
import { normalizeProfile, PROFILE_COLORS, type Profile } from '@fretline/song-core';
import type { AdvanceRule, OnBad, OnTarget } from '../practice/speedTrainer.ts';

export type Theme = 'dark' | 'light';
/** What Settings holds: a chosen theme, or `system` to follow the computer's light or dark setting. */
export type ThemeChoice = Theme | 'system';
export type ViewMode = 'page' | 'horizontal' | 'highway';
export const VIEW_NAMES: Record<ViewMode, string> = { page: 'Page', horizontal: 'Strip', highway: 'Highway' };
/** When looping with count-in on: count in before the first pass only, or before every pass. */
export type LoopCountIn = 'firstPass' | 'everyPass';

/** Speed trainer defaults (docs/08#speed-trainer). Song `meta.practice` wins for start, target and step. */
export interface TrainerSettings {
  /** Percent of song tempo. */
  startPercent: number;
  targetPercent: number;
  step: number;
  advance: AdvanceRule;
  n: number;
  onBad: OnBad;
  onTarget: OnTarget;
}

export const LIBRARY_SORTS = ['newest', 'practiced', 'title', 'key', 'tempo', 'difficulty'] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

export interface Settings {
  version: 1;
  theme: ThemeChoice;
  audio: {
    soundFont: string;
    latencyOffsetMs: number;
    masterVolume: number;
    metronomeVolume: number;
    reverb: number;
    /** Gentle master-bus compressor. */
    compressor: boolean;
    /** Palm-muted and dead notes play the muted-guitar sound. */
    mutedGuitar: boolean;
    /** Experimental SpessaSynth engine with per-track amp sim (docs/06#spessasynth-engine). Applies on restart. */
    experimentalEngine: boolean;
    /** With the experimental engine: distortion/overdrive tracks play through the amp sim. */
    ampSim: boolean;
  };
  practice: {
    countIn: boolean;
    loopCountIn: LoopCountIn;
    metronome: boolean;
    returnToStart: boolean;
    /** Hold each loop pass for a G/B grade. */
    grading: boolean;
    /** Daily practice goal in minutes, 0 = off (docs/08#practice-goals). */
    dailyMinutes: number;
    trainer: TrainerSettings;
  };
  display: {
    zoom: number;
    defaultView: ViewMode;
    reducedMotion: boolean;
    /** Not used any more: the song list is a page of its own. Kept so that an older version finds its setting. */
    showLibrary: boolean;
    showMixer: boolean;
    /** The tab editor (Edit mode, E). On by default since 0.6.1. */
    tabEditor: boolean;
    /** Edit mode plays the beat under the caret after a note edit (docs/20 item 5). */
    editorHearNotes: boolean;
    /** The "Start writing" key hint over an empty song in Edit mode; Hide turns it off. */
    editorHint: boolean;
    /** Edit opens with its details beside the tab: as the user left them. */
    editDetails: boolean;
    /** Tracks opens with the panel of a take and the input beside it: as the user left it. */
    tracksPanel: boolean;
    /** The first-run hint over the score in Play mode (how to loop a part and slow it down); Got it turns it off. */
    practiceHint: boolean;
    /** Fretboard panel under the score (F). */
    fretboard: boolean;
    /** Fretboard drawn as the player sees it: lowest string on top. */
    fretboardFlip: boolean;
    /** Experimental: Write it as tab (takes → draft song). Off by default; hides all of it. */
    transcription: boolean;
    /** Experimental: Harmonize (a harmony line for a selection in the tab editor, docs/21). Off by default; hides all of it. */
    harmonize: boolean;
    /** Fret numbers in the tab take their string's colour. */
    tabStringColors: boolean;
  };
  /**
   * The order of All songs (`reverse`: the other way round) and of the songs on Home, whether the bundled example songs are listed, and whether the test songs
   * among them (technique sheets with no difficulty) are: a developer setting, off in release builds.
   */
  library: { sort: LibrarySort; reverse: boolean; homeSort: LibrarySort; showExamples: boolean; showTestSongs: boolean };
  shortcuts: Partial<Record<string, string>>;
  /** Who you are in shared projects (docs/22#identity): made on first run, no account. */
  profile: Profile;
  /** Shared songs server (docs/22). `server`: base URL, '' = the default. `createToken`: only if the server asks for one. */
  sharing: { server: string; createToken: string };
  /** Read by the MCP server's get_format_spec (docs/09#settings-settingsjson). */
  /** reviewSharedEdits: Claude's edits to a shared song wait as a draft for review (docs/34). */
  claude: { defaultTuning: string; reviewSharedEdits: boolean };
  /** In-app updates (desktop only). `skipVersion`: don't offer that version at startup. */
  updates: { checkAtStartup: boolean; skipVersion: string | null };
  /** Recording takes (docs/16). `device`: cpal input id, null = system default. */
  recording: {
    device: string | null;
    /** The device's name when it was picked, to find it again if its id changes (docs/16). */
    deviceName: string | null;
    channel: InputChannel;
    /** Input device id (or "default") → offset (ms) new takes start with. */
    offsets: Record<string, number>;
    /** Input device id → the calibration that set its offset (shown in the popover and Report a problem). */
    calibrations: Record<string, CalibrationRecord>;
    /** Folder exports go into (one subfolder per export). null = Downloads/Fretline. */
    exportFolder: string | null;
    /** File format of exports. FLAC is lossless and smaller; WAV opens everywhere. */
    exportFormat: ExportFormat;
    /** Write it as tab: how hard to filter out notes that weren't played. */
    transcribeSensitivity: 'strict' | 'normal' | 'loose';
    /** Write it as tab: use the track's own tab as a guide when it has notes. */
    transcribeGuide: boolean;
  };
}

export type ExportFormat = 'wav' | 'flac';
export interface CalibrationRecord {
  offsetMs: number;
  spreadMs: number;
  used: number;
  total: number;
  /** ISO time it was measured. */
  at: string;
}

/** Which input a take records: all mixed, or one input numbered from 1 ("Input 2"). */
export type InputChannel = 'mix' | number;

/** A saved channel: 'left' and 'right' from before inputs were numbered are inputs 1 and 2. */
export function parseInputChannel(x: unknown): InputChannel | undefined {
  if (x === 'mix') return 'mix';
  if (x === 'left') return 1;
  if (x === 'right') return 2;
  return typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 256 ? x : undefined;
}

export interface ViewState {
  zoom?: number;
  /** The strip's own zoom, once it was changed by hand: until then its line fits the card. */
  stripZoom?: number;
  view?: ViewMode;
  speed?: number;
  loop?: { firstBar: number; lastBar: number; enabled: boolean } | null;
  /** Track indices muted / soloed / volumes (0..1.5) and which are "my part". */
  mute?: number[];
  solo?: number[];
  volume?: Record<number, number>;
  /** Track index → pan −1…1, where it differs from the song's own. */
  pan?: Record<number, number>;
  /** Track index → reverb send 0–1 (1 when left out). */
  reverbSend?: Record<number, number>;
  /** The song's reverb 0–1; left out = the Settings default (`audio.reverb`). */
  reverb?: number;
  myTracks?: number[];
  myPartMuted?: boolean;
  /** Track indices drawn in the score. */
  shown?: number[];
  /**
   * Track index → GM program the user picked, for songs whose file can't store it
   * (imports, built-in demos). Song JSON songs store it in `tracks[].instrument` instead.
   */
  programs?: Record<number, number>;
  /** The user's target BPM for this song; wins over `meta.practice.targetTempo` (docs/08#practice-goals). */
  goalBpm?: number;
}

export const LATENCY_RANGE = [-100, 200] as const;
export const ZOOM_RANGE = [0.5, 2.5] as const;
export const SPEED_RANGE = [0.25, 2] as const;
export const TRAINER_PERCENT_RANGE = [25, 200] as const;
export const TRAINER_STEP_RANGE = [1, 50] as const;
export const TRAINER_N_RANGE = [1, 20] as const;
export const DAILY_MINUTES_RANGE = [0, 600] as const;
export const GOAL_BPM_RANGE = [20, 400] as const;

/**
 * The test songs (docs/11) are listed by default only in dev builds and in builds made with
 * `VITE_TEST_SONGS=1` (the e2e build). Everyone else turns them on in Settings → General → Developer.
 */
const env = (import.meta as { env?: Record<string, unknown> }).env;
export const TEST_SONGS_DEFAULT = !!env?.DEV || env?.VITE_TEST_SONGS === '1';

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  theme: 'system',
  audio: {
    soundFont: 'default',
    latencyOffsetMs: 0,
    masterVolume: 0.9,
    metronomeVolume: 1,
    reverb: 0,
    compressor: false,
    mutedGuitar: false,
    experimentalEngine: false,
    ampSim: true,
  },
  practice: {
    countIn: false,
    loopCountIn: 'everyPass',
    metronome: false,
    returnToStart: true,
    grading: true,
    dailyMinutes: 0,
    trainer: { startPercent: 60, targetPercent: 100, step: 5, advance: 'afterNGood', n: 2, onBad: 'hold', onTarget: 'keep' },
  },
  display: {
    zoom: 1,
    defaultView: 'page',
    reducedMotion: false,
    showLibrary: true,
    showMixer: true,
    tabEditor: true,
    editorHearNotes: true,
    editorHint: true,
    editDetails: true,
    tracksPanel: true,
    practiceHint: true,
    fretboard: false,
    fretboardFlip: false,
    transcription: false,
    harmonize: false,
    tabStringColors: false,
  },
  library: { sort: 'practiced', reverse: false, homeSort: 'practiced', showExamples: true, showTestSongs: TEST_SONGS_DEFAULT },
  shortcuts: {},
  // Placeholder: mergeSettings makes the real id (random) the first time.
  profile: { id: '', name: '', color: PROFILE_COLORS[0] },
  sharing: { server: '', createToken: '' },
  claude: { defaultTuning: 'Standard E', reviewSharedEdits: true },
  updates: { checkAtStartup: true, skipVersion: null },
  recording: {
    device: null,
    deviceName: null,
    channel: 'mix',
    offsets: {},
    calibrations: {},
    exportFolder: null,
    exportFormat: 'wav',
    transcribeSensitivity: 'normal',
    transcribeGuide: true,
  },
};

export const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function pick<T>(v: unknown, ok: (x: unknown) => boolean, fallback: T): T {
  return ok(v) ? (v as T) : fallback;
}

const isNum = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
const isBool = (x: unknown) => typeof x === 'boolean';
const oneOf =
  (...vals: string[]) =>
  (x: unknown) =>
    typeof x === 'string' && vals.includes(x);

/** Merge untrusted stored JSON over defaults. Unknown or invalid fields fall back. */
export function mergeSettings(stored: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  const s = isObj(stored) ? stored : {};
  const audio = isObj(s.audio) ? s.audio : {};
  const practice = isObj(s.practice) ? s.practice : {};
  const display = isObj(s.display) ? s.display : {};
  const library = isObj(s.library) ? s.library : {};
  const claude = isObj(s.claude) ? s.claude : {};
  const updates = isObj(s.updates) ? s.updates : {};
  const sharing = isObj(s.sharing) ? s.sharing : {};
  const recording = isObj(s.recording) ? s.recording : {};
  const offsets: Record<string, number> = {};
  if (isObj(recording.offsets))
    for (const [k, v] of Object.entries(recording.offsets)) if (isNum(v) && k.length <= 300) offsets[k] = clamp(v as number, [-500, 500]);
  const calibrations: Record<string, CalibrationRecord> = {};
  if (isObj(recording.calibrations))
    for (const [k, v] of Object.entries(recording.calibrations)) {
      if (k.length > 300 || !isObj(v)) continue;
      const c = v as Record<string, unknown>;
      if (isNum(c.offsetMs) && isNum(c.spreadMs) && isNum(c.used) && isNum(c.total) && typeof c.at === 'string' && c.at.length <= 40)
        calibrations[k] = {
          offsetMs: clamp(c.offsetMs as number, [-500, 500]),
          spreadMs: c.spreadMs as number,
          used: c.used as number,
          total: c.total as number,
          at: c.at,
        };
    }
  const trainer = isObj(practice.trainer) ? practice.trainer : {};
  const dt = d.practice.trainer;
  const int = (v: unknown, fallback: number, range: readonly [number, number]) => clamp(Math.round(pick(v, isNum, fallback)), range);
  const shortcuts: Record<string, string> = {};
  if (isObj(s.shortcuts)) for (const [k, v] of Object.entries(s.shortcuts)) if (typeof v === 'string') shortcuts[k] = v;

  return {
    version: 1,
    // Nothing saved yet follows the system. Saved settings without a theme were made when dark was the only default.
    theme: pick(s.theme, oneOf('dark', 'light', 'system'), isObj(stored) ? 'dark' : d.theme),
    audio: {
      soundFont: pick(audio.soundFont, (x) => typeof x === 'string', d.audio.soundFont),
      latencyOffsetMs: clamp(pick(audio.latencyOffsetMs, isNum, d.audio.latencyOffsetMs), LATENCY_RANGE),
      masterVolume: clamp(pick(audio.masterVolume, isNum, d.audio.masterVolume), [0, 1]),
      metronomeVolume: clamp(pick(audio.metronomeVolume, isNum, d.audio.metronomeVolume), [0, 2]),
      reverb: clamp(pick(audio.reverb, isNum, d.audio.reverb), [0, 1]),
      compressor: pick(audio.compressor, isBool, d.audio.compressor),
      mutedGuitar: pick(audio.mutedGuitar, isBool, d.audio.mutedGuitar),
      experimentalEngine: pick(audio.experimentalEngine, isBool, d.audio.experimentalEngine),
      ampSim: pick(audio.ampSim, isBool, d.audio.ampSim),
    },
    practice: {
      // Older settings stored the mode as a string: anything but 'off' meant on.
      countIn: typeof practice.countIn === 'string' ? practice.countIn !== 'off' : pick(practice.countIn, isBool, d.practice.countIn),
      loopCountIn: pick(practice.loopCountIn, oneOf('firstPass', 'everyPass'), d.practice.loopCountIn),
      metronome: pick(practice.metronome, isBool, d.practice.metronome),
      returnToStart: pick(practice.returnToStart, isBool, d.practice.returnToStart),
      grading: pick(practice.grading, isBool, d.practice.grading),
      dailyMinutes: int(practice.dailyMinutes, d.practice.dailyMinutes, DAILY_MINUTES_RANGE),
      trainer: {
        startPercent: int(trainer.startPercent, dt.startPercent, TRAINER_PERCENT_RANGE),
        targetPercent: int(trainer.targetPercent, dt.targetPercent, TRAINER_PERCENT_RANGE),
        step: int(trainer.step, dt.step, TRAINER_STEP_RANGE),
        advance: pick(trainer.advance, oneOf('everyPass', 'everyN', 'afterNGood'), dt.advance),
        n: int(trainer.n, dt.n, TRAINER_N_RANGE),
        onBad: pick(trainer.onBad, oneOf('hold', 'stepBack'), dt.onBad),
        onTarget: pick(trainer.onTarget, oneOf('stop', 'keep', 'push'), dt.onTarget),
      },
    },
    display: {
      zoom: clamp(pick(display.zoom, isNum, d.display.zoom), ZOOM_RANGE),
      defaultView: pick(display.defaultView, oneOf('page', 'horizontal', 'highway'), d.display.defaultView),
      reducedMotion: pick(display.reducedMotion, isBool, d.display.reducedMotion),
      showLibrary: pick(display.showLibrary, isBool, d.display.showLibrary),
      showMixer: pick(display.showMixer, isBool, d.display.showMixer),
      tabEditor: pick(display.tabEditor, isBool, d.display.tabEditor),
      editorHearNotes: pick(display.editorHearNotes, isBool, d.display.editorHearNotes),
      editorHint: pick(display.editorHint, isBool, d.display.editorHint),
      editDetails: pick(display.editDetails, isBool, d.display.editDetails),
      tracksPanel: pick(display.tracksPanel, isBool, d.display.tracksPanel),
      practiceHint: pick(display.practiceHint, isBool, d.display.practiceHint),
      fretboard: pick(display.fretboard, isBool, d.display.fretboard),
      fretboardFlip: pick(display.fretboardFlip, isBool, d.display.fretboardFlip),
      transcription: pick(display.transcription, isBool, d.display.transcription),
      harmonize: pick(display.harmonize, isBool, d.display.harmonize),
      tabStringColors: pick(display.tabStringColors, isBool, d.display.tabStringColors),
    },
    library: {
      sort: pick(library.sort, oneOf(...LIBRARY_SORTS), d.library.sort),
      reverse: pick(library.reverse, isBool, d.library.reverse),
      homeSort: pick(library.homeSort, oneOf(...LIBRARY_SORTS), d.library.homeSort),
      showExamples: pick(library.showExamples, isBool, d.library.showExamples),
      showTestSongs: pick(library.showTestSongs, isBool, d.library.showTestSongs),
    },
    shortcuts,
    profile: normalizeProfile(s.profile),
    sharing: {
      server: pick(
        sharing.server,
        (x) => typeof x === 'string' && x.length <= 200 && (x === '' || /^https?:\/\//.test(x)),
        d.sharing.server,
      ),
      createToken: pick(sharing.createToken, (x) => typeof x === 'string' && x.length <= 200, d.sharing.createToken),
    },
    claude: {
      defaultTuning: pick(claude.defaultTuning, (x) => typeof x === 'string' && x.length > 0 && x.length <= 60, d.claude.defaultTuning),
      reviewSharedEdits: pick(claude.reviewSharedEdits, isBool, d.claude.reviewSharedEdits),
    },
    updates: {
      checkAtStartup: pick(updates.checkAtStartup, isBool, d.updates.checkAtStartup),
      skipVersion: pick(updates.skipVersion, (x) => typeof x === 'string' && x.length > 0 && x.length <= 40, d.updates.skipVersion),
    },
    recording: {
      device: pick(recording.device, (x) => typeof x === 'string' && x.length > 0 && x.length <= 300, d.recording.device),
      deviceName: pick(recording.deviceName, (x) => typeof x === 'string' && x.length > 0 && x.length <= 300, d.recording.deviceName),
      channel: parseInputChannel(recording.channel) ?? d.recording.channel,
      offsets,
      calibrations,
      exportFolder: pick(
        recording.exportFolder,
        (x) => typeof x === 'string' && x.trim().length > 0 && x.length <= 1000,
        d.recording.exportFolder,
      ),
      exportFormat: pick(recording.exportFormat, oneOf('wav', 'flac'), d.recording.exportFormat),
      transcribeSensitivity: pick(recording.transcribeSensitivity, oneOf('strict', 'normal', 'loose'), d.recording.transcribeSensitivity),
      transcribeGuide: pick(recording.transcribeGuide, (x) => typeof x === 'boolean', d.recording.transcribeGuide),
    },
  };
}

export function mergeViewState(stored: unknown): ViewState {
  if (!isObj(stored)) return {};
  const v: ViewState = {};
  if (isNum(stored.zoom)) v.zoom = clamp(stored.zoom as number, ZOOM_RANGE);
  if (isNum(stored.stripZoom)) v.stripZoom = clamp(stored.stripZoom as number, ZOOM_RANGE);
  if (oneOf('page', 'horizontal', 'highway')(stored.view)) v.view = stored.view as ViewMode;
  if (isNum(stored.speed)) v.speed = clamp(stored.speed as number, SPEED_RANGE);
  const ints = (x: unknown) => (Array.isArray(x) ? x.filter((n): n is number => Number.isInteger(n) && n >= 0) : undefined);
  const mute = ints(stored.mute);
  const solo = ints(stored.solo);
  const mine = ints(stored.myTracks);
  if (mute) v.mute = mute;
  if (solo) v.solo = solo;
  if (mine) v.myTracks = mine;
  const shown = ints(stored.shown);
  if (shown) v.shown = shown;
  if (isNum(stored.goalBpm)) v.goalBpm = Math.round(clamp(stored.goalBpm as number, GOAL_BPM_RANGE));
  if (isBool(stored.myPartMuted)) v.myPartMuted = stored.myPartMuted as boolean;
  if (isObj(stored.programs)) {
    const programs: Record<number, number> = {};
    for (const [k, val] of Object.entries(stored.programs)) {
      if (Number.isInteger(Number(k)) && Number.isInteger(val) && (val as number) >= 0 && (val as number) <= 127)
        programs[Number(k)] = val as number;
    }
    if (Object.keys(programs).length) v.programs = programs;
  }
  if (isObj(stored.volume)) {
    v.volume = {};
    for (const [k, val] of Object.entries(stored.volume)) if (isNum(val)) v.volume[Number(k)] = clamp(val as number, [0, 1.5]);
  }
  const perTrack = (x: unknown, range: readonly [number, number]): Record<number, number> | undefined => {
    if (!isObj(x)) return undefined;
    const out: Record<number, number> = {};
    for (const [k, val] of Object.entries(x))
      if (Number.isInteger(Number(k)) && Number(k) >= 0 && isNum(val)) out[Number(k)] = clamp(val as number, range);
    return Object.keys(out).length ? out : undefined;
  };
  const pan = perTrack(stored.pan, [-1, 1]);
  if (pan) v.pan = pan;
  const reverbSend = perTrack(stored.reverbSend, [0, 1]);
  if (reverbSend) v.reverbSend = reverbSend;
  if (isNum(stored.reverb)) v.reverb = clamp(stored.reverb as number, [0, 1]);
  const loop = stored.loop;
  if (isObj(loop) && Number.isInteger(loop.firstBar) && Number.isInteger(loop.lastBar)) {
    // Same normalisation as setLoop(): bars are 0-based and the range is ordered.
    const [a, b] = [loop.firstBar as number, loop.lastBar as number];
    if (a >= 0 && b >= 0) v.loop = { firstBar: Math.min(a, b), lastBar: Math.max(a, b), enabled: loop.enabled === true };
  }
  return v;
}

/** `demosPlayed` as stored: when each was played, in ms since 1970. What isn't a time is left out. */
export function playedTimes(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object') return {};
  return Object.fromEntries(
    Object.entries(v).filter(([, at]) => typeof at === 'number' && at > 0 && !Number.isNaN(new Date(at).getTime())),
  );
}

/** Keys the app reads with a plain `get`; async stores must load them before the app starts. */
export const STARTUP_KEYS = ['settings', 'lastSong', 'libraryNew', 'welcomeDone', 'claudeOutdatedWarned', 'demosPlayed'] as const;

/** Minimal persistence seam: localStorage in the browser, files under the data dir in Tauri. */
export interface KeyValueStore {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  /** Async backends fetch a key before the first `get`. */
  load?(key: string): Promise<void>;
  /** Async backends: whether the last `set` of a key reached the disk. */
  stored?(key: string): Promise<boolean>;
}

/** Every song's shape (library/summaries.svelte.ts). Made again when it is missing, so it gives way first when storage is full. */
export const SUMMARIES_KEY = 'songSummaries';

/** Copies of shared songs for offline: the server has them, so they give way when storage is full. */
const CACHE_PREFIX = 'shared.cache.';

/** `setItem` that lets the song summaries (`summaries` is their full key) go before it gives up. Throws when it is full even so. */
export function setItemMakingRoom(storage: Storage, key: string, text: string, summaries = `fretline.${SUMMARIES_KEY}`): void {
  try {
    storage.setItem(key, text);
  } catch (e) {
    if (key === summaries || storage.getItem(summaries) === null) throw e;
    storage.removeItem(summaries);
    storage.setItem(key, text);
  }
}

/**
 * localStorage holds about 5 MB. When it is full, a value that doesn't fit is logged and left out,
 * never thrown: the callers are in the middle of opening a song or connecting to a band. Before that,
 * the song summaries go, and for anything else (settings, the keys to shared songs) then the offline
 * copies of shared songs.
 */
export class LocalStore implements KeyValueStore {
  constructor(
    private readonly prefix = 'fretline.',
    private readonly storage: Storage = localStorage,
  ) {}
  get(key: string): unknown {
    try {
      const raw = this.storage.getItem(this.prefix + key);
      return raw == null ? undefined : JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  set(key: string, value: unknown): void {
    const text = JSON.stringify(value);
    try {
      setItemMakingRoom(this.storage, this.prefix + key, text, this.prefix + SUMMARIES_KEY);
      return;
    } catch {
      if (key === SUMMARIES_KEY || key.startsWith(CACHE_PREFIX)) {
        // An old copy is better than none, and it is still there.
        console.warn(`no room to store ${key}`);
        return;
      }
    }
    const caches = Array.from({ length: this.storage.length }, (_, i) => this.storage.key(i)).filter(
      (k): k is string => !!k?.startsWith(this.prefix + CACHE_PREFIX),
    );
    for (const k of caches) {
      this.storage.removeItem(k);
      try {
        this.storage.setItem(this.prefix + key, text);
        return;
      } catch {
        /* still too little: drop the next one */
      }
    }
    console.error(`saving ${key} failed: the browser's storage is full`);
  }
}

export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, string>();
  get(key: string): unknown {
    const raw = this.data.get(key);
    return raw == null ? undefined : JSON.parse(raw);
  }
  set(key: string, value: unknown): void {
    this.data.set(key, JSON.stringify(value));
  }
}
