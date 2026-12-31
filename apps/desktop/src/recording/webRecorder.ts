/**
 * Browser build of the recorder (RecorderBackend): getUserMedia + an AudioWorklet instead of the Rust
 * shell's native capture. Takes live in IndexedDB; exports go to a folder picked with the File System
 * Access API where the browser has it (Chromium), else they download one file at a time.
 *
 * Timing: the recorder clock is the page's `performance.now()`. Each worklet block is stamped when it
 * arrives, and `frameClock` (timing.ts) line-fits the stamps, so message jitter averages out. What
 * remains is a constant input latency, which the calibration (clicks into the input) measures.
 */
import type { InputDevice, InputFault, InputLevel, OpenedInput, RecorderBackend, RecordingInfo } from './backend.ts';
import type { Activations } from '@fretline/song-core';
import { openStream } from './webInput.ts';
import type { InputChannel } from '../settings/settings.ts';
import { detectPitch, historyLen } from './yin.ts';

const WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.channel = o.processorOptions.channel;
    this.buf = new Float32Array(1024);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0];
    if (!ch || !ch.length) return true;
    const l = ch[0], r = ch[1] || ch[0];
    // 'mix', or the input number from 1 (the browser gives at most two).
    const one = this.channel === 1 ? l : this.channel === 2 ? r : null;
    for (let i = 0; i < l.length; i++) {
      this.buf[this.n++] = one ? one[i] : (l[i] + r[i]) / 2;
      if (this.n === this.buf.length) {
        this.port.postMessage(this.buf);
        this.buf = new Float32Array(1024);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('fretline-capture', Capture);
`;

const DB = 'fretline-recordings';
const STORE = 'files';
const LEVEL_MS = 50;

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      let req: IDBRequest<T>;
      try {
        req = run(tx.objectStore(STORE));
      } catch (e) {
        // Thrown here it would reach nobody, and the caller would wait for ever.
        open.result.close();
        return reject(e);
      }
      tx.oncomplete = () => {
        open.result.close();
        resolve(req.result);
      };
      // In `onerror` the transaction has no error yet: the request has it (a full disk, say).
      tx.onerror = tx.onabort = () => reject(tx.error ?? req.error);
    };
  });
}

type DirHandle = FileSystemDirectoryHandle;
type PickerWindow = Window & { showDirectoryPicker?: (o?: { mode?: 'readwrite' }) => Promise<DirHandle> };

export const canRecordInBrowser = (): boolean =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined';

export class WebRecorder implements RecorderBackend {
  readonly caps = {
    flac: false,
    folderPicker: typeof window !== 'undefined' && typeof (window as PickerWindow).showDirectoryPicker === 'function',
    reveal: false,
  };
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private recent: Float32Array = new Float32Array(0);
  private recentAt = 0;
  private frames = 0;
  private recording: { chunks: Float32Array[]; stamps: [number, number][]; startFrame: number; beganAtMs: number } | null = null;
  private levelFns = new Set<(l: InputLevel) => void>();
  private errorFns = new Set<(f: InputFault) => void>();
  private levelTimer = 0;
  private peak = 0;
  private sumSq = 0;
  private count = 0;
  /** Goes up with every close, which an opening begins with too. */
  private turn = 0;
  private dirs = new Map<string, DirHandle>();
  private picked: DirHandle | null = null;

  async inputs(): Promise<InputDevice[]> {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    const rate = this.ctx?.sampleRate ?? 48_000;
    return devices.map((d, i) => ({
      id: d.deviceId,
      name: d.label || `Input ${i + 1}`,
      isDefault: d.deviceId === 'default' || i === 0,
      channels: 2,
      sampleRate: rate,
    }));
  }

  async open(device: string | null, channel: InputChannel): Promise<OpenedInput> {
    // The close below is this opening's own.
    const turn = this.turn + 1;
    await this.close();
    // Everything that colours the signal is off (this is a guitar, not a voice call); a missing saved
    // device falls back to the default input.
    const { stream, fellBack } = await openStream((c) => navigator.mediaDevices.getUserMedia(c), device);
    const late = () => new Error('the input was closed meanwhile');
    // The browser's question can be answered after the input was closed, or opened again.
    if (turn !== this.turn) {
      stream.getTracks().forEach((t) => t.stop());
      throw late();
    }
    // From here on `close` turns the microphone off, also while the sound doesn't start.
    this.stream = stream;
    let ctx: AudioContext;
    try {
      ctx = this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, 'fretline-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 2,
        channelCountMode: 'explicit',
        processorOptions: { channel },
      });
      ctx.createMediaStreamSource(stream).connect(node);
      await ctx.resume();
      if (turn !== this.turn) throw late();
      node.port.onmessage = (e: MessageEvent<Float32Array>) => this.onBlock(e.data);
      stream
        .getAudioTracks()[0]
        ?.addEventListener('ended', () =>
          this.errorFns.forEach((f) => f({ kind: 'deviceLost', message: 'The input was disconnected.', atMs: performance.now() })),
        );
      this.node = node;
    } catch (e) {
      // One that was overtaken is closed already.
      if (turn === this.turn) void this.close();
      throw e;
    }
    this.recent = new Float32Array(historyLen(ctx.sampleRate));
    this.frames = 0;
    this.levelTimer = window.setInterval(() => this.emitLevel(), LEVEL_MS);
    const track = stream.getAudioTracks()[0];
    const label = track?.label || 'Microphone';
    const s = track?.getSettings?.() ?? {};
    const onOff = (v: unknown) => (v === undefined ? '?' : v ? 'on' : 'off');
    const details = [
      `track ${s.sampleRate ?? '?'} Hz ${s.channelCount ?? '?'} ch`,
      `echo cancellation ${onOff(s.echoCancellation)}`,
      `noise suppression ${onOff(s.noiseSuppression)}`,
      `auto gain ${onOff(s.autoGainControl)}`,
      ...(fellBack ? ['saved device missing, used default'] : []),
    ].join(', ');
    return { id: fellBack ? 'default' : (device ?? 'default'), name: label, sampleRate: ctx.sampleRate, channels: 2, details };
  }

  async close(): Promise<void> {
    this.turn++;
    clearInterval(this.levelTimer);
    this.recording = null;
    this.node?.port.close();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    const ctx = this.ctx;
    this.node = null;
    this.stream = null;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') await ctx.close().catch(() => {});
  }

  private onBlock(b: Float32Array): void {
    const now = performance.now();
    // Tuner history: a sliding window of the newest samples.
    const r = this.recent;
    if (b.length >= r.length) r.set(b.subarray(b.length - r.length));
    else {
      r.copyWithin(0, b.length);
      r.set(b, r.length - b.length);
    }
    this.recentAt = now;
    for (let i = 0; i < b.length; i++) {
      const v = Math.abs(b[i]!);
      if (v > this.peak) this.peak = v;
      this.sumSq += v * v;
    }
    this.count += b.length;
    const rec = this.recording;
    if (rec) {
      // The block's newest frame arrived now; stamp its first frame that long ago.
      const rate = this.ctx!.sampleRate;
      rec.stamps.push([this.frames - rec.startFrame, now - (b.length / rate) * 1000]);
      rec.chunks.push(b);
    }
    this.frames += b.length;
  }

  private emitLevel(): void {
    if (!this.ctx || !this.levelFns.size) return;
    const level: InputLevel = {
      peak: this.peak,
      rms: this.count ? Math.sqrt(this.sumSq / this.count) : 0,
      pitch: performance.now() - this.recentAt < 300 ? detectPitch(this.recent, this.ctx.sampleRate) : null,
    };
    this.peak = this.sumSq = this.count = 0;
    this.levelFns.forEach((f) => f(level));
  }

  async clockNow(): Promise<number> {
    return performance.now();
  }

  async begin(): Promise<number> {
    if (!this.ctx) throw new Error('the input is not open');
    const beganAtMs = performance.now();
    this.recording = { chunks: [], stamps: [], startFrame: this.frames, beganAtMs };
    return beganAtMs;
  }

  async end(): Promise<{ info: RecordingInfo; samples: ArrayBuffer }> {
    const rec = this.recording;
    if (!rec || !this.ctx) throw new Error('not recording');
    this.recording = null;
    const total = rec.chunks.reduce((n, c) => n + c.length, 0);
    const out = new Float32Array(total);
    let at = 0;
    for (const c of rec.chunks) {
      out.set(c, at);
      at += c.length;
    }
    return {
      info: { frames: total, sampleRate: this.ctx.sampleRate, overruns: 0, stamps: rec.stamps, beganAtMs: rec.beganAtMs },
      samples: out.buffer,
    };
  }

  async onLevel(fn: (l: InputLevel) => void): Promise<() => void> {
    this.levelFns.add(fn);
    return () => this.levelFns.delete(fn);
  }

  async onError(fn: (fault: InputFault) => void): Promise<() => void> {
    this.errorFns.add(fn);
    return () => this.errorFns.delete(fn);
  }

  /** Basic Pitch in WASM; the runtime and model download on first use. */
  async activations(audio: Float32Array): Promise<Activations> {
    const { webActivations } = await import('./webActivations.ts');
    const base = `${import.meta.env.BASE_URL}ort/`;
    return webActivations(audio, { wasmPaths: base, model: `${base}nmp.onnx` });
  }

  async read(songId: string, file: string): Promise<Uint8Array | null> {
    return (await idb<Uint8Array | undefined>('readonly', (s) => s.get(`${songId}/${file}`))) ?? null;
  }

  async write(songId: string, file: string, bytes: Uint8Array): Promise<void> {
    await idb('readwrite', (s) => s.put(bytes, `${songId}/${file}`));
  }

  async delete(songId: string, file: string): Promise<void> {
    await idb('readwrite', (s) => s.delete(`${songId}/${file}`));
  }

  async sizes(songId: string): Promise<Record<string, number>> {
    const prefix = `${songId}/`;
    const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
    const [keys, values] = await Promise.all([
      idb<IDBValidKey[]>('readonly', (s) => s.getAllKeys(range)),
      idb<Uint8Array[]>('readonly', (s) => s.getAll(range)),
    ]);
    return Object.fromEntries(keys.map((k, i) => [String(k).slice(prefix.length), values[i]!.length]));
  }

  // ── Export ───────────────────────────────────────────────────────────

  async exportDir(title: string, stamp: string, parent: string | null): Promise<string> {
    const name = `${title} ${stamp}`.replace(/[\\/:*?"<>|]/g, '_').trim();
    if (this.picked && (parent === null || parent === this.picked.name)) {
      const dir = await this.picked.getDirectoryHandle(name, { create: true });
      this.dirs.set(name, dir);
      return name;
    }
    return ''; // plain downloads: no folder
  }

  async exportDefaultFolder(): Promise<string> {
    return 'your Downloads folder';
  }

  async pickExportFolder(): Promise<string | null> {
    const pick = (window as PickerWindow).showDirectoryPicker;
    if (!pick) throw new Error("this browser can't write to a folder, so exports download as separate files");
    try {
      this.picked = await pick.call(window, { mode: 'readwrite' });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      throw e;
    }
    return this.picked.name;
  }

  async exportWrite(dir: string, name: string, bytes: Uint8Array): Promise<string> {
    const folder = dir ? this.dirs.get(dir) : undefined;
    if (folder) {
      const f = await folder.getFileHandle(name, { create: true });
      const w = await f.createWritable();
      await w.write(bytes as unknown as BufferSource);
      await w.close();
      return `${dir}/${name}`;
    }
    const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'audio/wav' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return name;
  }

  async reveal(): Promise<void> {
    /* a browser can't open a folder in the file manager */
  }
}
