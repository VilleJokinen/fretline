//! Files of recorded takes (`library/<id>/recordings/`, docs/16) and WAV export folders.

use crate::fsutil::atomic_write;
use crate::paths::song_dir;
use std::fs;
use std::path::{Path, PathBuf};

pub const INDEX: &str = "takes.json";

/// `takes.json` or `<id>.wav` with a plain file-name id: nothing that could leave the folder.
pub fn is_valid_file(name: &str) -> bool {
    if name == INDEX {
        return true;
    }
    let Some(stem) = name.strip_suffix(".wav") else {
        return false;
    };
    !stem.is_empty()
        && stem.len() <= 64
        && stem
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Where a song's takes live: `library/<id>/recordings/`, or `shared/<id>/recordings/` for a
/// shared song (docs/22), which has no library folder.
fn recordings_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    let dir = song_dir(root, id).ok_or("bad song id")?;
    if id.starts_with("shared-") {
        return Ok(root.join("shared").join(id).join("recordings"));
    }
    if !dir.is_dir() {
        return Err("the song is not in the library".into());
    }
    Ok(dir.join("recordings"))
}

pub fn file_path(root: &Path, id: &str, file: &str) -> Result<PathBuf, String> {
    if !is_valid_file(file) {
        return Err(format!("bad recording file name {file}"));
    }
    Ok(recordings_dir(root, id)?.join(file))
}

/// Contents of a recording file, or None if it doesn't exist.
pub fn read(root: &Path, id: &str, file: &str) -> Result<Option<Vec<u8>>, String> {
    let path = file_path(root, id, file)?;
    match fs::read(&path) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// File name → size for every recording file of a song (none if it has no recordings).
pub fn sizes(root: &Path, id: &str) -> Result<std::collections::HashMap<String, u64>, String> {
    let dir = recordings_dir(root, id)?;
    let mut out = std::collections::HashMap::new();
    let Ok(rd) = fs::read_dir(&dir) else {
        return Ok(out);
    };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if is_valid_file(&name) {
            if let Ok(m) = e.metadata() {
                if m.is_file() {
                    out.insert(name, m.len());
                }
            }
        }
    }
    Ok(out)
}

pub fn write(root: &Path, id: &str, file: &str, bytes: &[u8]) -> Result<(), String> {
    let path = file_path(root, id, file)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    atomic_write(&path, bytes).map_err(|e| e.to_string())
}

