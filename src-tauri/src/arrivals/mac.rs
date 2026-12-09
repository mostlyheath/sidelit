//! Posting on macOS, through the UserNotifications framework.

use super::{Notice, Posted};
use block2::RcBlock;
use objc2::runtime::Bool;
use objc2_foundation::{NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest,
    UNUserNotificationCenter,
};
use std::sync::Arc;

/// Asks macOS first: the first time, it shows its own question; after that it answers at once with what the
/// person chose, so a refusal is never asked again and nothing is posted. `answered` hears whether it was posted.
pub fn post(
    notice: &Notice,
    still: impl Fn() -> bool + 'static,
    answered: impl Fn(Posted) + 'static,
) {
    if !bundled() {
        answered(Posted::No);
        return;
    }
    // Shared by two blocks that macOS may call and release on different threads, so the count is atomic.
    #[allow(clippy::arc_with_non_send_sync)]
    let answered = Arc::new(answered);
    let kind = notice.kind;
    let body = notice.body.clone();
    let then = RcBlock::new(move |granted: Bool, _: *mut NSError| {
        if !granted.as_bool() {
            answered(Posted::Refused);
            return;
        }
        if !still() {
            answered(Posted::No);
            return;
        }
        let content = UNMutableNotificationContent::new();
        content.setBody(&NSString::from_str(&body));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(kind),
            &content,
            None,
        );
        // Posted only once macOS says it took it.
        let answered = answered.clone();
        let added = RcBlock::new(move |error: *mut NSError| {
            answered(if error.is_null() {
                Posted::Yes
            } else {
                Posted::No
            });
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .addNotificationRequest_withCompletionHandler(&request, Some(&added));
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &then);
}

/// The notification center raises for a process outside an app bundle, such as `pnpm desktop`.
pub fn bundled() -> bool {
    let bundle = NSBundle::mainBundle();
    bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")
}
