// Heartbeat (`runtime/app.json`, written by the app) and the command queue (`runtime/commands/`,
// written here). docs/09#heartbeat-runtimeappjson.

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
}

export interface AppStatus {
  running: boolean;
  version?: string;
  openSongId?: string;
  position?: { section?: string; bar?: number };
  playing?: boolean;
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
