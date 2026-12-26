//! Native preview timing test. Uses a hidden main window, synthetic tasks and no sound.
#[path = "../src/reminders.rs"]
mod reminders;
use std::{
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;
fn main() {
    let mut context = tauri::generate_context!();
    let config = &mut context.config_mut().app.windows[0];
    config.url = tauri::WebviewUrl::App("reminder.html".into());
    config.visible = false;
    tauri::Builder::default().invoke_handler(tauri::generate_handler![reminders::reminder_ready,reminders::read_reminder,reminders::resolve_reminder])
    .setup(|app|{
        reminders::start(app.handle());
        let main=app.get_webview_window("main").unwrap();
        let handle=app.handle().clone();
        thread::spawn(move||{
            reminders::prepare_reminder(main.clone());
            thread::sleep(Duration::from_millis(1400));
            for (i,level) in ["strong","banner","light","strong"].iter().enumerate(){
                let label=reminders::LABEL;
                let title=format!("试发测速 {} · 自动关闭",i+1);
                let job=serde_json::from_value(serde_json::json!({"id":"test","at":1000,"title":title,"level":level,"sound":"none","snooze":10,"fullscreen":true,"repeat":false})).unwrap();
                let t=Instant::now();
                if let Err(e)=reminders::preview_reminder(main.clone(),job){eprintln!("{e}");handle.exit(3);return;}
                let mut shown=None;
                loop {
                    thread::sleep(Duration::from_millis(10));
                    if let Some(w)=handle.get_webview_window(label).filter(|w|w.is_visible().unwrap_or(false)){
                        shown.get_or_insert(t.elapsed());
                        let _=w.eval(format!(r#"if(document.querySelector('.alarm-popup.{level} strong')?.textContent==='{title}') document.querySelector('.alarm-popup header button').click()"#));
                    }else if let Some(visible)=shown{
                        println!("{level}: visible {visible:?}, content confirmed and dismissed {:?}",t.elapsed());
                        break;
                    }
                    if t.elapsed()>Duration::from_secs(12){eprintln!("Timeout: {level}, visible {shown:?}");handle.exit(4);return;}
                }
                thread::sleep(Duration::from_millis(150));
            }
            handle.exit(0);
        });
        Ok(())
    }).run(context).unwrap();
}
