use std::{
    cell::RefCell,
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering},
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
// The outside-click hook sees mouse-down before the tray gets mouse-up.
static OPEN_ON_PRESS: AtomicBool = AtomicBool::new(false);
// A pin must keep both the native window and the outside-click policy in sync.
const CLOSED: u8 = 0;
const TRANSIENT: u8 = 1;
const PINNED: u8 = 2;
static POPUP: AtomicU8 = AtomicU8::new(CLOSED);

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Acquire)
}

fn toggle_pin(state: &AtomicU8) -> Result<bool, String> {
    state.try_update(Ordering::AcqRel, Ordering::Acquire, |current| match current {
        TRANSIENT => Some(PINNED),
        PINNED => Some(TRANSIENT),
        _ => None,
    }).map(|before| before == TRANSIENT).map_err(|_| "时钟弹窗已关闭".into())
}

fn raise_popup(hwnd: HWND) -> Result<(), String> {
    // Do not activate, resize, move or show a deliberately hidden window.
    unsafe {
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER)
            .map_err(|e| e.to_string())?;
        if GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 == 0 {
            return Err("Windows 未能置顶弹窗".into());
        }
    }
    Ok(())
}

fn pin_window(state: &AtomicU8, hwnd: HWND) -> Result<bool, String> {
    let pinned = toggle_pin(state)?;
    if pinned {
        if let Err(error) = raise_popup(hwnd) {
            let _ = state.compare_exchange(PINNED, TRANSIENT, Ordering::AcqRel, Ordering::Acquire);
            return Err(error);
        }
    }
    Ok(pinned)
}

pub fn toggle_popup_pin(window: &WebviewWindow) -> Result<bool, String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    pin_window(&POPUP, HWND(hwnd.0 as _))
}

pub fn preserve_pin(window: &WebviewWindow) {
    if POPUP.load(Ordering::Acquire) != PINNED { return; }
    let Ok(handle) = window.hwnd() else { return };
    let hwnd = HWND(handle.0 as _);
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
        if pid == std::process::id() || !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return;
        }
    }
    if let Err(error) = raise_popup(hwnd) {
        eprintln!("无法保持弹窗置顶: {error}");
    }
}

fn close_popup(state: &AtomicU8, outside: bool) -> bool {
    if outside {
        state.compare_exchange(TRANSIENT, CLOSED, Ordering::AcqRel, Ordering::Acquire).is_ok()
    } else {
        state.swap(CLOSED, Ordering::AcqRel) != CLOSED
    }
}

// Tray desktop preferences take effect when we return the borrowed window.
pub fn remember_desktop_mode(mode: &str) -> bool {
    if let Some(previous) = PREVIOUS.lock().unwrap().as_mut() {
        previous.mode = mode.to_string();
        return true;
    }
    false
}

#[derive(Clone, Copy)]
struct Clock {
    session: u64,
    seen: Instant,
    bar: isize,
    rect: RECT,
}
static CLOCKS: Mutex<Vec<Clock>> = Mutex::new(Vec::new());

fn cached_clock(session: u64, point: POINT) -> Option<Clock> {
    CLOCKS.try_lock().ok()?.iter().copied().find(|c| {
        c.session == session
            && c.seen.elapsed() <= Duration::from_secs(5)
            && contains(c.rect, point)
    })
}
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
    POPUP.load(Ordering::Acquire) != CLOSED
}

struct Listener {
    session: u64,
    clicks: mpsc::Sender<Option<RECT>>,
    pressed: bool,
    context_clock: Option<Clock>,
    hover: Option<Clock>,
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

unsafe fn clock_tooltip(bar: HWND, clock: RECT) -> Option<HWND> {
    let mut shell = 0;
    GetWindowThreadProcessId(bar, Some(&mut shell));
    if shell == 0 {
        return None;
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
                return Some(hwnd);
            }
        }
    }
    None
}

fn hover_target(
    previous: Option<Clock>,
    current: Option<Clock>,
    session: u64,
    point: POINT,
) -> Option<Clock> {
    current.or_else(|| context_target(previous, session, point))
}

