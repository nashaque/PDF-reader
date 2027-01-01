//! The webview may only touch files the user chose: through a native dialog,
//! a drag and drop, or the command line. Grants persist so that the library
//! can reopen its documents after a restart.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub struct Access {
    store: PathBuf,
    paths: Mutex<HashSet<PathBuf>>,
}

pub fn is_pdf(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
}

impl Access {
    pub fn load(store: PathBuf) -> Self {
        let paths = fs::read(&store)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self { store, paths: Mutex::new(paths) }
    }

    /// Grants access to the PDFs among `paths` and returns those accepted.
    pub fn grant(&self, paths: impl IntoIterator<Item = PathBuf>) -> Vec<String> {
        let mut set = self.paths.lock().unwrap();
        let mut granted = Vec::new();
        for path in paths {
            if !is_pdf(&path) {
                continue;
            }
            if let Some(text) = path.to_str() {
                granted.push(text.to_owned());
                set.insert(path);
            }
        }
        if let Ok(json) = serde_json::to_vec(&*set) {
            let _ = crate::files::write_atomic(&self.store, &json);
        }
        granted
    }

    pub fn check(&self, path: &str) -> Result<PathBuf, String> {
        let path = PathBuf::from(path);
        // A link named *.pdf must not lead to some other kind of file.
        let leads_elsewhere = fs::canonicalize(&path).is_ok_and(|real| !is_pdf(&real));
        if self.paths.lock().unwrap().contains(&path) && !leads_elsewhere {
            Ok(path)
        } else {
            Err("Access to this file has not been granted. Open it again.".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_granted_pdfs_are_accessible() {
        let dir = std::env::temp_dir().join(format!("pdfr-access-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let store = dir.join("grants.json");
        let access = Access::load(store.clone());
        let granted = access.grant([dir.join("a.PDF"), dir.join("secret.txt")]);
        assert_eq!(granted.len(), 1);
        assert!(access.check(&granted[0]).is_ok());
        assert!(access.check(dir.join("secret.txt").to_str().unwrap()).is_err());
        // Grants survive a restart.
        assert!(Access::load(store).check(&granted[0]).is_ok());
        fs::remove_dir_all(dir).unwrap();
    }
}
