use std::fs;
use std::path::PathBuf;

pub fn app_data_dir() -> Result<PathBuf, String> {
    let base = dirs::data_dir().ok_or("无法获取 AppData 目录")?;
    let dir = base.join("desktop-calendar-widget");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn data_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("data.json"))
}

pub fn default_data_json() -> String {
    r#"{
  "tasks": {},
  "settings": {
    "pinMode": "floating",
    "position": { "x": 120, "y": 80 },
    "size": { "width": 300, "height": 360 },
    "lastView": "calendar",
    "selectedDate": ""
  }
}"#
    .to_string()
}

fn validate(raw: &str) -> Result<(), String> {
    let data: serde_json::Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let tasks = data["tasks"].as_object().ok_or("缺少待办列表")?;
    let valid_list = |list: &serde_json::Value| {
        list.as_array().is_some_and(|items| {
            items.iter().all(|t| {
                t["id"].is_string()
                    && t["title"].is_string()
                    && t["done"].is_boolean()
                    && t.get("note").is_none_or(|v| v.is_string())
                    && t.get("noteImages").is_none_or(|v| {
                        v.as_array()
                            .is_some_and(|a| a.iter().all(|i| i.is_string()))
                    })
            })
        })
    };
    if !data["settings"].is_object()
        || !tasks.values().all(valid_list)
        || !data.get("longTermTasks").is_none_or(valid_list)
        || !data.get("monthSummaries").is_none_or(|v| {
            v.as_object()
                .is_some_and(|m| m.values().all(|s| s.is_string()))
        })
    {
        return Err("数据格式异常，已停止写入".into());
    }
    Ok(())
}

fn read_checked(path: &std::path::Path) -> Result<String, String> {
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    validate(&raw)?;
    Ok(raw)
}

pub fn load_data() -> Result<String, String> {
    let path = data_path()?;
    if !path.try_exists().map_err(|e| e.to_string())?
        && !path
            .with_extension("json.bak")
            .try_exists()
            .map_err(|e| e.to_string())?
    {
        return Ok(default_data_json());
    }
    read_checked(&path)
}

// All calls run under DATA_WRITES. Rename only after the complete, validated
// file is synced on the same volume. Keep a separate last-known-good copy.
pub(crate) fn replace_file(path: &std::path::Path, raw: &str) -> Result<(), String> {
    use std::io::Write;
    let temp = path.with_extension("writing");
    let mut file = fs::File::create(&temp).map_err(|e| e.to_string())?;
    file.write_all(raw.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())?;
    drop(file);
    fs::rename(temp, path).map_err(|e| e.to_string())
}

fn save_at(path: &std::path::Path, json: &str) -> Result<(), String> {
    validate(json)?;
    let backup = path.with_extension("json.bak");
    if path.try_exists().map_err(|e| e.to_string())? {
        let previous = read_checked(path)?;
        if previous == json {
            return Ok(());
        }
        replace_file(&backup, &previous)?;
    } else if backup.try_exists().map_err(|e| e.to_string())? {
        return Err("主文件缺失，请先恢复备份".into());
    } else {
        replace_file(&backup, json)?;
    }
    replace_file(path, json)
}

pub fn save_data(json: String) -> Result<(), String> {
    save_at(&data_path()?, &json)
}

fn recover_at(path: &std::path::Path) -> Result<(), String> {
    let backup = read_checked(&path.with_extension("json.bak"))?;
    if path.try_exists().map_err(|e| e.to_string())? {
        let bytes = fs::read(path).map_err(|e| e.to_string())?;
        if std::str::from_utf8(&bytes).is_ok_and(|text| validate(text).is_ok()) {
            return Err("主文件可读取，请重试加载".into());
        }
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        fs::copy(path, path.with_extension(format!("damaged-{stamp}")))
            .map_err(|e| e.to_string())?;
    }
    replace_file(path, &backup)
}

#[tauri::command]
pub fn recover_data() -> Result<(), String> {
    let _guard = crate::DATA_WRITES.lock().map_err(|e| e.to_string())?;
    recover_at(&data_path()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protects_damaged_data_and_restores_valid_backup() {
        let dir = std::env::temp_dir().join(format!(
            "cando-data-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("data.json");
        let original = default_data_json();
        save_at(&path, &original).unwrap();
        save_at(&path, &original.replace("floating", "normal")).unwrap();
        assert!(save_at(&path, "{}").is_err());
        fs::write(&path, "{broken").unwrap();
        assert!(save_at(&path, &original).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{broken");
        recover_at(&path).unwrap();
        assert_eq!(read_checked(&path).unwrap(), original);
        assert!(recover_at(&path).is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 3);
        fs::remove_dir_all(dir).unwrap();
    }
}

#[tauri::command]
pub fn export_task_backup(
    window: tauri::WebviewWindow,
    json: String,
    file_name: String,
) -> Result<bool, String> {
    let Some(path) = rfd::FileDialog::new()
        .set_parent(&window)
        .set_title("导出待办备份")
        .set_file_name(&file_name)
        .add_filter("JSON 文件", &["json"])
        .save_file()
    else {
        return Ok(false);
    };

    let live_data = data_path()?;
    if path == live_data
        || path
            .canonicalize()
            .ok()
            .zip(live_data.canonicalize().ok())
            .is_some_and(|(backup, live)| backup == live)
    {
        return Err("请选择其他位置，不能覆盖应用的数据文件".into());
    }
    fs::write(path, json).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn read_task_backup(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let Some(path) = rfd::FileDialog::new()
        .set_parent(&window)
        .set_title("导入待办备份")
        .add_filter("JSON 文件", &["json"])
        .pick_file()
    else {
        return Ok(None);
    };
    fs::read_to_string(path)
        .map(Some)
        .map_err(|e| e.to_string())
}
