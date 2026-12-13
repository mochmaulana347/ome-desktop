// tools/ome-live-check.mjs — uji nyata terhadap situs ome.tv.
//
// Menjalankan Edge headless, menyuntikkan spoofer.js SEBELUM script halaman
// (sama seperti initialization_script di Tauri), lalu:
//
//   1. membaca nilai sidik jari dari DALAM halaman (persis yang dilihat ome.tv)
//   2. memeriksa apakah situs menyajikan aplikasi video chat (#app), bukan
//      landing promosi install aplikasi
//   3. mendeteksi apakah overlay "wajah tidak terdeteksi" muncul, lalu
//      memeriksa apakah overlay itu benar-benar hilang oleh pembunuh blocker
//   4. menyimpan screenshot halaman sebagai bukti
//
//   node tools/ome-live-check.mjs [--shot out.png] [--keep]
//
// Env: CHROME_PATH untuk menunjuk browser lain; HEADLESS=0 untuk jendela sungguhan.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const shotArg = args.indexOf('--shot');
const shotPath = shotArg >= 0 ? resolve(args[shotArg + 1]) : resolve('tools/ome-live.png');

const here = new URL('.', import.meta.url).pathname.replace(/^\//, '').replace(/\/$/, '');
const repoRoot = resolve(here, '..');
const spooferPath = resolve(repoRoot, 'src-tauri/src/spoofer.js');
if (!existsSync(spooferPath)) {
  console.error('spoofer.js tidak ditemukan di', spooferPath);
  process.exit(2);
}

const candidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'
].filter(Boolean);
const bin = candidates.find((p) => existsSync(p));
if (!bin) { console.error('Edge/Chrome tidak ditemukan. Set CHROME_PATH.'); process.exit(2); }

const headless = process.env.HEADLESS !== '0';
const port = 9600 + Math.floor(Math.random() * 300);
const profile = mkdtempSync(join(tmpdir(), 'ome-live-'));

const child = spawn(bin, [
  headless ? '--headless=new' : '--start-maximized',
  '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection',
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
  '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--no-first-run', '--no-default-browser-check', '--mute-audio',
  '--remote-debugging-port=' + port,
  '--user-data-dir=' + profile,
  'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
const cleanup = () => {
  try { ws && ws.close(); } catch {}
  try { child.kill(); } catch {}
  setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch {} }, 300);
};

async function findPage() {
  for (let i = 0; i < 140; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* belum siap */ }
    await sleep(150);
  }
  throw new Error('browser tidak merespons di port ' + port);
}

