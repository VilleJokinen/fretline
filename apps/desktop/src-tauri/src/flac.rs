//! FLAC export (docs/17) and shared takes (docs/22, ADR-0015). The webview renders one stem at
//! a time as a 24-bit PCM WAV, as it does for WAV exports; this turns those bytes into a lossless
//! `.flac` file. Shared takes are kept on disk as WAV and sent to the sync server as FLAC: they
//! are encoded here on upload and decoded here (with symphonia, already used for backing tracks)
//! on download. No tags.
//!
//! The encoder is our own and small: fixed-blocksize frames of 4096 samples, every channel coded
//! on its own with the best of FLAC's fixed predictors (orders 0–4) and partitioned Rice codes,
//! about `flac -1`. It mirrors `src/recording/flac.ts` (the browser build's) decision for decision,
//! so both write the same bytes for the same samples. `flacenc` 0.5 was used before: it caps the
//! Rice parameter at 14, so loud 24-bit audio could come out far larger than the WAV.

use symphonia::core::audio::{AudioBufferRef, Signal};
use symphonia::core::codecs::{Decoder, DecoderOptions};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::{FormatOptions, FormatReader};
use symphonia::core::io::MediaSourceStream;
use symphonia::default::codecs::FlacDecoder;
use symphonia::default::formats::FlacReader;

struct Pcm {
    sample_rate: u32,
    channels: usize,
    bits: usize,
    /// Interleaved samples, sign-extended.
    samples: Vec<i32>,
}

fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(i..i + 2)?.try_into().ok()?))
}

fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?))
}

/// Read an integer PCM WAV (16 or 24 bit).
fn parse_wav(b: &[u8]) -> Result<Pcm, String> {
    if b.len() < 12 || &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return Err("not a WAV file".into());
    }
    let mut at = 12;
    let mut fmt: Option<(u16, usize, u32, usize)> = None;
    while at + 8 <= b.len() {
        let id = &b[at..at + 4];
        let size = u32_at(b, at + 4).ok_or("truncated WAV")? as usize;
        let body = at + 8;
        let end = (body + size).min(b.len());
        if id == b"fmt " {
            let tag = u16_at(b, body).ok_or("bad fmt chunk")?;
            let ch = u16_at(b, body + 2).ok_or("bad fmt chunk")? as usize;
            let rate = u32_at(b, body + 4).ok_or("bad fmt chunk")?;
            let bits = u16_at(b, body + 14).ok_or("bad fmt chunk")? as usize;
            fmt = Some((tag, ch, rate, bits));
        } else if id == b"data" {
            let (tag, channels, sample_rate, bits) = fmt.ok_or("data before fmt")?;
            if tag != 1 || !(bits == 16 || bits == 24) || channels == 0 || channels > 8 {
                return Err("FLAC export needs 16 or 24-bit PCM".into());
            }
            let data = &b[body..end];
            let w = bits / 8;
            let samples: Vec<i32> = data
                .chunks_exact(w)
                .map(|c| {
                    if w == 2 {
                        i16::from_le_bytes([c[0], c[1]]) as i32
                    } else {
                        (i32::from_le_bytes([0, c[0], c[1], c[2]])) >> 8
                    }
                })
                .collect();
            let samples = samples[..samples.len() / channels * channels].to_vec();
            return Ok(Pcm {
                sample_rate,
                channels,
                bits,
                samples,
            });
        }
        at = body + size + (size & 1);
    }
    Err("WAV has no data".into())
}

const BLOCK: usize = 4096;

const fn crc_tables() -> ([u8; 256], [u16; 256]) {
    let mut t8 = [0u8; 256];
    let mut t16 = [0u16; 256];
    let mut i = 0;
    while i < 256 {
        let mut c8 = i as u8;
        let mut c16 = (i as u16) << 8;
        let mut k = 0;
        while k < 8 {
            c8 = if c8 & 0x80 != 0 {
                (c8 << 1) ^ 0x07
            } else {
                c8 << 1
            };
            c16 = if c16 & 0x8000 != 0 {
                (c16 << 1) ^ 0x8005
            } else {
                c16 << 1
            };
            k += 1;
        }
        t8[i] = c8;
        t16[i] = c16;
        i += 1;
    }
    (t8, t16)
}
const CRC: ([u8; 256], [u16; 256]) = crc_tables();

