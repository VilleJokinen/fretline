//! The Fretline MCP server is not in the installer (it carries a ~100 MB Bun runtime).
//! Settings → Claude fetches it from the release that matches the app version, on the hosts in
//! downloads.json (docs/05#installing):
//! - `fretline.mcpb`: Claude Desktop extension, opened so Claude Desktop shows its install dialog.
//! - `fretline-mcp-<os>-<arch>[.exe].gz`: standalone server for Claude Code, unpacked into
//!   `<local app data>/mcp/`, where Claude's config keeps pointing across updates.
//!
//! Every download is checked against the release's `SHA256SUMS` before it is used.

use crate::fsutil::atomic_write;
use crate::paths::PRODUCT_NAME;
use flate2::read::GzDecoder;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

const MAX_DOWNLOAD: u64 = 200 * 1024 * 1024;

fn asset_url(base: &str, version: &str, asset: &str) -> String {
    format!("{base}/v{version}/{asset}")
}

pub fn server_file_name() -> String {
    format!("fretline-mcp{}", std::env::consts::EXE_SUFFIX)
}

/// Release asset for this platform, named after Rust's OS/ARCH constants (see packages/mcp-server/scripts/release.ts).
pub fn server_asset() -> String {
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;
    format!(
        "fretline-mcp-{os}-{arch}{}.gz",
        std::env::consts::EXE_SUFFIX
    )
}

/// Installed server version, from the `version` file written next to it.
pub fn installed_version(dir: &Path) -> Option<String> {
    if !dir.join(server_file_name()).is_file() {
        return None;
    }
    fs::read_to_string(dir.join("version"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Whether an installed server should be replaced with `app_version`'s. A server the user never
/// installed stays uninstalled. An install the app was closed or killed in the middle of counts as
/// installed: it can have left only the old or the new file aside, with Claude's config pointing
/// at nothing.
pub fn needs_sync(dir: &Path, app_version: &str) -> bool {
    let name = server_file_name();
    let installed = [
        name.clone(),
        format!("{name}.old"),
        format!("{name}.download"),
    ]
    .iter()
    .any(|f| dir.join(f).is_file());
    installed && installed_version(dir).as_deref() != Some(app_version)
}

/// A Claude app that connected to a Fretline MCP server, from `runtime/mcp/<client>.json`
/// (written by the server on connect, docs/09). Lets Settings → Claude say when the Claude
/// Desktop extension lags the app: the extension doesn't update with the app.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpClient {
    /// MCP client name: `claude-ai` is Claude Desktop, `claude-code` is Claude Code.
    pub client: String,
    /// Version of the Fretline MCP server that client runs.
    pub server: String,
    pub connected_at: String,
}

/// Every recorded client, newest connection first. Unreadable files are skipped.
pub fn read_clients(root: &Path) -> Vec<McpClient> {
    let Ok(dir) = fs::read_dir(root.join("runtime").join("mcp")) else {
        return vec![];
    };
    let mut out: Vec<McpClient> = dir
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| fs::read(&p).ok())
        .filter_map(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .filter(|v| v["v"] == 1)
        .filter_map(|v| {
            Some(McpClient {
                client: v["client"].as_str()?.chars().take(64).collect(),
                server: v["server"].as_str()?.chars().take(32).collect(),
                connected_at: v["connectedAt"].as_str()?.chars().take(40).collect(),
            })
        })
        .collect();
    out.sort_by(|a, b| b.connected_at.cmp(&a.connected_at));
    out
}

/// The hex SHA-256 of `asset` in a `SHA256SUMS` file (`<hash>  <name>` lines).
pub fn expected_sha256(sums: &str, asset: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let (hash, name) = line.split_once(char::is_whitespace)?;
        let name = name.trim_start().trim_start_matches('*');
        (name == asset && hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| hash.to_ascii_lowercase())
    })
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub(crate) fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(600)))
        .user_agent(concat!(
            env!("PRODUCT_NAME"),
            "/",
            env!("CARGO_PKG_VERSION")
        ))
        .build()
        .into()
}