try {
  const page = await findPage();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('WebSocket CDP gagal'));
    setTimeout(() => rej(new Error('CDP timeout')), 8000);
  });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res) => pending.set(id, res));
  };
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, timeout: 30000
    });
    if (r && r.result && r.result.exceptionDetails) {
      return { __error: r.result.exceptionDetails.text || 'exception' };
    }
    return r && r.result && r.result.result ? r.result.result.value : null;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');

  // Identitas + settings untuk test (sama bentuknya dengan identitas.rs)
  const identity = {
    id: 'LIVEtest0001', created_at: 1765000000, rotate_count: 0,
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    platform: 'Win32', vendor: 'Google Inc.', hardware_concurrency: 12, device_memory: 8,
    max_touch_points: 0, language: 'id-ID', languages: ['id-ID', 'id', 'en-US', 'en'],
    timezone: 'Asia/Jakarta', tz_offset_min: -420, screen_w: 1600, screen_h: 900,
    avail_w: 1600, avail_h: 860, color_depth: 24, pixel_ratio: 1.25,
    gpu_vendor: 'Google Inc. (NVIDIA)',
    gpu_renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    canvas_seed: 24681357.5, audio_seed: 97531864.25, rect_jitter: 0.02,
    webrtc_mode: 'mdns', fake_local_ip: '192.168.44.77',
    cam_label: 'HD Webcam C920', mic_label: 'Microphone (Realtek(R) Audio)',
    cam_id: 'live-cam-' + 'a'.repeat(32), mic_id: 'live-mic-' + 'b'.repeat(32),
    do_not_track: null, brand_version: '133.0.0.0', platform_version: '15.0.0', proxy: ''
  };
  const settings = {
    webrtc_leak_block: true, canvas_noise: true, audio_noise: true, tz_spoof: true,
    rect_jitter_on: true, hide_tauri: true, kill_overlays: true, auto_dismiss: true,
    hide_promo: true, keep_alive: true, vcam_mode: 'real', vcam_always: true,
    start_safe: false, devtools: false, proxy_pool: [], auto_greet: '',
    autoskip_countries: '', autoskip_block: ''
  };

  // suntikkan SETELAH page dibuat: inject ke dokumen baru, lalu navigasi
  const boot = `window.__OME_IDENTITY__ = ${JSON.stringify(identity)};
window.__OME_SETTINGS__ = ${JSON.stringify(settings)};`;
  const spooferSrc = readFileSync(spooferPath, 'utf8');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: boot + '\n' + spooferSrc });

  console.log('→ memuat https://ome.tv/#app …');
  await send('Page.navigate', { url: 'https://ome.tv/#app' });
  await sleep(14000);

  // status HTTP
  const status = await evaluate('window.__omeLiveStatus = (location.href)');
  console.log('  URL sekarang :', status);

  // 1) apa yang dilihat situs
  const probe = await evaluate(`(function(){
    function g(o,p){ try { return o && o[p]; } catch(e){ return null; } }
    var gl=null, vend=null, rend=null;
    try {
      var c=document.createElement('canvas');
      gl=c.getContext('webgl');
      if (gl){ var d=gl.getExtension('WEBGL_debug_renderer_info');
        vend = d? gl.getParameter(d.UNMASKED_VENDOR_WEBGL): gl.getParameter(gl.VENDOR);
        rend = d? gl.getParameter(d.UNMASKED_RENDERER_WEBGL): gl.getParameter(gl.RENDERER); }
    } catch(e){}
    var app=document.getElementById('app');
    var wrap=document.getElementById('page-wrap');
    var vids=document.querySelectorAll('video');
    function visible(el){ if(!el) return false; var r=el.getBoundingClientRect();
      var cs=getComputedStyle(el); return cs.display!=='none'&&cs.visibility!=='hidden'&&r.width>10&&r.height>10; }
    var warnTexts=[];
    document.querySelectorAll('body *').forEach(function(el){
      if (el.children && el.children.length) return;
      var t=(el.innerText||el.textContent||'').trim();
      if (!t || t.length>160) return;
      if (/face (is )?not (detected|visible)|no face|show your face|keep your face|wajah (tidak|belum)|tunjukkan wajah|turn on (your )?camera|nyalakan kamera|stay in front of/i.test(t)) {
        warnTexts.push(t.slice(0,80));
      }
    });
    var tag=document.createElement('div');
    tag.textContent='OME-HELPER-PROBE-MARKER';
    var d=document.createElement('canvas'); d.width=200; d.height=40;
    var cx=d.getContext('2d'); cx.textBaseline='top'; cx.font='14px Arial';
    cx.fillStyle='#f60'; cx.fillRect(2,2,100,20);
    cx.fillStyle='#069'; cx.fillText('Ome,Helper!',4,4);
    var url=location.href, ua=navigator.userAgent;
    return {
      ua: ua, platform: navigator.platform, cores: navigator.hardwareConcurrency,
      memory: navigator.deviceMemory, languages: (navigator.languages||[]).join(','),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      tzOffset: new Date().getTimezoneOffset(),
      screen: screen.width+'x'+screen.height, dpr: window.devicePixelRatio,
      gpu: vend+' | '+rend,
      webdriver: navigator.webdriver,
      tauriHidden: !window.__TAURI__,
      spooferActive: !!window.__OME,
      canvasHash: (function(){ var h=5381, s=d.toDataURL();
        for (var i=0;i<s.length;i++){ h=((h*33)^s.charCodeAt(i))>>>0; } return h.toString(16); })(),
      hasApp: !!app, appVisible: visible(app),
      landingVisible: visible(wrap),
      videoCount: vids.length,
      warningTexts: warnTexts.slice(0,6),
      blockerKilled: window.__OME ? window.__OME.state.killed : -1,
      dismissed: window.__OME ? window.__OME.state.dismissed : -1,
      title: document.title
    };
  })()`);
  console.log('\n=== NILAI YANG DILIHAT OME.TV ===');
  if (probe && !probe.__error) {
    for (const [k, v] of Object.entries(probe)) {
      console.log('  ' + k.padEnd(16), Array.isArray(v) ? JSON.stringify(v) : v);
    }
  } else {
    console.log('  probe gagal:', JSON.stringify(probe));
  }

  // 2) uji overlay sungguhan: bikin overlay seperti yang dipakai ome.tv
  const overlayTest = await evaluate(`(function(){
    var b=document.createElement('div');
    b.id='ome-live-fake-blocker';
    b.style.cssText='position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.9);color:#fff;'+
      'display:flex;align-items:center;justify-content:center;font:700 22px system-ui';
    b.innerHTML='<div><p>Face not detected. Please show your face to continue.</p>'+
      '<button id="ome-live-btn">Continue</button></div>';
    document.body.appendChild(b);
    return 'overlay dibuat';
  })()`);
  await sleep(2500);
  const overlayState = await evaluate(`(function(){
    var b=document.getElementById('ome-live-fake-blocker');
    if (!b) return { removed:true };
    return { removed:false, display:getComputedStyle(b).display,
             marked: b.getAttribute('data-ome-blocker') !== null,
             killer: window.__OME? window.__OME.state.killed : -1 };
  })()`);
  console.log('\n=== UJI OVERLAY PERINGATAN ===');
  console.log('  dibuat        :', overlayTest);
  console.log('  hasil         :', JSON.stringify(overlayState));

  // 3) kamera virtual benar-benar jalan di halaman nyata?
  const cam = await evaluate(`(function(){
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return {err:'no mediaDevices'};
    return navigator.mediaDevices.getUserMedia({video:true,audio:false}).then(function(s){
      var t=s.getVideoTracks()[0];
      var res={ label:t?t.label:null, deviceId:t&&t.getSettings?t.getSettings().deviceId:null,
                active:t?t.readyState:null };
      s.getTracks().forEach(function(x){x.stop();});
      return res;
    }).catch(function(e){ return {err:e.name+': '+e.message}; });
  })()`);
  console.log('\n=== KAMERA ===');
  console.log(' ', JSON.stringify(cam));

  // 4) screenshot
  try {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    if (shot && shot.result && shot.result.data) {
      writeFileSync(shotPath, Buffer.from(shot.result.data, 'base64'));
      console.log('\nscreenshot    :', shotPath);
    }
  } catch (e) {
    console.log('\nscreenshot gagal:', e.message);
  }

  const ok = probe && probe.spooferActive && probe.hasApp && !probe.landingVisible;
  console.log('\n== HASIL: ' + (ok ? 'SPOOFER AKTIF & OME.TV MENYAJIKAN APP VIDEO CHAT' : 'PERLU DICEK') + ' ==');
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  console.error('gagal:', err.message);
  process.exitCode = 5;
} finally {
  cleanup();
}
