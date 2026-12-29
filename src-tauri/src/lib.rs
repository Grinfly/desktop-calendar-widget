mod desktop;
#[cfg(windows)]
mod mcp;
mod extensions;
mod holidays;
mod image_preview;
mod small_bean;
mod background;
mod storage;
mod startup;
mod reminders;
mod wallpaper;
#[cfg(windows)]
mod taskbar_clock;

use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    time::Duration,
};

use serde::Deserialize;
use tauri::{
    image::Image,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, PhysicalPosition, PhysicalSize, WindowEvent,
};

static CURRENT_PIN_MODE: Mutex<Option<String>> = Mutex::new(None);
static DATA_WRITES: Mutex<()> = Mutex::new(());

#[cfg(windows)]
static CLOCK_PENDING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn startup_issue(stage: &'static str) {
    use std::io::Write;
    let Ok(dir) = storage::app_data_dir() else { return };
    let path = dir.join("startup.log");
    let rotate = path.metadata().is_ok_and(|m| m.len() >= 32 * 1024);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true).write(true).append(!rotate).truncate(rotate).open(path)
    {
        let time = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
        let _ = writeln!(file, "{time} {} {stage}", env!("CARGO_PKG_VERSION"));
    }
}

#[derive(Debug, Deserialize)]
struct Size {
    width: u32,
    height: u32,
}

impl Default for Size {
    fn default() -> Self {
        Self {
            width: DEFAULT_WINDOW_WIDTH,
            height: DEFAULT_WINDOW_HEIGHT,
        }
    }
}

const MIN_WINDOW_WIDTH: u32 = 260;
const MIN_WINDOW_HEIGHT: u32 = 300;
const MAX_WINDOW_WIDTH: u32 = 640;
const MAX_WINDOW_HEIGHT: u32 = 720;
const DEFAULT_WINDOW_WIDTH: u32 = 300;
const DEFAULT_WINDOW_HEIGHT: u32 = 360;

/// Win32 reports minimized windows near (-32000, -32000).
fn is_plausible_position(x: i32, y: i32) -> bool {
    x > -10_000 && y > -10_000
}

fn is_plausible_size(width: u32, height: u32) -> bool {
    (MIN_WINDOW_WIDTH..=MAX_WINDOW_WIDTH).contains(&width)
        && (MIN_WINDOW_HEIGHT..=MAX_WINDOW_HEIGHT).contains(&height)
}

fn clamp_window_size(width: u32, height: u32) -> (u32, u32) {
    (
        width.clamp(MIN_WINDOW_WIDTH, MAX_WINDOW_WIDTH),
        height.clamp(MIN_WINDOW_HEIGHT, MAX_WINDOW_HEIGHT),
    )
}

fn rects_overlap(
    ax: i32,
    ay: i32,
    aw: u32,
    ah: u32,
    bx: i32,
    by: i32,
    bw: u32,
    bh: u32,
) -> bool {
    ax < bx.saturating_add_unsigned(bw)
        && ax.saturating_add_unsigned(aw) > bx
        && ay < by.saturating_add_unsigned(bh)
        && ay.saturating_add_unsigned(ah) > by
}

