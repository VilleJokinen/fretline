//! A failed or interrupted update (no network, a server error, a broken, old or foreign manifest,
//! a cut off or wrongly signed download, a server that goes silent) ends in an error the user can
//! retry from, or in no update. Everything runs against a local server with stand-in files and a
//! signing key made here; nothing is installed.

use super::{check_hosts, download_verified, with_timeouts};
use base64::Engine;
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::App;
use tauri_plugin_updater::Update;

#[derive(Clone)]
enum Reply {
    Ok(Vec<u8>),
    Status(u16),
    /// Promises the first length, sends the bytes, closes.
    Cut(usize, Vec<u8>),
    /// Promises the first length, sends the bytes, then says nothing more.
    Stall(usize, Vec<u8>),
}

/// A server whose replies can be changed while it runs.
struct Server {
    base: String,
    routes: Arc<Mutex<HashMap<String, Reply>>>,
}

impl Server {
    fn new() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let routes: Arc<Mutex<HashMap<String, Reply>>> = Arc::default();
        let shared = routes.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut s) = stream else { break };
                let routes = shared.clone();
                std::thread::spawn(move || {
                    let mut req = [0u8; 4096];
                    let n = s.read(&mut req).unwrap_or(0);
                    let req = String::from_utf8_lossy(&req[..n]).into_owned();
                    let path = req.split(' ').nth(1).unwrap_or("").to_string();
                    let reply = routes.lock().unwrap().get(&path).cloned();
                    let (status, length, body, stall) = match reply {
                        Some(Reply::Ok(b)) => (200, b.len(), b, false),
                        Some(Reply::Status(code)) => (code, 0, vec![], false),
                        Some(Reply::Cut(len, b)) => (200, len, b, false),
                        Some(Reply::Stall(len, b)) => (200, len, b, true),
                        None => (404, 0, vec![], false),
                    };
                    let head = format!(
                        "HTTP/1.1 {status} X\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
                    );
                    let _ = s.write_all(head.as_bytes());
                    let _ = s.write_all(&body);
                    let _ = s.flush();
                    if stall {
                        std::thread::sleep(Duration::from_secs(30));
                    }
                });
            }
        });
        Server { base, routes }
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    fn set(&self, path: &str, reply: Reply) {
        self.routes.lock().unwrap().insert(path.into(), reply);
    }
}

/// An address nothing listens on: the computer is offline, or the host is gone.
fn dead() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/latest.json", listener.local_addr().unwrap());
    drop(listener);
    url
}

/// A throwaway signing key, in the form tauri.conf.json and latest.json carry.
struct Key(minisign::KeyPair);

impl Key {
    fn new() -> Self {
        Key(minisign::KeyPair::generate_unencrypted_keypair().unwrap())
    }

    fn public(&self) -> String {
        encode(&self.0.pk.to_box().unwrap().into_string())
    }

    /// As `tauri build` signs version 9.0.0's installer.
    fn sign(&self, bytes: &[u8]) -> String {
        self.sign_comment(bytes, "timestamp:1\tfile:setup.exe\tversion:9.0.0")
    }

    fn sign_comment(&self, bytes: &[u8], comment: &str) -> String {
        let signature =
            minisign::sign(None, &self.0.sk, Cursor::new(bytes), Some(comment), None).unwrap();
        encode(&signature.into_string())
    }
}

fn encode(text: &str) -> String {
    base64::engine::general_purpose::STANDARD.encode(text)
}

/// An app without a window, with the updater plugin trusting `key` and otherwise set up as in
/// tauri.conf.json. Version 0.1.0.
fn app(key: &Key) -> App<MockRuntime> {
    let shipped: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let mut context = mock_context(noop_assets());
    context.config_mut().version = Some("0.1.0".into());
    context.config_mut().plugins.0.insert(
        "updater".into(),
        serde_json::json!({
            "pubkey": key.public(),
            "endpoints": [],
            "dangerousInsecureTransportProtocol": true,
            "requireSignedVersion": shipped["plugins"]["updater"]["requireSignedVersion"],
        }),
    );
    mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap()
}

fn manifest(version: &str, url: &str, signature: &str) -> Vec<u8> {
    let entry = serde_json::json!({ "url": url, "signature": signature });
    let platforms: serde_json::Map<String, serde_json::Value> = [
        "windows-x86_64",
        "linux-x86_64",
        "darwin-x86_64",
        "darwin-aarch64",
    ]
    .into_iter()
    .map(|p| (p.to_string(), entry.clone()))
    .collect();
    serde_json::to_vec(&serde_json::json!({ "version": version, "platforms": platforms })).unwrap()
}

fn check(app: &App<MockRuntime>, urls: &[String]) -> Result<Option<Update>, String> {
    tauri::async_runtime::block_on(check_hosts(app.handle(), urls, |b| {
        with_timeouts(b, Duration::from_secs(5), Duration::from_millis(500)).no_proxy()
    }))
}

fn download(update: &Update, urls: &[String]) -> Result<Vec<u8>, String> {
    tauri::async_runtime::block_on(download_verified(update, urls, |_, _| {}))
}

fn installer() -> Vec<u8> {
    let mut bytes = b"MZ stand-in installer".to_vec();
    bytes.resize(200_000, 7);
    bytes
}

