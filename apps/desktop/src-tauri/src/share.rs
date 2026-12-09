//! Song bundles (`.fretline`, docs/09#song-bundles). The zip is written here, straight from
//! the files on disk: a bundle with hours of takes never passes through the webview.

use crate::recordings::safe_name;
use std::fs::{self, File};
use std::io::{self, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

pub const EXT: &str = ".fretline";

/// Where an entry's bytes come from.
pub enum Source {
    Bytes(Vec<u8>),
    File(PathBuf),
}

pub struct Entry {
    pub name: String,
    pub source: Source,
}

const MAX_ZIP: u64 = 0xffff_ffff;

struct Prepared<'a> {
    entry: &'a Entry,
    crc: u32,
    size: u32,
}

/// CRC-32 and length of an entry. Files are read in chunks, never whole.
fn measure(source: &Source) -> io::Result<(u32, u64)> {
    let mut crc = flate2::Crc::new();
    match source {
        Source::Bytes(b) => {
            crc.update(b);
            Ok((crc.sum(), b.len() as u64))
        }
        Source::File(path) => {
            let mut f = File::open(path)?;
            let mut buf = vec![0u8; 1 << 20];
            let mut n = 0u64;
            loop {
                let got = f.read(&mut buf)?;
                if got == 0 {
                    break;
                }
                crc.update(&buf[..got]);
                n += got as u64;
            }
            Ok((crc.sum(), n))
        }
    }
}

/// MS-DOS date and time (UTC) for a unix time.
fn dos_time(secs: u64) -> (u16, u16) {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u16;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u16;
    let y = (yoe + era * 400 + i64::from(m <= 2)).clamp(1980, 2107) as u16;
    let time =
        ((rem / 3600) as u16) << 11 | (((rem % 3600) / 60) as u16) << 5 | ((rem % 60) / 2) as u16;
    (time, ((y - 1980) << 9) | (m << 5) | d)
}

struct Counting<W> {
    inner: W,
    n: u64,
}

impl<W: Write> Write for Counting<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.n += n as u64;
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

/// Write a zip of stored (uncompressed) entries, streaming file entries through a 1 MiB
/// buffer. No zip64: 4 GB and 65 535 entries are the limits, checked before anything is written.
pub fn write_zip<W: Write>(out: W, entries: &[Entry], unix_secs: u64) -> Result<(), String> {
    if entries.len() > 0xffff {
        return Err("too many files for one bundle".into());
    }
    let mut prepared = Vec::with_capacity(entries.len());
    let mut total = 22u64;
    for entry in entries {
        let (crc, size) = measure(&entry.source).map_err(|e| format!("{}: {e}", entry.name))?;
        total += 30 + 46 + 2 * entry.name.len() as u64 + size;
        if total > MAX_ZIP {
            return Err("the bundle would be larger than 4 GB; leave some takes out".into());
        }
        prepared.push(Prepared {
            entry,
            crc,
            size: size as u32,
        });
    }
    let (time, date) = dos_time(unix_secs);
    let mut w = Counting { inner: out, n: 0 };
    let mut offsets = Vec::with_capacity(prepared.len());
    let io = |e: io::Error| e.to_string();
    for p in &prepared {
        offsets.push(w.n as u32);
        let name = p.entry.name.as_bytes();
        let mut h = Vec::with_capacity(30 + name.len());
        h.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        h.extend_from_slice(&20u16.to_le_bytes());
        h.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 names
        h.extend_from_slice(&0u16.to_le_bytes()); // stored
        h.extend_from_slice(&time.to_le_bytes());
        h.extend_from_slice(&date.to_le_bytes());
        h.extend_from_slice(&p.crc.to_le_bytes());
        h.extend_from_slice(&p.size.to_le_bytes());
        h.extend_from_slice(&p.size.to_le_bytes());
        h.extend_from_slice(&(name.len() as u16).to_le_bytes());
        h.extend_from_slice(&0u16.to_le_bytes());
        h.extend_from_slice(name);
        w.write_all(&h).map_err(io)?;
        match &p.entry.source {
            Source::Bytes(b) => w.write_all(b).map_err(io)?,
            Source::File(path) => {
                let mut f = File::open(path).map_err(io)?;
                f.seek(SeekFrom::Start(0)).map_err(io)?;
                let copied = std::io::copy(&mut f.take(u64::from(p.size)), &mut w).map_err(io)?;
                if copied != u64::from(p.size) {
                    return Err(format!(
                        "{} changed while it was being shared",
                        p.entry.name
                    ));
                }
            }
        }
    }
    let cd = w.n;
    for (p, off) in prepared.iter().zip(&offsets) {
        let name = p.entry.name.as_bytes();
        let mut h = Vec::with_capacity(46 + name.len());
        h.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        h.extend_from_slice(&20u16.to_le_bytes());
        h.extend_from_slice(&20u16.to_le_bytes());
        h.extend_from_slice(&0x0800u16.to_le_bytes());
        h.extend_from_slice(&0u16.to_le_bytes());
        h.extend_from_slice(&time.to_le_bytes());
        h.extend_from_slice(&date.to_le_bytes());
        h.extend_from_slice(&p.crc.to_le_bytes());
        h.extend_from_slice(&p.size.to_le_bytes());
        h.extend_from_slice(&p.size.to_le_bytes());
        h.extend_from_slice(&(name.len() as u16).to_le_bytes());
        // extra, comment, disk, internal attrs (2 bytes each), external attrs (4)
        h.extend_from_slice(&[0u8; 12]);
        h.extend_from_slice(&off.to_le_bytes());
        h.extend_from_slice(name);
        w.write_all(&h).map_err(io)?;
    }
    let cd_size = (w.n - cd) as u32;
    let mut e = Vec::with_capacity(22);
    e.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    e.extend_from_slice(&[0u8; 4]);
    e.extend_from_slice(&(prepared.len() as u16).to_le_bytes());
    e.extend_from_slice(&(prepared.len() as u16).to_le_bytes());
    e.extend_from_slice(&cd_size.to_le_bytes());
    e.extend_from_slice(&(cd as u32).to_le_bytes());
    e.extend_from_slice(&0u16.to_le_bytes());
    w.write_all(&e).map_err(io)?;
    w.flush().map_err(io)
}

