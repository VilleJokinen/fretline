/**
 * Shared takes travel as FLAC and are stored as WAV (docs/22#takes, ADR-0015). The desktop app
 * encodes and decodes in Rust (RecorderBackend.readTakeFlac / writeTakeFlac); the browser build
 * uses the TypeScript codec in flac.ts. Takes uploaded as WAV by older versions keep working.
 */

import type { RecorderBackend } from './backend.ts';
import { flacToWav, isFlac, wavToFlac } from './flac.ts';

/** A stored take's audio for upload: FLAC, or the WAV itself if it can't be encoded (not 16/24-bit PCM). */
export async function takeForUpload(backend: RecorderBackend, songId: string, file: string): Promise<Uint8Array | null> {
  if (backend.readTakeFlac) return backend.readTakeFlac(songId, file);
  const wav = await backend.read(songId, file);
  if (!wav) return null;
  try {
    return wavToFlac(wav);
  } catch {
    return wav;
  }
}

/** Whether a decoder's error says the audio itself is refused, so fetching it again can't help. */
export const isRefusedAudio = (error: string): boolean => /longer than a take can be|takes are mono or stereo/.test(error);

/** A take's audio from the server as the WAV it is stored as here (FLAC is decoded, WAV kept). */
export function takeFromServer(bytes: Uint8Array): Uint8Array {
  return isFlac(bytes) ? flacToWav(bytes) : bytes;
}

/** Store a take's audio from the server (or a FLAC file an older version stored as it came) and return the WAV. */
export async function storeTake(backend: RecorderBackend, songId: string, file: string, bytes: Uint8Array): Promise<Uint8Array> {
  if (isFlac(bytes) && backend.writeTakeFlac) {
    await backend.writeTakeFlac(songId, file, bytes);
    const wav = await backend.read(songId, file);
    if (!wav) throw new Error('the take wasn’t saved');
    return wav;
  }
  const wav = takeFromServer(bytes);
  await backend.write(songId, file, wav);
  return wav;
}
