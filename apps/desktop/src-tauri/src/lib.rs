//! Fretline desktop shell: data directory, library IPC, settings files and a
//! debounced watcher on `library/` that tells the UI about outside changes
//! (for example songs written by the MCP server).

mod account;
mod backing;
#[cfg(test)]
mod damaged_tests;
mod diag;
mod downloads;
mod flac;
mod fsutil;
mod library;
mod mcp;
mod old_model;
mod open_files;
mod paths;
mod pitch;
mod recorder;
mod recordings;
mod runtime;
mod share;
mod soundfonts;
mod spool;
mod stats;
mod store;
mod transcribe;
mod updater;
#[cfg(test)]
mod upgrade_tests;
mod upload;

use library::LibraryEntry;
use notify_debouncer_mini::{
    new_debouncer, notify::RecursiveMode, DebounceEventResult, DebouncedEventBatch,
};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Emitter, Manager, RunEvent, State};

struct AppState {
    root: PathBuf,
    ui: Arc<Mutex<runtime::UiState>>,
    list_cache: Arc<library::ListCache>,
}

/// Run file reads on the blocking pool. Synchronous commands run on the main
/// thread, where a slow disk or a large library would stall the window.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn data_dir(state: State<AppState>) -> String {
    state.root.display().to_string()
}

#[tauri::command]
async fn library_list(state: State<'_, AppState>) -> Result<Vec<LibraryEntry>, String> {
    let (root, cache) = (state.root.clone(), state.list_cache.clone());
    blocking(move || Ok(library::list_cached(&root, &cache))).await
}

#[tauri::command]
async fn library_entry(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<LibraryEntry>, String> {
    let root = state.root.clone();
    blocking(move || Ok(library::entry(&root, &id))).await
}

/// Raw bytes of the song file, sent without JSON encoding.
#[tauri::command]
async fn library_read(state: State<'_, AppState>, id: String) -> Result<Response, String> {
    let root = state.root.clone();
    blocking(move || library::read(&root, &id).map(Response::new)).await
}

// Writes stay synchronous: they run one at a time in the order the UI sent
// them, so a later kv_set or stats_append can't land before an earlier one.

/// Body: raw file bytes. Header `x-file-name`: URI-encoded original file name.
#[tauri::command]
fn library_import(state: State<AppState>, request: Request) -> Result<LibraryEntry, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw file bytes".into());
    };
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .ok_or("missing x-file-name header")?;
    library::import(&state.root, &name, bytes)
}

