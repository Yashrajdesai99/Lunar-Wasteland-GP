#!/usr/bin/env node
/**
 * Repeatable production-build benchmark & screenshot harness using headless Chrome CDP.
 * Zero extra npm dependencies (uses Node 22+ built-in WebSocket and fetch).
 *
 * Usage:
 *   node scripts/bench.mjs --label baseline --out /path/to/out [--soak] [--shots] [--quality high]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MAPS = ['crater_circuit', 'mare_canyon', 'tycho_ridge', 'mars_dustbowl', 'europa_ice', 'mdx'];
const VEHICLES = [
  'war_rig',
  'rammer',
  'blocker',
  'nitro_addict',
  'clean_killer',
  'wildcard',
  'rx7_stock',
  'rx7_veilside',
];

function parseArgs(argv) {
  const args = { label: 'run', out: '', soak: false, shots: false, quality: 'high', port: 4173 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--label') args.label = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--quality') args.quality = argv[++i];
    else if (a === '--port') args.port = Number(argv[++i]);
    else if (a === '--soak') args.soak = true;
    else if (a === '--shots') args.shots = true;
  }
  if (!args.out) args.out = path.resolve(os.tmpdir(), `lunar-bench-${args.label}`);
  return args;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.events = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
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
      } else if (msg.method) {
        const list = this.events.get(msg.method);
        if (list) for (const fn of list) fn(msg.params);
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
  on(method, fn) {
    if (!this.events.has(method)) this.events.set(method, []);
    this.events.get(method).push(fn);
  }
  async eval(expression, awaitPromise = true) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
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
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function pct(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return Number(sorted[idx].toFixed(2));
}

function summarizeLongTasks(tasks) {
  let maxMs = 0;
  let totalMs = 0;
  let over50 = 0;
  let over100 = 0;
  for (const d of tasks) {
    if (d > maxMs) maxMs = d;
    totalMs += d;
    if (d > 50) over50++;
    if (d > 100) over100++;
  }
  return {
    count: tasks.length,
    over50,
    over100,
    maxMs: Number(maxMs.toFixed(1)),
    totalMs: Number(totalMs.toFixed(1)),
  };
}

async function captureShot(cdp, outPath) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
}

async function measureSweep(cdp, { warmup = 18, frames = 120, startFrac = 0.0, spanFrac = 0.22 }) {
  await cdp.eval(`window.__BENCH_LT__ = [];`);
  const result = await cdp.eval(`
    new Promise((resolve) => {
      const warmup = ${warmup};
      const frames = ${frames};
      const startFrac = ${startFrac};
      const spanFrac = ${spanFrac};
      const dts = [];
      const works = [];
      let n = 0;
      let last = performance.now();
      function tick() {
        const now = performance.now();
        const dt = now - last;
        last = now;
        const idx = n - warmup;
        if (idx >= 0) {
          dts.push(dt);
          works.push(window.__LUNAR_BENCH__.getInfo().workMs || 0);
          window.__LUNAR_BENCH__.setBenchPose(startFrac + (idx / frames) * spanFrac, 42);
        } else {
          window.__LUNAR_BENCH__.setBenchPose(startFrac, 0);
        }
        n++;
        if (n < warmup + frames) {
          requestAnimationFrame(tick);
        } else {
          const info = window.__LUNAR_BENCH__.getInfo();
          const mem = performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0;
          resolve({ dts, works, info, heapMB: mem, longTasks: window.__BENCH_LT__.slice() });
        }
      }
      requestAnimationFrame(tick);
    })
  `);
  const avgDt = result.dts.reduce((a, b) => a + b, 0) / Math.max(1, result.dts.length);
  const maxDt = Math.max(0, ...result.dts);
  const maxWorkMs = Math.max(0, ...result.works);
  return {
    frames: result.dts.length,
    p50Ms: pct(result.dts, 50),
    p95Ms: pct(result.dts, 95),
    p99Ms: pct(result.dts, 99),
    maxMs: Number(maxDt.toFixed(1)),
    workP50Ms: pct(result.works, 50),
    workP95Ms: pct(result.works, 95),
    workMaxMs: Number(maxWorkMs.toFixed(1)),
    avgMs: Number(avgDt.toFixed(2)),
    avgFps: Number((1000 / Math.max(0.01, avgDt)).toFixed(1)),
    longTasks: summarizeLongTasks(result.longTasks),
    drawCalls: result.info.drawCalls,
    triangles: result.info.triangles,
    geometries: result.info.geometries,
    textures: result.info.textures,
    heapMB: Number(result.heapMB.toFixed(2)),
  };
}

async function getHeapAndMem(cdp) {
  try { await cdp.send('HeapProfiler.collectGarbage'); } catch {}
  await cdp.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  try { await cdp.send('HeapProfiler.collectGarbage'); } catch {}
  return cdp.eval(`(() => {
    const info = window.__LUNAR_BENCH__.getInfo();
    const heapMB = performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0;
    return {
      geometries: info.geometries,
      textures: info.textures,
      drawCalls: info.drawCalls,
      triangles: info.triangles,
      heapMB: Number(heapMB.toFixed(2)),
    };
  })()`);
}

async function main() {
  const args = parseArgs(process.argv);
  fs.mkdirSync(args.out, { recursive: true });
  const shotDir = path.join(args.out, 'shots');
  if (args.shots) fs.mkdirSync(shotDir, { recursive: true });

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunar-chrome-'));
  const previewProc = spawn('npx', ['vite', 'preview', '--port', String(args.port), '--strictPort', '--host', '127.0.0.1'], {
    stdio: 'ignore',
  });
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
    const targetRes = await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: 'PUT' });
    const target = await targetRes.json();
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();

    const consoleErrors = [];
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') consoleErrors.push(p.args.map((a) => a.value ?? a.description).join(' '));
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      consoleErrors.push(p.exceptionDetails?.text || 'exception');
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('HeapProfiler.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        // Deterministic Mulberry32 PRNG for repeatable textures/dust/placements
        let __s = 0x51a7c3d1;
        Math.random = function() {
          __s |= 0; __s = (__s + 0x6d2b79f5) | 0;
          let t = Math.imul(__s ^ (__s >>> 15), 1 | __s);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        window.__BENCH_LT__ = [];
        try {
          const po = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              window.__BENCH_LT__.push(entry.duration);
            }
          });
          po.observe({ type: 'longtask', buffered: true });
        } catch {}
        window.__BENCH_NAV_T0__ = performance.now();
      `,
    });

    const navT0 = Date.now();
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${args.port}/?bench=1` });

    // Wait for __LUNAR_BENCH__.getInfo().initialized
    const ready = await cdp.eval(`
      new Promise((resolve, reject) => {
        const deadline = performance.now() + 90000;
        function poll() {
          if (window.__LUNAR_BENCH__ && window.__LUNAR_BENCH__.getInfo().initialized) {
            resolve({
              bootMs: performance.now() - window.__BENCH_NAV_T0__,
              info: window.__LUNAR_BENCH__.getInfo(),
              longTasks: window.__BENCH_LT__.slice(),
            });
            return;
          }
          if (performance.now() > deadline) {
            reject(new Error('Boot timed out after 90s'));
            return;
          }
          setTimeout(poll, 40);
        }
        poll();
      })
    `);
    const bootWallMs = Date.now() - navT0;

    // Set requested quality preset explicitly (e.g. 'high')
    await cdp.eval(`window.__LUNAR_BENCH__.setQuality(${JSON.stringify(args.quality)})`);
    await cdp.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))`);

    const report = {
      label: args.label,
      timestamp: new Date().toISOString(),
      requestedQuality: args.quality,
      gpuName: ready.info.gpuName,
      backend: ready.info.backend,
      isSoftwareGl: ready.info.isSoftwareGl,
      isIntegratedGpu: ready.info.isIntegratedGpu,
      initialAutoTier: ready.info.qualityTier,
      boot: {
        bootMs: Number(ready.bootMs.toFixed(1)),
        bootWallMs,
        longTasks: summarizeLongTasks(ready.longTasks),
      },
      maps: {},
      vehicles: {},
      soak: null,
      consoleErrors,
    };

    console.log(`[${args.label}] GPU=${report.gpuName} autoTier=${report.initialAutoTier} boot=${report.boot.bootMs}ms LT=${JSON.stringify(report.boot.longTasks)}`);

    // Benchmark all 6 maps
    for (const mapId of MAPS) {
      await cdp.eval(`window.__BENCH_LT__ = [];`);
      const sw = await cdp.eval(`
        new Promise((resolve) => {
          const t0 = performance.now();
          const targetMap = ${JSON.stringify(mapId)};
          window.__LUNAR_BENCH__.setMap(targetMap);
          function waitReady() {
            if (window.__LUNAR_BENCH__.getInfo().mapId === targetMap) {
              window.__LUNAR_BENCH__.startRace(true);
              window.__LUNAR_BENCH__.setBenchPose(0.02, 0);
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  resolve({ switchMs: performance.now() - t0, longTasks: window.__BENCH_LT__.slice() });
                });
              });
              return;
            }
            setTimeout(waitReady, 16);
          }
          waitReady();
        })
      `);
      const sweep = await measureSweep(cdp, { warmup: 16, frames: 90, startFrac: 0.02, spanFrac: 0.25 });
      report.maps[mapId] = {
        switchMs: Number(sw.switchMs.toFixed(1)),
        switchLongTasks: summarizeLongTasks(sw.longTasks),
        ...sweep,
      };
      console.log(
        `  map=${mapId} switch=${report.maps[mapId].switchMs}ms p50=${sweep.p50Ms}ms p95=${sweep.p95Ms}ms work95=${sweep.workP95Ms}ms workMax=${sweep.workMaxMs}ms p99=${sweep.p99Ms}ms fps=${sweep.avgFps} dc=${sweep.drawCalls} tris=${sweep.triangles} geo=${sweep.geometries} tex=${sweep.textures} heap=${sweep.heapMB}MB LT=${JSON.stringify(sweep.longTasks)}`
      );
      if (args.shots) {
        const poseFrac = mapId === 'mdx'
          ? ((await cdp.eval(`window.__LUNAR_BENCH__.getInfo().streamFrac`)) ?? 0.5) - 0.025
          : 0.02;
        await cdp.eval(`window.__LUNAR_BENCH__.setBenchPose(${poseFrac}, 0)`);
        await cdp.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))`);
        await captureShot(cdp, path.join(shotDir, `map_${mapId}.png`));
      }
    }

    // Benchmark vehicles on crater_circuit
    await cdp.eval(`window.__LUNAR_BENCH__.setMap('crater_circuit'); window.__LUNAR_BENCH__.startRace(true);`);
    for (const vId of ['war_rig', 'rx7_stock', 'rx7_veilside']) {
      await cdp.eval(`window.__BENCH_LT__ = [];`);
      const t0 = Date.now();
      await cdp.eval(`window.__LUNAR_BENCH__.setVehicle(${JSON.stringify(vId)})`);
      // Wait for GLB load if needed by checking textures/geometries settling or polling
      if (vId !== 'war_rig') {
        await cdp.eval(`
          new Promise((resolve) => {
            const start = performance.now();
            const deadline = start + 25000;
            function poll() {
              const txt = document.body.innerText || '';
              if (performance.now() - start > 900 && !txt.includes('LOADING 3D')) {
                requestAnimationFrame(() => requestAnimationFrame(resolve));
                return;
              }
              if (performance.now() > deadline) { resolve(); return; }
              setTimeout(poll, 100);
            }
            poll();
          })
        `);
      } else {
        await cdp.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
      }
      const loadMs = Date.now() - t0;
      const loadLongTasks = summarizeLongTasks(await cdp.eval(`window.__BENCH_LT__.slice()`));
      const sweep = await measureSweep(cdp, { warmup: 16, frames: 90, startFrac: 0.02, spanFrac: 0.16 });
      report.vehicles[vId] = { loadMs, loadLongTasks, ...sweep };
      console.log(
        `  veh=${vId} load=${loadMs}ms p50=${sweep.p50Ms}ms p95=${sweep.p95Ms}ms work95=${sweep.workP95Ms}ms workMax=${sweep.workMaxMs}ms fps=${sweep.avgFps} dc=${sweep.drawCalls} tris=${sweep.triangles} geo=${sweep.geometries} tex=${sweep.textures} heap=${sweep.heapMB}MB LT=${JSON.stringify(sweep.longTasks)}`
      );
      if (args.shots) {
        await cdp.eval(`window.__LUNAR_BENCH__.setBenchPose(0.02, 0)`);
        await cdp.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))`);
        await captureShot(cdp, path.join(shotDir, `veh_${vId}.png`));
      }
    }

    // Leak soak test: 20 map switches + 50 car swaps (warm all 8 vehicles once before baseline)
    if (args.soak) {
      await cdp.eval(`window.__LUNAR_BENCH__.setMap('crater_circuit')`);
      for (const v of VEHICLES) {
        await cdp.eval(`window.__LUNAR_BENCH__.setVehicle(${JSON.stringify(v)})`);
        if (v === 'rx7_stock' || v === 'rx7_veilside') {
          await new Promise((r) => setTimeout(r, 80));
        }
        await cdp.eval(`new Promise(r => requestAnimationFrame(r))`);
      }
      await cdp.eval(`window.__LUNAR_BENCH__.setVehicle('war_rig')`);
      await new Promise((r) => setTimeout(r, 200));
      const baseline = await getHeapAndMem(cdp);

      for (let i = 0; i < 20; i++) {
        const m = MAPS[(i + 1) % MAPS.length];
        await cdp.eval(`window.__LUNAR_BENCH__.setMap(${JSON.stringify(m)})`);
        await cdp.eval(`new Promise(r => requestAnimationFrame(r))`);
      }
      await cdp.eval(`window.__LUNAR_BENCH__.setMap('crater_circuit')`);
      const afterMaps = await getHeapAndMem(cdp);

      for (let i = 0; i < 50; i++) {
        const v = VEHICLES[i % VEHICLES.length];
        await cdp.eval(`window.__LUNAR_BENCH__.setVehicle(${JSON.stringify(v)})`);
        if (v === 'rx7_stock' || v === 'rx7_veilside') {
          await new Promise((r) => setTimeout(r, 80));
        }
        await cdp.eval(`new Promise(r => requestAnimationFrame(r))`);
      }
      await cdp.eval(`window.__LUNAR_BENCH__.setVehicle('war_rig')`);
      await new Promise((r) => setTimeout(r, 200));
      const afterCars = await getHeapAndMem(cdp);

      report.soak = {
        baseline,
        after20MapSwitches: afterMaps,
        deltaMaps: {
          geometries: afterMaps.geometries - baseline.geometries,
          textures: afterMaps.textures - baseline.textures,
          heapMB: Number((afterMaps.heapMB - baseline.heapMB).toFixed(2)),
        },
        after50CarSwaps: afterCars,
        deltaCars: {
          geometries: afterCars.geometries - afterMaps.geometries,
          textures: afterCars.textures - afterMaps.textures,
          heapMB: Number((afterCars.heapMB - afterMaps.heapMB).toFixed(2)),
        },
      };
      console.log(`  soak baseline=`, baseline);
      console.log(`  soak after20Maps=`, afterMaps, `delta=`, report.soak.deltaMaps);
      console.log(`  soak after50Cars=`, afterCars, `delta=`, report.soak.deltaCars);
    }

    const outJson = path.join(args.out, 'report.json');
    fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
    console.log(`Saved report to ${outJson}`);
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
