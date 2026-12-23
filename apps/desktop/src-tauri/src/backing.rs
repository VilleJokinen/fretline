//! Backing tracks (docs/26): audio files the user imports into a song, stored in
//! `library/<id>/backing/` (or `shared/<id>/backing/`) with `clips.json` and a peaks
//! cache per file. Files are decoded here with symphonia, so every OS reads the same
//! formats the same way, and the webview pulls decoded audio in chunks.

use crate::fsutil::atomic_write;
use crate::paths::{song_dir, PRODUCT_NAME};
use serde::Serialize;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{self, Decoder, DecoderOptions};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::{FormatOptions, FormatReader};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

pub const INDEX: &str = "clips.json";
pub const MAX_BYTES: u64 = 200 * 1024 * 1024;
pub const MAX_MS: u64 = 15 * 60 * 1000;
/// Source frames per waveform peak (min/max pair).
pub const PEAK_FRAMES: u32 = 256;
/// Extensions a stored clip file may have.
const EXTS: [&str; 8] = ["mp3", "wav", "flac", "ogg", "oga", "m4a", "mp4", "aac"];
/// This many decode errors in a row means the file is damaged from there on.
const MAX_BAD_PACKETS: u32 = 8;

/// Why an import failed. Sent to the UI as JSON in the command's error string.
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "code", rename_all = "kebab-case")]
pub enum ImportError {
    Unsupported {
        detail: String,
    },
    TooLarge {
        bytes: u64,
    },
    TooLong {
        ms: u64,
    },
    /// Readable up to `at_ms`; `import_finish` with `keep_partial` keeps that much.
    #[serde(rename_all = "camelCase")]
    Damaged {
        at_ms: u64,
        detail: String,
    },
    Failed {
        detail: String,
    },
}

impl ImportError {
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "import failed".into())
    }
}

fn failed(e: impl ToString) -> ImportError {
    ImportError::Failed {
        detail: e.to_string(),
    }
}

/// `clips.json`, `<id>.<audio ext>` or `<id>.peaks` with a plain file-name id.
pub fn is_valid_file(name: &str) -> bool {
    if name == INDEX {
        return true;
    }
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    (ext == "peaks" || EXTS.contains(&ext))
        && !stem.is_empty()
        && stem.len() <= 64
        && stem
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// `library/<id>/backing/`, or `shared/<id>/backing/` for a shared song.
pub fn backing_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    let dir = song_dir(root, id).ok_or("bad song id")?;
    if id.starts_with("shared-") {
        return Ok(root.join("shared").join(id).join("backing"));
    }
    if !dir.is_dir() {
        return Err("the song is not in the library".into());
    }
    Ok(dir.join("backing"))
}

pub fn file_path(root: &Path, id: &str, file: &str) -> Result<PathBuf, String> {
    if !is_valid_file(file) {
        return Err(format!("bad backing file name {file}"));
    }
    Ok(backing_dir(root, id)?.join(file))
}

