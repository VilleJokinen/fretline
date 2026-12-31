/**
 * Takes written to disk while they are recorded (docs/16#never-losing-a-take): what the UI stores
 * next to the audio, and reading a spool back for recovery. The Rust side is spool.rs.
 */
import type { RunMapping } from './timing.ts';

/** What the UI writes next to a spooled take: where it belongs and how to place it. */
export interface SpoolMeta {
  v: 1;
  songId: string;
  /** Track key in takes.json. */
  key: string;
  /** The id the take gets: recovery skips a take that was saved after all. */
  takeId: string;
  createdAt: string;
  offsetMs: number;
  /** Song ms before which audio is dropped (pre-roll, punch start). */
  keepFromMs: number;
  /** Song ms after which audio is dropped (punch end); absent: to the end. */
  keepToMs?: number;
  /** Where the audio of the whole take begins, and its length: with a punch-in the copy has only the part that was played. */
  whole?: { startMs: number; frames: number };
  device?: string;
  /** How recorder time maps to song time; written once playback has run long enough. */
  mapping?: RunMapping;
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 300;

export function parseSpoolMeta(text: string | null): SpoolMeta | null {
  if (!text) return null;
  let x: Record<string, unknown>;
  try {
    x = JSON.parse(text);
  } catch {
    return null;
  }
  if (!x || typeof x !== 'object' || x.v !== 1) return null;
  if (!isStr(x.songId) || !isStr(x.key) || !isStr(x.takeId) || !isStr(x.createdAt) || !isNum(x.offsetMs) || !isNum(x.keepFromMs))
    return null;
  const m: SpoolMeta = {
    v: 1,
    songId: x.songId,
    key: x.key,
    takeId: x.takeId,
    createdAt: x.createdAt,
    offsetMs: x.offsetMs,
    keepFromMs: x.keepFromMs,
  };
  if (isNum(x.keepToMs)) m.keepToMs = x.keepToMs;
  const whole = x.whole as Record<string, unknown> | undefined;
  if (whole && isNum(whole.startMs) && isNum(whole.frames)) m.whole = { startMs: whole.startMs, frames: whole.frames };
  if (isStr(x.device)) m.device = x.device;
  const map = x.mapping as Record<string, unknown> | undefined;
  if (map && isNum(map.clockOffset) && isNum(map.ctxAnchor) && isNum(map.outputMap))
    m.mapping = { clockOffset: map.clockOffset, ctxAnchor: map.ctxAnchor, outputMap: map.outputMap };
  return m;
}

/** A spool as spool.rs `pack` sends it: u32 stamp count, f64 rate, f64 stamp pairs, f32 samples. */
export function unpackSpool(buf: ArrayBuffer): { sampleRate: number; stamps: [number, number][]; samples: Float32Array } {
  const view = new DataView(buf);
  if (buf.byteLength < 12) return { sampleRate: 0, stamps: [], samples: new Float32Array(0) };
  const n = view.getUint32(0, true);
  const sampleRate = view.getFloat64(4, true);
  const stamps: [number, number][] = [];
  let at = 12;
  for (let i = 0; i < n && at + 16 <= buf.byteLength; i++, at += 16)
    stamps.push([view.getFloat64(at, true), view.getFloat64(at + 8, true)]);
  const count = Math.floor((buf.byteLength - at) / 4);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) samples[i] = view.getFloat32(at + i * 4, true);
  return { sampleRate, stamps, samples };
}
