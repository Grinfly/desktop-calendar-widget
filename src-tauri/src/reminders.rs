use serde::{Deserialize, Serialize};
use std::{
    sync::Mutex,
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

#[derive(Clone, Serialize, Deserialize, PartialEq)]
pub struct Alarm {
    id: String,
    title: String,
    at: u64,
    level: String,
    sound: String,
    snooze: u32,
    fullscreen: bool,
    repeat: bool,
}

#[derive(Default)]
struct Schedule {
    jobs: Vec<Alarm>,
    preview: Option<Alarm>,
    active: Option<Active>,
    warm: bool,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn next_due(jobs: &[Alarm], time: u64, busy: bool) -> Option<Alarm> {
    jobs.iter()
        .filter(|j| j.at <= time && (!busy || j.fullscreen))
        .min_by_key(|j| j.at)
        .cloned()
}

#[cfg(windows)]
fn fullscreen() -> bool {
    #[link(name = "shell32")]
    extern "system" {
        fn SHQueryUserNotificationState(state: *mut i32) -> i32;
    }
    let mut state = 0;
    unsafe { SHQueryUserNotificationState(&mut state) == 0 && matches!(state, 2 | 3 | 4) }
}
#[cfg(not(windows))]
fn fullscreen() -> bool {
    false
}

#[tauri::command]
pub fn sync_reminders(window: WebviewWindow, jobs: Vec<Alarm>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅主窗口可修改提醒".into());
    }
    window.state::<Mutex<Schedule>>().lock().unwrap().jobs = jobs;
    window.state::<Wake>().0.unpark();
    Ok(())
}

#[tauri::command]
pub fn preview_reminder(window: WebviewWindow, job: Alarm) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请从长期待办试发".into());
    }
    let state = window.state::<Mutex<Schedule>>();
    let mut s = state.lock().unwrap();
    if s.active.is_some() || s.preview.is_some() {
        return Err("请先处理当前提醒".into());
    }
    s.preview = Some(job);
    drop(s);
    window.state::<Wake>().0.unpark();
    Ok(())
}

pub const LABEL: &str = "reminder-popup";

struct Active {
    alarm: Alarm,
    preview: bool,
    serial: u64,
    pending: Option<Instant>,
}

struct Wake(thread::Thread);

#[tauri::command]
pub fn prepare_reminder(window: WebviewWindow) {
    if window.label() == "main" {
        window.state::<Mutex<Schedule>>().lock().unwrap().warm = true;
        window.state::<Wake>().0.unpark();
    }
}

#[tauri::command]
pub fn read_reminder(window: WebviewWindow) -> Option<(Alarm, bool, u64)> {
    if window.label() != LABEL {
        return None;
    }
    let state = window.state::<Mutex<Schedule>>();
    let s = state.lock().unwrap();
    s.active
        .as_ref()
        .map(|a| (a.alarm.clone(), a.preview, a.serial))
}

fn finish(app: &AppHandle, serial: Option<u64>, action: &str) -> Result<(), String> {
    let state = app.state::<Mutex<Schedule>>();
    let mut s = state.lock().unwrap();
    let Some(active) = s.active.as_ref() else {
        return Ok(());
    };
    if serial.is_some_and(|id| id != active.serial) {
        return Ok(());
    }
    if !active.preview {
        let alarm = active.alarm.clone();
        app.emit_to("main", "reminder-action", (&alarm.id, alarm.at, action))
            .map_err(|e| e.to_string())?;
        s.jobs.retain(|j| j.id != alarm.id || j.at != alarm.at);
    }
    s.active = None;
    drop(s);
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.hide();
        let _ = w.eval("window.dispatchEvent(new Event('refresh-reminder'))");
    }
    app.state::<Wake>().0.unpark();
    Ok(())
}

#[tauri::command]
pub fn resolve_reminder(window: WebviewWindow, action: String, serial: u64) -> Result<(), String> {
    if window.label() != LABEL || !matches!(action.as_str(), "done" | "skip" | "later") {
        return Err("无效操作".into());
    }
    finish(window.app_handle(), Some(serial), &action)
}

pub fn close(window: &tauri::Window) {
    let _ = finish(window.app_handle(), None, "skip");
}

fn prepare(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("reminder.html".into()))
        .title("蚕豆 · 到点提醒")
        .visible(false)
        .focused(false)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .inner_size(560., 286.)
        .build()
}

// Only show a fully populated view. A late acknowledgement cannot show an old job.
#[tauri::command]
pub fn reminder_ready(window: WebviewWindow, serial: u64) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("无效窗口".into());
    }
    let state = window.state::<Mutex<Schedule>>();
    let alarm = {
        let mut s = state.lock().unwrap();
        let Some(active) = s
            .active
            .as_mut()
            .filter(|a| a.serial == serial && a.pending.is_some())
        else {
            return Ok(());
        };
        active.pending = None;
        active.alarm.clone()
    };
    if let Err(e) = show(&window, &alarm) {
        let mut s = state.lock().unwrap();
        if let Some(a) = s.active.as_mut().filter(|a| a.serial == serial) {
            a.pending = Some(Instant::now());
        }
        return Err(e.to_string());
    }
    play(alarm.sound);
    Ok(())
}

