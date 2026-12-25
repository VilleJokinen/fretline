//! MCP ↔ app runtime files (docs/09): the heartbeat `runtime/app.json`, written
//! every 2 s while the app runs, and the command queue `runtime/commands/`,
//! written by the MCP server and drained here.

use crate::fsutil::{atomic_write, is_tmp};
use crate::paths::is_valid_id;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Commands older than this are dropped unhandled: no surprise song switches hours later.
pub const COMMAND_MAX_AGE_MS: u64 = 10 * 60 * 1000;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// What the UI reports: `openSongId`, `position`, `playing`.
#[derive(Default)]
pub struct UiState(pub Map<String, Value>);

fn heartbeat_path(root: &Path) -> PathBuf {
    root.join("runtime").join("app.json")
}

pub fn heartbeat(pid: u32, version: &str, now: u64, ui: &UiState) -> Value {
    let mut v = json!({ "pid": pid, "version": version, "updatedAt": iso8601(now) });
    let obj = v.as_object_mut().unwrap();
    for key in [
        "openSongId",
        "position",
        "playing",
        "practice",
        "tracks",
        "reverb",
        "editor",
        "mode",
    ] {
        if let Some(x) = ui.0.get(key) {
            obj.insert(key.into(), x.clone());
        }
    }
    v
}

pub fn write_heartbeat(root: &Path, beat: &Value) -> std::io::Result<()> {
    atomic_write(
        &heartbeat_path(root),
        &serde_json::to_vec_pretty(beat).unwrap(),
    )
}

pub fn remove_heartbeat(root: &Path) {
    let _ = fs::remove_file(heartbeat_path(root));
}

fn command_files(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(root.join("runtime").join("commands")) else {
        return vec![];
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| !is_tmp(p) && p.extension().is_some_and(|e| e == "json"))
        .collect();
    // ULID names sort in creation order.
    files.sort();
    files
}

pub fn has_commands(root: &Path) -> bool {
    !command_files(root).is_empty()
}

/// Whether a fresh `open` command waits. Leaves the queue as it is.
pub fn has_open_command(root: &Path, now: u64) -> bool {
    command_files(root).iter().any(|path| {
        is_fresh(path, now)
            && fs::read(path)
                .ok()
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                .is_some_and(|c| is_open_command(&c))
    })
}

/// A command file is named by its ULID, which holds the time it was written.
fn is_fresh(path: &Path, now: u64) -> bool {
    path.file_stem()
        .and_then(|s| s.to_str())
        .and_then(|s| ulid::Ulid::from_string(s).ok())
        .is_some_and(|u| now.saturating_sub(u.timestamp_ms()) <= COMMAND_MAX_AGE_MS)
}

/// Valid `open`, `audio`, `playback`, `mixer` and `sharedEdit` commands in queue order. Every file read is deleted: handled,
/// stale, unknown and malformed alike.
pub fn take_commands(root: &Path, now: u64) -> Vec<Value> {
    let mut out = vec![];
    for path in command_files(root) {
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        let cmd = fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
        let _ = fs::remove_file(&path);
        let fresh = is_fresh(&path, now);
        match cmd {
            Some(c)
                if fresh
                    && (is_open_command(&c)
                        || is_audio_command(&c)
                        || is_playback_command(&c)
                        || is_mixer_command(&c)
                        || is_shared_edit_command(&c)
                        || is_shared_note_command(&c)) =>
            {
                out.push(c)
            }
            // The command itself may carry song content, so only its type is logged.
            Some(c) if fresh => crate::diag::log(
                "warn",
                &format!(
                    "ignoring unknown runtime command {stem}: {}",
                    c.get("cmd").and_then(Value::as_str).unwrap_or("?")
                ),
            ),
            _ => crate::diag::log(
                "warn",
                &format!("dropping stale or unreadable runtime command {stem}"),
            ),
        }
    }
    out
}

fn is_open_command(c: &Value) -> bool {
    c["v"] == 1 && c["cmd"] == "open" && c["songId"].as_str().is_some_and(is_valid_id)
}

/// `audio`: reverb 0–1 and/or soundFont (`default` or a file in soundfonts/).
fn is_audio_command(c: &Value) -> bool {
    let reverb = c.get("reverb");
    let sound_font = c.get("soundFont");
    let reverb_ok = reverb.is_none_or(|r| r.as_f64().is_some_and(|x| (0.0..=1.0).contains(&x)));
    let font_ok = sound_font.is_none_or(|f| {
        f.as_str()
            .is_some_and(|s| s == "default" || crate::soundfonts::valid_name(s))
    });
    c["v"] == 1
        && c["cmd"] == "audio"
        && (reverb.is_some() || sound_font.is_some())
        && reverb_ok
        && font_ok
}

