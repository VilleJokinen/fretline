/**
 * FLAC for shared takes (docs/22#takes, ADR-0015). Takes are stored on this device as WAV
 * and travel to the sync server as FLAC, which is lossless and about half the size.
 *
 * The encoder is small on purpose: fixed-blocksize frames of 4096 samples, each channel coded
 * independently with the best of FLAC's fixed predictors (orders 0–4) and partitioned Rice
 * residuals. That is roughly `flac -1`. The decoder reads any FLAC stream with up to 8
 * channels (LPC, stereo decorrelation, wasted bits, escape codes), so FLAC from any other
 * encoder plays here too. The desktop app does both jobs in Rust (src-tauri/src/flac.rs),
 * whose encoder mirrors this one decision for decision: both write the same bytes for the same
 * samples, which the tests check. This file is the browser build's path.
 */

/** Integer PCM, one array per channel. */
export interface Pcm {
  sampleRate: number;
  /** Bits per sample: 16 or 24 for a WAV, anything 4–32 when decoded from FLAC. */
  bits: number;
  channels: Int32Array[];
}

const BLOCK = 4096;

export const isFlac = (b: Uint8Array) => b.length >= 4 && b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43;

// ── CRCs ─────────────────────────────────────────────────────────────────

const CRC8 = new Uint8Array(256);
const CRC16 = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c8 = i;
  let c16 = i << 8;
  for (let k = 0; k < 8; k++) {
    c8 = c8 & 0x80 ? ((c8 << 1) ^ 0x07) & 0xff : (c8 << 1) & 0xff;
    c16 = c16 & 0x8000 ? ((c16 << 1) ^ 0x8005) & 0xffff : (c16 << 1) & 0xffff;
  }
  CRC8[i] = c8;
  CRC16[i] = c16;
}

function crc8(b: Uint8Array, from: number, to: number): number {
  let c = 0;
  for (let i = from; i < to; i++) c = CRC8[c ^ b[i]!]!;
  return c;
}

function crc16(b: Uint8Array, from: number, to: number): number {
  let c = 0;
  for (let i = from; i < to; i++) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ b[i]!]!;
  return c;
}

// ── WAV ↔ PCM ────────────────────────────────────────────────────────────

/** The integer samples of a 16- or 24-bit PCM WAV (what takes are stored as). */
export function pcmFromWav(bytes: Uint8Array): Pcm {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  for (let p = 12; p + 8 <= bytes.length;) {
    const id = tag(p);
    const len = v.getUint32(p + 4, true);
    const body = p + 8;
    if (id === 'fmt ') {
      if (body + 16 > bytes.length || (v.getUint16(body, true) === 0xfffe && len >= 26 && body + 26 > bytes.length))
        throw new Error('WAV file is cut short');
      let format = v.getUint16(body, true);
      if (format === 0xfffe && len >= 26) format = v.getUint16(body + 24, true);
      fmt = { format, channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before fmt');
      const { format, channels: ch, rate, bits } = fmt;
      if (format !== 1 || (bits !== 16 && bits !== 24) || ch < 1 || ch > 8)
        throw new Error(`FLAC needs 16 or 24-bit PCM (${format}, ${bits}-bit)`);
      const w = bits / 8;
      const end = Math.min(body + len, bytes.length);
      const frames = Math.floor((end - body) / (w * ch));
      const channels = Array.from({ length: ch }, () => new Int32Array(frames));
      let q = body;
      for (let i = 0; i < frames; i++)
        for (let c = 0; c < ch; c++) {
          channels[c]![i] = w === 2 ? v.getInt16(q, true) : ((bytes[q + 2]! << 24) | (bytes[q + 1]! << 16) | (bytes[q]! << 8)) >> 8;
          q += w;
        }
      return { sampleRate: rate, bits, channels };
    }
    p = body + len + (len & 1);
  }
  throw new Error('WAV file has no data');
}

/** A canonical 44-byte-header PCM WAV (16 or 24-bit; other depths are widened to 24). */
export function wavFromPcm(pcm: Pcm): Uint8Array {
  const ch = pcm.channels.length;
  const frames = pcm.channels[0]?.length ?? 0;
  const bits = pcm.bits <= 16 ? 16 : 24;
  const up = bits - pcm.bits; // 8- or 12-bit sources are shifted up; over 24 bits is shifted down
  const w = bits / 8;
  const dataBytes = frames * ch * w;
  const out = new Uint8Array(44 + dataBytes);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i);
  };
  tag(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, pcm.sampleRate, true);
  v.setUint32(28, pcm.sampleRate * ch * w, true);
  v.setUint16(32, ch * w, true);
  v.setUint16(34, bits, true);
  tag(36, 'data');
  v.setUint32(40, dataBytes, true);
  let p = 44;
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < ch; c++) {
      const s = pcm.channels[c]![i]!;
      const n = up >= 0 ? s << up : s >> -up;
      out[p] = n & 0xff;
      out[p + 1] = (n >> 8) & 0xff;
      if (w === 3) out[p + 2] = (n >> 16) & 0xff;
      p += w;
    }
  return out;
}

