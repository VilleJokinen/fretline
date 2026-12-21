//! The account's session token (docs/28 §5), kept in the OS credential store: Windows Credential
//! Manager, encrypted with the user's Windows login. Only two names are allowed, so the webview
//! can't use this as a general secret store. Tokens are never logged.

use std::path::Path;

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
}
