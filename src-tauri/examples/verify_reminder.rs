//! Native smoke test, run with --features tauri/custom-protocol after npm run build.
//! Uses only a hidden test WebView, never opens the user's data store.
#[path = "../src/reminders.rs"]
mod reminders;
use std::{
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{Listener, Manager};

fn main() {
    let mut context = tauri::generate_context!();
    let config = &mut context.config_mut().app.windows[0];
    config.url = tauri::WebviewUrl::App("reminder.html".into());
    config.visible = false;
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![reminders::reminder_ready,reminders::read_reminder,reminders::resolve_reminder])
        .setup(|app| {
            reminders::start(app.handle());
            let main = app.get_webview_window("main").unwrap();
            let handle = app.handle().clone();
            let (tx,rx) = std::sync::mpsc::channel();
            main.listen("reminder-action",move |e| {let _ = tx.send(e.payload().to_string());});
            thread::spawn(move || {
                let at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64 + 2200;
                let alarm = serde_json::from_value(serde_json::json!({
                    "at":at,"id":"test","title":"蚕豆提醒测试 · 自动关闭","level":"strong","sound":"none",
                    "snooze":10,"fullscreen":true,"repeat":true
                })).unwrap();
                reminders::sync_reminders(main.clone(),vec![alarm]).unwrap();
                thread::sleep(Duration::from_millis(1400));
                if handle.get_webview_window(reminders::LABEL).is_some() {handle.exit(2);return;}
                for _ in 0..50 {
                    thread::sleep(Duration::from_millis(200));
                    if let Some(w)=handle.get_webview_window(reminders::LABEL) {
                        if w.is_visible().unwrap_or(false) && !main.is_visible().unwrap_or(true) {
                            let _ = w.eval(r#"if(document.querySelector('.alarm-popup.strong strong')?.textContent.includes('自动关闭')) document.querySelector('.alarm-popup footer button').click()"#);
                        }
                    }
                    if let Ok(msg)=rx.try_recv() {
                        println!("Hidden main, native reminder response: {msg}");
                        let ok = msg == serde_json::json!(["test",at,"later"]).to_string();
                        handle.exit(if ok {0} else {3});
                        return;
                    }
                }
                eprintln!("Native reminder timeout");
                handle.exit(4);
            });
            Ok(())
        }).run(context).unwrap();
}
