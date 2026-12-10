//! Note activations for transcription (docs/15 phase A2): Spotify's Basic Pitch model
//! (models/basic-pitch, Apache-2.0) run with tract, a pure-Rust ONNX runtime, so nothing is
//! downloaded and no native library ships. Turning activations into notes and tab happens in
//! song-core (`transcribe/`), which also defines the framing used here.

use std::sync::OnceLock;
use tract_onnx::prelude::*;

const MODEL: &[u8] = include_bytes!("../models/basic-pitch/nmp.onnx");
/// Samples per model window at 22 050 Hz, and output frames per window.
pub const WINDOW: usize = 43_844;
const HOP: usize = 256;
const WINDOW_FRAMES: usize = 172;
const OVERLAP_FRAMES: usize = 30;
pub const BINS: usize = 88;
/// Frames each window keeps (half the overlap is dropped at each side) and the window advance.
const KEPT: usize = WINDOW_FRAMES - OVERLAP_FRAMES;
const WINDOW_HOP: usize = WINDOW - OVERLAP_FRAMES * HOP;

type Plan = std::sync::Arc<TypedRunnableModel>;

fn model() -> Result<&'static Plan, String> {
    static PLAN: OnceLock<Result<Plan, String>> = OnceLock::new();
    PLAN.get_or_init(|| {
        tract_onnx::onnx()
            .model_for_read(&mut std::io::Cursor::new(MODEL))
            .and_then(|m| m.with_input_fact(0, f32::fact([1, WINDOW, 1]).into()))
            .and_then(|m| m.into_optimized())
            .and_then(|m| m.into_runnable())
            .map_err(|e| format!("transcription model: {e}"))
    })
    .as_ref()
    .map_err(Clone::clone)
}

/// Activations for `audio` (mono, 22 050 Hz): (frames, note, onset), each frames × 88 row-major.
/// The audio is padded with half an overlap of silence, cut into overlapping windows, and the
/// windows' middles joined, as Basic Pitch's own inference does.
pub fn activations(audio: &[f32]) -> Result<(usize, Vec<f32>, Vec<f32>), String> {
    let plan = model()?;
    let pad = OVERLAP_FRAMES / 2 * HOP;
    let total = audio.len() / HOP;
    let windows = (audio.len() + pad).div_ceil(WINDOW_HOP).max(1);
    let mut note = Vec::with_capacity(windows * KEPT * BINS);
    let mut onset = Vec::with_capacity(windows * KEPT * BINS);
    let mut buf = vec![0f32; WINDOW];
    for w in 0..windows {
        // Window w covers padded samples [w·hop, w·hop + WINDOW), i.e. audio from w·hop − pad.
        for (i, v) in buf.iter_mut().enumerate() {
            let at = (w * WINDOW_HOP + i) as isize - pad as isize;
            *v = if at >= 0 {
                audio.get(at as usize).copied().unwrap_or(0.0)
            } else {
                0.0
            };
        }
        let input = Tensor::from_shape(&[1, WINDOW, 1], &buf).map_err(|e| e.to_string())?;
        let out = plan.run(tvec!(input.into())).map_err(|e| e.to_string())?;
        // Outputs in graph order: onset (StatefulPartitionedCall:2), note (:1), contour (:0, ×264).
        let mut by_width: Vec<&TValue> = out
            .iter()
            .filter(|t| t.shape().last() == Some(&BINS))
            .collect();
        if by_width.len() != 2 {
            return Err("transcription model: unexpected outputs".into());
        }
        let (o_onset, o_note) = (by_width.remove(0), by_width.remove(0));
        for (src, dst) in [(o_note, &mut note), (o_onset, &mut onset)] {
            let v = src
                .to_plain_array_view::<f32>()
                .map_err(|e| e.to_string())?;
            let half = OVERLAP_FRAMES / 2;
            dst.extend(v.iter().skip(half * BINS).take(KEPT * BINS));
        }
    }
    let frames = total.min(note.len() / BINS);
    note.truncate(frames * BINS);
    onset.truncate(frames * BINS);
    Ok((frames, note, onset))
}

/// Response body for the UI: u32 frame count, then note and onset activations, little-endian f32.
pub fn encode(frames: usize, note: &[f32], onset: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + (note.len() + onset.len()) * 4);
    out.extend_from_slice(&(frames as u32).to_le_bytes());
    for v in note.iter().chain(onset) {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    /// A plucked note: harmonics with an exponential decay.
    fn pluck(out: &mut [f32], start: usize, hz: f32, len: usize) {
        for i in 0..len.min(out.len() - start) {
            let t = i as f32 / 22_050.0;
            let env = (-t * 3.0).exp() * (1.0 - (-t * 400.0).exp());
            let mut s = 0.0;
            for k in 1..6 {
                s += (TAU * hz * k as f32 * t).sin() / k as f32;
            }
            out[start + i] += 0.3 * env * s;
        }
    }

    #[test]
    fn finds_plucked_notes_across_windows() {
        // 5 s: notes at 0.5 s (A2), 1.9 s (E3, across the first window seam) and 3.5 s (A3).
        let mut audio = vec![0f32; 22_050 * 5];
        let notes = [
            (0.5f32, 110.0f32, 45usize),
            (1.9, 164.81, 52),
            (3.5, 220.0, 57),
        ];
        for &(at, hz, _) in &notes {
            pluck(&mut audio, (at * 22_050.0) as usize, hz, 22_050);
        }
        let (frames, note, onset) = activations(&audio).unwrap();
        assert_eq!(frames, audio.len() / HOP);
        assert_eq!(note.len(), frames * BINS);
        for &(at, _, midi) in &notes {
            let f = (at * 22_050.0 / HOP as f32) as usize;
            let k = midi - 21;
            let peak_onset = (f.saturating_sub(3)..f + 4)
                .map(|t| onset[t * BINS + k])
                .fold(0f32, f32::max);
            let sustain = note[(f + 20) * BINS + k];
            assert!(peak_onset > 0.5, "onset at {at}s midi {midi}: {peak_onset}");
            assert!(sustain > 0.3, "note at {at}s midi {midi}: {sustain}");
        }
        // Silence before the first note.
        assert!(note[..20 * BINS].iter().all(|&v| v < 0.3));
    }

    #[test]
    fn encodes_frames_then_both_matrices() {
        let b = encode(1, &[0.5; BINS], &[0.25; BINS]);
        assert_eq!(b.len(), 4 + 2 * BINS * 4);
        assert_eq!(u32::from_le_bytes(b[..4].try_into().unwrap()), 1);
        assert_eq!(f32::from_le_bytes(b[4..8].try_into().unwrap()), 0.5);
        assert_eq!(
            f32::from_le_bytes(b[4 + BINS * 4..8 + BINS * 4].try_into().unwrap()),
            0.25
        );
    }
}
