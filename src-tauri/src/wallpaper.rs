use std::path::{Path, PathBuf};

use serde::Serialize;

const CREAM: (u8, u8, u8) = (247, 243, 236);
const BORDER: (u8, u8, u8) = (229, 223, 212);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperTheme {
    pub bg_rgb: String,
    pub wallpaper_rgb: [u8; 3],
    pub accent: String,
    pub muted: String,
    pub sub_label: String,
    pub border: String,
}

fn mix(a: u8, b: u8, t: f32) -> u8 {
    (f32::from(a) + (f32::from(b) - f32::from(a)) * t).round() as u8
}

fn mix_rgb(a: (u8, u8, u8), b: (u8, u8, u8), t: f32) -> (u8, u8, u8) {
    (mix(a.0, b.0, t), mix(a.1, b.1, t), mix(a.2, b.2, t))
}

fn hex(rgb: (u8, u8, u8)) -> String {
    format!("#{:02x}{:02x}{:02x}", rgb.0, rgb.1, rgb.2)
}

fn rgb_to_hsl(r: u8, g: u8, b: u8) -> (f32, f32, f32) {
    let r = f32::from(r) / 255.0;
    let g = f32::from(g) / 255.0;
    let b = f32::from(b) / 255.0;
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    let d = max - min;
    if d < f32::EPSILON {
        return (0.0, 0.0, l);
    }
    let s = d / (1.0 - (2.0 * l - 1.0).abs());
    let h = if (max - r).abs() < f32::EPSILON {
        ((g - b) / d + if g < b { 6.0 } else { 0.0 }) / 6.0
    } else if (max - g).abs() < f32::EPSILON {
        ((b - r) / d + 2.0) / 6.0
    } else {
        ((r - g) / d + 4.0) / 6.0
    };
    (h, s, l)
}

fn hue_to_rgb(p: f32, q: f32, mut t: f32) -> f32 {
    if t < 0.0 {
        t += 1.0;
    }
    if t > 1.0 {
        t -= 1.0;
    }
    if t < 1.0 / 6.0 {
        return p + (q - p) * 6.0 * t;
    }
    if t < 1.0 / 2.0 {
        return q;
    }
    if t < 2.0 / 3.0 {
        return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
    }
    p
}

fn hsl_to_rgb(h: f32, s: f32, l: f32) -> (u8, u8, u8) {
    if s < f32::EPSILON {
        let v = (l * 255.0).round() as u8;
        return (v, v, v);
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let r = hue_to_rgb(p, q, h + 1.0 / 3.0);
    let g = hue_to_rgb(p, q, h);
    let b = hue_to_rgb(p, q, h - 1.0 / 3.0);
    (
        (r * 255.0).round() as u8,
        (g * 255.0).round() as u8,
        (b * 255.0).round() as u8,
    )
}

pub fn theme_from_average(r: u8, g: u8, b: u8) -> WallpaperTheme {
    let (h, s, _) = rgb_to_hsl(r, g, b);
    let accent_s = (s * 0.55 + 0.30).clamp(0.28, 0.72);
    let muted_s = (s * 0.25 + 0.08).clamp(0.10, 0.36);
    let accent = if s < 0.07 {
        (196, 92, 62)
    } else {
        hsl_to_rgb(h, accent_s, 0.44)
    };
    let muted = if s < 0.07 {
        (122, 116, 104)
    } else {
        hsl_to_rgb(h, muted_s, 0.46)
    };
    let sub = if s < 0.07 {
        (154, 125, 104)
    } else {
        hsl_to_rgb(h, muted_s + 0.06, 0.48)
    };
    let bg = mix_rgb(CREAM, (r, g, b), 0.16);
    let border = mix_rgb(BORDER, (r, g, b), 0.12);
    WallpaperTheme {
        bg_rgb: format!("{}, {}, {}", bg.0, bg.1, bg.2),
        wallpaper_rgb: [r, g, b],
        accent: hex(accent),
        muted: hex(muted),
        sub_label: hex(sub),
        border: hex(border),
    }
}

fn average_color(path: &Path) -> Result<(u8, u8, u8), String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let image = image::load_from_memory(&bytes)
        .or_else(|_| image::open(path))
        .map_err(|e| e.to_string())?
        .resize(48, 48, image::imageops::FilterType::Triangle)
        .to_rgb8();
    let mut r = 0u64;
    let mut g = 0u64;
    let mut b = 0u64;
    let mut n = 0u64;
    for pixel in image.pixels() {
        r += u64::from(pixel[0]);
        g += u64::from(pixel[1]);
        b += u64::from(pixel[2]);
        n += 1;
    }
    if n == 0 {
        return Err("壁纸为空".into());
    }
    Ok(((r / n) as u8, (g / n) as u8, (b / n) as u8))
}