pub fn read(root: &Path, id: &str, file: &str) -> Result<Option<Vec<u8>>, String> {
    match fs::read(file_path(root, id, file)?) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Only `clips.json` is written from the UI; audio and peaks come from imports.
pub fn write_index(root: &Path, id: &str, bytes: &[u8]) -> Result<(), String> {
    serde_json::from_slice::<serde_json::Value>(bytes).map_err(|e| e.to_string())?;
    let path = file_path(root, id, INDEX)?;
    atomic_write(&path, bytes).map_err(|e| e.to_string())
}

pub fn delete(root: &Path, id: &str, file: &str) -> Result<(), String> {
    match fs::remove_file(file_path(root, id, file)?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// File name → size of every file in a song's backing folder.
pub fn sizes(root: &Path, id: &str) -> Result<HashMap<String, u64>, String> {
    let mut out = HashMap::new();
    let Ok(rd) = fs::read_dir(backing_dir(root, id)?) else {
        return Ok(out);
    };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if is_valid_file(&name) {
            if let Ok(m) = e.metadata() {
                if m.is_file() {
                    out.insert(name, m.len());
                }
            }
        }
    }
    Ok(out)
}

// ── Decoding ──────────────────────────────────────────────────────────────

/// A decoder over one file: planar f32, at most 2 channels, encoder priming removed.
pub struct Stream {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track: u32,
    pub sample_rate: u32,
    pub channels: usize,
    pub codec: &'static str,
    /// Frames the container says the file has (an estimate for some MP3s).
    pub header_frames: Option<u64>,
    skip: u64,
    buf: Option<SampleBuffer<f32>>,
    /// Decoded frames not handed out yet, per channel.
    pending: [Vec<f32>; 2],
    pub decoded: u64,
    bad_run: u32,
    pub ended: bool,
}

fn codec_name(c: codecs::CodecType) -> Option<&'static str> {
    use codecs::*;
    Some(match c {
        CODEC_TYPE_MP3 => "mp3",
        CODEC_TYPE_FLAC => "flac",
        CODEC_TYPE_VORBIS => "vorbis",
        CODEC_TYPE_AAC => "aac",
        CODEC_TYPE_PCM_S8 | CODEC_TYPE_PCM_U8 | CODEC_TYPE_PCM_S16LE | CODEC_TYPE_PCM_S24LE
        | CODEC_TYPE_PCM_S32LE | CODEC_TYPE_PCM_F32LE | CODEC_TYPE_PCM_F64LE
        | CODEC_TYPE_PCM_ALAW | CODEC_TYPE_PCM_MULAW => "pcm",
        _ => return None,
    })
}

/// The `elst` media time of the first track in an MP4 file, in that track's samples
/// (`mdhd` timescale): the encoder priming the player should skip. symphonia 0.5
/// parses the edit list but doesn't apply it (docs/26#b0-spike-results).
pub fn mp4_priming(path: &Path, sample_rate: u32) -> Option<u64> {
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let moov = find_box(&mut f, 0, len, b"moov")?;
    let mut pos = moov.0;
    while pos < moov.1 {
        let (start, end, kind) = read_box_header(&mut f, pos, moov.1)?;
        if &kind == b"trak" {
            let edts = find_box(&mut f, start, end, b"edts");
            let mdia = find_box(&mut f, start, end, b"mdia");
            let hdlr = mdia.and_then(|m| find_box(&mut f, m.0, m.1, b"hdlr"));
            let is_audio =
                hdlr.and_then(|h| read_at(&mut f, h.0 + 8, 4)).as_deref() == Some(b"soun");
            if !is_audio {
                pos = end;
                continue;
            }
            let timescale = mdia
                .and_then(|m| find_box(&mut f, m.0, m.1, b"mdhd"))
                .and_then(|h| {
                    let v = read_at(&mut f, h.0, 1)?[0];
                    let off = if v == 1 { 20 } else { 12 };
                    Some(u32::from_be_bytes(
                        read_at(&mut f, h.0 + off, 4)?.try_into().ok()?,
                    ))
                })
                .filter(|t| *t > 0)?;
            let (es, _) = edts.and_then(|e| find_box(&mut f, e.0, e.1, b"elst"))?;
            let v = read_at(&mut f, es, 1)?[0];
            let count = u32::from_be_bytes(read_at(&mut f, es + 4, 4)?.try_into().ok()?);
            if count == 0 {
                return None;
            }
            // Skip empty edits (media time −1) and take the first real one.
            let entry = if v == 1 { 20 } else { 12 };
            for i in 0..count.min(8) as u64 {
                let at = es + 8 + i * entry;
                let media_time: i64 = if v == 1 {
                    i64::from_be_bytes(read_at(&mut f, at + 8, 8)?.try_into().ok()?)
                } else {
                    i32::from_be_bytes(read_at(&mut f, at + 4, 4)?.try_into().ok()?) as i64
                };
                if media_time >= 0 {
                    return Some(media_time as u64 * sample_rate as u64 / timescale as u64);
                }
            }
            return None;
        }
        pos = end;
    }
    None
}

fn read_at(f: &mut File, at: u64, n: usize) -> Option<Vec<u8>> {
    f.seek(SeekFrom::Start(at)).ok()?;
    let mut b = vec![0; n];
    f.read_exact(&mut b).ok()?;
    Some(b)
}

/// (content start, end, type) of the box at `pos`.
fn read_box_header(f: &mut File, pos: u64, limit: u64) -> Option<(u64, u64, [u8; 4])> {
    let h = read_at(f, pos, 8)?;
    let mut size = u32::from_be_bytes(h[0..4].try_into().ok()?) as u64;
    let kind: [u8; 4] = h[4..8].try_into().ok()?;
    let mut start = pos + 8;
    if size == 1 {
        size = u64::from_be_bytes(read_at(f, pos + 8, 8)?.try_into().ok()?);
        start += 8;
    } else if size == 0 {
        size = limit - pos;
    }
    let end = pos.checked_add(size)?;
    (size >= 8 && end <= limit).then_some((start, end, kind))
}

fn find_box(f: &mut File, from: u64, to: u64, want: &[u8; 4]) -> Option<(u64, u64)> {
    let mut pos = from;
    while pos + 8 <= to {
        let (start, end, kind) = read_box_header(f, pos, to)?;
        if &kind == want {
            return Some((start, end));
        }
        pos = end;
    }
    None
}

/// A panic in the decoder library becomes an error for this file. The crash log still records it.
fn guarded<T>(f: impl FnOnce() -> Result<T, ImportError>) -> Result<T, ImportError> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(f))
        .unwrap_or_else(|_| Err(failed("the audio decoder could not read this file")))
}

