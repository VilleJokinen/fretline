//! Updating loses nothing (docs/09): data folders written by the file code of earlier releases
//! (tests/fixtures/upgrade-<tag>), opened by today's. The same texts are checked from the UI's side
//! in apps/desktop/test/upgrade.test.ts. The on-disk code didn't change between v0.6.0 and
//! v0.12.0; v0.13.0 added backing tracks. The folders were written by library.rs, store.rs,
//! stats.rs and recordings.rs of those tags, called from a throwaway program; they are not to be
//! rewritten, since they stand for what is on people's disks.

use crate::{fsutil, library, old_model, paths, recordings, stats, store};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const NOW_MS: u64 = 1_800_000_000_000;

fn copy(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for e in fs::read_dir(from).unwrap().flatten() {
        let target = to.join(e.file_name());
        if e.path().is_dir() {
            copy(&e.path(), &target);
        } else {
            fs::copy(e.path(), target).unwrap();
        }
    }
}

fn files(root: &Path, dir: &Path, out: &mut BTreeMap<PathBuf, Vec<u8>>) {
    for e in fs::read_dir(dir).unwrap().flatten() {
        if e.path().is_dir() {
            files(root, &e.path(), out);
        } else {
            let at = e.path().strip_prefix(root).unwrap().to_path_buf();
            out.insert(at, fs::read(e.path()).unwrap());
        }
    }
}

fn snapshot(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut out = BTreeMap::new();
    files(root, root, &mut out);
    out
}

/// What the app does to the data folder before it shows anything (lib.rs `setup`).
fn start(root: &Path) {
    paths::ensure_layout(root).unwrap();
    fsutil::sweep_tmp(root, 3);
    library::purge_trash(root, NOW_MS);
    old_model::remove_leftovers(root);
}

fn open_everything(root: &Path, tag: &str) {
    let all = library::list(root);
    let mut titles: Vec<&str> = all
        .iter()
        .map(|e| e.meta["title"].as_str().unwrap())
        .collect();
    titles.sort_unstable();
    assert_eq!(
        titles,
        ["Edited riff", "Imported riff (mine)", "New name"],
        "{tag}"
    );
    for e in &all {
        assert!(!library::read(root, &e.id).unwrap().is_empty());
    }
    let edited = all
        .iter()
        .find(|e| e.meta["title"] == "Edited riff")
        .unwrap();
    let revisions: Vec<u64> = library::history(root, &edited.id)
        .unwrap()
        .iter()
        .map(|r| r.revision)
        .collect();
    assert_eq!(revisions, [3, 2], "{tag}");
    let before = library::read_revision(root, &edited.id, 2).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&before).unwrap()["tempo"],
        100
    );

    assert_eq!(store::get(root, "settings").unwrap()["theme"], "light");
    assert_eq!(
        store::get(root, "lastSong").unwrap(),
        Value::from(edited.id.clone())
    );
    let view = store::get(root, &format!("view.{}", edited.id)).unwrap();
    assert_eq!(view["goalBpm"], 140, "{tag}");

    assert!(stats::read(root, &edited.id)
        .unwrap()
        .contains("session_end"));
    assert!(stats::read_summary(root, &edited.id)
        .unwrap()
        .contains("\"through\""));

    let takes = recordings::read(root, &edited.id, "takes.json")
        .unwrap()
        .unwrap();
    let takes: Value = serde_json::from_slice(&takes).unwrap();
    for take in takes["tracks"]["gtr"]["takes"].as_array().unwrap() {
        let file = take["file"].as_str().unwrap();
        assert!(
            recordings::read(root, &edited.id, file).unwrap().is_some(),
            "{file}"
        );
    }
    if let Some(shared) = store::get(root, "shared") {
        let id = shared[0]["id"].as_str().unwrap().to_string();
        assert!(store::get(root, &format!("shared.cache.{id}")).is_some());
    }
}

#[test]
fn data_from_earlier_releases_opens_whole_and_opening_again_changes_nothing() {
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    for tag in ["v0.6.0", "v0.13.0"] {
        let root =
            std::env::temp_dir().join(format!("fretline-upgrade-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        copy(&fixtures.join(format!("upgrade-{tag}")), &root);
        let before = snapshot(&root);
        for _ in 0..2 {
            start(&root);
            open_everything(&root, tag);
            assert_eq!(snapshot(&root), before, "{tag}: opening wrote something");
        }

        // A save that died halfway leaves a tmp file beside the song, and the song as it was.
        let edited = before
            .keys()
            .find(|p| p.ends_with("view.json"))
            .and_then(|p| p.parent())
            .unwrap()
            .to_path_buf();
        fs::write(root.join(&edited).join("song.json.tmp-dead"), b"{\"form").unwrap();
        start(&root);
        open_everything(&root, tag);

        if tag == "v0.13.0" {
            assert!(before.keys().any(|p| p.ends_with("backing/clips.json")));
        }
        fs::remove_dir_all(&root).unwrap();
    }
}
