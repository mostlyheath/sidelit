//! The app's side of requests to Claude Code through its hooks (SID-40; the hook's side is `claude_link.rs`), for a
//! document on this Mac only: a request about a document on another machine never goes to a session here
//! (`remote/claude.rs` sends that one through the Sidelit host there).
//!
//! `claude_sessions.rs`, which the Sidelit host compiles too, lists the sessions, sends, follows, and asks for the
//! answer. Here are the commands: the window passes only the id Rust listed, the request, and the prompt it built from
//! it (`src/prompt.ts`), and Rust checks the prompt says exactly that request, with Explain's and Review's no-edit
//! words. Nothing here is logged.
use crate::agents::{self, AgentTarget, Answer, DeliveryAck, FeedbackMessage};
use crate::claude_link::{self as link, NOTHING_SENT};
pub use crate::claude_sessions::*;
#[cfg(test)]
use serde_json::json;
use serde_json::Value;
use std::path::{Path, PathBuf};

impl Claude {
    /// Sends one request to the session the window chose from the last listing, checked again now: the same
    /// session in the same folder, holding the document, in a format this app reads, not in a turn, and waiting.
    /// `prompt` must already be checked against the request (`panes::checked`).
    pub fn send(
        &self,
        dir: &Path,
        holds: &Path,
        target: &str,
        message: &FeedbackMessage,
        prompt: &str,
    ) -> Result<DeliveryAck, String> {
        let intent = message.intent.clone().unwrap_or_else(|| "edit".into());
        self.deliver(
            dir,
            &[holds.to_path_buf()],
            target,
            &message.id,
            &intent,
            prompt,
        )
        .map_err(|r| r.why)
    }

    /// Sends a batch of notes, as one request with the intent `batch`, to the session the window chose from the last
    /// listing for notes: checked as `send` checks a request, with its folder holding every one of `holds` and its
    /// waiter one that takes notes. `prompt` must already be checked against the batch (`panes::checked_batch`).
    pub fn send_notes(
        &self,
        dir: &Path,
        holds: &[PathBuf],
        target: &str,
        batch: &agents::FeedbackBatch,
        prompt: &str,
    ) -> Result<DeliveryAck, Refusal> {
        self.deliver(dir, holds, target, &batch.id, "batch", prompt)
    }
}

/// The path a session's folder must hold: the open document on this Mac, or for a live page its project folder.
fn holds(
    service: &crate::service::Service,
    path: Option<&str>,
    project_root: Option<&str>,
) -> Result<PathBuf, String> {
    let remote = |p: Option<&str>| p.is_some_and(|p| p.starts_with(crate::remote::PREFIX));
    if remote(path) || remote(project_root) {
        return Err(ON_ANOTHER_MACHINE.into());
    }
    match path {
        Some(path) => service.document(Path::new(path)),
        None => service.allowed(Path::new(
            project_root.ok_or("A request about a page needs its project folder open.")?,
        )),
    }
}

/// A refusal made before anything could reach the session, ending as every such refusal does.
fn unsent(why: String) -> String {
    if why.contains(NOTHING_SENT) {
        why
    } else {
        format!("{}, {NOTHING_SENT}.", why.trim_end_matches('.'))
    }
}

/// The Claude Code sessions on this Mac whose folder holds the document.
#[tauri::command]
pub async fn claude_targets(
    claude: tauri::State<'_, Claude>,
    service: tauri::State<'_, crate::service::Service>,
    path: Option<String>,
    project_root: Option<String>,
) -> Result<Vec<AgentTarget>, String> {
    let holds = holds(&service, path.as_deref(), project_root.as_deref())?;
    let claude = claude.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        claude.list(
            link::folder().as_deref(),
            crate::integrations::requests_on,
            &holds,
        )
    })
    .await
    .map_err(|e| e.to_string())
}

