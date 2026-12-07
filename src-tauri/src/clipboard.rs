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

#[cfg(test)]
mod tests {
    use super::*;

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
    }
}
