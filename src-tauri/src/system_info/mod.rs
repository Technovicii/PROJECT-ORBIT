//! Only this IPC is exposed. The capability checks the invoking origin; this
//! second check verifies the actual top-level main webview, not JS arguments.
mod model;
#[cfg(windows)]
mod windows_probe;

use model::{assemble, SystemInfo};
use serde::Serialize;
use tauri::{Manager, Url, WebviewWindow};

#[derive(Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub(crate) enum CommandError {
    UntrustedWindow,
    ReadFailed,
}

pub(crate) fn trusted(label: &str, url: &Url, dev: bool) -> bool {
    if label != "main" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if dev {
        (url.scheme(), url.host_str(), url.port()) == ("http", Some("127.0.0.1"), Some(1420))
    } else {
        (url.scheme(), url.host_str(), url.port()) == ("https", Some("tauri.localhost"), None)
    }
}

#[tauri::command]
pub(crate) async fn get_system_info(window: WebviewWindow) -> Result<SystemInfo, CommandError> {
    let dev = tauri::is_dev();
    let url = window.url().map_err(|_| CommandError::UntrustedWindow)?;
    if !trusted(window.label(), &url, dev) {
        return Err(CommandError::UntrustedWindow);
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Resolve the *default* directory; never enumerate, create or migrate it.
        let path = app.path().app_local_data_dir().ok();
        #[cfg(windows)]
        let path = path.filter(|p| windows_probe::local_namespace(p));
        let version = app.package_info().version.to_string();
        #[cfg(windows)]
        let probes = windows_probe::read(path.as_deref());
        #[cfg(not(windows))]
        let probes = model::Readings::default();
        assemble(version, dev, path.as_deref(), probes)
    })
    .await
    .map_err(|_| CommandError::ReadFailed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_correct_local_origin_and_main_view() {
        for (origin, dev, ok) in [
            ("http://127.0.0.1:1420/settings", true, true),
            ("http://127.0.0.1:1420/", false, false),
            ("https://tauri.localhost/settings", false, true),
            ("https://tauri.localhost:1443/", false, false),
            ("https://tauri.localhost.evil.invalid", false, false),
            ("https://user@tauri.localhost/", false, false),
            ("http://tauri.localhost", false, false),
            ("http://127.0.0.1:1421/", true, false),
        ] {
            let url = Url::parse(origin).unwrap();
            assert_eq!(trusted("main", &url, dev), ok);
            assert!(!trusted("aux", &url, dev));
        }
    }
}

#[cfg(windows)]
pub(crate) use windows_probe::storage_capacity;
