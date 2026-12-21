//! The optional guitar note model (docs/19 "Heavy models, measured"): Riley et al.'s
//! high-resolution guitar CRNN (`guitar-fl`, ICASSP 2024; weights MIT on the author's Hugging Face,
//! trained on non-commercial data), exported to ONNX by `.github/workflows/transcribe-model.yml`
//! and downloaded from a Fretline pre-release into `<data dir>/models/`. Run with tract, like Basic
//! Pitch, on all cores. Turning its outputs into notes happens in song-core (`transcribe/crnn.ts`).

use crate::mcp::agent;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tract_onnx::prelude::*;

pub const MODEL_FILE: &str = "guitar-fl-b7bec65.onnx";
pub const MODEL_TAG: &str = "transcribe-model-guitar-fl-b7bec65";
/// Must match SHA256 in transcribe-model.yml.
pub const MODEL_SHA256: &str = "bb03679acd301b92960af0f7b675e91315ec5ed35ac1a78e95b3ede0584f1fe6";
pub const MODEL_BYTES: u64 = 98_685_025;

/// 10 s segments at 16 kHz that advance 5 s; 1001 output frames each (100 per second).
pub const RATE: usize = 16_000;
const SEGMENT: usize = 160_000;
const SEG_FRAMES: usize = 1001;
pub const BINS: usize = 88;
/// Outputs in graph order: onset, offset, frame, velocity.
const OUTPUTS: usize = 4;

#[derive(Serialize, Debug, PartialEq)]
pub struct Status {
    pub installed: bool,
    /// Bytes of a partial download that a new download resumes from.
    pub partial: u64,
    pub total: u64,
}

fn dir(root: &Path) -> PathBuf {
    root.join("models")
}

pub fn path(root: &Path) -> PathBuf {
    dir(root).join(MODEL_FILE)
}

fn part(root: &Path) -> PathBuf {
    dir(root).join(format!("{MODEL_FILE}.part"))
}

pub fn status(root: &Path) -> Status {
    Status {
        installed: path(root).is_file(),
        partial: fs::metadata(part(root)).map(|m| m.len()).unwrap_or(0),
        total: MODEL_BYTES,
    }
}

fn file_sha256(p: &Path) -> Result<String, String> {
    let mut f = File::open(p).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Download `url` into `target`, resuming a `.part` file left by an earlier try, and keep it
/// only if its SHA-256 is `sha256`. `progress(loaded, total)` is called as bytes arrive.
pub fn download_to(
    target: &Path,
    url: &str,
    sha256: &str,
    total: u64,
    mut progress: impl FnMut(u64, u64),
) -> Result<(), String> {
    let dir = target.parent().ok_or("no folder for the model")?;
    fs::create_dir_all(dir).map_err(|e| format!("can't create {}: {e}", dir.display()))?;
    let part = target.with_extension(format!(
        "{}.part",
        target.extension().and_then(|e| e.to_str()).unwrap_or("")
    ));
    let have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    let mut req = agent().get(url);
    if have > 0 && have < total {
        req = req.header("Range", format!("bytes={have}-"));
    }
    let mut res = req.call().map_err(|e| format!("download failed: {e}"))?;
    // 206: the server continues where the part file ends; anything else starts over.
    let resumed = res.status().as_u16() == 206;
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .append(resumed)
        .truncate(!resumed)
        .open(&part)
        .map_err(|e| format!("can't write the model: {e}"))?;
    let mut loaded = if resumed { have } else { 0 };
    let mut reader = res
        .body_mut()
        .with_config()
        .limit(total.saturating_mul(2))
        .reader();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("download interrupted ({e}). Try again to resume."))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n])
            .map_err(|e| format!("can't write the model: {e}"))?;
        loaded += n as u64;
        progress(loaded, total.max(loaded));
    }
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    if file_sha256(&part)? != sha256 {
        let _ = fs::remove_file(&part);
        return Err("the download was damaged (checksum mismatch). Try again.".into());
    }
    fs::rename(&part, target).map_err(|e| format!("can't store the model: {e}"))
}

pub fn download(root: &Path, mut progress: impl FnMut(u64, u64)) -> Result<(), String> {
    let urls = crate::downloads::asset_urls(MODEL_TAG, MODEL_FILE);
    crate::downloads::first_ok(&urls, |url| {
        download_to(&path(root), url, MODEL_SHA256, MODEL_BYTES, &mut progress)
    })
}

pub fn remove(root: &Path) -> Result<(), String> {
    *PLAN.lock().unwrap_or_else(|e| e.into_inner()) = None;
    for p in [path(root), part(root)] {
        match fs::remove_file(&p) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("can't remove the model: {e}")),
        }
    }
    Ok(())
}

type Plan = TypedRunnableModel<TypedModel>;

static PLAN: Mutex<Option<(PathBuf, Arc<Plan>)>> = Mutex::new(None);