fn bounds_visible_on_monitors(
    monitors: &[(i32, i32, u32, u32)],
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> bool {
    if monitors.is_empty() {
        return is_plausible_position(x, y);
    }
    monitors
        .iter()
        .any(|(mx, my, mw, mh)| rects_overlap(x, y, width, height, *mx, *my, *mw, *mh))
}

#[derive(Debug, Deserialize)]
struct Settings {
    #[serde(rename = "pinMode")]
    pin_mode: String,
    #[serde(default, rename = "replaceSystemClock")]
    replace_system_clock: bool,
    position: Option<Position>,
    #[serde(default)]
    size: Size,
}

#[derive(Debug, Deserialize)]
struct Position {
    x: i32,
    y: i32,
}

#[derive(Debug, Deserialize)]
struct AppData {
    settings: Settings,
}

fn apply_pin_mode(window: &tauri::WebviewWindow, mode: &str) -> Result<(), String> {
    let previous = {
        let current = CURRENT_PIN_MODE.lock().map_err(|e| e.to_string())?;
        if current.as_deref() == Some(mode) {
            return Ok(());
        }
        current.clone()
    };

    #[cfg(windows)]
    {
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        let hwnd_raw = hwnd.0 as isize;
        let was_desktop = previous.as_deref() == Some("desktop");
        let will_desktop = mode == "desktop";

        // Only attach/detach when crossing the desktop boundary.
        // floating <-> normal should only flip always-on-top (no hide/show flash).
        if was_desktop && !will_desktop {
            desktop::detach_to_floating(hwnd_raw)?;
            apply_window_rounded_clip(window);
        } else if !was_desktop && will_desktop {
            window
                .set_always_on_top(false)
                .map_err(|e| e.to_string())?;
            desktop::attach_to_desktop(hwnd_raw)?;
            apply_window_rounded_clip(window);
        }

        if !will_desktop {
            window
                .set_always_on_top(mode == "floating")
                .map_err(|e| e.to_string())?;
        }
    }

    #[cfg(not(windows))]
    {
        let _ = previous;
        let floating = mode == "floating";
        window
            .set_always_on_top(floating)
            .map_err(|e| e.to_string())?;
    }

    if let Ok(mut current) = CURRENT_PIN_MODE.lock() {
        *current = Some(mode.to_string());
    }

    Ok(())
}

fn persist_pin_mode(mode: &str) -> Result<(), String> {
    let _guard = DATA_WRITES.lock().map_err(|e| e.to_string())?;
    let raw = storage::load_data()?;
    let mut value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    if let Some(settings) = value.get_mut("settings") {
        settings["pinMode"] = serde_json::json!(mode);
    }

    storage::save_data(serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?)
}

fn read_pin_mode() -> String {
    storage::load_data()
        .ok()
        .and_then(|raw| serde_json::from_str::<AppData>(&raw).ok())
        .map(|data| data.settings.pin_mode)
        .filter(|mode| mode == "floating" || mode == "normal" || mode == "desktop")
        .unwrap_or_else(|| "floating".into())
}

struct TrayPinChecks {
    desktop_menu: Menu<tauri::Wry>,
    clock_menu: Menu<tauri::Wry>,
    floating: CheckMenuItem<tauri::Wry>,
    desktop: CheckMenuItem<tauri::Wry>,
}

fn sync_tray_pin_checks(app: &tauri::AppHandle, mode: &str) {
    if let Some(items) = app.try_state::<TrayPinChecks>() {
        let _ = items.floating.set_checked(mode == "floating");
        let _ = items.desktop.set_checked(mode == "desktop");
    }
}

fn switch_pin_mode(app: &tauri::AppHandle, window: &tauri::WebviewWindow, mode: &str) {
    #[cfg(windows)]
    let deferred = taskbar_clock::enabled() && taskbar_clock::remember_desktop_mode(mode);
    #[cfg(not(windows))]
    let deferred = false;
    let result = if deferred { Ok(()) } else { apply_pin_mode(window, mode) };
    match result {
        Ok(()) => {
            let _ = persist_pin_mode(mode);
            sync_tray_pin_checks(app, mode);
            let _ = app.emit("pin-mode-changed", mode);
        }
        Err(error) => {
            // Keep checkmarks in sync with actual mode after a failed click auto-toggle.
            sync_tray_pin_checks(
                app,
                CURRENT_PIN_MODE
                    .lock()
                    .ok()
                    .and_then(|guard| guard.clone())
                    .unwrap_or_else(read_pin_mode)
                    .as_str(),
            );
            eprintln!("切换钉住模式失败: {error}");
            let _ = app.emit("pin-mode-error", error);
        }
    }
}

fn collect_monitor_rects(window: &tauri::WebviewWindow) -> Vec<(i32, i32, u32, u32)> {
    window
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|monitor| {
            let pos = monitor.position();
            let size = monitor.size();
            (pos.x, pos.y, size.width, size.height)
        })
        .collect()
}

fn initial_physical_size(width: u32, height: u32, scale: f64) -> PhysicalSize<u32> {
    let px = |logical: u32| (logical as f64 * scale).round() as u32;
    PhysicalSize::new(width.max(px(MIN_WINDOW_WIDTH)), height.max(px(MIN_WINDOW_HEIGHT)))
}

fn centered_axis(origin: i32, available: u32, extent: u32) -> i32 {
    origin + (available.saturating_sub(extent) / 2) as i32
}

