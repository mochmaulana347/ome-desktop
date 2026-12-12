use base64::{engine::general_purpose::STANDARD, Engine};
use std::fs;
use std::path::PathBuf;
use tauri::{WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn set_always_on_top(window: tauri::WebviewWindow, on: bool) -> Result<(), String> {
    window
        .set_always_on_top(on)
        .map_err(|e| format!("Gagal always-on-top: {e}"))
}

#[tauri::command]
fn save_screenshot(data: String) -> Result<String, String> {
    let bytes = STANDARD
        .decode(data)
        .map_err(|e| format!("Data gambar rusak: {e}"))?;
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".into());
    let folder = PathBuf::from(home).join("Pictures").join("OmeHelper");
    fs::create_dir_all(&folder)
        .map_err(|e| format!("Tidak bisa membuat folder {}: {e}", folder.display()))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let path = folder.join(format!("saya-{stamp}.png"));
    fs::write(&path, bytes).map_err(|e| format!("Tidak bisa menulis {}: {e}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![set_always_on_top, save_screenshot])
        .setup(|app| {
            let url: tauri::Url = "https://ome.tv".parse().expect("URL ome.tv valid");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Ome Helper")
                .inner_size(1280.0, 820.0)
                .min_inner_size(900.0, 600.0)
                .center()
                .initialization_script(include_str!("helper.js"))
                // WebView2: izinkan prompt media tampil/diterima untuk kamera+mic.
                // --use-fake-ui-for-media-stream hanya melewati dialog izin bawaan
                // Chromium; perangkatnya tetap kamera/mikrofon asli, dan izin
                // Windows (Settings > Privacy > Camera/Microphone) tetap berlaku.
                .additional_browser_args(
                    "--use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required",
                )
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("gagal menjalankan Ome Helper");
}
