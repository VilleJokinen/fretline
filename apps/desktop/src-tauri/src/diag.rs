//! Diagnostics for Report a problem (docs/30): `logs/app.log` (rotated 2 × 1 MB), `logs/crash.log`
//! (the last 20 Rust panics) and the scrubber that keeps personal data out of both. Everything is
//! scrubbed when written. The UI's scrubber (src/support/scrub.ts) has the same rules; both run
//! test/scrub-cases.json.

use crate::paths::PRODUCT_NAME;
use regex::{Captures, Regex};
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const LOG_MAX: u64 = 1_048_576;
const CRASHES_KEPT: usize = 20;
const CRASH_SEP: &str = "\n----- crash -----\n";
/// How much of the end of app.log the report reads.
const TAIL_BYTES: u64 = 64 * 1024;
const TAIL_LINES: usize = 200;
const BACKTRACE_LINES: usize = 40;
const VERSION: &str = env!("CARGO_PKG_VERSION");

static LOGS: OnceLock<PathBuf> = OnceLock::new();

/// Remember where logs go and install the panic hook. Call once, early in setup.
pub fn init(root: &Path) {
    let _ = fs::create_dir_all(root.join("logs"));
    let _ = LOGS.set(root.join("logs"));
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        record_panic(info);
        prev(info);
    }));
    log("info", &format!("{PRODUCT_NAME} {VERSION} started"));
}

/// One scrubbed line to stderr and `logs/app.log`. Never fails: logging must not break anything.
pub fn log(level: &str, message: &str) {
    let line = format!(
        "{} {} {}",
        iso_time(crate::runtime::now_ms()),
        level.to_uppercase(),
        scrub(message)
    );
    eprintln!("{line}");
    if let Some(dir) = LOGS.get() {
        append_rotating(&dir.join("app.log"), &line);
    }
}

fn append_rotating(file: &Path, line: &str) {
    if fs::metadata(file)
        .map(|m| m.len() > LOG_MAX)
        .unwrap_or(false)
    {
        let old = file.with_extension("1.log");
        let _ = fs::remove_file(&old);
        let _ = fs::rename(file, &old);
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(f, "{line}");
    }
}

