/**
 * Recorded takes per track: the `recordings/takes.json` model (docs/16#formats-and-storage).
 * Pure functions on immutable data; the app writes the result back.
 */

export const TAKE_RATE = 48_000;

export interface Take {
  id: string;
  name: string;
  /** File name in the song's recordings/ folder. */
  file: string;
  createdAt: string;
  /** Song time (ms) of the file's first sample, as measured. */
  startMs: number;
  /** User nudge (ms): the take plays at startMs + offsetMs. Positive = later. */
  offsetMs: number;
  durationMs: number;
  device?: string;
  /** Samples lost while recording; timing after the gap is off. */
  overruns?: number;
  /** Punch-in takes: the written bars replaced (inclusive) and the take they started from. */
  punch?: { from: number; to: number; base: string };
  /** Shared songs (docs/22): the member who recorded it, and whether the server has it. */
  by?: string;
  shared?: boolean;
}

export interface TrackTakes {
  /** The take that plays instead of the synth, or null for the synth. */
  active: string | null;
  takes: Take[];
}

export interface TakesFile {
  version: 1;
  /** Keyed by trackKey(). */
  tracks: Record<string, TrackTakes>;
}

export const emptyTakes = (): TakesFile => ({ version: 1, tracks: {} });

/** Song JSON tracks have ids; imports and other formats use the track index. */
export function trackKey(trackId: string | undefined, index: number): string {
  return trackId ?? `#${index}`;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
export const isTakeFileName = (s: string) => /^[A-Za-z0-9_-]{1,64}\.wav$/.test(s);

function parseTake(x: unknown): Take | null {
  if (!isObj(x) || !isStr(x.id) || !isStr(x.file) || !isTakeFileName(x.file) || !isNum(x.startMs) || !isNum(x.durationMs)) return null;
  const t: Take = {
    id: x.id,
    name: isStr(x.name) && x.name.trim() ? x.name : 'Take',
    file: x.file,
    createdAt: isStr(x.createdAt) ? x.createdAt : '',
    startMs: x.startMs,
    offsetMs: isNum(x.offsetMs) ? x.offsetMs : 0,
    durationMs: x.durationMs,
  };
  if (isStr(x.device)) t.device = x.device;
  if (isNum(x.overruns) && x.overruns > 0) t.overruns = x.overruns;
  if (isStr(x.by)) t.by = x.by;
  if (x.shared === true) t.shared = true;
  if (isObj(x.punch) && isNum(x.punch.from) && isNum(x.punch.to) && isStr(x.punch.base))
    t.punch = { from: x.punch.from, to: x.punch.to, base: x.punch.base };
  return t;
}

/** Read takes.json leniently: unknown or broken entries are dropped, never thrown on. */
export function parseTakes(text: string | null | undefined): TakesFile {
  if (!text) return emptyTakes();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return emptyTakes();
  }
  const out = emptyTakes();
  if (!isObj(raw) || !isObj(raw.tracks)) return out;
  for (const [key, v] of Object.entries(raw.tracks)) {
    if (!isObj(v) || !Array.isArray(v.takes)) continue;
    const takes = v.takes.map(parseTake).filter((t): t is Take => !!t);
    const active = isStr(v.active) && takes.some((t) => t.id === v.active) ? v.active : null;
    if (takes.length) out.tracks[key] = { active, takes };
  }
  return out;
}

export const serializeTakes = (f: TakesFile): string => JSON.stringify(f, null, 2) + '\n';

export function trackTakes(f: TakesFile, key: string): TrackTakes {
  return f.tracks[key] ?? { active: null, takes: [] };
}

export function activeTake(f: TakesFile, key: string): Take | null {
  const t = f.tracks[key];
  return (t?.active && t.takes.find((x) => x.id === t.active)) || null;
}

/** A take of any track by its id. */
export const findTake = (f: TakesFile, id: string): Take | undefined =>
  Object.values(f.tracks)
    .flatMap((tt) => tt.takes)
    .find((t) => t.id === id);

function withTrack(f: TakesFile, key: string, tt: TrackTakes): TakesFile {
  const tracks = { ...f.tracks };
  if (tt.takes.length) tracks[key] = tt;
  else delete tracks[key];
  return { ...f, tracks };
}

/** Add a take, once: one that is listed already stays as it is. */
export function addTake(f: TakesFile, key: string, take: Take, makeActive = true): TakesFile {
  if (findTake(f, take.id)) return makeActive ? setActive(f, key, take.id) : f;
  const tt = trackTakes(f, key);
  return withTrack(f, key, { active: makeActive ? take.id : tt.active, takes: [...tt.takes, take] });
}

/** Remove a take. If it was active, the newest remaining take becomes active (or the synth). */
/** Approximate size of a take's WAV file: 48 kHz, 24-bit, mono, plus the 44-byte header. */
export const takeBytes = (t: Take): number => Math.round((t.durationMs * TAKE_RATE) / 1000) * 3 + 44;

/**
 * The takes file with only the takes whose id is in `keep`. A track whose active take
 * is left out falls back to the synth (active null); tracks left without takes go.
 */
export function keepTakes(f: TakesFile, keep: ReadonlySet<string>): TakesFile {
  const tracks: TakesFile['tracks'] = {};
  for (const [key, tt] of Object.entries(f.tracks)) {
    const takes = tt.takes.filter((t) => keep.has(t.id));
    if (takes.length) tracks[key] = { active: takes.some((t) => t.id === tt.active) ? tt.active : null, takes };
  }
  return { ...f, tracks };
}

