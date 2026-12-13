mod identitas;

use base64::{engine::general_purpose::STANDARD, Engine};
use identitas::{Identity, Rng, Settings};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

pub struct AppState {
    pub identity: Mutex<Identity>,
    pub settings: Mutex<Settings>,
}

// ------------------------------------------------------------------ jendela

fn build_window(
    app: &tauri::AppHandle,
    identity: &Identity,
    settings: &Settings,
) -> tauri::Result<()> {
    let url: tauri::Url = "https://ome.tv/#app".parse().expect("URL ome.tv valid");

    // Argumen Chromium/WebView2. Catatan wry: begitu additional_browser_args
    // dipakai, default bawaan (msWebOOUI, msPdfOOUI, msSmartScreenProtection)
    // tidak lagi otomatis, jadi ikut ditulis ulang di sini.
    let mut args: Vec<String> = vec![
        "--use-fake-ui-for-media-stream".into(),
        "--autoplay-policy=no-user-gesture-required".into(),
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion".into(),
        "--disable-background-timer-throttling".into(),
        "--disable-backgrounding-occluded-windows".into(),
        "--disable-renderer-backgrounding".into(),
        "--no-first-run".into(),
        "--no-default-browser-check".into(),
    ];
    if settings.webrtc_leak_block {
        // Cegah ICE host candidate keluar sebagai IP LAN asli.
        args.push("--force-webrtc-ip-handling-policy=disable_non_proxied_udp".into());
    }
    if settings.devtools {
        args.push("--auto-open-devtools-for-tabs".into());
    }
    let args = args.join(" ");

    let boot = format!(
        "window.__OME_IDENTITY__ = {};\nwindow.__OME_SETTINGS__ = {};",
        serde_json::to_string(identity).unwrap_or_else(|_| "{}".into()),
        serde_json::to_string(settings).unwrap_or_else(|_| "{}".into())
    );

    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
        .title("Ome Helper")
        .inner_size(1280.0, 820.0)
        .min_inner_size(900.0, 600.0)
        .center()
        .user_agent(&identity.ua)
        .additional_browser_args(&args)
        // Profil WebView2 per identitas: cookie/localStorage terpisah tiap
        // identitas, jadi rotasi identitas = perangkat baru.
        .data_directory(identitas::profile_dir(app, &identity.id))
        .initialization_script(boot)
        .initialization_script(include_str!("spoofer.js"))
        .initialization_script(include_str!("helper.js"));

    builder.build()?;
    Ok(())
}

// ------------------------------------------------------------------ perintah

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
    window
        .clear_all_browsing_data()
        .map_err(|e| format!("Gagal reset sesi: {e}"))?;
    let url: tauri::Url = "https://ome.tv/#app".parse().expect("URL ome.tv valid");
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

#[tauri::command]
fn get_identity(state: tauri::State<'_, AppState>) -> Identity {
    state.identity.lock().unwrap().clone()
}

#[tauri::command]
fn get_settings(state: tauri::State<'_, AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn save_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    settings: Settings,
) -> Result<Settings, String> {
    identitas::save_settings(&app, &settings)?;
    *state.settings.lock().unwrap() = settings.clone();
    Ok(settings)
}

/// Rotasi sidik jari. `full = false` hanya mengganti seed/GPU/resolusi/device
/// id (bisa langsung dipakai tanpa restart, cookie tetap). `full = true`
/// sekalian menghapus cookie/cache/data situs.
#[tauri::command]
fn rotate_fingerprint(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    window: tauri::WebviewWindow,
    full: bool,
) -> Result<Identity, String> {
    let prev = state.identity.lock().unwrap().clone();
    let mut next = identitas::generate(&mut Rng::new(identitas::seed_now()), prev.rotate_count + 1);
    if !full {
        // sidik jari baru, tapi profil/cookie tetap milik identitas yang sama.
        next.id = prev.id.clone();
        next.created_at = prev.created_at;
    }
    identitas::save_identity(&app, &next)?;
    *state.identity.lock().unwrap() = next.clone();
    if full {
        if let Err(e) = window.clear_all_browsing_data() {
            eprintln!("gagal membersihkan data situs: {e}");
        }
    }
    Ok(next)
}

