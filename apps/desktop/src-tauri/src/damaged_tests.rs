//! Damaged audio through the desktop's own decoders (docs/11-testing.md#damaged-input). Seeded, so
//! a failing case can be run again. A panic here is a decoder bug: the app turns it into an error
//! for the file, but with no useful reason given.

use crate::backing::{mp4_priming, Stream};
use crate::flac::{flac_to_wav, wav_to_flac};
use std::fs;
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

const LIMIT: Duration = Duration::from_secs(20);

/// xorshift64*: the same seed gives the same damage.
struct Rng(u64);

impl Rng {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33) as usize % n.max(1)
    }
}

/// Cut, flip, repeat, remove and overwrite bytes. Headers get extra attention: that is where the
/// lengths and counts are.
fn damage(rng: &mut Rng, seed: &[u8]) -> Vec<u8> {
    let mut b = seed.to_vec();
    for _ in 0..1 + rng.below(4) {
        if b.is_empty() {
            break;
        }
        let span = if rng.below(2) == 0 {
            b.len().min(200)
        } else {
            b.len()
        };
        let at = rng.below(span);
        let len = (1 + rng.below(16)).min(b.len() - at);
        match rng.below(6) {
            0 => b.truncate(at),
            1 => drop(b.drain(at..at + len)),
            2 => b[at] ^= 1 << rng.below(8),
            3 => {
                let piece = b[at..at + len].to_vec();
                b.splice(at..at, piece);
            }
            4 => {
                let edge = [0u8, 1, 0x7f, 0x80, 0xff][rng.below(5)];
                b[at..at + len.min(8)].fill(edge);
            }
            _ => {
                for x in &mut b[at..at + len] {
                    *x = rng.below(256) as u8;
                }
            }
        }
    }
    b
}

fn cases(normal: usize) -> usize {
    let scale = std::env::var("DAMAGE_SCALE")
        .ok()
        .and_then(|s| s.parse().ok());
    normal * scale.unwrap_or(1)
}

/// Run one case on its own thread: it must return, and in time.
fn within_limit(what: String, run: impl FnOnce() + Send + 'static) {
    let (done, finished) = mpsc::channel();
    let thread = std::thread::spawn(move || {
        run();
        let _ = done.send(());
    });
    match finished.recv_timeout(LIMIT) {
        Ok(()) => {}
        Err(mpsc::RecvTimeoutError::Timeout) => panic!("{what}: hang"),
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            let why = thread.join().expect_err("a thread that sent nothing");
            let text = why.downcast_ref::<String>().map(String::as_str);
            let text = text.or_else(|| why.downcast_ref::<&str>().copied());
            panic!("{what}: {}", text.unwrap_or("panic"));
        }
    }
}

fn fixture(path: &str) -> Vec<u8> {
    fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join(path)).unwrap()
}

#[test]
fn damaged_backing_audio_is_read_or_refused() {
    let dir = std::env::temp_dir().join(format!("fretline-damaged-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    for (n, ext) in ["wav", "flac", "mp3", "ogg", "m4a"].into_iter().enumerate() {
        let seed = fixture(&format!("tests/fixtures/backing/tone.{ext}"));
        let mut rng = Rng(0x9E37_79B9 + n as u64);
        for i in 0..cases(40) {
            let path = dir.join(format!("case.{ext}"));
            fs::write(&path, damage(&mut rng, &seed)).unwrap();
            within_limit(format!("{ext} case {i}"), move || {
                mp4_priming(&path, 44_100);
                let Ok(mut stream) = Stream::open(&path) else {
                    return;
                };
                // Far more than the one second the file holds: a damaged length must not go on.
                let mut frames = 0;
                while let Ok(planes) = stream.next(1 << 16) {
                    let n = planes.first().map_or(0, Vec::len);
                    frames += n;
                    if n == 0 || frames > 1 << 24 {
                        break;
                    }
                }
            });
        }
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn damaged_take_audio_is_converted_or_refused() {
    let flac = fixture("../test/fixtures/flac/take-flacenc.flac");
    let wav = flac_to_wav(&flac).unwrap();
    for (n, (seed, to_wav)) in [(flac, true), (wav, false)].into_iter().enumerate() {
        let mut rng = Rng(0x1234_5678 + n as u64);
        for i in 0..cases(150) {
            let bytes = damage(&mut rng, &seed);
            within_limit(format!("take {n} case {i}"), move || {
                let _ = if to_wav {
                    flac_to_wav(&bytes)
                } else {
                    wav_to_flac(&bytes)
                };
            });
        }
    }
}

/// The decoder library panics on a time base of 0, which the release build turns into a crash.
#[test]
fn a_sample_rate_or_timescale_of_zero_is_refused() {
    let dir = std::env::temp_dir().join(format!("fretline-zero-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let audio = |ext: &str| fixture(&format!("tests/fixtures/backing/tone.{ext}"));
    let find = |b: &[u8], tag: &[u8]| b.windows(tag.len()).position(|w| w == tag).unwrap();
    let mut wav = audio("wav");
    let at = find(&wav, b"fmt ") + 12;
    wav[at..at + 4].fill(0);
    // The reader is chosen by content, so junk or another extension must not hide the header.
    let late = [&[0u8; 7][..], &wav].concat();
    let mut flac = audio("flac");
    // STREAMINFO's 20 bits of sample rate, after "fLaC", a block header and 10 bytes.
    flac[18] = 0;
    flac[19] = 0;
    flac[20] &= 0x0f;
    let mut m4a = audio("m4a");
    let at = find(&m4a, b"mdhd") + 16;
    m4a[at..at + 4].fill(0);
    for (name, bytes) in [
        ("a.wav", wav),
        ("b.mp3", late),
        ("c.flac", flac),
        ("d.m4a", m4a),
    ] {
        let path = dir.join(name);
        fs::write(&path, bytes).unwrap();
        within_limit(name.into(), move || {
            assert!(Stream::open(&path).is_err(), "{path:?} opened");
        });
    }
    let _ = fs::remove_dir_all(&dir);
}
