//! `<data dir>/library/<id>/` folders (docs/09). One song per folder: either
//! `song.json` (Song JSON) or `source.<ext>` plus `meta.json` (imports).

use crate::fsutil::{atomic_write, is_tmp, keep_damaged, without_bom};
use crate::paths::{is_valid_id, song_dir, PRODUCT_NAME};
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
    /// Bytes in the song file.
    pub size: u64,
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
    serde_json::from_slice(without_bom(&fs::read(path).ok()?)).ok()
}

/// Only `meta` of a song.json: the rest (every bar of every track) is skipped
/// by the parser instead of being built into a `Value` and thrown away.
fn read_song_meta(path: &Path) -> Option<Value> {
    #[derive(Deserialize)]
    struct Head {
        meta: Option<Value>,
    }
    serde_json::from_slice::<Head>(without_bom(&fs::read(path).ok()?))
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
    let stat = fs::metadata(&path);
    let size = stat.as_ref().map(|m| m.len()).unwrap_or(0);
    Some(LibraryEntry {
        id: id.to_string(),
        file,
        format: format.to_string(),
        meta,
        added_at,
        modified_at: millis(stat.and_then(|m| m.modified())),
        size,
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

/// Path of the song's file, for showing it in the file manager.
pub fn song_path(root: &Path, id: &str) -> Result<PathBuf, String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    let (file, _) = song_file(&dir).ok_or("song not found")?;
    Ok(dir.join(file))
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

/// Days a removed song stays in `trash/` before [`purge_trash`] deletes it (docs/09).
pub const TRASH_DAYS: u64 = 30;
/// Marker the MCP server also writes; only folders with one are ever purged.
const DELETED_MARKER: &str = "deleted.json";

/// Move a song folder to `trash/` and mark when, so the app and the MCP server
/// both purge it after [`TRASH_DAYS`]. Returns the folder's name in `trash/`
/// (the id, or `<id>-<ulid>` if a song with that id is already there).
pub fn remove(root: &Path, id: &str, now_ms: u64) -> Result<String, String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    if !dir.is_dir() {
        return Err("song not found".into());
    }
    let trash = root.join("trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let mut name = id.to_string();
    if trash.join(&name).exists() {
        name = format!("{id}-{}", ulid::Ulid::generate());
    }
    let dest = trash.join(&name);
    fs::rename(dir, &dest).map_err(|e| e.to_string())?;
    let marker = json!({ "deletedAt": crate::runtime::iso8601(now_ms) });
    atomic_write(
        &dest.join(DELETED_MARKER),
        &serde_json::to_vec_pretty(&marker).unwrap(),
    )
    .map_err(|e| e.to_string())?;
    Ok(name)
}

/// Undo [`remove`]: move `trash/<trash_name>` back to `library/<id>`.
pub fn restore(root: &Path, id: &str, trash_name: &str) -> Result<(), String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    if !is_valid_id(trash_name) || !(trash_name == id || trash_name.starts_with(&format!("{id}-")))
    {
        return Err("invalid trash entry".into());
    }
    if dir.exists() {
        return Err("a song with that id is already in the library".into());
    }
    let src = root.join("trash").join(trash_name);
    if !src.is_dir() {
        return Err("no longer in the trash".into());
    }
    fs::rename(&src, &dir).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(dir.join(DELETED_MARKER));
    Ok(())
}

/// Delete trashed songs whose `deleted.json` is older than [`TRASH_DAYS`].
/// Folders without a readable marker are left alone. Returns how many went.
pub fn purge_trash(root: &Path, now_ms: u64) -> usize {
    let Ok(dirs) = fs::read_dir(root.join("trash")) else {
        return 0;
    };
    let max_age = TRASH_DAYS * 86_400_000;
    dirs.flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .filter(|p| {
            read_json(&p.join(DELETED_MARKER))
                .and_then(|v| v.get("deletedAt")?.as_str().and_then(parse_iso8601))
                .is_some_and(|at| now_ms.saturating_sub(at) > max_age)
        })
        .filter(|p| fs::remove_dir_all(p).is_ok())
        .count()
}

/// Parse `YYYY-MM-DDTHH:MM:SS[.fff]Z` (what both writers produce) to epoch ms.
fn parse_iso8601(s: &str) -> Option<u64> {
    let s = s.strip_suffix('Z')?;
    let (date, time) = s.split_once('T')?;
    let mut d = date.splitn(3, '-').map(|p| p.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let (hms, frac) = time.split_once('.').unwrap_or((time, "0"));
    let mut t = hms.splitn(3, ':').map(|p| p.parse::<u64>().ok());
    let (hh, mm, ss) = (t.next()??, t.next()??, t.next()??);
    let ms: u64 = format!("{frac:0<3}").get(..3)?.parse().ok()?;
    // A damaged year must not overflow the arithmetic below.
    if !(1970..=9999).contains(&y)
        || !(1..=12).contains(&m)
        || !(1..=31).contains(&day)
        || hh > 23
        || mm > 59
        || ss > 60
    {
        return None;
    }
    // Howard Hinnant's days_from_civil.
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = u64::try_from(era * 146_097 + doe - 719_468).ok()?;
    Some(days * 86_400_000 + (hh * 3600 + mm * 60 + ss) * 1000 + ms)
}

/// Song JSON's limit for `meta.title` (docs/03).
const MAX_TITLE: usize = 120;
/// Revisions kept in `history/` (docs/09), same as the MCP server.
const HISTORY_KEEP: usize = 20;

/// Edit a Song JSON song the way the MCP server writes one (docs/05#concurrency):
/// the current file goes to `history/<revision>.json`, then song.json is
/// rewritten with `meta.revision` + 1 and a new `updatedAt`. `edit` changes the
/// parsed song and returns false when nothing changed (no new revision then).
/// Every other field is kept as is. A pending Claude edit based on the old
/// revision then gets E_CONFLICT and re-reads the song instead of overwriting it.
fn edit_song_json(
    dir: &Path,
    now_ms: u64,
    edit: impl FnOnce(&mut Value) -> Result<bool, String>,
) -> Result<(), String> {
    let path = dir.join("song.json");
    let raw = fs::read(&path).map_err(|e| e.to_string())?;
    let mut song: Value =
        serde_json::from_slice(without_bom(&raw)).map_err(|_| "song.json is not valid JSON")?;
    if song.get("meta").and_then(Value::as_object).is_none() {
        return Err("song.json has no meta".into());
    }
    if !edit(&mut song)? {
        return Ok(());
    }
    let meta = song.get_mut("meta").and_then(Value::as_object_mut).unwrap();
    let revision = meta
        .get("revision")
        .and_then(Value::as_u64)
        .filter(|r| *r >= 1)
        .unwrap_or(1);
    meta.insert("revision".into(), json!(revision + 1));
    meta.insert("updatedAt".into(), json!(crate::runtime::iso8601(now_ms)));
    meta.insert("updatedBy".into(), json!("user"));
    let history = dir.join("history");
    fs::create_dir_all(&history).map_err(|e| e.to_string())?;
    atomic_write(&history.join(format!("{revision}.json")), &raw).map_err(|e| e.to_string())?;
    prune_history(&history);
    let mut out = serde_json::to_vec_pretty(&song).unwrap();
    out.push(b'\n');
    atomic_write(&path, &out).map_err(|e| e.to_string())
}

fn rename_song_json(
    dir: &Path,
    title: &str,
    artist: Option<&str>,
    now_ms: u64,
) -> Result<(), String> {
    edit_song_json(dir, now_ms, |song| {
        let meta = song.get_mut("meta").and_then(Value::as_object_mut).unwrap();
        if meta.get("title").and_then(Value::as_str) == Some(title)
            && meta.get("artist").and_then(Value::as_str) == artist
        {
            return Ok(false);
        }
        meta.insert("title".into(), json!(title));
        match artist.map(str::trim).filter(|a| !a.is_empty()) {
            Some(a) => meta.insert("artist".into(), json!(a)),
            None => meta.remove("artist"),
        };
        Ok(true)
    })
}

/// Set `tracks[track].instrument` of a Song JSON song, as a new revision.
/// The app checks the name against song-core's preset list; this only keeps
/// junk out of the file. Drum tracks can't change sound.
pub fn set_instrument(root: &Path, id: &str, track: usize, instrument: &str) -> Result<(), String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    let (_, format) = song_file(&dir).ok_or("song not found")?;
    if format != "json" {
        return Err(format!(
            "only {PRODUCT_NAME} songs (song.json) store a sound"
        ));
    }
    let ok_name = !instrument.is_empty()
        && instrument.len() <= 40
        && instrument
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b == b'_');
    if !ok_name || instrument == "drums" {
        return Err(format!("invalid instrument {instrument:?}"));
    }
    edit_song_json(&dir, crate::runtime::now_ms(), |song| {
        let t = song
            .get_mut("tracks")
            .and_then(Value::as_array_mut)
            .and_then(|ts| ts.get_mut(track))
            .and_then(Value::as_object_mut)
            .ok_or("no such track")?;
        if t.get("kind").and_then(Value::as_str) == Some("drums") {
            return Err("drum tracks can't change sound".into());
        }
        if t.get("instrument").and_then(Value::as_str) == Some(instrument) {
            return Ok(false);
        }
        t.insert("instrument".into(), json!(instrument));
        Ok(true)
    })
}

/// Save a whole Song JSON song from the tab editor, as a new revision.
///
/// `base_revision` is the revision the editor started from; if the file on disk
/// has moved on (Claude or another writer saved meanwhile) this returns an
/// error starting with `E_CONFLICT` and writes nothing. The first save of an
/// edit session (`squash` false) puts the old file in `history/` like any other
/// writer. Later saves of the same session (`squash` true) skip that, so one
/// session costs one history entry, not one per autosave (history keeps 20).
/// `meta.revision` and `meta.updatedAt` are set here; everything else is the
/// editor's. Returns the new revision.
pub fn save_song(
    root: &Path,
    id: &str,
    json: &str,
    base_revision: u64,
    squash: bool,
) -> Result<u64, String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    let (_, format) = song_file(&dir).ok_or("song not found")?;
    if format != "json" {
        return Err(format!(
            "only {PRODUCT_NAME} songs (song.json) can be edited"
        ));
    }
    let mut song: Value = serde_json::from_str(json).map_err(|_| "not valid JSON")?;
    if song.get("format").and_then(Value::as_str) != Some("fretline.song")
        || song.get("meta").and_then(Value::as_object).is_none()
        || song.get("tracks").and_then(Value::as_array).is_none()
    {
        return Err(format!("not a {PRODUCT_NAME} song"));
    }
    let path = dir.join("song.json");
    let raw = fs::read(&path).map_err(|e| e.to_string())?;
    let disk: Value =
        serde_json::from_slice(without_bom(&raw)).map_err(|_| "song.json is not valid JSON")?;
    let revision = disk
        .pointer("/meta/revision")
        .and_then(Value::as_u64)
        .filter(|r| *r >= 1)
        .unwrap_or(1);
    if revision != base_revision {
        return Err(format!(
            "E_CONFLICT: song is at revision {revision}, the edit is based on {base_revision}"
        ));
    }
    let meta = song.get_mut("meta").and_then(Value::as_object_mut).unwrap();
    meta.insert("revision".into(), json!(revision + 1));
    meta.insert(
        "updatedAt".into(),
        json!(crate::runtime::iso8601(crate::runtime::now_ms())),
    );
    let history = dir.join("history");
    if !squash {
        fs::create_dir_all(&history).map_err(|e| e.to_string())?;
        atomic_write(&history.join(format!("{revision}.json")), &raw).map_err(|e| e.to_string())?;
        prune_history(&history);
    }
    let mut out = serde_json::to_vec_pretty(&song).unwrap();
    out.push(b'\n');
    atomic_write(&path, &out).map_err(|e| e.to_string())?;
    Ok(revision + 1)
}

