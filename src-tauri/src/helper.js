/* =====================================================================
 * Ome Helper — helper.js (v2.0.0)
 * Panel helper + cheat layer untuk ome.tv.
 *
 * Isi panel (tombol ☰ Menu):
 *   🛡️ Anti-Ban   — sidik jari, rotasi identitas, identitas baru, proxy
 *   🎥 Kamera     — kamera virtual (avatar/gambar/video/beku), ukuran, pratinjau
 *   🚫 Blocker    — matikan overlay "wajah tidak terdeteksi", auto-dismiss
 *   🧰 Helper     — ubah suara, boost volume, auto-next, auto-greet, TTS
 *   📊 Info       — laporan sidik jari yang dilihat ome.tv + statistik
 * ===================================================================== */
(function () {
  'use strict';

  // initialization_script di Windows juga masuk ke subframe; panel hanya
  // dibangun di frame utama.
  if (window.top !== window.self) return;
  if (window.__omeHelperUI) return;
  window.__omeHelperUI = true;

  var OME = window.__OME || null;
  var S = (OME && OME.getSettings()) ? OME.getSettings() : {};

  function bridge(cmd, args) {
    if (OME && typeof OME.invoke === 'function') return OME.invoke(cmd, args || {});
    return Promise.reject(new Error('bridge Tauri tidak tersedia'));
  }

  // --------------------------------------------------------------- default settings

  var DEFAULTS = {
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
    vcam_mode: 'real',
    vcam_always: true,
    start_safe: false,
    devtools: false,
    proxy_pool: [],
    auto_greet: '',
    autoskip_countries: '',
    autoskip_block: ''
  };
  Object.keys(DEFAULTS).forEach(function (k) {
    if (S[k] === undefined || S[k] === null) S[k] = DEFAULTS[k];
  });

  var FLAG_MAP = {
    kill_overlays: 'killOverlays',
    auto_dismiss: 'autoDismiss',
    hide_promo: 'hidePromo',
    keep_alive: 'keepAlive',
    canvas_noise: 'canvasNoise',
    audio_noise: 'audioNoise',
    tz_spoof: 'tzSpoof',
    rect_jitter_on: 'rectJitter',
    hide_tauri: 'hideTauri'
  };

  // --------------------------------------------------------------- state sesi

  var state = {
    nextCount: 0,
    startedAt: Date.now(),
    chatStartedAt: null,
    barVisible: true,
    safeMode: !!S.start_safe,
    volume: 1,
    blur: false,
    bright: 100,
    zoom: 1,
    bgMode: 'blur',
    sensor: true,
    revealed: false,
    remindMin: 0,
    reminded: false,
    hemat: false,
    transcript: false,
    boost: 100,
    voice: 'normal',
    echo: 0,
    micGain: 100,
    gate: 0,
    autoNext: false,
    autoNextMax: 0,
    autoNextIdle: 0,
    idleSince: 0,
    greetSent: 0,
    tts: false,
    countries: [],
    lastPartnerSeen: 0,
    fpAudio: 'n/a',
    fpRuntime: null
  };

  // --------------------------------------------------------------- util

  function toast(msg) {
    var t = document.getElementById('ome-helper-toast');
    if (!t) return;
    t.textContent = msg;
    t.style.opacity = '1';
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.style.opacity = '0'; }, 3000);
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
  function $(id) { return document.getElementById(id); }
  function esc(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  var persistTimer = 0;
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(function () {
      bridge('save_settings', { settings: S }).catch(function () {});
    }, 350);
  }

  function applyFlagsToSpoofer() {
    if (!OME || !OME.setFlag) return;
    Object.keys(FLAG_MAP).forEach(function (key) {
      OME.setFlag(FLAG_MAP[key], !!S[key]);
    });
  }

  // --------------------------------------------------------------- kamera & mikrofon

  var camState = { stream: null, raf: 0 };
  var pipe = { src: null, canvas: null, ctx: null, raf: 0 };

  function needVideoProcess() {
    return state.blur || state.zoom !== 1 || state.bright !== 100;
  }

  function drawStage(ctx, W, H, mode) {
    var sky = mode === 'ronda' ? '#1b2340' : '#aee2ff';
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = mode === 'ronda' ? '#2c3a2e' : '#7ec850';
    ctx.fillRect(0, H * 0.72, W, H * 0.28);
    function house(x, y, w, hh, wall, roof) {
      ctx.fillStyle = wall; ctx.fillRect(x, y, w, hh);
      ctx.fillStyle = roof; ctx.beginPath();
      ctx.moveTo(x - w * 0.08, y); ctx.lineTo(x + w / 2, y - hh * 0.45); ctx.lineTo(x + w * 1.08, y); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#5b3a1e'; ctx.fillRect(x + w * 0.4, y + hh * 0.45, w * 0.2, hh * 0.55);
      ctx.fillStyle = '#ffe9a8'; ctx.fillRect(x + w * 0.12, y + hh * 0.25, w * 0.18, hh * 0.22);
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

  function ensurePipeLoop() {
    if (pipe.raf) return;
    var tick = function () {
      pipe.raf = requestAnimationFrame(tick);
      try {
        var v = pipe.src;
        if (!v || v.readyState < 2 || !pipe.ctx) return;
        var c = pipe.canvas, ctx = pipe.ctx;
        if (c.width !== v.videoWidth && v.videoWidth) {
          c.width = v.videoWidth; c.height = v.videoHeight;
        }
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
          ctx.ellipse(W / 2, H * 0.52, W * 0.30, H * 0.48, 0, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(v, 0, 0, W, H);
          ctx.restore();
        } else {
          var zw = W / state.zoom, zh = H / state.zoom;
          ctx.drawImage(v, (W - zw) / 2, (H - zh) / 2, zw, zh, 0, 0, W, H);
        }
        ctx.filter = 'none';
      } catch (e) {}
    };
    pipe.raf = requestAnimationFrame(tick);
  }

  function videoPipeline(stream) {
    if (!needVideoProcess()) return stream;
    try {
      var videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack || !document.createElement('canvas').captureStream) return stream;
      var v = document.createElement('video');
      v.muted = true; v.playsInline = true;
      v.srcObject = new MediaStream([videoTrack]);
      v.play().catch(function () {});
      if (!pipe.canvas) {
        pipe.canvas = document.createElement('canvas');
        pipe.canvas.width = 640; pipe.canvas.height = 480;
        pipe.ctx = pipe.canvas.getContext('2d', { alpha: false });
      }
      pipe.src = v;
      ensurePipeLoop();
      var out = pipe.canvas.captureStream(24);
      stream.getAudioTracks().forEach(function (t) { out.addTrack(t); });
      camState.stream = out;
      return out;
    } catch (e) {
      return stream;
    }
  }

  // ---- audio: ubah suara + gain mikrofon ----
  var audioGraph = { ctx: null, nodes: [], stream: null };

  function buildAudioChain(track) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    var ctx = audioGraph.ctx || new AC();
    audioGraph.ctx = ctx;
    try { ctx.resume(); } catch (e) {}
    var src = ctx.createMediaStreamSource(new MediaStream([track]));
    var gain = ctx.createGain();
    gain.gain.value = Math.max(0, state.micGain / 100);
    var last = gain;
    src.connect(gain);

    if (state.voice === 'robot') {
      var ring = ctx.createGain();
      ring.gain.value = 0;
      var osc = ctx.createOscillator();
      osc.frequency.value = 55;
      osc.connect(ring.gain);
      osc.start();
      last.connect(ring);
      last = ring;
      audioGraph.nodes.push(osc);
    } else if (state.voice === 'radio') {
      var shaper = ctx.createWaveShaper();
      var curve = new Float32Array(1024);
      for (var i = 0; i < curve.length; i++) {
        var x = (i / (curve.length - 1)) * 2 - 1;
        curve[i] = Math.tanh(x * 4);
      }
      shaper.curve = curve;
      var band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1800;
      band.Q.value = 0.8;
      last.connect(shaper); shaper.connect(band);
      last = band;
    } else if (state.voice === 'deep') {
      var low = ctx.createBiquadFilter();
      low.type = 'lowshelf';
      low.frequency.value = 320;
      low.gain.value = 9;
      last.connect(low);
      last = low;
    }

    if (state.echo > 0) {
      var delay = ctx.createDelay(1.0);
      delay.delayTime.value = 0.18;
      var fb = ctx.createGain();
      fb.gain.value = Math.min(0.75, state.echo / 130);
      var wet = ctx.createGain();
      wet.gain.value = Math.min(0.8, state.echo / 120);
      last.connect(delay);
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(wet);
      last = wet;
      audioGraph.nodes.push(delay, fb, wet);
    }

    var dest = ctx.createMediaStreamDestination();
    last.connect(dest);
    audioGraph.nodes.push(src, gain, dest);
    return dest.stream.getAudioTracks()[0];
  }

  function audioPipeline(stream) {
    var dirty = state.voice !== 'normal' || state.echo > 0 || state.micGain !== 100;
    if (!dirty) return stream;
    try {
      var track = stream.getAudioTracks()[0];
      if (!track) return stream;
      var processed = buildAudioChain(track);
      if (!processed) return stream;
      var out = new MediaStream();
      stream.getVideoTracks().forEach(function (t) { out.addTrack(t); });
      out.addTrack(processed);
      return out;
    } catch (e) {
      return stream;
    }
  }

  if (OME) {
    if (OME.setVideoFilter) OME.setVideoFilter(videoPipeline);
    if (OME.setAudioFilter) OME.setAudioFilter(audioPipeline);
  }

  // ---- boost volume lawan bicara ----
  var boostCtx = null;
  function applyBoost() {
    videos().forEach(function (v) {
      if (v === ownVideo()) return;
      if (state.boost === 100) {
        if (v.__omeBoosted) {
          // lepas graph boost supaya suara tidak dobel saat kembali 100%
          try { if (v.__omeBoostGain) v.__omeBoostGain.disconnect(); } catch (e) {}
          v.__omeBoosted = false;
          v.__omeBoostGain = null;
          v.muted = state.volume === 0;
        }
        return;
      }
      if (v.__omeBoosted) return;
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC || !v.srcObject) return;
        boostCtx = boostCtx || new AC();
        var src = boostCtx.createMediaStreamSource(v.srcObject);
        var gain = boostCtx.createGain();
        gain.gain.value = state.boost / 100;
        src.connect(gain);
        gain.connect(boostCtx.destination);
        v.muted = true;
        v.__omeBoosted = true;
        v.__omeBoostGain = gain;
      } catch (e) {}
    });
    // perbarui nilai gain yang sudah ada
    videos().forEach(function (v) {
      if (v.__omeBoostGain) v.__omeBoostGain.gain.value = state.boost / 100;
    });
  }

  // --------------------------------------------------------------- DOM helpers

  function videos() {
    return Array.prototype.slice.call(document.querySelectorAll('video')).filter(function (v) {
      var r = v.getBoundingClientRect();
      return r.width > 40 && r.height > 40;
    });
  }
  function ownVideo() {
    var vs = videos();
    if (!vs.length) return null;
    vs.sort(function (a, b) {
      var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return (ra.width * ra.height) - (rb.width * rb.height);
    });
    return vs[0];
  }
  function remoteVideos() {
    var own = ownVideo();
    return videos().filter(function (v) { return v !== own; });
  }
  function findButton(labels) {
    var candidates = document.querySelectorAll('button,[role="button"],a,input[type="button"],input[type="submit"]');
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.closest && (el.closest('#ome-helper-bar') || el.closest('#ome-helper-panel'))) continue;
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
    var btn = findButton(['next', 'berikutnya', 'selanjutnya', 'start', 'mulai', 'start chatting', 'mulai ngobrol', 'cari']);
    if (btn) {
      btn.click();
      state.nextCount++;
      state.chatStartedAt = Date.now();
      state.reminded = false;
      state.revealed = false;
      state.idleSince = Date.now();
      applySensor();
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
  function readCountry() {
    var els = document.querySelectorAll('[class*="country"],[class*="location"],[class*="region"],[data-country]');
    for (var i = 0; i < els.length; i++) {
      var t = (els[i].innerText || '').trim();
      if (t && t.length < 42) return t;
    }
    return '';
  }
  function applyVolume() {
    videos().forEach(function (v) {
      if (v !== ownVideo()) {
        v.volume = state.volume;
        v.muted = state.volume === 0 || v.__omeBoosted;
      }
    });
  }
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
              state.revealed = true;
              applySensor();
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

  // ---- chat (kalau ome.tv menyediakan) ----
  function findChatInput() {
    var sel = document.querySelectorAll('textarea,input[type="text"],[contenteditable="true"]');
    for (var i = 0; i < sel.length; i++) {
      var el = sel[i];
      if (el.closest && (el.closest('#ome-helper-panel') || el.closest('#ome-helper-bar'))) continue;
      var r = el.getBoundingClientRect();
      if (r.width > 20 && r.height > 10) return el;
    }
    return null;
  }
  function sendChat(text) {
    var inp = findChatInput();
    if (!inp) return false;
    try {
      if (inp.isContentEditable) {
        inp.focus();
        inp.textContent = text;
        inp.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
      } else {
        inp.focus();
        inp.value = text;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
      ['keydown', 'keypress', 'keyup'].forEach(function (type) {
        inp.dispatchEvent(new KeyboardEvent(type, {
          key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true
        }));
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  // --------------------------------------------------------------- fitur sesi

  function panic() {
    clickStop();
    bridge('minimize_window').catch(function () {});
    toast('Panik: stop + minimize');
  }
  function toggleMicCam(kind) {
    var labels = kind === 'mic'
      ? ['mute', 'unmute', 'microphone', 'mikrofon', 'mic']
      : ['camera off', 'camera on', 'turn off camera', 'turn on camera', 'kamera', 'video off', 'video on'];
    var btn = findButton(labels);
    if (btn) { btn.click(); toast((kind === 'mic' ? 'Mikrofon' : 'Kamera') + ' di-toggle'); }
    else toast('Tombol ' + kind + ' bawaan tidak ketemu di halaman');
  }
  function openFilter() {
    var btn = findButton(['filter', 'country', 'negara', 'language', 'bahasa', 'countries']);
    if (btn) { btn.click(); toast('Menu filter dibuka — pilih negara/bahasa di situ'); }
    else toast('Menu filter tidak ketemu; cari ikon filter/negara di halaman');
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
  function loadNotes() {
    try { return JSON.parse(localStorage.getItem('omeHelperNotes') || '[]'); } catch (e) { return []; }
  }
  function saveNote(text) {
    var notes = loadNotes();
    notes.unshift({
      waktu: new Date().toISOString(),
      catatan: text,
      durasiDetik: state.chatStartedAt ? Math.round((Date.now() - state.chatStartedAt) / 1000) : 0,
      negara: readCountry()
    });
    localStorage.setItem('omeHelperNotes', JSON.stringify(notes.slice(0, 200)));
    return notes.length;
  }
  function showNotes() {
    var notes = loadNotes();
    if (!notes.length) { toast('Belum ada catatan. Tekan 📝 saat ngobrol.'); return; }
    var lines = notes.slice(0, 10).map(function (n) {
      return n.waktu.slice(0, 16).replace('T', ' ') + ' · ' + Math.floor(n.durasiDetik / 60) + 'm' +
        (n.negara ? ' · ' + n.negara : '') + ' · ' + n.catatan;
    });
    alert('Riwayat & catatan lokal:\n\n' + lines.join('\n'));
  }
  function exportHistory() {
    var payload = {
      identitas: OME ? OME.identity : null,
      nextCount: state.nextCount,
      negaraDilihat: state.countries,
      catatan: loadNotes(),
      dibuat: new Date().toISOString()
    };
    try {
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'ome-helper-sesi-' + Date.now() + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      toast('Riwayat diekspor');
    } catch (e) {
      toast('Ekspor gagal: ' + e.message);
    }
  }
  function screenshotOwn() {
    var v = ownVideo();
    if (!v || !v.videoWidth) { toast('Kamera sendiri belum tampil'); return; }
    try {
      var c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      var data = c.toDataURL('image/png').split(',')[1];
      bridge('save_screenshot', { data: data })
        .then(function (path) { toast('Foto tersimpan: ' + path); })
        .catch(function () {
          var a = document.createElement('a');
          a.href = 'data:image/png;base64,' + data;
          a.download = 'ome-helper-saya.png';
          a.click();
        });
    } catch (e) { toast('Screenshot gagal: ' + e.message); }
  }

  function toggleAlwaysOnTop(on) {
    bridge('set_always_on_top', { on: on })
      .then(function () { toast('Always on top: ' + (on ? 'ON' : 'OFF')); })
      .catch(function (e) { toast('Gagal: ' + e); });
  }

  // ---- transkrip (Web Speech API, kalau ada) ----
  var recognition = null;
  function toggleTranscript() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Transkrip tidak tersedia: WebView2 ini tanpa Web Speech API'); return; }
    if (recognition) {
      recognition.stop(); recognition = null;
      state.transcript = false; markToggle('oh-transcript', false);
      toast('Transkrip mati');
      return;
    }
    recognition = new SR();
    recognition.lang = 'id-ID';
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = function (ev) {
      var t = ev.results[ev.results.length - 1][0].transcript;
      toast('🎙️ ' + t.slice(0, 90));
      saveNote('transkrip: ' + t.slice(0, 200));
    };
    recognition.onerror = function () { toast('Transkrip error/berhenti'); };
    recognition.start();
    state.transcript = true;
    markToggle('oh-transcript', true);
    toast('Transkrip lokal jalan (mikrofon sendiri)');
  }

  // ---- statistik WebRTC ----
  var peerConns = [];
  if (window.RTCPeerConnection) {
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
    Object.keys(OrigPC).forEach(function (k) { try { WrappedPC[k] = OrigPC[k]; } catch (e) {} });
    window.RTCPeerConnection = WrappedPC;
  }
  function applyHemat() {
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
            if (r.setParameters) r.setParameters(p).catch(function () {});
          }
        });
        pc.getSenders().forEach(function (sd) {
          if (sd.track && sd.track.kind === 'video' && sd.getParameters) {
            var p = sd.getParameters();
            p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
            p.encodings.forEach(function (e) {
              if (state.hemat) { e.maxBitrate = 300000; e.maxFramerate = 15; }
              else { delete e.maxBitrate; delete e.maxFramerate; }
            });
            if (sd.setParameters) sd.setParameters(p).catch(function () {});
          }
        });
      } catch (e) {}
    });
  }
  var lastBytes = 0, lastStatsAt = 0;
  function pollStats() {
    var el = $('oh-net');
    var el2 = $('oh-net2');
    if (!el && !el2) return;
    var pc = peerConns[peerConns.length - 1];
    if (!pc || !pc.getStats) {
      if (el) el.textContent = '📶 —';
      if (el2) el2.textContent = '—';
      return;
    }
    pc.getStats(null).then(function (report) {
      var ping = null, bytes = 0, loss = null, w = 0, hh = 0;
      report.forEach(function (st) {
        if (st.type === 'candidate-pair' && st.state === 'succeeded' && st.currentRoundTripTime != null)
          ping = Math.round(st.currentRoundTripTime * 1000);
        if (st.type === 'inbound-rtp' && st.kind === 'video') {
          bytes = st.bytesReceived || 0;
          if (st.packetsLost != null && st.packetsReceived)
            loss = Math.round(1000 * st.packetsLost / (st.packetsLost + st.packetsReceived)) / 10;
          w = st.frameWidth || w;
          hh = st.frameHeight || hh;
        }
      });
      var now = Date.now(), kbps = null;
      if (lastBytes && now > lastStatsAt) kbps = Math.round((bytes - lastBytes) * 8 / (now - lastStatsAt));
      lastBytes = bytes;
      lastStatsAt = now;
      var text = (ping != null ? ping + 'ms' : '—') +
        (kbps != null ? ' · ' + kbps + 'kbps' : '') +
        (loss != null ? ' · loss ' + loss + '%' : '') +
        (w ? ' · ' + w + 'x' + hh : '');
      if (el) el.textContent = '📶 ' + text;
      if (el2) el2.textContent = text;
      if (state.hemat) applyHemat();
    }).catch(function () {
      if (el) el.textContent = '📶 —';
    });
  }

  // ---- auto-next ----
  function matchRule(country, rules) {
    if (!rules) return false;
    var list = rules.toLowerCase().split(/[,;\n]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (!list.length) return false;
    var c = String(country || '').toLowerCase();
    if (!c) return false;
    for (var i = 0; i < list.length; i++) {
      if (c.indexOf(list[i]) >= 0) return true;
    }
    return false;
  }
  function autoNextTick() {
    if (!state.autoNext) return;
    // 1) aturan negara
    var country = readCountry();
    if (country) {
      if (matchRule(country, S.autoskip_block)) {
        toast('Auto-next: ' + country + ' diblok');
        clickNext();
        return;
      }
      if (String(S.autoskip_countries || '').trim() && !matchRule(country, S.autoskip_countries)) {
        toast('Auto-next: ' + country + ' di luar daftar');
        clickNext();
        return;
      }
    }
    // 2) durasi maksimum
    if (state.autoNextMax > 0 && state.chatStartedAt &&
        Date.now() - state.chatStartedAt > state.autoNextMax * 1000) {
      toast('Auto-next: batas ' + state.autoNextMax + 's');
      clickNext();
      return;
    }
    // 3) lawan tidak mengirim video
    if (state.autoNextIdle > 0) {
      var hasVideo = remoteVideos().some(function (v) { return v.videoWidth > 0; });
      if (hasVideo) {
        state.idleSince = 0;
      } else if (state.chatStartedAt) {
        if (!state.idleSince) state.idleSince = Date.now();
        if (Date.now() - state.idleSince > state.autoNextIdle * 1000) {
          toast('Auto-next: lawan tanpa video ' + state.autoNextIdle + 's');
          clickNext();
        }
      }
    }
  }
  function autoGreetTick() {
    if (!S.auto_greet || state.greetSent >= state.nextCount) return;
    var hasVideo = remoteVideos().some(function (v) { return v.videoWidth > 0; });
    if (!hasVideo) return;
    if (sendChat(S.auto_greet)) {
      state.greetSent = state.nextCount;
      toast('Pesan pembuka terkirim');
    }
  }

  // ---- TTS chat lawan ----
  var ttsObserver = null;
  function applyTts() {
    if (!state.tts) {
      if (ttsObserver) { ttsObserver.disconnect(); ttsObserver = null; }
      return;
    }
    if (ttsObserver) return;
    var synth = window.speechSynthesis;
    if (!synth) { toast('TTS tidak tersedia di WebView2 ini'); state.tts = false; return; }
    ttsObserver = new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        Array.prototype.slice.call(m.addedNodes).forEach(function (node) {
          var txt = (node && node.textContent || '').trim();
          if (!txt || txt.length < 2 || txt.length > 240) return;
          if (node.closest && (node.closest('#ome-helper-bar') || node.closest('#ome-helper-panel'))) return;
          try {
            var utter = new SpeechSynthesisUtterance(txt);
            utter.lang = 'id-ID';
            utter.rate = 1.05;
            synth.speak(utter);
          } catch (e) {}
        });
      });
    });
    ttsObserver.observe(document.body, { childList: true, subtree: true });
    toast('TTS chat lawan: ON');
  }

  // --------------------------------------------------------------- panel: sidik jari

  function fpSummary() {
    if (!OME || !OME.snapshot) return 'Spoofer tidak aktif';
    var s = OME.snapshot();
    return [
      'ID        : ' + s.identityId + ' (rotasi #' + s.rotateCount + ')',
      'UA        : ' + s.ua.slice(0, 88),
      'Platform  : ' + s.platform + ' · core ' + s.cores + ' · RAM ' + s.memory + 'GB',
      'Bahasa    : ' + s.languages,
      'Waktu     : ' + s.timezone + ' (offset ' + s.tzOffset + ')',
      'Layar     : ' + s.screen + ' · avail ' + s.avail + ' · dpr ' + s.dpr,
      'GPU       : ' + s.gpu,
      'Canvas    : ' + s.canvas,
      'WebDriver : ' + s.webdriver + ' · plugin ' + s.plugins + ' · __TAURI__ ' + (s.tauriHidden ? 'tersembunyi' : 'TERLIHAT'),
      'Proxy     : ' + (s.proxy || '(langsung)')
    ].join('\n');
  }

  function refreshFpPanel() {
    var pre = $('oh-fp-summary');
    if (pre) pre.textContent = fpSummary();
    var live = $('oh-fp-live');
    if (live) {
      var base = fpSummary();
      live.textContent = base + '\nAudio FP  : ' + state.fpAudio +
        '\nVCam      : ' + JSON.stringify((OME && OME.snapshot ? OME.snapshot().vcam : {})) +
        '\nOverlay   : ' + ((OME && OME.state) ? OME.state.killed : 0) + ' diblok · ' +
        ((OME && OME.state) ? OME.state.dismissed : 0) + ' dialog ditutup' +
        (state.fpRuntime ? '\nRuntime   : ' + JSON.stringify(state.fpRuntime) : '');
    }
    if (OME && OME.audioHash) {
      OME.audioHash().then(function (h) { state.fpAudio = h; }).catch(function () {});
    }
    var bs = $('oh-block-stats');
    if (bs && OME && OME.state) {
      bs.textContent = OME.state.killed + ' overlay diblok · ' + OME.state.dismissed +
        ' dialog ditutup' + (OME.state.lastKilled && OME.state.lastKilled.length
          ? ' · terakhir: "' + OME.state.lastKilled[0] + '"' : '');
    }
  }

  function copyFp() {
    var text = ($('oh-fp-live') || {}).textContent || fpSummary();
    try {
      navigator.clipboard.writeText(text)
        .then(function () { toast('Laporan disalin'); })
        .catch(fallback);
    } catch (e) { fallback(); }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('Laporan disalin'); } catch (e) { toast('Gagal menyalin'); }
      ta.remove();
    }
  }

  // --------------------------------------------------------------- toolbar

  function buildBar() {
    if ($('ome-helper-bar')) return;
    var bar = document.createElement('div');
    bar.id = 'ome-helper-bar';
    bar.innerHTML =
      '<span style="font-weight:800;color:#ffd166">Ome Helper</span>' +
      '<button id="oh-next" title="Spasi / Panah kanan">⏭ Next</button>' +
      '<button id="oh-stop" title="Esc">⏹ Stop</button>' +
      '<label title="Volume lawan bicara">🔊 <input id="oh-vol" type="range" min="0" max="100" value="100" style="width:70px;vertical-align:middle"></label>' +
      '<button id="oh-sensor" title="Sensor video lawan: blur sampai diklik">🛡️ Sensor</button>' +
      '<button id="oh-blur" title="Blur latar kamera sendiri">🌫️ Blur</button>' +
      '<label title="Terang wajah">💡 <input id="oh-bright" type="range" min="60" max="160" value="100" style="width:60px;vertical-align:middle"></label>' +
      '<label title="Latar kamera sendiri">🎭 <select id="oh-bg"><option value="blur">Blur</option><option value="kampung">Kampung</option><option value="warung">Warung</option><option value="ronda">Pos Ronda</option></select></label>' +
      '<button id="oh-filter" title="Filter negara/bahasa">🌍 Filter</button>' +
      '<button id="oh-note" title="Catat lawan bicara ini">📝 Catat</button>' +
      '<button id="oh-history" title="Riwayat & catatan lokal">🗂️</button>' +
      '<button id="oh-mic" title="Mute/unmute mikrofon (M)">🎙️</button>' +
      '<button id="oh-cam" title="Kamera on/off (C)">📹</button>' +
      '<label title="Pengingat menit obrolan, 0=mati">⏰ <input id="oh-remind" type="number" min="0" max="60" value="0" style="width:42px"></label>' +
      '<button id="oh-hemat" title="Mode hemat: batasi bitrate/resolusi">🐌 Hemat</button>' +
      '<button id="oh-panic" title="Panik: stop + minimize (P)" style="background:#7f1d1d!important">🚨 Panik</button>' +
      '<span id="oh-net" title="Statistik koneksi WebRTC" style="color:#8be9c9;font-size:12px">📶 —</span>' +
      '<label title="Zoom kamera sendiri">🔎 <input id="oh-zoom" type="range" min="100" max="250" value="100" style="width:56px;vertical-align:middle"></label>' +
      '<button id="oh-transcript" title="Transkrip omongan jadi teks lokal">📜 Transkrip</button>' +
      '<button id="oh-cache" title="Bersihkan cache saja, tetap login">🧹 Cache</button>' +
      '<button id="oh-reset" title="Reset sesi: hapus cookie/cache/data situs">♻️ Reset</button>' +
      '<button id="oh-safe" title="Mode aman: matikan semua injeksi">🆘 Aman</button>' +
      '<button id="oh-menu" title="Menu helper (F8)" style="background:#7c3aed!important">☰ Menu</button>' +
      '<span id="oh-stats" style="color:#b8b8d0;font-size:12px"></span>' +
      '<button id="oh-hide" title="Sembunyikan toolbar (F9)">✕</button>';
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483646;display:flex;gap:7px;align-items:center;' +
      'padding:6px 10px;background:#17172a;color:#fff;font:13px system-ui,sans-serif;' +
      'border-bottom:3px solid #7c3aed;box-shadow:0 4px 18px rgba(0,0,0,.45);flex-wrap:wrap';
    document.documentElement.appendChild(bar);

    $('oh-next').onclick = clickNext;
    $('oh-stop').onclick = clickStop;
    $('oh-hide').onclick = function () {
      bar.style.display = 'none';
      state.barVisible = false;
      toast('Toolbar disembunyikan — F9 buat tampil lagi');
    };
    $('oh-vol').oninput = function (e) { state.volume = e.target.value / 100; applyVolume(); };
    $('oh-blur').onclick = function () {
      state.blur = !state.blur;
      markToggle('oh-blur', state.blur);
      toast('Blur latar: ' + (state.blur ? 'ON (aktif setelah kamera ulang)' : 'OFF'));
    };
    $('oh-bright').oninput = function (e) { state.bright = +e.target.value; };
    $('oh-bg').onchange = function (e) {
      state.bgMode = e.target.value;
      state.blur = true;
      markToggle('oh-blur', true);
      toast('Latar: ' + e.target.options[e.target.selectedIndex].text);
    };
    $('oh-zoom').oninput = function (e) { state.zoom = e.target.value / 100; };
    $('oh-sensor').onclick = function () {
      state.sensor = !state.sensor;
      state.revealed = false;
      markToggle('oh-sensor', state.sensor);
      applySensor();
      toast('Sensor video lawan: ' + (state.sensor ? 'ON — klik video buat tampilkan' : 'OFF'));
    };
    $('oh-mic').onclick = function () { toggleMicCam('mic'); };
    $('oh-cam').onclick = function () { toggleMicCam('cam'); };
    $('oh-filter').onclick = openFilter;
    $('oh-note').onclick = function () {
      var t = prompt('Catatan singkat lawan bicara ini (tersimpan lokal):');
      if (t) toast('Catatan tersimpan (' + saveNote(t) + ' total)');
    };
    $('oh-history').onclick = showNotes;
    $('oh-panic') && ($('oh-panic').onclick = panic);
    $('oh-remind').onchange = function (e) {
      state.remindMin = +e.target.value || 0;
      state.reminded = false;
      toast(state.remindMin ? ('Pengingat di menit ke-' + state.remindMin) : 'Pengingat mati');
    };
    $('oh-hemat').onclick = function () {
      state.hemat = !state.hemat;
      markToggle('oh-hemat', state.hemat);
      applyHemat();
      toast('Mode hemat: ' + (state.hemat ? 'ON — bitrate/resolusi dibatasi' : 'OFF'));
    };
    $('oh-transcript').onclick = toggleTranscript;
    $('oh-cache').onclick = function () {
      var done = function () { toast('Cache dibersihkan, memuat ulang…'); setTimeout(function () { location.reload(); }, 600); };
      if (window.caches && caches.keys) {
        caches.keys().then(function (ks) {
          return Promise.all(ks.map(function (k) { return caches.delete(k); }));
        }).then(done).catch(done);
      } else done();
    };
    $('oh-reset').onclick = function () {
      if (!confirm('Reset sesi? Cookie, cache, dan data situs OmeTV dihapus, lalu halaman dimuat ulang.')) return;
      try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}
      bridge('reset_session').catch(function () { setTimeout(function () { location.href = 'https://ome.tv/'; }, 600); });
    };
    $('oh-safe').onclick = function () { setSafeMode(!state.safeMode); };
    $('oh-menu').onclick = function () { togglePanel(); };
    markToggle('oh-sensor', true);
    updateStats();
  }

  function updateStats() {
    var el = $('oh-stats');
    if (el) el.textContent = '⏱ ' + fmtTime(Date.now() - state.startedAt) + ' · Next ' + state.nextCount + 'x';
  }

  // --------------------------------------------------------------- panel

  var panelTab = 'ban';
  var panelOpen = false;

  function toggleRow(id, label, hint) {
    return '<label class="oh-row" title="' + esc(hint || '') + '">' +
      '<input type="checkbox" id="' + id + '"><span>' + label + '</span></label>';
  }

  function buildPanel() {
    if ($('ome-helper-panel')) return;
    var panel = document.createElement('div');
    panel.id = 'ome-helper-panel';
    panel.style.display = 'none';
    panel.innerHTML =
      '<div class="oh-head">☰ Ome Helper <span class="oh-ver">v2.0.0</span>' +
        '<button id="oh-panel-close" style="margin-left:auto">✕</button></div>' +
      '<div class="oh-tabs">' +
        '<button data-tab="ban" class="oh-tab on">🛡️ Anti-Ban</button>' +
        '<button data-tab="cam" class="oh-tab">🎥 Kamera</button>' +
        '<button data-tab="block" class="oh-tab">🚫 Blocker</button>' +
        '<button data-tab="tool" class="oh-tab">🧰 Helper</button>' +
        '<button data-tab="info" class="oh-tab">📊 Info</button>' +
      '</div>' +
      '<div class="oh-body">' +

      '<div class="oh-page" data-page="ban">' +
        '<div class="oh-title">Sidik jari aktif</div>' +
        '<pre id="oh-fp-summary" class="oh-pre">…</pre>' +
        '<div class="oh-btns">' +
          '<button id="oh-rot-live">🎲 Rotasi Live</button>' +
          '<button id="oh-rot-full">🔁 Rotasi + Reload</button>' +
          '<button id="oh-newid" class="oh-danger">🆕 Identitas Baru</button>' +
          '<button id="oh-wipe">🧹 Wipe Data</button>' +
        '</div>' +
        '<div class="oh-title">Proxy (rotasi IP)</div>' +
        '<div class="oh-btns">' +
          '<button id="oh-proxy">🌐 Set Proxy</button>' +
          '<button id="oh-proxy-rot">🔄 Proxy Berikutnya</button>' +
          '<button id="oh-ip">🔌 Cek IP Keluar</button>' +
        '</div>' +
        '<textarea id="oh-proxy-pool" class="oh-area" rows="3" placeholder="Daftar proxy (satu per baris), mis.\nsocks5://127.0.0.1:1080\nhttp://user:pass@1.2.3.4:8080"></textarea>' +
        '<div class="oh-btns"><button id="oh-pool-save">💾 Simpan Daftar Proxy</button></div>' +
        '<div class="oh-title">Lapisan anti-deteksi</div>' +
        toggleRow('oh-c-webrtc', 'WebRTC anti-bocor IP (perlu restart)') +
        toggleRow('oh-c-canvas', 'Noise canvas (hash beda tiap identitas)') +
        toggleRow('oh-c-audio', 'Noise audio fingerprint') +
        toggleRow('oh-c-tz', 'Spoof timezone + offset') +
        toggleRow('oh-c-rect', 'Jitter getBoundingClientRect') +
        toggleRow('oh-c-tauri', 'Sembunyikan window.__TAURI__ (perlu restart)') +
        '<div class="oh-note">Rotasi Live: sidik jari berubah tanpa hapus cookie. Rotasi+Reload: sidik jari baru + data situs dibersihkan. Identitas Baru: folder profil WebView2 baru + restart (paling bersih untuk lepas ban).</div>' +
      '</div>' +

      '<div class="oh-page" data-page="cam" style="display:none">' +
        '<div class="oh-title">Sumber kamera</div>' +
        '<select id="oh-vcam-mode" class="oh-input">' +
          '<option value="real">Real (kamera asli + fallback otomatis)</option>' +
          '<option value="avatar">Avatar animasi (wajah bergerak)</option>' +
          '<option value="image">Gambar (file)</option>' +
          '<option value="video">Video loop (file)</option>' +
          '<option value="freeze">Beku (frame terakhir kamera)</option>' +
        '</select>' +
        '<div class="oh-btns">' +
          '<button id="oh-vcam-pick-img">🖼️ Pilih Gambar</button>' +
          '<button id="oh-vcam-pick-vid">🎞️ Pilih Video</button>' +
          '<button id="oh-vcam-freeze">📸 Bekukan Frame</button>' +
        '</div>' +
        '<input id="oh-vcam-file" type="file" accept="image/*,video/*" style="display:none">' +
        '<div class="oh-btns">' +
          '<button id="oh-vcam-test">🔍 Pratinjau</button>' +
          '<select id="oh-vcam-size" class="oh-input" style="width:auto">' +
            '<option value="640x480">640x480</option>' +
            '<option value="1280x720">1280x720</option>' +
          '</select>' +
        '</div>' +
        toggleRow('oh-c-vcam-always', 'Kamera selalu ada (fallback avatar bila kamera gagal/ditolak)') +
        '<video id="oh-vcam-preview" muted playsinline autoplay style="display:none;width:100%;border-radius:10px;margin-top:8px;background:#000"></video>' +
        '<div class="oh-note">Mode virtual membuat ome.tv selalu menerima track video hidup — pemicu overlay "tunjukkan wajah" hilang. Avatar digambar prosedural (bukan rekaman orang lain).</div>' +
      '</div>' +

      '<div class="oh-page" data-page="block" style="display:none">' +
        '<div class="oh-title">Pembunuh overlay</div>' +
        toggleRow('oh-c-kill', 'Matikan overlay peringatan wajah/kamera') +
        toggleRow('oh-c-dismiss', 'Auto-klik tombol Continue/OK/Mengerti') +
        toggleRow('oh-c-promo', 'Sembunyikan promo/landing install aplikasi') +
        toggleRow('oh-c-keepalive', 'Anti-AFK (halaman selalu dianggap aktif)') +
        '<div class="oh-title">Statistik</div>' +
        '<div id="oh-block-stats" class="oh-note">—</div>' +
        '<div class="oh-btns"><button id="oh-scan-now">🔎 Pindai Sekarang</button></div>' +
        '<div class="oh-note">Overlay disembunyikan di sisi tampilan; deteksi wajah milik ome.tv tetap berjalan di server mereka. Yang benar-benar mencegah overlay muncul adalah kamera virtual di tab 🎥.</div>' +
      '</div>' +

      '<div class="oh-page" data-page="tool" style="display:none">' +
        '<div class="oh-title">Ubah suara (mikrofon)</div>' +
        '<select id="oh-voice" class="oh-input">' +
          '<option value="normal">Normal</option>' +
          '<option value="robot">Robot (ring modulation)</option>' +
          '<option value="radio">Radio (distorsi + bandpass)</option>' +
          '<option value="deep">Deep (low shelf)</option>' +
        '</select>' +
        '<label class="oh-row">Gain mic <input id="oh-micgain" type="range" min="20" max="200" value="100"></label>' +
        '<label class="oh-row">Echo <input id="oh-echo" type="range" min="0" max="100" value="0"></label>' +
        '<div class="oh-note">Berlaku saat kamera/mic dinyalakan ulang (tombol 📹/🎙️ di toolbar).</div>' +
        '<div class="oh-title">Suara lawan bicara</div>' +
        '<label class="oh-row">Boost volume <input id="oh-boost" type="range" min="100" max="400" value="100"></label>' +
        '<div class="oh-title">Auto-next pintar</div>' +
        toggleRow('oh-c-autonext', 'Aktifkan auto-next berbasis aturan') +
        '<input id="oh-autoskip-wl" class="oh-input" placeholder="Hanya negara ini (pisah koma)">' +
        '<input id="oh-autoskip-bl" class="oh-input" placeholder="Skip negara ini (pisah koma)">' +
        '<label class="oh-row">Maks durasi (detik, 0=off) <input id="oh-autonext-max" type="number" min="0" max="600" value="0" style="width:64px"></label>' +
        '<label class="oh-row">Skip bila lawan tanpa video (detik, 0=off) <input id="oh-autonext-idle" type="number" min="0" max="120" value="0" style="width:64px"></label>' +
        '<div class="oh-title">Pesan pembuka otomatis</div>' +
        '<input id="oh-greet" class="oh-input" placeholder="cth: hai, dari mana?">' +
        '<div class="oh-btns"><button id="oh-greet-save">💾 Simpan</button><button id="oh-greet-test">▶️ Kirim Sekarang</button></div>' +
        '<div class="oh-title">Lain-lain</div>' +
        toggleRow('oh-c-tts', 'Bacakan chat lawan (TTS)') +
        '<div class="oh-btns">' +
          '<button id="oh-shot">📷 Foto Kamera Sendiri</button>' +
          '<button id="oh-top2">📌 Always on Top</button>' +
          '<button id="oh-export">⬇️ Ekspor Riwayat</button>' +
        '</div>' +
      '</div>' +

      '<div class="oh-page" data-page="info" style="display:none">' +
        '<div class="oh-title">Yang dilihat ome.tv</div>' +
        '<pre id="oh-fp-live" class="oh-pre">…</pre>' +
        '<div class="oh-btns">' +
          '<button id="oh-fp-refresh">🔄 Perbarui</button>' +
          '<button id="oh-fp-copy">📋 Salin</button>' +
        '</div>' +
        '<div class="oh-title">Jaringan</div>' +
        '<div id="oh-net2" class="oh-note">—</div>' +
        '<div class="oh-title">Catatan sesi</div>' +
        '<div id="oh-session" class="oh-note">—</div>' +
      '</div>' +

      '</div>';
    document.documentElement.appendChild(panel);
    wirePanel();
    refreshFpPanel();
  }

  function showTab(name) {
    panelTab = name;
    document.querySelectorAll('#ome-helper-panel .oh-tab').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-tab') === name);
    });
    document.querySelectorAll('#ome-helper-panel .oh-page').forEach(function (p) {
      p.style.display = p.getAttribute('data-page') === name ? 'block' : 'none';
    });
    if (name === 'info') refreshFpPanel();
  }

  function togglePanel(force) {
    buildPanel();
    var panel = $('ome-helper-panel');
    if (!panel) return;
    panelOpen = typeof force === 'boolean' ? force : panel.style.display === 'none';
    panel.style.display = panelOpen ? 'block' : 'none';
    if (panelOpen) refreshFpPanel();
  }

  function wirePanel() {
    var panel = $('ome-helper-panel');
    if (!panel) return;
    panel.querySelectorAll('.oh-tab').forEach(function (btn) {
      btn.onclick = function () { showTab(btn.getAttribute('data-tab')); };
    });
    $('oh-panel-close').onclick = function () { togglePanel(false); };

    // ---- toggle generik settings ----
    var toggleIds = {
      'oh-c-webrtc': 'webrtc_leak_block',
      'oh-c-canvas': 'canvas_noise',
      'oh-c-audio': 'audio_noise',
      'oh-c-tz': 'tz_spoof',
      'oh-c-rect': 'rect_jitter_on',
      'oh-c-tauri': 'hide_tauri',
      'oh-c-kill': 'kill_overlays',
      'oh-c-dismiss': 'auto_dismiss',
      'oh-c-promo': 'hide_promo',
      'oh-c-keepalive': 'keep_alive',
      'oh-c-vcam-always': 'vcam_always'
    };
    Object.keys(toggleIds).forEach(function (id) {
      var input = $(id);
      var key = toggleIds[id];
      if (!input) return;
      input.checked = !!S[key];
      input.onchange = function () {
        S[key] = input.checked;
        persist();
        var flag = FLAG_MAP[key];
        if (flag && OME && OME.setFlag) OME.setFlag(flag, input.checked);
        if (key === 'vcam_always' && OME) OME.state.vcamAlways = input.checked;
        var needsRestart = (key === 'webrtc_leak_block' || key === 'hide_tauri' || key === 'keep_alive');
        toast((input.checked ? 'ON · ' : 'OFF · ') + key.replace(/_/g, ' ') +
          (needsRestart ? ' (aktif setelah restart)' : ''));
      };
    });

    // ---- Anti-Ban ----
    $('oh-rot-live').onclick = function () {
      bridge('rotate_fingerprint', { full: false }).then(function (next) {
        if (OME && OME.applyIdentity) OME.applyIdentity(next);
        refreshFpPanel();
        toast('Sidik jari baru (rotasi #' + next.rotate_count + ') — tanpa hapus cookie');
      }).catch(function (e) { toast('Gagal rotasi: ' + e); });
    };
    $('oh-rot-full').onclick = function () {
      if (!confirm('Rotasi sidik jari + hapus cookie/cache/data situs, lalu muat ulang?')) return;
      bridge('rotate_fingerprint', { full: true }).then(function (next) {
        if (OME && OME.applyIdentity) OME.applyIdentity(next);
        toast('Sidik jari baru + data situs dibersihkan, memuat ulang…');
        setTimeout(function () { location.reload(); }, 700);
      }).catch(function (e) { toast('Gagal rotasi: ' + e); });
    };
    $('oh-newid').onclick = function () {
      if (!confirm('Identitas baru: folder profil baru, cookie hilang, aplikasi restart. Lanjut?')) return;
      bridge('new_identity').then(function (next) {
        toast('Identitas baru: ' + next.id + ' — restart…');
        setTimeout(function () {
          bridge('restart_app').catch(function () { location.reload(); });
        }, 700);
      }).catch(function (e) { toast('Gagal: ' + e); });
    };
    $('oh-wipe').onclick = function () {
      if (!confirm('Hapus cookie/cache/data situs sekarang?')) return;
      bridge('wipe_data').then(function () {
        toast('Data situs dihapus, memuat ulang…');
        setTimeout(function () { location.reload(); }, 700);
      }).catch(function (e) { toast('Gagal: ' + e); });
    };
    $('oh-proxy').onclick = function () {
      var current = (OME && OME.identity && OME.identity.proxy) || '';
      var input = prompt('Proxy (kosongkan untuk langsung):\ncontoh: socks5://127.0.0.1:1080 atau http://user:pass@host:8080', current);
      if (input === null) return;
      bridge('set_proxy', { proxy: input }).then(function (id) {
        toast(id.proxy ? ('Proxy diset: ' + id.proxy + ' — perlu restart') : 'Proxy dilepas');
        if (confirm('Proxy aktif setelah restart. Restart sekarang?')) bridge('restart_app').catch(function () {});
      }).catch(function (e) { toast('Proxy ditolak: ' + e); });
    };
    $('oh-proxy-rot').onclick = function () {
      bridge('proxy_rotate').then(function (id) {
        toast('Proxy berikutnya: ' + id.proxy);
        if (confirm('Aktif setelah restart. Restart sekarang?')) bridge('restart_app').catch(function () {});
      }).catch(function (e) { toast(String(e)); });
    };
    $('oh-ip').onclick = function () {
      toast('Mengecek IP keluar…');
      fetch('https://api.ipify.org?format=json', { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          toast('IP keluar: ' + j.ip);
          var pre = $('oh-fp-live');
          if (pre) pre.textContent += '\nIP keluar : ' + j.ip;
        })
        .catch(function () { toast('Gagal cek IP (offline / proxy bermasalah)'); });
    };
    var pool = $('oh-proxy-pool');
    if (pool) {
      pool.value = (S.proxy_pool || []).join('\n');
      $('oh-pool-save').onclick = function () {
        S.proxy_pool = pool.value.split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
        persist();
        toast('Daftar proxy disimpan (' + S.proxy_pool.length + ')');
      };
    }

    // ---- Kamera ----
    var modeSel = $('oh-vcam-mode');
    modeSel.value = S.vcam_mode || 'real';
    modeSel.onchange = function () {
      S.vcam_mode = modeSel.value;
      persist();
      if (OME && OME.setVcamMode) OME.setVcamMode(modeSel.value);
      toast('Sumber kamera: ' + modeSel.value + ' (aktif setelah kamera ulang)');
    };
    var fileInput = $('oh-vcam-file');
    var fileKind = 'image';
    $('oh-vcam-pick-img').onclick = function () { fileKind = 'image'; fileInput.accept = 'image/*'; fileInput.click(); };
    $('oh-vcam-pick-vid').onclick = function () { fileKind = 'video'; fileInput.accept = 'video/*'; fileInput.click(); };
    fileInput.onchange = function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        if (OME && OME.setVcamFile) OME.setVcamFile(fileKind, reader.result);
        S.vcam_mode = fileKind;
        modeSel.value = fileKind;
        persist();
        toast('Sumber ' + fileKind + ' dimuat — aktif setelah kamera ulang');
      };
      reader.readAsDataURL(file);
    };
    $('oh-vcam-freeze').onclick = function () {
      if (!OME || !OME.grabRealFrame) return;
      OME.grabRealFrame().then(function () {
        S.vcam_mode = 'freeze';
        modeSel.value = 'freeze';
        persist();
        if (OME.setVcamMode) OME.setVcamMode('freeze');
        toast('Frame kamera dibekukan — aktif setelah kamera ulang');
      }).catch(function (e) { toast('Gagal ambil frame: ' + e); });
    };
    $('oh-vcam-size').onchange = function (e) {
      var parts = e.target.value.split('x');
      if (OME && OME.setVcamSize) OME.setVcamSize(+parts[0], +parts[1]);
      toast('Ukuran kamera virtual: ' + e.target.value);
    };
    $('oh-vcam-test').onclick = function () {
      var preview = $('oh-vcam-preview');
      if (!preview || !OME) return;
      if (preview.style.display !== 'none') {
        preview.style.display = 'none';
        if (preview.srcObject) preview.srcObject.getTracks().forEach(function (t) { t.stop(); });
        preview.srcObject = null;
        return;
      }
      // pakai getUserMedia hasil spoofer (bukan kamera asli) untuk pratinjau
      navigator.mediaDevices.getUserMedia({ video: true, audio: false }).then(function (stream) {
        preview.srcObject = stream;
        preview.style.display = 'block';
        preview.play().catch(function () {});
      }).catch(function (e) { toast('Pratinjau gagal: ' + e); });
    };

    // ---- Blocker ----
    $('oh-scan-now').onclick = function () {
      if (OME && OME.scanBlockers) OME.scanBlockers();
      refreshFpPanel();
      toast('Pindai overlay selesai');
    };

    // ---- Helper ----
    $('oh-voice').value = state.voice;
    $('oh-voice').onchange = function (e) {
      state.voice = e.target.value;
      toast('Karakter suara: ' + state.voice + ' (aktif setelah mic ulang)');
    };
    $('oh-micgain').oninput = function (e) { state.micGain = +e.target.value; };
    $('oh-echo').oninput = function (e) { state.echo = +e.target.value; };
    $('oh-boost').oninput = function (e) { state.boost = +e.target.value; applyBoost(); };
    var autonext = $('oh-c-autonext');
    autonext.checked = false;
    autonext.onchange = function () {
      state.autoNext = autonext.checked;
      toast('Auto-next: ' + (state.autoNext ? 'ON' : 'OFF'));
    };
    $('oh-autoskip-wl').value = S.autoskip_countries || '';
    $('oh-autoskip-wl').onchange = function (e) { S.autoskip_countries = e.target.value; persist(); };
    $('oh-autoskip-bl').value = S.autoskip_block || '';
    $('oh-autoskip-bl').onchange = function (e) { S.autoskip_block = e.target.value; persist(); };
    $('oh-autonext-max').onchange = function (e) { state.autoNextMax = +e.target.value || 0; };
    $('oh-autonext-idle').onchange = function (e) { state.autoNextIdle = +e.target.value || 0; };
    $('oh-greet').value = S.auto_greet || '';
    $('oh-greet-save').onclick = function () {
      S.auto_greet = $('oh-greet').value.trim();
      state.greetSent = 0;
      persist();
      toast(S.auto_greet ? 'Pesan pembuka disimpan' : 'Pesan pembuka dikosongkan');
    };
    $('oh-greet-test').onclick = function () {
      var text = $('oh-greet').value.trim();
      if (!text) { toast('Isi dulu teksnya'); return; }
      toast(sendChat(text) ? 'Terkirim' : 'Kolom chat ome.tv tidak ditemukan');
    };
    var tts = $('oh-c-tts');
    tts.checked = false;
    tts.onchange = function () {
      state.tts = tts.checked;
      applyTts();
      if (!state.tts) toast('TTS: OFF');
    };
    $('oh-shot').onclick = screenshotOwn;
    $('oh-top2').onclick = function () { toggleAlwaysOnTop(true); };
    $('oh-export').onclick = exportHistory;

    // ---- Info ----
    $('oh-fp-refresh').onclick = function () {
      bridge('runtime_info').then(function (info) {
        state.fpRuntime = info;
        refreshFpPanel();
      }).catch(function () { refreshFpPanel(); });
      refreshFpPanel();
      toast('Laporan diperbarui');
    };
    $('oh-fp-copy').onclick = copyFp;
  }

  // --------------------------------------------------------------- safe mode

  function setSafeMode(on) {
    state.safeMode = on;
    var bar = $('ome-helper-bar');
    if (bar) bar.style.opacity = on ? '0.65' : '1';
    if (OME) {
      OME.setFlag('killOverlays', !on && !!S.kill_overlays);
      OME.setFlag('hidePromo', !on && !!S.hide_promo);
      if (on && OME.restoreBlockers) OME.restoreBlockers();
      if (on && OME.applyPromoHide) OME.applyPromoHide();
    }
    document.querySelectorAll('[data-ome-sensor]').forEach(function (v) { v.style.filter = ''; });
    if (on) toast('Mode aman ON: semua injeksi visual dimatikan');
    else toast('Mode aman OFF');
    markToggle('oh-safe', on);
  }

  // --------------------------------------------------------------- keyboard

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;
    if (e.code === 'Space' || e.code === 'ArrowRight') { e.preventDefault(); clickNext(); }
    else if (e.code === 'Escape') { clickStop(); }
    else if (e.code === 'KeyM') { toggleMicCam('mic'); }
    else if (e.code === 'KeyC') { toggleMicCam('cam'); }
    else if (e.code === 'KeyP') { panic(); }
    else if (e.code === 'F8') { togglePanel(); }
    else if (e.code === 'F9') {
      var bar = $('ome-helper-bar');
      if (bar) {
        state.barVisible = !state.barVisible;
        bar.style.display = state.barVisible ? 'flex' : 'none';
      }
    }
  }, true);

  // --------------------------------------------------------------- gaya panel

  function injectStyle() {
    if ($('ome-helper-style')) return;
    var style = document.createElement('style');
    style.id = 'ome-helper-style';
    style.textContent =
      '#ome-helper-bar button{background:#26263a;color:#fff;border:1px solid #3d3d5c;border-radius:9px;' +
      'padding:6px 11px;cursor:pointer;font:600 12px system-ui}' +
      '#ome-helper-bar button:hover{background:#7c3aed}' +
      '#oh-next{background:#2dd4bf!important;color:#06231f!important;font-size:14px!important;padding:7px 18px!important}' +
      '#ome-helper-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:2147483647;' +
      'background:#17172a;color:#ffd166;padding:9px 16px;border-radius:12px;border:1px solid #7c3aed;' +
      'font:600 13px system-ui;opacity:0;transition:opacity .3s;pointer-events:none;max-width:90vw}' +
      '#ome-helper-panel{position:fixed;top:52px;right:12px;width:392px;max-height:78vh;overflow:auto;z-index:2147483646;' +
      'background:#15152a;color:#e9e9f5;border:1px solid #3d3d5c;border-radius:14px;box-shadow:0 18px 44px rgba(0,0,0,.55);' +
      'font:13px/1.45 system-ui,sans-serif}' +
      '#ome-helper-panel .oh-head{display:flex;align-items:center;gap:8px;padding:10px 12px;font-weight:800;' +
      'background:#1d1d35;border-radius:14px 14px 0 0;border-bottom:1px solid #303050}' +
      '#ome-helper-panel .oh-ver{color:#8b8bb0;font-weight:600;font-size:11px}' +
      '#ome-helper-panel .oh-head button{background:#26263a;color:#fff;border:1px solid #3d3d5c;border-radius:8px;padding:2px 8px;cursor:pointer}' +
      '#ome-helper-panel .oh-tabs{display:flex;flex-wrap:wrap;gap:6px;padding:10px 10px 0}' +
      '#ome-helper-panel .oh-tab{background:#22223a;color:#c9c9e0;border:1px solid #35355a;border-radius:9px;' +
      'padding:5px 9px;cursor:pointer;font:600 11.5px system-ui}' +
      '#ome-helper-panel .oh-tab.on{background:#7c3aed;color:#fff;border-color:#7c3aed}' +
      '#ome-helper-panel .oh-body{padding:10px 12px 14px}' +
      '#ome-helper-panel .oh-title{margin:12px 0 6px;font-weight:800;color:#ffd166;font-size:12px;' +
      'text-transform:uppercase;letter-spacing:.4px}' +
      '#ome-helper-panel .oh-btns{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}' +
      '#ome-helper-panel button{background:#26263a;color:#fff;border:1px solid #3d3d5c;border-radius:9px;' +
      'padding:6px 10px;cursor:pointer;font:600 12px system-ui}' +
      '#ome-helper-panel button:hover{background:#7c3aed}' +
      '#ome-helper-panel .oh-danger{background:#7f1d1d;border-color:#a33}' +
      '#ome-helper-panel .oh-row{display:flex;align-items:center;gap:8px;margin:5px 0;color:#d7d7ea}' +
      '#ome-helper-panel .oh-row input[type=range]{flex:1;min-width:60px}' +
      '#ome-helper-panel .oh-input{width:100%;box-sizing:border-box;margin:4px 0;padding:6px 8px;border-radius:8px;' +
      'background:#0f0f1e;color:#e9e9f5;border:1px solid #35355a;font:12.5px system-ui}' +
      '#ome-helper-panel .oh-area{width:100%;box-sizing:border-box;margin:4px 0;padding:6px 8px;border-radius:8px;' +
      'background:#0f0f1e;color:#e9e9f5;border:1px solid #35355a;font:12px ui-monospace,monospace}' +
      '#ome-helper-panel .oh-pre{background:#0f0f1e;border:1px solid #2c2c48;border-radius:9px;padding:8px;' +
      'font:11.5px/1.5 ui-monospace,monospace;color:#9fe8c8;white-space:pre-wrap;word-break:break-word;margin:0}' +
      '#ome-helper-panel .oh-note{color:#9a9ab8;font-size:11.5px;margin:6px 0;line-height:1.5}' +
      '#ome-helper-panel input[type=checkbox]{accent-color:#7c3aed}';
    document.documentElement.appendChild(style);
  }

  // --------------------------------------------------------------- boot

  var bootTimer = 0;
  function boot() {
    injectStyle();
    buildBar();
    buildPanel();
    applyFlagsToSpoofer();
    if (state.safeMode) setSafeMode(true);
    var obsTimer = 0;
    var obs = new MutationObserver(function () {
      clearTimeout(obsTimer);
      obsTimer = setTimeout(function () {
        if (!$('ome-helper-bar')) buildBar();
        if (!$('ome-helper-panel')) buildPanel();
      }, 500);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(function () {
      updateStats();
      applyVolume();
      applyBoost();
      pollStats();
      if (!state.safeMode) applySensor();
      autoNextTick();
      autoGreetTick();
      var c = readCountry();
      if (c && state.countries.indexOf(c) < 0) {
        state.countries.push(c);
        if (state.countries.length > 60) state.countries.shift();
      }
      if (state.remindMin && state.chatStartedAt && !state.reminded &&
          Date.now() - state.chatStartedAt >= state.remindMin * 60000) {
        state.reminded = true;
        beep();
        toast('Sudah ' + state.remindMin + ' menit ngobrol');
      }
      var sess = $('oh-session');
      if (sess) {
        sess.textContent = 'Next ' + state.nextCount + 'x · negara terlihat: ' +
          (state.countries.length ? state.countries.slice(-8).join(', ') : '—');
      }
    }, 1000);
    // panel ikut menyegarkan angka overlay
    setInterval(function () {
      if (panelOpen && panelTab === 'block') refreshFpPanel();
    }, 3000);
    clearTimeout(bootTimer);
  }

  // toast element
  function ensureToast() {
    if ($('ome-helper-toast')) return;
    var t = document.createElement('div');
    t.id = 'ome-helper-toast';
    document.documentElement.appendChild(t);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { ensureToast(); boot(); }, { once: true });
  } else {
    ensureToast();
    boot();
  }
})();
