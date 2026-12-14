// Ome Helper — injeksi visual saja.
// Menyembunyikan overlay peringatan wajah/kamera dari tampilan.
// Deteksi & moderasi OmeTV di sisi mereka TIDAK diubah dan tetap berjalan.
(function () {
  // Hanya frame utama ome.tv. Injeksi ke iframe (captcha/login/CDN) bisa
  // membuat halaman putih karena hook RTC/getUserMedia ikut terpasang di sana.
  if (window.top !== window) return;
  if (!/(^|\.)ome\.tv$/.test(location.hostname)) return;
  if (window.__omeHelper) return;
  window.__omeHelper = true;
  var SAFE_BOOT = false;
  try { SAFE_BOOT = localStorage.getItem('ohSafeBoot') === '1'; } catch(e) {}

  var state = {
    nextCount: 0,
    startedAt: Date.now(),
    dark: false, safeMode: false,
    barVisible: true,
    alwaysOnTop: false,
    volume: 1, blur: false, bright: 100, chatStartedAt: null, remindMin: 0, reminded: false, hemat: false, zoom: 1, panX: 0, panY: 0, stats: null, transcript: false, sensor: true, revealed: false, bgMode: 'blur'
  };


  // --- Blur latar + terang wajah: proses stream kamera sendiri sebelum
  // diserahkan ke OmeTV. Segmentasi orang sungguhan butuh model ML besar;
  // pipeline ini memakai blur latar dengan area tengah (orang) tetap tajam
  // (vignette elips) + filter brightness/contrast. Jalan offline, ringan.
  var camState = { stream: null, raf: 0 };
  function processStream(stream) {
    var track = stream.getVideoTracks()[0];
    if (!track || !document.createElement('canvas').captureStream) return stream;
    var v = document.createElement('video');
    v.srcObject = new MediaStream([track]); v.muted = true; v.play().catch(function(){});
    var c = document.createElement('canvas'); c.width = 640; c.height = 480;
    var ctx = c.getContext('2d');
    function draw() {
      camState.raf = requestAnimationFrame(draw);
      if (v.readyState < 2) return;
      if (c.width !== v.videoWidth && v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; }
      var W = c.width, H = c.height;
      ctx.filter = 'brightness(' + state.bright + '%) contrast(105%)';
      if (state.blur) {
        if (state.bgMode !== 'blur') {
          ctx.filter = 'none';
          drawStage(ctx, W, H, state.bgMode);
        } else {
          ctx.filter += ' blur(14px)';
          ctx.drawImage(v, -20, -20, W + 40, H + 40);
        }
        ctx.filter = 'brightness(' + state.bright + '%) contrast(105%)';
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(W/2, H*0.52, W*0.30, H*0.48, 0, 0, Math.PI*2);
        ctx.clip();
        ctx.drawImage(v, 0, 0, W, H);
        ctx.restore();
      } else {
        var zw = W / state.zoom, zh = H / state.zoom;
        var zx = Math.max(0, Math.min(W - zw, (W - zw) / 2 + state.panX));
        var zy = Math.max(0, Math.min(H - zh, (H - zh) / 2 + state.panY));
        ctx.drawImage(v, zx, zy, zw, zh, 0, 0, W, H);
      }
      ctx.filter = 'none';
    }
    draw();
    var out = c.captureStream(30);
    stream.getAudioTracks().forEach(function(t){ out.addTrack(t); });
    camState.stream = out;
    return out;
  }
  if (!SAFE_BOOT && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    var origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = function (constraints) {
      // Peredam bising + echo cancellation mikrofon.
      try {
        constraints = constraints || {};
        if (constraints.audio) {
          constraints.audio = (typeof constraints.audio === 'object') ? constraints.audio : {};
          constraints.audio.noiseSuppression = true;
          constraints.audio.echoCancellation = true;
          constraints.audio.autoGainControl = true;
        }
      } catch (e) {}
      return origGUM(constraints).then(function (stream) {
        // Hanya proses stream bila fitur visual kamera benar-benar aktif.
        // Membungkus kamera ke canvas secara default bisa membuat preview
        // sendiri hitam di WebView2 bila draw/captureStream bermasalah.
        if (!state.blur && state.zoom === 1 && state.bright === 100) return stream;
        try { return processStream(stream); } catch (e) { return stream; }
      });
    };
  }

  // --- Catatan + riwayat lokal ---
  function loadNotes() {
    try { return JSON.parse(localStorage.getItem('omeHelperNotes') || '[]'); } catch(e){ return []; }
  }
  function saveNote(text) {
    var notes = loadNotes();
    notes.unshift({ waktu: new Date().toISOString(), catatan: text,
      durasiDetik: state.chatStartedAt ? Math.round((Date.now()-state.chatStartedAt)/1000) : 0,
      negara: readCountry() });
    localStorage.setItem('omeHelperNotes', JSON.stringify(notes.slice(0,100)));
    return notes.length;
  }
  function readCountry() {
    var els = document.querySelectorAll('[class*="country"],[class*="location"],[data-country]');
    for (var i=0;i<els.length;i++){ var t=(els[i].innerText||'').trim(); if(t && t.length<40) return t; }
    return '';
  }
  function showNotes() {
    var notes = loadNotes();
    if (!notes.length) { toast('Belum ada catatan. Tekan 📝 saat ngobrol.'); return; }
    var lines = notes.slice(0,8).map(function(n){
      return n.waktu.slice(0,16).replace('T',' ') + ' · ' + Math.floor(n.durasiDetik/60) + 'm' +
        (n.negara ? ' · ' + n.negara : '') + ' · ' + n.catatan;
    });
    alert('Riwayat & catatan lokal:\n\n' + lines.join('\n'));
  }

  function panic() {
    clickStop();
    var inv = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
    if (inv) inv('minimize_window').catch(function(){});
    toast('Panik: stop + minimize');
  }
  function toggleMicCam(kind) {
    var labels = kind === 'mic'
      ? ['mute','unmute','microphone','mikrofon','mic']
      : ['camera off','camera on','turn off camera','turn on camera','kamera','video off','video on'];
    var btn = findButton(labels);
    if (btn) { btn.click(); toast((kind==='mic'?'Mikrofon':'Kamera') + ' di-toggle'); }
    else toast('Tombol ' + kind + ' bawaan tidak ketemu di halaman');
  }
  function openFilter() {
    var btn = findButton(['filter','country','negara','language','bahasa','countries']);
    if (btn) { btn.click(); toast('Menu filter dibuka — pilih negara/bahasa di situ'); }
    else toast('Menu filter tidak ketemu; cari ikon filter/negara di halaman');
  }
  function beep() {
    try {
      var ac = new (window.AudioContext || window.webkitAudioContext)();
      var o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 880; g.gain.value = 0.05;
      o.connect(g); g.connect(ac.destination); o.start();
      setTimeout(function(){ o.stop(); ac.close(); }, 350);
    } catch(e){}
  }


  // --- Mode hemat + statistik WebRTC ---
  // Tangkap RTCPeerConnection yang dibuat halaman supaya getStats bisa dibaca
  // dan bitrate/resolusi masuk dibatasi dari sisi klien sebisa mungkin.
  var peerConns = [];
  if (!SAFE_BOOT && window.RTCPeerConnection) {
    var OrigPC = window.RTCPeerConnection;
    var WrappedPC = function (cfg) {
      var pc = new OrigPC(cfg);
      peerConns.push(pc);
      pc.addEventListener('connectionstatechange', function () {
        if (pc.connectionState === 'closed' || pc.connectionState === 'failed') {
          peerConns = peerConns.filter(function (x) { return x !== pc; });
        }
      });
      return pc;
    };
    WrappedPC.prototype = OrigPC.prototype;
    Object.keys(OrigPC).forEach(function (k) { try { WrappedPC[k] = OrigPC[k]; } catch(e){} });
    window.RTCPeerConnection = WrappedPC;
  }
  function applyHemat() {
    // Batasi penerima video: resolusi/bitrate maksimum rendah saat hemat.
    peerConns.forEach(function (pc) {
      try {
        pc.getReceivers().forEach(function (r) {
          if (r.track && r.track.kind === 'video' && r.getParameters) {
            var p = r.getParameters();
            p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
            p.encodings.forEach(function (e) {
              if (state.hemat) { e.maxBitrate = 250000; e.scaleResolutionDownBy = 2; }
              else { delete e.maxBitrate; delete e.scaleResolutionDownBy; }
            });
            if (r.setParameters) r.setParameters(p).catch(function(){});
          }
        });
        // Turunkan juga kualitas kirim sendiri saat hemat (hemat upload).
        pc.getSenders().forEach(function (sd) {
          if (sd.track && sd.track.kind === 'video' && sd.getParameters) {
            var p = sd.getParameters();
            p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
            p.encodings.forEach(function (e) {
              if (state.hemat) { e.maxBitrate = 300000; e.maxFramerate = 15; }
              else { delete e.maxBitrate; delete e.maxFramerate; }
            });
            if (sd.setParameters) sd.setParameters(p).catch(function(){});
          }
        });
      } catch (e) {}
    });
    // Cadangan visual: kecilkan render video lawan saat hemat.
    videos().forEach(function (v) {
      if (v !== ownVideo()) v.style.filter = state.hemat ? 'contrast(102%)' : '';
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
      if (state.hemat) applyHemat();
    }).catch(function () { el.textContent = '📶 —'; });
  }

  // --- Transkrip lokal: hanya bila Web Speech API benar-benar ada ---
  var recognition = null;
  function toggleTranscript() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      toast('Transkrip belum tersedia: Web Speech API tidak ada di WebView2 ini');
      return;
    }
    if (recognition) { recognition.stop(); recognition = null; state.transcript = false; markToggle('oh-transcript', false); toast('Transkrip mati'); return; }
    recognition = new SR();
    recognition.lang = 'id-ID'; recognition.continuous = true; recognition.interimResults = false;
    recognition.onresult = function (ev) {
      var t = ev.results[ev.results.length - 1][0].transcript;
      toast('🎙️ ' + t.slice(0, 90));
      saveNote('transkrip: ' + t.slice(0, 200));
    };
    recognition.onerror = function () { toast('Transkrip error/berhenti'); };
    recognition.start();
    state.transcript = true; markToggle('oh-transcript', true);
    toast('Transkrip lokal jalan (mikrofon sendiri)');
  }


  // --- Sensor otomatis video lawan: blur sampai user klik tampilkan ---
  function applySensor() {
    videos().forEach(function (v) {
      if (v === ownVideo()) return;
      if (state.sensor && !state.revealed) {
        v.style.filter = 'blur(28px) brightness(0.85)';
        v.setAttribute('data-ome-sensor', '1');
        if (!v._ohSensorClick) {
          v._ohSensorClick = true;
          v.addEventListener('click', function () {
            if (state.sensor && !state.revealed) {
              state.revealed = true; applySensor();
              toast('Video lawan ditampilkan');
            }
          });
        }
      } else {
        v.style.filter = '';
        v.removeAttribute('data-ome-sensor');
      }
    });
  }
  // Latar panggung virtual sederhana digambar prosedural (kampung/warung/
  // pos ronda) sebagai pengganti blur bila dipilih. Tanpa segmentasi ML,
  // orang tetap di elips tengah tajam, latar diganti gambar panggung.
  function drawStage(ctx, W, H, mode) {
    var sky = mode === 'ronda' ? '#1b2340' : '#aee2ff';
    ctx.fillStyle = sky; ctx.fillRect(0,0,W,H);
    ctx.fillStyle = mode === 'ronda' ? '#2c3a2e' : '#7ec850';
    ctx.fillRect(0, H*0.72, W, H*0.28);
    function house(x,y,w,hh,wall,roof){
      ctx.fillStyle = wall; ctx.fillRect(x,y,w,hh);
      ctx.fillStyle = roof; ctx.beginPath();
      ctx.moveTo(x-w*0.08,y); ctx.lineTo(x+w/2,y-hh*0.45); ctx.lineTo(x+w*1.08,y); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#5b3a1e'; ctx.fillRect(x+w*0.4,y+hh*0.45,w*0.2,hh*0.55);
      ctx.fillStyle = '#ffe9a8'; ctx.fillRect(x+w*0.12,y+hh*0.25,w*0.18,hh*0.22);
      ctx.fillRect(x+w*0.7,y+hh*0.25,w*0.18,hh*0.22);
    }
    if (mode === 'warung') {
      house(W*0.05,H*0.38,W*0.34,H*0.34,'#f6d8a8','#b3543f');
      house(W*0.62,H*0.38,W*0.34,H*0.34,'#cfe8d8','#3f7d5a');
      ctx.fillStyle = '#7c2d12'; ctx.fillRect(W*0.30,H*0.30,W*0.40,H*0.09);
      ctx.fillStyle = '#fff7ed'; ctx.font = 'bold ' + Math.round(H*0.055) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.fillText('WARUNG KOPI', W/2, H*0.365);
    } else if (mode === 'ronda') {
      ctx.fillStyle = '#f5e6b8'; ctx.beginPath(); ctx.arc(W*0.85,H*0.16,H*0.06,0,7); ctx.fill();
      house(W*0.08,H*0.42,W*0.30,H*0.30,'#8a6b4a','#5b3a1e');
      house(W*0.64,H*0.42,W*0.30,H*0.30,'#7a5c40','#4a2f18');
      ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(W/2,H*0.34,H*0.035,0,7); ctx.fill();
      ctx.fillStyle = '#fff7ed'; ctx.font = 'bold ' + Math.round(H*0.05) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.fillText('POS RONDA', W/2, H*0.30);
    } else {
      house(W*0.04,H*0.40,W*0.30,H*0.32,'#fde68a','#b91c1c');
      house(W*0.66,H*0.40,W*0.30,H*0.32,'#bfdbfe','#1d4ed8');
      ctx.fillStyle = '#fef3c7'; ctx.font = 'bold ' + Math.round(H*0.05) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.fillText('KAMPUNG', W/2, H*0.24);
    }
  }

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
      state.nextCount++; state.chatStartedAt = Date.now(); state.reminded = false; state.revealed = false; applySensor();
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
      '<button id="oh-sensor" title="Sensor video lawan: blur sampai diklik">🛡️ Sensor</button>' +
      '<label title="Latar kamera sendiri">🎭 <select id="oh-bg"><option value="blur">Blur</option><option value="kampung">Kampung</option><option value="warung">Warung</option><option value="ronda">Pos Ronda</option></select></label>' +
      '<button id="oh-blur" title="Blur latar kamera sendiri">🌫️ Blur</button>' +
      '<label title="Terang wajah">💡 <input id="oh-bright" type="range" min="60" max="160" value="100" style="width:70px;vertical-align:middle"></label>' +
      '<button id="oh-filter" title="Filter negara/bahasa">🌍 Filter</button>' +
      '<button id="oh-note" title="Catat lawan bicara ini">📝 Catat</button>' +
      '<button id="oh-history" title="Riwayat & catatan lokal">🗂️</button>' +
      '<button id="oh-mic" title="Mute/unmute mikrofon (M)">🎙️</button>' +
      '<button id="oh-cam" title="Kamera on/off (C)">📹</button>' +
      '<label title="Pengingat menit obrolan, 0=mati">⏰ <input id="oh-remind" type="number" min="0" max="60" value="0" style="width:44px"></label>' +
      '<button id="oh-panic" title="Panik: stop + minimize (P)" style="background:#7f1d1d!important">🚨 Panik</button>' +
      '<button id="oh-hemat" title="Mode hemat: batasi bitrate/resolusi saat internet lemot">🐌 Hemat</button>' +
      '<span id="oh-net" title="Statistik koneksi WebRTC" style="color:#8be9c9;font-size:12px">📶 —</span>' +
      '<label title="Zoom kamera sendiri">🔎 <input id="oh-zoom" type="range" min="100" max="250" value="100" style="width:64px;vertical-align:middle"></label>' +
      '<button id="oh-transcript" title="Transkrip omongan jadi teks lokal (bila didukung)">📜 Transkrip</button>' +
      '<button id="oh-cache" title="Bersihkan cache saja, tetap login">🧹 Cache</button>' +
      '<button id="oh-reset" title="Reset sesi: hapus cookie/cache/data situs lalu muat ulang">♻️ Reset Sesi</button>' +
      '<button id="oh-safe" title="Mode aman: matikan semua injeksi visual bila layar hitam">🆘 Mode Aman</button>' +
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
    (document.body||document.documentElement).appendChild(style);
    (document.body||document.documentElement).appendChild(bar);
    var toastEl = document.createElement('div');
    toastEl.id = 'ome-helper-toast';
    (document.body||document.documentElement).appendChild(toastEl);

    document.getElementById('oh-next').onclick = clickNext;
    document.getElementById('oh-stop').onclick = clickStop;
    
    
    
    document.getElementById('oh-hide').onclick = function () {
      bar.style.display = 'none'; state.barVisible = false; toast('Toolbar disembunyikan — F9 buat tampil lagi');
    };
    document.getElementById('oh-vol').oninput = function (e) {
      state.volume = e.target.value / 100; applyVolume();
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
    document.getElementById('oh-blur').onclick = function () {
      state.blur = !state.blur; markToggle('oh-blur', state.blur);
      toast('Blur latar: ' + (state.blur ? 'ON (area tengah tetap tajam)' : 'OFF'));
    };
    document.getElementById('oh-bright').oninput = function (e) { state.bright = +e.target.value; };
    document.getElementById('oh-filter').onclick = openFilter;
    document.getElementById('oh-note').onclick = function () {
      var t = prompt('Catatan singkat lawan bicara ini (tersimpan lokal):');
      if (t) toast('Catatan tersimpan (' + saveNote(t) + ' total)');
    };
    document.getElementById('oh-history').onclick = showNotes;
    document.getElementById('oh-mic').onclick = function(){ toggleMicCam('mic'); };
    document.getElementById('oh-cam').onclick = function(){ toggleMicCam('cam'); };
    document.getElementById('oh-panic').onclick = panic;
    document.getElementById('oh-remind').onchange = function (e) {
      state.remindMin = +e.target.value || 0; state.reminded = false;
      toast(state.remindMin ? ('Pengingat di menit ke-' + state.remindMin) : 'Pengingat mati');
    };
    document.getElementById('oh-sensor').onclick = function () {
      state.sensor = !state.sensor; state.revealed = false;
      markToggle('oh-sensor', state.sensor); applySensor();
      toast('Sensor video lawan: ' + (state.sensor ? 'ON — klik video buat tampilkan' : 'OFF'));
    };
    document.getElementById('oh-bg').onchange = function (e) {
      state.bgMode = e.target.value; state.blur = true; markToggle('oh-blur', true);
      toast('Latar: ' + e.target.options[e.target.selectedIndex].text);
    };
    document.getElementById('oh-hemat').onclick = function () {
      state.hemat = !state.hemat; markToggle('oh-hemat', state.hemat); applyHemat();
      toast('Mode hemat: ' + (state.hemat ? 'ON — bitrate/resolusi dibatasi' : 'OFF'));
    };
    document.getElementById('oh-zoom').oninput = function (e) { state.zoom = e.target.value / 100; };
    document.getElementById('oh-transcript').onclick = toggleTranscript;
    document.getElementById('oh-safe').onclick = function(){ setSafeMode(!state.safeMode); };
    markToggle('oh-sensor', true);
    updateStats();
  }

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;
    if (e.code === 'Space' || e.code === 'ArrowRight') { e.preventDefault(); clickNext(); }
    else if (e.code === 'Escape') { clickStop(); }
    else if (e.code === 'KeyM') { toggleMicCam('mic'); }
    else if (e.code === 'KeyC') { toggleMicCam('cam'); }
    else if (e.code === 'KeyP') { panic(); }
    else if (e.code === 'F9') {
      var bar = document.getElementById('ome-helper-bar');
      if (bar) { state.barVisible = !state.barVisible; bar.style.display = state.barVisible ? 'flex' : 'none'; }
    }
  }, true);

  // Akar masalah landing: ome.tv desktop memang menyajikan halaman
  // landing (#page-wrap: promosi install aplikasi mobile, FAQ, dll) dengan
  // aplikasi video chat di #app. Di WebView2 bagian landing itu yang
  // terlihat dominan sehingga terasa "dianggap mobile". Paksa tampilan
  // hanya aplikasi: sembunyikan landing, #app layar penuh.
  function appReady() {
    var app = document.getElementById('app');
    return !!(app && (app.querySelector('video') || app.children.length > 0));
  }
  function appOnly() {
    if (!/ome\.tv$/.test(location.hostname)) return;
    if (state.safeMode) return;
    // Jangan sentuh apa pun sebelum aplikasi video chat benar-benar
    // ter-render di #app (diisi JS dari cdn.ome.tv). Menyembunyikan
    // landing + memaksa layout sebelum app siap membuat layar hitam:
    // #app masih kosong, latar gelap, tidak ada yang tampil.
    if (!appReady()) return;
    var st = document.getElementById('oh-app-only');
    if (!st) {
      st = document.createElement('style'); st.id = 'oh-app-only';
      // Hanya sembunyikan landing promosi. Layout #app TIDAK diubah
      // (tidak position:fixed/inset) supaya layout internal OmeTV utuh;
      // cukup beri ruang di atas untuk toolbar helper.
      st.textContent = '#page-wrap,#qr-code-popup{display:none!important}' +
        'body{padding-top:44px!important}';
      document.documentElement.appendChild(st);
    }
  }
  function setSafeMode(on) {
    state.safeMode = on;
    ['oh-app-only','ome-helper-dark'].forEach(function(id){
      var el=document.getElementById(id); if(el) el.remove();
    });
    document.querySelectorAll('[data-ome-sensor]').forEach(function(v){ v.style.filter=''; });
    document.querySelectorAll('[data-ome-helper-hidden]').forEach(function(el){
      el.style.removeProperty('display'); el.removeAttribute('data-ome-helper-hidden');
    });
    try { localStorage.setItem('ohSafeBoot', on ? '1' : '0'); } catch(e) {}
    if (on) { toast('Mode aman ON, memuat ulang bersih…'); setTimeout(function(){ location.href='https://ome.tv/'; },700); }
    else { appOnly(); toast('Mode aman OFF'); }
    markToggle('oh-safe', on);
  }
  function watchdog() {
    setTimeout(function () {
      var app = document.getElementById('app');
      var ready = app && (app.querySelector('video') || app.children.length > 0);
      var text = ((document.body && document.body.innerText) || '').replace(/Ome Helper[\s\S]*?Mode Aman/,'').trim();
      if (ready || text.length > 80) return;
      var box = document.createElement('div');
      box.id = 'oh-whitescreen';
      box.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#17172a;color:#fff;display:grid;place-items:center;font:16px system-ui;text-align:center;padding:24px';
      box.innerHTML = '<div><h2>OmeTV belum tampil</h2><p>Halaman kosong/putih. Coba muat ulang bersih (Mode Aman) atau reset sesi.</p>' +
        '<button id="oh-ws-safe" style="padding:12px 20px;border-radius:10px;border:0;background:#2dd4bf;font-weight:800;cursor:pointer">Muat Ulang Mode Aman</button> ' +
        '<button id="oh-ws-reload" style="padding:12px 20px;border-radius:10px;border:0;background:#ffd166;font-weight:800;cursor:pointer">Muat Ulang Biasa</button></div>';
      document.body.appendChild(box);
      document.getElementById('oh-ws-safe').onclick = function(){ try{localStorage.setItem('ohSafeBoot','1');}catch(e){} location.href='https://ome.tv/'; };
      document.getElementById('oh-ws-reload').onclick = function(){ location.reload(); };
    }, 12000);
  }
  function boot() {
    if (!document.body) { setTimeout(boot, 100); return; }
    buildBar();
    watchdog();
    if (SAFE_BOOT) { state.safeMode = true; markToggle('oh-safe', true); toast('Mode Aman aktif — klik Mode Aman lagi untuk kembali normal'); return; }
    appOnly();
    hideWarningOverlays(document);
    var obsTimer = 0;
    var obs = new MutationObserver(function () {
      // Debounce: memindai seluruh DOM tiap mutasi bisa membebani render app.
      clearTimeout(obsTimer);
      obsTimer = setTimeout(function () {
        if (!state.safeMode) { hideWarningOverlays(document); appOnly(); }
        if (!document.getElementById('ome-helper-bar')) buildBar();
      }, 400);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(function () {
      updateStats(); applyVolume(); pollStats(); if (!state.safeMode) { applySensor(); appOnly(); }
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
