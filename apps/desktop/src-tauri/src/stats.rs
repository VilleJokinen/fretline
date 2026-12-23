//! Practice event logs: `stats/<songId>.jsonl`, append-only (docs/08, docs/09).
//! The app is the only writer. Each append is one `write_all` of whole lines,
//! and readers skip a torn last line, so a crash mid-write loses at most it.
//!
//! Past 5 MB the UI rolls the oldest events into `stats/<songId>.summary.json`
//! (the plan is computed in TypeScript, `planCompaction` in song-core) and asks
//! for the log's head to be dropped. The summary is written first and records
//! the newest event it holds, so a crash before the log is cut double-counts
//! nothing: readers skip log lines at or before it.

use crate::fsutil::{atomic_write, keep_damaged};
use crate::paths::is_valid_id;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Appends and compactions of the same log must not interleave.
static LOCK: Mutex<()> = Mutex::new(());

/// Refuse a single append bigger than this: the UI writes a few lines at a time.
const MAX_APPEND: usize = 64 * 1024;

fn stats_file(root: &Path, id: &str, ext: &str) -> Result<PathBuf, String> {
    if !is_valid_id(id) {
        return Err(format!("invalid song id: {id}"));
    }
    Ok(root.join("stats").join(format!("{id}.{ext}")))
}

fn log_path(root: &Path, id: &str) -> Result<PathBuf, String> {
    stats_file(root, id, "jsonl")
}

fn summary_path(root: &Path, id: &str) -> Result<PathBuf, String> {
    stats_file(root, id, "summary.json")
}

fn lock() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// Every line must be one JSON object; the text must end with a newline.
fn check_lines(text: &str) -> Result<(), String> {
    if text.len() > MAX_APPEND {
        return Err("stats append too large".into());
    }
    if !text.ends_with('\n') {
        return Err("stats lines must end with a newline".into());
    }
    for line in text.lines() {
        match serde_json::from_str::<serde_json::Value>(line) {
            Ok(serde_json::Value::Object(_)) => {}
            _ => return Err("stats line is not a JSON object".into()),
        }
    }
    Ok(())
}