/// Whether a header gives a sample rate (WAV, FLAC) or a timescale (MP4) of zero. The decoder
/// library panics on one, so it is refused before that, with a message that says why.
fn has_zero_rate(path: &Path) -> std::io::Result<bool> {
    // The decoder is chosen by looking for these in the first megabyte, whatever the file is called.
    const HEAD: u64 = 1 << 20;
    let mut head = Vec::new();
    File::open(path)?.take(HEAD).read_to_end(&mut head)?;
    let find = |tag: &[u8]| head.windows(tag.len()).position(|w| w == tag);
    let zero = |at: usize| head.get(at..at + 4) == Some(&[0; 4]);
    let wav = find(b"WAVE").is_some() && find(b"fmt ").is_some_and(|at| zero(at + 12));
    // STREAMINFO follows "fLaC" and a block header; the rate is 20 bits, 10 bytes into it.
    let flac = find(b"fLaC").is_some_and(|at| {
        head.get(at + 18..at + 21)
            .is_some_and(|r| r[0] == 0 && r[1] == 0 && r[2] >> 4 == 0)
    });
    if wav || flac {
        return Ok(true);
    }
    if find(b"ftyp").is_none() {
        return Ok(false);
    }
    // An MP4's index can be at the end of the file: read it through a piece at a time.
    let mut file = File::open(path)?;
    let mut buf = Vec::new();
    loop {
        let more = (&mut file).take(HEAD).read_to_end(&mut buf)?;
        let zero_timescale = buf.windows(28).any(|w| {
            // "mdhd", version, flags, two times (32 or 64 bits), then the timescale.
            let at = if w[4] == 1 { 24 } else { 16 };
            &w[..4] == b"mdhd" && w[4] <= 1 && w[5..8] == [0; 3] && w[at..at + 4] == [0; 4]
        });
        if zero_timescale || more == 0 {
            return Ok(zero_timescale);
        }
        // Keep the end, in case a box header lies across two pieces.
        buf.drain(..buf.len().saturating_sub(27));
    }
}

impl Stream {
    pub fn open(path: &Path) -> Result<Stream, ImportError> {
        guarded(|| Self::open_file(path))
    }