fn apply_window_bounds(window: &tauri::WebviewWindow, saved: Option<Position>, size: Size) {
    let (width, height) = clamp_window_size(size.width, size.height);
    if let Some(p) = saved.filter(|p| {
        is_plausible_position(p.x, p.y)
            && bounds_visible_on_monitors(&collect_monitor_rects(window), p.x, p.y, width, height)
    }) {
        let _ = window.set_position(PhysicalPosition::new(p.x, p.y));
        let _ = window.set_size(PhysicalSize::new(width, height));
        return;
    }

    // WebView2 enforces logical minimums after setup. Account for them before showing.
    if let Ok(Some(monitor)) = window.primary_monitor() {
        let area = monitor.work_area();
        let actual = initial_physical_size(width, height, monitor.scale_factor());
        let _ = window.set_size(actual);
        let _ = window.set_position(PhysicalPosition::new(
            centered_axis(area.position.x, area.size.width, actual.width),
            centered_axis(area.position.y, area.size.height, actual.height),
        ));
    } else {
        let _ = window.center();
    }
}

fn ensure_window_on_screen(window: &tauri::WebviewWindow) {
    if small_bean::is_collapsed() {
        small_bean::ensure_on_screen(window);
        return;
    }
    if let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) {
        if is_plausible_position(pos.x, pos.y)
            && is_plausible_size(size.width, size.height)
            && bounds_visible_on_monitors(&collect_monitor_rects(window), pos.x, pos.y, size.width, size.height)
        {
            return;
        }
    }
    apply_window_bounds(window, None, Size::default());
}

fn reveal_window(window: &tauri::WebviewWindow) {
    let _ = window.unminimize();
    ensure_window_on_screen(window);
    let _ = window.show();
    let _ = window.set_focus();
}

fn window_is_practically_visible(window: &tauri::WebviewWindow) -> bool {
    if !window.is_visible().unwrap_or(false) {
        return false;
    }
    if window.is_minimized().unwrap_or(false) {
        return false;
    }
    let Ok(pos) = window.outer_position() else {
        return false;
    };
    let Ok(size) = window.outer_size() else {
        return false;
    };
    is_plausible_position(pos.x, pos.y)
        && (small_bean::is_collapsed() || is_plausible_size(size.width, size.height))
        && bounds_visible_on_monitors(
            &collect_monitor_rects(window),
            pos.x,
            pos.y,
            size.width,
            size.height,
        )
}

fn restore_window_state(app: &tauri::AppHandle) -> Result<bool, String> {
    let window = app
        .get_webview_window("main")
        .ok_or("找不到主窗口")?;

    let raw = storage::load_data()?;
    let data: AppData = serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    apply_window_bounds(&window, data.settings.position, data.settings.size);
    let clock = cfg!(windows) && data.settings.replace_system_clock;
    if !clock {
        small_bean::restore(&window);
    }
    apply_pin_mode(&window, &data.settings.pin_mode)?;
    apply_window_rounded_clip(&window);

    Ok(clock)
}

/// Disable DWM corner rounding (it draws a system drop-shadow) and clear any region clip.
fn apply_window_rounded_clip(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    {
        use std::ffi::c_void;

        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Gdi::{SetWindowRgn, HRGN};

        const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
        const DWMWCP_DONOTROUND: u32 = 1;

        #[link(name = "dwmapi")]
        extern "system" {
            fn DwmSetWindowAttribute(
                hwnd: *mut c_void,
                dw_attribute: u32,
                pv_attribute: *const c_void,
                cb_attribute: u32,
            ) -> i32;
        }

        let Ok(tauri_hwnd) = window.hwnd() else {
            return;
        };
        let hwnd = HWND(tauri_hwnd.0 as *mut c_void);

        unsafe {
            let _ = SetWindowRgn(hwnd, HRGN::default(), true);

            // Avoid Win11 DWM rounded-frame shadow; CSS handles the radius.
            let preference = DWMWCP_DONOTROUND;
            let _ = DwmSetWindowAttribute(
                hwnd.0,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &preference as *const u32 as *const c_void,
                std::mem::size_of_val(&preference) as u32,
            );
        }
    }

    #[cfg(not(windows))]
    {
        let _ = window;
    }
}

