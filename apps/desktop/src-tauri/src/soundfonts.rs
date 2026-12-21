//! SoundFonts in `<data dir>/soundfonts/` (docs/06#soundfonts): the optional
//! "better sounds" pack downloaded from a release (hosts in downloads.json), plus files the user adds.

use crate::fsutil::atomic_write;
use crate::mcp::{agent, sha256_hex};
use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

/// The downloadable pack: GeneralUser GS 2.0.3 by S. Christian Collins, unmodified.
/// Its license asks for a local copy instead of links to the author's files, so it
/// lives on a Fretline release that is a pre-release (the updater only reads
/// `releases/latest`) under a tag the release workflow ignores (it builds `v*`).
pub const PACK_FILE: &str = "GeneralUser-GS-2.0.3.sf2";
pub const PACK_TAG: &str = "soundfont-generaluser-gs-2.0.3";
pub const PACK_SHA256: &str = "9575028c7a1f589f5770fccc8cff2734566af40cd26ed836944e9a5152688cfe";
pub const PACK_BYTES: u64 = 32_319_396;

/// Largest SoundFont the app accepts. Every sample sits in memory while playing.
const MAX_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct SoundFontFile {
    pub name: String,
    pub size: u64,
}

fn dir(root: &Path) -> PathBuf {
    root.join("soundfonts")
}

/// A plain file name ending in .sf2 or .sf3: nothing that leaves the folder.
pub fn valid_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !name.is_empty()
        && name.len() <= 120
        && !name.starts_with('.')
        && !name.contains(['/', '\\', ':', '\0'])
        && !name.contains("..")
        && (lower.ends_with(".sf2") || lower.ends_with(".sf3"))
}

/// SF2 and SF3 both start with a RIFF header of form `sfbk`.
pub fn looks_like_soundfont(bytes: &[u8]) -> bool {
    bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"sfbk"
}

pub fn list(root: &Path) -> Vec<SoundFontFile> {
    let Ok(rd) = fs::read_dir(dir(root)) else {
        return vec![];
    };
    let mut out: Vec<SoundFontFile> = rd
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let meta = e.metadata().ok()?;
            (meta.is_file() && valid_name(&name)).then_some(SoundFontFile {
                name,
                size: meta.len(),
            })
        })
        .collect();
    out.sort_by_key(|a| a.name.to_lowercase());
    out
}

pub fn read(root: &Path, name: &str) -> Result<Vec<u8>, String> {
    if !valid_name(name) {
        return Err("invalid SoundFont name".into());
    }
    fs::read(dir(root).join(name)).map_err(|e| format!("can't read {name}: {e}"))
}

/// Copy a user's SoundFont in. Returns the stored name (same name replaces).
pub fn import(root: &Path, name: &str, bytes: &[u8]) -> Result<String, String> {
    let name = name.rsplit(['/', '\\']).next().unwrap_or(name).trim();
    if !valid_name(name) {
        return Err("a SoundFont must be an .sf2 or .sf3 file".into());
    }
    if !looks_like_soundfont(bytes) {
        return Err(format!("{name} is not a SoundFont"));
    }
    if bytes.len() as u64 > MAX_BYTES {
        return Err(format!("{name} is larger than 512 MB"));
    }
    fs::create_dir_all(dir(root)).map_err(|e| e.to_string())?;
    atomic_write(&dir(root).join(name), bytes).map_err(|e| e.to_string())?;
    Ok(name.to_string())
}