#[tauri::command]
fn library_reveal(state: State<AppState>, id: String) -> Result<(), String> {
    let path = library::song_path(&state.root, &id)?;
    mcp::reveal(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn library_remove(state: State<AppState>, id: String) -> Result<String, String> {
    library::remove(&state.root, &id, runtime::now_ms())
}

#[tauri::command]
fn library_restore(state: State<AppState>, id: String, trash_name: String) -> Result<(), String> {
    library::restore(&state.root, &id, &trash_name)
}

#[tauri::command]
fn library_rename(
    state: State<AppState>,
    id: String,
    title: String,
    artist: Option<String>,
) -> Result<(), String> {
    library::rename(&state.root, &id, &title, artist.as_deref())
}

#[tauri::command]
fn library_set_instrument(
    state: State<AppState>,
    id: String,
    track: usize,
    instrument: String,
) -> Result<(), String> {
    library::set_instrument(&state.root, &id, track, &instrument)
}

#[tauri::command]
async fn library_save_song(
    state: State<'_, AppState>,
    id: String,
    json: String,
    base_revision: u64,
    squash: bool,
) -> Result<u64, String> {
    let root = state.root.clone();
    blocking(move || library::save_song(&root, &id, &json, base_revision, squash)).await
}

#[tauri::command]
async fn library_history(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<library::Revision>, String> {
    let root = state.root.clone();
    blocking(move || library::history(&root, &id)).await
}

#[tauri::command]
async fn library_read_revision(
    state: State<'_, AppState>,
    id: String,
    revision: u64,
) -> Result<String, String> {
    let root = state.root.clone();
    blocking(move || library::read_revision(&root, &id, revision)).await
}

#[tauri::command]
async fn soundfont_list(
    state: State<'_, AppState>,
) -> Result<Vec<soundfonts::SoundFontFile>, String> {
    let root = state.root.clone();
    blocking(move || Ok(soundfonts::list(&root))).await
}

/// Raw bytes of a SoundFont in `soundfonts/`, sent without JSON encoding.
#[tauri::command]
async fn soundfont_read(state: State<'_, AppState>, name: String) -> Result<Response, String> {
    let root = state.root.clone();
    blocking(move || soundfonts::read(&root, &name).map(Response::new)).await
}

/// Body: raw file bytes. Header `x-file-name`: URI-encoded original file name.
#[tauri::command]
fn soundfont_import(state: State<AppState>, request: Request) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw file bytes".into());
    };
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .ok_or("missing x-file-name header")?;
    soundfonts::import(&state.root, &name, bytes)
}

#[tauri::command]
fn soundfont_remove(state: State<AppState>, name: String) -> Result<(), String> {
    soundfonts::remove(&state.root, &name)
}

/// Download the "better sounds" pack (~31 MB). Emits `soundfont:progress` with
/// `[loaded, total]` bytes, at most every 1 %. Resolves to the stored file name.
#[tauri::command]
async fn soundfont_download_pack(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let root = state.root.clone();
    blocking(move || {
        let mut last = 0u64;
        soundfonts::download_pack(&root, |loaded, total| {
            let step = (total / 100).max(1);
            if loaded / step != last / step || loaded == total {
                last = loaded;
                let _ = app.emit("soundfont:progress", [loaded, total]);
            }
        })
    })
    .await
}

#[tauri::command]
async fn kv_get(state: State<'_, AppState>, key: String) -> Result<Option<Value>, String> {
    let root = state.root.clone();
    blocking(move || Ok(store::get(&root, &key))).await
}

#[tauri::command]
fn kv_set(state: State<AppState>, key: String, value: Value) -> Result<(), String> {
    store::set(&state.root, &key, &value)
}

/// Append practice events (whole JSON lines) to `stats/<id>.jsonl`.
#[tauri::command]
/// Returns the log's size afterwards, so the UI knows when to compact it.
fn stats_append(state: State<AppState>, id: String, text: String) -> Result<u64, String> {
    stats::append(&state.root, &id, &text)
}

// Stats reads stay synchronous too, so they never interleave with stats_compact.
#[tauri::command]
fn stats_read(state: State<AppState>, id: String) -> Result<String, String> {
    stats::read(&state.root, &id)
}

#[tauri::command]
fn stats_read_summary(state: State<AppState>, id: String) -> Result<String, String> {
    stats::read_summary(&state.root, &id)
}

/// Song id → when its stats were last written, for "last practiced" in the library.
#[tauri::command]
async fn stats_last_practiced(
    state: State<'_, AppState>,
) -> Result<std::collections::HashMap<String, u64>, String> {
    let root = state.root.clone();
    blocking(move || Ok(stats::last_written(&root))).await
}

/// Roll old practice events into `stats/<id>.summary.json` and cut them from the log.
#[tauri::command]
fn stats_compact(
    state: State<AppState>,
    id: String,
    summary: String,
    drop_bytes: usize,
) -> Result<(), String> {
    stats::compact(&state.root, &id, &summary, drop_bytes)
}

/// The MCP server's install state, for Settings → Claude (docs/05#installing).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct McpInfo {
    /// Where the standalone server is (or will be) installed; Claude Code's config points here.
    server_path: String,
    /// Version of the installed server, None when it is not installed.
    installed_version: Option<String>,
    /// The app's version: the release the server and extension are downloaded from.
    app_version: String,
    release_url: String,
    data_dir: String,
    /// FRETLINE_HOME when set: the server must get the same value.
    fretline_home: Option<String>,
    /// Claude apps that connected to a Fretline MCP server, and which server version they run.
    clients: Vec<mcp::McpClient>,
}

/// `<local app data>/mcp`. In the MSIX build that is the package's real folder, since Claude Code
/// runs the server from outside the package and can't see redirected files (docs/adr/0012).
fn mcp_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(cache) = paths::package_cache_dir() {
        return Ok(cache.join("Local").join(paths::IDENTIFIER).join("mcp"));
    }
    app.path()
        .app_local_data_dir()
        .map(|d| d.join("mcp"))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn mcp_info(app: tauri::AppHandle, state: State<AppState>) -> Result<McpInfo, String> {
    let dir = mcp_dir(&app)?;
    let version = app.package_info().version.to_string();
    Ok(McpInfo {
        server_path: dir.join(mcp::server_file_name()).display().to_string(),
        installed_version: mcp::installed_version(&dir),
        release_url: downloads::release_page(&version),
        app_version: version,
        data_dir: state.root.display().to_string(),
        fretline_home: std::env::var("FRETLINE_HOME")
            .ok()
            .filter(|v| !v.is_empty()),
        clients: mcp::read_clients(&state.root),
    })
}

/// Download the standalone server matching the app version (~50 MB) and install it.
#[tauri::command]
async fn mcp_install(app: tauri::AppHandle) -> Result<McpInfo, String> {
    let dir = mcp_dir(&app)?;
    let version = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || mcp::install_server(&dir, &version))
        .await
        .map_err(|e| e.to_string())??;
    let state = app.state::<AppState>();
    mcp_info(app.clone(), state)
}

/// Download the Claude Desktop extension and open it.
#[tauri::command]
async fn mcp_open_extension(app: tauri::AppHandle) -> Result<mcp::ExtensionResult, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    let version = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || mcp::open_extension(&dir, &version))
        .await
        .map_err(|e| e.to_string())?
}

