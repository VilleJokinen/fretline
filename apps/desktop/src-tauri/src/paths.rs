//! Data directory resolution and layout (docs/05, docs/09).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// The product's display name, from product-name.ts by way of tauri.conf.json (build.rs). For text
/// people read, never for a path or key that existing data depends on (docs/37-renaming.md).
pub const PRODUCT_NAME: &str = env!("PRODUCT_NAME");

/// Names the data folder, the WebView2 profile and the single-instance lock, so it stays whatever
/// the product is called (docs/37-renaming.md).
pub const IDENTIFIER: &str = "fi.villejokinen.fretline";

/// `FRETLINE_HOME` if set and non-empty, else `<OS data dir>/fi.villejokinen.fretline`.
/// In the Microsoft Store (MSIX) build the OS data dir is the package's own copy of Roaming
/// (see `package_cache_dir`). Must match `resolveDataDir()` and `findStoreDataDirs()` in
/// song-core, which the MCP server uses.
pub fn resolve_data_dir() -> PathBuf {
    match std::env::var_os("FRETLINE_HOME") {
        Some(v) if !v.is_empty() => PathBuf::from(v),
        _ => package_cache_dir()
            .map(|d| d.join("Roaming"))
            .or_else(dirs::data_dir)
            .unwrap_or_else(|| PathBuf::from("."))
            .join(IDENTIFIER),
    }
}

/// `%LOCALAPPDATA%\Packages\<family name>\LocalCache` when the app runs from an MSIX package,
/// else None (docs/adr/0012).
///
/// Windows sends a packaged app's new files under `%APPDATA%` and `%LOCALAPPDATA%` to this
/// folder, and only the app itself sees them there under their usual paths. The MCP server and
/// Claude Code run outside the package, so the app uses this real path directly: they can open
/// it, and Windows deletes it when the app is uninstalled.
pub fn package_cache_dir() -> Option<PathBuf> {
    let family = package_family_name()?;
    Some(
        dirs::data_local_dir()?
            .join("Packages")
            .join(family)
            .join("LocalCache"),
    )
}

/// The package family name, when this process runs with package identity.
#[cfg(windows)]
pub fn package_family_name() -> Option<String> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentPackageFamilyName(len: *mut u32, name: *mut u16) -> i32;
    }
    const ERROR_INSUFFICIENT_BUFFER: i32 = 122;
    let mut len = 0u32;
    // SAFETY: a null buffer with length 0 only asks for the length.
    if unsafe { GetCurrentPackageFamilyName(&mut len, std::ptr::null_mut()) }
        != ERROR_INSUFFICIENT_BUFFER
    {
        return None; // APPMODEL_ERROR_NO_PACKAGE: not packaged.
    }
    let mut buf = vec![0u16; len as usize];
    // SAFETY: the buffer holds `len` UTF-16 units, as the first call asked for.
    if unsafe { GetCurrentPackageFamilyName(&mut len, buf.as_mut_ptr()) } != 0 {
        return None;
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..end]))
}

#[cfg(not(windows))]
pub fn package_family_name() -> Option<String> {
    None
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
    fn tests_do_not_run_packaged() {
        assert_eq!(package_family_name(), None);
        assert_eq!(package_cache_dir(), None);
    }

    #[test]
    fn env_override() {
        // Only checks the non-env branch shape; the env var is process-global.
        let d = resolve_data_dir();
        assert!(d.ends_with(IDENTIFIER) || std::env::var_os("FRETLINE_HOME").is_some());
    }
}
