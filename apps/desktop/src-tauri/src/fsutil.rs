//! Atomic writes (docs/09): temp file in the same folder, fsync, rename, with
//! retries for Windows sharing violations from antivirus or file watchers.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;
use std::thread::sleep;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const TMP_MARKER: &str = ".tmp-";

pub fn is_tmp(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.contains(TMP_MARKER))
}

/// Make a temp file with what `fill` writes, on the disk. One that fails (a full disk) is removed: it would take up the room
/// that is missing.
fn write_tmp(tmp: &Path, fill: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    let written = File::create(tmp).and_then(|mut f| {
        fill(&mut f)?;
        f.sync_all()
    });
    if written.is_err() {
        let _ = fs::remove_file(tmp);
    }
    written
}

pub fn atomic_write(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let dir = target
        .parent()
        .ok_or_else(|| io::Error::other("target has no parent"))?;
    fs::create_dir_all(dir)?;
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0)
        ^ std::process::id();
    let tmp = dir.join(format!("{name}{TMP_MARKER}{nonce:08x}"));
    write_tmp(&tmp, |f| f.write_all(bytes))?;
    let mut last = None;
    for attempt in 0..5 {
        match fs::rename(&tmp, target) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last = Some(e);
                sleep(Duration::from_millis(20 * (attempt + 1)));
            }
        }
    }
    let _ = fs::remove_file(&tmp);
    Err(last.unwrap_or_else(|| io::Error::other("rename failed")))
}

/// A JSON file without the byte order mark some editors (Notepad) put first.
pub fn without_bom(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes)
}

/// Copy a file that can't be read to `<name>.damaged`, before something writes
/// over it: what was in it can then still be recovered by hand.
pub fn keep_damaged(path: &Path) {
    let Some(name) = path.file_name() else {
        return;
    };
    let mut copy = name.to_os_string();
    copy.push(".damaged");
    if let Err(e) = fs::copy(path, path.with_file_name(copy)) {
        crate::diag::log("warn", &format!("could not keep a damaged file: {e}"));
    }
}

/// Delete stale temp files (older than an hour) left by crashed writers.
pub fn sweep_tmp(dir: &Path, depth: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if depth > 0 {
                sweep_tmp(&path, depth - 1);
            }
        } else if is_tmp(&path) {
            let old = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age > Duration::from_secs(3600));
            if old {
                let _ = fs::remove_file(path);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_and_overwrites() {
        let dir = std::env::temp_dir().join(format!("fretline-fsutil-{}", std::process::id()));
        let target = dir.join("a.json");
        atomic_write(&target, b"one").unwrap();
        atomic_write(&target, b"two").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"two");
        let leftovers = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| is_tmp(&e.path()))
            .count();
        assert_eq!(leftovers, 0);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_write_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("fretline-failed-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        // The disk is full in the middle of it.
        let tmp = dir.join("take.wav.tmp-1");
        let full = write_tmp(&tmp, |f| {
            f.write_all(b"half")?;
            Err(io::Error::other("no space"))
        });
        assert_eq!(full.unwrap_err().to_string(), "no space");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        // It can't take the place of a folder.
        let target = dir.join("folder");
        fs::create_dir_all(target.join("in it")).unwrap();
        assert!(atomic_write(&target, b"one").is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn sweeps_only_stale_temp_files_to_depth() {
        let dir = std::env::temp_dir().join(format!("fretline-sweep-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("l1/l2")).unwrap();
        let old = SystemTime::now() - Duration::from_secs(7200);
        let make = |p: &str, stale: bool| {
            let f = File::create(dir.join(p)).unwrap();
            if stale {
                f.set_modified(old).unwrap();
            }
        };
        make("a.json.tmp-1", true);
        make("fresh.json.tmp-2", false);
        make("keep.json", true);
        make("l1/b.tmp-3", true);
        make("l1/l2/c.tmp-4", true);

        sweep_tmp(&dir, 1);
        assert!(!dir.join("a.json.tmp-1").exists());
        assert!(dir.join("fresh.json.tmp-2").exists());
        assert!(dir.join("keep.json").exists());
        assert!(!dir.join("l1/b.tmp-3").exists());
        assert!(dir.join("l1/l2/c.tmp-4").exists());
        sweep_tmp(&dir.join("missing"), 3);
        fs::remove_dir_all(dir).unwrap();
    }
}