/// Show the downloaded extension in the file manager, for a manual install.
#[tauri::command]
fn mcp_reveal_extension(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    mcp::reveal(&mcp::extension_path(&dir)).map_err(|e| e.to_string())
}

// ── Recording (docs/16) ──────────────────────────────────────────────────

#[tauri::command]
async fn audio_inputs() -> Result<Vec<recorder::InputDevice>, String> {
    blocking(recorder::list_inputs).await
}

/// Open an input and start metering (`recorder:level` events). Replaces any open input.
#[tauri::command]
async fn input_open(
    app: tauri::AppHandle,
    device: Option<String>,
    channel: String,
) -> Result<recorder::OpenedInput, String> {
    let level_app = app.clone();
    let error_app = app.clone();
    blocking(move || {
        let rec = app.state::<recorder::Recorder>();
        rec.open(
            device.as_deref(),
            recorder::ChannelPick::parse(&channel),
            Arc::new(move |l| {
                let _ = level_app.emit("recorder:level", l);
            }),
            Arc::new(move |f| {
                let _ = error_app.emit("recorder:error", f);
            }),
        )
    })
    .await
}

#[tauri::command]
async fn input_close(app: tauri::AppHandle) -> Result<(), String> {
    blocking(move || {
        app.state::<recorder::Recorder>().close();
        Ok(())
    })
    .await
}

/// The recorder clock in ms, for mapping it to the UI's `performance.now()`.
#[tauri::command]
fn audio_clock_now() -> f64 {
    recorder::clock_ms()
}

/// Start keeping samples; with `spool` (a take id) they are also written to disk as they come.
#[tauri::command]
async fn record_begin(app: tauri::AppHandle, spool: Option<String>) -> Result<f64, String> {
    blocking(move || {
        let root = app.state::<AppState>().root.clone();
        let target = spool.map(|id| recorder::SpoolTarget { root, id });
        app.state::<recorder::Recorder>().begin(target)
    })
    .await
}

#[tauri::command]
async fn record_end(app: tauri::AppHandle) -> Result<recorder::RecordingInfo, String> {
    blocking(move || app.state::<recorder::Recorder>().end()).await
}

/// Where a spooled take belongs and how to place it (written by the UI while recording).
#[tauri::command]
async fn record_spool_meta(
    state: State<'_, AppState>,
    id: String,
    meta: String,
) -> Result<(), String> {
    let root = state.root.clone();
    blocking(move || spool::write_meta(&root, &id, &meta)).await
}

/// Takes left on disk by a recording that was never saved (a crash, a failed save).
#[tauri::command]
async fn record_spools(state: State<'_, AppState>) -> Result<Vec<spool::SpoolEntry>, String> {
    let root = state.root.clone();
    blocking(move || Ok(spool::list(&root))).await
}

#[tauri::command]
async fn record_spool_read(state: State<'_, AppState>, id: String) -> Result<Response, String> {
    let root = state.root.clone();
    blocking(move || spool::read(&root, &id).map(Response::new)).await
}

#[tauri::command]
async fn record_spool_discard(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let root = state.root.clone();
    blocking(move || spool::discard(&root, &id)).await
}

/// The newest input stream faults and the open input's format, for Report a problem (docs/30).
#[tauri::command]
fn record_faults(rec: State<recorder::Recorder>) -> Vec<recorder::Fault> {
    rec.faults()
}

/// Every input device with its formats, for Report a problem (docs/30).
#[tauri::command]
async fn record_input_report() -> Result<Vec<recorder::DeviceReport>, String> {
    blocking(recorder::report_inputs).await
}

/// The last recording's samples: mono little-endian f32, sent without JSON encoding.
#[tauri::command]
fn record_samples(rec: State<recorder::Recorder>) -> Response {
    Response::new(rec.take_samples())
}

#[tauri::command]
async fn recording_read(
    state: State<'_, AppState>,
    id: String,
    file: String,
) -> Result<Response, String> {
    let root = state.root.clone();
    blocking(move || {
        recordings::read(&root, &id, &file)?
            .map(Response::new)
            .ok_or_else(|| "not found".to_string())
    })
    .await
}

/// Body: raw file bytes. Headers `x-song-id`, `x-file`.
#[tauri::command]
async fn recording_write(state: State<'_, AppState>, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw file bytes".into());
    };
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string)
            .ok_or(format!("missing {k} header"))
    };
    let (id, file) = (header("x-song-id")?, header("x-file")?);
    let (root, bytes) = (state.root.clone(), bytes.clone());
    blocking(move || recordings::write(&root, &id, &file, &bytes)).await
}

/// A take's audio for the sync server (ADR-0015): the stored WAV encoded as FLAC. A file that
/// is already FLAC, or a WAV the encoder can't read (not 16/24-bit PCM), is sent as it is.
#[tauri::command]
async fn recording_read_flac(
    state: State<'_, AppState>,
    id: String,
    file: String,
) -> Result<Response, String> {
    let root = state.root.clone();
    blocking(move || {
        let bytes = recordings::read(&root, &id, &file)?.ok_or_else(|| "not found".to_string())?;
        if flac::is_flac(&bytes) {
            return Ok(Response::new(bytes));
        }
        Ok(Response::new(flac::wav_to_flac(&bytes).unwrap_or(bytes)))
    })
    .await
}

