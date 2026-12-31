#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod storage;
mod system_info;

use tauri::{webview::NewWindowResponse, Url, WebviewWindowBuilder};

fn is_web_link(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str() != Some("tauri.localhost")
}

#[cfg(windows)]
fn open_web_link(url: &Url) {
    use windows::{core::HSTRING, Foundation::Uri, System::Launcher};

    // 由 Windows 选择默认浏览器，不将网址拼接为命令行。
    let request =
        Uri::CreateUri(&HSTRING::from(url.as_str())).and_then(|uri| Launcher::LaunchUriAsync(&uri));
    tauri::async_runtime::spawn(async move {
        if let Ok(operation) = request {
            if matches!(operation.await, Ok(true)) {
                return;
            }
        }
        eprintln!("无法打开默认浏览器");
    });
}

fn main() {
    tauri::Builder::default()
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                storage::window_destroyed(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            system_info::get_system_info,
            storage::get_storage_status,
            storage::preview_default_storage,
            storage::preview_previous_storage,
            storage::pick_storage_parent,
            storage::apply_storage_location,
            storage::verify_storage_location,
            storage::open_storage_location,
            storage::cancel_storage_preview
        ])
        .setup(|app| {
            let config = &app.config().app.windows[0];
            WebviewWindowBuilder::from_config(app, config)?
                .on_new_window(|url, _| {
                    if is_web_link(&url) {
                        #[cfg(windows)]
                        open_web_link(&url);
                        #[cfg(not(windows))]
                        return NewWindowResponse::Allow;
                    }
                    NewWindowResponse::Deny
                })
                .build()?;
            #[cfg(windows)]
            storage::launch_check(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("PROJECT ORBIT 启动失败");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_links_leave_the_app() {
        for link in ["https://example.org/a?q=1#top", "http://127.0.0.1:8080"] {
            assert!(is_web_link(&Url::parse(link).unwrap()));
        }
        for link in [
            "file:///C:/demo",
            "javascript:void(0)",
            "data:text/plain,demo",
            "custom:open",
            "https://user@example.org",
            "https://tauri.localhost/",
        ] {
            assert!(!is_web_link(&Url::parse(link).unwrap()));
        }
    }
}