/// Write `<parent>/<name>.fretline`, adding " (2)" etc. instead of replacing a file. The
/// zip goes to a `.part` file first, so a failure never leaves a half-written bundle.
pub fn write_bundle(parent: &Path, name: &str, entries: &[Entry]) -> Result<PathBuf, String> {
    let name = safe_name(name);
    let stem = name
        .strip_suffix(EXT)
        .or_else(|| {
            name.to_ascii_lowercase()
                .ends_with(EXT)
                .then(|| &name[..name.len() - EXT.len()])
        })
        .ok_or("bundles are .fretline files")?;
    let stem = if stem.trim().is_empty() {
        "Untitled"
    } else {
        stem
    };
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    for n in 1..1000 {
        let file = if n == 1 {
            format!("{stem}{EXT}")
        } else {
            format!("{stem} ({n}){EXT}")
        };
        let path = parent.join(file);
        if path.exists() {
            continue;
        }
        let part = path.with_extension("fretline.part");
        let result = File::create(&part)
            .map_err(|e| e.to_string())
            .and_then(|f| {
                let secs = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                write_zip(BufWriter::with_capacity(1 << 20, f), entries, secs)
            })
            // Rename fails rather than replaces on Windows; elsewhere the name was free a moment ago.
            .and_then(|()| fs::rename(&part, &path).map_err(|e| e.to_string()));
        if let Err(e) = result {
            let _ = fs::remove_file(&part);
            return Err(e);
        }
        return Ok(path);
    }
    Err("too many bundles with the same name".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes(name: &str, b: &[u8]) -> Entry {
        Entry {
            name: name.into(),
            source: Source::Bytes(b.to_vec()),
        }
    }

    #[test]
    fn writes_without_replacing() {
        let dir = std::env::temp_dir().join(format!("fretline-share-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let a = write_bundle(&dir, "My: Song.fretline", &[bytes("a", b"1")]).unwrap();
        let b = write_bundle(&dir, "My: Song.fretline", &[bytes("a", b"2")]).unwrap();
        assert!(a.ends_with("My_ Song.fretline"));
        assert!(b.ends_with("My_ Song (2).fretline"));
        assert!(write_bundle(&dir, "x.exe", &[]).is_err());
        // Separators can't climb out of the folder.
        let c = write_bundle(&dir, "../../evil.fretline", &[]).unwrap();
        assert_eq!(c.parent(), Some(dir.as_path()));
        // No .part file is left behind.
        assert!(fs::read_dir(&dir).unwrap().all(|e| !e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .ends_with(".part")));
        let _ = fs::remove_dir_all(&dir);
    }

    /// Entries streamed from files (a few MB, in several chunks) come out byte for byte in
    /// a zip with the right CRCs and central directory.
    #[test]
    fn streams_files_into_a_valid_zip() {
        let dir = std::env::temp_dir().join(format!("fretline-zip-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let big: Vec<u8> = (0..3_500_000u32).map(|i| (i % 251) as u8).collect();
        fs::write(dir.join("t.wav"), &big).unwrap();
        let entries = [
            bytes("bundle.json", b"{}\n"),
            Entry {
                name: "recordings/t.wav".into(),
                source: Source::File(dir.join("t.wav")),
            },
        ];
        let mut out = Vec::new();
        write_zip(&mut out, &entries, 1_796_000_000).unwrap();
        let le32 = |at: usize| u32::from_le_bytes(out[at..at + 4].try_into().unwrap());
        let le16 = |at: usize| u16::from_le_bytes(out[at..at + 2].try_into().unwrap());
        let end = out.len() - 22;
        assert_eq!(le32(end), 0x0605_4b50);
        assert_eq!(le16(end + 10), 2);
        let mut p = le32(end + 16) as usize;
        let mut seen = Vec::new();
        for _ in 0..2 {
            assert_eq!(le32(p), 0x0201_4b50);
            let (crc, size, nlen) = (le32(p + 16), le32(p + 24), le16(p + 28) as usize);
            let local = le32(p + 42) as usize;
            let name = String::from_utf8(out[p + 46..p + 46 + nlen].to_vec()).unwrap();
            assert_eq!(le32(local), 0x0403_4b50);
            let data = local + 30 + le16(local + 26) as usize + le16(local + 28) as usize;
            let body = &out[data..data + size as usize];
            let mut c = flate2::Crc::new();
            c.update(body);
            assert_eq!(c.sum(), crc, "{name}");
            seen.push((name, body.to_vec()));
            p += 46 + nlen;
        }
        assert_eq!(seen[0], ("bundle.json".to_string(), b"{}\n".to_vec()));
        assert_eq!(seen[1].0, "recordings/t.wav");
        assert!(seen[1].1 == big);
        // A missing file fails before anything is written.
        let gone = [Entry {
            name: "x".into(),
            source: Source::File(dir.join("nope.wav")),
        }];
        let mut none = Vec::new();
        assert!(write_zip(&mut none, &gone, 0).is_err() && none.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dos_dates() {
        // 2026-12-09 21:03:36 UTC
        let (t, d) = dos_time(1_796_850_216);
        assert_eq!(d, ((2026 - 1980) << 9) | (12 << 5) | 9);
        assert_eq!(t, (21 << 11) | (3 << 5) | 18);
    }
}
