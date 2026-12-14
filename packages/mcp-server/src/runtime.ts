// Heartbeat (`runtime/app.json`, written by the app) and the command queue (`runtime/commands/`,
// written here). docs/09#heartbeat-runtimeappjson.

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ulid } from 'ulid';
import { atomicWrite, readJson } from './fs.ts';

export const HEARTBEAT_STALE_MS = 6_000;

export interface Heartbeat {
  pid?: number;
  version?: string;
  updatedAt: string;
  openSongId?: string | null;
  position?: { section?: string; bar?: number } | null;
  playing?: boolean;
  /** Practice state while a song is open; bars are 1-based, in played order. */
  practice?: PracticeState | null;
  /** The open song's mixer. `index` is what the `mixer` command takes. */
  tracks?: TrackState[] | null;
  /** The open song's reverb 0–1 (its own, or the app's default). */
  reverb?: number | null;
  /** Present while the tab editor is open (docs/09#heartbeat-runtimeappjson). */
  editor?: EditorState | null;
}

export interface PracticeState {
  speed: number;
  loop: { firstBar: number; lastBar: number; enabled: boolean } | null;
  metronome: boolean;
  countIn: boolean;
  trainer: { speed: number } | null;
}

export interface TrackState {
  index: number;
  name: string;
  mute: boolean;
  solo: boolean;
  volume: number;
  /** −1 (left) … 1 (right); missing from apps before 0.10.2. */
  pan?: number;
  /** Reverb send 0–1 (share of the song's reverb). */
  reverb?: number;
  percussion?: boolean;
}

/** The app's tab editor, as the heartbeat reports it. */
export interface EditorState {
  songId: string;
  /** Revision on disk that the editor's next save builds on. */
  revision?: number;
  /** True while the editor holds edits not saved yet (autosave runs 1.5 s after the last edit). */
  dirty: boolean;
  caret?: { trackId: string; bar: number; beat: number; string: number };
  /** Range selection; null until the editor has one. */
  selection?: unknown;
}

export interface AppStatus {
  running: boolean;
  version?: string;
  openSongId?: string;
  position?: { section?: string; bar?: number };
  playing?: boolean;
  practice?: PracticeState;
  tracks?: TrackState[];
  reverb?: number;
  editor?: EditorState;
}

export async function readAppStatus(root: string, now = Date.now()): Promise<AppStatus> {
  const hb = await readJson<Heartbeat>(join(root, 'runtime', 'app.json'));
  const at = hb?.updatedAt ? Date.parse(hb.updatedAt) : NaN;
  if (!hb || !Number.isFinite(at) || now - at > HEARTBEAT_STALE_MS) return { running: false };
  const s: AppStatus = { running: true };
  if (hb.version) s.version = hb.version;
  if (hb.openSongId) s.openSongId = hb.openSongId;
  if (hb.position) s.position = hb.position;
  if (typeof hb.playing === 'boolean') s.playing = hb.playing;
  if (hb.practice && typeof hb.practice.speed === 'number') s.practice = hb.practice;
  if (Array.isArray(hb.tracks)) s.tracks = hb.tracks;
  if (typeof hb.reverb === 'number') s.reverb = hb.reverb;
  const ed = hb.editor;
  if (ed && typeof ed.songId === 'string' && typeof ed.dirty === 'boolean') s.editor = ed;
  return s;
}

export interface OpenCommand {
  songId: string;
  section?: string;
  bar?: number;
  loop?: boolean;
  speed?: number;
}

/** Queue an `open` command for the app. Returns the command id. */
export async function queueOpen(root: string, cmd: OpenCommand, now = new Date()): Promise<string> {
  const id = ulid(now.getTime());
  await atomicWrite(
    join(root, 'runtime', 'commands', `${id}.json`),
    JSON.stringify({ v: 1, cmd: 'open', ...cmd, createdAt: now.toISOString() }),
  );
  return id;
}

