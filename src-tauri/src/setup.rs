// Set-up from inside the app: Sidelit → Install Command Line Tool… and Tools → Set Up Agents…. Rust chooses every
// path; the window names none. Nothing here runs a shell, uses sudo, or edits a shell profile, and nothing the
// person made is replaced.
use crate::integrations::{agent_setup, home, install_agents, remember, shown, AgentSetup};
use serde::Serialize;
use std::{
    env, fs,
    path::{Path, PathBuf},
};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

type Result<T> = std::result::Result<T, String>;

/// What is at `~/.local/bin/sidelit`, in the dialog's words.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandLine {
    /// The link, as the person reads it.
    link: String,
    /// `missing`; `installed`, a link to this app; `otherApp`, a link to another Sidelit app, which Install
    /// replaces; or `other`, anything else, which is kept.
    state: &'static str,
    /// Where the link there points, when it is one.
    existing: Option<String>,
    /// Why this app does not install its command at all.
    refused: Option<&'static str>,
}

fn link_path(home: &Path) -> PathBuf {
    home.join(".local/bin/sidelit")
}

fn refused(exe: &Path) -> Option<&'static str> {
    if cfg!(feature = "desktop-test") {
        return Some(
            "This is a test build of Sidelit, so it does not install its command over a real one.",
        );
    }
    // macOS runs an app opened from a download in a temporary place that goes away.
    if exe.to_string_lossy().contains("/AppTranslocation/") {
        return Some("macOS is running Sidelit from a temporary place. Move Sidelit to Applications, open it from there, and try again.");
    }
    None
}

/// A link into an app's `Contents/MacOS/sidelit` whose bundle says it is Sidelit, or is gone, as an old copy in
/// Downloads may be. Another program that happens to name its command `sidelit` is kept.
fn another_sidelit(target: &Path) -> bool {
    if !target
        .to_string_lossy()
        .ends_with(".app/Contents/MacOS/sidelit")
    {
        return false;
    }
    let Some(contents) = target.parent().and_then(Path::parent) else {
        return false;
    };
    if fs::symlink_metadata(target).is_err() && fs::symlink_metadata(contents).is_err() {
        return true;
    }
    crate::files::read_bytes(&contents.join("Info.plist"), 64 * 1024).is_ok_and(|plist| {
        plist
            .windows(b"app.sidelit.desktop".len())
            .any(|w| w == b"app.sidelit.desktop")
    })
}

fn command_line(home: &Path, exe: &Path) -> CommandLine {
    let link = link_path(home);
    let (state, existing) = match fs::symlink_metadata(&link) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => ("missing", None),
        Ok(m) if m.file_type().is_symlink() => {
            let target = fs::read_link(&link).unwrap_or_default();
            let state = if target == exe || fs::canonicalize(&link).is_ok_and(|t| t == exe) {
                "installed"
            } else if another_sidelit(&target) {
                "otherApp"
            } else {
                "other"
            };
            (state, Some(target.display().to_string()))
        }
        _ => ("other", None),
    };
    CommandLine {
        link: shown(home, &link),
        state,
        existing,
        refused: refused(exe),
    }
}

/// Links `~/.local/bin/sidelit` to this app. Replaces only a link to another Sidelit app, and only the one the person
/// was shown (`replacing`), by a temporary link renamed over it after checking again that it is still that link.
fn install_command_line_in(
    home: &Path,
    exe: &Path,
    replacing: Option<&str>,
) -> Result<CommandLine> {
    if let Some(reason) = refused(exe) {
        return Err(reason.into());
    }
    let now = command_line(home, exe);
    let link = link_path(home);
    let parent = link.parent().ok_or("Invalid folder")?;
    match now.state {
        "installed" => return Ok(now),
        "missing" => {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            // Fails if anything arrived there since: nothing is replaced.
            symlink(exe, &link).map_err(|e| format!("Could not link {}: {e}", now.link))?;
        }
        "otherApp" if replacing.is_some() && replacing == now.existing.as_deref() => {
            let previous = fs::read_link(&link).ok();
            let staging = tempfile::Builder::new()
                .prefix(".sidelit-link-")
                .tempdir_in(parent)
                .map_err(|e| e.to_string())?;
            let temporary = staging.path().join("link");
            symlink(exe, &temporary).map_err(|e| e.to_string())?;
            if fs::read_link(&link).ok() != previous
                || !fs::symlink_metadata(&link).is_ok_and(|m| m.file_type().is_symlink())
            {
                return Err(format!("{} changed. Look at it again.", now.link));
            }
            fs::rename(&temporary, &link).map_err(|e| e.to_string())?;
        }
        "otherApp" => return Err(format!("{} changed. Look at it again.", now.link)),
        _ => {
            return Err(format!(
                "{} is not a link to Sidelit, so it was kept. Move it aside yourself first.",
                now.link
            ))
        }
    }
    Ok(command_line(home, exe))
}

