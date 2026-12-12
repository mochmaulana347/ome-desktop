// tools/fp-test.mjs — jalankan tools/fp-selftest.html di Edge/Chromium
// headless lewat DevTools Protocol, lalu cetak hasil uji sidik jari.
//
// Tanpa dependency: memakai fetch + WebSocket bawaan Node 22+.
//   node tools/fp-test.mjs [path-html]
//   CHROME_PATH="C:\...\chrome.exe" node tools/fp-test.mjs

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const target = resolve(process.argv[2] || 'tools/fp-selftest.html');
if (!existsSync(target)) {
  console.error('halaman uji tidak ditemukan:', target);
  process.exit(2);
}
const pageUrl = 'file:///' + target.replace(/\\/g, '/');

const candidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome'
].filter(Boolean);

const bin = candidates.find((p) => existsSync(p));
if (!bin) {
  console.error('Edge/Chrome tidak ditemukan. Set CHROME_PATH.');
  process.exit(2);
}

const port = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(tmpdir(), 'ome-fp-'));

const child = spawn(bin, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--mute-audio',
  '--remote-debugging-port=' + port,
  '--user-data-dir=' + profile,
  pageUrl
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findTarget() {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      /* browser belum siap */
    }
    await sleep(150);
  }
  throw new Error('target halaman tidak muncul di port ' + port);
}

let ws;
function cleanup() {
  try { ws && ws.close(); } catch {}
  try { child.kill(); } catch {}
  setTimeout(() => {
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  }, 300);
}

try {
  const page = await findTarget();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('gagal membuka WebSocket CDP'));
    setTimeout(() => rej(new Error('WebSocket CDP timeout')), 8000);
  });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  const send = (method, params) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res) => pending.set(id, res));
  };

  await send('Runtime.enable');
  await send('Log.enable');

  const readText = async () => {
    const r = await send('Runtime.evaluate', {
      expression: "document.getElementById('out') ? document.getElementById('out').textContent : ''",
      returnByValue: true
    });
    return (r && r.result && r.result.result && r.result.result.value) || '';
  };

  // Halaman uji menjalankan __report() sendiri saat load; cukup tunggu hasilnya
  // di DOM supaya laporan tidak dijalankan dua kali (state-nya global).
  let text = '';
  for (let i = 0; i < 120; i++) {
    text = await readText();
    if (/^RINGKASAN/m.test(text)) break;
    if (/^ERROR/m.test(text)) break;
    await sleep(400);
  }

  if (!/^RINGKASAN/m.test(text)) {
    // cadangan: panggil langsung kalau halaman tidak auto-jalan
    const res = await Promise.race([
      send('Runtime.evaluate', {
        expression: '(typeof window.__report === "function" ? window.__report() : Promise.resolve(' + JSON.stringify(text) + '))',
        awaitPromise: true,
        returnByValue: true
      }),
      sleep(45000).then(() => ({ timeout: true }))
    ]);
    const value = res && res.result && res.result.result && res.result.result.value;
    text = typeof value === 'string' ? value : text;
  }

  console.log(text || '(tidak ada laporan)');
  const fails = text.split('\n').filter((line) => /^FAIL/m.test(line));
  const passes = text.split('\n').filter((line) => /^PASS/m.test(line));
  console.log('\n== ' + passes.length + ' PASS / ' + fails.length + ' FAIL ==');
  process.exitCode = fails.length === 0 ? 0 : 1;
} catch (err) {
  console.error('harness gagal:', err.message);
  process.exitCode = 5;
} finally {
  cleanup();
}