/// One revision of a Song JSON song: the current file or one in `history/`.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Revision {
    pub revision: u64,
    pub updated_at: Option<String>,
    pub updated_by: Option<String>,
    pub current: bool,
}

fn revision_of(file: &Path, current: bool) -> Option<Revision> {
    let v: Value = serde_json::from_slice(without_bom(&fs::read(file).ok()?)).ok()?;
    let meta = v.get("meta")?;
    let s = |k: &str| meta.get(k).and_then(Value::as_str).map(str::to_owned);
    Some(Revision {
        revision: meta
            .get("revision")
            .and_then(Value::as_u64)
            .filter(|r| *r >= 1)
            .unwrap_or(1),
        updated_at: s("updatedAt"),
        updated_by: s("updatedBy"),
        current,
    })
}

/// The song's revisions, newest first: song.json, then `history/` (docs/09).
pub fn history(root: &Path, id: &str) -> Result<Vec<Revision>, String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    let (_, format) = song_file(&dir).ok_or("song not found")?;
    if format != "json" {
        return Ok(vec![]);
    }
    let mut out: Vec<Revision> = revision_of(&dir.join("song.json"), true)
        .into_iter()
        .collect();
    if let Ok(rd) = fs::read_dir(dir.join("history")) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let Some(n) = name
                .strip_suffix(".json")
                .and_then(|n| n.parse::<u64>().ok())
            else {
                continue;
            };
            if let Some(mut r) = revision_of(&e.path(), false) {
                // The file name is authoritative: old files may lack meta.revision.
                r.revision = n;
                out.push(r);
            }
        }
    }
    out.sort_by_key(|a| std::cmp::Reverse(a.revision));
    out.dedup_by_key(|r| r.revision);
    Ok(out)
}

