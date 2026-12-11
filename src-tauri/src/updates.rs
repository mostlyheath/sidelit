use crate::files;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{async_runtime::Mutex, AppHandle, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

// The update found by the last check, and the version installed in this run, if any. Installing replaces the app
// bundle on disk; the running app goes on until it restarts, and the next launch is the new version.
#[derive(Default)]
pub struct Updates(Mutex<Option<Update>>, std::sync::Mutex<Option<String>>);

#[derive(Serialize)]
pub struct AvailableUpdate {
    version: String,
}

// The update channels (SID-108): Stable, the tested releases, and Nightly, a build of the latest work each day.
// The feed of each is fixed here; the window sends only the channel's word. A nightly is versioned like
// `1.0.1-nightly.20261212`, which sorts between 1.0.0 and 1.0.1, so updates never go backwards and Stable's next
// release brings a nightly up once it is newer.
const STABLE_FEED: &str =
    "https://github.com/mostlyheath/sidelit/releases/latest/download/latest.json";
const NIGHTLY_FEED: &str =
    "https://github.com/mostlyheath/sidelit/releases/download/nightly/latest.json";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    #[default]
    Stable,
    Nightly,
}

impl Channel {
    fn feed(self) -> &'static str {
        match self {
            Channel::Stable => STABLE_FEED,
            Channel::Nightly => NIGHTLY_FEED,
        }
    }
    /// Only the switch's two words. Anything else the window may send is refused, never guessed.
    fn parse(word: &str) -> Result<Channel, String> {
        match word {
            "stable" => Ok(Channel::Stable),
            "nightly" => Ok(Channel::Nightly),
            _ => Err("Choose Stable or Nightly updates.".into()),
        }
    }
}

/// The feed the channel's manifest is read from. Fixed in this code; only a `desktop-test` build may take it from
/// config, so the updater smoke test can point both channels at its own local feed (`scripts/updater-smoke.py`). A
/// release build takes an endpoint from nowhere but the code.
#[cfg(feature = "desktop-test")]
fn endpoint(updater: Option<&Value>, channel: Channel) -> Result<Url, String> {
    if let Some(feed) = updater
        .and_then(|config| config.get("endpoints"))
        .and_then(Value::as_array)
        .and_then(|feeds| feeds.first())
        .and_then(Value::as_str)
    {
        return feed
            .parse()
            .map_err(|e| format!("The configured update endpoint is not a URL: {e}"));
    }
    feed(channel)
}

/// The feed the channel's manifest is read from. Fixed in this code: a build a person runs takes an endpoint from
/// nowhere but the code, whatever config says (see the `desktop-test` build of this function).
#[cfg(not(feature = "desktop-test"))]
fn endpoint(_updater: Option<&Value>, channel: Channel) -> Result<Url, String> {
    feed(channel)
}

fn feed(channel: Channel) -> Result<Url, String> {
    channel
        .feed()
        .parse()
        .map_err(|e| format!("The channel's update endpoint is not a URL: {e}"))
}

// Only the isolated updater smoke test sets this; release config must never.
fn insecure_transport(updater: Option<&serde_json::Value>) -> bool {
    updater
        .and_then(|config| config.get("dangerousInsecureTransportProtocol"))
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
}

/// The person approved one version; a re-check that found another must not install it.
fn approved(pending: &str, version: &str) -> Result<(), String> {
    if pending != version {
        return Err("The update changed. Check for updates again.".into());
    }
    Ok(())
}

// The channel choice, saved in the app's own data folder as `updates/channel.json`: one private file, written by
// temporary file and rename (SID-108).

/// The choice file's format. A file with no `version` is read as 1. A file with a later one is from a newer
/// Sidelit: it is not read, not rewritten, and not deleted, and Stable is checked until the person removes it.
pub const FORMAT: u64 = 1;
/// The choice is one line; a file larger than this is not read as one.
const MAX_BYTES: u64 = 4 * 1024;
const LINKED: &str =
    "The update channel's folder is not a plain folder, so the choice was left as it is.";

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct Choice {
    #[serde(default = "first")]
    version: u64,
    #[serde(default)]
    channel: Channel,
    // Fields this version does not know are kept and written back.
    #[serde(flatten)]
    extra: Map<String, Value>,
}
fn first() -> u64 {
    1
}

