/**
 * Minimal zip reading and writing for song bundles (library/bundle.ts).
 * Writes stored (uncompressed) entries: takes are WAV audio, which deflate barely
 * shrinks, and the song file is small. Reads stored and deflated entries, so a
 * bundle re-zipped by another tool still imports. No zip64, encryption or
 * multi-disk archives: those are refused.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipInput {
  name: string;
  data: Uint8Array;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** Bit 11: names are UTF-8. */
const UTF8 = 0x0800;
const MAX_ZIP = 0xffffffff;

/** A zip archive of stored entries. Throws if it would need zip64 (4 GB or 65 535 entries). */
export function writeZip(files: ZipInput[], date = new Date()): Uint8Array {
  const enc = new TextEncoder();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const entries = files.map((f) => ({ name: enc.encode(f.name), data: f.data, crc: crc32(f.data) }));
  const localSize = entries.reduce((n, e) => n + 30 + e.name.length + e.data.length, 0);
  const centralSize = entries.reduce((n, e) => n + 46 + e.name.length, 0);
  const total = localSize + centralSize + 22;
  if (total > MAX_ZIP || entries.length > 0xffff) throw new Error('the bundle would be larger than 4 GB');
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  let p = 0;
  const offsets: number[] = [];
  for (const e of entries) {
    offsets.push(p);
    v.setUint32(p, LOCAL, true);
    v.setUint16(p + 4, 20, true);
    v.setUint16(p + 6, UTF8, true);
    v.setUint16(p + 8, 0, true);
    v.setUint16(p + 10, dosTime, true);
    v.setUint16(p + 12, dosDate, true);
    v.setUint32(p + 14, e.crc, true);
    v.setUint32(p + 18, e.data.length, true);
    v.setUint32(p + 22, e.data.length, true);
    v.setUint16(p + 26, e.name.length, true);
    v.setUint16(p + 28, 0, true);
    out.set(e.name, p + 30);
    out.set(e.data, p + 30 + e.name.length);
    p += 30 + e.name.length + e.data.length;
  }
  const cd = p;
  for (const [i, e] of entries.entries()) {
    v.setUint32(p, CENTRAL, true);
    v.setUint16(p + 4, 20, true);
    v.setUint16(p + 6, 20, true);
    v.setUint16(p + 8, UTF8, true);
    v.setUint16(p + 10, 0, true);
    v.setUint16(p + 12, dosTime, true);
    v.setUint16(p + 14, dosDate, true);
    v.setUint32(p + 16, e.crc, true);
    v.setUint32(p + 20, e.data.length, true);
    v.setUint32(p + 24, e.data.length, true);
    v.setUint16(p + 28, e.name.length, true);
    // extra, comment, disk, internal attrs, external attrs: all 0
    v.setUint32(p + 42, offsets[i]!, true);
    out.set(e.name, p + 46);
    p += 46 + e.name.length;
  }
  v.setUint32(p, END, true);
  v.setUint16(p + 8, entries.length, true);
  v.setUint16(p + 10, entries.length, true);
  v.setUint32(p + 12, p - cd, true);
  v.setUint32(p + 16, cd, true);
  return out;
}

export interface ZipEntry {
  name: string;
  /** Declared uncompressed size. */
  size: number;
  /** Read and check the entry (CRC and size). Rejects if it inflates past `limit` bytes. */
  read(limit: number): Promise<Uint8Array>;
}

/** List a zip's entries from its central directory. Throws on anything this reader doesn't handle. */
export function readZip(bytes: Uint8Array, maxEntries = 1000): ZipEntry[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is in the last 22 + 65 535 (comment) bytes.
  let end = -1;
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 22 - 0xffff); p--)
    if (v.getUint32(p, true) === END) {
      end = p;
      break;
    }
  if (end < 0) throw new Error('not a zip file');
  const count = v.getUint16(end + 10, true);
  const cdSize = v.getUint32(end + 12, true);
  const cdStart = v.getUint32(end + 16, true);
  if (v.getUint16(end + 4, true) !== 0 || v.getUint16(end + 6, true) !== 0) throw new Error('multi-part zip files are not supported');
  if (count === 0xffff || cdStart === MAX_ZIP) throw new Error('zip64 files are not supported');
  if (count > maxEntries) throw new Error(`too many files in the bundle (${count})`);
  if (cdStart + cdSize > end) throw new Error('damaged zip file');
  const dec = new TextDecoder('utf-8', { fatal: true });
  const out: ZipEntry[] = [];
  let p = cdStart;
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || v.getUint32(p, true) !== CENTRAL) throw new Error('damaged zip file');
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true);
    const size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    let name: string;
    try {
      name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    } catch {
      throw new Error('damaged zip file (bad file name)');
    }
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new Error('encrypted zip files are not supported');
    if (method !== 0 && method !== 8) throw new Error(`unsupported compression in ${name}`);
    if (local + 30 > bytes.length || v.getUint32(local, true) !== LOCAL) throw new Error('damaged zip file');
    const dataStart = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    if (dataStart + csize > bytes.length) throw new Error('damaged zip file');
    const raw = bytes.subarray(dataStart, dataStart + csize);
    out.push({
      name,
      size,
      async read(limit) {
        if (size > limit) throw new Error(`${name} is too large`);
        const data = method === 0 ? raw : await inflate(raw, limit);
        if (data.length !== size || crc32(data) !== crc) throw new Error(`${name} is damaged`);
        return data;
      },
    });
  }
  return out;
}

/** Inflate raw deflate data, stopping once it grows past `limit` (a zip bomb). */
async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    let r: Awaited<ReturnType<typeof reader.read>>;
    try {
      r = await reader.read();
    } catch {
      throw new Error('damaged zip file (bad compressed data)');
    }
    if (r.done) break;
    n += r.value.length;
    if (n > limit) {
      await reader.cancel();
      throw new Error('a file in the bundle is too large');
    }
    parts.push(r.value);
  }
  const out = new Uint8Array(n);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}