pub fn delete(root: &Path, id: &str, file: &str) -> Result<(), String> {
    let path = file_path(root, id, file)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// A file or folder name from user text: no path separators or characters Windows rejects,
/// no trailing dots or spaces, at most 80 characters.
pub fn safe_name(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .take(80)
        .collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
    if trimmed.is_empty() || trimmed.chars().all(|c| c == '.') {
        "Untitled".into()
    } else {
        trimmed
    }
}

/// Make `<parent>/<title> <stamp>`, adding " (2)" etc. if it exists.
pub fn export_dir(parent: &Path, title: &str, stamp: &str) -> Result<PathBuf, String> {
    let name = format!("{} {}", safe_name(title), safe_name(stamp));
    for n in 1..100 {
        let dir = if n == 1 {
            parent.join(&name)
        } else {
            parent.join(format!("{name} ({n})"))
        };
        if !dir.exists() {
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            return Ok(dir);
        }
    }
    Err("too many exports with the same name".into())
}

/// Write one exported file into a folder made by `export_dir`.
pub fn export_write(dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let file = safe_name(name);
    let lower = file.to_ascii_lowercase();
    // A `.flac` name means the bytes are a PCM WAV, encoded here (docs/17).
    let encoded;
    let bytes = if lower.ends_with(".flac") {
        encoded = crate::flac::wav_to_flac(bytes)?;
        &encoded[..]
    } else if lower.ends_with(".wav") {
        bytes
    } else {
        return Err("exports are .wav or .flac files".into());
    };
    let path = dir.join(file);
    atomic_write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

/// File types a song can be exported as: the app's own and the ones it imports, plus MIDI.
const SONG_EXPORTS: [&str; 12] = [
    "gp", "gp3", "gp4", "gp5", "gpx", "mid", "atex", "tex", "json", "musicxml", "xml", "mxl",
];

/// Write an exported song to `<parent>/<name>`, adding " (2)" etc. instead of replacing a file.
pub fn write_song_export(parent: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let (stem, ext) = name.rsplit_once('.').ok_or("the export has no file type")?;
    let ext = ext.to_ascii_lowercase();
    if !SONG_EXPORTS.contains(&ext.as_str()) {
        return Err(format!("songs are not exported as .{ext} files"));
    }
    let stem = safe_name(stem);
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    for n in 1..1000 {
        let path = parent.join(if n == 1 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem} ({n}).{ext}")
        });
        if !path.exists() {
            atomic_write(&path, bytes).map_err(|e| e.to_string())?;
            return Ok(path);
        }
    }
    Err("too many exports with the same name".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_songs_keep_takes_outside_the_library() {
        let root = std::env::temp_dir().join(format!("fretline-rec-shared-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        write(&root, "shared-abc-def", "t1.wav", b"RIFF").unwrap();
        assert!(root
            .join("shared/shared-abc-def/recordings/t1.wav")
            .is_file());
        assert_eq!(
            read(&root, "shared-abc-def", "t1.wav").unwrap().unwrap(),
            b"RIFF"
        );
        assert!(write(&root, "plain", "t1.wav", b"RIFF").is_err());
        assert!(write(&root, "shared-../x", "t1.wav", b"RIFF").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn song_exports_never_replace_a_file_or_leave_the_folder() {
        let root =
            std::env::temp_dir().join(format!("fretline-song-export-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let a = write_song_export(&root, "My Riff.gp", b"one").unwrap();
        let b = write_song_export(&root, "My Riff.gp", b"two").unwrap();
        assert_eq!(a, root.join("My Riff.gp"));
        assert_eq!(b, root.join("My Riff (2).gp"));
        assert_eq!(fs::read(&a).unwrap(), b"one");
        assert_eq!(fs::read(&b).unwrap(), b"two");
        let c = write_song_export(&root, "../../up/x.mid", b"m").unwrap();
        assert_eq!(c.parent(), Some(root.as_path()));
        for bad in ["x.exe", "x.lnk", "noext", "x."] {
            assert!(write_song_export(&root, bad, b"").is_err(), "{bad}");
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn file_names() {
        assert!(is_valid_file("takes.json"));
        assert!(is_valid_file("01JF0ABC.wav"));
        assert!(!is_valid_file("../x.wav"));
        assert!(!is_valid_file(".wav"));
        assert!(!is_valid_file("a.txt"));
        assert!(!is_valid_file("a/b.wav"));
    }

    #[test]
    fn safe_names() {
        assert_eq!(safe_name("AC/DC: Riff?"), "AC_DC_ Riff_");
        assert_eq!(safe_name("  ..  "), "Untitled");
        assert_eq!(safe_name("Song. "), "Song");
        assert_eq!(safe_name(&"x".repeat(200)).len(), 80);
    }

    #[test]
    fn read_write_delete_and_export() {
        let root = std::env::temp_dir().join(format!("fretline-rec-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        crate::paths::ensure_layout(&root).unwrap();
        let id = "01JE8Q7Z3K5V9X2M4N6P8R0T1W";
        assert!(
            write(&root, id, "takes.json", b"{}").is_err(),
            "song must exist"
        );
        fs::create_dir_all(root.join("library").join(id)).unwrap();
        assert_eq!(read(&root, id, "takes.json").unwrap(), None);
        write(&root, id, "takes.json", b"{}").unwrap();
        write(&root, id, "01A.wav", b"RIFF").unwrap();
        assert_eq!(read(&root, id, "01A.wav").unwrap().unwrap(), b"RIFF");
        delete(&root, id, "01A.wav").unwrap();
        delete(&root, id, "01A.wav").unwrap();
        assert_eq!(read(&root, id, "01A.wav").unwrap(), None);
        assert!(write(&root, id, "../song.json", b"x").is_err());

        let a = export_dir(&root.join("Fretline"), "My: Song", "2026-12-09 1530").unwrap();
        let b = export_dir(&root.join("Fretline"), "My: Song", "2026-12-09 1530").unwrap();
        assert!(a.ends_with("My_ Song 2026-12-09 1530"));
        assert!(b.ends_with("My_ Song 2026-12-09 1530 (2)"));
        let f = export_write(&a, "01 Lead/Gtr.wav", b"RIFF").unwrap();
        assert!(f.ends_with("01 Lead_Gtr.wav"));
        assert!(export_write(&a, "x.exe", b"").is_err());
        assert!(
            export_write(&a, "x.flac", b"RIFF").is_err(),
            "flac needs real WAV bytes"
        );
        let _ = fs::remove_dir_all(&root);
    }
}
