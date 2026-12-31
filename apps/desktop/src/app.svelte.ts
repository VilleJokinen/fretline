import { endField, focusIfLost, focusScore, halfTyped, heldByKeys, keyIsFields, pressesControl, sidePanel } from './platform/focus.ts';
/**
 * Application controller: owns settings, library, the player and transport
 * state. Svelte components read the reactive fields and call methods.
 *
 * Per-frame work (cursor, tints, scrolling) never goes through here: ScoreView
 * reads `clock` directly and only writes `bar` when the bar changes.
 */
import { untrack } from 'svelte';
import { ContextMenuState } from './menus/contextMenu.svelte.ts';
import type { EditMenuHost } from './menus/edit.ts';
import type { MenuBuild } from './menus/menu.ts';
import { setFullscreen } from './platform/fullscreen.ts';
import { NARROW_WIDTH, SMALL_SCREEN_EDIT } from './platform/screen.ts';
import {
  aggregateStats,
  dailyGoal,
  goalProgress,
  lastWeek,
  localDay,
  parseStatsLog,
  parseStatsSummary,
  playedByDay,
  practiceFocus,
  sumByDay,
  INSTRUMENTS,
  type DailyGoal,
  type Diagnostic,
  type InstrumentName,
  type GoalProgress,
  type PracticeDay,
  type PracticeFocus,
  type PracticeStats,
  toAlphaTex,
  type Caret,
  type Song,
  locate,
  rowCount,
  DRUM_LANES,
  type DrumPiece,
  DRUM_LANE_NAMES,
  keyAt,
  parsePitch,
  partNameAt,
  writtenBars,
  newSong,
  validate,
  validateSnapshot,
  compact,
  type NewSongOptions,
  type Beat,
  type Bend,
  spans as rangeSpans,
  rangeBeats,
  type Range,
  anchorOf,
  caretAt,
  BATCH_TOO_BIG,
  changeOps,
  draftOverlap,
  type DraftChanges,
  barIdAt,
  writtenIndexesOf,
  EditError,
} from '@fretline/song-core';
import { RemoteDraw } from './shared/remote-draw.ts';
import { sharedStep } from './shared/undo.ts';
import { SharedSongs } from './shared/shared.svelte.ts';
import { SongSummaries } from './library/summaries.svelte.ts';
import { BackupSession } from './library/backupSession.svelte.ts';
import { isBackupName } from './library/backup.ts';
import { ClaudeDrafts, describeChanges, type ClaudeDraft } from './shared/drafts.svelte.ts';
import { Account, LocalTokens, MemoryTokens, type TokenStore } from './account/account.svelte.ts';
import { CloudBackup } from './account/backup.svelte.ts';
import { planFile, PRO_GATING_ENABLED, proLocked, type ProFeature } from './account/pro.ts';
import { parseInvite, type ConnectionState } from './shared/client.ts';
import { EditorSession, songIsEmpty } from './editor/editor.ts';
import type { HarmonizeRequest } from './editor/harmonize.ts';
import { editCommandFor, writes, type EditCommand } from './editor/keys.ts';
import { placeNow, type EditPlace, type PlaceScope } from './editor/place.ts';
import type { EditRun } from './editor/help.ts';
import type { RemovedNote } from './editor/removed.ts';
import { checkImport, songTooLarge } from './library/importCheck.ts';
import {
  buildBundle,
  nameFromBundle,
  bundleFileName,
  bundleManifest,
  importName,
  isBundleName,
  manifestText,
  openBundle,
  songFileName,
  takeFiles,
  backingFiles as clipFiles,
  type BundleContent,
  type NamedSource,
} from './library/bundle.ts';
import type { ExportKind } from './library/exportSong.ts';
import { blobSource, bytesSource, streamInto, type ByteSource } from './library/zip.ts';
import { clipsBytes, parseClips, serializeClips, type ClipsFile } from './backing/clips.ts';
import {
  BrowserLibrary,
  isNewSong,
  isTestSong,
  latestEntries,
  markOpened,
  prepare,
  savesBundles,
  searchLibrary,
  sortEntries,
  STARTER_DEMO_ID,
  tagCounts,
  toggleTagInQuery,
  type LibraryBackend,
  type NewSongs,
  type Revision,
  type SongEntry,
} from './library/library.ts';
import type { AlphaTabPlayer, LoadedScore, Rect } from './player/AlphaTabPlayer.ts';
import { PlaybackClock } from './player/clock.ts';
import { barIndexAtTick, barRange, msToTick, tempoAtTick, tickToMs, type Timeline } from './player/timeline.ts';
import {
  clamp,
  DAILY_MINUTES_RANGE,
  GOAL_BPM_RANGE,
  LocalStore,
  mergeSettings,
  mergeViewState,
  playedTimes,
  SPEED_RANGE,
  ZOOM_RANGE,
  type KeyValueStore,
  type LibrarySort,
  type Settings,
  type TrainerSettings,
  type ViewMode,
  type ViewState,
  type Theme,
} from './settings/settings.ts';
import { outdatedAdvice, outdatedClients, type ClaudeBridge } from './runtime/connect.ts';
import {
  BUILTIN_SOUNDFONT,
  MemorySoundFonts,
  PACK,
  soundFontLabel,
  type SoundFontBackend,
  type SoundFontFile,
} from './player/soundfonts.ts';
import {
  loopRange,
  openTarget,
  positionOf,
  type AudioCommand,
  type MixerCommand,
  type PlaybackCommand,
  type OpenCommand,
  type RuntimeBridge,
  type RuntimeState,
  type SectionRefs,
  type SharedNoteCommand,
} from './runtime/runtime.ts';
import { runUpdate, shouldOffer, type UpdateBridge, type UpdateInfo, type UpdateProgress } from './runtime/updates.ts';
import { actionFor, buildKeymap, EDIT_PASSTHROUGH, keyLabel, type Action, type Keymap } from './shortcuts/shortcuts.ts';
import { partColors } from './theme/partColor.ts';
import { applyThemeCss, fontReady, rememberThemeChoice, resolveTheme } from './theme/theme.ts';
import { trainerConfig, type SongPractice } from './practice/config.ts';
import { lately, type Lately } from './practice/furthest.ts';
import { passRange, WHOLE_SONG } from './practice/range.ts';
import { PracticeRecorder, type Finalized } from './practice/recorder.ts';
import { initialState, onPass, stepTiming, type Grade, type TrainerConfig, type TrainerState } from './practice/speedTrainer.ts';
import { MemoryStats, StatsWriter, type StatsBackend } from './practice/stats.ts';
import type { RecorderBackend } from './recording/backend.ts';
import { DEMO_CANT, isProblem } from './recording/messages.ts';
import { RecordSession } from './recording/session.svelte.ts';
import type { BackingBackend } from './backing/backend.ts';
import type { TracksView } from './components/tracks/tracks.svelte.ts';
import type { SettingsLink } from './components/settings/sections.ts';
import { newCrashSinceLastRun } from './support/diagnostics.ts';
import { BackingSession } from './backing/session.svelte.ts';
import { keepTakes, parseTakes, removeTake, serializeTakes, takeBytes, trackKey, type Take, type TakesFile } from './recording/takes.ts';
import { PRODUCT_NAME } from './product.ts';

/** The toast's button. `dismiss` runs when the toast goes away without it being pressed. */
export interface ToastAction {
  label: string;
  run: () => void;
  dismiss?: () => void;
}

/** What the Share window was opened for. */
export interface ShareAsk {
  /** The song. Without one it is about a band (`shared.about`), from that band's page. */
  entry: SongEntry | null;
  /** The way to share it that was asked for: that card has the main button. */
  card: 'band' | 'file' | 'apps';
  /** Go straight to starting a band with the song. */
  start?: boolean;
  /** What was just done, for the band's card: "“Undertow” is in Mika’s band now." */
  done?: string;
}

/** One track's takes in the Share window. */
export interface ShareTrack {
  key: string;
  name: string;
  active: string | null;
  takes: { take: Take; bytes: number }[];
}

/** Where the user is (docs/07#places): on a page, or in the open song. `bands`, the list of them, is a phone's. */
export type Page = 'home' | 'songs' | 'bands' | 'band' | 'settings';
export type Place = Page | 'song';

/** Which songs All songs lists: every song, the user's own, the demos, or a band's (its room). */
export type SongFilter = 'all' | 'yours' | 'demos' | { room: string };

/** The three modes in the top bar (docs/27). */
export type Mode = 'play' | 'edit' | 'tracks';

export interface MixerTrack {
  index: number;
  name: string;
  isPercussion: boolean;
  mute: boolean;
  solo: boolean;
  volume: number;
  /** Part of "my part" (muted by P, Mute me). */
  mine: boolean;
  /** Drawn in the score. */
  shown: boolean;
  /** GM program the track plays (its sound). */
  program: number;
  /** −1 (left) … 1 (right). Starts at the song's own pan. */
  pan: number;
  /** Reverb send 0 (dry) … 1 (the song's reverb in full). */
  reverb: number;
}

/** How the tab is shown, in Play or in Edit: its zoom on the page and in the strip (null: it fits), and which of the views. */
interface Look {
  page: number;
  strip: number | null;
  view: ViewMode;
}

export interface LoopState {
  firstBar: number;
  lastBar: number;
  enabled: boolean;
}

function sameEntry(a: SongEntry, b: SongEntry): boolean {
  return (
    a.title === b.title &&
    a.artist === b.artist &&
    a.format === b.format &&
    a.author === b.author &&
    a.source === b.source &&
    a.addedAt === b.addedAt &&
    a.difficulty === b.difficulty &&
    a.tags.join('\n') === b.tags.join('\n')
  );
}

const GUITAR_PROGRAMS = { min: 24, max: 31 };
const PREV_BAR_GRACE_MS = 600;
const IDLE_CHECK_MS = 30_000;
/** Long enough for the song list to be drawn before the practice logs are read. */
const AFTER_PAINT_MS = 100;
/** Eight days: the last seven calendar days in any time zone. */
const WEEK_MS = 8 * 86_400_000;
/** This much of a song says how it sounds. */
const HEARD_MS = 5000;
/** How long a start with a song from outside waits for it before it shows Home. */
const OPENS_SONG_MS = 5000;
/** Startup update check waits until the song is open and sounds are loading. */
const UPDATE_CHECK_DELAY_MS = 4000;

/** While playing, bandmates' edits are drawn at most this often: each time restarts the sound where it was. */
const REMOTE_WHILE_PLAYING_MS = 2000;
/** A shared song's MIDI is made again once nobody has edited it for this long, or when something needs it. */
const SHARED_MIDI_DELAY_MS = 1500;
/** An edited song as alphaTex. The editor has expanded its bars already. */
const editTex = (song: Song): string => toAlphaTex(song, writtenBars(song)).tex;
/** Editor commands after which the beat under the caret is played (Settings → Hear notes as you type them). */
const HEAR_AFTER = new Set<EditCommand['kind']>(['digit', 'dead', 'fretAt', 'drumAt', 'transpose', 'moveString']);

/** The same tracks in the same order: the mixer and the score agree on which is which. */
const sameTracks = (song: Song, tracks: Song['tracks']): boolean =>
  song.tracks.length === tracks.length && song.tracks.every((t, i) => t.id === tracks[i]!.id);

export class App {
  settings = $state<Settings>(mergeSettings(undefined));
  /** An invite link leads straight to the song, with the window that joins over it. So does a song the app was opened with (constructor). */
  place = $state<Place>(typeof location !== 'undefined' && parseInvite(location.hash) ? 'song' : 'home');
  /** The page last seen, for the way back from a song. */
  page = $state<Page>('home');
  /** A take is being recorded and the user wants to go here: asked first (StopRecording.svelte). */
  leavingTo = $state<Page | null>(null);
  songFilter = $state.raw<SongFilter>('all');
  /** The band (its room) whose page it is. */
  private bandRoom = $state('');
  readonly band = $derived.by(() => (this.page === 'band' ? this.shared.rooms.find((b) => b.room === this.bandRoom) : undefined));
  /** How far All songs was scrolled, for coming back to it. */
  songsScroll = 0;
  /** Replaced wholesale on every refresh, never mutated: no deep proxy needed. */
  entries = $state.raw<SongEntry[]>([]);
  query = $state('');
  /** Song id → last practiced (ms); see {@link StatsBackend.lastPracticed}. */
  lastPracticed = $state.raw<Record<string, number>>({});
  /** `lastPracticed` has been read: a song that isn't in it hasn't been played. */
  playedKnown = $state(false);
  /** Without the bundled examples if hidden. */
  private readonly visible = $derived(
    this.entries.filter((e) =>
      e.source !== 'builtin' ? true : this.settings.library.showExamples && (this.settings.library.showTestSongs || !isTestSong(e)),
    ),
  );
  /** Every song there is to list, in the order of All songs. */
  readonly listed = $derived(this.sorted(this.visible, this.settings.library.sort, this.settings.library.reverse));
  /** The songs of the chosen filter, before the search. */
  readonly inFilter = $derived.by(() => {
    const f = this.songFilter;
    if (f === 'all') return this.listed;
    if (f === 'yours') return this.listed.filter((e) => e.source === 'imported');
    if (f === 'demos') return this.listed.filter((e) => e.source === 'builtin');
    return this.ofBand(this.listed, f.room);
  });
  /** What All songs shows. */
  readonly filtered = $derived(searchLibrary(this.inFilter, this.query));
  /** Tags across the listed songs, most used first. */
  readonly tags = $derived(tagCounts(this.visible));
  /** Those on the user's own songs: the demos' tags are not theirs. */
  readonly ownTags = $derived(tagCounts(this.visible.filter((e) => e.source !== 'builtin')));
  current = $state<SongEntry | null>(null);
  /** The open song's Song JSON (null for imports and invalid songs). */
  songData = $state.raw<Song | null>(null);
  /** Phone-sized screen (set by App.svelte): the editor is not available. */
  smallScreen = $state(false);
  /** Counts songs opened, the one already open included: the library shown over the score closes on it. */
  opens = $state(0);
  /**
   * Play, Edit or Tracks (docs/27). Each mode owns its state: Edit shows only the track it edits and
   * never changes which tracks Play shows, so leaving it has nothing to restore.
   */
  mode = $state<Mode>('play');
  /** Edit mode (tab editor, ADR-0009). */
  get editing(): boolean {
    return this.mode === 'edit';
  }
  /** Edit was asked for without a track, and none was edited yet: the top bar opens its list of tracks. */
  editMenuAsked = $state(false);
  /** The pop-up of a button in the dock, and the button it hangs from. */
  dockPop = $state.raw<{ kind: 'loop' | 'speed' | 'trainer'; opener: HTMLElement } | null>(null);
  /** The track last edited per song (song id → track id or #index), for E and Ctrl+2. */
  private lastEdited = new Map<string, string>();
  /** The track to edit once the song being opened has loaded (a copy made for editing). */
  private editTrackWhenLoaded = 0;
  editCaret = $state.raw<Caret | null>(null);
  /** The selected range (Shift+arrows, Shift+click, Ctrl+A), or null. */
  editSelection = $state.raw<Range | null>(null);
  /** Where notes an edit just removed were, on the score before it (docs/20 item 8). Cleared after a moment. */
  editFlash = $state.raw<(Rect & RemovedNote)[]>([]);
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  editTrack = $state(0);
  private editor: EditorSession | null = null;
  /** The editor left for Play or Tracks: coming back to the same song resumes it (caret, undo). */
  private parkedEditor: { songId: string; ed: EditorSession } | null = null;
  /** Edit plays only the edited track ("Solo track" in the dock); otherwise the whole mix. */
  editOnlyTrack = $state(false);
  /** New song dialog (tab editor preview). */
  newSongOpen = $state(false);
  /** Enter Edit mode once the song being opened has loaded (a new song). */
  private editWhenLoaded = false;
  /** The song being edited, for the toolbar and status line (the editor itself isn't reactive). */
  editSong = $state.raw<Song | null>(null);
  editCanUndo = $state(false);
  editCanRedo = $state(false);
  /** The length the next note typed on a rest gets (the editor's pen). */
  editPen = $state<{ d: number; dots: number }>({ d: 4, dots: 0 });
  /** Insert mode (Shift+Insert): typing on a note inserts a beat. Off: overwrite. */
  editInsert = $state(false);
  /** The bend picker under the toolbar's Bend button (Shift+B). */
  bendPickerOpen = $state(false);
  /** The Tracks dialog of the editor (add, remove, retune, switch track). */
  trackSetupOpen = $state(false);
  songInfoOpen = $state(false);
  /** The open right-click menu (docs/23). */
  contextMenu = new ContextMenuState();
  /** The Harmonize dialog (docs/21). */
  harmonizeOpen = $state(false);
  /** The song warnings list (from the status line). */
  diagnosticsOpen = $state(false);
  /** Autosave state for the edit status line. */
  saveStatus = $state<'saved' | 'pending' | 'saving' | 'failed'>('saved');
  /** Why the open song's edits couldn't be saved, until they are. */
  saveError = $state<string | null>(null);
  /** Autosave of editor changes (see flushSave). Outlives edit mode until another song opens. */
  private saving: SaveState | null = null;
  diagnostics = $state<Diagnostic[]>([]);
  loadError = $state<string | null>(null);
  score = $state.raw<LoadedScore | null>(null);

  soundFontReady = $state(false);
  /** Output latency reported by the audio device, added to the manual offset. */
  autoLatencyMs = $state(0);
  soundFontProgress = $state(0);
  /** The sounds couldn't be downloaded: nothing can play until {@link retrySounds} works. */
  soundFontFailed = $state(false);
  /** SoundFonts in the data dir (the downloaded pack and the user's own). */
  soundFontFiles = $state.raw<SoundFontFile[]>([]);
  /** Download progress of the better-sounds pack (0..1), null when not downloading. */
  packProgress = $state<number | null>(null);
  rendering = $state(false);
  /** Bumped after every finished render, so overlays re-measure. */
  renderVersion = $state(0);
  playing = $state(false);
  speed = $state(1);
  loop = $state<LoopState | null>(null);
  /** Played bar index under the (latency-compensated) cursor. */
  bar = $state(0);
  view = $state<ViewMode>('page');
  zoom = $state(1);
  mixer = $state<MixerTrack[]>([]);
  myPartMuted = $state(false);
  private practice = $state(false);
  /** Practice mode: the stage view, read from about a metre away (see StageView). */
  get practiceMode(): boolean {
    return this.practice;
  }
  set practiceMode(on: boolean) {
    if (on === this.practice) return;
    this.practice = on;
    this.stageZoomManual = false;
    // Leaving puts back the song's own zoom; one picked on stage stays on stage. The strip fits its line to the new card.
    if (!on && !this.zoomFits) this.showZoom(this.ownZoom());
  }
  /** The song's own zoom on the page, which `zoom` isn't in Focus or in the strip. */
  private pageZoom = 1;
  /** The strip's, or null: then its line is as large as the card has room for. */
  private stripZoom = $state<number | null>(null);
  /** Edit has its own zoom and Page/Strip (docs/27): Play's while editing, and Edit's from last time. */
  private playLook: Look | null = null;
  private editLook: Look | null = null;
  /** The zoom was changed by hand during practice mode, so the stage view stops fitting it. */
  stageZoomManual = $state(false);
  /** The zoom follows the room there is: in Focus and in the strip, until it is changed by hand. */
  get zoomFits(): boolean {
    return this.practice ? !this.stageZoomManual && this.view !== 'highway' : this.view === 'horizontal' && this.stripZoom === null;
  }
  /** What fits a view, as far as it can be told before it is drawn (ScoreView). */
  fitFor: ((view: ViewMode) => number) | null = null;
  /** The section of Settings to show next, which Settings takes from here (components/settings/view.svelte.ts). */
  settingsPage = $state<SettingsLink | null>(null);
  /** Settings lies over the open song, as a window. */
  settingsWindow = $state(false);
  /** The page Settings was opened from: Back goes there, and so does what leaves the song that was opened from Settings. */
  private beforeSettings: Page = 'home';
  /** The same for a band's page. */
  private beforeBand: Page = 'home';
  helpOpen = $state(false);
  paletteOpen = $state(false);
  /** Typed after Ctrl+K while the command palette was still loading: it starts with it. */
  typedAhead = '';
  toast = $state<string | null>(null);
  /** Which Claude songs were opened since the "new" badge started being tracked. */
  private newSongs = $state.raw<NewSongs>({ since: 0, opened: [] });
  /** Optional button on the toast, e.g. Undo after removing a song. */
  toastAction = $state<ToastAction | null>(null);
  /** A message that gives way (App.svelte) to what it would cover on a phone. */
  yieldingToast = $state<string | null>(null);

  // In-app updates (desktop only).
  /** The newer release there is a notice about. */
  update = $state<UpdateInfo | null>(null);
  updateStatus = $state<'idle' | 'checking' | 'installing'>('idle');
  updateProgress = $state<UpdateProgress | null>(null);
  updateError = $state<string | null>(null);

  /** Tracks while it is open: its tools and what is selected in it (components/tracks/tracks.svelte.ts). */
  tracks = $state.raw<TracksView | null>(null);
  /** The take Tracks shows first, when it was asked for from elsewhere. */
  takeToShow: { index: number; id: string } | null = null;
  /** The recording window (components/tracks/RecordingWindow.svelte), and which part of it shows. */
  recordingPart = $state<RecordingPart | null>(null);

  /** The side panel that is open, if any: the one place that says so (docs/07). Only on a song, and not in Focus. */
  panel = $state<SidePanel | null>(null);
  /** What was open before the details or the take took its place, for when Edit or Tracks ends. Undefined: they never did. */
  private panelBefore: SidePanel | null | undefined;

  // Practice (docs/08): mirrors of the recorder and trainer for the UI.
  /** A phone's list of the open song's takes (TakesDialog.svelte). */
  takesOpen = $state(false);
  /** Bumped after every stats write, so what shows them re-reads. */
  statsVersion = $state(0);
  /** Bumped by each graded pass. */
  gradedVersion = $state(0);
  passCount = $state(0);
  awaitingGrade = $state(false);
  lastGrade = $state<Grade | null>(null);
  trainer = $state.raw<TrainerState | null>(null);
  trainerCfg = $state.raw<TrainerConfig | null>(null);
  /** The user's target BPM for the open song (view.json), null to use the song's. */
  goalBpm = $state<number | null>(null);
  /** Daily minutes goal and streak, null while the goal is off. */
  daily = $state.raw<DailyGoal | null>(null);
  /** Minutes practised on each of the last seven days, today last. Null until it is read, just after the first paint. */
  week = $state.raw<PracticeDay[] | null>(null);
  /** Every song's parts, key, tempo and length, for lists: `summaries.of(id)`. */
  readonly summaries: SongSummaries;

  readonly clock = new PlaybackClock();
  /** The system's "reduce motion" preference; see {@link reducedMotion}. */
  private osReducedMotion = $state(false);
  /** Reduced motion: the setting, or the operating system asking for it. */
  get reducedMotion(): boolean {
    return this.settings.display.reducedMotion || this.osReducedMotion;
  }
  player: AlphaTabPlayer | null = null;
  /** Recording takes (docs/16); desktop only. */
  readonly rec: RecordSession | null;
  /** Backing tracks (docs/26): imported audio played with the song. */
  readonly backing: BackingSession | null;
  /** Shared songs (docs/22): the library group, the live connection to the open one. */
  readonly shared: SharedSongs;
  /** Claude's edits to shared songs waiting for review (docs/34). */
  readonly drafts: ClaudeDrafts;
  /** Optional account (docs/28). Its signed Pro entitlement unlocks the Pro features (docs/31). */
  readonly account: Account;
  /** Cloud backup of your own songs (Bands). */
  readonly cloudBackup: CloudBackup;
  /** Browser build only: backups and storage safety (docs/32-browser-version.md). Null in the desktop app. */
  readonly backup: BackupSession | null;
  /** The Pro launch switch (docs/31). A field, not the constant, so tests can turn it on and off. */
  proGating = $state(PRO_GATING_ENABLED);
  /** The locked feature whose Pro window is open. */
  upgradeFor = $state<ProFeature | null>(null);

  /** True when Pro features are locked for this user: gating is on and the account has no Pro. */
  get proFeaturesLocked(): boolean {
    return proLocked(this.proGating, this.account.pro);
  }

  /** True if `feature` may run now; otherwise opens the Pro window and returns false. */
  requirePro(feature: ProFeature): boolean {
    if (!this.proFeaturesLocked) return true;
    this.upgradeFor = feature;
    return false;
  }
  /** A bandmate's change waiting for the next bar while playing (so playback doesn't stutter). */
  private remotePending: Song | null = null;
  private remoteTimer: ReturnType<typeof setTimeout> | null = null;
  private remoteAt = 0;
  /** Paces the drawing of edits to a shared song, which arrive faster than a long song can be drawn. */
  private readonly remoteDraw = new RemoteDraw(
    () => this.drawShared(),
    () => (this.playing ? REMOTE_WHILE_PLAYING_MS : 0),
  );
  /** The beat of an own edit to play once it is drawn (track, bar, beat). */
  private hearWhenDrawn: readonly [number, number, number] | null = null;
  /** Outcomes of Claude's latest shared-song edits, for the shared song file (newest last). */
  claudeEdits = $state<{ id: string; ok: boolean; message: string; at: string; drafted?: true }[]>([]);
  timeline = $state.raw<Timeline | null>(null);
  /** The colour of each of `timeline.sections`; whatever draws a part takes it from here (theme/partColor.ts). */
  readonly partColors = $derived(partColors((this.timeline?.sections ?? []).map((s) => s.name)));

  private keymap: Keymap = buildKeymap();
  private playStartTick = 0;
  private initPending = false;
  private loadedTracks: number[] = [0];
  private viewSaveTimer = 0;
  private toastTimer = 0;
  private fileInput: HTMLInputElement | null = null;

  private readonly stats: StatsWriter;
  private readonly recorder: PracticeRecorder;
  private songPractice = $state.raw<SongPractice | null>(null);
  /** Wall-clock ms played in the current loop pass. */
  private passMs = 0;
  private passResumedAt: number | null = null;
  /** The current pass started at the loop start and wasn't interrupted by a seek. */
  private passValid = false;
  /** Trainer speed waiting for the next loop wrap. */
  private trainerSpeedPending: number | null = null;
  private trainerStopPending = false;
  /** Played ms per local day, per song, for the daily goal. */
  private readonly playedDays = new Map<string, Map<string, number>>();
  /** Every log the week needs has been read once. */
  private practiceRead = false;
  private dailyTimer = 0;
  private readonly dailyPending = new Set<string>();

