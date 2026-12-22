//! The account's session token (docs/28 §5), kept in the OS credential store: Windows Credential
//! Manager, encrypted with the user's Windows login. Only two names are allowed, so the webview
//! can't use this as a general secret store. Tokens are never logged.

use std::path::Path;

/// The service name of the saved sign-in. Not the display name: with another one, everybody would be
/// signed out (docs/37-renaming.md).
const SERVICE: &str = "Fretline account";

fn entry(name: &str) -> Result<keyring::Entry, String> {
    if !matches!(name, "session" | "revoke") {
        return Err(format!("unknown account secret {name:?}"));
    }
    keyring::Entry::new(SERVICE, name).map_err(|e| format!("credential store: {e}"))
}

pub fn secret_get(name: &str) -> Result<Option<String>, String> {
    match entry(name)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("credential store: {e}")),
    }
}

pub fn secret_set(name: &str, value: Option<&str>) -> Result<(), String> {
    let e = entry(name)?;
    match value {
        Some(v) => e
            .set_password(v)
            .map_err(|e| format!("credential store: {e}")),
        None => match e.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("credential store: {e}")),
        },
    }
}

/// Write the account's data export (JSON) as `account-data-<n>.json` in `dir`; returns its path.
pub fn save_export(dir: &Path, text: &str) -> Result<String, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("making {}: {e}", dir.display()))?;
    let mut path = dir.join("account-data.json");
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("account-data-{n}.json"));
        n += 1;
    }
    std::fs::write(&path, text).map_err(|e| format!("writing {}: {e}", path.display()))?;
    Ok(path.display().to_string())
}

/// Only plain `https://` pages (checkout, manage plan) may be opened from the account screen.
fn check_page_url(url: &str) -> Result<(), String> {
    let ok = url.starts_with("https://")
        && url.len() < 2048
        && !url
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '"');
    if ok {
        Ok(())
    } else {
        Err("not an https link".into())
    }
}

/// Open a checkout or plan page in the default browser.
pub fn open_page(url: &str) -> Result<(), String> {
    check_page_url(url)?;
    #[cfg(windows)]
    let cmd = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn();
    #[cfg(target_os = "macos")]
    let cmd = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let cmd = std::process::Command::new("xdg-open").arg(url).spawn();
    cmd.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_names() {
        assert!(entry("session").is_ok());
        assert!(entry("revoke").is_ok());
        assert!(entry("other").is_err());
        assert!(secret_get("../x").is_err());
    }

    #[test]
    fn export_never_overwrites() {
        let dir = std::env::temp_dir().join(format!("fretline-account-{}", ulid::Ulid::generate()));
        let a = save_export(&dir, "{\"a\":1}").unwrap();
        let b = save_export(&dir, "{\"b\":2}").unwrap();
        assert_ne!(a, b);
        assert_eq!(std::fs::read_to_string(&a).unwrap(), "{\"a\":1}");
        assert!(b.ends_with("account-data-2.json"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_https_pages() {
        assert!(check_page_url("https://example.com/checkout/pro?account=abc").is_ok());
        assert!(check_page_url("http://example.com/").is_err());
        assert!(check_page_url("file:///C:/Windows/system32/calc.exe").is_err());
        assert!(check_page_url("https://example.com/a b").is_err());
        assert!(check_page_url("https://example.com/\"x").is_err());
    }
}
