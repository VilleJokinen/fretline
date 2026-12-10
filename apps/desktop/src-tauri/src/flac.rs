//! FLAC export (docs/17). The webview renders one stem at a time as a 24-bit PCM WAV, as it
//! does for WAV exports; this turns those bytes into a lossless `.flac` file. Memory stays
//! one stem at a time. `flacenc` writes no Vorbis comments, so there are no tags.

use flacenc::component::BitRepr;
use flacenc::error::Verify;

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

/// Encode the bytes of a PCM WAV file as FLAC.
pub fn wav_to_flac(wav: &[u8]) -> Result<Vec<u8>, String> {
    let pcm = parse_wav(wav)?;
    let config = flacenc::config::Encoder::default()
        .into_verified()
        .map_err(|e| format!("flac config: {e:?}"))?;
    let source = flacenc::source::MemSource::from_samples(
        &pcm.samples,
        pcm.channels,
        pcm.bits,
        pcm.sample_rate as usize,
    );
    let stream = flacenc::encode_with_fixed_block_size(&config, source, config.block_size)
        .map_err(|e| format!("flac encode: {e:?}"))?;
    let mut sink = flacenc::bitsink::ByteSink::new();
    stream
        .write(&mut sink)
        .map_err(|e| format!("flac write: {e:?}"))?;
    Ok(sink.as_slice().to_vec())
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
        // Round-trip through flacenc's own decoder isn't available stably; check STREAMINFO.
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
}