  constructor(
    private readonly store: KeyValueStore = new LocalStore(),
    readonly library: LibraryBackend = new BrowserLibrary(),
    private readonly runtime?: RuntimeBridge,
    private readonly statsBackend: StatsBackend = new MemoryStats(),
    private readonly onBeforeClose?: (mayClose: () => Promise<boolean>) => void,
    readonly soundFonts: SoundFontBackend = new MemorySoundFonts(),
    private readonly recorderBackend?: RecorderBackend,
    private readonly backingBackend?: BackingBackend,
    tokens: TokenStore = typeof localStorage !== 'undefined' ? new LocalTokens() : new MemoryTokens(),
  ) {
    if (runtime?.opensSong) this.place = 'song';
    this.rec = recorderBackend ? new RecordSession(this, recorderBackend) : null;
    if (this.rec) this.rec.onEnded = (kept) => this.takeEnded(kept);
    this.backing = backingBackend ? new BackingSession(this, backingBackend) : null;
    this.summaries = new SongSummaries(store, {
      read: (entry) => (entry.source === 'shared' ? this.shared.stampedCopy(entry) : library.read(entry.id)),
      busy: () => this.playing || (!!this.rec && (this.rec.status !== 'idle' || this.rec.calibrating)),
      // The first song counts as being drawn from the moment it is opened.
      drawing: () => this.rendering || (!!this.current && !this.renderVersion && !this.loadError),
    });
    this.shared = new SharedSongs(this, store);
    this.backup = runtime ? null : new BackupSession(this, store);
    this.drafts = new ClaudeDrafts(store);
    this.account = new Account(store, tokens, {
      server: () => this.settings.sharing.server,
      deviceLabel: runtime ? 'Windows app' : 'Browser',
      dev: !!import.meta.env?.DEV,
      signedIn: () => {
        void this.shared.fromAccount();
        void this.cloudBackup.load();
      },
    });
    this.cloudBackup = new CloudBackup({ library, account: this.account, store, refresh: () => this.refreshLibrary() });
    this.stats = new StatsWriter(statsBackend);
    this.recorder = new PracticeRecorder((id, events) => {
      this.stats.write(id, events);
      this.statsVersion++;
      if (events.length) this.lastPracticed = { ...this.lastPracticed, [id]: Date.now() };
      if (events.some((e) => e.e === 'session_end')) this.scheduleDaily([id]);
    });
    if (typeof matchMedia === 'function') {
      const mq = matchMedia('(prefers-reduced-motion: reduce)');
      this.osReducedMotion = mq.matches;
      mq.addEventListener?.('change', (e) => (this.osReducedMotion = e.matches));
    }
    const storedSettings = store.get('settings');
    this.settings = mergeSettings(storedSettings);
    // Used before without any settings saved: keep the dark look they had.
    if (storedSettings === undefined && (store.get('welcomeDone') || store.get('lastSong'))) this.settings.theme = 'dark';
    // First run: the profile id was just made. Write it back so it stays the same next time.
    const storedProfile = (storedSettings as { profile?: { id?: unknown } } | null | undefined)?.profile;
    if (storedProfile?.id !== this.settings.profile.id) store.set('settings', $state.snapshot(this.settings));
    this.newSongs = this.loadNewSongs();
    this.keymap = buildKeymap(this.settings.shortcuts);
    this.view = this.settings.display.defaultView;
    this.zoom = this.settings.display.zoom;
    if (typeof matchMedia === 'function') {
      const light = matchMedia('(prefers-color-scheme: light)');
      this.systemLight = light.matches;
      light.addEventListener?.('change', (e) => {
        this.systemLight = e.matches;
        if (this.settings.theme === 'system') this.applyTheme();
      });
    }
    rememberThemeChoice(this.settings.theme);
    applyThemeCss(this.theme);
  }

  toggleTag(tag: string): void {
    this.query = toggleTagInQuery(this.query, tag);
  }

  /** Songs in one of the orders. By key or tempo it is made anew once all shapes are known, not with each one: no row moves meanwhile. */
  private sorted(entries: SongEntry[], sort: LibrarySort, reverse: boolean): SongEntry[] {
    if (sort !== 'key' && sort !== 'tempo') return sortEntries(entries, sort, sort === 'practiced' ? this.lastPracticed : {}, { reverse });
    void this.summaries.settled;
    return untrack(() => sortEntries(entries, sort, {}, { reverse, shape: (id) => this.summaries.of(id) }));
  }

  private ofBand(entries: SongEntry[], room: string): SongEntry[] {
    const ids = new Set(this.shared.list.filter((s) => s.room === room).map((s) => s.id));
    return entries.filter((e) => ids.has(e.id));
  }

  /** The songs of Home's list: the latest without the one shown large, a band's, or those with a tag. */
  homeSongs(filter: 'recent' | { room: string } | { tag: string }): SongEntry[] {
    const sort = this.settings.library.homeSort;
    const entries =
      filter === 'recent'
        ? this.visible.filter((e) => e.id !== this.startEntry?.id)
        : 'room' in filter
          ? this.ofBand(this.visible, filter.room)
          : this.visible.filter((e) => e.tags.some((t) => t.trim().toLowerCase() === filter.tag.toLowerCase()));
    // Last played, and what has just come: a new song is among the latest although it hasn't been played.
    return sort === 'practiced' ? latestEntries(entries, this.lastPracticed) : this.sorted(entries, sort, false);
  }

  // ── Places (docs/07#places) ────────────────────────────────────────────

  /** Settings is open: a page beside the others, and over a song a window. */
  get settingsOpen(): boolean {
    return this.settingsWindow || this.place === 'settings';
  }
  set settingsOpen(open: boolean) {
    if (!open) {
      this.settingsWindow = false;
      if (this.place === 'settings') this.go(this.beforeSettings);
    } else if (this.place === 'song') this.settingsWindow = true;
    else this.go('settings');
  }
  /** Settings, at this section. From a window: close that one first, there is only one at a time. */
  openSettings(at: SettingsLink | null = null): void {
    this.settingsPage = at;
    this.settingsOpen = true;
  }

  /** Go to a page. A song that is left pauses and stays loaded, as it is. Its recording is stopped first, if the user says so. */
  go(page: Page = this.page): void {
    if (this.place === 'song') {
      if (this.rec && this.rec.status !== 'idle') {
        this.leavingTo = page;
        return;
      }
      if (this.practiceMode) this.togglePracticeMode();
      if (this.playing) this.player?.pause();
      if (this.editing) void this.flushSave();
      // The input is only open where its level can be seen. Record that still waits for it waits no more.
      if (this.mode === 'tracks' || this.recordAsked) void this.rec?.setOpen(false);
      this.contextMenu.close(false);
      this.dockPop = null;
      this.recordingPart = null;
      this.waitingFor = null;
      this.closePanel(false);
      this.panelBefore = undefined;
      this.editMenuAsked = this.takesOpen = false;
      if (this.toast && this.toast === this.yieldingToast) this.dismissToast();
    }
    this.toPlay = null;
    if (page === 'settings' && this.page !== 'settings') this.beforeSettings = this.page;
    if (page === 'band' && (this.page === 'home' || this.page === 'bands')) this.beforeBand = this.page;
    this.settingsWindow = false;
    // The band may have been left meanwhile.
    this.page = page === 'band' && !this.shared.rooms.some((b) => b.room === this.bandRoom) ? this.beforeBand : page;
    this.place = this.page;
  }

  /** Where the page's way back leads. */
  get pageBefore(): Page {
    return this.page === 'settings' ? this.beforeSettings : this.page === 'band' ? this.beforeBand : 'home';
  }

  /** Open a side panel, in place of the one that is open. */
  openPanel(panel: SidePanel): void {
    if (this.panel !== panel) endField();
    if (this.practiceMode) this.togglePracticeMode();
    if (this.panel !== panel) {
      this.keepFocus(sidePanel);
      if (isOfMode(panel) && this.panelBefore === undefined) this.panelBefore = this.panel;
    }
    this.panel = panel;
    if (isOfMode(panel)) this.keepOpen(panel, true);
  }
  /** Edit has its details open beside the tab, unless the user closed them. In a small window they would lie on the tab. */
  private showDetails(): void {
    if (this.settings.display.editDetails && hasRoom()) this.openPanel('details');
  }
  /** The same in Tracks, with the selected take and the input. */
  private showTakePanel(): void {
    if (this.settings.display.tracksPanel && hasRoom()) this.openPanel('take');
  }
  private keepOpen(panel: ModePanel, open: boolean): void {
    const key = panel === 'details' ? 'editDetails' : 'tracksPanel';
    if (hasRoom() && this.settings.display[key] !== open) this.updateSettings((s) => (s.display[key] = open));
  }
  /** Edit or Tracks ends: what was open before its own panel is there again. */
  private panelBack(own: ModePanel): void {
    if (own === 'take') this.recordingPart = null;
    if (this.panel === own || this.panelBefore !== undefined) {
      endField();
      this.keepFocus();
      const before = this.panelBefore ?? null;
      this.panel = before === 'band' && this.current?.source !== 'shared' ? null : before;
    }
    this.panelBefore = undefined;
  }
  /** The panel's controls are about to go away. If one has the focus, that goes on `to`, or to the score. */
  private keepFocus(to?: () => HTMLElement | null): void {
    if (typeof document !== 'undefined' && sidePanel()?.contains(document.activeElement)) focusIfLost(to);
  }
  closePanel(byUser = true): void {
    endField();
    this.keepFocus();
    if (byUser && this.panel && isOfMode(this.panel)) this.keepOpen(this.panel, false);
    this.panel = null;
    this.shared.notesFocus = null;
    this.shared.notesCompose = false;
  }
  /** Its button and its key: the same again closes it. In Focus there is no place for one. */
  togglePanel(panel: SidePanel): void {
    if (this.panel === panel) this.closePanel();
    else if ((panel === 'details' && !this.editing) || (panel === 'take' && this.mode !== 'tracks')) return;
    else if (!this.practiceMode && (panel !== 'mix' || this.mixer.length)) this.openPanel(panel);
  }

  showBand(room: string): void {
    this.bandRoom = room;
    this.go('band');
  }

  /** The band whose songs were used last: its news is on Home. */
  readonly lastBand = $derived.by(() => {
    const used = (x: { id: string; seen?: number; addedAt: number }) =>
      x.id === this.current?.id ? Infinity : (this.lastPracticed[x.id] ?? (x.seen === undefined ? 0 : x.addedAt));
    const last = this.shared.list.reduce<{ room: string; at: number } | null>((best, x) => {
      const at = used(x);
      return best && best.at >= at ? best : { room: x.room, at };
    }, null);
    return this.shared.rooms.find((b) => b.room === last?.room);
  });

  /** All songs, with these and nothing searched for. */
  showSongs(filter: SongFilter = 'all'): void {
    this.songFilter = filter;
    this.query = '';
    this.songsScroll = 0;
    this.go('songs');
  }

  /** Go to the open song, or to the one that is on its way. */
  showSong(): void {
    if (this.place === 'song') return;
    if (this.page === 'settings') this.page = this.beforeSettings;
    this.place = 'song';
    if (this.editing && !this.panel) this.showDetails();
    if (this.mode === 'tracks') {
      void this.rec?.setOpen(true);
      if (!this.panel) this.showTakePanel();
    }
    this.shared.shown();
  }

  /** Stop the take that is being recorded, keep it, and go where the user wanted. */
  async stopAndLeave(): Promise<void> {
    const page = this.leavingTo;
    await this.rec?.endTake();
    this.leavingTo = null;
    if (page) this.go(page);
  }

  /** Go to a song from a list. The one that is loaded is there as it was left. */
  async openSong(entry: SongEntry): Promise<void> {
    const there = this.opening ? this.opening === entry.id : this.current?.id === entry.id && !this.loadError;
    if (there) this.showSong();
    else await this.open(entry);
  }

  /** The same, and whether the user is in the song now: not when they went elsewhere while it opened. */
  async goToSong(entry: SongEntry): Promise<boolean> {
    await this.openSong(entry);
    return this.isIn(entry);
  }
  private isIn(entry: SongEntry): boolean {
    return this.place === 'song' && this.current?.id === entry.id && !this.loadError;
  }

  /** The window that opens once the band's server answers (WaitWindow.svelte): its title. */
  waitingFor = $state.raw<{ title: string } | null>(null);

  /**
   * Go to a song for a window about it, and wait for a band's song to be connected. False when the user has moved on
   * meanwhile: closed what they waited for, asked for another window, or left the song.
   */
  async goToSongFor(entry: SongEntry, title: string): Promise<boolean> {
    if (!(await this.goToSong(entry))) return false;
    const wait = { title };
    this.waitingFor = wait;
    await this.shared.settled();
    const here = this.waitingFor === wait && this.isIn(entry);
    if (this.waitingFor === wait) this.waitingFor = null;
    return here;
  }

  /** Songs can be changed here: the editor is on, and there is a place to save. */
  get canEditSongs(): boolean {
    return this.settings.display.tabEditor && !!this.library.saveSong;
  }

  /** Song info, or Tracks and tuning, of any song that can be edited. They belong to Edit: from Play it goes there for as long as the window is open. */
  async openSongWindow(which: 'info' | 'tracks', entry = this.current): Promise<void> {
    if (!entry) return;
    if (!(await this.goToSongFor(entry, which === 'info' ? 'Song info' : 'Tracks and tuning'))) return;
    if (!this.editing) {
      const why = this.editBlocker;
      if (why) return this.notify(why);
      this.songWindowFrom = { mode: this.mode, lastEdited: this.lastEdited.get(entry.id) };
      if (this.score && !this.initPending) this.enterEdit(this.lastEditedTrack ?? 0);
      else {
        this.editWhenLoaded = true;
        this.editTrackWhenLoaded = 0;
      }
    }
    if (which === 'info') this.songInfoOpen = true;
    else this.trackSetupOpen = true;
  }
  private songWindowFrom: { mode: Mode; lastEdited: string | undefined } | null = null;

  /** Its window closed: back to where it was opened. */
  songWindowClosed(): void {
    const from = this.songWindowFrom;
    this.songWindowFrom = null;
    if (!from || !this.editing || !this.current) return;
    if (from.lastEdited === undefined) this.lastEdited.delete(this.current.id);
    this.setMode(from.mode);
  }

  /** Make a copy: an own song once more in the library, with its takes and backing tracks. */
  async copySong(entry: SongEntry): Promise<void> {
    if (this.current?.id === entry.id) await this.flushSave();
    const stored = await this.library.read(entry.id);
    const song = stored?.entry.format === 'json' ? songOf(prepare('json', stored.data)) : undefined;
    if (!song) return this.notify(`Couldn’t copy ${entry.title}`);
    const { revision: _r, updatedBy: _u, editedBy: _e, ...meta } = song.meta as Song['meta'] & Record<string, unknown>;
    const title = `${entry.title} (copy)`.slice(0, 120);
    const before = new Set(this.entries.map((e) => e.id));
    if (
      !(await this.addSong({ ...song, meta: { ...meta, title } as Song['meta'] }, `Couldn’t copy ${entry.title}`, {
        audioFrom: entry.id,
        open: false,
      }))
    )
      return;
    const made = this.entries.find((e) => !before.has(e.id));
    this.notify(`Made ${title}`, made && { label: 'Open', run: () => void this.openSong(made) });
  }

  /** The song that should start to play once it can. */
  private toPlay: { id: string } | null = null;

  /**
   * Go to a song and play it as soon as its score and the sounds are in, unless the user goes elsewhere meanwhile.
   * `first` is run on the loaded song before that.
   */
  async playSong(entry: SongEntry, first?: () => void): Promise<void> {
    const wish = { id: entry.id };
    const opened = this.openSong(entry);
    this.toPlay = wish;
    await opened;
    const could = await new Promise<boolean>((done) => {
      const stop = $effect.root(() => {
        $effect(() => {
          const loading = this.opening === wish.id;
          const gone = this.place !== 'song' || (!loading && (!!this.opening || this.current?.id !== wish.id || !!this.loadError));
          const ready = !loading && !!this.score && !!this.timeline && (this.soundFontReady || this.soundFontFailed);
          if (!gone && !ready) return;
          queueMicrotask(() => stop());
          done(!gone);
        });
      });
    });
    if (!could || this.toPlay !== wish) return;
    this.toPlay = null;
    first?.();
    if (!this.playing) this.playPause();
  }

  /** Loop played bars, with the trainer on from `speed` when there is still something to gain. */
  practise(firstBar: number, lastBar: number, speed: number | null = null): void {
    this.stopTrainer();
    this.setLoop(firstBar, lastBar, true);
    this.seekBar(firstBar);
    if (speed !== null && speed < 1) this.startTrainer(speed);
  }

