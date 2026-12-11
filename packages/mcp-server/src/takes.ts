// Recorded takes (docs/16): the app owns `library/<id>/recordings/takes.json`; this only reads the index.

import { join } from 'node:path';
import { readJson } from './fs.ts';
import { songDir } from './paths.ts';

export interface TakeInfo {
  id: string;
  name: string;
  createdAt?: string;
  durationMs?: number;
  offsetMs?: number;
  device?: string;
  /** Samples lost while recording; timing after the gap is off. */
  overruns?: number;
  /** Punch-in takes: written bars replaced, inclusive. */
  punch?: { from: number; to: number };
  active: boolean;
}

export interface TrackTakesInfo {
  /** Song JSON track id, or `#<index>` for imports. */
  track: string;
  name?: string;
  /** Id of the take that plays instead of the synth; null for the synth. */
  active: string | null;
  takes: TakeInfo[];
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
const str = (x: unknown) => (typeof x === 'string' ? x : undefined);

/** Takes of a song by track; empty when it has none. Tolerates a missing or damaged index. */
export async function listTakes(root: string, songId: string, trackNames: Map<string, string>): Promise<TrackTakesInfo[]> {
  const file = await readJson<unknown>(join(songDir(root, songId), 'recordings', 'takes.json')).catch(() => null);
  if (!isObj(file) || !isObj(file.tracks)) return [];
  const out: TrackTakesInfo[] = [];
  for (const [track, v] of Object.entries(file.tracks)) {
    if (!isObj(v) || !Array.isArray(v.takes) || !v.takes.length) continue;
    const active = str(v.active) ?? null;
    const takes: TakeInfo[] = [];
    for (const t of v.takes) {
      if (!isObj(t) || typeof t.id !== 'string') continue;
      const info: TakeInfo = { id: t.id, name: str(t.name) ?? t.id, active: t.id === active };
      const createdAt = str(t.createdAt);
      const durationMs = num(t.durationMs);
      const offsetMs = num(t.offsetMs);
      const device = str(t.device);
      const overruns = num(t.overruns);
      if (createdAt) info.createdAt = createdAt;
      if (durationMs !== undefined) info.durationMs = Math.round(durationMs);
      if (offsetMs !== undefined) info.offsetMs = offsetMs;
      if (device) info.device = device;
      if (overruns) info.overruns = overruns;
      if (isObj(t.punch) && num(t.punch.from) !== undefined && num(t.punch.to) !== undefined) {
        info.punch = { from: t.punch.from as number, to: t.punch.to as number };
      }
      takes.push(info);
    }
    const name = trackNames.get(track);
    out.push({ track, ...(name ? { name } : {}), active, takes });
  }
  return out;
}
