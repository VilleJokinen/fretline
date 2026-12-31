//! Takes written to disk while they are recorded (docs/16#never-losing-a-take).
//!
//! A recording keeps its samples in memory for the UI, and also streams them to
//! `<data>/spool/<id>.f32` (mono f32 at the input's rate) with the buffer stamps in
//! `<id>.stamps` (an f64 sample rate, then `[frame, recorder ms]` f64 pairs). The UI
//! adds `<id>.json`: where the take belongs and, every few seconds, how to place it on
//! the song. When the take is saved the UI discards the spool. If the app crashes or the
//! save fails, the next start finds the spool and recovers the take from it.

use crate::fsutil::atomic_write;
use serde::Serialize;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

pub fn dir(root: &Path) -> PathBuf {
    root.join("spool")
}

/// A spool id is a take id (ULID) or similar: plain characters only, nothing that leaves the folder.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn path(root: &Path, id: &str, ext: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("bad spool id {id}"));
    }
    Ok(dir(root).join(format!("{id}.{ext}")))
}

enum Msg {
    Samples(Vec<f32>),
    Stamps(Vec<[f64; 2]>),
}

/// Streams a recording to disk on its own thread, so a slow disk never holds up the input.
pub struct SpoolWriter {
    tx: Option<Sender<Msg>>,
    thread: Option<JoinHandle<bool>>,
}

impl SpoolWriter {
    pub fn create(root: &Path, id: &str, sample_rate: u32) -> Result<Self, String> {
        let samples_path = path(root, id, "f32")?;
        let stamps_path = path(root, id, "stamps")?;
        fs::create_dir_all(dir(root)).map_err(|e| e.to_string())?;
        let samples = BufWriter::new(File::create(&samples_path).map_err(|e| e.to_string())?);
        let mut stamps = BufWriter::new(File::create(&stamps_path).map_err(|e| e.to_string())?);
        stamps
            .write_all(&(sample_rate as f64).to_le_bytes())
            .map_err(|e| e.to_string())?;
        let (tx, rx) = mpsc::channel();
        let thread = std::thread::Builder::new()
            .name("fretline-spool".into())
            .spawn(move || write_loop(rx, samples, stamps))
            .map_err(|e| e.to_string())?;
        Ok(SpoolWriter {
            tx: Some(tx),
            thread: Some(thread),
        })
    }

    pub fn samples(&self, s: &[f32]) {
        if s.is_empty() {
            return;
        }
        if let Some(tx) = &self.tx {
            let _ = tx.send(Msg::Samples(s.to_vec()));
        }
    }

    pub fn stamp(&self, s: [f64; 2]) {
        if let Some(tx) = &self.tx {
            let _ = tx.send(Msg::Stamps(vec![s]));
        }
    }

    /// Write what is queued and close the files. Whether everything is on disk.
    pub fn finish(mut self) -> bool {
        self.tx.take();
        self.thread
            .take()
            .is_some_and(|t| t.join().unwrap_or(false))
    }
}

