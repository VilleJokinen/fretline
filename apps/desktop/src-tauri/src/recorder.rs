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
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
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
    /// The device's sample format, e.g. `f32` or `i16` (Report a problem, docs/30).
    pub format: String,
    /// The input channel the take is made of (0-based), or None when the channels are mixed.
    /// Differs from the one asked for when the device doesn't have it.
    pub channel: Option<u16>,
    /// The device's own default format could not be used and this one was picked instead.
    pub fallback: bool,
}

/// What went wrong with an open input, for the UI to recover or explain (docs/16#when-the-input-fails).
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FaultKind {
    /// Unplugged, switched off or disabled.
    DeviceLost,
    /// Another app holds the device (exclusive mode).
    Busy,
    /// The stream must be rebuilt: the default device changed, or Windows reset the audio engine.
    Invalidated,
    /// No audio has arrived for a while, without an error.
    Stalled,
    /// Audio arrives again after `Stalled`.
    Resumed,
    /// The OS refused access (Windows microphone privacy settings).
    Permission,
    /// A dropout (buffer over- or underrun): counted, the take stays usable.
    Glitch,
    /// Harmless notices (rerouted, real-time priority refused): logged only.
    Notice,
    Other,
}

impl FaultKind {
    pub fn code(self) -> &'static str {
        match self {
            FaultKind::DeviceLost => "deviceLost",
            FaultKind::Busy => "busy",
            FaultKind::Invalidated => "invalidated",
            FaultKind::Stalled => "stalled",
            FaultKind::Resumed => "resumed",
            FaultKind::Permission => "permission",
            FaultKind::Glitch => "glitch",
            FaultKind::Notice => "notice",
            FaultKind::Other => "other",
        }
    }
}

pub fn classify(kind: cpal::ErrorKind) -> FaultKind {
    use cpal::ErrorKind as K;
    match kind {
        K::DeviceNotAvailable | K::HostUnavailable => FaultKind::DeviceLost,
        K::DeviceBusy => FaultKind::Busy,
        K::StreamInvalidated => FaultKind::Invalidated,
        K::PermissionDenied => FaultKind::Permission,
        K::Xrun => FaultKind::Glitch,
        K::DeviceChanged | K::RealtimeDenied => FaultKind::Notice,
        _ => FaultKind::Other,
    }
}

/// An error from opening an input, as `"<kind>: <message>"` so the UI can tell the cases apart.
pub fn open_error(kind: FaultKind, message: impl std::fmt::Display) -> String {
    format!("{}: {message}", kind.code())
}

fn cpal_error(e: &cpal::Error) -> String {
    open_error(classify(e.kind()), e)
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Fault {
    pub kind: FaultKind,
    pub message: String,
    /// Recorder clock ms.
    pub at_ms: f64,
}

/// What a recording run captured, without the samples (fetched separately as raw bytes).
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct RecordingInfo {
    pub frames: u64,
    pub sample_rate: u32,
    /// Samples lost because the stream thread fell behind. The stamps show the gap, and the UI
    /// fills it with silence so the timing after it stays right.
    pub overruns: u64,
    /// Dropouts the driver reported (WASAPI data discontinuities) during the recording.
    pub glitches: u64,
    /// `[frame index of the buffer's first frame, recorder clock ms when it was captured]`,
    /// one per input buffer, for the line fit in the UI.
    pub stamps: Vec<[f64; 2]>,
    pub began_at_ms: f64,
    /// All of it is in the spool too. If not (a full disk), the UI has the only whole copy.
    pub spooled: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Level {
    /// Peak absolute sample value since the last report, 0..1 (can exceed 1 for float inputs).
    pub peak: f32,
    pub rms: f32,
    /// Tuner reading of the newest input, when it has a clear single pitch (pitch.rs).
    pub pitch: Option<crate::pitch::Pitch>,
    /// Peak of each of the device's inputs (the first `METER_CHANNELS`), before the channel pick:
    /// shows which input the guitar is on.
    pub channels: Vec<f32>,
}

/// Inputs metered one by one; a 32-in interface shows its first 16.
pub const METER_CHANNELS: usize = 16;

/// Per-input peaks shared between the audio callback and the stream thread. Non-negative f32
/// bit patterns sort like the numbers, so `fetch_max` on the bits keeps the peak lock-free.
#[derive(Default)]
pub struct ChannelPeaks([AtomicU32; METER_CHANNELS]);

impl ChannelPeaks {
    pub fn note<T: Sample>(&self, data: &[T], channels: usize)
    where
        f32: FromSample<T>,
    {
        let n = channels.clamp(1, METER_CHANNELS);
        let mut peaks = [0f32; METER_CHANNELS];
        for frame in data.chunks_exact(channels.max(1)) {
            for (p, s) in peaks.iter_mut().zip(frame.iter()).take(n) {
                let v = f32::from_sample(*s).abs();
                if v > *p && v.is_finite() {
                    *p = v;
                }
            }
        }
        for (a, p) in self.0.iter().zip(peaks.iter()).take(n) {
            a.fetch_max(p.to_bits(), Ordering::Relaxed);
        }
    }

    /// The peaks since the last call, for the first `channels` inputs, and reset them.
    pub fn take(&self, channels: usize) -> Vec<f32> {
        self.0
            .iter()
            .take(channels.min(METER_CHANNELS))
            .map(|a| f32::from_bits(a.swap(0, Ordering::Relaxed)))
            .collect()
    }
}

/// Which input channel(s) make the mono take.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChannelPick {
    Mix,
    Index(u16),
}

impl ChannelPick {
    /// `mix`, `left`, `right`, or an input number counted from 1 (`"3"` is the third input).
    pub fn parse(s: &str) -> Self {
        match s {
            "left" => ChannelPick::Index(0),
            "right" => ChannelPick::Index(1),
            n => match n.parse::<u16>() {
                Ok(i) if (1..=256).contains(&i) => ChannelPick::Index(i - 1),
                _ => ChannelPick::Mix,
            },
        }
    }

    /// The channel actually used on a device with `channels` channels (None: the mix).
    pub fn effective(self, channels: u16) -> Option<u16> {
        match self {
            ChannelPick::Index(i) if i < channels => Some(i),
            _ if channels == 1 => Some(0),
            _ => None,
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
            channels: Vec::new(),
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
        channels: Vec::new(),
    }
}

/// One supported input format range, for Report a problem (docs/30).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FormatRange {
    pub channels: u16,
    pub min_rate: u32,
    pub max_rate: u32,
    pub format: String,
}

/// What an input device offers, for Report a problem (docs/30). No ids: on Windows they hold GUIDs
/// that say nothing to support but are unique to the machine.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DeviceReport {
    pub name: String,
    pub is_default: bool,
    /// The default format, e.g. `48000 Hz, 2 ch, f32`, or why there is none.
    pub default: String,
    /// The buffer sizes the driver allows (frames), when it says.
    pub buffer: Option<(u32, u32)>,
    pub formats: Vec<FormatRange>,
    /// More ranges than are listed.
    pub more: usize,
}

