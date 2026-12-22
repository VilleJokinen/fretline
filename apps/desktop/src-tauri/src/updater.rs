//! In-app updates (docs/12#releases): the Tauri updater reads `latest.json` from the newest
//! release, trying the hosts in downloads.json in order (docs/12-dev-setup.md#download-hosts),
//! and only installs installers signed with the key whose public half is in tauri.conf.json.
//! The UI asks; nothing installs without a click.
//!
//! After an update the standalone MCP server is still the old version: `sync_mcp_server`
//! replaces it at startup with the one from the new version's release.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The update found by the last check, kept until the user installs it.
#[derive(Default)]
pub struct Pending(Mutex<Option<Update>>);

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current_version: String,
    /// Release notes (Markdown) from latest.json.
    notes: Option<String>,
}

#[derive(serde::Serialize, Clone)]
pub struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

/// Development builds never update themselves: they'd be replaced by a release.
const ENABLED: bool = !cfg!(debug_assertions);

#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    pending: State<'_, Pending>,
    state: State<'_, crate::AppState>,
) -> Result<Option<UpdateInfo>, String> {
    if !ENABLED {
        return Ok(None);
    }
    if let Some(msg) = unsupported_install() {
        return Err(msg.into());
    }
    let endpoints = crate::downloads::latest_json_urls()
        .iter()
        .map(|u| u.parse())
        .collect::<Result<Vec<tauri::Url>, _>>()
        .map_err(|e| e.to_string())?;
    let update = app
        .updater_builder()
        .endpoints(endpoints)
        .map_err(|e| e.to_string())?
        .on_before_exit(before_exit(&state.root))
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| format!("Could not check for updates: {e}"))?;
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        current_version: u.current_version.clone(),
        notes: u.body.clone().filter(|b| !b.trim().is_empty()),
    });
    *pending.0.lock().map_err(|e| e.to_string())? = update;
    Ok(info)
}

/// Download, verify and install the checked update, then restart. On Windows the installer
/// takes over and the app exits; `before_exit` runs first, since normal exit handlers don't.
#[tauri::command]
pub async fn update_install(app: AppHandle, pending: State<'_, Pending>) -> Result<(), String> {
    let update = pending
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("No update to install; check again.")?;
    if let Some(msg) = unsupported_install() {
        return Err(msg.into());
    }
    let mut downloaded = 0u64;
    let progress = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = progress.emit("update:progress", Progress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|e| format!("Update failed: {e}"))?;
    app.restart()
}

/// Linux updates in place only as an AppImage (`APPIMAGE` is set by its launcher). A `.deb` or
/// distro package is updated by installing the new package. The Microsoft Store updates its
/// MSIX package itself (docs/adr/0012).
fn unsupported_install() -> Option<&'static str> {
    if crate::paths::package_family_name().is_some() {
        return Some("This copy is updated by the Microsoft Store.");
    }
    (cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_none()).then_some(
        "This install can't update itself. Download the new version from the GitHub releases page.",
    )
}

/// Whether the installed standalone server is from another app version and should be replaced.
/// A server the user never installed stays uninstalled.
pub fn server_needs_sync(installed: Option<&str>, app_version: &str) -> bool {
    matches!(installed, Some(v) if v != app_version)
}

/// Replace an installed MCP server from an older (or newer) version with this version's.
/// Runs on a background thread at startup; failures leave the old server working and show up
/// as "Update server" in Settings → Claude.
pub fn sync_mcp_server(app: &AppHandle, dir: PathBuf, version: String) {
    if !ENABLED || !server_needs_sync(crate::mcp::installed_version(&dir).as_deref(), &version) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || match crate::mcp::install_server(&dir, &version) {
        Ok(_) => {
            let _ = app.emit("mcp:updated", &version);
        }
        Err(e) => crate::diag::log(
            "warn",
            &format!("MCP server update to {version} failed: {e}"),
        ),
    });
}

/// Hook run right before the Windows installer replaces the app.
fn before_exit(root: &Path) -> impl Fn() + Send + Sync + 'static {
    let root = root.to_path_buf();
    move || crate::runtime::remove_heartbeat(&root)
}

#[cfg(test)]
mod tests {
    use super::server_needs_sync;

    #[test]
    fn syncs_only_an_installed_server_of_another_version() {
        assert!(!server_needs_sync(None, "0.2.0"));
        assert!(!server_needs_sync(Some("0.2.0"), "0.2.0"));
        assert!(server_needs_sync(Some("0.1.0"), "0.2.0"));
        assert!(server_needs_sync(Some("0.3.0"), "0.2.0"));
    }
}
