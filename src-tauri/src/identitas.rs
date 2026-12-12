// identitas.rs — generator & penyimpanan "identitas perangkat" (sidik jari).
//
// Setiap identitas = satu kombinasi UA / GPU / resolusi / timezone / seed
// canvas / device id kamera-mikrofon. Dipakai oleh spoofer.js di sisi halaman
// supaya yang dilihat ome.tv bukan mesin asli, dan oleh lib.rs untuk UA,
// folder profil WebView2, serta proxy.
//
// Tidak memakai crate tambahan: PRNG xorshift64* sendiri, cukup acak untuk
// kebutuhan rotasi sidik jari.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

// ---------------------------------------------------------------- PRNG

pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed })
    }

    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    pub fn below(&mut self, n: usize) -> usize {
        if n == 0 {
            return 0;
        }
        (self.next_u64() % n as u64) as usize
    }

    pub fn pick<'a, T>(&mut self, list: &'a [T]) -> &'a T {
        &list[self.below(list.len())]
    }

    pub fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / ((1u64 << 53) as f64)
    }

    pub fn token(&mut self, len: usize) -> String {
        const CHARSET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let mut out = String::with_capacity(len);
        for _ in 0..len {
            out.push(CHARSET[self.below(CHARSET.len())] as char);
        }
        out
    }

    pub fn ip(&mut self) -> String {
        let a = 2 + self.below(250);
        let b = 2 + self.below(250);
        format!("192.168.{a}.{b}")
    }
}

// ---------------------------------------------------------------- tabel acak

const CHROME_VERSIONS: &[&str] = &[
    "130.0.0.0",
    "131.0.0.0",
    "132.0.0.0",
    "133.0.0.0",
    "134.0.0.0",
];

