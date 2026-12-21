//! The desktop and the CLI must make the same choice before any webview exists.
use crate::{files, integrations, pi_link::private_owned};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::Path,
    sync::{LazyLock, Mutex},
};

const INVALID: &str = "Sidelit couldn’t read the Rex setting. It left the file unchanged.";
const NEWER: &str = "A newer Sidelit saved the Rex setting. This version left it unchanged.";
const WRITE: &str = "Sidelit couldn’t save the Rex setting.";
const LIMIT: u64 = 4096;

fn read(path: &Path) -> Result<Value, &'static str> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(json!({"version":1,"enabled":true}))
        }
        Ok(meta)
            if meta.is_file()
                && private_owned(path.parent().ok_or(INVALID)?, true)
                && private_owned(path, false) => {}
        _ => return Err(INVALID),
    }
    let bytes = files::read_bytes(path, LIMIT).map_err(|_| INVALID)?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    match value["version"].as_u64() {
        Some(1) if value["enabled"].is_boolean() => Ok(value),
        Some(v) if v > 1 => Err(NEWER),
        _ => Err(INVALID),
    }
}

fn file() -> Result<std::path::PathBuf, &'static str> {
    if cfg!(feature = "desktop-test") {
        return Err("Rex settings are unavailable in a desktop test build.");
    }
    let home = integrations::home().map_err(|_| INVALID)?;
    if !home.is_absolute() {
        return Err(INVALID);
    }
    Ok(integrations::rex_preference_file(&home))
}

// Changing transports mid-session could send a read to a different machine
// under the same label. Keep live links, grants and reviews on their original route.
pub fn active() -> bool {
    static ACTIVE: LazyLock<bool> = LazyLock::new(|| {
        file()
            .and_then(|path| read(&path))
            .is_ok_and(|v| v["enabled"] == true)
    });
    *ACTIVE
}

fn setting(path: &Path, change: Option<bool>) -> Result<bool, &'static str> {
    let mut value = read(path)?;
    if let Some(enabled) = change {
        if value["enabled"] != enabled {
            value["enabled"] = json!(enabled);
            let bytes = serde_json::to_vec(&value).map_err(|_| WRITE)?;
            if bytes.len() as u64 > LIMIT {
                return Err(WRITE);
            }
            let folder = path.parent().ok_or(WRITE)?;
            integrations::private_folder(folder).map_err(|_| WRITE)?;
            let mut temp = tempfile::NamedTempFile::new_in(folder).map_err(|_| WRITE)?;
            temp.write_all(&bytes)
                .and_then(|_| temp.as_file().sync_all())
                .map_err(|_| WRITE)?;
            temp.persist(path).map_err(|_| WRITE)?;
        }
    }
    Ok(value["enabled"] == true)
}

#[derive(serde::Serialize)]
pub struct Preference {
    active: bool,
    enabled: bool,
}

#[tauri::command]
pub async fn rex_preference(enabled: Option<bool>) -> Result<Preference, String> {
    static LOCK: Mutex<()> = Mutex::new(());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = LOCK.lock().unwrap();
        let active = active();
        let enabled = setting(&file()?, enabled)?;
        Ok(Preference { active, enabled })
    })
    .await
    .map_err(|_| WRITE.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn default_is_automatic_and_changes_preserve_unknown_fields() {
        let home = tempfile::tempdir().unwrap();
        let path = integrations::rex_preference_file(home.path());
        assert!(setting(&path, None).unwrap());
        assert!(!path.exists());
        assert!(!setting(&path, Some(false)).unwrap());
        assert!(private_owned(&path, false));
        assert!(!setting(&path, None).unwrap());
        fs::write(&path, br#"{"version":1,"enabled":false,"extra":42}"#).unwrap();
        assert!(setting(&path, Some(true)).unwrap());
        assert_eq!(read(&path).unwrap()["extra"], 42);
    }

    #[test]
    fn invalid_or_newer_settings_never_enable_rex_or_get_overwritten() {
        let home = tempfile::tempdir().unwrap();
        let path = integrations::rex_preference_file(home.path());
        setting(&path, Some(false)).unwrap();
        for (text, reason) in [
            (r#"{"version":2,"enabled":true}"#, NEWER),
            (r#"{"version":1,"enabled":null}"#, INVALID),
            ("{", INVALID),
        ] {
            fs::write(&path, text).unwrap();
            assert_eq!(setting(&path, None), Err(reason));
            assert_eq!(setting(&path, Some(true)), Err(reason));
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
        }
        fs::write(&path, br#"{"version":1,"enabled":true}"#).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(setting(&path, None), Err(INVALID));
        let other = home.path().join("other");
        fs::rename(&path, &other).unwrap();
        symlink(other, &path).unwrap();
        assert_eq!(setting(&path, Some(false)), Err(INVALID));
        assert!(path.is_symlink());
    }
}