/// Most format ranges listed per device: WASAPI shared mode gives one or two, ASIO and ALSA many.
const REPORT_FORMATS: usize = 12;

/// Merge ranges that differ only in rate into one line each, newest first as the driver lists them.
fn merge_ranges(ranges: Vec<FormatRange>) -> Vec<FormatRange> {
    let mut out: Vec<FormatRange> = Vec::new();
    for r in ranges {
        if let Some(m) = out.iter_mut().find(|m| m.channels == r.channels && m.format == r.format) {
            m.min_rate = m.min_rate.min(r.min_rate);
            m.max_rate = m.max_rate.max(r.max_rate);
        } else {
            out.push(r);
        }
    }
    out
}

/// Every input device with its formats (Report a problem).
pub fn report_inputs() -> Result<Vec<DeviceReport>, String> {
    let host = cpal::default_host();
    let default_id = host
        .default_input_device()
        .and_then(|d| d.id().ok())
        .map(|id| id.to_string());
    let devices = host.input_devices().map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for d in devices {
        let id = d.id().ok().map(|id| id.to_string());
        let name = d
            .description()
            .map(|x| x.name().to_string())
            .unwrap_or_else(|_| "(no name)".into());
        let (default, buffer) = match d.default_input_config() {
            Ok(c) => (
                format!("{} Hz, {} ch, {}", c.sample_rate(), c.channels(), c.sample_format()),
                match c.buffer_size() {
                    cpal::SupportedBufferSize::Range { min, max } => Some((*min, *max)),
                    cpal::SupportedBufferSize::Unknown => None,
                },
            ),
            Err(e) => (format!("none ({e})"), None),
        };
        let ranges = match d.supported_input_configs() {
            Ok(it) => merge_ranges(
                it.map(|r| FormatRange {
                    channels: r.channels(),
                    min_rate: r.min_sample_rate(),
                    max_rate: r.max_sample_rate(),
                    format: r.sample_format().to_string(),
                })
                .collect(),
            ),
            Err(_) => Vec::new(),
        };
        let more = ranges.len().saturating_sub(REPORT_FORMATS);
        out.push(DeviceReport {
            is_default: id.is_some() && id == default_id,
            name,
            default,
            buffer,
            formats: ranges.into_iter().take(REPORT_FORMATS).collect(),
            more,
        });
    }
    Ok(out)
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
        // A device without a usable default format is still listed (with what else it supports),
        // so it can be picked and the open error explains what is wrong, instead of it vanishing.
        let (channels, sample_rate) = match d.default_input_config() {
            Ok(cfg) => (cfg.channels(), cfg.sample_rate()),
            Err(_) => d
                .supported_input_configs()
                .ok()
                .and_then(|mut it| it.next())
                .map(|r| {
                    (
                        r.channels(),
                        r.max_sample_rate().min(48_000).max(r.min_sample_rate()),
                    )
                })
                .unwrap_or((0, 0)),
        };
        let name = d
            .description()
            .map(|x| x.name().to_string())
            .unwrap_or_else(|_| id.clone());
        out.push(InputDevice {
            is_default: default_id.as_deref() == Some(id.as_str()),
            id,
            name,
            channels,
            sample_rate,
        });
    }
    Ok(out)
}