  isNew(e: SongEntry): boolean {
    return isNewSong(e, this.newSongs);
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────

  /** Settles once the player exists (alphaTab is loaded on demand, see attach). */
  private playerReady: Promise<void> = Promise.resolve();

  /**
   * Create the player in `element`. alphaTab (1.2 MB of JS) is imported here rather than
   * statically, so the shell and library paint before it is parsed and compiled.
   */
  attach(element: HTMLElement): void {
    this.playerReady = Promise.all([import('./player/AlphaTabPlayer.ts'), this.chosenSoundFont(), fontReady()]).then(
      ([{ AlphaTabPlayer }, soundFont]) =>
        this.setupPlayer(
          new AlphaTabPlayer(element, {
            theme: this.theme,
            view: this.view,
            scale: this.zoom,
            soundFont,
            engine: this.settings.audio.experimentalEngine ? 'spessasynth' : 'alphasynth',
            ampSim: this.settings.audio.ampSim,
          }),
        ),
      (e: unknown) => {
        console.error(e);
        this.loadError = `The score player failed to load: ${(e as Error).message}`;
      },
    );
  }

  /** The SoundFont picked in settings, or undefined for the built-in bank (also when it's gone). */
  private async chosenSoundFont(): Promise<Uint8Array | undefined> {
    void this.refreshSoundFonts();
    const name = this.settings.audio.soundFont;
    if (name === BUILTIN_SOUNDFONT) return undefined;
    try {
      return await this.soundFonts.read(name);
    } catch (e) {
      console.warn(e);
      this.updateSettings((s) => (s.audio.soundFont = BUILTIN_SOUNDFONT));
      this.notify(`${soundFontLabel(name)} is missing; using the built-in sounds.`);
      return undefined;
    }
  }

  /** Bytes of the SoundFont in use, or null for the built-in bank (also when the file is gone). */
  async soundFontBytes(): Promise<Uint8Array | null> {
    const name = this.settings.audio.soundFont;
    if (name === BUILTIN_SOUNDFONT) return null;
    return (await this.soundFonts.read(name).catch(() => null)) ?? null;
  }

  async refreshSoundFonts(): Promise<void> {
    try {
      this.soundFontFiles = await this.soundFonts.list();
    } catch (e) {
      console.warn(e);
    }
  }

  /** Play with another SoundFont (a name from {@link soundFontFiles}, or the built-in bank). */
  async setSoundFont(name: string): Promise<void> {
    const p = this.player;
    let bytes: Uint8Array | null = null;
    try {
      if (name !== BUILTIN_SOUNDFONT) bytes = await this.soundFonts.read(name);
    } catch (e) {
      this.notify(`Can't load ${soundFontLabel(name)}: ${(e as Error).message}`);
      return;
    }
    if (p) {
      if (this.playing) p.pause();
      this.soundFontProgress = 0;
      this.soundFontReady = false;
      this.soundFontFailed = false;
      p.loadSoundFont(bytes);
    }
    this.updateSettings((s) => (s.audio.soundFont = name));
  }

  /** Whether the better sounds were never offered here, or not answered. */
  private soundsToOffer = $state(false);
  /** Something was played long enough to hear how it sounds, since the app started. */
  private heard = $state(false);
  private heardMs = 0;
  private heardFrom: number | null = null;
  /** The better sounds are offered after the first song, until answered (Notices.svelte). Nothing downloads by itself. */
  readonly soundOffer = $derived(
    this.soundsToOffer &&
      this.heard &&
      this.settings.audio.soundFont === BUILTIN_SOUNDFONT &&
      !this.soundFontFiles.some((f) => f.name === PACK.file),
  );

  /** Answer the offer, for good: "Not now", or the sounds are in. */
  finishSoundOffer(): void {
    this.soundsToOffer = false;
    this.store.set('welcomeDone', true);
  }

  /** The browser says there is a connection. */
  online = $state(typeof navigator === 'undefined' || navigator.onLine);
  /** The sound output's own module didn't load; browsers remember that, so only a reload gets it. */
  private outputFailed = $state(false);
  /** Getting the sounds takes a reload: also for the experimental engine, a module of its own. */
  private readonly soundsNeedReload = $derived(this.outputFailed || this.settings.audio.experimentalEngine);
  /** What to say when the sounds didn't load, and the button for it. A browser keeps them after one visit. */
  readonly soundsProblem = $derived({
    text: !this.online
      ? 'You’re offline, and this browser doesn’t have all the sounds yet. Connect to the internet once; after that they play offline too.'
      : this.soundsNeedReload
        ? 'The sounds couldn’t be loaded, so nothing can play yet. Reload the page to get them.'
        : 'The sounds couldn’t be loaded, so nothing can play yet. Check your connection.',
    label: this.soundsNeedReload ? 'Reload' : 'Try again',
  });

  /** Load the sounds again after a failed download. */
  retrySounds(): void {
    if (this.soundsNeedReload) return location.reload();
    void this.setSoundFont(this.settings.audio.soundFont);
  }

  /** Download the better-sounds pack and switch to it. */
  async downloadSoundPack(): Promise<void> {
    const dl = this.soundFonts.downloadPack?.bind(this.soundFonts);
    if (!dl || this.packProgress !== null) return;
    this.packProgress = 0;
    try {
      const name = await dl((f) => (this.packProgress = f));
      await this.refreshSoundFonts();
      await this.setSoundFont(name);
      this.finishSoundOffer();
      this.notify(`${PACK.label.replace(/ \(.*/, '')} is installed.`);
    } catch (e) {
      // What fetch throws offline says nothing useful ("Failed to fetch", "Load failed").
      const why = e instanceof TypeError ? 'Check your connection.' : `${(e as Error).message}.`;
      this.notify(`Couldn't download the better sounds. ${why}`, { label: 'Try again', run: () => void this.downloadSoundPack() });
    } finally {
      this.packProgress = null;
    }
  }

  /** Add a user's .sf2/.sf3 and switch to it. */
  async addSoundFont(file: File): Promise<void> {
    try {
      const name = await this.soundFonts.add(file.name, new Uint8Array(await file.arrayBuffer()));
      await this.refreshSoundFonts();
      await this.setSoundFont(name);
    } catch (e) {
      this.notify(`Can't add ${file.name}: ${(e as Error).message}`);
    }
  }

  async removeSoundFont(name: string): Promise<void> {
    if (this.settings.audio.soundFont === name) await this.setSoundFont(BUILTIN_SOUNDFONT);
    try {
      await this.soundFonts.remove(name);
    } catch (e) {
      this.notify(`Can't remove ${soundFontLabel(name)}: ${(e as Error).message}`);
    }
    await this.refreshSoundFonts();
  }

  private setupPlayer(p: AlphaTabPlayer): void {
    this.player = p;
    p.masterVolume = this.settings.audio.masterVolume;
    p.reverb = this.reverbAmount;
    p.compressor = this.settings.audio.compressor;
    p.setMutedSound(this.settings.audio.mutedGuitar);
    p.setStringColors(this.settings.display.tabStringColors);
    p.countIn = this.settings.practice.countIn;
    p.onFinished.on(() => this.onPassFinished());
    p.setMetronome(this.settings.practice.metronome, this.settings.audio.metronomeVolume);

    p.onSoundFontProgress.on((v) => (this.soundFontProgress = v));
    const soundsIn = () => {
      if (this.toast === this.soundsProblem.text) this.toast = null;
      this.soundFontReady = true;
      this.soundFontFailed = false;
    };
    p.onReady.on(soundsIn);
    p.onSoundFontLoaded.on(soundsIn);
    // Device latency can change (e.g. switching outputs); re-read it while playing.
    p.onState.on(() => (this.autoLatencyMs = p.outputLatencyMs));
    p.onRenderStarted.on(() => (this.rendering = true));
    p.onRendered.on(() => {
      this.rendering = false;
      this.renderVersion++;
      this.remoteDraw.finished();
    });
    p.onOutputFailed.on(() => {
      p.pause();
      this.soundFontReady = false;
      this.soundFontFailed = true;
      this.outputFailed = true;
    });
    window.addEventListener('offline', () => (this.online = false));
    window.addEventListener('online', () => {
      this.online = true;
      // A reload is left to the button: it would interrupt whatever is being done.
      if (this.soundFontFailed && !this.soundsNeedReload) this.retrySounds();
    });
    p.onError.on((e) => {
      console.error(e);
      // Only sounds are downloaded by the player (songs are handed over as data), so a failed
      // download is never the song's fault: alphaTab's error carries the request, fetch throws a TypeError.
      if ('xhr' in e || (e instanceof TypeError && /fetch|load failed/i.test(e.message))) {
        this.soundFontFailed = true;
        return;
      }
      this.loadError = e.message;
      this.rendering = false;
      this.remoteDraw.finished();
    });
    p.onState.on(({ playing }) => {
      if (this.rec) {
        this.rec.player.setContext(p.audioContext);
        this.rec.player.setPlaying(playing);
      }
      if (this.backing) {
        this.backing.player.setContext(p.audioContext);
        this.backing.player.setPlaying(playing);
      }
      this.playing = playing;
      // It stands still during a count-in, until the song itself moves (onPosition below).
      this.clock.setPlaying(playing && !p.countingIn);
      this.onPlayingChanged(playing);
      if (playing && this.current?.source === 'builtin') this.demoPlayed(this.current.id);
      if (!playing && this.restartPending) this.restartPass();
    });
    // alphaTab's currentTime is scaled by playback speed; the clock runs in song
    // time, so map the tick through the tempo map instead.
    p.onPosition.on(({ tick, isSeek }) => {
      if (!this.timeline) return;
      const ms = tickToMs(this.timeline, tick);
      if (this.playing && !this.clock.isPlaying && !p.countingIn) this.clock.setPlaying(true);
      this.clock.sync(ms, isSeek);
      this.rec?.player.position(ms, isSeek, p.countingIn);
      this.backing?.player.position(ms, isSeek, p.countingIn);
    });
    p.onLoaded.on((s) => this.onScoreLoaded(s));
    p.onRangeSelected.on((r) => this.onRangeSelected(r));
  }

  async refreshLibrary(): Promise<void> {
    const prev = new Map(this.entries.map((e) => [e.id, e]));
    // Keep unchanged entries as the same objects, so the list only re-renders the rows that changed.
    const all = [...(await this.library.list()), ...this.shared.entries()];
    this.summaries.listed(all);
    this.entries = all.map((e) => {
      const old = prev.get(e.id);
      return old && sameEntry(old, e) ? old : e;
    });
    // A shared song's title comes from the server: keep the open one's up to date.
    this.cloudBackup.schedule();
    const cur = this.current;
    if (cur?.source === 'shared') {
      const now = this.entries.find((e) => e.id === cur.id);
      if (now && now !== cur) this.current = now;
    }
  }

  /** The user has no song of their own and no band yet: Home shows how to begin. False until the songs are known. */
  readonly firstRun = $derived(!!this.entries.length && this.entries.every((e) => e.source === 'builtin'));

  /** The song the app starts with, and Home shows large: the open one, else the last one, else one of the user's own, else the starter demo. */
  readonly startEntry = $derived.by((): SongEntry | undefined => {
    if (this.current) return this.current;
    const last = this.store.get('lastSong');
    // First run: the starter demo rather than whichever example sorts first (a technique sheet).
    return (
      this.entries.find((e) => e.id === last) ??
      latestEntries(this.visible, {}).find((e) => e.source !== 'builtin') ??
      // Also with the demo songs hidden.
      this.entries.find((e) => e.id === STARTER_DEMO_ID) ??
      this.visible[0] ??
      this.entries[0]
    );
  });

  async start(): Promise<void> {
    this.library.onChange?.((ids) => void this.onLibraryChanged(ids));
    setInterval(() => {
      this.recorder.tick();
      this.syncPractice();
      this.updateDaily();
    }, IDLE_CHECK_MS);
    // Closing within the 1.5 s autosave delay would lose the last edits: write them first.
    const beforeClose = () => this.writeAll();
    if (this.onBeforeClose) {
      // A second click on × while the first is still writing gets the same answer: it can't skip the question.
      let closing: Promise<boolean> | null = null;
      this.onBeforeClose(
        () =>
          (closing ??= (async () => {
            // A failed or slow write doesn't hold the window open: the edits wait for the next start instead.
            // What is on screen as it is closed: the message can go while this waits.
            const said = this.toast;
            await inTime(beforeClose());
            return (await this.keepAtClose()) && this.nothingLeftAtClose(said);
          })().finally(() => (closing = null))),
      );
    } else {
      // A closing tab doesn't wait for the save: keep the edits in localStorage until the next start.
      window.addEventListener('beforeunload', (e) => {
        // Nothing can be kept (storage is full, or a take is being recorded or not saved): the browser asks first.
        if (!this.stashUnsaved() || (this.rec && (this.rec.status !== 'idle' || this.rec.unsaved))) e.preventDefault();
      });
      window.addEventListener('pagehide', () => {
        this.flushView();
        this.stashUnsaved();
        void beforeClose();
      });
      // Edits to a shared song that haven't reached the band live only in this tab.
      window.addEventListener('beforeunload', (e) => {
        if (this.shared.unsentEdits) e.preventDefault();
      });
    }
    await Promise.all([this.shared.load(), this.drafts.load(), this.summaries.load()]);
    void this.account
      .load()
      .then(() => this.cloudBackup.load())
      .catch((e) => console.error('loading the account failed', e));
    await this.recoverUnsaved();
    await this.refreshLibrary();
    // The browser build opened from an invite link: offer to join.
    if (typeof location !== 'undefined' && parseInvite(location.hash)) {
      this.shared.pendingLink = location.href;
      this.shared.joinOpen = true;
      history.replaceState(null, '', location.pathname + location.search);
    }
    void this.readPractice();
    const opensBefore = this.openSeq;
    await this.playerReady;
    // Skip the startup song if the user picked one while the player was loading.
    const openLast = async () => {
      const entry = this.startEntry;
      if (entry && this.openSeq === opensBefore) await this.open(entry, false);
    };
    // Opened with a song: the last one would only flash by before it. If nothing comes of it, start as always.
    const opensSong = !!this.runtime?.opensSong;
    const cameToNothing = () => {
      if (!opensSong || this.openSeq !== opensBefore) return;
      if (this.place === 'song') this.go('home');
      void openLast();
    };
    if (!opensSong) await openLast();
    this.summaries.start();
    if (this.soundFonts.downloadPack && !this.store.get('welcomeDone')) this.soundsToOffer = true;
    void this.backup?.start().catch((e) => console.error('checking backups failed', e));
    if (this.runtime) void this.warnOutdatedClaude();
    void this.offerCrashReport();
    // Takes that a crash or a failed save left on disk go back to their songs.
    void this.rec?.recoverSpools().then((m) => m && this.notify(m));
    if (this.runtime) {
      const rt = this.runtime;
      $effect.root(() => {
        $effect(() => rt.report(this.runtimeState()));
      });
      // Commands are taken after the startup song so a queued open wins over "last song".
      rt.onCommands((opens, audio, control) => {
        for (const a of audio) void this.applyAudioCommand(a);
        // Playback and mixer commands act on the open song, so they wait for a queued open.
        void (async () => {
          if (opens.length) await this.handleCommands(opens);
          if (opens.length) cameToNothing();
          for (const c of control) {
            // One failing command mustn't take the rest down with it (or fail without a trace).
            try {
              if (c.cmd === 'playback') this.applyPlaybackCommand(c);
              else if (c.cmd === 'sharedEdit') this.applySharedEdit(c);
              else if (c.cmd === 'sharedNote') this.applySharedNote(c);
              else this.applyMixerCommand(c);
            } catch (e) {
              console.error(`runtime command ${c.cmd} failed`, e);
            }
          }
        })();
      });
      // The open shared song, for Claude (docs/09#shared-song): rewritten as it changes.
      let sharedTimer: ReturnType<typeof setTimeout> | null = null;
      let sharedShown: string | null = null;
      $effect.root(() => {
        $effect(() => {
          const cur = this.current;
          const song = this.songData;
          const seq = this.shared.conn?.doc?.seq ?? 0;
          const editable = this.shared.editable;
          void this.shared.notes;
          const claudeEdits = this.claudeEdits;
          const drafts = this.drafts.all;
          const lastDrafts = this.drafts.last;
          if (sharedTimer) clearTimeout(sharedTimer);
          sharedTimer = setTimeout(() => {
            if (cur?.source !== 'shared' || !song) {
              if (sharedShown) void rt.sharedClear?.().catch(() => {});
              sharedShown = null;
              return;
            }
            if (sharedShown && sharedShown !== cur.id) void rt.sharedClear?.().catch(() => {});
            sharedShown = cur.id;
            // While a draft is reviewed the score shows it: Claude still gets the band's song.
            const live = this.shared.live(cur.id) ?? (this.drafts.viewing(cur.id) ? null : song);
            if (!live) return;
            const notes = this.shared.notesForClaude(live);
            const draft = drafts[cur.id];
            const changes = draft && this.drafts.changes(cur.id);
            const file = {
              v: 1,
              id: cur.id,
              title: live.meta.title,
              seq,
              editable,
              song: live,
              notes,
              claudeEdits,
              ...(draft && changes ? { draft: draftForClaude(draft, changes) } : {}),
              ...(!draft && lastDrafts[cur.id] ? { lastDraft: lastDrafts[cur.id] } : {}),
              updatedAt: new Date().toISOString(),
            };
            void rt.sharedWrite?.(cur.id, JSON.stringify(file)).catch((e) => console.error('writing the shared song for Claude failed', e));
          }, 500);
        });
      });
      rt.onServerUpdated((v) => this.notify(`Updated the Claude server (MCP) to ${v}.`));
      // A .fretline double-clicked in the file manager, at launch or while running.
      rt.onOpenFiles?.((files) => void this.importFiles(files).then(cameToNothing));
      // The file may be gone, or the command too old.
      if (opensSong) setTimeout(cameToNothing, OPENS_SONG_MS);
      if (this.settings.updates.checkAtStartup) setTimeout(() => void this.checkForUpdates(false), UPDATE_CHECK_DELAY_MS);
    }
  }

  // ── Updates ────────────────────────────────────────────────────────────

  /** The browser build (no desktop shell): no Claude connection, no audio driver choice, songs in browser storage. */
  get inBrowser(): boolean {
    return !this.runtime;
  }

  /** Null in the browser build. */
  get updater(): UpdateBridge | null {
    return this.runtime ?? null;
  }

  /** Startup checks stay quiet unless there is an update; manual ones report every outcome. */
  async checkForUpdates(manual: boolean): Promise<void> {
    const up = this.updater;
    if (!up || this.updateStatus !== 'idle') return;
    this.updateStatus = 'checking';
    this.updateError = null;
    try {
      const info = await up.checkForUpdate();
      if (shouldOffer(info, this.settings.updates.skipVersion, manual)) this.update = info;
      else if (manual) this.notify(info ? 'Update skipped.' : `${PRODUCT_NAME} is up to date.`);
    } catch (e) {
      console.error(e);
      if (manual) this.updateError = String(e);
    } finally {
      this.updateStatus = 'idle';
    }
  }

  /** Download, save everything, then install and restart. Only returns if it didn't happen. */
  async installUpdate(): Promise<void> {
    const up = this.updater;
    if (!up || !this.update || this.updateStatus !== 'idle') return;
    this.updateStatus = 'installing';
    this.updateError = null;
    this.updateProgress = null;
    try {
      await runUpdate({
        blocker: () => this.restartBlocker(),
        download: () => up.downloadUpdate((p) => (this.updateProgress = p)),
        save: async () => {
          if (this.playing) this.player?.pause();
          this.flushView();
          await inTime(this.writeAll());
          if (!this.unsavedEdits) return true;
          return this.stashUnsaved() && !!(await inTime(this.store.stored?.(UNSAVED_KEY) ?? true));
        },
        install: () => up.installUpdate(),
      });
    } catch (e) {
      this.updateError = e instanceof Error ? e.message : String(e);
    } finally {
      this.updateStatus = 'idle';
    }
  }

  private restartBlocker(): string | null {
    if (this.rec && this.rec.status !== 'idle') return 'Stop the recording first, then press Update and restart again.';
    if (this.shared.unsentEdits)
      return 'Your last edits to a shared song haven’t reached the band yet. Update once they are through (check your connection).';
    if (this.rec?.unsaved) return 'Your last take isn’t saved yet. Save it again or discard it first.';
    return null;
  }

  /** Everything that waits to be written: what a closing window and a restart for an update save first. */
  private writeAll(): Promise<void> {
    return Promise.allSettled([
      this.flushSave(),
      this.endPractice(),
      this.rec?.flushDeletes(),
      // A take in progress is saved, not dropped, when the window closes.
      this.rec?.endTake(),
      this.backing?.flushSave(),
      this.backing?.flushDeletes(),
      this.shared.flushCache(),
    ]).then(() => {});
  }

  /** Hide the notice; `skip` also stops startup checks offering this version. */
  dismissUpdate(skip: boolean): void {
    const version = this.update?.version;
    this.update = null;
    this.updateError = null;
    if (skip && version) this.updateSettings((s) => (s.updates.skipVersion = version));
  }

  // ── MCP runtime (docs/09) ──────────────────────────────────────────────

  private runtimeState() {
    const cur = this.current;
    const tl = this.timeline;
    return {
      openSongId: cur && (cur.source === 'imported' || cur.source === 'shared') ? cur.id : null,
      position: tl ? positionOf(tl, this.songSections, this.bar) : null,
      playing: this.playing,
      practice: tl
        ? {
            speed: this.speed,
            loop: this.loop ? { firstBar: this.loop.firstBar + 1, lastBar: this.loop.lastBar + 1, enabled: this.loop.enabled } : null,
            metronome: this.settings.practice.metronome,
            countIn: this.settings.practice.countIn,
            trainer: this.trainer ? { speed: this.speed } : null,
          }
        : null,
      tracks: tl
        ? this.mixer.map((t) => ({
            index: t.index,
            name: t.name,
            mute: t.mute,
            solo: t.solo,
            volume: t.volume,
            pan: t.pan,
            reverb: t.reverb,
            ...(t.isPercussion ? { percussion: true } : {}),
          }))
        : null,
      reverb: tl ? this.reverbAmount : null,
      editor: this.editorState(),
      mode: this.mode,
      plan: planFile(this.proGating, this.account.pro),
    };
  }

  private editorState(): RuntimeState['editor'] {
    const cur = this.current;
    if (!this.editing || !cur || cur.source === 'builtin') return null;
    const c = this.editCaret;
    return {
      songId: cur.id,
      revision: this.saving?.base ?? this.songData?.meta.revision ?? 1,
      dirty: this.saveStatus !== 'saved',
      caret: c ? { trackId: c.trackId, bar: c.bar, beat: c.beat, string: c.string } : null,
      selection: this.editSelection,
    };
  }

  /** Null in the browser build: the MCP server needs the desktop app. */
  get claude(): ClaudeBridge | null {
    return this.runtime ?? null;
  }

  private async handleCommands(cmds: OpenCommand[]): Promise<void> {
    // Only the newest open matters; earlier ones would be replaced immediately.
    const cmd = cmds[cmds.length - 1];
    if (!cmd) return;
    await this.refreshLibrary();
    const entry = this.entries.find((e) => e.id === cmd.songId);
    if (!entry) return this.notify('Claude asked to open a song that is not in the library.');
    if (this.current?.id === entry.id && this.timeline && !this.initPending) {
      this.showSong();
      this.applyOpenCommand(cmd);
    } else {
      this.pendingCommand = cmd;
      await this.open(entry);
    }
    this.notify(`Opened ${entry.title} from Claude.`);
  }
  private pendingCommand: OpenCommand | null = null;

  /** Claude's set_sound: the app stays the only writer of settings.json. */
  async applyAudioCommand(cmd: AudioCommand): Promise<void> {
    const said: string[] = [];
    if (cmd.reverb !== undefined) {
      this.updateSettings((s) => (s.audio.reverb = cmd.reverb!));
      said.push(cmd.reverb ? `reverb ${Math.round(cmd.reverb * 100)} %` : 'reverb off');
    }
    if (cmd.soundFont !== undefined && cmd.soundFont !== this.settings.audio.soundFont) {
      await this.refreshSoundFonts();
      if (cmd.soundFont !== BUILTIN_SOUNDFONT && !this.soundFontFiles.some((f) => f.name === cmd.soundFont)) {
        this.notify(`Claude asked for ${soundFontLabel(cmd.soundFont)}, which isn't installed.`);
      } else {
        await this.setSoundFont(cmd.soundFont);
        said.push(`${soundFontLabel(cmd.soundFont)} sounds`);
      }
    }
    if (said.length) this.notify(`Claude set ${said.join(' and ')}.`);
  }

  /** Claude's control_playback: the same actions as the dock buttons, applied in a fixed order (play last). */
  applyPlaybackCommand(cmd: PlaybackCommand & { cmd?: string }): void {
    const tl = this.timeline;
    if (!tl || !this.player) return this.notify('Claude tried to control playback, but no song is open.');
    const said: string[] = [];
    if (cmd.speed !== undefined) {
      this.setSpeed(cmd.speed);
      said.push(`speed ${Math.round(this.speed * 100)} %`);
    }
    if (cmd.loop) {
      const l = cmd.loop;
      if (l.section !== undefined || l.fromBar !== undefined || l.toBar !== undefined) {
        const range = loopRange(tl, this.songSections, l);
        if (!range) this.notify(l.section !== undefined ? `Section "${l.section}" not found.` : 'No such bars to loop.');
        else {
          this.setLoop(range[0], range[1], l.enabled ?? !!this.loop?.enabled);
          said.push(`loop bars ${range[0] + 1}–${range[1] + 1}`);
        }
      } else if (l.enabled !== undefined && l.enabled !== !!this.loop?.enabled) {
        this.toggleLoop();
        said.push(l.enabled ? 'loop on' : 'loop off');
      }
    }
    if (cmd.seek) {
      const target = openTarget(tl, this.songSections, { songId: '', ...cmd.seek });
      if (target) this.seekBar(target.bar);
      else this.notify(`Section "${cmd.seek.section}" not found.`);
    }
    if (cmd.metronome !== undefined && cmd.metronome !== this.settings.practice.metronome) {
      this.toggleMetronome();
      said.push(cmd.metronome ? 'click on' : 'click off');
    }
    if (cmd.countIn !== undefined && cmd.countIn !== this.settings.practice.countIn) {
      this.toggleCountIn();
      said.push(cmd.countIn ? 'count-in on' : 'count-in off');
    }
    if (cmd.trainer !== undefined && cmd.trainer !== !!this.trainer) {
      this.toggleTrainer();
      if (!!this.trainer === cmd.trainer) said.push(cmd.trainer ? 'speed trainer on' : 'speed trainer off');
    }
    if (cmd.playing !== undefined && cmd.playing !== this.playing) {
      // Music never plays behind a page.
      if (cmd.playing) this.showSong();
      this.playPause();
      said.push(cmd.playing ? 'play' : 'pause');
    }
    if (said.length) this.notify(`Claude set ${said.join(', ')}.`);
  }

  /** Claude's set_mixer: mute, solo, volume, pan and reverb per track, and the song's reverb. */
  applyMixerCommand(cmd: MixerCommand): void {
    let changed = 0;
    for (const t of cmd.tracks) {
      if (!this.mixer[t.index]) continue;
      const { index, ...patch } = t;
      this.updateTrack(index, patch);
      changed++;
    }
    const said: string[] = [];
    if (cmd.reverb !== undefined) {
      this.setSongReverb(cmd.reverb);
      said.push(cmd.reverb ? `the song's reverb to ${Math.round(cmd.reverb * 100)} %` : "the song's reverb off");
    }
    if (changed) said.unshift(`the mix (${changed} track${changed === 1 ? '' : 's'})`);
    if (said.length) this.notify(`Claude changed ${said.join(' and ')}.`);
    else this.notify("Claude changed the mix, but those tracks aren't in the open song.");
  }

  private applyOpenCommand(cmd: OpenCommand): void {
    const tl = this.timeline;
    if (!tl) return;
    if (cmd.speed !== undefined) this.setSpeed(cmd.speed);
    const target = openTarget(tl, this.songSections, cmd);
    if (!target) return this.notify(`Section "${cmd.section}" not found.`);
    // `loop` selects the range; looping itself starts only when the user turns it on.
    if (target.loop) this.setLoop(target.loop[0], target.loop[1], !!this.loop?.enabled);
    this.seekBar(target.bar);
  }

  // ── Songs ──────────────────────────────────────────────────────────────

  private loadNewSongs(): NewSongs {
    const v = this.store.get('libraryNew') as Partial<NewSongs> | undefined;
    if (v && typeof v.since === 'number' && Array.isArray(v.opened)) {
      return { since: v.since, opened: v.opened.filter((x): x is string => typeof x === 'string') };
    }
    const fresh = { since: Date.now(), opened: [] };
    this.store.set('libraryNew', fresh);
    return fresh;
  }

  /** The song that is on its way (its id), until it is the current one. */
  private opening = $state<string | null>(null);
  /** Bumped by every open(); an open that resumes after a newer one started gives way to it. */
  private openSeq = 0;

  /** Load a song, and go to it; with `show` false only behind the page the user is on. */
  async open(entry: SongEntry, show = true): Promise<void> {
    const seq = ++this.openSeq;
    this.opening = entry.id;
    this.waitingFor = null;
    if (show) this.showSong();
    await this.playerReady;
    const p = this.player;
    if (!p || seq !== this.openSeq) return;
    // A take belongs to the song it is recorded on: it is stored there before anything of that song goes.
    if (this.rec && this.rec.status !== 'idle') {
      await this.rec.endTake();
      if (seq !== this.openSeq) return;
    }
    if (this.unsavedEdits) {
      await this.flushSave();
      if (seq !== this.openSeq) return;
      if (this.unsavedEdits) {
        this.opening = null;
        return this.keepUnsaved(entry);
      }
    }
    if (this.editing) await this.exitEdit(false);
    if (this.saving) await this.flushSave();
    if (seq !== this.openSeq) return;
    this.saving = null;
    if (this.playing) p.pause();
    const [stored] = await Promise.all([
      entry.source === 'shared' ? this.readShared(entry) : this.library.read(entry.id),
      this.store.load?.(`view.${entry.id}`),
    ]);
    if (seq !== this.openSeq) return;
    this.opening = null;
    if (!stored) {
      this.loadError = `Song ${entry.title} is no longer in the library.`;
      return;
    }
    if (this.parkedEditor?.songId !== entry.id) this.parkedEditor = null;
    if (this.drafts.reviewing && this.drafts.reviewing !== entry.id) this.drafts.reviewing = null;
    this.flushView();
    this.current = entry;
    this.opens++;
    this.saveError = null;
    if (entry.source === 'shared') this.shared.connect(entry.id);
    else this.shared.disconnect();
    this.remotePending = null;
    this.remoteDraw.cancel();
    this.hearWhenDrawn = null;
    this.loadError = null;
    this.diagnostics = [];
    this.score = null;
    this.timeline = null;
    this.mixer = [];
    this.programOverrides = {};
    this.store.set('lastSong', entry.id);
    if (this.isNew(entry)) {
      this.newSongs = markOpened(this.newSongs, entry.id, this.entries);
      this.store.set('libraryNew', this.newSongs);
    }

    const src = prepare(entry.format, stored.data);
    const song = src.kind === 'tex' ? src.song : undefined;
    this.songData = song ?? null;
    this.trainerOwn = {};
    this.songPractice = song ? { tempo: song.tempo, ...song.meta.practice } : null;
    // A shared song's summary goes by its offline copy (shared.svelte.ts), which may not be there.
    if (entry.source !== 'shared') this.summaries.opened(stored.entry, song);
    // Built-in demos aren't in the data dir, so the MCP server couldn't read their stats.
    this.recorder.openSong(entry.source === 'builtin' || src.kind === 'invalid' ? null : entry.id, song?.meta.revision);
    this.stopTrainer();
    this.passValid = false;
    this.syncPractice();
    // Don't carry the previous song's position or loop over, even if this one fails to load.
    this.loop = null;
    this.clock.sync(0, true);
    this.bar = 0;
    if (src.kind === 'invalid') {
      this.pendingCommand = null;
      this.diagnostics = src.diagnostics;
      this.loadError = 'This song does not pass validation.';
      return;
    }
    const view = this.viewState();
    this.goalBpm = view.goalBpm ?? null;
    // The mix of the outgoing song must not leak into this one's first MIDI.
    p.clearMix();
    this.songReverb = view.reverb ?? null;
    p.reverb = this.reverbAmount;
    this.speed = view.speed ?? 1;
    this.pageZoom = view.zoom ?? this.settings.display.zoom;
    this.stripZoom = view.stripZoom ?? null;
    // A song opened on stage gets its own fit.
    this.stageZoomManual = false;
    this.view = view.view ?? this.settings.display.defaultView;
    this.zoom = this.ownZoom();
    p.speed = this.speed;
    // The load below renders; setScale/setView would re-render the outgoing song twice first.
    p.configure(this.view, this.zoom);
    this.clock.setSpeed(this.speed);
    this.clock.sync(0, true);
    this.bar = 0;
    this.playStartTick = 0;
    this.initPending = true;
    this.songTrackRoles = null;
    this.songSections = src.kind === 'tex' && src.song ? src.song.sections.map((x) => ({ id: x.id, name: x.name })) : null;

    if (src.kind === 'tex') {
      this.diagnostics = src.diagnostics.filter((d) => d.severity !== 'info');
      const tracks = src.song?.tracks ?? [];
      this.songTrackRoles = tracks.map((t) => t.role);
      const firstMine = tracks.findIndex((t) => t.role === 'lead' || t.role === 'rhythm');
      this.loadedTracks = view.shown?.length ? view.shown : [Math.max(0, firstMine)];
      p.loadTex(src.tex, this.loadedTracks);
    } else if (!p.loadBytes(src.bytes, (this.loadedTracks = view.shown?.length ? view.shown : [0]))) {
      this.loadError = 'alphaTab could not read this file.';
    }
  }

  /** The open song has edits that can't be saved: another song would drop them, so it opens only if the user says so. */
  private keepUnsaved(next: SongEntry): void {
    this.pendingCommand = null;
    this.editWhenLoaded = false;
    this.notify(`${this.current?.title ?? 'This song'} has edits that couldn’t be saved, so it stays open.`, {
      label: `Open ${next.title} anyway`,
      run: () => {
        this.dropUnsaved();
        void this.open(next);
      },
    });
  }

  /** Forget the edits waiting to be saved (their song is gone, or the user gave them up). */
  private dropUnsaved(): void {
    if (this.saving?.timer) clearTimeout(this.saving.timer);
    this.saving = null;
    this.saveError = null;
  }

  private onScoreLoaded(s: LoadedScore): void {
    this.score = s;
    this.timeline = s.timeline;
    if (!this.initPending) {
      // A re-render after an edit (or a bandmate's change) made a new score and MIDI: put mutes, volumes and the loop back.
      if (this.editing || this.current?.source === 'shared') {
        // Names and sounds come from the new score (a track may be new or renamed).
        for (const t of s.tracks) {
          const m = this.mixer[t.index];
          if (m)
            Object.assign(m, {
              name: t.name || m.name,
              isPercussion: t.isPercussion,
              program: this.programOverrides[t.index] ?? t.program,
            });
        }
        this.mixer = [...this.mixer];
        this.rec?.apply();
        this.backing?.apply();
        this.applyMixer();
        this.applyLoop();
      }
      return;
    }
    this.initPending = false;
    const p = this.player!;
    const view = this.viewState();

    const roles = this.songRoles();
    const defaultMine = (i: number) => {
      const t = s.tracks[i]!;
      if (roles) return roles[i] === 'lead' || roles[i] === 'rhythm';
      return !t.isPercussion && t.program >= GUITAR_PROGRAMS.min && t.program <= GUITAR_PROGRAMS.max;
    };
    let shown = view.shown?.filter((i) => i < s.tracks.length) ?? [];
    if (!shown.length) {
      shown = s.tracks
        .filter((t) => defaultMine(t.index))
        .map((t) => t.index)
        .slice(0, 1);
      if (!shown.length) shown = [0];
    }
    // Sounds picked for songs whose file can't store them (imports, demos).
    this.programOverrides = { ...view.programs };
    const program = (t: { index: number; program: number; isPercussion: boolean }) =>
      t.isPercussion ? t.program : (this.programOverrides[t.index] ?? t.program);
    this.mixer = s.tracks.map((t) => ({
      index: t.index,
      name: t.name || `Track ${t.index + 1}`,
      isPercussion: t.isPercussion,
      mute: view.mute?.includes(t.index) ?? false,
      solo: view.solo?.includes(t.index) ?? false,
      volume: view.volume?.[t.index] ?? 1,
      mine: view.myTracks ? view.myTracks.includes(t.index) : defaultMine(t.index),
      shown: shown.includes(t.index),
      program: program(t),
      pan: view.pan?.[t.index] ?? p.songPan(t.index),
      reverb: view.reverbSend?.[t.index] ?? 1,
    }));
    p.setPrograms(this.programOverrides);
    this.myPartMuted = view.myPartMuted ?? false;
    this.applyMixer();
    void this.rec?.songLoaded();
    void this.backing?.songLoaded();
    if (shown.join() !== this.loadedTracks.join()) p.showTracks(shown);
    this.loop = view.loop && view.loop.lastBar < s.timeline.bars.length ? view.loop : null;
    this.applyLoop();
    if (this.pendingBar !== null) {
      this.seekBar(Math.min(this.pendingBar, s.timeline.bars.length - 1));
      this.pendingBar = null;
    }
    if (this.pendingCommand) {
      const cmd = this.pendingCommand;
      this.pendingCommand = null;
      this.applyOpenCommand(cmd);
    }
    if (this.editWhenLoaded) {
      this.editWhenLoaded = false;
      if (!this.editing) this.enterEdit(this.editTrackWhenLoaded);
      this.editTrackWhenLoaded = 0;
    }
  }

  /**
   * Edit a Guitar Pro, MusicXML or alphaTex song: convert it to Song JSON as a new library
   * song (the original stays as it is), open that and start editing.
   */
  async convertToEditable(entry: SongEntry): Promise<void> {
    if (this.converting) return;
    this.converting = true;
    try {
      const loaded = await this.library.read(entry.id);
      if (!loaded || entry.format === 'json') throw new Error('the song file could not be read');
      const bytes = typeof loaded.data === 'string' ? new TextEncoder().encode(loaded.data) : loaded.data;
      const { convertToSong } = await import('./library/convert.ts');
      const { song, warnings } = await convertToSong(entry.format, bytes, entry.title);
      song.meta.title = `${entry.title} (editable)`.slice(0, 120);
      const slug =
        song.meta.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'imported';
      const added = await this.library.add(`${slug}.json`, new TextEncoder().encode(JSON.stringify(song, null, 2) + '\n'));
      this.markOwnWrite(added.id);
      await this.refreshLibrary();
      this.editWhenLoaded = true;
      await this.open(this.entries.find((e) => e.id === added.id) ?? added);
      const kept = warnings.length
        ? ` Left out or changed: ${warnings.slice(0, 3).join('; ')}${warnings.length > 3 ? `; and ${warnings.length - 3} more` : ''}.`
        : '';
      this.notify(`Made an editable copy of ${entry.title}; the original is unchanged.${kept}`);
    } catch (e) {
      this.editWhenLoaded = false;
      this.notify(`Can’t make ${entry.title} editable: ${(e as Error).message}`);
    } finally {
      this.converting = false;
    }
  }
  private converting = false;

  /** Edit on an example song: add a copy to the library ("<title> (copy)") and edit that. */
  async copyExampleToEdit(title: string, song: Song): Promise<void> {
    if (await this.copyExample(title, song, true)) this.notify(`Editing a copy of ${title}; the demo stays as it was.`);
  }

  /** The open demo as a song of the user's own: takes can be recorded on that. */
  async copyDemoToRecord(): Promise<void> {
    if (this.current?.source === 'builtin' && this.songData) await this.copyExampleToRecord(this.current.title, this.songData);
  }
  /** Record on an example song: a copy in the library can hold takes. */
  private async copyExampleToRecord(title: string, song: Song): Promise<void> {
    if (await this.copyExample(title, song, false)) this.notify('Here’s a copy that can hold recordings. Press Record when you’re ready.');
  }

  /** Share on an example song: a copy in the library can be shared. */
  async copyDemoToShare(demo: SongEntry, card: ShareAsk['card']): Promise<void> {
    if ((await this.goToSong(demo)) && this.songData && (await this.copyExample(demo.title, this.songData, false)))
      this.openShare(this.current, { card });
  }

  /** Progress on an example song: a copy in the library keeps its practice. */
  async copyExampleToKeep(): Promise<void> {
    const demo = this.current;
    if (demo?.source !== 'builtin' || !this.songData) return;
    if (await this.copyExample(demo.title, this.songData, false))
      this.notify(`This copy of ${demo.title} is yours: your progress is kept.`);
  }

  private copyExample(title: string, song: Song, edit: boolean): Promise<boolean> {
    const copy = structuredClone($state.snapshot(song)) as Song;
    const { revision: _r, updatedBy: _u, editedBy: _e, ...meta } = copy.meta as Song['meta'] & Record<string, unknown>;
    copy.meta = { ...meta, title: `${title} (copy)`.slice(0, 120) } as Song['meta'];
    return this.addSong(copy, `Couldn’t copy ${title}`, { edit });
  }

  /** Create a blank Song JSON song from the New song dialog, open it and start editing. */
  async createSong(opts: NewSongOptions): Promise<void> {
    this.newSongOpen = false;
    await this.addSong(newSong(opts), 'Couldn’t create the song');
  }

  /** Add a Song JSON to the library and open it in the editor. False (and a message) on failure. */
  async addSong(
    song: Song,
    failure = 'Couldn’t add the song',
    { audioFrom, open = true, edit = true }: { audioFrom?: string; open?: boolean; edit?: boolean } = {},
  ): Promise<boolean> {
    const slug =
      song.meta.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'untitled';
    try {
      const entry = await this.library.add(`${slug}.json`, new TextEncoder().encode(JSON.stringify(song, null, 2) + '\n'));
      this.markOwnWrite(entry.id);
      const lost = audioFrom ? await this.copyAudio(audioFrom, entry.id) : null;
      if (lost) this.notify(`${song.meta.title} was copied without all its takes and backing tracks: ${lost}`);
      await this.refreshLibrary();
      if (!open) return true;
      this.editWhenLoaded = edit;
      await this.open(entry);
      return true;
    } catch (e) {
      this.editWhenLoaded = false;
      this.notify(`${failure}: ${(e as Error).message}`);
      return false;
    }
  }

  private programOverrides: Record<number, number> = {};

  private songRoles(): (string | undefined)[] | null {
    // Only Song JSON carries roles; the converter keeps track order.
    const cur = this.current;
    if (!cur || cur.format !== 'json') return null;
    return this.songTrackRoles;
  }
  private songTrackRoles: (string | undefined)[] | null = null;
  songSections: SectionRefs = null;

  /** Ids this app wrote recently: their change events are echoes, not outside edits. */
  private ownWrites = new Map<string, number>();
  private markOwnWrite(id: string): void {
    this.ownWrites.set(id, performance.now());
    this.backup?.noteChange();
  }

  private async onLibraryChanged(ids: string[]): Promise<void> {
    await this.refreshLibrary();
    const cur = this.current;
    if (!cur || cur.source === 'builtin' || cur.source === 'shared') return;
    if (!ids.includes('*') && !ids.includes(cur.id)) return;
    const own = this.ownWrites.get(cur.id);
    if (own !== undefined && performance.now() - own < 2000) return;
    const updated = this.entries.find((e) => e.id === cur.id);
    if (!updated) {
      this.notify(`${cur.title} was removed from the library.`);
      return;
    }
    if (this.editing) return this.onChangedWhileEditing(updated);
    // Edited outside the app (e.g. by Claude through the MCP server): reload in place.
    this.pendingBar = this.bar;
    const wasPlaying = this.playing;
    await this.open(updated, false);
    const by = this.songData?.meta.updatedBy === 'claude' ? ' by Claude' : '';
    this.notify(`${updated.title} was updated${by}${wasPlaying ? '; press Space to resume' : ''}.`, this.undoClaudeAction());
  }

  /** Toast action that puts back the revision before Claude's change, when the open song's newest revision is Claude's. */
  private undoClaudeAction(): { label: string; run: () => void } | undefined {
    const song = this.songData;
    const rev = song?.meta.revision ?? 1;
    if (song?.meta.updatedBy !== 'claude' || rev < 2 || !this.library.readRevision) return undefined;
    return { label: 'Undo', run: () => void this.restoreRevision(rev - 1) };
  }

  // ── Revision history (tab editor plan, E3) ───────────────────────────────

  historyOpen = $state(false);
  revisions = $state.raw<Revision[]>([]);

  get canShowHistory(): boolean {
    const cur = this.current;
    if (cur?.source === 'shared') return this.shared.state === 'online';
    return !!cur && cur.format === 'json' && cur.source === 'imported' && !!this.library.history && !!this.library.readRevision;
  }

  async openHistory(): Promise<void> {
    this.cloudBackup.schedule();
    const cur = this.current;
    const { place } = this;
    // Reading it takes a moment: not when the user has gone elsewhere since.
    const here = () => this.current?.id === cur?.id && this.place === place;
    if (cur?.source === 'shared') {
      if (!this.canShowHistory) return this.notify('A shared song’s history needs a connection.');
      if ((await this.shared.loadHistory()) && here()) this.historyOpen = true;
      return;
    }
    if (!cur || !this.canShowHistory) return this.notify(`Only your library’s ${PRODUCT_NAME} songs (Song JSON) keep a history.`);
    await this.flushSave();
    const revisions = await this.library.history!(cur.id);
    if (!here()) return;
    this.revisions = revisions;
    this.historyOpen = true;
  }

  /** One of `revisions` as a song, for the history to compare. */
  async songAtRevision(r: Revision): Promise<Song | undefined> {
    const cur = this.current;
    if (!cur) return undefined;
    const data = r.current ? (await this.library.read(cur.id))?.data : await this.library.readRevision!(cur.id, r.revision);
    return data === undefined ? undefined : songOf(prepare('json', data));
  }

  /** Make an earlier revision the newest one (a new revision, so the restore itself can be undone). */
  async restoreRevision(revision: number): Promise<boolean> {
    const cur = this.current;
    const lib = this.library;
    if (!cur || !lib.readRevision || !lib.saveSong) return false;
    try {
      await this.flushSave();
      const old = songOf(prepare('json', await lib.readRevision(cur.id, revision)));
      if (!old) throw new Error(`version ${revision} isn’t a valid song`);
      const base = await this.storedRevision(cur.id);
      if (base === null) throw new Error('the song is no longer in the library');
      this.markOwnWrite(cur.id);
      const next = await lib.saveSong(cur.id, JSON.stringify({ ...old, meta: withUserEdit(old.meta, base) }), base, false);
      this.markOwnWrite(cur.id);
      const song: Song = { ...old, meta: withUserEdit(old.meta, next) };
      if (this.historyOpen) this.revisions = (await lib.history?.(cur.id)) ?? [];
      if (this.editing && this.editor) {
        this.editor.replaceSong(song);
        this.songData = song;
        const st = this.saving;
        if (st) Object.assign(st, { base: next, saved: song, pending: null, squash: false });
        this.player?.renderEdit(editTex(song), [this.editTrack], 0);
        this.editCaret = this.editor.caret;
        this.syncEditState();
        this.saveStatus = 'saved';
      } else {
        this.pendingBar = this.bar;
        await this.refreshLibrary();
        await this.open(this.entries.find((e) => e.id === cur.id) ?? cur, false);
      }
      this.notify(`Restored version ${revision}.`);
      return true;
    } catch (e) {
      this.notify(`Couldn’t restore version ${revision}: ${(e as Error).message}`);
      return false;
    }
  }
  private pendingBar: number | null = null;

  async importFiles(files: FileList | (File | NamedSource)[]): Promise<void> {
    const list = Array.from(files);
    const failed: string[] = [];
    let last: SongEntry | null = null;
    const done: string[] = [];
    for (const file of list) {
      try {
        // A whole-library backup (browser build): restore it instead.
        if (isBackupName(file.name) && this.backup && file instanceof Blob) {
          await this.backup.restore(file);
          continue;
        }
        if (isBundleName(file.name)) {
          // Read in pieces: a bundle with many takes is gigabytes.
          const { entry, takes, clips } = await this.importBundle('read' in file ? file : blobSource(file));
          last = entry;
          const what = [
            takes ? (takes === 1 ? '1 take' : `${takes} takes`) : '',
            clips ? (clips === 1 ? '1 backing track' : `${clips} backing tracks`) : '',
          ]
            .filter(Boolean)
            .join(' and ');
          done.push(what ? `Imported ${entry.title} with ${what}.` : `Imported ${entry.title}.`);
          continue;
        }
        const tooLarge = songTooLarge(file.size);
        if (tooLarge) {
          failed.push(`${file.name}: ${tooLarge}`);
          continue;
        }
        const bytes = 'read' in file ? await file.read(0, file.size) : new Uint8Array(await file.arrayBuffer());
        const check = await checkImport(file.name, bytes);
        if (!check.ok) {
          failed.push(`${file.name}: ${check.reason}`);
          continue;
        }
        let entry = await this.library.add(file.name, bytes);
        this.markOwnWrite(entry.id);
        if (entry.format !== 'json' && check.title && check.title !== entry.title) {
          await this.library.rename(entry.id, check.title, check.artist);
          entry = { ...entry, title: check.title, artist: check.artist };
        }
        last = entry;
      } catch (e) {
        failed.push(`${file.name}: ${(e as Error).message}`);
      }
    }
    if (!failed.length && done.length === 1) this.notify(done[0]!);
    if (failed.length === 1) this.notify(`Can't import ${failed[0]}.`);
    else if (failed.length) {
      console.warn('Imports failed:\n' + failed.join('\n'));
      this.notify(
        `${failed.length} of ${list.length} files could not be imported: ${failed.map((f) => f.slice(0, f.indexOf(':'))).join(', ')}.`,
      );
    }
    await this.refreshLibrary();
    if (last) await this.open(last);
  }

  /**
   * Add a song bundle (`.fretline`) as a new library song, with its takes when it has
   * some. The song goes through the same import check as a plain file. If the takes
   * can't be written, the half-imported song is removed again.
   */
  private async importBundle(source: ByteSource): Promise<{ entry: SongEntry; takes: number; clips: number }> {
    const b = await openBundle(source);
    const name = importName(b.song);
    const check = await checkImport(name, b.song.bytes);
    if (!check.ok) throw new Error(check.reason);
    let entry = await this.library.add(name, b.song.bytes);
    this.markOwnWrite(entry.id);
    // The sharer may have renamed it outside the file.
    const named = nameFromBundle(b.song, entry);
    if (named) {
      await this.library.rename(entry.id, named.title, named.artist);
      entry = { ...entry, ...named };
    }
    const left: string[] = [];
    let takes = 0;
    let clips = 0;
    try {
      const backend = this.recorderBackend;
      if (b.takes && !backend) left.push('takes');
      else if (b.takes && backend) {
        for (const file of b.files) {
          // In pieces where the platform can (desktop): only a chunk is ever in memory.
          // Otherwise one take at a time, so memory holds the largest take.
          if (backend.openWrite) await streamInto(await backend.openWrite(entry.id, file), (on) => b.stream('recording', file, on));
          else await backend.write(entry.id, file, await b.readAudio(file));
        }
        await backend.write(entry.id, 'takes.json', new TextEncoder().encode(serializeTakes(b.takes)));
        takes = b.files.length;
      }
      const bk = this.backing?.backend;
      if (b.backing && !bk) left.push('backing tracks');
      else if (b.backing && bk) {
        for (const file of b.backingFiles) await streamInto(await bk.openWrite(entry.id, file), (on) => b.stream('backing', file, on));
        await bk.writeIndex(entry.id, serializeClips(b.backing));
        clips = b.backing.clips.length;
      }
    } catch (e) {
      await this.library.remove(entry.id).catch(() => {});
      throw new Error(`couldn't save its takes or backing tracks: ${(e as Error).message}`, { cause: e });
    }
    if (left.length) this.notify(`Imported ${entry.title}; its ${left.join(' and ')} were left out (this build can't store them).`);
    return { entry, takes, clips };
  }

  // ── Share (song bundles, docs/09#song-bundles) ────────────────────────

  /** What the Share window (components/share) is about, or null while it is closed. */
  share = $state.raw<ShareAsk | null>(null);
  /** The song's takes, grouped by track; empty while loading or if it has none. */
  shareTakes = $state<ShareTrack[]>([]);
  /** Take ids that go into the file. By default the active take of each track. */
  shareChosen = $state<Set<string>>(new Set());
  shareBusy = $state(false);
  /** The song's backing clips (docs/26), or null when it has none. */
  shareBacking = $state<{ clips: ClipsFile; bytes: number } | null>(null);
  /** Whether the bundle carries the backing audio. On by default. */
  shareWithBacking = $state(true);

  /** Number and size of the ticked takes. */
  get shareSummary(): { count: number; bytes: number; total: number } {
    let count = 0;
    let bytes = 0;
    let total = 0;
    for (const t of this.shareTakes)
      for (const k of t.takes) {
        total++;
        if (this.shareChosen.has(k.take.id)) {
          count++;
          bytes += k.bytes;
        }
      }
    return { count, bytes, total };
  }

  /** Tick the active takes (`'active'`), every take (`'all'`) or none. */
  shareSelect(which: 'active' | 'all' | 'none'): void {
    const ids = new Set<string>();
    for (const t of this.shareTakes)
      for (const k of t.takes) if (which === 'all' || (which === 'active' && k.take.id === t.active)) ids.add(k.take.id);
    this.shareChosen = ids;
  }

  shareToggle(id: string, on: boolean): void {
    const next = new Set(this.shareChosen);
    if (on) next.add(id);
    else next.delete(id);
    this.shareChosen = next;
  }

  /** Open the Share window for a song: any song, each way to share it says what it needs first. */
  openShare(entry: SongEntry | null = this.current, ask: Omit<ShareAsk, 'entry'> = { card: 'band' }): void {
    if (!entry) return this.notify('Open a song first, then share it.');
    this.shared.asked(entry.id);
    this.share = { ...ask, entry };
    this.shareTakes = [];
    this.shareChosen = new Set();
    this.shareBacking = null;
    this.shareWithBacking = true;
    if (entry.source === 'imported') void this.readForShare(entry);
  }

  /** Whether a song can be saved as one file here. */
  get canSaveBundle(): boolean {
    return savesBundles(this.library);
  }

  /** The takes and backing audio that can go into the file, with their sizes. */
  private async readForShare(entry: SongEntry): Promise<void> {
    const stale = () => this.share?.entry?.id !== entry.id;
    void this.readBacking(entry.id).then((clips) => {
      if (clips?.clips.length && !stale()) this.shareBacking = { clips, bytes: clipsBytes(clips) };
    });
    const takes = await this.readTakes(entry.id).catch(() => null);
    if (!takes || stale()) return;
    const sizes = await this.recorderBackend?.sizes?.(entry.id).catch(() => null);
    const names = await this.trackNames(entry);
    const tracks: ShareTrack[] = Object.entries(takes.tracks).map(([key, tt]) => ({
      key,
      name: names.get(key) ?? (key.startsWith('#') ? `Track ${Number(key.slice(1)) + 1}` : key),
      active: tt.active,
      takes: tt.takes.map((take) => ({ take, bytes: sizes?.[take.file] ?? takeBytes(take) })),
    }));
    if (stale()) return;
    this.shareTakes = tracks;
    this.shareSelect('active');
  }

  /** Track keys → names. Empty when the song's tracks aren't at hand. */
  private async trackNames(entry: SongEntry): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    try {
      if (this.current?.id === entry.id && this.songData) {
        for (const m of this.mixer) out.set(trackKey(this.songData.tracks[m.index]?.id, m.index), m.name);
      } else if (entry.format === 'json') {
        const read = await this.library.read(entry.id);
        const text = typeof read?.data === 'string' ? read.data : new TextDecoder().decode(read?.data);
        const tracks = (JSON.parse(text) as { tracks?: { id?: string; name?: string }[] }).tracks ?? [];
        tracks.forEach((t, i) => t.name && out.set(trackKey(t.id, i), t.name));
      }
    } catch {
      /* the window falls back to "Track N" */
    }
    return out;
  }