fn crc8(b: &[u8]) -> u8 {
    b.iter().fold(0, |c, &x| CRC.0[(c ^ x) as usize])
}

fn crc16(b: &[u8]) -> u16 {
    b.iter()
        .fold(0, |c, &x| (c << 8) ^ CRC.1[((c >> 8) as u8 ^ x) as usize])
}

struct BitWriter {
    buf: Vec<u8>,
    acc: u64,
    n: u32,
}

impl BitWriter {
    /// Write the low `k` bits of `v` (k ≤ 32).
    fn bits(&mut self, v: u64, k: u32) {
        if k == 0 {
            return;
        }
        self.acc = (self.acc << k) | (v & ((1u64 << k) - 1));
        self.n += k;
        while self.n >= 8 {
            self.n -= 8;
            self.buf.push((self.acc >> self.n) as u8);
        }
    }

    fn align(&mut self) {
        if self.n > 0 {
            self.bits(0, 8 - self.n);
        }
    }
}

fn rate_code(rate: u32) -> u64 {
    match rate {
        88_200 => 1,
        176_400 => 2,
        192_000 => 3,
        8_000 => 4,
        16_000 => 5,
        22_050 => 6,
        24_000 => 7,
        32_000 => 8,
        44_100 => 9,
        48_000 => 10,
        96_000 => 11,
        _ => 0,
    }
}

fn fixed_residual(x: &[i32], order: usize, out: &mut Vec<i64>) {
    out.clear();
    let s = |i: usize| x[i] as i64;
    for i in order..x.len() {
        out.push(match order {
            0 => s(i),
            1 => s(i) - s(i - 1),
            2 => s(i) - 2 * s(i - 1) + s(i - 2),
            3 => s(i) - 3 * s(i - 1) + 3 * s(i - 2) - s(i - 3),
            _ => s(i) - 4 * s(i - 1) + 6 * s(i - 2) - 4 * s(i - 3) + s(i - 4),
        });
    }
}

/// The fixed order with the smallest summed |residual| (libFLAC's way of picking it).
fn best_fixed_order(x: &[i32]) -> usize {
    let mut e = [0i64; 5];
    let v = |i: usize| x[i] as i64;
    let mut a = v(3) - v(2);
    let mut b = a - (v(2) - v(1));
    let mut c = b - (v(2) - 2 * v(1) + v(0));
    for i in 4..x.len() {
        let d1 = v(i) - v(i - 1);
        let d2 = d1 - a;
        let d3 = d2 - b;
        let d4 = d3 - c;
        for (k, d) in [v(i), d1, d2, d3, d4].into_iter().enumerate() {
            e[k] += d.abs();
        }
        (a, b, c) = (d1, d2, d3);
    }
    (0..5).fold(0, |best, k| if e[k] < e[best] { k } else { best })
}

fn fold(r: i64) -> u64 {
    if r >= 0 {
        2 * r as u64
    } else {
        (-2 * r - 1) as u64
    }
}

/// Bits of `n` Rice codes with parameter `k` whose folded values sum to `s` (exact when the
/// quotients are summed as `s >> k`, which is a close estimate otherwise).
fn rice_cost(n: u64, s: u64, k: u32) -> u64 {
    n * (k as u64 + 1) + (s >> k)
}

struct RicePlan {
    bits: u64,
    order: u32,
    params: Vec<u32>,
}