/// A take from the sync server, stored as WAV. Body: FLAC bytes (or a WAV from an older
/// version, stored as it is). Headers `x-song-id`, `x-file`.
#[tauri::command]
async fn recording_write_flac(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw file bytes".into());
    };
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string)
            .ok_or(format!("missing {k} header"))
    };
    let (id, file) = (header("x-song-id")?, header("x-file")?);
    let (root, bytes) = (state.root.clone(), bytes.clone());
    blocking(move || {
        let wav = if flac::is_flac(&bytes) {
            flac::flac_to_wav(&bytes)?
        } else {
            bytes
        };
        recordings::write(&root, &id, &file, &wav)
    })
    .await
}

/// Basic Pitch activations for a take (docs/15 A2). Body: mono 22 050 Hz little-endian f32.
#[tauri::command]
async fn transcribe_activations(request: Request<'_>) -> Result<Response, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw samples".into());
    };
    let audio: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    blocking(move || {
        let (frames, note, onset) = transcribe::activations(&audio)?;
        Ok(Response::new(transcribe::encode(frames, &note, &onset)))
    })
    .await
}

#[tauri::command]
fn recording_delete(state: State<AppState>, id: String, file: String) -> Result<(), String> {
    recordings::delete(&state.root, &id, &file)
}

/// Export folders `export_dir` made this run; `export_write` writes only into those.
fn export_dirs() -> &'static Mutex<std::collections::HashSet<PathBuf>> {
    static DIRS: std::sync::OnceLock<Mutex<std::collections::HashSet<PathBuf>>> =
        std::sync::OnceLock::new();
    DIRS.get_or_init(Default::default)
}

/// Where exports go when the user hasn't picked a folder: `Downloads/<product name>`
/// (under the home folder if there is no Downloads).
fn default_export_parent() -> Result<PathBuf, String> {
    let base = dirs::download_dir()
        .or_else(dirs::home_dir)
        .ok_or("no Downloads folder")?;
    Ok(base.join(paths::PRODUCT_NAME))
}

/// Make `<parent>/<title> <stamp>`. `parent` is the folder chosen in Settings, or the default.
#[tauri::command]
fn export_dir(title: String, stamp: String, parent: Option<String>) -> Result<String, String> {
    let parent = match parent.filter(|p| !p.trim().is_empty()) {
        Some(p) => PathBuf::from(p),
        None => default_export_parent()?,
    };
    let dir = recordings::export_dir(&parent, &title, &stamp)?;
    if let Ok(mut set) = export_dirs().lock() {
        set.insert(dir.clone());
    }
    Ok(dir.display().to_string())
}

#[tauri::command]
async fn account_secret_get(name: String) -> Result<Option<String>, String> {
    blocking(move || account::secret_get(&name)).await
}

#[tauri::command]
async fn account_secret_set(name: String, value: Option<String>) -> Result<(), String> {
    blocking(move || account::secret_set(&name, value.as_deref())).await
}

/// Save the account's data export (GDPR) in the default export folder.
#[tauri::command]
async fn account_export_save(text: String) -> Result<String, String> {
    blocking(move || account::save_export(&default_export_parent()?, &text)).await
}

/// Open a checkout or plan page (https only) in the default browser (docs/31).
#[tauri::command]
fn account_open_page(url: String) -> Result<(), String> {
    account::open_page(&url)
}

/// The default export folder, shown in Settings.
#[tauri::command]
fn export_default_folder() -> Result<String, String> {
    default_export_parent().map(|p| p.display().to_string())
}

/// Let the user pick the export folder. `None` if they cancel.
#[tauri::command]
async fn export_pick_folder(current: Option<String>) -> Result<Option<String>, String> {
    blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_title("Choose the export folder");
        if let Some(c) = current.map(PathBuf::from).filter(|c| c.is_dir()) {
            dialog = dialog.set_directory(c);
        }
        Ok(dialog.pick_folder().map(|p| p.display().to_string()))
    })
    .await
}

/// Body: raw file bytes. Headers `x-dir` (from export_dir, URI-encoded), `x-file-name` (URI-encoded).
#[tauri::command]
async fn export_write(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw file bytes".into());
    };
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(percent_decode)
            .ok_or(format!("missing {k} header"))
    };
    let (dir, name) = (PathBuf::from(header("x-dir")?), header("x-file-name")?);
    // Only folders export_dir made.
    let known = export_dirs()
        .lock()
        .map(|s| s.contains(&dir))
        .unwrap_or(false);
    if !known || !dir.is_dir() {
        return Err("not an export folder".into());
    }
    let bytes = bytes.clone();
    blocking(move || recordings::export_write(&dir, &name, &bytes).map(|p| p.display().to_string()))
        .await
}

