//! `<data dir>/library/<id>/` folders (docs/09). One song per folder: either
//! `song.json` (Song JSON) or `source.<ext>` plus `meta.json` (imports).

use crate::fsutil::{atomic_write, is_tmp};
use crate::paths::{is_valid_id, song_dir};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntry {
    pub id: String,
    /// File holding the song, relative to the song folder.
    pub file: String,
    /// json | atex | gp | musicxml
    pub format: String,
    /// `meta` of song.json, or meta.json for imports. `{}` when unreadable.
    pub meta: Value,
    /// Milliseconds since the epoch.
    pub added_at: u64,
    pub modified_at: u64,
}

pub fn format_of(file_name: &str) -> Option<&'static str> {
    let lower = file_name.to_ascii_lowercase();
    let ext = lower.rsplit_once('.').map(|(_, e)| e)?;
    match ext {
        "json" => Some("json"),
        "atex" | "tex" => Some("atex"),
        "musicxml" | "xml" | "mxl" => Some("musicxml"),
        // Exact list: a prefix match would take .gpg keys or .gpkg databases as Guitar Pro files.
        "gp" | "gp3" | "gp4" | "gp5" | "gpx" => Some("gp"),
        _ => None,
    }
}

fn millis(t: std::io::Result<std::time::SystemTime>) -> u64 {
    t.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// The song file inside a song folder: song.json first, else the first source.*.
fn song_file(dir: &Path) -> Option<(String, &'static str)> {
    if dir.join("song.json").is_file() {
        return Some(("song.json".into(), "json"));
    }
    let mut sources: Vec<_> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with("source.") && !n.contains(crate::fsutil::TMP_MARKER))
        .collect();
    sources.sort();
    sources
        .into_iter()
        .find_map(|n| format_of(&n).map(|f| (n, f)))
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

/// Only `meta` of a song.json: the rest (every bar of every track) is skipped
/// by the parser instead of being built into a `Value` and thrown away.
fn read_song_meta(path: &Path) -> Option<Value> {
    #[derive(Deserialize)]
    struct Head {
        meta: Option<Value>,
    }
    serde_json::from_slice::<Head>(&fs::read(path).ok()?)
        .ok()?
        .meta
}

pub fn entry(root: &Path, id: &str) -> Option<LibraryEntry> {
    let dir = song_dir(root, id)?;
    let (file, format) = song_file(&dir)?;
    entry_in(&dir, id, file, format)
}

fn entry_in(dir: &Path, id: &str, file: String, format: &str) -> Option<LibraryEntry> {
    let path = dir.join(&file);
    let meta = if format == "json" {
        read_song_meta(&path)
    } else {
        read_json(&dir.join("meta.json"))
    }
    .filter(Value::is_object)
    .unwrap_or_else(|| json!({}));
    let added_at = ulid::Ulid::from_string(id)
        .map(|u| u.timestamp_ms())
        .unwrap_or_else(|_| millis(fs::metadata(dir).and_then(|m| m.created())));
    Some(LibraryEntry {
        id: id.to_string(),
        file,
        format: format.to_string(),
        meta,
        added_at,
        modified_at: millis(fs::metadata(&path).and_then(|m| m.modified())),
    })
}

/// What an entry was built from: the song file's name, size and mtime, plus
/// meta.json's for imports. Writes are atomic renames, so an edit changes it.
type Stamp = (String, Option<(u64, SystemTime)>, Option<(u64, SystemTime)>);

fn stamp_of(dir: &Path, file: &str, format: &str) -> Stamp {
    let st = |p: PathBuf| {
        fs::metadata(p)
            .ok()
            .and_then(|m| Some((m.len(), m.modified().ok()?)))
    };
    let meta = (format != "json")
        .then(|| st(dir.join("meta.json")))
        .flatten();
    (file.to_string(), st(dir.join(file)), meta)
}

/// Entries from the last listing, reused while their files are unchanged. The UI
/// lists the library on every outside change, and reading and parsing every
/// song file each time grows with the library.
#[derive(Default)]
pub struct ListCache(Mutex<HashMap<String, (Stamp, LibraryEntry)>>);

#[cfg(test)]
pub fn list(root: &Path) -> Vec<LibraryEntry> {
    list_cached(root, &ListCache::default())
}

pub fn list_cached(root: &Path, cache: &ListCache) -> Vec<LibraryEntry> {
    let Ok(dirs) = fs::read_dir(root.join("library")) else {
        return vec![];
    };
    let mut old = cache.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut fresh = HashMap::with_capacity(old.len());
    for id in dirs
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|id| is_valid_id(id))
    {
        let Some(dir) = song_dir(root, &id) else {
            continue;
        };
        let Some((file, format)) = song_file(&dir) else {
            continue;
        };
        let stamp = stamp_of(&dir, &file, format);
        let entry = match old.remove(&id) {
            Some((s, e)) if s == stamp => e,
            _ => match entry_in(&dir, &id, file, format) {
                Some(e) => e,
                None => continue,
            },
        };
        fresh.insert(id, (stamp, entry));
    }
    let mut out: Vec<_> = fresh.values().map(|(_, e)| e.clone()).collect();
    out.sort_by(|a, b| b.added_at.cmp(&a.added_at).then_with(|| a.id.cmp(&b.id)));
    *old = fresh;
    out
}