/// Sends a request to the session the person chose. What was in the project is captured first, once per request id,
/// so the window can list what changed when the turn ends.
#[tauri::command]
pub async fn claude_send(
    claude: tauri::State<'_, Claude>,
    service: tauri::State<'_, crate::service::Service>,
    requests: tauri::State<'_, crate::requests::Requests>,
    target_id: String,
    message: FeedbackMessage,
    prompt: String,
) -> Result<DeliveryAck, String> {
    let path = message.document.get("path").and_then(Value::as_str);
    let holds = holds(&service, path, message.project_root.as_deref()).map_err(unsent)?;
    let scope = crate::panes::Scope {
        machine: None,
        holds: holds.clone(),
        message: message.clone(),
    };
    crate::panes::checked(&scope, &prompt)
        .map_err(|e| unsent(e.replace(&format!(", {}", crate::panes::NOTHING_TYPED), "")))?;
    crate::requests::begin(
        &service,
        &requests,
        &message.id,
        message.project_root.as_deref(),
    )
    .await;
    let claude = claude.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = link::folder().ok_or(FOLDER_MISSING_WHY)?;
        claude.send(&dir, &holds, &target_id, &message, &prompt)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The paths a session's folder must hold for a batch of notes: each note's document, as Sidelit was given it (open or
/// in a folder it opened), or for a note about a live page its project folder. Never one on another machine.
fn notes_hold(
    service: &crate::service::Service,
    paths: &[&str],
    page_root: Option<&str>,
) -> Result<Vec<PathBuf>, String> {
    let remote = |p: &str| p.starts_with(crate::remote::PREFIX);
    if paths.iter().any(|p| remote(p)) || page_root.is_some_and(remote) {
        return Err(ON_ANOTHER_MACHINE.into());
    }
    if paths.len() > 20 || (paths.is_empty() && page_root.is_none()) {
        return Err(NOTES_NOT_OPEN.into());
    }
    let mut holds = Vec::new();
    for path in paths.iter().copied().chain(page_root) {
        let held = service
            .allowed(Path::new(path))
            .map_err(|_| NOTES_NOT_OPEN)?;
        if !holds.contains(&held) {
            holds.push(held);
        }
    }
    Ok(holds)
}

/// What a batch's notes are about, as `notes_hold` takes them: each note's document path, and the project folder when
/// a note is about a live page.
fn batch_places(batch: &agents::FeedbackBatch) -> (Vec<&str>, Option<&str>) {
    let paths = batch
        .notes
        .iter()
        .filter_map(|note| note.document.get("path").and_then(Value::as_str))
        .collect::<Vec<_>>();
    let page = batch
        .notes
        .iter()
        .any(|note| note.document.get("path").and_then(Value::as_str).is_none());
    (
        paths,
        page.then_some(batch.project_root.as_deref()).flatten(),
    )
}

/// The Claude Code sessions on this Mac whose folder holds the documents a batch of notes is about: each with why when
/// its folder does not hold all of them, or its waiter takes no notes. The window passes the notes' document paths, and
/// for notes about a live page their project folder.
#[tauri::command]
pub async fn claude_note_targets(
    claude: tauri::State<'_, Claude>,
    service: tauri::State<'_, crate::service::Service>,
    paths: Vec<String>,
    project_root: Option<String>,
) -> Result<Vec<AgentTarget>, String> {
    let paths: Vec<&str> = paths.iter().map(String::as_str).collect();
    let holds = notes_hold(&service, &paths, project_root.as_deref());
    let claude = claude.inner().clone();
    tauri::async_runtime::spawn_blocking(move || match holds {
        Ok(holds) => claude.list_for_notes(
            link::folder().as_deref(),
            crate::integrations::requests_on,
            &holds,
        ),
        // Said only to someone who turned requests on, and only when a session of theirs could be compared at all.
        Err(why) if why == ON_ANOTHER_MACHINE => Vec::new(),
        Err(_) => claude.notes_unnamed(crate::integrations::requests_on),
    })
    .await
    .map_err(|e| e.to_string())
}

/// Sends the batch of notes the person chose to the session they chose, as one request. The window saved the attempt
/// just before asking (`first`): when nothing can have reached the session, that attempt is taken back so the notes can
/// be sent again; one an earlier try saved stays, since that try may have reached Claude Code.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn claude_send_notes(
    app: tauri::AppHandle,
    claude: tauri::State<'_, Claude>,
    service: tauri::State<'_, crate::service::Service>,
    requests: tauri::State<'_, crate::requests::Requests>,
    review: tauri::State<'_, crate::review::Review>,
    target_id: String,
    message: agents::FeedbackBatch,
    prompt: String,
) -> Result<DeliveryAck, Refusal> {
    use crate::review::Stage;
    // One send per saved record, decided here and not by the window: the record must be this run's, on disk, and
    // claimed by no send before. A send that cannot claim it sends nothing and takes nothing back.
    if !crate::review::claim(&app, &review, &message.id) {
        return Err(Refusal::maybe(NOT_CLAIMED));
    }
    let sent = async {
        let (paths, page) = batch_places(&message);
        let holds = notes_hold(&service, &paths, page).map_err(unsent)?;
        crate::panes::checked_batch(&message, &prompt)
            .map_err(|e| unsent(e.replace(&format!(", {}", crate::panes::NOTHING_TYPED), "")))?;
        crate::requests::begin(
            &service,
            &requests,
            &message.id,
            message.project_root.as_deref(),
        )
        .await;
        let claude = claude.inner().clone();
        let batch = message.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let dir = link::folder().ok_or(FOLDER_MISSING_WHY)?;
            claude.send_notes(&dir, &holds, &target_id, &batch, &prompt)
        })
        .await
        // The send's thread did not finish: it may have written to the socket.
        .map_err(|e| Refusal::maybe(e.to_string()))?
    }
    .await;
    match sent {
        // Nothing was handed over, by the send that claimed the record: the record goes, and only then is the
        // refusal one the window may take as leaving the notes unsent.
        Err(refusal) if refusal.nothing_sent => {
            match crate::review::release(&app, &review, &message.id, Stage::Sending) {
                Ok(true) => Err(refusal),
                _ => Err(Refusal::maybe(format!("{} {STILL_RECORDED}", refusal.why))),
            }
        }
        other => {
            crate::review::finish(&review, &message.id);
            other
        }
    }
}