fn is_bool(c: &Value, key: &str) -> bool {
    c.get(key).is_none_or(Value::is_boolean)
}

fn is_bar(v: &Value) -> bool {
    v.as_u64().is_some_and(|n| n >= 1)
}

/// `playback`: any of playing, seek, speed (0.25–2), loop, metronome, countIn, trainer; at least one.
fn is_playback_command(c: &Value) -> bool {
    if c["v"] != 1 || c["cmd"] != "playback" {
        return false;
    }
    let keys = [
        "playing",
        "seek",
        "speed",
        "loop",
        "metronome",
        "countIn",
        "trainer",
    ];
    if !keys.iter().any(|k| c.get(*k).is_some()) {
        return false;
    }
    let speed_ok = c
        .get("speed")
        .is_none_or(|s| s.as_f64().is_some_and(|x| (0.25..=2.0).contains(&x)));
    let section_ok = |o: &Value| o.get("section").is_none_or(Value::is_string);
    let seek_ok = c
        .get("seek")
        .is_none_or(|s| s.is_object() && section_ok(s) && s.get("bar").is_none_or(is_bar));
    let loop_ok = c.get("loop").is_none_or(|l| {
        l.is_object()
            && section_ok(l)
            && is_bool(l, "enabled")
            && l.get("fromBar").is_none_or(is_bar)
            && l.get("toBar").is_none_or(is_bar)
    });
    speed_ok
        && seek_ok
        && loop_ok
        && ["playing", "metronome", "countIn", "trainer"]
            .iter()
            .all(|k| is_bool(c, k))
}

/// `mixer`: a `tracks` list of { index, mute?, solo?, volume? 0–1, pan? −1–1, reverb? 0–1 }
/// and/or the song's `reverb` 0–1; at least one change.
fn is_mixer_command(c: &Value) -> bool {
    let in_range = |v: Option<&Value>, lo: f64, hi: f64| {
        v.is_none_or(|v| v.as_f64().is_some_and(|x| (lo..=hi).contains(&x)))
    };
    let tracks = match c.get("tracks") {
        None => Some(&[][..]),
        Some(ts) => ts.as_array().map(Vec::as_slice),
    };
    c["v"] == 1
        && c["cmd"] == "mixer"
        && in_range(c.get("reverb"), 0.0, 1.0)
        && tracks.is_some_and(|ts| {
            (!ts.is_empty() || c.get("reverb").is_some())
                && ts.iter().all(|t| {
                    t["index"].as_u64().is_some()
                        && is_bool(t, "mute")
                        && is_bool(t, "solo")
                        && in_range(t.get("volume"), 0.0, 1.0)
                        && in_range(t.get("pan"), -1.0, 1.0)
                        && in_range(t.get("reverb"), 0.0, 1.0)
                        && ["mute", "solo", "volume", "pan", "reverb"]
                            .iter()
                            .any(|k| t.get(*k).is_some())
                })
        })
}

/// `sharedEdit`: a shared song id, the song Claude read (`base`) and the new version (`song`).
fn is_shared_edit_command(c: &Value) -> bool {
    c["v"] == 1
        && c["cmd"] == "sharedEdit"
        && c["songId"]
            .as_str()
            .is_some_and(|s| s.starts_with("shared-") && is_valid_id(s))
        && c["base"].is_object()
        && c["song"].is_object()
}

/// `sharedNote`: Claude adds a note to a bar of the open shared song (`bar`, 1-based, and
/// `text`), or resolves one (`resolve`: the note's id).
fn is_shared_note_command(c: &Value) -> bool {
    let add = c["bar"].as_u64().is_some_and(|b| b >= 1)
        && c["text"]
            .as_str()
            .is_some_and(|t| !t.is_empty() && t.len() <= 8000);
    let resolve = c["resolve"]
        .as_str()
        .is_some_and(|r| !r.is_empty() && r.len() <= 64);
    c["v"] == 1
        && c["cmd"] == "sharedNote"
        && c["songId"]
            .as_str()
            .is_some_and(|s| s.starts_with("shared-") && is_valid_id(s))
        && (add || resolve)
}

fn shared_dir(root: &Path) -> PathBuf {
    root.join("runtime").join("shared")
}

/// Largest shared song file the app writes.
pub const SHARED_MAX_BYTES: usize = 32_000_000;

/// `runtime/shared/<id>.json`: the open shared song, for the MCP server to read.
pub fn write_shared(root: &Path, id: &str, text: &str) -> std::io::Result<()> {
    if !id.starts_with("shared-") || !is_valid_id(id) {
        return Err(std::io::Error::other("invalid shared song id"));
    }
    if text.len() > SHARED_MAX_BYTES {
        return Err(std::io::Error::other("shared song too large"));
    }
    atomic_write(
        &shared_dir(root).join(format!("{id}.json")),
        text.as_bytes(),
    )
}