enum Cmd {
    Begin(Sender<f64>, Option<crate::spool::SpoolWriter>),
    End(Sender<(RecordingInfo, Vec<f32>, Option<crate::spool::SpoolWriter>)>),
    Close,
}

struct Running {
    tx: Sender<Cmd>,
    thread: JoinHandle<()>,
    info: OpenedInput,
}

/// How many stream faults Report a problem shows (docs/30).
const FAULT_LOG: usize = 12;

/// The open input, if any. Commands are serialized through its mutex.
#[derive(Default)]
pub struct Recorder {
    running: Mutex<Option<Running>>,
    /// Goes up with every opening and closing: an opening that a hanging driver held up until after a later one is dropped.
    turn: AtomicU64,
    /// Samples of the last finished recording, handed to the UI once.
    last: Mutex<Option<Vec<f32>>>,
    /// The newest stream faults, oldest first, for Report a problem.
    faults: Arc<Mutex<VecDeque<Fault>>>,
}

fn overtaken() -> String {
    open_error(FaultKind::Other, "the input was closed meanwhile")
}

pub type LevelSink = Arc<dyn Fn(Level) + Send + Sync>;
pub type FaultSink = Arc<dyn Fn(Fault) + Send + Sync>;

/// Where a recording is written as it is captured (spool.rs).
pub struct SpoolTarget {
    pub root: PathBuf,
    pub id: String,
}