fn get(agent: &ureq::Agent, url: &str) -> Result<Vec<u8>, String> {
    let mut res = agent.get(url).call().map_err(|e| match e {
        ureq::Error::StatusCode(404) => format!("not found: {url}"),
        e => format!("download failed ({url}): {e}"),
    })?;
    res.body_mut()
        .with_config()
        .limit(MAX_DOWNLOAD)
        .read_to_vec()
        .map_err(|e| format!("download failed ({url}): {e}"))
}

/// Download a release asset from the first host that has it, checked against that host's SHA256SUMS.
fn fetch_release_asset(version: &str, asset: &str) -> Result<Vec<u8>, String> {
    fetch_from(&crate::downloads::release_bases(), version, asset)
}

fn fetch_from(bases: &[String], version: &str, asset: &str) -> Result<Vec<u8>, String> {
    crate::downloads::first_ok(bases, |base| fetch_verified(base, version, asset))
}

/// Download a release asset and check it against the release's SHA256SUMS.
fn fetch_verified(base: &str, version: &str, asset: &str) -> Result<Vec<u8>, String> {
    let agent = agent();
    let sums = get(&agent, &asset_url(base, version, "SHA256SUMS")).map_err(|e| {
        if e.starts_with("not found") {
            format!(
                "There is no {PRODUCT_NAME} v{version} release with the MCP server online. \
                 Development builds have none: build it with `bun run build:mcp`."
            )
        } else {
            e
        }
    })?;
    let sums = String::from_utf8_lossy(&sums);
    let want = expected_sha256(&sums, asset)
        .ok_or_else(|| format!("The v{version} release has no {asset} for this platform."))?;
    let bytes = get(&agent, &asset_url(base, version, asset))?;
    let got = sha256_hex(&bytes);
    if got != want {
        return Err(format!(
            "{asset} failed its checksum (expected {want}, got {got}). Try again."
        ));
    }
    Ok(bytes)
}

/// Unpack `gz` into `dir/<server name>` and record `version`. A running copy (Claude has the
/// server open) is renamed aside first: Windows allows renaming a running exe but not replacing it.
pub fn install_from_gz(dir: &Path, gz: &[u8], version: &str) -> io::Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let name = server_file_name();
    let target = dir.join(&name);
    let tmp = dir.join(format!("{name}.download"));
    let unpack = || -> io::Result<()> {
        let mut out = fs::File::create(&tmp)?;
        let mut decoder = GzDecoder::new(gz);
        let mut buf = vec![0u8; 1 << 16];
        loop {
            let n = decoder.read(&mut buf)?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
        }
        out.sync_all()?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&tmp, fs::Permissions::from_mode(0o755))?;
        }
        Ok(())
    };
    if let Err(e) = unpack() {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    let old = dir.join(format!("{name}.old"));
    let mut moved = false;
    if target.exists() {
        let _ = fs::remove_file(&old);
        moved = fs::rename(&target, &old).is_ok();
        if !moved {
            fs::remove_file(&target)?;
        }
    }
    if let Err(e) = fs::rename(&tmp, &target) {
        // Put the old server back, so Claude keeps working.
        if moved {
            let _ = fs::rename(&old, &target);
        }
        return Err(e);
    }
    atomic_write(&dir.join("version"), version.as_bytes())?;
    Ok(target)
}

/// Download and install the standalone server for this platform.
pub fn install_server(dir: &Path, version: &str) -> Result<PathBuf, String> {
    let gz = fetch_release_asset(version, &server_asset())?;
    install_from_gz(dir, &gz, version).map_err(|e| format!("Could not install the server: {e}"))
}

/// Whether Claude Desktop looks installed on this machine. Detection is best-effort: a
/// `NotFound` is shown as a hint, never as a reason to skip the download.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ClaudeDesktop {
    /// Installed and started at least once (its config folder exists).
    Ready,
    /// Installed, but never started: it has not finished setting up or signed in.
    NeverStarted,
    NotFound,
    /// This platform has no detection.
    Unknown,
}

