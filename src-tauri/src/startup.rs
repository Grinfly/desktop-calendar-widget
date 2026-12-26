#[cfg(windows)]
mod windows_startup {
    use std::{io, path::Path};
    use winreg::{
        enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE},
        RegKey,
    };

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const NAME: &str = "CanDo.CalendarWidget";

    fn command(path: &Path) -> Result<String, String> {
        let path = path.to_str().ok_or("无法读取蚕豆路径")?;
        Ok(format!(r#""{path}""#))
    }

    fn read(key: &RegKey) -> io::Result<Option<String>> {
        match key.get_value(NAME) {
            Ok(value) => Ok(Some(value)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    fn configure(key: &RegKey, exe: &str, enabled: Option<bool>) -> io::Result<bool> {
        let current = read(key)?;
        let matches = current
            .as_deref()
            .is_some_and(|v| v.eq_ignore_ascii_case(exe));
        match enabled {
            Some(true) if !matches => key.set_value(NAME, &exe)?,
            Some(false) if matches => key.delete_value(NAME)?,
            _ => return Ok(matches),
        }
        Ok(read(key)?.is_some_and(|v| v.eq_ignore_ascii_case(exe)))
    }

    pub fn apply(enabled: Option<bool>) -> Result<bool, String> {
        let path = std::env::current_exe().map_err(|_| "无法获取应用路径")?;
        let exe = command(&path)?;
        if enabled == Some(true) && exe.encode_utf16().count() >= 260 {
            return Err("应用路径过长，请将蚕豆安装到较短的路径".into());
        }
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let access = if enabled.is_some() {
            KEY_READ | KEY_SET_VALUE
        } else {
            KEY_READ
        };
        let key = match user.open_subkey_with_flags(RUN, access) {
            Ok(key) => key,
            Err(e) if e.kind() == io::ErrorKind::NotFound && enabled != Some(true) => {
                return Ok(false)
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                user.create_subkey(RUN)
                    .map_err(|_| "无法创建 Windows 启动项")?
                    .0
            }
            Err(_) => return Err("无法访问 Windows 启动项，请检查系统权限".into()),
        };
        configure(&key, &exe, enabled).map_err(|_| "读写开机自启设置失败，请检查系统权限".into())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn startup_round_trip_in_isolated_key() {
            let root = RegKey::predef(HKEY_CURRENT_USER);
            let name = format!(
                r"Software\CanDoTest-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            );
            let (key, _) = root.create_subkey(&name).unwrap();
            let path = command(Path::new(r"C:\My Apps\蚕豆.exe")).unwrap();
            assert_eq!(path, r#""C:\My Apps\蚕豆.exe""#);
            assert!(!configure(&key, &path, None).unwrap());
            assert!(configure(&key, &path, Some(true)).unwrap());
            assert!(configure(&key, &path, None).unwrap());
            assert!(!configure(&key, "other", Some(false)).unwrap());
            assert!(configure(&key, &path, None).unwrap());
            assert!(!configure(&key, &path, Some(false)).unwrap());
            assert!(read(&key).unwrap().is_none());
            drop(key);
            root.delete_subkey(&name).unwrap();
        }
    }
}

#[tauri::command]
pub fn startup_setting(
    window: tauri::WebviewWindow,
    enabled: Option<bool>,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("请从蚕豆设置中操作".into());
    }
    #[cfg(windows)]
    {
        windows_startup::apply(enabled)
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("仅 Windows 支持开机自启".into())
    }
}
