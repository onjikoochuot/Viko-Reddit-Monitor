// Reddit Monitor desktop app: its own window onto https://monitor.vikoredditexperts.com
// It runs without any browser. Closing the window hides it to the tray; Quit in the tray menu ends it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse,
    AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_opener::OpenerExt;

const APP_URL: &str = "https://monitor.vikoredditexperts.com/";

/// Pages that stay inside the app: the app itself, sign-in and storage on Supabase, blank print windows.
fn stays_inside(u: &Url) -> bool {
    match u.scheme() {
        "about" | "blob" | "data" | "tauri" => return true,
        "http" | "https" => {}
        _ => return false,
    }
    let h = u.host_str().unwrap_or("");
    h == "monitor.vikoredditexperts.com" || h == "tauri.localhost" || h.ends_with(".supabase.co")
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let h1 = app.handle().clone();
            let h2 = app.handle().clone();
            let hidden = std::env::args().any(|a| a == "--hidden");
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(APP_URL.parse().unwrap()))
                .title("Reddit Monitor")
                .inner_size(1400.0, 900.0)
                .min_inner_size(420.0, 500.0)
                .visible(!hidden)
                .on_navigation(move |url| {
                    if stays_inside(url) { return true; }
                    let _ = h1.opener().open_url(url.as_str(), None::<&str>);
                    false
                })
                .on_new_window(move |url, _features| {
                    if stays_inside(&url) { return NewWindowResponse::Allow; }
                    let _ = h2.opener().open_url(url.as_str(), None::<&str>);
                    NewWindowResponse::Deny
                })
                .build()?;

            // closing the window hides it to the tray instead of quitting
            let w2 = win.clone();
            win.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = w2.hide();
                }
            });

            let auto = app.autolaunch().is_enabled().unwrap_or(false);
            let open = MenuItem::with_id(app, "open", "Open Reddit Monitor", true, None::<&str>)?;
            let reload = MenuItem::with_id(app, "reload", "Reload", true, None::<&str>)?;
            let start = CheckMenuItem::with_id(app, "autostart", "Start with Windows", true, auto, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&open, &reload, &start, &sep, &quit])?;
            let start2 = start.clone();
            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Reddit Monitor")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, e| match e.id().as_ref() {
                    "open" => show(app),
                    "reload" => {
                        if let Some(w) = app.get_webview_window("main") { let _ = w.eval("location.reload()"); show(app); }
                    }
                    "autostart" => {
                        let al = app.autolaunch();
                        let on = al.is_enabled().unwrap_or(false);
                        let _ = if on { al.disable() } else { al.enable() };
                        let _ = start2.set_checked(al.is_enabled().unwrap_or(!on));
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                        show(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Reddit Monitor");
}