/// Cheapest partition order and Rice parameters for a block's residuals (same choices as flac.ts).
fn plan_rice(res: &[i64], bs: usize, pred: usize) -> RicePlan {
    let mut max_order = 0;
    while max_order < 8 && bs % (2 << max_order) == 0 && bs >> (max_order + 1) > pred {
        max_order += 1;
    }
    let per = bs >> max_order;
    let mut sums: Vec<u64> = Vec::with_capacity(1 << max_order);
    let mut counts: Vec<u64> = Vec::with_capacity(1 << max_order);
    let mut j = 0;
    for p in 0..1usize << max_order {
        let n = if p == 0 { per - pred } else { per };
        sums.push(res[j..j + n].iter().map(|&r| fold(r)).sum());
        counts.push(n as u64);
        j += n;
    }
    let mut best: Option<RicePlan> = None;
    let mut order = max_order;
    loop {
        let mut bits = 0;
        let mut params = Vec::with_capacity(sums.len());
        for (&s, &n) in sums.iter().zip(&counts) {
            // Largest k with n·2^k ≤ s (floor of log2 of the mean), at most 30.
            let mut k = 0;
            while k < 30 && n > 0 && n << (k + 1) <= s {
                k += 1;
            }
            let mut cost = rice_cost(n, s, k);
            for t in [k.wrapping_sub(1), k + 1] {
                if t <= 30 {
                    let c = rice_cost(n, s, t);
                    if c < cost {
                        cost = c;
                        k = t;
                    }
                }
            }
            params.push(k);
            bits += cost + 5;
        }
        if best.as_ref().is_none_or(|b| bits < b.bits) {
            best = Some(RicePlan {
                bits,
                order: order as u32,
                params,
            });
        }
        if order == 0 {
            break;
        }
        sums = sums.chunks(2).map(|c| c[0] + c[1]).collect();
        counts = counts.chunks(2).map(|c| c[0] + c[1]).collect();
        order -= 1;
    }
    best.expect("at least one partition order")
}

fn write_residual(w: &mut BitWriter, res: &[i64], bs: usize, pred: usize, plan: &RicePlan) {
    let wide = plan.params.iter().any(|&k| k > 14);
    w.bits(wide as u64, 2);
    w.bits(plan.order as u64, 4);
    let per = bs >> plan.order;
    let mut j = 0;
    for (p, &k) in plan.params.iter().enumerate() {
        w.bits(k as u64, if wide { 5 } else { 4 });
        let n = if p == 0 { per - pred } else { per };
        for &r in &res[j..j + n] {
            let u = fold(r);
            let mut q = u >> k;
            while q >= 32 {
                w.bits(0, 32);
                q -= 32;
            }
            w.bits(1, q as u32 + 1);
            w.bits(u, k);
        }
        j += n;
    }
}

fn write_subframe(w: &mut BitWriter, x: &[i32], bps: u32, scratch: &mut Vec<i64>) {
    let bs = x.len();
    let raw = |v: i32| v as i64 as u64;
    if x.iter().all(|&v| v == x[0]) {
        w.bits(0, 8);
        w.bits(raw(x[0]), bps);
        return;
    }
    let orders: Vec<usize> = if bs > 8 {
        vec![best_fixed_order(x)]
    } else {
        (0..5).filter(|&o| o < bs).collect()
    };
    let mut best: Option<(usize, RicePlan)> = None;
    let mut best_bits = (bs as u64) * bps as u64;
    for order in orders {
        fixed_residual(x, order, scratch);
        let plan = plan_rice(scratch, bs, order);
        let bits = order as u64 * bps as u64 + 6 + plan.bits;
        if bits < best_bits {
            best_bits = bits;
            best = Some((order, plan));
        }
    }
    let Some((order, plan)) = best else {
        w.bits(0b0000_0010, 8);
        for &v in x {
            w.bits(raw(v), bps);
        }
        return;
    };
    w.bits(((0b001000 | order) << 1) as u64, 8);
    for &v in &x[..order] {
        w.bits(raw(v), bps);
    }
    fixed_residual(x, order, scratch);
    write_residual(w, scratch, bs, order, &plan);
}

