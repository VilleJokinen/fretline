//! Audio input capture for recorded takes (docs/16, ADR-0010).
//!
//! Rust only captures: the input stream runs on its own thread (a cpal
//! `Stream` is not `Send` on every platform), the audio callback pushes mono
//! f32 samples and one timestamp per buffer into lock-free ring buffers, and
//! the stream thread drains them, meters them and, between `begin` and `end`,
//! keeps them in memory. Timing math, trimming, resampling and WAV encoding
//! happen in the UI (apps/desktop/src/recording/).

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, InputCallbackInfo, Sample, SampleFormat, SizedSample};
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Milliseconds on the recorder's clock: time since the first call. The UI maps
/// it to `performance.now()` with round trips through `audio_clock_now`.
pub fn clock_ms_at(t: Instant) -> f64 {
    static EPOCH: OnceLock<Instant> = OnceLock::new();
    let epoch = *EPOCH.get_or_init(Instant::now);
    if t >= epoch {
        t.duration_since(epoch).as_secs_f64() * 1000.0
    } else {
        -(epoch.duration_since(t).as_secs_f64() * 1000.0)
    }
}

pub fn clock_ms() -> f64 {
    clock_ms_at(Instant::now())
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InputDevice {
    /// cpal device id (`host:device`), stable across runs.
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub channels: u16,
    pub sample_rate: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OpenedInput {
    pub id: String,
    pub name: String,
    pub sample_rate: u32,
    pub channels: u16,
    /// The device's sample format, e.g. `f32` or `i16` (Report a problem, docs/29).
    pub format: String,
}

/// What a recording run captured, without the samples (fetched separately as raw bytes).
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct RecordingInfo {
    pub frames: u64,
    pub sample_rate: u32,
    /// Samples lost because the stream thread fell behind (timing after a gap is wrong).
    pub overruns: u64,
    /// `[frame index of the buffer's first frame, recorder clock ms when it was captured]`,
    /// one per input buffer, for the line fit in the UI.
    pub stamps: Vec<[f64; 2]>,
    pub began_at_ms: f64,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Level {
    /// Peak absolute sample value since the last report, 0..1 (can exceed 1 for float inputs).
    pub peak: f32,
    pub rms: f32,
    /// Tuner reading of the newest input, when it has a clear single pitch (pitch.rs).
    pub pitch: Option<crate::pitch::Pitch>,
}

/// Which input channel(s) make the mono take.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChannelPick {
    Mix,
    Index(u16),
}

impl ChannelPick {
    pub fn parse(s: &str) -> Self {
        match s {
            "left" => ChannelPick::Index(0),
            "right" => ChannelPick::Index(1),
            _ => ChannelPick::Mix,
        }
    }
}

/// Interleaved frames to mono. A channel index past the device's channels falls back to the mix.
pub fn to_mono<T: Sample>(data: &[T], channels: usize, pick: ChannelPick, out: &mut Vec<f32>)
where
    f32: FromSample<T>,
{
    let channels = channels.max(1);
    out.clear();
    match pick {
        ChannelPick::Index(i) if (i as usize) < channels => {
            out.extend(
                data.chunks_exact(channels)
                    .map(|f| f32::from_sample(f[i as usize])),
            );
        }
        _ => {
            let scale = 1.0 / channels as f32;
            out.extend(
                data.chunks_exact(channels)
                    .map(|f| f.iter().map(|s| f32::from_sample(*s)).sum::<f32>() * scale),
            );
        }
    }
}

pub fn level(samples: &[f32]) -> Level {
    if samples.is_empty() {
        return Level {
            peak: 0.0,
            rms: 0.0,
            pitch: None,
        };
    }
    let mut peak = 0f32;
    let mut sum = 0f64;
    for &s in samples {
        peak = peak.max(s.abs());
        sum += (s as f64) * (s as f64);
    }
    Level {
        peak,
        rms: (sum / samples.len() as f64).sqrt() as f32,
        pitch: None,
    }
}

pub fn list_inputs() -> Result<Vec<InputDevice>, String> {
    let host = cpal::default_host();
    let default_id = host
        .default_input_device()
        .and_then(|d| d.id().ok())
        .map(|id| id.to_string());
    let devices = host.input_devices().map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for d in devices {
        let Ok(id) = d.id() else { continue };
        let id = id.to_string();
        let Ok(cfg) = d.default_input_config() else {
            continue;
        };
        let name = d
            .description()
            .map(|x| x.name().to_string())
            .unwrap_or_else(|_| id.clone());
        out.push(InputDevice {
            is_default: default_id.as_deref() == Some(id.as_str()),
            id,
            name,
            channels: cfg.channels(),
            sample_rate: cfg.sample_rate(),
        });
    }
    Ok(out)
}

enum Cmd {
    Begin(Sender<f64>),
    End(Sender<(RecordingInfo, Vec<f32>)>),
    Close,
}

struct Running {
    tx: Sender<Cmd>,
    thread: JoinHandle<()>,
}

/// The open input, if any. Commands are serialized through its mutex.
#[derive(Default)]
pub struct Recorder {
    running: Mutex<Option<Running>>,
    /// Samples of the last finished recording, handed to the UI once.
    last: Mutex<Option<Vec<f32>>>,
}

pub type LevelSink = Arc<dyn Fn(Level) + Send + Sync>;
pub type ErrorSink = Arc<dyn Fn(String) + Send + Sync>;

impl Recorder {
    /// Open `device` (or the default input), replacing any open input. Metering starts at once.
    pub fn open(
        &self,
        device: Option<&str>,
        pick: ChannelPick,
        on_level: LevelSink,
        on_error: ErrorSink,
    ) -> Result<OpenedInput, String> {
        self.close();
        let (tx, rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::channel();
        let device = device.map(str::to_string);
        let thread = std::thread::Builder::new()
            .name("fretline-recorder".into())
            .spawn(move || run_stream(device, pick, rx, ready_tx, on_level, on_error))
            .map_err(|e| e.to_string())?;
        let info = ready_rx
            .recv_timeout(Duration::from_secs(10))
            .map_err(|_| "the input device did not start".to_string())??;
        *self.running.lock().map_err(|e| e.to_string())? = Some(Running { tx, thread });
        Ok(info)
    }

    pub fn close(&self) {
        let running = self.running.lock().ok().and_then(|mut r| r.take());
        if let Some(r) = running {
            let _ = r.tx.send(Cmd::Close);
            let _ = r.thread.join();
        }
    }

    /// Start keeping samples. Returns the recorder clock time when it began.
    pub fn begin(&self) -> Result<f64, String> {
        let guard = self.running.lock().map_err(|e| e.to_string())?;
        let r = guard.as_ref().ok_or("no input is open")?;
        let (tx, rx) = mpsc::channel();
        r.tx.send(Cmd::Begin(tx)).map_err(|_| "the input stopped")?;
        rx.recv_timeout(Duration::from_secs(2))
            .map_err(|_| "the input did not respond".to_string())
    }

    /// Stop keeping samples. The samples wait in `take_samples`.
    pub fn end(&self) -> Result<RecordingInfo, String> {
        let guard = self.running.lock().map_err(|e| e.to_string())?;
        let r = guard.as_ref().ok_or("no input is open")?;
        let (tx, rx) = mpsc::channel();
        r.tx.send(Cmd::End(tx)).map_err(|_| "the input stopped")?;
        let (info, samples) = rx
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| "the input did not respond".to_string())?;
        *self.last.lock().map_err(|e| e.to_string())? = Some(samples);
        Ok(info)
    }

    /// The last recording's samples as little-endian f32 bytes (empty if already taken).
    pub fn take_samples(&self) -> Vec<u8> {
        let samples = self.last.lock().ok().and_then(|mut l| l.take());
        samples.map(|s| f32_bytes(&s)).unwrap_or_default()
    }
}

pub fn f32_bytes(samples: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(samples.len() * 4);
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

/// Ring buffer for 2 s of audio at 192 kHz: the stream thread drains every few ms.
const RING: usize = 192_000 * 2;
const STAMP_RING: usize = 4096;
const LEVEL_EVERY: Duration = Duration::from_millis(50);

fn find_device(id: Option<&str>) -> Result<cpal::Device, String> {
    let host = cpal::default_host();
    match id {
        Some(id) => {
            let parsed = id.parse().map_err(|e: cpal::Error| e.to_string())?;
            host.device_by_id(&parsed)
                .ok_or_else(|| "that input device is not connected".to_string())
        }
        None => host
            .default_input_device()
            .ok_or_else(|| "no input device found".to_string()),
    }
}

/// A recording in progress on the stream thread.
#[derive(Default)]
struct Take {
    samples: Vec<f32>,
    stamps: Vec<[f64; 2]>,
    /// Frames drained before `begin`: stamps are made relative to it.
    first_frame: u64,
    began_at_ms: f64,
    overruns_at_begin: u64,
}

fn run_stream(
    device: Option<String>,
    pick: ChannelPick,
    rx: Receiver<Cmd>,
    ready: Sender<Result<OpenedInput, String>>,
    on_level: LevelSink,
    on_error: ErrorSink,
) {
    let (mut samples_rx, mut stamps_rx, overruns, stream, info) =
        match build(device.as_deref(), pick, on_error) {
            Ok(x) => x,
            Err(e) => {
                let _ = ready.send(Err(e));
                return;
            }
        };
    if let Err(e) = stream.play() {
        let _ = ready.send(Err(e.to_string()));
        return;
    }
    let _ = ready.send(Ok(info.clone()));

    let mut recording: Option<Take> = None;
    let mut meter: Vec<f32> = Vec::with_capacity(4096);
    // Newest input for the tuner, kept between one and two tuner windows long.
    let tune_len = crate::pitch::history_len(info.sample_rate);
    let mut tune: Vec<f32> = Vec::with_capacity(2 * tune_len);
    let mut last_level = Instant::now();
    let mut total_frames: u64 = 0;
    loop {
        // Drain what the callback produced.
        let n = samples_rx.slots();
        if n > 0 {
            if let Ok(chunk) = samples_rx.read_chunk(n) {
                let (a, b) = chunk.as_slices();
                meter.extend_from_slice(a);
                meter.extend_from_slice(b);
                tune.extend_from_slice(a);
                tune.extend_from_slice(b);
                if tune.len() > 2 * tune_len {
                    tune.drain(..tune.len() - tune_len);
                }
                if let Some(t) = recording.as_mut() {
                    t.samples.extend_from_slice(a);
                    t.samples.extend_from_slice(b);
                }
                chunk.commit_all();
            }
            total_frames += n as u64;
        }
        while let Ok(stamp) = stamps_rx.pop() {
            if let Some(t) = recording.as_mut() {
                if stamp[0] >= t.first_frame as f64 {
                    t.stamps.push([stamp[0] - t.first_frame as f64, stamp[1]]);
                }
            }
        }
        if last_level.elapsed() >= LEVEL_EVERY {
            let mut l = level(&meter);
            if tune.len() >= tune_len {
                l.pitch = crate::pitch::detect(&tune[tune.len() - tune_len..], info.sample_rate);
            }
            on_level(l);
            meter.clear();
            last_level = Instant::now();
        }
        match rx.recv_timeout(Duration::from_millis(5)) {
            Ok(Cmd::Begin(reply)) => {
                let at = clock_ms();
                recording = Some(Take {
                    samples: Vec::with_capacity(info.sample_rate as usize * 60),
                    stamps: Vec::new(),
                    first_frame: total_frames,
                    began_at_ms: at,
                    overruns_at_begin: overruns.load(Ordering::Relaxed),
                });
                let _ = reply.send(at);
            }
            Ok(Cmd::End(reply)) => {
                let t = recording.take().unwrap_or_default();
                let info = RecordingInfo {
                    frames: t.samples.len() as u64,
                    sample_rate: info.sample_rate,
                    overruns: overruns.load(Ordering::Relaxed) - t.overruns_at_begin,
                    stamps: t.stamps,
                    began_at_ms: t.began_at_ms,
                };
                let _ = reply.send((info, t.samples));
            }
            Ok(Cmd::Close) | Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
    drop(stream);
}

type Built = (
    rtrb::Consumer<f32>,
    rtrb::Consumer<[f64; 2]>,
    Arc<AtomicU64>,
    cpal::Stream,
    OpenedInput,
);

fn build(device: Option<&str>, pick: ChannelPick, on_error: ErrorSink) -> Result<Built, String> {
    let device = find_device(device)?;
    let supported = device.default_input_config().map_err(|e| e.to_string())?;
    let id = device.id().map(|i| i.to_string()).unwrap_or_default();
    let name = device
        .description()
        .map(|x| x.name().to_string())
        .unwrap_or_else(|_| id.clone());
    let info = OpenedInput {
        id,
        name,
        sample_rate: supported.sample_rate(),
        channels: supported.channels(),
        format: supported.sample_format().to_string(),
    };
    let (prod, cons) = rtrb::RingBuffer::<f32>::new(RING);
    let (stamp_prod, stamp_cons) = rtrb::RingBuffer::<[f64; 2]>::new(STAMP_RING);
    let overruns = Arc::new(AtomicU64::new(0));
    let config: cpal::StreamConfig = supported.config();
    let channels = config.channels as usize;
    let err = move |e: cpal::Error| on_error(e.to_string());
    let state = Callback {
        prod,
        stamp_prod,
        overruns: overruns.clone(),
        frames: 0,
        channels,
        pick,
        mono: Vec::with_capacity(8192),
    };
    let stream = match supported.sample_format() {
        SampleFormat::F32 => build_typed::<f32>(&device, config, state, err),
        SampleFormat::I16 => build_typed::<i16>(&device, config, state, err),
        SampleFormat::I32 => build_typed::<i32>(&device, config, state, err),
        SampleFormat::U16 => build_typed::<u16>(&device, config, state, err),
        SampleFormat::I8 => build_typed::<i8>(&device, config, state, err),
        SampleFormat::U8 => build_typed::<u8>(&device, config, state, err),
        SampleFormat::F64 => build_typed::<f64>(&device, config, state, err),
        other => return Err(format!("unsupported input sample format {other}")),
    }?;
    Ok((cons, stamp_cons, overruns, stream, info))
}

struct Callback {
    prod: rtrb::Producer<f32>,
    stamp_prod: rtrb::Producer<[f64; 2]>,
    overruns: Arc<AtomicU64>,
    frames: u64,
    channels: usize,
    pick: ChannelPick,
    mono: Vec<f32>,
}

impl Callback {
    fn process<T: Sample>(&mut self, data: &[T], info: &InputCallbackInfo)
    where
        f32: FromSample<T>,
    {
        let now = Instant::now();
        let ts = info.timestamp();
        // How long ago the buffer's first frame was captured, on the stream's clock.
        let age = ts
            .callback
            .checked_duration_since(ts.capture)
            .unwrap_or_default();
        let captured = now.checked_sub(age).unwrap_or(now);
        to_mono(data, self.channels, self.pick, &mut self.mono);
        let _ = self
            .stamp_prod
            .push([self.frames as f64, clock_ms_at(captured)]);
        let n = self.mono.len();
        match self.prod.write_chunk_uninit(n) {
            Ok(chunk) => {
                chunk.fill_from_iter(self.mono.iter().copied());
            }
            Err(_) => {
                self.overruns.fetch_add(n as u64, Ordering::Relaxed);
            }
        }
        self.frames += n as u64;
    }
}

fn build_typed<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    mut state: Callback,
    err: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<cpal::Stream, String>
where
    T: SizedSample + Send + 'static,
    f32: FromSample<T>,
{
    device
        .build_input_stream::<T, _, _>(
            config,
            move |data: &[T], info: &InputCallbackInfo| state.process(data, info),
            err,
            None,
        )
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mono_mix_and_pick() {
        let data = [0.5f32, -0.5, 1.0, 0.0];
        let mut out = Vec::new();
        to_mono(&data, 2, ChannelPick::Mix, &mut out);
        assert_eq!(out, vec![0.0, 0.5]);
        to_mono(&data, 2, ChannelPick::Index(1), &mut out);
        assert_eq!(out, vec![-0.5, 0.0]);
        // A channel the device doesn't have falls back to the mix.
        to_mono(&data, 1, ChannelPick::Index(1), &mut out);
        assert_eq!(out, vec![0.5, -0.5, 1.0, 0.0]);
    }

    #[test]
    fn mono_from_ints() {
        let data = [i16::MAX, i16::MIN];
        let mut out = Vec::new();
        to_mono(&data, 1, ChannelPick::Mix, &mut out);
        assert!((out[0] - 1.0).abs() < 1e-3 && (out[1] + 1.0).abs() < 1e-3);
    }

    #[test]
    fn channel_pick_parse() {
        assert_eq!(ChannelPick::parse("left"), ChannelPick::Index(0));
        assert_eq!(ChannelPick::parse("right"), ChannelPick::Index(1));
        assert_eq!(ChannelPick::parse("mix"), ChannelPick::Mix);
        assert_eq!(ChannelPick::parse("?"), ChannelPick::Mix);
    }

    #[test]
    fn levels() {
        let l = level(&[0.0, 0.5, -1.0, 0.5]);
        assert_eq!(l.peak, 1.0);
        assert!((l.rms - (1.5f32 / 4.0).sqrt()).abs() < 1e-6);
        assert_eq!(level(&[]).peak, 0.0);
    }

    #[test]
    fn clock_is_monotonic_and_signed() {
        let a = clock_ms();
        let b = clock_ms();
        assert!(b >= a);
        let earlier = Instant::now() - Duration::from_secs(3600);
        assert!(clock_ms_at(earlier) < a);
    }

    #[test]
    fn f32_le() {
        assert_eq!(f32_bytes(&[1.0]), 1.0f32.to_le_bytes().to_vec());
    }

    #[test]
    fn samples_are_handed_over_once() {
        let r = Recorder::default();
        *r.last.lock().unwrap() = Some(vec![0.25]);
        assert_eq!(r.take_samples().len(), 4);
        assert!(r.take_samples().is_empty());
        assert!(r.begin().is_err());
    }
}
