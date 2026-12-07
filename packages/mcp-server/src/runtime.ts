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
  /** Present while the tab editor is open (docs/09#heartbeat-runtimeappjson). */
  editor?: EditorState | null;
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