impl Drop for SpoolWriter {
    fn drop(&mut self) {
        self.tx.take();
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// Returns whether everything it was given is on disk.
fn write_loop(
    rx: Receiver<Msg>,
    mut samples: BufWriter<File>,
    mut stamps: BufWriter<File>,
) -> bool {
    let mut failed = false;
    let mut synced = true;
    let mut last_sync = Instant::now();
    let mut bytes = Vec::new();
    while let Ok(first) = rx.recv() {
        // Take everything queued, then write it in one go.
        for m in std::iter::once(first).chain(rx.try_iter()) {
            if failed {
                continue;
            }
            let r = match m {
                Msg::Samples(s) => {
                    bytes.clear();
                    bytes.extend(s.iter().flat_map(|x| x.to_le_bytes()));
                    samples.write_all(&bytes)
                }
                Msg::Stamps(st) => st.iter().try_for_each(|[a, b]| {
                    stamps
                        .write_all(&a.to_le_bytes())
                        .and_then(|_| stamps.write_all(&b.to_le_bytes()))
                }),
            };
            if let Err(e) = r {
                // A full disk: the take is still in memory, and `finish` says that the copy isn't whole.
                crate::diag::log("warn", &format!("spool write failed: {e}"));
                failed = true;
            }
        }
        if failed {
            continue;
        }
        // Into the OS on every batch (survives an app crash); onto the disk every few seconds
        // (survives most power cuts) without an fsync per buffer. What a flush couldn't write waits for the next one.
        let _ = samples.flush();
        let _ = stamps.flush();
        if last_sync.elapsed() >= Duration::from_secs(3) {
            synced &= samples.get_ref().sync_data().is_ok();
            synced &= stamps.get_ref().sync_data().is_ok();
            last_sync = Instant::now();
        }
    }
    let last = [
        samples.flush(),
        stamps.flush(),
        samples.get_ref().sync_data(),
        stamps.get_ref().sync_data(),
    ];
    if let Some(e) = last.iter().find_map(|r| r.as_ref().err()) {
        crate::diag::log("warn", &format!("closing the spool failed: {e}"));
        return false;
    }
    !failed && synced
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpoolEntry {
    pub id: String,
    /// What the UI wrote about the take (JSON text), if anything.
    pub meta: Option<String>,
    /// Bytes of audio on disk.
    pub bytes: u64,
    /// Seconds since the audio was last written.
    pub age_secs: u64,
}

pub fn list(root: &Path) -> Vec<SpoolEntry> {
    let Ok(rd) = fs::read_dir(dir(root)) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(id) = name.strip_suffix(".f32") else {
            continue;
        };
        if !valid_id(id) {
            continue;
        }
        let Ok(m) = e.metadata() else { continue };
        let age_secs = m
            .modified()
            .ok()
            .and_then(|t| t.elapsed().ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let meta = fs::read_to_string(dir(root).join(format!("{id}.json"))).ok();
        out.push(SpoolEntry {
            id: id.to_string(),
            meta,
            bytes: m.len(),
            age_secs,
        });
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

pub fn write_meta(root: &Path, id: &str, meta: &str) -> Result<(), String> {
    atomic_write(&path(root, id, "json")?, meta.as_bytes()).map_err(|e| e.to_string())
}

/// The spool as one buffer: `u32` stamp count, `f64` sample rate, the stamps as f64 pairs,
/// then the samples as f32 (all little-endian). A half-written last value is dropped.
pub fn read(root: &Path, id: &str) -> Result<Vec<u8>, String> {
    let samples = fs::read(path(root, id, "f32")?).map_err(|e| e.to_string())?;
    let stamps = fs::read(path(root, id, "stamps")?).unwrap_or_default();
    Ok(pack(&samples, &stamps))
}

pub fn pack(samples: &[u8], stamps: &[u8]) -> Vec<u8> {
    let (rate, pairs) = if stamps.len() >= 8 {
        let body = &stamps[8..];
        (&stamps[..8], &body[..body.len() / 16 * 16])
    } else {
        (&[0u8; 8][..], &[][..])
    };
    let samples = &samples[..samples.len() / 4 * 4];
    let mut out = Vec::with_capacity(12 + pairs.len() + samples.len());
    out.extend_from_slice(&((pairs.len() / 16) as u32).to_le_bytes());
    out.extend_from_slice(rate);
    out.extend_from_slice(pairs);
    out.extend_from_slice(samples);
    out
}

pub fn discard(root: &Path, id: &str) -> Result<(), String> {
    for ext in ["f32", "stamps", "json"] {
        let p = path(root, id, ext)?;
        match fs::remove_file(&p) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

/// Append-only check that a file can be opened for writing (used by tests).
#[cfg(test)]
fn append(p: &Path, bytes: &[u8]) {
    std::fs::OpenOptions::new()
        .append(true)
        .open(p)
        .unwrap()
        .write_all(bytes)
        .unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("fretline-spool-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn ids_stay_in_the_folder() {
        assert!(valid_id("01JF0ABCDEF"));
        assert!(!valid_id("../x"));
        assert!(!valid_id(""));
        assert!(path(Path::new("/r"), "a/b", "f32").is_err());
    }

    #[test]
    fn writes_lists_reads_and_discards() {
        let root = tmp("roundtrip");
        let w = SpoolWriter::create(&root, "T1", 44_100).unwrap();
        w.stamp([0.0, 10.0]);
        w.samples(&[0.5, -0.25]);
        w.stamp([2.0, 10.05]);
        w.samples(&[1.0]);
        assert!(w.finish());
        write_meta(&root, "T1", r#"{"songId":"s"}"#).unwrap();
        let l = list(&root);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].id, "T1");
        assert_eq!(l[0].bytes, 12);
        assert_eq!(l[0].meta.as_deref(), Some(r#"{"songId":"s"}"#));
        let b = read(&root, "T1").unwrap();
        assert_eq!(u32::from_le_bytes(b[0..4].try_into().unwrap()), 2);
        assert_eq!(f64::from_le_bytes(b[4..12].try_into().unwrap()), 44_100.0);
        assert_eq!(f64::from_le_bytes(b[36..44].try_into().unwrap()), 10.05);
        assert_eq!(f32::from_le_bytes(b[44..48].try_into().unwrap()), 0.5);
        assert_eq!(b.len(), 12 + 32 + 12);
        discard(&root, "T1").unwrap();
        assert!(list(&root).is_empty());
        discard(&root, "T1").unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    /// Files that can't be written stand in for a full disk.
    #[test]
    fn a_copy_that_is_not_whole_says_so() {
        let root = tmp("full");
        fs::create_dir_all(&root).unwrap();
        let (good, bad) = (root.join("good"), root.join("bad"));
        fs::write(&bad, b"").unwrap();
        let written = |samples_ok: bool, stamps_ok: bool, frames: usize| {
            let open = |ok: bool, name: &str| {
                BufWriter::new(if ok {
                    File::create(good.with_extension(name)).unwrap()
                } else {
                    File::open(&bad).unwrap()
                })
            };
            let (tx, rx) = mpsc::channel();
            tx.send(Msg::Stamps(vec![[0.0, 1.0]])).unwrap();
            tx.send(Msg::Samples(vec![0.5; frames])).unwrap();
            drop(tx);
            write_loop(rx, open(samples_ok, "f32"), open(stamps_ok, "stamps"))
        };
        // Few enough to wait in the buffer until the end, and more than it holds.
        for frames in [2, 48_000] {
            assert!(written(true, true, frames));
            assert!(!written(false, true, frames));
            assert!(!written(true, false, frames));
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_folder_that_cannot_be_made_is_an_error() {
        let root = tmp("nofolder");
        fs::write(&root, b"").unwrap();
        assert!(SpoolWriter::create(&root, "T3", 48_000).is_err());
        let _ = fs::remove_file(&root);
    }

    #[test]
    fn half_written_values_are_dropped() {
        let root = tmp("torn");
        let w = SpoolWriter::create(&root, "T2", 48_000).unwrap();
        w.stamp([0.0, 1.0]);
        w.samples(&[0.5]);
        w.finish();
        // A crash in the middle of a write leaves a torn value at the end of each file.
        append(&path(&root, "T2", "f32").unwrap(), &[1, 2]);
        append(&path(&root, "T2", "stamps").unwrap(), &[1, 2, 3]);
        let b = read(&root, "T2").unwrap();
        assert_eq!(u32::from_le_bytes(b[0..4].try_into().unwrap()), 1);
        assert_eq!(b.len(), 12 + 16 + 4);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn pack_without_stamps() {
        let b = pack(&[0, 0, 128, 63], &[]);
        assert_eq!(&b[0..4], &[0, 0, 0, 0]);
        assert_eq!(b.len(), 16);
    }
}
