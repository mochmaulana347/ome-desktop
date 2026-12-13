/* =====================================================================
 * Ome Helper — spoofer.js  (v2.0.0)
 *
 * Dijalankan SEBELUM script halaman (initialization_script), jadi semua
 * nilai sidik jari sudah "benar" sejak ome.tv pertama kali membaca
 * navigator/screen/WebGL/canvas/WebRTC.
 *
 * Isi:
 *   1.  Bridge Tauri (invoke) + penyembunyian window.__TAURI__
 *   2.  Spoof navigator (UA, platform, hardware, bahasa, plugin, client hints)
 *   3.  Spoof screen / devicePixelRatio
 *   4.  Spoof WebGL vendor+renderer
 *   5.  Noise canvas (getImageData / toDataURL / toBlob / OffscreenCanvas)
 *   6.  Noise audio (OfflineAudioContext)
 *   7.  Jitter getBoundingClientRect
 *   8.  Spoof timezone (Intl + getTimezoneOffset)
 *   9.  WebRTC: scrub IP lokal di ICE candidate & SDP
 *   10. mediaDevices: label/deviceId palsu + kamera virtual (avatar/gambar/
 *       video/beku) + selalu ada stream walau kamera gagal ditolak
 *   11. Pembunuh overlay "wajah tidak terdeteksi" + auto-dismiss dialog
 *   12. Anti-AFK / keep-alive + pembuang promo landing
 *   13. API window.__OME untuk panel helper + laporan sidik jari
 * ===================================================================== */