#[tauri::command]
fn load_data() -> Result<String, String> {
    let _guard = DATA_WRITES.lock().map_err(|e| e.to_string())?;
    storage::load_data()
}

#[tauri::command]
fn save_data(json: String) -> Result<(), String> {
    let _guard = DATA_WRITES.lock().map_err(|e| e.to_string())?;
    let mut next = serde_json::from_str::<serde_json::Value>(&json).map_err(|e| e.to_string())?;
    let stored = serde_json::from_str::<serde_json::Value>(&storage::load_data()?).map_err(|e| e.to_string())?;
    preserve_saved_bounds(&stored, &mut next);
    storage::save_data(serde_json::to_string_pretty(&next).map_err(|e| e.to_string())?)
}

fn preserve_saved_bounds(stored: &serde_json::Value, next: &mut serde_json::Value) {
    if let Some(settings) = next.get_mut("settings").and_then(serde_json::Value::as_object_mut) {
        for key in ["position", "size"] {
            if let Some(value) = stored.get("settings").and_then(|current| current.get(key)) {
                settings.insert(key.to_string(), value.clone());
            }
        }
    }
}

#[tauri::command]
async fn set_taskbar_clock(window: tauri::WebviewWindow, enabled: bool) -> Result<small_bean::Presentation, String> {
    tauri::async_runtime::spawn_blocking(move || configure_clock(window, enabled))
        .await.map_err(|e| e.to_string())?
}

fn configure_clock(window: tauri::WebviewWindow, enabled: bool) -> Result<small_bean::Presentation, String> {
    #[cfg(windows)]
    {
        CLOCK_PENDING.store(false, Ordering::Release);
        // Do not queue overlapping toggles while the hook thread is starting.
        static SWITCH: Mutex<()> = Mutex::new(());
        let _switch = SWITCH.try_lock().map_err(|_| "时钟模式正在切换")?;
        if let Err(error) = taskbar_clock::configure(&window, enabled) {
            startup_issue("clock-init-failed");
            reveal_window(&window);
            return Err(error);
        }
        let app = window.app_handle();
        if let Some(tray) = app.tray_by_id("main-tray") {
            let menus = app.state::<TrayPinChecks>();
            let menu = if enabled { &menus.clock_menu } else { &menus.desktop_menu };
            if let Err(error) = tray.set_menu(Some(menu.clone())) {
                eprintln!("无法切换托盘菜单: {error}");
            }
        }
        if !enabled {
            small_bean::restore(&window);
            reveal_window(&window);
        }
        Ok(small_bean::get_small_bean_state())
    }
    #[cfg(not(windows))]
    Err("仅 Windows 支持任务栏时钟".into())
}

#[tauri::command]
fn toggle_clock_pin(window: tauri::WebviewWindow) -> Result<bool, String> {
    #[cfg(windows)]
    if window.label() == "main" && taskbar_clock::enabled() {
        return taskbar_clock::toggle_popup_pin(&window);
    }
    Err("时钟弹窗未开启".into())
}

#[tauri::command]
async fn set_pin_mode(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    mode: String,
) -> Result<(), String> {
    #[cfg(windows)]
    if taskbar_clock::enabled() {
        return Err("时钟弹窗使用独立的钉住状态".into());
    }
    apply_pin_mode(&window, &mode)?;
    sync_tray_pin_checks(&app, &mode);
    Ok(())
}

#[tauri::command]
fn save_window_bounds(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    if taskbar_clock::owns_window() {
        return Ok(());
    }
    if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(false) {
        return Ok(());
    }
    if small_bean::handle_bounds(&window) {
        return Ok(());
    }

    let position = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    if !is_plausible_position(position.x, position.y) || !is_plausible_size(size.width, size.height)
    {
        return Ok(());
    }

    persist_window_bounds(position.x, position.y, size.width, size.height)
}

struct WindowBoundsSaver {
    requests: mpsc::Sender<(u64, tauri::WebviewWindow)>,
    revision: Arc<AtomicU64>,
}

