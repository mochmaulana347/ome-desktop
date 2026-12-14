# Ome Helper

Wrapper desktop ringan (Tauri v2 + Rust) untuk [ome.tv](https://ome.tv), dengan toolbar helper sendiri bertema gelap ungu/teal. Ini **bukan aplikasi resmi OmeTV** dan tidak berafiliasi dengan mereka.

## Fitur helper

- Toolbar atas yang bisa disembunyikan (tombol ✕, tampil lagi dengan **F9**)
- Tombol **Next** besar + shortcut **Spasi / Panah kanan**, **Stop** dengan **Esc**
- Slider volume lawan bicara
- 📷 Foto frame kamera **sendiri** saja (tersimpan ke `Pictures/OmeHelper`) — tidak merekam lawan bicara
- 🌙 Mode gelap paksa, 📌 always-on-top
- 🎥 Info jumlah kamera/mikrofon yang terdeteksi
- Timer sesi + penghitung berapa kali Next
- Overlay peringatan "wajah tidak terdeteksi" disembunyikan **secara visual saja** dari tampilan

## Penting soal overlay peringatan

Yang disembunyikan hanya tampilannya di layar kamu. Deteksi dan moderasi OmeTV di sisi mereka **tetap berjalan penuh** — aplikasi ini tidak mengakali deteksi, ban, atau sistem keamanan apa pun. Kalau wajah memang tidak terlihat kamera, akunmu tetap bisa kena peringatan atau ban dari OmeTV seperti biasa. Pakai dengan sopan dan ikuti aturan mereka: wajah terlihat jelas, berpakaian pantas, jangan rekam/sebar lawan bicara tanpa izin.

## Install (Windows)

1. Unduh installer `.exe` (NSIS) atau `.msi` dari artifact build.
2. SmartScreen mungkin protes karena aplikasi tidak ditandatangani: klik **More info → Run anyway**.
3. Buka **Ome Helper**, login seperti biasa di dalam aplikasi (cookie terpisah di profil WebView, tidak nyampur browser utama).

## Kamera & mikrofon

Aplikasi memakai WebView2 (mesin Edge bawaan Windows). Izin kamera/mikrofon diatur Windows:

- **Settings → Privacy & security → Camera** → nyalakan *Camera access* dan *Let desktop apps access your camera*
- **Settings → Privacy & security → Microphone** → sama untuk mikrofon

Kalau kamera tetap hitam: tutup aplikasi lain yang memakai kamera (Zoom/OBS/browser), lalu restart Ome Helper.

## Shortcut

| Tombol | Fungsi |
| --- | --- |
| Spasi / → | Next (atau Start kalau belum mulai) |
| Esc | Stop |
| F9 | Sembunyikan/tampilkan toolbar |

## Build sendiri

```powershell
# butuh Rust + WebView2 runtime
cargo install tauri-cli --version "^2"
cargo tauri build
```

Build resmi dibuat otomatis lewat GitHub Actions (`.github/workflows/build-windows.yml`) setiap push ke `main`.

## v1.1.0 — perbaikan landing page mobile
- Penyebab versi 1.0.0 membuka landing page "install aplikasi": ome.tv mendeteksi perangkat dari user-agent. UA mobile diarahkan 301 ke m.ome.tv (landing install), UA desktop Chrome Windows mendapat aplikasi video chat (200). WebView2 mentah terdeteksi bukan desktop biasa.
- Perbaikan: user-agent desktop Chrome 131 Windows diset eksplisit di webview, URL awal https://ome.tv/.
- Tombol baru: 🧹 Cache (bersihkan cache saja, tetap login) dan ♻️ Reset Sesi (hapus cookie/cache/data situs aplikasi lalu muat ulang dari bersih, seperti Clear browsing data di Chrome).

## v1.2.0 — helper yang tidak disediakan OmeTV
- 🌫️ Blur latar kamera sendiri + 💡 terang wajah (pipeline canvas di stream keluar; area tengah/orang tetap tajam — ini blur vignette elips, BUKAN segmentasi ML orang-vs-latar, jujur apa adanya).
- 🐌 Mode hemat: batasi bitrate/resolusi stream masuk+keluar dari sisi klien (RTCRtpReceiver/Sender setParameters) saat internet lemot.
- 📶 Statistik koneksi WebRTC getStats: ping, bitrate masuk, packet loss, resolusi lawan, tampil di toolbar.
- 🌍 Filter negara/bahasa sekali klik (membuka menu filter halaman), 📝 catatan lawan bicara + 🗂️ riwayat lokal, 🚨 tombol panik (stop+minimize), 🎙️/📹 shortcut mute/kamera (M/C), ⏰ pengingat menit obrolan, 🔎 zoom kamera sendiri, peredam bising mikrofon (noiseSuppression+echoCancellation).
- 📜 Transkrip: hanya jalan bila Web Speech API ada di WebView2; bila tidak ada, tombolnya bilang belum tersedia (tidak pura-pura jalan). Transkrip dari mikrofon sendiri, bukan merekam lawan.
- ♻️ Reset Sesi + 🧹 Cache (dari v1.1.0, UA desktop anti-landing-mobile tetap).

## v1.3.0 — paket final terkunci
Fitur final: UA desktop (anti landing mobile), 🐌 mode hemat, 📶 statistik koneksi, 📝 tandai/catatan lawan bicara lokal, 🌫️ blur latar + 🎭 latar panggung virtual sederhana (Kampung/Warung/Pos Ronda digambar prosedural; tanpa segmentasi ML, orang di elips tengah tetap tajam), ♻️ reset sesi + 🧹 cache, 🛡️ sensor otomatis video lawan (blur sampai user klik video untuk menampilkan, reset tiap Next), plus pendukung: terang wajah, zoom, filter negara, panik, shortcut mute/kamera, pengingat, peredam bising, transkrip bila Web Speech API ada. Helper pajangan penduplikasi tombol bawaan (gelap/always-on-top/info perangkat/foto) dibuang dari toolbar.

## v1.4.0 — perbaikan landing page
OmeTV desktop memang menyajikan halaman landing promosi install aplikasi
mobile (#page-wrap) bersama aplikasi video chat (#app). Versi ini
menyembunyikan landing dan menampilkan #app layar penuh, membuka
https://ome.tv/#app langsung. Bukan deteksi mobile server: UA desktop,
client hints desktop maupun mobile, dan tanpa UA semua mendapat HTTP 200
dari ome.tv (terverifikasi curl 2026-12-12).

## v1.5.0 — perbaikan layar hitam
Penyebab: injeksi lama menyembunyikan landing dan memaksa layout `#app` sebelum aplikasi video chat OmeTV selesai ter-render (diisi JS dari cdn.ome.tv), ditambah latar gelap default, sehingga layar tampak hitam kosong. Sekarang injeksi menunggu `#app` berisi video/elemen, hanya menyembunyikan landing tanpa mengubah layout aplikasi, mode gelap paksa mati secara default, kamera tidak dibungkus canvas kecuali blur/zoom/terang aktif, dan ada tombol **🆘 Mode Aman** di toolbar untuk mematikan semua injeksi visual bila layar hitam.

## v2.1.0 — dianggap mobile lagi
- Sinyal perangkat dibuat konsisten desktop sebelum script halaman jalan: UA Chrome Windows, platform Win32, `userAgentData` mobile:false platform Windows, `maxTouchPoints` 0 tanpa `ontouchstart`, media query pointer fine + hover.
- Touch dimatikan di level WebView2 (`--touch-events=disabled`), jendela maximized dengan lebar minimum 1080px (di atas breakpoint mobile OmeTV), meta viewport dinormalkan, terdampar di m.ome.tv balik ke ome.tv.
- Landing promosi mobile + popup QR disembunyikan hanya setelah chat benar-benar jalan di #app; sebelum itu tidak disentuh (layar login/start).
- Toolbar menampilkan indikator 🖥 Desktop + ukuran viewport buat verifikasi.

## v1.9.0 — mode tamu
- Tombol **👤 Tamu** di toolbar: reset sesi bersih total (cookie login Google/Facebook/VK, cache, local/session storage, IndexedDB, service worker) lalu OmeTV dimuat ulang dari awal tanpa login.
- Bila OmeTV menampilkan jalur tamu resmi (continue as guest/skip/lewati), helper menekannya otomatis. Bila OmeTV web tetap memaksa login sosial, helper memberi tahu apa adanya — tidak ada spoofing identitas/IP/fingerprint untuk mengakali login wall atau ban. Ban akun/IP tetap berlaku.
- Reset Sesi kini juga membersihkan IndexedDB/service worker/cache, bukan cookie saja.
