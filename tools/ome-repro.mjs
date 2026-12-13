// tools/ome-repro.mjs — reproduksi keadaan app: memuat ome.tv dengan identitas
// yang SAMA seperti yang dipakai Ome Helper, lalu menangkap:
//   - pesan console & exception halaman
//   - request yang gagal
//   - teks halaman (untuk melihat "Ada yang tidak kena" dsb)
//
//   node tools/ome-repro.mjs                     # pakai identity.json app
//   node tools/ome-repro.mjs --locale id-ID      # paksa locale
//   node tools/ome-repro.mjs --shot out.png
//
// Env: CHROME_PATH. Butuh Edge/Chrome.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const shot = flag('--shot');
const forceLocale = flag('--locale');
const noSpoofer = argv.includes('--no-spoofer');

const dataDir = join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'id.omehelper.app');
const identPath = join(dataDir, 'identity.json');
const setPath = join(dataDir, 'settings.json');

let identity;
if (existsSync(identPath)) {
  identity = JSON.parse(readFileSync(identPath, 'utf8'));
} else {
  identity = { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    platform: 'Win32', hardware_concurrency: 8, device_memory: 8, language: 'id-ID', languages: ['id-ID', 'id'],
    timezone: 'Asia/Jakarta', tz_offset_min: -420, screen_w: 1920, screen_h: 1080, canvas_seed: 123, audio_seed: 456, rect_jitter: 0.02 };
}
if (forceLocale) {
  identity.language = forceLocale;
  identity.languages = [forceLocale, forceLocale.split('-')[0]];
  if (forceLocale.startsWith('id')) { identity.timezone = 'Asia/Jakarta'; identity.tz_offset_min = -420; }
  if (forceLocale.startsWith('ms')) { identity.timezone = 'Asia/Kuala_Lumpur'; identity.tz_offset_min = -480; }
}
let settings = {};
if (existsSync(setPath)) settings = JSON.parse(readFileSync(setPath, 'utf8'));

const here = new URL('.', import.meta.url).pathname.replace(/^\//, '').replace(/\/$/, '');
const spooferPath = resolve(here, '..', 'src-tauri/src/spoofer.js');

const candidates = [process.env.CHROME_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].filter(Boolean);
const bin = candidates.find((p) => existsSync(p));
if (!bin) { console.error('Edge/Chrome tidak ditemukan'); process.exit(2); }

const port = 9800 + Math.floor(Math.random() * 150);
const profile = mkdtempSync(join(tmpdir(), 'ome-repro-'));
const child = spawn(bin, [
  '--headless=new',
  '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
  '--autoplay-policy=no-user-gesture-required',
  '--no-first-run', '--no-default-browser-check', '--mute-audio',
  '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
const cleanup = () => {
  try { ws && ws.close(); } catch {}
  try { child.kill(); } catch {}
  setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch {} }, 300);
};

try {
  let page;
  for (let i = 0; i < 140; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) break;
    } catch {}
    await sleep(150);
  }
  if (!page) throw new Error('browser tidak siap');

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws gagal')); setTimeout(() => rej(new Error('ws timeout')), 8000); });

  let seq = 0;
  const pending = new Map();
  const consoleMsgs = [];
  const exceptions = [];
  const failedReqs = [];
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      const t = m.params.type;
      const txt = (m.params.args || []).map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
      if (['error', 'warning', 'log'].includes(t)) consoleMsgs.push(`[${t}] ${txt}`.slice(0, 300));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      exceptions.push((d.exception && (d.exception.description || d.exception.value) || d.text || 'exception').toString().slice(0, 400));
    }
    if (m.method === 'Network.loadingFailed') {
      failedReqs.push(`${m.params.type} ${m.params.errorText}`.slice(0, 200));
    }
  };
  const send = (method, params) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res) => pending.set(id, res));
  };
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 25000 });
    if (r && r.result && r.result.exceptionDetails) return { __err: r.result.exceptionDetails.text };
    return r && r.result && r.result.result ? r.result.result.value : null;
  };

  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');

  console.log('identitas :', identity.id || '(dari identity.json)', '| bahasa', identity.language, '| tz', identity.timezone, '| UA', (identity.ua || '').slice(-40));
  console.log('settings  :', 'kill_overlays=' + settings.kill_overlays, 'canvas=' + settings.canvas_noise, 'webrtc=' + settings.webrtc_leak_block, 'vcam=' + settings.vcam_mode);

  const boot = `window.__OME_IDENTITY__ = ${JSON.stringify(identity)};\nwindow.__OME_SETTINGS__ = ${JSON.stringify(settings)};`;
  for (const src of [boot, noSpoofer ? '' : readFileSync(spooferPath, 'utf8')]) {
    if (src) await send('Page.addScriptToEvaluateOnNewDocument', { source: src });
  }

  await send('Page.navigate', { url: 'https://ome.tv/#app' });
  await sleep(20000);

  const info = await evaluate(`(function(){
    var t = (document.body ? document.body.innerText : '').replace(/\\s+/g,' ').trim();
    return {
      title: document.title,
      lang: document.documentElement.lang,
      bodyText: t.slice(0, 600),
      appVisible: !!(document.getElementById('app') && document.getElementById('app').getBoundingClientRect().width > 100),
      landingVisible: !!(function(){ var w=document.getElementById('page-wrap'); if(!w) return false;
        var cs=getComputedStyle(w), r=w.getBoundingClientRect(); return cs.display!=='none'&&r.width>50; })(),
      videos: document.querySelectorAll('video').length,
      hasOME: !!window.__OME,
      killed: window.__OME ? window.__OME.state.killed : -1
    };
  })()`);

  console.log('\n=== HALAMAN ===');
  console.log(JSON.stringify(info, null, 2));
  console.log('\n=== EXCEPTION (' + exceptions.length + ') ===');
  exceptions.slice(0, 12).forEach((e) => console.log('  ' + e));
  console.log('\n=== CONSOLE error/warn/log (' + consoleMsgs.length + ', tampil 25) ===');
  consoleMsgs.slice(0, 25).forEach((c) => console.log('  ' + c));
  console.log('\n=== REQUEST GAGAL (' + failedReqs.length + ', tampil 15) ===');
  [...new Set(failedReqs)].slice(0, 15).forEach((f) => console.log('  ' + f));

  if (shot) {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    if (s && s.result && s.result.data) { writeFileSync(resolve(shot), Buffer.from(s.result.data, 'base64')); console.log('\nscreenshot:', resolve(shot)); }
  }
} catch (e) {
  console.error('gagal:', e.message);
  process.exitCode = 5;
} finally {
  cleanup();
}