/// Save an exported song (Guitar Pro, MIDI, alphaTex, or its own file) in the export folder.
/// Body: raw file bytes. Headers `x-file-name` and, with a folder chosen in Settings, `x-folder`
/// (both URI-encoded). Returns the new file's path.
#[tauri::command]
async fn song_export_write(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw file bytes".into());
    };
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(percent_decode)
    };
    let name = header("x-file-name").ok_or("missing x-file-name header")?;
    let parent = match header("x-folder").filter(|p| !p.trim().is_empty()) {
        Some(p) => PathBuf::from(p),
        None => default_export_parent()?,
    };
    let bytes = bytes.clone();
    blocking(move || {
        recordings::write_song_export(&parent, &name, &bytes).map(|p| p.display().to_string())
    })
    .await
}

/// Build a song bundle in the export folder from files on disk. Only small things cross
/// the IPC boundary: the manifest and takes index (JSON text) and the names of the takes'
/// WAV files, which are read from the song's recordings folder and streamed into the zip.
/// `song_name` is the song file's name inside the bundle (`song.json` or `source.<ext>`),
/// `folder` the folder chosen in Settings (the default export folder without it).
/// Returns the new file's path.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn share_bundle(
    state: State<'_, AppState>,
    id: String,
    song_name: String,
    manifest: String,
    takes_json: Option<String>,
    files: Vec<String>,
    backing_json: Option<String>,
    backing_files: Option<Vec<String>>,
    name: String,
    folder: Option<String>,
) -> Result<String, String> {
    let root = state.root.clone();
    let parent = match folder.filter(|p| !p.trim().is_empty()) {
        Some(p) => PathBuf::from(p),
        None => default_export_parent()?,
    };
    blocking(move || {
        let ok_name = song_name == "song.json"
            || song_name.strip_prefix("source.").is_some_and(|e| {
                !e.is_empty() && e.len() <= 10 && e.chars().all(|c| c.is_ascii_alphanumeric())
            });
        if !ok_name {
            return Err("bad song file name".to_string());
        }
        let mut entries = vec![
            share::Entry {
                name: "bundle.json".into(),
                source: share::Source::Bytes(manifest.into_bytes()),
            },
            share::Entry {
                name: song_name,
                source: share::Source::Bytes(library::read(&root, &id)?),
            },
        ];
        if let Some(takes) = takes_json.filter(|_| !files.is_empty()) {
            entries.push(share::Entry {
                name: format!("recordings/{}", recordings::INDEX),
                source: share::Source::Bytes(takes.into_bytes()),
            });
            let mut seen = std::collections::HashSet::new();
            for f in files {
                if f == recordings::INDEX || !seen.insert(f.clone()) {
                    continue;
                }
                let path = recordings::file_path(&root, &id, &f)?;
                if !path.is_file() {
                    return Err(format!("the audio of a take ({f}) is missing"));
                }
                entries.push(share::Entry {
                    name: format!("recordings/{f}"),
                    source: share::Source::File(path),
                });
            }
        }
        // Backing tracks (docs/26): clips.json and the files it names, audio and peaks.
        let backing_files = backing_files.unwrap_or_default();
        if let Some(index) = backing_json.filter(|_| !backing_files.is_empty()) {
            entries.push(share::Entry {
                name: format!("backing/{}", backing::INDEX),
                source: share::Source::Bytes(index.into_bytes()),
            });
            let mut seen = std::collections::HashSet::new();
            for f in backing_files {
                if f == backing::INDEX || !seen.insert(f.clone()) {
                    continue;
                }
                let path = backing::file_path(&root, &id, &f)?;
                if !path.is_file() {
                    // Peaks are redrawn from the audio on import; only audio must be there.
                    if f.ends_with(".peaks") {
                        continue;
                    }
                    return Err(format!("a backing track's file ({f}) is missing"));
                }
                entries.push(share::Entry {
                    name: format!("backing/{f}"),
                    source: share::Source::File(path),
                });
            }
        }
        share::write_bundle(&parent, &name, &entries).map(|p| p.display().to_string())
    })
    .await
}

/// Sizes in bytes of the files in a song's recordings folder (for the Share dialog).
#[tauri::command]
async fn recording_sizes(
    state: State<'_, AppState>,
    id: String,
) -> Result<std::collections::HashMap<String, u64>, String> {
    let root = state.root.clone();
    blocking(move || recordings::sizes(&root, &id)).await
}

/// Whether the app was started with a song: a file from the OS or an `open` command waits. Asked before
/// the first paint, so that the UI starts in the song.
#[tauri::command]
fn opens_song(open: State<open_files::OpenFiles>, state: State<AppState>) -> bool {
    open.waiting() || runtime::has_open_command(&state.root, runtime::now_ms())
}

/// Paths of `.fretline` files the OS asked us to open since the last call.
#[tauri::command]
fn open_files_take(open: State<open_files::OpenFiles>) -> Vec<String> {
    open.take()
}

