//! The window's own background. The title bar is transparent, so this is the color it shows: the frame
//! color of the theme in use. Its file, `frame-color`, is format 1: exactly `#rrggbb`. It has no room for a version,
//! so a later format would use a file of another name.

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

/// The color the window is created with: the frame of the theme in use when Sidelit last ran, so the title
/// bar does not start in one color and change to another once the page has loaded.
pub fn at_launch(app: &AppHandle) -> Option<Color> {
    let remembered = store(app).and_then(|path| read(&path));
    parse(remembered.as_deref().unwrap_or(DEFAULT))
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