#[cfg(unix)]
fn symlink(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}
#[cfg(not(unix))]
fn symlink(_: &Path, _: &Path) -> std::io::Result<()> {
    Err(std::io::Error::other(
        "Sidelit links its command on macOS and Linux only",
    ))
}

fn exe() -> Result<PathBuf> {
    env::current_exe()
        .and_then(fs::canonicalize)
        .map_err(|e| e.to_string())
}

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn command_line_status() -> Result<CommandLine> {
    blocking(|| Ok(command_line(&home()?, &exe()?))).await
}

#[tauri::command]
pub async fn install_command_line(replacing: Option<String>) -> Result<CommandLine> {
    blocking(move || install_command_line_in(&home()?, &exe()?, replacing.as_deref())).await
}

#[tauri::command]
pub async fn agent_setup_status() -> Result<AgentSetup> {
    blocking(|| Ok(agent_setup(&home()?))).await
}

#[tauri::command]
pub async fn install_agent_setup(folder: String) -> Result<AgentSetup> {
    blocking(move || install_agents(&home()?, &folder)).await
}

/// Asks for Pi's agent folder in a native dialog and remembers it. The chosen path stays here. None if declined.
#[tauri::command]
pub async fn choose_agent_folder(app: AppHandle) -> Result<Option<AgentSetup>> {
    let home = home()?;
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Choose Pi's agent folder")
        .set_directory(&home)
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    blocking(move || {
        let folder = fs::canonicalize(&path).map_err(|e| e.to_string())?;
        if !folder.is_dir() {
            return Err("Choose a folder.".into());
        }
        remember(&home, Some(&folder))?;
        Ok(Some(agent_setup(&home)))
    })
    .await
}

/// Turns Claude Code's plan hook on or off. The window says only which; Rust names the file and the command.
#[tauri::command]
pub async fn set_claude_hook(on: bool) -> Result<AgentSetup> {
    blocking(move || crate::integrations::set_hook(&home()?, &exe()?, on)).await
}

/// Turns requests from Sidelit into running Claude Code sessions on or off: a choice of its own, beside the plan hook.
#[tauri::command]
pub async fn set_claude_requests(on: bool) -> Result<AgentSetup> {
    blocking(move || crate::integrations::set_requests(&home()?, &exe()?, on)).await
}