/// The text of `history/<revision>.json`.
pub fn read_revision(root: &Path, id: &str, revision: u64) -> Result<String, String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    fs::read_to_string(dir.join("history").join(format!("{revision}.json")))
        .map_err(|_| format!("revision {revision} is no longer in the history"))
}

/// Keep the newest [`HISTORY_KEEP`] revisions.
fn prune_history(history: &Path) {
    let Ok(dir) = fs::read_dir(history) else {
        return;
    };
    let mut revs: Vec<u64> = dir
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter_map(|n| n.strip_suffix(".json")?.parse().ok())
        .collect();
    revs.sort_unstable();
    for r in revs.iter().take(revs.len().saturating_sub(HISTORY_KEEP)) {
        let _ = fs::remove_file(history.join(format!("{r}.json")));
    }
}

/// Update title/artist: `meta.json` for imports, `meta` in song.json (as a new revision) for Song JSON.
pub fn rename(root: &Path, id: &str, title: &str, artist: Option<&str>) -> Result<(), String> {
    let dir = song_dir(root, id).ok_or("invalid song id")?;
    let (_, format) = song_file(&dir).ok_or("song not found")?;
    let title = title.trim();
    if title.is_empty() || title.chars().count() > MAX_TITLE {
        return Err(format!("a title must be 1 to {MAX_TITLE} characters"));
    }
    if format == "json" {
        return rename_song_json(&dir, title, artist, crate::runtime::now_ms());
    }
    let path = dir.join("meta.json");
    let mut meta = match read_json(&path).and_then(|v| v.as_object().cloned()) {
        Some(meta) => meta,
        None => {
            if path.exists() {
                keep_damaged(&path);
            }
            Default::default()
        }
    };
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

        assert_eq!(remove(&root, &a.id, 0).unwrap(), a.id);
        assert_eq!(list(&root).len(), 1);
        assert!(root
            .join("trash")
            .join(&a.id)
            .join("deleted.json")
            .is_file());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn damaged_song_and_meta_files_lose_nothing() {
        let root = temp_root("damaged");
        let song = br#"{"format":"fretline.song","version":1,"meta":{"title":"Riff","revision":2},"tracks":[]}"#;
        let a = import(&root, "riff.json", song).unwrap();
        let dir = song_dir(&root, &a.id).unwrap();
        for n in 0..song.len() {
            fs::write(dir.join("song.json"), &song[..n]).unwrap();
            // Still listed, and nothing writes over what is there.
            assert_eq!(list(&root).len(), 1);
            assert!(rename(&root, &a.id, "New", None).is_err());
            assert!(save_song(&root, &a.id, std::str::from_utf8(song).unwrap(), 2, false).is_err());
            assert_eq!(fs::read(dir.join("song.json")).unwrap(), &song[..n]);
        }
        let marked = [b"\xEF\xBB\xBF".as_slice(), song].concat();
        fs::write(dir.join("song.json"), marked).unwrap();
        assert_eq!(entry(&root, &a.id).unwrap().meta["title"], "Riff");
        rename(&root, &a.id, "New", None).unwrap();
        assert_eq!(entry(&root, &a.id).unwrap().meta["title"], "New");

        let b = import(&root, "tab.gp5", b"gpdata").unwrap();
        let dir = song_dir(&root, &b.id).unwrap();
        let cut = br#"{"title":"Tab","tags":["li"#;
        fs::write(dir.join("meta.json"), cut).unwrap();
        rename(&root, &b.id, "New", None).unwrap();
        assert_eq!(fs::read(dir.join("meta.json.damaged")).unwrap(), cut);
        assert_eq!(entry(&root, &b.id).unwrap().meta["title"], "New");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_damaged_deletion_date_keeps_the_song() {
        for date in [
            "9223372036854775807-01-01T00:00:00Z",
            "-9223372036854775808-01-01T00:00:00Z",
            "0001-01-01T00:00:00Z",
            "2026-13-01T00:00:00Z",
        ] {
            assert_eq!(parse_iso8601(date), None, "{date}");
        }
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
        // The UI tells by size and date that a file was changed by another program.
        assert_ne!(all.iter().find(|e| e.id == a.id).unwrap().size, a.size);

        remove(&root, &c.id, 0).unwrap();
        assert_eq!(list_cached(&root, &cache).len(), 2);
        assert_eq!(list_cached(&root, &cache), list(&root));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn remove_restore_and_purge() {
        let root = temp_root("trash");
        let day = 86_400_000;
        let now = 1_796_386_712_643; // 2026-12-04
        let song = br#"{"format":"fretline.song","version":1,"meta":{"title":"Riff"}}"#;
        let a = import(&root, "riff.json", song).unwrap();
        let name = remove(&root, &a.id, now).unwrap();
        assert!(list(&root).is_empty());
        restore(&root, &a.id, &name).unwrap();
        assert_eq!(list(&root).len(), 1);
        assert!(!root
            .join("library")
            .join(&a.id)
            .join("deleted.json")
            .exists());
        assert!(restore(&root, &a.id, &name).is_err(), "already restored");

        // Same id trashed twice: the second goes to <id>-<ulid>.
        let first = remove(&root, &a.id, now - 31 * day).unwrap();
        fs::create_dir_all(root.join("library").join(&a.id)).unwrap();
        fs::write(root.join("library").join(&a.id).join("song.json"), song).unwrap();
        let second = remove(&root, &a.id, now - day).unwrap();
        assert!(second.starts_with(&format!("{}-", a.id)));
        // A folder without a marker (older app versions) is never purged.
        fs::create_dir_all(root.join("trash").join("OLD")).unwrap();

        assert_eq!(purge_trash(&root, now), 1);
        assert!(!root.join("trash").join(&first).exists());
        assert!(root.join("trash").join(&second).is_dir());
        assert!(root.join("trash").join("OLD").is_dir());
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
    fn parses_iso8601_round_trip() {
        for ms in [0, 951_782_400_000, 1_796_386_712_643, 4_102_444_799_999] {
            assert_eq!(parse_iso8601(&crate::runtime::iso8601(ms)), Some(ms));
        }
        assert_eq!(
            parse_iso8601("2026-12-04T12:18:32Z"),
            Some(1_796_386_712_000)
        );
        assert_eq!(parse_iso8601("2026-13-04T12:18:32Z"), None);
        assert_eq!(parse_iso8601("garbage"), None);
    }

    #[test]
    fn rename_song_json_keeps_history() {
        let root = temp_root("rename-json");
        let song = br#"{"format":"fretline.song","version":1,"meta":{"title":"Riff","revision":3,"tags":["x"]},"tracks":[]}"#;
        let a = import(&root, "riff.json", song).unwrap();
        rename(&root, &a.id, "  Better Riff ", Some("Me")).unwrap();
        let dir = root.join("library").join(&a.id);
        let now: Value = serde_json::from_slice(&fs::read(dir.join("song.json")).unwrap()).unwrap();
        assert_eq!(now["meta"]["title"], "Better Riff");
        assert_eq!(now["meta"]["artist"], "Me");
        assert_eq!(now["meta"]["revision"], 4);
        assert_eq!(now["meta"]["tags"], json!(["x"]));
        assert_eq!(now["tracks"], json!([]));
        assert!(now["meta"]["updatedAt"].is_string());
        assert_eq!(fs::read(dir.join("history").join("3.json")).unwrap(), song);
        // Same title again is not a new revision.
        rename(&root, &a.id, "Better Riff", Some("Me")).unwrap();
        assert!(!dir.join("history").join("4.json").exists());
        assert!(rename(&root, &a.id, "   ", None).is_err());
        assert!(rename(&root, &a.id, &"x".repeat(121), None).is_err());
        for _ in 0..25 {
            let t = format!("T{}", ulid::Ulid::generate());
            rename(&root, &a.id, &t, None).unwrap();
        }
        assert_eq!(fs::read_dir(dir.join("history")).unwrap().count(), 20);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn set_instrument_writes_a_revision() {
        let root = temp_root("set-instrument");
        let song = br#"{"format":"fretline.song","version":1,"meta":{"title":"Riff","revision":2},"tracks":[{"id":"gtr","kind":"guitar"},{"id":"drm","kind":"drums"}]}"#;
        let a = import(&root, "riff.json", song).unwrap();
        set_instrument(&root, &a.id, 0, "nylon_guitar").unwrap();
        let dir = root.join("library").join(&a.id);
        let now: Value = serde_json::from_slice(&fs::read(dir.join("song.json")).unwrap()).unwrap();
        assert_eq!(now["tracks"][0]["instrument"], "nylon_guitar");
        assert_eq!(now["meta"]["revision"], 3);
        assert_eq!(fs::read(dir.join("history").join("2.json")).unwrap(), song);
        // Same sound again is not a new revision.
        set_instrument(&root, &a.id, 0, "nylon_guitar").unwrap();
        assert!(!dir.join("history").join("3.json").exists());
        assert!(set_instrument(&root, &a.id, 1, "clean_guitar").is_err());
        assert!(set_instrument(&root, &a.id, 5, "clean_guitar").is_err());
        assert!(set_instrument(&root, &a.id, 0, "Bad Name").is_err());
        assert!(set_instrument(&root, &a.id, 0, "drums").is_err());
        let gp = import(&root, "x.gp5", b"not really gp").unwrap();
        assert!(set_instrument(&root, &gp.id, 0, "clean_guitar").is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn save_song_squashes_an_edit_session() {
        let root = temp_root("save-song");
        let song = br#"{"format":"fretline.song","version":1,"meta":{"title":"Riff","revision":2},"tracks":[]}"#;
        let a = import(&root, "riff.json", song).unwrap();
        let dir = root.join("library").join(&a.id);
        let edit = |t: &str| {
            format!(
                r#"{{"format":"fretline.song","version":1,"meta":{{"title":"{t}","revision":1}},"tracks":[]}}"#
            )
        };
        assert_eq!(save_song(&root, &a.id, &edit("A"), 2, false).unwrap(), 3);
        assert_eq!(save_song(&root, &a.id, &edit("B"), 3, true).unwrap(), 4);
        let now: Value = serde_json::from_slice(&fs::read(dir.join("song.json")).unwrap()).unwrap();
        assert_eq!(now["meta"]["title"], "B");
        assert_eq!(now["meta"]["revision"], 4);
        assert!(now["meta"]["updatedAt"].is_string());
        // One history entry for the session: the song as it was before it.
        assert_eq!(fs::read(dir.join("history").join("2.json")).unwrap(), song);
        assert!(!dir.join("history").join("3.json").exists());
        // A stale base revision is a conflict and writes nothing.
        let err = save_song(&root, &a.id, &edit("C"), 3, true).unwrap_err();
        assert!(err.starts_with("E_CONFLICT"), "{err}");
        assert!(save_song(&root, &a.id, "{}", 4, false).is_err());
        let gp = import(&root, "x.gp5", b"not really gp").unwrap();
        assert!(save_song(&root, &gp.id, &edit("A"), 1, false).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn history_lists_revisions_newest_first() {
        let root = temp_root("history");
        let song = br#"{"format":"fretline.song","version":1,"meta":{"title":"Riff","revision":1,"updatedBy":"claude"},"tracks":[]}"#;
        let a = import(&root, "riff.json", song).unwrap();
        let edit = r#"{"format":"fretline.song","version":1,"meta":{"title":"Mine","revision":1,"updatedBy":"user"},"tracks":[]}"#;
        save_song(&root, &a.id, edit, 1, false).unwrap();
        let h = history(&root, &a.id).unwrap();
        assert_eq!(h.iter().map(|r| r.revision).collect::<Vec<_>>(), vec![2, 1]);
        assert!(h[0].current);
        assert_eq!(h[0].updated_by.as_deref(), Some("user"));
        assert_eq!(h[1].updated_by.as_deref(), Some("claude"));
        assert_eq!(read_revision(&root, &a.id, 1).unwrap().as_bytes(), song);
        assert!(read_revision(&root, &a.id, 9).is_err());
        let gp = import(&root, "x.gp5", b"not really gp").unwrap();
        assert!(history(&root, &gp.id).unwrap().is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rejects_bad_input() {
        let root = temp_root("bad");
        assert!(import(&root, "x.mp3", b"").is_err());
        assert!(read(&root, "../settings").is_err());
        assert!(remove(&root, "..", 0).is_err());
        assert!(restore(&root, "A1", "../library").is_err());
        assert!(restore(&root, "A1", "B1").is_err());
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