/// Returns the log's size in bytes after the append.
pub fn append(root: &Path, id: &str, text: &str) -> Result<u64, String> {
    let path = log_path(root, id)?;
    check_lines(text)?;
    let _guard = lock();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut f = OpenOptions::new()
        .create(true)
        .read(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    // A crash can leave half a line at the end. New lines written straight after
    // it would join it and be skipped with it.
    if f.seek(SeekFrom::End(0)).map_err(|e| e.to_string())? > 0 {
        let mut last = [0];
        f.seek(SeekFrom::End(-1)).map_err(|e| e.to_string())?;
        f.read_exact(&mut last).map_err(|e| e.to_string())?;
        if last != *b"\n" {
            f.write_all(b"\n").map_err(|e| e.to_string())?;
        }
    }
    f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    f.sync_data().map_err(|e| e.to_string())?;
    f.metadata().map(|m| m.len()).map_err(|e| e.to_string())
}

fn read_text(path: &Path) -> Result<String, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(same_length_text(bytes)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

/// Damaged bytes become `?`, one for one. The UI counts bytes in this text to
/// say how much of the log [`compact`] drops, so the length must not change
/// (`from_utf8_lossy` writes three bytes for one).
fn same_length_text(mut bytes: Vec<u8>) -> String {
    let mut at = 0;
    while let Err(e) = std::str::from_utf8(&bytes[at..]) {
        at += e.valid_up_to();
        bytes[at] = b'?';
    }
    String::from_utf8(bytes).unwrap_or_default()
}

pub fn read(root: &Path, id: &str) -> Result<String, String> {
    read_text(&log_path(root, id)?)
}

pub fn read_summary(root: &Path, id: &str) -> Result<String, String> {
    read_text(&summary_path(root, id)?)
}

/// Write the summary, then drop the first `drop_bytes` of the log, which must
/// end on a line break. Both writes are atomic.
pub fn compact(root: &Path, id: &str, summary: &str, drop_bytes: usize) -> Result<(), String> {
    let log = log_path(root, id)?;
    let sum = summary_path(root, id)?;
    match serde_json::from_str::<serde_json::Value>(summary) {
        Ok(serde_json::Value::Object(_)) => {}
        _ => return Err("stats summary is not a JSON object".into()),
    }
    let _guard = lock();
    let bytes = fs::read(&log).map_err(|e| e.to_string())?;
    if drop_bytes > bytes.len() || (drop_bytes > 0 && bytes[drop_bytes - 1] != b'\n') {
        return Err("stats compaction cut is not at a line start".into());
    }
    // The UI reads a summary that isn't JSON as none, so this one holds only what
    // is still in the log: keep what it replaces.
    if fs::read(&sum).is_ok_and(|old| serde_json::from_slice::<serde_json::Value>(&old).is_err()) {
        keep_damaged(&sum);
    }
    atomic_write(&sum, summary.as_bytes()).map_err(|e| e.to_string())?;
    atomic_write(&log, &bytes[drop_bytes..]).map_err(|e| e.to_string())
}

/// When each song's stats were last written (ms since the epoch), from the
/// files' modification times: one directory scan, no file is read. The log is
/// only appended to while practicing, so this is "last practiced" for the library.
pub fn last_written(root: &Path) -> std::collections::HashMap<String, u64> {
    let mut out = std::collections::HashMap::new();
    let Ok(dir) = fs::read_dir(root.join("stats")) else {
        return out;
    };
    for e in dir.flatten() {
        let Ok(name) = e.file_name().into_string() else {
            continue;
        };
        let Some(id) = name
            .strip_suffix(".jsonl")
            .or_else(|| name.strip_suffix(".summary.json"))
        else {
            continue;
        };
        if !is_valid_id(id) {
            continue;
        }
        let Some(ms) = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
        else {
            continue;
        };
        let at = out.entry(id.to_string()).or_insert(0);
        *at = (*at).max(ms);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_and_reads() {
        let root = std::env::temp_dir().join(format!("fretline-stats-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        crate::paths::ensure_layout(&root).unwrap();
        let id = "01JE8Q7Z3K5V9X2M4N6P8R0T1W";

        assert_eq!(read(&root, id).unwrap(), "");
        append(&root, id, "{\"t\":\"a\",\"e\":\"session_start\"}\n").unwrap();
        append(
            &root,
            id,
            "{\"t\":\"b\",\"e\":\"session_end\",\"playedMs\":1}\n",
        )
        .unwrap();
        assert_eq!(read(&root, id).unwrap().lines().count(), 2);

        assert!(append(&root, "../x", "{}\n").is_err());
        assert!(append(&root, id, "{}").is_err());
        assert!(append(&root, id, "not json\n").is_err());
        assert!(append(&root, id, "[1]\n").is_err());
        assert!(append(&root, id, "{}\n\n").is_err());
        let big = format!("{{\"pad\":\"{}\"}}\n", "x".repeat(MAX_APPEND));
        assert!(append(&root, id, &big).is_err());
        assert_eq!(read(&root, id).unwrap().lines().count(), 2);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn compacts() {
        let root = std::env::temp_dir().join(format!("fretline-compact-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        crate::paths::ensure_layout(&root).unwrap();
        let id = "01JE8Q7Z3K5V9X2M4N6P8R0T1W";
        let a = "{\"t\":\"a\",\"e\":\"session_start\"}\n";
        let b = "{\"t\":\"b\",\"e\":\"session_end\",\"playedMs\":1}\n";
        let size = append(&root, id, &format!("{a}{b}")).unwrap();
        assert_eq!(size as usize, a.len() + b.len());
        assert_eq!(read_summary(&root, id).unwrap(), "");

        // Not at a line start, past the end, or not an object: refused, nothing changes.
        assert!(compact(&root, id, "{}", 3).is_err());
        assert!(compact(&root, id, "{}", 999).is_err());
        assert!(compact(&root, id, "[]", a.len()).is_err());
        assert_eq!(read_summary(&root, id).unwrap(), "");

        compact(&root, id, "{\"v\":1}", a.len()).unwrap();
        assert_eq!(read(&root, id).unwrap(), b);
        assert_eq!(read_summary(&root, id).unwrap(), "{\"v\":1}");
        assert_eq!(append(&root, id, a).unwrap() as usize, a.len() + b.len());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn damaged_logs_and_summaries_lose_no_more_than_was_damaged() {
        let root = std::env::temp_dir().join(format!("fretline-stats-bad-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        crate::paths::ensure_layout(&root).unwrap();
        let id = "01JE8Q7Z3K5V9X2M4N6P8R0T1W";
        let log = log_path(&root, id).unwrap();
        let line = "{\"t\":\"a\",\"e\":\"session_start\",\"s\":\"\u{e4}\"}\n";

        // A crash in the middle of an append, at every byte: later events survive.
        for n in 1..line.len() {
            fs::write(&log, [line.as_bytes(), &line.as_bytes()[..n]].concat()).unwrap();
            append(&root, id, line).unwrap();
            let text = read(&root, id).unwrap();
            assert!(
                text.starts_with(line) && text.ends_with(&format!("\n{line}")),
                "{n}"
            );
            // Offsets counted in the text are offsets in the file.
            assert_eq!(text.len() as u64, fs::metadata(&log).unwrap().len());
        }

        // Bytes that aren't text don't move where the log is cut.
        fs::write(
            &log,
            [b"\xff\xfe\x80\n".as_slice(), line.as_bytes()].concat(),
        )
        .unwrap();
        let cut = read(&root, id).unwrap().find('\n').unwrap() + 1;
        let summary = summary_path(&root, id).unwrap();
        fs::write(&summary, "{\"v\":1,\"days\":{").unwrap();
        compact(&root, id, "{\"v\":1}", cut).unwrap();
        assert_eq!(read(&root, id).unwrap(), line);
        assert_eq!(
            fs::read_to_string(
                root.join("stats")
                    .join(format!("{id}.summary.json.damaged"))
            )
            .unwrap(),
            "{\"v\":1,\"days\":{"
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn last_written_per_song() {
        let root = std::env::temp_dir().join(format!("fretline-stats-last-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("stats")).unwrap();
        append(&root, "A1", "{\"e\":\"x\"}\n").unwrap();
        fs::write(root.join("stats").join("B2.summary.json"), "{}").unwrap();
        fs::write(root.join("stats").join("C3.jsonl.tmp-1"), "").unwrap();
        fs::write(root.join("stats").join("notes.txt"), "").unwrap();
        let last = last_written(&root);
        let mut ids: Vec<_> = last.keys().cloned().collect();
        ids.sort();
        assert_eq!(ids, ["A1", "B2"]);
        assert!(last["A1"] > 1_700_000_000_000);
        fs::remove_dir_all(root).unwrap();
    }
}
