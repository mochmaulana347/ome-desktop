// Ome Helper v2.1 — injeksi visual saja.
// Deteksi & moderasi OmeTV di sisi mereka TIDAK diubah dan tetap berjalan.
//
// Perbaikan v1.8 (semua helper mati di v1.7):
// 1. Mode Aman TIDAK lagi persisten mematikan segalanya: flag dikonsumsi
//    sekali pakai. Boot selalu memasang toolbar+interval+observer.
// 2. Kontrol OmeTV adalah <div> (.next-button, #start-button, dll), bukan
//    <button> — pencarian kontrol kini selector class + teks semua elemen.
// 3. Pipeline kamera selalu aktif (pass-through) supaya Blur/Terang/Zoom
//    yang dinyalakan SETELAH kamera jalan tetap berpengaruh seketika.
// 4. Video sendiri/lawan dibedakan dari class container OmeTV, bukan
//    tebakan ukuran terkecil.
// 5. Sensor blur ulang otomatis saat stream lawan berganti (Next dari
//    tombol bawaan OmeTV pun terdeteksi).
// 6. Mode hemat hanya parameter sender yang valid (receiver ditolak
//    WebRTC sehingga dulu hemat tidak berpengaruh apa-apa).
// 7. Toolbar satu baris scroll horizontal, tidak lagi wrap menutupi
//    kontrol OmeTV di bawahnya.
(function () {
  if (window.top !== window) return;
  if (!/(^|\.)ome\.tv$/.test(location.hostname)) return;
  // Terdampar di versi mobile -> balik ke desktop, sekali saja
  // (penanda waktu mencegah loop redirect).
  if (location.hostname === 'm.ome.tv') {
    try {
      var lastBounce = +sessionStorage.getItem('ohDesktopBounce') || 0;
      if (Date.now() - lastBounce > 30000) {
        sessionStorage.setItem('ohDesktopBounce', String(Date.now()));
        location.replace('https://ome.tv/');
        return;
      }
    } catch (e) {}
  }
  if (window.__omeHelper) return;
  window.__omeHelper = true;

  // ---------- Identitas desktop (dipasang paling awal) ----------
  // Script ini jalan sebelum script halaman (initialization script
  // WebView2), jadi deteksi perangkat OmeTV membaca sinyal desktop:
  // UA Chrome Windows (diset juga di Rust), platform Win32,
  // userAgentData mobile:false platform Windows, tanpa touch
  // (maxTouchPoints 0, tidak ada ontouchstart), pointer fine + hover.
  // Ini memang aplikasi desktop Windows; sinyalnya dibuat konsisten
  // karena WebView2 mentah campur aduk (UA desktop tapi client hints
  // Edge WebView + touch laptop) sehingga dianggap mobile.
  var DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  function defNav(prop, value) {
    try {
      Object.defineProperty(navigator, prop, {
        get: function () { return value; }, configurable: true
      });
    } catch (e) {}
  }
  defNav('userAgent', DESKTOP_UA);
  defNav('appVersion', DESKTOP_UA.replace('Mozilla/', ''));
  defNav('platform', 'Win32');
  defNav('vendor', 'Google Inc.');
  defNav('maxTouchPoints', 0);
  defNav('msMaxTouchPoints', 0);
  var UA_BRANDS = [
    { brand: 'Chromium', version: '140' },
    { brand: 'Google Chrome', version: '140' },
    { brand: 'Not=A?Brand', version: '24' }
  ];
  defNav('userAgentData', {
    brands: UA_BRANDS,
    mobile: false,
    platform: 'Windows',
    getHighEntropyValues: function (hints) {
      var all = {
        architecture: 'x86', bitness: '64', brands: UA_BRANDS,
        fullVersionList: UA_BRANDS.map(function (b) {
          return { brand: b.brand, version: b.version + '.0.0.0' };
        }),
        mobile: false, model: '', platform: 'Windows',
        platformVersion: '10.0.0', uaFullVersion: '140.0.0.0',
        wow64: false
      };
      var out = { brands: all.brands, mobile: false, platform: 'Windows' };
      (hints || []).forEach(function (h) { if (h in all) out[h] = all[h]; });
      return Promise.resolve(out);
    },
    toJSON: function () {
      return { brands: UA_BRANDS, mobile: false, platform: 'Windows' };
    }
  });
  try { delete window.ontouchstart; } catch (e) {}
  try { delete window.ontouchend; } catch (e) {}
  try { delete window.ontouchmove; } catch (e) {}
  // Media query pointer/hover: desktop mouse, bukan layar sentuh.
  if (window.matchMedia) {
    var origMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = function (query) {
      var q = String(query).toLowerCase().replace(/\s+/g, '');
      if (q.indexOf('(pointer:fine)') >= 0 || q.indexOf('(any-pointer:fine)') >= 0 ||
          q.indexOf('(hover:hover)') >= 0 || q.indexOf('(any-hover:hover)') >= 0)
        return origMatchMedia('(min-width: 1px)');
      if (q.indexOf('(pointer:coarse)') >= 0 || q.indexOf('(any-pointer:coarse)') >= 0 ||
          q.indexOf('(hover:none)') >= 0 || q.indexOf('(any-hover:none)') >= 0 ||
          q.indexOf('(pointer:none)') >= 0)
        return origMatchMedia('(max-width: 1px)');
      return origMatchMedia(query);
    };
  }
  // Meta viewport jangan mengunci lebar mobile / zoom.
  function fixViewportMeta() {
    try {
      var meta = document.querySelector('meta[name="viewport"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'viewport';
        (document.head || document.documentElement).appendChild(meta);
      }
      var want = 'width=device-width, initial-scale=1';
      if (meta.getAttribute('content') !== want) meta.setAttribute('content', want);
    } catch (e) {}
  }

  // Mode Aman sekali pakai: baca lalu HAPUS flag-nya. Reload berikutnya
  // otomatis normal lagi, tidak terjebak mati selamanya seperti v1.7.
  var GUEST_BOOT = /[?&]oh_guest=1\b/.test(location.search);
  var SAFE_BOOT = false;
  try {
    SAFE_BOOT = localStorage.getItem('ohSafeBoot') === '1';
    if (SAFE_BOOT) localStorage.removeItem('ohSafeBoot');
  } catch (e) {}

  var state = {
    nextCount: 0, startedAt: Date.now(), chatStartedAt: null,
    barVisible: true, volume: 1, blur: false, bright: 100, zoom: 1,
    bgMode: 'blur', sensor: true, revealed: false, hemat: false,
    remindMin: 0, reminded: false, transcript: false, safeMode: SAFE_BOOT
  };

  function invoke(cmd, args) {
    var inv = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
    if (!inv) return Promise.reject(new Error('jembatan aplikasi tidak tersedia'));
    return inv(cmd, args || {});
  }

  // ---------- Kamera sendiri: pipeline canvas selalu aktif ----------
  // State dibaca tiap frame, jadi toggle kapan pun langsung berpengaruh.
  var camState = { raf: 0, srcVideo: null };
  function drawStage(ctx, W, H, mode) {
    ctx.fillStyle = mode === 'ronda' ? '#1b2340' : '#aee2ff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = mode === 'ronda' ? '#2c3a2e' : '#7ec850';
    ctx.fillRect(0, H * 0.72, W, H * 0.28);
    function house(x, y, w, hh, wall, roof) {
      ctx.fillStyle = wall; ctx.fillRect(x, y, w, hh);
      ctx.fillStyle = roof; ctx.beginPath();
      ctx.moveTo(x - w * 0.08, y); ctx.lineTo(x + w / 2, y - hh * 0.45);
      ctx.lineTo(x + w * 1.08, y); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#5b3a1e'; ctx.fillRect(x + w * 0.4, y + hh * 0.45, w * 0.2, hh * 0.55);
      ctx.fillStyle = '#ffe9a8';
      ctx.fillRect(x + w * 0.12, y + hh * 0.25, w * 0.18, hh * 0.22);
      ctx.fillRect(x + w * 0.7, y + hh * 0.25, w * 0.18, hh * 0.22);
    }
    if (mode === 'warung') {
      house(W * 0.05, H * 0.38, W * 0.34, H * 0.34, '#f6d8a8', '#b3543f');
      house(W * 0.62, H * 0.38, W * 0.34, H * 0.34, '#cfe8d8', '#3f7d5a');
      ctx.fillStyle = '#7c2d12'; ctx.fillRect(W * 0.30, H * 0.30, W * 0.40, H * 0.09);
      ctx.fillStyle = '#fff7ed'; ctx.font = 'bold ' + Math.round(H * 0.055) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.fillText('WARUNG KOPI', W / 2, H * 0.365);
    } else if (mode === 'ronda') {
      ctx.fillStyle = '#f5e6b8'; ctx.beginPath(); ctx.arc(W * 0.85, H * 0.16, H * 0.06, 0, 7); ctx.fill();
      house(W * 0.08, H * 0.42, W * 0.30, H * 0.30, '#8a6b4a', '#5b3a1e');
      house(W * 0.64, H * 0.42, W * 0.30, H * 0.30, '#7a5c40', '#4a2f18');
      ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(W / 2, H * 0.34, H * 0.035, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff7ed'; ctx.font = 'bold ' + Math.round(H * 0.05) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.fillText('POS RONDA', W / 2, H * 0.30);
    } else {
      house(W * 0.04, H * 0.40, W * 0.30, H * 0.32, '#fde68a', '#b91c1c');
      house(W * 0.66, H * 0.40, W * 0.30, H * 0.32, '#bfdbfe', '#1d4ed8');
      ctx.fillStyle = '#fef3c7'; ctx.font = 'bold ' + Math.round(H * 0.05) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.fillText('KAMPUNG', W / 2, H * 0.24);
    }
  }

  function processStream(stream) {
    var track = stream.getVideoTracks()[0];
    if (!track || typeof HTMLCanvasElement === 'undefined' ||
        !document.createElement('canvas').captureStream) return Promise.resolve(stream);
    var settings = {};
    try { settings = track.getSettings() || {}; } catch (e) {}
    var v = document.createElement('video');
    v.muted = true; v.playsInline = true;
    v.srcObject = new MediaStream([track]);
    var c = document.createElement('canvas');
    c.width = Math.min(settings.width || 640, 1280);
    c.height = Math.min(settings.height || 480, 720);
    var ctx = c.getContext('2d');
    camState.srcVideo = v;
    function draw() {
      camState.raf = requestAnimationFrame(draw);
      if (v.readyState < 2 || !v.videoWidth) return;
      if (c.width !== v.videoWidth || c.height !== v.videoHeight) {
        c.width = v.videoWidth; c.height = v.videoHeight;
      }
      var W = c.width, H = c.height;
      var bright = 'brightness(' + state.bright + '%) contrast(105%)';
      if (state.blur) {
        if (state.bgMode !== 'blur') {
          ctx.filter = 'none'; drawStage(ctx, W, H, state.bgMode);
        } else {
          ctx.filter = bright + ' blur(14px)';
          ctx.drawImage(v, -20, -20, W + 40, H + 40);
        }
        ctx.filter = bright;
        ctx.save(); ctx.beginPath();
        ctx.ellipse(W / 2, H * 0.52, W * 0.30, H * 0.48, 0, 0, Math.PI * 2);
        ctx.clip(); ctx.drawImage(v, 0, 0, W, H); ctx.restore();
      } else if (state.zoom !== 1) {
        ctx.filter = bright;
        var zw = W / state.zoom, zh = H / state.zoom;
        ctx.drawImage(v, (W - zw) / 2, (H - zh) / 2, zw, zh, 0, 0, W, H);
      } else {
        ctx.filter = bright;
        ctx.drawImage(v, 0, 0, W, H);
      }
      ctx.filter = 'none';
    }
    // Tunggu frame pertama sebelum menyerahkan stream ke OmeTV, supaya
    // preview tidak hitam. Timeout -> serahkan stream asli apa adanya.
    return new Promise(function (resolve) {
      var done = false;
      function finish(ok) {
        if (done) return; done = true;
        if (!ok) { resolve(stream); return; }
        draw();
        var out = c.captureStream(30);
        stream.getAudioTracks().forEach(function (t) { out.addTrack(t); });
        // Track asli berhenti (kamera dimatikan) -> hentikan pipeline.
        track.addEventListener('ended', function () {
          cancelAnimationFrame(camState.raf);
          out.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        });
        resolve(out);
      }
      v.addEventListener('loadeddata', function () { finish(true); });
      setTimeout(function () { finish(v.readyState >= 2); }, 2500);
      v.play().catch(function () {});
    });
  }

  if (!SAFE_BOOT && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    var origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = function (constraints) {
      constraints = constraints || {}; // jangan ubah constraint OmeTV
      return origGUM(constraints).then(function (stream) {
        if (!stream.getVideoTracks().length) return stream;
        // DEFAULT AMAN: tanpa efek aktif, stream asli diteruskan apa
        // adanya. Pipeline canvas selalu-aktif v1.8/1.9 diduga ikut
        // bikin boot OmeTV putih di WebView2 user (mode aman bisa).
        if (!state.blur && state.bright === 100 && state.zoom === 1) return stream;
        return processStream(stream).catch(function () { return stream; });
      });
    };
  }

  // ---------- WebRTC: statistik + mode hemat ----------
  var peerConns = [];
  if (!SAFE_BOOT && window.RTCPeerConnection) {
    var OrigPC = window.RTCPeerConnection;
    // Subclass asli: instanceof/prototype/statik tetap utuh. Wrapper
    // fungsi lama yang mengembalikan objek lain bisa mematahkan cek
    // internal OmeTV dan ikut menyebabkan layar putih.
    var WrappedPC = class extends OrigPC {
      constructor(cfg) {
        super(cfg);
        peerConns.push(this);
        this.addEventListener('connectionstatechange', () => {
          if (this.connectionState === 'connected' && state.hemat) applyHemat();
          if (this.connectionState === 'closed' || this.connectionState === 'failed')
            peerConns = peerConns.filter((x) => x !== this);
        });
      }
    };
    window.RTCPeerConnection = WrappedPC;
    if (window.webkitRTCPeerConnection) window.webkitRTCPeerConnection = WrappedPC;
  }
  function applyHemat() {
    // Hanya sender: parameter receiver (maxBitrate/scaleResolutionDownBy)
    // tidak valid dan membuat setParameters ditolak seluruhnya.
    peerConns.forEach(function (pc) {
      try {
        pc.getSenders().forEach(function (sd) {
          if (!sd.track || sd.track.kind !== 'video' || !sd.getParameters) return;
          var p = sd.getParameters();
          p.encodings = (p.encodings && p.encodings.length) ? p.encodings : [{}];
          p.encodings.forEach(function (e) {
            if (state.hemat) { e.maxBitrate = 300000; e.maxFramerate = 15; e.scaleResolutionDownBy = 2; }
            else { delete e.maxBitrate; delete e.maxFramerate; delete e.scaleResolutionDownBy; }
          });
          if (sd.setParameters) sd.setParameters(p).catch(function () {});
        });
      } catch (e) {}
    });
  }
  var lastBytes = 0, lastStatsAt = 0;
  function pollStats() {
    var el = document.getElementById('oh-net');
    if (!el) return;
    var pc = peerConns[peerConns.length - 1];
    if (!pc || !pc.getStats) { el.textContent = '📶 —'; return; }
    pc.getStats(null).then(function (report) {
      var ping = null, bytes = 0, loss = null, w = 0, hh = 0;
      report.forEach(function (st) {
        if (st.type === 'candidate-pair' && st.state === 'succeeded' && st.currentRoundTripTime != null)
          ping = Math.round(st.currentRoundTripTime * 1000);
        if (st.type === 'inbound-rtp' && st.kind === 'video') {
          bytes = st.bytesReceived || 0;
          if (st.packetsLost != null && st.packetsReceived)
            loss = Math.round(1000 * st.packetsLost / (st.packetsLost + st.packetsReceived)) / 10;
          w = st.frameWidth || w; hh = st.frameHeight || hh;
        }
      });
      var now = Date.now(), kbps = null;
      if (lastBytes && now > lastStatsAt) kbps = Math.round((bytes - lastBytes) * 8 / (now - lastStatsAt));
      lastBytes = bytes; lastStatsAt = now;
      el.textContent = '📶 ' + (ping != null ? ping + 'ms' : '—') +
        (kbps != null ? ' · ' + kbps + 'kbps' : '') +
        (loss != null ? ' · loss ' + loss + '%' : '') +
        (w ? ' · ' + w + 'x' + hh : '');
    }).catch(function () { el.textContent = '📶 —'; });
  }

  // ---------- Video sendiri / lawan ----------
  function videos() {
    return Array.prototype.slice.call(document.querySelectorAll('video')).filter(function (v) {
      var r = v.getBoundingClientRect();
      return r.width > 40 && r.height > 40 && !v.closest('#ome-helper-bar');
    });
  }
  function ownVideo() {
    var v = document.querySelector(
      '.video-container__local-video video, .local-video video, video.local, [class*="local-video"] video');
    if (v) return v;
    var vs = videos();
    if (!vs.length) return null;
    // Cadangan: yang muted / paling kecil = preview sendiri.
    var muted = vs.filter(function (x) { return x.muted; });
    var pool = muted.length ? muted : vs;
    pool.sort(function (a, b) {
      var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return (ra.width * ra.height) - (rb.width * rb.height);
    });
    return pool[0];
  }
  function remoteVideos() {
    var v = document.querySelectorAll(
      '.video-container__remote-video video, .remote-video video, [class*="remote-video"] video');
    if (v.length) return Array.prototype.slice.call(v);
    var own = ownVideo();
    return videos().filter(function (x) { return x !== own; });
  }
  function applyVolume() {
    var own = ownVideo();
    document.querySelectorAll('video,audio').forEach(function (m) {
      if (m === own) return;
      try { m.volume = state.volume; if (state.volume === 0) m.muted = true; else if (m.dataset.ohMuted) { m.muted = false; delete m.dataset.ohMuted; } } catch (e) {}
      if (state.volume === 0) m.dataset.ohMuted = '1';
    });
  }

  // ---------- Sensor video lawan ----------
  var lastRemoteStreamId = null;
  function applySensor() {
    remoteVideos().forEach(function (v) {
      // Stream lawan berganti = orang baru = blur lagi otomatis.
      var sid = v.srcObject ? (v.srcObject.id || '') : '';
      if (sid && lastRemoteStreamId !== null && sid !== lastRemoteStreamId && state.sensor) {
        state.revealed = false;
      }
      if (sid) lastRemoteStreamId = sid;
    });
    // Aturan CSS !important, bukan inline style: render ulang OmeTV
    // menimpa inline style tiap frame sehingga sensor lama lepas terus.
    // Aturan ini menempel ke container remote apa pun video di dalamnya,
    // termasuk poster/preview gambar lawan.
    var on = state.sensor && !state.revealed;
    var st = document.getElementById('oh-sensor-css');
    if (on && !st) {
      st = document.createElement('style'); st.id = 'oh-sensor-css';
      st.textContent =
        '[class*="remote-video"] video,[class*="remote-video"] img,' +
        '.video-container__remote-video video,.video-container__remote-video img' +
        '{filter:blur(28px) brightness(0.85)!important}';
      document.documentElement.appendChild(st);
    } else if (!on && st) {
      st.remove();
    }
    // Cadangan inline untuk video lawan di luar container ber-class remote.
    remoteVideos().forEach(function (v) {
      if (on) v.style.setProperty('filter', 'blur(28px) brightness(0.85)', 'important');
      else v.style.removeProperty('filter');
    });
  }
  // Klik di area video lawan (termasuk overlay di atasnya) = tampilkan.
  document.addEventListener('click', function (e) {
    if (!state.sensor || state.revealed) return;
    var t = e.target;
    if (t.closest && t.closest('#ome-helper-bar')) return;
    if (t.closest && t.closest('[class*="remote-video"], .video-container__remote-video')) {
      state.revealed = true; applySensor(); toast('Video lawan ditampilkan');
    }
  }, true);

  // ---------- Kontrol OmeTV (div, bukan button) ----------
  var LABELS = {
    next: ['next', 'berikutnya', 'selanjutnya', 'далее', 'siguiente', 'suivant', 'weiter', 'próximo', 'sonraki'],
    start: ['start', 'mulai', 'start chatting', 'mulai ngobrol', 'start chatting now!', 'начать', 'empezar', 'commencer'],
    stop: ['stop', 'berhenti', 'end', 'akhiri', 'disconnect', 'putuskan', 'стоп', 'detener', 'arrêter']
  };
  function visible(el) {
    var r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return false;
    var cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
  }
  function findControl(kind) {
    var selectors = {
      next: '.next-button, [class*="next-button"], .buttons__button--next',
      start: '#start-button, .ip-btn-start, [class*="start-button"]',
      stop: '[class*="stop-button"], .buttons__button--stop'
    }[kind];
    if (selectors) {
      var found = document.querySelectorAll(selectors);
      for (var i = 0; i < found.length; i++) {
        if (!found[i].closest('#ome-helper-bar') && visible(found[i])) return found[i];
      }
    }
    // Cadangan teks: semua elemen, teks pendek persis/awalan label,
    // pilih yang areanya paling kecil (tombolnya, bukan wadahnya).
    var labels = LABELS[kind] || [];
    var best = null, bestArea = Infinity;
    var els = document.querySelectorAll('button,a,[role="button"],div,span');
    for (var j = 0; j < els.length; j++) {
      var el = els[j];
      if (el.closest && el.closest('#ome-helper-bar')) continue;
      if (el.querySelector && el.querySelector('video')) continue;
      var t = ((el.innerText || el.getAttribute('aria-label') || '') + '').trim().toLowerCase();
      if (!t || t.length > 30) continue;
      var hit = labels.some(function (l) { return t === l || t.indexOf(l + ' ') === 0 || t.indexOf(l + '!') === 0; });
      if (!hit || !visible(el)) continue;
      var r = el.getBoundingClientRect(), area = r.width * r.height;
      if (area < bestArea) { bestArea = area; best = el; }
    }
    return best;
  }
  function press(el) {
    // React/OmeTV kadang hanya dengar event mouse lengkap, bukan .click().
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (type) {
      try {
        el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
      } catch (e) {}
    });
  }
  function onNext(kind) {
    state.nextCount++; state.chatStartedAt = Date.now();
    state.reminded = false; state.revealed = false;
    applySensor(); updateStats();
    toast((kind === 'start' ? 'Mulai' : 'Next') + ' #' + state.nextCount);
  }
  function clickNext() {
    var btn = findControl('next') || findControl('start');
    if (!btn) { toast('Tombol Next/Start OmeTV tidak ketemu — mulai dulu dari tombol Start di halaman'); return; }
    press(btn); onNext('next');
  }
  function clickStop() {
    var btn = findControl('stop');
    if (!btn) { toast('Tombol Stop tidak ketemu (mungkin belum mulai chat)'); return; }
    press(btn); state.chatStartedAt = null; toast('Stop');
  }
  // Deteksi Next/Start/Stop dari tombol bawaan OmeTV sendiri.
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t.closest || t.closest('#ome-helper-bar')) return;
    if (t.closest('.next-button,[class*="next-button"]')) onNext('next');
    else if (t.closest('#start-button,.ip-btn-start')) onNext('start');
  }, true);

  function findButton(labels) {
    var els = document.querySelectorAll('button,a,[role="button"],div,span');
    var best = null, bestArea = Infinity;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.closest && el.closest('#ome-helper-bar')) continue;
      var t = ((el.innerText || el.getAttribute('aria-label') || el.title || '') + '').trim().toLowerCase();
      if (!t || t.length > 40) continue;
      if (!labels.some(function (l) { return t.indexOf(l) >= 0; })) continue;
      if (!visible(el)) continue;
      var r = el.getBoundingClientRect(), area = r.width * r.height;
      if (area < bestArea) { bestArea = area; best = el; }
    }
    return best;
  }
  function toggleMicCam(kind) {
    // Langsung matikan/nyalakan track sendiri: pasti jalan, tidak
    // bergantung tombol bawaan yang mungkin tidak ketemu.
    var v = camState.srcVideo;
    var stream = v && v.srcObject;
    if (kind === 'cam' && stream) {
      var vt = stream.getVideoTracks()[0];
      if (vt) { vt.enabled = !vt.enabled; toast('Kamera: ' + (vt.enabled ? 'ON' : 'OFF')); return; }
    }
    var btn = findButton(kind === 'mic'
      ? ['mute', 'unmute', 'microphone', 'mikrofon']
      : ['camera off', 'camera on', 'turn off camera', 'kamera', 'video off', 'video on']);
    if (btn) { press(btn); toast((kind === 'mic' ? 'Mikrofon' : 'Kamera') + ' di-toggle'); }
    else toast('Tombol ' + kind + ' bawaan tidak ketemu; pakai menu settings OmeTV');
  }
  function openFilter() {
    var btn = document.querySelector('.country-filter__button, [class*="country-filter"], [class*="language-selector"]') ||
      findButton(['filter', 'country', 'negara', 'language', 'bahasa', 'countries']);
    if (btn && visible(btn)) { press(btn); toast('Menu filter dibuka — pilih negara/bahasa di situ'); }
    else toast('Menu filter tidak ketemu; cari ikon filter/negara di halaman');
  }
  function panic() {
    clickStop();
    invoke('minimize_window').catch(function () {});
    toast('Panik: stop + minimize');
  }

  // ---------- Catatan lokal ----------
  function loadNotes() {
    try { return JSON.parse(localStorage.getItem('omeHelperNotes') || '[]'); } catch (e) { return []; }
  }
  function readCountry() {
    var els = document.querySelectorAll('[class*="country"],[class*="location"],[data-country]');
    for (var i = 0; i < els.length; i++) {
      var t = (els[i].innerText || '').trim();
      if (t && t.length < 40) return t;
    }
    return '';
  }
  function saveNote(text) {
    var notes = loadNotes();
    notes.unshift({
      waktu: new Date().toISOString(), catatan: text,
      durasiDetik: state.chatStartedAt ? Math.round((Date.now() - state.chatStartedAt) / 1000) : 0,
      negara: readCountry()
    });
    try { localStorage.setItem('omeHelperNotes', JSON.stringify(notes.slice(0, 100))); } catch (e) {}
    return notes.length;
  }
  function showNotes() {
    var notes = loadNotes();
    if (!notes.length) { toast('Belum ada catatan. Tekan 📝 saat ngobrol.'); return; }
    alert('Riwayat & catatan lokal:\n\n' + notes.slice(0, 8).map(function (n) {
      return n.waktu.slice(0, 16).replace('T', ' ') + ' · ' + Math.floor(n.durasiDetik / 60) + 'm' +
        (n.negara ? ' · ' + n.negara : '') + ' · ' + n.catatan;
    }).join('\n'));
  }
  function beep() {
    try {
      var ac = new (window.AudioContext || window.webkitAudioContext)();
      var o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 880; g.gain.value = 0.05;
      o.connect(g); g.connect(ac.destination); o.start();
      setTimeout(function () { o.stop(); ac.close(); }, 350);
    } catch (e) {}
  }
  var recognition = null;
  function toggleTranscript() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Transkrip tidak tersedia: Web Speech API tidak ada di WebView2 ini'); return; }
    if (recognition) {
      recognition.stop(); recognition = null; state.transcript = false;
      markToggle('oh-transcript', false); toast('Transkrip mati'); return;
    }
    recognition = new SR();
    recognition.lang = 'id-ID'; recognition.continuous = true;
    recognition.onresult = function (ev) {
      var t = ev.results[ev.results.length - 1][0].transcript;
      toast('🎙️ ' + t.slice(0, 90)); saveNote('transkrip: ' + t.slice(0, 200));
    };
    recognition.onerror = function () { toast('Transkrip error/berhenti'); };
    recognition.start();
    state.transcript = true; markToggle('oh-transcript', true);
    toast('Transkrip lokal jalan (mikrofon sendiri)');
  }

  // ---------- Sembunyikan overlay peringatan wajah (visual saja) ----------
  var WARNING_PATTERNS = [
    /face (is )?not (detected|visible|found)/i, /no face (detected|found)/i,
    /show your face/i, /keep your face (visible|in)/i,
    /wajah (tidak|belum) (terdeteksi|terlihat|nongol)/i,
    /tunjukkan wajah/i, /pastikan wajah/i,
    /camera (is )?(covered|blocked|not visible)/i, /kamera (tertutup|terhalang)/i
  ];
  function hideWarningOverlays() {
    if (state.safeMode) return;
    try {
      document.querySelectorAll('div,section,aside,p,span').forEach(function (el) {
        if (el.closest && el.closest('#ome-helper-bar')) return;
        var text = (el.innerText || '').trim();
        if (!text || text.length > 220) return;
        if (!WARNING_PATTERNS.some(function (re) { return re.test(text); })) return;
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
        target.setAttribute('data-ome-helper-hidden', '1');
      });
    } catch (e) {}
  }

  // ---------- Popup "Are you there?" ----------
  // Cek kehadiran OmeTV. Ditutup otomatis HANYA bila user memang baru
  // saja aktif (klik/ketik asli <60 detik lalu) — jadi bukan memalsukan
  // kehadiran saat user pergi. Tanpa aktivitas: bunyi + toast saja.
  var lastActivityAt = Date.now();
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    document.addEventListener(ev, function (e) {
      if (e.isTrusted) lastActivityAt = Date.now();
    }, true);
  });
  var ARE_YOU_THERE = /are you (still )?there|masih di (sana|sini)|kamu masih|вы (ещё|еще) (здесь|тут)|sigues ah[ií]|êtes-vous toujours/i;
  var AFFIRM = ['yes', 'ya', "i'm here", 'im here', 'saya di sini', 'aku di sini', 'masih', 'continue', 'lanjut', 'ok', 'да', 'sí', 'oui'];
  var popupHandledAt = 0;
  function handleAreYouThere() {
    var els = document.querySelectorAll('div,section,aside');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.closest && el.closest('#ome-helper-bar')) continue;
      var text = (el.innerText || '').trim();
      if (!text || text.length > 300 || !ARE_YOU_THERE.test(text)) continue;
      if (!visible(el)) continue;
      // Wadah popup terkecil yang memuat teks itu + tombolnya.
      var box = el;
      for (var up = 0; up < 5 && box.parentElement; up++) {
        if (box.querySelector('button,a,[role="button"],div[class*="button"],div[class*="btn"]')) break;
        box = box.parentElement;
      }
      var btns = box.querySelectorAll('button,a,[role="button"],div,span');
      var target = null;
      for (var j = 0; j < btns.length; j++) {
        var t = ((btns[j].innerText || '') + '').trim().toLowerCase();
        if (t && t.length <= 24 && AFFIRM.indexOf(t) >= 0 && visible(btns[j])) { target = btns[j]; break; }
      }
      if (!target) continue;
      if (Date.now() - popupHandledAt < 5000) return;
      popupHandledAt = Date.now();
      if (Date.now() - lastActivityAt < 60000) {
        press(target);
        toast('Popup "Are you there" ditutup otomatis (kamu aktif)');
      } else {
        beep();
        toast('OmeTV nanya "Are you there?" — klik tombolnya kalau kamu di depan kamera');
      }
      return;
    }
  }


  // ---------- Mode Tamu (guest) ----------
  // Reset bersih lalu mulai dari halaman awal TANPA login Google.
  // Bila OmeTV menampilkan jalur tamu resmi (continue as guest / skip /
  // lewati), tombol itu yang ditekan otomatis. Bila OmeTV web tetap
  // memaksa login sosial, helper TIDAK mengakali login wall/ban
  // (tidak ada spoofing identitas/IP/fingerprint) — user diberi tahu
  // apa adanya. Ban akun/IP tetap berlaku apa pun modenya.
  function cleanLocalData() {
    try { localStorage.clear(); } catch (e) {}
    try { sessionStorage.clear(); } catch (e) {}
    var jobs = [];
    try {
      if (window.caches && caches.keys) jobs.push(caches.keys().then(function (ks) {
        return Promise.all(ks.map(function (k) { return caches.delete(k); }));
      }).catch(function () {}));
    } catch (e) {}
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations)
        jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) {
          return Promise.all(rs.map(function (r) { return r.unregister(); }));
        }).catch(function () {}));
    } catch (e) {}
    try {
      if (window.indexedDB && indexedDB.databases)
        jobs.push(indexedDB.databases().then(function (dbs) {
          return Promise.all((dbs || []).map(function (db) {
            return new Promise(function (res) {
              if (!db || !db.name) return res();
              var req = indexedDB.deleteDatabase(db.name);
              req.onsuccess = req.onerror = req.onblocked = function () { res(); };
              setTimeout(res, 1500);
            });
          }));
        }).catch(function () {}));
    } catch (e) {}
    return Promise.all(jobs);
  }
  function startGuest() {
    if (!confirm('Mulai sebagai tamu?\n\nSesi login (Google/Facebook/VK), cookie, cache, dan data situs OmeTV di aplikasi ini dihapus bersih, lalu OmeTV dimuat ulang dari awal tanpa login. Catatan lokal helper ikut terhapus.\n\nCatatan: kalau OmeTV tetap menampilkan login, berarti jalur tamu tidak disediakan di web saat ini. Ban akun/IP tidak hilang oleh reset ini.')) return;
    toast('Reset bersih, mulai sebagai tamu…', 5000);
    cleanLocalData().then(function () {
      return invoke('guest_session');
    }).catch(function () {
      location.href = 'https://ome.tv/?oh_guest=1';
    });
  }
  var GUEST_LABELS = ['continue as guest', 'as guest', 'guest', 'tamu',
    'lanjut sebagai tamu', 'tanpa login', 'without login', 'skip',
    'lewati', 'nanti saja', 'maybe later', 'not now'];
  var guestPressed = false, guestNoticeShown = false;
  function tryGuestEntry() {
    if (!GUEST_BOOT || guestPressed) return;
    var els = document.querySelectorAll('button,a,[role="button"],div,span');
    var best = null, bestArea = Infinity;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.closest && el.closest('#ome-helper-bar')) continue;
      if (el.querySelector && el.querySelector('video')) continue;
      var t = ((el.innerText || el.getAttribute('aria-label') || '') + '').trim().toLowerCase();
      if (!t || t.length > 40) continue;
      if (/google|facebook|vk/.test(t)) continue;
      if (/log ?in|masuk|sign ?in/.test(t) &&
          t.indexOf('tanpa login') < 0 && t.indexOf('without login') < 0) continue;
      var hit = GUEST_LABELS.some(function (l) { return t === l || t.indexOf(l) >= 0; });
      if (!hit || !visible(el)) continue;
      var r = el.getBoundingClientRect(), area = r.width * r.height;
      if (area < bestArea) { bestArea = area; best = el; }
    }
    if (best) {
      guestPressed = true;
      press(best);
      toast('Mode tamu: jalur tamu resmi OmeTV dipilih, tanpa login', 6000);
      return;
    }
    // Tidak ada tombol tamu: beri tahu sekali bila login wall terlihat.
    if (!guestNoticeShown) {
      var body = ((document.body && document.body.innerText) || '').toLowerCase();
      if (/continue with (google|facebook|vk)|login with google|masuk dengan google/.test(body)) {
        guestNoticeShown = true;
        toast('Sesi sudah bersih, tapi OmeTV web saat ini tetap minta login — tidak ada tombol tamu resmi di halaman ini', 9000);
      }
    }
  }

  // ---------- Toolbar ----------
  function toast(msg, ms) {
    var t = document.getElementById('ome-helper-toast');
    if (!t) return;
    t.textContent = msg; t.style.opacity = '1';
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.style.opacity = '0'; }, ms || 2800);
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
    var desk = document.getElementById('oh-desktop');
    if (desk) desk.textContent = '🖥 Desktop ' + innerWidth + '×' + innerHeight;
  }
  function buildBar() {
    if (document.getElementById('ome-helper-bar')) return;
    var bar = document.createElement('div');
    bar.id = 'ome-helper-bar';
    bar.innerHTML =
      '<span style="font-weight:800;color:#ffd166;white-space:nowrap">Ome Helper</span>' +
      '<button id="oh-next" title="Spasi / Panah kanan">⏭ Next</button>' +
      '<button id="oh-stop" title="Esc">⏹ Stop</button>' +
      '<label title="Volume lawan bicara">🔊 <input id="oh-vol" type="range" min="0" max="100" value="100" style="width:70px;vertical-align:middle"></label>' +
      '<button id="oh-sensor" title="Sensor video lawan: blur sampai diklik">🛡️ Sensor</button>' +
      '<label title="Latar kamera sendiri">🎭 <select id="oh-bg"><option value="blur">Blur</option><option value="kampung">Kampung</option><option value="warung">Warung</option><option value="ronda">Pos Ronda</option></select></label>' +
      '<button id="oh-blur" title="Blur latar kamera sendiri">🌫️ Blur</button>' +
      '<label title="Terang wajah">💡 <input id="oh-bright" type="range" min="60" max="160" value="100" style="width:60px;vertical-align:middle"></label>' +
      '<label title="Zoom kamera sendiri">🔎 <input id="oh-zoom" type="range" min="100" max="250" value="100" style="width:56px;vertical-align:middle"></label>' +
      '<button id="oh-filter" title="Filter negara/bahasa">🌍 Filter</button>' +
      '<button id="oh-note" title="Catat lawan bicara ini">📝 Catat</button>' +
      '<button id="oh-history" title="Riwayat & catatan lokal">🗂️</button>' +
      '<button id="oh-mic" title="Mute/unmute mikrofon (M)">🎙️</button>' +
      '<button id="oh-cam" title="Kamera on/off (C)">📹</button>' +
      '<label title="Pengingat menit obrolan, 0=mati">⏰ <input id="oh-remind" type="number" min="0" max="60" value="0" style="width:42px"></label>' +
      '<button id="oh-panic" title="Panik: stop + minimize (P)" style="background:#7f1d1d!important">🚨 Panik</button>' +
      '<button id="oh-hemat" title="Mode hemat: batasi bitrate/resolusi kirim">🐌 Hemat</button>' +
      '<span id="oh-net" title="Statistik koneksi WebRTC" style="color:#8be9c9;font-size:12px;white-space:nowrap">📶 —</span>' +
      '<span id="oh-desktop" title="Mode desktop + ukuran viewport" style="color:#8be9c9;font-size:12px;white-space:nowrap">🖥 Desktop</span>' +
      '<button id="oh-transcript" title="Transkrip omongan jadi teks lokal (bila didukung)">📜 Transkrip</button>' +
      '<button id="oh-guest" title="Mode tamu: reset sesi bersih, mulai tanpa login Google" style="background:#14532d!important">👤 Tamu</button>' +
      '<button id="oh-cache" title="Bersihkan cache saja, tetap login">🧹 Cache</button>' +
      '<button id="oh-reset" title="Reset sesi: hapus cookie/cache/data situs lalu muat ulang">♻️ Reset Sesi</button>' +
      '<button id="oh-safe" title="Mode aman sekali pakai: muat ulang tanpa hook bila layar hitam/putih">🆘 Mode Aman</button>' +
      '<span id="oh-stats" style="color:#b8b8d0;font-size:12px;white-space:nowrap"></span>' +
      '<button id="oh-hide" title="Sembunyikan toolbar (F9 tampil lagi)">✕</button>';
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;gap:7px;align-items:center;' +
      'padding:6px 10px;background:#17172a;color:#fff;font:13px system-ui,sans-serif;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;' +
      'border-bottom:3px solid #7c3aed;box-shadow:0 4px 18px rgba(0,0,0,.45);scrollbar-width:thin';
    var style = document.createElement('style');
    style.textContent = '#ome-helper-bar button{background:#26263a;color:#fff;border:1px solid #3d3d5c;border-radius:8px;' +
      'padding:5px 10px;cursor:pointer;font:600 12px system-ui;white-space:nowrap;flex:none}' +
      '#ome-helper-bar label{white-space:nowrap;flex:none}' +
      '#ome-helper-bar button:hover{background:#7c3aed}' +
      '#oh-next{background:#2dd4bf!important;color:#06231f!important;font-size:14px!important;padding:6px 18px!important}' +
      '#ome-helper-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:2147483647;' +
      'background:#17172a;color:#ffd166;padding:9px 16px;border-radius:12px;border:1px solid #7c3aed;' +
      'font:600 13px system-ui;opacity:0;transition:opacity .3s;pointer-events:none;max-width:90vw;text-align:center}';
    (document.body || document.documentElement).appendChild(style);
    (document.body || document.documentElement).appendChild(bar);
    var toastEl = document.createElement('div');
    toastEl.id = 'ome-helper-toast';
    (document.body || document.documentElement).appendChild(toastEl);

    document.getElementById('oh-next').onclick = clickNext;
    document.getElementById('oh-stop').onclick = clickStop;
    document.getElementById('oh-hide').onclick = function () {
      bar.style.display = 'none'; state.barVisible = false;
      toast('Toolbar disembunyikan — F9 buat tampil lagi');
    };
    document.getElementById('oh-vol').oninput = function (e) {
      state.volume = e.target.value / 100; applyVolume();
    };
    document.getElementById('oh-sensor').onclick = function () {
      state.sensor = !state.sensor; state.revealed = false;
      markToggle('oh-sensor', state.sensor); applySensor();
      toast('Sensor video lawan: ' + (state.sensor ? 'ON — klik video buat tampilkan' : 'OFF'));
    };
    document.getElementById('oh-blur').onclick = function () {
      state.blur = !state.blur; markToggle('oh-blur', state.blur);
      toast('Blur latar: ' + (state.blur ? 'ON (area tengah tetap tajam)' : 'OFF'));
    };
    document.getElementById('oh-bg').onchange = function (e) {
      state.bgMode = e.target.value; state.blur = true; markToggle('oh-blur', true);
      toast('Latar: ' + e.target.options[e.target.selectedIndex].text);
    };
    document.getElementById('oh-bright').oninput = function (e) { state.bright = +e.target.value; };
    document.getElementById('oh-zoom').oninput = function (e) { state.zoom = e.target.value / 100; };
    document.getElementById('oh-filter').onclick = openFilter;
    document.getElementById('oh-note').onclick = function () {
      var t = prompt('Catatan singkat lawan bicara ini (tersimpan lokal):');
      if (t) toast('Catatan tersimpan (' + saveNote(t) + ' total)');
    };
    document.getElementById('oh-history').onclick = showNotes;
    document.getElementById('oh-mic').onclick = function () { toggleMicCam('mic'); };
    document.getElementById('oh-cam').onclick = function () { toggleMicCam('cam'); };
    document.getElementById('oh-panic').onclick = panic;
    document.getElementById('oh-remind').onchange = function (e) {
      state.remindMin = +e.target.value || 0; state.reminded = false;
      toast(state.remindMin ? ('Pengingat di menit ke-' + state.remindMin) : 'Pengingat mati');
    };
    document.getElementById('oh-hemat').onclick = function () {
      state.hemat = !state.hemat; markToggle('oh-hemat', state.hemat); applyHemat();
      toast('Mode hemat: ' + (state.hemat ? 'ON — kiriman dibatasi 300kbps/15fps' : 'OFF') +
        (peerConns.length ? '' : ' (berlaku saat chat mulai)'));
    };
    document.getElementById('oh-transcript').onclick = toggleTranscript;
    document.getElementById('oh-cache').onclick = function () {
      var done = function () { toast('Cache dibersihkan, memuat ulang…'); setTimeout(function () { location.reload(); }, 600); };
      if (window.caches && caches.keys) {
        caches.keys().then(function (ks) {
          return Promise.all(ks.map(function (k) { return caches.delete(k); }));
        }).then(done).catch(done);
      } else done();
    };
    document.getElementById('oh-guest').onclick = startGuest;
    document.getElementById('oh-reset').onclick = function () {
      if (!confirm('Reset sesi? Cookie, cache, dan data situs OmeTV di aplikasi ini dihapus, lalu halaman dimuat ulang dari bersih.')) return;
      toast('Reset sesi berjalan…');
      cleanLocalData().then(function () { return invoke('reset_session'); }).catch(function (e) {
        toast('Reset lewat aplikasi gagal (' + e.message + '), memuat ulang biasa…');
        setTimeout(function () { location.href = 'https://ome.tv/'; }, 800);
      });
    };
    document.getElementById('oh-safe').onclick = function () {
      // Sekali pakai: reload berikutnya tanpa hook; sesudah itu normal lagi.
      try { localStorage.setItem('ohSafeBoot', '1'); } catch (e) {}
      toast('Mode Aman: memuat ulang bersih sekali…');
      setTimeout(function () { location.href = 'https://ome.tv/'; }, 500);
    };
    markToggle('oh-sensor', state.sensor);
    if (state.safeMode) markToggle('oh-safe', true);
    updateStats();
  }

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) return;
    if (e.code === 'Space' || e.code === 'ArrowRight') { e.preventDefault(); clickNext(); }
    else if (e.code === 'Escape') clickStop();
    else if (e.code === 'KeyM') toggleMicCam('mic');
    else if (e.code === 'KeyC') toggleMicCam('cam');
    else if (e.code === 'KeyP') panic();
    else if (e.code === 'F9') {
      var bar = document.getElementById('ome-helper-bar');
      if (bar) { state.barVisible = !state.barVisible; bar.style.display = state.barVisible ? 'flex' : 'none'; }
    }
  }, true);

  function appReady() {
    var app = document.getElementById('app');
    return !!(app && (app.querySelector('video') || app.children.length > 0));
  }
  function appOnly() {
    // PENYEBAB PUTIH v1.9: #page-wrap disembunyikan hanya karena #app
    // punya anak, padahal layar login/guest ada di dalamnya -> halaman
    // kosong, mode aman (yang melewati ini) baru bisa. Sekarang
    // #page-wrap TIDAK PERNAH disembunyikan; popup QR hanya saat chat
    // benar-benar jalan (ada video + tombol Next/Stop).
    if (state.safeMode) return;
    var chatReady = !!document.querySelector('#app video') &&
      !!(document.querySelector('.next-button,[class*="next-button"],[class*="stop-button"]'));
    var st = document.getElementById('oh-app-only');
    if (chatReady && !st) {
      st = document.createElement('style'); st.id = 'oh-app-only';
      // Chat sudah jalan di #app: landing promosi mobile (#page-wrap)
      // + popup QR download aplikasi disembunyikan. Sebelum chat
      // jalan keduanya TIDAK disentuh (layar login/start di sana,
      // menyembunyikannya = putih seperti v1.9).
      st.textContent = '#qr-code-popup{display:none!important}#page-wrap{display:none!important}body{padding-top:42px!important}';
      document.documentElement.appendChild(st);
    } else if (!chatReady && st) st.remove();
  }
  function watchdog() {
    setTimeout(function () {
      var text = ((document.body && document.body.innerText) || '').trim();
      if (appReady() || text.length > 400) {
        try { sessionStorage.removeItem('ohAutoSafe'); } catch (e) {}
        return;
      }
      // Putih di boot pertama: pulih sendiri sekali ke mode aman-lite
      // (hook mati, helper tetap jalan), tidak menunggu klik manual.
      try {
        if (!state.safeMode && !sessionStorage.getItem('ohAutoSafe')) {
          sessionStorage.setItem('ohAutoSafe', '1');
          localStorage.setItem('ohSafeBoot', '1');
          location.href = 'https://ome.tv/';
          return;
        }
      } catch (e) {}
      if (document.getElementById('oh-whitescreen')) return;
      var box = document.createElement('div');
      box.id = 'oh-whitescreen';
      box.style.cssText = 'position:fixed;inset:0;top:42px;z-index:2147483646;background:#17172a;color:#fff;display:grid;place-items:center;font:16px system-ui;text-align:center;padding:24px';
      box.innerHTML = '<div><h2>OmeTV belum tampil</h2><p>Halaman kosong/putih. Coba muat ulang bersih (Mode Aman sekali pakai) atau muat ulang biasa.</p>' +
        '<button id="oh-ws-safe" style="padding:12px 20px;border-radius:10px;border:0;background:#2dd4bf;font-weight:800;cursor:pointer">Muat Ulang Mode Aman</button> ' +
        '<button id="oh-ws-reload" style="padding:12px 20px;border-radius:10px;border:0;background:#ffd166;font-weight:800;cursor:pointer">Muat Ulang Biasa</button></div>';
      document.body.appendChild(box);
      document.getElementById('oh-ws-safe').onclick = function () {
        try { localStorage.setItem('ohSafeBoot', '1'); } catch (e) {}
        location.href = 'https://ome.tv/';
      };
      document.getElementById('oh-ws-reload').onclick = function () { location.reload(); };
    }, 7000);
  }

  function boot() {
    if (!document.body) { setTimeout(boot, 100); return; }
    buildBar();
    watchdog();
    if (state.safeMode) toast('Mode Aman: hook kamera/WebRTC mati, helper lain tetap jalan');
    fixViewportMeta();
    appOnly(); hideWarningOverlays(); handleAreYouThere(); applySensor(); tryGuestEntry();
    // Interval + observer SELALU jalan (dulu mati total di Mode Aman).
    var obsTimer = 0;
    var obs = new MutationObserver(function () {
      clearTimeout(obsTimer);
      obsTimer = setTimeout(function () {
        if (!document.getElementById('ome-helper-bar')) buildBar();
        hideWarningOverlays(); appOnly(); handleAreYouThere(); applySensor(); tryGuestEntry();
      }, 400);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(function () {
      updateStats(); applyVolume(); pollStats(); fixViewportMeta();
      applySensor(); appOnly(); handleAreYouThere(); tryGuestEntry();
      if (state.hemat && peerConns.length) applyHemat();
      if (state.remindMin && state.chatStartedAt && !state.reminded &&
          Date.now() - state.chatStartedAt >= state.remindMin * 60000) {
        state.reminded = true; beep();
        toast('Sudah ' + state.remindMin + ' menit ngobrol');
      }
    }, 1000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