/// What happened when the extension was handed to Claude Desktop.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionResult {
    /// Where `fretline.mcpb` was saved, for "Show in folder" and manual installs.
    pub path: String,
    /// The OS accepted the open request. This does not prove Claude Desktop showed its dialog.
    pub opened: bool,
    pub claude: ClaudeDesktop,
    /// Why it was not opened, when it was not.
    pub problem: Option<String>,
}

/// Places Claude Desktop may live, per platform. Paths that don't apply are empty.
#[derive(Default)]
pub struct ClaudeProbe {
    /// Any of these existing means Claude Desktop is installed.
    pub app_paths: Vec<PathBuf>,
    /// A folder of packaged apps (Windows `%LOCALAPPDATA%\Packages`); a `Claude_*` entry means installed.
    pub packages_dir: Option<PathBuf>,
    /// Any of these existing means it has been started (it creates its config folder on first run).
    pub config_dirs: Vec<PathBuf>,
}

impl ClaudeProbe {
    pub fn for_this_os() -> Self {
        #[allow(unused_mut)] // Linux has nothing to probe.
        let mut p = ClaudeProbe::default();
        #[cfg(windows)]
        {
            if let Some(local) = dirs::data_local_dir() {
                p.app_paths.push(local.join("AnthropicClaude"));
                p.app_paths.push(local.join("Programs").join("Claude"));
                p.packages_dir = Some(local.join("Packages"));
            }
            if let Some(roaming) = dirs::config_dir() {
                p.config_dirs.push(roaming.join("Claude"));
            }
        }
        #[cfg(target_os = "macos")]
        {
            p.app_paths.push(PathBuf::from("/Applications/Claude.app"));
            if let Some(home) = dirs::home_dir() {
                p.app_paths
                    .push(home.join("Applications").join("Claude.app"));
            }
            if let Some(support) = dirs::config_dir() {
                p.config_dirs.push(support.join("Claude"));
            }
        }
        p
    }

    pub fn detect(&self) -> ClaudeDesktop {
        if self.app_paths.is_empty() && self.packages_dir.is_none() {
            return ClaudeDesktop::Unknown;
        }
        // The Microsoft Store build keeps its config inside its package folder.
        let package = self.packages_dir.as_deref().and_then(|d| {
            fs::read_dir(d).ok()?.flatten().map(|e| e.path()).find(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.to_ascii_lowercase().starts_with("claude_"))
            })
        });
        let started = self.config_dirs.iter().any(|d| d.is_dir())
            || package
                .as_ref()
                .is_some_and(|p| p.join("LocalCache").join("Roaming").join("Claude").is_dir());
        let installed = package.is_some() || self.app_paths.iter().any(|p| p.exists());
        match (installed, started) {
            (_, true) => ClaudeDesktop::Ready,
            (true, false) => ClaudeDesktop::NeverStarted,
            (false, false) => ClaudeDesktop::NotFound,
        }
    }
}

/// Where the extension is saved: the Downloads folder, so it is easy to find for a manual
/// install, or the given fallback.
pub fn extension_path(fallback_dir: &Path) -> PathBuf {
    dirs::download_dir()
        .filter(|d| d.is_dir())
        .unwrap_or_else(|| fallback_dir.to_path_buf())
        .join("fretline.mcpb")
}

/// Download `fretline.mcpb` and open it, so Claude Desktop shows its install dialog.
/// Opening can fail without any error reaching us (for example Claude Desktop drops the file
/// while it starts up), so the UI always offers the saved file for a manual install too.
pub fn open_extension(fallback_dir: &Path, version: &str) -> Result<ExtensionResult, String> {
    let bytes = fetch_release_asset(version, "fretline.mcpb")?;
    let path = extension_path(fallback_dir);
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(&path, bytes).map_err(|e| format!("Could not save the extension: {e}"))?;
    let claude = ClaudeProbe::for_this_os().detect();
    // Always try: a registry check for a .mcpb handler gave false negatives on working
    // installs, and Windows shows its own app picker when nothing handles the file.
    let problem = open_path(&path)
        .err()
        .map(|e| format!("Could not open it ({e})."));
    Ok(ExtensionResult {
        path: path.display().to_string(),
        opened: problem.is_none(),
        claude,
        problem,
    })
}

