//! Key/value persistence for the UI: `settings` → settings.json,
//! `view.<id>` → library/<id>/view.json for library songs, anything else →
//! state/<key>.json. All writes are atomic.

use crate::fsutil::atomic_write;
use crate::paths::song_dir;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

fn sanitize(key: &str) -> String {
    key.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

pub fn path_for(root: &Path, key: &str) -> PathBuf {
    if key == "settings" {
        return root.join("settings.json");
    }
    if let Some(id) = key.strip_prefix("view.") {
        if let Some(dir) = song_dir(root, id).filter(|d| d.is_dir()) {
            return dir.join("view.json");
        }
    }
    root.join("state").join(format!("{}.json", sanitize(key)))
}

pub fn get(root: &Path, key: &str) -> Option<Value> {
    serde_json::from_slice(&fs::read(path_for(root, key)).ok()?).ok()
}

pub fn set(root: &Path, key: &str, value: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    atomic_write(&path_for(root, key), &bytes).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn routes_keys() {
        let root = std::env::temp_dir().join(format!("fretline-store-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        crate::paths::ensure_layout(&root).unwrap();
        fs::create_dir_all(root.join("library/SONG1")).unwrap();

        assert_eq!(path_for(&root, "settings"), root.join("settings.json"));
        assert_eq!(
            path_for(&root, "view.SONG1"),
            root.join("library/SONG1/view.json")
        );
        assert_eq!(
            path_for(&root, "view.builtin:riff"),
            root.join("state/view.builtin_riff.json")
        );
        assert_eq!(
            path_for(&root, "view.../../x"),
            root.join("state/view..._.._x.json")
        );

        set(&root, "settings", &json!({ "theme": "light" })).unwrap();
        assert_eq!(get(&root, "settings").unwrap()["theme"], "light");
        assert!(get(&root, "missing").is_none());
        fs::remove_dir_all(root).unwrap();
    }
}
