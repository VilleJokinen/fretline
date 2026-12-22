//! Clean-up for the guitar note model that earlier versions offered as an optional download
//! (`<data dir>/models/guitar-fl-b7bec65.onnx`, ~99 MB). It was removed because its training data
//! only allows non-commercial use (docs/25). Basic Pitch is the only transcription model now.

use std::fs;
use std::path::Path;

const FILES: [&str; 2] = ["guitar-fl-b7bec65.onnx", "guitar-fl-b7bec65.onnx.part"];

/// Delete the old model and any partial download, then the `models` folder if that leaves it
/// empty. Best effort: a file that can't be removed is left for the next start.
pub fn remove_leftovers(root: &Path) {
    let dir = root.join("models");
    for f in FILES {
        let p = dir.join(f);
        if let Err(e) = fs::remove_file(&p) {
            if e.kind() != std::io::ErrorKind::NotFound {
                eprintln!("can't remove {}: {e}", p.display());
            }
        }
    }
    // Fails while anything else is in it, which is what we want.
    let _ = fs::remove_dir(&dir);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> std::path::PathBuf {
        let d =
            std::env::temp_dir().join(format!("fretline-old-model-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("models")).unwrap();
        d
    }

    #[test]
    fn removes_the_model_and_the_empty_folder() {
        let root = temp_root("empty");
        for f in FILES {
            fs::write(root.join("models").join(f), b"x").unwrap();
        }
        remove_leftovers(&root);
        assert!(!root.join("models").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn keeps_other_files() {
        let root = temp_root("other");
        fs::write(root.join("models").join(FILES[0]), b"x").unwrap();
        fs::write(root.join("models").join("mine.bin"), b"y").unwrap();
        remove_leftovers(&root);
        assert!(!root.join("models").join(FILES[0]).exists());
        assert!(root.join("models").join("mine.bin").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn nothing_to_remove_is_fine() {
        let root = temp_root("none");
        fs::remove_dir(root.join("models")).unwrap();
        remove_leftovers(&root);
        assert!(root.exists());
        let _ = fs::remove_dir_all(&root);
    }
}