fn plan(model: &Path) -> Result<Arc<Plan>, String> {
    let mut slot = PLAN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((p, plan)) = slot.as_ref() {
        if p == model {
            return Ok(plan.clone());
        }
    }
    if !model.is_file() {
        return Err("the guitar model isn't downloaded (Settings > Experimental)".into());
    }
    let plan = tract_onnx::onnx()
        .model_for_path(model)
        .and_then(|m| m.with_input_fact(0, f32::fact([1, SEGMENT]).into()))
        .and_then(|m| m.into_optimized())
        .and_then(|m| m.into_runnable())
        .map_err(|e| format!("guitar model: {e}"))?;
    let plan = Arc::new(plan);
    *slot = Some((model.to_path_buf(), plan.clone()));
    Ok(plan)
}

/// Segments for `samples` samples: padded to whole segments, which then advance half a segment.
fn segments(samples: usize) -> usize {
    let whole = samples.div_ceil(SEGMENT).max(1);
    2 * whole - 1
}

fn deframe_len(segments: usize) -> usize {
    if segments == 1 {
        SEG_FRAMES
    } else {
        (SEG_FRAMES - 1) / 2 * (segments + 1)
    }
}

/// Join per-segment outputs (segments × SEG_FRAMES × BINS) as the reference does: one segment is
/// kept whole; otherwise each loses its extra last frame, and the first keeps [0, 3/4), the middle
/// ones [1/4, 3/4) and the last [1/4, end).
fn deframe(segs: &[Vec<f32>]) -> Vec<f32> {
    if segs.len() == 1 {
        return segs[0].clone();
    }
    let n = SEG_FRAMES - 1;
    let q = n / 4;
    let mut out = Vec::with_capacity(n / 2 * (segs.len() + 1) * BINS);
    for (s, seg) in segs.iter().enumerate() {
        let from = if s == 0 { 0 } else { q };
        let to = if s == segs.len() - 1 { n } else { 3 * q };
        out.extend_from_slice(&seg[from * BINS..to * BINS]);
    }
    out
}

/// The CRNN's outputs for `audio` (mono, 16 kHz): (frames, [onset, offset, frame, velocity]),
/// each frames × 88 row-major, 10 ms per frame. Segments run on up to `threads` threads.
pub fn outputs(
    model: &Path,
    audio: &[f32],
    threads: usize,
) -> Result<(usize, Vec<Vec<f32>>), String> {
    let plan = plan(model)?;
    let n = segments(audio.len());
    let run = |s: usize| -> Result<Vec<Vec<f32>>, String> {
        let start = s * SEGMENT / 2;
        let mut buf = vec![0f32; SEGMENT];
        for (i, v) in buf.iter_mut().enumerate() {
            *v = audio.get(start + i).copied().unwrap_or(0.0);
        }
        let input = Tensor::from_shape(&[1, SEGMENT], &buf).map_err(|e| e.to_string())?;
        let out = plan.run(tvec!(input.into())).map_err(|e| e.to_string())?;
        if out.len() != OUTPUTS {
            return Err("guitar model: unexpected outputs".into());
        }
        out.iter()
            .map(|t| {
                let v = t.to_array_view::<f32>().map_err(|e| e.to_string())?;
                if v.len() != SEG_FRAMES * BINS {
                    return Err("guitar model: unexpected output size".into());
                }
                Ok(v.iter().copied().collect())
            })
            .collect()
    };
    let threads = threads.clamp(1, n);
    let mut per_seg: Vec<Option<Result<Vec<Vec<f32>>, String>>> = (0..n).map(|_| None).collect();
    std::thread::scope(|scope| {
        let chunks: Vec<_> = per_seg
            .chunks_mut(n.div_ceil(threads))
            .enumerate()
            .collect();
        let size = n.div_ceil(threads);
        for (c, chunk) in chunks {
            let run = &run;
            scope.spawn(move || {
                for (j, slot) in chunk.iter_mut().enumerate() {
                    *slot = Some(run(c * size + j));
                }
            });
        }
    });
    let mut by_output: Vec<Vec<Vec<f32>>> = (0..OUTPUTS).map(|_| Vec::with_capacity(n)).collect();
    for r in per_seg {
        let outs = r.ok_or("guitar model: a segment didn't run")??;
        for (k, o) in outs.into_iter().enumerate() {
            by_output[k].push(o);
        }
    }
    // Padding to whole segments adds frames past the audio: drop them (100 frames per second).
    let frames = (deframe_len(n)).min(audio.len().div_ceil(RATE / 100).max(1));
    let mats: Vec<Vec<f32>> = by_output
        .iter()
        .map(|segs| {
            let mut m = deframe(segs);
            m.truncate(frames * BINS);
            m
        })
        .collect();
    Ok((frames, mats))
}

