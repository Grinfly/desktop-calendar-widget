use std::{
    cell::RefCell,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};
use windows::{
    core::{w, VARIANT},
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        System::Com::*,
        UI::{Accessibility::*, HiDpi::*, WindowsAndMessaging::*},
    },
};

static SESSION: AtomicU64 = AtomicU64::new(0);
static ENABLED: AtomicBool = AtomicBool::new(false);
static OPEN: AtomicBool = AtomicBool::new(false);
static REGION: Mutex<Option<(u64, Instant, isize, RECT)>> = Mutex::new(None);
const CHECK_CLOCK_TOOLTIP: u32 = WM_APP + 1;

struct Previous {
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    resizable: bool,
    mode: String,
}
static PREVIOUS: Mutex<Option<Previous>> = Mutex::new(None);

pub fn owns_window() -> bool {
    PREVIOUS.lock().unwrap().is_some()
}

fn is_open() -> bool {
    OPEN.load(Ordering::Acquire)
}

struct Listener {
    session: u64,
    clicks: mpsc::Sender<Option<RECT>>,
    pressed: bool,
    clicked: Option<RECT>,
}

// Explorer never receives consumed clicks. End its hover and dismiss any
// delayed tooltip only while the pointer remains over the clicked clock.
fn tooltip_bounds(clock: RECT, tip: RECT) -> bool {
    let unit = clock.bottom - clock.top;
    unit > 0
        && tip.bottom <= clock.top + unit / 4
        && tip.bottom >= clock.top - unit
        && tip.right > clock.left
        && tip.left < clock.right
        && (1..=unit * 8).contains(&(tip.right - tip.left))
        && (1..=unit * 3).contains(&(tip.bottom - tip.top))
}

unsafe fn dismiss_tooltip(bar: HWND, clock: RECT) {
    let mut shell = 0;
    GetWindowThreadProcessId(bar, Some(&mut shell));
    if shell == 0 {
        return;
    }
    for class in [
        w!("Xaml_WindowedPopupClass"),
        w!("tooltips_class32"),
        w!("Microsoft.UI.Content.PopupWindowSiteBridge"),
    ] {
        let mut after = HWND::default();
        while let Ok(hwnd) = FindWindowExW(None, after, class, None) {
            after = hwnd;
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let mut tip = RECT::default();
            if pid == shell
                && IsWindowVisible(hwnd).as_bool()
                && GetWindowRect(hwnd, &mut tip).is_ok()
                && tooltip_bounds(clock, tip)
            {
                let _ = ShowWindowAsync(hwnd, SW_HIDE);
            }
        }
    }
}

impl Listener {
    unsafe fn update_hover(&mut self) {
        let Some(rect) = self.clicked else { return };
        let mut point = POINT::default();
        if !active(self.session) || GetCursorPos(&mut point).is_err() || !contains(rect, point) {
            self.clicked = None;
            return;
        }
        if let Some((session, time, bar, current)) = REGION.try_lock().ok().and_then(|v| *v) {
            if session == self.session
                && current == rect
                && time.elapsed() <= Duration::from_secs(5)
            {
                dismiss_tooltip(HWND(bar as _), rect);
            }
        }
    }
}
thread_local! {
    static LISTENER: RefCell<Option<Listener>> = const { RefCell::new(None) };
}

fn active(session: u64) -> bool {
    SESSION.load(Ordering::Acquire) == session
}

pub fn configure(window: &WebviewWindow, enabled: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请从主窗口设置时钟".into());
    }
    if ENABLED.load(Ordering::Acquire) == enabled {
        return Ok(());
    }
    let session = SESSION.fetch_add(1, Ordering::AcqRel) + 1;
    if !enabled {
        ENABLED.store(false, Ordering::Release);
        restore(window);
        set_transitions_disabled(window, false);
        return Ok(());
    }

    let (tx, rx) = mpsc::channel();
    let (ready, status) = mpsc::channel();
    thread::spawn(move || {
        if let Err(error) = listen(session, tx, &ready) {
            let _ = ready.send(Err(error.to_string()));
        }
    });
    status.recv_timeout(Duration::from_secs(2)).map_err(|_| {
        SESSION.fetch_add(1, Ordering::AcqRel);
        "启动时钟监听超时".to_string()
    })??;
    set_transitions_disabled(window, true);
    ENABLED.store(true, Ordering::Release);
    let main = window.clone();
    thread::spawn(move || {
        while let Ok(click) = rx.recv() {
            let window = main.clone();
            let _ = main.run_on_main_thread(move || {
                if !active(session) {
                    return;
                }
                if dismiss(&window) {
                    return;
                }
                if let Some(rect) = click {
                    if let Err(error) = popup(&window, rect) {
                        restore(&window);
                        eprintln!("无法打开蚕豆：{error}");
                    }
                }
            });
        }
    });
    Ok(())
}