impl Listener {
    unsafe fn update_hover(&mut self) {
        let mut point = POINT::default();
        if !active(self.session) || GetCursorPos(&mut point).is_err() {
            self.clicked = None;
            self.hover = None;
            return;
        }
        let current = cached_clock(self.session, point);
        self.hover = hover_target(self.hover, current, self.session, point);
        let Some(mut clock) = self.hover else {
            self.clicked = None;
            return;
        };
        let bar = HWND(clock.bar as _);
        if self.clicked == Some(clock.rect) {
            if let Some(hwnd) = clock_tooltip(bar, clock.rect) {
                let _ = ShowWindowAsync(hwnd, SW_HIDE);
            }
        } else if current.is_none() && clock.seen.elapsed() >= Duration::from_secs(3) {
            // A tooltip can obscure UIA during a long hover. Only renew the
            // hit target while the same Explorer tooltip and taskbar remain.
            let mut bounds = RECT::default();
            if GetWindowRect(bar, &mut bounds).is_ok()
                && valid_rect(bounds, clock.rect)
                && clock_tooltip(bar, clock.rect).is_some()
            {
                clock.seen = Instant::now();
                self.hover = Some(clock);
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
    OPEN_ON_PRESS.store(false, Ordering::Release);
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
    let result = status.recv_timeout(Duration::from_secs(2))
        .unwrap_or_else(|_| Err("启动时钟监听超时".to_string()));
    if let Err(error) = result {
        SESSION.fetch_add(1, Ordering::AcqRel);
        return Err(error);
    }
    set_transitions_disabled(window, true);
    if let Err(error) = window.hide() {
        SESSION.fetch_add(1, Ordering::AcqRel);
        set_transitions_disabled(window, false);
        return Err(error.to_string());
    }
    ENABLED.store(true, Ordering::Release);
    let main = window.clone();
    thread::spawn(move || {
        while let Ok(click) = rx.recv() {
            let window = main.clone();
            let _ = main.run_on_main_thread(move || {
                if !active(session) {
                    return;
                }
                if click.is_none() {
                    if !hide_popup(&window, true) {
                        preserve_pin(&window);
                    }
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
            context_clock: None,
            hover: None,
            clicked: None,
        }))
    });
    unsafe {
        if !active(session) { return Ok(()); }
        let mut hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), None, 0)?;
        thread::spawn(move || {
            refresh(session);
        });
        let timer = SetTimer(None, 0, 65, None);
        if timer == 0 {
            let _ = UnhookWindowsHookEx(hook);
            return Err(windows::core::Error::from_win32());
        }
        let _ = ready.send(Ok(()));
        let mut msg = MSG::default();
        let mut last_tick = std::time::SystemTime::now();
        let mut shell = FindWindowW(w!("Shell_TrayWnd"), None).ok();
        let mut check_shell = Instant::now();
        let mut rearm = false;
        while active(session) && GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            if msg.message == WM_TIMER || msg.message == CHECK_CLOCK_TOOLTIP {
                // A resume can leave the low-level hook inactive. Install the new
                // one before retiring the old one, and retry on transient errors.
                let now = std::time::SystemTime::now();
                let resumed =
                    now.duration_since(last_tick).unwrap_or_default() > Duration::from_secs(5);
                last_tick = now;
                if resumed || check_shell.elapsed() >= Duration::from_secs(2) {
                    check_shell = Instant::now();
                    let current = FindWindowW(w!("Shell_TrayWnd"), None).ok();
                    rearm |= resumed || current != shell;
                    shell = current;
                    if rearm && shell.is_some() {
                        if let Ok(next) = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), None, 0) {
                            let _ = UnhookWindowsHookEx(hook);
                            hook = next;
                            rearm = false;
                        }
                    }
                }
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
    let mut ui = None;
    while active(session) {
        if ui.is_none() {
            ui = CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                .ok();
        }
        let mut found = Vec::new();
        for bar in taskbars() {
            if let Some(rect) = find_clock(bar, ui.as_ref()) {
                found.push(Clock {
                    session,
                    seen: Instant::now(),
                    bar: bar.0 as isize,
                    rect,
                });
            }
        }
        if found.is_empty() {
            ui = None;
        }
        if let Ok(mut cache) = CLOCKS.lock() {
            if active(session) {
                *cache = found;
            }
        }
        thread::sleep(Duration::from_secs(2));
    }
    drop(ui);
    CoUninitialize();
}

unsafe fn taskbars() -> Vec<HWND> {
    let mut bars = Vec::new();
    if let Ok(main) = FindWindowW(w!("Shell_TrayWnd"), None) {
        bars.push(main);
        let mut pid = 0;
        GetWindowThreadProcessId(main, Some(&mut pid));
        let mut after = HWND::default();
        while let Ok(bar) = FindWindowExW(None, after, w!("Shell_SecondaryTrayWnd"), None) {
            after = bar;
            let mut other = 0;
            GetWindowThreadProcessId(bar, Some(&mut other));
            if pid != 0 && pid == other {
                bars.push(bar);
            }
        }
    }
    bars
}

fn clock_name(name: &str) -> bool {
    let text = name
        .replace(['：', '∶'], ":")
        .replace(['\u{200e}', '\u{200f}'], "");
    text.split(|c: char| !c.is_ascii_digit() && c != ':')
        .any(|part| {
            let mut fields = part.split(':');
            let hour = fields.next().unwrap_or_default();
            let minute = fields.next().unwrap_or_default();
            let valid = |s: &str| s.len() == 2 && s.parse::<u8>().is_ok_and(|v| v < 60);
            hour.len() <= 2
                && hour.parse::<u8>().is_ok_and(|v| v < 24)
                && valid(minute)
                && fields.next().map_or(true, valid)
                && fields.next().is_none()
        })
}

fn valid_rect(bar: RECT, r: RECT) -> bool {
    // Reject containers that span the taskbar, detached and empty elements.
    r.left >= bar.left
        && r.top >= bar.top
        && r.right <= bar.right
        && r.bottom <= bar.bottom
        && r.right > r.left
        && r.bottom > r.top
        && (r.right - r.left) as i64 * i64::from(r.bottom - r.top)
            < (bar.right - bar.left) as i64 * (bar.bottom - bar.top) as i64 / 2
}

unsafe fn find_clock(bar: HWND, ui: Option<&IUIAutomation>) -> Option<RECT> {
    let mut bounds = RECT::default();
    GetWindowRect(bar, &mut bounds).ok()?;
    if !IsWindowVisible(bar).as_bool() {
        return None;
    }
    // Classic Explorer exposes dedicated child windows, even without UIA.
    let tray = FindWindowExW(bar, None, w!("TrayNotifyWnd"), None).ok();
    for parent in tray.into_iter().chain([bar]) {
        for class in [w!("TrayClockWClass"), w!("ClockButton")] {
            if let Ok(child) = FindWindowExW(parent, None, class, None) {
                let mut rect = RECT::default();
                if IsWindowVisible(child).as_bool()
                    && GetWindowRect(child, &mut rect).is_ok()
                    && valid_rect(bounds, rect)
                {
                    return Some(rect);
                }
            }
        }
    }
    let ui = ui?;
    let root = ui.ElementFromHandle(bar).ok()?;
    // Restrict matching to clock-capable controls. Never guess a screen corner.
    for class in [
        "SystemTray.OmniButtonLeft",
        "SystemTray.OmniButton",
        "ClockButton",
        "TrayClockWClass",
        "SystemTray.DateTimeIcon",
    ] {
        let filter = ui
            .CreatePropertyCondition(UIA_ClassNamePropertyId, &VARIANT::from(class))
            .ok()?;
        let buttons = root.FindAll(TreeScope_Descendants, &filter).ok()?;
        for i in 0..buttons.Length().ok()? {
            let Ok(button) = buttons.GetElement(i) else {
                continue;
            };
            let Ok(name) = button.CurrentName() else {
                continue;
            };
            if !clock_name(&name.to_string())
                || !matches!(button.CurrentIsOffscreen(), Ok(v) if !v.as_bool())
            {
                continue;
            }
            if let Ok(rect) = button.CurrentBoundingRectangle() {
                if valid_rect(bounds, rect) {
                    return Some(rect);
                }
            }
        }
    }
    None
}

fn contains(r: RECT, p: POINT) -> bool {
    (r.left..r.right).contains(&p.x) && (r.top..r.bottom).contains(&p.y)
}

// A shell context menu can temporarily hide the clock from UI Automation.
// Only the next press can reuse the previous verified target.
fn context_target(previous: Option<Clock>, session: u64, point: POINT) -> Option<Clock> {
    previous.filter(|c| {
        c.session == session
            && c.seen.elapsed() <= Duration::from_secs(5)
            && contains(c.rect, point)
    })
}

unsafe fn on_taskbar(root: HWND, clock: Clock, allow_flyout: bool) -> bool {
    if root.0 as isize == clock.bar {
        return true;
    }
    if !allow_flyout || root.0.is_null() {
        return false;
    }
    // Windows 11 may place a shell flyout host above the taskbar. Do not
    // treat a normal application or a native menu item as a clock click.
    let mut shell = 0;
    let mut pid = 0;
    GetWindowThreadProcessId(HWND(clock.bar as _), Some(&mut shell));
    GetWindowThreadProcessId(root, Some(&mut pid));
    if shell == 0 || pid != shell {
        return false;
    }
    let mut class = [0u16; 96];
    let len = GetClassNameW(root, &mut class);
    matches!(
        String::from_utf16_lossy(&class[..len as usize]).as_str(),
        "Xaml_WindowedPopupClass"
            | "Microsoft.UI.Content.PopupWindowSiteBridge"
            | "tooltips_class32"
    )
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
            if listener
                .hover
                .is_some_and(|clock| !contains(clock.rect, point))
            {
                listener.hover = None;
            }
            if let Some(rect) = listener.clicked {
                if !contains(rect, point) || !matches!(msg.0 as u32, WM_MOUSEMOVE | WM_LBUTTONDOWN)
                {
                    listener.clicked = None;
                }
            }
            if !matches!(msg.0 as u32, WM_LBUTTONDOWN | WM_RBUTTONDOWN) {
                return false;
            }
            let previous = context_target(listener.context_clock.take(), listener.session, point);
            let target = WindowFromPoint(point);
            let root = GetAncestor(target, GA_ROOT);
            let dismiss = is_open();
            if msg.0 as u32 == WM_LBUTTONDOWN && active(listener.session) {
                OPEN_ON_PRESS.store(dismiss, Ordering::Release);
            }
            if dismiss {
                let mut pid = 0;
                GetWindowThreadProcessId(root, Some(&mut pid));
                if pid == std::process::id() {
                    return false;
                }
            }
            let hovered = context_target(listener.hover, listener.session, point);
            let current = cached_clock(listener.session, point).or(hovered);
            if msg.0 as u32 == WM_RBUTTONDOWN {
                // Let Explorer open its menu normally.
                listener.context_clock = current.filter(|c| c.bar == root.0 as isize);
            } else if let Some(clock) = current.or(previous) {
                let after_context = previous.is_some_and(|c| c.bar == clock.bar);
                let from_hover =
                    hovered.is_some_and(|h| h.bar == clock.bar && h.rect == clock.rect);
                if active(listener.session) && on_taskbar(root, clock, after_context || from_hover)
                {
                    let rect = clock.rect;
                    listener.pressed = listener.clicks.send(Some(rect)).is_ok();
                    if listener.pressed {
                        if after_context {
                            let _ = PostMessageW(
                                HWND(clock.bar as _),
                                WM_CANCELMODE,
                                WPARAM(0),
                                LPARAM(0),
                            );
                        }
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

// Store the clock panel independently of the normal desktop layout in DIPs.
const DEFAULT_POPUP: (u32, u32) = (336, 476);
static OPENED_SIZE: Mutex<Option<PhysicalSize<u32>>> = Mutex::new(None);

fn preferred_size() -> (u32, u32) {
    let saved = crate::storage::app_data_dir().ok()
        .and_then(|dir| std::fs::read(dir.join("clock-size.json")).ok())
        .and_then(|bytes| serde_json::from_slice::<(u32,u32)>(&bytes).ok());
    saved.filter(|&(w,h)| crate::is_plausible_size(w,h)).unwrap_or(DEFAULT_POPUP)
}

fn remember_size(window: &WebviewWindow) {
    let original = OPENED_SIZE.lock().unwrap().take();
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    // Do not save automatic fitting on a smaller display as a user resize.
    if original == Some(size) || original.is_none() || window.is_minimized().unwrap_or(true) {
        return;
    }
    let logical = size.to_logical::<u32>(scale);
    let dims = crate::clamp_window_size(logical.width, logical.height);
    if let (Ok(dir), Ok(json)) = (crate::storage::app_data_dir(), serde_json::to_string(&dims)) {
        if let Err(error) = crate::storage::replace_file(&dir.join("clock-size.json"), &json) {
            eprintln!("保存时钟窗口大小失败: {error}");
        }
    }
}

// The default calendar card is 420 x 595 at 125% DPI.
// Anchor to the work area, independent of the clock label and notification icons.
fn calendar_bounds(
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    scale: f64,
    preferred: (u32, u32),
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let px = |dip: f64| (dip * scale).round() as i32;
    let gap = px(12.);
    let width = px(preferred.0 as f64).min((right - left - 2 * gap).max(1));
    let height = px(preferred.1 as f64).min((bottom - top - 2 * gap).max(1));
    (
        PhysicalPosition::new(right - gap - width, bottom - gap - height),
        PhysicalSize::new(width as u32, height as u32),
    )
}

fn popup_bounds(area: RECT, clock: RECT, scale: f64, preferred: (u32, u32)) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let (mut pos, size) = calendar_bounds(area.left, area.top, area.right, area.bottom, scale, preferred);
    let gap = (12. * scale).round() as i32;
    // Auto-hidden taskbars can overlay the monitor work area.
    if clock.top + clock.bottom < area.top + area.bottom {
        pos.y = area.top + gap;
    }
    if clock.left + clock.right < area.left + area.right {
        pos.x = area.left + gap;
    }
    if pos.x < clock.right
        && pos.x + size.width as i32 > clock.left
        && pos.y < clock.bottom
        && pos.y + size.height as i32 > clock.top
    {
        if clock.top + clock.bottom < area.top + area.bottom {
            pos.y = (clock.bottom + gap).min(area.bottom - size.height as i32);
        } else {
            pos.y = (clock.top - gap - size.height as i32).max(area.top);
        }
    }
    (pos, size)
}

fn tray_anchor(area: RECT, clocks: &[Clock], session: u64) -> RECT {
    // The tray lives on the primary monitor. Use its actual clock even
    // when the icon itself is in the overflow panel.
    clocks
        .iter()
        .find(|c| {
            c.session == session
                && c.seen.elapsed() <= Duration::from_secs(5)
                && contains(
                    area,
                    POINT {
                        x: (c.rect.left + c.rect.right) / 2,
                        y: (c.rect.top + c.rect.bottom) / 2,
                    },
                )
        })
        .map(|c| c.rect)
        .unwrap_or(RECT {
            left: area.right,
            right: area.right,
            top: area.bottom,
            bottom: area.bottom,
        })
}

pub fn from_tray(window: &WebviewWindow, page: Option<&str>) -> bool {
    if !ENABLED.load(Ordering::Acquire) {
        return false;
    }
    let was_open = OPEN_ON_PRESS.swap(false, Ordering::AcqRel);
    // Navigate in place so a pinned panel keeps its position and pin state.
    if let Some(page) = page {
        if POPUP.load(Ordering::Acquire) != CLOSED && window.is_visible().unwrap_or(false) {
            let _ = window.unminimize();
            let _ = window.set_focus();
            let _ = window.emit("tray-open", page);
            return true;
        }
    } else if dismiss(window) || was_open {
        return true;
    }
    let Ok(Some(monitor)) = window.primary_monitor() else {
        return false;
    };
    let p = monitor.position();
    let bounds = RECT {
        left: p.x,
        top: p.y,
        right: p.x + monitor.size().width as i32,
        bottom: p.y + monitor.size().height as i32,
    };
    let rect = {
        let clocks = CLOCKS.lock().unwrap();
        tray_anchor(bounds, &clocks, SESSION.load(Ordering::Acquire))
    };
    if let Err(error) = popup_on_monitor(window, rect, &monitor, page.unwrap_or("today")) {
        restore(window);
        eprintln!("无法从托盘打开蚕豆：{error}");
        return false;
    }
    true
}

// Temporarily borrow the main WebView. It remains the only writer of task data.
fn popup(window: &WebviewWindow, rect: RECT) -> Result<(), String> {
    let monitor = window
        .monitor_from_point(
            (rect.left + rect.right) as f64 / 2.,
            (rect.top + rect.bottom) as f64 / 2.,
        )
        .map_err(|e| e.to_string())?
        .ok_or("找不到时钟所在显示器")?;
    popup_on_monitor(window, rect, &monitor, "today")
}

fn popup_on_monitor(
    window: &WebviewWindow,
    rect: RECT,
    monitor: &tauri::Monitor,
    page: &str,
) -> Result<(), String> {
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
        window.set_resizable(true).map_err(|e| e.to_string())?;
    }
    let area = monitor.work_area();
    let (target, size) = popup_bounds(
        RECT {
            left: area.position.x,
            top: area.position.y,
            right: area.position.x + area.size.width as i32,
            bottom: area.position.y + area.size.height as i32,
        },
        rect,
        monitor.scale_factor(),
        preferred_size(),
    );
    if window.outer_position().ok() != Some(target) {
        window.set_position(target).map_err(|e| e.to_string())?;
    }
    if window.inner_size().ok() != Some(size) {
        window.set_size(size).map_err(|e| e.to_string())?;
    }
    *OPENED_SIZE.lock().unwrap() = Some(size);
    POPUP.store(TRANSIENT, Ordering::Release);
    window
        .emit_to("main", "clock-open", page)
        .map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

// Hiding must never move the window during a compositor fade. Keep the
// desktop bounds until the user explicitly returns to desktop mode.
pub fn dismiss(window: &WebviewWindow) -> bool {
    hide_popup(window, false)
}

fn hide_popup(window: &WebviewWindow, outside: bool) -> bool {
    if !close_popup(&POPUP, outside) {
        return false;
    }
    remember_size(window);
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
    fn pin_sets_real_windows_topmost_without_moving_or_activating() {
        unsafe {
            let hwnd = CreateWindowExW(WS_EX_TOOLWINDOW, w!("STATIC"), w!("pin-test"),
                WS_POPUP, 100, 100, 420, 595, None, None, None, None).unwrap();
            let state = AtomicU8::new(TRANSIENT);
            let mut before = RECT::default();
            let mut after = RECT::default();
            GetWindowRect(hwnd, &mut before).unwrap();
            let active = GetForegroundWindow();
            assert_eq!(pin_window(&state, hwnd), Ok(true));
            assert!(!close_popup(&state, true));
            assert_ne!(GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0, 0);
            assert!(!IsWindowVisible(hwnd).as_bool());
            GetWindowRect(hwnd, &mut after).unwrap();
            assert_eq!(before, after);
            assert_eq!(active, GetForegroundWindow());
            assert_eq!(pin_window(&state, hwnd), Ok(false));
            assert!(close_popup(&state, true));
            DestroyWindow(hwnd).unwrap();
            state.store(TRANSIENT, Ordering::Release);
            assert!(pin_window(&state, hwnd).is_err());
            assert_eq!(state.load(Ordering::Acquire), TRANSIENT);
        }
    }

    #[test]
    fn popup_pin_blocks_only_outside_dismissal() {
        let state = AtomicU8::new(TRANSIENT);
        assert_eq!(toggle_pin(&state), Ok(true));
        assert!(!close_popup(&state, true));
        assert_eq!(toggle_pin(&state), Ok(false));
        assert!(close_popup(&state, true));
        assert!(toggle_pin(&state).is_err());
        state.store(TRANSIENT, Ordering::Release);
        assert_eq!(toggle_pin(&state), Ok(true));
        assert!(close_popup(&state, false));
        assert_eq!(state.load(Ordering::Acquire), CLOSED);
    }

    #[test]
    fn resized_clock_anchors_and_fits_across_monitors() {
        let (p, s) = calendar_bounds(0, 0, 2560, 1380, 1.25, (400, 520));
        assert_eq!((p.x, p.y, s.width, s.height), (2045, 715, 500, 650));
        let (p, s) = calendar_bounds(-1280, 0, 0, 640, 1.0, (400, 720));
        assert_eq!((p.x, p.y, s.width, s.height), (-412, 12, 400, 616));
    }

    #[test]
    fn matches_expanded_calendar_and_scales_with_monitor() {
        let (p, s) = calendar_bounds(0, 0, 2560, 1380, 1.25, DEFAULT_POPUP);
        assert_eq!((p.x, p.y, s.width, s.height), (2125, 770, 420, 595));
        let (p, s) = calendar_bounds(-1920, 0, 0, 1040, 1., DEFAULT_POPUP);
        assert_eq!((p.x, p.y, s.width, s.height), (-348, 552, 336, 476));
        let (p, s) = calendar_bounds(0, 0, 1280, 640, 1.5, DEFAULT_POPUP);
        assert_eq!((p.y, s.height), (18, 604));
    }
    #[test]
    #[ignore = "requires an interactive Windows desktop with the clock visible"]
    fn live_clock() {
        unsafe {
            let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap();
            let ui: IUIAutomation =
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).unwrap();
            let bars = taskbars();
            println!("Detected {} taskbar(s)", bars.len());
            let bar = bars[0];
            for _ in 0..5 {
                if find_clock(bar, Some(&ui)).is_some() {
                    break;
                }
                thread::sleep(Duration::from_millis(500));
            }
            let rect = find_clock(bar, Some(&ui)).unwrap();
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
    fn tray_uses_primary_clock_or_bottom_right_before_discovery() {
        let area = RECT {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        let rect = RECT {
            left: 1800,
            top: 1030,
            right: 1910,
            bottom: 1080,
        };
        let main = Clock {
            session: 3,
            seen: Instant::now(),
            bar: 1,
            rect,
        };
        let other = Clock {
            rect: RECT {
                left: -120,
                right: -10,
                ..rect
            },
            ..main
        };
        assert_eq!(tray_anchor(area, &[other, main], 3), rect);
        let fallback = tray_anchor(area, &[main], 4);
        assert_eq!((fallback.left, fallback.top), (1920, 1080));
        let work = RECT {
            bottom: 1030,
            ..area
        };
        assert_eq!(
            popup_bounds(work, fallback, 1.25, DEFAULT_POPUP),
            popup_bounds(work, rect, 1.25, DEFAULT_POPUP)
        );
    }

    #[test]
    fn localized_time_formats() {
        for name in [
            "Clock 1:02 PM",
            "上午9：03",
            "23:59:59",
            "12:00 AM",
            "9\u{200e}:05 PM",
            "时钟 0:00",
        ] {
            assert!(clock_name(name), "{name}");
        }
        for name in [
            "2026/12/26",
            "99:99",
            "24:00",
            "12:60",
            "1:2",
            "12:01:61",
            "Battery 90%",
        ] {
            assert!(!clock_name(name), "{name}");
        }
    }

    #[test]
    fn secondary_monitor_top_and_side_taskbars() {
        let area = RECT {
            left: -1920,
            top: 60,
            right: 0,
            bottom: 1080,
        };
        let top = RECT {
            left: -120,
            top: 0,
            right: -10,
            bottom: 60,
        };
        let (p, s) = popup_bounds(area, top, 1.25, DEFAULT_POPUP);
        assert_eq!((p.x, p.y, s.width, s.height), (-435, 75, 420, 595));
        let overlay = RECT {
            left: -120,
            top: 1020,
            right: -10,
            bottom: 1080,
        };
        let (p, s) = popup_bounds(area, overlay, 1., DEFAULT_POPUP);
        assert_eq!(p.y + s.height as i32, 1008);
        let side = RECT {
            left: -2000,
            top: 1000,
            right: -1920,
            bottom: 1060,
        };
        let (p, _) = popup_bounds(area, side, 1., DEFAULT_POPUP);
        assert_eq!((p.x, p.y), (-1908, 592));
    }

    #[test]
    fn rejects_stale_and_unrelated_targets() {
        let bar = RECT {
            left: 0,
            top: 900,
            right: 1600,
            bottom: 960,
        };
        let rect = RECT {
            left: 1480,
            right: 1580,
            ..bar
        };
        assert!(valid_rect(bar, rect));
        assert!(!valid_rect(bar, bar));
        assert!(!valid_rect(
            bar,
            RECT {
                right: 1610,
                ..rect
            }
        ));
        assert!(!valid_rect(
            bar,
            RECT {
                right: 1480,
                ..rect
            }
        ));
        let point = POINT { x: 1500, y: 925 };
        let clock = Clock {
            session: 1,
            seen: Instant::now(),
            bar: 2,
            rect,
        };
        *CLOCKS.lock().unwrap() = vec![clock];
        assert!(cached_clock(1, point).is_some());
        assert!(cached_clock(2, point).is_none());
        CLOCKS.lock().unwrap()[0].seen -= Duration::from_secs(6);
        assert!(cached_clock(1, point).is_none());
        CLOCKS.lock().unwrap().clear();
    }

    #[test]
    fn right_click_then_left_uses_only_recent_clock_in_same_session() {
        let rect = RECT {
            left: 2448,
            top: 1380,
            right: 2545,
            bottom: 1440,
        };
        let c = Clock {
            session: 4,
            seen: Instant::now(),
            bar: 1,
            rect,
        };
        let point = POINT { x: 2490, y: 1410 };
        let mut previous = Some(c);
        assert_eq!(
            context_target(previous.take(), 4, point).unwrap().rect,
            rect
        );
        assert!(context_target(previous.take(), 4, point).is_none());
        assert!(context_target(Some(c), 4, POINT { x: 2447, y: 1410 }).is_none());
        assert!(context_target(Some(c), 5, point).is_none());
        let expired = Clock {
            seen: c.seen - Duration::from_secs(6),
            ..c
        };
        assert!(context_target(Some(expired), 4, point).is_none());
    }

    #[test]
    fn hover_survives_transient_discovery_loss_without_right_click() {
        let rect = RECT {
            left: 2448,
            top: 1380,
            right: 2545,
            bottom: 1440,
        };
        let c = Clock {
            session: 4,
            seen: Instant::now(),
            bar: 1,
            rect,
        };
        let point = POINT { x: 2490, y: 1410 };
        let hover = hover_target(None, Some(c), 4, point);
        assert_eq!(hover_target(hover, None, 4, point).unwrap().rect, rect);
        assert!(hover_target(hover, None, 4, POINT { x: 2447, y: 1410 }).is_none());
        assert!(hover_target(hover, None, 5, point).is_none());
        let new = Clock { bar: 2, ..c };
        assert_eq!(hover_target(hover, Some(new), 4, point).unwrap().bar, 2);
        assert!(hover_target(None, None, 4, point).is_none());
    }

    #[test]
    fn excludes_adjacent_controls() {
        assert!(clock_name("时钟 14:57:55"));
        assert!(clock_name("时钟 14:38\n2026/12/26"));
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
