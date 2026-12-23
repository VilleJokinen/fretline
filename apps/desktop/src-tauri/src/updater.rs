//! In-app updates (docs/12#releases): the Tauri updater reads `latest.json` from the newest
//! release, trying the hosts in downloads.json in order (docs/12-dev-setup.md#download-hosts),
//! and only installs installers signed with the key whose public half is in tauri.conf.json.
//! The UI asks; nothing installs without a click.
//!
//! After an update the standalone MCP server is still the old version: `sync_mcp_server`
//! replaces it at startup with the one from the new version's release.

use crate::paths::PRODUCT_NAME;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterBuilder, UpdaterExt};

/// The update found by the last check, and its installer once downloaded. Both stay after a
/// failure, so the banner's button tries again.
#[derive(Default)]
pub struct Pending(Mutex<Option<Ready>>);

#[derive(Clone)]
struct Ready {
    update: Update,
    installer: Option<Arc<Vec<u8>>>,
}

impl Pending {
    fn get(&self) -> Result<Ready, String> {
        self.0
            .lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or_else(|| "No update to install; check again.".into())
    }
}

/// A server that stops answering fails the check or the download instead of leaving it hanging.
/// The limit is on silence, not on the whole download, so a slow line still gets there.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
const STALL_TIMEOUT: Duration = Duration::from_secs(60);

fn with_timeouts(builder: UpdaterBuilder, connect: Duration, stall: Duration) -> UpdaterBuilder {
    builder.configure_client(move |c| c.connect_timeout(connect).read_timeout(stall))
}

/// Ask each host's `latest.json` in turn. The plugin's own list of endpoints stops at a host that
/// answers 200 with something that isn't `latest.json` (a parked domain's page), so each gets its
/// own check.
async fn check_hosts<R: Runtime>(
    app: &AppHandle<R>,
    urls: &[String],
    configure: impl Fn(UpdaterBuilder) -> UpdaterBuilder,
) -> Result<Option<Update>, String> {
    let mut last = "no download address".to_string();
    for url in urls {
        let endpoint: tauri::Url = url.parse().map_err(|_| format!("bad address: {url}"))?;
        let updater = configure(app.updater_builder())
            .endpoints(vec![endpoint])
            .map_err(|e| e.to_string())?
            .build()
            .map_err(|e| e.to_string())?;
        match updater.check().await {
            Ok(update) => return Ok(update),
            Err(e) => {
                crate::diag::log("warn", &format!("update check at {url} failed: {e}"));
                last = e.to_string();
            }
        }
    }
    Err(format!("Could not check for updates: {last}"))
}

/// Download the installer from the address in `latest.json`, then from the same release on the
/// other hosts. Every copy has to carry the same signature.
async fn download_verified(
    update: &Update,
    urls: &[String],
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<Vec<u8>, String> {
    let mut last = "no download address".to_string();
    for url in urls {
        let mut from = update.clone();
        from.download_url = url.parse().map_err(|_| format!("bad address: {url}"))?;
        let mut downloaded = 0u64;
        let got = from
            .download(
                |chunk, total| {
                    downloaded += chunk as u64;
                    progress(downloaded, total);
                },
                || {},
            )
            .await;
        match got {
            Ok(bytes) => return Ok(bytes),
            Err(e) => {
                crate::diag::log("warn", &format!("update download from {url} failed: {e}"));
                last = e.to_string();
            }
        }
    }
    Err(format!(
        "The update could not be downloaded: {last}. {PRODUCT_NAME} is unchanged; you can try again."
    ))
}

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
    let root = state.root.clone();
    let update = check_hosts(&app, &crate::downloads::latest_json_urls(), |b| {
        with_timeouts(b, CONNECT_TIMEOUT, STALL_TIMEOUT).on_before_exit(before_exit(&root))
    })
    .await?;
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        current_version: u.current_version.clone(),
        notes: u.body.clone().filter(|b| !b.trim().is_empty()),
    });
    *pending.0.lock().map_err(|e| e.to_string())? = update.map(|update| Ready {
        update,
        installer: None,
    });
    Ok(info)
}

/// Download and verify the checked update. Nothing is installed yet and the app keeps running;
/// a second call after a finished download returns at once.
#[tauri::command]
pub async fn update_download(app: AppHandle, pending: State<'_, Pending>) -> Result<(), String> {
    let mut ready = pending.get()?;
    if let Some(msg) = unsupported_install() {
        return Err(msg.into());
    }
    if ready.installer.is_some() {
        return Ok(());
    }
    let urls = crate::downloads::mirrors(ready.update.download_url.as_str());
    let bytes = download_verified(&ready.update, &urls, |downloaded, total| {
        let _ = app.emit("update:progress", Progress { downloaded, total });
    })
    .await?;
    ready.installer = Some(Arc::new(bytes));
    *pending.0.lock().map_err(|e| e.to_string())? = Some(ready);
    Ok(())
}

/// Install the downloaded update and restart. On Windows the installer takes over and the app
/// exits at once; `before_exit` runs first, since normal exit handlers don't. So the UI saves
/// everything before it calls this.
#[tauri::command]
pub async fn update_install(app: AppHandle, pending: State<'_, Pending>) -> Result<(), String> {
    let ready = pending.get()?;
    let bytes = ready.installer.ok_or("The update isn't downloaded yet.")?;
    ready.update.install(bytes.as_slice()).map_err(|e| {
        format!("The update could not be installed: {e}. {PRODUCT_NAME} is unchanged; you can try again.")
    })?;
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
#[path = "updater_tests.rs"]
mod failure_tests;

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