fn listen(
    session: u64,
    clicks: mpsc::Sender<Option<RECT>>,
    ready: &mpsc::Sender<Result<(), String>>,
) -> windows::core::Result<()> {
    unsafe {
        let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    LISTENER.with(|slot| {
        slot.replace(Some(Listener {
            session,
            clicks,
            pressed: false,
            clicked: None,
        }))
    });
    unsafe {
        let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), None, 0)?;
        thread::spawn(move || {
            refresh(session);
        });
        let timer = SetTimer(None, 0, 65, None);
        if timer == 0 {
            let _ = UnhookWindowsHookEx(hook);
            SESSION.fetch_add(1, Ordering::AcqRel);
            return Err(windows::core::Error::from_win32());
        }
        let _ = ready.send(Ok(()));
        let mut msg = MSG::default();
        while active(session) && GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            if msg.message == WM_TIMER || msg.message == CHECK_CLOCK_TOOLTIP {
                LISTENER.with(|slot| {
                    if let Some(listener) = slot.borrow_mut().as_mut() {
                        listener.update_hover();
                    }
                });
                continue;
            }
            DispatchMessageW(&msg);
        }
        let _ = KillTimer(None, timer);
        UnhookWindowsHookEx(hook)
    }
}

// UI Automation can block. Keep it off the hook and the Tauri event loop.
unsafe fn refresh(session: u64) {
    let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
        return;
    }
    if let Ok(ui) = CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
    {
        while active(session) {
            let region = find_clock(&ui)
                .ok()
                .map(|(bar, rect)| (session, Instant::now(), bar.0 as isize, rect));
            if let Ok(mut cache) = REGION.lock() {
                if active(session) {
                    *cache = region;
                }
            }
            thread::sleep(Duration::from_secs(2));
        }
    }
    CoUninitialize();
}

fn clock_name(name: &str) -> bool {
    name.as_bytes()
        .windows(3)
        .any(|s| s[0].is_ascii_digit() && s[1] == b':' && s[2].is_ascii_digit())
}

unsafe fn find_clock(ui: &IUIAutomation) -> windows::core::Result<(HWND, RECT)> {
    let bar = FindWindowW(w!("Shell_TrayWnd"), None)?;
    let root = ui.ElementFromHandle(bar)?;
    let filter = ui.CreatePropertyCondition(
        UIA_ClassNamePropertyId,
        &VARIANT::from("SystemTray.OmniButtonLeft"),
    )?;
    let button = root.FindFirst(TreeScope_Descendants, &filter)?;
    if !clock_name(&button.CurrentName()?.to_string()) {
        return Err(windows::core::Error::from(
            windows::Win32::Foundation::E_FAIL,
        ));
    }
    Ok((bar, button.CurrentBoundingRectangle()?))
}

fn contains(r: RECT, p: POINT) -> bool {
    (r.left..r.right).contains(&p.x) && (r.top..r.bottom).contains(&p.y)
}