/// The choice's folder is the app's own: a link in its place is never followed, so nothing is read from, written
/// to, or made private beyond the app's own data folder.
fn folder(path: &Path) -> Result<(), String> {
    match path.parent().map(fs::symlink_metadata) {
        Some(Ok(meta)) if !meta.is_dir() => Err(LINKED.into()),
        Some(Err(e)) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// The saved choice, or the version of a newer Sidelit's file, which is left as it is. Absent means Stable.
pub(crate) fn read(path: &Path) -> Result<std::result::Result<Choice, u64>, String> {
    folder(path)?;
    if !path.try_exists().map_err(|e| e.to_string())? {
        return Ok(Ok(Choice {
            version: FORMAT,
            channel: Channel::Stable,
            extra: Map::new(),
        }));
    }
    let unreadable = |e: String| {
        format!("Cannot read the update channel choice: {e}. The saved file was not changed.")
    };
    // A newer version's file may be past this version's bound, or written in a way it cannot parse.
    let newer = || files::newer_file(path, "version", FORMAT);
    let bytes = match files::read_bytes(path, MAX_BYTES) {
        Ok(bytes) => bytes,
        Err(_) => {
            return newer()
                .map(Err)
                .ok_or_else(|| unreadable("it could not be opened".into()))
        }
    };
    let value: Value = match serde_json::from_slice(&bytes) {
        Ok(value) => value,
        Err(e) => return newer().map(Err).ok_or_else(|| unreadable(e.to_string())),
    };
    if let Some(version) = files::newer_format(&value, "version", FORMAT) {
        return Ok(Err(version));
    }
    let choice: Choice = serde_json::from_value(value).map_err(|e| unreadable(e.to_string()))?;
    if choice.version != FORMAT {
        return Err(unreadable(
            "it is not in the form this version keeps".into(),
        ));
    }
    Ok(Ok(choice))
}

fn write(path: &Path, choice: &Choice) -> Result<(), String> {
    folder(path)?;
    let parent = path.parent().ok_or("Missing update channel directory")?;
    let bytes = serde_json::to_vec(choice).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("The update channel choice is too large to keep".into());
    }
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(parent, fs::Permissions::from_mode(0o700))
            .map_err(|e| e.to_string())?;
    }
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temp.write_all(&bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    fs::File::open(parent)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Keeps the person's choice as the given channel, with the fields this version does not know beside it. A file
/// this version cannot read, or a newer Sidelit's, is left as it is, and which is said.
pub(crate) fn keep(
    path: &Path,
    channel: Channel,
) -> Result<std::result::Result<Choice, u64>, String> {
    let old = match read(path)? {
        Ok(old) => old,
        Err(newer) => return Ok(Err(newer)),
    };
    let choice = Choice {
        version: FORMAT,
        channel,
        extra: old.extra,
    };
    write(path, &choice)?;
    Ok(Ok(choice))
}

/// What the window is told about the channel: which feed to check (Stable when no choice this version reads was
/// saved), the version of a newer Sidelit's file it left alone, and whether this running version is itself a
/// nightly build.
#[derive(Debug, Serialize)]
pub(crate) struct Chosen {
    channel: Channel,
    newer: Option<u64>,
    nightly: bool,
}

/// Whether this running version is a nightly build: on Stable, a check that finds nothing newer is not "up to
/// date", but a build of the latest work waiting for the next release.
fn nightly(app: &AppHandle) -> bool {
    app.package_info()
        .version
        .pre
        .as_str()
        .starts_with("nightly")
}

fn chosen(app: &AppHandle, read: std::result::Result<Choice, u64>) -> Chosen {
    match read {
        Ok(choice) => Chosen {
            channel: choice.channel,
            newer: None,
            nightly: nightly(app),
        },
        // A newer Sidelit's choice is not read: Stable is what this version checks.
        Err(newer) => Chosen {
            channel: Channel::Stable,
            newer: Some(newer),
            nightly: nightly(app),
        },
    }
}

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("updates/channel.json"))
}

