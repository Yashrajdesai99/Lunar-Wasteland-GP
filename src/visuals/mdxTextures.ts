import * as THREE from 'three';

export interface MdxTexturePack {
  sandAlbedo: THREE.CanvasTexture;
  sandNormal: THREE.CanvasTexture;
  sandRough: THREE.CanvasTexture;
  sandAo: THREE.CanvasTexture;
  roadAlbedo: THREE.CanvasTexture;
  roadNormal: THREE.CanvasTexture;
  roadRough: THREE.CanvasTexture;
  roadAo: THREE.CanvasTexture;
  cliffAlbedo: THREE.CanvasTexture;
  cliffNormal: THREE.CanvasTexture;
  cliffRough: THREE.CanvasTexture;
  cliffAo: THREE.CanvasTexture;
  boulderAlbedo: THREE.CanvasTexture;
  boulderNormal: THREE.CanvasTexture;
  boulderRough: THREE.CanvasTexture;
  boulderAo: THREE.CanvasTexture;
  flagAlbedo: THREE.CanvasTexture;
  flagAlpha: THREE.CanvasTexture;
  waterNormal: THREE.CanvasTexture;
  dustWisp: THREE.CanvasTexture;
  rustedIron: THREE.CanvasTexture;
  bannerTex: THREE.CanvasTexture;
  chevronTex: THREE.CanvasTexture;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function makePeriodicGrid(cells: number, rng: () => number): { cells: number; mask: number; g: Float32Array } {
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  return { cells, mask: cells - 1, g };
}

function samplePeriodic(grid: { cells: number; mask: number; g: Float32Array }, u: number, v: number): number {
  const n = grid.cells;
  const m = grid.mask;
  const x = u * n;
  const y = v * n;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const x0 = ix & m;
  const y0 = iy & m;
  const x1 = (x0 + 1) & m;
  const y1 = (y0 + 1) & m;
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const r0 = y0 * n;
  const r1 = y1 * n;
  const top = grid.g[r0 + x0] + (grid.g[r0 + x1] - grid.g[r0 + x0]) * sx;
  const bot = grid.g[r1 + x0] + (grid.g[r1 + x1] - grid.g[r1 + x0]) * sx;
  return top + (bot - top) * sy;
}

/**
 * Stamps a smooth multi-pixel elliptical pebble dome into a height field and
 * a subtle contact-shadow darkening ring into the paired AO field.
 */
function stampPebbleDome(
  height: Float32Array,
  ao: Float32Array,
  size: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angle: number,
  heightBoost: number,
  aoDepth: number,
  wrapX: boolean
): void {
  const mask = size - 1;
  const pad = Math.ceil(Math.max(rx, ry)) + 2;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const invRx2 = 1 / Math.max(0.25, rx * rx);
  const invRy2 = 1 / Math.max(0.25, ry * ry);
  const shX = rx * 0.28;
  const shY = ry * 0.28;

  for (let dy = -pad; dy <= pad; dy++) {
    const py = Math.floor(cy + dy);
    const iy = py & mask;
    const row = iy * size;
    const offY = py + 0.5 - cy;
    for (let dx = -pad; dx <= pad; dx++) {
      const px = Math.floor(cx + dx);
      if (!wrapX && (px < 0 || px >= size)) continue;
      const ix = px & mask;
      const offX = px + 0.5 - cx;

      const lx = offX * cosA + offY * sinA;
      const ly = -offX * sinA + offY * cosA;
      const r2 = lx * lx * invRx2 + ly * ly * invRy2;

      const idx = row + ix;
      if (r2 < 1.0) {
        const dome = Math.sqrt(1.0 - r2);
        const hVal = height[idx] + dome * heightBoost;
        height[idx] = hVal > 1.0 ? 1.0 : hVal;
      } else if (r2 < 2.2) {
        // Subtle perimeter contact AO seated into the sand around the pebble base
        const rim = 1.0 - (r2 - 1.0) / 1.2;
        const aoVal = ao[idx] - rim * rim * aoDepth * 0.55;
        ao[idx] = aoVal < 0.52 ? 0.52 : aoVal;
      }

      // Slight offset cast contact shadow in AO
      const sx = (offX - shX) * cosA + (offY - shY) * sinA;
      const sy = -(offX - shX) * sinA + (offY - shY) * cosA;
      const sr2 = sx * sx * invRx2 * 0.85 + sy * sy * invRy2 * 0.85;
      if (r2 >= 0.72 && sr2 < 1.15) {
        const sFade = 1.0 - sr2 / 1.15;
        const aoVal = ao[idx] - sFade * aoDepth * 0.5;
        ao[idx] = aoVal < 0.52 ? 0.52 : aoVal;
      }
    }
  }
}

function bakeSobelNormal(height: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const mask = size - 1;
  const at = (x: number, y: number) => height[((y & mask) * size) + (x & mask)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const pi = (y * size + x) * 4;
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);
      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);
      const nx = -dx * strength;
      const ny = -dy * strength;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      d[pi] = clampByte((nx * inv * 0.5 + 0.5) * 255);
      d[pi + 1] = clampByte((ny * inv * 0.5 + 0.5) * 255);
      d[pi + 2] = clampByte((nz * inv * 0.5 + 0.5) * 255);
      d[pi + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function makeTex(
  canvas: HTMLCanvasElement,
  srgb: boolean,
  anisotropy: number,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  list: THREE.Texture[],
  channel = 0
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.channel = channel;
  tex.anisotropy = Math.max(1, Math.min(8, anisotropy));
  tex.needsUpdate = true;
  list.push(tex);
  return tex;
}

/**
 * Generates high-craft procedural PBR textures exclusively for the MDX
 * sun-scorched desert canyon: warm orange sand & ripples, worn racing line
 * with pressed tire tracks, stratified canyon cliff walls, cracked boulders,
 * tattered translucent red cloth flags, calm stream ripples, and dust wisps.
 */
export function createMdxTextures(anisotropy: number, isLight: boolean): MdxTexturePack {
  const list: THREE.Texture[] = [];
  const sz = isLight ? 256 : 512;
  const rng = mulberry32(48219);

  // ── 1. Packed Desert Sand & Dirt (grain, ripples, gravel, pebbles, darker patches) ──
  const sandH = new Float32Array(sz * sz);
  const sandAoArr = new Float32Array(sz * sz);
  const sandC = document.createElement('canvas');
  sandC.width = sz;
  sandC.height = sz;
  const sandCtx = sandC.getContext('2d')!;
  const sandImg = sandCtx.createImageData(sz, sz);

  const roughC = document.createElement('canvas');
  roughC.width = sz;
  roughC.height = sz;
  const roughCtx = roughC.getContext('2d')!;
  const roughImg = roughCtx.createImageData(sz, sz);

  const sandAoC = document.createElement('canvas');
  sandAoC.width = sz;
  sandAoC.height = sz;
  const sandAoCtx = sandAoC.getContext('2d')!;
  const sandAoImg = sandAoCtx.createImageData(sz, sz);

  const g8 = makePeriodicGrid(8, rng);
  const g16 = makePeriodicGrid(16, rng);
  const g32 = makePeriodicGrid(32, rng);
  const g64 = makePeriodicGrid(64, rng);

  for (let y = 0; y < sz; y++) {
    const v = y / sz;
    for (let x = 0; x < sz; x++) {
      const u = x / sz;
      const nMacro = samplePeriodic(g8, u, v);
      const nMid = samplePeriodic(g16, u, v);
      const nFine = samplePeriodic(g32, u, v);
      const nGrit = samplePeriodic(g64, u, v);
      const grain = rng();

      const patchDark = Math.max(0, Math.min(1, (nMacro - 0.32) * 1.6));
      const idx = y * sz + x;

      // Cohesive warm sun-baked sand orange tones (matte, natural, zero blown-out white!)
      // Procedural Noise albedo (Step 1 preserved): oblique domain-warped wind ripples, dark mineral patches,
      // warm-to-ochre drift variation, and crisp multi-scale sand grain.
      const rippleWarp = (nMacro - 0.5) * 2.4 + (nMid - 0.5) * 0.95;
      const windA = Math.sin((u * 3.0 + v * 2.0 + rippleWarp) * Math.PI * 2);
      const windB = Math.sin((u * 6.0 - v * 4.0 + rippleWarp * 1.35) * Math.PI * 2);
      const windMask = 0.35 + 0.65 * Math.max(0, Math.min(1, (nMid - 0.28) * 1.8));
      const windRipple = (windA * 0.72 + (windA * windA - 0.5) * 0.22 + windB * 0.18) * windMask;
      const mineralDark = Math.max(0, Math.min(1, ((nMid * 0.58 + nFine * 0.42) - 0.56) * 2.6));
      const ochreWarm = (nMacro - 0.5) * 0.75 + (nMid - 0.5) * 0.25;
      const gravelTint = nFine > 0.70 && nGrit > 0.56 ? -26 : 0;
      const quartzFleck = nGrit > 0.78 && grain > 0.70 ? 18 : 0;
      const gritVar = (nGrit - 0.5) * 18 + (grain - 0.5) * 28;
      const r =
        178 +
        windRipple * 17 -
        patchDark * 26 -
        mineralDark * 34 +
        ochreWarm * 30 +
        (nFine - 0.5) * 14 +
        gritVar +
        gravelTint +
        quartzFleck;
      const g =
        109 +
        windRipple * 12 -
        patchDark * 19 -
        mineralDark * 25 +
        ochreWarm * 22 +
        (nFine - 0.5) * 10 +
        gritVar * 0.72 +
        gravelTint * 0.72 +
        quartzFleck * 0.78;
      const b =
        60 +
        windRipple * 7 -
        patchDark * 13 -
        mineralDark * 16 +
        ochreWarm * 7 +
        (nFine - 0.5) * 7 +
        gritVar * 0.5 +
        gravelTint * 0.5 +
        quartzFleck * 0.52;

      // Step 2 Normal Height: lock relief tightly to Step 1 wind ripples with asymmetric crests + granular micro-relief
      const rippleCrest = windRipple + Math.max(0, windA) * 0.14 * windMask;
      const h =
        0.50 +
        rippleCrest * 0.22 +
        (nMid - 0.5) * 0.18 +
        (nFine - 0.5) * 0.15 +
        (nGrit - 0.5) * 0.11 +
        (grain - 0.5) * 0.045 -
        patchDark * 0.055 -
        mineralDark * 0.075 -
        (gravelTint < 0 ? 0.03 : 0);
      sandH[idx] = Math.max(0, Math.min(1, h));

      const pi = idx * 4;
      sandImg.data[pi] = clampByte(r);
      sandImg.data[pi + 1] = clampByte(g);
      sandImg.data[pi + 2] = clampByte(b);
      sandImg.data[pi + 3] = 255;

      // Step 3 Roughness: dry loose sand matte (0.84-0.96), compacted dark patches smoother (0.72-0.86), subtle quartz glints
      const compacted = Math.max(0, Math.min(1, patchDark * 0.65 + mineralDark * 0.55));
      const baseRough = 0.91 + windRipple * 0.038 - compacted * 0.14 + (nGrit - 0.5) * 0.045 + (grain - 0.5) * 0.04;
      const sandRoughVal = quartzFleck > 0
        ? Math.max(0.68, Math.min(0.82, baseRough - 0.14))
        : Math.max(compacted > 0.35 ? 0.72 : 0.84, Math.min(0.96, baseRough));
      const rv = clampByte(sandRoughVal * 255);
      roughImg.data[pi] = rv;
      roughImg.data[pi + 1] = rv;
      roughImg.data[pi + 2] = rv;
      roughImg.data[pi + 3] = 255;

      // Step 4 AO: gentle darkening in ripple troughs, mineral pockets, and gravel recesses (0.52-1.0)
      const aoBase =
        0.92 +
        windRipple * 0.065 -
        patchDark * 0.08 -
        mineralDark * 0.09 -
        (gravelTint < 0 ? 0.065 : 0) +
        (nGrit - 0.5) * 0.045;
      sandAoArr[idx] = Math.max(0.52, Math.min(1.0, aoBase));
    }
  }
  sandCtx.putImageData(sandImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  // Scatter crisp pebbles & gravel specks with darkened base shadows + smooth multi-pixel height domes (wrapped seamlessly!)
  const pebbleCount = isLight ? 420 : 1200;
  for (let i = 0; i < pebbleCount; i++) {
    const px = rng() * sz;
    const py = rng() * sz;
    const pr = 0.7 + Math.pow(rng(), 2.6) * (isLight ? 2.6 : 3.8);
    const angle = rng() * Math.PI;
    const tone = rng();
    const fill =
      tone > 0.72
        ? 'rgba(218,162,110,0.85)'
        : tone > 0.35
          ? 'rgba(130,68,36,0.88)'
          : 'rgba(72,38,22,0.92)';
    const rx = pr * 1.05;
    const ry = pr * 0.68;
    for (const ox of [-sz, 0, sz]) {
      for (const oy of [-sz, 0, sz]) {
        const cx = px + ox;
        const cy = py + oy;
        if (cx < -6 || cx > sz + 6 || cy < -6 || cy > sz + 6) continue;
        sandCtx.fillStyle = 'rgba(42,20,10,0.34)';
        sandCtx.beginPath();
        sandCtx.ellipse(cx + pr * 0.35, cy + pr * 0.35, pr * 1.15, pr * 0.75, angle, 0, Math.PI * 2);
        sandCtx.fill();

        sandCtx.fillStyle = fill;
        sandCtx.beginPath();
        sandCtx.ellipse(cx, cy, rx, ry, angle, 0, Math.PI * 2);
        sandCtx.fill();
      }
    }
    const domeRx = Math.max(1.1, rx);
    const domeRy = Math.max(0.9, ry);
    const bump = 0.14 + Math.min(0.22, pr * 0.055);
    stampPebbleDome(sandH, sandAoArr, sz, px, py, domeRx, domeRy, angle, bump, 0.22, true);
  }
  for (let i = 0; i < sz * sz; i++) {
    const pi = i * 4;
    const av = clampByte(sandAoArr[i] * 255);
    sandAoImg.data[pi] = av;
    sandAoImg.data[pi + 1] = av;
    sandAoImg.data[pi + 2] = av;
    sandAoImg.data[pi + 3] = 255;
  }
  sandAoCtx.putImageData(sandAoImg, 0, 0);
  const sandNormC = bakeSobelNormal(sandH, sz, isLight ? 2.1 : 2.9);

  // ── 2. Packed Dirt Canyon Path (U across road, V along road: worn racing line + pressed tire tracks!) ──
  const roadH = new Float32Array(sz * sz);
  const roadAoArr = new Float32Array(sz * sz);
  const roadC = document.createElement('canvas');
  roadC.width = sz;
  roadC.height = sz;
  const roadCtx = roadC.getContext('2d')!;
  const roadImg = roadCtx.createImageData(sz, sz);

  const roadRC = document.createElement('canvas');
  roadRC.width = sz;
  roadRC.height = sz;
  const roadRCtx = roadRC.getContext('2d')!;
  const roadRImg = roadRCtx.createImageData(sz, sz);

  const roadAoC = document.createElement('canvas');
  roadAoC.width = sz;
  roadAoC.height = sz;
  const roadAoCtx = roadAoC.getContext('2d')!;
  const roadAoImg = roadAoCtx.createImageData(sz, sz);

  for (let y = 0; y < sz; y++) {
    const v = y / sz;
    for (let x = 0; x < sz; x++) {
      const u = x / sz;
      const distCenter = Math.abs(u - 0.5) * 2.0; // 0 = center, 1 = cliff shoulder
      const nMacro = samplePeriodic(g8, u, v);
      const nMid = samplePeriodic(g16, u, v);
      const nFine = samplePeriodic(g32, u, v);
      const nGrit = samplePeriodic(g64, u, v);
      const grain = rng();

      // Worn darker smoother racing groove in the middle
      const groove = Math.exp(-Math.pow((u - 0.5) / 0.34, 2));
      // Twin sets of pressed tire tracks (left/right wheels weaving subtly with V)
      const wobble = Math.sin(v * Math.PI * 2 * 2.0) * 0.012 + Math.cos(v * Math.PI * 2 * 1.0) * 0.008;
      const trackPairA =
        Math.exp(-Math.pow((u - (0.37 + wobble)) / 0.036, 2)) +
        Math.exp(-Math.pow((u - (0.63 + wobble)) / 0.036, 2));
      const trackPairB =
        Math.exp(-Math.pow((u - (0.44 - wobble * 0.7)) / 0.028, 2)) * 0.68 +
        Math.exp(-Math.pow((u - (0.56 - wobble * 0.7)) / 0.028, 2)) * 0.68;
      const rutMask = Math.min(1, trackPairA + trackPairB);
      const tireTread = (0.68 + 0.32 * Math.sin(v * Math.PI * 2 * 48.0)) * rutMask;
      // Softly displaced sand berm shoulders framing the pressed tire tracks
      const rutBerm =
        Math.exp(-Math.pow((u - (0.33 + wobble)) / 0.024, 2)) +
        Math.exp(-Math.pow((u - (0.67 + wobble)) / 0.024, 2));

      // Loose dusty sand & gravel shoulders outside racing line (zero horizontal stripes!)
      const shoulder = Math.max(0, Math.min(1, (distCenter - 0.48) / 0.52));
      const rockChip = nFine > 0.75 && nGrit > 0.56 ? 1 : 0;
      const idx = y * sz + x;

      // Warm orange dusty dirt edges -> darker compacted terracotta-umber racing line -> crisp pressed tire ruts
      // Procedural Noise albedo (Step 1 preserved): oblique wind-drift streaks, dark mineral pockets, warm-to-ochre shift, and grain.
      const roadWarp = (nMacro - 0.5) * 2.1 + (nMid - 0.5) * 0.85;
      const driftWave = Math.sin((u * 2.0 + v * 4.0 + roadWarp) * Math.PI * 2);
      const driftRipple = (driftWave * 0.78 + (driftWave * driftWave - 0.5) * 0.2) * (0.3 + 0.7 * shoulder);
      const roadMineral = Math.max(0, Math.min(1, ((nMid * 0.55 + nFine * 0.45) - 0.56) * 2.5));
      const roadWarm = (nMacro - 0.5) * 0.7 + (nMid - 0.5) * 0.3;
      const roadFleck = nGrit > 0.78 && grain > 0.72 ? 15 : 0;
      const roadGrit = (nGrit - 0.5) * 16 + (grain - 0.5) * 24;
      let r =
        182 +
        shoulder * 12 -
        groove * 42 -
        tireTread * 34 +
        driftRipple * 14 -
        roadMineral * (16 + shoulder * 16) +
        roadWarm * 30 +
        (nFine - 0.5) * 14 +
        roadGrit +
        roadFleck;
      let g =
        112 +
        shoulder * 9 -
        groove * 30 -
        tireTread * 24 +
        driftRipple * 10 -
        roadMineral * (12 + shoulder * 12) +
        roadWarm * 21 +
        (nFine - 0.5) * 10 +
        roadGrit * 0.72 +
        roadFleck * 0.78;
      let b =
        62 +
        shoulder * 6 -
        groove * 19 -
        tireTread * 15 +
        driftRipple * 6 -
        roadMineral * (8 + shoulder * 8) +
        roadWarm * 6 +
        (nFine - 0.5) * 7 +
        roadGrit * 0.5 +
        roadFleck * 0.52;
      if (shoulder > 0.22 && rockChip) {
        r -= 24;
        g -= 18;
        b -= 12;
      }

      // Step 2 Normal Height: match drift ripples & wind relief to Step 1 albedo + sharp pressed tire ruts & edge berms
      const h =
        0.52 +
        driftRipple * 0.19 +
        (nMid - 0.5) * 0.15 +
        (nFine - 0.5) * 0.14 +
        (nGrit - 0.5) * 0.09 +
        (grain - 0.5) * 0.045 -
        tireTread * 0.26 +
        rutBerm * 0.08 -
        groove * 0.055 -
        roadMineral * 0.06 +
        shoulder * rockChip * 0.14;
      roadH[idx] = Math.max(0, Math.min(1, h));

      const pi = idx * 4;
      roadImg.data[pi] = clampByte(r);
      roadImg.data[pi + 1] = clampByte(g);
      roadImg.data[pi + 2] = clampByte(b);
      roadImg.data[pi + 3] = 255;

      // Step 3 Roughness: worn compacted tire tracks smoother (0.66-0.82) vs dusty loose shoulders matte (0.89-0.97)
      const roadRoughVal =
        0.90 +
        shoulder * 0.055 -
        groove * 0.115 -
        tireTread * 0.125 +
        driftRipple * 0.025 +
        (nGrit - 0.5) * 0.04 +
        (grain - 0.5) * 0.045 -
        (roadFleck > 0 ? 0.10 : 0);
      const rough = clampByte(Math.max(0.66, Math.min(0.97, roadRoughVal)) * 255);
      roadRImg.data[pi] = rough;
      roadRImg.data[pi + 1] = rough;
      roadRImg.data[pi + 2] = rough;
      roadRImg.data[pi + 3] = 255;

      // Step 4 AO: darker inside pressed tire ruts, drift troughs, mineral pockets, and rock chips (0.52-1.0)
      const roadAoBase =
        0.95 -
        tireTread * 0.23 -
        groove * 0.05 +
        driftRipple * 0.045 -
        roadMineral * 0.08 -
        (shoulder > 0.22 && rockChip ? 0.09 : 0) +
        (nGrit - 0.5) * 0.04;
      roadAoArr[idx] = Math.max(0.52, Math.min(1.0, roadAoBase));
    }
  }
  roadCtx.putImageData(roadImg, 0, 0);
  roadRCtx.putImageData(roadRImg, 0, 0);

  // Add dusty loose pebbles along road margins with matching multi-pixel pebble domes & contact AO
  const edgePebbles = isLight ? 280 : 750;
  for (let i = 0; i < edgePebbles; i++) {
    const side = rng() > 0.5 ? 1 : -1;
    const u = 0.5 + side * (0.28 + Math.pow(rng(), 0.72) * 0.22);
    const px = u * sz;
    const py = rng() * sz;
    const pr = 0.8 + Math.pow(rng(), 2.4) * 3.0;
    const angle = rng() * Math.PI;
    const rx = pr * 1.15;
    const ry = pr * 0.72;
    roadCtx.fillStyle = rng() > 0.4 ? 'rgba(98,48,26,0.72)' : 'rgba(176,112,66,0.75)';
    for (const oy of [-sz, 0, sz]) {
      const cy = py + oy;
      if (cy < -6 || cy > sz + 6) continue;
      roadCtx.beginPath();
      roadCtx.ellipse(px, cy, rx, ry, angle, 0, Math.PI * 2);
      roadCtx.fill();
    }
    stampPebbleDome(
      roadH,
      roadAoArr,
      sz,
      px,
      py,
      Math.max(1.1, rx),
      Math.max(0.9, ry),
      angle,
      0.14 + Math.min(0.20, pr * 0.05),
      0.20,
      false
    );
  }
  for (let i = 0; i < sz * sz; i++) {
    const pi = i * 4;
    const av = clampByte(roadAoArr[i] * 255);
    roadAoImg.data[pi] = av;
    roadAoImg.data[pi + 1] = av;
    roadAoImg.data[pi + 2] = av;
    roadAoImg.data[pi + 3] = 255;
  }
  roadAoCtx.putImageData(roadAoImg, 0, 0);
  const roadNormC = bakeSobelNormal(roadH, sz, isLight ? 2.0 : 2.8);

  // ── 3. Stratified Canyon Cliff Wall + Step 11 Hydraulic Erosion (branching gullies, stains, alluvial dust) ──
  const cliffH = new Float32Array(sz * sz);
  const cliffC = document.createElement('canvas');
  cliffC.width = sz;
  cliffC.height = sz;
  const cliffCtx = cliffC.getContext('2d')!;
  const cliffImg = cliffCtx.createImageData(sz, sz);

  const cliffRC = document.createElement('canvas');
  cliffRC.width = sz;
  cliffRC.height = sz;
  const cliffRCtx = cliffRC.getContext('2d')!;
  const cliffRImg = cliffRCtx.createImageData(sz, sz);

  const cliffAoC = document.createElement('canvas');
  cliffAoC.width = sz;
  cliffAoC.height = sz;
  const cliffAoCtx = cliffAoC.getContext('2d')!;
  const cliffAoImg = cliffAoCtx.createImageData(sz, sz);

  // Seamless branching vertical rainwater drainage gullies & sediment varnish streaks
  const gullyMap = new Float32Array(sz * sz);
  const stainMap = new Float32Array(sz * sz);
  const alluvialMap = new Float32Array(sz * sz);
  const erosionRng = mulberry32(91377);
  const maskSz = sz - 1;
  const carveGully = (
    startU: number,
    startV: number,
    steps: number,
    baseRadius: number,
    depthMul: number,
    driftSign: number,
    allowBranch: boolean
  ) => {
    let cu = startU;
    let cv = startV;
    const stepV = 1.0 / sz;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const uWrap = ((cu % 1) + 1) % 1;
      const vWrap = ((cv % 1) + 1) % 1;
      // Follow periodic lateral gradient subtly so channels curve organically across strata
      const gradL = samplePeriodic(g16, (uWrap - 0.015 + 1) % 1, vWrap);
      const gradR = samplePeriodic(g16, (uWrap + 0.015) % 1, vWrap);
      cu += (gradL - gradR) * 0.0085 + driftSign * 0.0004 + (erosionRng() - 0.5) * 0.0012;
      cv += stepV * 1.15;

      const cx = uWrap * sz;
      const cy = vWrap * sz;
      // Narrower sharp cut up high, widening into softer alluvial dust fan near end of wash
      const rad = baseRadius * (0.72 + t * 1.15);
      const iRad = Math.ceil(rad * 1.55) + 1;
      const env = Math.sin(Math.min(1, t) * Math.PI);
      const depth = depthMul * (0.35 + env * 0.65);
      const stainAmt = depthMul * (0.28 + t * 0.62);
      const fanAmt = t > 0.55 ? ((t - 0.55) / 0.45) * depthMul : 0.0;

      for (let dy = -1; dy <= 1; dy++) {
        const iy = (Math.floor(cy) + dy) & maskSz;
        const row = iy * sz;
        for (let dx = -iRad; dx <= iRad; dx++) {
          const ix = (Math.floor(cx) + dx) & maskSz;
          const dist = Math.abs(dx) / Math.max(0.6, rad);
          if (dist >= 1.55) continue;
          const idx = row + ix;
          if (dist < 1.0) {
            const prof = 1.0 - dist * dist;
            const gVal = gullyMap[idx] + prof * depth * 0.46;
            gullyMap[idx] = gVal > 1.0 ? 1.0 : gVal;
            const sVal = stainMap[idx] + prof * stainAmt * 0.42;
            stainMap[idx] = sVal > 1.0 ? 1.0 : sVal;
          } else {
            // Subtle raised alluvial dust streak / deposited grit along outer wash banks
            const bank = 1.0 - (dist - 1.0) / 0.55;
            const aVal = alluvialMap[idx] + bank * (0.18 + fanAmt * 0.45);
            alluvialMap[idx] = aVal > 1.0 ? 1.0 : aVal;
          }
          if (fanAmt > 0 && dist < 1.4) {
            const fVal = alluvialMap[idx] + (1.0 - dist / 1.4) * fanAmt * 0.34;
            alluvialMap[idx] = fVal > 1.0 ? 1.0 : fVal;
          }
        }
      }

      if (allowBranch && s > Math.floor(steps * 0.22) && s < Math.floor(steps * 0.68) && erosionRng() < 0.011) {
        carveGully(
          uWrap,
          vWrap,
          Math.floor(steps * (0.32 + erosionRng() * 0.28)),
          baseRadius * 0.65,
          depthMul * 0.72,
          erosionRng() > 0.5 ? 1 : -1,
          false
        );
      }
    }
  };

  const gullyCount = isLight ? 20 : 32;
  for (let i = 0; i < gullyCount; i++) {
    const startU = (i + erosionRng() * 0.7) / gullyCount;
    const startV = erosionRng();
    const len = Math.floor(sz * (0.42 + erosionRng() * 0.48));
    const baseRad = (isLight ? 1.2 : 2.1) + erosionRng() * (isLight ? 1.4 : 2.3);
    carveGully(startU, startV, len, baseRad, 0.72 + erosionRng() * 0.45, erosionRng() > 0.5 ? 1 : -1, true);
  }

  // Cohesive geological desert sandstone palette (no stark white/black zebra stripes!)
  const strataStops: ReadonlyArray<[number, number, number]> = [
    [146, 68, 36],  // rust-red
    [174, 102, 58], // warm sand orange
    [118, 56, 32],  // burnt umber-brown
    [164, 114, 74], // dry sandstone tan
    [138, 60, 34],  // iron oxide rust
    [182, 118, 72], // sun-baked ochre
    [104, 48, 28],  // weathered seam
    [160, 86, 46],  // terracotta orange
  ];

  for (let y = 0; y < sz; y++) {
    const v = y / sz;
    for (let x = 0; x < sz; x++) {
      const u = x / sz;
      const nMacro = samplePeriodic(g8, u, v);
      const nMid = samplePeriodic(g16, u, v);
      const nFine = samplePeriodic(g32, u, v);
      const nGrit = samplePeriodic(g64, u, v);

      // Horizontal bedding planes warped naturally along X so strata flow smoothly
      const warpV = v + (nMacro - 0.5) * 0.055 + (nMid - 0.5) * 0.022;
      const bandCoord = ((warpV * strataStops.length) % strataStops.length + strataStops.length) % strataStops.length;
      const b0 = Math.floor(bandCoord);
      const b1 = (b0 + 1) % strataStops.length;
      const bf = bandCoord - b0;
      const shelf = bf * bf * (3 - 2 * bf);
      // Crisp stepped bedding ledge profile for deeper horizontal rock relief
      const ledgeLip = Math.exp(-Math.pow((bf - 0.14) / 0.09, 2));
      const dustyTop = Math.exp(-Math.pow((bf - 0.24) / 0.18, 2));

      // Rock seam / ledge shadow between pages of stone
      const seamLine = Math.exp(-Math.pow(Math.min(bf, 1 - bf) / 0.13, 2));
      const thinStriation = Math.sin(warpV * Math.PI * 2 * 24.0 + nFine * 2.4) * 0.5 + 0.5;

      // Vertical erosion fractures / cracks + subtle periodic rainwater flute runnels
      const vWarp = u + (nMid - 0.5) * 0.065 + (nFine - 0.5) * 0.028;
      const crackWave1 = Math.abs(Math.sin(vWarp * Math.PI * 2 * 3.0));
      const crackWave2 = Math.abs(Math.sin((vWarp * 7.0 + nMacro * 1.2) * Math.PI));
      const vCrack = Math.min(
        1,
        Math.pow(1 - Math.min(1, crackWave1 * 3.3), 2.1) * 0.65 +
          Math.pow(1 - Math.min(1, crackWave2 * 4.0), 2.3) * 0.45
      );
      const slabEdge = Math.sin(vWarp * Math.PI * 2 * 3.0 + Math.floor(bandCoord) * 1.4) * 0.5 + 0.5;
      const fluteWave = Math.abs(Math.sin((u * 14.0 + (nMacro - 0.5) * 1.4 + (nMid - 0.5) * 0.55) * Math.PI));
      const fluteRunnel = Math.pow(1 - Math.min(1, fluteWave * 2.2), 2.0) * (0.45 + 0.55 * nMacro);

      // Soft multi-pixel sandstone weathering pits
      const pit = Math.max(0, Math.min(1, (0.30 - nFine) * 4.0)) * Math.max(0, Math.min(1, (0.42 - nGrit) * 3.0));

      const idx = y * sz + x;
      const gully = gullyMap[idx];
      const stain = stainMap[idx];
      const alluvial = alluvialMap[idx];

      // Step 2 + Step 11 height field: deep strata ledges, vertical cracks, pits, hydraulic erosion gullies & flutes
      const h =
        0.54 +
        (shelf - 0.5) * 0.24 +
        ledgeLip * 0.14 +
        (thinStriation - 0.5) * 0.10 +
        (slabEdge - 0.5) * 0.14 +
        (nFine - 0.5) * 0.13 +
        (nGrit - 0.5) * 0.08 -
        seamLine * 0.28 -
        vCrack * 0.34 -
        gully * 0.30 -
        fluteRunnel * 0.12 -
        pit * 0.20 +
        alluvial * 0.06;
      cliffH[idx] = Math.max(0, Math.min(1, h));

      const c0 = strataStops[b0];
      const c1 = strataStops[b1];
      let r = c0[0] + (c1[0] - c0[0]) * shelf;
      let g = c0[1] + (c1[1] - c0[1]) * shelf;
      let b = c0[2] + (c1[2] - c0[2]) * shelf;

      // Soft rock grain, dusting & crevice darkening + hydraulic erosion sediment stains & alluvial dust streaks
      const lightMul =
        0.88 +
        thinStriation * 0.13 +
        ledgeLip * 0.07 +
        (nGrit - 0.5) * 0.14 -
        seamLine * 0.22 -
        vCrack * 0.30 -
        pit * 0.18 -
        gully * 0.14;
      r *= lightMul;
      g *= lightMul;
      b *= lightMul;

      // Dark iron-oxide rainwater desert-varnish streaks inside vertical gullies
      const sBlend = Math.min(0.55, stain * 0.52 + fluteRunnel * 0.14);
      r = r * (1 - sBlend) + 68 * sBlend;
      g = g * (1 - sBlend) + 32 * sBlend;
      b = b * (1 - sBlend) + 18 * sBlend;

      // Warm pale-ochre alluvial dust deposits along wash banks and dusty strata shelves
      const dustBlend = Math.min(0.38, alluvial * 0.28 + dustyTop * 0.10 * (1 - stain * 0.6));
      r = r * (1 - dustBlend) + 188 * dustBlend;
      g = g * (1 - dustBlend) + 124 * dustBlend;
      b = b * (1 - dustBlend) + 76 * dustBlend;

      const pi = idx * 4;
      cliffImg.data[pi] = clampByte(r);
      cliffImg.data[pi + 1] = clampByte(g);
      cliffImg.data[pi + 2] = clampByte(b);
      cliffImg.data[pi + 3] = 255;

      // Step 3 cliffRough: dry dusty ledges matte (0.90-0.98), exposed fractured/varnished rock faces tighter (0.72-0.88)
      const dustMask = Math.max(0, Math.min(1, dustyTop * 0.72 + alluvial * 0.58 - stain * 0.45));
      const exposedFace = Math.max(0, Math.min(1, stain * 0.65 + vCrack * 0.4 + ledgeLip * 0.45 + (1 - dustyTop) * 0.35));
      const cliffRoughVal =
        0.84 + dustMask * 0.12 - exposedFace * 0.12 + (nGrit - 0.5) * 0.05;
      const crByte = clampByte(Math.max(0.72, Math.min(0.98, cliffRoughVal)) * 255);
      cliffRImg.data[pi] = crByte;
      cliffRImg.data[pi + 1] = crByte;
      cliffRImg.data[pi + 2] = crByte;
      cliffRImg.data[pi + 3] = 255;

      // Step 4 cliffAo: darken bedding seams, cracks, pits, and hydraulic erosion gullies gently (0.52-1.0)
      const cliffAoVal =
        0.96 -
        seamLine * 0.24 -
        vCrack * 0.28 -
        gully * 0.24 -
        fluteRunnel * 0.10 -
        pit * 0.14 +
        ledgeLip * 0.04;
      const caByte = clampByte(Math.max(0.52, Math.min(1.0, cliffAoVal)) * 255);
      cliffAoImg.data[pi] = caByte;
      cliffAoImg.data[pi + 1] = caByte;
      cliffAoImg.data[pi + 2] = caByte;
      cliffAoImg.data[pi + 3] = 255;
    }
  }
  cliffCtx.putImageData(cliffImg, 0, 0);
  cliffRCtx.putImageData(cliffRImg, 0, 0);
  cliffAoCtx.putImageData(cliffAoImg, 0, 0);
  const cliffNormC = bakeSobelNormal(cliffH, sz, isLight ? 2.4 : 3.4);

  // ── 4. Cracked Pitted Sandstone Boulder Texture ──
  const bldH = new Float32Array(sz * sz);
  const bldC = document.createElement('canvas');
  bldC.width = sz;
  bldC.height = sz;
  const bldCtx = bldC.getContext('2d')!;
  const bldImg = bldCtx.createImageData(sz, sz);

  const bldRC = document.createElement('canvas');
  bldRC.width = sz;
  bldRC.height = sz;
  const bldRCtx = bldRC.getContext('2d')!;
  const bldRImg = bldRCtx.createImageData(sz, sz);

  const bldAoC = document.createElement('canvas');
  bldAoC.width = sz;
  bldAoC.height = sz;
  const bldAoCtx = bldAoC.getContext('2d')!;
  const bldAoImg = bldAoCtx.createImageData(sz, sz);

  for (let y = 0; y < sz; y++) {
    const v = y / sz;
    for (let x = 0; x < sz; x++) {
      const u = x / sz;
      const n1 = samplePeriodic(g8, u, v);
      const n2 = samplePeriodic(g16, u, v);
      const n3 = samplePeriodic(g32, u, v);
      const n4 = samplePeriodic(g64, u, v);

      // Multi-pixel weathered pits instead of harsh 1px noise dots
      const pit = Math.max(0, Math.min(1, (0.28 - n3) * 4.5)) * Math.max(0, Math.min(1, (0.40 - n4) * 3.0));
      const ridge = 1 - Math.abs(n2 * 2 - 1);
      // Primary & secondary angular rock fracture seams
      const crackA = Math.pow(Math.max(0, 1 - Math.abs(n1 * 2 - 1 + (n3 - 0.5) * 0.52) * 5.4), 2.2);
      const crackB = Math.pow(Math.max(0, 1 - Math.abs(n2 * 2 - 1 + (n4 - 0.5) * 0.44) * 6.2), 2.6) * 0.65;
      const crack = Math.min(1, crackA + crackB);
      // Stratified rock chips & shelves
      const strataPhase = (v * 8.0 + n1 * 0.9) * Math.PI * 2;
      const strata = Math.sin(strataPhase) * 0.5 + 0.5;
      const chipStep = Math.pow(Math.max(0, Math.sin(strataPhase + (n2 - 0.5) * 1.6)), 3.0);
      // Narrow smooth cleaved quartz veins hugging fracture planes
      const quartzDist = Math.abs((n1 + n2 * 0.5) - 0.86 + (n3 - 0.5) * 0.14);
      const quartzVein = Math.pow(Math.max(0, 1 - quartzDist * 14.0), 2.2) * (1 - crack * 0.75);

      const idx = y * sz + x;
      // Step 2 deepened fracture seams, pits, and stratified rock chips
      bldH[idx] = Math.max(
        0,
        Math.min(
          1,
          0.54 +
            (ridge - 0.5) * 0.24 +
            (strata - 0.5) * 0.12 +
            chipStep * 0.12 +
            (n3 - 0.5) * 0.15 +
            (n4 - 0.5) * 0.10 -
            pit * 0.34 -
            crack * 0.52 +
            quartzVein * 0.08
        )
      );

      const shade = 0.80 + strata * 0.14 + chipStep * 0.07 + (n4 - 0.5) * 0.15 - pit * 0.24 - crack * 0.40;
      const pi = idx * 4;
      const baseR = (158 + (n1 - 0.5) * 28) * shade;
      const baseG = (92 + (n1 - 0.5) * 20) * shade;
      const baseB = (54 + (n1 - 0.5) * 14) * shade;
      bldImg.data[pi] = clampByte(baseR * (1 - quartzVein * 0.38) + 214 * quartzVein * 0.38);
      bldImg.data[pi + 1] = clampByte(baseG * (1 - quartzVein * 0.38) + 178 * quartzVein * 0.38);
      bldImg.data[pi + 2] = clampByte(baseB * (1 - quartzVein * 0.38) + 142 * quartzVein * 0.38);
      bldImg.data[pi + 3] = 255;

      // Step 3 boulderRough: weathered dry sandstone matte (0.84-0.96), cleaved quartz seams shinier (0.58-0.74)
      const rockRoughVal = Math.max(
        0.84,
        Math.min(0.96, 0.90 + pit * 0.05 + (1 - ridge) * 0.03 - chipStep * 0.04 + (n4 - 0.5) * 0.04)
      );
      const quartzRough = Math.max(0.58, Math.min(0.74, 0.62 + (n4 - 0.5) * 0.08));
      const tQuartz = Math.max(0, Math.min(1, (quartzVein - 0.14) / 0.50));
      const bldRoughVal = rockRoughVal * (1 - tQuartz) + quartzRough * tQuartz;
      const brByte = clampByte(bldRoughVal * 255);
      bldRImg.data[pi] = brByte;
      bldRImg.data[pi + 1] = brByte;
      bldRImg.data[pi + 2] = brByte;
      bldRImg.data[pi + 3] = 255;

      // Step 4 boulderAo: darken deep fracture seams, pits, and strata undercuts gently (0.52-1.0)
      const bldAoVal = 0.96 - crack * 0.38 - pit * 0.20 - (1 - strata) * 0.07 + ridge * 0.04;
      const baByte = clampByte(Math.max(0.52, Math.min(1.0, bldAoVal)) * 255);
      bldAoImg.data[pi] = baByte;
      bldAoImg.data[pi + 1] = baByte;
      bldAoImg.data[pi + 2] = baByte;
      bldAoImg.data[pi + 3] = 255;
    }
  }
  bldCtx.putImageData(bldImg, 0, 0);
  bldRCtx.putImageData(bldRImg, 0, 0);
  bldAoCtx.putImageData(bldAoImg, 0, 0);
  const bldNormC = bakeSobelNormal(bldH, sz, isLight ? 2.6 : 3.8);

  // ── 5. Tattered Red Flag Cloth (ONLY strong red element — rich weave, frayed trailing tear!) ──
  const flagW = 256;
  const flagH = 128;
  const flagC = document.createElement('canvas');
  flagC.width = flagW;
  flagC.height = flagH;
  const fCtx = flagC.getContext('2d')!;
  const fImg = fCtx.createImageData(flagW, flagH);

  const flagAC = document.createElement('canvas');
  flagAC.width = flagW;
  flagAC.height = flagH;
  const faCtx = flagAC.getContext('2d')!;
  const faImg = faCtx.createImageData(flagW, flagH);

  for (let y = 0; y < flagH; y++) {
    const v = y / flagH;
    for (let x = 0; x < flagW; x++) {
      const u = x / flagW; // 0 = pole side, 1 = fluttering tail tip
      const weave = (Math.sin(x * 1.9) * Math.sin(y * 1.9)) * 0.5 + 0.5;
      const grime = samplePeriodic(g16, u * 0.8, v * 0.8);
      const frayEdge =
        0.74 +
        0.16 * Math.sin(v * Math.PI * 3.0 + 0.4) +
        0.09 * Math.sin(v * Math.PI * 9.0 + 1.8) +
        0.06 * Math.cos(v * Math.PI * 17.0);
      // Taper slightly like a classic wasteland pennant
      const taperTop = 0.04 + u * 0.14;
      const taperBot = 0.96 - u * 0.22;
      const inBody = v > taperTop && v < taperBot && u < frayEdge;

      // Occasional tattered wind slits near the tail
      const slit = u > 0.56 && Math.abs(v - 0.48) < 0.032 && u > frayEdge - 0.24;
      const alpha = inBody && !slit ? (u > frayEdge - 0.08 ? 0.82 : 1.0) : 0.0;

      // Rich deep flag crimson-red with sun-faded dusty rust edge wear
      const dustFade = Math.max(0, (u - 0.62) * 1.1) * 0.35 + (1 - v) * 0.08;
      const pi = (y * flagW + x) * 4;
      fImg.data[pi] = clampByte(198 + weave * 20 - grime * 28 + dustFade * 24);
      fImg.data[pi + 1] = clampByte(24 + weave * 8 + dustFade * 36 - grime * 8);
      fImg.data[pi + 2] = clampByte(14 + weave * 4 + dustFade * 16);
      fImg.data[pi + 3] = 255;

      const aByte = clampByte(alpha * 255);
      faImg.data[pi] = aByte;
      faImg.data[pi + 1] = aByte;
      faImg.data[pi + 2] = aByte;
      faImg.data[pi + 3] = 255;
    }
  }
  fCtx.putImageData(fImg, 0, 0);
  faCtx.putImageData(faImg, 0, 0);

  // ── 6. Calm Shallow Stream Normal Map (seamless organic ripples) ──
  const wSz = 256;
  const wH = new Float32Array(wSz * wSz);
  const wg8 = makePeriodicGrid(8, rng);
  const wg16 = makePeriodicGrid(16, rng);
  for (let y = 0; y < wSz; y++) {
    const v = y / wSz;
    for (let x = 0; x < wSz; x++) {
      const u = x / wSz;
      const a = Math.sin((u * 4 + v * 2) * Math.PI * 2) * 0.25;
      const b = Math.cos((u * 3 - v * 5) * Math.PI * 2) * 0.22;
      const c = Math.sin((u * 7 + v * 6) * Math.PI * 2) * 0.14;
      const n1 = samplePeriodic(wg8, u, v);
      const n2 = samplePeriodic(wg16, u, v);
      wH[y * wSz + x] = 0.5 + a * 0.35 + b * 0.32 + c * 0.22 + (n1 - 0.5) * 0.4 + (n2 - 0.5) * 0.22;
    }
  }
  const waterNormC = bakeSobelNormal(wH, wSz, 1.35);

  // ── 7. Soft Canyon Dust Wisp Sprite ──
  const dSz = 256;
  const dC = document.createElement('canvas');
  dC.width = dSz;
  dC.height = dSz;
  const dCtx = dC.getContext('2d')!;
  dCtx.clearRect(0, 0, dSz, dSz);
  for (let i = 0; i < 18; i++) {
    const cx = dSz * (0.28 + rng() * 0.44);
    const cy = dSz * (0.32 + rng() * 0.36);
    const rad = dSz * (0.14 + rng() * 0.22);
    const grad = dCtx.createRadialGradient(cx, cy, rad * 0.08, cx, cy, rad);
    grad.addColorStop(0, `rgba(224,162,106,${0.14 + rng() * 0.08})`);
    grad.addColorStop(0.55, `rgba(210,142,88,${0.08 + rng() * 0.04})`);
    grad.addColorStop(1, 'rgba(200,128,74,0)');
    dCtx.fillStyle = grad;
    dCtx.beginPath();
    dCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    dCtx.fill();
  }

  // ── 8. Weathered Rusted Iron (gantry, signposts, scrap barrels — NO neon, NO cold blue!) ──
  const rC = document.createElement('canvas');
  rC.width = 256;
  rC.height = 256;
  const rCtx = rC.getContext('2d')!;
  rCtx.fillStyle = '#3c2519';
  rCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const px = rng() * 256;
    const py = rng() * 256;
    const w = 2 + rng() * 14;
    const h = 2 + rng() * 18;
    rCtx.fillStyle =
      rng() > 0.52
        ? `rgba(138,62,28,${0.18 + rng() * 0.34})`
        : rng() > 0.2
          ? `rgba(48,28,18,${0.2 + rng() * 0.35})`
          : `rgba(196,124,74,${0.1 + rng() * 0.16})`;
    rCtx.fillRect(px, py, w, h);
  }

  // ── 9. Tattered MDX Start/Finish Canyon Banner ──
  const bC = document.createElement('canvas');
  bC.width = 512;
  bC.height = 128;
  const bCtx = bC.getContext('2d')!;
  bCtx.clearRect(0, 0, 512, 128);
  bCtx.fillStyle = '#24140d';
  bCtx.fillRect(0, 0, 512, 128);
  // Warm crimson-rust top & bottom stripes
  bCtx.fillStyle = '#b82814';
  bCtx.fillRect(0, 0, 512, 16);
  bCtx.fillRect(0, 108, 512, 20);
  // Bold weathered stencil "MDX"
  bCtx.fillStyle = '#f2d9b8';
  bCtx.font = '900 78px "Barlow Condensed", "Impact", sans-serif';
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';
  bCtx.fillText('MDX', 256, 66);
  // Subtle distressed sand grime
  for (let i = 0; i < 240; i++) {
    bCtx.fillStyle = rng() > 0.45 ? 'rgba(182,114,62,0.28)' : 'rgba(22,12,8,0.28)';
    bCtx.fillRect(rng() * 512, rng() * 128, 3 + rng() * 14, 2 + rng() * 7);
  }
  // Tattered bottom rips
  bCtx.globalCompositeOperation = 'destination-out';
  for (let x = 0; x < 512; x += 18) {
    const ch = 6 + rng() * 28;
    bCtx.beginPath();
    bCtx.moveTo(x - 2, 128);
    bCtx.lineTo(x + 7 + rng() * 6, 128 - ch);
    bCtx.lineTo(x + 18, 128);
    bCtx.closePath();
    bCtx.fill();
  }
  bCtx.globalCompositeOperation = 'source-over';

  // ── 10. Warm Rust & Sand Corner Chevron Marker (replaces lunar yellow-black sci-fi sign) ──
  const chC = document.createElement('canvas');
  chC.width = 256;
  chC.height = 192;
  const chCtx = chC.getContext('2d')!;
  chCtx.fillStyle = '#2d1a11';
  chCtx.fillRect(0, 0, 256, 192);
  chCtx.fillStyle = '#d96b27';
  for (const ox of [-20, 102]) {
    chCtx.beginPath();
    chCtx.moveTo(ox, 16);
    chCtx.lineTo(ox + 68, 16);
    chCtx.lineTo(ox + 144, 96);
    chCtx.lineTo(ox + 68, 176);
    chCtx.lineTo(ox, 176);
    chCtx.lineTo(ox + 76, 96);
    chCtx.closePath();
    chCtx.fill();
  }
  chCtx.strokeStyle = '#e7c39a';
  chCtx.lineWidth = 6;
  chCtx.strokeRect(5, 5, 246, 182);
  for (let i = 0; i < 320; i++) {
    chCtx.fillStyle = rng() > 0.5 ? 'rgba(42,20,10,0.34)' : 'rgba(184,116,66,0.22)';
    chCtx.fillRect(rng() * 256, rng() * 192, 2 + rng() * 8, 2 + rng() * 6);
  }

  return {
    sandAlbedo: makeTex(sandC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    sandNormal: makeTex(sandNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    sandRough: makeTex(roughC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    sandAo: makeTex(sandAoC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, 0),
    roadAlbedo: makeTex(roadC, true, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list),
    roadNormal: makeTex(roadNormC, false, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list),
    roadRough: makeTex(roadRC, false, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list),
    roadAo: makeTex(roadAoC, false, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list, 0),
    cliffAlbedo: makeTex(cliffC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    cliffNormal: makeTex(cliffNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    cliffRough: makeTex(cliffRC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    cliffAo: makeTex(cliffAoC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, 0),
    boulderAlbedo: makeTex(bldC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    boulderNormal: makeTex(bldNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    boulderRough: makeTex(bldRC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    boulderAo: makeTex(bldAoC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, 0),
    flagAlbedo: makeTex(flagC, true, anisotropy, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list),
    flagAlpha: makeTex(flagAC, false, anisotropy, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list),
    waterNormal: makeTex(waterNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    dustWisp: makeTex(dC, true, 1, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list),
    rustedIron: makeTex(rC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    bannerTex: makeTex(bC, true, anisotropy, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list),
    chevronTex: makeTex(chC, true, anisotropy, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list),
    dispose() {
      for (const t of list) t.dispose();
    },
  };
}
