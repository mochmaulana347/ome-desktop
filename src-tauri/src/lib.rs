use base64::{engine::general_purpose::STANDARD, Engine};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

// UA + argumen WebView2 WAJIB sama persis di jendela utama dan popup login:
// environment WebView2 dengan folder data yang sama menolak argumen berbeda,
// dan cookie sesi hanya terbagi bila folder datanya sama.
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const BROWSER_ARGS: &str = "--use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required --disable-gpu-sandbox --disable-software-rasterizer=false";

static POPUP_COUNTER: AtomicUsize = AtomicUsize::new(0);

fn data_dir(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("webview")
}

/// Popup untuk window.open — terutama OAuth "Login with Google".
/// Tanpa handler ini klik login tidak menghasilkan jendela apa pun di WebView2.
fn create_popup(
    app: tauri::AppHandle,
    url: tauri::Url,
    features: tauri::webview::NewWindowFeatures,
) -> NewWindowResponse<tauri::Wry> {
    let n = POPUP_COUNTER.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("login-popup-{n}");
    let visited_google = Arc::new(AtomicBool::new(false));
    let app_nav = app.clone();
    let label_nav = label.clone();
    let app_nested = app.clone();
    let app_close = app.clone();

    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url))
        .title("Login — Ome Helper")
        .window_features(features)
        .min_inner_size(420.0, 560.0)
        .user_agent(USER_AGENT)
        .data_directory(data_dir(&app))
        .additional_browser_args(BROWSER_ARGS)
        // Popup dari dalam popup (mis. pilihan akun Google) ditangani sama.
        .on_new_window(move |u, f| create_popup(app_nested.clone(), u, f))
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        })
        .on_navigation(move |url| {
            let host = url.host_str().unwrap_or("");
            if host == "accounts.google.com" || host.ends_with(".google.com") {
                visited_google.store(true, Ordering::SeqCst);
            } else if visited_google.load(Ordering::SeqCst)
                && (host == "ome.tv" || host.ends_with(".ome.tv"))
            {
                // Callback OAuth kembali ke ome.tv: beri waktu halaman
                // callback memasang cookie / postMessage ke opener, lalu
                // tutup popup dan muat ulang jendela utama agar status
                // login langsung terbaca.
                let app2 = app_nav.clone();
                let label2 = label_nav.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1200));
                    if let Some(popup) = app2.get_webview_window(&label2) {
                        let _ = popup.close();
                    }
                    if let Some(main) = app2.get_webview_window("main") {
                        let _ = main.set_focus();
                        let _ = main.eval("location.reload()");
                    }
                });
            }
            true
        });

    match builder.build() {
        Ok(window) => {
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::Destroyed = event {
                    if let Some(main) = app_close.get_webview_window("main") {
                        let _ = main.set_focus();
                    }
                }
            });
            let _ = window.set_focus();
            NewWindowResponse::Create { window }
        }
        Err(_) => NewWindowResponse::Deny,
    }
}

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
fn guest_session(window: tauri::WebviewWindow) -> Result<(), String> {
    // Mode tamu: bersihkan seluruh data browsing webview (cookie sesi
    // login Google/Facebook/VK, cache, storage) lalu muat OmeTV dari
    // awal dengan penanda oh_guest=1. Helper di halaman akan memilih
    // jalur tamu resmi bila OmeTV menyediakannya; tidak ada spoofing
    // identitas/IP/fingerprint untuk mengakali login wall atau ban.
    window
        .clear_all_browsing_data()
        .map_err(|e| format!("Gagal reset sesi tamu: {e}"))?;
    let url: tauri::Url = "https://ome.tv/?oh_guest=1"
        .parse()
        .expect("URL ome.tv valid");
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
        .invoke_handler(tauri::generate_handler![set_always_on_top, save_screenshot, reset_session, guest_session, minimize_window])
        .setup(|app| {
            let url: tauri::Url = "https://ome.tv/".parse().expect("URL ome.tv valid");
            let app_handle = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Ome Helper")
                .inner_size(1280.0, 820.0)
                .min_inner_size(900.0, 600.0)
                .center()
                // UA desktop Chrome Windows yang mutakhir. Tanpa ini WebView2
                // mentah terdeteksi ome.tv sebagai perangkat mobile/bot dan
                // disajikan landing page install aplikasi, bukan video chat.
                // Terverifikasi: UA desktop -> 200 app, UA mobile -> 301 m.ome.tv.
                .user_agent(USER_AGENT)
                .data_directory(data_dir(&app_handle))
                // window.open (popup login Google dll) -> jendela popup
                // WebView2 terpisah dengan profil/cookie yang sama.
                .on_new_window(move |u, f| create_popup(app_handle.clone(), u, f))
                .initialization_script(include_str!("helper.js"))
                // WebView2: izinkan prompt media tampil/diterima untuk kamera+mic.
                // --use-fake-ui-for-media-stream hanya melewati dialog izin bawaan
                // Chromium; perangkatnya tetap kamera/mikrofon asli, dan izin
                // Windows (Settings > Privacy > Camera/Microphone) tetap berlaku.
                .additional_browser_args(BROWSER_ARGS)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("gagal menjalankan Ome Helper");
}