/// Said when the window asks to take back a batch's delivery record and Rust cannot show the batch was never sent.
pub const NOT_PROVEN_UNSENT: &str =
    "Sidelit cannot show that these notes were never sent, so their delivery record stays.";

/// Takes back the delivery record of a batch the window saved for a send it then never asked for: saving stopped half
/// way, or a document changed before the send. Rust decides, not the window: the record must be this run's and
/// claimed by no send (`review::claim`), which a send does before anything else.
#[tauri::command]
pub async fn claude_notes_unsent(
    app: tauri::AppHandle,
    review: tauri::State<'_, crate::review::Review>,
    id: String,
) -> Result<(), String> {
    match crate::review::release(&app, &review, &id, crate::review::Stage::Saved) {
        Ok(true) => Ok(()),
        _ => Err(NOT_PROVEN_UNSENT.into()),
    }
}

/// `claude_status` for a batch of notes, with whether Rust keeps no record of the batch (`forgotten`). A batch proven
/// not to have been taken (`took_nothing`) has its saved record removed, and only then is it said: the send that
/// claimed the record must have been over before the question was asked, and the record must still be that one.
#[tauri::command]
pub async fn claude_notes_status(
    app: tauri::AppHandle,
    claude: tauri::State<'_, Claude>,
    review: tauri::State<'_, crate::review::Review>,
    target_id: String,
    id: String,
) -> Result<Receipt, Refusal> {
    let claude = claude.inner().clone();
    let over = crate::review::finished(&review, &id);
    let (asking, asked) = (claude.clone(), id.clone());
    let receipt = tauri::async_runtime::spawn_blocking(move || {
        // A folder that cannot be found now says nothing of what was sent before.
        let dir = link::folder().ok_or_else(|| Refusal::maybe(CANNOT_READ))?;
        asking.receipt(&dir, &target_id, &asked)
    })
    .await
    .map_err(|e| Refusal::maybe(e.to_string()))?;
    match receipt {
        Err(refusal) if refusal.nothing_sent => {
            let gone = over
                && matches!(
                    crate::review::release(&app, &review, &id, crate::review::Stage::Finished),
                    Ok(true)
                );
            if gone {
                claude.forget(&id);
                Err(refusal)
            } else {
                Err(Refusal::maybe(CANNOT_TELL))
            }
        }
        other => other,
    }
}

#[tauri::command]
pub async fn claude_status(
    claude: tauri::State<'_, Claude>,
    target_id: String,
    id: String,
) -> Result<Receipt, String> {
    let claude = claude.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        claude.status(&link::folder().ok_or(FOLDER_MISSING_WHY)?, &target_id, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Claude Code's answer to an Explain or Review sent from here. The window passes only the session id Rust listed
/// and the request's id.
#[tauri::command]
pub async fn claude_answer(
    claude: tauri::State<'_, Claude>,
    target_id: String,
    id: String,
) -> Result<Answer, String> {
    if !agents::safe_id(&target_id) || !agents::safe_id(&id) {
        return Err("Invalid message ID".into());
    }
    let claude = claude.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        claude.answer(&link::folder().ok_or(FOLDER_MISSING_WHY)?, &target_id, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;
