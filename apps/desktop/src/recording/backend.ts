import type { Activations } from '@fretline/song-core';
import type { ChunkSink } from '../library/zip.ts';
import type { InputChannel } from '../settings/settings.ts';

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
  /** Sample format (desktop), e.g. `f32`. For Report a problem (docs/30). */
  format?: string;
  /** What the browser actually gave us (getUserMedia settings), for Report a problem. */
  details?: string;
  /** The channel the take is made of (0-based), null when channels are mixed. Absent: as asked. */
  channel?: number | null;
  /** The device's default format couldn't be used, so another was picked (desktop). */
  fallback?: boolean;
}

/** What went wrong with an open input (recorder.rs `FaultKind`). */
export type InputFaultKind = 'deviceLost' | 'busy' | 'invalidated' | 'stalled' | 'resumed' | 'permission' | 'glitch' | 'notice' | 'other';

export interface InputFault {
  kind: InputFaultKind;
  message: string;
  /** Recorder clock ms; 0 when unknown. */
  atMs: number;
}

/** A take left on disk by a recording that was never saved (spool.rs). */
export interface SpoolEntry {
  id: string;
  /** JSON the UI wrote while recording (SpoolMeta in session.svelte.ts), null if none yet. */
  meta: string | null;
  bytes: number;
  ageSecs: number;
}

export interface RecordingInfo {
  frames: number;
  sampleRate: number;
  overruns: number;
  /** Dropouts the driver reported (desktop). */
  glitches?: number;
  stamps: [number, number][];
  beganAtMs: number;
  /** All of the samples and stamps are in the spool (desktop). Not when the disk was full, or there is none. */
  spooled?: boolean;
}

export interface InputLevel {
  peak: number;
  rms: number;
  /** Tuner reading of the newest input (YIN in the recorder), null when there's no clear pitch. */
  pitch?: { hz: number; clarity: number } | null;
  /** Peak of each of the device's inputs before the channel pick (desktop; first 16). */
  channels?: number[];
}

/** What an input device offers (desktop; Report a problem). */
export interface DeviceReport {
  name: string;
  isDefault: boolean;
  /** e.g. "48000 Hz, 2 ch, f32", or "none (why)". */
  default: string;
  /** Buffer sizes the driver allows, in frames. */
  buffer: [number, number] | null;
  formats: { channels: number; minRate: number; maxRate: number; format: string }[];
  /** Format ranges not listed. */
  more: number;
}

export interface RecorderBackend {
  /** What this platform can do; absent means everything (the desktop app). */
  caps?: { flac: boolean; folderPicker: boolean; reveal: boolean };
  inputs(): Promise<InputDevice[]>;
  /**
   * Open an input; `channel` is 'mix' or an input number from 1. One that is done only after a later open or close fails and
   * leaves nothing on.
   */
  open(device: string | null, channel: InputChannel): Promise<OpenedInput>;
  close(): Promise<void>;
  clockNow(): Promise<number>;
  /** Start keeping samples; with `spoolId` the backend also writes them to disk as they arrive. */
  begin(spoolId?: string): Promise<number>;
  end(): Promise<{ info: RecordingInfo; samples: ArrayBuffer }>;
  onLevel(fn: (l: InputLevel) => void): Promise<() => void>;
  onError(fn: (fault: InputFault) => void): Promise<() => void>;
  /** Save what the UI knows about a spooled take (where it belongs, how to place it). */
  spoolMeta?(id: string, meta: string): Promise<void>;
  /** Spooled takes that were never saved. */
  spools?(): Promise<SpoolEntry[]>;
  /** A spool's stamps and samples (spool.rs `pack`). */
  spoolRead?(id: string): Promise<ArrayBuffer>;
  spoolDiscard?(id: string): Promise<void>;
  /** The newest input faults, oldest first (Report a problem). */
  faults?(): Promise<InputFault[]>;
  /** Every input device with its formats (Report a problem). */
  inputReport?(): Promise<DeviceReport[]>;
  read(songId: string, file: string): Promise<Uint8Array | null>;
  write(songId: string, file: string, bytes: Uint8Array): Promise<void>;
  delete(songId: string, file: string): Promise<void>;
  /** A take's audio as FLAC for the sync server (ADR-0015), null if missing; absent: encoded in TypeScript. */
  readTakeFlac?(songId: string, file: string): Promise<Uint8Array | null>;
  /** Store a take that came from the sync server as FLAC, decoded to WAV; absent: decoded in TypeScript. */
  writeTakeFlac?(songId: string, file: string, flac: Uint8Array): Promise<void>;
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
}
