/**
 * WAV (RIFF) encode and decode for takes and exports (docs/16). Takes are 48 kHz
 * mono 24-bit PCM; decoding also reads 16/32-bit PCM and 32-bit float, so a WAV
 * written by another tool can be read too.
 */

export interface Audio {
  sampleRate: number;
  /** One array per channel, values nominally in −1..1. */
  channels: Float32Array[];
}

export type WavFormat = 'pcm16' | 'pcm24' | 'float32';

const bytesPer: Record<WavFormat, number> = { pcm16: 2, pcm24: 3, float32: 4 };

/** Encode interleaved PCM. Integer formats clip to −1..1 and round to nearest. */
export function encodeWav(audio: Audio, format: WavFormat = 'pcm24'): Uint8Array {
  const ch = audio.channels.length;
  if (!ch) throw new Error('no channels');
  const frames = audio.channels[0]!.length;
  if (audio.channels.some((c) => c.length !== frames)) throw new Error('channels differ in length');
  const bps = bytesPer[format];
  const dataBytes = frames * ch * bps;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < 4; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  tag(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, format === 'float32' ? 3 : 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, audio.sampleRate, true);
  v.setUint32(28, audio.sampleRate * ch * bps, true);
  v.setUint16(32, ch * bps, true);
  v.setUint16(34, bps * 8, true);
  tag(36, 'data');
  v.setUint32(40, dataBytes, true);
  const out = new Uint8Array(buf);
  let p = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const s = audio.channels[c]![i]!;
      if (format === 'float32') {
        v.setFloat32(p, s, true);
      } else {
        const x = s > 1 ? 1 : s < -1 ? -1 : s || 0;
        if (format === 'pcm16') {
          v.setInt16(p, Math.round(x * 32767), true);
        } else {
          const n = Math.round(x * 8388607);
          out[p] = n & 0xff;
          out[p + 1] = (n >> 8) & 0xff;
          out[p + 2] = (n >> 16) & 0xff;
        }
      }
      p += bps;
    }
  }
  return out;
}

export function decodeWav(bytes: Uint8Array): Audio {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  let data: { at: number; len: number } | null = null;
  for (let p = 12; p + 8 <= bytes.length;) {
    const id = tag(p);
    const len = v.getUint32(p + 4, true);
    const body = p + 8;
    if (id === 'fmt ') {
      if (body + 16 > bytes.length || (v.getUint16(body, true) === 0xfffe && len >= 26 && body + 26 > bytes.length))
        throw new Error('WAV file is cut short');
      let format = v.getUint16(body, true);
      // WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of the sub-format GUID.
      if (format === 0xfffe && len >= 26) format = v.getUint16(body + 24, true);
      fmt = { format, channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data') {
      data = { at: body, len: Math.min(len, bytes.length - body) };
    }
    p = body + len + (len & 1);
  }
  if (!fmt || !data) throw new Error('WAV file has no fmt or data chunk');
  const { format, channels: ch, rate, bits } = fmt;
  const kind = format === 3 && bits === 32 ? 'f32' : format === 1 && (bits === 16 || bits === 24 || bits === 32) ? `i${bits}` : null;
  if (!kind || ch < 1) throw new Error(`unsupported WAV format (${format}, ${bits}-bit)`);
  const bps = bits / 8;
  const frames = Math.floor(data.len / (bps * ch));
  const channels = Array.from({ length: ch }, () => new Float32Array(frames));
  let p = data.at;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      let s: number;
      if (kind === 'f32') s = v.getFloat32(p, true);
      else if (kind === 'i16') s = v.getInt16(p, true) / 32768;
      else if (kind === 'i32') s = v.getInt32(p, true) / 2147483648;
      else s = (((bytes[p + 2]! << 24) | (bytes[p + 1]! << 16) | (bytes[p]! << 8)) >> 8) / 8388608;
      channels[c]![i] = s;
      p += bps;
    }
  }
  return { sampleRate: rate, channels };
}

/** Little-endian f32 bytes (what the recorder hands over) to samples, copying if unaligned. */
export function f32FromBytes(bytes: ArrayBuffer | Uint8Array): Float32Array {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const n = Math.floor(u8.byteLength / 4);
  if (u8.byteOffset % 4 === 0) return new Float32Array(u8.buffer, u8.byteOffset, n);
  return new Float32Array(u8.slice(0, n * 4).buffer);
}
