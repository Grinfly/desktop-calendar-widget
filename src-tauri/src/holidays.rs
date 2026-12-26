use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::storage;

#[derive(Debug, Default, Serialize, Deserialize)]
struct HolidayCache {
    fetched_on: String,
    days: HashMap<String, String>,
}

#[derive(Debug, Deserialize)]
struct YearFile {
    #[serde(default)]
    days: Vec<YearDay>,
}

#[derive(Debug, Deserialize)]
struct YearDay {
    date: String,
    #[serde(rename = "isOffDay")]
    is_off_day: bool,
}

fn cache_path() -> Result<PathBuf, String> {
    Ok(storage::app_data_dir()?.join("holidays.json"))
}

fn read_cache() -> HolidayCache {
    let Ok(path) = cache_path() else {
        return HolidayCache::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return HolidayCache::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn write_cache(cache: &HolidayCache) {
    let Ok(path) = cache_path() else {
        return;
    };
    if let Ok(raw) = serde_json::to_string_pretty(cache) {
        let _ = fs::write(path, raw);
    }
}

fn years_around(today: &str) -> Vec<i32> {
    let year = today
        .get(..4)
        .and_then(|value| value.parse::<i32>().ok())
        .unwrap_or(2026);
    vec![year - 1, year, year + 1]
}

fn fetch_year(year: i32) -> Result<Vec<YearDay>, String> {
    let urls = [
        format!("https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json"),
        format!("https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/{year}.json"),
    ];
    let mut last_error = "无法获取节假日数据".to_string();
    for url in urls {
        match ureq::get(&url)
            .set("User-Agent", "CanDo/0.1.6")
            .timeout(Duration::from_secs(8))
            .call()
        {
            Ok(response) => {
                let file: YearFile = response.into_json().map_err(|error| error.to_string())?;
                return Ok(file.days);
            }
            Err(error) => last_error = error.to_string(),
        }
    }
    Err(last_error)
}

fn update_years(
    today: &str,
    mut cache: HolidayCache,
    fetch: impl Fn(i32) -> Result<Vec<YearDay>, String>,
) -> (HolidayCache, usize) {
    let years = years_around(today);
    let mut updated = 0;
    for year in &years {
        let Ok(items) = fetch(*year) else { continue };
        if items.is_empty() {
            continue;
        }
        let prefix = format!("{year}-");
        cache.days.retain(|date, _| !date.starts_with(&prefix));
        for item in items {
            let badge = if item.is_off_day { "rest" } else { "work" };
            cache.days.insert(item.date, badge.to_string());
        }
        updated += 1;
    }
    if updated > 0 {
        cache.fetched_on = today.to_string();
        cache.days.retain(|date, _| {
            date.get(..4)
                .and_then(|year| year.parse().ok())
                .is_some_and(|y| years.contains(&y))
        });
    }
    (cache, updated)
}

fn refresh(today: &str, previous: HolidayCache) -> HolidayCache {
    let (cache, updated) = update_years(today, previous, fetch_year);
    if updated < 3 {
        crate::startup_issue("holiday-refresh-incomplete");
    }
    if updated > 0 {
        write_cache(&cache);
    }
    cache
}

#[tauri::command]
pub async fn cached_work_rest_days() -> HashMap<String, String> {
    tauri::async_runtime::spawn_blocking(|| read_cache().days)
        .await
        .unwrap_or_default()
}

// A cold cache can require several HTTP timeouts. Never wait on the WebView thread.
#[tauri::command]
pub async fn load_work_rest_days(today: String) -> HashMap<String, String> {
    tauri::async_runtime::spawn_blocking(move || load_days(today))
        .await
        .unwrap_or_default()
}

fn load_days(today: String) -> HashMap<String, String> {
    if today.len() < 10 {
        return HashMap::new();
    }
    let cache = read_cache();
    if cache.fetched_on == today && !cache.days.is_empty() {
        return cache.days;
    }
    refresh(&today, cache).days
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_keeps_last_cache_and_allows_retry() {
        let cache = HolidayCache {
            fetched_on: "2026-01-01".into(),
            days: HashMap::from([("2026-05-01".into(), "rest".into())]),
        };
        let (result, updated) = update_years("2026-01-02", cache, |_| Err("offline".into()));
        assert_eq!(updated, 0);
        assert_eq!(result.fetched_on, "2026-01-01");
        assert_eq!(result.days["2026-05-01"], "rest");
    }

    #[test]
    fn partial_refresh_replaces_only_successful_years() {
        let mut cache = HolidayCache::default();
        cache.days.insert("2025-01-01".into(), "rest".into());
        cache.days.insert("2026-01-03".into(), "work".into());
        let (result, updated) = update_years("2026-01-02", cache, |year| {
            if year == 2026 {
                Ok(vec![YearDay {
                    date: "2026-01-01".into(),
                    is_off_day: true,
                }])
            } else {
                Err("unavailable".into())
            }
        });
        assert_eq!(updated, 1);
        assert_eq!(result.fetched_on, "2026-01-02");
        assert_eq!(result.days["2025-01-01"], "rest");
        assert_eq!(result.days["2026-01-01"], "rest");
        assert!(!result.days.contains_key("2026-01-03"));
    }

    #[test]
    fn parses_off_and_work_days() {
        let file: YearFile = serde_json::from_str(
            r#"{"days":[{"name":"国庆节","date":"2026-10-01","isOffDay":true},{"name":"国庆节","date":"2026-09-20","isOffDay":false}]}"#,
        )
        .unwrap();
        assert!(file.days[0].is_off_day);
        assert!(!file.days[1].is_off_day);
    }
}
