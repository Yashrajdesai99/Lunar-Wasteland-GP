#!/usr/bin/env node
/**
 * Compares matching PNG screenshots between two directories via headless Chrome canvas pixel diff.
 * Reports mean absolute error (0..255), max channel diff, and % of pixels differing > threshold.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [, , beforeDir, afterDir, threshArg] = process.argv;
const threshold = threshArg ? Number(threshArg) : 8;

if (!beforeDir || !afterDir) {
  console.error('Usage: node scripts/diff-images.mjs <beforeDir> <afterDir> [threshold=8]');
  process.exit(1);
}

async function waitFor(url) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timeout ${url}`);
}

async function main() {
  const files = fs.readdirSync(beforeDir).filter((f) => f.endsWith('.png') && fs.existsSync(path.join(afterDir, f))).sort();
  if (!files.length) {
    console.error('No matching PNGs found.');
    process.exit(1);
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunar-diff-'));
  const port = 9333;
  const proc = spawn(CHROME_PATH, [
    '--headless=new', '--no-first-run', `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`, 'about:blank'
  ], { stdio: 'ignore' });
  let ws;
  try {
    await waitFor(`http://127.0.0.1:${port}/json/version`);
    const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
    let id = 1;
    const pending = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
      }
    });
    const evalJs = (expression) => new Promise((res, rej) => {
      const mid = id++;
      pending.set(mid, { res, rej });
      ws.send(JSON.stringify({ id: mid, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });

    for (const f of files) {
      const b64A = fs.readFileSync(path.join(beforeDir, f)).toString('base64');
      const b64B = fs.readFileSync(path.join(afterDir, f)).toString('base64');
      const r = await evalJs(`(async () => {
        const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
        const [a, b] = await Promise.all([load('data:image/png;base64,${b64A}'), load('data:image/png;base64,${b64B}')]);
        const w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
        const ca = document.createElement('canvas'); ca.width = w; ca.height = h;
        const cb = document.createElement('canvas'); cb.width = w; cb.height = h;
        const xa = ca.getContext('2d'); xa.drawImage(a, 0, 0);
        const xb = cb.getContext('2d'); xb.drawImage(b, 0, 0);
        const da = xa.getImageData(0, 0, w, h).data;
        const db = xb.getImageData(0, 0, w, h).data;
        let sum = 0, maxD = 0, over = 0;
        const px = w * h;
        for (let i = 0; i < da.length; i += 4) {
          const d = Math.max(Math.abs(da[i]-db[i]), Math.abs(da[i+1]-db[i+1]), Math.abs(da[i+2]-db[i+2]));
          sum += (Math.abs(da[i]-db[i]) + Math.abs(da[i+1]-db[i+1]) + Math.abs(da[i+2]-db[i+2])) / 3;
          if (d > maxD) maxD = d;
          if (d > ${threshold}) over++;
        }
        return { w, h, mae: +(sum / px).toFixed(3), maxDiff: maxD, pctOver: +((over / px) * 100).toFixed(3) };
      })()`);
      const v = r.result.value;
      console.log(`${f}: MAE=${v.mae} maxDiff=${v.maxDiff} pctOver(${threshold})=${v.pctOver}%`);
    }
  } finally {
    try { ws?.close(); } catch {}
    try { proc?.kill('SIGTERM'); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
