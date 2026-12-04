//! Fretline desktop shell: data directory, library IPC, settings files and a
//! debounced watcher on `library/` that tells the UI about outside changes
//! (for example songs written by the MCP server).

mod fsutil;
mod library;
mod paths;
mod runtime;
mod stats;
mod store;

use library::LibraryEntry;
use notify_debouncer_mini::{
    new_debouncer, notify::RecursiveMode, DebounceEventResult, DebouncedEventBatch,
};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Emitter, Manager, RunEvent, State};

struct AppState {
    root: PathBuf,
    ui: Arc<Mutex<runtime::UiState>>,
}

#[tauri::command]
fn data_dir(state: State<AppState>) -> String {
    state.root.display().to_string()
}

#[tauri::command]
fn library_list(state: State<AppState>) -> Vec<LibraryEntry> {
    library::list(&state.root)
}

#[tauri::command]
fn library_entry(state: State<AppState>, id: String) -> Option<LibraryEntry> {
    library::entry(&state.root, &id)
}

/// Raw bytes of the song file, sent without JSON encoding.
#[tauri::command]
fn library_read(state: State<AppState>, id: String) -> Result<Response, String> {
    library::read(&state.root, &id).map(Response::new)
}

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
fn library_remove(state: State<AppState>, id: String) -> Result<(), String> {
    library::remove(&state.root, &id)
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
fn kv_get(state: State<AppState>, key: String) -> Option<Value> {
    store::get(&state.root, &key)
}

#[tauri::command]
fn kv_set(state: State<AppState>, key: String, value: Value) -> Result<(), String> {
    store::set(&state.root, &key, &value)
}

/// Append practice events (whole JSON lines) to `stats/<id>.jsonl`.
#[tauri::command]
fn stats_append(state: State<AppState>, id: String, text: String) -> Result<(), String> {
    stats::append(&state.root, &id, &text)
}

#[tauri::command]
fn stats_read(state: State<AppState>, id: String) -> Result<String, String> {
    stats::read(&state.root, &id)
}

/// Where the bundled MCP server is, for Settings → Connect to Claude.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct McpInfo {
    server_path: String,
    server_exists: bool,
    data_dir: String,
    /// FRETLINE_HOME when set: the server must get the same value.
    fretline_home: Option<String>,
}

#[tauri::command]
fn mcp_info(state: State<AppState>) -> McpInfo {
    // Tauri puts sidecars next to the main executable, without the target-triple suffix.
    let name = format!("fretline-mcp{}", std::env::consts::EXE_SUFFIX);
    let path = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join(&name)))
        .unwrap_or_else(|| PathBuf::from(&name));
    McpInfo {
        server_exists: path.is_file(),
        server_path: path.display().to_string(),
        data_dir: state.root.display().to_string(),
        fretline_home: std::env::var("FRETLINE_HOME")
            .ok()
            .filter(|v| !v.is_empty()),
    }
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
fn runtime_take_commands(state: State<AppState>) -> Vec<Value> {
    runtime::take_commands(&state.root, runtime::now_ms())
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
                        eprintln!("heartbeat write failed: {e}");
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let root = paths::resolve_data_dir();
            paths::ensure_layout(&root)?;
            fsutil::sweep_tmp(&root, 2);
            if let Err(e) = start_watcher(app.handle(), root.clone()) {
                eprintln!("library watcher unavailable: {e}");
            }
            let ui = Arc::new(Mutex::new(runtime::UiState::default()));
            start_runtime(app.handle(), root.clone(), ui.clone());
            app.manage(AppState { root, ui });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            data_dir,
            library_list,
            library_entry,
            library_read,
            library_import,
            library_remove,
            library_rename,
            kv_get,
            kv_set,
            stats_append,
            stats_read,
            runtime_report,
            runtime_take_commands,
            mcp_info
        ])
        .build(tauri::generate_context!())
        .expect("error while building Fretline")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    runtime::remove_heartbeat(&state.root);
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