pub fn remove(root: &Path, name: &str) -> Result<(), String> {
    if !valid_name(name) {
        return Err("invalid SoundFont name".into());
    }
    match fs::remove_file(dir(root).join(name)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Download `url`, check it against `sha256` and store it as `file`.
/// `progress(loaded, total)` is called as bytes arrive.
pub fn download(
    root: &Path,
    url: &str,
    file: &str,
    sha256: &str,
    total: u64,
    mut progress: impl FnMut(u64, u64),
) -> Result<String, String> {
    let mut res = agent()
        .get(url)
        .call()
        .map_err(|e| format!("download failed: {e}"))?;
    let mut reader = res.body_mut().with_config().limit(MAX_BYTES).reader();
    let mut bytes = Vec::with_capacity(total as usize);
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("download failed: {e}"))?;
        if n == 0 {
            break;
        }
        bytes.extend_from_slice(&buf[..n]);
        progress(bytes.len() as u64, total.max(bytes.len() as u64));
    }
    let got = sha256_hex(&bytes);
    if got != sha256 {
        return Err("the download was damaged (checksum mismatch). Try again.".into());
    }
    import(root, file, &bytes)
}

pub fn download_pack(root: &Path, mut progress: impl FnMut(u64, u64)) -> Result<String, String> {
    let urls = crate::downloads::asset_urls(PACK_TAG, PACK_FILE);
    crate::downloads::first_ok(&urls, |url| {
        download(root, url, PACK_FILE, PACK_SHA256, PACK_BYTES, &mut progress)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    fn temp_root(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("fretline-sf-{name}-{}", ulid::Ulid::generate()));
        fs::create_dir_all(p.join("soundfonts")).unwrap();
        p
    }

    fn sf(len: usize) -> Vec<u8> {
        let mut b = b"RIFF\0\0\0\0sfbkLIST".to_vec();
        b.resize(len, 7);
        b
    }

    #[test]
    fn names() {
        assert!(valid_name("GeneralUser-GS-2.0.3.sf2"));
        assert!(valid_name("My Guitars.SF3"));
        for bad in [
            "",
            "x.wav",
            "../x.sf2",
            "a/b.sf2",
            "a\\b.sf2",
            ".hidden.sf2",
            "c:x.sf2",
        ] {
            assert!(!valid_name(bad), "{bad}");
        }
    }

    #[test]
    fn import_list_read_remove() {
        let root = temp_root("crud");
        assert!(import(&root, "x.sf2", b"RIFF1234WAVEfmt ").is_err());
        assert!(import(&root, "x.txt", &sf(100)).is_err());
        assert_eq!(
            import(&root, r"C:\Users\me\Guitars.sf2", &sf(100)).unwrap(),
            "Guitars.sf2"
        );
        import(&root, "a.sf3", &sf(50)).unwrap();
        fs::write(root.join("soundfonts").join("notes.txt"), "x").unwrap();
        assert_eq!(
            list(&root),
            vec![
                SoundFontFile {
                    name: "a.sf3".into(),
                    size: 50
                },
                SoundFontFile {
                    name: "Guitars.sf2".into(),
                    size: 100
                }
            ]
        );
        assert_eq!(read(&root, "Guitars.sf2").unwrap(), sf(100));
        assert!(read(&root, "../x.sf2").is_err());
        remove(&root, "Guitars.sf2").unwrap();
        remove(&root, "Guitars.sf2").unwrap();
        assert_eq!(list(&root).len(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    fn serve(body: Vec<u8>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/pack.sf2", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            if let Ok((mut s, _)) = listener.accept() {
                let mut req = [0u8; 2048];
                let _ = std::io::Read::read(&mut s, &mut req);
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = s.write_all(head.as_bytes());
                let _ = s.write_all(&body);
            }
        });
        url
    }

    #[test]
    fn downloads_and_verifies() {
        let root = temp_root("dl");
        let body = sf(600_000);
        let sum = sha256_hex(&body);
        let mut last = (0, 0);
        let name = download(
            &root,
            &serve(body.clone()),
            "pack.sf2",
            &sum,
            body.len() as u64,
            |a, b| last = (a, b),
        )
        .unwrap();
        assert_eq!(name, "pack.sf2");
        assert_eq!(last, (600_000, 600_000));
        assert_eq!(read(&root, "pack.sf2").unwrap(), body);
        let bad = download(&root, &serve(sf(1000)), "other.sf2", &sum, 1000, |_, _| {});
        assert!(bad.unwrap_err().contains("checksum"));
        assert!(!root.join("soundfonts").join("other.sf2").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
