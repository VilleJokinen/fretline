//! Song bundles (`.fretline`, docs/09#song-bundles). The app builds and checks the
//! zip itself (src/library/bundle.ts); this only puts a finished one in the export folder.

use crate::fsutil::atomic_write;
use crate::recordings::safe_name;
use std::fs;
use std::path::{Path, PathBuf};

pub const EXT: &str = ".fretline";

/// Write `<parent>/<name>.fretline`, adding " (2)" etc. instead of replacing a file.
pub fn write_bundle(parent: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let name = safe_name(name);
    let stem = name
        .strip_suffix(EXT)
        .or_else(|| {
            name.to_ascii_lowercase()
                .ends_with(EXT)
                .then(|| &name[..name.len() - EXT.len()])
        })
        .ok_or("bundles are .fretline files")?;
    let stem = if stem.trim().is_empty() {
        "Untitled"
    } else {
        stem
    };
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    for n in 1..1000 {
        let file = if n == 1 {
            format!("{stem}{EXT}")
        } else {
            format!("{stem} ({n}){EXT}")
        };
        let path = parent.join(file);
        if !path.exists() {
            atomic_write(&path, bytes).map_err(|e| e.to_string())?;
            return Ok(path);
        }
    }
    Err("too many bundles with the same name".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_without_replacing() {
        let dir = std::env::temp_dir().join(format!("fretline-share-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let a = write_bundle(&dir, "My: Song.fretline", b"PK1").unwrap();
        let b = write_bundle(&dir, "My: Song.fretline", b"PK2").unwrap();
        assert!(a.ends_with("My_ Song.fretline"));
        assert!(b.ends_with("My_ Song (2).fretline"));
        assert_eq!(fs::read(&a).unwrap(), b"PK1");
        assert_eq!(fs::read(&b).unwrap(), b"PK2");
        assert!(write_bundle(&dir, "x.exe", b"").is_err());
        // Separators can't climb out of the folder.
        let c = write_bundle(&dir, "../../evil.fretline", b"PK").unwrap();
        assert_eq!(c.parent(), Some(dir.as_path()));
        let _ = fs::remove_dir_all(&dir);
    }
}