    fn open_file(path: &Path) -> Result<Stream, ImportError> {
        if has_zero_rate(path).map_err(failed)? {
            return Err(ImportError::Unsupported {
                detail: "the file has no usable sample rate".into(),
            });
        }
        let file = File::open(path).map_err(failed)?;
        let mss = MediaSourceStream::new(Box::new(file), Default::default());
        let mut hint = Hint::new();
        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            hint.with_extension(ext);
        }
        let opts = FormatOptions {
            enable_gapless: true,
            ..Default::default()
        };
        let unsupported = |detail: &str| ImportError::Unsupported {
            detail: detail.into(),
        };
        let probed = symphonia::default::get_probe()
            .format(&hint, mss, &opts, &MetadataOptions::default())
            .map_err(|_| unsupported(&format!("not an audio file {PRODUCT_NAME} can read")))?;
        let format = probed.format;
        let track = format
            .tracks()
            .iter()
            .find(|t| t.codec_params.codec != codecs::CODEC_TYPE_NULL)
            .ok_or_else(|| unsupported("the file has no audio"))?;
        let params = track.codec_params.clone();
        let codec = codec_name(params.codec)
            .ok_or_else(|| unsupported("the file's audio codec isn't supported"))?;
        let sample_rate = params
            .sample_rate
            .filter(|r| (3000..=768_000).contains(r))
            .ok_or_else(|| unsupported("the file has no usable sample rate"))?;
        let decoder = symphonia::default::get_codecs()
            .make(&params, &DecoderOptions::default())
            .map_err(|_| unsupported("the file's audio codec isn't supported"))?;
        let skip = if codec == "aac" {
            mp4_priming(path, sample_rate)
                .unwrap_or(0)
                .min(sample_rate as u64)
        } else {
            0
        };
        Ok(Stream {
            track: track.id,
            channels: params.channels.map(|c| c.count().clamp(1, 2)).unwrap_or(2),
            header_frames: params.n_frames.map(|n| n.saturating_sub(skip)),
            format,
            decoder,
            sample_rate,
            codec,
            skip,
            buf: None,
            pending: [Vec::new(), Vec::new()],
            decoded: 0,
            bad_run: 0,
            ended: false,
        })
    }

    /// Decode one more packet into `pending`. False at the end of the stream.
    fn pump(&mut self) -> Result<bool, ImportError> {
        loop {
            let packet = match self.format.next_packet() {
                Ok(p) => p,
                Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                    return Ok(false)
                }
                Err(SymError::ResetRequired) => return Ok(false),
                Err(e) => {
                    return Err(ImportError::Damaged {
                        at_ms: self.ms(),
                        detail: e.to_string(),
                    })
                }
            };
            if packet.track_id() != self.track {
                continue;
            }
            let decoded = match self.decoder.decode(&packet) {
                Ok(d) => d,
                Err(SymError::DecodeError(e)) => {
                    self.bad_run += 1;
                    if self.bad_run >= MAX_BAD_PACKETS {
                        return Err(ImportError::Damaged {
                            at_ms: self.ms(),
                            detail: e.to_string(),
                        });
                    }
                    continue;
                }
                Err(e) => {
                    return Err(ImportError::Damaged {
                        at_ms: self.ms(),
                        detail: e.to_string(),
                    })
                }
            };
            self.bad_run = 0;
            let spec = *decoded.spec();
            let src_ch = spec.channels.count().max(1);
            // The first packet tells the real channel count when the header didn't.
            if self.decoded == 0 && self.pending[0].is_empty() {
                self.channels = src_ch.min(2);
            }
            if self
                .buf
                .as_ref()
                .is_none_or(|b| b.capacity() < decoded.capacity() * src_ch)
            {
                self.buf = Some(SampleBuffer::new(decoded.capacity() as u64, spec));
            }
            let buf = self.buf.as_mut().expect("buffer");
            buf.copy_interleaved_ref(decoded);
            let s = buf.samples();
            let mut frames = s.len() / src_ch;
            let mut first = 0;
            if self.skip > 0 {
                let n = (self.skip as usize).min(frames);
                self.skip -= n as u64;
                first = n;
                frames -= n;
            }
            for i in first..first + frames {
                let l = s[i * src_ch];
                self.pending[0].push(l);
                if self.channels == 2 {
                    self.pending[1].push(if src_ch > 1 { s[i * src_ch + 1] } else { l });
                }
            }
            return Ok(true);
        }
    }

    fn ms(&self) -> u64 {
        (self.decoded + self.pending[0].len() as u64) * 1000 / self.sample_rate as u64
    }

    /// Up to `max` frames, planar (all of channel 0, then channel 1). Empty at the end.
    pub fn next(&mut self, max: usize) -> Result<Vec<Vec<f32>>, ImportError> {
        guarded(|| self.next_chunk(max))
    }

    fn next_chunk(&mut self, max: usize) -> Result<Vec<Vec<f32>>, ImportError> {
        while !self.ended && self.pending[0].len() < max {
            if !self.pump()? {
                self.ended = true;
            }
        }
        let n = self.pending[0].len().min(max);
        let out: Vec<Vec<f32>> = (0..self.channels)
            .map(|c| self.pending[c].drain(..n).collect())
            .collect();
        self.decoded += n as u64;
        Ok(out)
    }
}

// ── Import ────────────────────────────────────────────────────────────────

/// What an import added: the stored file and what the UI needs for `clips.json`.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImportedFile {
    pub id: String,
    pub file: String,
    pub peaks: String,
    pub codec: &'static str,
    pub sample_rate: u32,
    pub channels: usize,
    pub frames: u64,
    pub duration_ms: f64,
    pub bytes: u64,
    /// Only the readable start of a damaged file was kept.
    pub partial: bool,
}

/// A file being imported: copied into the song's backing folder under a temp name.
struct Staged {
    path: PathBuf,
    ext: String,
    file: File,
    bytes: u64,
}

#[derive(Default)]
pub struct Backing {
    staged: Mutex<HashMap<String, Staged>>,
    streams: Mutex<HashMap<u32, Stream>>,
    next_stream: Mutex<u32>,
}

fn ext_of(name: &str) -> Result<String, ImportError> {
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    if EXTS.contains(&ext.as_str()) {
        Ok(ext)
    } else {
        Err(ImportError::Unsupported {
            detail: if ext.is_empty() {
                "the file has no extension".into()
            } else {
                format!("{} isn't supported", ext.to_ascii_uppercase())
            },
        })
    }
}