  private async readBacking(songId: string): Promise<ClipsFile | null> {
    const bytes = await this.backing?.backend.read(songId, 'clips.json').catch(() => null);
    return bytes ? parseClips(new TextDecoder().decode(bytes)) : null;
  }

  private async readTakes(songId: string): Promise<TakesFile | null> {
    const bytes = await this.recorderBackend?.read(songId, 'takes.json');
    return bytes ? parseTakes(new TextDecoder().decode(bytes)) : null;
  }

  /**
   * Save the Share window's song, with the ticked takes, to the export folder (a download in the
   * browser). The desktop app has the Rust side stream the zip from the files on disk; the takes'
   * audio never passes through the webview, and a failure is a message, not a crash.
   */
  async shareSong(): Promise<void> {
    const entry = this.share?.entry;
    if (!entry || this.shareBusy) return;
    this.shareBusy = true;
    try {
      // The open song may have editor changes waiting for autosave.
      if (this.current?.id === entry.id) await this.flushSave();
      const fallback = { json: 'song.json', atex: 'source.atex', gp: 'source.gp', musicxml: 'source.musicxml' }[entry.format];
      const fileName = entry.fileName ?? fallback;
      const meta = { fileName, title: entry.title, artist: entry.artist, tags: entry.tags };
      let takes = await this.readTakes(entry.id);
      takes = takes && this.shareChosen.size ? keepTakes(takes, this.shareChosen) : null;
      // The open song's clip edits may be waiting for their debounced save.
      if (this.current?.id === entry.id) await this.backing?.flushSave();
      let clips = this.shareWithBacking ? await this.readBacking(entry.id) : null;
      if (!clips?.clips.length) clips = null;
      let where: string;
      let count = 0;
      if (this.library.shareBundle) {
        const files = takes ? takeFiles(takes) : [];
        count = files.length;
        where = await this.library.shareBundle({
          id: entry.id,
          songName: songFileName(fileName),
          manifest: manifestText(bundleManifest({ ...meta, bytes: new Uint8Array() }, files.length, new Date(), clips?.clips.length ?? 0)),
          takesJson: takes && files.length ? serializeTakes(takes) : null,
          files,
          backingJson: clips ? serializeClips(clips) : null,
          backingFiles: clips ? clipFiles(clips) : [],
          fileName: bundleFileName(entry.title),
          folder: this.settings.recording.exportFolder,
        });
      } else {
        const built = await this.bundleInMemory(entry, takes, clips);
        where = await this.library.saveBundle!(bundleFileName(entry.title), built.bytes, this.settings.recording.exportFolder);
        count = built.takes;
      }
      this.share = null;
      const n = clips?.clips.length ?? 0;
      const what =
        (count ? `with ${count === 1 ? '1 take' : `${count} takes`}` : 'without takes') +
        (n ? ` and ${n === 1 ? '1 backing track' : `${n} backing tracks`}` : '');
      const backend = this.recorderBackend;
      this.notify(
        `Saved ${entry.title} ${what}: ${where}`,
        // A path means a folder to show; the browser build downloads and returns just the name.
        /[\\/]/.test(where) && backend ? { label: 'Show', run: () => void backend.reveal(where).catch(() => {}) } : undefined,
      );
    } catch (e) {
      this.notify(`Couldn't share ${entry.title}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.shareBusy = false;
    }
  }

  /** The song whose tags are being edited (components/TagsDialog.svelte). */
  tagsEntry = $state.raw<SongEntry | null>(null);

  exportBusy = $state(false);

  /** Open the Share window at "For another app". Any song can be exported: your own, shared ones and demos, whatever the plan. */
  openExport(entry: SongEntry | null = this.current): void {
    if (!entry) return this.notify('Open a song first, then export it.');
    if (this.library.saveExport) this.openShare(entry, { card: 'apps' });
  }

  /** Write the Share window's song as another program's file to the export folder (a download in the browser). */
  async exportSong(kind: ExportKind): Promise<void> {
    const entry = this.share?.entry;
    if (!entry || this.exportBusy || !this.library.saveExport) return;
    this.exportBusy = true;
    try {
      const shared = entry.source === 'shared';
      // The open song may have editor changes waiting for autosave.
      if (!shared && this.current?.id === entry.id) await this.flushSave();
      if (shared && !this.shared.live(entry.id) && !(await this.shared.cached(entry.id)))
        throw new Error('it was never opened on this device. Open it once while online first');
      const stored = shared ? await this.readShared(entry) : await this.library.read(entry.id);
      if (!stored) throw new Error('it is no longer in the library');
      const { buildSongExport } = await import('./library/exportSong.ts');
      const out = await buildSongExport(entry, stored.data, kind);
      const where = await this.library.saveExport(out.fileName, out.bytes, this.settings.recording.exportFolder);
      this.share = null;
      const backend = this.recorderBackend;
      this.notify(
        `Saved ${entry.title}: ${where}.${out.warnings.length ? ` ${out.warnings.join('. ')}.` : ''}`,
        /[\\/]/.test(where) && backend ? { label: 'Show', run: () => void backend.reveal(where).catch(() => {}) } : undefined,
      );
    } catch (e) {
      this.notify(`Couldn't export ${entry.title}: ${e instanceof Error ? e.message : String(e)}.`);
    } finally {
      this.exportBusy = false;
    }
  }

  /**
   * A song bundle built in memory (browser build): the song with `takes` and `clips`. A take or
   * clip whose audio is gone is left out rather than failing the bundle.
   */
  private async bundleInMemory(
    entry: SongEntry,
    takes: TakesFile | null,
    clips: ClipsFile | null,
  ): Promise<{ bytes: Uint8Array; takes: number; backing: number }> {
    const fallback = { json: 'song.json', atex: 'source.atex', gp: 'source.gp', musicxml: 'source.musicxml' }[entry.format];
    const meta = { fileName: entry.fileName ?? fallback, title: entry.title, artist: entry.artist, tags: entry.tags };
    const read = await this.library.read(entry.id);
    if (!read) throw new Error('it is no longer in the library');
    const bytes = typeof read.data === 'string' ? new TextEncoder().encode(read.data) : read.data;
    const audio = new Map<string, Uint8Array>();
    if (takes && this.recorderBackend)
      for (const [key, track] of Object.entries(takes.tracks))
        for (const t of track.takes) {
          const wav = audio.get(t.file) ?? (await this.recorderBackend.read(entry.id, t.file));
          if (wav) audio.set(t.file, wav);
          else takes = removeTake(takes, key, t.id).file;
        }
    let backing: BundleContent['backing'] = null;
    if (clips && this.backing) {
      const files = new Map<string, Uint8Array>();
      const kept = [];
      for (const c of clips.clips) {
        const data = files.get(c.file) ?? (await this.backing.backend.read(entry.id, c.file));
        if (!data) continue;
        files.set(c.file, data);
        const peaks = c.peaks ? await this.backing.backend.read(entry.id, c.peaks).catch(() => null) : null;
        if (peaks) files.set(c.peaks, peaks);
        kept.push(c);
      }
      if (kept.length) backing = { clips: { ...clips, clips: kept }, files };
    }
    const out = buildBundle({ song: { ...meta, bytes }, takes: takes && audio.size ? takes : null, audio, backing });
    return { bytes: out, takes: audio.size, backing: backing?.clips.clips.length ?? 0 };
  }

  /** Backup (library/backupSession.svelte.ts): a song as a bundle, with all its takes and backing tracks when `withAudio`. */
  async backupBundle(entry: SongEntry, withAudio: boolean): Promise<{ bytes: Uint8Array; takes: number; backing: number }> {
    if (this.current?.id === entry.id) {
      await this.flushSave();
      await this.backing?.flushSave();
    }
    const takes = withAudio ? await this.readTakes(entry.id).catch(() => null) : null;
    const clips = withAudio ? await this.readBacking(entry.id).catch(() => null) : null;
    return this.bundleInMemory(entry, takes, clips?.clips.length ? clips : null);
  }

  /** The files of a song's takes and backing tracks. */
  async audioFiles(songId: string): Promise<string[]> {
    const takes = await this.readTakes(songId).catch(() => null);
    const clips = await this.readBacking(songId);
    return [...(takes ? takeFiles(takes) : []), ...(clips?.clips.map((c) => c.file) ?? [])];
  }

  /** Restore one song bundle from a backup as a new library song. */
  async restoreBundle(bytes: Uint8Array): Promise<{ entry: SongEntry; takes: number; clips: number }> {
    return this.importBundle(bytesSource(bytes));
  }

  /** What the open song is called now: a file that isn't ours keeps its old title inside after a rename. */
  get songTitle(): string {
    return (this.editSong ?? this.songData)?.meta.title || this.current?.title || this.score?.title || '';
  }
  get songArtist(): string {
    const song = this.editSong ?? this.songData;
    return (song ? song.meta.artist : this.current?.artist || this.score?.artist) ?? '';
  }

  /** Rename a library song (any format; bundled examples are read-only). */
  async renameSong(entry: SongEntry, title: string): Promise<void> {
    const t = title.trim().slice(0, 120);
    if (!t || t === entry.title || entry.source === 'builtin') return;
    const open = () => this.current?.id === entry.id;
    try {
      if (open() && entry.format === 'json' && entry.source === 'imported') {
        // The editor holds its own copy of the song: rename it there, or its next save puts the old title back.
        if (this.editing) this.runEdit({ kind: 'songInfo', info: { title: t } });
        await this.flushSave();
      }
      // The artist as stored now: the list may be older than the last edit.
      const stored = await this.library.read(entry.id);
      this.markOwnWrite(entry.id);
      await this.library.rename(entry.id, t, stored ? stored.entry.artist : entry.artist);
      this.markOwnWrite(entry.id);
      if (open() && !this.editing) await this.adoptStored(entry.id);
    } catch (e) {
      this.notify(`Couldn't rename ${entry.title}: ${(e as Error).message}`);
      return;
    }
    if (this.current?.id === entry.id) this.current = { ...this.current, title: t };
    await this.refreshLibrary();
  }

  /**
   * The open song's details (title, tags, a track's sound) and revision changed on disk, not its
   * notes: the next edit session starts from them, or its first save would put the old ones back.
   */
  private async adoptStored(id: string): Promise<void> {
    const stored = await this.library.read(id);
    const song = stored?.entry.format === 'json' ? songOf(prepare('json', stored.data)) : undefined;
    if (!song || !this.songData || this.editing || this.current?.id !== id) return;
    const sound = new Map(song.tracks.map((t) => [t.id, t.instrument]));
    const tracks = this.songData.tracks.map((t) => (sound.has(t.id) ? { ...t, instrument: sound.get(t.id) } : t)) as Song['tracks'];
    this.songData = { ...this.songData, meta: song.meta, tracks };
    if (this.saving?.id === id) this.saving.base = song.meta.revision ?? 1;
  }

  /** Replace a Fretline song's tags. Not a history entry (the edit is squashed), like a rename. */
  async setSongTags(entry: SongEntry, tags: string[]): Promise<void> {
    if (entry.source !== 'imported' || entry.format !== 'json' || !this.library.saveSong) return;
    if (this.editing && this.current?.id === entry.id) return this.notify('Leave Edit mode before changing this song’s tags.');
    try {
      if (this.current?.id === entry.id) await this.flushSave();
      const stored = await this.library.read(entry.id);
      if (!stored) throw new Error('the song is gone');
      const text = typeof stored.data === 'string' ? stored.data : new TextDecoder().decode(stored.data);
      const song = JSON.parse(text) as { meta: { tags?: string[]; revision?: unknown } };
      const same = JSON.stringify(song.meta.tags ?? []) === JSON.stringify(tags);
      if (same) return;
      if (tags.length) song.meta.tags = tags;
      else delete song.meta.tags;
      const base = typeof song.meta.revision === 'number' && song.meta.revision >= 1 ? song.meta.revision : 1;
      this.markOwnWrite(entry.id);
      await this.library.saveSong(entry.id, JSON.stringify(song, null, 2) + '\n', base, true);
      if (this.current?.id === entry.id) await this.adoptStored(entry.id);
    } catch (e) {
      this.notify(`Couldn't change tags on ${entry.title}: ${(e as Error).message}`);
      return;
    }
    await this.refreshLibrary();
  }

  /** Sort All songs; the order it has already turns round. */
  setLibrarySort(sort: LibrarySort, turn = false): void {
    this.updateSettings(({ library }) => {
      library.reverse = turn && library.sort === sort && !library.reverse;
      library.sort = sort;
    });
  }

  async removeSong(entry: SongEntry): Promise<void> {
    // Undo should bring back the last edits too.
    if (this.saving?.id === entry.id) await this.flushSave();
    // And the take that is being recorded on it.
    if (this.current?.id === entry.id) await this.rec?.endTake();
    this.markOwnWrite(entry.id);
    let undo: (() => Promise<void>) | undefined;
    try {
      undo = await this.library.remove(entry.id);
    } catch (e) {
      this.notify(`Couldn't remove ${entry.title}: ${(e as Error).message}`);
      return;
    }
    if (this.saving?.id === entry.id) this.dropUnsaved();
    await this.refreshLibrary();
    // Don't leave a deleted song on screen.
    const wasOpen = this.current?.id === entry.id;
    if (wasOpen && this.entries[0]) await this.open(this.entries[0], false);
    if (!undo) return;
    const restore = undo;
    this.notify(`Moved ${entry.title} to the trash.`, {
      label: 'Undo',
      run: () => {
        this.markOwnWrite(entry.id);
        restore()
          .then(() => this.refreshLibrary())
          .then(() => {
            const back = this.entries.find((e) => e.id === entry.id);
            if (wasOpen && back) return this.open(back, false);
          })
          .catch((e: Error) => this.notify(`Couldn't restore ${entry.title}: ${e.message}`));
      },
    });
  }

  pickFile(): void {
    if (!this.fileInput) {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = '.gp,.gp3,.gp4,.gp5,.gpx,.musicxml,.xml,.mxl,.atex,.json,.fretline' + (this.backup ? ',.fretline-backup' : '');
      input.onchange = () => input.files && void this.importFiles(input.files);
      this.fileInput = input;
    }
    this.fileInput.value = '';
    this.fileInput.click();
  }

  // ── Transport ──────────────────────────────────────────────────────────

  /** Song tick under the visual cursor. */
  currentTick(): number {
    const tl = this.timeline;
    if (!tl) return 0;
    return msToTick(tl, this.clock.now());
  }

  playPause(): void {
    const p = this.player;
    if (!p || !this.score) return;
    // The Play button waits for the sounds; Space would otherwise show "playing" in silence.
    if (this.soundFontFailed)
      return this.notify(this.soundsProblem.text, { label: this.soundsProblem.label, run: () => this.retrySounds() });
    if (!this.soundFontReady) return this.notify('The sounds are still loading. Try again in a moment.');
    // The take that is on its way plays the song itself, and only it.
    if (this.rec?.status === 'starting') return;
    // The first moment of a take: the player has not said yet that it plays, and Play would start it once more.
    if (!this.playing && this.rec?.status === 'recording') return void this.rec.finish();
    if (this.playing) p.pause();
    else this.play(p);
  }
  private play(p: AlphaTabPlayer): void {
    p.settle();
    const c = this.editing ? this.editCaret : null;
    const from = c ? p.beatTick(this.editTrack, c.bar, c.beat) : null;
    if (from !== null) p.seekTick(from);
    // alphaTab reports a seek one tick late: starting where Stop went back to is not a new start.
    const at = p.tickPosition;
    if (Math.abs(at - this.playStartTick) > 2) this.playStartTick = at;
    p.play();
  }
  /** The song for the take that is recorded: this never pauses, whatever the player last said. */
  playTake(): void {
    if (this.player) this.play(this.player);
  }

  stop(): void {
    const p = this.player;
    if (!p) return;
    if (this.settings.practice.returnToStart) {
      p.pause();
      this.seekTick(this.playStartTick);
    } else {
      p.stop();
    }
  }

  /** The timeline for a command that goes to a place in the song: right after an edit, its MIDI has to be made first. */
  private settledTimeline(): Timeline | null {
    this.player?.settle();
    return this.timeline;
  }

  seekTick(tick: number): void {
    const p = this.player;
    const tl = this.timeline;
    if (!p || !tl) return;
    p.seekTick(tick);
    this.clock.sync(tickToMs(tl, tick), true);
    this.bar = barIndexAtTick(tl, tick);
    this.passValid = false;
    if (!this.playing) this.playStartTick = tick;
  }

  seekBar(index: number): void {
    const tl = this.settledTimeline();
    if (!tl || !tl.bars.length) return;
    const bar = tl.bars[clamp(index, [0, tl.bars.length - 1])]!;
    this.seekTick(bar.startTick);
  }

  /** Back to the start: of the loop or the song. A take ends with it, and the start is where that began. */
  backToStart(): void {
    const rec = this.rec;
    if (rec && rec.status !== 'idle') return void rec.finish(true);
    this.seekBar(this.loop?.enabled ? this.loop.firstBar : 0);
  }

  stepBar(delta: number): void {
    const tl = this.settledTimeline();
    if (!tl) return;
    const ms = this.clock.now();
    const i = barIndexAtTick(tl, msToTick(tl, ms));
    const bar = tl.bars[i];
    if (delta < 0 && bar && ms - bar.startMs > PREV_BAR_GRACE_MS * this.speed) this.seekBar(i);
    else this.seekBar(i + delta);
  }

  stepSection(delta: number): void {
    const tl = this.settledTimeline();
    if (!tl || !tl.sections.length) return this.stepBar(delta);
    const ms = this.clock.now();
    const bar = tl.bars[barIndexAtTick(tl, msToTick(tl, ms))]!;
    let si = bar.sectionIndex;
    if (delta < 0) {
      const start = tl.bars[tl.sections[si]?.firstBar ?? 0]!;
      if (si >= 0 && ms - start.startMs > PREV_BAR_GRACE_MS * this.speed) return this.seekBar(start.index);
      si = Math.max(0, si - 1);
    } else {
      si = Math.min(tl.sections.length - 1, si + 1);
    }
    this.seekBar(tl.sections[si]!.firstBar);
  }

  setSpeed(value: number, source: 'user' | 'trainer' = 'user'): void {
    const from = this.speed;
    this.speed = Math.round(clamp(value, SPEED_RANGE) * 100) / 100;
    if (this.player) this.player.speed = this.speed;
    this.clock.setSpeed(this.speed);
    // Takes play only at 100 %: the synth fills in at other speeds.
    if ((from === 1) !== (this.speed === 1)) {
      this.rec?.apply();
      this.backing?.apply();
    }
    this.saveView();
    if (source === 'trainer') {
      this.recorder.speedChanged(from, this.speed, 'trainer');
    } else if (this.trainer && this.trainerCfg && this.speed !== from) {
      // A manual change while training: carry on from the new speed.
      this.trainer = initialState(this.trainerCfg, this.speed);
      this.trainerSpeedPending = null;
    }
  }

  /** Effective BPM at the cursor. */
  effectiveBpm(): number {
    const tl = this.timeline;
    const bar = tl?.bars[this.bar];
    if (!tl || !bar) return 0;
    return Math.round(tempoAtTick(tl, bar.startTick) * this.speed);
  }

  // ── Loop ───────────────────────────────────────────────────────────────

  setLoop(firstBar: number, lastBar: number, enabled = true): void {
    this.loop = { firstBar: Math.min(firstBar, lastBar), lastBar: Math.max(firstBar, lastBar), enabled };
    this.applyLoop();
    this.saveView();
  }

  /**
   * Select a section as the loop range and go to it. Looping turns on only when asked
   * (`enable`, e.g. Claude's open command with loop); otherwise it keeps its current state.
   */
  loopSection(sectionIndex: number, enable = false): void {
    const s = this.settledTimeline()?.sections[sectionIndex];
    if (!s) return;
    // A repeated section ("Riff ×4") loops one pass: same music, quicker restart.
    this.setLoop(s.firstBar, s.firstBar + s.repeatBars - 1, enable || !!this.loop?.enabled);
    this.seekBar(s.firstBar);
  }

  /** Where the parts of the song are picked. */
  private get partsAt(): string {
    return this.mode === 'tracks' ? 'over the lanes' : 'at the bottom';
  }

  toggleLoop(): void {
    const tl = this.timeline;
    if (!tl) return;
    if (this.loop) {
      this.loop = { ...this.loop, enabled: !this.loop.enabled };
      this.applyLoop();
      this.saveView();
      return;
    }
    // Looping never starts on its own: a range has to be selected first.
    this.notify(`Pick bars to loop first: pick a part ${this.partsAt}, or drag across bars in the tab.`);
  }

  /**
   * Ask Claude (Ctrl+Shift+C): save, then copy a prompt that names the song and the selected bars
   * and tells Claude to read them with get_selection. The user pastes it into Claude and adds the ask.
   */
  async askClaude(): Promise<void> {
    const ed = this.editor;
    const cur = this.current;
    if (!ed || !cur) return;
    if (!this.claude) {
      this.notify(`Ask Claude needs the desktop app (Claude reads the selection through ${PRODUCT_NAME}’s MCP server).`);
      return;
    }
    const r = this.editSelection;
    if (!r) {
      this.notify('Select some beats first (Shift+arrows or Ctrl+A), then press Ctrl+Shift+C.');
      return;
    }
    await this.flushSave();
    const bars = writtenBars(ed.song);
    const where = (bar: number) => `${bars[bar]?.sectionName ?? '?'} bar ${(bars[bar]?.sectionBar ?? 0) + 1}`;
    const track = ed.song.tracks.find((t) => t.id === r.trackId)?.name ?? r.trackId;
    const span = r.from.bar === r.to.bar ? where(r.from.bar) : `${where(r.from.bar)} to ${where(r.to.bar)}`;
    const prompt =
      `In ${PRODUCT_NAME}, I've selected ${span} on the ${track} track of "${ed.song.meta.title}" in the tab editor. ` +
      'Read it with get_selection, then: ';
    try {
      await navigator.clipboard.writeText(prompt);
      this.notify('Copied a prompt for Claude. Paste it in Claude and finish the sentence with what you want.');
    } catch {
      this.notify('Couldn’t copy to the clipboard.');
    }
  }

  /** Open Harmonize on the caret's track and the selection (docs/21). Experimental, so off unless Settings says so. */
  openHarmonize(): void {
    const ed = this.editor;
    if (!ed) return;
    if (!this.settings.display.harmonize) {
      this.notify('Harmonize is experimental: turn it on in Settings → Advanced.');
      return;
    }
    const t = ed.song.tracks.find((x) => x.id === ed.caret.trackId);
    if (t?.kind !== 'guitar' && t?.kind !== 'bass') {
      this.notify('Harmonize needs a guitar or bass track: move the caret onto one first.');
      return;
    }
    this.harmonizeOpen = true;
  }

  /**
   * Write the harmony the dialog asked for, as one undo step. Returns the outcome, or null when the
   * song refused it (the reason is shown). `refine` also copies the prompt for Claude.
   */
  async applyHarmonize(req: HarmonizeRequest, refine: boolean): Promise<boolean> {
    const ed = this.editor;
    if (!ed) return false;
    const { harmonize, refinePrompt } = await import('./editor/harmonize.ts');
    if (this.editor !== ed) return false;
    let out;
    try {
      out = harmonize(ed.song, req);
    } catch (e) {
      if (e instanceof EditError) {
        this.notify(e.message);
        return false;
      }
      throw e;
    }
    const before = ed.song;
    this.runEdit({ kind: 'harmonize', song: out.song, firstChangedBar: out.firstChangedBar, message: out.message });
    if (ed.song === before) return false;
    const undo = this.undoLast(ed);
    if (!refine) this.notify(out.message, undo);
    else {
      if (!this.claude)
        this.notify(`Refine with Claude needs the desktop app (Claude reads the song through ${PRODUCT_NAME}’s MCP server).`, undo);
      else {
        await this.flushSave();
        try {
          await navigator.clipboard.writeText(refinePrompt(before, out, req));
          this.notify('Harmony written. Copied a prompt for Claude: paste it in Claude to refine it.', undo);
        } catch {
          this.notify('Harmony written, but I couldn’t copy the prompt to the clipboard.', undo);
        }
      }
    }
    return true;
  }

  /** Loop written bars (the editor's selection): their first pass in playing order. */
  loopWritten(first: number, last: number): void {
    const bars = this.timeline?.bars;
    if (!bars) return;
    const a = bars.findIndex((b) => b.masterBarIndex === first);
    const b = a < 0 ? -1 : bars.findIndex((b, i) => i >= a && b.masterBarIndex === last);
    if (a < 0 || b < 0) return;
    this.setLoop(a, b, true);
    this.notify(a === b ? `Looping bar ${first + 1}.` : `Looping bars ${first + 1}–${last + 1}.`);
  }

  setLoopStart(bar = this.bar): void {
    const end = this.loop ? Math.max(this.loop.lastBar, bar) : bar;
    this.setLoop(bar, end, this.loop?.enabled ?? false);
  }

  setLoopEnd(bar = this.bar): void {
    const start = this.loop ? Math.min(this.loop.firstBar, bar) : bar;
    this.setLoop(start, bar, this.loop?.enabled ?? false);
  }

  /** "Count in before each pass": the count-in is on, and on for every pass. */
  get countsEachPass(): boolean {
    return this.settings.practice.countIn && this.settings.practice.loopCountIn === 'everyPass';
  }
  /** Off puts back what was there; a count-in that was on all the time stays, before the first pass. */
  setCountsEachPass(on: boolean): void {
    const { countIn, loopCountIn } = this.settings.practice;
    if (on === this.countsEachPass) return;
    const to = on
      ? { countIn: true, loopCountIn: 'everyPass' as const }
      : (this.countedBefore ?? { countIn, loopCountIn: 'firstPass' as const });
    if (to.countIn !== countIn) this.toggleCountIn();
    if (to.loopCountIn !== loopCountIn) this.setLoopCountIn(to.loopCountIn);
    this.countedBefore = on ? { countIn, loopCountIn } : null;
  }
  /** The count-in as it was before "Count in before each pass" was turned on. */
  private countedBefore: Pick<Settings['practice'], 'countIn' | 'loopCountIn'> | null = null;

  clearLoop(): void {
    this.loop = null;
    this.applyLoop();
    this.saveView();
  }

  private applyLoop(): void {
    const p = this.player;
    const tl = this.timeline;
    if (!p || !tl) return;
    this.passValid = false;
    const l = this.loopSuspended ? null : this.loop;
    p.setLoop(l && l.enabled ? barRange(tl, l.firstBar, l.lastBar) : null, !!l?.enabled && !this.restartsEachPass);
  }

  private onRangeSelected(r: { startTick: number; endTick: number } | null): void {
    const tl = this.timeline;
    if (!tl || !r) return;
    const first = barIndexAtTick(tl, r.startTick);
    const last = barIndexAtTick(tl, Math.max(r.startTick, r.endTick - 1));
    // Selecting a range doesn't start looping; Loop does.
    this.loop = { firstBar: first, lastBar: last, enabled: !!this.loop?.enabled };
    this.applyLoop();
    this.saveView();
  }

  // ── Practice: passes, grading, trainer, sessions (docs/08) ──────────────

  private onPlayingChanged(playing: boolean): void {
    const now = performance.now();
    if (this.heardFrom !== null) this.heardMs += now - this.heardFrom;
    this.heardFrom = playing ? now : null;
    if (!playing && this.heardMs >= HEARD_MS) this.heard = true;
    this.recorder.setPlaying(playing);
    if (playing) {
      // Starting at the loop start begins a fresh pass; resuming elsewhere keeps the current one.
      const tl = this.timeline;
      const l = this.loop;
      const tick = this.player?.tickPosition ?? 0;
      if (tl && l?.enabled) {
        const first = tl.bars[l.firstBar];
        if (first && tick >= first.startTick && tick < first.endTick) {
          this.passValid = true;
          this.passMs = 0;
        }
      }
      this.passResumedAt = now;
    } else if (this.passResumedAt !== null) {
      this.passMs += now - this.passResumedAt;
      this.passResumedAt = null;
    }
    this.syncPractice();
  }

  /** A loop pass just wrapped (or ended, when restarting each pass). */
  private recordPass(): void {
    const now = performance.now();
    const ms = this.passMs + (this.passResumedAt !== null ? now - this.passResumedAt : 0);
    const valid = this.passValid;
    this.passMs = 0;
    this.passResumedAt = this.playing ? now : null;
    this.passValid = true;

    const tl = this.timeline;
    const l = this.loop;
    if (!tl || !l?.enabled || !valid) return;
    const range = passRange(tl, this.songSections, l.firstBar, l.lastBar);
    const first = tl.bars[l.firstBar];
    if (!range || !first) return;
    const done = this.recorder.passFinished(
      { range, speed: this.speed, bpm: Math.round(tempoAtTick(tl, first.startTick) * this.speed), ms },
      this.settings.practice.grading,
    );
    this.feedTrainer(done);
    // The trainer's step lands on the wrap, so a pass is never played at two speeds.
    if (this.trainerSpeedPending !== null) {
      const next = this.trainerSpeedPending;
      this.trainerSpeedPending = null;
      this.setSpeed(next, 'trainer');
    }
    this.syncPractice();
  }

  grade(grade: 'good' | 'bad'): void {
    if (!this.settings.practice.grading) return this.notify('Asking after each pass is off (Settings → Practice).');
    const done = this.recorder.grade(grade);
    if (!done) return this.notify('No loop pass to grade yet.');
    this.gradedVersion++;
    this.feedTrainer([done]);
    this.applyTrainerStepEarly();
    this.syncPractice();
  }

  /** Apply a step that a grade just caused without waiting a whole loop, when the pass in progress has barely begun. */
  private applyTrainerStepEarly(): void {
    const next = this.trainerSpeedPending;
    const tl = this.timeline;
    const l = this.loop;
    if (next === null || !tl || !l?.enabled) return;
    const now = performance.now();
    const timing = stepTiming({
      betweenPasses: this.restartPending || !!this.player?.countingIn,
      passValid: this.passValid,
      elapsedMs: this.passMs + (this.passResumedAt !== null ? now - this.passResumedAt : 0),
    });
    if (timing === 'wrap') return;
    this.trainerSpeedPending = null;
    if (timing === 'restart') {
      this.seekTick(barRange(tl, l.firstBar, l.lastBar).startTick);
      this.passValid = true;
      this.passMs = 0;
      this.passResumedAt = this.playing ? now : null;
    }
    this.setSpeed(next, 'trainer');
  }

  private feedTrainer(passes: Finalized[]): void {
    const cfg = this.trainerCfg;
    for (const p of passes) {
      const state = this.trainer;
      // Only passes played at the trainer's current speed count towards it.
      if (!state || !cfg || p.speed !== state.speed) continue;
      const next = onPass(state, p.grade, cfg);
      this.trainer = next;
      if (next.speed !== state.speed) this.trainerSpeedPending = next.speed;
      if (next.done && !state.done) {
        this.trainerStopPending = true;
        this.trainer = null;
        this.trainerCfg = null;
      }
    }
  }

  toggleTrainer(): void {
    if (this.trainer) {
      this.stopTrainer();
      return;
    }
    if (!this.timeline) return;
    // The trainer steps the speed per loop pass; it doesn't turn looping on by itself.
    if (!this.loop?.enabled)
      return this.notify(
        this.loop
          ? 'The speed trainer runs on a loop: turn on Loop first.'
          : `The speed trainer runs on a loop: pick bars (a part ${this.partsAt}), then turn on Loop.`,
      );
    this.startTrainer();
  }

  /** What the trainer does with this song when it is started: the settings, the song's own tempos, and what was changed here. */
  get trainerPlan(): TrainerConfig {
    const cfg = { ...trainerConfig(this.settings.practice.trainer, this.settings.practice.grading, this.songPractice), ...this.trainerOwn };
    return { ...cfg, target: Math.max(cfg.target, cfg.start) };
  }
  /** Changed in the pop-up of a song that has tempos of its own: for as long as the song is open. */
  private trainerOwn = $state.raw<Partial<Pick<TrainerConfig, 'start' | 'target' | 'step'>>>({});

  /** Change the trainer in its pop-up. A trainer that runs goes on by the new rule; a new start is where it starts again. */
  setTrainer(patch: Partial<TrainerSettings>): void {
    const own = this.songPractice;
    const keep = { ...patch };
    const here: { start?: number; target?: number; step?: number } = {};
    const { startPercent, targetPercent, step } = patch;
    if (startPercent !== undefined && own?.startTempo) {
      here.start = startPercent / 100;
      delete keep.startPercent;
    }
    if (targetPercent !== undefined && own?.targetTempo) {
      here.target = targetPercent / 100;
      delete keep.targetPercent;
    }
    if (step !== undefined && own?.stepPercent) {
      here.step = step / 100;
      delete keep.step;
    }
    this.trainerOwn = { ...this.trainerOwn, ...here };
    this.updateSettings((s) => Object.assign(s.practice.trainer, keep));
    this.replanTrainer(startPercent !== undefined);
  }
  /** After a grading or trainer setting changed while it runs. */
  replanTrainer(restart = false): void {
    if (!this.trainer) return;
    const cfg = this.trainerPlan;
    this.trainerCfg = cfg;
    if (restart) {
      this.trainer = initialState(cfg);
      this.trainerSpeedPending = null;
      this.setSpeed(cfg.start, 'trainer');
    } else this.trainer = { ...this.trainer, reachedTarget: this.trainer.speed >= cfg.target };
  }

  /** Start the trainer on the loop that is on, from the speed in the settings or from `from`. */
  private startTrainer(from?: number): void {
    const cfg = this.trainerPlan;
    if (from !== undefined) {
      cfg.start = Math.round(clamp(from, SPEED_RANGE) * 100) / 100;
      cfg.target = Math.max(cfg.target, cfg.start);
    }
    this.trainerCfg = cfg;
    this.trainer = initialState(cfg);
    this.setSpeed(cfg.start, 'trainer');
    this.notify(`Speed trainer: ${Math.round(cfg.start * 100)} % → ${Math.round(cfg.target * 100)} %.`);
  }

  private stopTrainer(): void {
    this.trainer = null;
    this.trainerCfg = null;
    this.trainerSpeedPending = null;
    this.trainerStopPending = false;
  }

  /** End the practice session and wait for its log lines to be stored. */
  async endPractice(): Promise<void> {
    this.recorder.endSession();
    this.syncPractice();
    await this.stats.flush();
  }

  /** Aggregated stats for the open song, with what to practise next and how it went there lately, or null when it isn't recorded. */
  async loadStats(): Promise<(PracticeStats & { focus: PracticeFocus | null; lately: Lately | null }) | null> {
    const cur = this.current;
    if (!cur || cur.source === 'builtin') return null;
    const { log, summary } = await this.stats.read(cur.id);
    const events = parseStatsLog(log);
    const stats = aggregateStats(events, { summary: parseStatsSummary(summary) });
    const focus = practiceFocus(stats);
    return { ...stats, focus, lately: focus && lately(events, focus) };
  }

  /** The clean BPM of each part that has one, under the name the log has for the part. */
  async loadCleanSpeeds(): Promise<Map<string, number>> {
    const stats = await this.loadStats();
    return new Map(stats?.sections.flatMap((s) => (s.maxCleanBpm ? [[s.section, s.maxCleanBpm] as const] : [])));
  }

  /** How close a part is to its own full speed in `loadCleanSpeeds`' answer, 1 = there; null without a clean run. */
  cleanShare(clean: ReadonlyMap<string, number>, sectionIndex: number): number | null {
    const tl = this.timeline;
    const first = tl?.sections[sectionIndex]?.firstBar;
    if (!tl || first === undefined || !clean.size) return null;
    const bpm = clean.get(positionOf(tl, this.songSections, first)?.section ?? '');
    return bpm ? bpm / tempoAtTick(tl, tl.bars[first]!.startTick) : null;
  }

  /** The played bars of a part as the practice log names it, or of some bars in it (from 1). Null when the song has no such part. */
  partBars(part: string, bars: [first: number, last: number] | null): [first: number, last: number] | null {
    const tl = this.timeline;
    if (!tl?.bars.length) return null;
    const range = bars ? { fromBar: bars[0], toBar: bars[1] } : {};
    if (part === WHOLE_SONG) return loopRange(tl, null, range) ?? [0, tl.bars.length - 1];
    return loopRange(tl, this.songSections, { section: part, ...range });
  }

  // ── Practice goals (docs/08#practice-goals) ───────────────────────────

  /** The song's own target (`meta.practice.targetTempo`), if Claude set one. */
  get songTargetBpm(): number | null {
    return this.songPractice?.targetTempo ?? null;
  }

  goalFor(stats: PracticeStats): GoalProgress | null {
    return goalProgress(stats, { userBpm: this.goalBpm, songBpm: this.songTargetBpm });
  }

  /** Set the open song's target BPM; null goes back to the song's own. */
  setGoalBpm(bpm: number | null): void {
    this.goalBpm = bpm === null || !Number.isFinite(bpm) ? null : Math.round(clamp(bpm, GOAL_BPM_RANGE));
    this.saveView();
  }

  /** When each demo was last played. They have no practice history: only this is kept. */
  private demosPlayed(): Record<string, number> {
    return playedTimes(this.store.get('demosPlayed'));
  }
  private demoPlayed(id: string): void {
    const at = Date.now();
    this.lastPracticed = { ...this.lastPracticed, [id]: at };
    this.store.set('demosPlayed', { ...this.demosPlayed(), [id]: at });
  }

  setDailyMinutes(minutes: number): void {
    this.updateSettings((s) => (s.practice.dailyMinutes = Math.round(clamp(minutes, DAILY_MINUTES_RANGE))));
    void this.refreshDaily();
  }

  /** At startup, once the library is on screen: when each song was last practised, then the week and the daily goal. */
  private async readPractice(): Promise<void> {
    const last = this.statsBackend
      .lastPracticed?.()
      .then((m) => {
        this.lastPracticed = { ...m, ...this.demosPlayed(), ...this.lastPracticed };
        this.playedKnown = true;
      })
      .catch((e) => console.error('reading last practiced failed', e));
    await Promise.all([last, new Promise((done) => setTimeout(done, AFTER_PAINT_MS))]);
    await this.refreshDaily();
  }

  /**
   * Re-read the logs of `ids` (default: every library song) and recompute the week and the daily goal.
   * The streak goes back as far as it goes; without a goal only the songs practised this week are read.
   */
  async refreshDaily(ids?: string[]): Promise<void> {
    const since = this.settings.practice.dailyMinutes || !this.statsBackend.lastPracticed ? -Infinity : Date.now() - WEEK_MS;
    const todo =
      ids ?? this.entries.filter((e) => e.source !== 'builtin' && (since < 0 || (this.lastPracticed[e.id] ?? 0) >= since)).map((e) => e.id);
    if (!ids) this.playedDays.clear();
    await Promise.all(
      todo.map(async (id) => {
        try {
          const { log, summary } = await this.stats.read(id);
          this.playedDays.set(id, playedByDay(parseStatsLog(log), parseStatsSummary(summary)));
        } catch (e) {
          console.error('reading stats for the daily goal failed', e);
        }
      }),
    );
    if (!ids) this.practiceRead = true;
    this.updateDaily();
  }

  private scheduleDaily(ids: string[]): void {
    for (const id of ids) this.dailyPending.add(id);
    clearTimeout(this.dailyTimer);
    this.dailyTimer = window.setTimeout(() => {
      const todo = [...this.dailyPending];
      this.dailyPending.clear();
      void this.refreshDaily(todo);
    }, 1000);
  }

  /** Recompute from what's already read, plus the live session. */
  private updateDaily(): void {
    const goal = this.settings.practice.dailyMinutes;
    const days = sumByDay(this.playedDays.values());
    const today = localDay(Date.now());
    const now = this.recorder.sessionPlayedMs;
    this.daily = goal ? dailyGoal(days, goal, today, now) : null;
    if (!this.practiceRead) return;
    const week = lastWeek(days, today, now);
    if (JSON.stringify(week) !== JSON.stringify(this.week)) this.week = week;
  }

  /** Section id → display name for Song JSON; imports already use names. */
  sectionName(key: string): string {
    return this.songSections?.find((s) => s.id === key)?.name ?? key;
  }

  get recordsStats(): boolean {
    return !!this.current && this.current.source !== 'builtin' && !this.loadError;
  }

  private syncPractice(): void {
    this.passCount = this.recorder.passes;
    this.awaitingGrade = this.recorder.awaitingGrade;
    this.lastGrade = this.recorder.lastGrade;
  }

  // ── Count-in / click (metronome) ───────────────────────────────────────────────

  toggleCountIn(): void {
    this.countedBefore = null;
    this.updateSettings((s) => (s.practice.countIn = !s.practice.countIn));
    if (this.player) this.player.countIn = this.settings.practice.countIn;
    this.applyLoop();
  }

  setLoopCountIn(mode: Settings['practice']['loopCountIn']): void {
    this.countedBefore = null;
    this.updateSettings((s) => (s.practice.loopCountIn = mode));
    this.applyLoop();
  }

  /**
   * alphaTab counts in only when playback starts, so "count-in before every pass"
   * turns off its own looping: playback stops at the loop end, and we start it
   * again from the loop start, which plays the count-in bar each time.
   */
  private get restartsEachPass(): boolean {
    return (
      !this.loopSuspended && !!this.loop?.enabled && this.settings.practice.countIn && this.settings.practice.loopCountIn === 'everyPass'
    );
  }

  private restartPending = false;

  /** alphaTab reports the end of the range first, then the stop; restart after the stop. */
  private onPassFinished(): void {
    this.recordPass();
    if (this.trainerStopPending) {
      this.trainerStopPending = false;
      this.restartPending = false;
      this.player?.pause();
      this.notify('Speed trainer: target reached.');
      return;
    }
    if (!this.restartsEachPass) return;
    this.restartPending = true;
    if (!this.playing) this.restartPass();
  }

  private restartPass(): void {
    this.restartPending = false;
    const tl = this.timeline;
    const l = this.loop;
    if (!this.restartsEachPass || !tl || !l) return;
    const { startTick } = barRange(tl, l.firstBar, l.lastBar);
    setTimeout(() => {
      this.player?.seekTick(startTick);
      this.clock.sync(tickToMs(tl, startTick), true);
      this.player?.play();
    }, 0);
  }

  toggleMetronome(): void {
    this.updateSettings((s) => (s.practice.metronome = !s.practice.metronome));
    this.player?.setMetronome(this.settings.practice.metronome, this.settings.audio.metronomeVolume);
  }

  // ── Mixer ──────────────────────────────────────────────────────────────

  private applyMixer(): void {
    const p = this.player;
    if (!p) return;
    // A track whose take plays instead of the synth: the synth part is muted and the mixer drives the take.
    const replaced = this.rec?.replaced ?? new Set<number>();
    // Edit's "Solo track" solos the edited track for as long as Edit is open.
    const only = this.editing && this.editOnlyTrack ? this.editTrack : -1;
    const solo = (t: MixerTrack) => (only >= 0 ? t.index === only : t.solo);
    const anySolo = only >= 0 || this.mixer.some((t) => t.solo);
    const gains = new Map<number, number>();
    let reload = false;
    for (const t of this.mixer) {
      const muted = t.mute || (this.myPartMuted && t.mine);
      p.setMute(t.index, muted || replaced.has(t.index));
      p.setSolo(t.index, solo(t));
      p.setVolume(t.index, t.volume);
      if (p.setPan(t.index, t.pan)) reload = true;
      p.setReverbSend(t.index, t.reverb);
      gains.set(t.index, (muted && t.index !== only) || (anySolo && !solo(t)) ? 0 : t.volume);
    }
    this.rec?.applyGains(gains, this.settings.audio.masterVolume);
    this.backing?.player.setMasterVolume(only >= 0 ? 0 : this.settings.audio.masterVolume);
    this.rec?.applyMix(new Map(this.mixer.map((t) => [t.index, { pan: t.pan, reverb: t.reverb }])));
    if (reload) this.scheduleMidiReload();
  }

  private midiReloadTimer = 0;
  /**
   * alphaSynth only hears a new pan in a regenerated MIDI: wait until a pan drag settles, then
   * reload (playback carries on from where it was). Not while recording (it waits).
   */
  private scheduleMidiReload(): void {
    clearTimeout(this.midiReloadTimer);
    this.midiReloadTimer = window.setTimeout(() => {
      if (this.rec && this.rec.status !== 'idle') return this.scheduleMidiReload();
      this.player?.reloadMidi();
    }, 250);
  }

  /** The song's own reverb (saved with the song's view), null = the Settings default. */
  songReverb = $state<number | null>(null);

  /** Reverb amount playing now: the song's, or the default from Settings. */
  get reverbAmount(): number {
    return this.songReverb ?? this.settings.audio.reverb;
  }

  /** Set the open song's reverb, 0–1; null goes back to the Settings default. */
  setSongReverb(v: number | null): void {
    this.songReverb = v === null ? null : Math.min(1, Math.max(0, v));
    if (this.player) this.player.reverb = this.reverbAmount;
    this.saveView();
  }

  /** Synth tracks get their own reverb amount only on the SpessaSynth engine; takes always do. */
  trackReverbWorks(index: number): boolean {
    return !!this.player?.perTrackReverb || !!this.rec?.replaced.has(index);
  }

  /** Re-apply mutes and volumes (takes changed which synth parts play). */
  refreshMixer(): void {
    this.applyMixer();
  }

  /** Loop off while recording; back to the user's loop after. */
  private loopSuspended = false;
  suspendLoop(on: boolean): void {
    this.loopSuspended = on;
    this.applyLoop();
  }

  updateTrack(index: number, patch: Partial<Pick<MixerTrack, 'mute' | 'solo' | 'volume' | 'mine' | 'shown' | 'pan' | 'reverb'>>): void {
    const t = this.mixer[index];
    if (!t) return;
    Object.assign(t, patch);
    if ('shown' in patch) {
      if (!this.mixer.some((m) => m.shown)) t.shown = true;
      // Show in score is Play's: Edit keeps showing the track it edits.
      if (!this.editing) this.player?.showTracks(this.mixer.filter((m) => m.shown).map((m) => m.index));
    }
    this.applyMixer();
    this.saveView();
  }

  /** Which tracks are the user's own part, and which are drawn: several at once, drawn once. */
  setParts(mine: ReadonlySet<number>, shown: ReadonlySet<number>): void {
    for (const t of this.mixer) Object.assign(t, { mine: mine.has(t.index), shown: shown.has(t.index) });
    if (!this.editing) this.player?.showTracks(this.mixer.filter((m) => m.shown).map((m) => m.index));
    this.applyMixer();
    this.saveView();
  }

  /** Song JSON songs in the data dir store a track's sound in the song file. */
  private canStoreTone(): boolean {
    const cur = this.current;
    return !!cur && cur.format === 'json' && cur.source === 'imported' && !!this.library.setInstrument;
  }

  /**
   * Change a track's sound. Song JSON songs get it written into the song
   * (`tracks[].instrument`, a new revision), so it travels with the file;
   * other songs keep it in view state. Playback resumes where it was.
   */
  async setTone(index: number, tone: InstrumentName | number): Promise<void> {
    const t = this.mixer[index];
    const p = this.player;
    const cur = this.current;
    if (!t || !p || !cur || t.isPercussion) return;
    const program = typeof tone === 'number' ? tone : INSTRUMENTS[tone];
    if (program === t.program || program < 0) return;
    // setPrograms keeps playing from the same place. (Pausing and resuming here with playPause
    // didn't: `playing` is still true until the player reports the pause, so both calls paused.)
    t.program = program;
    p.setPrograms({ [t.index]: program });
    this.applyMixer();
    const track = this.editing ? this.editSong?.tracks[t.index] : undefined;
    if (typeof tone === 'string' && this.canStoreTone() && track) {
      // The editor holds its own copy of the song: change it there, or its next save puts the old sound back.
      delete this.programOverrides[t.index];
      this.runEdit({ kind: 'trackProps', trackId: track.id, props: { instrument: tone } });
    } else if (typeof tone === 'string' && this.canStoreTone()) {
      delete this.programOverrides[t.index];
      this.markOwnWrite(cur.id);
      try {
        await this.flushSave();
        await this.library.setInstrument!(cur.id, t.index, tone);
        this.markOwnWrite(cur.id);
        await this.adoptStored(cur.id);
      } catch (e) {
        this.notify(`Couldn't save the sound in ${cur.title}: ${(e as Error).message}`);
      }
    } else {
      this.programOverrides[t.index] = program;
    }
    this.saveView();
  }

  toggleSolo(index: number): void {
    const t = this.mixer[index];
    if (t) this.updateTrack(index, { solo: !t.solo });
  }

  toggleMute(index: number): void {
    const t = this.mixer[index];
    if (t) this.updateTrack(index, { mute: !t.mute });
  }

  toggleMyPart(): void {
    if (!this.mixer.some((t) => t.mine)) {
      this.notify('No track is marked as your part. Open one in Mix and press “You play this”.');
      return;
    }
    this.myPartMuted = !this.myPartMuted;
    this.applyMixer();
    this.saveView();
  }

  // ── Display ────────────────────────────────────────────────────────────

  private get look(): Look {
    return { page: this.pageZoom, strip: this.stripZoom, view: this.view };
  }
  private set look(look: Look) {
    this.pageZoom = look.page;
    this.stripZoom = look.strip;
    this.view = look.view;
    this.zoom = this.ownZoom();
  }

  setView(view: ViewMode): void {
    this.view = view;
    if (!this.practice || this.zoomFits) this.zoom = this.ownZoom();
    this.player?.setView(view, this.zoom);
    this.saveView();
  }

  cycleView(): void {
    const order: ViewMode[] = ['page', 'horizontal', 'highway'];
    this.setView(order[(order.indexOf(this.view) + 1) % order.length]!);
  }

  /** The highway has no size: a zoom would change the page or the strip unseen. While editing the tab is there instead of it. */
  private get sizeless(): boolean {
    return this.view === 'highway' && !this.editing;
  }

  /** A zoom by hand: for this time in Focus, for the strip, or the song's own. */
  setZoom(zoom: number): void {
    if (this.sizeless) return;
    const z = Math.round(clamp(zoom, ZOOM_RANGE) * 10) / 10;
    if (this.practice) this.stageZoomManual = true;
    else if (this.view === 'horizontal') this.stripZoom = z;
    else this.pageZoom = z;
    this.showZoom(z);
    this.saveView();
  }

  /** Back to normal: 100 %, or where the zoom can follow the room there is, that. */
  resetZoom(): void {
    if (this.sizeless) return;
    if (this.practice) this.stageZoomManual = false;
    else if (this.view === 'horizontal') this.stripZoom = null;
    else return this.setZoom(1);
    this.saveView();
  }

  /** The zoom that fits: shown, but not saved as the song's. Ignored after a zoom by hand. */
  fitZoom(zoom: number): void {
    if (this.zoomFits && zoom !== this.zoom) this.showZoom(zoom);
  }

  private showZoom(zoom: number): void {
    this.zoom = zoom;
    this.player?.setScale(zoom);
  }

  /** The zoom a view starts with: what fits, or else the user's. */
  private ownZoom(): number {
    if (this.zoomFits) return this.fitFor?.(this.view) ?? this.pageZoom;
    return this.view === 'horizontal' && this.stripZoom !== null ? this.stripZoom : this.pageZoom;
  }

  /** The computer is set to light (only matters while the theme follows the system). */
  private systemLight = false;

  /** The theme on screen. */
  get theme(): Theme {
    return resolveTheme(this.settings.theme, this.systemLight);
  }

  setTheme(choice: Settings['theme']): void {
    this.updateSettings((s) => (s.theme = choice));
    rememberThemeChoice(choice);
    this.applyTheme();
  }

  private applyTheme(): void {
    applyThemeCss(this.theme);
    this.player?.setTheme(this.theme);
  }

  togglePracticeMode(): void {
    // Practice mode is part of Play.
    if (!this.practiceMode && this.mode !== 'play') this.setMode('play');
    if (!this.practiceMode) this.keepFocus();
    // A pop-up hangs from a button of the dock, which goes.
    this.dockPop = null;
    this.practiceMode = !this.practiceMode;
    // Esc only stops in practice mode; F11 or the button leaves it.
    void setFullscreen(this.practiceMode).catch(() => {});
  }

  // ── Settings & persistence ─────────────────────────────────────────────

  updateSettings(fn: (s: Settings) => void): void {
    fn(this.settings);
    this.settings = mergeSettings($state.snapshot(this.settings));
    this.store.set('settings', $state.snapshot(this.settings));
    this.keymap = buildKeymap(this.settings.shortcuts);
    if (this.player) {
      this.player.masterVolume = this.settings.audio.masterVolume;
      this.player.reverb = this.reverbAmount;
      this.player.compressor = this.settings.audio.compressor;
      this.player.setMutedSound(this.settings.audio.mutedGuitar);
      this.player.setAmpSim(this.settings.audio.ampSim);
      this.player.setStringColors(this.settings.display.tabStringColors);
      this.player.setMetronome(this.settings.practice.metronome, this.settings.audio.metronomeVolume);
      this.applyMixer();
    }
  }

  private viewState(): ViewState {
    const id = this.current?.id;
    return id ? mergeViewState(this.store.get(`view.${id}`)) : {};
  }

  private saveView(): void {
    const id = this.current?.id;
    if (!id) return;
    clearTimeout(this.viewSaveTimer);
    this.viewSave = () => {
      this.viewSave = null;
      const v: ViewState = {
        zoom: this.playLook?.page ?? this.pageZoom,
        view: this.playLook?.view ?? this.view,
        speed: this.speed,
        loop: this.loop ? { ...this.loop } : null,
        mute: this.mixer.filter((t) => t.mute).map((t) => t.index),
        solo: this.mixer.filter((t) => t.solo).map((t) => t.index),
        volume: Object.fromEntries(this.mixer.filter((t) => t.volume !== 1).map((t) => [t.index, t.volume])),
        pan: Object.fromEntries(this.mixer.filter((t) => t.pan !== this.player?.songPan(t.index)).map((t) => [t.index, t.pan])),
        reverbSend: Object.fromEntries(this.mixer.filter((t) => t.reverb !== 1).map((t) => [t.index, t.reverb])),
        myTracks: this.mixer.filter((t) => t.mine).map((t) => t.index),
        myPartMuted: this.myPartMuted,
        shown: this.mixer.filter((t) => t.shown).map((t) => t.index),
      };
      if (Object.keys(this.programOverrides).length) v.programs = { ...this.programOverrides };
      const strip = this.playLook ? this.playLook.strip : this.stripZoom;
      if (strip !== null) v.stripZoom = strip;
      if (this.goalBpm !== null) v.goalBpm = this.goalBpm;
      if (this.songReverb !== null) v.reverb = this.songReverb;
      this.store.set(`view.${id}`, v);
    };
    this.viewSaveTimer = window.setTimeout(() => this.flushView(), 250);
  }
  /** The view waiting to be saved. It reads what is open now, so it has to run before another song is. */
  private viewSave: (() => void) | null = null;
  private flushView(): void {
    clearTimeout(this.viewSaveTimer);
    this.viewSave?.();
  }

  /** Settings → About and updates: Report a problem, or the feedback form (docs/30). */
  openHelp(part: 'feedback' | null = null): void {
    this.openSettings(part ? 'about/feedback' : 'about/report');
  }

  /**
   * After a Rust panic (desktop), offer Report a problem once on the next start (docs/30).
   */
  private async offerCrashReport(): Promise<void> {
    if (!(await newCrashSinceLastRun())) return;
    this.notify(`${PRODUCT_NAME} closed unexpectedly last time.`, {
      label: 'Report a problem',
      run: () => this.openHelp(),
    });
  }

  /**
   * The Claude Desktop extension doesn't update with the app: say so once per app version when a
   * Claude app last connected with an older Fretline MCP server (its tools then lack new features).
   */
  private async warnOutdatedClaude(): Promise<void> {
    try {
      const info = await this.claude?.connectInfo();
      const c = info && outdatedClients(info)[0];
      if (!c) return;
      const key = `${c.client}@${info.appVersion}`;
      if (this.store.get('claudeOutdatedWarned') === key) return;
      this.store.set('claudeOutdatedWarned', key);
      this.notify(outdatedAdvice(c, info.appVersion), {
        label: 'Open Settings',
        run: () => this.openSettings('claude'),
      });
    } catch (e) {
      console.error('checking the Claude connection version failed', e);
    }
  }

  notify(message: string, action?: ToastAction): void {
    this.toastAction?.dismiss?.();
    this.toast = message;
    this.toastAction = action ?? null;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(
      () => {
        const expired = this.toastAction;
        this.toast = null;
        this.toastAction = null;
        expired?.dismiss?.();
      },
      // Long enough to read: about 15 characters a second.
      Math.max(action ? 8000 : 3500, message.length * 65),
    );
  }

  dismissToast(): void {
    const action = this.toastAction;
    clearTimeout(this.toastTimer);
    this.toast = null;
    this.toastAction = null;
    action?.dismiss?.();
  }

  runToastAction(): void {
    const action = this.toastAction;
    clearTimeout(this.toastTimer);
    this.toast = null;
    this.toastAction = null;
    action?.run();
    // Its button went with it.
    if (typeof document !== 'undefined') focusIfLost();
  }

  // ── Keyboard ───────────────────────────────────────────────────────────

  handleKey(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (keyIsFields(target, e.key)) {
      if (e.key === 'Escape') target!.blur();
      return;
    }
    // A window or menu that was asked for and is still loading (Lazy.svelte): the keys are meant for it, not for the player.
    if (typeof document !== 'undefined' && document.querySelector('[data-on-the-way]')) {
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (this.paletteOpen && plain) {
        if (e.key.length === 1) this.typedAhead += e.key;
        else if (e.key === 'Backspace') this.typedAhead = this.typedAhead.slice(0, -1);
      }
      if ((plain && e.key !== 'Tab') || actionFor(this.keymap, e)) e.preventDefault();
      return;
    }
    // A modal dialog (settings, new song) or a popup like the bend picker handles its own keys,
    // also when focus fell back to the page (the focused button went away, e.g. a resolved note).
    if (target?.closest('dialog[open], [data-own-keys]') || (typeof document !== 'undefined' && document.querySelector('dialog[open]')))
      return;
    if (pressesControl(e)) return;
    // The player's and the editor's keys do nothing on a page, and the browser keeps its own there.
    if (this.place !== 'song') {
      const a = actionFor(this.keymap, e) ?? (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey ? 'help' : undefined);
      if (!a || !PAGE_ACTIONS.has(a)) return;
      e.preventDefault();
      return this.run(a);
    }
    // No key that is pressed to get rid of something may end a take (docs/16#ending-a-take).
    if (e.key === 'Escape' && this.rec && this.rec.status !== 'idle') {
      e.preventDefault();
      return this.escWhileRecording();
    }
    // Esc never leaves a mode (docs/27): in Tracks it closes the side panel. Undo there is of a take or a clip, wherever the focus is.
    if (this.mode === 'tracks') {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (this.backing?.importing) this.backing.closeImport();
        else if (this.escClosesPanel) this.closePanel();
        return;
      }
      if (this.tracks?.undoKey(e)) return;
    }
    if (this.editing) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown')) {
        e.preventDefault();
        return this.stepEditTrack(e.key === 'PageUp' ? -1 : 1);
      }
      const a = actionFor(this.keymap, e);
      if (a && EDIT_PASSTHROUGH.has(a)) {
        e.preventDefault();
        this.run(a);
        return;
      }
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        this.run('help');
        return;
      }
      const cmd = editCommandFor(e);
      if (cmd) {
        e.preventDefault();
        // From a control the keyboard moved to, no key writes in the song by mistake, and Esc goes back to the tab.
        if (heldByKeys(target)) {
          if (cmd.kind === 'exit') return focusScore();
          if (writes(cmd)) return;
        }
        // What is selected or open in the editor goes first.
        if (cmd.kind === 'exit' && this.escClosesPanel && !this.editSelection && !this.diagnosticsOpen) return this.closePanel();
        this.runEdit(cmd);
      }
      return;
    }
    // "?" opens the cheat sheet on any keyboard layout, whatever key produces it.
    const action = actionFor(this.keymap, e) ?? (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey ? 'help' : undefined);
    if (!action) return;
    e.preventDefault();
    // While the song plays Esc stops it, from anywhere but the panel itself.
    if (e.key === 'Escape' && this.escClosesPanel) return this.closePanel();
    this.run(action);
  }
  /** What is open over the song goes; else it says how a take is ended. */
  private escWhileRecording(): void {
    if (this.contextMenu.current) return this.contextMenu.close();
    if (this.dockPop) return void (this.dockPop = null);
    if (this.backing?.importing) return this.backing.closeImport();
    const keys = keyLabel(this, 'record');
    if (this.rec?.status !== 'saving') this.notify(`Still recording. ${keys ? `Stop or ${keys}` : 'Stop'} ends the take.`);
  }
  /** Esc is for the song while it plays. */
  private get escClosesPanel(): boolean {
    return !!this.panel && !this.playing && !this.practiceMode && (this.rec?.status ?? 'idle') === 'idle';
  }

  run(action: Action): void {
    const m = /^(solo|mute)(\d)$/.exec(action);
    if (m) {
      const i = Number(m[2]) - 1;
      if (m[1] === 'solo') this.toggleSolo(i);
      else this.toggleMute(i);
      return;
    }
    switch (action) {
      case 'playPause':
        return this.playPause();
      case 'stop':
        return this.stop();
      case 'loopToggle':
        return this.toggleLoop();
      case 'loopStart':
        return this.setLoopStart();
      case 'loopEnd':
        return this.setLoopEnd();
      case 'loopClear':
        return this.clearLoop();
      case 'prevBar':
        return this.stepBar(-1);
      case 'nextBar':
        return this.stepBar(1);
      case 'prevSection':
        return this.stepSection(-1);
      case 'nextSection':
        return this.stepSection(1);
      case 'home':
        return this.backToStart();
      case 'speedUp':
        return this.setSpeed(this.speed + 0.05);
      case 'speedDown':
        return this.setSpeed(this.speed - 0.05);
      case 'speedUpFine':
        return this.setSpeed(this.speed + 0.01);
      case 'speedDownFine':
        return this.setSpeed(this.speed - 0.01);
      case 'countIn':
        return this.toggleCountIn();
      case 'metronome':
        return this.toggleMetronome();
      case 'myPart':
        return this.toggleMyPart();
      case 'cycleView':
        return this.cycleView();
      case 'fretboard':
        return this.updateSettings((s) => (s.display.fretboard = !s.display.fretboard));
      case 'toggleLibrary':
        return this.place === 'song' ? this.go() : this.showSong();
      case 'toggleMixer':
        return this.togglePanel('mix');
      case 'exportSong':
        return this.openExport();
      case 'importFile':
        return this.pickFile();
      case 'practiceMode':
        return this.togglePracticeMode();
      case 'zoomIn':
        return this.setZoom(this.zoom + 0.1);
      case 'zoomOut':
        return this.setZoom(this.zoom - 0.1);
      case 'zoomReset':
        return this.resetZoom();
      case 'gradeGood':
        return this.grade('good');
      case 'gradeBad':
        return this.grade('bad');
      case 'trainer':
        return this.toggleTrainer();
      case 'stats':
        return this.togglePanel('progress');
      case 'recordPanel':
        // R: takes live in the Tracks mode (docs/27 M3); R again goes back to Play.
        return this.setMode(this.mode === 'tracks' ? 'play' : 'tracks');
      case 'record':
        return void this.toggleRecording();
      case 'help':
        this.helpOpen = !this.helpOpen;
        return;
      case 'palette':
        this.paletteOpen = !this.paletteOpen;
        this.typedAhead = '';
        return;
      case 'editMode':
        return this.toggleEdit();
      case 'modePlay':
        return this.setMode('play');
      case 'modeEdit':
        return this.editing ? undefined : this.enterEdit();
      case 'modeTracks':
        return this.setMode('tracks');
      case 'history':
        void this.openHistory();
        return;
      case 'newSong':
        if (this.smallScreen) return this.notify(SMALL_SCREEN_EDIT);
        if (!this.settings.display.tabEditor) return this.notify('Turn on the tab editor in Settings → Advanced to write new songs.');
        this.newSongOpen = true;
        return;
    }
  }

  /**
   * A take ended, by Stop, a jump, the end of the song or a lost input: say what became of it. Tracks says it itself, unless
   * another song is on its way there. `kept`: there is a take.
   */
  private takeEnded(kept: boolean): void {
    const rec = this.rec;
    const message = rec?.message;
    const song = this.current;
    if (!message || (this.mode === 'tracks' && !this.opening)) return;
    // What is said about this song isn't about the next one.
    if (this.opening) rec.message = null;
    const show = async (there: () => void) => {
      const entry = song && this.current?.id !== song.id && this.entries.find((x) => x.id === song.id);
      if (entry) await this.open(entry);
      else this.showSong();
      there();
    };
    // A take is managed in Tracks, which a phone doesn't have: it has a list of its own.
    const action =
      !kept || isProblem(message)
        ? undefined
        : this.smallScreen
          ? { label: 'Show takes', run: () => void show(() => (this.takesOpen = true)) }
          : this.backing
            ? { label: 'Show in Tracks', run: () => void show(() => this.setMode('tracks')) }
            : undefined;
    this.notify(this.opening && kept && song ? `${message} It is in ${song.title}.` : message, action);
  }

  /**
   * Shift+R and the Rec buttons (docs/27 M3): record the armed track, from Play (with the score in
   * view) or from Tracks. The input opens for the take; outside Tracks it closes once the take is saved.
   */
  async toggleRecording(): Promise<void> {
    // Pressed again while the input opens (the browser may be asking for the microphone): the first press counts.
    if (this.recordAsked) return this.rec?.opening ? this.notify(this.rec.waitsFor) : undefined;
    this.recordAsked = true;
    try {
      await this.startOrStopTake();
    } finally {
      this.recordAsked = false;
    }
  }
  private recordAsked = false;
  private async startOrStopTake(): Promise<void> {
    const rec = this.rec;
    // Only the browser build can lack a recorder: no microphone access (not https) or no AudioWorklet.
    if (!rec)
      return this.notify(
        'This browser can’t record here. Recording needs microphone access, which browsers give only to https pages, and a recent Chrome, Edge, Firefox or Safari.',
      );
    if (rec.status === 'recording') {
      await rec.finish();
      return;
    }
    if (rec.status !== 'idle') return;
    if (this.current?.source === 'builtin' && this.songData)
      return this.notify(DEMO_CANT, {
        label: 'Make a copy',
        run: () => void this.copyDemoToRecord(),
      });
    if (!this.requirePro('recording')) return;
    if (this.editing) this.setMode('play');
    const song = this.current?.id;
    await rec.setOpen(true);
    // The song or Tracks was left, or Edit opened, before there was an input.
    if (!rec.open || this.place !== 'song') return;
    // Another song was opened, or is on its way.
    if (this.current?.id !== song || (this.opening && this.opening !== song)) {
      if (this.mode !== 'tracks') void rec.setOpen(false);
      return;
    }
    await rec.start();
    if (rec.status === 'idle' && rec.message) this.notify(rec.message);
    if (this.mode !== 'tracks') void rec.setOpen(false);
  }

  // ── Edit mode (tab editor preview) ───────────────────────────────────────

  /** Why a song can't be edited now, in a few words for the end of a menu's row. */
  whyNotEdit(entry = this.current): string | undefined {
    if (this.smallScreen) return 'needs a larger screen';
    if (entry?.source === 'shared') {
      if (this.drafts.viewing(entry.id)) return 'answer Claude’s draft first';
      return this.shared.whyNotEdit(entry.id);
    }
    if (!entry || entry.id !== this.current?.id || !this.editBlocker) return undefined;
    return entry.source === 'builtin' && !this.library.saveSong ? 'demos can’t be edited here' : 'the song isn’t loaded';
  }

  /** Why the open song can't be edited, or null when it can. */
  get editBlocker(): string | null {
    if (this.smallScreen) return SMALL_SCREEN_EDIT;
    const cur = this.current;
    if (cur?.source === 'shared') {
      if (this.drafts.viewing(cur.id)) return 'You’re reviewing Claude’s draft. Accept or discard it, or show the current song, to edit.';
      return this.songData ? this.shared.blocker : 'This shared song hasn’t loaded yet.';
    }
    if (cur && cur.format !== 'json' && cur.source !== 'builtin' && this.library.saveSong) return null; // converted on Edit
    if (!cur || !this.songData) return `Only ${PRODUCT_NAME} songs (Song JSON) can be edited.`;
    if (cur.source === 'builtin' && !this.library.saveSong) return 'The example songs can’t be edited.';
    return null; // an example song is copied on Edit
  }

  /**
   * Switch mode (docs/27). Edit takes the track to edit (an index); without one it goes back to
   * the track last edited in this song, or opens the track menu.
   */
  setMode(m: Mode, track?: number): void {
    this.editMenuAsked = false;
    if (m === 'edit') return this.enterEdit(track);
    if (m === 'tracks' && !this.backing) return;
    if (m === this.mode) return;
    if (this.mode === 'edit') void this.exitEdit();
    else if (this.mode === 'tracks') this.panelBack('take');
    if (m === 'tracks' && this.practiceMode) this.togglePracticeMode();
    // The input is open in Tracks (level, tuner); a take being recorded keeps it until it is saved.
    void this.rec?.setOpen(m === 'tracks');
    this.mode = m;
    if (m === 'tracks' && this.place === 'song') this.showTakePanel();
  }

  /** Go to Tracks and show a take there: what is done with it is seen in its panel. */
  showTake(index: number, id: string): void {
    if (this.tracks && this.mode === 'tracks') return this.tracks.selectTake(index, id);
    this.takeToShow = { index, id };
    this.setMode('tracks');
    if (this.mode === 'tracks') this.openPanel('take');
  }

  /** The recording window at one of its parts. It belongs to Tracks, where the input is open. */
  openRecording(part: RecordingPart): void {
    this.setMode('tracks');
    if (this.mode === 'tracks') this.recordingPart = part;
  }

  /** The window for adding an audio file, asked for from elsewhere: Tracks opens it when it is there. */
  audioAsked = $state(false);
  importAudio(): void {
    this.setMode('tracks');
    this.audioAsked = this.mode === 'tracks';
  }

  /** Backing tracks (docs/26) live in the Tracks mode. */
  toggleBacking(open = this.mode !== 'tracks'): void {
    this.setMode(open ? 'tracks' : 'play');
  }

  /** E: leave Edit, or go into it (on the last edited track, else the track menu). */
  toggleEdit(): void {
    if (this.editing) return this.setMode('play');
    this.enterEdit();
  }

  /** The key the last edited track of the open song is remembered by. */
  private trackKeyOf(i: number): string {
    return this.songData?.tracks[i]?.id ?? `#${i}`;
  }

  /** The track last edited in the open song, if it still exists. */
  get lastEditedTrack(): number | null {
    const id = this.current ? this.lastEdited.get(this.current.id) : undefined;
    if (id === undefined) return null;
    const i = this.mixer.findIndex((_, i) => this.trackKeyOf(i) === id);
    return i >= 0 ? i : null;
  }

  /** Edit track `track` (index); without one, the last edited track or the track menu. */
  enterEdit(track?: number): void {
    this.editMenuAsked = false;
    if (!this.settings.display.tabEditor) return;
    if (track === undefined) {
      const last = this.lastEditedTrack;
      if (last === null) {
        if (this.editBlocker) return this.notify(this.editBlocker);
        this.editMenuAsked = true;
        return;
      }
      track = last;
    }
    if (this.editing) {
      const id = this.editSong?.tracks[track]?.id;
      if (id && track !== this.editTrack) this.runEdit({ kind: 'editTrack', trackId: id });
      return;
    }
    const why = this.editBlocker;
    if (why) return this.notify(why);
    if (this.current && this.current.format !== 'json') {
      this.editTrackWhenLoaded = track;
      void this.convertToEditable(this.current);
      return;
    }
    if (this.current?.source === 'builtin' && this.songData) {
      this.editTrackWhenLoaded = track;
      void this.copyExampleToEdit(this.current.title, this.songData);
      return;
    }
    const cur = this.current!;
    const song = this.songData!;
    const p = this.player;
    if (!p) return;
    if (this.playing) p.pause();
    if (!song.tracks[track]) track = 0;
    if (this.practiceMode) this.togglePracticeMode();
    this.editTrack = track;
    this.lastEdited.set(cur.id, this.trackKeyOf(track));
    const bar = this.timeline?.bars[this.bar]?.masterBarIndex ?? 0;
    const parked = this.parkedEditor;
    this.parkedEditor = null;
    if (parked && parked.songId === cur.id && parked.ed.song === song) {
      // Back from Play or Tracks with the song unchanged: same caret per track, same undo.
      this.editor = parked.ed;
      this.editor.run({ kind: 'editTrack', trackId: song.tracks[track]!.id });
    } else this.editor = new EditorSession(song, song.tracks[track]!.id, { bar });
    this.editCaret = this.editor.caret;
    this.syncEditState();
    void this.rec?.setOpen(false);
    if (this.mode === 'tracks') this.panelBack('take');
    // Edit's own look; the highway has no editor, so Edit starts on the page there.
    this.playLook = this.look;
    this.look = this.editLook ?? { ...this.playLook, view: this.view === 'highway' ? 'page' : this.view };
    p.configure(this.view, this.zoom);
    this.mode = 'edit';
    this.applyMixer();
    const s = this.saving?.id === cur.id ? this.saving : null;
    if (cur.source === 'shared') this.saving = null;
    // Edits of the last session that aren't saved (a save is running, or it failed) stay waiting.
    else if (s && this.unsavedEdits) this.scheduleSave(song);
    else if (this.library.saveSong) {
      this.saveStatus = 'saved';
      // A new edit session: its first save puts the song as it is now in history/.
      this.saving = {
        id: cur.id,
        base: s?.base ?? song.meta.revision ?? 1,
        squash: false,
        saved: song,
        pending: null,
        timer: null,
        chain: s?.chain ?? Promise.resolve(),
      };
    }
    this.showDetails();
    p.showTracks([track]);
  }

  /** After someone else changed the song: the edited track's index, and a word if it was removed. */
  private followEditedTrack(before: string): void {
    const ed = this.editor;
    if (!ed) return;
    const track = ed.song.tracks.findIndex((t) => t.id === ed.caret.trackId);
    if (track >= 0) this.editTrack = track;
    if (ed.caret.trackId !== before) {
      const name = ed.song.tracks[track]?.name ?? 'another track';
      this.notify(`The track you were editing was removed. Now editing ${name}.`);
      if (this.current) this.lastEdited.set(this.current.id, ed.caret.trackId);
      this.applyMixer();
    }
  }

  /** Edit: cycle the edited track (Ctrl+PageUp / Ctrl+PageDown). */
  private stepEditTrack(dir: 1 | -1): void {
    const n = this.editSong?.tracks.length ?? 0;
    if (n > 1) this.enterEdit((this.editTrack + dir + n) % n);
  }

  /** Edit's "Solo track": hear the edited track alone, or the whole mix. */
  setEditOnlyTrack(on: boolean): void {
    this.editOnlyTrack = on;
    this.applyMixer();
  }

  /** Leave edit mode, saving any edits not saved yet. Play shows its own tracks again. */
  exitEdit(reshow = true): Promise<void> {
    // What is still being typed in the details belongs to the song.
    endField();
    const ed = this.editor;
    const wasEditing = this.editing;
    if (wasEditing) this.mode = 'play';
    if (wasEditing && this.playLook) {
      this.editLook = this.look;
      this.look = this.playLook;
      this.player?.configure(this.view, this.zoom);
      this.playLook = null;
    }
    this.parkedEditor = reshow && ed && this.current ? { songId: this.current.id, ed } : null;
    this.editCaret = null;
    this.editSelection = null;
    this.editor = null;
    this.editSong = null;
    this.scheduleCheck();
    if (wasEditing) this.panelBack('details');
    this.diagnosticsOpen = false;
    this.trackSetupOpen = false;
    this.songInfoOpen = false;
    this.harmonizeOpen = false;
    if (ed && ed.song !== this.songData) this.songData = ed.song;
    // A click in Play goes by the player's own ticks.
    this.player?.settle();
    this.applyMixer();
    if (wasEditing && reshow) {
      const shown = this.mixer.filter((m) => m.shown).map((m) => m.index);
      this.player?.showTracks(shown.length ? shown : [0]);
    }
    return this.flushSave();
  }

  /** Save editor changes 1.5 s after the last one (and on leaving edit mode or opening another song). */
  private scheduleSave(song: Song): void {
    const st = this.saving;
    if (!st) return;
    st.pending = song;
    this.saveStatus = 'pending';
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(() => void this.flushSave(), 1500);
  }

  /** Write the pending edits now. Saves run one at a time, in order. */
  flushSave(): Promise<void> {
    const st = this.saving;
    if (!st) return Promise.resolve();
    if (st.timer) clearTimeout(st.timer);
    st.timer = null;
    st.chain = st.chain.then(async () => void (await this.writeSave(st)));
    return st.chain;
  }

  /** True while the editor holds edits that aren't on disk yet. */
  get unsavedEdits(): boolean {
    const st = this.saving;
    return !!st && st.pending !== null && st.pending !== st.saved;
  }

  private async writeSave(st: SaveState, retried = false): Promise<boolean> {
    const song = st.pending;
    if (!song || song === st.saved || !this.library.saveSong) return true;
    // Edits split repeated beats (`times`) apart; the file gets them merged again (compact).
    const json = JSON.stringify({ ...compact(song), meta: withUserEdit(song.meta, st.base) });
    try {
      this.saveStatus = 'saving';
      this.markOwnWrite(st.id);
      st.base = await this.library.saveSong(st.id, json, st.base, st.squash);
      this.markOwnWrite(st.id);
      const saved = `${st.base}:`;
      const stamp = this.library.stamp?.(st.id).then(
        (s) => (s?.startsWith(saved) ? s : undefined),
        () => undefined,
      );
      this.summaries.changed(st.id, stamp && { song, stamp });
      st.squash = true;
      st.saved = song;
      this.cloudBackup.schedule();
      if (st.pending === song) st.pending = null;
      if (this.saving === st) {
        this.saveStatus = st.pending ? 'pending' : 'saved';
        this.saveError = null;
      }
      this.unstash(st.id);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!msg.startsWith('E_CONFLICT') || retried) {
        this.saveStatus = 'failed';
        this.saveError = /[.!?]$/.test(msg) ? msg : `${msg}.`;
        return false;
      }
      // Someone else (usually Claude) saved the song meanwhile. Keep what the user typed:
      // save on top of their version, which then goes to the song's history like any revision.
      const disk = await this.storedRevision(st.id);
      if (disk === null) {
        this.saveStatus = 'failed';
        this.saveError = 'The song is no longer in the library.';
        return false;
      }
      st.base = disk;
      st.squash = false;
      if (!(await this.writeSave(st, true))) return false;
      this.notify(
        'This song was changed outside the editor while you edited. Your edits were saved; the other version is in the song’s history.',
      );
      return true;
    }
  }

  // ── Edits the app closed on ──────────────────────────────

  private stashed(): Unsaved[] {
    const v = this.store.get(UNSAVED_KEY);
    return Array.isArray(v) ? (v as Unsaved[]).filter((u) => typeof u?.id === 'string' && typeof u.json === 'string') : [];
  }

  /** Keep the edits not saved yet for the next start. False when there are some and they don't fit. */
  private stashUnsaved(): boolean {
    const st = this.saving;
    if (!st?.pending || !this.unsavedEdits) return true;
    const json = JSON.stringify({ ...compact(st.pending), meta: withUserEdit(st.pending.meta, st.base) });
    this.store.set(UNSAVED_KEY, [...this.stashed().filter((u) => u.id !== st.id), { id: st.id, base: st.base, squash: st.squash, json }]);
    return this.stashed().some((u) => u.id === st.id && u.json === json);
  }

  /** The edits the window stayed open for: asked about once. */
  private closeAsked: Song | null = null;

  /**
   * Desktop, as the window closes: put edits whose save failed or is still running aside for the next
   * start. False when that fails too, the first time: the window stays open and says so.
   */
  private async keepAtClose(): Promise<boolean> {
    const song = this.saving?.pending;
    if (!song || !this.unsavedEdits || this.closeAsked === song) return true;
    if (this.stashUnsaved() && (await inTime(this.store.stored?.(UNSAVED_KEY) ?? true))) return true;
    this.closeAsked = song;
    this.notify('Your last edits couldn’t be saved. Close the window again to leave without them.');
    return false;
  }

  /**
   * Edits to a shared song that haven't reached the band, and a take that couldn't be stored or is still being saved, live only
   * in this window: closing is refused with the reason, one for both. Closing again while the reason is on screen (`said`) leaves
   * without them, so a recorder that hangs keeps nobody here.
   */
  private nothingLeftAtClose(said: string | null): boolean {
    const edits = this.shared.unsentEdits ? 'Your last edits to a shared song haven’t reached the band yet.' : '';
    const status = this.rec?.status;
    const take =
      status === 'recording' || status === 'saving'
        ? 'Your take is still being saved.'
        : this.rec?.unsaved
          ? 'Your last take isn’t saved.'
          : '';
    if (!edits && !take) return true;
    const why = `${edits}${edits && take && ' '}${take} Close the window again to leave without ${edits ? 'them' : 'it'}.`;
    if (said === why) return true;
    this.notify(why);
    return false;
  }

  private unstash(id: string): void {
    const all = this.stashed();
    if (all.some((u) => u.id === id))
      this.store.set(
        UNSAVED_KEY,
        all.filter((u) => u.id !== id),
      );
  }

  /** At startup: save the edits the app was closed on, unless it managed to while closing. */
  private async recoverUnsaved(): Promise<void> {
    await this.store.load?.(UNSAVED_KEY);
    for (const u of this.stashed()) {
      try {
        const stored = await this.library.read(u.id);
        const now = stored?.entry.format === 'json' ? songOf(prepare('json', stored.data)) : undefined;
        const mine = songOf(prepare('json', u.json));
        if (now && mine && this.library.saveSong) {
          const text = (s: Song) => JSON.stringify({ ...s, meta: { ...s.meta, revision: 0, updatedAt: '' } });
          const base = now.meta.revision ?? 1;
          // Saved by someone else since: that version goes to the history, as when editing (writeSave).
          if (text(now) !== text(mine)) await this.library.saveSong(u.id, u.json, base, u.squash && base === u.base);
        }
        this.unstash(u.id);
      } catch (e) {
        console.error('saving the last edits failed', e);
        this.notify(`The last edits before the app closed couldn’t be saved: ${(e as Error).message}`);
      }
    }
  }

  private async storedRevision(id: string): Promise<number | null> {
    const stored = await this.library.read(id);
    if (!stored) return null;
    const song = songOf(prepare('json', stored.data));
    return song ? (song.meta.revision ?? 1) : null;
  }

  /** The open song changed on disk while in edit mode (Claude, or another app). */
  private async onChangedWhileEditing(entry: SongEntry): Promise<void> {
    const st = this.saving;
    // Unsaved edits win; the save notices the new revision and keeps both (see writeSave).
    if (this.unsavedEdits) return this.flushSave();
    const stored = await this.library.read(entry.id);
    const ed = this.editor;
    const song = stored ? songOf(prepare('json', stored.data)) : undefined;
    if (!ed || !this.editing || this.current?.id !== entry.id || !song) return;
    if (this.unsavedEdits) return this.flushSave();
    const trackBefore = ed.caret.trackId;
    ed.replaceSong(song);
    this.songData = song;
    this.followEditedTrack(trackBefore);
    if (st) {
      st.base = song.meta.revision ?? 1;
      st.saved = song;
      st.pending = null;
      st.squash = false;
    }
    this.player?.renderEdit(editTex(song), [this.editTrack], 0);
    this.editCaret = ed.caret;
    this.syncEditState();
    this.saveStatus = 'saved';
    const who = song.meta.updatedBy === 'claude' ? 'Claude changed' : `${entry.title} was changed outside the editor;`;
    this.notify(
      song.meta.updatedBy === 'claude'
        ? `${who} ${entry.title}. You’re now editing the new version.`
        : `${who} you’re now editing the new version.`,
      this.undoClaudeAction(),
    );
  }

  /** Write a note on the bar at the caret (or the play position) of a shared song: the band's panel, ready to type. */
  noteHere(): void {
    this.showSong();
    if (this.current?.source !== 'shared') return this.notify('Notes on bars are for shared songs: share the song with your band first.');
    this.shared.showNotes();
    this.shared.notesCompose = true;
  }

  /** Run an editor row from the command palette: a command, or one of the toolbar's dialogs. */
  runEditRow(run: EditRun): void {
    if (run.kind === 'dialog') {
      if (run.dialog === 'tracks') this.trackSetupOpen = true;
      else if (run.dialog === 'harmonize') this.openHarmonize();
      else if (run.dialog === 'note') this.noteHere();
      else this.songInfoOpen = true;
      return;
    }
    this.runEdit(run);
  }

  /** The caret's place, for a field that is being typed in (runEditAt). */
  editPlace(): EditPlace | null {
    return this.editor && { ed: this.editor, song: this.editor.song, at: this.editor.caret };
  }

  /** What was typed for a place, done there: the caret stays where it is, and the song may have changed meanwhile. */
  runEditAt(cmd: EditCommand, place: EditPlace, scope: PlaceScope): void {
    if (this.editor !== place.ed) return;
    const at = placeNow(place, place.ed.song, scope);
    if (at) this.runEdit(cmd, at);
    else this.notify(`The ${scope} you typed for is no longer in the song, so nothing was changed.`);
  }

  runEdit(cmd: EditCommand, at?: Caret): void {
    const ed = this.editor;
    const p = this.player;
    if (!ed || !p) return;
    const shared = this.current?.source === 'shared';
    if (shared && (cmd.kind === 'undo' || cmd.kind === 'redo')) return this.sharedUndo(cmd.kind);
    if (shared && !this.shared.editable && cmd.kind !== 'exit' && cmd.kind !== 'move') {
      const why = this.shared.blocker;
      if (why) return this.notify(why);
    }
    const tracksBefore = ed.song.tracks;
    const out = at ? ed.runAt(cmd, at) : ed.run(cmd);
    if (shared && out.changedFrom !== null) {
      // Send it, then show what the live model made of it (bar ids for new bars, same as everyone sees).
      const caret = anchorOf(ed.song, ed.caret);
      this.shared.conn?.edit(ed.song);
      const doc = this.shared.conn?.doc;
      if (doc) {
        const live = doc.song;
        ed.adopt(live, (caret && caretAt(live, caret)) ?? ed.caret, true);
        ed.history.retarget(live);
        this.songData = live;
      }
    }
    if (ed.song.tracks !== tracksBefore)
      this.remapTracks(
        tracksBefore.map((t) => t.id),
        ed.song,
      );
    const track = ed.song.tracks.findIndex((t) => t.id === ed.caret.trackId);
    if (track >= 0 && track !== this.editTrack) {
      this.editTrack = track;
      if (this.current) this.lastEdited.set(this.current.id, ed.caret.trackId);
      if (out.changedFrom === null) p.showTracks([track]);
      if (this.editOnlyTrack) this.applyMixer();
    }
    if (out.inspector) this.togglePanel('details');
    this.bendPickerOpen = !!out.bendPicker && !this.bendPickerOpen;
    if (out.loop) this.loopWritten(out.loop[0], out.loop[1]);
    if (out.ask) void this.askClaude();
    // Esc closes an open popup; it never leaves Edit (docs/27: the Play tab or E does).
    if (out.exit) {
      this.diagnosticsOpen = false;
      return;
    }
    if (out.removed?.length) {
      // Measured on the score as it is now, before the re-render moves things.
      this.editFlash = out.removed.flatMap((n) => {
        const box = p.caretBox(this.editTrack, n.bar, n.beat, n.string);
        return box ? [{ ...box, ...n }] : [];
      });
      clearTimeout(this.flashTimer);
      this.flashTimer = setTimeout(() => (this.editFlash = []), 600);
    }
    let drawn = true;
    if (out.changedFrom !== null) {
      if (shared) drawn = this.drawOwn(out.changedFrom, !sameTracks(ed.song, tracksBefore));
      else {
        p.renderEdit(editTex(ed.song), [this.editTrack], out.changedFrom);
        this.scheduleSave(ed.song);
      }
    }
    const hear = (cmd.kind === 'move' && cmd.hear) || (HEAR_AFTER.has(cmd.kind) && out.changedFrom !== null);
    if (hear && out.caretMoved && this.settings.display.editorHearNotes) {
      const at = [this.editTrack, ed.caret.bar, ed.caret.beat] as const;
      // The player's score doesn't have the note until it is drawn.
      this.hearWhenDrawn = drawn ? null : at;
      if (drawn) p.auditionBeat(...at);
    }
    if (out.caretMoved) this.editCaret = ed.caret;
    this.syncEditState();
    if (out.message) this.notify(out.message, out.takesBack ? this.undoLast(ed) : undefined);
  }

  /** Undo on a toast: takes back the step just made, and only that one. */
  private undoLast(ed: EditorSession): ToastAction {
    const step = ed.history.last;
    return {
      label: 'Undo',
      run: () => {
        if (this.editor === ed && ed.history.last === step) this.runEdit({ kind: 'undo' });
        else this.notify('The song has changed since. Undo in the toolbar goes back step by step.');
      },
    };
  }

  // ── Shared songs (docs/22) ─────────────────────────────────────────────

  /** The last version of a shared song on this device, or a placeholder until it arrives. */
  private async readShared(entry: SongEntry): Promise<{ entry: SongEntry; data: string } | null> {
    if (!this.shared.byId(entry.id)) return null;
    const draft = this.drafts.viewing(entry.id) ? this.drafts.get(entry.id)!.song : null;
    const live = draft ?? this.shared.live(entry.id);
    // As a file has it: written out beat by beat, a long song is over the size limit and wouldn't open.
    if (live) return { entry, data: JSON.stringify(compact(live)) };
    const cached = await this.shared.cached(entry.id);
    if (cached) return { entry, data: cached };
    const song = newSong({
      title: entry.title,
      kind: 'guitar',
      tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
      tempo: 120,
      timeSignature: [4, 4],
      bars: 1,
    });
    return { entry, data: JSON.stringify(song) };
  }

  /** Undo or redo one own step of a shared song: only the keys it changed that nobody changed since. */
  private sharedUndo(kind: 'undo' | 'redo'): void {
    const ed = this.editor;
    const conn = this.shared.conn;
    const p = this.player;
    if (!ed || !p) return;
    if (!conn?.editable || !conn.doc) return this.notify(this.shared.blocker ?? 'Not connected.');
    let step;
    try {
      step = sharedStep(ed, conn, kind);
    } catch (e) {
      console.error('shared undo failed', e);
      return this.notify('That step can’t be undone in a shared song.');
    }
    if (!step) return;
    this.songData = step.song;
    this.editCaret = ed.caret;
    this.drawOwn(0);
    this.syncEditState();
    if (!step.changed) this.notify(kind === 'undo' ? 'Nothing to undo there: it has been changed since.' : 'Nothing to redo there.');
    else if (step.left) this.notify('Part of that step has been changed since and stays as it is.');
  }

  /** A bandmate's change (or a resync) to the open shared song. While playing, it waits for a quiet moment. */
  applySharedSong(song: Song): void {
    if (this.current?.source !== 'shared') return;
    // The draft being reviewed stays on screen; the band's song shows when review ends.
    if (this.drafts.viewing(this.current.id)) {
      this.remotePending = song;
      return;
    }
    if (this.playing && !this.editing) {
      this.remotePending = song;
      if (!this.remoteTimer) {
        const wait = Math.max(0, REMOTE_WHILE_PLAYING_MS - (performance.now() - this.remoteAt));
        this.remoteTimer = setTimeout(() => {
          this.remoteTimer = null;
          const s = this.remotePending;
          this.remotePending = null;
          if (s) this.showSharedSong(s, true);
        }, wait);
      }
      return;
    }
    this.showSharedSong(song, true);
  }

  /** Show this version of the open shared song: at once, or (`paced`) when bandmates' edits are next drawn. */
  private showSharedSong(song: Song, paced = false): void {
    const p = this.player;
    if (!p || this.current?.source !== 'shared') return;
    this.remoteAt = performance.now();
    // Everything but the drawing happens now: the user's next edit has to start from this version.
    this.songData = song;
    this.songSections = song.sections.map((x) => ({ id: x.id, name: x.name }));
    this.songTrackRoles = song.tracks.map((t) => t.role);
    const ed = this.editor;
    if (this.editing && ed) {
      const caret = anchorOf(ed.song, ed.caret);
      const tracksBefore = ed.song.tracks;
      const trackBefore = ed.caret.trackId;
      ed.adopt(song, (caret && caretAt(song, caret)) ?? ed.caret);
      if (song.tracks !== tracksBefore)
        this.remapTracks(
          tracksBefore.map((t) => t.id),
          song,
        );
      this.followEditedTrack(trackBefore);
      this.editCaret = ed.caret;
      // Tracks were added, removed or moved: the mixer and the score must agree on which is which.
      if (!sameTracks(song, tracksBefore)) paced = false;
      if (paced) this.remoteDraw.request();
      else this.drawShared();
      this.syncEditState();
      return;
    }
    if (this.mixer.length !== song.tracks.length) {
      // Tracks were added or removed: load it like a new song (keeps the position).
      this.pendingBar = this.bar;
      void this.open(this.current, false);
      return;
    }
    if (paced) this.remoteDraw.request();
    else this.drawShared();
  }

  /** Draw the open shared song as it is now. */
  private drawShared(): void {
    const song = this.songData;
    if (!song || this.current?.source !== 'shared') return this.remoteDraw.cancel();
    const shown = this.editing ? [this.editTrack] : this.mixer.filter((m) => m.shown).map((m) => m.index);
    this.player?.renderEdit(editTex(song), shown.length ? shown : [0], this.remoteDraw.take(0), SHARED_MIDI_DELAY_MS);
    const hear = this.hearWhenDrawn;
    this.hearWhenDrawn = null;
    if (hear && this.editing) this.player?.auditionBeat(...hear);
  }

  /** Draw the user's own edit to a shared song: now, or (false) with the next drawing when one is under way, unless it `must` be now. */
  private drawOwn(changedFrom: number, must = false): boolean {
    const song = this.songData;
    if (!song || (this.remoteDraw.busy && !must)) {
      this.remoteDraw.request(true);
      return false;
    }
    this.player?.renderEdit(editTex(song), [this.editTrack], this.remoteDraw.take(changedFrom), SHARED_MIDI_DELAY_MS);
    return true;
  }

  /**
   * Claude changed the open shared song (MCP, docs/09#commands): only what it changed between the
   * version it read and its new one goes out, so bandmates' edits since are kept.
   */
  /** Claude's note on a bar of the open shared song (docs/22#notes), or a note it resolves. */
  private applySharedNote(c: SharedNoteCommand): void {
    const song = this.songData;
    if (this.current?.id !== c.songId || !song) return this.notify('Claude’s note is for a shared song that isn’t open.');
    if ('resolve' in c) {
      if (this.shared.notes.some((n) => n.id === c.resolve)) this.shared.resolveNote(c.resolve, true);
      return;
    }
    const track = c.track && song.tracks.some((t) => t.id === c.track) ? c.track : null;
    if (c.bar > writtenBars(song).length) return this.notify(`Claude’s note is for bar ${c.bar}, which this song doesn’t have.`);
    if (this.shared.addNote(c.bar - 1, track, c.text.slice(0, 2000), 'claude')) this.notify(`Claude added a note to bar ${c.bar}.`);
  }

  /**
   * Claude's edit of the open shared song: what changed between the song Claude read (`base`)
   * and its new version goes to everyone. The outcome is reported back in the shared song file
   * (`claudeEdits`), so Claude learns when an edit didn't land instead of re-reading in vain.
   */
  private applySharedEdit(c: { songId: string; base: unknown; song: unknown; editId?: string }): void {
    const report = (ok: boolean, message: string, drafted = false) => {
      if (!ok) this.notify(message);
      if (c.editId)
        this.claudeEdits = [
          ...this.claudeEdits,
          { id: c.editId, ok, message, at: new Date().toISOString(), ...(drafted ? { drafted: true as const } : {}) },
        ].slice(-10);
    };
    const conn = this.shared.conn;
    if (this.current?.id !== c.songId || conn?.shared.id !== c.songId || !conn.doc)
      return report(false, 'Claude edited a shared song that isn’t open.');
    if (!conn.editable) return report(false, `Claude’s change didn’t go through: ${this.shared.blocker ?? 'not connected.'}`);
    const base = validate(c.base).song;
    const next = validate(c.song).song;
    if (!base || !next) return report(false, 'Claude’s change to the shared song wasn’t a valid song.');
    // With review on (or a draft already waiting), the edit becomes a draft here (docs/34).
    if (this.settings.claude.reviewSharedEdits || this.drafts.get(c.songId)) {
      let r;
      try {
        r = this.drafts.add(c.songId, conn.doc.song, conn.doc.keys, base, next);
      } catch (e) {
        console.error('Claude’s shared draft failed', e);
        return report(false, `Claude’s change to the shared song couldn’t be drafted: ${e instanceof Error ? e.message : String(e)}`);
      }
      const who = this.settings.profile.name.trim() || 'the user';
      if (!r)
        return report(
          true,
          this.drafts.get(c.songId) ? 'No change: the draft already was like this.' : 'No change: the shared song already was like this.',
          !!this.drafts.get(c.songId),
        );
      if (!r.draft) {
        if (this.drafts.reviewing === c.songId) this.endReview();
        this.notify('Claude’s draft now matches the band’s song, so it was dropped.');
        return report(true, 'No change left: the draft now matches the band’s song, so it was dropped. Nothing was sent to the band.');
      }
      const what = describeChanges(r.changes);
      report(
        true,
        `Drafted for review: ${what}. Nothing was sent to the band yet; ${who} accepts or discards the draft in ${PRODUCT_NAME}.`,
        true,
      );
      if (this.drafts.viewing(c.songId)) void this.showReviewSong();
      else
        this.notify(`Claude drafted changes (${what}). Review them before the band gets them.`, {
          label: 'Review',
          run: () => this.reviewDraft(),
        });
      return;
    }
    let ops;
    try {
      // New bars Claude wrote have no id yet and copied bars repeat one: changeOps gives them
      // their own (before, an edit that added bars threw here and never landed).
      ops = changeOps(base, next, conn.doc.keys);
    } catch (e) {
      console.error('Claude’s shared edit failed', e);
      return report(false, `Claude’s change to the shared song couldn’t be applied: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!ops.length) return report(true, 'No change: the shared song already was like this.');
    const sent = conn.ops(ops, 'claude');
    if (sent === 'tooBig') return report(false, `Claude’s change to the shared song didn’t go through: ${BATCH_TOO_BIG}`);
    if (!sent) return report(false, 'Claude’s change to the shared song had nothing that could be sent.');
    const live = conn.doc.song;
    this.showSharedSong(live);
    this.notify('Claude changed the shared song. Everyone sees it now.');
    report(true, `Applied ${ops.length} change${ops.length === 1 ? '' : 's'}; sent to everyone in the song.`);
  }

  // ── Drafts of Claude's edits (docs/34) ───────────────────────────────────

  /** The open shared song's pending draft, if any. */
  get openDraft(): ClaudeDraft | null {
    const cur = this.current;
    return (cur?.source === 'shared' && this.drafts.get(cur.id)) || null;
  }

  /** Show the open song's draft for review (read-only, changed bars outlined). */
  async reviewDraft(): Promise<void> {
    const d = this.openDraft;
    if (!d) return;
    if (this.editing) await this.exitEdit(false);
    this.drafts.reviewing = d.songId;
    this.drafts.showDraft = true;
    await this.showReviewSong();
    const first = this.drafts.changes(d.songId)?.bars[0];
    if (first) this.seekWritten(first - 1);
  }

  /** Seek to the first play of written bar `index` (0-based). */
  private seekWritten(index: number): void {
    const i = this.settledTimeline()?.bars.findIndex((b) => b.masterBarIndex === index) ?? -1;
    if (i >= 0) this.seekBar(i);
  }

  /** While reviewing: show the draft (true) or the band's current song (false). */
  async setDraftView(draft: boolean): Promise<void> {
    if (!this.drafts.reviewing || this.drafts.showDraft === draft) return;
    // The editor must never hold the draft: its edits would go to the band.
    if (draft && this.editing) await this.exitEdit(false);
    this.drafts.showDraft = draft;
    await this.showReviewSong();
  }

  /** Leave review: back to the band's song. */
  endReview(): void {
    if (!this.drafts.reviewing) return;
    this.drafts.reviewing = null;
    void this.showReviewSong();
  }

  /** Render what review mode calls for: the draft, or the live song. */
  private async showReviewSong(): Promise<void> {
    const cur = this.current;
    if (cur?.source !== 'shared') return;
    let song = this.drafts.viewing(cur.id) ? this.drafts.get(cur.id)!.song : (this.shared.live(cur.id) ?? this.remotePending);
    this.remotePending = null;
    // Offline there is no live copy: the band's song is the last one seen (the cache).
    if (!song) {
      const stored = await this.readShared(cur);
      song = stored ? (validate(JSON.parse(stored.data)).song ?? null) : null;
      if (this.current !== cur || this.drafts.viewing(cur.id)) return;
    }
    if (song) this.showSharedSong(song);
  }

  /** Written bars (1-based) the open draft changes, for outlines and jumping. */
  get draftBars(): number[] {
    const d = this.openDraft;
    const bars = d ? (this.drafts.changes(d.songId)?.bars ?? []) : [];
    const shown = this.songData;
    if (!d || this.drafts.viewing(d.songId) || !shown) return bars;
    // The current song: the same bars, found by id (bars Claude added aren't there).
    const out = new Set<number>();
    for (const b of bars) {
      const id = barIdAt(d.song, b - 1);
      if (id) for (const i of writtenIndexesOf(shown, id)) out.add(i + 1);
    }
    return [...out].sort((a, b) => a - b);
  }

  /** Jump to the next (or previous) changed bar of the draft being reviewed. */
  nextDraftBar(dir: 1 | -1): void {
    const bars = this.draftBars;
    if (!bars.length) return;
    const at = (this.timeline?.bars[this.bar]?.masterBarIndex ?? -1) + 1;
    const next = dir > 0 ? (bars.find((b) => b > at) ?? bars[0]!) : ([...bars].reverse().find((b) => b < at) ?? bars[bars.length - 1]!);
    this.seekWritten(next - 1);
  }

  /** Where bandmates changed what the open draft changes since it started (accepting overwrites it). */
  draftOverlapNow(): { bars: number[]; other: boolean; count: number } | null {
    const d = this.openDraft;
    const conn = this.shared.conn;
    if (!d || conn?.shared.id !== d.songId || !conn.doc) return null;
    try {
      return draftOverlap(d.base, d.song, conn.doc.keys, conn.doc.song);
    } catch (e) {
      console.error('draft overlap failed', e);
      return null;
    }
  }

  /** Why the open draft can't be accepted now, or null. */
  get draftAcceptBlocker(): string | null {
    const d = this.openDraft;
    if (!d) return 'There is no draft.';
    const conn = this.shared.conn;
    if (conn?.shared.id !== d.songId || !conn.doc || !conn.editable) return this.shared.blocker ?? 'Not connected.';
    return null;
  }

  /** Send the open draft to the band as one change labelled Claude's, merged with what they did meanwhile. */
  acceptDraft(): boolean {
    const d = this.openDraft;
    const conn = this.shared.conn;
    const blocker = this.draftAcceptBlocker;
    if (!d || blocker || !conn?.doc) {
      if (blocker) this.notify(`The draft can’t be accepted now: ${blocker}`);
      return false;
    }
    let ops;
    try {
      ops = changeOps(d.base, d.song, conn.doc.keys);
    } catch (e) {
      console.error('accepting Claude’s draft failed', e);
      this.notify(`The draft couldn’t be applied: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
    if (ops.length) {
      const sent = conn.ops(ops, 'claude');
      if (sent === 'tooBig') return false; // the connection said why; the draft stays
      if (!sent) {
        this.notify('The draft had nothing that could be sent.');
        return false;
      }
    }
    this.drafts.remove(d.songId, 'accepted');
    this.remotePending = null;
    this.showSharedSong(conn.doc.song);
    this.notify(ops.length ? 'Claude’s draft went to everyone in the song.' : 'The band’s song already had Claude’s changes.');
    return true;
  }

  /** Throw the open draft away; nothing is sent. */
  discardDraft(): void {
    const d = this.openDraft;
    if (!d) return;
    const reviewing = this.drafts.reviewing === d.songId;
    this.drafts.remove(d.songId, 'discarded');
    if (reviewing) void this.showReviewSong();
    this.notify('Discarded Claude’s draft. The band’s song is unchanged.', {
      label: 'Undo',
      run: () => {
        if (!this.shared.byId(d.songId)) this.notify('That song isn’t on this device any more.');
        else if (!this.drafts.restore(d)) this.notify('Claude has suggested something new since. That draft is the one here now.');
      },
    });
  }

  /** The open shared song's connection changed. */
  sharedStateChanged(state: ConnectionState, why?: string): void {
    if (state === 'offline' && this.editing && this.current?.source === 'shared') {
      const lost = halfTyped() ? ', and what you were typing wasn’t kept' : '';
      void this.exitEdit();
      this.notify(`Connection lost${lost}. Editing this shared song pauses until it’s back; you can still play it.`);
    } else if (state === 'gone') this.notify(why ?? 'This song is no longer shared with you.');
  }

  /** After sharing it with a band: the library copy goes to the trash and the shared one opens. */
  async moveToShared(entry: SongEntry, sharedId: string): Promise<void> {
    if (this.editing) await this.exitEdit(false);
    if (this.saving) await this.flushSave();
    await this.backing?.flushSave();
    // The song is shared by now: from here on nothing may fail the share, or be lost with the library copy.
    const kept = await this.copyAudio(entry.id, sharedId);
    try {
      if (kept) throw new Error(kept);
      await this.library.remove(entry.id);
      if (this.saving?.id === entry.id) this.dropUnsaved();
    } catch (e) {
      this.notify(`${entry.title} is shared. Your own copy stays too: ${(e as Error).message}`);
    }
    await this.refreshLibrary();
    const shared = this.entries.find((e) => e.id === sharedId);
    if (shared) await this.open(shared, false);
  }

  /**
   * A song's takes and backing tracks go with it when it becomes shared (the takes upload once it's
   * open) and when a shared song is copied to the library. What went wrong, or null.
   */
  private async copyAudio(from: string, to: string): Promise<string | null> {
    try {
      const rec = this.recorderBackend;
      const index = await rec?.read(from, 'takes.json');
      if (rec && index) {
        const takes = parseTakes(new TextDecoder().decode(index));
        for (const [key, tt] of Object.entries(takes.tracks)) {
          const here: Take[] = [];
          for (const t of tt.takes) {
            // A bandmate's take that was never played here has no audio on this device.
            const audio = await rec.read(from, t.file);
            if (!audio) continue;
            await rec.write(to, t.file, audio);
            const { by: _by, shared: _shared, ...own } = t;
            here.push(own);
          }
          takes.tracks[key] = { active: here.some((t) => t.id === tt.active) ? tt.active : null, takes: here };
        }
        await rec.write(to, 'takes.json', new TextEncoder().encode(serializeTakes(takes)));
      }
      const backing = this.backingBackend;
      const list = await backing?.read(from, 'clips.json');
      if (backing && list) {
        const clips = parseClips(new TextDecoder().decode(list));
        for (const file of clips.clips.flatMap((c) => [c.file, c.peaks]).filter(Boolean)) {
          const bytes = await backing.read(from, file);
          if (!bytes) continue;
          const out = await backing.openWrite(to, file);
          try {
            for (let at = 0; at < bytes.length; at += AUDIO_CHUNK) await out.write(bytes.subarray(at, at + AUDIO_CHUNK));
            await out.close();
          } catch (e) {
            await out.abort();
            throw e;
          }
        }
        await backing.writeIndex(to, serializeClips(clips));
      }
      return null;
    } catch (e) {
      console.error('copying takes and backing tracks failed', e);
      return e instanceof Error ? e.message : String(e);
    }
  }

  /** A shared song was left or deleted on this device. */
  async sharedForgotten(id: string): Promise<void> {
    this.drafts.forget(id);
    await this.refreshLibrary();
    if (this.current?.id !== id) return;
    const next = this.listed[0];
    if (next) await this.open(next, false);
  }

  /**
   * Tracks were added, removed or reordered by an edit (or its undo): carry each track's mixer
   * settings over by id, so mutes and volumes stay with their track.
   */
  private remapTracks(before: string[], song: Song): void {
    const old = this.mixer;
    const overrides = this.programOverrides;
    this.programOverrides = {};
    this.mixer = song.tracks.map((t, i) => {
      const j = before.indexOf(t.id);
      if (j >= 0 && overrides[j] !== undefined) this.programOverrides[i] = overrides[j]!;
      const m = j >= 0 ? old[j] : undefined;
      return m
        ? { ...m, index: i, name: t.name }
        : {
            index: i,
            name: t.name,
            isPercussion: t.kind === 'drums',
            mute: false,
            solo: false,
            volume: 1,
            mine: false,
            shown: false,
            program: 0,
            pan: t.pan ?? 0,
            reverb: 1,
          };
    });
    this.player?.setPrograms(this.programOverrides);
  }

  private syncEditState(): void {
    const ed = this.editor;
    this.editSong = ed?.song ?? null;
    this.editSelection = ed?.selection() ?? null;
    this.editCanUndo = !!ed?.history.canUndo;
    this.editCanRedo = !!ed?.history.canRedo;
    if (ed) this.editPen = { ...ed.pen };
    this.editInsert = !!ed?.insertMode;
    this.scheduleCheck();
  }

  /** What the caret is on, for the editor's toolbar and dock. */
  readonly editInfo = $derived.by((): EditInfo | null => {
    const song = this.editSong;
    const c = this.editCaret;
    if (!song || !c) return null;
    try {
      const at = locate(song, c);
      const note = at.beat.notes?.find((n) => n.s === c.string);
      const piece = at.track.kind === 'drums' ? DRUM_LANES[c.string - 1] : undefined;
      const key = at.track.kind === 'keys' ? keyAt(c) : undefined;
      const keyMidi = key ? parsePitch(key) : null;
      return {
        bar: c.bar + 1,
        bars: writtenBars(song).length,
        beat: c.beat + 1,
        beats: at.beats.length,
        string: c.string,
        strings: rowCount(at.track),
        drums: piece
          ? {
              piece,
              lane: DRUM_LANE_NAMES[piece],
              hit: !at.beat.rest && !!at.beat.drums?.includes(piece),
              hits: new Set(at.beat.rest ? [] : at.beat.drums),
              accent: !!at.beat.accent,
            }
          : null,
        keys: key
          ? {
              pitch: key,
              hit: !at.beat.rest && !!at.beat.pitches?.some((p) => parsePitch(p) === keyMidi),
              count: at.beat.pitches?.length ?? 0,
            }
          : null,
        d: at.beat.d,
        dots: at.beat.dots ?? 0,
        triplet: at.beat.tuplet?.[0] === 3 && at.beat.tuplet[1] === 2,
        rest: !!at.beat.rest || !(at.beat.notes?.length || at.beat.drums?.length || at.beat.pitches?.length),
        fret: note ? note.f : null,
        tech: new Set(note?.tech ?? []),
        tie: !!note?.tie,
        bend: note?.bend ?? null,
        chord: at.beat.chord,
        pick: at.beat.pick,
        tremolo: at.beat.tremolo,
        dynamic: at.beat.dynamic,
        text: at.beat.text,
        alike: barsAlike(song, at.beat.src.path, c.trackId),
        section: at.bar.sectionName,
        part: partNameAt(song, at.bar.index),
        sectionBar: at.bar.sectionBar + 1,
        sectionBars: song.sections[at.bar.sectionIndex]?.bars.length ?? 1,
        tempo: at.bar.tempo,
        tempoChange: at.bar.tempoChange,
        tempoFrom: writtenBars(song).findLastIndex((b, i) => i <= c.bar && b.tempoChange !== undefined) + 1,
        timeSignature: [at.bar.timeSignature[0]!, at.bar.timeSignature[1]!],
        marker: at.bar.marker,
        sectionRepeat: song.sections[at.bar.sectionIndex]?.repeat ?? 1,
        sectionPlays: (song.arrangement ?? song.sections.map((s) => s.id)).filter((id) => id === at.bar.sectionId).length,
        entry: at.bar.occurrence + 1,
        entries: (song.arrangement ?? song.sections).length,
      };
    } catch {
      return null;
    }
  });

  /**
   * Warnings for the song being edited, re-checked shortly after the edits stop (validate takes
   * ~80 ms on a 1000-bar song, too slow for every key). Errors would be a bug in an edit op.
   */
  editDiagnostics = $state.raw<Diagnostic[]>([]);
  /** The song being edited has no notes yet (shows the first-steps hint). */
  readonly editEmpty = $derived(!!this.editSong && songIsEmpty(this.editSong));
  private diagTimer: ReturnType<typeof setTimeout> | undefined;
  private checkedSong: Song | null = null;

  private scheduleCheck(): void {
    clearTimeout(this.diagTimer);
    const song = this.editSong;
    if (!song) {
      this.checkedSong = null;
      this.editDiagnostics = [];
      return;
    }
    if (song === this.checkedSong) return;
    this.diagTimer = setTimeout(() => {
      if (this.editSong !== song) return;
      this.checkedSong = song;
      // "Track never plays a note" is noise on a song that has no notes yet.
      const empty = songIsEmpty(song);
      this.editDiagnostics = validateSnapshot(song).diagnostics.filter((d) => d.severity !== 'info' && !(empty && d.code === 'W106'));
    }, 250);
  }

  /** Move the caret to where a warning points (its bar, and its beat when it is on the edited track). */
  goToDiagnostic(d: Diagnostic): void {
    const ed = this.editor;
    const loc = d.location;
    this.diagnosticsOpen = false;
    if (!ed || !loc?.section) return;
    const bars = writtenBars(ed.song);
    const bar = bars.find((b) => b.sectionId === loc.section && b.sectionBar === (loc.bar ?? 1) - 1);
    if (!bar) return;
    let beat = 0;
    if (loc.track === ed.caret.trackId && loc.beat) {
      const i = bar.tracks[ed.caret.trackId]?.beats.findIndex((b) => b.src.beatIndex === loc.beat! - 1 && b.src.copy === 0) ?? -1;
      if (i >= 0) beat = i;
    }
    if (ed.place({ ...ed.caret, bar: bar.index, beat })) this.editCaret = ed.caret;
    this.editSelection = null;
  }

  /** Go to a written bar (a note on a bar): the caret there in Edit mode, else the play position. */
  goToWrittenBar(written: number, trackId?: string): void {
    const ed = this.editor;
    if (ed && this.editing) {
      const track = trackId && trackId === ed.caret.trackId ? trackId : ed.caret.trackId;
      if (ed.place({ ...ed.caret, trackId: track, bar: written, beat: 0 })) this.editCaret = ed.caret;
      this.editSelection = null;
      return;
    }
    const i = this.timeline?.bars.findIndex((b) => b.masterBarIndex === written) ?? -1;
    if (i >= 0) this.seekBar(i);
  }

  /** A click on the score in edit mode: put the caret on the beat and string under it. */
  placeCaret(x: number, y: number, extend = false): void {
    const ed = this.editor;
    const hit = this.player?.hitTest(x, y);
    if (!ed || !hit || hit.trackIndex !== this.editTrack) return;
    const at = { trackId: ed.caret.trackId, bar: hit.masterBar, beat: hit.beat, string: hit.string };
    const hadSelection = !!ed.anchor;
    if ((extend ? ed.extendTo(at) : ed.place(at)) || hadSelection) this.editCaret = ed.caret;
    this.editSelection = ed.selection();
  }

  /** Right-click menu on a bar in Play: at a point of the score, or for the bar the song is at (the Menu key). */
  playMenuAt(pt: { x: number; y: number } | null): { label: string; items: MenuBuild } | null {
    const tl = this.score ? this.timeline : null;
    if (!tl?.bars.length || this.editing || this.mode !== 'play') return null;
    let bar = this.bar;
    if (pt) {
      const written = this.player?.barAt(pt.x, pt.y) ?? null;
      // A repeated bar is played more than once: the time nearest to where the song is.
      const times = tl.bars.filter((b) => b.masterBarIndex === written).map((b) => b.index);
      if (!times.length) return null;
      bar = times.reduce((a, b) => (Math.abs(b - this.bar) < Math.abs(a - this.bar) ? b : a));
    }
    const track = pt ? this.player?.hitTest(pt.x, pt.y)?.trackIndex : undefined;
    return { label: `Bar ${bar + 1}`, items: (m) => m.barItems(this, bar, track) };
  }

  /** Into Edit with the caret on a played bar: the track that was pointed at, or else as Edit does. */
  editFrom(bar: number, track = this.lastEditedTrack ?? this.mixer.find((t) => t.mine)?.index ?? 0): void {
    this.seekBar(bar);
    // A song that is edited as a copy is opened first.
    if (this.current?.source === 'builtin' || this.current?.format !== 'json') this.pendingBar = bar;
    this.enterEdit(track);
    const ed = this.editor;
    const written = this.timeline?.bars[bar]?.masterBarIndex;
    if (!this.editing || !ed || written === undefined) return;
    if (ed.place({ ...ed.caret, bar: written, beat: 0 })) this.editCaret = ed.caret;
    this.editSelection = null;
  }

  /**
   * Right-click menu in Edit mode (docs/23 CM4). `pt` is a point of the score in host coordinates;
   * without one (the Menu key) the menu is for the caret. A right-click on a beat outside the
   * selection moves the caret there; on one inside it, the selection stays. Empty space in a bar gets
   * the bar menu. Null when there is nothing to offer.
   */
  editMenuAt(pt: { x: number; y: number } | null): { label: string; items: MenuBuild } | null {
    const ed = this.editor;
    const p = this.player;
    if (!this.editing || !ed || !p) return null;
    let bar: number | null = null;
    if (pt) {
      const hit = p.hitTest(pt.x, pt.y);
      if (hit && hit.trackIndex === this.editTrack) {
        const inSelection = this.selectionSpans().some((s) => s.bar === hit.masterBar && hit.beat >= s.first && hit.beat <= s.last);
        if (!inSelection) this.placeCaret(pt.x, pt.y);
      } else {
        bar = p.barAt(pt.x, pt.y);
        if (bar === null) return null;
        const inSelection = this.selectionSpans().some((s) => s.bar === bar);
        if (!inSelection) {
          if (ed.caret.bar !== bar) ed.place({ ...ed.caret, bar, beat: 0 });
          else ed.anchor = null;
          this.editCaret = ed.caret;
          this.editSelection = ed.selection();
        }
      }
    }
    const sel = this.editSelection;
    const host: EditMenuHost = {
      run: (r) => this.runEditRow(r),
      kind: (ed.kind ?? 'guitar') as EditMenuHost['kind'],
      hasClip: ed.hasClip,
      selectedBeats: sel ? rangeBeats(ed.song, sel) : 0,
      harmonize: this.settings.display.harmonize,
      detailsOpen: this.panel === 'details',
      playing: this.playing,
      playPause: () => this.playPause(),
      shared: this.current?.source === 'shared',
    };
    if (bar !== null) return { label: `Bar ${bar + 1}`, items: (m) => m.editBarMenu(host) };
    const label = host.selectedBeats > 1 ? `${host.selectedBeats} beats selected` : `Bar ${ed.caret.bar + 1}, beat ${ed.caret.beat + 1}`;
    return { label, items: (m) => m.editNoteMenu(host) };
  }

  /** The selection, bar by bar (rendered beat indices), for the score overlay. */
  selectionSpans(): { bar: number; first: number; last: number }[] {
    const ed = this.editor;
    const r = this.editSelection;
    return ed && r ? rangeSpans(ed.song, r) : [];
  }

  /** "3 beats selected" for the status line. */
  readonly selectionLabel = $derived.by(() => {
    const song = this.editSong;
    const r = this.editSelection;
    if (!song || !r) return null;
    const n = rangeBeats(song, r);
    return `${n} beat${n === 1 ? '' : 's'} selected`;
  });
}

/** What can be open at the side of the tab. */
export type SidePanel = 'mix' | 'progress' | 'band' | ModePanel;
/** Those of one mode: they are there as the mode opens, and give the place back when it ends. */
type ModePanel = 'details' | 'take';
const isOfMode = (panel: SidePanel): panel is ModePanel => panel === 'details' || panel === 'take';
/** The parts of the recording window. */
export type RecordingPart = 'input' | 'tune' | 'timing' | 'export';

/** A panel stands beside the tab, not on it. */
const hasRoom = () => typeof window !== 'undefined' && window.innerWidth >= NARROW_WIDTH;

/** The shortcuts that work on a page too, where there is no song to play or to edit. */
export const PAGE_ACTIONS = new Set<Action>(['toggleLibrary', 'importFile', 'newSong', 'help', 'palette']);

/** The beat and note under the edit caret (1-based positions, for display). */
export interface EditInfo {
  bar: number;
  bars: number;
  beat: number;
  beats: number;
  string: number;
  strings: number;
  /** On a drum track: the caret's lane, whether the beat hits it, all it hits, and its accent. */
  drums: { piece: DrumPiece; lane: string; hit: boolean; hits: ReadonlySet<string>; accent: boolean } | null;
  /** On a keys track: the caret row's pitch, whether the beat plays it, and how many notes the beat has. */
  keys: { pitch: string; hit: boolean; count: number } | null;
  d: number;
  dots: number;
  triplet: boolean;
  rest: boolean;
  fret: number | 'x' | null;
  tech: Set<string>;
  tie: boolean;
  bend: Bend | null;
  chord?: string;
  pick?: Beat['pick'];
  tremolo?: Beat['tremolo'];
  dynamic?: Beat['dynamic'];
  text?: string;
  /** In how many bars the pattern this beat comes from is used. An edit gives this bar beats of its own. 0: no pattern, or used once. */
  alike: number;
  section: string;
  /** The same, as the map names this place: "Verse 2". */
  part: string;
  /** 1-based bar in the section, and the section's bar count. */
  sectionBar: number;
  sectionBars: number;
  /** Tempo in effect, and the tempo change set on this bar, if any. */
  tempo: number;
  tempoChange?: number;
  /** Without a change of its own: the bar the tempo comes from, 0 for the song's own. */
  tempoFrom: number;
  timeSignature: [number, number];
  marker?: string;
  /** The section's repeat count, how many arrangement entries play it, and this entry's place (1-based). */
  sectionRepeat: number;
  sectionPlays: number;
  entry: number;
  entries: number;
}

/** How many bars use the pattern a beat comes from. */
function barsAlike(song: Song, beatPath: string, trackId: string): number {
  const id = /^\/patterns\/([^/]+)\//.exec(beatPath)?.[1];
  if (!id) return 0;
  const uses = writtenBars(song).filter((b) => b.tracks[trackId]?.beats.some((x) => x.src.path.startsWith(`/patterns/${id}/`))).length;
  return uses > 1 ? uses : 0;
}

/** Bytes of a backing track copied at a time. */
const AUDIO_CHUNK = 4 << 20;

/** How long the closing window waits for a write. */
const CLOSE_WAIT_MS = 1500;

/** The promise's value, or undefined when it takes longer than a closing window waits. */
const inTime = <T>(p: T | Promise<T>): Promise<T | undefined> =>
  Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), CLOSE_WAIT_MS))]);