// ── Encoder ──────────────────────────────────────────────────────────────

class BitWriter {
  buf = new Uint8Array(1 << 16);
  len = 0;
  private acc = 0;
  private n = 0;

  private room(k: number) {
    if (this.len + k <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + k) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  /** Write the low `k` bits of `v` (k ≤ 32; v is taken as unsigned for k = 32). */
  bits(v: number, k: number): void {
    if (k > 24) {
      this.bits(Math.floor(v / 65536) & ((1 << (k - 16)) - 1), k - 16);
      this.bits(v & 0xffff, 16);
      return;
    }
    if (k === 0) return;
    this.acc = (this.acc << k) | (v & ((1 << k) - 1));
    this.n += k;
    if (this.n >= 8) {
      this.room(4);
      while (this.n >= 8) {
        this.n -= 8;
        this.buf[this.len++] = (this.acc >>> this.n) & 0xff;
      }
    }
  }

  /** Zero-pad to the next byte. */
  align(): void {
    if (this.n) this.bits(0, 8 - this.n);
  }

  bytes(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

const RATE_CODES: Record<number, number> = {
  88200: 1,
  176400: 2,
  192000: 3,
  8000: 4,
  16000: 5,
  22050: 6,
  24000: 7,
  32000: 8,
  44100: 9,
  48000: 10,
  96000: 11,
};
const SIZE_CODES: Record<number, number> = { 8: 1, 12: 2, 16: 4, 20: 5, 24: 6 };

/** The UTF-8-style coded frame number of a fixed-blocksize stream. */
function codedNumber(w: BitWriter, n: number): void {
  if (n < 0x80) return w.bits(n, 8);
  let extra = n < 0x800 ? 1 : n < 0x10000 ? 2 : n < 0x200000 ? 3 : n < 0x4000000 ? 4 : 5;
  const lead = (0xff00 >> (extra + 1)) & 0xff;
  w.bits(lead | (n >>> (6 * extra)), 8);
  while (extra--) w.bits(0x80 | ((n >>> (6 * extra)) & 0x3f), 8);
}

/** Residual of fixed predictor `order` (0–4) for x[order..]. */
function fixedResidual(x: Int32Array, order: number, out: Int32Array): void {
  const n = x.length;
  if (order === 0) out.set(x);
  else if (order === 1) for (let i = 1; i < n; i++) out[i - 1] = x[i]! - x[i - 1]!;
  else if (order === 2) for (let i = 2; i < n; i++) out[i - 2] = x[i]! - 2 * x[i - 1]! + x[i - 2]!;
  else if (order === 3) for (let i = 3; i < n; i++) out[i - 3] = x[i]! - 3 * x[i - 1]! + 3 * x[i - 2]! - x[i - 3]!;
  else for (let i = 4; i < n; i++) out[i - 4] = x[i]! - 4 * x[i - 1]! + 6 * x[i - 2]! - 4 * x[i - 3]! + x[i - 4]!;
}

/** Sums of |residual| for fixed orders 0–4 in one pass (libFLAC's way of picking the order). */
function fixedErrors(x: Int32Array): number[] {
  let [e0, e1, e2, e3, e4] = [0, 0, 0, 0, 0];
  let a = x[3]! - x[2]!;
  let b = a - (x[2]! - x[1]!);
  let c = b - (x[2]! - 2 * x[1]! + x[0]!);
  for (let i = 4; i < x.length; i++) {
    const s = x[i]!;
    const d1 = s - x[i - 1]!;
    const d2 = d1 - a;
    const d3 = d2 - b;
    const d4 = d3 - c;
    e0 += Math.abs(s);
    e1 += Math.abs(d1);
    e2 += Math.abs(d2);
    e3 += Math.abs(d3);
    e4 += Math.abs(d4);
    a = d1;
    b = d2;
    c = d3;
  }
  return [e0, e1, e2, e3, e4];
}

const fold = (r: number) => (r >= 0 ? 2 * r : -2 * r - 1);

interface RicePlan {
  bits: number;
  order: number;
  params: number[];
}

/** Cheapest partition order and Rice parameters for the residuals of a block of `bs` samples. */
function planRice(res: Int32Array, bs: number, predOrder: number): RicePlan {
  let maxOrder = 0;
  while (maxOrder < 8 && bs % (2 << maxOrder) === 0 && bs >> (maxOrder + 1) > predOrder) maxOrder++;
  // Sums of folded residuals at the finest partitioning, merged pairwise for coarser ones.
  const parts = 1 << maxOrder;
  const per = bs >> maxOrder;
  let sums = new Float64Array(parts);
  let counts = new Int32Array(parts);
  let j = 0;
  for (let p = 0; p < parts; p++) {
    const n = p === 0 ? per - predOrder : per;
    let s = 0;
    for (let k = 0; k < n; k++) s += fold(res[j++]!);
    sums[p] = s;
    counts[p] = n;
  }
  let best: RicePlan | null = null;
  for (let order = maxOrder; ; order--) {
    let bits = 0;
    const params: number[] = [];
    for (let p = 0; p < sums.length; p++) {
      const n = counts[p]!;
      const s = sums[p]!;
      // Largest k with n·2^k ≤ s (floor of log2 of the mean), at most 30; integers only, like flac.rs.
      let k = 0;
      while (k < 30 && n > 0 && n * 2 ** (k + 1) <= s) k++;
      let cost = n * (k + 1) + Math.floor(s / 2 ** k);
      for (const t of [k - 1, k + 1]) {
        if (t < 0 || t > 30) continue;
        const c = n * (t + 1) + Math.floor(s / 2 ** t);
        if (c < cost) {
          cost = c;
          k = t;
        }
      }
      params.push(k);
      bits += cost + 5;
    }
    if (!best || bits < best.bits) best = { bits, order, params };
    if (order === 0) break;
    const ns = new Float64Array(sums.length / 2);
    const nc = new Int32Array(sums.length / 2);
    for (let p = 0; p < ns.length; p++) {
      ns[p] = sums[2 * p]! + sums[2 * p + 1]!;
      nc[p] = counts[2 * p]! + counts[2 * p + 1]!;
    }
    sums = ns;
    counts = nc;
  }
  return best!;
}

function writeResidual(w: BitWriter, res: Int32Array, bs: number, predOrder: number, plan: RicePlan): void {
  const wide = plan.params.some((k) => k > 14);
  w.bits(wide ? 1 : 0, 2);
  w.bits(plan.order, 4);
  const per = bs >> plan.order;
  let j = 0;
  for (let p = 0; p < plan.params.length; p++) {
    const k = plan.params[p]!;
    w.bits(k, wide ? 5 : 4);
    const n = p === 0 ? per - predOrder : per;
    const pow = 2 ** k;
    for (let i = 0; i < n; i++) {
      const u = fold(res[j++]!);
      let q = Math.floor(u / pow);
      const low = u - q * pow;
      // Short codes (the usual case) go out in one write: q zeros, a one, k low bits.
      if (q + 1 + k <= 24) {
        w.bits(pow + low, q + 1 + k);
        continue;
      }
      while (q >= 24) {
        w.bits(0, 24);
        q -= 24;
      }
      w.bits(1, q + 1);
      if (k) w.bits(low, k);
    }
  }
}

/** One channel's subframe: constant, verbatim or the best fixed predictor. */
function writeSubframe(w: BitWriter, x: Int32Array, bps: number, scratch: Int32Array): void {
  const bs = x.length;
  let constant = true;
  for (let i = 1; i < bs && constant; i++) constant = x[i] === x[0];
  if (constant) {
    w.bits(0, 8);
    w.bits(x[0]! >>> 0, bps);
    return;
  }
  // Pick the order by summed |residual|, then size it exactly; very short blocks try each order.
  const orders =
    bs > 8 ? [fixedErrors(x).reduce((best, e, i, all) => (e < all[best]! ? i : best), 0)] : [0, 1, 2, 3, 4].filter((o) => o < bs);
  let bestOrder = -1;
  let bestBits = bs * bps;
  let bestPlan: RicePlan | null = null;
  for (const order of orders) {
    fixedResidual(x, order, scratch);
    const plan = planRice(scratch, bs, order);
    const bits = order * bps + 6 + plan.bits;
    if (bits < bestBits) {
      bestBits = bits;
      bestOrder = order;
      bestPlan = plan;
    }
  }
  if (bestOrder < 0) {
    w.bits(0b00000010, 8);
    for (let i = 0; i < bs; i++) w.bits(x[i]! >>> 0, bps);
    return;
  }
  w.bits((0b001000 | bestOrder) << 1, 8);
  for (let i = 0; i < bestOrder; i++) w.bits(x[i]! >>> 0, bps);
  fixedResidual(x, bestOrder, scratch);
  writeResidual(w, scratch, bs, bestOrder, bestPlan!);
}

/** Encode integer PCM as a FLAC stream. */
export function encodeFlac(pcm: Pcm): Uint8Array {
  const ch = pcm.channels.length;
  const total = pcm.channels[0]?.length ?? 0;
  if (ch < 1 || ch > 8) throw new Error('FLAC needs 1–8 channels');
  if (!(pcm.bits in SIZE_CODES)) throw new Error(`FLAC encoder takes 8, 12, 16, 20 or 24-bit samples, not ${pcm.bits}`);
  if (pcm.channels.some((c) => c.length !== total)) throw new Error('channels differ in length');
  const w = new BitWriter();
  w.bits(0x664c6143, 32); // fLaC
  // STREAMINFO, the only (last) metadata block.
  w.bits(1, 1);
  w.bits(0, 7);
  w.bits(34, 24);
  w.bits(BLOCK, 16);
  w.bits(BLOCK, 16);
  w.bits(0, 24); // frame sizes unknown
  w.bits(0, 24);
  w.bits(pcm.sampleRate, 20);
  w.bits(ch - 1, 3);
  w.bits(pcm.bits - 1, 5);
  w.bits(Math.floor(total / 2 ** 32), 4);
  w.bits(total >>> 0, 32);
  for (let i = 0; i < 4; i++) w.bits(0, 32); // MD5 unknown
  const rateCode = RATE_CODES[pcm.sampleRate] ?? 0;
  const scratch = new Int32Array(BLOCK);
  for (let at = 0, frame = 0; at < total; at += BLOCK, frame++) {
    const bs = Math.min(BLOCK, total - at);
    const start = w.len;
    w.bits(0xfff8, 16); // sync, fixed blocksize
    w.bits(bs === BLOCK ? 12 : 7, 4);
    w.bits(rateCode, 4);
    w.bits(ch - 1, 4);
    w.bits(SIZE_CODES[pcm.bits]!, 3);
    w.bits(0, 1);
    codedNumber(w, frame);
    if (bs !== BLOCK) w.bits(bs - 1, 16);
    w.bits(crc8(w.buf, start, w.len), 8);
    for (let c = 0; c < ch; c++) writeSubframe(w, pcm.channels[c]!.subarray(at, at + bs), pcm.bits, scratch);
    w.align();
    w.bits(crc16(w.buf, start, w.len), 16);
  }
  return w.bytes();
}

// ── Decoder ──────────────────────────────────────────────────────────────

class BitReader {
  private acc = 0;
  private n = 0;
  constructor(
    private readonly b: Uint8Array,
    public pos: number,
  ) {}

  /** Unsigned, k ≤ 32. */
  bits(k: number): number {
    if (k > 24) return this.bits(k - 16) * 65536 + this.bits(16);
    if (k === 0) return 0;
    while (this.n < k) {
      if (this.pos >= this.b.length) throw new Error('FLAC stream is cut short');
      this.acc = (this.acc << 8) | this.b[this.pos++]!;
      this.n += 8;
    }
    this.n -= k;
    return (this.acc >>> this.n) & (k === 32 ? -1 : (1 << k) - 1);
  }

  signed(k: number): number {
    if (k === 0) return 0;
    const v = this.bits(k);
    return v >= 2 ** (k - 1) ? v - 2 ** k : v;
  }

  /** Count of zero bits before the next one bit (consumed). */
  unary(): number {
    let q = 0;
    for (;;) {
      if (this.n === 0) {
        if (this.pos >= this.b.length) throw new Error('FLAC stream is cut short');
        this.acc = this.b[this.pos++]!;
        this.n = 8;
      }
      const low = this.acc & ((1 << this.n) - 1);
      if (low === 0) {
        q += this.n;
        this.n = 0;
        continue;
      }
      const top = 31 - Math.clz32(low); // index of the highest one bit
      q += this.n - 1 - top;
      this.n = top;
      return q;
    }
  }

  align(): void {
    this.n -= this.n % 8;
  }

  /** Byte position, once aligned. */
  byte(): number {
    return this.pos - this.n / 8;
  }
}

function readResidual(r: BitReader, out: Int32Array | Float64Array, from: number, bs: number, order: number): void {
  const method = r.bits(2);
  if (method > 1) throw new Error('bad FLAC residual coding');
  const pBits = method ? 5 : 4;
  const escape = method ? 31 : 15;
  const porder = r.bits(4);
  const parts = 1 << porder;
  const per = bs >> porder;
  if (per < order || (porder && bs % parts)) throw new Error('bad FLAC partition order');
  let j = from;
  for (let p = 0; p < parts; p++) {
    const n = p === 0 ? per - order : per;
    const k = r.bits(pBits);
    if (k === escape) {
      const raw = r.bits(5);
      for (let i = 0; i < n; i++) out[j++] = r.signed(raw);
      continue;
    }
    const pow = 2 ** k;
    for (let i = 0; i < n; i++) {
      const u = r.unary() * pow + r.bits(k);
      out[j++] = u % 2 ? -(u + 1) / 2 : u / 2;
    }
  }
}

function readSubframe(r: BitReader, bs: number, bps: number, out: Float64Array): void {
  if (r.bits(1)) throw new Error('bad FLAC subframe');
  const type = r.bits(6);
  let wasted = 0;
  if (r.bits(1)) wasted = r.unary() + 1;
  const b = bps - wasted;
  if (type === 0) {
    out.fill(r.signed(b), 0, bs);
  } else if (type === 1) {
    for (let i = 0; i < bs; i++) out[i] = r.signed(b);
  } else if (type >= 8 && type <= 12) {
    const order = type - 8;
    if (order > bs) throw new Error('bad FLAC block');
    for (let i = 0; i < order; i++) out[i] = r.signed(b);
    readResidual(r, out, order, bs, order);
    for (let i = order; i < bs; i++) {
      const e = out[i]!;
      out[i] =
        order === 0
          ? e
          : order === 1
            ? e + out[i - 1]!
            : order === 2
              ? e + 2 * out[i - 1]! - out[i - 2]!
              : order === 3
                ? e + 3 * out[i - 1]! - 3 * out[i - 2]! + out[i - 3]!
                : e + 4 * out[i - 1]! - 6 * out[i - 2]! + 4 * out[i - 3]! - out[i - 4]!;
    }
  } else if (type >= 32) {
    const order = type - 31;
    if (order > bs) throw new Error('bad FLAC block');
    for (let i = 0; i < order; i++) out[i] = r.signed(b);
    const precision = r.bits(4) + 1;
    if (precision === 16) throw new Error('bad FLAC LPC precision');
    const shift = r.signed(5);
    if (shift < 0) throw new Error('bad FLAC LPC shift');
    const coefs: number[] = [];
    for (let i = 0; i < order; i++) coefs.push(r.signed(precision));
    readResidual(r, out, order, bs, order);
    const div = 2 ** shift;
    for (let i = order; i < bs; i++) {
      let sum = 0;
      for (let k = 0; k < order; k++) sum += coefs[k]! * out[i - 1 - k]!;
      out[i] = out[i]! + Math.floor(sum / div);
    }
  } else {
    throw new Error('bad FLAC subframe type');
  }
  if (wasted) for (let i = 0; i < bs; i++) out[i] = out[i]! * 2 ** wasted;
}

const BPS_CODES = [0, 8, 12, 0, 16, 20, 24, 32];

/** Samples in all channels together: the largest take (512 MB of WAV) holds fewer. */
const MAX_SAMPLES = 2 ** 28;

/** Decode a FLAC stream to integer PCM. Each frame's CRC-16 is checked. */
export function decodeFlac(bytes: Uint8Array): Pcm {
  if (!isFlac(bytes)) throw new Error('not a FLAC file');
  let p = 4;
  let info: { rate: number; ch: number; bps: number; total: number; maxBs: number } | null = null;
  for (let last = false; !last;) {
    if (p + 4 > bytes.length) throw new Error('FLAC stream is cut short');
    last = (bytes[p]! & 0x80) !== 0;
    const type = bytes[p]! & 0x7f;
    const len = (bytes[p + 1]! << 16) | (bytes[p + 2]! << 8) | bytes[p + 3]!;
    const o = p + 4;
    if (type === 0) {
      if (len < 34 || o + 34 > bytes.length) throw new Error('bad FLAC STREAMINFO');
      const b = bytes;
      info = {
        maxBs: (b[o + 2]! << 8) | b[o + 3]!,
        rate: (b[o + 10]! << 12) | (b[o + 11]! << 4) | (b[o + 12]! >> 4),
        ch: ((b[o + 12]! >> 1) & 7) + 1,
        bps: (((b[o + 12]! & 1) << 4) | (b[o + 13]! >> 4)) + 1,
        total: (b[o + 13]! & 0x0f) * 2 ** 32 + ((b[o + 14]! << 24) >>> 0) + (b[o + 15]! << 16) + (b[o + 16]! << 8) + b[o + 17]!,
      };
    }
    p = o + len;
  }
  if (!info) throw new Error('FLAC has no STREAMINFO');
  const { ch, bps, rate } = info;
  // Room grows as frames are read: the length STREAMINFO gives can be anything in a damaged file.
  let cap = Math.min(info.total || 1 << 20, 1 << 20);
  let channels = Array.from({ length: ch }, () => new Int32Array(cap));
  let done = 0;
  const tmp = Array.from({ length: Math.max(2, ch) }, () => new Float64Array(Math.max(info.maxBs, 16)));
  while (p < bytes.length && (!info.total || done < info.total)) {
    const start = p;
    const r = new BitReader(bytes, p);
    if ((r.bits(16) & 0xfffe) !== 0xfff8) throw new Error('lost FLAC frame sync');
    const bsCode = r.bits(4);
    const rateCode = r.bits(4);
    const assign = r.bits(4);
    const sizeCode = r.bits(3);
    r.bits(1);
    // Frame or sample number, UTF-8 style: skip it.
    const first = r.bits(8);
    let extra = 0;
    while (first & (0x80 >> extra) && extra < 7) extra++;
    for (let i = 1; i < extra; i++) r.bits(8);
    let bs: number;
    if (bsCode === 1) bs = 192;
    else if (bsCode >= 2 && bsCode <= 5) bs = 576 << (bsCode - 2);
    else if (bsCode === 6) bs = r.bits(8) + 1;
    else if (bsCode === 7) bs = r.bits(16) + 1;
    else if (bsCode >= 8) bs = 256 << (bsCode - 8);
    else throw new Error('bad FLAC block size');
    if (rateCode === 12) r.bits(8);
    else if (rateCode === 13 || rateCode === 14) r.bits(16);
    const fbps = sizeCode === 0 ? bps : BPS_CODES[sizeCode]!;
    if (!fbps) throw new Error('bad FLAC sample size');
    const headerEnd = r.byte();
    if (r.bits(8) !== crc8(bytes, start, headerEnd)) throw new Error('FLAC frame header is damaged');
    const nch = assign < 8 ? assign + 1 : assign <= 10 ? 2 : 0;
    if (nch !== ch) throw new Error('bad FLAC channel layout');
    for (let c = 0; c < ch; c++) {
      if (tmp[c]!.length < bs) tmp[c] = new Float64Array(bs);
      const side = (assign === 8 && c === 1) || (assign === 9 && c === 0) || (assign === 10 && c === 1);
      readSubframe(r, bs, fbps + (side ? 1 : 0), tmp[c]!);
    }
    r.align();
    const end = r.byte();
    if (r.bits(16) !== crc16(bytes, start, end)) throw new Error('FLAC frame is damaged');
    p = end + 2;
    if ((done + bs) * ch > MAX_SAMPLES) throw new Error('FLAC stream is longer than a take can be');
    if (done + bs > cap) {
      cap = Math.max(cap * 2, done + bs);
      channels = channels.map((a) => {
        const n = new Int32Array(cap);
        n.set(a);
        return n;
      });
    }
    const [a, s] = [tmp[0]!, tmp[1]!];
    for (let i = 0; i < bs; i++) {
      if (assign === 8) {
        channels[0]![done + i] = a[i]!;
        channels[1]![done + i] = a[i]! - s[i]!;
      } else if (assign === 9) {
        channels[0]![done + i] = a[i]! + s[i]!;
        channels[1]![done + i] = s[i]!;
      } else if (assign === 10) {
        const mid = a[i]! * 2 + (s[i]! & 1);
        channels[0]![done + i] = (mid + s[i]!) / 2;
        channels[1]![done + i] = (mid - s[i]!) / 2;
      } else {
        for (let c = 0; c < ch; c++) channels[c]![done + i] = tmp[c]![i]!;
      }
    }
    done += bs;
  }
  if (info.total && done < info.total) throw new Error('FLAC stream is cut short');
  const n = info.total ? Math.min(done, info.total) : done;
  return { sampleRate: rate, bits: bps, channels: channels.map((c) => (c.length === n ? c : c.slice(0, n))) };
}

/** A take's WAV bytes as FLAC. */
export const wavToFlac = (wav: Uint8Array) => encodeFlac(pcmFromWav(wav));

/** FLAC bytes back to the WAV a take is stored as. */
export const flacToWav = (flac: Uint8Array) => wavFromPcm(decodeFlac(flac));
