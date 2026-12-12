# Ome Helper v2.0.0

Wrapper desktop **ome.tv** (Tauri v2 + Rust + WebView2) dengan lapisan *cheat layer*:
spoofer sidik jari perangkat, kamera virtual, pembunuh overlay peringatan, proxy
rotasi, dan panel helper. Ini **bukan aplikasi resmi OmeTV** dan tidak berafiliasi
dengan mereka.

Isi repo:

```
src-tauri/src/lib.rs        window, command Tauri, injeksi script
src-tauri/src/identitas.rs  generator + penyimpanan identitas (Rust, tanpa crate tambahan)
src-tauri/src/spoofer.js    patch navigator/screen/WebGL/canvas/audio/WebRTC + kamera virtual + blocker
src-tauri/src/helper.js     toolbar + panel 5 tab (helper.js hanya jalan di frame utama)
tools/fp-selftest.html      halaman uji sidik jari (dibuka di Edge/Chrome)
tools/ui-selftest.html      halaman uji panel helper
tools/fp-test.mjs           harness CDP: jalankan halaman uji di Edge/Chrome headless
```

## Cara kerja anti-ban (teknis)

ome.tv mengunci identitas pemakai dari beberapa sumber. Modul ini menyentuh
ketiganya:

| Sumber identitas | Cara lama | Yang dilakukan v2.0.0 |
| --- | --- | --- |
| Cookie / localStorage / IndexedDB | satu profil WebView2 | **profil WebView2 per identitas** (`profiles/p-<id>`), jadi "Identitas Baru" = perangkat baru bagi situs |
| Sidik jari browser | satu nilai statis | **rotasi**: UA + client hints, platform, core, RAM, bahasa, timezone+offset, layar+dpr, WebGL vendor/renderer, noise canvas, noise audio, jitter rect, plugin PDF, label/deviceId kamera-mikrofon |
| IP keluar | IP rumah | **proxy per identitas** (`socks5://` atau `http://`) + daftar proxy untuk rotasi manual |
| Kebocoran IP LAN via WebRTC | host candidate berisi IP LAN asli | ICE candidate & SDP di-scrub jadi mDNS/fake IP + flag `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` |

Tombol di tab **🛡️ Anti-Ban**:

- **🎲 Rotasi Live** — sidik jari baru (seed canvas/audio, GPU, layar, deviceId, UA runtime)
  tanpa menghapus cookie. Cukup untuk mengubah "perangkat" yang dilihat situs.
- **🔁 Rotasi + Reload** — sidik jari baru **dan** cookie/cache/data situs dibersihkan.
- **🆕 Identitas Baru** — id baru → folder profil WebView2 baru → aplikasi restart.
  Ini yang paling bersih: cookie, storage, service worker, dan sidik jari semuanya baru.
- **🧹 Wipe Data** — hapus data situs saja.
- **🌐 Set Proxy / 🔄 Proxy Berikutnya / 🔌 Cek IP Keluar** — proxy masuk ke `identity.json`
  dan dipakai saat window dibuat ulang (restart). "Cek IP Keluar" memanggil `api.ipify.org`
  supaya kelihatan IP yang dipakai sekarang.

Semua nilai disimpan di:

```
%APPDATA%\id.omehelper.app\identity.json    sidik jari aktif (UA, GPU, seed, proxy, ...)
%APPDATA%\id.omehelper.app\settings.json    toggle panel (dipakai saat window dibuat)
%APPDATA%\id.omehelper.app\profiles\p-<id>\ profil WebView2 per identitas
```

## Kamera virtual (anti "wajah tidak terdeteksi")

Overlay "tunjukkan wajah / kamera tertutup" muncul karena ome.tv tidak menerima
track video yang hidup. Tab **🎥 Kamera** menyediakan sumber:

- **Real** — kamera asli, dengan fallback otomatis: kalau kamera tidak ada,
  ditolak, atau dipakai proses lain, aplikasi tetap memberi **track video hidup**
  (avatar) sehingga situs tidak pernah melihat "kamera mati".
- **Avatar animasi** — wajah digambar prosedural: mata berkedip, mulut bergerak,
  kepala bergoyang. Selalu ada gerakan, jadi pemeriksaan "ada wajah/ada gerakan"
  di sisi klien lolos.
- **Gambar** / **Video loop** — file sendiri (JPG/PNG/MP4/WebM) dipakai sebagai
  sumber kamera.
- **Beku** — ambil 1 frame kamera asli lalu loop frame itu.

Setiap `getUserMedia` mengembalikan **clone** track kanvas, jadi kalau situs
memanggil `track.stop()` (mis. tombol kamera off mereka), stream lain tetap hidup
dan pratinjau sendiri tidak mati.

## Pembunuh overlay (tab 🚫 Blocker)

1. Pindai DOM tiap 900 ms untuk elemen daun yang teksnya cocok dengan pola
   peringatan (`face not detected`, `wajah tidak terdeteksi`, `nyalakan kamera`,
   `tetap di depan kamera`, …), lalu sembunyikan **wadah overlay** terdekat
   (`display:none` + `pointer-events:none`, ditandai `data-ome-blocker`).
2. Auto-klik tombol `Continue / OK / Mengerti / Verifikasi / Retry / Tutup`.
3. `document.elementFromPoint` dipatch supaya klik menembus lapisan pemblokir
   yang tidak bisa dihapus.