/// Size of a file from `open_files_take`.
#[tauri::command]
fn open_file_size(open: State<open_files::OpenFiles>, path: String) -> Result<u64, String> {
    open.size(&path)
}

/// Bytes `start..end` of a file from `open_files_take`, sent without JSON encoding.
#[tauri::command]
async fn open_file_read(
    app: tauri::AppHandle,
    path: String,
    start: u64,
    end: u64,
) -> Result<Response, String> {
    blocking(move || {
        app.state::<open_files::OpenFiles>()
            .read(&path, start, end)
            .map(Response::new)
    })
    .await
}

/// Queue files the OS opened and tell the UI.
fn files_opened(app: &tauri::AppHandle, paths: Vec<PathBuf>) {
    if app.state::<open_files::OpenFiles>().add(paths) {
        let _ = app.emit(open_files::EVENT, ());
    }
}

#[tauri::command]
fn export_reveal(path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    // A folder opens itself; `explorer /select,` on one opens its parent (or Documents).
    if path.is_dir() {
        mcp::open_path(&path)
    } else {
        mcp::reveal(&path)
    }
    .map_err(|e| e.to_string())
}

/// The UI's open song, position and play state, copied into the heartbeat.
#[tauri::command]
fn runtime_report(state: State<AppState>, ui: serde_json::Map<String, Value>) {
    if let Ok(mut s) = state.ui.lock() {
        s.0 = ui;
    }
}

/// Drain the MCP command queue. The UI calls this at startup and whenever
/// `runtime:commands` fires, so commands that arrive while it loads aren't lost.
#[tauri::command]
async fn runtime_take_commands(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    let root = state.root.clone();
    blocking(move || Ok(runtime::take_commands(&root, runtime::now_ms()))).await
}

/// The open shared song, as `runtime/shared/<id>.json` for the MCP server (docs/09).
#[tauri::command]
async fn runtime_shared_write(
    state: State<'_, AppState>,
    id: String,
    text: String,
) -> Result<(), String> {
    let root = state.root.clone();
    blocking(move || runtime::write_shared(&root, &id, &text).map_err(|e| e.to_string())).await
}

/// Remove every `runtime/shared/*.json`: no shared song is open any more.
#[tauri::command]
async fn runtime_shared_clear(state: State<'_, AppState>) -> Result<(), String> {
    let root = state.root.clone();
    blocking(move || {
        runtime::clear_shared(&root);
        Ok(())
    })
    .await
}

/// Heartbeat every 2 s; poll the command queue every 250 ms and ping the UI.
fn start_runtime(app: &tauri::AppHandle, root: PathBuf, ui: Arc<Mutex<runtime::UiState>>) {
    let handle = app.clone();
    let version = app.package_info().version.to_string();
    let pid = std::process::id();
    std::thread::spawn(move || {
        let mut tick = 0u32;
        loop {
            if tick % 8 == 0 {
                let beat = ui
                    .lock()
                    .map(|s| runtime::heartbeat(pid, &version, runtime::now_ms(), &s))
                    .ok();
                if let Some(b) = beat {
                    if let Err(e) = runtime::write_heartbeat(&root, &b) {
                        diag::log("warn", &format!("heartbeat write failed: {e}"));
                    }
                }
            }
            if runtime::has_commands(&root) {
                let _ = handle.emit("runtime:commands", ());
            }
            tick = tick.wrapping_add(1);
            std::thread::sleep(Duration::from_millis(250));
        }
    });
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(b) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn start_watcher(app: &tauri::AppHandle, root: PathBuf) -> Result<(), String> {
    let handle = app.clone();
    let lib = root.join("library");
    let watch_root = root.clone();
    let mut debouncer = new_debouncer(
        Duration::from_millis(100),
        move |res: DebounceEventResult| {
            let ids = match res {
                Ok(DebouncedEventBatch::Events(events)) => {
                    library::changed_ids(&watch_root, events.into_iter().map(|e| e.path))
                }
                // Missed events: the UI rescans everything.
                Ok(DebouncedEventBatch::Rescan) => vec!["*".to_string()],
                _ => vec![],
            };
            if !ids.is_empty() {
                let _ = handle.emit("library:changed", ids);
            }
        },
    )
    .map_err(|e| e.to_string())?;
    debouncer
        .watcher()
        .watch(&lib, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    // Keep the watcher alive for the app's lifetime.
    app.manage(debouncer);
    Ok(())
}

// ── Backing tracks (docs/26) ─────────────────────────────────────────────

type BackingState<'a> = State<'a, Arc<backing::Backing>>;

#[tauri::command]
async fn backing_read(
    state: State<'_, AppState>,
    id: String,
    file: String,
) -> Result<Response, String> {
    let root = state.root.clone();
    blocking(move || {
        backing::read(&root, &id, &file)?
            .map(Response::new)
            .ok_or_else(|| "not found".to_string())
    })
    .await
}

/// Body: `clips.json` bytes. Header `x-song-id`.
#[tauri::command]
fn backing_write_index(state: State<AppState>, request: Request) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let id = request
        .headers()
        .get("x-song-id")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing x-song-id header")?;
    backing::write_index(&state.root, id, bytes)
}

#[tauri::command]
fn backing_delete(state: State<AppState>, id: String, file: String) -> Result<(), String> {
    backing::delete(&state.root, &id, &file)
}

#[tauri::command]
async fn backing_sizes(
    state: State<'_, AppState>,
    id: String,
) -> Result<std::collections::HashMap<String, u64>, String> {
    let root = state.root.clone();
    blocking(move || backing::sizes(&root, &id)).await
}

/// File picker for audio to import; `None` if cancelled.
#[tauri::command]
async fn backing_pick_file() -> Result<Option<String>, String> {
    blocking(|| {
        Ok(rfd::FileDialog::new()
            .set_title("Import a backing track")
            .add_filter(
                "Audio",
                &["mp3", "wav", "flac", "ogg", "oga", "m4a", "mp4", "aac"],
            )
            .pick_file()
            .map(|p| p.display().to_string()))
    })
    .await
}

/// Copy a file on disk into the song's backing folder. Returns an import token.
#[tauri::command]
async fn backing_import_path(
    state: State<'_, AppState>,
    backing: BackingState<'_>,
    id: String,
    path: String,
) -> Result<String, String> {
    let (root, b) = (state.root.clone(), backing.inner().clone());
    blocking(move || {
        b.stage_path(&root, &id, Path::new(&path))
            .map_err(|e| e.to_json())
    })
    .await
}

/// Start an import whose bytes come from the webview (a dropped file) in chunks.
#[tauri::command]
fn backing_import_begin(
    state: State<AppState>,
    backing: BackingState,
    id: String,
    name: String,
) -> Result<String, String> {
    backing
        .begin(&state.root, &id, &name)
        .map_err(|e| e.to_json())
}

/// Body: the next bytes of the file. Header `x-token`.
#[tauri::command]
fn backing_import_chunk(backing: BackingState, request: Request) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let token = request
        .headers()
        .get("x-token")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing x-token header")?;
    backing.chunk(token, bytes).map_err(|e| e.to_json())
}