pub fn read(root: &Path, id: &str) -> Result<Vec<u8>, String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    let (file, _) = song_file(&dir).ok_or("song not found")?;
    fs::read(dir.join(file)).map_err(|e| e.to_string())
}

fn base_name(name: &str) -> &str {
    let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
    name.rsplit_once('.').map(|(b, _)| b).unwrap_or(name)
}

pub fn import(root: &Path, file_name: &str, bytes: &[u8]) -> Result<LibraryEntry, String> {
    let format =
        format_of(file_name).ok_or_else(|| format!("unsupported file type: {file_name}"))?;
    let id = ulid::Ulid::generate().to_string();
    let dir = root.join("library").join(&id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if format == "json" {
        atomic_write(&dir.join("song.json"), bytes).map_err(|e| e.to_string())?;
    } else {
        let ext = file_name
            .rsplit_once('.')
            .map(|(_, e)| e.to_ascii_lowercase())
            .unwrap_or_default();
        atomic_write(&dir.join(format!("source.{ext}")), bytes).map_err(|e| e.to_string())?;
        let meta = json!({ "title": base_name(file_name), "author": "import", "tags": [], "originalFile": file_name });
        atomic_write(
            &dir.join("meta.json"),
            &serde_json::to_vec_pretty(&meta).unwrap(),
        )
        .map_err(|e| e.to_string())?;
    }
    entry(root, &id).ok_or_else(|| "import failed".into())
}

/// Move a song folder to `trash/`; purged after 30 days by a later sweep.
pub fn remove(root: &Path, id: &str) -> Result<(), String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    let trash = root.join("trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let mut dest: PathBuf = trash.join(id);
    if dest.exists() {
        dest = trash.join(format!("{id}-{}", ulid::Ulid::generate()));
    }
    fs::rename(dir, dest).map_err(|e| e.to_string())
}

/// Update title/artist of an import (Song JSON titles live in song.json and are left alone).
pub fn rename(root: &Path, id: &str, title: &str, artist: Option<&str>) -> Result<(), String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    let (_, format) = song_file(&dir).ok_or("song not found")?;
    if format == "json" {
        return Ok(());
    }
    let path = dir.join("meta.json");
    let mut meta = read_json(&path)
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    meta.insert("title".into(), json!(title));
    match artist {
        Some(a) => meta.insert("artist".into(), json!(a)),
        None => meta.remove("artist"),
    };
    atomic_write(
        &path,
        &serde_json::to_vec_pretty(&Value::Object(meta)).unwrap(),
    )
    .map_err(|e| e.to_string())
}