impl WindowBoundsSaver {
    fn new() -> Self {
        let (requests, receiver) = mpsc::channel::<(u64, tauri::WebviewWindow)>();
        let revision = Arc::new(AtomicU64::new(0));
        let latest = Arc::clone(&revision);
        std::thread::spawn(move || {
            while let Ok(mut request) = receiver.recv() {
                while let Ok(next) = receiver.recv_timeout(Duration::from_millis(200)) {
                    request = next;
                }
                let (revision, window) = request;
                let latest = Arc::clone(&latest);
                let main_window = window.clone();
                let _ = window.run_on_main_thread(move || {
                    // The window can move again while this callback is waiting to run.
                    if latest.load(Ordering::Relaxed) == revision {
                        let _ = save_window_bounds(main_window);
                    }
                });
            }
        });
        Self { requests, revision }
    }

    fn schedule(&self, window: tauri::WebviewWindow) {
        let revision = self.revision.fetch_add(1, Ordering::Relaxed) + 1;
        let _ = self.requests.send((revision, window));
    }

    fn flush(&self, window: tauri::WebviewWindow) {
        self.revision.fetch_add(1, Ordering::Relaxed);
        let _ = save_window_bounds(window);
    }
}

fn persist_window_bounds(x: i32, y: i32, width: u32, height: u32) -> Result<(), String> {
    let _guard = DATA_WRITES.lock().map_err(|e| e.to_string())?;
    let raw = storage::load_data()?;
    let mut value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    if let Some(settings) = value.get_mut("settings") {
        settings["position"] = serde_json::json!({
            "x": x,
            "y": y
        });
        settings["size"] = serde_json::json!({
            "width": width,
            "height": height
        });
    }

    storage::save_data(serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?)
}

#[tauri::command]
fn show_save_error(window: tauri::WebviewWindow) {
    reveal_window(&window);
}

#[tauri::command]
fn finish_quit(window: tauri::WebviewWindow) {
    if window.label() != "main" { return; }
    let app = window.app_handle().clone();
    app.state::<WindowBoundsSaver>().flush(window);
    app.exit(0);
}

