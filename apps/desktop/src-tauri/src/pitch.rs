//! Monophonic pitch for the tuner (docs/15 phase A1): YIN (de Cheveigné & Kawahara, 2002)
//! on the last ~80 ms of input. Runs on the recorder's stream thread every meter tick, so it
//! has to be cheap: the input is averaged down to about 24 kHz first (a guitar's fundamental
//! is far below that Nyquist), which leaves ~0.8 M multiply-adds per estimate.

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Pitch {
    /// Fundamental frequency, Hz.
    pub hz: f32,
    /// 1 − YIN's normalized difference at the chosen period, 0..1. Clean notes are > 0.9.
    pub clarity: f32,
}

/// Lowest pitch looked for: below a 5-string bass's low B (30.9 Hz) and drop tunings.
pub const MIN_HZ: f32 = 28.0;
/// Highest: past the 24th fret of the high E (1319 Hz).
pub const MAX_HZ: f32 = 1500.0;
/// Rate the estimate runs at (approximately: the input is averaged in whole steps).
const WORK_RATE: u32 = 24_000;
/// Integration window, s. Two periods of the lowest pitch would be 71 ms; one is enough
/// with the lag range below, and keeps the reading responsive.
const WINDOW_S: f32 = 0.04;
/// YIN absolute threshold on the cumulative-mean-normalized difference.
const THRESHOLD: f32 = 0.15;
/// Above this best value there is no pitch (noise, a chord, a pick scrape).
const NO_PITCH: f32 = 0.35;
/// Below this RMS the input is silence or hum (about −50 dBFS).
const MIN_RMS: f32 = 0.003;

/// Samples (at the input rate) the tuner needs: window plus the longest period.
pub fn history_len(rate: u32) -> usize {
    let step = decimation(rate);
    let r = rate as f32 / step as f32;
    ((WINDOW_S * r) as usize + (r / MIN_HZ) as usize + 2) * step
}

fn decimation(rate: u32) -> usize {
    (rate / WORK_RATE).max(1) as usize
}