/// Delete every `runtime/shared/*.json`; errors and a missing folder are ignored.
pub fn clear_shared(root: &Path) {
    let Ok(entries) = fs::read_dir(shared_dir(root)) else {
        return;
    };
    for path in entries.flatten().map(|e| e.path()) {
        if path.extension().is_some_and(|e| e == "json") {
            let _ = fs::remove_file(path);
        }
    }
}

/// Milliseconds since the epoch as `YYYY-MM-DDTHH:MM:SS.mmmZ`.
pub fn iso8601(ms: u64) -> String {
    let secs = ms / 1000;
    let (days, rem) = ((secs / 86_400) as i64, secs % 86_400);
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60,
        ms % 1000
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("fretline-rt-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        crate::paths::ensure_layout(&root).unwrap();
        root
    }

    #[test]
    fn formats_iso8601() {
        assert_eq!(iso8601(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso8601(1_796_386_712_643), "2026-12-04T12:18:32.643Z");
        assert_eq!(iso8601(951_782_400_000), "2000-02-29T00:00:00.000Z");
    }

    #[test]
    fn heartbeat_carries_ui_state() {
        let mut ui = UiState::default();
        ui.0.insert("openSongId".into(), json!("01JE8Q7Z3K5V9X2M4N6P8R0T1W"));
        ui.0.insert("playing".into(), json!(true));
        ui.0.insert("junk".into(), json!(1));
        ui.0.insert("mode".into(), json!("edit"));
        let b = heartbeat(7, "0.1.0", 0, &ui);
        assert_eq!(b["mode"], "edit");
        assert_eq!(b["pid"], 7);
        assert_eq!(b["playing"], true);
        assert_eq!(b["openSongId"], "01JE8Q7Z3K5V9X2M4N6P8R0T1W");
        assert!(b.get("junk").is_none());

        let root = temp_root("hb");
        write_heartbeat(&root, &b).unwrap();
        assert!(heartbeat_path(&root).is_file());
        remove_heartbeat(&root);
        assert!(!heartbeat_path(&root).exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn takes_fresh_open_commands_in_order() {
        let root = temp_root("cmd");
        let dir = root.join("runtime").join("commands");
        let now = 1_796_386_712_643u64;
        let id = "01JE8Q7Z3K5V9X2M4N6P8R0T1W";
        let write = |t: u64, v: Value| {
            let name = ulid::Ulid::from_parts(t, 1).to_string();
            fs::write(dir.join(format!("{name}.json")), v.to_string()).unwrap();
        };
        write(
            now - 1000,
            json!({ "v": 1, "cmd": "open", "songId": id, "bar": 2 }),
        );
        write(
            now - 2000,
            json!({ "v": 1, "cmd": "open", "songId": id, "bar": 1 }),
        );
        write(
            now - COMMAND_MAX_AGE_MS - 1,
            json!({ "v": 1, "cmd": "open", "songId": id }),
        );
        write(now - 500, json!({ "v": 1, "cmd": "seek", "songId": id }));
        write(
            now - 400,
            json!({ "v": 1, "cmd": "open", "songId": "../x" }),
        );
        fs::write(dir.join("garbage.json"), "{").unwrap();
        fs::write(dir.join("x.json.tmp-1"), "{}").unwrap();

        assert!(has_commands(&root));
        assert!(has_open_command(&root, now));
        assert!(!has_open_command(&root, now + 2 * COMMAND_MAX_AGE_MS));
        let cmds = take_commands(&root, now);
        assert_eq!(cmds.len(), 2);
        assert_eq!(cmds[0]["bar"], 1);
        assert_eq!(cmds[1]["bar"], 2);
        // Everything but the half-written temp file is gone.
        let left: Vec<_> = fs::read_dir(&dir).unwrap().flatten().collect();
        assert_eq!(left.len(), 1);
        assert!(!has_commands(&root));
        assert!(!has_open_command(&root, now));
        write(now - 100, json!({ "v": 1, "cmd": "audio", "reverb": 0.5 }));
        assert!(!has_open_command(&root, now));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn writes_and_clears_shared_song_files() {
        let root = temp_root("shared");
        let id = "shared-0123456789abcdef-AbC_-123xyZ0";
        write_shared(&root, id, "{\"a\":1}").unwrap();
        let file = shared_dir(&root).join(format!("{id}.json"));
        assert_eq!(fs::read_to_string(&file).unwrap(), "{\"a\":1}");
        write_shared(&root, id, "{}").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "{}");
        assert!(write_shared(&root, "01JE8Q7Z3K5V9X2M4N6P8R0T1W", "{}").is_err());
        assert!(write_shared(&root, "shared-../x", "{}").is_err());
        clear_shared(&root);
        assert!(!file.exists());
        clear_shared(&root);
        fs::remove_dir_all(root).unwrap();
    }

    fn shared_fixture(name: &str) -> Value {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../packages/fixtures/runtime")
            .join(name);
        serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
    }

    /// packages/fixtures/runtime/ is the contract with the MCP server (TS tests use the same files).
    #[test]
    fn matches_the_shared_runtime_contract() {
        let cmd = shared_fixture("open-command.json");
        assert!(is_open_command(&cmd));
        let audio = shared_fixture("audio-command.json");
        assert!(is_audio_command(&audio));
        assert!(!is_audio_command(&json!({ "v": 1, "cmd": "audio" })));
        assert!(!is_audio_command(
            &json!({ "v": 1, "cmd": "audio", "reverb": 2 })
        ));
        assert!(!is_audio_command(
            &json!({ "v": 1, "cmd": "audio", "soundFont": "../x.sf2" })
        ));
        assert!(is_audio_command(
            &json!({ "v": 1, "cmd": "audio", "soundFont": "default" })
        ));

        let playback = shared_fixture("playback-command.json");
        assert!(is_playback_command(&playback));
        assert!(!is_playback_command(&json!({ "v": 1, "cmd": "playback" })));
        assert!(!is_playback_command(
            &json!({ "v": 1, "cmd": "playback", "speed": 3 })
        ));
        assert!(!is_playback_command(
            &json!({ "v": 1, "cmd": "playback", "loop": { "fromBar": 0 } })
        ));
        assert!(is_playback_command(
            &json!({ "v": 1, "cmd": "playback", "playing": false })
        ));
        let mixer = shared_fixture("mixer-command.json");
        assert!(is_mixer_command(&mixer));
        assert!(!is_mixer_command(
            &json!({ "v": 1, "cmd": "mixer", "tracks": [] })
        ));
        assert!(!is_mixer_command(
            &json!({ "v": 1, "cmd": "mixer", "tracks": [{ "index": 0 }] })
        ));
        assert!(!is_mixer_command(
            &json!({ "v": 1, "cmd": "mixer", "tracks": [{ "index": 0, "volume": 2 }] })
        ));
        assert!(is_mixer_command(
            &json!({ "v": 1, "cmd": "mixer", "reverb": 0.4 })
        ));
        assert!(is_mixer_command(
            &json!({ "v": 1, "cmd": "mixer", "tracks": [{ "index": 0, "pan": -1 }] })
        ));
        assert!(!is_mixer_command(
            &json!({ "v": 1, "cmd": "mixer", "tracks": [{ "index": 0, "pan": -1.5 }] })
        ));
        assert!(!is_mixer_command(
            &json!({ "v": 1, "cmd": "mixer", "tracks": [{ "index": 0, "reverb": 2 }] })
        ));
        assert!(!is_mixer_command(
            &json!({ "v": 1, "cmd": "mixer", "reverb": 1.5 })
        ));

        let shared = shared_fixture("shared-edit-command.json");
        assert!(is_shared_edit_command(&shared));
        let mut bad_id = shared.clone();
        bad_id["songId"] = json!("abc");
        assert!(!is_shared_edit_command(&bad_id));
        let mut no_base = shared.clone();
        no_base.as_object_mut().unwrap().remove("base");
        assert!(!is_shared_edit_command(&no_base));
        let mut bad_song = shared.clone();
        bad_song["song"] = json!("x");
        assert!(!is_shared_edit_command(&bad_song));

        let note = shared_fixture("shared-note-command.json");
        assert!(is_shared_note_command(&note));
        let mut no_text = note.clone();
        no_text.as_object_mut().unwrap().remove("text");
        assert!(!is_shared_note_command(&no_text));
        let mut bar0 = note.clone();
        bar0["bar"] = json!(0);
        assert!(!is_shared_note_command(&bar0));
        let song_id = note["songId"].clone();
        assert!(is_shared_note_command(&json!({
            "v": 1, "cmd": "sharedNote", "songId": song_id, "resolve": "abc123"
        })));

        let expected = shared_fixture("heartbeat.json");
        let mut ui = UiState::default();
        for key in [
            "openSongId",
            "position",
            "playing",
            "practice",
            "tracks",
            "reverb",
            "editor",
            "mode",
        ] {
            ui.0.insert(key.into(), expected[key].clone());
        }
        let now = 1_796_386_712_643;
        assert_eq!(iso8601(now), expected["updatedAt"]);
        assert_eq!(heartbeat(4242, "0.1.0", now, &ui), expected);
    }
}
