// Plain text onto the pasteboard from Rust. WKWebView lets a page write the clipboard only inside a click, and a
// native menu item is not one, so Copy Diagnostics asks here first.
use crate::files::Result;

const MAX_BYTES: usize = 64 * 1024;

/// At most `max` bytes, cut at a character boundary.
fn capped(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

#[cfg(target_os = "macos")]
fn write(text: &str) -> Result<()> {
    use std::{
        io::Write,
        process::{Command, Stdio},
    };
    // pbcopy reads its input in the locale's encoding; without UTF-8 it mangles `…` and `→`.
    let mut child = Command::new("/usr/bin/pbcopy")
        .env("LC_CTYPE", "UTF-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let written = child
        .stdin
        .take()
        .ok_or("pbcopy has no input")?
        .write_all(text.as_bytes());
    let status = child.wait().map_err(|e| e.to_string())?;
    written.map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("pbcopy failed".into())
    }
}

#[cfg(not(target_os = "macos"))]
fn write(_: &str) -> Result<()> {
    Err("Copying from Rust is only available on macOS".into())
}

#[tauri::command]
pub async fn copy_text(text: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || write(capped(&text, MAX_BYTES)))
        .await
        .map_err(|e| e.to_string())?
}

// Match src/fidelity.ts, which counts JavaScript string length (UTF-16 code units).
#[cfg(any(test, all(target_os = "macos", not(feature = "desktop-test"))))]
mod plain {
    use super::Result;
    pub const READ_LIMIT: usize = 512 * 1024;
    pub const TOO_LONG: &str = "The clipboard holds more text than Sidelit can read.";

    pub fn decode(bytes: Vec<u8>) -> Result<String> {
        let text = String::from_utf8(bytes).map_err(|_| "The clipboard text is not UTF-8.")?;
        if text.encode_utf16().count() > READ_LIMIT {
            return Err(TOO_LONG.into());
        }
        Ok(text)
    }
}

#[cfg(all(target_os = "macos", not(feature = "desktop-test")))]
#[tauri::command]
pub fn read_clipboard() -> Result<String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    // The AppKit constant names plain UTF-8 data. Never fall back to rich text or file URLs.
    let board = NSPasteboard::generalPasteboard();
    let Some(data) = board.dataForType(unsafe { NSPasteboardTypeString }) else {
        return Ok(String::new());
    };
    // At most three UTF-8 bytes per UTF-16 unit. Bound the copy before decoding.
    if data.length() > 3 * plain::READ_LIMIT {
        return Err(plain::TOO_LONG.into());
    }
    plain::decode(data.to_vec())
}

#[cfg(any(not(target_os = "macos"), feature = "desktop-test"))]
#[tauri::command]
pub fn read_clipboard() -> Result<String> {
    Err("Reading the clipboard is only available in the macOS app.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_text_is_never_cut_or_repaired() {
        let full = "😀".repeat(plain::READ_LIMIT / 2);
        assert_eq!(plain::decode(full.clone().into_bytes()).unwrap(), full);
        assert_eq!(
            plain::decode((full + "x").into_bytes()).unwrap_err(),
            plain::TOO_LONG
        );
        assert_eq!(
            plain::decode(vec![0xff]).unwrap_err(),
            "The clipboard text is not UTF-8."
        );
        assert_eq!(plain::decode(vec![]).unwrap(), "");
    }

    #[test]
    fn text_is_capped_at_a_character_boundary() {
        assert_eq!(capped("short", MAX_BYTES), "short");
        let long = "…".repeat(MAX_BYTES);
        let cut = capped(&long, MAX_BYTES);
        assert!(cut.len() <= MAX_BYTES && cut.len() > MAX_BYTES - 3);
        assert!(cut.chars().all(|c| c == '…'));
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn other_systems_say_so() {
        assert!(write("x").is_err());
        assert!(read_clipboard().is_err());
    }
}
