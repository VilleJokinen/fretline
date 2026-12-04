//! Data directory resolution and layout (docs/05, docs/09).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

pub const IDENTIFIER: &str = "fi.villejokinen.fretline";

/// `FRETLINE_HOME` if set and non-empty, else `<OS data dir>/fi.villejokinen.fretline`.
/// Must match `resolveDataDir()` in song-core and the MCP server.
pub fn resolve_data_dir() -> PathBuf {
    match std::env::var_os("FRETLINE_HOME") {
        Some(v) if !v.is_empty() => PathBuf::from(v),
        _ => dirs::data_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join(IDENTIFIER),
    }
}

/// Create the folders the app writes into. Idempotent.
pub fn ensure_layout(root: &Path) -> io::Result<()> {
    for dir in [
        "library",
        "stats",
        "soundfonts",
        "runtime/commands",
        "trash",
        "logs",
        "state",
    ] {
        fs::create_dir_all(root.join(dir))?;
    }
    Ok(())
}

/// Song ids are folder names: ULIDs in practice. Anything that could escape the
/// library folder or hit a reserved Windows name is rejected.
pub fn is_valid_id(id: &str) -> bool {
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "LPT1"];
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        && !reserved.contains(&id.to_ascii_uppercase().as_str())
}

pub fn song_dir(root: &Path, id: &str) -> Option<PathBuf> {
    is_valid_id(id).then(|| root.join("library").join(id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids() {
        assert!(is_valid_id("01JE8Q7Z3K5V9X2M4N6P8R0T1W"));
        assert!(!is_valid_id(""));
        assert!(!is_valid_id("../etc"));
        assert!(!is_valid_id("a/b"));
        assert!(!is_valid_id("con"));
        assert!(!is_valid_id(&"x".repeat(65)));
    }

    #[test]
    fn env_override() {
        // Only checks the non-env branch shape; the env var is process-global.
        let d = resolve_data_dir();
        assert!(d.ends_with(IDENTIFIER) || std::env::var_os("FRETLINE_HOME").is_some());
    }
}