(function () {
  'use strict';

  var VERSION = '2.0.0';
  if (window.__OME && window.__OME.version === VERSION) return;

  var ID = window.__OME_IDENTITY__ || {};
  var S = window.__OME_SETTINGS__ || {};

  // ---------------------------------------------------------------- bridge

  var TAURI = null;
  function captureTauri() {
    try {
      if (!TAURI && window.__TAURI__) TAURI = window.__TAURI__;
    } catch (e) {}
    return TAURI;
  }
  captureTauri();

  function invoke(cmd, args) {
    var api = captureTauri();
    try {
      if (api && api.core && typeof api.core.invoke === 'function') {
        return api.core.invoke(cmd, args);
      }
    } catch (e) {}
    try {
      if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function') {
        return window.__TAURI_INTERNALS__.invoke(cmd, args);
      }
    } catch (e) {}
    return Promise.reject(new Error('bridge Tauri tidak tersedia'));
  }

  // ---------------------------------------------------------------- utility

  var state = {
    killOverlays: S.kill_overlays !== false,
    autoDismiss: S.auto_dismiss !== false,
    hidePromo: S.hide_promo !== false,
    keepAlive: S.keep_alive !== false,
    canvasNoise: S.canvas_noise !== false,
    audioNoise: S.audio_noise !== false,
    tzSpoof: S.tz_spoof !== false,
    rectJitter: S.rect_jitter_on !== false,
    hideTauri: S.hide_tauri !== false,
    vcamMode: S.vcam_mode || 'real',
    vcamAlways: S.vcam_always !== false,
    killed: 0,
    dismissed: 0,
    lastKilled: []
  };

  function safe(fn, fallback) {
    try {
      return fn();
    } catch (e) {
      return fallback;
    }
  }

  function defGetter(target, prop, getter) {
    if (!target) return;
    try {
      Object.defineProperty(target, prop, {
        get: getter,
        configurable: true,
        enumerable: true
      });
    } catch (e) {}
  }

  function defValue(target, prop, value) {
    if (!target) return;
    try {
      Object.defineProperty(target, prop, {
        get: function () { return value; },
        configurable: true,
        enumerable: true
      });
    } catch (e) {}
  }

  function fnv1a(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  // noise deterministik: input sama -> output sama (stabil per identitas,
  // jadi hash sidik jari konsisten tapi berbeda dari mesin asli).
  function noise(seed, a, b) {
    var h = (seed | 0) ^ fnv1a(String(a) + '|' + String(b));
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
    return ((h ^ (h >>> 16)) & 255) / 255;
  }

  function applyIdentity(next) {
    if (!next || typeof next !== 'object') return ID;
    Object.keys(next).forEach(function (k) {
      ID[k] = next[k];
    });
    return ID;
  }

  // ---------------------------------------------------------------- 2. navigator

  var NAV_PROTO = safe(function () { return Object.getPrototypeOf(navigator); }, null);
  var UA = ID.ua || safe(function () { return navigator.userAgent; }, '');
  var APP_VERSION = UA.replace(/^Mozilla\//, '');
  var UA_MATCH = /Chrome\/(\d+)/.exec(UA || '');
  var UA_MAJOR = UA_MATCH ? UA_MATCH[1] : '131';
  var UA_FULL = ID.brand_version || (UA_MAJOR + '.0.0.0');

  function patchNav(prop, value) {
    if (value === undefined || value === null) return;
    defGetter(navigator, prop, function () { return value; });
    defGetter(NAV_PROTO, prop, function () { return value; });
  }

  safe(function () {
    if (UA) {
      patchNav('userAgent', UA);
      patchNav('appVersion', APP_VERSION);
    }
    patchNav('platform', ID.platform || 'Win32');
    patchNav('vendor', ID.vendor || 'Google Inc.');
    patchNav('vendorSub', '');
    patchNav('productSub', '20030107');
    patchNav('product', 'Gecko');
    patchNav('appName', 'Netscape');
    patchNav('appCodeName', 'Mozilla');
    patchNav('webdriver', false);
    patchNav('hardwareConcurrency', ID.hardware_concurrency || 8);
    patchNav('deviceMemory', ID.device_memory || 8);
    patchNav('maxTouchPoints', typeof ID.max_touch_points === 'number' ? ID.max_touch_points : 0);
    patchNav('pdfViewerEnabled', true);
    if (ID.language) {
      patchNav('language', ID.language);
      patchNav('languages', (ID.languages && ID.languages.length ? ID.languages : [ID.language]).slice());
    }
    if (ID.do_not_track) patchNav('doNotTrack', ID.do_not_track);

    // Plugin & mimeTypes palsu — WAJIB punya entri ber-indeks lengkap.
    // Sebagian situs (termasuk ome.tv) melakukan navigator.mimeTypes[0].type
    // atau navigator.plugins[0][0].type; kalau objeknya cuma {length:0},
    // situs melempar TypeError "reading 'type'" lalu menampilkan halaman error.
    var MIME_LIST = [
      { type: 'application/pdf', suffixes: 'pdf', description: 'Portable Document Format' },
      { type: 'text/pdf', suffixes: 'pdf', description: 'Portable Document Format' }
    ];
    var pluginNames = ['PDF Viewer', 'Chrome PDF Viewer', 'Chromium PDF Viewer', 'Microsoft Edge PDF Viewer', 'WebKit built-in PDF'];
    var mimes = [];
    for (var m0 = 0; m0 < MIME_LIST.length; m0++) {
      mimes.push({
        type: MIME_LIST[m0].type,
        suffixes: MIME_LIST[m0].suffixes,
        description: MIME_LIST[m0].description,
        enabledPlugin: null
      });
    }
    mimes.item = function (i) { return mimes[i] || null; };
    mimes.namedItem = function (n) {
      for (var k = 0; k < mimes.length; k++) if (mimes[k].type === n) return mimes[k];
      return null;
    };
    var plugins = [];
    for (var p0 = 0; p0 < pluginNames.length; p0++) {
      var plugin = {
        name: pluginNames[p0],
        filename: 'internal-pdf-viewer',
        description: 'Portable Document Format',
        length: mimes.length
      };
      for (var p1 = 0; p1 < mimes.length; p1++) plugin[p1] = mimes[p1];
      plugins.push(plugin);
    }
    for (var m1 = 0; m1 < mimes.length; m1++) mimes[m1].enabledPlugin = plugins[0];
    plugins.item = function (i) { return plugins[i] || null; };
    plugins.namedItem = function (n) {
      for (var j = 0; j < plugins.length; j++) if (plugins[j].name === n) return plugins[j];
      return null;
    };
    plugins.refresh = function () {};
    patchNav('plugins', plugins);
    patchNav('mimeTypes', mimes);

    // Client hints (navigator.userAgentData) — di WebView2 bisa kosong /
    // menunjuk Edge; disamakan dengan UA Chrome yang kita pasang.
    var brands = [
      { brand: 'Chromium', version: UA_MAJOR },
      { brand: 'Google Chrome', version: UA_MAJOR },
      { brand: 'Not_A Brand', version: '24' }
    ];
    var fullVersionList = [];
    for (var b = 0; b < brands.length; b++) {
      fullVersionList.push({ brand: brands[b].brand, version: brands[b].version === '24' ? '24.0.0.0' : UA_FULL });
    }
    var uaData = {
      brands: brands,
      mobile: false,
      platform: 'Windows',
      getHighEntropyValues: function () {
        return Promise.resolve({
          architecture: 'x86',
          bitness: '64',
          brands: brands,
          fullVersionList: fullVersionList,
          mobile: false,
          model: '',
          platform: 'Windows',
          platformVersion: ID.platform_version || '15.0.0',
          uaFullVersion: UA_FULL,
          wow64: false
        });
      },
      toJSON: function () { return { brands: brands, mobile: false, platform: 'Windows' }; }
    };
    var uaDataFixed = uaData;
    defGetter(navigator, 'userAgentData', function () { return uaDataFixed; });
    defGetter(NAV_PROTO, 'userAgentData', function () { return uaDataFixed; });

    // window.chrome: WebView2 tidak selalu menyediakan objek ini; situs
    // memakainya untuk membedakan browser asli vs embedding.
    if (!window.chrome) {
      defValue(window, 'chrome', {
        app: { isInstalled: false, InstallState: { DISABLED: 'disabled' }, RunningState: { RUNNING: 'running' } },
        runtime: { OnInstalledReason: {}, OnRestartRequiredReason: {}, PlatformArch: {}, PlatformOs: {} },
        loadTimes: function () { return {}; },
        csi: function () { return {}; }
      });
    }
  });

  // ---------------------------------------------------------------- 3. screen

  safe(function () {
    var sw = ID.screen_w, sh = ID.screen_h, aw = ID.avail_w, ah = ID.avail_h;
    var depth = ID.color_depth || 24;
    if (!sw || !sh) return;
    var screenProto = safe(function () { return Object.getPrototypeOf(screen); }, null);

    function setScreen(prop, value) {
      defGetter(screen, prop, function () { return value; });
      defGetter(screenProto, prop, function () { return value; });
    }
    // jangan sampai lebih kecil dari jendela nyata -> langsung kelihatan palsu
    var w = Math.max(sw, safe(function () { return window.innerWidth; }, 0));
    var h = Math.max(sh, safe(function () { return window.innerHeight; }, 0) + 100);
    setScreen('width', w);
    setScreen('height', h);
    setScreen('availWidth', Math.min(w, Math.max(aw || w, sw)));
    setScreen('availHeight', Math.min(h, Math.max(ah || h, sh - 40)));
    setScreen('colorDepth', depth);
    setScreen('pixelDepth', depth);

    if (ID.pixel_ratio) {
      var dpr = ID.pixel_ratio;
      defGetter(window, 'devicePixelRatio', function () { return dpr; });
    }
  });

  // ---------------------------------------------------------------- 4. WebGL

  safe(function () {
    function patchGL(ctor) {
      if (!ctor || !ctor.prototype) return;
      var proto = ctor.prototype;

      if (typeof proto.getParameter === 'function') {
        var origGet = proto.getParameter;
        proto.getParameter = function (param) {
          try {
            if (param === 37445) return ID.gpu_vendor || 'Google Inc. (NVIDIA)';
            if (param === 37446) return ID.gpu_renderer || 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)';
            if (param === 7936) return 'WebKit';
            if (param === 7937) return 'WebKit WebGL';
          } catch (e) {}
          return origGet.apply(this, arguments);
        };
      }

      if (typeof proto.getExtension === 'function') {
        var origExt = proto.getExtension;
        proto.getExtension = function (name) {
          var res = origExt.apply(this, arguments);
          if (!res && String(name) === 'WEBGL_debug_renderer_info') {
            return { UNMASKED_VENDOR_WEBGL: 37445, UNMASKED_RENDERER_WEBGL: 37446 };
          }
          return res;
        };
      }

      if (typeof proto.getSupportedExtensions === 'function') {
        var origList = proto.getSupportedExtensions;
        proto.getSupportedExtensions = function () {
          var list = origList.apply(this, arguments) || [];
          if (list.indexOf('WEBGL_debug_renderer_info') < 0) {
            list = list.slice();
            list.push('WEBGL_debug_renderer_info');
          }
          return list;
        };
      }
    }
    patchGL(window.WebGLRenderingContext);
    patchGL(window.WebGL2RenderingContext);
  });

  // ---------------------------------------------------------------- 5. canvas

  safe(function () {
    var PERTURB_STEP = 97; // tiap 97 piksel, ubah 1 bit → tak terlihat mata

    function tweakImageData(img, salt) {
      if (!img || !img.data) return img;
      var seed = Math.floor(ID.canvas_seed || 424242) | 0;
      var data = img.data;
      var pixels = (data.length / 4) | 0;
      for (var p = 0; p < pixels; p += PERTURB_STEP) {
        var n = noise(seed, salt, p);
        if (n < 0.5) continue;
        var i = p * 4;
        data[i] = Math.min(255, data[i] + 1);
        if (n > 0.72) data[i + 1] = Math.min(255, data[i + 1] + 1);
        if (n > 0.9) data[i + 2] = Math.max(0, data[i + 2] - 1);
      }
      return img;
    }

    function patchContext(proto) {
      if (!proto || typeof proto.getImageData !== 'function') return;
      var orig = proto.getImageData;
      proto.getImageData = function () {
        var res = orig.apply(this, arguments);
        if (!state.canvasNoise) return res;
        return safe(function () {
          return tweakImageData(res, 'gid' + res.width + 'x' + res.height);
        }, res);
      };
    }
    patchContext(window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype);
    patchContext(window.OffscreenCanvasRenderingContext2D && OffscreenCanvasRenderingContext2D.prototype);

    // toDataURL / toBlob: bikin salinan kanvas, beri noise, hasilkan dari salinan.
    function noisyCopy(el) {
      if (!el || !el.width || !el.height) return null;
      if (el.width * el.height > 4500000) return null; // hindari mahal di video besar
      var c = document.createElement('canvas');
      c.width = el.width;
      c.height = el.height;
      var ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(el, 0, 0);
      var img = ctx.getImageData(0, 0, c.width, c.height);
      tweakImageData(img, 'copy' + c.width + 'x' + c.height);
      ctx.putImageData(img, 0, 0);
      return c;
    }

    if (window.HTMLCanvasElement) {
      var proto = HTMLCanvasElement.prototype;
      var origURL = proto.toDataURL;
      proto.toDataURL = function () {
        if (!state.canvasNoise) return origURL.apply(this, arguments);
        var copy = safe(function () { return noisyCopy(this); }.bind(this), null);
        return origURL.apply(copy || this, arguments);
      };

      if (proto.toBlob) {
        var origBlob = proto.toBlob;
        proto.toBlob = function (cb, type, quality) {
          if (!state.canvasNoise) return origBlob.apply(this, arguments);
          var copy = safe(function () { return noisyCopy(this); }.bind(this), null);
          return origBlob.call(copy || this, cb, type, quality);
        };
      }
    }
  });

  // ---------------------------------------------------------------- 6. audio

  safe(function () {
    var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OAC || !OAC.prototype || typeof OAC.prototype.startRendering !== 'function') return;
    var orig = OAC.prototype.startRendering;
    OAC.prototype.startRendering = function () {
      var result = orig.apply(this, arguments);
      if (!state.audioNoise || !result || typeof result.then !== 'function') return result;
      return result.then(function (buffer) {
        safe(function () {
          var seed = Math.floor(ID.audio_seed || 987654) | 0;
          for (var ch = 0; ch < buffer.numberOfChannels; ch++) {
            var data = buffer.getChannelData(ch);
            for (var i = 0; i < data.length; i += 512) {
              data[i] += (noise(seed, 'ch' + ch, i) - 0.5) * 2e-5;
            }
          }
        });
        return buffer;
      });
    };
  });

  // ---------------------------------------------------------------- 7. rects

  safe(function () {
    if (!window.Element || !Element.prototype.getBoundingClientRect) return;
    var orig = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      var rect = orig.apply(this, arguments);
      if (!state.rectJitter) return rect;
      return safe(function () {
        var amp = ID.rect_jitter || 0.02;
        var key = (this.tagName || '?') + ':' + (this.id || '') + ':' +
          (this.className && this.className.toString ? this.className.toString().slice(0, 20) : '');
        var dx = (noise(31337, key, Math.round(rect.width)) - 0.5) * amp;
        var dy = (noise(73331, key, Math.round(rect.height)) - 0.5) * amp;
        return new DOMRect(rect.x + dx, rect.y + dy, rect.width, rect.height);
      }.bind(this), rect);
    };
  });

  // ---------------------------------------------------------------- 8. timezone

  safe(function () {
    if (!ID.timezone) return;
    var DTF = window.Intl && Intl.DateTimeFormat;
    if (DTF && DTF.prototype && DTF.prototype.resolvedOptions) {
      var origResolved = DTF.prototype.resolvedOptions;
      DTF.prototype.resolvedOptions = function () {
        var opts = origResolved.apply(this, arguments);
        if (state.tzSpoof && opts) opts.timeZone = ID.timezone;
        return opts;
      };
    }
    var origOffset = Date.prototype.getTimezoneOffset;
    if (origOffset) {
      Date.prototype.getTimezoneOffset = function () {
        if (state.tzSpoof && typeof ID.tz_offset_min === 'number') return ID.tz_offset_min;
        return origOffset.apply(this, arguments);
      };
    }
    // formatter tanpa timeZone tetap memakai zona asli -> paksa zоna identitas
    if (DTF) {
      var Original = DTF;
      var Wrapped = function (locales, options) {
        var opts = {};
        if (options) {
          Object.keys(options).forEach(function (k) { opts[k] = options[k]; });
        }
        if (state.tzSpoof && !opts.timeZone) opts.timeZone = ID.timezone;
        return new Original(locales, opts);
      };
      Wrapped.prototype = Original.prototype;
      ['supportedLocalesOf'].forEach(function (k) {
        if (Original[k]) Wrapped[k] = Original[k].bind(Original);
      });
      safe(function () { window.Intl.DateTimeFormat = Wrapped; });
      safe(function () { Intl.DateTimeFormat = Wrapped; });
    }
  });

  // ---------------------------------------------------------------- 9. WebRTC

  safe(function () {
    var PC = window.RTCPeerConnection;
    if (!PC || !PC.prototype) return;

    function isPrivate(ip) {
      return /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
    }
    function fakeHost() {
      if ((ID.webrtc_mode || 'mdns') === 'fakeip' && ID.fake_local_ip) return ID.fake_local_ip;
      var seed = fnv1a(String(ID.id || 'ome'));
      function hex(n) {
        var s = '';
        for (var i = 0; i < n; i++) {
          var v = noise(seed, 'h', i * 7 + n);
          s += Math.floor(v * 16).toString(16);
        }
        return s;
      }
      return hex(8) + '-' + hex(4) + '-' + hex(4) + '-' + hex(4) + '-' + hex(12) + '.local';
    }
    function mapIp(ip) {
      if (!ip) return ip;
      if (/\.local$/i.test(ip)) return fakeHost();
      if (isPrivate(ip)) return fakeHost();
      return ip; // IP publik (srflx) memang milik jalur keluar, biarkan
    }
    function scrubCandidate(line) {
      if (typeof line !== 'string') return line;
      return line
        .replace(/^(candidate:\S+ \d+ \S+ \d+ )(\S+)( \d+ typ \S+)/, function (m, head, ip, tail) {
          return head + mapIp(ip) + tail;
        })
        .replace(/( raddr )(\S+)/, function (m, head, ip) {
          return head + mapIp(ip);
        });
    }
    function scrubSdp(sdp) {
      if (typeof sdp !== 'string') return sdp;
      return sdp
        .split('\n')
        .map(function (line) {
          if (line.indexOf('a=candidate:') === 0) {
            return 'a=' + scrubCandidate(line.slice(2));
          }
          return line;
        })
        .join('\n')
        .replace(/( raddr )(\S+)/g, function (m, head, ip) {
          return head + mapIp(ip);
        });
    }
    function wrapDescription(desc) {
      if (!desc) return desc;
      var sdp = scrubSdp(desc.sdp);
      if (sdp === desc.sdp) return desc;
      return safe(function () {
        return new RTCSessionDescription({ type: desc.type, sdp: sdp });
      }, desc);
    }
    function scrubIceEvent(ev) {
      var cand = ev && ev.candidate;
      if (!cand || typeof cand.candidate !== 'string') return;
      var fixed = scrubCandidate(cand.candidate);
      if (fixed === cand.candidate) return;
      safe(function () {
        Object.defineProperty(cand, 'candidate', {
          value: fixed,
          configurable: true,
          enumerable: true
        });
      });
    }

    var addL = PC.prototype.addEventListener;
    if (typeof addL === 'function') {
      PC.prototype.addEventListener = function (type, fn, opts) {
        if (String(type) === 'icecandidate' && typeof fn === 'function') {
          var wrapped = function (ev) {
            scrubIceEvent(ev);
            return fn.apply(this, arguments);
          };
          return addL.call(this, type, wrapped, opts);
        }
        return addL.apply(this, arguments);
      };
    }

    var onDesc = Object.getOwnPropertyDescriptor(PC.prototype, 'onicecandidate');
    safe(function () {
      Object.defineProperty(PC.prototype, 'onicecandidate', {
        configurable: true,
        enumerable: true,
        get: function () {
          return this.__omeIce || (onDesc && onDesc.get ? onDesc.get.call(this) : null);
        },
        set: function (fn) {
          this.__omeIce = fn;
          var wrapped = null;
          if (typeof fn === 'function') {
            wrapped = function (ev) {
              scrubIceEvent(ev);
              return fn.apply(this, arguments);
            };
          }
          if (onDesc && onDesc.set) onDesc.set.call(this, wrapped);
        }
      });
    });

    ['createOffer', 'createAnswer'].forEach(function (method) {
      var orig = PC.prototype[method];
      if (typeof orig !== 'function') return;
      PC.prototype[method] = function () {
        var p = orig.apply(this, arguments);
        if (!p || typeof p.then !== 'function') return p;
        return p.then(wrapDescription);
      };
    });

    var localDesc = Object.getOwnPropertyDescriptor(PC.prototype, 'localDescription');
    if (localDesc && localDesc.get) {
      safe(function () {
        Object.defineProperty(PC.prototype, 'localDescription', {
          configurable: true,
          enumerable: true,
          get: function () {
            return wrapDescription(localDesc.get.call(this));
          }
        });
      });
    }
  });

  // ---------------------------------------------------------------- 10. kamera virtual

  var vcam = {
    canvas: null,
    ctx: null,
    raf: 0,
    stream: null,
    image: null,
    videoEl: null,
    frozen: null,
    startedAt: Date.now(),
    W: 640,
    H: 480,
    getRealFrame: null
  };

  function vcamMode() {
    return state.vcamMode || 'real';
  }

  function ensureCanvas() {
    if (vcam.canvas) return vcam.canvas;
    vcam.canvas = document.createElement('canvas');
    vcam.canvas.width = vcam.W;
    vcam.canvas.height = vcam.H;
    vcam.ctx = vcam.canvas.getContext('2d', { alpha: false });
    return vcam.canvas;
  }

  function drawCover(ctx, src, W, H, sw, sh) {
    if (!sw || !sh) return;
    var scale = Math.max(W / sw, H / sh);
    var dw = sw * scale;
    var dh = sh * scale;
    ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
  }

  // Avatar prosedural: wajah yang bergerak (mata berkedip, mulut bergerak,
  // kepala bergoyang pelan). Dipakai saat kamera mati/ditolak — layar tetap
  // punya "wajah" sehingga overlay "tunjukkan wajah" tidak muncul.
  function drawAvatar(ctx, W, H, t) {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#26324d');
    g.addColorStop(1, '#111520');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    var cx = W / 2 + Math.sin(t / 1500) * W * 0.015;
    var cy = H * 0.50 + Math.cos(t / 2100) * H * 0.012;
    var rx = W * 0.175;
    var ry = H * 0.27;

    // bahu
    ctx.fillStyle = '#2f4166';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ry * 1.75, W * 0.34, H * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
    // leher
    ctx.fillStyle = '#c78f66';
    ctx.fillRect(cx - W * 0.045, cy + ry * 0.72, W * 0.09, H * 0.12);
    // kepala
    ctx.fillStyle = '#e2ab7c';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    // rambut
    ctx.fillStyle = '#1d140f';
    ctx.beginPath();
    ctx.ellipse(cx, cy - ry * 0.60, rx * 1.04, ry * 0.62, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    // alis
    ctx.strokeStyle = '#1d140f';
    ctx.lineWidth = Math.max(2, W * 0.008);
    [cx - rx * 0.42, cx + rx * 0.42].forEach(function (ex) {
      ctx.beginPath();
      ctx.moveTo(ex - rx * 0.18, cy - ry * 0.34);
      ctx.lineTo(ex + rx * 0.18, cy - ry * 0.36);
      ctx.stroke();
    });
    // mata + kedip tiap ~4 detik
    var blink = Math.sin(t / 1300) > 0.93 ? 0.14 : 1;
    [cx - rx * 0.42, cx + rx * 0.42].forEach(function (ex) {
      ctx.fillStyle = '#f7f7f7';
      ctx.beginPath();
      ctx.ellipse(ex, cy - ry * 0.13, rx * 0.23, Math.max(1.2, ry * 0.11 * blink), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#20303f';
      ctx.beginPath();
      ctx.arc(ex, cy - ry * 0.13, Math.max(1.5, rx * 0.095 * Math.max(blink, 0.25)), 0, Math.PI * 2);
      ctx.fill();
    });
    // hidung
    ctx.strokeStyle = 'rgba(120,80,55,0.6)';
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry * 0.02);
    ctx.lineTo(cx - rx * 0.06, cy + ry * 0.22);
    ctx.stroke();
    // mulut bergerak (kesan "sedang bicara" -> ada gerakan)
    var open = 0.30 + 0.42 * Math.abs(Math.sin(t / 420));
    ctx.fillStyle = '#7d3232';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ry * 0.44, rx * 0.30, Math.max(1.5, ry * 0.09 * open), 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawVideoFrame(t) {
    var ctx = vcam.ctx;
    ensureCanvas();
    ctx = vcam.ctx;
    if (!ctx) return;
    var W = vcam.W;
    var H = vcam.H;

    if (vcam.frozen) {
      ctx.drawImage(vcam.frozen, 0, 0, W, H);
      return;
    }
    if (vcam.image && vcam.image.complete && vcam.image.naturalWidth) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      drawCover(ctx, vcam.image, W, H, vcam.image.naturalWidth, vcam.image.naturalHeight);
      return;
    }
    if (vcam.videoEl && vcam.videoEl.readyState >= 2 && vcam.videoEl.videoWidth) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      drawCover(ctx, vcam.videoEl, W, H, vcam.videoEl.videoWidth, vcam.videoEl.videoHeight);
      return;
    }
    drawAvatar(ctx, W, H, t);
  }

  function startVcamLoop() {
    if (vcam.raf) return;
    var tick = function () {
      vcam.raf = requestAnimationFrame(tick);
      safe(function () {
        ensureCanvas();
        drawVideoFrame(Date.now() - vcam.startedAt);
      });
    };
    vcam.raf = requestAnimationFrame(tick);
  }

  function vcamStream() {
    ensureCanvas();
    startVcamLoop();
    var needsNew = !vcam.stream;
    if (!needsNew) {
      var tracks = vcam.stream.getVideoTracks();
      if (!tracks.length) needsNew = true;
      else for (var i = 0; i < tracks.length; i++) {
        if (tracks[i].readyState === 'ended') needsNew = true;
      }
    }
    if (needsNew) {
      vcam.stream = vcam.canvas.captureStream(24);
    }
    var out = new MediaStream();
    var base = vcam.stream.getVideoTracks()[0];
    if (base) {
      var clone = safe(function () { return base.clone(); }, null);
      out.addTrack(clone || base);
    }
    return out;
  }

  function setVcamSource(kind, src) {
    if (kind === 'image') {
      var img = new Image();
      img.onload = function () {
        vcam.image = img;
        vcam.videoEl = null;
        vcam.frozen = null;
      };
      img.src = src;
    } else if (kind === 'video') {
      var v = document.createElement('video');
      v.muted = true;
      v.loop = true;
      v.playsInline = true;
      v.src = src;
      v.addEventListener('canplay', function () {
        v.play().catch(function () {});
        vcam.videoEl = v;
        vcam.image = null;
        vcam.frozen = null;
      });
      v.load();
    } else if (kind === 'clear') {
      vcam.image = null;
      vcam.videoEl = null;
      vcam.frozen = null;
    }
  }

  function grabRealFrame() {
    // Ambil 1 frame dari kamera asli untuk mode "beku". Wajib lewat
    // getUserMedia ASLI — kalau lewat wrapper kita sendiri, mode virtual akan
    // merekam dirinya sendiri (rekursi tanpa akhir).
    var real = realGUM || (navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    if (!real) return Promise.reject(new Error('tidak ada mediaDevices'));
    return real.call(navigator.mediaDevices, { video: true, audio: false }).then(function (stream) {
      var v = document.createElement('video');
      v.srcObject = stream;
      v.muted = true;
      v.playsInline = true;
      return v.play().then(function () {
        return new Promise(function (resolve) {
          setTimeout(function () {
            safe(function () {
              vcam.frozen = document.createElement('canvas');
              vcam.frozen.width = vcam.W;
              vcam.frozen.height = vcam.H;
              var ctx = vcam.frozen.getContext('2d');
              ctx.drawImage(v, 0, 0, vcam.W, vcam.H);
              vcam.image = null;
              vcam.videoEl = null;
            });
            stream.getTracks().forEach(function (t) { t.stop(); });
            resolve(true);
          }, 400);
        });
      });
    });
  }

  // ---- audio: peredam + fallback senyap ----
  var audioCtx = null;
  function getAudioCtx() {
    if (audioCtx) return audioCtx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
    return audioCtx;
  }
  function silentAudioStream() {
    var ctx = getAudioCtx();
    if (!ctx) return null;
    var dest = ctx.createMediaStreamDestination();
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(dest);
    try { osc.start(); } catch (e) {}
    return dest.stream;
  }

  var deviceMap = {}; // deviceId palsu -> deviceId asli
  var realGUM = null; // getUserMedia asli (dipakai mode "beku")
  var videoFilter = null;
  var audioFilter = null;

  function fakeDevice(kind, realId, label, fakeId) {
    if (realId && fakeId) deviceMap[fakeId] = realId;
    return {
      deviceId: fakeId || '',
      kind: kind,
      label: label || '',
      groupId: 'ome-group-' + (ID.id || 'x')
    };
  }

  function translateConstraints(constraints) {
    var out = {};
    if (!constraints) return out;
    Object.keys(constraints).forEach(function (k) { out[k] = constraints[k]; });
    ['video', 'audio'].forEach(function (kind) {
      var part = out[kind];
      if (part && typeof part === 'object' && part.deviceId) {
        var wanted = part.deviceId;
        var exact = wanted.exact || wanted.ideal || wanted;
        var real = deviceMap[exact];
        if (real) {
          var copy = {};
          Object.keys(part).forEach(function (k) { copy[k] = part[k]; });
          copy.deviceId = { ideal: real };
          out[kind] = copy;
        }
      }
    });
    return out;
  }

  function withAudioProcessing(audio) {
    if (audio === true || audio === undefined || audio === null) {
      return { noiseSuppression: true, echoCancellation: true, autoGainControl: true };
    }
    if (typeof audio === 'object') {
      var copy = {};
      Object.keys(audio).forEach(function (k) { copy[k] = audio[k]; });
      if (copy.noiseSuppression === undefined) copy.noiseSuppression = true;
      if (copy.echoCancellation === undefined) copy.echoCancellation = true;
      if (copy.autoGainControl === undefined) copy.autoGainControl = true;
      return copy;
    }
    return audio;
  }

  function mediaStreamFacts() {
    return safe(function () {
      return {
        mode: vcamMode(),
        always: state.vcamAlways,
        hasImage: !!vcam.image,
        hasVideo: !!vcam.videoEl,
        frozen: !!vcam.frozen,
        streaming: !!(vcam.stream && vcam.stream.active)
      };
    }, {});
  }

  safe(function () {
    var MD = navigator.mediaDevices;
    if (!MD) return;
    var origGUM = MD.getUserMedia ? MD.getUserMedia.bind(MD) : null;
    var origED = MD.enumerateDevices ? MD.enumerateDevices.bind(MD) : null;
    realGUM = origGUM;

    // label + deviceId track disamakan dengan yang dilaporkan enumerateDevices
    safe(function () {
      var proto = window.MediaStreamTrack && MediaStreamTrack.prototype;
      if (!proto) return;
      if (typeof proto.getSettings === 'function') {
        var origSettings = proto.getSettings;
        proto.getSettings = function () {
          var settings = origSettings.apply(this, arguments) || {};
          safe(function () {
            if (this.kind === 'video' && ID.cam_id) settings.deviceId = ID.cam_id;
            if (this.kind === 'audio' && ID.mic_id) settings.deviceId = ID.mic_id;
          }.bind(this));
          return settings;
        };
      }
      var labelDesc = Object.getOwnPropertyDescriptor(proto, 'label');
      if (labelDesc && labelDesc.get) {
        Object.defineProperty(proto, 'label', {
          configurable: true,
          enumerable: true,
          get: function () {
            var kind = safe(function () { return this.kind; }.bind(this), '');
            if (kind === 'video') return ID.cam_label || labelDesc.get.call(this);
            if (kind === 'audio') return ID.mic_label || labelDesc.get.call(this);
            return labelDesc.get.call(this);
          }
        });
      }
    });

    if (origED) {
      MD.enumerateDevices = function () {
        return origED().then(function (list) {
          list = list || [];
          var out = [];
          var haveCam = false;
          var haveMic = false;
          var haveSpk = false;
          list.forEach(function (d) {
            if (!d) return;
            if (d.kind === 'videoinput') {
              haveCam = true;
              out.push(fakeDevice('videoinput', d.deviceId, ID.cam_label || 'Integrated Camera', ID.cam_id));
            } else if (d.kind === 'audioinput') {
              haveMic = true;
              out.push(fakeDevice('audioinput', d.deviceId, ID.mic_label || 'Microphone (Realtek(R) Audio)', ID.mic_id));
            } else if (d.kind === 'audiooutput') {
              haveSpk = true;
              out.push(fakeDevice('audiooutput', d.deviceId, 'Speakers (Realtek(R) Audio)', 'default'));
            } else {
              out.push(d);
            }
          });
          if (!haveCam) out.push(fakeDevice('videoinput', null, ID.cam_label || 'Integrated Camera', ID.cam_id));
          if (!haveMic) out.push(fakeDevice('audioinput', null, ID.mic_label || 'Microphone (Realtek(R) Audio)', ID.mic_id));
          if (!haveSpk) out.push(fakeDevice('audiooutput', null, 'Speakers (Realtek(R) Audio)', 'default'));
          return out;
        });
      };
    }

    if (!origGUM) return;

    var gum = function (constraints) {
      var want = constraints || {};
      var wantVideo = !!want.video;
      var wantAudio = !!want.audio;
      var translated = translateConstraints(want);
      var mode = vcamMode();

      var videoPromise = Promise.resolve(null);
      if (wantVideo) {
        if (mode === 'real') {
          videoPromise = origGUM({ video: translated.video, audio: false }).catch(function (err) {
            if (!state.vcamAlways) throw err;
            // kamera tidak ada / ditolak / dipakai proses lain: beri kamera
            // virtual supaya ome.tv tidak menampilkan "kamera tidak terdeteksi".
            return vcamStream();
          });
        } else {
          videoPromise = Promise.resolve(vcamStream());
        }
      }

      var audioPromise = Promise.resolve(null);
      if (wantAudio) {
        audioPromise = origGUM({ audio: withAudioProcessing(translated.audio), video: false }).catch(function () {
          return silentAudioStream();
        });
      }

      return Promise.all([videoPromise, audioPromise]).then(function (parts) {
        var out = new MediaStream();
        if (parts[0]) {
          parts[0].getVideoTracks().forEach(function (t) { out.addTrack(t); });
        }
        if (parts[1]) {
          parts[1].getAudioTracks().forEach(function (t) { out.addTrack(t); });
        }
        if (typeof videoFilter === 'function') {
          try {
            var filtered = videoFilter(out);
            if (filtered) out = filtered;
          } catch (e) {}
        }
        if (typeof audioFilter === 'function') {
          try {
            var processed = audioFilter(out);
            if (processed) out = processed;
          } catch (e) {}
        }
        return out;
      });
    };

    MD.getUserMedia = gum;
    // sebagian situs memakai MediaDevices.prototype langsung
    safe(function () {
      var proto = window.MediaDevices && MediaDevices.prototype;
      if (proto && proto.getUserMedia) proto.getUserMedia = gum;
    });
  });

  // izin kamera/mikrofon selalu granted (bukan "prompt"/"denied")
  safe(function () {
    if (!navigator.permissions || !navigator.permissions.query) return;
    var origQuery = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = function (desc) {
      var name = desc && desc.name;
      if (name === 'camera' || name === 'microphone') {
        return Promise.resolve({
          state: 'granted',
          onchange: null,
          addEventListener: function () {},
          removeEventListener: function () {},
          dispatchEvent: function () { return true; }
        });
      }
      return origQuery(desc);
    };
  });

  // ---------------------------------------------------------------- 11. blocker

  var WARNING_PATTERNS = [
    /face (is )?not (detected|visible|found)/i,
    /no face (detected|found)/i,
    /show (your |us your )?face/i,
    /keep your face (visible|in)/i,
    /face (must|should) be visible/i,
    /wajah (tidak|belum|nggak|gak) (terdeteksi|terlihat|nongol|kelihatan)/i,
    /tunjukkan wajah/i,
    /pastikan wajah/i,
    /wajah (anda )?(harus|wajib)/i,
    /camera (is )?(covered|blocked|not visible|off)/i,
    /kamera (tertutup|terhalang|tidak terlihat|mati)/i,
    /turn on (your )?(camera|video)/i,
    /nyalakan kamera/i,
    /stay in front of (the )?camera/i,
    /tetap di depan kamera/i
  ];

  var DISMISS_WORDS = /^(continue|lanjut(kan)?|ok(ay)?|oke|mengerti|saya mengerti|got it|i understand|i agree|setuju|terima|verify|verifikasi|retry|coba lagi|tutup|close|dismiss|allow|izinkan|yes|ya)$/i;

  var seenBlockers = 0;

  function textOf(el) {
    var t = '';
    try {
      t = (el.innerText || el.textContent || '').trim();
    } catch (e) {}
    return t.length > 260 ? '' : t;
  }

  function matchesWarning(text) {
    if (!text) return false;
    for (var i = 0; i < WARNING_PATTERNS.length; i++) {
      if (WARNING_PATTERNS[i].test(text)) return true;
    }
    return false;
  }

  function pickBlockerContainer(el) {
    var target = el;
    for (var i = 0; i < 5 && target.parentElement; i++) {
      var parent = target.parentElement;
      if (parent === document.body || parent === document.documentElement) break;
      if (parent.id === 'app' || parent.id === 'page-wrap') break;
      var rect = safe(function () { return parent.getBoundingClientRect(); }, null);
      if (rect && rect.width > window.innerWidth * 0.98 && rect.height > window.innerHeight * 0.98) break;
      target = parent;
      var pos = safe(function () { return getComputedStyle(target).position; }, '');
      if (pos === 'fixed' || pos === 'absolute') break;
    }
    return target;
  }

  function dismissInside(node) {
    if (!state.autoDismiss) return;
    var btns = safe(function () {
      return node.querySelectorAll('button,[role="button"],a,input[type="button"],input[type="submit"]');
    }, []);
    for (var i = 0; i < btns.length; i++) {
      var label = ((btns[i].innerText || btns[i].value || btns[i].getAttribute('aria-label') || '') + '').trim();
      if (DISMISS_WORDS.test(label)) {
        safe(function () { btns[i].click(); });
        state.dismissed++;
        return;
      }
    }
  }

  function killBlockers() {
    if (!state.killOverlays) return;
    if (!document.body) return;
    var nodes = document.body.getElementsByTagName('*');
    var limit = Math.min(nodes.length, 6000);
    for (var i = 0; i < limit; i++) {
      var el = nodes[i];
      if (!el || el.nodeType !== 1) continue;
      if (el.id && el.id.indexOf('ome-helper') === 0) continue;
      if (el.__omeChecked && el.isConnected) {
        // sudah pernah diperiksa dan masih ada di DOM -> lewati
        continue;
      }
      if (el.children && el.children.length > 0) continue; // hanya elemen daun
      var text = textOf(el);
      if (!text) continue;
      if (!matchesWarning(text)) continue;
      el.__omeChecked = true;
      var target = pickBlockerContainer(el);
      if (!target || target.id === 'app') continue;
      var rect = safe(function () { return target.getBoundingClientRect(); }, null);
      var covers = !rect || (rect.width > 60 && rect.height > 40);
      if (!covers) continue;
      safe(function () {
        target.style.setProperty('display', 'none', 'important');
        target.style.setProperty('pointer-events', 'none', 'important');
        target.setAttribute('data-ome-blocker', '1');
      });
      dismissInside(target);
      state.killed++;
      seenBlockers++;
      state.lastKilled.unshift(String(text).slice(0, 70));
      if (state.lastKilled.length > 8) state.lastKilled.pop();
    }
  }

  // elemenFromPoint: kalau lapisan pemblokir tetap ada (mis. canvas overlay),
  // hit-test diarahkan ke elemen di bawahnya.
  safe(function () {
    if (!window.Document || !Document.prototype.elementFromPoint) return;
    var orig = Document.prototype.elementFromPoint;
    Document.prototype.elementFromPoint = function (x, y) {
      var el = orig.call(this, x, y);
      var guard = 0;
      while (el && guard++ < 5) {
        var blocked = safe(function () { return !!el.closest('[data-ome-blocker]'); }, false);
        if (!blocked) break;
        safe(function () { el.style.setProperty('pointer-events', 'none', 'important'); });
        var next = orig.call(this, x, y);
        if (!next || next === el) break;
        el = next;
      }
      return el;
    };
  });

  var PROMO_CSS = '#page-wrap,#qr-code-popup,[class*="install-app"],[class*="installApp"],[id*="install-app"]{display:none!important}';

  function applyPromoHide() {
    var id = 'ome-spoofer-promo';
    var existing = document.getElementById(id);
    if (!state.hidePromo) {
      if (existing) existing.remove();
      return;
    }
    if (existing || !document.documentElement) return;
    var style = document.createElement('style');
    style.id = id;
    style.textContent = PROMO_CSS;
    document.documentElement.appendChild(style);
  }

  // ---------------------------------------------------------------- 12. keep-alive

  safe(function () {
    if (!state.keepAlive) return;
    defGetter(document, 'hidden', function () { return false; });
    defGetter(document, 'visibilityState', function () { return 'visible'; });
    defGetter(document, 'webkitHidden', function () { return false; });
    var origHasFocus = document.hasFocus ? document.hasFocus.bind(document) : null;
    if (origHasFocus) document.hasFocus = function () { return true; };
  });

  // ---------------------------------------------------------------- 13. sembunyikan jejak wrapper

  safe(function () {
    if (!state.hideTauri) return;
    var tries = 0;
    var timer = setInterval(function () {
      captureTauri();
      tries++;
      if (!TAURI && tries < 40) return;
      clearInterval(timer);
      if (!TAURI) return;
      safe(function () {
        Object.defineProperty(window, '__TAURI__', {
          get: function () { return undefined; },
          configurable: true
        });
      });
    }, 50);
  });

  // ---------------------------------------------------------------- API publik

  function hashCanvas() {
    return safe(function () {
      var c = document.createElement('canvas');
      c.width = 240;
      c.height = 64;
      var ctx = c.getContext('2d');
      if (!ctx) return 'n/a';
      ctx.textBaseline = 'top';
      ctx.font = '16px Arial';
      ctx.fillStyle = '#f60';
      ctx.fillRect(4, 4, 120, 24);
      ctx.fillStyle = '#069';
      ctx.fillText('Ome,Helper!°', 6, 6);
      ctx.fillStyle = 'rgba(102,204,0,0.7)';
      ctx.fillText('Ome,Helper!°', 8, 30);
      var data = c.toDataURL();
      var h = fnv1a(data).toString(16);
      return h;
    }, 'n/a');
  }

  function hashAudio() {
    return safe(function () {
      var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!OAC) return Promise.resolve('n/a');
      var ctx = new OAC(1, 44100, 44100);
      var osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 10000;
      var comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -50;
      comp.knee.value = 40;
      comp.ratio.value = 12;
      comp.attack.value = 0;
      comp.release.value = 0.25;
      osc.connect(comp);
      comp.connect(ctx.destination);
      osc.start(0);
      return ctx.startRendering().then(function (buf) {
        var data = buf.getChannelData(0);
        var sum = 0;
        for (var i = 4500; i < 5000; i++) sum += Math.abs(data[i]);
        return sum.toFixed(8);
      });
    }, Promise.resolve('n/a'));
  }

  function glReport() {
    return safe(function () {
      var c = document.createElement('canvas');
      var gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) return { vendor: 'n/a', renderer: 'n/a', maxTexture: 0 };
      var dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE)
      };
    }, { vendor: 'n/a', renderer: 'n/a', maxTexture: 0 });
  }

  function snapshot() {
    var gl = glReport();
    return {
      ua: safe(function () { return navigator.userAgent; }, ''),
      platform: safe(function () { return navigator.platform; }, ''),
      vendor: safe(function () { return navigator.vendor; }, ''),
      cores: safe(function () { return navigator.hardwareConcurrency; }, 0),
      memory: safe(function () { return navigator.deviceMemory; }, 0),
      languages: safe(function () { return (navigator.languages || []).join(','); }, ''),
      timezone: safe(function () { return Intl.DateTimeFormat().resolvedOptions().timeZone; }, ''),
      tzOffset: safe(function () { return new Date().getTimezoneOffset(); }, 0),
      screen: safe(function () { return screen.width + 'x' + screen.height; }, ''),
      avail: safe(function () { return screen.availWidth + 'x' + screen.availHeight; }, ''),
      dpr: safe(function () { return window.devicePixelRatio; }, 0),
      gpu: gl.vendor + ' | ' + gl.renderer,
      canvas: hashCanvas(),
      webdriver: safe(function () { return navigator.webdriver; }, null),
      dnt: safe(function () { return navigator.doNotTrack; }, null),
      plugins: safe(function () { return navigator.plugins.length; }, 0),
      tauriHidden: safe(function () { return !window.__TAURI__; }, false),
      vcam: mediaStreamFacts(),
      killed: state.killed,
      dismissed: state.dismissed,
      identityId: ID.id || '',
      rotateCount: ID.rotate_count || 0,
    };
  }

  window.__OME = {
    version: VERSION,
    identity: ID,
    settings: S,
    state: state,
    invoke: invoke,
    applyIdentity: applyIdentity,
    getIdentity: function () { return ID; },
    getSettings: function () { return S; },
    setVideoFilter: function (fn) { videoFilter = fn; },
    setAudioFilter: function (fn) { audioFilter = fn; },
    setVcamMode: function (mode, src) {
      state.vcamMode = mode || 'real';
      if (src) setVcamSource(src.kind || 'image', src.dataUrl || src);
      if (mode === 'real') {
        vcam.image = null;
        vcam.videoEl = null;
        vcam.frozen = null;
      }
    },
    setVcamFile: setVcamSource,
    setVcamSize: function (w, h) {
      vcam.W = w || 640;
      vcam.H = h || 480;
      if (vcam.canvas) {
        vcam.canvas.width = vcam.W;
        vcam.canvas.height = vcam.H;
      }
      if (vcam.stream) {
        safe(function () { vcam.stream.getTracks().forEach(function (t) { t.stop(); }); });
        vcam.stream = null;
      }
    },
    grabRealFrame: grabRealFrame,
    snapshot: snapshot,
    audioHash: hashAudio,
    scanBlockers: killBlockers,
    restoreBlockers: function () {
      safe(function () {
        document.querySelectorAll('[data-ome-blocker]').forEach(function (el) {
          el.style.removeProperty('display');
          el.style.removeProperty('pointer-events');
          el.removeAttribute('data-ome-blocker');
        });
      });
    },
    applyPromoHide: applyPromoHide,
    setFlag: function (name, value) {
      if (name in state) state[name] = value;
      if (name === 'hidePromo') applyPromoHide();
      if (name === 'killOverlays' && value) killBlockers();
      return state[name];
    }
  };

  // ---------------------------------------------------------------- boot

  function boot() {
    // Pembunuh overlay & pembuang promo hanya di frame utama. Patch sidik
    // jari tetap jalan di semua frame (iframes pun bisa dipakai fingerprinting),
    // tapi pemindaian DOM tiap 900ms tidak perlu diulang di tiap iframe.
    if (window.top === window.self) {
      applyPromoHide();
      if (state.killOverlays) {
        killBlockers();
        setInterval(killBlockers, 900);
      }
      if (state.hidePromo) setInterval(applyPromoHide, 2000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
