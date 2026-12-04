//! Fretline desktop shell: data directory, library IPC, settings files and a
//! debounced watcher on `library/` that tells the UI about outside changes
//! (for example songs written by the MCP server).

mod fsutil;
mod library;
mod paths;
mod store;

use library::LibraryEntry;
use notify_debouncer_mini::{
    new_debouncer, notify::RecursiveMode, DebounceEventResult, DebouncedEventBatch,
};
use serde_json::Value;
use std::path::PathBuf;
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Emitter, Manager, State};

struct AppState {
    root: PathBuf,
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
            app.manage(AppState { root });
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
            kv_set
        ])
        .run(tauri::generate_context!())
        .expect("error while running Fretline");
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