/// Response body for the UI: u32 frame count, then the four matrices, little-endian f32.
pub fn encode(frames: usize, mats: &[Vec<f32>]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + mats.iter().map(|m| m.len() * 4).sum::<usize>());
    out.extend_from_slice(&(frames as u32).to_le_bytes());
    for v in mats.iter().flatten() {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn temp_root(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("fretline-crnn-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn segments_and_deframe_match_the_reference() {
        assert_eq!(segments(1), 1);
        assert_eq!(segments(SEGMENT), 1);
        assert_eq!(segments(SEGMENT + 1), 3);
        assert_eq!(segments(3 * SEGMENT), 5);
        // Segment s, frame f, bin 0 holds s·10000 + f.
        let segs: Vec<Vec<f32>> = (0..3)
            .map(|s| {
                (0..SEG_FRAMES * BINS)
                    .map(|i| (s * 10_000 + i / BINS) as f32)
                    .collect()
            })
            .collect();
        let out = deframe(&segs);
        let frames = out.len() / BINS;
        assert_eq!(frames, 2000);
        assert_eq!(deframe_len(3), 2000);
        let at = |f: usize| out[f * BINS];
        assert_eq!(at(0), 0.0);
        assert_eq!(at(749), 749.0);
        assert_eq!(at(750), 10_250.0);
        assert_eq!(at(1249), 10_749.0);
        assert_eq!(at(1250), 20_250.0);
        assert_eq!(at(1999), 20_999.0);
        assert_eq!(deframe(&segs[..1]).len(), SEG_FRAMES * BINS);
    }

    /// Serves `body` once per connection; honours `Range: bytes=N-` with a 206.
    fn serve(body: Vec<u8>, conns: usize) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        std::thread::spawn(move || {
            for s in l.incoming().take(conns) {
                let mut s = s.unwrap();
                let mut req = [0u8; 2048];
                let n = s.read(&mut req).unwrap();
                let req = String::from_utf8_lossy(&req[..n]).to_lowercase();
                let from = req
                    .split("range: bytes=")
                    .nth(1)
                    .and_then(|r| r.split('-').next())
                    .and_then(|r| r.trim().parse::<usize>().ok());
                let (status, part) = match from {
                    Some(f) => ("206 Partial Content", &body[f..]),
                    None => ("200 OK", &body[..]),
                };
                let head = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    part.len()
                );
                s.write_all(head.as_bytes()).unwrap();
                s.write_all(part).unwrap();
            }
        });
        format!("http://{addr}/model.onnx")
    }

    #[test]
    fn downloads_resumes_and_verifies() {
        let root = temp_root("dl");
        let body: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        let sha: String = Sha256::digest(&body)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let target = root.join("models/m.onnx");
        // A part file from an interrupted try: the rest is fetched with a Range request.
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::write(root.join("models/m.onnx.part"), &body[..100_000]).unwrap();
        let url = serve(body.clone(), 2);
        let mut last = 0;
        download_to(&target, &url, &sha, body.len() as u64, |l, _| last = l).unwrap();
        assert_eq!(last, body.len() as u64);
        assert_eq!(fs::read(&target).unwrap(), body);
        assert!(!root.join("models/m.onnx.part").exists());
        // A wrong checksum keeps nothing.
        let t2 = root.join("models/n.onnx");
        let err =
            download_to(&t2, &url, &"0".repeat(64), body.len() as u64, |_, _| {}).unwrap_err();
        assert!(err.contains("checksum"));
        assert!(!t2.exists() && !root.join("models/n.onnx.part").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn status_and_missing_model() {
        let root = temp_root("status");
        let s = status(&root);
        assert!(!s.installed && s.partial == 0 && s.total == MODEL_BYTES);
        let err = outputs(&path(&root), &[0.0; 100], 2).unwrap_err();
        assert!(err.contains("isn't downloaded"));
        remove(&root).unwrap();
    }

    /// Runs the real model when FRETLINE_CRNN_MODEL points at it (not in CI: it is 99 MB). With
    /// FRETLINE_CRNN_AUDIO (raw mono 16 kHz f32) and FRETLINE_CRNN_OUT, writes `encode`'s output for
    /// comparing with the eval's reference (scripts/transcribe-eval/heavy, -raw models).
    #[test]
    fn runs_the_model_when_present() {
        let Ok(p) = std::env::var("FRETLINE_CRNN_MODEL") else {
            return;
        };
        let audio: Vec<f32> = match std::env::var("FRETLINE_CRNN_AUDIO") {
            Ok(a) => fs::read(a)
                .unwrap()
                .chunks_exact(4)
                .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
                .collect(),
            Err(_) => vec![0.0; RATE * 12],
        };
        let t = std::time::Instant::now();
        let (frames, mats) = outputs(Path::new(&p), &audio, 4).unwrap();
        eprintln!(
            "{:.1} s of audio in {:?}",
            audio.len() as f32 / RATE as f32,
            t.elapsed()
        );
        assert_eq!(frames, audio.len().div_ceil(RATE / 100));
        assert!(mats
            .iter()
            .all(|m| m.len() == frames * BINS && m.iter().all(|v| v.is_finite())));
        if let Ok(out) = std::env::var("FRETLINE_CRNN_OUT") {
            fs::write(out, encode(frames, &mats)).unwrap();
        }
    }
}
