//! What the webview is refused, whatever a PDF or a bug makes it ask for.

use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::Url;

/// Microphone, camera, screen, location, notifications and the rest: the app
/// uses none of them, so every request is refused without asking the user.
pub fn answer(_: PermissionKind) -> PermissionResponse {
    PermissionResponse::Deny
}

/// The window only ever shows the app itself.
pub fn may_navigate(url: &Url) -> bool {
    match (url.scheme(), url.host_str()) {
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")) => true,
        ("http", Some("localhost")) => cfg!(dev) && url.port() == Some(1420),
        ("about", _) => url.path() == "blank",
        _ => false,
    }
}

/// On Linux, recording is taken out of the page as well. Test automation is
/// granted devices without `answer` being asked; this holds even there.
#[cfg(target_os = "linux")]
pub fn without_recording(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use webkit2gtk::{SettingsExt, WebViewExt};
    window.with_webview(|webview| {
        if let Some(settings) = WebViewExt::settings(&webview.inner()) {
            settings.set_enable_media_stream(false);
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_every_device() {
        for kind in [
            PermissionKind::Microphone,
            PermissionKind::Camera,
            PermissionKind::DisplayCapture,
            PermissionKind::Geolocation,
            PermissionKind::Notifications,
            PermissionKind::Other,
        ] {
            assert!(matches!(answer(kind), PermissionResponse::Deny));
        }
    }

    #[test]
    fn stays_inside_the_app() {
        for ok in ["tauri://localhost/index.html", "http://tauri.localhost/"] {
            assert!(may_navigate(&ok.parse().unwrap()), "{ok}");
        }
        for bad in [
            "https://example.com/",
            "http://localhost:8080/",
            "file:///etc/passwd",
            "http://tauri.localhost.example.com/",
            "data:text/html,x",
        ] {
            assert!(!may_navigate(&bad.parse().unwrap()), "{bad}");
        }
    }
}
