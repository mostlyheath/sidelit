//! The window's own background. The title bar is transparent, so this is the color it shows: the frame
//! color of the theme in use. Its file, `frame-color`, is format 1: exactly `#rrggbb`. It has no room for a version,
//! so a later format would use a file of another name.

use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};
use tauri::{window::Color, AppHandle, Manager, WebviewWindow};

// The default theme's frame, for a first launch. `tests/frame-color.test.ts` holds it to `src/style.css`.
const DEFAULT: &str = "#11131b";

/// `#rrggbb` and nothing else.
fn parse(value: &str) -> Option<Color> {
    let hex = value.strip_prefix('#')?;
    if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let channel = |at: usize| u8::from_str_radix(&hex[at..at + 2], 16).ok();
    Some(Color(channel(0)?, channel(2)?, channel(4)?, 255))
}

fn store(app: &AppHandle) -> Option<PathBuf> {
    let directory = app.path().app_local_data_dir().ok()?;
    Some(directory.join("frame-color"))
}

/// The remembered color, if the file holds exactly one.
pub(crate) fn read(path: &Path) -> Option<String> {
    let mut text = String::new();
    fs::File::open(path)
        .ok()?
        .take(8)
        .read_to_string(&mut text)
        .ok()?;
    parse(&text).map(|_| text)
}

pub(crate) fn remember(path: &Path, color: &str) {
    if read(path).as_deref() == Some(color) {
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(path, color);
}

// The webview cannot read its preferences until after the window is visible.
// Keep both chrome colors here so System can switch while the app is closed.
pub(crate) const CACHE: &str = "frame-appearance.json";
const FORMAT: u64 = 1;
const LIMIT: u64 = 4096;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    System,
    Light,
    Dark,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
pub(crate) struct Frame {
    #[serde(default = "first")]
    version: u64,
    mode: Mode,
    light: String,
    dark: String,
}

fn first() -> u64 {
    1
}

impl Frame {
    pub(crate) fn new(mode: Mode, light: String, dark: String) -> Option<Self> {
        parse(&light)?;
        parse(&dark)?;
        Some(Self {
            version: FORMAT,
            mode,
            light,
            dark,
        })
    }

    fn color(&self, system_dark: Option<bool>) -> Option<Color> {
        let dark = match self.mode {
            Mode::System => system_dark?,
            Mode::Light => false,
            Mode::Dark => true,
        };
        parse(if dark { &self.dark } else { &self.light })
    }
}

pub(crate) enum Cache {
    Missing,
    Ready(Frame),
    Newer(u64),
    Unreadable,
}

pub(crate) fn cached(path: &Path) -> Cache {
    let Some(dir) = path.parent() else {
        return Cache::Unreadable;
    };
    if !dir.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
        return Cache::Unreadable;
    }
    match path.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Cache::Missing,
        Ok(meta) if meta.is_file() => {}
        _ => return Cache::Unreadable,
    }
    let Ok(bytes) = crate::files::read_bytes(path, LIMIT) else {
        return Cache::Unreadable;
    };
    let Ok(value) = serde_json::from_slice(&bytes) else {
        return Cache::Unreadable;
    };
    if let Some(version) = crate::files::newer_format(&value, "version", FORMAT) {
        return Cache::Newer(version);
    }
    match serde_json::from_value::<Frame>(value) {
        Ok(frame)
            if frame.version == FORMAT
                && parse(&frame.light).is_some()
                && parse(&frame.dark).is_some() =>
        {
            Cache::Ready(frame)
        }
        _ => Cache::Unreadable,
    }
}

pub(crate) fn cache(path: &Path, frame: &Frame) -> std::io::Result<()> {
    let Some(dir) = path.parent() else {
        return Ok(());
    };
    fs::create_dir_all(dir)?;
    match cached(path) {
        Cache::Missing => {}
        Cache::Ready(previous) if previous != *frame => {}
        _ => return Ok(()),
    }
    // NamedTempFile creates a private file (0600) and persist renames it in place.
    let temp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(temp.as_file(), frame)?;
    temp.persist(path)?;
    Ok(())
}

pub fn newer(app: &AppHandle) -> Option<u64> {
    let path = store(app)?.with_file_name(CACHE);
    match cached(&path) {
        Cache::Newer(version) => Some(version),
        // Only Copy Diagnostics probes past the launch limit to report a newer version.
        Cache::Unreadable if path.parent()?.symlink_metadata().ok()?.is_dir() => {
            crate::files::newer_file(&path, "version", FORMAT)
        }
        _ => None,
    }
}

#[tauri::command]
pub fn remember_frame(
    app: AppHandle,
    mode: Mode,
    light: String,
    dark: String,
) -> Result<(), String> {
    let frame = Frame::new(mode, light, dark).ok_or("Frame colors must be #rrggbb.")?;
    if let Some(path) = store(&app) {
        cache(&path.with_file_name(CACHE), &frame).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn system_dark() -> Option<bool> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSApplication};
    use objc2_foundation::NSArray;

    let app = NSApplication::sharedApplication(MainThreadMarker::new()?);
    // AppKit's immutable appearance names. Best match includes high-contrast variants.
    let (light, dark) = unsafe { (NSAppearanceNameAqua, NSAppearanceNameDarkAqua) };
    let names = NSArray::from_slice(&[light, dark]);
    let name = app
        .effectiveAppearance()
        .bestMatchFromAppearancesWithNames(&names)?;
    Some(&*name == dark)
}

#[cfg(not(target_os = "macos"))]
fn system_dark() -> Option<bool> {
    None
}

