//! Practice event logs: `stats/<songId>.jsonl`, append-only (docs/08, docs/09).
//! The app is the only writer. Each append is one `write_all` of whole lines,
//! and readers skip a torn last line, so a crash mid-write loses at most it.

use crate::paths::is_valid_id;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

/// Refuse a single append bigger than this: the UI writes a few lines at a time.
const MAX_APPEND: usize = 64 * 1024;

fn log_path(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !is_valid_id(id) {
        return Err(format!("invalid song id: {id}"));
    }
    Ok(root.join("stats").join(format!("{id}.jsonl")))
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

pub fn append(root: &Path, id: &str, text: &str) -> Result<(), String> {
    let path = log_path(root, id)?;
    check_lines(text)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut f = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    f.sync_data().map_err(|e| e.to_string())
}

pub fn read(root: &Path, id: &str) -> Result<String, String> {
    match fs::read(log_path(root, id)?) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).into_owned()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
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
}
