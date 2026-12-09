//! Posting on macOS, through the UserNotifications framework.

use super::{Notice, Posted};
use block2::RcBlock;
use objc2::runtime::Bool;
use objc2_foundation::{NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest,
    UNUserNotificationCenter,
};

/// Asks macOS first: the first time, it shows its own question; after that it answers at once with what the
/// person chose, so a refusal is never asked again and nothing is posted. `answered` hears whether it was posted.
pub fn post(
    notice: &Notice,
    still: impl Fn() -> bool + 'static,
    answered: impl Fn(Posted) + 'static,
) {
    // The notification center raises for a process outside an app bundle, such as `pnpm desktop`.
    let bundle = NSBundle::mainBundle();
    if bundle.bundleIdentifier().is_none() || !bundle.bundlePath().to_string().ends_with(".app") {
        answered(Posted::No);
        return;
    }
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
        UNUserNotificationCenter::currentNotificationCenter()
            .addNotificationRequest_withCompletionHandler(&request, None);
        answered(Posted::Yes);
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &then);
}
