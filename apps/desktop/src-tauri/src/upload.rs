//! Files written into a song's folders in chunks from the webview (docs/26#b6): takes and
//! backing clips unpacked from a `.fretline` bundle. Nothing is held whole in memory on either
//! side; the file appears under its final name only once it is complete.

use crate::{backing, recordings};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

/// Largest file one upload may write (a take; backing files are smaller).
pub const MAX_BYTES: u64 = 512 * 1024 * 1024;

struct Upload {
    tmp: PathBuf,
    dest: PathBuf,
    file: File,
    bytes: u64,
}

#[derive(Default)]
pub struct Uploads(Mutex<HashMap<String, Upload>>);

/// Where an upload of `kind` (`recording` or `backing`) named `file` goes.
pub fn destination(
    root: &std::path::Path,
    kind: &str,
    id: &str,
    file: &str,
) -> Result<PathBuf, String> {
    match kind {
        "recording" => recordings::file_path(root, id, file),
        "backing" => backing::file_path(root, id, file),
        _ => Err(format!("unknown upload kind {kind}")),
    }
}

impl Uploads {
    pub fn begin(&self, dest: PathBuf) -> Result<String, String> {
        let dir = dest.parent().ok_or("no folder")?;
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let token = ulid::Ulid::generate().to_string();
        let name = dest.file_name().and_then(|n| n.to_str()).unwrap_or("file");
        let tmp = dir.join(format!("{name}{}{token}", crate::fsutil::TMP_MARKER));
        let file = File::create(&tmp).map_err(|e| e.to_string())?;
        self.0.lock().unwrap().insert(
            token.clone(),
            Upload {
                tmp,
                dest,
                file,
                bytes: 0,
            },
        );
        Ok(token)
    }

    pub fn chunk(&self, token: &str, bytes: &[u8]) -> Result<(), String> {
        let mut map = self.0.lock().unwrap();
        let u = map.get_mut(token).ok_or("no such upload")?;
        u.bytes += bytes.len() as u64;
        if u.bytes > MAX_BYTES {
            drop(map);
            self.cancel(token);
            return Err("the file is too large".into());
        }
        u.file.write_all(bytes).map_err(|e| e.to_string())
    }

    /// Complete the file: flush it and give it its final name (replacing any old one).
    pub fn finish(&self, token: &str) -> Result<(), String> {
        let u = self
            .0
            .lock()
            .unwrap()
            .remove(token)
            .ok_or("no such upload")?;
        let done = (|| -> std::io::Result<()> {
            let mut f = u.file;
            f.flush()?;
            f.sync_all()?;
            drop(f);
            fs::rename(&u.tmp, &u.dest)
        })();
        if let Err(e) = done {
            let _ = fs::remove_file(&u.tmp);
            return Err(e.to_string());
        }
        Ok(())
    }

    pub fn cancel(&self, token: &str) {
        if let Some(u) = self.0.lock().unwrap().remove(token) {
            drop(u.file);
            let _ = fs::remove_file(&u.tmp);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_in_chunks_then_renames() {
        let root = std::env::temp_dir().join(format!("fretline-upload-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        crate::paths::ensure_layout(&root).unwrap();
        let id = "01JE8Q7Z3K5V9X2M4N6P8R0T1W";
        fs::create_dir_all(root.join("library").join(id)).unwrap();
        let u = Uploads::default();
        let dest = destination(&root, "backing", id, "01CLIP.mp3").unwrap();
        let t = u.begin(dest.clone()).unwrap();
        u.chunk(&t, b"ab").unwrap();
        assert!(!dest.exists(), "not under its name until finished");
        u.chunk(&t, b"cd").unwrap();
        u.finish(&t).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"abcd");
        // Cancel leaves nothing behind.
        let t = u
            .begin(destination(&root, "recording", id, "01T.wav").unwrap())
            .unwrap();
        u.chunk(&t, b"RIFF").unwrap();
        u.cancel(&t);
        let rec = root.join("library").join(id).join("recordings");
        assert_eq!(fs::read_dir(&rec).unwrap().count(), 0);
        assert!(destination(&root, "backing", id, "../x.mp3").is_err());
        assert!(destination(&root, "other", id, "x.wav").is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