/// Show the saved extension in the file manager.
pub fn reveal(path: &Path) -> io::Result<()> {
    use std::process::Command;
    if !path.exists() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "the file is gone; install again",
        ));
    }
    #[cfg(windows)]
    {
        // explorer returns 1 even when it worked, so only spawning is checked.
        let mut arg = std::ffi::OsString::from("/select,");
        arg.push(path);
        Command::new("explorer").arg(arg).spawn().map(|_| ())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg("-R").arg(path).spawn().map(|_| ())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = path.parent().unwrap_or(path);
        Command::new("xdg-open").arg(dir).spawn().map(|_| ())
    }
}

pub fn open_path(path: &Path) -> io::Result<()> {
    use std::process::Command;
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut c = Command::new("cmd");
        c.args(["/C", "start", ""])
            .arg(path)
            .creation_flags(CREATE_NO_WINDOW);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = Command::new("open");
        c.arg(path);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = Command::new("xdg-open");
        c.arg(path);
        c
    };
    let status = cmd.status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other(format!("exit status {status}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::GzEncoder, Compression};

    #[test]
    fn asset_names_match_the_release_script() {
        let a = server_asset();
        assert!(a.starts_with("fretline-mcp-") && a.ends_with(".gz"));
        #[cfg(all(windows, target_arch = "x86_64"))]
        assert_eq!(a, "fretline-mcp-windows-x86_64.exe.gz");
        #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
        assert_eq!(a, "fretline-mcp-macos-aarch64.gz");
        #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
        assert_eq!(a, "fretline-mcp-linux-x86_64.gz");
    }

    #[test]
    fn reads_recorded_clients() {
        let root =
            std::env::temp_dir().join(format!("fretline-mcp-clients-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        assert!(read_clients(&root).is_empty());
        let dir = root.join("runtime").join("mcp");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("claude-ai.json"),
            r#"{"v":1,"server":"0.9.0","client":"claude-ai","connectedAt":"2026-12-13T10:00:00.000Z"}"#,
        )
        .unwrap();
        fs::write(
            dir.join("claude-code.json"),
            r#"{"v":1,"server":"0.10.0","client":"claude-code","connectedAt":"2026-12-13T11:00:00.000Z"}"#,
        )
        .unwrap();
        fs::write(dir.join("bad.json"), "{").unwrap();
        fs::write(
            dir.join("old.json"),
            r#"{"v":2,"server":"1","client":"x","connectedAt":"z"}"#,
        )
        .unwrap();
        let c = read_clients(&root);
        assert_eq!(
            c.iter()
                .map(|c| (c.client.as_str(), c.server.as_str()))
                .collect::<Vec<_>>(),
            vec![("claude-code", "0.10.0"), ("claude-ai", "0.9.0")]
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn detects_claude_desktop() {
        let root =
            std::env::temp_dir().join(format!("fretline-claude-probe-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let packages = root.join("Packages");
        fs::create_dir_all(&packages).unwrap();
        let probe = ClaudeProbe {
            app_paths: vec![root.join("AnthropicClaude")],
            packages_dir: Some(packages.clone()),
            config_dirs: vec![root.join("Roaming").join("Claude")],
        };
        assert_eq!(probe.detect(), ClaudeDesktop::NotFound);

        // Store build, never started.
        let pkg = packages.join("Claude_pzs8sxrjxfjjc");
        fs::create_dir_all(&pkg).unwrap();
        assert_eq!(probe.detect(), ClaudeDesktop::NeverStarted);
        // Store build after first start: config is inside the package.
        fs::create_dir_all(pkg.join("LocalCache").join("Roaming").join("Claude")).unwrap();
        assert_eq!(probe.detect(), ClaudeDesktop::Ready);

        fs::remove_dir_all(&pkg).unwrap();
        fs::create_dir_all(root.join("AnthropicClaude")).unwrap();
        assert_eq!(probe.detect(), ClaudeDesktop::NeverStarted);
        fs::create_dir_all(root.join("Roaming").join("Claude")).unwrap();
        assert_eq!(probe.detect(), ClaudeDesktop::Ready);

        assert_eq!(ClaudeProbe::default().detect(), ClaudeDesktop::Unknown);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_sha256sums() {
        let h = "a".repeat(64);
        let sums = format!("{h}  fretline.mcpb\n{}  other\n", "b".repeat(64));
        assert_eq!(expected_sha256(&sums, "fretline.mcpb"), Some(h.clone()));
        assert_eq!(expected_sha256(&format!("{h} *x.gz\n"), "x.gz"), Some(h));
        assert_eq!(expected_sha256(&sums, "missing"), None);
        assert_eq!(expected_sha256("zz  fretline.mcpb", "fretline.mcpb"), None);
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    /// Serves `files` over plain HTTP on a local port, one request per connection.
    fn serve(files: Vec<(&'static str, Vec<u8>)>) -> String {
        use std::io::{BufRead, BufReader};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let mut header = String::new();
                while reader
                    .read_line(&mut header)
                    .map(|n| n > 2)
                    .unwrap_or(false)
                {
                    header.clear();
                }
                let path = line.split_whitespace().nth(1).unwrap_or("").to_string();
                let mut s = stream;
                match files.iter().find(|(p, _)| *p == path) {
                    Some((_, body)) => {
                        let _ = write!(
                            s,
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = s.write_all(body);
                    }
                    None => {
                        let _ = write!(
                            s,
                            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        );
                    }
                }
            }
        });
        base
    }

    #[test]
    fn downloads_and_verifies() {
        let good = b"PK fake extension".to_vec();
        let sums = format!(
            "{}  fretline.mcpb\n{}  tampered.gz\n",
            sha256_hex(&good),
            sha256_hex(b"original")
        );
        let base = serve(vec![
            ("/v1.2.3/SHA256SUMS", sums.into_bytes()),
            ("/v1.2.3/fretline.mcpb", good.clone()),
            ("/v1.2.3/tampered.gz", b"swapped".to_vec()),
        ]);
        assert_eq!(
            fetch_verified(&base, "1.2.3", "fretline.mcpb").unwrap(),
            good
        );
        let tampered = fetch_verified(&base, "1.2.3", "tampered.gz").unwrap_err();
        assert!(tampered.contains("checksum"), "{tampered}");
        let absent = fetch_verified(&base, "1.2.3", "absent.gz").unwrap_err();
        assert!(absent.contains("no absent.gz"), "{absent}");
        let missing = fetch_verified(&base, "9.9.9", "fretline.mcpb").unwrap_err();
        assert!(
            missing.contains(&format!("no {PRODUCT_NAME} v9.9.9 release")),
            "{missing}"
        );
    }

    #[test]
    fn installs_and_replaces() {
        let dir = std::env::temp_dir().join(format!("fretline-mcp-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let gz = |data: &[u8]| {
            let mut e = GzEncoder::new(Vec::new(), Compression::fast());
            e.write_all(data).unwrap();
            e.finish().unwrap()
        };
        assert_eq!(installed_version(&dir), None);
        let path = install_from_gz(&dir, &gz(b"one"), "1.0.0").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"one");
        assert_eq!(installed_version(&dir).as_deref(), Some("1.0.0"));
        install_from_gz(&dir, &gz(b"two"), "1.1.0").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert_eq!(installed_version(&dir).as_deref(), Some("1.1.0"));
        assert!(install_from_gz(&dir, b"not gzip", "2.0.0").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert!(!dir
            .join(format!("{}.download", server_file_name()))
            .exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("fretline-mcp-{name}-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn gz(bytes: &[u8]) -> Vec<u8> {
        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        enc.write_all(bytes).unwrap();
        enc.finish().unwrap()
    }

    #[test]
    fn syncs_an_installed_server_of_another_version_or_a_half_installed_one() {
        let dir = temp_dir("sync");
        let name = server_file_name();
        assert!(!needs_sync(&dir, "0.2.0"), "never installed");
        install_from_gz(&dir, &gz(b"one"), "0.1.0").unwrap();
        assert!(needs_sync(&dir, "0.2.0"));
        assert!(!needs_sync(&dir, "0.1.0"));

        // Killed after the old server was moved aside, before the new one took its place.
        fs::rename(dir.join(&name), dir.join(format!("{name}.old"))).unwrap();
        assert!(needs_sync(&dir, "0.1.0"));
        // Killed during a first install.
        fs::remove_file(dir.join(format!("{name}.old"))).unwrap();
        fs::remove_file(dir.join("version")).unwrap();
        fs::write(dir.join(format!("{name}.download")), b"ha").unwrap();
        assert!(needs_sync(&dir, "0.1.0"));
        // Killed before the version was written.
        fs::write(dir.join(&name), b"two").unwrap();
        assert!(needs_sync(&dir, "0.1.0"));

        install_from_gz(&dir, &gz(b"two"), "0.2.0").unwrap();
        assert!(!needs_sync(&dir, "0.2.0"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_cut_off_download_leaves_the_installed_server() {
        let dir = temp_dir("cut");
        let target = install_from_gz(&dir, &gz(b"one"), "0.1.0").unwrap();
        let mut cut = gz(&[3u8; 100_000]);
        cut.truncate(cut.len() / 2);
        assert!(install_from_gz(&dir, &cut, "0.2.0").is_err());
        assert_eq!(fs::read(target).unwrap(), b"one");
        assert_eq!(installed_version(&dir).as_deref(), Some("0.1.0"));
        fs::remove_dir_all(dir).unwrap();
    }

    /// A download host: `files` by path, 404 for the rest. Returns its release base.
    fn host(files: Vec<(&'static str, Vec<u8>)>) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/releases", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut s) = stream else { break };
                let mut req = [0u8; 2048];
                let n = s.read(&mut req).unwrap_or(0);
                let req = String::from_utf8_lossy(&req[..n]).into_owned();
                let path = req.split(' ').nth(1).unwrap_or("");
                let found = files.iter().find(|(p, _)| *p == path);
                let (status, body) = match found {
                    Some((_, b)) => (200, b.as_slice()),
                    None => (404, &[][..]),
                };
                let head = format!(
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = s.write_all(head.as_bytes());
                let _ = s.write_all(body);
            }
        });
        base
    }

    #[test]
    fn server_files_come_from_the_own_host_and_else_from_the_next() {
        let sums = format!("{}  fretline.mcpb\n", sha256_hex(b"new")).into_bytes();
        let files = vec![
            ("/releases/v1.0.0/SHA256SUMS", sums),
            ("/releases/v1.0.0/fretline.mcpb", b"new".to_vec()),
        ];
        let empty = host(vec![]);
        let full = host(files.clone());
        let damaged = host(vec![
            files[0].clone(),
            ("/releases/v1.0.0/fretline.mcpb", b"ne".to_vec()),
        ]);
        let get = |bases: &[&String]| {
            let bases: Vec<String> = bases.iter().map(|b| b.to_string()).collect();
            fetch_from(&bases, "1.0.0", "fretline.mcpb")
        };
        assert_eq!(get(&[&full, &empty]).unwrap(), b"new");
        assert_eq!(get(&[&empty, &full]).unwrap(), b"new");
        assert_eq!(get(&[&damaged, &full]).unwrap(), b"new");
        assert!(get(&[&damaged]).unwrap_err().contains("checksum"));
        assert!(get(&[&empty]).is_err());
    }
}