/// Pitch of the newest samples in `x` (mono, at `rate`), or `None` for silence or no clear pitch.
pub fn detect(x: &[f32], rate: u32) -> Option<Pitch> {
    let step = decimation(rate);
    let r = rate as f32 / step as f32;
    let y: Vec<f32> = x
        .chunks_exact(step)
        .map(|c| c.iter().sum::<f32>() / step as f32)
        .collect();
    let w = (WINDOW_S * r) as usize;
    let tau_max = (r / MIN_HZ) as usize + 1;
    let tau_min = ((r / MAX_HZ) as usize).max(2);
    if y.len() < w + tau_max + 1 {
        return None;
    }
    let y = &y[y.len() - (w + tau_max)..];
    let tau_max = tau_max - 1;
    let rms = (y[..w].iter().map(|v| v * v).sum::<f32>() / w as f32).sqrt();
    if rms < MIN_RMS {
        return None;
    }

    // Difference function and its cumulative mean normalization.
    let mut d = vec![0f32; tau_max + 1];
    for (tau, dv) in d.iter_mut().enumerate().skip(1) {
        let mut s = 0f32;
        for j in 0..w {
            let e = y[j] - y[j + tau];
            s += e * e;
        }
        *dv = s;
    }
    let mut dn = vec![1f32; tau_max + 1];
    let mut run = 0f32;
    for tau in 1..=tau_max {
        run += d[tau];
        dn[tau] = if run > 0.0 {
            d[tau] * tau as f32 / run
        } else {
            1.0
        };
    }

    // First dip under the threshold, followed down to its bottom; else the global minimum.
    let mut best = None;
    let mut tau = tau_min;
    while tau < tau_max {
        if dn[tau] < THRESHOLD {
            while tau + 1 < tau_max && dn[tau + 1] < dn[tau] {
                tau += 1;
            }
            best = Some(tau);
            break;
        }
        tau += 1;
    }
    let tau = match best {
        Some(t) => t,
        None => {
            let t = (tau_min..tau_max).min_by(|&a, &b| dn[a].total_cmp(&dn[b]))?;
            if dn[t] > NO_PITCH {
                return None;
            }
            t
        }
    };
    // Refine at the input rate: the raw difference around the coarse period, then a parabola
    // through its three lowest points. At 24 kHz alone a high E's period is only ~18 samples.
    let full = &x[x.len() - (w + tau_max) * step..];
    let wf = w * step;
    let centre = tau * step;
    let lo = centre.saturating_sub(step + 1).max(1);
    let hi = (centre + step + 1).min(tau_max * step - 1);
    let diff = |t: usize| -> f32 {
        let mut s = 0f32;
        for j in 0..wf {
            let e = full[j] - full[j + t];
            s += e * e;
        }
        s
    };
    let ds: Vec<f32> = (lo..=hi + 1).map(diff).collect();
    let mut k = 1;
    for i in 1..ds.len() - 1 {
        if ds[i] < ds[k] {
            k = i;
        }
    }
    let (a, b, c) = (ds[k - 1], ds[k], ds[k + 1]);
    let den = a - 2.0 * b + c;
    let shift = if den.abs() > 1e-12 {
        (0.5 * (a - c) / den).clamp(-1.0, 1.0)
    } else {
        0.0
    };
    let period = (lo + k) as f32 + shift;
    Some(Pitch {
        hz: rate as f32 / period,
        clarity: (1.0 - dn[tau]).clamp(0.0, 1.0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    fn cents(a: f32, b: f32) -> f32 {
        1200.0 * (a / b).log2()
    }

    /// A plucked-string-like tone: harmonics falling off as 1/k, fundamental weaker than the 2nd.
    fn string_tone(hz: f32, rate: u32, secs: f32) -> Vec<f32> {
        let n = (rate as f32 * secs) as usize;
        (0..n)
            .map(|i| {
                let t = i as f32 / rate as f32;
                let mut s = 0.25 * (TAU * hz * t).sin();
                for k in 2..8 {
                    s += 0.4 / k as f32 * (TAU * hz * k as f32 * t + k as f32).sin();
                }
                0.3 * s
            })
            .collect()
    }

    #[test]
    fn guitar_and_bass_open_strings_within_a_cent() {
        for &rate in &[44_100u32, 48_000, 96_000] {
            for &hz in &[
                30.87f32, 41.2, 82.41, 110.0, 146.83, 196.0, 246.94, 329.63, 659.26, 1318.5,
            ] {
                let x = string_tone(hz, rate, 0.2);
                let p = detect(&x[x.len() - history_len(rate)..], rate).expect("pitch");
                assert!(
                    cents(p.hz, hz).abs() < 1.0,
                    "{rate} Hz rate, {hz} Hz: got {} ({} cents)",
                    p.hz,
                    cents(p.hz, hz)
                );
                assert!(p.clarity > 0.9, "{hz}: clarity {}", p.clarity);
            }
        }
    }

    #[test]
    fn slightly_flat_string_reads_flat() {
        let hz = 110.0 * 2f32.powf(-7.0 / 1200.0);
        let x = string_tone(hz, 48_000, 0.2);
        let p = detect(&x, 48_000).unwrap();
        assert!(
            (cents(p.hz, 110.0) + 7.0).abs() < 1.0,
            "{}",
            cents(p.hz, 110.0)
        );
    }

    #[test]
    fn silence_and_noise_have_no_pitch() {
        assert_eq!(detect(&vec![0.0; 8000], 48_000), None);
        let mut seed = 1u32;
        let noise: Vec<f32> = (0..8000)
            .map(|_| {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (seed >> 8) as f32 / (1u32 << 24) as f32 - 0.5
            })
            .collect();
        assert_eq!(detect(&noise, 48_000), None);
        assert_eq!(detect(&[0.1; 10], 48_000), None);
    }
}
