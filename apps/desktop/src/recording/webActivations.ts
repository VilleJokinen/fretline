/**
 * Basic Pitch note activations in the browser (docs/15 A2): the same model the desktop app runs
 * with tract (src-tauri/models/basic-pitch/nmp.onnx, Apache-2.0), here on onnxruntime-web's
 * single-threaded WASM backend, loaded on first use (~15 MB, then cached by the browser).
 * Windowing mirrors src-tauri/src/transcribe.rs, which song-core's decoder expects.
 */
import type { Activations } from '@fretline/song-core';

const WINDOW = 43_844;
const HOP = 256;
const WINDOW_FRAMES = 172;
const OVERLAP_FRAMES = 30;
const BINS = 88;
const KEPT = WINDOW_FRAMES - OVERLAP_FRAMES;
const WINDOW_HOP = WINDOW - OVERLAP_FRAMES * HOP;

type Ort = typeof import('onnxruntime-web');
type Session = import('onnxruntime-web').InferenceSession;

export interface OrtSources {
  /** Folder holding ort-wasm-simd-threaded.{mjs,wasm}; undefined = the package's own (Node tests). */
  wasmPaths?: string;
  model: string | Uint8Array;
}

let loaded: Promise<{ ort: Ort; session: Session }> | null = null;

function load(src: OrtSources) {
  loaded ??= (async () => {
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.numThreads = 1; // no cross-origin isolation on static hosting, so no threads
    ort.env.wasm.proxy = false;
    if (src.wasmPaths) ort.env.wasm.wasmPaths = src.wasmPaths;
    const bytes = typeof src.model === 'string' ? new Uint8Array(await (await fetch(src.model)).arrayBuffer()) : src.model;
    const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    return { ort, session };
  })().catch((e) => {
    loaded = null;
    throw e;
  });
  return loaded;
}

/** Activations for `audio` (mono, 22 050 Hz). */
export async function webActivations(audio: Float32Array, src: OrtSources, onProgress?: (f: number) => void): Promise<Activations> {
  const { ort, session } = await load(src);
  const pad = (OVERLAP_FRAMES / 2) * HOP;
  const total = Math.floor(audio.length / HOP);
  const windows = Math.max(1, Math.ceil((audio.length + pad) / WINDOW_HOP));
  const note: number[] = [];
  const onset: number[] = [];
  const half = OVERLAP_FRAMES / 2;
  for (let w = 0; w < windows; w++) {
    const buf = new Float32Array(WINDOW);
    for (let i = 0; i < WINDOW; i++) {
      const at = w * WINDOW_HOP + i - pad;
      buf[i] = at >= 0 && at < audio.length ? audio[at]! : 0;
    }
    const out = await session.run({ [session.inputNames[0]!]: new ort.Tensor('float32', buf, [1, WINDOW, 1]) });
    // Outputs in graph order: onset, note, contour (×264). Take the two that are 88 wide.
    const wide = session.outputNames.map((n) => out[n]!).filter((t) => t.dims[t.dims.length - 1] === BINS);
    if (wide.length !== 2) throw new Error('transcription model: unexpected outputs');
    const [o, n] = [wide[0]!.data as Float32Array, wide[1]!.data as Float32Array];
    for (let k = half * BINS; k < (half + KEPT) * BINS && k < n.length; k++) {
      note.push(n[k]!);
      onset.push(o[k]!);
    }
    onProgress?.((w + 1) / windows);
  }
  const frames = Math.min(total, Math.floor(note.length / BINS));
  return { frames, note: Float32Array.from(note.slice(0, frames * BINS)), onset: Float32Array.from(onset.slice(0, frames * BINS)) };
}