/// Which songs a set of changed paths touches. Only the song files count
/// (song.json, source.*, meta.json), plus a song folder that no longer exists.
/// A bare folder event is usually just its mtime changing because the app wrote
/// view.json, and temp files are half-written; both are ignored.
pub fn changed_ids(root: &Path, paths: impl IntoIterator<Item = PathBuf>) -> Vec<String> {
    let lib = root.join("library");
    let mut ids: Vec<String> = paths
        .into_iter()
        .filter(|p| !is_tmp(p))
        .filter_map(|p| {
            let rel = p.strip_prefix(&lib).ok()?;
            let mut parts = rel.components().map(|c| c.as_os_str().to_str());
            let id = parts.next()??.to_string();
            let relevant = match (parts.next(), parts.next()) {
                (None, _) => !p.exists(),
                (Some(Some(name)), None) => {
                    name == "song.json" || name == "meta.json" || name.starts_with("source.")
                }
                _ => false,
            };
            relevant.then_some(id)
        })
        .filter(|id| is_valid_id(id))
        .collect();
    ids.sort();
    ids.dedup();
    ids
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("fretline-lib-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        crate::paths::ensure_layout(&root).unwrap();
        root
    }

    #[test]
    fn import_list_read_rename_remove() {
        let root = temp_root("flow");
        let song =
            br#"{"format":"fretline.song","version":1,"meta":{"title":"Riff","author":"claude"}}"#;
        let a = import(&root, "riff.json", song).unwrap();
        assert_eq!(a.format, "json");
        assert_eq!(a.meta["title"], "Riff");
        let b = import(&root, "C:\\music\\My Song.GP5", b"gpdata").unwrap();
        assert_eq!(b.file, "source.gp5");
        assert_eq!(b.meta["title"], "My Song");

        let all = list(&root);
        assert_eq!(all.len(), 2);
        assert_eq!(read(&root, &b.id).unwrap(), b"gpdata");

        rename(&root, &b.id, "Real Title", Some("Band")).unwrap();
        let b2 = entry(&root, &b.id).unwrap();
        assert_eq!(b2.meta["title"], "Real Title");
        assert_eq!(b2.meta["artist"], "Band");

        remove(&root, &a.id).unwrap();
        assert_eq!(list(&root).len(), 1);
        assert!(root.join("trash").join(&a.id).is_dir());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn format_of_matches_known_extensions_only() {
        for (name, f) in [
            ("a.json", "json"),
            ("a.TEX", "atex"),
            ("a.atex", "atex"),
            ("a.mxl", "musicxml"),
            ("a.xml", "musicxml"),
            ("a.gp", "gp"),
            ("a.GP5", "gp"),
            ("a.gpx", "gp"),
            ("my.song.gp3", "gp"),
        ] {
            assert_eq!(format_of(name), Some(f), "{name}");
        }
        for name in ["noext", "a.mp3", "secret.gpg", "db.gpkg", "a.gpj"] {
            assert_eq!(format_of(name), None, "{name}");
        }
    }

    #[test]
    fn cached_list_sees_edits_adds_and_removals() {
        let root = temp_root("cache");
        let cache = ListCache::default();
        let a = import(&root, "a.json", br#"{"meta":{"title":"A"}}"#).unwrap();
        let b = import(&root, "b.gp5", b"gp").unwrap();
        assert_eq!(list_cached(&root, &cache).len(), 2);

        // Edited song.json (different size), renamed import, new song, removed song.
        atomic_write(
            &root.join("library").join(&a.id).join("song.json"),
            br#"{"meta":{"title":"A2"},"sections":[]}"#,
        )
        .unwrap();
        rename(&root, &b.id, "B2", None).unwrap();
        let c = import(&root, "c.json", br#"{"meta":{"title":"C"}}"#).unwrap();
        let all = list_cached(&root, &cache);
        let title = |id: &str| {
            all.iter()
                .find(|e| e.id == id)
                .map(|e| e.meta["title"].clone())
        };
        assert_eq!(title(&a.id), Some(json!("A2")));
        assert_eq!(title(&b.id), Some(json!("B2")));
        assert_eq!(title(&c.id), Some(json!("C")));

        remove(&root, &c.id).unwrap();
        assert_eq!(list_cached(&root, &cache).len(), 2);
        assert_eq!(list_cached(&root, &cache), list(&root));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn song_meta_only() {
        let root = temp_root("meta");
        let a = import(
            &root,
            "a.json",
            br#"{"tracks":[1,2],"meta":{"title":"A","tags":["x"]},"sections":[{"bars":[]}]}"#,
        )
        .unwrap();
        assert_eq!(a.meta, json!({"title":"A","tags":["x"]}));
        let b = import(&root, "b.json", b"not json").unwrap();
        assert_eq!(b.meta, json!({}));
        let c = import(&root, "c.json", br#"{"meta":"nope"}"#).unwrap();
        assert_eq!(c.meta, json!({}));
        fs::remove_dir_all(root).unwrap();
    }

    /// `cargo test --release -- --ignored --nocapture list_speed`
    #[test]
    #[ignore]
    fn list_speed() {
        let root = temp_root("speed");
        let song = format!(
            r#"{{"meta":{{"title":"Song","tags":["a","b"]}},"sections":[{}]}}"#,
            vec![r#"{"bars":[{"tracks":{"g":{"beats":[{"d":8,"notes":[{"s":6,"f":0}],"times":8}]}}}]}"#; 400].join(",")
        );
        for i in 0..1000 {
            import(&root, &format!("s{i}.json"), song.as_bytes()).unwrap();
        }
        let t = std::time::Instant::now();
        assert_eq!(list(&root).len(), 1000);
        let cold = t.elapsed();
        let cache = ListCache::default();
        list_cached(&root, &cache);
        let t = std::time::Instant::now();
        list_cached(&root, &cache);
        println!(
            "1000 songs of {} KB: uncached {cold:?}, cached {:?}",
            song.len() / 1024,
            t.elapsed()
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rejects_bad_input() {
        let root = temp_root("bad");
        assert!(import(&root, "x.mp3", b"").is_err());
        assert!(read(&root, "../settings").is_err());
        assert!(remove(&root, "..").is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn changed_ids_filters_noise() {
        let root = PathBuf::from("/data");
        let lib = root.join("library");
        let ids = changed_ids(
            &root,
            vec![
                lib.join("A1").join("song.json"),
                lib.join("A1").join("song.json.tmp-1234"),
                lib.join("B2").join("view.json"),
                lib.join("C3"),
                lib.join("D4").join("source.gp5"),
                lib.join("D4").join("history").join("1.json"),
                root.join("settings.json"),
            ],
        );
        // C3 doesn't exist on disk: treated as removed.
        assert_eq!(ids, vec!["A1", "C3", "D4"]);
    }
}
