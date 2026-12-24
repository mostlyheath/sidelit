//! The webview supplies a bounded text projection, never a file or URL.
#[tauri::command]
pub async fn mac_reader(
    window: tauri::WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<i32, &'static str> {
    let tauri::ipc::InvokeBody::Raw(payload) = request.body() else {
        return Err("Invalid Mac Text View request.");
    };
    if payload.is_empty() || window.label() != "main" || payload.len() > 32 * 1024 * 1024 {
        return Err("Mac Text View is unavailable.");
    }
    #[cfg(target_os = "macos")]
    {
        let payload = payload.clone();
        let (send, mut recv) = tauri::async_runtime::channel(1);
        window
            .with_webview(move |view| {
                let _ = send.try_send(apply(view, &payload));
            })
            .map_err(|_| "Mac Text View is unavailable.")?;
        if let Some(result @ 0..) = recv.recv().await {
            return Ok(result);
        }
    }
    Err("Mac Text View is unavailable.")
}

#[cfg(target_os = "macos")]
pub fn apply(view: tauri::webview::PlatformWebview, payload: &[u8]) -> i32 {
    extern "C" {
        fn sidelit_reader(view: *mut std::ffi::c_void, bytes: *const u8, length: usize) -> i32;
    }
    // with_webview runs on the UI thread. No borrowed pointers escape the call.
    unsafe { sidelit_reader(view.inner(), payload.as_ptr(), payload.len()) }
}