/// Decode, check and keep a staged import. Errors are JSON (`backing::ImportError`).
#[tauri::command]
async fn backing_import_finish(
    backing: BackingState<'_>,
    token: String,
    keep_partial: bool,
) -> Result<backing::ImportedFile, String> {
    let b = backing.inner().clone();
    blocking(move || b.finish(&token, keep_partial).map_err(|e| e.to_json())).await
}

#[tauri::command]
fn backing_import_cancel(backing: BackingState, token: String) {
    backing.cancel(&token);
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedStream {
    handle: u32,
    sample_rate: u32,
    channels: usize,
}

/// Open a clip file for decoding; read it with `backing_stream_read`.
#[tauri::command]
async fn backing_open(
    state: State<'_, AppState>,
    backing: BackingState<'_>,
    id: String,
    file: String,
) -> Result<OpenedStream, String> {
    let (root, b) = (state.root.clone(), backing.inner().clone());
    blocking(move || {
        let (handle, sample_rate, channels) = b.open(&root, &id, &file)?;
        Ok(OpenedStream {
            handle,
            sample_rate,
            channels,
        })
    })
    .await
}

/// The next decoded chunk: u32 frames, then planar little-endian f32. 0 frames = the end.
#[tauri::command]
async fn backing_stream_read(
    backing: BackingState<'_>,
    handle: u32,
    max_frames: usize,
) -> Result<Response, String> {
    let b = backing.inner().clone();
    blocking(move || b.read(handle, max_frames).map(Response::new)).await
}

#[tauri::command]
fn backing_stream_close(backing: BackingState, handle: u32) {
    backing.close(handle);
}

/// Start writing a take (`kind` = `recording`) or backing file (`backing`) of a song in chunks.
#[tauri::command]
fn upload_begin(
    state: State<AppState>,
    uploads: State<upload::Uploads>,
    kind: String,
    id: String,
    file: String,
) -> Result<String, String> {
    uploads.begin(upload::destination(&state.root, &kind, &id, &file)?)
}

/// Body: the next bytes. Header `x-token`.
#[tauri::command]
fn upload_chunk(uploads: State<upload::Uploads>, request: Request) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let token = request
        .headers()
        .get("x-token")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing x-token header")?;
    uploads.chunk(token, bytes)
}

#[tauri::command]
async fn upload_finish(app: tauri::AppHandle, token: String) -> Result<(), String> {
    blocking(move || app.state::<upload::Uploads>().finish(&token)).await
}

