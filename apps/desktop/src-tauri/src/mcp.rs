//! The Fretline MCP server is not in the installer (it carries a ~100 MB Bun runtime).
//! Settings → Claude fetches it from the GitHub release that matches the app version
//! (docs/05#installing):
//! - `fretline.mcpb`: Claude Desktop extension, opened so Claude Desktop shows its install dialog.
//! - `fretline-mcp-<os>-<arch>[.exe].gz`: standalone server for Claude Code, unpacked into
//!   `<local app data>/mcp/`, where Claude's config keeps pointing across updates.
//!
//! Every download is checked against the release's `SHA256SUMS` before it is used.

use flate2::read::GzDecoder;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const REPO: &str = "VilleJokinen/fretline";
const MAX_DOWNLOAD: u64 = 200 * 1024 * 1024;

pub fn release_url(version: &str) -> String {
    format!("https://github.com/{REPO}/releases/tag/v{version}")
}

fn download_base() -> String {
    format!("https://github.com/{REPO}/releases/download")
}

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
        .user_agent(concat!("Fretline/", env!("CARGO_PKG_VERSION")))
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

/// Download a release asset and check it against the release's SHA256SUMS.
fn fetch_verified(base: &str, version: &str, asset: &str) -> Result<Vec<u8>, String> {
    let agent = agent();
    let sums = get(&agent, &asset_url(base, version, "SHA256SUMS")).map_err(|e| {
        if e.starts_with("not found") {
            format!(
                "There is no Fretline v{version} release with the MCP server on GitHub. \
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
    if target.exists() {
        let old = dir.join(format!("{name}.old"));
        let _ = fs::remove_file(&old);
        if fs::rename(&target, &old).is_err() {
            fs::remove_file(&target)?;
        }
    }
    fs::rename(&tmp, &target)?;
    fs::write(dir.join("version"), version)?;
    Ok(target)
}

/// Download and install the standalone server for this platform.
pub fn install_server(dir: &Path, version: &str) -> Result<PathBuf, String> {
    let gz = fetch_verified(&download_base(), version, &server_asset())?;
    install_from_gz(dir, &gz, version).map_err(|e| format!("Could not install the server: {e}"))
}

/// Download `fretline.mcpb` and open it, so Claude Desktop shows its install dialog.
pub fn open_extension(download_dir: &Path, version: &str) -> Result<(), String> {
    let bytes = fetch_verified(&download_base(), version, "fretline.mcpb")?;
    fs::create_dir_all(download_dir).map_err(|e| e.to_string())?;
    let path = download_dir.join("fretline.mcpb");
    fs::write(&path, bytes).map_err(|e| format!("Could not save the extension: {e}"))?;
    open_path(&path).map_err(|e| {
        format!(
            "Saved {} but could not open it ({e}). Open it with Claude Desktop.",
            path.display()
        )
    })
}

fn open_path(path: &Path) -> io::Result<()> {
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
        assert!(missing.contains("no Fretline v9.9.9 release"), "{missing}");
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
}