fn transcoded_wallpaper() -> Option<PathBuf> {
    let roaming = dirs::config_dir()?;
    let path = roaming
        .join("Microsoft")
        .join("Windows")
        .join("Themes")
        .join("TranscodedWallpaper");
    path.exists().then_some(path)
}

fn file_mtime_ms(path: &Path) -> Option<u64> {
    let meta = std::fs::metadata(path).ok()?;
    let modified = meta.modified().ok()?;
    Some(
        modified
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_millis() as u64,
    )
}

fn spi_wallpaper_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{
            SystemParametersInfoW, SPI_GETDESKWALLPAPER, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
        };

        let mut buf = [0u16; 260];
        let ok = unsafe {
            SystemParametersInfoW(
                SPI_GETDESKWALLPAPER,
                buf.len() as u32,
                Some(buf.as_mut_ptr().cast()),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            )
        };
        if ok.is_err() {
            return None;
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        if len == 0 {
            return None;
        }
        let path = PathBuf::from(String::from_utf16_lossy(&buf[..len]));
        return path.exists().then_some(path);
    }
    #[cfg(not(windows))]
    {
        None
    }
}

fn wallpaper_candidates() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(path) = transcoded_wallpaper() {
        paths.push(path);
    }
    if let Some(path) = spi_wallpaper_path() {
        if !paths.iter().any(|existing| existing == &path) {
            paths.push(path);
        }
    }
    paths
}

fn desktop_wallpaper_path() -> Option<PathBuf> {
    wallpaper_candidates()
        .into_iter()
        .max_by_key(|path| file_mtime_ms(path).unwrap_or(0))
}

fn source_revision() -> u64 {
    let mut revision = 0u64;
    for path in wallpaper_candidates() {
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        let time = file_mtime_ms(&path).unwrap_or(0);
        revision ^= time.wrapping_mul(0x9E37) ^ meta.len();
        for byte in path.to_string_lossy().as_bytes() {
            revision = revision.wrapping_mul(16777619) ^ u64::from(*byte);
        }
    }
    revision
}

#[tauri::command]
pub async fn sample_wallpaper_theme() -> Option<WallpaperTheme> {
    tauri::async_runtime::spawn_blocking(read_wallpaper_theme).await.ok().flatten()
}

fn read_wallpaper_theme() -> Option<WallpaperTheme> {
    let path = desktop_wallpaper_path()?;
    let (r, g, b) = average_color(&path).ok()?;
    Some(theme_from_average(r, g, b))
}

// Reject sparse glyphs and icons before passing coarse brightness values to the UI.
#[cfg(any(windows, test))]
fn tile_gray(pixels: &mut [u8]) -> u8 {
    let middle = pixels.len() / 2;
    *pixels.select_nth_unstable(middle).1
}

// For a fully covered tile use only original nearby samples. Never propagate
// an estimate across a large gap or substitute the foreground itself.
#[cfg(any(windows, test))]
fn background_gray(tiles: &[Option<u8>; 768], key: usize) -> Option<u8> {
    if let Some(gray) = tiles[key] { return Some(gray); }
    let (x, y) = (key % 32, key / 32);
    for radius in 1..=3 {
        let mut sum = 0u32;
        let mut count = 0;
        for row in y.saturating_sub(radius)..=(y + radius).min(23) {
            for col in x.saturating_sub(radius)..=(x + radius).min(31) {
                if let Some(gray) = tiles[row * 32 + col] {
                    sum += u32::from(gray);
                    count += 1;
                }
            }
        }
        if count > 0 { return Some((sum / count) as u8); }
    }
    None
}