const GPUS: &[(&str, &str)] = &[
    (
        "Google Inc. (NVIDIA)",
        "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    ),
    (
        "Google Inc. (NVIDIA)",
        "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    ),
    (
        "Google Inc. (AMD)",
        "ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    ),
    (
        "Google Inc. (Intel)",
        "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    ),
    (
        "Google Inc. (Intel)",
        "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)",
    ),
];

// tinggi >= 900 supaya jendela 1280x820 tetap masuk akal (inner < screen).
const SCREENS: &[(u32, u32)] = &[
    (1920, 1080),
    (1600, 900),
    (1536, 864),
    (2560, 1440),
    (1920, 1200),
];

// offset gaya JS: menit di belakang UTC (Jakarta +7 => -420).
const TIMEZONES: &[(&str, i32)] = &[
    ("Asia/Jakarta", -420),
    ("Asia/Makassar", -480),
    ("Asia/Jayapura", -540),
    ("Asia/Singapore", -480),
    ("Asia/Kuala_Lumpur", -480),
    ("Asia/Bangkok", -420),
    ("Asia/Manila", -480),
    ("Asia/Kolkata", -330),
    ("Asia/Tokyo", -540),
    ("Australia/Sydney", -660),
    ("Europe/London", 0),
    ("America/New_York", 300),
];

const LANGUAGES: &[&[&str]] = &[
    &["id-ID", "id", "en-US", "en"],
    &["en-US", "en"],
    &["en-GB", "en"],
    &["ms-MY", "ms", "en"],
    &["fil-PH", "fil", "en"],
];

const CAM_LABELS: &[&str] = &[
    "HD Webcam C920",
    "Integrated Camera",
    "USB2.0 HD UVC WebCam",
    "Logitech BRIO",
    "FHD Camera",
    "USB Camera",
];

const MIC_LABELS: &[&str] = &[
    "Microphone (Realtek(R) Audio)",
    "Microphone Array (Intel® Smart Sound Technology)",
    "Headset Microphone (Realtek Audio)",
    "Microphone (USB Audio Device)",
    "Default Microphone",
];

// ---------------------------------------------------------------- identitas

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Identity {
    pub id: String,
    pub created_at: i64,
    pub rotate_count: u32,
    pub ua: String,
    pub platform: String,
    pub vendor: String,
    pub hardware_concurrency: u32,
    pub device_memory: u32,
    pub max_touch_points: u32,
    pub language: String,
    pub languages: Vec<String>,
    pub timezone: String,
    pub tz_offset_min: i32,
    pub screen_w: u32,
    pub screen_h: u32,
    pub avail_w: u32,
    pub avail_h: u32,
    pub color_depth: u32,
    pub pixel_ratio: f64,
    pub gpu_vendor: String,
    pub gpu_renderer: String,
    pub canvas_seed: f64,
    pub audio_seed: f64,
    pub rect_jitter: f64,
    pub webrtc_mode: String,
    pub fake_local_ip: String,
    pub cam_label: String,
    pub mic_label: String,
    pub cam_id: String,
    pub mic_id: String,
    pub do_not_track: Option<String>,
    pub brand_version: String,
    pub platform_version: String,
    pub proxy: String,
}

impl Default for Identity {
    fn default() -> Self {
        generate(&mut Rng::new(seed_now()), 0)
    }
}

pub fn generate(rng: &mut Rng, rotate_count: u32) -> Identity {
    let ver = *rng.pick(CHROME_VERSIONS);
    let ua = format!(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{ver} Safari/537.36"
    );
    let (gpu_vendor, gpu_renderer) = *rng.pick(GPUS);
    let (screen_w, screen_h) = *rng.pick(SCREENS);
    let (timezone, tz_offset_min) = *rng.pick(TIMEZONES);
    let langs_tpl: &[&str] = *rng.pick(LANGUAGES);
    let languages: Vec<String> = langs_tpl.iter().map(|s| s.to_string()).collect();
    let cam_label = *rng.pick(CAM_LABELS);
    let mic_label = *rng.pick(MIC_LABELS);
    let pixel_ratio = *rng.pick(&[1.0f64, 1.25, 1.5]);
    let hardware_concurrency = *rng.pick(&[4u32, 6, 8, 12, 16]);
    let device_memory = *rng.pick(&[4u32, 8, 16]);
    let platform_version = *rng.pick(&["10.0.0", "15.0.0", "19.0.0"]);

    Identity {
        id: rng.token(10),
        created_at: now_secs(),
        rotate_count,
        ua,
        platform: "Win32".into(),
        vendor: "Google Inc.".into(),
        hardware_concurrency,
        device_memory,
        max_touch_points: 0,
        language: languages[0].clone(),
        languages,
        timezone: timezone.to_string(),
        tz_offset_min,
        screen_w,
        screen_h,
        avail_w: screen_w,
        avail_h: screen_h - 40,
        color_depth: 24,
        pixel_ratio,
        gpu_vendor: gpu_vendor.to_string(),
        gpu_renderer: gpu_renderer.to_string(),
        canvas_seed: rng.unit() * 4_000_000.0 + 1.0,
        audio_seed: rng.unit() * 4_000_000.0 + 1.0,
        rect_jitter: 0.02,
        webrtc_mode: "mdns".into(),
        fake_local_ip: rng.ip(),
        cam_id: rng.token(64),
        mic_id: rng.token(64),
        cam_label: cam_label.to_string(),
        mic_label: mic_label.to_string(),
        do_not_track: None,
        brand_version: ver.to_string(),
        platform_version: platform_version.to_string(),
        proxy: String::new(),
    }
}

// ---------------------------------------------------------------- settings

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    pub webrtc_leak_block: bool,
    pub canvas_noise: bool,
    pub audio_noise: bool,
    pub tz_spoof: bool,
    pub rect_jitter_on: bool,
    pub hide_tauri: bool,
    pub kill_overlays: bool,
    pub auto_dismiss: bool,
    pub hide_promo: bool,
    pub keep_alive: bool,
    pub vcam_mode: String,
    pub vcam_always: bool,
    pub start_safe: bool,
    pub devtools: bool,
    pub proxy_pool: Vec<String>,
    pub auto_greet: String,
    pub autoskip_countries: String,
    pub autoskip_block: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            webrtc_leak_block: true,
            canvas_noise: true,
            audio_noise: true,
            tz_spoof: true,
            rect_jitter_on: true,
            hide_tauri: true,
            kill_overlays: true,
            auto_dismiss: true,
            hide_promo: true,
            keep_alive: true,
            vcam_mode: "real".into(),
            vcam_always: true,
            start_safe: false,
            devtools: false,
            proxy_pool: Vec::new(),
            auto_greet: String::new(),
            autoskip_countries: String::new(),
            autoskip_block: String::new(),
        }
    }
}

// ---------------------------------------------------------------- berkas

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn seed_now() -> u64 {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    nanos ^ ((std::process::id() as u64) << 32) ^ 0xA5A5_5A5A_1234_5678
}

pub fn data_dir(app: &tauri::AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Folder profil WebView2 per identitas: cookie/localStorage/IndexedDB
/// terpisah, jadi "identitas baru" = perangkat baru di mata ome.tv.
pub fn profile_dir(app: &tauri::AppHandle, id: &str) -> PathBuf {
    let dir = data_dir(app).join("profiles").join(format!("p-{id}"));
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn load_identity(app: &tauri::AppHandle) -> Identity {
    let path = data_dir(app).join("identity.json");
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(identity) = serde_json::from_str::<Identity>(&text) {
            return identity;
        }
    }
    let identity = generate(&mut Rng::new(seed_now()), 0);
    let _ = save_identity(app, &identity);
    identity
}

pub fn save_identity(app: &tauri::AppHandle, identity: &Identity) -> Result<(), String> {
    let path = data_dir(app).join("identity.json");
    let text = serde_json::to_string_pretty(identity)
        .map_err(|e| format!("identitas tidak bisa diserialisasi: {e}"))?;
    fs::write(&path, text).map_err(|e| format!("gagal menulis {}: {e}", path.display()))
}

pub fn load_settings(app: &tauri::AppHandle) -> Settings {
    let path = data_dir(app).join("settings.json");
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(settings) = serde_json::from_str::<Settings>(&text) {
            return settings;
        }
    }
    Settings::default()
}

pub fn save_settings(app: &tauri::AppHandle, settings: &Settings) -> Result<(), String> {
    let path = data_dir(app).join("settings.json");
    let text = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("settings tidak bisa diserialisasi: {e}"))?;
    fs::write(&path, text).map_err(|e| format!("gagal menulis {}: {e}", path.display()))
}
