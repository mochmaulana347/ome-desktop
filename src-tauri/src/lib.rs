use base64::{engine::general_purpose::STANDARD, Engine};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::sync::Arc;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

// UA + argumen WebView2 WAJIB sama persis di jendela utama dan popup login:
// environment WebView2 dengan folder data yang sama menolak argumen berbeda,
// dan cookie sesi hanya terbagi bila folder datanya sama.
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
// --touch-events=disabled: WebView2 di laptop touchscreen melaporkan
// maxTouchPoints>0 + ontouchstart, sinyal "mobile" buat banyak situs.
// Ini aplikasi desktop mouse/keyboard: matikan touch di level mesin,
// navigator.maxTouchPoints jadi 0 seperti Chrome desktop biasa.
const BROWSER_ARGS: &str = "--use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required --disable-gpu-sandbox --disable-software-rasterizer=false --touch-events=disabled --disable-touch-adjustment";

static POPUP_COUNTER: AtomicUsize = AtomicUsize::new(0);
static WINDOW_COUNTER: AtomicUsize = AtomicUsize::new(0);
static CURRENT_DATA_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

fn base_data_dir(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn data_dir(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(guard) = CURRENT_DATA_DIR.lock() {
        if let Some(dir) = guard.as_ref() {
            return dir.clone();
        }
    }
    // Profil aktif diingat di file penanda supaya hasil reset/tamu
    // tetap dipakai setelah aplikasi ditutup-dibuka lagi.
    let base = base_data_dir(app);
    let dir = fs::read_to_string(base.join("current-profile.txt"))
        .ok()
        .map(|name| base.join(name.trim()))
        .filter(|d| d.file_name().map(|n| n.to_string_lossy().starts_with("webview")).unwrap_or(false))
        .unwrap_or_else(|| base.join("webview"));
    if let Ok(mut guard) = CURRENT_DATA_DIR.lock() {
        *guard = Some(dir.clone());
    }
    dir
}

fn create_main_window(
    app: &tauri::AppHandle,
    label: &str,
    url: tauri::Url,
    dir: PathBuf,
) -> Result<tauri::WebviewWindow, tauri::Error> {
    let app_handle = app.clone();
    WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title("Ome Helper")
        .inner_size(1280.0, 820.0)
        // Lebar minimum di atas breakpoint mobile/tablet OmeTV
        // (<=1024/1040px): jendela tidak bisa menyusut sampai layout
        // mobile kepakai. Maximized supaya viewport selebar layar.
        .min_inner_size(1080.0, 680.0)
        .maximized(true)
        .center()
        .user_agent(USER_AGENT)
        .data_directory(dir)
        .on_new_window(move |u, f| create_popup(app_handle.clone(), u, f))
        .initialization_script(include_str!("helper.js"))
        .additional_browser_args(BROWSER_ARGS)
        .build()
}

/// Reset ala incognito yang sebenarnya: profil WebView2 BARU total.
/// clear_all_browsing_data saja tidak cukup di Tauri/WebView2 — sisa
/// storage/service worker di folder profil lama membuat ban lokal
/// tetap nempel, sedangkan incognito browser bersih karena profilnya
/// memang baru. Jendela dibuat ulang dengan folder profil segar,
/// folder lama dihapus, penanda profil diperbarui.
fn fresh_session(window: tauri::WebviewWindow, guest: bool) -> Result<(), String> {
    let app = window.app_handle().clone();
    let base = base_data_dir(&app);
    let old_dir = data_dir(&app);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let name = format!("webview-fresh-{stamp}");
    let new_dir = base.join(&name);
    fs::create_dir_all(&new_dir).map_err(|e| format!("Gagal membuat profil baru: {e}"))?;
    if let Ok(mut guard) = CURRENT_DATA_DIR.lock() {
        *guard = Some(new_dir.clone());
    }
    let _ = fs::write(base.join("current-profile.txt"), &name);
    let n = WINDOW_COUNTER.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("main-{n}");
    let url: tauri::Url = if guest {
        "https://ome.tv/?oh_guest=1".parse().expect("URL valid")
    } else {
        "https://ome.tv/".parse().expect("URL valid")
    };
    let new_window = create_main_window(&app, &label, url, new_dir)
        .map_err(|e| format!("Gagal membuka jendela profil baru: {e}"))?;
    let _ = new_window.set_focus();
    let _ = window.close();
    // Hapus profil lama setelah WebView2 melepas file-nya.
    std::thread::spawn(move || {
        for _ in 0..10 {
            std::thread::sleep(std::time::Duration::from_secs(2));
            if fs::remove_dir_all(&old_dir).is_ok() || !old_dir.exists() {
                break;
            }
        }
    });
    Ok(())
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
                    // Label jendela utama berubah setelah reset profil
                    // (main, main-1, ...): cari yang berawalan main.
                    for (label, main) in app2.webview_windows() {
                        if label.starts_with("main") {
                            let _ = main.set_focus();
                            let _ = main.eval("location.reload()");
                        }
                    }
                });
            }
            true
        });

    match builder.build() {
        Ok(window) => {
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::Destroyed = event {
                    for (label, main) in app_close.webview_windows() {
                        if label.starts_with("main") {
                            let _ = main.set_focus();
                        }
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
    fresh_session(window, false)
}


#[tauri::command]
fn guest_session(window: tauri::WebviewWindow) -> Result<(), String> {
    // Tamu = profil segar total lalu jalur tamu resmi bila tersedia.
    // Tidak ada spoofing identitas/IP/fingerprint; ban akun/IP tetap
    // berlaku, yang bersih hanya data lokal seperti incognito.
    fresh_session(window, true)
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
            let dir = data_dir(&app_handle);
            // Bersihkan profil segar lama yang bukan profil aktif.
            let base = base_data_dir(&app_handle);
            if let Ok(entries) = fs::read_dir(&base) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let name = entry.file_name().to_string_lossy().into_owned();
                    if name.starts_with("webview") && path != dir {
                        let _ = fs::remove_dir_all(&path);
                    }
                }
            }
            create_main_window(&app_handle, "main", url, dir)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("gagal menjalankan Ome Helper");
}