/// Identitas benar-benar baru: id baru (folder profil baru) + data situs
/// lama dihapus. Pemanggil di sisi JS melanjutkan dengan restart_app().
#[tauri::command]
fn new_identity(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    window: tauri::WebviewWindow,
) -> Result<Identity, String> {
    let prev = state.identity.lock().unwrap().clone();
    let mut next = identitas::generate(&mut Rng::new(identitas::seed_now()), prev.rotate_count + 1);
    identitas::save_identity(&app, &next)?;
    *state.identity.lock().unwrap() = next.clone();
    if let Err(e) = window.clear_all_browsing_data() {
        eprintln!("gagal membersihkan data situs: {e}");
    }
    // best effort: folder profil lama dibuang (kalau tidak terkunci proses).
    let old = identitas::profile_dir(&app, &prev.id);
    if old.exists() {
        if let Err(e) = fs::remove_dir_all(&old) {
            eprintln!("folder profil lama belum bisa dihapus ({}): {e}", old.display());
        }
    }
    Ok(next)
}

/// Ubah sebagian identitas (mis. UA, timezone) tanpa regenerate semua.
#[tauri::command]
fn identity_patch(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    patch: serde_json::Value,
) -> Result<Identity, String> {
    let current = state.identity.lock().unwrap().clone();
    let mut base = serde_json::to_value(&current).map_err(|e| e.to_string())?;
    if let (Some(base_map), Some(patch_map)) = (base.as_object_mut(), patch.as_object()) {
        for (key, value) in patch_map.iter() {
            if key == "id" || key == "created_at" {
                continue;
            }
            base_map.insert(key.clone(), value.clone());
        }
    }
    let next: Identity = serde_json::from_value(base).map_err(|e| format!("patch invalid: {e}"))?;
    identitas::save_identity(&app, &next)?;
    *state.identity.lock().unwrap() = next.clone();
    Ok(next)
}

#[tauri::command]
fn wipe_data(window: tauri::WebviewWindow) -> Result<(), String> {
    window
        .clear_all_browsing_data()
        .map_err(|e| format!("Gagal hapus data: {e}"))
}

#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

#[tauri::command]
fn runtime_info(app: tauri::AppHandle, state: tauri::State<'_, AppState>) -> serde_json::Value {
    let identity = state.identity.lock().unwrap().clone();
    let settings = state.settings.lock().unwrap().clone();
    serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "data_dir": identitas::data_dir(&app).to_string_lossy(),
        "profile_dir": identitas::profile_dir(&app, &identity.id).to_string_lossy(),
        "identity_id": identity.id,
        "rotate_count": identity.rotate_count,
        "webrtc_leak_block": settings.webrtc_leak_block,
        "devtools": settings.devtools,
        "vcam_mode": settings.vcam_mode,
    })
}

// ------------------------------------------------------------------ bootstrap

/// Tulis kegagalan startup ke berkas supaya tidak "mati diam-diam" saat
/// pengguna cuma melihat tidak ada jendela.
fn catat_error(app: &tauri::AppHandle, pesan: &str) {
    eprintln!("{pesan}");
    let path = identitas::data_dir(app).join("last-error.txt");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut berkas) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        use std::io::Write;
        let _ = writeln!(berkas, "[{stamp}] {pesan}");
    }
}

pub fn run() {
    tauri::Builder::default()
        // Klik ganda pada shortcut saat app sudah jalan: fokuskan jendela yang
        // ada, jangan bikin instance kedua yang bisa bentrok folder profil.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .invoke_handler(tauri::generate_handler![
            set_always_on_top,
            save_screenshot,
            reset_session,
            minimize_window,
            get_identity,
            get_settings,
            save_settings,
            rotate_fingerprint,
            new_identity,
            identity_patch,
            wipe_data,
            restart_app,
            runtime_info
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let identity = identitas::load_identity(&handle);
            let settings = identitas::load_settings(&handle);
            app.manage(AppState {
                identity: Mutex::new(identity.clone()),
                settings: Mutex::new(settings.clone()),
            });

            // Kalau profil WebView2 tidak bisa dipakai (mis. masih dipegang
            // proses lain), jangan mati diam-diam: catat sebabnya lalu coba
            // sekali lagi dengan folder profil cadangan supaya app tetap tampil.
            if let Err(err) = build_window(&handle, &identity, &settings) {
                catat_error(&handle, &format!("gagal membuat window: {err}"));
                let mut cadangan = identity.clone();
                cadangan.id = format!("{}-fb", identity.id);
                if let Err(err2) = build_window(&handle, &cadangan, &settings) {
                    catat_error(&handle, &format!("gagal juga dengan profil cadangan: {err2}"));
                    return Err(Box::<dyn std::error::Error>::from(err2));
                }
            }

            // Pastikan jendela benar-benar tampil di depan, bukan cuma dibuat.
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("gagal menjalankan Ome Helper");
}
