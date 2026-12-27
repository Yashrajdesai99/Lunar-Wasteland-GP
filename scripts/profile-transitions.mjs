#!/usr/bin/env node
/**
 * Profiles FIRST and SECOND use of every quality preset, car, map, countdown,
 * boost, collision, landing, and pause in a production build via headless Chrome CDP.
 *
 * Usage:
 *   node scripts/profile-transitions.mjs --label before --out /path/to/out [--port 4175]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PRESETS = ['smooth', 'low', 'medium', 'high', 'ultra', 'extreme'];
const CARS = [
  'war_rig',
  'rammer',
  'blocker',
  'nitro_addict',
  'clean_killer',
  'wildcard',
  'rx7_stock',
  'rx7_veilside',
];
const MAPS = ['crater_circuit', 'mare_canyon', 'tycho_ridge', 'mars_dustbowl', 'europa_ice', 'mdx'];

function parseArgs(argv) {
  const args = { label: 'before', out: '', port: 4175 };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--label') args.label = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--port') args.port = Number(argv[++i]);
  }
  if (!args.out) args.out = path.resolve(os.tmpdir(), `lunar-transitions-${args.label}`);
  return args;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        }
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = true) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true, userGesture: true });
    if (res.exceptionDetails) throw new Error(`Eval error: ${JSON.stringify(res.exceptionDetails)}`);
    return res.result?.value;
  }
  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function waitForHttp(url, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok || r.status === 404) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function measureAction(cdp, actionExpr, waitReadyExpr, settleFrames = 14) {
  await cdp.eval(`window.__LT__ = []; window.__LUNAR_BENCH__.resetTimings();`);
  const res = await cdp.eval(`
    new Promise((resolve, reject) => {
      const t0 = performance.now();
      let maxDt = 0;
      let maxWork = 0;
      let stop = false;
      let last = performance.now();
      let framesAfter = 0;
      let readyAt = -1;
      function rafTick() {
        const now = performance.now();
        const dt = now - last;
        last = now;
        const info = window.__LUNAR_BENCH__.getInfo();
        if (dt > maxDt) maxDt = dt;
        if ((info.workMs || 0) > maxWork) maxWork = info.workMs || 0;
        if (readyAt >= 0) {
          framesAfter++;
          if (framesAfter >= ${settleFrames}) {
            stop = true;
            const heapMB = performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0;
            resolve({
              totalMs: Number((readyAt - t0).toFixed(1)),
              settleTotalMs: Number((now - t0).toFixed(1)),
              maxTaskMs: Number(Math.max(0, ...window.__LT__).toFixed(1)),
              ltCountOver50: window.__LT__.filter((x) => x > 50).length,
              maxFrameMs: Number(maxDt.toFixed(1)),
              maxWorkMs: Number(maxWork.toFixed(1)),
              timings: info.timings,
              geometries: info.geometries,
              textures: info.textures,
              programs: info.programs,
              heapMB: Number(heapMB.toFixed(2)),
              error: info.vehicleError || null,
            });
            return;
          }
        }
        if (!stop) requestAnimationFrame(rafTick);
      }
      requestAnimationFrame(rafTick);
      Promise.resolve().then(() => { ${actionExpr} }).then(() => {
        const deadline = performance.now() + 25000;
        function pollReady() {
          if (performance.now() > deadline) { stop = true; reject(new Error('Action timed out')); return; }
          if (${waitReadyExpr}) {
            readyAt = performance.now();
            return;
          }
          setTimeout(pollReady, 16);
        }
        pollReady();
      }).catch((e) => { stop = true; reject(e); });
    })
  `);
  return res;
}

async function runProfile(cdp, pass) {
  const out = { quality: {}, cars: {}, maps: {}, gameplay: {} };

  // Start from clean known state: crater_circuit, war_rig, smooth
  if (pass === 1) {
    await cdp.eval(`window.__LUNAR_BENCH__.setQuality('smooth')`);
    await cdp.eval(`new Promise(r => { const k = () => { if (!window.__LUNAR_BENCH__.getInfo().transitionActive) requestAnimationFrame(() => requestAnimationFrame(r)); else setTimeout(k, 16); }; k(); })`);
  }

  // Quality presets (starting from smooth so Smooth -> Extreme also gets caught directly!)
  for (const q of PRESETS) {
    const r = await measureAction(
      cdp,
      `window.__LUNAR_BENCH__.setQuality(${JSON.stringify(q)});`,
      `window.__LUNAR_BENCH__.getInfo().qualityTier === ${JSON.stringify(q)} && !window.__LUNAR_BENCH__.getInfo().transitionActive`,
      18
    );
    out.quality[q] = r;
    console.log(`  [p${pass}] quality=${q} total=${r.totalMs}ms maxTask=${r.maxTaskMs}ms maxFrame=${r.maxFrameMs}ms maxWork=${r.maxWorkMs}ms progs=${r.programs} heap=${r.heapMB}MB`, JSON.stringify(r.timings));
  }

  // Jump Smooth -> Extreme directly
  await cdp.eval(`window.__LUNAR_BENCH__.setQuality('smooth')`);
  await cdp.eval(`new Promise(r => { const k = () => { if (!window.__LUNAR_BENCH__.getInfo().transitionActive) requestAnimationFrame(() => requestAnimationFrame(r)); else setTimeout(k, 16); }; k(); })`);
  out.quality['smooth_to_extreme'] = await measureAction(
    cdp,
    `window.__LUNAR_BENCH__.setQuality('extreme');`,
    `window.__LUNAR_BENCH__.getInfo().qualityTier === 'extreme' && !window.__LUNAR_BENCH__.getInfo().transitionActive`,
    18
  );
  console.log(`  [p${pass}] quality=smooth->extreme maxTask=${out.quality.smooth_to_extreme.maxTaskMs}ms maxFrame=${out.quality.smooth_to_extreme.maxFrameMs}ms maxWork=${out.quality.smooth_to_extreme.maxWorkMs}ms`);

  // Set high for cars/maps/gameplay (realistic discrete desktop default)
  await cdp.eval(`window.__LUNAR_BENCH__.setQuality('high')`);
  await cdp.eval(`new Promise(r => { const k = () => { if (!window.__LUNAR_BENCH__.getInfo().transitionActive) requestAnimationFrame(() => requestAnimationFrame(r)); else setTimeout(k, 16); }; k(); })`);

  // Cars
  for (const c of CARS) {
    const r = await measureAction(
      cdp,
      `window.__LUNAR_BENCH__.setVehicle(${JSON.stringify(c)});`,
      `window.__LUNAR_BENCH__.getInfo().vehicleId === ${JSON.stringify(c)} && !window.__LUNAR_BENCH__.getInfo().vehicleLoading && !window.__LUNAR_BENCH__.getInfo().transitionActive`,
      12
    );
    out.cars[c] = r;
    console.log(`  [p${pass}] car=${c} total=${r.totalMs}ms maxTask=${r.maxTaskMs}ms maxFrame=${r.maxFrameMs}ms maxWork=${r.maxWorkMs}ms geo=${r.geometries} tex=${r.textures} heap=${r.heapMB}MB`, JSON.stringify(r.timings));
  }

  // Switch back to war_rig for maps
  await cdp.eval(`window.__LUNAR_BENCH__.setVehicle('war_rig')`);
  await cdp.eval(`new Promise(r => { const k = () => { if (!window.__LUNAR_BENCH__.getInfo().transitionActive && !window.__LUNAR_BENCH__.getInfo().vehicleLoading) requestAnimationFrame(() => requestAnimationFrame(r)); else setTimeout(k, 16); }; k(); })`);

  // Maps
  for (const m of MAPS) {
    const r = await measureAction(
      cdp,
      `window.__LUNAR_BENCH__.setMap(${JSON.stringify(m)});`,
      `window.__LUNAR_BENCH__.getInfo().mapId === ${JSON.stringify(m)} && !window.__LUNAR_BENCH__.getInfo().transitionActive`,
      14
    );
    out.maps[m] = r;
    console.log(`  [p${pass}] map=${m} total=${r.totalMs}ms maxTask=${r.maxTaskMs}ms maxFrame=${r.maxFrameMs}ms maxWork=${r.maxWorkMs}ms geo=${r.geometries} tex=${r.textures} heap=${r.heapMB}MB`, JSON.stringify(r.timings));
  }

  // Switch back to crater_circuit for countdown & race effects
  await cdp.eval(`window.__LUNAR_BENCH__.setMap('crater_circuit')`);
  await cdp.eval(`new Promise(r => { const k = () => { if (!window.__LUNAR_BENCH__.getInfo().transitionActive && window.__LUNAR_BENCH__.getInfo().mapId === 'crater_circuit') requestAnimationFrame(() => requestAnimationFrame(r)); else setTimeout(k, 16); }; k(); })`);

  // Countdown (real 3-2-1 + GO!)
  out.gameplay.countdown = await measureAction(
    cdp,
    `window.__LUNAR_BENCH__.startRace(false);`,
    `window.__LUNAR_BENCH__.getInfo().phase === 'playing'`,
    12
  );
  console.log(`  [p${pass}] countdown total=${out.gameplay.countdown.totalMs}ms maxTask=${out.gameplay.countdown.maxTaskMs}ms maxFrame=${out.gameplay.countdown.maxFrameMs}ms maxWork=${out.gameplay.countdown.maxWorkMs}ms`, JSON.stringify(out.gameplay.countdown.timings));

  // Boost
  out.gameplay.boost = await measureAction(
    cdp,
    `window.__LUNAR_BENCH__.setBoost(true);`,
    `true`,
    30
  );
  await cdp.eval(`window.__LUNAR_BENCH__.setBoost(false);`);
  console.log(`  [p${pass}] boost maxTask=${out.gameplay.boost.maxTaskMs}ms maxFrame=${out.gameplay.boost.maxFrameMs}ms maxWork=${out.gameplay.boost.maxWorkMs}ms`);

  // Collision
  out.gameplay.collision = await measureAction(
    cdp,
    `window.__LUNAR_BENCH__.triggerCollision();`,
    `true`,
    24
  );
  console.log(`  [p${pass}] collision maxTask=${out.gameplay.collision.maxTaskMs}ms maxFrame=${out.gameplay.collision.maxFrameMs}ms maxWork=${out.gameplay.collision.maxWorkMs}ms`);

  // Landing
  out.gameplay.landing = await measureAction(
    cdp,
    `window.__LUNAR_BENCH__.triggerLanding();`,
    `true`,
    24
  );
  console.log(`  [p${pass}] landing maxTask=${out.gameplay.landing.maxTaskMs}ms maxFrame=${out.gameplay.landing.maxFrameMs}ms maxWork=${out.gameplay.landing.maxWorkMs}ms`);

  // Pause & Resume
  out.gameplay.pause = await measureAction(
    cdp,
    `window.__LUNAR_BENCH__.togglePause();`,
    `window.__LUNAR_BENCH__.getInfo().phase === 'paused'`,
    10
  );
  console.log(`  [p${pass}] pause maxTask=${out.gameplay.pause.maxTaskMs}ms maxFrame=${out.gameplay.pause.maxFrameMs}ms maxWork=${out.gameplay.pause.maxWorkMs}ms`);
  out.gameplay.resume = await measureAction(
    cdp,
    `window.__LUNAR_BENCH__.togglePause();`,
    `window.__LUNAR_BENCH__.getInfo().phase === 'playing'`,
    10
  );
  console.log(`  [p${pass}] resume maxTask=${out.gameplay.resume.maxTaskMs}ms maxFrame=${out.gameplay.resume.maxFrameMs}ms maxWork=${out.gameplay.resume.maxWorkMs}ms`);

  return out;
}

async function main() {
  const args = parseArgs(process.argv);
  fs.mkdirSync(args.out, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunar-prof-'));
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const viteBin = path.join(repoRoot, 'node_modules', '.bin', 'vite');
  const previewProc = spawn(viteBin, ['preview', '--port', String(args.port), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], {
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  previewProc.stderr?.on('data', (d) => process.stderr.write(`[vite] ${d}`));
  const cdpPort = args.port + 5000;
  let chromeProc;
  let cdp;

  try {
    await waitForHttp(`http://127.0.0.1:${args.port}/`);
    chromeProc = spawn(
      CHROME_PATH,
      [
        '--headless=new',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-gpu-sandbox',
        '--ignore-gpu-blocklist',
        '--use-gl=angle',
        '--use-angle=metal',
        '--enable-webgl',
        '--enable-precise-memory-info',
        '--disable-dev-shm-usage',
        '--window-size=1280,720',
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${userDataDir}`,
        'about:blank',
      ],
      { stdio: 'ignore' }
    );
    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`);
    const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: 'PUT' })).json();
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        let __s = 0x51a7c3d1;
        Math.random = function() {
          __s |= 0; __s = (__s + 0x6d2b79f5) | 0;
          let t = Math.imul(__s ^ (__s >>> 15), 1 | __s);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        window.__LT__ = [];
        try {
          const po = new PerformanceObserver((list) => {
            for (const e of list.getEntries()) window.__LT__.push(e.duration);
          });
          po.observe({ type: 'longtask', buffered: true });
        } catch {}
        window.__NAV_T0__ = performance.now();
      `,
    });

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${args.port}/?bench=1` });
    const boot = await cdp.eval(`
      new Promise((resolve, reject) => {
        const dl = performance.now() + 90000;
        function poll() {
          if (window.__LUNAR_BENCH__?.getInfo().initialized) {
            const info = window.__LUNAR_BENCH__.getInfo();
            const heapMB = performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0;
            resolve({
              bootMs: Number((performance.now() - window.__NAV_T0__).toFixed(1)),
              maxTaskMs: Number(Math.max(0, ...window.__LT__).toFixed(1)),
              ltOver50: window.__LT__.filter((x) => x > 50).length,
              geometries: info.geometries,
              textures: info.textures,
              programs: info.programs,
              heapMB: Number(heapMB.toFixed(2)),
              gpuName: info.gpuName,
            });
            return;
          }
          if (performance.now() > dl) { reject(new Error('Boot timed out')); return; }
          setTimeout(poll, 30);
        }
        poll();
      })
    `);
    console.log(`[${args.label}] BOOT:`, JSON.stringify(boot));

    // Also measure COLD countdown / boost / collision / landing / pause directly after boot
    // (before any quality/car/map switches can warm shaders!)
    const coldGameplay = {};
    coldGameplay.countdown = await measureAction(
      cdp,
      `window.__LUNAR_BENCH__.startRace(false);`,
      `window.__LUNAR_BENCH__.getInfo().phase === 'playing'`,
      16
    );
    console.log(`  [cold] countdown total=${coldGameplay.countdown.totalMs}ms maxTask=${coldGameplay.countdown.maxTaskMs}ms maxFrame=${coldGameplay.countdown.maxFrameMs}ms maxWork=${coldGameplay.countdown.maxWorkMs}ms`, JSON.stringify(coldGameplay.countdown.timings));
    coldGameplay.boost = await measureAction(cdp, `window.__LUNAR_BENCH__.setBoost(true);`, `true`, 30);
    await cdp.eval(`window.__LUNAR_BENCH__.setBoost(false);`);
    console.log(`  [cold] boost maxTask=${coldGameplay.boost.maxTaskMs}ms maxFrame=${coldGameplay.boost.maxFrameMs}ms maxWork=${coldGameplay.boost.maxWorkMs}ms`);
    coldGameplay.collision = await measureAction(cdp, `window.__LUNAR_BENCH__.triggerCollision();`, `true`, 24);
    console.log(`  [cold] collision maxTask=${coldGameplay.collision.maxTaskMs}ms maxFrame=${coldGameplay.collision.maxFrameMs}ms maxWork=${coldGameplay.collision.maxWorkMs}ms`);
    coldGameplay.landing = await measureAction(cdp, `window.__LUNAR_BENCH__.triggerLanding();`, `true`, 24);
    console.log(`  [cold] landing maxTask=${coldGameplay.landing.maxTaskMs}ms maxFrame=${coldGameplay.landing.maxFrameMs}ms maxWork=${coldGameplay.landing.maxWorkMs}ms`);
    coldGameplay.pause = await measureAction(cdp, `window.__LUNAR_BENCH__.togglePause();`, `window.__LUNAR_BENCH__.getInfo().phase === 'paused'`, 10);
    coldGameplay.resume = await measureAction(cdp, `window.__LUNAR_BENCH__.togglePause();`, `window.__LUNAR_BENCH__.getInfo().phase === 'playing'`, 10);
    console.log(`  [cold] pause maxTask=${coldGameplay.pause.maxTaskMs}ms maxFrame=${coldGameplay.pause.maxFrameMs}ms resume maxTask=${coldGameplay.resume.maxTaskMs}ms maxFrame=${coldGameplay.resume.maxFrameMs}ms`);

    // Reload fresh for cold quality / car / map profile (starting from fresh boot!)
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${args.port}/?bench=1` });
    await cdp.eval(`new Promise(r => { const k = () => { if (window.__LUNAR_BENCH__?.getInfo().initialized) r(); else setTimeout(k, 30); }; k(); })`);

    // Run full Pass 1 (first use) and Pass 2 (second use)
    const first = await runProfile(cdp, 1);
    const second = await runProfile(cdp, 2);

    const report = { label: args.label, timestamp: new Date().toISOString(), boot, coldGameplay, first, second };
    const outPath = path.join(args.out, 'transitions.json');
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(`Saved ${outPath}`);
  } finally {
    cdp?.close();
    try { chromeProc?.kill('SIGTERM'); } catch {}
    try { previewProc?.kill('SIGTERM'); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