/// Encode integer PCM (one Vec per channel, 16 or 24-bit) as a FLAC stream.
fn encode_pcm(sample_rate: u32, bits: u32, planes: &[Vec<i32>]) -> Result<Vec<u8>, String> {
    let ch = planes.len();
    let total = planes.first().map_or(0, Vec::len);
    if ch == 0 || ch > 8 || planes.iter().any(|p| p.len() != total) {
        return Err("FLAC needs 1–8 channels of the same length".into());
    }
    let size_code = match bits {
        16 => 4,
        24 => 6,
        _ => return Err("FLAC export needs 16 or 24-bit PCM".into()),
    };
    let mut w = BitWriter {
        buf: Vec::with_capacity(total * ch * bits as usize / 16 + 64),
        acc: 0,
        n: 0,
    };
    w.bits(0x664c_6143, 32); // fLaC
    w.bits(1, 1); // STREAMINFO, the last metadata block
    w.bits(0, 7);
    w.bits(34, 24);
    w.bits(BLOCK as u64, 16);
    w.bits(BLOCK as u64, 16);
    w.bits(0, 24); // frame sizes unknown
    w.bits(0, 24);
    w.bits(sample_rate as u64, 20);
    w.bits(ch as u64 - 1, 3);
    w.bits(bits as u64 - 1, 5);
    w.bits((total as u64) >> 32, 4);
    w.bits(total as u64 & 0xffff_ffff, 32);
    for _ in 0..4 {
        w.bits(0, 32); // MD5 unknown
    }
    let mut scratch = Vec::with_capacity(BLOCK);
    for (frame, at) in (0..total).step_by(BLOCK).enumerate() {
        let bs = BLOCK.min(total - at);
        let start = w.buf.len();
        w.bits(0xfff8, 16); // sync, fixed blocksize
        w.bits(if bs == BLOCK { 12 } else { 7 }, 4);
        w.bits(rate_code(sample_rate), 4);
        w.bits(ch as u64 - 1, 4);
        w.bits(size_code, 3);
        w.bits(0, 1);
        // Frame number, UTF-8 style.
        let n = frame as u64;
        if n < 0x80 {
            w.bits(n, 8);
        } else {
            let extra = [0x800u64, 0x1_0000, 0x20_0000, 0x400_0000]
                .iter()
                .position(|&lim| n < lim)
                .map_or(5, |i| i + 1) as u32;
            w.bits(((0xff00u64 >> (extra + 1)) & 0xff) | (n >> (6 * extra)), 8);
            for e in (0..extra).rev() {
                w.bits(0x80 | ((n >> (6 * e)) & 0x3f), 8);
            }
        }
        if bs != BLOCK {
            w.bits(bs as u64 - 1, 16);
        }
        let c = crc8(&w.buf[start..]);
        w.bits(c as u64, 8);
        for p in planes {
            write_subframe(&mut w, &p[at..at + bs], bits, &mut scratch);
        }
        w.align();
        let c = crc16(&w.buf[start..]);
        w.bits(c as u64, 16);
    }
    Ok(w.buf)
}

/// Encode the bytes of a 16 or 24-bit PCM WAV file as FLAC.
pub fn wav_to_flac(wav: &[u8]) -> Result<Vec<u8>, String> {
    let pcm = parse_wav(wav)?;
    let planes: Vec<Vec<i32>> = (0..pcm.channels)
        .map(|c| {
            pcm.samples
                .iter()
                .skip(c)
                .step_by(pcm.channels)
                .copied()
                .collect()
        })
        .collect();
    encode_pcm(pcm.sample_rate, pcm.bits as u32, &planes)
}

pub fn is_flac(b: &[u8]) -> bool {
    b.starts_with(b"fLaC")
}

/// A canonical 44-byte-header PCM WAV of 16 or 24-bit samples (one Vec per channel).
fn pcm_to_wav(sample_rate: u32, bits: u16, planes: &[Vec<i32>]) -> Vec<u8> {
    let ch = planes.len() as u16;
    let frames = planes.first().map_or(0, Vec::len);
    let w = (bits / 8) as usize;
    let data_len = (frames * ch as usize * w) as u32;
    let mut v = Vec::with_capacity(44 + data_len as usize);
    v.extend(b"RIFF");
    v.extend((36 + data_len).to_le_bytes());
    v.extend(b"WAVEfmt ");
    v.extend(16u32.to_le_bytes());
    v.extend(1u16.to_le_bytes());
    v.extend(ch.to_le_bytes());
    v.extend(sample_rate.to_le_bytes());
    v.extend((sample_rate * ch as u32 * w as u32).to_le_bytes());
    v.extend((ch * w as u16).to_le_bytes());
    v.extend(bits.to_le_bytes());
    v.extend(b"data");
    v.extend(data_len.to_le_bytes());
    for i in 0..frames {
        for p in planes {
            v.extend(&p[i].to_le_bytes()[..w]);
        }
    }
    v
}

/// Samples in all channels together, as in the browser build (src/recording/flac.ts): 93 minutes of
/// mono at 48 kHz. A FLAC file of a few kilobytes can ask for far more than memory holds.
const MAX_SAMPLES: usize = 1 << 28;