unsafe extern "system" fn mouse(code: i32, msg: WPARAM, data: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32
        && matches!(
            msg.0 as u32,
            WM_MOUSEMOVE
                | WM_LBUTTONDOWN
                | WM_LBUTTONUP
                | WM_RBUTTONDOWN
                | WM_MBUTTONDOWN
                | WM_MOUSEWHEEL
        )
    {
        let consumed = LISTENER.with(|slot| {
            let Ok(mut slot) = slot.try_borrow_mut() else {
                return false;
            };
            let Some(listener) = slot.as_mut() else {
                return false;
            };
            if msg.0 as u32 == WM_LBUTTONUP {
                return std::mem::take(&mut listener.pressed);
            }
            let point = (*(data.0 as *const MSLLHOOKSTRUCT)).pt;
            if let Some(rect) = listener.clicked {
                if !contains(rect, point) || !matches!(msg.0 as u32, WM_MOUSEMOVE | WM_LBUTTONDOWN)
                {
                    listener.clicked = None;
                }
            }
            if !matches!(msg.0 as u32, WM_LBUTTONDOWN | WM_RBUTTONDOWN) {
                return false;
            }
            let target = WindowFromPoint(point);
            let root = GetAncestor(target, GA_ROOT);
            let dismiss = is_open();
            if dismiss {
                let mut pid = 0;
                GetWindowThreadProcessId(root, Some(&mut pid));
                if pid == std::process::id() {
                    return false;
                }
            }
            let cached = REGION.try_lock().ok().and_then(|v| *v);
            if let Some((session, time, bar, rect)) = cached {
                if msg.0 as u32 == WM_LBUTTONDOWN
                    && session == listener.session
                    && active(session)
                    && time.elapsed() <= Duration::from_secs(5)
                    && contains(rect, point)
                    && root.0 as isize == bar
                {
                    listener.pressed = listener.clicks.send(Some(rect)).is_ok();
                    if listener.pressed {
                        listener.clicked = Some(rect);
                        const WM_MOUSELEAVE: u32 = 0x02A3;
                        let _ = PostMessageW(target, WM_MOUSELEAVE, WPARAM(0), LPARAM(0));
                        // Queue the window search on this thread, outside the mouse hook.
                        let _ = PostMessageW(None, CHECK_CLOCK_TOOLTIP, WPARAM(0), LPARAM(0));
                    }
                    return listener.pressed;
                }
            }
            if dismiss {
                let _ = listener.clicks.send(None);
            }
            false
        });
        if consumed {
            return LRESULT(1);
        }
    }
    CallNextHookEx(None, code, msg, data)
}

// The expanded calendar card in the reference is 420 x 595 at 125% DPI.
// Anchor to the work area, independent of the clock label and notification icons.
fn calendar_bounds(
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    scale: f64,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let px = |dip: f64| (dip * scale).round() as i32;
    let gap = px(12.);
    let width = px(336.).min((right - left - 2 * gap).max(1));
    let height = px(476.).min((bottom - top - 2 * gap).max(1));
    (
        PhysicalPosition::new(right - gap - width, bottom - gap - height),
        PhysicalSize::new(width as u32, height as u32),
    )
}