fn record_panic(info: &std::panic::PanicHookInfo) {
    let Some(dir) = LOGS.get() else { return };
    let payload = info.payload();
    let message = payload
        .downcast_ref::<&str>()
        .map(|s| s.to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "(no message)".into());
    let at = info
        .location()
        .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
        .unwrap_or_else(|| "unknown location".into());
    let thread = std::thread::current()
        .name()
        .unwrap_or("unnamed")
        .to_string();
    let backtrace = std::backtrace::Backtrace::force_capture().to_string();
    let backtrace: Vec<&str> = backtrace.lines().take(BACKTRACE_LINES).collect();
    let now = crate::runtime::now_ms();
    let text = format!(
        "panicked at {at} on thread '{thread}': {message}\n{}",
        backtrace.join("\n")
    );
    // Release builds abort right after the hook, so write synchronously here.
    write_crash(dir, now, &scrub(&text));
    append_rotating(
        &dir.join("app.log"),
        &format!(
            "{} PANIC {}",
            iso_time(now),
            scrub(&format!("{message} at {at}"))
        ),
    );
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Crash {
    pub at_ms: u64,
    pub version: String,
    pub text: String,
}

fn write_crash(dir: &Path, at_ms: u64, text: &str) {
    let file = dir.join("crash.log");
    let mut crashes = read_crashes(&file);
    crashes.push(Crash {
        at_ms,
        version: VERSION.into(),
        text: text.into(),
    });
    let keep = crashes.len().saturating_sub(CRASHES_KEPT);
    let body: Vec<String> = crashes[keep..]
        .iter()
        .map(|c| {
            format!(
                "{} {} {PRODUCT_NAME} {}\n{}",
                c.at_ms,
                iso_time(c.at_ms),
                c.version,
                c.text
            )
        })
        .collect();
    let _ = fs::create_dir_all(dir);
    let _ = fs::write(&file, body.join(CRASH_SEP));
}

fn read_crashes(file: &Path) -> Vec<Crash> {
    let Ok(s) = fs::read_to_string(file) else {
        return vec![];
    };
    s.split(CRASH_SEP)
        .filter_map(|entry| {
            let (head, text) = entry.split_once('\n').unwrap_or((entry, ""));
            let mut parts = head.split(' ');
            let at_ms = parts.next()?.parse().ok()?;
            let version = head.rsplit(' ').next().unwrap_or("").to_string();
            Some(Crash {
                at_ms,
                version,
                text: text.to_string(),
            })
        })
        .collect()
}

/// The last lines of app.log (from app.1.log too when app.log was just rotated).
fn tail_lines(dir: &Path) -> Vec<String> {
    let mut text = String::new();
    for name in ["app.1.log", "app.log"] {
        if let Ok(mut f) = fs::File::open(dir.join(name)) {
            let len = f.metadata().map(|m| m.len()).unwrap_or(0);
            let from = len.saturating_sub(TAIL_BYTES);
            let _ = f.seek(SeekFrom::Start(from));
            let mut bytes = Vec::new();
            let _ = f.read_to_end(&mut bytes);
            let chunk = String::from_utf8_lossy(&bytes);
            // Starting mid-file: drop the cut-off first line.
            let chunk = if from > 0 {
                chunk.split_once('\n').map_or("", |(_, rest)| rest)
            } else {
                &chunk
            };
            text.push_str(chunk);
            if !text.is_empty() && !text.ends_with('\n') {
                text.push('\n');
            }
        }
    }
    let lines: Vec<&str> = text.lines().collect();
    let from = lines.len().saturating_sub(TAIL_LINES);
    lines[from..].iter().map(|l| l.to_string()).collect()
}

// ── Scrubbing ─────────────────────────────────────────────────────────────

enum To {
    Text(&'static str),
    /// Long opaque runs: replaced unless a ULID or digit-free.
    Opaque,
}

fn rules() -> &'static [(Regex, To)] {
    static RULES: OnceLock<Vec<(Regex, To)>> = OnceLock::new();
    RULES.get_or_init(|| {
        let r = |p: &str| Regex::new(p).expect("scrub pattern");
        vec![
            (
                r(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
                To::Text("<email>"),
            ),
            (
                r(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]+"),
                To::Text("Bearer <token>"),
            ),
            (
                r(r#"(?i)([?&#;](?:i|token|key|code|secret|session|sig|auth)=)[^&#\s"'<>]+"#),
                To::Text("${1}<token>"),
            ),
            (
                r(r#"(?i)("(?:token|key|secret|session|cert|password|authorization)"\s*:\s*")[^"]*""#),
                To::Text("${1}<token>\""),
            ),
            (
                r(r#"(?i)([A-Za-z]:[\\/]+Users[\\/]+)[^\\/"'<>:\r\n]+([\\/])"#),
                To::Text("${1}<user>${2}"),
            ),
            (
                r(r#"(?i)([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"'<>:]+"#),
                To::Text("${1}<user>"),
            ),
            (
                r(r#"(/(?:Users|home)/)[^/\s"'<>:]+"#),
                To::Text("${1}<user>"),
            ),
            (r(r"[A-Za-z0-9_-]{24,}"), To::Opaque),
        ]
    })
}

fn is_ulid(s: &str) -> bool {
    s.len() == 26
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b.is_ascii_uppercase() && !b"ILOU".contains(&b)))
}

/// Remove emails, tokens and user names in paths (docs/30 §3).
pub fn scrub(text: &str) -> String {
    let mut out = text.to_string();
    for (re, to) in rules() {
        out = match to {
            To::Text(t) => re.replace_all(&out, *t).into_owned(),
            To::Opaque => re
                .replace_all(&out, |c: &Captures| {
                    let m = &c[0];
                    if is_ulid(m) || !m.bytes().any(|b| b.is_ascii_digit()) {
                        m.to_string()
                    } else {
                        "<token>".to_string()
                    }
                })
                .into_owned(),
        };
    }
    out
}

/// `2026-12-21T14:02:03Z` from Unix ms, without a date crate.
fn iso_time(ms: u64) -> String {
    let secs = ms / 1000;
    let (days, rem) = (secs / 86_400, secs % 86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

// ── Commands ──────────────────────────────────────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    lines: Vec<String>,
    crashes: Vec<Crash>,
    audio_host: String,
    os: String,
    arch: String,
}

/// A line from the UI (JS errors, console.error/warn). The UI scrubs too; this scrubs again.
#[tauri::command]
pub async fn diag_log(level: String, message: String) {
    let level = match level.as_str() {
        "error" | "warn" | "info" => level,
        _ => "info".into(),
    };
    let _ = tauri::async_runtime::spawn_blocking(move || log(&level, &message)).await;
}

#[tauri::command]
pub async fn diag_read() -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dir = LOGS.get().cloned().unwrap_or_default();
        Snapshot {
            lines: tail_lines(&dir),
            crashes: read_crashes(&dir.join("crash.log")),
            audio_host: cpal::default_host().id().name().to_string(),
            os: std::env::consts::OS.into(),
            arch: std::env::consts::ARCH.into(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn diag_reveal_logs() -> Result<(), String> {
    let dir = LOGS.get().ok_or("logs are not set up")?;
    crate::mcp::reveal(&dir.join("app.log")).map_err(|e| e.to_string())
}

/// Open a prefilled `mailto:` link in the default mail program.
#[tauri::command]
pub fn diag_open_mail(url: String) -> Result<(), String> {
    if !url.starts_with("mailto:") || url.chars().any(|c| c.is_whitespace() || c == '"') {
        return Err("not a mailto link".into());
    }
    #[cfg(windows)]
    let cmd = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &url])
        .spawn();
    #[cfg(target_os = "macos")]
    let cmd = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let cmd = std::process::Command::new("xdg-open").arg(&url).spawn();
    cmd.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        #[serde(rename = "in")]
        input: String,
        out: String,
    }

    fn cases() -> Vec<Case> {
        serde_json::from_str(include_str!("../../test/scrub-cases.json")).unwrap()
    }

    #[test]
    fn shared_scrub_cases() {
        for c in cases() {
            assert_eq!(scrub(&c.input), c.out, "case: {}", c.name);
            assert_eq!(scrub(&c.out), c.out, "idempotent: {}", c.name);
        }
    }

    #[test]
    fn ulids() {
        assert!(is_ulid("01JFQ8Z4V7M2N3P5R6S8T9W0XY"));
        assert!(!is_ulid("01JFQ8Z4V7M2N3P5R6S8T9W0XI"));
        assert!(!is_ulid("01jfq8z4v7m2n3p5r6s8t9w0xy"));
    }

    #[test]
    fn iso_times() {
        assert_eq!(iso_time(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso_time(1_766_325_723_000), "2025-12-21T14:02:03Z");
        assert_eq!(iso_time(951_782_400_000), "2000-02-29T00:00:00Z");
    }

    fn temp_dir(name: &str) -> PathBuf {
        let d =
            std::env::temp_dir().join(format!("fretline-diag-{name}-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn crash_log_keeps_the_last_twenty() {
        let dir = temp_dir("crash");
        for i in 0..25u64 {
            write_crash(&dir, 1000 + i, &format!("panicked at x.rs:{i}\n  0: frame"));
        }
        let crashes = read_crashes(&dir.join("crash.log"));
        assert_eq!(crashes.len(), CRASHES_KEPT);
        assert_eq!(crashes[0].at_ms, 1005);
        assert_eq!(crashes[19].text, "panicked at x.rs:24\n  0: frame");
        assert_eq!(crashes[19].version, VERSION);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn app_log_rotates_and_tail_spans_both_files() {
        let dir = temp_dir("rotate");
        let file = dir.join("app.log");
        fs::write(&file, "x".repeat(LOG_MAX as usize + 1)).unwrap();
        append_rotating(&file, "first after rotation");
        assert!(dir.join("app.1.log").exists());
        assert_eq!(fs::read_to_string(&file).unwrap(), "first after rotation\n");
        let tail = tail_lines(&dir);
        assert_eq!(tail.last().unwrap(), "first after rotation");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn mail_links_only() {
        assert!(diag_open_mail("https://example.com".into()).is_err());
        assert!(diag_open_mail("mailto:a@b.c?body=x y".into()).is_err());
    }
}
