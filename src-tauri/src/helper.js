// Ome Helper — injeksi visual saja.
// Menyembunyikan overlay peringatan wajah/kamera dari tampilan.
// Deteksi & moderasi OmeTV di sisi mereka TIDAK diubah dan tetap berjalan.
(function () {
  if (window.__omeHelper) return;
  window.__omeHelper = true;

  var state = {
    nextCount: 0,
    startedAt: Date.now(),
    dark: true,
    barVisible: true,
    alwaysOnTop: false,
    volume: 1
  };

  var WARNING_PATTERNS = [
    /face (is )?not (detected|visible|found)/i,
    /no face (detected|found)/i,
    /show your face/i,
    /keep your face (visible|in)/i,
    /wajah (tidak|belum) (terdeteksi|terlihat|nongol)/i,
    /tunjukkan wajah/i,
    /pastikan wajah/i,
    /camera (is )?(covered|blocked|not visible)/i,
    /kamera (tertutup|terhalang)/i
  ];

  function hideWarningOverlays(root) {
    try {
      var scope = root && root.querySelectorAll ? root : document;
      var els = scope.querySelectorAll('div,section,aside,p,span');
      els.forEach(function (el) {
        if (el.id && el.id.indexOf('ome-helper') === 0) return;
        if (el.closest && el.closest('#ome-helper-bar')) return;
        var text = (el.innerText || '').trim();
        if (!text || text.length > 220) return;
        var hit = WARNING_PATTERNS.some(function (re) { return re.test(text); });
        if (!hit) return;
        // Naik ke wadah overlay terdekat, tapi jangan sampai menelan halaman.
        var target = el;
        for (var i = 0; i < 4 && target.parentElement; i++) {
          var p = target.parentElement;
          if (p === document.body || p === document.documentElement) break;
          var r = p.getBoundingClientRect();
          if (r.width > innerWidth * 0.92 && r.height > innerHeight * 0.92) break;
          if (p.querySelector && p.querySelector('video')) break;
          target = p;
          var pos = getComputedStyle(target).position;
          if (pos === 'absolute' || pos === 'fixed') break;
        }
        target.style.setProperty('display', 'none', 'important');
        target.setAttribute('data-ome-helper-hidden', 'warning-overlay-visual-only');
      });
    } catch (e) { /* diam saja */ }
  }

  function findButton(labels) {
    var candidates = document.querySelectorAll('button,[role="button"],a,input[type="button"],input[type="submit"]');
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.closest && el.closest('#ome-helper-bar')) continue;
      var t = ((el.innerText || el.value || el.getAttribute('aria-label') || '') + '').trim().toLowerCase();
      if (!t) continue;
      for (var j = 0; j < labels.length; j++) {
        if (t === labels[j] || t.indexOf(labels[j]) === 0) {
          var r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && !el.disabled) return el;
        }
      }
    }
    return null;
  }

  function clickNext() {
    var btn = findButton(['next', 'berikutnya', 'selanjutnya', 'start', 'mulai', 'start chatting', 'mulai ngobrol']);
    if (btn) {
      btn.click();
      state.nextCount++;
      updateStats();
      toast('Next #' + state.nextCount);
    } else {
      toast('Tombol Next/Start tidak ketemu di halaman');
    }
  }

  function clickStop() {
    var btn = findButton(['stop', 'berhenti', 'end', 'akhiri', 'disconnect', 'putuskan']);
    if (btn) { btn.click(); toast('Stop'); }
    else toast('Tombol Stop tidak ketemu');
  }

  function videos() {
    return Array.prototype.slice.call(document.querySelectorAll('video')).filter(function (v) {
      var r = v.getBoundingClientRect();
      return r.width > 40 && r.height > 40;
    });
  }
  function ownVideo() {
    var vs = videos();
    if (!vs.length) return null;
    // Preview sendiri biasanya paling kecil / muted.
    vs.sort(function (a, b) {
      var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return (ra.width * ra.height) - (rb.width * rb.height);
    });
    return vs[0];
  }
  function applyVolume() {
    videos().forEach(function (v) {
      if (v !== ownVideo()) { v.volume = state.volume; v.muted = state.volume === 0; }
    });
  }

  function screenshotOwn() {
    var v = ownVideo();
    if (!v || !v.videoWidth) { toast('Kamera sendiri belum tampil'); return; }
    try {
      var c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      var data = c.toDataURL('image/png').split(',')[1];
      if (window.__TAURI__ && window.__TAURI__.core) {
        window.__TAURI__.core.invoke('save_screenshot', { data: data })
          .then(function (path) { toast('Foto sendiri tersimpan: ' + path); })
          .catch(function (e) { toast('Gagal simpan: ' + e); });
      } else {
        var a = document.createElement('a');
        a.href = c.toDataURL('image/png'); a.download = 'ome-helper-saya.png'; a.click();
      }
    } catch (e) { toast('Screenshot gagal: ' + e.message); }
  }

  function toggleAlwaysOnTop() {
    state.alwaysOnTop = !state.alwaysOnTop;
    if (window.__TAURI__ && window.__TAURI__.core) {
      window.__TAURI__.core.invoke('set_always_on_top', { on: state.alwaysOnTop })
        .then(function () { toast('Always on top: ' + (state.alwaysOnTop ? 'ON' : 'OFF')); })
        .catch(function (e) { toast('Gagal: ' + e); });
    }
    markToggle('oh-top', state.alwaysOnTop);
  }

  function applyDark() {
    var id = 'ome-helper-dark';
    var old = document.getElementById(id);
    if (!state.dark) { if (old) old.remove(); return; }
    if (old) return;
    var s = document.createElement('style');
    s.id = id;
    s.textContent = 'html{background:#12121c!important}body{background:#12121c!important;color:#eee!important}';
    document.documentElement.appendChild(s);
  }

  function toast(msg) {
    var t = document.getElementById('ome-helper-toast');
    if (!t) return;
    t.textContent = msg;
    t.style.opacity = '1';
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.style.opacity = '0'; }, 2600);
  }
  function markToggle(id, on) {
    var el = document.getElementById(id);
    if (el) el.style.background = on ? '#7c3aed' : '#26263a';
  }
  function fmtTime(ms) {
    var s = Math.floor(ms / 1000);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), d = s % 60;
    return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(d).padStart(2, '0');
  }
  function updateStats() {
    var el = document.getElementById('oh-stats');
    if (el) el.textContent = '⏱ ' + fmtTime(Date.now() - state.startedAt) + ' · Next ' + state.nextCount + 'x';
  }

  function buildBar() {
    if (document.getElementById('ome-helper-bar')) return;
    var bar = document.createElement('div');
    bar.id = 'ome-helper-bar';
    bar.innerHTML =
      '<span style="font-weight:800;color:#ffd166">Ome Helper</span>' +
      '<button id="oh-next" title="Spasi / Panah kanan">⏭ Next</button>' +
      '<button id="oh-stop" title="Esc">⏹ Stop</button>' +
      '<label title="Volume lawan bicara">🔊 <input id="oh-vol" type="range" min="0" max="100" value="100" style="width:80px;vertical-align:middle"></label>' +
      '<button id="oh-shot" title="Foto frame kamera sendiri saja">📷 Saya</button>' +
      '<button id="oh-dark" title="Mode gelap paksa">🌙</button>' +
      '<button id="oh-top" title="Selalu di atas">📌</button>' +
      '<button id="oh-devices" title="Info kamera/mikrofon">🎥</button>' +
      '<button id="oh-cache" title="Bersihkan cache saja, tetap login">🧹 Cache</button>' +
      '<button id="oh-reset" title="Reset sesi: hapus cookie/cache/data situs lalu muat ulang">♻️ Reset Sesi</button>' +
      '<span id="oh-stats" style="color:#b8b8d0;font-size:12px"></span>' +
      '<button id="oh-hide" title="Sembunyikan toolbar (F9 tampil lagi)">✕</button>';
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;gap:8px;align-items:center;' +
      'padding:7px 12px;background:#17172a;color:#fff;font:14px system-ui,sans-serif;' +
      'border-bottom:3px solid #7c3aed;box-shadow:0 4px 18px rgba(0,0,0,.45);flex-wrap:wrap';
    var style = document.createElement('style');
    style.textContent = '#ome-helper-bar button{background:#26263a;color:#fff;border:1px solid #3d3d5c;border-radius:9px;' +
      'padding:6px 12px;cursor:pointer;font:600 13px system-ui}#ome-helper-bar button:hover{background:#7c3aed}' +
      '#oh-next{background:#2dd4bf!important;color:#06231f!important;font-size:15px!important;padding:7px 20px!important}' +
      '#ome-helper-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:2147483647;' +
      'background:#17172a;color:#ffd166;padding:9px 16px;border-radius:12px;border:1px solid #7c3aed;' +
      'font:600 13px system-ui;opacity:0;transition:opacity .3s;pointer-events:none;max-width:90vw}';
    document.documentElement.appendChild(style);
    document.documentElement.appendChild(bar);
    var toastEl = document.createElement('div');
    toastEl.id = 'ome-helper-toast';
    document.documentElement.appendChild(toastEl);

    document.getElementById('oh-next').onclick = clickNext;
    document.getElementById('oh-stop').onclick = clickStop;
    document.getElementById('oh-shot').onclick = screenshotOwn;
    document.getElementById('oh-top').onclick = toggleAlwaysOnTop;
    document.getElementById('oh-dark').onclick = function () {
      state.dark = !state.dark; applyDark(); markToggle('oh-dark', state.dark);
    };
    document.getElementById('oh-hide').onclick = function () {
      bar.style.display = 'none'; state.barVisible = false; toast('Toolbar disembunyikan — F9 buat tampil lagi');
    };
    document.getElementById('oh-vol').oninput = function (e) {
      state.volume = e.target.value / 100; applyVolume();
    };
    document.getElementById('oh-devices').onclick = function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        toast('API perangkat tidak tersedia di webview ini'); return;
      }
      navigator.mediaDevices.enumerateDevices().then(function (ds) {
        var cams = ds.filter(function (d) { return d.kind === 'videoinput'; });
        var mics = ds.filter(function (d) { return d.kind === 'audioinput'; });
        toast('Kamera: ' + cams.length + ' · Mikrofon: ' + mics.length +
          (cams[0] && cams[0].label ? ' · ' + cams[0].label : ' · (label muncul setelah izin kamera)'));
      }).catch(function (e) { toast('Gagal baca perangkat: ' + e.message); });
    };
    document.getElementById('oh-cache').onclick = function () {
      var done = function () { toast('Cache dibersihkan, memuat ulang…'); setTimeout(function(){ location.reload(); }, 600); };
      if (window.caches && caches.keys) {
        caches.keys().then(function (ks) {
          return Promise.all(ks.map(function (k) { return caches.delete(k); }));
        }).then(done).catch(done);
      } else done();
    };
    document.getElementById('oh-reset').onclick = function () {
      if (!confirm('Reset sesi? Cookie, cache, dan data situs OmeTV di aplikasi ini dihapus, lalu halaman dimuat ulang dari bersih.')) return;
      try {
        localStorage.clear(); sessionStorage.clear();
      } catch (e) {}
      var inv = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
      if (inv) {
        inv('reset_session').catch(function (e) { toast('Reset gagal: ' + e); });
      } else {
        toast('Perintah reset tidak tersedia, memuat ulang…');
        setTimeout(function(){ location.href = 'https://ome.tv/'; }, 600);
      }
    };
    markToggle('oh-dark', true);
    updateStats();
  }

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;
    if (e.code === 'Space' || e.code === 'ArrowRight') { e.preventDefault(); clickNext(); }
    else if (e.code === 'Escape') { clickStop(); }
    else if (e.code === 'F9') {
      var bar = document.getElementById('ome-helper-bar');
      if (bar) { state.barVisible = !state.barVisible; bar.style.display = state.barVisible ? 'flex' : 'none'; }
    }
  }, true);

  function boot() {
    buildBar();
    applyDark();
    hideWarningOverlays(document);
    var obs = new MutationObserver(function () {
      hideWarningOverlays(document);
      if (!document.getElementById('ome-helper-bar')) buildBar();
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(function () { updateStats(); applyVolume(); }, 1000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
