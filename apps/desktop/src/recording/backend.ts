import type { Activations, CrnnOutputs } from '@fretline/song-core';
import type { ChunkSink } from '../library/zip.ts';

/** What the recording UI needs from the platform (the Rust shell; see platform/tauri.ts TauriRecorder). */

export interface InputDevice {
  id: string;
  name: string;
  isDefault: boolean;
  channels: number;
  sampleRate: number;
}

export interface OpenedInput {
  id: string;
  name: string;
  sampleRate: number;
  channels: number;
  /** Sample format (desktop), e.g. `f32`. For Report a problem (docs/29). */
  format?: string;
  /** What the browser actually gave us (getUserMedia settings), for Report a problem. */
  details?: string;
}

export interface RecordingInfo {
  frames: number;
  sampleRate: number;
  overruns: number;
  stamps: [number, number][];
  beganAtMs: number;
}

export interface InputLevel {
  peak: number;
  rms: number;
  /** Tuner reading of the newest input (YIN in the recorder), null when there's no clear pitch. */
  pitch?: { hz: number; clarity: number } | null;
}

export interface RecorderBackend {
  /** What this platform can do; absent means everything (the desktop app). */
  caps?: { flac: boolean; folderPicker: boolean; reveal: boolean };
  inputs(): Promise<InputDevice[]>;
  open(device: string | null, channel: 'mix' | 'left' | 'right'): Promise<OpenedInput>;
  close(): Promise<void>;
  clockNow(): Promise<number>;
  begin(): Promise<number>;
  end(): Promise<{ info: RecordingInfo; samples: ArrayBuffer }>;
  onLevel(fn: (l: InputLevel) => void): Promise<() => void>;
  onError(fn: (message: string) => void): Promise<() => void>;
  read(songId: string, file: string): Promise<Uint8Array | null>;
  write(songId: string, file: string, bytes: Uint8Array): Promise<void>;
  delete(songId: string, file: string): Promise<void>;
  /** Write a recordings file in pieces (bundle import of big takes); absent: `write` whole. */
  openWrite?(songId: string, file: string): Promise<ChunkSink>;
  /** Size in bytes of each file in the song's recordings folder, without reading them. */
  sizes?(songId: string): Promise<Record<string, number>>;
  /** Make the export subfolder inside `parent` (null = the default, Downloads/Fretline). */
  exportDir(title: string, stamp: string, parent: string | null): Promise<string>;
  /** The default export folder. */
  exportDefaultFolder(): Promise<string>;
  /** Folder picker; null if cancelled. */
  pickExportFolder(current: string | null): Promise<string | null>;
  exportWrite(dir: string, name: string, bytes: Uint8Array): Promise<string>;
  reveal(path: string): Promise<void>;
  /** Basic Pitch note/onset activations for mono audio at 22 050 Hz (desktop only; docs/15 A2). */
  activations?(audio: Float32Array): Promise<Activations>;
  /** The optional guitar CRNN's outputs for mono audio at 16 kHz (desktop only, once downloaded; docs/19). */
  crnn?(audio: Float32Array): Promise<CrnnOutputs>;
  /** The guitar CRNN's download: whether it is installed, and a partial download's size. */
  guitarModelStatus?(): Promise<GuitarModelStatus>;
  /** Download the guitar CRNN (resumes a partial download, checks its SHA-256). */
  guitarModelDownload?(onProgress: (fraction: number) => void): Promise<void>;
  guitarModelRemove?(): Promise<void>;
}

export interface GuitarModelStatus {
  installed: boolean;
  /** Bytes already downloaded by an interrupted download. */
  partial: number;
  /** Size of the model, bytes. */
  total: number;
}