#[tauri::command]
pub async fn use_default_agent_folder() -> Result<AgentSetup> {
    blocking(|| {
        let home = home()?;
        remember(&home, None)?;
        Ok(agent_setup(&home))
    })
    .await
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn app(root: &Path, name: &str) -> PathBuf {
        let exe = root.join(format!("{name}/Sidelit.app/Contents/MacOS/sidelit"));
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::write(&exe, "app").unwrap();
        fs::canonicalize(exe).unwrap()
    }

    #[test]
    fn links_the_command_where_nothing_is() {
        let home = tempfile::tempdir().unwrap();
        let exe = app(home.path(), "Applications");
        let link = home.path().join(".local/bin/sidelit");
        let before = command_line(home.path(), &exe);
        assert_eq!(
            (before.state, before.link.as_str()),
            ("missing", "~/.local/bin/sidelit")
        );
        let after = install_command_line_in(home.path(), &exe, None).unwrap();
        assert_eq!(after.state, "installed");
        assert_eq!(fs::read_link(&link).unwrap(), exe);
        // A second time there is nothing to do.
        assert_eq!(
            install_command_line_in(home.path(), &exe, None)
                .unwrap()
                .state,
            "installed"
        );
    }

    #[test]
    fn replaces_a_link_to_another_sidelit_only_the_one_shown() {
        let home = tempfile::tempdir().unwrap();
        let exe = app(home.path(), "Applications");
        let old = home
            .path()
            .join("Downloads/Sidelit.app/Contents/MacOS/sidelit");
        let link = home.path().join(".local/bin/sidelit");
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        symlink(&old, &link).unwrap();
        let now = command_line(home.path(), &exe);
        assert_eq!(now.state, "otherApp");
        assert_eq!(now.existing.as_deref(), Some(old.to_str().unwrap()));
        // Without naming what it replaces, or naming another, nothing changes.
        assert!(install_command_line_in(home.path(), &exe, None).is_err());
        assert!(install_command_line_in(
            home.path(),
            &exe,
            Some("/Applications/Other.app/Contents/MacOS/sidelit")
        )
        .is_err());
        assert_eq!(fs::read_link(&link).unwrap(), old);
        let done = install_command_line_in(home.path(), &exe, Some(old.to_str().unwrap())).unwrap();
        assert_eq!(done.state, "installed");
        assert_eq!(fs::read_link(&link).unwrap(), exe);
        // The temporary link's folder is gone.
        let names: Vec<_> = fs::read_dir(link.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, ["sidelit"]);
    }

    #[test]
    fn tells_another_sidelit_app_from_another_program_in_an_app() {
        let home = tempfile::tempdir().unwrap();
        let exe = app(home.path(), "Applications");
        let link = home.path().join(".local/bin/sidelit");
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        let tools = app(home.path(), "Tools");
        let plist = tools.parent().unwrap().parent().unwrap().join("Info.plist");
        fs::write(&plist, "<string>com.example.tools</string>").unwrap();
        symlink(&tools, &link).unwrap();
        assert_eq!(command_line(home.path(), &exe).state, "other");
        assert!(install_command_line_in(home.path(), &exe, tools.to_str()).is_err());
        assert_eq!(fs::read_link(&link).unwrap(), tools);
        fs::write(&plist, "<string>app.sidelit.desktop</string>").unwrap();
        assert_eq!(command_line(home.path(), &exe).state, "otherApp");
    }

    #[test]
    fn keeps_a_file_or_another_programs_link() {
        let home = tempfile::tempdir().unwrap();
        let exe = app(home.path(), "Applications");
        let link = home.path().join(".local/bin/sidelit");
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        fs::write(&link, "#!/bin/sh\n").unwrap();
        assert_eq!(command_line(home.path(), &exe).state, "other");
        assert!(install_command_line_in(home.path(), &exe, None).is_err());
        assert_eq!(fs::read_to_string(&link).unwrap(), "#!/bin/sh\n");
        fs::remove_file(&link).unwrap();
        let host = home
            .path()
            .join(".local/share/sidelit/host/0.12.0/sidelit-host");
        symlink(&host, &link).unwrap();
        let now = command_line(home.path(), &exe);
        assert_eq!(
            (now.state, now.existing.as_deref()),
            ("other", host.to_str())
        );
        assert!(install_command_line_in(home.path(), &exe, host.to_str()).is_err());
        assert_eq!(fs::read_link(&link).unwrap(), host);
        fs::remove_file(&link).unwrap();
        fs::create_dir(&link).unwrap();
        assert_eq!(command_line(home.path(), &exe).state, "other");
        assert!(install_command_line_in(home.path(), &exe, None).is_err());
        assert!(link.is_dir());
    }

    #[test]
    fn refuses_an_app_macos_runs_from_a_temporary_place() {
        let exe = Path::new(
            "/private/var/folders/x/AppTranslocation/ABC/d/Sidelit.app/Contents/MacOS/sidelit",
        );
        assert!(refused(exe).is_some());
        let home = tempfile::tempdir().unwrap();
        assert!(install_command_line_in(home.path(), exe, None).is_err());
        assert!(!home.path().join(".local").exists());
    }
}