export function removeTake(f: TakesFile, key: string, id: string): { file: TakesFile; removed: Take | null } {
  const tt = trackTakes(f, key);
  const removed = tt.takes.find((t) => t.id === id) ?? null;
  if (!removed) return { file: f, removed: null };
  const takes = tt.takes.filter((t) => t.id !== id);
  const active = tt.active === id ? (takes.at(-1)?.id ?? null) : tt.active;
  return { file: withTrack(f, key, { active, takes }), removed };
}

/**
 * Put a removed take back where it was in the track's list. `reactivate` makes it the
 * active take again. Does nothing if the take is already there.
 */
export function restoreTake(f: TakesFile, key: string, take: Take, index: number, reactivate: boolean): TakesFile {
  const tt = trackTakes(f, key);
  if (tt.takes.some((t) => t.id === take.id)) return f;
  const takes = [...tt.takes.slice(0, index), take, ...tt.takes.slice(index)];
  return withTrack(f, key, { active: reactivate ? take.id : tt.active, takes });
}

export function setActive(f: TakesFile, key: string, id: string | null): TakesFile {
  const tt = trackTakes(f, key);
  if (id !== null && !tt.takes.some((t) => t.id === id)) return f;
  return withTrack(f, key, { ...tt, active: id });
}

function updateTake(f: TakesFile, key: string, id: string, patch: Partial<Take>): TakesFile {
  const tt = trackTakes(f, key);
  if (!tt.takes.some((t) => t.id === id)) return f;
  return withTrack(f, key, { ...tt, takes: tt.takes.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
}

export const OFFSET_RANGE: [number, number] = [-500, 500];

export function setOffset(f: TakesFile, key: string, id: string, offsetMs: number): TakesFile {
  const v = Math.round(Math.min(OFFSET_RANGE[1], Math.max(OFFSET_RANGE[0], offsetMs)) * 10) / 10;
  return updateTake(f, key, id, { offsetMs: v });
}

export function renameTake(f: TakesFile, key: string, id: string, name: string): TakesFile {
  const n = name.trim().slice(0, 60);
  return n ? updateTake(f, key, id, { name: n }) : f;
}

/** "Take N", one more than the highest number used on the track. */
export function nextTakeName(f: TakesFile, key: string): string {
  let max = 0;
  for (const t of trackTakes(f, key).takes) {
    const m = /^Take (\d+)/.exec(t.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Take ${max + 1}`;
}

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A ULID: sortable by time, safe as a file name. */
export function newTakeId(now = Date.now(), random: () => number = Math.random): string {
  let t = now;
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = B32[t % 32]! + time;
    t = Math.floor(t / 32);
  }
  let rand = '';
  for (let i = 0; i < 16; i++) rand += B32[Math.floor(random() * 32)]!;
  return time + rand;
}

/** Track keys with takes that match no track of the song (the track was removed). */
export function orphanKeys(f: TakesFile, keys: readonly string[]): string[] {
  const set = new Set(keys);
  return Object.keys(f.tracks).filter((k) => !set.has(k));
}

/** A take as the sync server lists it (docs/22#takes); the same shape as song-core's TakeInfo. */
export interface RemoteTake {
  id: string;
  track: string;
  by: string;
  name: string;
  startMs: number;
  offsetMs: number;
  durationMs: number;
  bytes: number;
  at: number;
  punch?: { from: number; to: number; base: string };
}

/**
 * A shared song's takes: the server's list, with this device's choice of which take plays.
 * Takes the server doesn't have yet (recorded here, `shared` unset) stay and are returned in
 * `upload`; takes it had but no longer lists were deleted by someone and go.
 */
export function mergeRemoteTakes(local: TakesFile, remote: readonly RemoteTake[]): { file: TakesFile; upload: Take[] } {
  const tracks: TakesFile['tracks'] = {};
  const upload: Take[] = [];
  const seen = new Set<string>();
  for (const r of remote) {
    seen.add(r.id);
    const tt = (tracks[r.track] ??= { active: trackTakes(local, r.track).active, takes: [] });
    const old = trackTakes(local, r.track).takes.find((t) => t.id === r.id);
    const t: Take = {
      id: r.id,
      name: r.name,
      file: old?.file ?? `${r.id}.wav`,
      createdAt: old?.createdAt ?? new Date(r.at).toISOString(),
      startMs: r.startMs,
      offsetMs: r.offsetMs,
      durationMs: r.durationMs,
      by: r.by,
      shared: true,
    };
    if (old?.device) t.device = old.device;
    if (old?.overruns) t.overruns = old.overruns;
    if (r.punch) t.punch = r.punch;
    tt.takes.push(t);
  }
  for (const [key, tt] of Object.entries(local.tracks))
    for (const t of tt.takes)
      if (!seen.has(t.id) && !t.shared) {
        (tracks[key] ??= { active: tt.active, takes: [] }).takes.push(t);
        upload.push(t);
      }
  for (const tt of Object.values(tracks)) if (tt.active && !tt.takes.some((t) => t.id === tt.active)) tt.active = null;
  return { file: { version: 1, tracks }, upload };
}