impl Recorder {
    /// Open `device` (or the default input), replacing any open input. Metering starts at once.
    pub fn open(
        &self,
        device: Option<&str>,
        pick: ChannelPick,
        on_level: LevelSink,
        on_fault: FaultSink,
    ) -> Result<OpenedInput, String> {
        let turn = self.take_turn();
        self.stop_running();
        if self.turn.load(Ordering::SeqCst) != turn {
            return Err(overtaken());
        }
        let (tx, rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::channel();
        let device = device.map(str::to_string);
        let log = self.faults.clone();
        let sink: FaultSink = Arc::new(move |f: Fault| {
            // Dropouts are counted, not shown one by one; the log keeps one line per kind in a row.
            if let Ok(mut l) = log.lock() {
                let repeat = l
                    .back()
                    .is_some_and(|b| b.kind == f.kind && b.message == f.message);
                if !repeat {
                    if l.len() >= FAULT_LOG {
                        l.pop_front();
                    }
                    l.push_back(f.clone());
                    crate::diag::log(
                        "warn",
                        &format!("audio input: {} ({})", f.message, f.kind.code()),
                    );
                }
            }
            if !matches!(f.kind, FaultKind::Glitch | FaultKind::Notice) {
                on_fault(f);
            }
        });
        let thread = std::thread::Builder::new()
            .name("fretline-recorder".into())
            .spawn(move || run_stream(device, pick, rx, ready_tx, on_level, sink))
            .map_err(|e| e.to_string())?;
        let info = match ready_rx.recv_timeout(Duration::from_secs(10)) {
            Ok(r) => r,
            Err(_) => Err(open_error(
                FaultKind::Stalled,
                "the input device did not start within 10 s",
            )),
        };
        let info = match info {
            Ok(i) => i,
            Err(e) => {
                self.note(FaultKind::Other, &e);
                return Err(e);
            }
        };
        self.keep_running(
            turn,
            Running {
                tx,
                thread,
                info: info.clone(),
            },
        )?;
        Ok(info)
    }

    fn take_turn(&self) -> u64 {
        self.turn.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Make `input` the open one, unless another was opened or all closed since `turn`: then it is closed again, and what is
    /// open, which may be recording, stays.
    fn keep_running(&self, turn: u64, input: Running) -> Result<(), String> {
        let mut running = self.running.lock().map_err(|e| e.to_string())?;
        if self.turn.load(Ordering::SeqCst) != turn {
            // Not waited for: this is the one that hung.
            let _ = input.tx.send(Cmd::Close);
            return Err(overtaken());
        }
        *running = Some(input);
        Ok(())
    }

    /// Add a line to the fault log (an input that failed to open).
    fn note(&self, kind: FaultKind, message: &str) {
        if let Ok(mut l) = self.faults.lock() {
            if l.len() >= FAULT_LOG {
                l.pop_front();
            }
            l.push_back(Fault {
                kind,
                message: message.to_string(),
                at_ms: clock_ms(),
            });
        }
    }

    pub fn close(&self) {
        self.take_turn();
        self.stop_running();
    }

    fn stop_running(&self) {
        let running = self.running.lock().ok().and_then(|mut r| r.take());
        if let Some(r) = running {
            let _ = r.tx.send(Cmd::Close);
            let _ = r.thread.join();
        }
    }

    /// The newest stream faults, oldest first.
    pub fn faults(&self) -> Vec<Fault> {
        self.faults
            .lock()
            .map(|l| l.iter().cloned().collect())
            .unwrap_or_default()
    }

    /// Start keeping samples, and with `spool` also writing them to disk. Returns the recorder
    /// clock time when it began.
    pub fn begin(&self, spool: Option<SpoolTarget>) -> Result<f64, String> {
        let guard = self.running.lock().map_err(|e| e.to_string())?;
        let r = guard.as_ref().ok_or("no input is open")?;
        let writer = match spool {
            Some(s) => {
                match crate::spool::SpoolWriter::create(&s.root, &s.id, r.info.sample_rate) {
                    Ok(w) => Some(w),
                    Err(e) => {
                        // Record anyway: the take is in memory; only the crash copy is missing.
                        crate::diag::log("warn", &format!("no spool for this take: {e}"));
                        None
                    }
                }
            }
            None => None,
        };
        let (tx, rx) = mpsc::channel();
        r.tx.send(Cmd::Begin(tx, writer))
            .map_err(|_| "the input stopped")?;
        rx.recv_timeout(Duration::from_secs(2))
            .map_err(|_| "the input did not respond".to_string())
    }

    /// Stop keeping samples. The samples wait in `take_samples`.
    pub fn end(&self) -> Result<RecordingInfo, String> {
        let (mut info, samples, spool) = {
            let guard = self.running.lock().map_err(|e| e.to_string())?;
            let r = guard.as_ref().ok_or("no input is open")?;
            let (tx, rx) = mpsc::channel();
            r.tx.send(Cmd::End(tx)).map_err(|_| "the input stopped")?;
            rx.recv_timeout(Duration::from_secs(5))
                .map_err(|_| "the input did not respond".to_string())?
        };
        // Everything on disk before the UI may discard the spool.
        info.spooled = spool.is_some_and(|w| w.finish());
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
/// No audio for this long, without an error, and the input counts as stalled.
const STALL_AFTER: Duration = Duration::from_millis(2000);

fn find_device(id: Option<&str>) -> Result<cpal::Device, String> {
    let host = cpal::default_host();
    match id {
        Some(id) => {
            let parsed = id
                .parse()
                .map_err(|e: cpal::Error| open_error(FaultKind::DeviceLost, e))?;
            host.device_by_id(&parsed).ok_or_else(|| {
                open_error(FaultKind::DeviceLost, "that input device is not connected")
            })
        }
        None => host
            .default_input_device()
            .ok_or_else(|| open_error(FaultKind::DeviceLost, "no input device found")),
    }
}

/// Notices when an open input stops delivering audio without saying why (a USB hub resetting,
/// a Bluetooth headset switching profile, a driver that hangs) and when it comes back.
#[derive(Debug)]
pub struct Watchdog {
    frames: u64,
    since: Instant,
    stalled: bool,
}

impl Watchdog {
    pub fn new(now: Instant) -> Self {
        Watchdog {
            frames: 0,
            since: now,
            stalled: false,
        }
    }

    /// `Some(true)` when the input just stalled, `Some(false)` when it just came back.
    pub fn check(&mut self, frames: u64, now: Instant) -> Option<bool> {
        if frames != self.frames {
            self.frames = frames;
            self.since = now;
            if self.stalled {
                self.stalled = false;
                return Some(false);
            }
            return None;
        }
        if !self.stalled && now.duration_since(self.since) >= STALL_AFTER {
            self.stalled = true;
            return Some(true);
        }
        None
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
    glitches_at_begin: u64,
    spool: Option<crate::spool::SpoolWriter>,
}

fn run_stream(
    device: Option<String>,
    pick: ChannelPick,
    rx: Receiver<Cmd>,
    ready: Sender<Result<OpenedInput, String>>,
    on_level: LevelSink,
    on_fault: FaultSink,
) {
    let glitches = Arc::new(AtomicU64::new(0));
    let (mut samples_rx, mut stamps_rx, overruns, stream, info, peaks) =
        match build(device.as_deref(), pick, on_fault.clone(), glitches.clone()) {
            Ok(x) => x,
            Err(e) => {
                let _ = ready.send(Err(e));
                return;
            }
        };
    if let Err(e) = stream.play() {
        let _ = ready.send(Err(cpal_error(&e)));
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
    let mut watchdog = Watchdog::new(Instant::now());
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
                    if let Some(w) = &t.spool {
                        w.samples(a);
                        w.samples(b);
                    }
                }
                chunk.commit_all();
            }
            total_frames += n as u64;
        }
        while let Ok(stamp) = stamps_rx.pop() {
            if let Some(t) = recording.as_mut() {
                if stamp[0] >= t.first_frame as f64 {
                    let s = [stamp[0] - t.first_frame as f64, stamp[1]];
                    t.stamps.push(s);
                    if let Some(w) = &t.spool {
                        w.stamp(s);
                    }
                }
            }
        }
        if let Some(stalled) = watchdog.check(total_frames, Instant::now()) {
            on_fault(Fault {
                kind: if stalled {
                    FaultKind::Stalled
                } else {
                    FaultKind::Resumed
                },
                message: if stalled {
                    format!(
                        "no audio from {} for {} s",
                        info.name,
                        STALL_AFTER.as_secs()
                    )
                } else {
                    format!("audio from {} is back", info.name)
                },
                at_ms: clock_ms(),
            });
        }
        if last_level.elapsed() >= LEVEL_EVERY {
            let mut l = level(&meter);
            l.channels = peaks.take(info.channels as usize);
            if tune.len() >= tune_len {
                l.pitch = crate::pitch::detect(&tune[tune.len() - tune_len..], info.sample_rate);
            }
            on_level(l);
            meter.clear();
            last_level = Instant::now();
        }
        match rx.recv_timeout(Duration::from_millis(5)) {
            Ok(Cmd::Begin(reply, spool)) => {
                let at = clock_ms();
                recording = Some(Take {
                    samples: Vec::with_capacity(info.sample_rate as usize * 60),
                    stamps: Vec::new(),
                    first_frame: total_frames,
                    began_at_ms: at,
                    overruns_at_begin: overruns.load(Ordering::Relaxed),
                    glitches_at_begin: glitches.load(Ordering::Relaxed),
                    spool,
                });
                let _ = reply.send(at);
            }
            Ok(Cmd::End(reply)) => {
                let mut t = recording.take().unwrap_or_default();
                let info = RecordingInfo {
                    frames: t.samples.len() as u64,
                    sample_rate: info.sample_rate,
                    overruns: overruns.load(Ordering::Relaxed) - t.overruns_at_begin,
                    glitches: glitches.load(Ordering::Relaxed) - t.glitches_at_begin,
                    stamps: std::mem::take(&mut t.stamps),
                    began_at_ms: t.began_at_ms,
                    spooled: false, // Known once the spool is closed.
                };
                let spool = t.spool.take();
                let _ = reply.send((info, std::mem::take(&mut t.samples), spool));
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
    Arc<ChannelPeaks>,
);

/// A stream format to try: the device's default first, then what else it supports.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Candidate {
    pub rate: u32,
    pub channels: u16,
    pub format: SampleFormat,
}

/// One supported range of a device, as cpal lists them.
#[derive(Clone, Copy, Debug)]
pub struct RangeInfo {
    pub min_rate: u32,
    pub max_rate: u32,
    pub channels: u16,
    pub format: SampleFormat,
}

/// Sample formats the recorder reads, best first; None for ones it can't (DSD).
fn format_rank(f: SampleFormat) -> Option<u8> {
    Some(match f {
        SampleFormat::F32 => 0,
        SampleFormat::I32 => 1,
        SampleFormat::I24 => 2,
        SampleFormat::I16 => 3,
        SampleFormat::F64 => 4,
        SampleFormat::U16 | SampleFormat::U24 | SampleFormat::U32 => 5,
        SampleFormat::I64 | SampleFormat::U64 => 6,
        SampleFormat::I8 | SampleFormat::U8 => 7,
        _ => return None,
    })
}

/// Rates in the order a take wants them: the take rate itself (no resampling), then the usual ones.
const RATE_ORDER: [u32; 6] = [48_000, 44_100, 96_000, 88_200, 192_000, 32_000];

fn pick_rate(r: &RangeInfo) -> Option<u32> {
    RATE_ORDER
        .iter()
        .copied()
        .find(|x| (r.min_rate..=r.max_rate).contains(x))
        .or_else(|| {
            (r.max_rate >= 8_000).then(|| 48_000u32.clamp(r.min_rate.max(8_000), r.max_rate))
        })
}

/// Formats to try, in order, at most 8. The device's default comes first when the recorder can
/// read it; the rest favour float or deep integer samples, 48 kHz, then the default's channel count.
pub fn candidates(default: Option<Candidate>, ranges: &[RangeInfo]) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    if let Some(d) = default {
        if format_rank(d.format).is_some() && d.channels > 0 && d.rate > 0 {
            out.push(d);
        }
    }
    let want_channels = default.map(|d| d.channels).unwrap_or(2);
    let mut rest: Vec<(u8, usize, u16, Candidate)> = ranges
        .iter()
        .filter(|r| r.channels > 0)
        .filter_map(|r| {
            let rank = format_rank(r.format)?;
            let rate = pick_rate(r)?;
            let rate_rank = RATE_ORDER
                .iter()
                .position(|x| *x == rate)
                .unwrap_or(RATE_ORDER.len());
            let ch_dist = r.channels.abs_diff(want_channels);
            Some((
                rank,
                rate_rank,
                ch_dist,
                Candidate {
                    rate,
                    channels: r.channels,
                    format: r.format,
                },
            ))
        })
        .collect();
    rest.sort_by_key(|(rank, rate, ch, _)| (*rate, *rank, *ch));
    for (_, _, _, c) in rest {
        if !out.contains(&c) {
            out.push(c);
        }
    }
    out.truncate(8);
    out
}

fn build(
    device: Option<&str>,
    pick: ChannelPick,
    on_fault: FaultSink,
    glitches: Arc<AtomicU64>,
) -> Result<Built, String> {
    let device = find_device(device)?;
    let default = device.default_input_config();
    let ranges: Vec<RangeInfo> = device
        .supported_input_configs()
        .map(|it| {
            it.map(|r| RangeInfo {
                min_rate: r.min_sample_rate(),
                max_rate: r.max_sample_rate(),
                channels: r.channels(),
                format: r.sample_format(),
            })
            .collect()
        })
        .unwrap_or_default();
    let default_cand = default.as_ref().ok().map(|c| Candidate {
        rate: c.sample_rate(),
        channels: c.channels(),
        format: c.sample_format(),
    });
    let cands = candidates(default_cand, &ranges);
    if cands.is_empty() {
        return Err(match default {
            Err(e) => cpal_error(&e),
            Ok(c) => open_error(
                FaultKind::Other,
                format!(
                    "the input's sample format ({}) is not supported",
                    c.sample_format()
                ),
            ),
        });
    }
    let id = device.id().map(|i| i.to_string()).unwrap_or_default();
    let name = device
        .description()
        .map(|x| x.name().to_string())
        .unwrap_or_else(|_| id.clone());
    let mut first_err: Option<String> = None;
    for (i, c) in cands.iter().enumerate() {
        let info = OpenedInput {
            id: id.clone(),
            name: name.clone(),
            sample_rate: c.rate,
            channels: c.channels,
            format: c.format.to_string(),
            channel: pick.effective(c.channels),
            fallback: i > 0 || default_cand.is_none(),
        };
        let peaks = Arc::new(ChannelPeaks::default());
        match build_one(&device, *c, pick, on_fault.clone(), glitches.clone(), peaks.clone()) {
            Ok((cons, stamp_cons, overruns, stream)) => {
                if let Some(e) = &first_err {
                    crate::diag::log(
                        "warn",
                        &format!(
                            "audio input: default format failed ({e}); using {} Hz {} ch {}",
                            c.rate, c.channels, c.format
                        ),
                    );
                }
                return Ok((cons, stamp_cons, overruns, stream, info, peaks));
            }
            Err(e) => {
                // A missing, busy or forbidden device fails the same way in every format.
                let retry = !matches!(
                    classify(e.kind()),
                    FaultKind::DeviceLost | FaultKind::Busy | FaultKind::Permission
                );
                first_err.get_or_insert_with(|| cpal_error(&e));
                if !retry {
                    break;
                }
            }
        }
    }
    Err(first_err.unwrap_or_else(|| open_error(FaultKind::Other, "the input could not be opened")))
}

type Parts = (
    rtrb::Consumer<f32>,
    rtrb::Consumer<[f64; 2]>,
    Arc<AtomicU64>,
    cpal::Stream,
);

fn build_one(
    device: &cpal::Device,
    c: Candidate,
    pick: ChannelPick,
    on_fault: FaultSink,
    glitches: Arc<AtomicU64>,
    peaks: Arc<ChannelPeaks>,
) -> Result<Parts, cpal::Error> {
    let (prod, cons) = rtrb::RingBuffer::<f32>::new(RING);
    let (stamp_prod, stamp_cons) = rtrb::RingBuffer::<[f64; 2]>::new(STAMP_RING);
    let overruns = Arc::new(AtomicU64::new(0));
    let config = cpal::StreamConfig {
        channels: c.channels,
        sample_rate: c.rate,
        buffer_size: cpal::BufferSize::Default,
    };
    let channels = c.channels as usize;
    let err = move |e: cpal::Error| {
        let kind = classify(e.kind());
        if kind == FaultKind::Glitch {
            glitches.fetch_add(1, Ordering::Relaxed);
        }
        on_fault(Fault {
            kind,
            message: e.to_string(),
            at_ms: clock_ms(),
        });
    };
    let state = Callback {
        prod,
        stamp_prod,
        overruns: overruns.clone(),
        frames: 0,
        channels,
        pick,
        mono: Vec::with_capacity(8192),
        peaks,
    };
    let stream = match c.format {
        SampleFormat::F32 => build_typed::<f32>(device, config, state, err),
        SampleFormat::I16 => build_typed::<i16>(device, config, state, err),
        SampleFormat::I24 => build_typed::<cpal::I24>(device, config, state, err),
        SampleFormat::I32 => build_typed::<i32>(device, config, state, err),
        SampleFormat::I64 => build_typed::<i64>(device, config, state, err),
        SampleFormat::U16 => build_typed::<u16>(device, config, state, err),
        SampleFormat::U24 => build_typed::<cpal::U24>(device, config, state, err),
        SampleFormat::U32 => build_typed::<u32>(device, config, state, err),
        SampleFormat::U64 => build_typed::<u64>(device, config, state, err),
        SampleFormat::I8 => build_typed::<i8>(device, config, state, err),
        SampleFormat::U8 => build_typed::<u8>(device, config, state, err),
        SampleFormat::F64 => build_typed::<f64>(device, config, state, err),
        _ => Err(cpal::Error::with_message(
            cpal::ErrorKind::UnsupportedConfig,
            format!("sample format {}", c.format),
        )),
    }?;
    Ok((cons, stamp_cons, overruns, stream))
}

struct Callback {
    prod: rtrb::Producer<f32>,
    stamp_prod: rtrb::Producer<[f64; 2]>,
    overruns: Arc<AtomicU64>,
    /// Frames written to the ring. A dropped buffer doesn't count, so stamp frame indices always
    /// match sample positions; the time jump in the stamps shows where audio is missing.
    frames: u64,
    channels: usize,
    pick: ChannelPick,
    mono: Vec<f32>,
    peaks: Arc<ChannelPeaks>,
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
        self.peaks.note(data, self.channels);
        let n = self.mono.len();
        match self.prod.write_chunk_uninit(n) {
            Ok(chunk) => {
                let _ = self
                    .stamp_prod
                    .push([self.frames as f64, clock_ms_at(captured)]);
                chunk.fill_from_iter(self.mono.iter().copied());
                self.frames += n as u64;
            }
            Err(_) => {
                self.overruns.fetch_add(n as u64, Ordering::Relaxed);
            }
        }
    }
}

fn build_typed<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    mut state: Callback,
    err: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<cpal::Stream, cpal::Error>
where
    T: SizedSample + Send + 'static,
    f32: FromSample<T>,
{
    device.build_input_stream::<T, _, _>(
        config,
        move |data: &[T], info: &InputCallbackInfo| state.process(data, info),
        err,
        None,
    )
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
        assert_eq!(ChannelPick::parse("1"), ChannelPick::Index(0));
        assert_eq!(ChannelPick::parse("8"), ChannelPick::Index(7));
        assert_eq!(ChannelPick::parse("0"), ChannelPick::Mix);
    }

    #[test]
    fn effective_channel() {
        // Input 2 on a mono device: the one channel there is.
        assert_eq!(ChannelPick::Index(1).effective(1), Some(0));
        assert_eq!(ChannelPick::Mix.effective(1), Some(0));
        assert_eq!(ChannelPick::Index(1).effective(2), Some(1));
        assert_eq!(ChannelPick::Index(5).effective(4), None);
        assert_eq!(ChannelPick::Mix.effective(8), None);
    }

    #[test]
    fn eight_channel_pick() {
        // Input 3 of an 8-in interface.
        let mut data = vec![0f32; 16];
        data[2] = 0.7;
        data[8 + 2] = -0.7;
        let mut out = Vec::new();
        to_mono(&data, 8, ChannelPick::Index(2), &mut out);
        assert_eq!(out, vec![0.7, -0.7]);
    }

    #[test]
    fn mono_from_24_bit() {
        let data = [
            cpal::I24::new(1 << 22).unwrap(),
            cpal::I24::new(-(1 << 22)).unwrap(),
        ];
        let mut out = Vec::new();
        to_mono(&data, 1, ChannelPick::Mix, &mut out);
        assert!((out[0] - 0.5).abs() < 1e-3 && (out[1] + 0.5).abs() < 1e-3);
    }

    #[test]
    fn faults_are_classified() {
        use cpal::ErrorKind as K;
        assert_eq!(classify(K::DeviceNotAvailable), FaultKind::DeviceLost);
        assert_eq!(classify(K::DeviceBusy), FaultKind::Busy);
        assert_eq!(classify(K::StreamInvalidated), FaultKind::Invalidated);
        assert_eq!(classify(K::PermissionDenied), FaultKind::Permission);
        assert_eq!(classify(K::Xrun), FaultKind::Glitch);
        assert_eq!(classify(K::DeviceChanged), FaultKind::Notice);
        assert_eq!(classify(K::BackendError), FaultKind::Other);
        assert_eq!(open_error(FaultKind::Busy, "x"), "busy: x");
        assert_eq!(
            serde_json::to_value(FaultKind::DeviceLost).unwrap(),
            serde_json::json!("deviceLost")
        );
    }

    #[test]
    fn watchdog_reports_a_stall_once_and_the_return() {
        let t0 = Instant::now();
        let mut w = Watchdog::new(t0);
        assert_eq!(w.check(480, t0 + Duration::from_millis(10)), None);
        assert_eq!(w.check(480, t0 + Duration::from_millis(1500)), None);
        assert_eq!(w.check(480, t0 + Duration::from_millis(2100)), Some(true));
        assert_eq!(w.check(480, t0 + Duration::from_millis(5000)), None);
        assert_eq!(w.check(960, t0 + Duration::from_millis(5010)), Some(false));
        assert_eq!(w.check(1440, t0 + Duration::from_millis(5020)), None);
    }

    fn cand(rate: u32, channels: u16, format: SampleFormat) -> Candidate {
        Candidate {
            rate,
            channels,
            format,
        }
    }

    fn range(min: u32, max: u32, channels: u16, format: SampleFormat) -> RangeInfo {
        RangeInfo {
            min_rate: min,
            max_rate: max,
            channels,
            format,
        }
    }

    #[test]
    fn default_format_first_then_48k() {
        let d = cand(44_100, 2, SampleFormat::F32);
        let c = candidates(
            Some(d),
            &[
                range(44_100, 44_100, 2, SampleFormat::F32),
                range(48_000, 48_000, 2, SampleFormat::I16),
                range(48_000, 48_000, 2, SampleFormat::I24),
            ],
        );
        assert_eq!(c[0], d);
        assert_eq!(c[1], cand(48_000, 2, SampleFormat::I24));
        assert_eq!(c[2], cand(48_000, 2, SampleFormat::I16));
        assert_eq!(c.len(), 3);
    }

    #[test]
    fn without_a_default_format_the_ranges_decide() {
        // A driver that reports no default (or a DSD one) still opens.
        let c = candidates(
            Some(cand(48_000, 2, SampleFormat::DsdU8)),
            &[
                range(8_000, 192_000, 1, SampleFormat::I16),
                range(16_000, 16_000, 1, SampleFormat::F32),
            ],
        );
        assert_eq!(c[0], cand(48_000, 1, SampleFormat::I16));
        assert_eq!(c[1], cand(16_000, 1, SampleFormat::F32));
        assert!(candidates(None, &[range(48_000, 48_000, 2, SampleFormat::DsdU8)]).is_empty());
        assert!(candidates(None, &[range(48_000, 48_000, 0, SampleFormat::F32)]).is_empty());
    }

    #[test]
    fn report_ranges_merge_by_channels_and_format() {
        let r = |channels, min_rate, max_rate, format: &str| FormatRange {
            channels,
            min_rate,
            max_rate,
            format: format.into(),
        };
        let merged = merge_ranges(vec![
            r(2, 44_100, 44_100, "i24"),
            r(2, 48_000, 48_000, "i24"),
            r(1, 48_000, 48_000, "i24"),
            r(2, 96_000, 96_000, "i24"),
            r(2, 48_000, 48_000, "f32"),
        ]);
        assert_eq!(
            merged,
            vec![
                r(2, 44_100, 96_000, "i24"),
                r(1, 48_000, 48_000, "i24"),
                r(2, 48_000, 48_000, "f32")
            ]
        );
    }

    #[test]
    fn per_input_peaks() {
        let p = ChannelPeaks::default();
        // Guitar on input 2 of a 2-in interface.
        p.note(&[0.01f32, -0.8, 0.02, 0.5], 2);
        p.note(&[0.0f32, 0.3], 2);
        assert_eq!(p.take(2), vec![0.02, 0.8]);
        assert_eq!(p.take(2), vec![0.0, 0.0]);
        p.note(&[i16::MIN], 1);
        assert!((p.take(1)[0] - 1.0).abs() < 1e-6);
        // Wider than the meter: the first 16 inputs.
        let wide = vec![0.5f32; 32];
        p.note(&wide, 32);
        assert_eq!(p.take(32).len(), METER_CHANNELS);
        p.note(&[f32::NAN], 1);
        assert_eq!(p.take(1), vec![0.0]);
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
        assert!(r.begin(None).is_err());
        assert!(r.end().is_err());
    }

    /// An input as `run_stream` keeps it, without a device: it goes on until it is told to close.
    fn fake(name: &str) -> (Running, mpsc::Receiver<()>) {
        let (tx, rx) = mpsc::channel();
        let (closed, was_closed) = mpsc::channel();
        let thread = std::thread::spawn(move || {
            while let Ok(cmd) = rx.recv() {
                if matches!(cmd, Cmd::Close) {
                    break;
                }
            }
            let _ = closed.send(());
        });
        let info = OpenedInput {
            id: name.into(),
            name: name.into(),
            sample_rate: 48_000,
            channels: 1,
            format: "f32".into(),
            channel: None,
            fallback: false,
        };
        (Running { tx, thread, info }, was_closed)
    }

    #[test]
    fn an_opening_that_hung_does_not_take_over() {
        let r = Recorder::default();
        let open = || {
            let running = r.running.lock().unwrap();
            running.as_ref().map(|x| x.info.name.clone())
        };
        let hung = r.take_turn();
        let next = r.take_turn();
        let (quick, quick_closed) = fake("quick");
        r.keep_running(next, quick).unwrap();
        // It is done after all, with another input open.
        let (slow, slow_closed) = fake("slow");
        assert!(r.keep_running(hung, slow).is_err());
        assert_eq!(open().as_deref(), Some("quick"));
        assert!(slow_closed.recv_timeout(Duration::from_secs(5)).is_ok());
        assert!(quick_closed.try_recv().is_err());
        // Or with everything closed.
        let hung = r.take_turn();
        r.close();
        assert!(quick_closed.recv_timeout(Duration::from_secs(5)).is_ok());
        let (slow, slow_closed) = fake("slow");
        assert!(r.keep_running(hung, slow).is_err());
        assert_eq!(open(), None);
        assert!(slow_closed.recv_timeout(Duration::from_secs(5)).is_ok());
    }
}