export interface AudioCommand {
  /** Whole-mix reverb, 0 (off) to 1. */
  reverb?: number;
  /** `default` (built-in sounds) or a file name in `soundfonts/`. */
  soundFont?: string;
}

/** Queue an `audio` command: the app applies it to its settings (it stays the only writer of settings.json). */
export async function queueAudio(root: string, cmd: AudioCommand, now = new Date()): Promise<string> {
  const id = ulid(now.getTime());
  await atomicWrite(
    join(root, 'runtime', 'commands', `${id}.json`),
    JSON.stringify({ v: 1, cmd: 'audio', ...cmd, createdAt: now.toISOString() }),
  );
  return id;
}

export interface PlaybackCommand {
  playing?: boolean;
  /** Bar `bar` (1-based) of `section`'s first pass; without a section, a song bar. */
  seek?: { section?: string; bar?: number };
  /** 0.25–2 (1 = 100 %). */
  speed?: number;
  /** A range is a `section` (first pass, `fromBar`/`toBar` counted inside it) or song bars `fromBar`/`toBar`. */
  loop?: { enabled?: boolean; section?: string; fromBar?: number; toBar?: number };
  metronome?: boolean;
  countIn?: boolean;
  trainer?: boolean;
}

/** Queue a `playback` command: the app does what the dock buttons do (play last). */
export async function queuePlayback(root: string, cmd: PlaybackCommand, now = new Date()): Promise<string> {
  const id = ulid(now.getTime());
  await atomicWrite(
    join(root, 'runtime', 'commands', `${id}.json`),
    JSON.stringify({ v: 1, cmd: 'playback', ...cmd, createdAt: now.toISOString() }),
  );
  return id;
}

export interface MixerChange {
  index: number;
  mute?: boolean;
  solo?: boolean;
  /** 0–1. */
  volume?: number;
  /** −1 (left) … 1 (right). */
  pan?: number;
  /** Reverb send 0–1. */
  reverb?: number;
}

/** Queue a `mixer` command: mute, solo, volume, pan and reverb of tracks in the open song, and/or its reverb (0–1). */
export async function queueMixer(root: string, tracks: MixerChange[], now = new Date(), reverb?: number): Promise<string> {
  const id = ulid(now.getTime());
  await atomicWrite(
    join(root, 'runtime', 'commands', `${id}.json`),
    JSON.stringify({ v: 1, cmd: 'mixer', tracks, ...(reverb !== undefined ? { reverb } : {}), createdAt: now.toISOString() }),
  );
  return id;
}

/** File name of the downloadable "better sounds" pack (apps/desktop/src-tauri/src/soundfonts.rs). */
export const SOUND_PACK_FILE = 'GeneralUser-GS-2.0.3.sf2';

export interface AudioStatus {
  /** Reverb amount 0–1 from settings.json (0 when unset). */
  reverb: number;
  /** `default` or a file in soundfonts/. */
  soundFont: string;
  /** SoundFont files in soundfonts/. */
  installed: string[];
  betterSoundsInstalled: boolean;
}

export async function readAudioStatus(root: string): Promise<AudioStatus> {
  const settings = await readJson<{ audio?: { reverb?: unknown; soundFont?: unknown } }>(join(root, 'settings.json'));
  const reverb = settings?.audio?.reverb;
  const soundFont = settings?.audio?.soundFont;
  let installed: string[] = [];
  try {
    installed = (await readdir(join(root, 'soundfonts'))).filter((n) => /\.sf[23]$/i.test(n) && !n.startsWith('.')).sort();
  } catch {
    // No soundfonts/ yet.
  }
  return {
    reverb: typeof reverb === 'number' && reverb >= 0 && reverb <= 1 ? reverb : 0,
    soundFont: typeof soundFont === 'string' ? soundFont : 'default',
    installed,
    betterSoundsInstalled: installed.includes(SOUND_PACK_FILE),
  };
}