impl Backing {
    /// Start an import of a file named `name` (only its extension is used).
    pub fn begin(&self, root: &Path, song: &str, name: &str) -> Result<String, ImportError> {
        let ext = ext_of(name)?;
        let dir = backing_dir(root, song).map_err(failed)?;
        fs::create_dir_all(&dir).map_err(failed)?;
        let token = ulid::Ulid::generate().to_string();
        // The temp marker lets the start-up sweep delete what a crash left behind.
        let path = dir.join(format!("import{}{token}.{ext}", crate::fsutil::TMP_MARKER));
        let file = File::create(&path).map_err(failed)?;
        self.staged.lock().unwrap().insert(
            token.clone(),
            Staged {
                path,
                ext,
                file,
                bytes: 0,
            },
        );
        Ok(token)
    }

    /// Append bytes to a staged import. Over the size limit cancels it.
    pub fn chunk(&self, token: &str, bytes: &[u8]) -> Result<(), ImportError> {
        let mut map = self.staged.lock().unwrap();
        let s = map.get_mut(token).ok_or_else(|| failed("no such import"))?;
        s.bytes += bytes.len() as u64;
        if s.bytes > MAX_BYTES {
            let total = s.bytes;
            if let Some(s) = map.remove(token) {
                drop(s.file);
                let _ = fs::remove_file(&s.path);
            }
            return Err(ImportError::TooLarge { bytes: total });
        }
        s.file.write_all(bytes).map_err(failed)
    }

    /// Import a file from disk: copied in chunks, never through the webview.
    pub fn stage_path(&self, root: &Path, song: &str, src: &Path) -> Result<String, ImportError> {
        let name = src.file_name().and_then(|n| n.to_str()).unwrap_or("");
        ext_of(name)?;
        let len = fs::metadata(src).map_err(failed)?.len();
        if len > MAX_BYTES {
            return Err(ImportError::TooLarge { bytes: len });
        }
        let token = self.begin(root, song, name)?;
        let mut from = File::open(src).map_err(failed)?;
        let mut buf = vec![0u8; 1 << 20];
        loop {
            let n = from.read(&mut buf).map_err(failed)?;
            if n == 0 {
                break;
            }
            if let Err(e) = self.chunk(&token, &buf[..n]) {
                self.cancel(&token);
                return Err(e);
            }
        }
        Ok(token)
    }

    pub fn cancel(&self, token: &str) {
        if let Some(s) = self.staged.lock().unwrap().remove(token) {
            drop(s.file);
            let _ = fs::remove_file(&s.path);
        }
    }

    /// Decode the staged file to check it and draw its peaks, then keep it as a clip
    /// file. A damaged file stays staged (so the UI can offer to keep its start) unless
    /// `keep_partial` is set.
    pub fn finish(&self, token: &str, keep_partial: bool) -> Result<ImportedFile, ImportError> {
        let (path, ext, bytes) = {
            let mut map = self.staged.lock().unwrap();
            let s = map.get_mut(token).ok_or_else(|| failed("no such import"))?;
            s.file.flush().map_err(failed)?;
            s.file.sync_all().map_err(failed)?;
            (s.path.clone(), s.ext.clone(), s.bytes)
        };
        let result = scan(&path, keep_partial);
        let (stream, peaks, partial) = match result {
            Ok(r) => r,
            Err(e @ ImportError::Damaged { .. }) if !keep_partial => return Err(e),
            Err(e) => {
                self.cancel(token);
                return Err(e);
            }
        };
        self.staged.lock().unwrap().remove(token);
        let dir = path.parent().expect("staged in a folder").to_path_buf();
        let id = ulid::Ulid::generate().to_string();
        let file = format!("{id}.{ext}");
        let peaks_file = format!("{id}.peaks");
        let keep = || -> std::io::Result<()> {
            atomic_write(&dir.join(&peaks_file), &peaks)?;
            fs::rename(&path, dir.join(&file))
        };
        if let Err(e) = keep() {
            let _ = fs::remove_file(&path);
            let _ = fs::remove_file(dir.join(&peaks_file));
            return Err(failed(e));
        }
        Ok(ImportedFile {
            id,
            file,
            peaks: peaks_file,
            codec: stream.codec,
            sample_rate: stream.sample_rate,
            channels: stream.channels,
            frames: stream.decoded,
            duration_ms: stream.decoded as f64 * 1000.0 / stream.sample_rate as f64,
            bytes,
            partial,
        })
    }

    /// Open a stored clip file for reading decoded audio. Returns a handle.
    pub fn open(&self, root: &Path, song: &str, file: &str) -> Result<(u32, u32, usize), String> {
        if file == INDEX || file.ends_with(".peaks") {
            return Err("not an audio file".into());
        }
        let path = file_path(root, song, file)?;
        let stream = Stream::open(&path).map_err(|e| e.to_json())?;
        let (rate, ch) = (stream.sample_rate, stream.channels);
        let mut next = self.next_stream.lock().unwrap();
        *next = next.wrapping_add(1);
        let mut streams = self.streams.lock().unwrap();
        // A reader that never closed its stream (a reload): don't keep decoders forever.
        if streams.len() >= 16 {
            if let Some(&oldest) = streams.keys().min() {
                streams.remove(&oldest);
            }
        }
        streams.insert(*next, stream);
        Ok((*next, rate, ch))
    }

