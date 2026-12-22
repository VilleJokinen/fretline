// Heartbeat (`runtime/app.json`, written by the app) and the command queue (`runtime/commands/`,
// written here). docs/09#heartbeat-runtimeappjson.

import { mkdir, readdir } from 'node:fs/promises';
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
  /** The app's open tab (docs/27); missing from apps before Play/Edit/Tracks. */
  mode?: AppMode;
  /** Whether the app locks Pro features (docs/31); missing from apps before Pro. */
  plan?: { gated?: boolean; pro?: boolean };
}

export type AppMode = 'play' | 'edit' | 'tracks';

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
  /** When a closed (or crashed) app last wrote its heartbeat; missing if it never ran here. */
  lastSeen?: string;
  version?: string;
  openSongId?: string;
  position?: { section?: string; bar?: number };
  playing?: boolean;
  practice?: PracticeState;
  tracks?: TrackState[];
  reverb?: number;
  editor?: EditorState;
  mode?: AppMode;
}

export async function readAppStatus(root: string, now = Date.now()): Promise<AppStatus> {
  const hb = await readJson<Heartbeat>(join(root, 'runtime', 'app.json'));
  const at = hb?.updatedAt ? Date.parse(hb.updatedAt) : NaN;
  if (!hb || !Number.isFinite(at)) return { running: false };
  if (now - at > HEARTBEAT_STALE_MS) return { running: false, lastSeen: new Date(at).toISOString() };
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
  if (hb.mode === 'play' || hb.mode === 'edit' || hb.mode === 'tracks') s.mode = hb.mode;
  return s;
}

/**
 * True when the app last said Pro features are locked (docs/31). Read even from a stale heartbeat:
 * the plan doesn't change when the app closes. No heartbeat, or an app from before Pro: not locked.
 */
export async function proLocked(root: string): Promise<boolean> {
  const hb = await readJson<Heartbeat>(join(root, 'runtime', 'app.json'));
  return hb?.plan?.gated === true && hb.plan.pro !== true;
}

/** Which MCP server version a Claude app runs: the app warns in Settings → Claude when it lags (docs/09). */
export interface ClientRecord {
  v: 1;
  /** This server's version. */
  server: string;
  /** The MCP client's name and version (`claude-ai` is Claude Desktop, `claude-code` is Claude Code). */
  client: string;
  clientVersion?: string;
  connectedAt: string;
}

/** File name for a client: one file per client app, so Claude Desktop and Claude Code don't overwrite each other. */
export const clientFileName = (client: string): string =>
  `${
    client
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'unknown'
  }.json`;

/** Record in `runtime/mcp/<client>.json` that `client` connected to this server. */
export async function recordClient(
  root: string,
  server: string,
  client: { name?: string; version?: string } | undefined,
  now = new Date(),
): Promise<void> {
  const name = client?.name || 'unknown';
  const rec: ClientRecord = { v: 1, server, client: name, connectedAt: now.toISOString() };
  if (client?.version) rec.clientVersion = client.version;
  await mkdir(join(root, 'runtime', 'mcp'), { recursive: true });
  await atomicWrite(join(root, 'runtime', 'mcp', clientFileName(name)), JSON.stringify(rec));
}

/** Compare dotted versions; NaN parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(Number);
  const pb = b.split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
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