// Temporarily borrow the main WebView. It remains the only writer of task data.
fn popup(window: &WebviewWindow, rect: RECT) -> Result<(), String> {
    let monitor = window
        .primary_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("找不到主屏")?;
    // SW_RESTORE also shows a hidden window at its previous desktop position.
    // Keep the clock window hidden until its final coordinates have been set.
    if !owns_window() {
        window
            .state::<crate::WindowBoundsSaver>()
            .flush(window.clone());
        if window.is_minimized().unwrap_or(false) {
            window.unminimize().map_err(|e| e.to_string())?;
        }
        let previous = Previous {
            position: window.outer_position().map_err(|e| e.to_string())?,
            size: window.inner_size().map_err(|e| e.to_string())?,
            resizable: window.is_resizable().map_err(|e| e.to_string())?,
            mode: crate::CURRENT_PIN_MODE
                .lock()
                .unwrap()
                .clone()
                .unwrap_or_else(crate::read_pin_mode),
        };
        *PREVIOUS.lock().unwrap() = Some(previous);
        window.hide().map_err(|e| e.to_string())?;
        crate::apply_pin_mode(window, "floating")?;
        window.set_resizable(false).map_err(|e| e.to_string())?;
    }
    let area = monitor.work_area();
    let (target, size) = calendar_bounds(
        area.position.x,
        area.position.y,
        area.position.x + area.size.width as i32,
        rect.top.min(area.position.y + area.size.height as i32),
        monitor.scale_factor(),
    );
    if window.outer_position().ok() != Some(target) {
        window.set_position(target).map_err(|e| e.to_string())?;
    }
    if window.inner_size().ok() != Some(size) {
        window.set_size(size).map_err(|e| e.to_string())?;
    }
    OPEN.store(true, Ordering::Release);
    window
        .emit_to("main", "clock-open", ())
        .map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

// Hiding must never move the window during a compositor fade. Keep the
// desktop bounds until the user explicitly returns to desktop mode.
pub fn dismiss(window: &WebviewWindow) -> bool {
    if !OPEN.swap(false, Ordering::AcqRel) {
        return false;
    }
    let _ = window.hide();
    true
}

pub fn restore(window: &WebviewWindow) {
    let Some(previous) = PREVIOUS.lock().unwrap().take() else {
        return;
    };
    let _ = dismiss(window);
    let _ = window.set_resizable(previous.resizable);
    let _ = window.set_position(previous.position);
    let _ = window.set_size(previous.size);
    let _ = crate::apply_pin_mode(window, &previous.mode);
    let _ = window.show();
}

fn set_transitions_disabled(window: &WebviewWindow, disabled: bool) {
    use std::ffi::c_void;
    const DWMWA_TRANSITIONS_FORCEDISABLED: u32 = 3;
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            attribute: u32,
            value: *const c_void,
            size: u32,
        ) -> i32;
    }
    if let Ok(hwnd) = window.hwnd() {
        let flag = i32::from(disabled);
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd.0,
                DWMWA_TRANSITIONS_FORCEDISABLED,
                (&flag as *const i32).cast(),
                std::mem::size_of_val(&flag) as u32,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_expanded_calendar_and_scales_with_monitor() {
        let (p, s) = calendar_bounds(0, 0, 2560, 1380, 1.25);
        assert_eq!((p.x, p.y, s.width, s.height), (2125, 770, 420, 595));
        let (p, s) = calendar_bounds(-1920, 0, 0, 1040, 1.);
        assert_eq!((p.x, p.y, s.width, s.height), (-348, 552, 336, 476));
        let (p, s) = calendar_bounds(0, 0, 1280, 640, 1.5);
        assert_eq!((p.y, s.height), (18, 604));
    }
    #[test]
    #[ignore = "requires an interactive Windows 11 desktop with the clock visible"]
    fn live_clock() {
        unsafe {
            let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap();
            let ui: IUIAutomation =
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).unwrap();
            for _ in 0..5 {
                if find_clock(&ui).is_ok() {
                    break;
                }
                thread::sleep(Duration::from_millis(500));
            }
            let (bar, rect) = find_clock(&ui).unwrap();
            let point = POINT {
                x: (rect.left + rect.right) / 2,
                y: (rect.top + rect.bottom) / 2,
            };
            let root = GetAncestor(WindowFromPoint(point), GA_ROOT);
            let mut name = [0u16; 128];
            let len = GetClassNameW(root, &mut name);
            assert_eq!(
                root,
                bar,
                "{rect:?} {}",
                String::from_utf16_lossy(&name[..len as usize])
            );
            let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), None, 0).unwrap();
            UnhookWindowsHookEx(hook).unwrap();
            drop(ui);
            CoUninitialize();
        }
    }
    #[test]
    fn only_matches_small_popups_just_above_the_clock() {
        let clock = RECT {
            left: 230,
            top: 295,
            right: 316,
            bottom: 355,
        };
        let tip = RECT {
            left: 154,
            top: 202,
            right: 340,
            bottom: 279,
        };
        assert!(tooltip_bounds(clock, tip));
        assert!(!tooltip_bounds(clock, RECT { right: 220, ..tip }));
        assert!(!tooltip_bounds(clock, RECT { top: -200, ..tip }));
        assert!(!tooltip_bounds(
            clock,
            RECT {
                top: 10,
                bottom: 80,
                ..tip
            }
        ));
    }
    #[test]
    fn excludes_adjacent_controls() {
        assert!(clock_name("时钟 14:57:55"));
        assert!(!clock_name("音量 50%"));
        let r = RECT {
            left: 2454,
            top: 1380,
            right: 2540,
            bottom: 1440,
        };
        assert!(contains(r, POINT { x: 2454, y: 1380 }));
        assert!(!contains(r, POINT { x: 2540, y: 1400 }));
        assert!(!contains(r, POINT { x: 2453, y: 1400 }));
    }
}