    /// Next chunk of a stream as bytes: u32 frames, then planar little-endian f32.
    /// Zero frames means the end; the stream is closed then.
    pub fn read(&self, handle: u32, max_frames: usize) -> Result<Vec<u8>, String> {
        let mut stream = self
            .streams
            .lock()
            .unwrap()
            .remove(&handle)
            .ok_or("no such stream")?;
        // Damaged tails (kept partial imports) just end the stream.
        let planes = stream
            .next(max_frames.clamp(1024, 1 << 21))
            .unwrap_or_default();
        let n = planes.first().map_or(0, Vec::len);
        let mut out = Vec::with_capacity(4 + n * 4 * planes.len());
        out.extend_from_slice(&(n as u32).to_le_bytes());
        for p in &planes {
            for s in p {
                out.extend_from_slice(&s.to_le_bytes());
            }
        }
        if n > 0 {
            self.streams.lock().unwrap().insert(handle, stream);
        }
        Ok(out)
    }

    pub fn close(&self, handle: u32) {
        self.streams.lock().unwrap().remove(&handle);
    }
}

/// Decode a whole file: its length, peaks, and whether only a damaged file's start was kept.
fn scan(path: &Path, keep_partial: bool) -> Result<(Stream, Vec<u8>, bool), ImportError> {
    let mut stream = Stream::open(path)?;
    let rate = stream.sample_rate as u64;
    let max_frames = MAX_MS * rate / 1000;
    if let Some(n) = stream.header_frames {
        // Headers of VBR MP3s without a Xing frame guess from the file size: allow slack.
        if n > max_frames + max_frames / 10 {
            return Err(ImportError::TooLong {
                ms: n * 1000 / rate,
            });
        }
    }
    let mut peaks = Peaks::default();
    let mut partial = false;
    loop {
        match stream.next(1 << 16) {
            Ok(planes) => {
                if planes.first().is_none_or(Vec::is_empty) {
                    break;
                }
                peaks.add(&planes);
                if stream.decoded > max_frames {
                    return Err(ImportError::TooLong {
                        ms: stream.header_frames.unwrap_or(stream.decoded) * 1000 / rate,
                    });
                }
            }
            Err(e) if keep_partial && stream.decoded > 0 => {
                let _ = e;
                partial = true;
                break;
            }
            Err(e) => return Err(e),
        }
    }
    // WAV and FLAC headers give an exact length: a shorter file was cut off.
    if !partial && matches!(stream.codec, "pcm" | "flac") {
        if let Some(n) = stream.header_frames {
            if stream.decoded + rate / 100 < n {
                if !keep_partial {
                    return Err(ImportError::Damaged {
                        at_ms: stream.decoded * 1000 / rate,
                        detail: "unexpected end of file".into(),
                    });
                }
                partial = true;
            }
        }
    }
    if stream.decoded == 0 {
        return Err(ImportError::Damaged {
            at_ms: 0,
            detail: "no audio could be decoded".into(),
        });
    }
    Ok((stream, peaks.finish(PEAK_FRAMES), partial))
}

/// Min/max of the mono mix per `PEAK_FRAMES` frames, as i8 pairs.
#[derive(Default)]
struct Peaks {
    out: Vec<i8>,
    lo: f32,
    hi: f32,
    n: u32,
}

impl Peaks {
    fn add(&mut self, planes: &[Vec<f32>]) {
        let ch = planes.len() as f32;
        for i in 0..planes[0].len() {
            let v = planes.iter().map(|p| p[i]).sum::<f32>() / ch;
            if self.n == 0 {
                self.lo = v;
                self.hi = v;
            } else {
                self.lo = self.lo.min(v);
                self.hi = self.hi.max(v);
            }
            self.n += 1;
            if self.n == PEAK_FRAMES {
                self.push();
            }
        }
    }

    fn push(&mut self) {
        let q = |v: f32| (v.clamp(-1.0, 1.0) * 127.0).round() as i8;
        self.out.push(q(self.lo));
        self.out.push(q(self.hi));
        self.n = 0;
    }