fn launch_color(path: &Path, system_dark: Option<bool>) -> Option<Color> {
    if let Cache::Ready(frame) = cached(&path.with_file_name(CACHE)) {
        if let Some(color) = frame.color(system_dark) {
            return Some(color);
        }
    }
    read(path).and_then(|color| parse(&color))
}

pub fn at_launch(app: &AppHandle) -> Option<Color> {
    store(app)
        .and_then(|path| launch_color(&path, system_dark()))
        .or_else(|| parse(DEFAULT))
}

#[tauri::command]
pub async fn set_frame_color(
    app: AppHandle,
    window: WebviewWindow,
    color: String,
) -> Result<(), String> {
    let parsed = parse(&color).ok_or("The frame color must be #rrggbb.")?;
    window
        .set_background_color(Some(parsed))
        .map_err(|error| error.to_string())?;
    if let Some(path) = store(&app) {
        remember(&path, &color.to_ascii_lowercase());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(mode: Mode) -> Frame {
        Frame::new(mode, "#eaedf6".into(), "#191c26".into()).unwrap()
    }

    #[test]
    fn launch_uses_the_current_mac_appearance_only_for_system() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CACHE);
        let legacy = dir.path().join("frame-color");
        remember(&legacy, "#abcdef");
        let launch = |dark| launch_color(&legacy, dark);
        let (day, night) = (parse("#eaedf6"), parse("#191c26"));
        assert_eq!(launch(Some(true)), parse("#abcdef"));
        cache(&path, &sample(Mode::System)).unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&fs::read(&path).unwrap()).unwrap(),
            serde_json::json!({"version": 1, "mode": "system", "light": "#eaedf6", "dark": "#191c26"})
        );
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(launch(Some(true)), night);
        assert_eq!(launch(Some(false)), day);
        assert_eq!(launch(None), parse("#abcdef"));
        cache(&path, &sample(Mode::Light)).unwrap();
        assert_eq!(launch(Some(true)), day);
        cache(&path, &sample(Mode::Dark)).unwrap();
        assert_eq!(launch(Some(false)), night);
        assert_eq!(fs::read_to_string(legacy).unwrap(), "#abcdef");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn the_cache_checks_both_colors_and_leaves_newer_or_unreadable_files_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CACHE);
        let legacy = dir.path().join("frame-color");
        remember(&legacy, "#abcdef");
        assert!(Frame::new(Mode::Light, "#abcdef".into(), "red".into()).is_none());
        fs::write(
            &path,
            r##"{"mode":"system","light":"#eaedf6","dark":"#191c26","extra":true}"##,
        )
        .unwrap();
        assert_eq!(launch_color(&legacy, Some(true)), parse("#191c26"));
        for contents in [
            r#"{"version":2,"other":true}"#.to_string(),
            r##"{"version":1,"mode":"dark","light":"red","dark":"#191c26"}"##.to_string(),
            serde_json::json!({"version":2, "extra":"x".repeat(5000)}).to_string(),
            "{".to_string(),
        ] {
            fs::write(&path, &contents).unwrap();
            assert_eq!(launch_color(&legacy, Some(true)), parse("#abcdef"));
            cache(&path, &sample(Mode::Light)).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), contents);
        }
    }

    #[test]
    fn neither_the_cache_nor_its_folder_can_be_a_link() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let target = other.path().join(CACHE);
        cache(&target, &sample(Mode::Light)).unwrap();
        let original = fs::read(&target).unwrap();
        let linked = dir.path().join(CACHE);
        let folder = dir.path().join("link");
        symlink(&target, &linked).unwrap();
        symlink(other.path(), &folder).unwrap();
        for path in [&linked, &folder.join(CACHE)] {
            assert!(matches!(cached(path), Cache::Unreadable));
            cache(path, &sample(Mode::Dark)).unwrap();
        }
        assert!(linked.is_symlink());
        assert_eq!(fs::read(target).unwrap(), original);
    }

    #[test]
    fn reads_six_hex_digits() {
        assert_eq!(parse("#11131b"), Some(Color(0x11, 0x13, 0x1b, 255)));
        assert_eq!(parse("#EAEDF6"), Some(Color(0xea, 0xed, 0xf6, 255)));
        assert!(parse(DEFAULT).is_some());
    }

    #[test]
    fn refuses_anything_else() {
        for value in [
            "",
            "#",
            "11131b",
            "#111",
            "#11131b80",
            "#11131g",
            "red",
            "#+1131b",
            " #11131b",
            "#１１１３１b",
        ] {
            assert_eq!(parse(value), None, "{value}");
        }
    }

    #[test]
    fn remembers_one_color_and_ignores_a_file_that_is_not_one() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested/frame-color");
        assert_eq!(read(&path), None);
        remember(&path, "#eaedf6");
        assert_eq!(read(&path).as_deref(), Some("#eaedf6"));
        remember(&path, "#30323e");
        assert_eq!(fs::read_to_string(&path).unwrap(), "#30323e");
        for other in [
            "#30323e\n",
            "#30323e and a great deal more",
            "",
            "\u{feff}#30323e",
        ] {
            fs::write(&path, other).unwrap();
            assert_eq!(read(&path), None, "{other:?}");
        }
        fs::write(&path, [0xff, 0xfe, 0x00]).unwrap();
        assert_eq!(read(&path), None);
    }

    // Written by 0.12's own `remember`, in the commit that added tests/fixtures/compat. Version 1 of this file is the
    // whole file being one color, and nothing marks it: a later format goes in a file of another name, so nothing
    // here can misread it, and a file this version cannot read only costs the first launch its title bar color.
    #[test]
    fn the_color_0_12_remembered_is_read() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/compat/0.12/frame-color");
        assert_eq!(read(&path).as_deref(), Some("#eaedf6"));
    }
}