4. Promo/landing `#page-wrap` + popup QR disembunyikan (bisa dimatikan).
5. **Anti-AFK**: `document.hidden`/`visibilityState`/`hasFocus` dipaksa aktif,
   plus flag Chromium anti-throttling di `lib.rs`, jadi sesi tidak diputus karena
   jendela dianggap tidak aktif.

Statistik jumlah overlay yang diblok tampil di tab Blocker dan tab Info.

## Panel helper (tab 🧰 Helper)

- **Ubah suara mikrofon**: Robot (ring modulation), Radio (distorsi + bandpass),
  Deep (low shelf), plus gain mic dan echo. Diproses lewat WebAudio
  (`MediaStreamDestination`), jadi yang dikirim ke ome.tv sudah suara berubah.
- **Boost volume lawan bicara** sampai 400% (`GainNode` pada `srcObject` video lawan).
- **Auto-next pintar**: whitelist/blacklist negara, batas durasi obrolan,
  skip kalau lawan tidak mengirim video selama N detik.
- **Pesan pembuka otomatis**: dikirim sekali per lawan baru (kalau ome.tv
  menyediakan kolom chat; kalau tidak ada, tombolnya melapor).
- **TTS**: bacakan chat lawan (kalau Web Speech API tersedia di WebView2).
- 📷 Foto kamera sendiri, 📌 always-on-top, ⬇️ ekspor riwayat sesi (JSON).
- Toolbar tetap membawa fitur lama: Next/Stop, volume, sensor blur video lawan,
  blur latar + latar panggung (Kampung/Warung/Pos Ronda), terang wajah, zoom,
  filter negara, catatan lawan, mute/kamera, pengingat, mode hemat, statistik
  WebRTC, transkrip lokal, cache, reset sesi, mode aman, panik.

## Shortcut

| Tombol | Fungsi |
| --- | --- |
| Spasi / → | Next (atau Start kalau belum mulai) |
| Esc | Stop |
| M / C | Mute / kamera on-off |
| P | Panik (stop + minimize) |
| F8 | Buka/tutup panel helper |
| F9 | Sembunyikan/tampilkan toolbar |

## Uji sendiri

Tersedia self-test yang menjalankan `spoofer.js` / `helper.js` di Edge/Chrome asli
lewat DevTools Protocol (tanpa dependency npm, Node 22+):

```powershell
node tools/fp-test.mjs                          # 31 pemeriksaan sidik jari
node tools/fp-test.mjs tools/ui-selftest.html   # 23 pemeriksaan panel helper
```

Hasil terakhir di mesin build: **31 PASS / 0 FAIL** (sidik jari) dan
**23 PASS / 0 FAIL** (panel). Yang diuji antara lain: UA/platform/core/RAM/bahasa/
timezone/layar/dpr, WebGL vendor+renderer, determinisme noise canvas & audio
(berubah saat noise dimatikan), jitter rect, tidak ada IP privat di ICE candidate,
label + deviceId kamera-mikrofon, kamera virtual benar-benar mengirim frame
640×480, overlay peringatan benar-benar jadi `display:none`.

## Build

Butuh Rust + MSVC Build Tools + WebView2 runtime:

```powershell
cargo install tauri-cli --version "^2"
cargo tauri build
```

Atau andalkan GitHub Actions: `.github/workflows/build-windows.yml` membuat
installer MSI/NSIS setiap push ke `main` (artefak `OmeHelper-windows`).

## Batasan yang jujur

- Deteksi & moderasi di **sisi server** ome.tv tidak diubah: yang diubah adalah
  data yang dikirim klien. Kalau mereka memutuskan berdasarkan isi video/kebiasaan
  sesi, itu tetap terjadi.
- Kalau sidik jari baru tetap "dikenali", urutan yang masuk akal dicoba:
  Rotasi Live → Rotasi + Reload → Identitas Baru → ganti IP (proxy).
- Proxy `socks5` tanpa autentikasi paling mulus di WebView2; `http://user:pass@host`
  kadang memunculkan dialog autentikasi bawaan Edge.
- Panel helper hidup di halaman, jadi ikut hilang kalau ome.tv melakukan reload
  penuh — skrip diinjeksi ulang otomatis saat navigasi.

## Riwayat versi

- **v2.0.0** — spoofer identitas (navigator/screen/WebGL/canvas/audio/timezone/rects/WebRTC),
  profil WebView2 per identitas, proxy + rotasi, kamera virtual (avatar/gambar/video/beku)
  dengan fallback anti "kamera mati", pembunuh overlay + auto-dismiss + anti-AFK,
  panel 5 tab, ubah suara, boost volume, auto-next berbasis aturan, self-test CDP.
- **v1.5.0** — perbaikan layar hitam: injeksi aman menunggu app siap + Mode Aman.
- **v1.4.0** — sembunyikan landing promosi mobile, tampilkan `#app` saja.
- **v1.3.0** — sensor video lawan, latar panggung virtual, toolbar ramping.
- **v1.2.0** — blur latar, mode hemat, statistik WebRTC, panik, filter, catatan, zoom, transkrip.
- **v1.1.0** — UA desktop Chrome agar `ome.tv` membuka app, bukan landing mobile + Reset Sesi.