    /// `FLPK`, u32 version 1, u32 frames per peak, u32 count, then count × (min, max).
    fn finish(mut self, per: u32) -> Vec<u8> {
        if self.n > 0 {
            self.push();
        }
        let count = (self.out.len() / 2) as u32;
        let mut b = Vec::with_capacity(16 + self.out.len());
        b.extend_from_slice(b"FLPK");
        b.extend_from_slice(&1u32.to_le_bytes());
        b.extend_from_slice(&per.to_le_bytes());
        b.extend_from_slice(&count.to_le_bytes());
        b.extend(self.out.iter().map(|&v| v as u8));
        b
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/backing")
            .join(name)
    }

    fn temp_song(name: &str) -> (PathBuf, String) {
        let root = std::env::temp_dir().join(format!("fretline-bt-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        crate::paths::ensure_layout(&root).unwrap();
        let id = "01JE8Q7Z3K5V9X2M4N6P8R0T1W".to_string();
        fs::create_dir_all(root.join("library").join(&id)).unwrap();
        (root, id)
    }

    fn import(b: &Backing, root: &Path, id: &str, name: &str) -> Result<ImportedFile, ImportError> {
        let token = b.stage_path(root, id, &fixture(name))?;
        b.finish(&token, false)
    }

    #[test]
    fn imports_every_format_at_the_same_length() {
        let (root, id) = temp_song("formats");
        let b = Backing::default();
        for name in ["tone.wav", "tone.flac", "tone.mp3", "tone.ogg", "tone.m4a"] {
            let f = import(&b, &root, &id, name).unwrap_or_else(|e| panic!("{name}: {e:?}"));
            assert_eq!(f.sample_rate, 44100, "{name}");
            assert_eq!(f.channels, 2, "{name}");
            // Gapless MP3/Vorbis and the MP4 edit list leave the 1 s file at about 1 s (a
            // lossy file may keep up to a packet of padding at the end, which is harmless).
            assert!(
                (44100 - 64..=44100 + 2048).contains(&f.frames),
                "{name}: {} frames",
                f.frames
            );
            assert!(!f.partial);
            let dir = root.join("library").join(&id).join("backing");
            assert!(dir.join(&f.file).is_file(), "{name}");
            let peaks = fs::read(dir.join(&f.peaks)).unwrap();
            assert_eq!(&peaks[..4], b"FLPK");
            let count = u32::from_le_bytes(peaks[12..16].try_into().unwrap()) as u64;
            assert_eq!(count, f.frames.div_ceil(PEAK_FRAMES as u64));
        }
        // No temp files left behind.
        let left: Vec<_> = fs::read_dir(root.join("library").join(&id).join("backing"))
            .unwrap()
            .flatten()
            .filter(|e| crate::fsutil::is_tmp(&e.path()))
            .collect();
        assert!(left.is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn audio_starts_at_the_same_sample_in_every_format() {
        // The test tone has a sharp attack at 0, 0.25, 0.5 and 0.75 s; find the first
        // frame over half of full scale in each decoding and compare with the WAV.
        let first_loud = |name: &str| {
            let mut s = Stream::open(&fixture(name)).unwrap();
            let mut all = Vec::new();
            loop {
                let p = s.next(4096).unwrap();
                if p[0].is_empty() {
                    break;
                }
                all.extend_from_slice(&p[0]);
            }
            // The 2nd attack (0.25 s), past any codec start-up.
            let from = 5000;
            from + all[from..].iter().position(|v| v.abs() > 0.4).unwrap()
        };
        let wav = first_loud("tone.wav");
        for name in ["tone.flac", "tone.mp3", "tone.ogg", "tone.m4a"] {
            let at = first_loud(name);
            assert!(
                at.abs_diff(wav) <= 20,
                "{name}: attack at {at}, WAV at {wav}"
            );
        }
    }

    #[test]
    fn error_paths() {
        let (root, id) = temp_song("errors");
        let b = Backing::default();
        match import(&b, &root, &id, "noise.wma") {
            Err(ImportError::Unsupported { detail }) => assert!(detail.contains("WMA")),
            other => panic!("{other:?}"),
        }
        // Opus in Ogg: a container we read, a codec we don't.
        assert!(matches!(
            import(&b, &root, &id, "opus.ogg"),
            Err(ImportError::Unsupported { .. })
        ));
        // Random bytes with an audio extension.
        let fake = root.join("fake.mp3");
        fs::write(&fake, vec![7u8; 4000]).unwrap();
        let t = b.stage_path(&root, &id, &fake).unwrap();
        assert!(matches!(
            b.finish(&t, false),
            Err(ImportError::Unsupported { .. } | ImportError::Damaged { .. })
        ));
        // Cut-off FLAC: damaged, then kept partially on request.
        let t = b.stage_path(&root, &id, &fixture("damaged.flac")).unwrap();
        let at = match b.finish(&t, false) {
            Err(ImportError::Damaged { at_ms, .. }) => at_ms,
            other => panic!("{other:?}"),
        };
        assert!(at > 100 && at < 900, "{at}");
        let f = b.finish(&t, true).unwrap();
        assert!(f.partial);
        assert!((f.duration_ms - at as f64).abs() < 50.0);
        // Too large: checked before copying.
        let big = root.join("big.wav");
        File::create(&big).unwrap().set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(
            b.stage_path(&root, &id, &big),
            Err(ImportError::TooLarge {
                bytes: MAX_BYTES + 1
            })
            .map(|_: ()| String::new())
        );
        // Chunked uploads stop at the limit too.
        let t = b.begin(&root, &id, "x.mp3").unwrap();
        let mb = vec![0u8; 1 << 20];
        let mut err = None;
        for _ in 0..=200 {
            if let Err(e) = b.chunk(&t, &mb) {
                err = Some(e);
                break;
            }
        }
        assert!(matches!(err, Some(ImportError::TooLarge { .. })));
        assert!(b.chunk(&t, &mb).is_err(), "the import is gone");
        let json = ImportError::Damaged {
            at_ms: 161000,
            detail: "x".into(),
        }
        .to_json();
        assert_eq!(json, r#"{"code":"damaged","atMs":161000,"detail":"x"}"#);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn too_long_from_the_header() {
        let (root, id) = temp_song("long");
        // A WAV header that claims 16 minutes of 8 kHz mono 8-bit audio.
        let frames: u32 = 16 * 60 * 8000;
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + frames).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&8000u32.to_le_bytes());
        wav.extend_from_slice(&8000u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&8u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&frames.to_le_bytes());
        wav.resize(wav.len() + frames as usize, 128);
        let p = root.join("long.wav");
        fs::write(&p, wav).unwrap();
        let b = Backing::default();
        let t = b.stage_path(&root, &id, &p).unwrap();
        assert!(matches!(
            b.finish(&t, false),
            Err(ImportError::TooLong { ms: 960_000 })
        ));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn streams_decoded_audio_in_chunks() {
        let (root, id) = temp_song("stream");
        let b = Backing::default();
        let f = import(&b, &root, &id, "tone.mp3").unwrap();
        let (h, rate, ch) = b.open(&root, &id, &f.file).unwrap();
        assert_eq!((rate, ch), (44100, 2));
        let mut total = 0u64;
        loop {
            let bytes = b.read(h, 10_000).unwrap();
            let n = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as u64;
            assert_eq!(bytes.len() as u64, 4 + n * 8);
            if n == 0 {
                break;
            }
            total += n;
        }
        assert_eq!(total, f.frames);
        assert!(b.read(h, 10).is_err(), "closed at the end");
        assert!(b.open(&root, &id, "clips.json").is_err());
        assert!(b.open(&root, &id, "../song.json").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn index_and_names() {
        let (root, id) = temp_song("index");
        assert_eq!(read(&root, &id, INDEX).unwrap(), None);
        assert!(write_index(&root, &id, b"not json").is_err());
        write_index(&root, &id, br#"{"version":1,"clips":[]}"#).unwrap();
        assert!(read(&root, &id, INDEX).unwrap().is_some());
        assert!(sizes(&root, &id).unwrap().contains_key(INDEX));
        delete(&root, &id, INDEX).unwrap();
        delete(&root, &id, INDEX).unwrap();
        assert!(is_valid_file("01JG.mp3"));
        assert!(is_valid_file("01JG.peaks"));
        assert!(!is_valid_file("01JG.exe"));
        assert!(!is_valid_file("../x.mp3"));
        assert!(!is_valid_file(".import-x.mp3"));
        assert!(backing_dir(&root, "nope").is_err());
        assert!(backing_dir(&root, "shared-a-b")
            .unwrap()
            .ends_with("shared/shared-a-b/backing"));
        // The library watcher ignores the folder.
        let lib = root.join("library").join(&id);
        assert!(
            crate::library::changed_ids(&root, [lib.join("backing").join("01JG.mp3")]).is_empty()
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn finds_the_mp4_priming() {
        assert_eq!(mp4_priming(&fixture("tone.m4a"), 44100), Some(1024));
        assert_eq!(mp4_priming(&fixture("tone.mp3"), 44100), None);
    }

    #[test]
    fn a_panic_while_decoding_is_an_error_for_that_file() {
        let got: Result<(), _> = guarded(|| panic!("decoder bug"));
        assert!(matches!(got, Err(ImportError::Failed { .. })), "{got:?}");
        // Without this the guard catches nothing in the released app: tests always unwind.
        assert!(include_str!("../Cargo.toml").contains("\npanic = \"unwind\""));
    }
}