#[tauri::command]
async fn latest_release_info() -> Result<(String, bool), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let data: serde_json::Value = ureq::get("https://api.github.com/repos/Grinfly/desktop-calendar-widget/releases/latest")
            .set("User-Agent", "CanDo")
            .timeout(Duration::from_secs(10))
            .call().map_err(|e| e.to_string())?.into_json().map_err(|e| e.to_string())?;
        let tag = data["tag_name"].as_str().ok_or("缺少版本号")?;
        let assets = data["assets"].as_array().ok_or("缺少附件列表")?;
        Ok((tag.to_string(), assets.iter().any(|a| a["name"] == "latest.json")))
    }).await.map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--mcp")) {
        if let Err(error) = mcp::stdio() {
            eprintln!("CanDo MCP: {error}");
            std::process::exit(1);
        }
        return;
    }
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.manage(mcp::Bridge::default());
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(WindowBoundsSaver::new())
        .invoke_handler(tauri::generate_handler![
            #[cfg(windows)]
            mcp::mcp_start,
            #[cfg(windows)]
            mcp::mcp_send,
            #[cfg(windows)]
            mcp::mcp_stop,
            load_data,
            save_data,
            background::pick_background,
            background::load_background,
            background::clear_background,
            storage::recover_data,
            finish_quit,
            show_save_error,
            latest_release_info,
            storage::export_task_backup,
            storage::read_task_backup,
            startup::startup_setting,
            reminders::sync_reminders,
            reminders::prepare_reminder,
            reminders::reminder_ready,
            reminders::read_reminder,
            reminders::resolve_reminder,
            reminders::preview_reminder,
            reminders::preview_tone,
            image_preview::open_task_image_preview,
            image_preview::load_task_image_preview,
            set_pin_mode,
            toggle_clock_pin,
            set_taskbar_clock,
            save_window_bounds,
            small_bean::get_small_bean_state,
            small_bean::set_small_bean_mode,
            small_bean::set_small_bean_collapsed,
            extensions::list_extensions,
            extensions::install_extension,
            extensions::uninstall_extension,
            extensions::read_extension_entry,
            holidays::cached_work_rest_days,
            holidays::load_work_rest_days,
            wallpaper::sample_wallpaper_theme,
            wallpaper::sample_desktop_backdrop,
            wallpaper::wallpaper_source_revision
        ])
        .setup(|app| {
            reminders::start(app.handle());
            let initial_pin_mode = read_pin_mode();
            let today = MenuItem::with_id(app, "today", "今日待办", true, None::<&str>)?;
            let month = MenuItem::with_id(app, "month", "本月日历", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "设置", true, None::<&str>)?;
            let hide_item = MenuItem::with_id(app, "hide", "隐藏窗口", true, None::<&str>)?;
            let pin_floating = CheckMenuItem::with_id(
                app,
                "pin_floating",
                "悬浮置顶",
                true,
                initial_pin_mode == "floating",
                None::<&str>,
            )?;
            let pin_desktop = CheckMenuItem::with_id(
                app,
                "pin_desktop",
                "贴到桌面",
                true,
                initial_pin_mode == "desktop",
                None::<&str>,
            )?;
            let quit_item = MenuItem::with_id(app, "quit", "退出蚕豆", true, None::<&str>)?;
            let section = PredefinedMenuItem::separator(app)?;
            let actions = PredefinedMenuItem::separator(app)?;
            let end = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[
                &today, &month, &section, &pin_floating, &pin_desktop, &hide_item,
                &actions, &settings, &end, &quit_item,
            ])?;
            let clock_menu = Menu::with_items(app, &[
                &today, &month, &section, &settings, &end, &quit_item,
            ])?;

            app.manage(TrayPinChecks {
                desktop_menu: menu.clone(),
                clock_menu,
                floating: pin_floating,
                desktop: pin_desktop,
            });

            let tray_icon = Image::from_bytes(include_bytes!("../icons/tray-32.png"))
                .map_err(|error| format!("无法加载托盘图标: {error}"))?;

            if let Some(window) = app.get_webview_window("main") {
                if let Ok(window_icon) = Image::from_bytes(include_bytes!("../icons/32x32.png")) {
                    let _ = window.set_icon(window_icon);
                }
                let _ = window.set_shadow(false);
                // Fully transparent clear color — non-zero alpha on Windows
                // paints an opaque rectangle and leaks past CSS border-radius.
                let _ = window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
            }

            let _tray = TrayIconBuilder::with_id("main-tray")
                .icon(tray_icon)
                .tooltip("蚕豆")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| {
                    let window = match app.get_webview_window("main") {
                        Some(window) => window,
                        None => return,
                    };

                    let id = event.id.as_ref();
                    if matches!(id, "today" | "month" | "settings") {
                        #[cfg(windows)]
                        if taskbar_clock::from_tray(&window, Some(id)) {
                            return;
                        }
                        reveal_window(&window);
                        let _ = window.emit("tray-open", id);
                        return;
                    }
                    #[cfg(windows)]
                    if matches!(event.id.as_ref(), "hide" | "quit") {
                        taskbar_clock::dismiss(&window);
                    } else if !taskbar_clock::enabled() {
                        taskbar_clock::restore(&window);
                    }
                    match event.id.as_ref() {
                        "hide" => {
                            app.state::<WindowBoundsSaver>().flush(window.clone());
                            let _ = window.hide();
                        }
                        "pin_floating" => {
                            switch_pin_mode(app, &window, "floating");
                        }
                        "pin_desktop" => {
                            switch_pin_mode(app, &window, "desktop");
                        }
                        "quit" => {
                            // The webview owns the debounce queue and active editor.
                            let _ = window.emit("save-before-quit", ());
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            #[cfg(windows)]
                            if taskbar_clock::from_tray(&window, None) {
                                return;
                            }
                            if small_bean::is_collapsed() {
                                reveal_window(&window);
                                let _ = app.emit_to("main", "small-bean-locate", ());
                            } else if window_is_practically_visible(&window) {
                                app.state::<WindowBoundsSaver>().flush(window.clone());
                                let _ = window.hide();
                            } else {
                                reveal_window(&window);
                            }
                        }
                    }
                })
                .build(app)?;

            let clock = restore_window_state(app.handle()).unwrap_or(false);
            let mode_after_restore = CURRENT_PIN_MODE
                .lock()
                .ok()
                .and_then(|guard| guard.clone())
                .unwrap_or_else(read_pin_mode);
            sync_tray_pin_checks(app.handle(), &mode_after_restore);
            if let Some(window) = app.get_webview_window("main") {
                if clock {
                    let _ = window.hide();
                    #[cfg(windows)]
                    {
                        // If the WebView never reaches set_taskbar_clock, don't stay invisible.
                        CLOCK_PENDING.store(true, Ordering::Release);
                        let main = window.clone();
                        std::thread::spawn(move || {
                            std::thread::sleep(Duration::from_secs(8));
                            if !CLOCK_PENDING.swap(false, Ordering::AcqRel)
                                || taskbar_clock::enabled() || main.is_visible().unwrap_or(true) {
                                return;
                            }
                            startup_issue("clock-startup-timeout");
                            let check = main.clone();
                            let _ = main.run_on_main_thread(move || {
                                if !taskbar_clock::enabled() && !check.is_visible().unwrap_or(true) {
                                    reveal_window(&check);
                                }
                            });
                        });
                    }
                } else {
                    reveal_window(&window);
                }
                let _ = window.set_shadow(false);
                apply_window_rounded_clip(&window);
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == reminders::LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    reminders::close(window);
                }
                return;
            }
            if window.label() == image_preview::LABEL && matches!(event, WindowEvent::Destroyed) {
                image_preview::clear();
            }
            if window.label() != "main" {
                return;
            }
            let app = window.app_handle();
            #[cfg(windows)]
            if matches!(event, WindowEvent::Focused(false)) {
                if let Some(main) = app.get_webview_window("main") {
                    taskbar_clock::preserve_pin(&main);
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                if let Some(main_window) = app.get_webview_window("main") {
                    #[cfg(windows)]
                    taskbar_clock::dismiss(&main_window);
                    app.state::<WindowBoundsSaver>().flush(main_window);
                }
                let _ = window.hide();
                api.prevent_close();
            }

            if let WindowEvent::Moved { .. } | WindowEvent::Resized { .. } = event {
                if let Some(main_window) = app.get_webview_window("main") {
                    app.state::<WindowBoundsSaver>().schedule(main_window);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_launch_uses_work_area_center() {
        let initial: AppData = serde_json::from_str(&storage::default_data_json()).unwrap();
        assert!(initial.settings.position.is_none());
        assert_eq!(initial_physical_size(300, 360, 1.25), PhysicalSize::new(325, 375));
        assert_eq!(initial_physical_size(300, 360, 1.5), PhysicalSize::new(390, 450));
        assert_eq!(centered_axis(0, 1920, 300), 810);
        assert_eq!(centered_axis(48, 1032, 360), 384);
        assert_eq!(centered_axis(-1920, 1920, 300), -1110);
        assert_eq!(centered_axis(0, 280, 300), 0);
    }

    #[test]
    fn rejects_minimized_window_position() {
        assert!(!is_plausible_position(-32000, -32000));
        assert!(!is_plausible_position(-32000, 80));
        assert!(is_plausible_position(-1920, 0));
        assert!(is_plausible_position(120, 80));
    }

    #[test]
    fn rejects_collapsed_window_size() {
        assert!(!is_plausible_size(199, 34));
        assert!(is_plausible_size(300, 360));
        assert_eq!(clamp_window_size(199, 34), (260, 300));
    }

    #[test]
    fn saving_tasks_does_not_restore_stale_window_geometry() {
        let stored = serde_json::json!({ "settings": {
            "position": {"x": -200, "y": 64}, "size": {"width": 395, "height": 422}
        }});
        let mut next = serde_json::json!({ "settings": {
            "position": {"x": 120, "y": 80}, "size": {"width": 300, "height": 360},
            "backgroundOpacity": 17
        }});
        preserve_saved_bounds(&stored, &mut next);
        assert_eq!(next["settings"]["position"], stored["settings"]["position"]);
        assert_eq!(next["settings"]["size"], stored["settings"]["size"]);
        assert_eq!(next["settings"]["backgroundOpacity"], 17);
    }

    #[test]
    fn treats_minimized_coords_as_off_screen() {
        let monitors = [(0, 0, 1920, 1080)];
        assert!(!bounds_visible_on_monitors(
            &monitors, -32000, -32000, 199, 34
        ));
        assert!(bounds_visible_on_monitors(&monitors, 120, 80, 300, 360));
        assert!(bounds_visible_on_monitors(&monitors, -100, 80, 300, 360));
    }
}
