//! Download addresses (docs/12-dev-setup.md#download-hosts), from `/downloads.json` at the repo root,
//! which `apps/desktop/scripts/downloads.ts` reads too, so the app, latest.json and the release
//! workflow agree. While `primary` is null everything comes from GitHub Releases; once it is set the
//! app tries the own host first and GitHub second, so a copy built before or after the move keeps
//! working while either host has the files.
//!
//! Every download the app makes is checked against a known SHA-256, so falling back to another host
//! never trusts it more than the first.

use std::sync::OnceLock;

const CONFIG_JSON: &str = include_str!("../../../../downloads.json");

#[derive(serde::Deserialize, Debug, PartialEq)]
struct Config {
    primary: Option<String>,
    github: String,
}

fn parse(json: &str) -> Result<Config, String> {
    let c: Config = serde_json::from_str(json).map_err(|e| format!("downloads.json: {e}"))?;
    if let Some(p) = &c.primary {
        if !p.starts_with("https://") || p.ends_with('/') {
            return Err(format!(
                "downloads.json primary must be https without a trailing /: {p}"
            ));
        }
    }
    Ok(c)
}

fn config() -> &'static Config {
    static CONFIG: OnceLock<Config> = OnceLock::new();
    // Checked by the unit test below and by test/downloads.test.ts, so a bad file never ships.
    CONFIG.get_or_init(|| parse(CONFIG_JSON).expect("valid downloads.json"))
}

fn bases(c: &Config) -> Vec<String> {
    let github = format!("https://github.com/{}/releases/download", c.github);
    match &c.primary {
        Some(p) => vec![format!("{p}/releases"), github],
        None => vec![github],
    }
}

fn latest(c: &Config) -> Vec<String> {
    let github = format!(
        "https://github.com/{}/releases/latest/download/latest.json",
        c.github
    );
    match &c.primary {
        Some(p) => vec![format!("{p}/latest.json"), github],
        None => vec![github],
    }
}

/// Bases that hold `<tag>/<file>`, best first.
pub fn release_bases() -> Vec<String> {
    bases(config())
}

/// Where the asset `file` of the release `tag` can be downloaded, best first.
pub fn asset_urls(tag: &str, file: &str) -> Vec<String> {
    release_bases()
        .into_iter()
        .map(|b| format!("{b}/{tag}/{file}"))
        .collect()
}

/// The updater's endpoints: the newest release's latest.json, best first.
pub fn latest_json_urls() -> Vec<String> {
    latest(config())
}

/// The release's page with its notes. Only GitHub has one.
pub fn release_page(version: &str) -> String {
    format!(
        "https://github.com/{}/releases/tag/v{version}",
        config().github
    )
}

/// Run `f` on each address in turn and return the first success, or the last error.
pub fn first_ok<T>(
    urls: &[String],
    mut f: impl FnMut(&str) -> Result<T, String>,
) -> Result<T, String> {
    let mut last = Err("no download address".to_string());
    for (i, url) in urls.iter().enumerate() {
        match f(url) {
            Ok(v) => return Ok(v),
            Err(e) => {
                if i + 1 < urls.len() {
                    crate::diag::log(
                        "warn",
                        &format!("download from {url} failed, trying the next host: {e}"),
                    );
                }
                last = Err(e);
            }
        }
    }
    last
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shipped_config_is_valid() {
        parse(CONFIG_JSON).unwrap();
        assert!(!release_bases().is_empty());
    }

    #[test]
    fn github_only_until_primary_is_set() {
        let c = parse(r#"{"primary": null, "github": "o/r"}"#).unwrap();
        assert_eq!(bases(&c), ["https://github.com/o/r/releases/download"]);
        assert_eq!(
            latest(&c),
            ["https://github.com/o/r/releases/latest/download/latest.json"]
        );
        let c = parse(r#"{"primary": "https://dl.example.com", "github": "o/r"}"#).unwrap();
        assert_eq!(
            bases(&c),
            [
                "https://dl.example.com/releases",
                "https://github.com/o/r/releases/download"
            ]
        );
        assert_eq!(latest(&c)[0], "https://dl.example.com/latest.json");
        assert!(parse(r#"{"primary": "http://x", "github": "o/r"}"#).is_err());
        assert!(parse(r#"{"primary": "https://x/", "github": "o/r"}"#).is_err());
    }

    #[test]
    fn falls_back_in_order() {
        let urls = vec!["a".to_string(), "b".to_string(), "c".to_string()];
        let mut tried = vec![];
        let got = first_ok(&urls, |u| {
            tried.push(u.to_string());
            if u == "b" {
                Ok(2)
            } else {
                Err(format!("{u} down"))
            }
        });
        assert_eq!(got, Ok(2));
        assert_eq!(tried, ["a", "b"]);
        assert_eq!(
            first_ok(&urls, |u| Err::<(), _>(format!("{u} down"))),
            Err("c down".into())
        );
    }
}
