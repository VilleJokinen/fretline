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
  return crc32Final(crc32Update(CRC_START, bytes));
}

/** Incremental CRC-32: start with CRC_START, update per chunk, then crc32Final. */
export const CRC_START = 0xffffffff;
export function crc32Update(c: number, bytes: Uint8Array): number {
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return c;
}
export const crc32Final = (c: number): number => (c ^ 0xffffffff) >>> 0;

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
  /** Where the entry's local header starts in the file, and how many bytes its data takes there. */
  offset: number;
  packedSize: number;
  /** Read and check the entry (CRC and size). Rejects if it inflates past `limit` bytes. */
  read(limit: number): Promise<Uint8Array>;
  /**
   * Hand the entry's bytes to `onChunk` a piece at a time (at most `chunk` bytes read at once),
   * so a big entry is never held whole. The CRC and size are checked at the end: on a mismatch
   * it rejects after the last chunk, and the caller must throw away what it wrote.
   */
  stream(limit: number, onChunk: (bytes: Uint8Array) => Promise<void>, chunk?: number): Promise<void>;
}

/** A file being written a piece at a time; it appears under its name only after `close`. */
export interface ChunkSink {
  write(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/** Run `produce`, sending each chunk to `sink`; close it at the end, abort it on an error. */
export async function streamInto(
  sink: ChunkSink,
  produce: (onChunk: (bytes: Uint8Array) => Promise<void>) => Promise<void>,
): Promise<void> {
  try {
    await produce((bytes) => sink.write(bytes));
    await sink.close();
  } catch (e) {
    await sink.abort().catch(() => {});
    throw e;
  }
}

/** Random access to a zip's bytes, so a big bundle is never held in memory whole. */
export interface ByteSource {
  size: number;
  /** Bytes `start` up to (not including) `end`. */
  read(start: number, end: number): Promise<Uint8Array>;
}

export const bytesSource = (bytes: Uint8Array): ByteSource => ({
  size: bytes.length,
  read: async (start, end) => bytes.subarray(start, end),
});

/** A `File` or `Blob` read in slices: the browser loads only the slice asked for. */
export const blobSource = (blob: Blob): ByteSource => ({
  size: blob.size,
  read: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()),
});

/**
 * List a zip's entries from its central directory. Only the end record and the directory
 * are read now; an entry's data is read when its `read` is called. Throws on anything
 * this reader doesn't handle.
 */
export async function readZip(input: Uint8Array | ByteSource, maxEntries = 1000, anyNames = false): Promise<ZipEntry[]> {
  const src = input instanceof Uint8Array ? bytesSource(input) : input;
  const length = src.size;
  // The end record is in the last 22 + 65 535 (comment) bytes.
  const tailStart = Math.max(0, length - 22 - 0xffff);
  const tail = await src.read(tailStart, length);
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let endAt = -1;
  for (let p = tail.length - 22; p >= 0; p--)
    if (tv.getUint32(p, true) === END) {
      endAt = p;
      break;
    }
  if (endAt < 0) throw new Error('not a zip file');
  const end = tailStart + endAt;
  const count = tv.getUint16(endAt + 10, true);
  const cdSize = tv.getUint32(endAt + 12, true);
  const cdStart = tv.getUint32(endAt + 16, true);
  if (tv.getUint16(endAt + 4, true) !== 0 || tv.getUint16(endAt + 6, true) !== 0) throw new Error('multi-part zip files are not supported');
  if (count === 0xffff || cdStart === MAX_ZIP) throw new Error('zip64 files are not supported');
  if (count > maxEntries) throw new Error(`too many files in the bundle (${count})`);
  if (cdStart + cdSize > end) throw new Error('damaged zip file');
  const cd = await src.read(cdStart, cdStart + cdSize);
  const v = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  // `anyNames`: for a caller that doesn't use them, so a name in an old code page isn't an error.
  const dec = new TextDecoder('utf-8', { fatal: !anyNames });
  const out: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || v.getUint32(p, true) !== CENTRAL) throw new Error('damaged zip file');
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
      name = dec.decode(cd.subarray(p + 46, p + 46 + nameLen));
    } catch {
      throw new Error('damaged zip file (bad file name)');
    }
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new Error('encrypted zip files are not supported');
    if (method !== 0 && method !== 8) throw new Error(`unsupported compression in ${name}`);
    if (local + 30 > length) throw new Error('damaged zip file');
    out.push({
      name,
      size,
      offset: local,
      packedSize: csize,
      async read(limit) {
        if (size > limit) throw new Error(`${name} is too large`);
        const head = await src.read(local, local + 30);
        const hv = new DataView(head.buffer, head.byteOffset, head.byteLength);
        if (head.length < 30 || hv.getUint32(0, true) !== LOCAL) throw new Error('damaged zip file');
        const dataStart = local + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
        if (dataStart + csize > length) throw new Error('damaged zip file');
        const raw = await src.read(dataStart, dataStart + csize);
        const data = method === 0 ? raw : await inflate(raw, limit);
        if (data.length !== size || crc32(data) !== crc) throw new Error(`${name} is damaged`);
        return data;
      },
      async stream(limit, onChunk, chunk = 4 * 1024 * 1024) {
        if (size > limit) throw new Error(`${name} is too large`);
        const head = await src.read(local, local + 30);
        const hv = new DataView(head.buffer, head.byteOffset, head.byteLength);
        if (head.length < 30 || hv.getUint32(0, true) !== LOCAL) throw new Error('damaged zip file');
        const dataStart = local + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
        if (dataStart + csize > length) throw new Error('damaged zip file');
        let c = CRC_START;
        let n = 0;
        const take = async (bytes: Uint8Array) => {
          n += bytes.length;
          if (n > limit) throw new Error(`${name} is too large`);
          c = crc32Update(c, bytes);
          await onChunk(bytes);
        };
        if (method === 0) {
          for (let at = 0; at < csize; at += chunk) await take(await src.read(dataStart + at, dataStart + Math.min(csize, at + chunk)));
        } else {
          // Inflate as it is read: compressed pieces in, inflated pieces out.
          const ds = inflater();
          const writer = ds.writable.getWriter();
          const reader = ds.readable.getReader();
          const feed = (async () => {
            for (let at = 0; at < csize; at += chunk)
              await writer.write((await src.read(dataStart + at, dataStart + Math.min(csize, at + chunk))) as Uint8Array<ArrayBuffer>);
            await writer.close();
          })();
          const damaged = () => new Error('damaged zip file (bad compressed data)');
          feed.catch(() => {}); // Its failure shows up as a failed read below.
          try {
            for (;;) {
              let r: Awaited<ReturnType<typeof reader.read>>;
              try {
                r = await reader.read();
              } catch {
                throw damaged();
              }
              if (r.done) break;
              await take(r.value);
            }
            await feed.catch(() => {
              throw damaged();
            });
          } catch (e) {
            await reader.cancel().catch(() => {});
            throw e;
          }
        }
        if (n !== size || crc32Final(c) !== crc) throw new Error(`${name} is damaged`);
      },
    });
  }
  return out;
}

/** A raw-deflate decompressor, or a message saying the browser is too old for one (Safari before 16.4). */
function inflater(): DecompressionStream {
  try {
    return new DecompressionStream('deflate-raw');
  } catch {
    throw new Error("this browser can't unpack compressed files; update it (Safari 16.4, Chrome 103 or Firefox 113 and later can)");
  }
}

/** Inflate raw deflate data, stopping once it grows past `limit` (a zip bomb). */
export async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(inflater()).getReader();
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
