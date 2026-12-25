//! `.fretline` files opened from the OS (double-click, "Open with", drag onto the icon).
//! Paths arrive as launch arguments, from a second launch through the single-instance
//! plugin (Windows, Linux), or as `RunEvent::Opened` URLs (macOS). They wait here until
//! the UI takes them and imports each one (docs/09#song-bundles).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const EVENT: &str = "open-files";

#[derive(Default)]
pub struct OpenFiles {
    pending: Mutex<Vec<PathBuf>>,
    /// Every path the OS handed us; `read` serves only these.
    allowed: Mutex<HashSet<PathBuf>>,
}

/// Song bundle paths among command-line arguments (without the program itself).
/// Relative paths are taken from `cwd`; flags and other files are ignored.
pub fn bundle_paths<I: IntoIterator<Item = String>>(args: I, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter()
        .filter(|a| !a.starts_with('-'))
        .filter(|a| a.to_ascii_lowercase().ends_with(crate::share::EXT))
        .map(|a| {
            let p = PathBuf::from(a);
            if p.is_absolute() {
                p
            } else {
                cwd.join(p)
            }
        })
        .filter(|p| p.is_file())
        .collect()
}

impl OpenFiles {
    pub fn add(&self, paths: Vec<PathBuf>) -> bool {
        if paths.is_empty() {
            return false;
        }
        let mut allowed = self.allowed.lock().unwrap_or_else(|e| e.into_inner());
        allowed.extend(paths.iter().cloned());
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .extend(paths);
        true
    }

    /// Whether files wait to be taken.
    pub fn waiting(&self) -> bool {
        !self
            .pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_empty()
    }

    pub fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.pending.lock().unwrap_or_else(|e| e.into_inner()))
            .into_iter()
            .map(|p| p.display().to_string())
            .collect()
    }

    fn check(&self, path: &str) -> Result<PathBuf, String> {
        let path = PathBuf::from(path);
        if !self
            .allowed
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&path)
        {
            return Err("not a file opened from the system".into());
        }
        Ok(path)
    }

    pub fn size(&self, path: &str) -> Result<u64, String> {
        std::fs::metadata(self.check(path)?)
            .map(|m| m.len())
            .map_err(|e| e.to_string())
    }

    /// Bytes `start..end` of the file (clamped to its end). The UI reads a bundle in pieces
    /// because the takes inside add up to gigabytes.
    pub fn read(&self, path: &str, start: u64, end: u64) -> Result<Vec<u8>, String> {
        use std::io::{Read, Seek, SeekFrom};
        const MAX: u64 = 1 << 30;
        let path = self.check(path)?;
        let mut f = std::fs::File::open(&path).map_err(|e| e.to_string())?;
        let len = f.metadata().map_err(|e| e.to_string())?.len();
        let end = end.min(len);
        if start > end || end - start > MAX {
            return Err("bad range".into());
        }
        f.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; (end - start) as usize];
        f.read_exact(&mut buf).map_err(|e| e.to_string())?;
        Ok(buf)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_only_bundles_and_reads_only_those() {
        let dir = std::env::temp_dir().join(format!("fretline-open-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.fretline"), b"PK").unwrap();
        std::fs::write(dir.join("b.FRETLINE"), b"PK").unwrap();
        std::fs::write(dir.join("c.txt"), b"x").unwrap();
        let args = ["a.fretline", "--flag", "c.txt", "missing.fretline"]
            .into_iter()
            .map(String::from)
            .chain([dir.join("b.FRETLINE").display().to_string()]);
        let paths = bundle_paths(args, &dir);
        assert_eq!(paths, vec![dir.join("a.fretline"), dir.join("b.FRETLINE")]);

        let open = OpenFiles::default();
        assert!(!open.add(vec![]));
        assert!(!open.waiting());
        assert!(open.add(paths));
        assert!(open.waiting());
        let taken = open.take();
        assert!(!open.waiting());
        assert_eq!(taken.len(), 2);
        assert!(open.take().is_empty());
        assert_eq!(open.read(&taken[0], 0, 100).unwrap(), b"PK");
        assert_eq!(open.read(&taken[0], 1, 2).unwrap(), b"K");
        assert!(open.read(&taken[0], 3, 2).is_err());
        assert_eq!(open.size(&taken[0]).unwrap(), 2);
        assert!(open
            .read(&dir.join("c.txt").display().to_string(), 0, 1)
            .is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