/** Where edits are kept that a closing tab had no time to save, or a closing window couldn't. */
const UNSAVED_KEY = 'unsaved';

/** A song's edits kept there: what `saveSong` takes. */
interface Unsaved {
  id: string;
  base: number;
  squash: boolean;
  json: string;
}

/** Autosave bookkeeping for one song's edits. */
interface SaveState {
  id: string;
  /** Revision on disk that the next save builds on. */
  base: number;
  /** False for the first save of an edit session, which adds a history entry. */
  squash: boolean;
  /** Last song written (or loaded), and the newest one waiting to be written. */
  saved: Song;
  pending: Song | null;
  timer: ReturnType<typeof setTimeout> | null;
  chain: Promise<void>;
}

function songOf(src: ReturnType<typeof prepare>): Song | undefined {
  return src.kind === 'tex' ? src.song : undefined;
}

/** Meta for a revision the user wrote in the editor: updatedBy user, and editedBy on someone else's song. */
function withUserEdit(meta: Song['meta'], revision: number): Song['meta'] {
  const others = meta.author !== undefined && meta.author !== 'user';
  const editedBy = others && !meta.editedBy?.includes('user') ? [...(meta.editedBy ?? []), 'user' as const] : meta.editedBy;
  return { ...meta, revision, updatedBy: 'user', ...(editedBy ? { editedBy } : {}) };
}

/** The draft as the shared song file lists it for Claude (docs/09#shared-song). */
function draftForClaude(d: ClaudeDraft, c: DraftChanges) {
  return { rev: d.rev, song: d.song, bars: c.bars, removedBars: c.removedBars, other: c.other, edits: d.edits, updatedAt: d.updatedAt };
}