#[tauri::command]
pub fn get_update_channel(app: AppHandle) -> Result<Chosen, String> {
    Ok(chosen(&app, read(&path(&app)?)?))
}

#[tauri::command]
pub fn set_update_channel(app: AppHandle, channel: String) -> Result<Chosen, String> {
    let channel = Channel::parse(&channel)?;
    Ok(chosen(&app, keep(&path(&app)?, channel)?))
}

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    state: State<'_, Updates>,
    channel: String,
) -> Result<Option<AvailableUpdate>, String> {
    let channel = Channel::parse(&channel)?;
    let mut pending = state
        .0
        .try_lock()
        .map_err(|_| "An update operation is already running.")?;
    let updater = app.config().plugins.0.get("updater");
    let allow_http = insecure_transport(updater);
    let feed = endpoint(updater, channel)?;
    let mut update = app
        .updater_builder()
        .configure_client(move |client| client.https_only(!allow_http))
        .endpoints(vec![feed])
        .map_err(|e| e.to_string())?
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    if let Some(update) = &mut update {
        update.timeout = Some(Duration::from_secs(120));
    }
    let available = update.as_ref().map(|update| AvailableUpdate {
        version: update.version.clone(),
    });
    *pending = update;
    Ok(available)
}

/// Downloads and installs the approved version, without restarting: the window checks its drafts again first, then
/// asks for `restart_after_update`. A version already installed in this run is not downloaded again.
#[tauri::command]
pub async fn install_update(state: State<'_, Updates>, version: String) -> Result<(), String> {
    let pending = state
        .0
        .try_lock()
        .map_err(|_| "An update operation is already running.")?;
    let update = pending.as_ref().ok_or("Check for updates first.")?;
    approved(&update.version, &version)?;
    if state.1.lock().unwrap().as_deref() == Some(version.as_str()) {
        return Ok(());
    }
    // The plugin verifies the archive and its signed version before replacing the app.
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    *state.1.lock().unwrap() = Some(version);
    Ok(())
}

/// Restarts into the update `install_update` installed in this run, and only then.
#[tauri::command]
pub fn restart_after_update(app: AppHandle, state: State<'_, Updates>) -> Result<(), String> {
    installed(state.1.lock().unwrap().as_deref())?;
    app.request_restart();
    Ok(())
}

