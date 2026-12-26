use crate::storage::{app_data_dir, replace_file};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use std::io::{Cursor, Read};
use tauri::WebviewWindow;

fn path(window: &WebviewWindow) -> Result<std::path::PathBuf, String> {
    if window.label() != "main" {
        return Err("仅主窗口可以管理背景".into());
    }
    Ok(app_data_dir()?.join("custom-background.txt"))
}

fn prepare(bytes: Vec<u8>) -> Result<String, String> {
    let invalid = "图片损坏或格式不支持";
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| invalid)?;
    if !matches!(
        reader.format(),
        Some(ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP | ImageFormat::Bmp)
    ) {
        return Err(invalid.into());
    }
    let mut decoder = reader.into_decoder().map_err(|_| invalid)?;
    let (w, h) = decoder.dimensions();
    if w as u64 * h as u64 > 40_000_000 || decoder.total_bytes() > 180_000_000 {
        return Err("图片分辨率过高，请缩小后重试".into());
    }
    let orientation = decoder.orientation().ok();
    let mut img = DynamicImage::from_decoder(decoder).map_err(|_| invalid)?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }
    if w.max(h) > 1920 {
        img = img.thumbnail(1920, 1920);
    }
    let mut out = Vec::new();
    let mime = if img.color().has_alpha() {
        img.to_rgba8()
            .write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
            .map_err(|_| invalid)?;
        "png"
    } else {
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 88)
            .encode_image(&img.to_rgb8())
            .map_err(|_| invalid)?;
        "jpeg"
    };
    Ok(format!("data:image/{mime};base64,{}", STANDARD.encode(out)))
}

#[tauri::command]
pub async fn pick_background(window: WebviewWindow) -> Result<Option<String>, String> {
    let dest = path(&window)?;
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("背景图片", &["jpg", "jpeg", "png", "webp", "bmp"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        const MAX: u64 = 20 * 1024 * 1024;
        let mut bytes = Vec::new();
        std::fs::File::open(file.path())
            .and_then(|f| f.take(MAX + 1).read_to_end(&mut bytes))
            .map_err(|_| "无法读取所选图片")?;
        if bytes.len() as u64 > MAX {
            return Err("请选择不超过 20 MB 的图片".into());
        }
        let src = prepare(bytes)?;
        replace_file(&dest, &src)?;
        Ok(Some(src))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn load_background(window: WebviewWindow) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path(&window)?) {
        Ok(s)
            if s.starts_with("data:image/jpeg;base64,")
                || s.starts_with("data:image/png;base64,") =>
        {
            Ok(Some(s))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err("背景读取失败，请重新选择图片".into()),
    }
}

#[tauri::command]
pub async fn clear_background(window: WebviewWindow) -> Result<(), String> {
    match std::fs::remove_file(path(&window)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err("无法移除背景".into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn background_formats_and_bounds() {
        assert!(prepare(vec![0; 16]).is_err());
        for img in [
            DynamicImage::new_rgb8(2000, 100),
            DynamicImage::new_rgba8(2000, 100),
        ] {
            let mut input = Cursor::new(Vec::new());
            img.write_to(&mut input, ImageFormat::Png).unwrap();
            let src = prepare(input.into_inner()).unwrap();
            let bytes = STANDARD.decode(src.split_once(',').unwrap().1).unwrap();
            let output = image::load_from_memory(&bytes).unwrap();
            assert_eq!(output.width(), 1920);
            assert_eq!(output.color().has_alpha(), img.color().has_alpha());
        }
    }
}