#[tauri::command]
pub async fn sample_desktop_backdrop(window: tauri::WebviewWindow, mask: Vec<u16>) -> Option<Vec<(f64, f64, [u8; 3])>> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{HWND, POINT, RECT};
        use windows::Win32::Graphics::Gdi::{
            BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
            GetPixel, ReleaseDC, SelectObject, CAPTUREBLT, SRCCOPY,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            GetAncestor, GetWindowRect, WindowFromPoint, GA_ROOT,
        };

        if window.label() != "main" || !window.is_visible().ok()? || window.is_minimized().ok()? {
            return None;
        }
        let hwnd = HWND(window.hwnd().ok()?.0 as _);
        let mut rect = RECT::default();
        unsafe { GetWindowRect(hwnd, &mut rect) }.ok()?;
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if width < 80 || height < 120 || width > 4096 || height > 4096 {
            return None;
        }
        if mask.len() != 32 * 24 { return None; }
        let mut tiles = [None; 32 * 24];
        let mut visible = [false; 32 * 24];
        // Copy only the composited widget area once. GetPixel then reads a memory DC,
        // avoiding a desktop round trip for each sample. Never persist the bitmap.
        unsafe {
            let screen = GetDC(HWND::default());
            if screen.0.is_null() {
                return None;
            }
            let mem = CreateCompatibleDC(screen);
            let bitmap = CreateCompatibleBitmap(screen, width, height);
            if !mem.0.is_null() && !bitmap.0.is_null() {
                let old = SelectObject(mem, bitmap);
                if !old.0.is_null() {
                    if BitBlt(mem, 0, 0, width, height, screen, rect.left, rect.top,
                        SRCCOPY | CAPTUREBLT).is_ok() {
                        for row in 0..24 {
                            for col in 0..32 {
                                let center = POINT {
                                    x: rect.left + (2 * col + 1) * width / 64,
                                    y: rect.top + (2 * row + 1) * height / 48,
                                };
                                if GetAncestor(WindowFromPoint(center), GA_ROOT) != hwnd {
                                    continue;
                                }
                                let key = (row * 32 + col) as usize;
                                visible[key] = true;
                                let mut values = [0u8; 15];
                                let mut n = 0;
                                for j in 0..5 {
                                    for i in 0..3 {
                                        if mask[key] & (1 << (j * 3 + i)) != 0 { continue; }
                                        let x = (col * 6 + i * 2 + 1) * width / 192;
                                        let y = (row * 10 + j * 2 + 1) * height / 240;
                                        let rgb = GetPixel(mem, x, y).0;
                                        if rgb != u32::MAX {
                                            let [r,g,b,_] = rgb.to_le_bytes();
                                            let energy = 0.2126 * f64::from(r).powi(2)
                                                + 0.7152 * f64::from(g).powi(2)
                                                + 0.0722 * f64::from(b).powi(2);
                                            values[n] = energy.sqrt().round() as u8;
                                            n += 1;
                                        }
                                    }
                                }
                                if n >= 3 {
                                    tiles[key] = Some(tile_gray(&mut values[..n]));
                                }
                            }
                        }
                    }
                    SelectObject(mem, old);
                }
            }
            if !bitmap.0.is_null() { let _ = DeleteObject(bitmap); }
            if !mem.0.is_null() { let _ = DeleteDC(mem); }
            ReleaseDC(HWND::default(),screen);
        }
        let mut samples = Vec::with_capacity(tiles.len());
        for (key, seen) in visible.iter().enumerate() {
            if !seen { continue; }
            if let Some(gray) = background_gray(&tiles, key) {
                let x = (key % 32) as f64 + 0.5;
                let y = (key / 32) as f64 + 0.5;
                samples.push((x / 32., y / 24., [gray; 3]));
            }
        }
        (!samples.is_empty()).then_some(samples)
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        None
    }
}

#[tauri::command]
pub async fn wallpaper_source_revision() -> u32 {
    tauri::async_runtime::spawn_blocking(|| source_revision() as u32).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn covered_tiles_use_only_nearby_background() {
        let mut tiles = [None; 768];
        tiles[31] = Some(255);
        assert_eq!(background_gray(&tiles, 32), None);
        tiles[0] = Some(70);
        tiles[64] = Some(90);
        assert_eq!(background_gray(&tiles, 32), Some(80));
        assert_eq!(background_gray(&tiles, 0), Some(70));
        assert_eq!(background_gray(&tiles, 767), None);
    }

    #[test]
    fn tile_ignores_text_on_light_and_dark_wallpaper() {
        let mut light = [170; 25];
        light[..9].fill(16);
        assert_eq!(tile_gray(&mut light), 170);
        let mut dark = [50; 25];
        dark[..9].fill(244);
        assert_eq!(tile_gray(&mut dark), 50);
    }

    #[test]
    fn gray_wallpaper_keeps_default_accent() {
        let theme = theme_from_average(128, 128, 128);
        assert_eq!(theme.accent, "#c45c3e");
    }

    #[test]
    fn blue_wallpaper_tints_accent() {
        let theme = theme_from_average(60, 110, 180);
        assert_ne!(theme.accent, "#c45c3e");
        assert!(theme.bg_rgb.starts_with("2"));
    }
}