#[tauri::command]
fn upload_cancel(uploads: State<upload::Uploads>, token: String) {
    uploads.cancel(&token);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // First, so a panic anywhere after this lands in logs/crash.log (docs/30).
    diag::init(&paths::resolve_data_dir());
    // The Store (MSIX) build keeps its WebView2 profile in the package's own folder. Otherwise,
    // next to an MSI/NSIS install, it would share that install's existing profile (Windows only
    // redirects new files), and with it local storage. WebView2 reads this before the window opens
    // and adds `EBWebView` itself, so the profile lands where Windows would redirect it anyway.
    if let Some(cache) = paths::package_cache_dir() {
        let dir = cache.join("Local").join(paths::IDENTIFIER);
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dir);
    }
    tauri::Builder::default()
        // First: a second launch (double-clicking a .fretline while Fretline runs) hands its
        // arguments to this instance and exits, instead of opening a second window on the library.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            files_opened(
                app,
                open_files::bundle_paths(args.into_iter().skip(1), Path::new(&cwd)),
            );
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(open_files::OpenFiles::default())
        .manage(updater::Pending::default())
        .manage(recorder::Recorder::default())
        .manage(Arc::new(backing::Backing::default()))
        .manage(upload::Uploads::default())
        .setup(|app| {
            if let Ok(cwd) = std::env::current_dir() {
                app.state::<open_files::OpenFiles>()
                    .add(open_files::bundle_paths(std::env::args().skip(1), &cwd));
            }
            let root = paths::resolve_data_dir();
            paths::ensure_layout(&root)?;
            // Depth 3 reaches library/<id>/backing/, where imports are staged.
            fsutil::sweep_tmp(&root, 3);
            library::purge_trash(&root, runtime::now_ms());
            old_model::remove_leftovers(&root);
            if let Err(e) = start_watcher(app.handle(), root.clone()) {
                diag::log("warn", &format!("library watcher unavailable: {e}"));
            }
            let ui = Arc::new(Mutex::new(runtime::UiState::default()));
            start_runtime(app.handle(), root.clone(), ui.clone());
            app.manage(AppState {
                root,
                ui,
                list_cache: Arc::default(),
            });
            if let Ok(dir) = mcp_dir(app.handle()) {
                let version = app.package_info().version.to_string();
                updater::sync_mcp_server(app.handle(), dir, version);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            data_dir,
            account_secret_get,
            account_secret_set,
            account_export_save,
            account_open_page,
            library_list,
            library_entry,
            library_read,
            library_import,
            library_remove,
            library_rename,
            library_reveal,
            library_set_instrument,
            library_save_song,
            library_history,
            library_read_revision,
            library_restore,
            soundfont_list,
            soundfont_read,
            soundfont_import,
            soundfont_remove,
            soundfont_download_pack,
            kv_get,
            kv_set,
            stats_append,
            stats_read,
            stats_read_summary,
            stats_compact,
            stats_last_practiced,
            runtime_report,
            runtime_take_commands,
            runtime_shared_write,
            runtime_shared_clear,
            mcp_info,
            mcp_install,
            mcp_open_extension,
            mcp_reveal_extension,
            audio_inputs,
            input_open,
            input_close,
            audio_clock_now,
            record_begin,
            record_end,
            record_samples,
            record_spool_meta,
            record_spools,
            record_spool_read,
            record_spool_discard,
            record_faults,
            record_input_report,
            recording_read,
            recording_write,
            recording_read_flac,
            recording_write_flac,
            recording_delete,
            transcribe_activations,
            export_dir,
            export_default_folder,
            export_pick_folder,
            export_write,
            export_reveal,
            song_export_write,
            share_bundle,
            recording_sizes,
            opens_song,
            open_files_take,
            open_file_size,
            open_file_read,
            backing_read,
            backing_write_index,
            backing_delete,
            backing_sizes,
            backing_pick_file,
            backing_import_path,
            backing_import_begin,
            backing_import_chunk,
            backing_import_finish,
            backing_import_cancel,
            backing_open,
            backing_stream_read,
            backing_stream_close,
            upload_begin,
            upload_chunk,
            upload_finish,
            upload_cancel,
            diag::diag_log,
            diag::diag_read,
            diag::diag_reveal_logs,
            diag::diag_open_mail,
            updater::update_check,
            updater::update_download,
            updater::update_install
        ])
        .build(tauri::generate_context!())
        .expect(concat!("error while building ", env!("PRODUCT_NAME")))
        .run(|app, event| {
            // macOS hands opened files to the running app as URLs, at launch too.
            #[cfg(target_os = "macos")]
            if let RunEvent::Opened { urls } = &event {
                let paths = urls
                    .iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .filter(|p| {
                        p.extension()
                            .is_some_and(|e| e.eq_ignore_ascii_case("fretline"))
                    })
                    .collect();
                files_opened(app, paths);
            }
            if let RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    runtime::remove_heartbeat(&state.root);
                    runtime::clear_shared(&state.root);
                }
                if let Some(rec) = app.try_state::<recorder::Recorder>() {
                    rec.close();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn decodes_file_names() {
        assert_eq!(
            super::percent_decode("My%20Song%20%C3%A4.gp5"),
            "My Song ä.gp5"
        );
        assert_eq!(super::percent_decode("100%"), "100%");
        assert_eq!(super::percent_decode("%zz"), "%zz");
    }
}