fn installed(version: Option<&str>) -> Result<(), String> {
    version
        .map(|_| ())
        .ok_or_else(|| "No update has been installed.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn installs_only_the_approved_version() {
        assert!(approved("0.9.1", "0.9.1").is_ok());
        assert!(approved("0.9.2", "0.9.1").is_err());
        assert!(approved("0.9.1", "").is_err());
    }

    #[test]
    fn restarts_only_into_an_installed_update() {
        assert!(installed(None).is_err());
        assert!(installed(Some("0.9.1")).is_ok());
    }

    #[test]
    fn insecure_transport_is_off_unless_explicitly_true() {
        assert!(!insecure_transport(None));
        assert!(!insecure_transport(Some(&json!({}))));
        assert!(!insecure_transport(Some(
            &json!({ "dangerousInsecureTransportProtocol": "true" })
        )));
        assert!(insecure_transport(Some(
            &json!({ "dangerousInsecureTransportProtocol": true })
        )));
    }

    #[test]
    fn release_config_requires_signed_https_updates() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &config["plugins"]["updater"];
        assert!(!updater["pubkey"].as_str().unwrap_or_default().is_empty());
        assert_eq!(updater["requireSignedVersion"], true);
        let endpoints = updater["endpoints"].as_array().unwrap();
        assert!(!endpoints.is_empty());
        for endpoint in endpoints {
            assert!(endpoint.as_str().unwrap().starts_with("https://"));
        }
        for flag in [
            "dangerousInsecureTransportProtocol",
            "dangerousAcceptInvalidCerts",
            "dangerousAcceptInvalidHostnames",
            "allowDowngrades",
        ] {
            assert_ne!(
                updater[flag], true,
                "{flag} must stay off in release config"
            );
        }
        assert!(!insecure_transport(Some(updater)));
    }

    #[test]
    fn each_channel_reads_only_its_own_feed_and_no_other_word_is_a_channel() {
        // Stable is the endpoint in tauri.conf.json today, and each channel's feed is fixed in this code.
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let stable = config["plugins"]["updater"]["endpoints"][0]
            .as_str()
            .unwrap();
        assert_eq!(Channel::Stable.feed(), stable);
        assert_eq!(
            Channel::Nightly.feed(),
            "https://github.com/mostlyheath/sidelit/releases/download/nightly/latest.json"
        );
        assert_eq!(Channel::parse("stable"), Ok(Channel::Stable));
        assert_eq!(Channel::parse("nightly"), Ok(Channel::Nightly));
        for other in [
            "",
            "Stable",
            "NIGHTLY",
            "beta",
            "stable nightly",
            "http://feed",
        ] {
            assert!(Channel::parse(other).is_err(), "{other} is not a channel");
        }
        for channel in [Channel::Stable, Channel::Nightly] {
            assert_eq!(
                endpoint(None, channel).unwrap().as_str(),
                channel.feed(),
                "each channel's feed is HTTPS, fixed in the code"
            );
        }
    }

    #[test]
    #[cfg(not(feature = "desktop-test"))]
    fn an_endpoint_from_config_is_never_read() {
        // This build is the one a person runs: the feed comes from the code alone, whatever config says.
        let updater = json!({"endpoints": ["http://127.0.0.1:8/latest.json"]});
        assert_eq!(
            endpoint(Some(&updater), Channel::Nightly).unwrap().as_str(),
            Channel::Nightly.feed()
        );
    }

    #[test]
    #[cfg(feature = "desktop-test")]
    fn a_desktop_test_build_reads_the_feed_the_smoke_test_configures() {
        // Only the updater smoke test does this, and only in a `desktop-test` build (see `endpoint`).
        let updater = json!({"endpoints": ["http://127.0.0.1:8/latest.json"]});
        for channel in [Channel::Stable, Channel::Nightly] {
            assert_eq!(
                endpoint(Some(&updater), channel).unwrap().as_str(),
                "http://127.0.0.1:8/latest.json"
            );
        }
        assert_eq!(
            endpoint(None, Channel::Stable).unwrap().as_str(),
            Channel::Stable.feed()
        );
    }

    fn file() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("updates/channel.json");
        (dir, path)
    }
    fn nightly_choice() -> Choice {
        Choice {
            version: FORMAT,
            channel: Channel::Nightly,
            extra: Map::new(),
        }
    }

    #[test]
    fn the_choice_is_private_atomic_and_read_back() {
        let (_dir, path) = file();
        write(&path, &nightly_choice()).unwrap();
        let back = read(&path).unwrap().unwrap();
        assert_eq!(back, nightly_choice());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&path), 0o600);
            assert_eq!(mode(path.parent().unwrap()), 0o700);
        }
        // Nothing but the file is left behind by the temporary one.
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
        // The same choice is written when the person picks what is already saved.
        let again = keep(&path, Channel::Nightly).unwrap().unwrap();
        assert_eq!(again, nightly_choice());
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn no_choice_means_stable_and_nothing_is_written_for_it() {
        let (dir, path) = file();
        assert_eq!(read(&path).unwrap().unwrap().channel, Channel::Stable);
        assert!(!path.exists());
        assert!(!dir.path().join("updates").exists());
        // A file with no version is read as the first, and one without a channel as Stable.
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, br#"{"channel":"nightly"}"#).unwrap();
        assert_eq!(read(&path).unwrap().unwrap().channel, Channel::Nightly);
        fs::write(&path, br#"{"version":1}"#).unwrap();
        assert_eq!(read(&path).unwrap().unwrap().channel, Channel::Stable);
    }

    #[test]
    fn a_newer_sidelit_choice_is_left_alone_and_read_as_stable() {
        let (_dir, path) = file();
        write(&path, &nightly_choice()).unwrap();
        let newer = br#"{"version":2,"channel":"nightly","windows":[]}"#;
        fs::write(&path, newer).unwrap();
        assert_eq!(read(&path).unwrap().unwrap_err(), 2);
        assert!(matches!(keep(&path, Channel::Stable).unwrap(), Err(2)));
        assert_eq!(fs::read(&path).unwrap(), newer);
        // Past this version's own size bound, it is still known as newer.
        let big = format!(
            r#"{{"version":3,"pad":"{}"}}"#,
            "p".repeat(MAX_BYTES as usize + 1)
        );
        fs::write(&path, &big).unwrap();
        assert_eq!(read(&path).unwrap().unwrap_err(), 3);
        assert!(keep(&path, Channel::Stable).unwrap().unwrap_err() == 3);
        assert_eq!(fs::read(&path).unwrap(), big.as_bytes());
    }

    #[test]
    fn a_choice_this_version_cannot_read_is_left_as_it_is() {
        let (_dir, path) = file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        for bad in [
            &b"not json"[..],
            br#"{"version":1,"channel":"beta"}"#,
            br#"{"version":1,"channel":2}"#,
            br#"{"version":0,"channel":"nightly"}"#,
        ] {
            fs::write(&path, bad).unwrap();
            assert!(
                read(&path).is_err(),
                "{} is not a choice this version reads",
                String::from_utf8_lossy(bad)
            );
            assert!(keep(&path, Channel::Nightly).is_err());
            assert_eq!(fs::read(&path).unwrap(), bad);
        }
    }

    #[test]
    fn a_link_in_place_of_the_file_or_its_folder_is_not_followed() {
        let (dir, path) = file();
        let elsewhere = dir.path().join("elsewhere.json");
        fs::write(&elsewhere, br#"{"version":1,"channel":"nightly"}"#).unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&elsewhere, &path).unwrap();
            assert!(read(&path).is_err());
            assert!(keep(&path, Channel::Stable).is_err());
            assert_eq!(
                fs::read(&elsewhere).unwrap(),
                br#"{"version":1,"channel":"nightly"}"#
            );
            fs::remove_file(&path).unwrap();
            // A linked folder is never read from, written to, or made private.
            fs::remove_dir(path.parent().unwrap()).unwrap();
            let other = dir.path().join("elsewhere");
            fs::create_dir_all(&other).unwrap();
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&other, fs::Permissions::from_mode(0o755)).unwrap();
            std::os::unix::fs::symlink(&other, path.parent().unwrap()).unwrap();
            assert!(read(&path).is_err());
            assert!(keep(&path, Channel::Nightly).is_err());
            assert!(write(&path, &nightly_choice()).is_err());
            assert_eq!(fs::read_dir(&other).unwrap().count(), 0);
            assert_eq!(
                fs::metadata(&other).unwrap().permissions().mode() & 0o777,
                0o755
            );
        }
    }

    #[test]
    fn fields_this_version_does_not_know_are_kept_beside_the_choice() {
        let (_dir, path) = file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(
            &path,
            br#"{"version":1,"channel":"stable","later":{"a":1}}"#,
        )
        .unwrap();
        keep(&path, Channel::Nightly).unwrap().unwrap();
        let written: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(written["version"], FORMAT);
        assert_eq!(written["channel"], "nightly");
        assert_eq!(written["later"]["a"], 1);
    }
}
