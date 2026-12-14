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
fn minimize_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| format!("Gagal minimize: {e}"))
}

#[tauri::command]
fn reset_session(window: tauri::WebviewWindow) -> Result<(), String> {
    // Bersihkan cookie/cache/data situs webview (seperti Clear browsing data
    // di Chrome), lalu muat ulang aplikasi OmeTV dari keadaan bersih.
    window
        .clear_all_browsing_data()
        .map_err(|e| format!("Gagal reset sesi: {e}"))?;
    let url: tauri::Url = "https://ome.tv/".parse().expect("URL ome.tv valid");
    window
        .navigate(url)
        .map_err(|e| format!("Gagal memuat ulang: {e}"))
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
        .invoke_handler(tauri::generate_handler![set_always_on_top, save_screenshot, reset_session, minimize_window])
        .setup(|app| {
            let url: tauri::Url = "https://ome.tv/".parse().expect("URL ome.tv valid");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Ome Helper")
                .inner_size(1280.0, 820.0)
                .min_inner_size(900.0, 600.0)
                .center()
                // UA desktop Chrome Windows yang mutakhir. Tanpa ini WebView2
                // mentah terdeteksi ome.tv sebagai perangkat mobile/bot dan
                // disajikan landing page install aplikasi, bukan video chat.
                // Terverifikasi: UA desktop -> 200 app, UA mobile -> 301 m.ome.tv.
                .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36")
                .initialization_script(include_str!("helper.js"))
                // WebView2: izinkan prompt media tampil/diterima untuk kamera+mic.
                // --use-fake-ui-for-media-stream hanya melewati dialog izin bawaan
                // Chromium; perangkatnya tetap kamera/mikrofon asli, dan izin
                // Windows (Settings > Privacy > Camera/Microphone) tetap berlaku.
                .additional_browser_args(
                    "--use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required --disable-gpu-sandbox --disable-software-rasterizer=false",
                )
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("gagal menjalankan Ome Helper");
}