/// Decode a FLAC stream (16 or 24-bit) to the WAV bytes a take is stored as. A stream that ends
/// before the length its STREAMINFO gives is an error, so a cut-off download isn't kept.
pub fn flac_to_wav(flac: &[u8]) -> Result<Vec<u8>, String> {
    // A panic in the decoder library is an error for this take, not for the app.
    std::panic::catch_unwind(|| decode_flac(flac, MAX_SAMPLES))
        .unwrap_or_else(|_| Err("the audio decoder could not read this take".into()))
}

fn decode_flac(flac: &[u8], max_samples: usize) -> Result<Vec<u8>, String> {
    if !is_flac(flac) {
        return Err("not a FLAC file".into());
    }
    let mss = MediaSourceStream::new(
        Box::new(std::io::Cursor::new(flac.to_vec())),
        Default::default(),
    );
    let mut reader = FlacReader::try_new(mss, &FormatOptions::default())
        .map_err(|e| format!("bad FLAC: {e}"))?;
    let params = reader
        .default_track()
        .ok_or("FLAC has no audio")?
        .codec_params
        .clone();
    let bits = params.bits_per_sample.ok_or("FLAC has no sample size")?;
    if bits != 16 && bits != 24 {
        return Err(format!("takes are 16 or 24-bit, not {bits}-bit"));
    }
    let channels = params.channels.ok_or("FLAC has no channels")?.count();
    if !(1..=2).contains(&channels) {
        return Err(format!("takes are mono or stereo, not {channels} channels"));
    }
    let rate = params.sample_rate.ok_or("FLAC has no sample rate")?;
    let total = params.n_frames;
    let mut dec = FlacDecoder::try_new(&params, &DecoderOptions::default())
        .map_err(|e| format!("bad FLAC: {e}"))?;
    // Room grows as frames are read: the length STREAMINFO gives can be anything in a damaged file.
    let cap = total.unwrap_or(0).min(1 << 20) as usize;
    let mut planes: Vec<Vec<i32>> = (0..channels).map(|_| Vec::with_capacity(cap)).collect();
    let shift = 32 - bits;
    loop {
        let packet = match reader.next_packet() {
            Ok(p) => p,
            Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(format!("bad FLAC: {e}")),
        };
        match dec.decode(&packet).map_err(|e| format!("bad FLAC: {e}"))? {
            // symphonia scales samples up to the full i32 range.
            AudioBufferRef::S32(buf) => {
                if (planes[0].len() + buf.frames()) * channels > max_samples {
                    return Err("this take is longer than a take can be".into());
                }
                for (c, plane) in planes.iter_mut().enumerate() {
                    plane.extend(buf.chan(c).iter().map(|s| s >> shift));
                }
            }
            _ => return Err("unexpected FLAC sample format".into()),
        }
    }
    let got = planes.first().map_or(0, Vec::len) as u64;
    if let Some(n) = total {
        if got < n {
            return Err("the FLAC file is cut short".into());
        }
        for p in &mut planes {
            p.truncate(n as usize);
        }
    }
    Ok(pcm_to_wav(rate, bits as u16, &planes))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(bits: u16, ch: u16, samples: &[i32]) -> Vec<u8> {
        let w = (bits / 8) as usize;
        let data_len = samples.len() * w;
        let mut v = Vec::new();
        v.extend(b"RIFF");
        v.extend((36 + data_len as u32).to_le_bytes());
        v.extend(b"WAVEfmt ");
        v.extend(16u32.to_le_bytes());
        v.extend(1u16.to_le_bytes());
        v.extend(ch.to_le_bytes());
        v.extend(48000u32.to_le_bytes());
        v.extend((48000 * ch as u32 * w as u32).to_le_bytes());
        v.extend((ch * w as u16).to_le_bytes());
        v.extend(bits.to_le_bytes());
        v.extend(b"data");
        v.extend((data_len as u32).to_le_bytes());
        for s in samples {
            v.extend(&s.to_le_bytes()[..w]);
        }
        v
    }

    #[test]
    fn parses_24_bit_with_sign() {
        let p = parse_wav(&wav(24, 2, &[0, -1, 8388607, -8388608])).unwrap();
        assert_eq!((p.channels, p.bits, p.sample_rate), (2, 24, 48000));
        assert_eq!(p.samples, vec![0, -1, 8388607, -8388608]);
    }

    #[test]
    fn rejects_other_input() {
        assert!(parse_wav(b"nope").is_err());
        let mut f = wav(24, 1, &[0, 0]);
        f[20] = 3; // float
        assert!(parse_wav(&f).is_err());
    }

    #[test]
    fn flac_stream_is_valid_and_smaller_for_tonal_audio() {
        let n = 48000usize;
        let s: Vec<i32> = (0..n)
            .map(|i| ((i as f32 * 0.05).sin() * 4_000_000.0) as i32)
            .collect();
        let w = wav(24, 1, &s);
        let f = wav_to_flac(&w).unwrap();
        assert_eq!(&f[0..4], b"fLaC");
        assert!(f.len() < w.len());
        // STREAMINFO: 4 byte header at 4, then 34 bytes. Total samples are 36 bits at 14.
        let total = (((f[21] & 0x0f) as u64) << 32)
            | ((f[22] as u64) << 24)
            | ((f[23] as u64) << 16)
            | ((f[24] as u64) << 8)
            | f[25] as u64;
        assert_eq!(total, n as u64);
    }

    #[test]
    fn round_trip_is_lossless() {
        let n = 20000usize;
        let s: Vec<i32> = (0..n * 2)
            .map(|i| {
                (((i / 2) as f32 * 0.03).sin() * 5_000_000.0) as i32
                    + if i % 2 == 0 { 123 } else { -77 }
            })
            .collect();
        let mut w = Vec::new();
        w.extend(b"RIFF");
        w.extend((36 + s.len() as u32 * 3).to_le_bytes());
        w.extend(b"WAVEfmt ");
        w.extend(16u32.to_le_bytes());
        w.extend(1u16.to_le_bytes());
        w.extend(2u16.to_le_bytes());
        w.extend(48000u32.to_le_bytes());
        w.extend((48000u32 * 6).to_le_bytes());
        w.extend(6u16.to_le_bytes());
        w.extend(24u16.to_le_bytes());
        w.extend(b"data");
        w.extend((s.len() as u32 * 3).to_le_bytes());
        for x in &s {
            w.extend(&x.to_le_bytes()[..3]);
        }
        let f = wav_to_flac(&w).unwrap();
        let mut r = claxon::FlacReader::new(&f[..]).unwrap();
        let si = r.streaminfo();
        assert_eq!(
            (si.channels, si.bits_per_sample, si.sample_rate),
            (2, 24, 48000)
        );
        let got: Vec<i32> = r.samples().map(|x| x.unwrap()).collect();
        assert_eq!(got, s);
    }

    /// The test signal shared with apps/desktop/test/flac.test.ts: a triangle wave plus LCG
    /// noise, integer-only so both languages make the same samples.
    fn shared_signal(n: usize, channel: u32) -> Vec<i32> {
        let mut x: u32 = 1 + channel;
        (0..n)
            .map(|i| {
                x = x.wrapping_mul(1103515245).wrapping_add(12345);
                let t = (i % 109) as i32;
                let tri = if t < 55 { t } else { 109 - t } * 80_000;
                tri - 2_000_000 + ((x >> 8) % 2001) as i32 - 1000 + channel as i32 * 7
            })
            .collect()
    }

    fn fixture(name: &str) -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../test/fixtures/flac")
            .join(name)
    }

    #[test]
    fn take_round_trip_gives_the_same_wav() {
        let planes = vec![shared_signal(48_000 + 123, 0)];
        let w = pcm_to_wav(48_000, 24, &planes);
        let f = wav_to_flac(&w).unwrap();
        assert!(is_flac(&f) && f.len() < w.len());
        assert_eq!(flac_to_wav(&f).unwrap(), w);
    }

    #[test]
    fn stereo_and_16_bit_round_trip() {
        let planes: Vec<Vec<i32>> = (0..2)
            .map(|c| shared_signal(9000, c).iter().map(|s| s >> 8).collect())
            .collect();
        let w = pcm_to_wav(44_100, 16, &planes);
        assert_eq!(flac_to_wav(&wav_to_flac(&w).unwrap()).unwrap(), w);
    }

    #[test]
    fn cut_short_or_foreign_flac_is_refused() {
        let w = pcm_to_wav(48_000, 24, &[shared_signal(20_000, 0)]);
        let f = wav_to_flac(&w).unwrap();
        assert!(flac_to_wav(&f[..f.len() / 2]).is_err());
        assert!(flac_to_wav(&w).is_err());
    }

    /// The browser build's encoder (src/recording/flac.ts) wrote this file; it must play here.
    #[test]
    fn decodes_the_browser_encoder_output() {
        let f = std::fs::read(fixture("take-ts.flac")).unwrap();
        let want = pcm_to_wav(48_000, 24, &[shared_signal(12_000, 0)]);
        assert_eq!(flac_to_wav(&f).unwrap(), want);
    }

    /// The same samples give the same bytes as the browser build's encoder.
    #[test]
    fn encodes_like_the_browser_build() {
        let f = std::fs::read(fixture("take-ts.flac")).unwrap();
        assert_eq!(
            encode_pcm(48_000, 24, &[shared_signal(12_000, 0)]).unwrap(),
            f
        );
    }

    /// LPC and stereo-decorrelated streams from another encoder (flacenc) still decode.
    #[test]
    fn decodes_other_encoders_streams() {
        let f = std::fs::read(fixture("stereo-flacenc.flac")).unwrap();
        let want = pcm_to_wav(
            48_000,
            24,
            &[shared_signal(5_000, 0), shared_signal(5_000, 1)],
        );
        assert_eq!(flac_to_wav(&f).unwrap(), want);
    }

    /// Loud, noise-like 24-bit audio needs Rice parameters over 14 and must stay smaller than the WAV.
    #[test]
    fn loud_noise_stays_small() {
        let mut x: u32 = 7;
        let noise: Vec<i32> = (0..48_000)
            .map(|_| {
                x = x.wrapping_mul(1103515245).wrapping_add(12345);
                (x as i32) >> 8
            })
            .collect();
        let w = pcm_to_wav(48_000, 24, &[noise]);
        let f = wav_to_flac(&w).unwrap();
        assert!(
            f.len() < w.len() + w.len() / 50,
            "{} vs {}",
            f.len(),
            w.len()
        );
        assert_eq!(flac_to_wav(&f).unwrap(), w);
    }

    /// Mono 24-bit FLAC of `frames` blocks of 65,535 silent samples: about 15 bytes a block.
    fn silence(frames: u32) -> Vec<u8> {
        const BS: u16 = u16::MAX;
        let mut f = b"fLaC".to_vec();
        f.extend([0x80, 0, 0, 34]); // STREAMINFO, the only block
        f.extend(BS.to_be_bytes());
        f.extend(BS.to_be_bytes());
        f.extend([0; 6]); // frame sizes unknown
                          // 48 kHz, 1 channel, 24 bits, length unknown.
        f.extend(((48_000u64 << 44) | (23 << 36)).to_be_bytes());
        f.extend([0; 16]); // no MD5
        for n in 0..frames {
            let start = f.len();
            f.extend([0xff, 0xf8, 0x70, 0x0c]);
            let mut utf8 = [0; 4];
            f.extend(char::from_u32(n).unwrap().encode_utf8(&mut utf8).as_bytes());
            f.extend((BS - 1).to_be_bytes());
            f.push(crc8(&f[start..]));
            f.extend([0; 4]); // a constant subframe of zero
            f.extend(crc16(&f[start..]).to_be_bytes());
        }
        f
    }

    #[test]
    fn a_small_file_that_unpacks_past_the_limit_is_refused() {
        let f = silence(10);
        assert!(f.len() < 200);
        let e = decode_flac(&f, 9 * 65_535).unwrap_err();
        assert!(e.contains("longer than a take can be"), "{e}");
        assert_eq!(
            decode_flac(&f, 10 * 65_535).unwrap().len(),
            44 + 10 * 65_535 * 3
        );
    }

    /// The server takes a WAV of 90 MB at most (31 minutes), well inside the limit.
    #[test]
    fn the_longest_shared_take_opens() {
        let blocks = 90_000_000 / 3 / 65_535 + 1;
        let wav = flac_to_wav(&silence(blocks)).unwrap();
        assert!(wav.len() >= 90_000_000);
    }
}