fn show(w: &WebviewWindow, alarm: &Alarm) -> tauri::Result<()> {
    let (width, height) = match alarm.level.as_str() {
        "light" => (340., 154.),
        "banner" => (452., 188.),
        _ => (560., 286.),
    };
    w.set_size(tauri::LogicalSize::new(width, height))?;
    if let Some(m) = w.primary_monitor()? {
        let area = m.work_area();
        let size = w.outer_size()?;
        let dx = area.size.width.saturating_sub(size.width) as i32;
        let dy = area.size.height.saturating_sub(size.height) as i32;
        let (x, y) = match alarm.level.as_str() {
            "light" => ((dx - 18).max(0), (dy - 18).max(0)),
            "banner" => (dx / 2, 20.min(dy)),
            _ => (dx / 2, dy / 2),
        };
        w.set_position(PhysicalPosition::new(
            area.position.x + x,
            area.position.y + y,
        ))?;
    }
    w.show()?;
    if alarm.level == "strong" {
        let _ = w.set_focus();
    }
    Ok(())
}

pub fn start(app: &AppHandle) {
    app.manage(Mutex::new(Schedule::default()));
    let handle = app.clone();
    let worker = thread::spawn(move || {
        let app = handle;
        let state = app.state::<Mutex<Schedule>>();
        let mut serial = 0u64;
        let mut last_use = None;
        loop {
            // unpark retains an early wakeup even if the worker is still building the WebView.
            thread::park_timeout(Duration::from_secs(1));
            let mut s = state.lock().unwrap();
            if let Some(active) = &s.active {
                let expired = active
                    .pending
                    .is_some_and(|t| t.elapsed() > Duration::from_secs(6));
                if expired || (!active.preview && !s.jobs.contains(&active.alarm)) {
                    s.active = None;
                    drop(s);
                    if let Some(w) = app.get_webview_window(LABEL) {
                        let _ = w.destroy();
                    }
                    last_use = None;
                } else {
                    last_use = Some(Instant::now());
                }
                continue;
            }
            let time = now();
            let next = s.preview.take().map(|a| (a, true)).or_else(|| {
                if !s.jobs.iter().any(|j| j.at <= time) {
                    return None;
                }
                next_due(&s.jobs, time, fullscreen()).map(|a| (a, false))
            });
            let warm = std::mem::take(&mut s.warm);
            let Some((alarm, preview)) = next else {
                drop(s);
                if warm {
                    if prepare(&app).is_ok() {
                        last_use = Some(Instant::now());
                    }
                } else if last_use.is_some_and(|t| t.elapsed() > Duration::from_secs(120)) {
                    if let Some(w) = app.get_webview_window(LABEL) {
                        let _ = w.destroy();
                    }
                    last_use = None;
                }
                continue;
            };
            serial += 1;
            s.active = Some(Active {
                alarm,
                preview,
                serial,
                pending: Some(Instant::now()),
            });
            drop(s);
            last_use = Some(Instant::now());
            // A new window also reads the current job on mount, before it receives any events.
            if let Err(e) = prepare(&app)
                .and_then(|w| w.eval("window.dispatchEvent(new Event('refresh-reminder'))"))
            {
                eprintln!("无法显示提醒: {e}");
                state.lock().unwrap().active = None;
                if let Some(w) = app.get_webview_window(LABEL) {
                    let _ = w.destroy();
                }
            }
        }
    });
    app.manage(Wake(worker.thread().clone()));
}

#[tauri::command]
pub fn preview_tone(window: WebviewWindow, sound: String) {
    if window.label() == "main" {
        play(sound);
    }
}

#[cfg(not(windows))]
fn play(_: String) {}

#[cfg(windows)]
fn play(sound: String) {
    let (hz, decay, harmonic) = match sound.as_str() {
        "clear" => (1046.5, 5.0, 0.22),
        "soft" => (523.25, 4.0, 0.05),
        "drop" => (740., 9., 0.15),
        "bell" => (784., 3.4, 0.36),
        _ => return,
    };
    thread::spawn(move || {
        #[link(name = "winmm")]
        extern "system" {
            fn PlaySoundW(data: *const u8, module: usize, flags: u32) -> i32;
        }
        // A short synthesized notification tone. Synchronous playback keeps the buffer alive.
        let mut wav = Vec::from(*b"RIFF");
        wav.extend(44136u32.to_le_bytes());
        wav.extend(b"WAVEfmt ");
        for n in [16u32, 65537, 22050, 44100, 1048578] {
            wav.extend(n.to_le_bytes());
        }
        wav.extend(b"data");
        wav.extend(44100u32.to_le_bytes());
        for i in 0..22050 {
            let t = i as f64 / 22050.;
            let phase =
                std::f64::consts::TAU * hz * t * if sound == "drop" { 1.0 + 1.6 * t } else { 1.0 };
            let envelope = (t * 180.).min(1.) * (-decay * t).exp() * ((1. - t) * 32.).min(1.);
            let value = (phase.sin() + harmonic * (phase * 2.04).sin()) * envelope;
            wav.extend(((value * 9200.) as i16).to_le_bytes());
        }
        unsafe {
            PlaySoundW(wav.as_ptr(), 0, 0x0004 | 0x0002);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn order_and_fullscreen_deferral() {
        let mut a = Alarm {
            id: "a".into(),
            title: "test".into(),
            at: 20,
            level: "strong".into(),
            sound: "none".into(),
            snooze: 10,
            fullscreen: false,
            repeat: false,
        };
        let mut jobs = vec![a.clone()];
        assert!(next_due(&jobs, 19, false).is_none());
        assert!(next_due(&jobs, 20, true).is_none());
        a.at = 30;
        a.fullscreen = true;
        jobs.push(a);
        assert_eq!(next_due(&jobs, 31, true).unwrap().at, 30);
        assert_eq!(next_due(&jobs, 31, false).unwrap().at, 20);
    }
}