#[test]
fn a_check_that_cannot_work_says_so_or_offers_nothing() {
    let key = Key::new();
    let app = app(&key);
    let server = Server::new();
    let latest = server.url("/latest.json");
    let one = std::slice::from_ref(&latest);
    let signature = key.sign(&installer());
    let file = server.url("/setup.exe");

    let offline = check(&app, &[dead()]).err().unwrap();
    assert!(
        offline.starts_with("Could not check for updates"),
        "{offline}"
    );

    for reply in [
        Reply::Status(500),
        Reply::Status(404),
        Reply::Ok(b"<html>parked</html>".to_vec()),
        Reply::Ok(b"{\"version\": \"9.0.0\"".to_vec()),
        Reply::Cut(5000, b"{\"version\"".to_vec()),
        Reply::Stall(5000, b"{".to_vec()),
        // Nothing for this platform.
        Reply::Ok(br#"{"version":"9.0.0","platforms":{"plan9-sparc":{"url":"http://x/a","signature":"s"}}}"#.to_vec()),
    ] {
        server.set("/latest.json", reply);
        assert!(check(&app, one).is_err());
    }

    for version in ["0.1.0", "0.0.9"] {
        server.set(
            "/latest.json",
            Reply::Ok(manifest(version, &file, &signature)),
        );
        assert!(check(&app, one).unwrap().is_none(), "{version}");
    }

    server.set(
        "/latest.json",
        Reply::Ok(manifest("9.0.0", &file, &signature)),
    );
    assert_eq!(check(&app, one).unwrap().unwrap().version, "9.0.0");
}

#[test]
fn a_host_that_is_down_or_answers_nonsense_gives_way_to_the_next() {
    let key = Key::new();
    let app = app(&key);
    let server = Server::new();
    server.set(
        "/own/latest.json",
        Reply::Ok(b"<html>parked</html>".to_vec()),
    );
    server.set(
        "/github/latest.json",
        Reply::Ok(manifest("9.0.0", &server.url("/setup.exe"), "c2ln")),
    );
    let urls = [
        dead(),
        server.url("/own/latest.json"),
        server.url("/github/latest.json"),
    ];
    assert_eq!(check(&app, &urls).unwrap().unwrap().version, "9.0.0");
}

#[test]
fn a_failed_download_is_reported_and_works_when_tried_again() {
    let key = Key::new();
    let app = app(&key);
    let server = Server::new();
    let good = installer();
    let file = server.url("/setup.exe");
    server.set(
        "/latest.json",
        Reply::Ok(manifest("9.0.0", &file, &key.sign(&good))),
    );
    let update = check(&app, &[server.url("/latest.json")]).unwrap().unwrap();
    let urls = [file];

    let mut shorter = good.clone();
    shorter.truncate(1000);
    let mut changed = good.clone();
    changed[100] ^= 1;
    for reply in [
        Reply::Status(500),
        Reply::Status(404),
        Reply::Cut(good.len(), shorter.clone()),
        Reply::Stall(good.len(), shorter.clone()),
        // Complete, but not what was signed: wrong size, wrong contents.
        Reply::Ok(shorter),
        Reply::Ok(changed),
    ] {
        server.set("/setup.exe", reply);
        let error = download(&update, &urls).unwrap_err();
        assert!(error.contains("you can try again"), "{error}");
    }

    server.set("/setup.exe", Reply::Ok(good.clone()));
    assert_eq!(download(&update, &urls).unwrap(), good);
}

#[test]
fn an_installer_signed_with_another_key_is_refused() {
    let key = Key::new();
    let app = app(&key);
    let server = Server::new();
    let good = installer();
    let file = server.url("/setup.exe");
    server.set("/setup.exe", Reply::Ok(good.clone()));
    server.set(
        "/latest.json",
        Reply::Ok(manifest("9.0.0", &file, &Key::new().sign(&good))),
    );
    let update = check(&app, &[server.url("/latest.json")]).unwrap().unwrap();
    assert!(download(&update, &[file]).is_err());
}

#[test]
fn the_installer_comes_from_the_next_host_when_the_first_fails() {
    let key = Key::new();
    let app = app(&key);
    let server = Server::new();
    let good = installer();
    server.set(
        "/latest.json",
        Reply::Ok(manifest(
            "9.0.0",
            &server.url("/own/setup.exe"),
            &key.sign(&good),
        )),
    );
    server.set("/github/setup.exe", Reply::Ok(good.clone()));
    let update = check(&app, &[server.url("/latest.json")]).unwrap().unwrap();
    let urls = [
        server.url("/own/setup.exe"),
        server.url("/github/setup.exe"),
    ];
    assert_eq!(download(&update, &urls).unwrap(), good);
}

/// The signature covers the file, and `latest.json` says which version it is. Someone who controls
/// `latest.json` must not get an older installer in under a higher number.
#[test]
fn an_installer_signed_for_another_version_or_none_is_refused() {
    let key = Key::new();
    let app = app(&key);
    let server = Server::new();
    let good = installer();
    let file = server.url("/setup.exe");
    server.set("/setup.exe", Reply::Ok(good.clone()));
    let fetch = |signature: String| {
        server.set(
            "/latest.json",
            Reply::Ok(manifest("9.0.0", &file, &signature)),
        );
        let update = check(&app, &[server.url("/latest.json")]).unwrap().unwrap();
        download(&update, std::slice::from_ref(&file))
    };
    for comment in [
        "timestamp:1\tfile:setup.exe\tversion:0.0.9",
        "timestamp:1\tfile:setup.exe",
    ] {
        assert!(
            fetch(key.sign_comment(&good, comment)).is_err(),
            "{comment}"
        );
    }
    assert_eq!(fetch(key.sign(&good)).unwrap(), good);
}
