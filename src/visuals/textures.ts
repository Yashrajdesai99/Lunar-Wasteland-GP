import * as THREE from 'three';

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

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixHexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  const n = parseInt(clean.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

interface PeriodicGrid {
  cells: number;
  mask: number;
  g: Float32Array;
}

function makeGrid(cells: number, rng: () => number): PeriodicGrid {
  // cells should be power-of-two for fast bitmask wrapping
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  return { cells, mask: cells - 1, g };
}

function samplePeriodic(grid: PeriodicGrid, u: number, v: number): number {
  const n = grid.cells;
  const mask = grid.mask;
  const x = u * n;
  const y = v * n;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const x0 = ix & mask;
  const y0 = iy & mask;
  const x1 = (x0 + 1) & mask;
  const y1 = (y0 + 1) & mask;
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const row0 = y0 * n;
  const row1 = y1 * n;
  const a = grid.g[row0 + x0];
  const b = grid.g[row0 + x1];
  const c = grid.g[row1 + x0];
  const d = grid.g[row1 + x1];
  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sy;
}

// Fast 3D hash-based value noise for seamless equirectangular sphere synthesis
function hash3(ix: number, iy: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) * (1 / 4294967296);
}

function vnoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);
  const nx00 = n000 + (n100 - n000) * sx;
  const nx10 = n010 + (n110 - n010) * sx;
  const nx01 = n001 + (n101 - n001) * sx;
  const nx11 = n011 + (n111 - n011) * sx;
  const nxy0 = nx00 + (nx10 - nx00) * sy;
  const nxy1 = nx01 + (nx11 - nx01) * sy;
  return nxy0 + (nxy1 - nxy0) * sz;
}

function fbm3(x: number, y: number, z: number, octaves: number): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    val += vnoise3(x * freq, y * freq, z * freq) * amp;
    norm += amp;
    freq *= 2.09;
    amp *= 0.5;
  }
  return val / norm;
}

function ridged3(x: number, y: number, z: number, octaves: number): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(vnoise3(x * freq, y * freq, z * freq) * 2 - 1);
    val += n * n * amp;
    norm += amp;
    freq *= 2.13;
    amp *= 0.48;
  }
  return val / norm;
}

function bakeSobelNormalFromHeight(
  height: Float32Array,
  size: number,
  strength: number,
  wrapX = true,
  wrapY = true
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const mask = size - 1;
  const isPow2 = (size & mask) === 0;

  const at = (x: number, y: number): number => {
    let sx = x;
    let sy = y;
    if (wrapX) {
      sx = isPow2 ? x & mask : (x + size) % size;
    } else {
      sx = x < 0 ? 0 : x >= size ? size - 1 : x;
    }
    if (wrapY) {
      sy = isPow2 ? y & mask : (y + size) % size;
    } else {
      sy = y < 0 ? 0 : y >= size ? size - 1 : y;
    }
    return height[sy * size + sx];
  };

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

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);
      let nx = -dX * strength;
      let ny = -dY * strength;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      const nzz = nz * inv;

      d[pi] = clampByte((nx * 0.5 + 0.5) * 255);
      d[pi + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      d[pi + 2] = clampByte((nzz * 0.5 + 0.5) * 255);
      d[pi + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function rotateAroundAxis(
  vx: number,
  vy: number,
  vz: number,
  ax: number,
  ay: number,
  az: number,
  angle: number
): [number, number, number] {
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const dot = ax * vx + ay * vy + az * vz;
  const cx = ay * vz - az * vy;
  const cy = az * vx - ax * vz;
  const cz = ax * vy - ay * vx;
  return [
    vx * cosA + cx * sinA + ax * dot * (1 - cosA),
    vy * cosA + cy * sinA + ay * dot * (1 - cosA),
    vz * cosA + cz * sinA + az * dot * (1 - cosA),
  ];
}

function createConfiguredTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  anisotropy: number,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  repeatX = 1,
  repeatY = 1,
  disposables?: THREE.Texture[]
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  if (disposables) disposables.push(tex);
  return tex;
}

export interface ProceduralTexturePack {
  regolithMap: THREE.CanvasTexture;
  regolithNormal: THREE.CanvasTexture;
  regolithRoughness: THREE.CanvasTexture;
  regolithBump: THREE.CanvasTexture;
  trackMap: THREE.CanvasTexture;
  trackBump: THREE.CanvasTexture;
  earthMap: THREE.CanvasTexture;
  earthCloudMap: THREE.CanvasTexture;
  dustSprite: THREE.CanvasTexture;
  tireTrackMap: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  rustPlateMap: THREE.CanvasTexture;
  rustNormal: THREE.CanvasTexture;
  rustRoughness: THREE.CanvasTexture;
  rustMetalness: THREE.CanvasTexture;
  rustAO: THREE.CanvasTexture;
  rustBump: THREE.CanvasTexture;
  paintWearMap: THREE.CanvasTexture;
  paintWearNormal: THREE.CanvasTexture;
  paintWearRoughness: THREE.CanvasTexture;
  paintWearMetalness: THREE.CanvasTexture;
  paintWearAO: THREE.CanvasTexture;
  burntExhaustMap: THREE.CanvasTexture;
  burntExhaustRoughness: THREE.CanvasTexture;
  burntExhaustMetalness: THREE.CanvasTexture;
  burntExhaustBump: THREE.CanvasTexture;
  oilStainDecal: THREE.CanvasTexture;
  trimSheetMap?: THREE.CanvasTexture;
  trimSheetNormal?: THREE.CanvasTexture;
  trimSheetRoughness?: THREE.CanvasTexture;
  trimSheetMetalness?: THREE.CanvasTexture;
  colonyLightmap?: THREE.CanvasTexture;
  warFlagMap: (accentHex: string) => THREE.CanvasTexture;
  colonySignMap: (label: string, accentHex?: string) => THREE.CanvasTexture;
  carNumberDecal: (num: string, bgHex: string, accentHex: string) => {
    map: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
  };
  dispose: () => void;
}

export function createProceduralTextures(
  maxAnisotropy = 4,
  compact = false
): ProceduralTexturePack {
  const disposables: THREE.Texture[] = [];
  const aniso = Math.min(16, Math.max(1, maxAnisotropy));

  // ---------------------------------------------------------------------------
  // 1. SEAMLESS LUNAR REGOLITH PBR SUITE (1024x1024 desktop / 512x512 compact)
  //    Multi-scale overlapping craters + bright ejecta rays + crisp rille shadows
  //    + micro-basalt breccia fragments + high dusty roughness vs glassy glints
  // ---------------------------------------------------------------------------
  const REG_SIZE = compact ? 512 : 1024;
  const REG_MASK = REG_SIZE - 1;
  const regLen = REG_SIZE * REG_SIZE;
  const regHeight = new Float32Array(regLen);
  const regBasalt = new Float32Array(regLen);
  const regEjecta = new Float32Array(regLen);
  const regGlass = new Float32Array(regLen);
  const rng = mulberry32(4207);

  const g8 = makeGrid(8, rng);
  const g16 = makeGrid(16, rng);
  const g32 = makeGrid(32, rng);
  const g64 = makeGrid(64, rng);
  const g128 = makeGrid(128, rng);
  const g256 = makeGrid(256, rng);
  const b8 = makeGrid(8, rng);
  const b16 = makeGrid(16, rng);
  const b64 = makeGrid(64, rng);

  // Base multi-octave regolith terrain, wind-raked dust undulations & basaltic mare veins
  for (let y = 0; y < REG_SIZE; y++) {
    const v = y / REG_SIZE;
    const rowOff = y * REG_SIZE;
    for (let x = 0; x < REG_SIZE; x++) {
      const u = x / REG_SIZE;
      const idx = rowOff + x;

      const warpU = samplePeriodic(g8, u, v) * 0.08;
      const warpV = samplePeriodic(g8, u + 0.37, v + 0.61) * 0.08;

      const n8 = samplePeriodic(g8, u + warpU, v + warpV);
      const n16 = samplePeriodic(g16, u, v);
      const n32 = samplePeriodic(g32, u, v);
      const n64 = samplePeriodic(g64, u, v);
      const n128 = samplePeriodic(g128, u, v);
      const n256 = samplePeriodic(g256, u, v);

      const ripple =
        Math.sin((v * 10 + u * 2 + n8 * 1.15) * Math.PI * 2) * 0.032 +
        Math.sin((v * 22 - u * 4 + n16 * 0.65) * Math.PI * 2) * 0.015;

      // Subtle rille fractures (carved sharp sinuous valleys)
      const rilleWave = Math.abs(samplePeriodic(b8, u + warpU * 1.4, v + warpV * 1.4) - 0.5);
      const rilleCut = rilleWave < 0.026 ? (1 - rilleWave / 0.026) * 0.14 : 0;

      const grain = rng();
      let h =
        0.52 +
        (n8 - 0.5) * 0.22 +
        (n16 - 0.5) * 0.15 +
        (n32 - 0.5) * 0.11 +
        (n64 - 0.5) * 0.075 +
        (n128 - 0.5) * 0.05 +
        (n256 - 0.5) * 0.036 +
        ripple -
        rilleCut * rilleCut * 5.0 +
        (grain - 0.5) * 0.044;

      // Scattered tiny glassy micrometeorite agglutinates & sharp grit flecks
      if (grain > 0.9965) {
        h += 0.18;
        regGlass[idx] = 0.8 + (grain - 0.9965) * 55;
      } else if (grain > 0.985 && n64 > 0.56) {
        regGlass[idx] = 0.45 * rng();
      }

      regHeight[idx] = h;
      regBasalt[idx] =
        samplePeriodic(b8, u, v) * 0.46 +
        samplePeriodic(b16, u + 0.2, v + 0.5) * 0.34 +
        samplePeriodic(b64, u, v) * 0.2;
    }
  }

  // Stamp sharp overlapping multi-scale impact craters directly via wrapped bounding boxes (fast O(r^2)!)
  const craterCount = 195;
  for (let i = 0; i < craterCount; i++) {
    const tier = i < 10 ? 0 : i < 48 ? 1 : 2;
    const cu = rng();
    const cv = rng();
    const cx = cu * REG_SIZE;
    const cy = cv * REG_SIZE;
    const radPx =
      tier === 0
        ? (0.058 + rng() * 0.056) * REG_SIZE
        : tier === 1
          ? (0.022 + rng() * 0.03) * REG_SIZE
          : (0.006 + rng() * 0.015) * REG_SIZE;
    const depth =
      tier === 0 ? 0.32 + rng() * 0.16 : tier === 1 ? 0.2 + rng() * 0.14 : 0.12 + rng() * 0.12;
    const asym = rng() * Math.PI * 2;
    const rayCount = tier === 0 ? 7 + Math.floor(rng() * 6) : tier === 1 ? 5 + Math.floor(rng() * 4) : 0;
    const fresh = tier <= 1 && rng() > 0.35;
    const boundMult = fresh ? 2.65 : 1.75;
    const maxR = Math.ceil(radPx * boundMult);
    const invRad = 1 / radPx;

    for (let dy = -maxR; dy <= maxR; dy++) {
      const py = (Math.floor(cy) + dy) & REG_MASK;
      const rowOff = py * REG_SIZE;
      const fy = dy + (Math.floor(cy) - cy);
      for (let dx = -maxR; dx <= maxR; dx++) {
        const fx = dx + (Math.floor(cx) - cx);
        const dist = Math.hypot(fx, fy) * invRad;
        if (dist >= boundMult) continue;

        const px = (Math.floor(cx) + dx) & REG_MASK;
        const idx = rowOff + px;
        const ang = Math.atan2(fy, fx);
        const erode = 0.8 + 0.14 * Math.sin(ang * 5 + asym) + 0.06 * Math.sin(ang * 11 - asym * 1.7);

        if (dist < 0.86) {
          const nd = dist / 0.86;
          // Sharper flat-bottomed lunar bowl with terraced inner wall on large craters
          const bowl = tier === 0 ? 1 - Math.pow(nd, 2.6) : 1 - nd * nd;
          regHeight[idx] -= bowl * depth * (0.76 + (tier === 0 ? 0.08 * Math.sin(nd * 12) : 0));
          // Dark basaltic floor exposure inside deep impacts
          if (tier <= 1 && nd < 0.62) {
            regBasalt[idx] = Math.min(1, regBasalt[idx] + (1 - nd / 0.62) * 0.24);
          }
          // Occasional central rebound peak on largest craters
          if (tier === 0 && nd < 0.22) {
            regHeight[idx] += (1 - nd / 0.22) * (1 - nd / 0.22) * depth * 0.34;
          }
        }

        // Sharp raised crater rim crest right around dist = 1.0
        if (dist > 0.7 && dist < 1.55) {
          const rimEnv = Math.exp(-Math.pow((dist - 0.99) / 0.17, 2));
          regHeight[idx] += rimEnv * depth * 0.48 * erode;
          if (fresh) {
            regEjecta[idx] = Math.min(1, regEjecta[idx] + rimEnv * 0.56);
          }
        }

        // Bright radiating ejecta streaks around fresh impacts
        if (fresh && rayCount > 0 && dist >= 0.92 && dist < boundMult) {
          const rayHarmonic =
            Math.pow(Math.max(0, Math.sin(ang * rayCount + asym)), 6) * 0.72 +
            Math.pow(Math.max(0, Math.sin(ang * (rayCount * 2 - 1) - asym * 0.8)), 8) * 0.48;
          const falloff = (1 - (dist - 0.92) / (boundMult - 0.92));
          const rayVal = rayHarmonic * falloff * falloff * (tier === 0 ? 0.65 : 0.42);
          if (rayVal > 0.01) {
            regEjecta[idx] = Math.min(1, regEjecta[idx] + rayVal);
            regHeight[idx] += rayVal * 0.04;
          }
        }
      }
    }
  }

  // Stamp angular micro-basalt breccia rock fragments & pale highland clasts (toroidal!)
  const brecciaCount = 620;
  for (let i = 0; i < brecciaCount; i++) {
    const cx = rng() * REG_SIZE;
    const cy = rng() * REG_SIZE;
    const rx = 2.0 + Math.pow(rng(), 2.2) * 10.5;
    const ry = rx * (0.52 + rng() * 0.68);
    const rot = rng() * Math.PI * 2;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    const isDarkBasalt = rng() < 0.66;
    const maxR = Math.ceil(Math.max(rx, ry) + 2);
    const facets = 3 + Math.floor(rng() * 4);
    const phase = rng() * Math.PI * 2;

    for (let dy = -maxR; dy <= maxR; dy++) {
      const py = (Math.floor(cy) + dy) & REG_MASK;
      const rowOff = py * REG_SIZE;
      for (let dx = -maxR; dx <= maxR; dx++) {
        const lx = (dx * cosR - dy * sinR) / rx;
        const ly = (dx * sinR + dy * cosR) / ry;
        const ang = Math.atan2(ly, lx);
        const poly = 0.84 + 0.16 * Math.cos(ang * facets + phase);
        const d = Math.hypot(lx, ly) / poly;
        if (d > 1.0) continue;

        const px = (Math.floor(cx) + dx) & REG_MASK;
        const idx = rowOff + px;
        const bevel = clamp01((1 - d) * 2.8);
        const slabH = (0.14 + 0.08 * Math.sin(lx * 2.2 + phase)) * bevel;
        regHeight[idx] += slabH;
        if (isDarkBasalt) {
          regBasalt[idx] = Math.min(1, regBasalt[idx] + bevel * 0.68);
          if (d < 0.82 && rng() > 0.72) {
            regGlass[idx] = Math.max(regGlass[idx], 0.55 + rng() * 0.35);
          }
        } else {
          regEjecta[idx] = Math.min(1, regEjecta[idx] + bevel * 0.42);
        }
      }
    }
  }

  for (let i = 0; i < regLen; i++) {
    regHeight[i] = clamp01(regHeight[i]);
  }

  // Build Albedo, Roughness & Bump maps from unified toroidal heightfield
  const [regCanvas, rctx] = makeCanvas(REG_SIZE, REG_SIZE);
  const albedoImg = rctx.createImageData(REG_SIZE, REG_SIZE);
  const [regRoughCanvas, rrctx] = makeCanvas(REG_SIZE, REG_SIZE);
  const roughImg = rrctx.createImageData(REG_SIZE, REG_SIZE);
  const [regBumpCanvas, rbctx] = makeCanvas(REG_SIZE, REG_SIZE);
  const bumpImg = rbctx.createImageData(REG_SIZE, REG_SIZE);

  const aData = albedoImg.data;
  const rData = roughImg.data;
  const bData = bumpImg.data;

  for (let y = 0; y < REG_SIZE; y++) {
    const rowOff = y * REG_SIZE;
    const upOff = ((y - 1) & REG_MASK) * REG_SIZE;
    const dnOff = ((y + 1) & REG_MASK) * REG_SIZE;
    for (let x = 0; x < REG_SIZE; x++) {
      const idx = rowOff + x;
      const pi = idx * 4;
      const h = regHeight[idx];
      const bn = regBasalt[idx];
      const ej = regEjecta[idx];
      const gl = regGlass[idx];

      const l = regHeight[rowOff + ((x - 1) & REG_MASK)];
      const r = regHeight[rowOff + ((x + 1) & REG_MASK)];
      const t = regHeight[upOff + x];
      const b = regHeight[dnOff + x];

      // Crisp micro-cavity / rille shadowing baked subtly into albedo
      const laplacian = (l + r + t + b) * 0.25 - h;
      const cavity = Math.max(-0.26, Math.min(0.22, -laplacian * 3.4));
      const slope = Math.hypot(r - l, b - t);

      // Harmonized Apollo 17 dusty highland regolith vs weathered slate basalt (eliminates polka-dot contrast!)
      const basaltMask = smoothstep(0.46, 0.88, bn);
      const baseR = lerp(168, 114, basaltMask);
      const baseG = lerp(160, 108, basaltMask);
      const baseB = lerp(146, 102, basaltMask);

      // Soft dusty ejecta brightening without harsh blinding snow blotches
      const ejectaMix = clamp01(ej * 0.30);
      const mixR = lerp(baseR, 198, ejectaMix);
      const mixG = lerp(baseG, 190, ejectaMix);
      const mixB = lerp(baseB, 174, ejectaMix);

      const shade = Math.max(0.78, Math.min(1.08, 0.89 + h * 0.16 + cavity * 0.45));
      aData[pi] = clampByte(mixR * shade);
      aData[pi + 1] = clampByte(mixG * shade);
      aData[pi + 2] = clampByte(mixB * shade);
      aData[pi + 3] = 255;

      // Realistic dusty high roughness (0.85–0.98) vs tiny glassy micrometeorite glints (0.45–0.60)
      let roughVal = 0.965 - basaltMask * 0.1 - Math.min(0.06, slope * 0.9) - ejectaMix * 0.04;
      roughVal = Math.max(0.84, Math.min(0.985, roughVal));
      if (gl > 0.01) {
        const glintRough = lerp(0.6, 0.45, clamp01(gl));
        roughVal = lerp(roughVal, glintRough, clamp01(gl));
      }
      const rByte = clampByte(roughVal * 255);
      rData[pi] = rByte;
      rData[pi + 1] = rByte;
      rData[pi + 2] = rByte;
      rData[pi + 3] = 255;

      const bByte = clampByte(h * 255);
      bData[pi] = bByte;
      bData[pi + 1] = bByte;
      bData[pi + 2] = bByte;
      bData[pi + 3] = 255;
    }
  }
  rctx.putImageData(albedoImg, 0, 0);
  rrctx.putImageData(roughImg, 0, 0);
  rbctx.putImageData(bumpImg, 0, 0);

  // Balanced grazing-sunlight normal relief (silky crater rims instead of harsh black/white noise!)
  const regNormCanvas = bakeSobelNormalFromHeight(regHeight, REG_SIZE, 3.4, true, true);

  const regolithMap = createConfiguredTexture(
    regCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    36,
    36,
    disposables
  );
  const regolithNormal = createConfiguredTexture(
    regNormCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    36,
    36,
    disposables
  );
  const regolithRoughness = createConfiguredTexture(
    regRoughCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    36,
    36,
    disposables
  );
  const regolithBump = createConfiguredTexture(
    regBumpCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    36,
    36,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 2. TRACK SURFACE (1024x1024, alpha-feathered X margins, seamless Y repeat)
  //    Deep dual-rutted compacted lunar tarmac/regolith tire grooves + aggregate
  //    + oil drips + heat-scorched boost-strip burns + weathered bone/cadmium dashes
  // ---------------------------------------------------------------------------
  const TR_SIZE = compact ? 512 : 1024;
  const trRng = mulberry32(6143);
  const tg8 = makeGrid(8, trRng);
  const tg16 = makeGrid(16, trRng);
  const tg64 = makeGrid(64, trRng);
  const tg128 = makeGrid(128, trRng);

  const [trCanvas, tctx] = makeCanvas(TR_SIZE, TR_SIZE);
  const [trBumpCanvas, tbctx] = makeCanvas(TR_SIZE, TR_SIZE);
  const trImg = tctx.createImageData(TR_SIZE, TR_SIZE);
  const trBImg = tbctx.createImageData(TR_SIZE, TR_SIZE);
  const tData = trImg.data;
  const tbData = trBImg.data;

  // Dual-lane rut definitions (2 main wheel-pair grooves + slight crossover ruts)
  const ruts = [
    { cx: 0.255, w: 0.068, phase: 0.4, depth: 0.78, scorch: 0.85 },
    { cx: 0.365, w: 0.056, phase: 1.9, depth: 0.62, scorch: 0.55 },
    { cx: 0.635, w: 0.056, phase: 3.1, depth: 0.62, scorch: 0.55 },
    { cx: 0.745, w: 0.068, phase: 4.6, depth: 0.8, scorch: 0.88 },
  ];

  for (let y = 0; y < TR_SIZE; y++) {
    const v = y / TR_SIZE;
    const tY = v * Math.PI * 2;
    const rowOff = y * TR_SIZE;

    // Precompute per-row periodic rut centers
    const rcx0 = ruts[0].cx + Math.sin(tY * 2 + ruts[0].phase) * 0.011 + Math.cos(tY * 3 - 0.4) * 0.004;
    const rcx1 = ruts[1].cx + Math.sin(tY * 2 + ruts[1].phase) * 0.009 + Math.cos(tY * 4 + 0.8) * 0.004;
    const rcx2 = ruts[2].cx + Math.sin(tY * 2 + ruts[2].phase) * 0.009 + Math.cos(tY * 4 - 1.1) * 0.004;
    const rcx3 = ruts[3].cx + Math.sin(tY * 2 + ruts[3].phase) * 0.011 + Math.cos(tY * 3 + 1.5) * 0.004;
    const rcxArr = [rcx0, rcx1, rcx2, rcx3];

    // Periodic dashed racing lines (4 dashes per tile center, 8 hazard dashes per edge)
    const centerDashPhase = (v * 4) % 1;
    const inCenterDashY = centerDashPhase > 0.14 && centerDashPhase < 0.62;
    const edgeDashPhase = (v * 8) % 1;
    const inEdgeDashY = edgeDashPhase > 0.12 && edgeDashPhase < 0.66;

    // Occasional heat-scorched boost-strip tire burn zones along Y
    const scorchBand = smoothstep(0.62, 0.9, Math.sin(tY * 2 - 0.6) * 0.5 + 0.5);

    for (let x = 0; x < TR_SIZE; x++) {
      const u = x / TR_SIZE;
      const pi = (rowOff + x) * 4;

      const n8 = samplePeriodic(tg8, u, v);
      const n16 = samplePeriodic(tg16, u, v);
      const n64 = samplePeriodic(tg64, u, v);
      const n128 = samplePeriodic(tg128, u, v);
      const grit = trRng();

      // Compacted lunar tarmac/basalt racing surface blending to dusty ochre shoulders
      const edgeDist = Math.abs(u - 0.5) * 2; // 0 center, 1 outer margin
      const roadCore = 1 - smoothstep(0.58, 0.88, edgeDist);
      const windRipple =
        Math.sin((v * 20 + u * 2.5 + n8 * 0.9) * Math.PI * 2) * 0.5 + 0.5;

      // Base compacted basalt-ash tarmac vs bone-dust shoulder
      let r = lerp(188, 126, roadCore);
      let g = lerp(176, 118, roadCore);
      let b = lerp(156, 108, roadCore);
      let h = 0.52 + (windRipple - 0.5) * (1 - roadCore * 0.6) * 0.14;

      // Gritty lunar aggregate speckle & pebbles
      const agg = (n64 - 0.5) * 0.34 + (n128 - 0.5) * 0.28 + (grit - 0.5) * 0.22;
      r += agg * 64;
      g += agg * 60;
      b += agg * 54;
      h += agg * 0.24;

      // Sparse sharp dark basalt chips on compacted tarmac
      if (grit > 0.985 && roadCore > 0.2) {
        r -= 46;
        g -= 44;
        b -= 40;
        h += 0.14;
      } else if (grit < 0.012) {
        r += 34;
        g += 30;
        b += 24;
        h += 0.09;
      }

      // Carve deep dual-rutted tire grooves with raised berms & chevron lug imprints
      let rutDarken = 0;
      let scorchFactor = 0;
      for (let k = 0; k < 4; k++) {
        const rd = ruts[k];
        const du = u - rcxArr[k];
        const ad = Math.abs(du) / rd.w;
        if (ad < 1.25) {
          if (ad < 0.72) {
            // Deep recessed compacted trough
            const trough = 1 - (ad / 0.72) * (ad / 0.72);
            const chev = Math.sin((v * 88 + Math.abs(du) * 140) * Math.PI * 2);
            const lug = chev > 0.15 ? 1 : 0;
            h -= trough * (0.28 + lug * 0.14) * rd.depth;
            rutDarken = Math.max(rutDarken, trough * rd.depth * (0.68 + lug * 0.18));
            scorchFactor = Math.max(scorchFactor, trough * scorchBand * rd.scorch);
          } else {
            // Raised pushed-out bone-regolith dust berm along both groove rims
            const berm = Math.exp(-Math.pow((ad - 0.9) / 0.18, 2));
            h += berm * 0.2 * rd.depth;
            r += berm * 36;
            g += berm * 32;
            b += berm * 24;
          }
        }
      }

      // Darken carved ruts & add charred boost-strip rubber scorch burns
      if (rutDarken > 0) {
        const dm = clamp01(rutDarken);
        r = lerp(r, 46, dm * 0.72);
        g = lerp(g, 40, dm * 0.72);
        b = lerp(b, 35, dm * 0.72);
      }
      if (scorchFactor > 0.02) {
        const sf = clamp01(scorchFactor * (0.65 + n64 * 0.55));
        r = lerp(r, 22, sf * 0.68);
        g = lerp(g, 16, sf * 0.68);
        b = lerp(b, 12, sf * 0.68);
      }

      // Subtle weathered center bone dashes (#EFE6D4) worn heavily by dust & grit
      if (inCenterDashY && Math.abs(u - 0.5) < 0.0115) {
        const wear = smoothstep(0.28, 0.72, n16 * 0.55 + n64 * 0.45);
        const edgeChip = 1 - smoothstep(0.008, 0.0115, Math.abs(u - 0.5));
        const paint = edgeChip * (1 - wear * 0.62) * 0.78;
        r = lerp(r, 238, paint);
        g = lerp(g, 228, paint);
        b = lerp(b, 206, paint);
        h += paint * 0.03;
      }

      // Crisp high-visibility motorsport apex rumble curbing & weathered Cadmium edge guide!
      const nearLeftEdge = Math.abs(u - 0.165) < 0.022;
      const nearRightEdge = Math.abs(u - 0.835) < 0.022;
      if (nearLeftEdge || nearRightEdge) {
        const distE = nearLeftEdge ? Math.abs(u - 0.165) : Math.abs(u - 0.835);
        const dustCover = smoothstep(0.45, 0.90, n8 * 0.45 + n16 * 0.35 + n64 * 0.2);
        const stripe = 1 - smoothstep(0.017, 0.022, distE);
        const paint = stripe * (1 - dustCover * 0.42) * 0.92;
        if (inEdgeDashY) {
          // Vivid weathered Cadmium/Amber motorsport edge strip
          r = lerp(r, 250, paint);
          g = lerp(g, 196, paint);
          b = lerp(b, 20, paint);
        } else {
          // Alternating Bone/Rust curb segment for blistering sense of speed
          r = lerp(r, 188, paint * 0.65);
          g = lerp(g, 82, paint * 0.65);
          b = lerp(b, 38, paint * 0.65);
        }
        h += paint * 0.045;
      }

      // Fine hairline surface cracks in compacted tarmac
      const crackField = Math.abs(samplePeriodic(tg16, u * 1.0 + n8 * 0.12, v * 1.0) - 0.5);
      if (roadCore > 0.35 && crackField < 0.008) {
        const cf = (1 - crackField / 0.008) * 0.45;
        r *= 1 - cf * 0.6;
        g *= 1 - cf * 0.6;
        b *= 1 - cf * 0.6;
        h -= cf * 0.2;
      }

      // Drifting pale wind-blown sand tongues spilling over shoulders (breaks straight edge!)
      const driftEdge = 0.72 + (n8 - 0.5) * 0.2 + (n16 - 0.5) * 0.1;
      const driftMask = smoothstep(driftEdge, driftEdge + 0.14, edgeDist);
      if (driftMask > 0) {
        r = lerp(r, 204, driftMask * 0.68);
        g = lerp(g, 194, driftMask * 0.68);
        b = lerp(b, 174, driftMask * 0.68);
        h = lerp(h, 0.58, driftMask * 0.4);
      }

      // Organic wavy alpha feather along far outer margins so road melts invisibly into Moon terrain
      const fadeThreshold = 0.77 + (n8 - 0.5) * 0.08 + (n16 - 0.5) * 0.035;
      const alpha = 1 - smoothstep(fadeThreshold, 0.99, edgeDist);

      tData[pi] = clampByte(r);
      tData[pi + 1] = clampByte(g);
      tData[pi + 2] = clampByte(b);
      tData[pi + 3] = clampByte(alpha * 255);

      const bByte = clampByte(clamp01(h) * 255);
      tbData[pi] = bByte;
      tbData[pi + 1] = bByte;
      tbData[pi + 2] = bByte;
      tbData[pi + 3] = 255;
    }
  }
  tctx.putImageData(trImg, 0, 0);
  tbctx.putImageData(trBImg, 0, 0);

  // Stamp sharp oil drips & dark coolant splatter near center lane (wrapped toroidally in Y!)
  for (let i = 0; i < 42; i++) {
    const ox = TR_SIZE * (0.34 + trRng() * 0.32);
    const oy = trRng() * TR_SIZE;
    const rad = 5 + trRng() * 14;
    const streak = 24 + trRng() * 96;
    for (const wy of [oy, oy - TR_SIZE, oy + TR_SIZE]) {
      if (wy < -streak - rad || wy > TR_SIZE + streak + rad) continue;
      const og = tctx.createLinearGradient(ox, wy - rad * 0.5, ox, wy + streak);
      og.addColorStop(0, 'rgba(18, 12, 8, 0.72)');
      og.addColorStop(0.28, 'rgba(26, 18, 12, 0.45)');
      og.addColorStop(1, 'rgba(26, 18, 12, 0)');
      tctx.fillStyle = og;
      tctx.beginPath();
      tctx.ellipse(ox, wy, rad, rad * 0.85, 0, 0, Math.PI * 2);
      tctx.fill();
      tctx.fillRect(ox - rad * 0.36, wy, rad * 0.72, streak);

      // Subtle glossy compacted oil depression in bump map
      tbctx.fillStyle = 'rgba(72, 72, 72, 0.28)';
      tbctx.beginPath();
      tbctx.ellipse(ox, wy, rad * 0.9, rad * 0.7, 0, 0, Math.PI * 2);
      tbctx.fill();
    }
  }

  // Re-apply subtle outer alpha feather safety pass so oil/drips never touch X borders
  tctx.save();
  tctx.globalCompositeOperation = 'destination-out';
  const trScale = TR_SIZE / 1024;
  const fadeL = tctx.createLinearGradient(0, 0, Math.round(120 * trScale), 0);
  fadeL.addColorStop(0, 'rgba(0,0,0,1)');
  fadeL.addColorStop(0.45, 'rgba(0,0,0,0.45)');
  fadeL.addColorStop(1, 'rgba(0,0,0,0)');
  tctx.fillStyle = fadeL;
  tctx.fillRect(0, 0, Math.round(124 * trScale), TR_SIZE);
  const fadeR = tctx.createLinearGradient(TR_SIZE, 0, TR_SIZE - Math.round(120 * trScale), 0);
  fadeR.addColorStop(0, 'rgba(0,0,0,1)');
  fadeR.addColorStop(0.45, 'rgba(0,0,0,0.45)');
  fadeR.addColorStop(1, 'rgba(0,0,0,0)');
  tctx.fillStyle = fadeR;
  tctx.fillRect(TR_SIZE - Math.round(124 * trScale), 0, Math.round(124 * trScale), TR_SIZE);
  tctx.restore();

  const trackMap = createConfiguredTexture(
    trCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.RepeatWrapping,
    1,
    108,
    disposables
  );
  const trackBump = createConfiguredTexture(
    trBumpCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.RepeatWrapping,
    1,
    108,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 3. ORBITAL PHOTOGRAPHY EARTH & CORIOLIS CYCLONE CLOUDS (1024x512 spherical)
  // ---------------------------------------------------------------------------
  const EW = compact ? 512 : 1024;
  const EH = compact ? 256 : 512;
  const [eCanvas, ectx] = makeCanvas(EW, EH);
  const eImg = ectx.createImageData(EW, EH);
  const [ecCanvas, ecctx] = makeCanvas(EW, EH);
  const cImg = ecctx.createImageData(EW, EH);
  const ed = eImg.data;
  const cd = cImg.data;

  // Pre-seeded realistic Coriolis cyclone vortex centers on unit sphere
  const cyclones = [
    { lat: 0.42, lon: 0.85, rad: 0.56, spin: 1.0, strength: 3.1, arms: 3 },
    { lat: 0.62, lon: 3.7, rad: 0.46, spin: 1.0, strength: 2.7, arms: 2 },
    { lat: -0.48, lon: 2.15, rad: 0.6, spin: -1.0, strength: 3.4, arms: 3 },
    { lat: -0.68, lon: 5.2, rad: 0.44, spin: -1.0, strength: 2.5, arms: 2 },
  ].map((cy) => {
    const cosLat = Math.cos(cy.lat);
    return {
      ...cy,
      x: cosLat * Math.cos(cy.lon),
      y: Math.sin(cy.lat),
      z: cosLat * Math.sin(cy.lon),
    };
  });

  // Pre-bake smooth low-frequency spherical fields (wx, wy, swirl, moisture) at 1/4 res
  // -> mathematically identical smooth domain warps, ~8x faster boot with full 1024x512 sharpness!
  const GW = 256;
  const GH = 128;
  const wxGrid = new Float32Array(GW * GH);
  const wyGrid = new Float32Array(GW * GH);
  const swirlGrid = new Float32Array(GW * GH);
  const moistGrid = new Float32Array(GW * GH);
  for (let gy = 0; gy < GH; gy++) {
    const phi = ((gy + 0.5) / GH) * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const rowOff = gy * GW;
    for (let gx = 0; gx < GW; gx++) {
      const theta = ((gx + 0.5) / GW) * Math.PI * 2;
      const sx = sinP * Math.cos(theta);
      const sy = cosP;
      const sz = sinP * Math.sin(theta);
      const i = rowOff + gx;
      wxGrid[i] = fbm3(sx * 1.35 + 3.1, sy * 1.35 - 1.2, sz * 1.35 + 0.7, 3) - 0.5;
      wyGrid[i] = fbm3(sx * 1.35 - 2.3, sy * 1.35 + 4.1, sz * 1.35 - 1.8, 3) - 0.5;
      swirlGrid[i] = fbm3(sx * 2.5 + 8.4, sy * 4.2 - 2.1, sz * 2.5 + 4.3, 3) - 0.5;
      moistGrid[i] = fbm3(sx * 2.8 - 4.7, sy * 2.8 + 1.5, sz * 2.8 + 6.2, 3);
    }
  }
  const sampleLowSphere = (arr: Float32Array, u: number, v: number): number => {
    const x = u * GW - 0.5;
    const y = Math.max(0, Math.min(GH - 1.001, v * GH - 0.5));
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const x0 = ((ix % GW) + GW) % GW;
    const x1 = (x0 + 1) % GW;
    const y1 = Math.min(GH - 1, iy + 1);
    const fx = x - ix;
    const fy = y - iy;
    const r0 = iy * GW;
    const r1 = y1 * GW;
    const top = arr[r0 + x0] + (arr[r0 + x1] - arr[r0 + x0]) * fx;
    const bot = arr[r1 + x0] + (arr[r1 + x1] - arr[r1 + x0]) * fx;
    return top + (bot - top) * fy;
  };

  for (let py = 0; py < EH; py++) {
    const v = py / EH;
    const phi = v * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const absLat = Math.abs(cosP);
    const jetBand =
      Math.exp(-Math.pow((absLat - 0.54) / 0.14, 2)) * 0.72 +
      Math.exp(-Math.pow((absLat - 0.08) / 0.1, 2)) * 0.45; // ITCZ equatorial belt

    for (let px = 0; px < EW; px++) {
      const u = px / EW;
      const theta = u * Math.PI * 2;
      const sx = sinP * Math.cos(theta);
      const sy = cosP;
      const sz = sinP * Math.sin(theta);

      // Multi-stage domain-warped spherical continents for sharp coastal fractal detail
      const wx = sampleLowSphere(wxGrid, u, v);
      const wy = sampleLowSphere(wyGrid, u, v);
      const cont = fbm3(sx * 1.7 + wx * 1.18, sy * 1.7 + wy * 0.96, sz * 1.7 - wx * 0.85, 4);
      const detail = fbm3(sx * 10.5 + 11.2, sy * 10.5 - 5.4, sz * 10.5 + 2.1, 2);
      const elev = cont + (detail - 0.5) * 0.12;

      const idx = (py * EW + px) * 4;
      let r = 0;
      let g = 0;
      let b = 0;

      const seaLevel = 0.512;
      if (elev < seaLevel) {
        // Deep navy oceans -> vibrant turquoise shallow continental shelves & coral reefs
        const depth = clamp01((seaLevel - elev) / 0.22);
        const shelf = elev > 0.468 ? Math.pow((elev - 0.468) / 0.044, 1.9) : 0;
        const reef = shelf * smoothstep(0.45, 0.72, detail);
        // Reuse low-freq warp + detail for mid-ocean ridge bathymetry variation
        const bath = (wx * 0.6 + (detail - 0.5) * 0.4) * 14;

        r = 4 + (1 - depth) * 10 + shelf * 22 + reef * 18 + bath * 0.3;
        g = 18 + (1 - depth) * 42 + shelf * 108 + reef * 44 + bath * 0.6;
        b = 58 + (1 - depth) * 68 + shelf * 78 + reef * 22 + bath;
      } else {
        const landH = clamp01((elev - seaLevel) / 0.24);
        const moisture = sampleLowSphere(moistGrid, u, v);
        const saharaBelt = Math.exp(-Math.pow((absLat - 0.34) / 0.19, 2));
        const aridity = clamp01(saharaBelt * 0.92 + (moisture - 0.45) * 1.18);

        // Deep emerald rainforest & taiga
        const lushR = 22 + detail * 28;
        const lushG = 62 + detail * 42;
        const lushB = 26 + detail * 18;
        // Sahara / Arabian / Outback warm rust-ochre deserts (echoes Rust #C75B21)
        const duneMask = smoothstep(0.4, 0.85, detail);
        const desR = lerp(164, 212, duneMask);
        const desG = lerp(96, 152, duneMask);
        const desB = lerp(52, 92, duneMask);

        r = lerp(lushR, desR, aridity);
        g = lerp(lushG, desG, aridity);
        b = lerp(lushB, desB, aridity);

        // Coastal sandy beaches hugging shallow water
        if (landH < 0.045) {
          const beach = (1 - landH / 0.045) * 0.55;
          r = lerp(r, 198, beach);
          g = lerp(g, 178, beach);
          b = lerp(b, 134, beach);
        }

        // Dramatic ridged tectonic mountain chains & crisp alpine snow-caps (land only!)
        if (landH > 0.24) {
          const ridge = ridged3(sx * 5.2 + wx * 0.4, sy * 5.2 - wy * 0.4, sz * 5.2 + 1.9, 3);
          const mountain = clamp01((landH - 0.34) * 1.38 + (ridge - 0.52) * 0.88);
          if (mountain > 0.12) {
            const mt = clamp01((mountain - 0.12) / 0.55);
            r = lerp(r, 118 + detail * 24, mt * 0.78);
            g = lerp(g, 108 + detail * 20, mt * 0.78);
            b = lerp(b, 98 + detail * 18, mt * 0.78);
            if (mountain > 0.58) {
              const snow = smoothstep(0.58, 0.82, mountain);
              r = lerp(r, 240, snow);
              g = lerp(g, 245, snow);
              b = lerp(b, 252, snow);
            }
          }
        }
      }

      // Feathered polar ice caps with organic glacial coastline (only computed near poles!)
      if (absLat > 0.62) {
        const iceWarp = wx * 0.8 + wy * 0.6;
        const iceEdge = 0.84 + iceWarp * 0.22 - (detail - 0.5) * 0.1;
        const iceMix = smoothstep(iceEdge - 0.075, iceEdge + 0.045, absLat);
        if (iceMix > 0) {
          const ic = 216 + (detail - 0.5) * 32;
          r = lerp(r, ic, iceMix);
          g = lerp(g, ic + 6, iceMix);
          b = lerp(b, Math.min(255, ic + 14), iceMix);
        }
      }

      ed[idx] = clampByte(r);
      ed[idx + 1] = clampByte(g);
      ed[idx + 2] = clampByte(b);
      ed[idx + 3] = 255;

      // Swirling Coriolis cyclone vortices + wispy jet-stream cirrus bands
      let cx = sx;
      let cy = sy;
      let cz = sz;
      let cycloneBoost = 0;
      let eyeCutout = 0;

      for (let k = 0; k < cyclones.length; k++) {
        const storm = cyclones[k];
        const dot = sx * storm.x + sy * storm.y + sz * storm.z;
        if (dot < 0.72) continue;
        const dist = Math.acos(Math.max(-1, Math.min(1, dot)));
        if (dist >= storm.rad) continue;

        const nd = dist / storm.rad;
        const env = (1 - nd) * (1 - nd);
        const twist = env * storm.strength * storm.spin;
        const rotated = rotateAroundAxis(cx, cy, cz, storm.x, storm.y, storm.z, twist);
        cx = rotated[0];
        cy = rotated[1];
        cz = rotated[2];

        // Construct tangent-basis angle around storm center for crisp spiral feeder arms
        const tx = -storm.z;
        const tz = storm.x;
        const tLen = Math.hypot(tx, tz) || 1;
        const e1x = tx / tLen;
        const e1z = tz / tLen;
        const e2x = storm.y * e1z;
        const e2y = storm.z * e1x - storm.x * e1z;
        const e2z = -storm.y * e1x;
        const pxT = (sx - storm.x) * e1x + (sz - storm.z) * e1z;
        const pyT = (sx - storm.x) * e2x + (sy - storm.y) * e2y + (sz - storm.z) * e2z;
        const ang = Math.atan2(pyT, pxT);

        const spiral = Math.sin(ang * storm.arms - Math.log(nd + 0.045) * 4.4 * storm.spin);
        const armMask = Math.pow(clamp01(spiral * 0.5 + 0.5), 1.8);
        const eyewall = Math.exp(-Math.pow((nd - 0.09) / 0.055, 2));
        cycloneBoost = Math.max(cycloneBoost, armMask * env * 0.85 + eyewall * 0.95);
        eyeCutout = Math.max(eyeCutout, Math.exp(-Math.pow(nd / 0.046, 2)));
      }

      // Thin translucent jet-stream cirrus filaments stretched zonally across latitude bands
      const swirl = sampleLowSphere(swirlGrid, u, v);
      const macroCloud = fbm3(
        cx * 3.0 + swirl * 1.45,
        cy * 6.8 + swirl * 0.65,
        cz * 3.0 - swirl * 1.25,
        3
      );
      const cirrus =
        jetBand > 0.1
          ? ridged3(cx * 3.2 + swirl * 0.8, cy * 16.5 - swirl * 0.35, cz * 3.2 - swirl * 0.7, 2)
          : 0;
      const baseC = (macroCloud + (detail - 0.5) * 0.24 - 0.51) * 3.8;
      const jetCirrus = jetBand * Math.max(0, cirrus - 0.52) * 1.5;
      let rawAlpha = clamp01(Math.max(baseC, jetCirrus) + cycloneBoost * 0.95);
      // Clear calm eye inside each hurricane spiral
      rawAlpha *= 1 - eyeCutout * 0.94;
      // Preserve crisp dark oceans/continents between bands (avoid whiteout!)
      const cAlpha = Math.pow(rawAlpha, 0.92);

      cd[idx] = 244;
      cd[idx + 1] = 248;
      cd[idx + 2] = 255;
      cd[idx + 3] = clampByte(cAlpha * 232);
    }
  }
  ectx.putImageData(eImg, 0, 0);
  ecctx.putImageData(cImg, 0, 0);

  const earthMap = createConfiguredTexture(
    eCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );
  const earthCloudMap = createConfiguredTexture(
    ecCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 4. VOLUMETRIC MULTI-LOBE DUST / SMOKE BILLOW SPRITE (256x256, zero-blob!)
  // ---------------------------------------------------------------------------
  const DS = 256;
  const [dCanvas, dctx] = makeCanvas(DS, DS);
  const dImg = dctx.createImageData(DS, DS);
  const dd = dImg.data;
  const dRng = mulberry32(8801);

  // Asymmetric cluster of turbulent billow sub-lobes forming a cauliflower plume
  const lobes: Array<{ x: number; y: number; r: number; w: number }> = [];
  for (let i = 0; i < 11; i++) {
    const ang = (i / 11) * Math.PI * 2 + (dRng() - 0.5) * 0.45;
    const rad = i < 3 ? dRng() * 0.14 : 0.16 + dRng() * 0.24;
    lobes.push({
      x: 0.5 + Math.cos(ang) * rad,
      y: 0.5 + Math.sin(ang) * rad,
      r: i < 3 ? 0.25 + dRng() * 0.12 : 0.15 + dRng() * 0.14,
      w: i < 3 ? 0.92 : 0.58 + dRng() * 0.34,
    });
  }

  for (let py = 0; py < DS; py++) {
    const v = py / DS;
    for (let px = 0; px < DS; px++) {
      const u = px / DS;
      const dx = u - 0.5;
      const dy = v - 0.5;
      const dist = Math.hypot(dx, dy) * 2; // 0 center -> 1 border
      const pi = (py * DS + px) * 4;
      if (dist >= 0.99) {
        dd[pi] = 240;
        dd[pi + 1] = 234;
        dd[pi + 2] = 220;
        dd[pi + 3] = 0;
        continue;
      }

      // Curl-like domain warp inside plume
      const wx = fbm3(u * 4.4 + 1.3, v * 4.4 - 0.7, 0.5, 3) - 0.5;
      const wy = fbm3(u * 4.4 - 2.1, v * 4.4 + 1.9, 1.7, 3) - 0.5;
      const wu = u + wx * 0.16;
      const wv = v + wy * 0.16;

      let lobeDensity = 0;
      let litBias = 0;
      for (let i = 0; i < lobes.length; i++) {
        const l = lobes[i];
        const ld = Math.hypot(wu - l.x, wv - l.y) / l.r;
        if (ld < 1.0) {
          const puff = (1 - ld * ld);
          const contrib = puff * puff * l.w;
          if (contrib > lobeDensity) {
            lobeDensity = contrib;
            // Top-left sunlit highlight vs lower-right shadowed billow fold
            litBias = clamp01(0.56 - (wu - l.x) * 2.2 - (wv - l.y) * 2.6);
          }
        }
      }

      // Crisp internal turbulent wisps & billowing ridges
      const billow = 1 - Math.abs(fbm3(wu * 8.2 + 3.0, wv * 8.2 - 1.2, 2.4, 4) * 2 - 1);
      const fineWisp = fbm3(wu * 17.0, wv * 17.0, 5.1, 3);
      const edgeFade = 1 - smoothstep(0.6, 0.98, dist);
      const density = clamp01((lobeDensity * (0.62 + billow * 0.62) + (fineWisp - 0.45) * 0.36) * edgeFade);

      const shade = lerp(0.68, 1.0, litBias * 0.7 + billow * 0.3);
      dd[pi] = clampByte(248 * shade);
      dd[pi + 1] = clampByte(241 * shade);
      dd[pi + 2] = clampByte(226 * shade);
      dd[pi + 3] = clampByte(Math.pow(density, 0.85) * 238);
    }
  }
  dctx.putImageData(dImg, 0, 0);
  const dustSprite = createConfiguredTexture(
    dCanvas,
    THREE.SRGBColorSpace,
    1,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 4b. CHEVRON-LUGGED TIRE TRACK IMPRINT (256x512, feathered ends)
  // ---------------------------------------------------------------------------
  const TTW = 256;
  const TTH = 512;
  const [ttCanvas, ttctx] = makeCanvas(TTW, TTH);
  ttctx.clearRect(0, 0, TTW, TTH);

  // Recessed shadowed trough framed by crisp sunlit raised bone-dust side berms
  const trough = ttctx.createLinearGradient(0, 0, TTW, 0);
  trough.addColorStop(0.0, 'rgba(218, 206, 186, 0)');
  trough.addColorStop(0.08, 'rgba(232, 222, 202, 0.56)');
  trough.addColorStop(0.16, 'rgba(202, 190, 170, 0.32)');
  trough.addColorStop(0.24, 'rgba(22, 16, 12, 0.62)');
  trough.addColorStop(0.5, 'rgba(14, 10, 8, 0.76)');
  trough.addColorStop(0.76, 'rgba(22, 16, 12, 0.62)');
  trough.addColorStop(0.84, 'rgba(202, 190, 170, 0.32)');
  trough.addColorStop(0.92, 'rgba(232, 222, 202, 0.56)');
  trough.addColorStop(1.0, 'rgba(218, 206, 186, 0)');
  ttctx.fillStyle = trough;
  ttctx.fillRect(0, 0, TTW, TTH);

  // Central rubber rib groove dividing chevron lug halves
  ttctx.fillStyle = 'rgba(8, 6, 4, 0.65)';
  ttctx.fillRect(122, 0, 12, TTH);

  // Sharp deep alternating off-road chevron lugs + raised sunlit trailing dust ridges
  for (let y = 18; y < TTH - 10; y += 44) {
    // Left lug cavity
    ttctx.fillStyle = 'rgba(10, 7, 5, 0.92)';
    ttctx.beginPath();
    ttctx.moveTo(42, y + 18);
    ttctx.lineTo(118, y - 4);
    ttctx.lineTo(118, y + 16);
    ttctx.lineTo(42, y + 38);
    ttctx.closePath();
    ttctx.fill();

    // Right staggered lug cavity
    ttctx.beginPath();
    ttctx.moveTo(214, y + 30);
    ttctx.lineTo(138, y + 8);
    ttctx.lineTo(138, y + 28);
    ttctx.lineTo(214, y + 50);
    ttctx.closePath();
    ttctx.fill();

    // Crisp outer shoulder notches biting into raised dust berm
    ttctx.fillStyle = 'rgba(14, 10, 7, 0.78)';
    ttctx.fillRect(28, y + 16, 16, 18);
    ttctx.fillRect(212, y + 28, 16, 18);

    // Highlighted bone-dust trailing rim behind each compacted lug
    ttctx.strokeStyle = 'rgba(236, 226, 204, 0.44)';
    ttctx.lineWidth = 4;
    ttctx.beginPath();
    ttctx.moveTo(44, y + 40);
    ttctx.lineTo(116, y + 18);
    ttctx.moveTo(140, y + 30);
    ttctx.lineTo(212, y + 52);
    ttctx.stroke();
  }

  // Grit speckle along raised berms so tread never looks sterile
  const ttRng = mulberry32(2049);
  for (let i = 0; i < 620; i++) {
    const isLeft = ttRng() > 0.5;
    const bx = isLeft ? 16 + ttRng() * 34 : 206 + ttRng() * 34;
    const by = ttRng() * TTH;
    const sz = 1.5 + ttRng() * 2.5;
    ttctx.fillStyle = ttRng() > 0.4 ? 'rgba(238, 228, 208, 0.4)' : 'rgba(22, 16, 12, 0.45)';
    ttctx.fillRect(bx, by, sz, sz);
  }

  // Smooth vertical feather so stamped track segments blend seamlessly
  ttctx.globalCompositeOperation = 'destination-in';
  const fadeV = ttctx.createLinearGradient(0, 0, 0, TTH);
  fadeV.addColorStop(0.0, 'rgba(0,0,0,0)');
  fadeV.addColorStop(0.14, 'rgba(0,0,0,1)');
  fadeV.addColorStop(0.86, 'rgba(0,0,0,1)');
  fadeV.addColorStop(1.0, 'rgba(0,0,0,0)');
  ttctx.fillStyle = fadeV;
  ttctx.fillRect(0, 0, TTW, TTH);
  ttctx.globalCompositeOperation = 'source-over';

  const tireTrackMap = createConfiguredTexture(
    ttCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 5. TIGHT DARK AMBIENT-OCCLUSION CONTACT SHADOW (256x256)
  // ---------------------------------------------------------------------------
  const CSS = 256;
  const [csCanvas, csCtx] = makeCanvas(CSS, CSS);
  csCtx.clearRect(0, 0, CSS, CSS);

  // Tight obsidian underbody AO core
  const csOuter = csCtx.createRadialGradient(128, 128, 18, 128, 128, 114);
  csOuter.addColorStop(0.0, 'rgba(6, 4, 3, 0.98)');
  csOuter.addColorStop(0.42, 'rgba(8, 5, 4, 0.84)');
  csOuter.addColorStop(0.7, 'rgba(10, 7, 5, 0.34)');
  csOuter.addColorStop(1.0, 'rgba(10, 7, 5, 0)');
  csCtx.fillStyle = csOuter;
  csCtx.fillRect(0, 0, CSS, CSS);

  // Subtle tighter chassis rectangle + 4 corner wheel shadow anchors
  csCtx.save();
  csCtx.translate(128, 128);
  const wheelOffsets = [
    [-58, -74],
    [58, -74],
    [-58, 74],
    [58, 74],
  ];
  for (const [wx, wy] of wheelOffsets) {
    const wg = csCtx.createRadialGradient(wx, wy, 4, wx, wy, 36);
    wg.addColorStop(0, 'rgba(4, 3, 2, 0.85)');
    wg.addColorStop(0.55, 'rgba(6, 4, 3, 0.4)');
    wg.addColorStop(1, 'rgba(6, 4, 3, 0)');
    csCtx.fillStyle = wg;
    csCtx.beginPath();
    csCtx.arc(wx, wy, 36, 0, Math.PI * 2);
    csCtx.fill();
  }
  csCtx.restore();

  const contactShadow = createConfiguredTexture(
    csCanvas,
    THREE.SRGBColorSpace,
    1,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 6. RUSTED RIVETED ARMOR PLATE PBR SUITE (512x512 toroidal)
  //    Multi-layer peeling paint/oxide exposing bright bare steel edge halos
  //    & deep pitted rust craters + TIG weld beads + vertical grime/oil streaks
  // ---------------------------------------------------------------------------
  const PSIZE = 512;
  const P_MASK = PSIZE - 1;
  const rustHeight = new Float32Array(PSIZE * PSIZE);
  const rustRoughArr = new Float32Array(PSIZE * PSIZE);
  const rustMetalArr = new Float32Array(PSIZE * PSIZE);
  const rustAoArr = new Float32Array(PSIZE * PSIZE);

  const [mCanvas, mctx] = makeCanvas(PSIZE, PSIZE);
  const mAlbedo = mctx.createImageData(PSIZE, PSIZE);
  const [mrCanvas, mrctx] = makeCanvas(PSIZE, PSIZE);
  const mRough = mrctx.createImageData(PSIZE, PSIZE);
  const [mmCanvas, mmctx] = makeCanvas(PSIZE, PSIZE);
  const mMetal = mmctx.createImageData(PSIZE, PSIZE);
  const [maoCanvas, maoctx] = makeCanvas(PSIZE, PSIZE);
  const mAO = maoctx.createImageData(PSIZE, PSIZE);
  const [mbCanvas, mbctx] = makeCanvas(PSIZE, PSIZE);
  const mBump = mbctx.createImageData(PSIZE, PSIZE);

  const mrng = mulberry32(7331);
  const rGrid8 = makeGrid(8, mrng);
  const rGrid16 = makeGrid(16, mrng);
  const rGrid32 = makeGrid(32, mrng);
  const rGrid64 = makeGrid(64, mrng);
  const rDripGrid = makeGrid(32, mrng);

  const rustRivetXs: number[] = [];
  for (let rx = 28; rx <= PSIZE - 28; rx += 38) rustRivetXs.push(rx);
  const rustRivetYs = [22, 236, 276, PSIZE - 22];

  for (let y = 0; y < PSIZE; y++) {
    const v = y / PSIZE;
    const rowOff = y * PSIZE;
    for (let x = 0; x < PSIZE; x++) {
      const u = x / PSIZE;
      const idx = rowOff + x;
      const pi = idx * 4;

      const n8 = samplePeriodic(rGrid8, u, v);
      const n16 = samplePeriodic(rGrid16, u, v);
      const n32 = samplePeriodic(rGrid32, u, v);
      const n64 = samplePeriodic(rGrid64, u, v);
      const brushed = samplePeriodic(rGrid64, u * 0.25, v * 4.0);
      const grit = mrng();

      const seamDist = Math.min(x, P_MASK - x, y, P_MASK - y, Math.abs(y - 256));
      const inSeam = seamDist < 4.5 ? 1 - seamDist / 4.5 : 0;
      // Raised bumpy weld bead hugging both sides of central horizontal seam
      const weldZone = Math.abs(Math.abs(y - 256) - 6.5);
      const weldBead = weldZone < 4.0 ? (1 - weldZone / 4.0) * (0.65 + 0.35 * Math.sin(u * Math.PI * 64)) : 0;

      // Multi-layer corrosion/chip field: steel -> bright chipped bevel -> deep rust pit
      const pitField = n8 * 0.44 + n16 * 0.32 + n32 * 0.16 + n64 * 0.08;
      const dustStreak = samplePeriodic(rDripGrid, u, 0.22) * 0.65 + n32 * 0.35;
      const verticalDust = clamp01(((v > 0.68 ? (v - 0.68) * 2.1 : 0) + dustStreak * 0.25 - 0.14) * (0.5 + n16 * 0.6));

      let h = 0.58 + (brushed - 0.5) * 0.035 + (grit - 0.5) * 0.03 - inSeam * 0.42 + weldBead * 0.22;
      let ao = 0.98 - inSeam * 0.58;

      // Base dark weathered gunmetal armor steel
      let cr = 72 + (brushed - 0.5) * 24;
      let cg = 65 + (brushed - 0.5) * 20;
      let cb = 60 + (brushed - 0.5) * 18;
      let rough = 0.4 + (n64 - 0.5) * 0.12;
      let metal = 0.88;

      // Bare bright brushed steel edge halo right around rust crater rims & panel borders
      const edgeProx = seamDist < 16 ? clamp01((1 - seamDist / 16) * (n16 * 1.4 - 0.25)) : 0;
      if ((pitField > 0.5 && pitField < 0.565) || edgeProx > 0.18) {
        const bw = pitField > 0.5 && pitField < 0.565 ? 0.8 : edgeProx;
        cr = lerp(cr, 188, bw);
        cg = lerp(cg, 184, bw);
        cb = lerp(cb, 178, bw);
        rough = lerp(rough, 0.21, bw);
        metal = lerp(metal, 0.96, bw);
        h += bw * 0.06;
      }

      // Deep oxidized Rust #C75B21 / dark iron-oxide craters inside pits
      if (pitField >= 0.55) {
        const rustAmt = clamp01((pitField - 0.55) / 0.18);
        const deep = smoothstep(0.35, 0.95, rustAmt);
        const rr = lerp(199, 88, deep) + (n64 - 0.5) * 32;
        const rg = lerp(91, 34, deep) + (n64 - 0.5) * 18;
        const rb = lerp(33, 15, deep) + (n64 - 0.5) * 10;
        cr = lerp(cr, rr, rustAmt);
        cg = lerp(cg, rg, rustAmt);
        cb = lerp(cb, rb, rustAmt);
        rough = lerp(rough, 0.94, rustAmt);
        metal = lerp(metal, 0.03, rustAmt);
        h -= rustAmt * 0.2 + (n64 - 0.5) * 0.06;
        ao -= rustAmt * 0.2;
      }

      // Weld bead discoloration & metallic bead relief
      if (weldBead > 0.05) {
        cr = lerp(cr, 112, weldBead * 0.55);
        cg = lerp(cg, 92, weldBead * 0.55);
        cb = lerp(cb, 74, weldBead * 0.55);
        rough = lerp(rough, 0.34, weldBead * 0.6);
        metal = lerp(metal, 0.9, weldBead * 0.6);
      }

      // Recessed dark seam crevice
      if (inSeam > 0.02) {
        cr *= 1 - inSeam * 0.72;
        cg *= 1 - inSeam * 0.72;
        cb *= 1 - inSeam * 0.72;
        rough = Math.max(rough, 0.9);
        metal *= 1 - inSeam * 0.75;
      }

      // Grimy vertical dust streaking & lower bone-regolith splash
      if (verticalDust > 0.05) {
        const dm = Math.min(0.62, verticalDust);
        cr = lerp(cr, 186, dm);
        cg = lerp(cg, 173, dm);
        cb = lerp(cb, 151, dm);
        rough = lerp(rough, 0.97, dm);
        metal *= 1 - dm * 0.92;
      }

      // Sharp glossy oil/rust drip streaks weeping beneath panel seams
      const dripN = samplePeriodic(rDripGrid, u * 1.0, 0.1);
      if (dripN > 0.62) {
        const dripLen = (dripN - 0.62) * 340;
        const dMin = Math.min(y, y >= 256 ? y - 256 : 9999);
        if (dMin < dripLen) {
          const df = clamp01(1 - dMin / dripLen) * 0.78;
          const isRustDrip = dripN < 0.78;
          cr = lerp(cr, isRustDrip ? 104 : 18, df);
          cg = lerp(cg, isRustDrip ? 42 : 12, df);
          cb = lerp(cb, isRustDrip ? 16 : 9, df);
          rough = lerp(rough, isRustDrip ? 0.86 : 0.16, df);
          metal = lerp(metal, isRustDrip ? 0.05 : 0.18, df);
          ao *= 1 - df * 0.2;
        }
      }

      // Crisp domed steel rivet heads + recessed crevice AO collars
      for (let ri = 0; ri < rustRivetYs.length; ri++) {
        const ry = rustRivetYs[ri];
        if (Math.abs(y - ry) > 12) continue;
        for (let rj = 0; rj < rustRivetXs.length; rj++) {
          const rx = rustRivetXs[rj];
          const d = Math.hypot(x - rx, y - ry);
          if (d < 6.8) {
            const dome = Math.sqrt(Math.max(0, 1 - (d / 6.8) * (d / 6.8)));
            h = Math.max(h, 0.62 + dome * 0.36);
            cr = 54 + dome * 124;
            cg = 48 + dome * 116;
            cb = 44 + dome * 108;
            rough = 0.42 - dome * 0.19;
            metal = 0.94;
          } else if (d < 11.4) {
            const collar = 1 - (d - 6.8) / 4.6;
            ao *= 1 - collar * 0.56;
            cr = lerp(cr, 96, collar * 0.28);
            cg = lerp(cg, 42, collar * 0.28);
            cb = lerp(cb, 20, collar * 0.28);
          }
        }
      }

      rustHeight[idx] = clamp01(h);
      rustRoughArr[idx] = Math.max(0.14, Math.min(1, rough));
      rustMetalArr[idx] = clamp01(metal);
      rustAoArr[idx] = Math.max(0.26, Math.min(1, ao));

      mAlbedo.data[pi] = clampByte(cr);
      mAlbedo.data[pi + 1] = clampByte(cg);
      mAlbedo.data[pi + 2] = clampByte(cb);
      mAlbedo.data[pi + 3] = 255;

      const rByte = clampByte(rustRoughArr[idx] * 255);
      mRough.data[pi] = rByte;
      mRough.data[pi + 1] = rByte;
      mRough.data[pi + 2] = rByte;
      mRough.data[pi + 3] = 255;

      const mtByte = clampByte(rustMetalArr[idx] * 255);
      mMetal.data[pi] = mtByte;
      mMetal.data[pi + 1] = mtByte;
      mMetal.data[pi + 2] = mtByte;
      mMetal.data[pi + 3] = 255;

      const aoByte = clampByte(rustAoArr[idx] * 255);
      mAO.data[pi] = aoByte;
      mAO.data[pi + 1] = aoByte;
      mAO.data[pi + 2] = aoByte;
      mAO.data[pi + 3] = 255;

      const bByte = clampByte(rustHeight[idx] * 255);
      mBump.data[pi] = bByte;
      mBump.data[pi + 1] = bByte;
      mBump.data[pi + 2] = bByte;
      mBump.data[pi + 3] = 255;
    }
  }

  mctx.putImageData(mAlbedo, 0, 0);
  mrctx.putImageData(mRough, 0, 0);
  mmctx.putImageData(mMetal, 0, 0);
  maoctx.putImageData(mAO, 0, 0);
  mbctx.putImageData(mBump, 0, 0);
  const mnCanvas = bakeSobelNormalFromHeight(rustHeight, PSIZE, 7.6, true, true);

  const rustPlateMap = createConfiguredTexture(
    mCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const rustNormal = createConfiguredTexture(
    mnCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const rustRoughness = createConfiguredTexture(
    mrCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const rustMetalness = createConfiguredTexture(
    mmCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const rustAO = createConfiguredTexture(
    maoCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  rustAO.channel = 0;
  const rustBump = createConfiguredTexture(
    mbCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 6b. BRIGHT WEATHERED PAINT WEAR PBR SUITE (512x512 toroidal)
  //     Neutral bright base preserves car bodyHex; multi-layer peeling chips
  //     expose bright brushed steel rims & deep recessed rust craters + welds!
  // ---------------------------------------------------------------------------
  const [pwCanvas, pwctx] = makeCanvas(PSIZE, PSIZE);
  const pwImg = pwctx.createImageData(PSIZE, PSIZE);
  const [pwrCanvas, pwrctx] = makeCanvas(PSIZE, PSIZE);
  const pwrImg = pwrctx.createImageData(PSIZE, PSIZE);
  const [pwmCanvas, pwmctx] = makeCanvas(PSIZE, PSIZE);
  const pwmImg = pwmctx.createImageData(PSIZE, PSIZE);
  const [pwaCanvas, pwactx] = makeCanvas(PSIZE, PSIZE);
  const pwaImg = pwactx.createImageData(PSIZE, PSIZE);
  const pwHeight = new Float32Array(PSIZE * PSIZE);

  const pwrng = mulberry32(5519);
  const pw8 = makeGrid(8, pwrng);
  const pw16 = makeGrid(16, pwrng);
  const pw32 = makeGrid(32, pwrng);
  const pw64 = makeGrid(64, pwrng);

  for (let y = 0; y < PSIZE; y++) {
    const v = y / PSIZE;
    const rowOff = y * PSIZE;
    for (let x = 0; x < PSIZE; x++) {
      const u = x / PSIZE;
      const idx = rowOff + x;
      const pi = idx * 4;

      const n8 = samplePeriodic(pw8, u, v);
      const n16 = samplePeriodic(pw16, u, v);
      const n32 = samplePeriodic(pw32, u, v);
      const n64 = samplePeriodic(pw64, u, v);
      const streak = samplePeriodic(pw32, u * 0.85, v * 0.25);

      const chipField = n8 * 0.35 + n16 * 0.32 + n32 * 0.22 + n64 * 0.11;
      const seamDist = Math.min(x, P_MASK - x, y, P_MASK - y, Math.abs(y - 256));
      const inSeam = seamDist < 3.5 ? 1 - seamDist / 3.5 : 0;

      // Base warm bright neutral paint coat (multiplied by bodyHex in warCarBuilder!)
      let pr = 236 + (n64 - 0.5) * 14;
      let pg = 231 + (n64 - 0.5) * 12;
      let pb = 221 + (n64 - 0.5) * 12;
      let rough = 0.38 + (n32 - 0.5) * 0.1; // satin automotive clear-coat feel
      let metal = 0.18;
      let ao = 0.96 - inSeam * 0.55;
      let h = 0.68 - inSeam * 0.42 + (n64 - 0.5) * 0.02;

      // Layer 1: bright bare brushed steel edge halo exposed around peeling chips
      const borderWear = seamDist < 12 ? clamp01((1 - seamDist / 12) * (n16 - 0.34) * 2.2) : 0;
      if ((chipField > 0.615 && chipField < 0.665) || borderWear > 0.25) {
        const sw = chipField > 0.615 && chipField < 0.665 ? 0.95 : borderWear;
        pr = lerp(pr, 250, sw);
        pg = lerp(pg, 248, sw);
        pb = lerp(pb, 244, sw);
        rough = lerp(rough, 0.2, sw);
        metal = lerp(metal, 0.94, sw);
        h -= sw * 0.08;
      }

      // Layer 2: recessed dark oxidized rust crater inside chipped pocket
      if (chipField >= 0.665) {
        const rw = clamp01((chipField - 0.665) / 0.12);
        pr = lerp(pr, 134, rw);
        pg = lerp(pg, 58, rw);
        pb = lerp(pb, 26, rw);
        rough = lerp(rough, 0.93, rw);
        metal = lerp(metal, 0.04, rw);
        h -= 0.2 + rw * 0.14;
        ao -= rw * 0.2;
      }

      // Vertical grime & lunar dust streaks
      const grime = clamp01((streak - 0.54) * 0.85 + (v > 0.72 ? (v - 0.72) * 0.7 : 0));
      if (grime > 0.05 && chipField < 0.615) {
        const gm = Math.min(0.32, grime);
        pr = lerp(pr, 162, gm);
        pg = lerp(pg, 148, gm);
        pb = lerp(pb, 128, gm);
        rough = lerp(rough, 0.88, gm * 1.4);
        metal *= 1 - gm * 0.8;
      }

      if (inSeam > 0.02) {
        pr *= 1 - inSeam * 0.7;
        pg *= 1 - inSeam * 0.7;
        pb *= 1 - inSeam * 0.7;
        rough = Math.max(rough, 0.9);
      }

      pwImg.data[pi] = clampByte(pr);
      pwImg.data[pi + 1] = clampByte(pg);
      pwImg.data[pi + 2] = clampByte(pb);
      pwImg.data[pi + 3] = 255;

      const rB = clampByte(rough * 255);
      pwrImg.data[pi] = rB;
      pwrImg.data[pi + 1] = rB;
      pwrImg.data[pi + 2] = rB;
      pwrImg.data[pi + 3] = 255;

      const mB = clampByte(metal * 255);
      pwmImg.data[pi] = mB;
      pwmImg.data[pi + 1] = mB;
      pwmImg.data[pi + 2] = mB;
      pwmImg.data[pi + 3] = 255;

      const aoB = clampByte(clamp01(ao) * 255);
      pwaImg.data[pi] = aoB;
      pwaImg.data[pi + 1] = aoB;
      pwaImg.data[pi + 2] = aoB;
      pwaImg.data[pi + 3] = 255;

      pwHeight[idx] = clamp01(h);
    }
  }
  pwctx.putImageData(pwImg, 0, 0);
  pwrctx.putImageData(pwrImg, 0, 0);
  pwmctx.putImageData(pwmImg, 0, 0);
  pwactx.putImageData(pwaImg, 0, 0);

  // Add crisp wrapped high-velocity scratch gouges exposing bright bare steel
  for (let i = 0; i < 120; i++) {
    const sx = pwrng() * PSIZE;
    const sy = pwrng() * PSIZE;
    const dx = (pwrng() - 0.5) * 96;
    const dy = (pwrng() - 0.5) * 24;
    const lw = 1 + pwrng() * 2.2;
    const bright = pwrng() > 0.34;
    for (const ox of [0, -PSIZE, PSIZE]) {
      for (const oy of [0, -PSIZE, PSIZE]) {
        const x1 = sx + ox;
        const y1 = sy + oy;
        if (x1 < -120 || x1 > PSIZE + 120 || y1 < -40 || y1 > PSIZE + 40) continue;
        pwctx.strokeStyle = bright ? 'rgba(255, 252, 246, 0.72)' : 'rgba(38, 28, 20, 0.45)';
        pwctx.lineWidth = lw;
        pwctx.beginPath();
        pwctx.moveTo(x1, y1);
        pwctx.lineTo(x1 + dx, y1 + dy);
        pwctx.stroke();

        if (bright) {
          pwrctx.strokeStyle = '#2E2E2E';
          pwrctx.lineWidth = lw + 0.6;
          pwrctx.beginPath();
          pwrctx.moveTo(x1, y1);
          pwrctx.lineTo(x1 + dx, y1 + dy);
          pwrctx.stroke();

          pwmctx.strokeStyle = '#F2F2F2';
          pwmctx.lineWidth = lw + 0.6;
          pwmctx.beginPath();
          pwmctx.moveTo(x1, y1);
          pwmctx.lineTo(x1 + dx, y1 + dy);
          pwmctx.stroke();
        }
      }
    }
  }

  // Glossy oil streaks & crisp rivets along seams (wrapped cleanly in Y!)
  for (let d = 0; d < 10; d++) {
    const dx = 28 + pwrng() * (PSIZE - 56);
    const len = 48 + pwrng() * 140;
    const og = pwctx.createLinearGradient(dx, 0, dx, len);
    og.addColorStop(0, 'rgba(32, 24, 18, 0.46)');
    og.addColorStop(1, 'rgba(32, 24, 18, 0)');
    pwctx.fillStyle = og;
    pwctx.fillRect(dx - 4, 0, 8, len);
    pwrctx.fillStyle = 'rgba(42, 42, 42, 0.75)';
    pwrctx.fillRect(dx - 3, 0, 6, len * 0.65);
  }

  for (let rx = 28; rx <= PSIZE - 28; rx += 46) {
    for (const ry of [20, 238, 274, PSIZE - 20]) {
      pwctx.fillStyle = 'rgba(28, 22, 18, 0.72)';
      pwctx.beginPath();
      pwctx.arc(rx, ry, 5.2, 0, Math.PI * 2);
      pwctx.fill();
      pwctx.fillStyle = 'rgba(232, 228, 220, 0.75)';
      pwctx.beginPath();
      pwctx.arc(rx - 1.2, ry - 1.2, 2.2, 0, Math.PI * 2);
      pwctx.fill();

      pwactx.fillStyle = '#707070';
      pwactx.beginPath();
      pwactx.arc(rx, ry, 8.2, 0, Math.PI * 2);
      pwactx.fill();

      pwmctx.fillStyle = '#EAEAEA';
      pwmctx.beginPath();
      pwmctx.arc(rx, ry, 5.2, 0, Math.PI * 2);
      pwmctx.fill();

      // Carve domed rivet directly into normal heightfield
      const rRad = 6;
      for (let dy = -rRad; dy <= rRad; dy++) {
        for (let dx = -rRad; dx <= rRad; dx++) {
          const dist = Math.hypot(dx, dy);
          if (dist < rRad) {
            const dome = Math.sqrt(1 - (dist / rRad) * (dist / rRad));
            const hIdx = (ry + dy) * PSIZE + (rx + dx);
            pwHeight[hIdx] = Math.max(pwHeight[hIdx], 0.7 + dome * 0.3);
          }
        }
      }
    }
  }

  const pwnCanvas = bakeSobelNormalFromHeight(pwHeight, PSIZE, 6.2, true, true);

  const paintWearMap = createConfiguredTexture(
    pwCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    0.45,
    0.45,
    disposables
  );
  const paintWearNormal = createConfiguredTexture(
    pwnCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    0.45,
    0.45,
    disposables
  );
  const paintWearRoughness = createConfiguredTexture(
    pwrCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    0.45,
    0.45,
    disposables
  );
  const paintWearMetalness = createConfiguredTexture(
    pwmCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    0.45,
    0.45,
    disposables
  );
  const paintWearAO = createConfiguredTexture(
    pwaCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    0.45,
    0.45,
    disposables
  );
  paintWearAO.channel = 0;

  // ---------------------------------------------------------------------------
  // 6c. HEAT-BLUED / COPPER / STRAW TITANIUM EXHAUST SUITE (512x512)
  // ---------------------------------------------------------------------------
  const [beCanvas, bectx] = makeCanvas(PSIZE, PSIZE);
  const [berCanvas, berctx] = makeCanvas(PSIZE, PSIZE);
  const [bemCanvas, bemctx] = makeCanvas(PSIZE, PSIZE);
  const [bebCanvas, bebctx] = makeCanvas(PSIZE, PSIZE);

  // Authentic titanium/inconel thermal temper spectrum along pipe axis Y
  const beGrad = bectx.createLinearGradient(0, 0, 0, PSIZE);
  beGrad.addColorStop(0.0, '#120E0D'); // carbon soot mouth
  beGrad.addColorStop(0.14, '#1B1A22'); // heat-charred dark slate
  beGrad.addColorStop(0.28, '#233868'); // electric cobalt heat-blue
  beGrad.addColorStop(0.42, '#345078'); // tempered steel-blue sheen
  beGrad.addColorStop(0.56, '#9B481E'); // burnt copper-rust
  beGrad.addColorStop(0.72, '#C89B4E'); // heat-straw gold
  beGrad.addColorStop(0.88, '#918A80'); // brushed titanium
  beGrad.addColorStop(1.0, '#6F6A64'); // raw header steel
  bectx.fillStyle = beGrad;
  bectx.fillRect(0, 0, PSIZE, PSIZE);

  const berGrad = berctx.createLinearGradient(0, 0, 0, PSIZE);
  berGrad.addColorStop(0.0, '#ECECEC'); // matte carbon soot ~0.92
  berGrad.addColorStop(0.18, '#9C9C9C');
  berGrad.addColorStop(0.32, '#343434'); // glossy heat-blued titanium ~0.20
  berGrad.addColorStop(0.68, '#3A3A3A'); // satin straw gold ~0.23
  berGrad.addColorStop(1.0, '#5E5E5E');
  berctx.fillStyle = berGrad;
  berctx.fillRect(0, 0, PSIZE, PSIZE);

  const bemGrad = bemctx.createLinearGradient(0, 0, 0, PSIZE);
  bemGrad.addColorStop(0.0, '#1D1D1D'); // soot non-metallic
  bemGrad.addColorStop(0.22, '#F0F0F0'); // pure tempered titanium/steel
  bemGrad.addColorStop(1.0, '#E8E8E8');
  bemctx.fillStyle = bemGrad;
  bemctx.fillRect(0, 0, PSIZE, PSIZE);

  bebctx.fillStyle = '#808080';
  bebctx.fillRect(0, 0, PSIZE, PSIZE);

  const berng = mulberry32(9103);
  // Circumferential lathe brushed micro-grain
  for (let y = 0; y < PSIZE; y += 2) {
    const light = berng() > 0.48;
    bectx.fillStyle = light ? 'rgba(255,244,225,0.06)' : 'rgba(14,10,12,0.08)';
    bectx.fillRect(0, y, PSIZE, 1);
    bebctx.fillStyle = light ? 'rgba(218,218,218,0.24)' : 'rgba(48,48,48,0.24)';
    bebctx.fillRect(0, y, PSIZE, 1);
  }
  // Authentic stacked-dime TIG weld bead rings with rainbow HAZ halos
  for (const wy of [118, 266, 398]) {
    const haz = bectx.createLinearGradient(0, wy - 20, 0, wy + 20);
    haz.addColorStop(0.0, 'rgba(200, 155, 78, 0)');
    haz.addColorStop(0.28, 'rgba(83, 40, 100, 0.36)');
    haz.addColorStop(0.5, 'rgba(35, 56, 104, 0.56)');
    haz.addColorStop(0.72, 'rgba(155, 72, 30, 0.36)');
    haz.addColorStop(1.0, 'rgba(200, 155, 78, 0)');
    bectx.fillStyle = haz;
    bectx.fillRect(0, wy - 20, PSIZE, 40);

    for (let x = 0; x < PSIZE; x += 10) {
      bectx.fillStyle = 'rgba(220, 212, 198, 0.34)';
      bectx.beginPath();
      bectx.ellipse(x, wy, 5.2, 6.2, 0.25, 0, Math.PI * 2);
      bectx.fill();
      bebctx.fillStyle = '#E8E8E8';
      bebctx.beginPath();
      bebctx.ellipse(x, wy, 5.0, 5.8, 0.25, 0, Math.PI * 2);
      bebctx.fill();
    }
    berctx.fillStyle = '#6E6E6E';
    berctx.fillRect(0, wy - 6, PSIZE, 12);
  }
  // Heavy carbon soot speckles blowing back from exhaust mouth
  for (let i = 0; i < 320; i++) {
    const sx = berng() * PSIZE;
    const sy = Math.pow(berng(), 1.6) * 210;
    const r = 1.5 + berng() * 7.5;
    bectx.fillStyle = `rgba(14, 10, 8, ${0.14 + berng() * 0.32})`;
    bectx.beginPath();
    bectx.arc(sx, sy, r, 0, Math.PI * 2);
    bectx.fill();
    berctx.fillStyle = 'rgba(238, 238, 238, 0.5)';
    berctx.fillRect(sx - r, sy - r, r * 2, r * 2);
  }

  const burntExhaustMap = createConfiguredTexture(
    beCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const burntExhaustRoughness = createConfiguredTexture(
    berCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const burntExhaustMetalness = createConfiguredTexture(
    bemCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const burntExhaustBump = createConfiguredTexture(
    bebCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 6d. FEATHERED GLOSSY OIL SEEPAGE DECAL (512x512)
  // ---------------------------------------------------------------------------
  const [oilCanvas, octx] = makeCanvas(PSIZE, PSIZE);
  octx.clearRect(0, 0, PSIZE, PSIZE);
  const orng = mulberry32(3109);

  // Amber-rust dusty outer absorption halo
  const oilHalo = octx.createRadialGradient(256, 224, 24, 256, 236, 188);
  oilHalo.addColorStop(0.0, 'rgba(12, 8, 5, 0.88)');
  oilHalo.addColorStop(0.42, 'rgba(26, 17, 10, 0.62)');
  oilHalo.addColorStop(0.74, 'rgba(72, 42, 18, 0.24)');
  oilHalo.addColorStop(1.0, 'rgba(72, 42, 18, 0)');
  octx.fillStyle = oilHalo;
  octx.beginPath();
  octx.arc(256, 236, 190, 0, Math.PI * 2);
  octx.fill();

  // Organic thick oil blotches + subtle iridescent sheen crescent
  for (let i = 0; i < 26; i++) {
    const ox = 165 + orng() * 182;
    const oy = 152 + orng() * 144;
    const rr = 22 + orng() * 54;
    const bg = octx.createRadialGradient(ox, oy, 4, ox, oy, rr);
    bg.addColorStop(0, 'rgba(10, 7, 5, 0.78)');
    bg.addColorStop(0.6, 'rgba(24, 15, 8, 0.36)');
    bg.addColorStop(1, 'rgba(24, 15, 8, 0)');
    octx.fillStyle = bg;
    octx.beginPath();
    octx.arc(ox, oy, rr, 0, Math.PI * 2);
    octx.fill();
  }
  const sheen = octx.createRadialGradient(224, 200, 12, 224, 200, 86);
  sheen.addColorStop(0.0, 'rgba(46, 78, 92, 0.14)');
  sheen.addColorStop(0.45, 'rgba(126, 72, 118, 0.11)');
  sheen.addColorStop(0.78, 'rgba(164, 116, 46, 0.08)');
  sheen.addColorStop(1.0, 'rgba(164, 116, 46, 0)');
  octx.fillStyle = sheen;
  octx.beginPath();
  octx.arc(224, 200, 86, 0, Math.PI * 2);
  octx.fill();

  // Weeping gravity drip trails & splash droplets
  for (let d = 0; d < 11; d++) {
    const dx = 148 + d * 21 + (orng() - 0.5) * 14;
    const len = 64 + orng() * 165;
    const w = 5 + orng() * 6;
    const dg = octx.createLinearGradient(dx, 232, dx, 232 + len);
    dg.addColorStop(0, 'rgba(12, 8, 5, 0.78)');
    dg.addColorStop(0.7, 'rgba(22, 14, 8, 0.42)');
    dg.addColorStop(1, 'rgba(22, 14, 8, 0)');
    octx.fillStyle = dg;
    octx.fillRect(dx - w * 0.5, 232, w, len);
  }
  for (let s = 0; s < 38; s++) {
    const ang = orng() * Math.PI * 2;
    const dist = 105 + orng() * 112;
    const sx = 256 + Math.cos(ang) * dist;
    const sy = 236 + Math.sin(ang) * dist;
    octx.fillStyle = `rgba(14, 10, 6, ${0.25 + orng() * 0.42})`;
    octx.beginPath();
    octx.arc(sx, sy, 2 + orng() * 6.5, 0, Math.PI * 2);
    octx.fill();
  }

  const oilStainDecal = createConfiguredTexture(
    oilCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 7. DYNAMIC FACTORY TEXTURES: colonySignMap, carNumberDecal, warFlagMap
  // ---------------------------------------------------------------------------
  const colonySignMap = (label: string, accentHex = '#F2C200'): THREE.CanvasTexture => {
    const W = 1024;
    const H = 256;
    const [c, ctx] = makeCanvas(W, H);

    // Base brutalist riveted obsidian-iron panel with subtle brushed grain
    ctx.fillStyle = '#15110E';
    ctx.fillRect(0, 0, W, H);
    const srng = mulberry32(label.length * 131 + label.charCodeAt(0) * 19);
    for (let y = 0; y < H; y += 2) {
      ctx.fillStyle = srng() > 0.5 ? 'rgba(239,230,212,0.03)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(0, y, W, 1);
    }

    // Center plate seam
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, H * 0.5 - 2, W, 4);

    // Bold diagonal cadmium/accent hazard chevrons along top & bottom rails
    ctx.fillStyle = accentHex;
    for (let x = -50; x < W + 60; x += 58) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 28, 0);
      ctx.lineTo(x + 4, 34);
      ctx.lineTo(x - 24, 34);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(x, H - 34);
      ctx.lineTo(x + 28, H - 34);
      ctx.lineTo(x + 4, H);
      ctx.lineTo(x - 24, H);
      ctx.closePath();
      ctx.fill();
    }

    // Distressed rust-red outer steel frame
    ctx.strokeStyle = '#C75B21';
    ctx.lineWidth = 9;
    ctx.strokeRect(4.5, 4.5, W - 9, H - 9);
    ctx.strokeStyle = '#0D0A08';
    ctx.lineWidth = 4;
    ctx.strokeRect(11, 11, W - 22, H - 22);

    // Bold brutalist stencil typography with subtle drop shadow & stencil hairline cuts
    ctx.save();
    ctx.font = '900 112px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillText(label, W * 0.5 + 4, H * 0.5 + 6, 900);
    ctx.fillStyle = '#EFE6D4';
    ctx.fillText(label, W * 0.5, H * 0.5 + 2, 900);
    ctx.restore();

    // Fine vertical rust/chip weather streaks across letters & frame
    for (let i = 0; i < 68; i++) {
      const fx = srng() * W;
      const fy = srng() * H;
      const fw = 6 + srng() * 26;
      const fh = 4 + srng() * 16;
      if (fx > 120 && fx < W - 120 && fy > 64 && fy < H - 64 && srng() > 0.34) continue;
      ctx.fillStyle = srng() > 0.38 ? 'rgba(138, 56, 22, 0.62)' : 'rgba(22, 17, 13, 0.72)';
      ctx.fillRect(fx, fy, fw, fh);
    }

    // Corner + mid-span steel bolt heads with weeping vertical rust drips
    const bolts = [
      [34, 48],
      [W - 34, 48],
      [W * 0.5, 48],
      [34, H - 48],
      [W - 34, H - 48],
      [W * 0.5, H - 48],
    ];
    for (const [bx, by] of bolts) {
      const dripLen = by < H * 0.5 ? 64 + srng() * 112 : 28 + srng() * 34;
      const dg = ctx.createLinearGradient(bx, by, bx, by + dripLen);
      dg.addColorStop(0, 'rgba(156, 62, 22, 0.74)');
      dg.addColorStop(0.65, 'rgba(104, 40, 14, 0.36)');
      dg.addColorStop(1, 'rgba(104, 40, 14, 0)');
      ctx.fillStyle = dg;
      ctx.fillRect(bx - 5, by, 10, dripLen);

      ctx.fillStyle = '#0D0A08';
      ctx.beginPath();
      ctx.arc(bx, by, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#8F877D';
      ctx.beginPath();
      ctx.arc(bx, by, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#C8C0B4';
      ctx.beginPath();
      ctx.arc(bx - 2, by - 2, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Lower lunar dust film
    const dust = ctx.createLinearGradient(0, H * 0.55, 0, H);
    dust.addColorStop(0, 'rgba(202, 190, 168, 0)');
    dust.addColorStop(1, 'rgba(202, 190, 168, 0.24)');
    ctx.fillStyle = dust;
    ctx.fillRect(0, H * 0.55, W, H * 0.45);

    return createConfiguredTexture(
      c,
      THREE.SRGBColorSpace,
      aniso,
      THREE.ClampToEdgeWrapping,
      THREE.ClampToEdgeWrapping,
      1,
      1,
      disposables
    );
  };

  const carNumberDecal = (num: string, bgHex: string, accentHex: string) => {
    const W = 512;
    const H = 256;
    const [c, ctx] = makeCanvas(W, H);
    const [rc, rctx] = makeCanvas(W, H);

    // Base weathered paint plate roughness (~0.62)
    rctx.fillStyle = '#9E9E9E';
    rctx.fillRect(0, 0, W, H);

    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, W, H);

    // Subtle dark outer bolted panel shadow rim
    ctx.strokeStyle = 'rgba(13, 10, 8, 0.72)';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    // Twin diagonal Apollo racing stripes
    ctx.save();
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.moveTo(46, 0);
    ctx.lineTo(136, 0);
    ctx.lineTo(76, H);
    ctx.lineTo(-14, H);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#EFE6D4';
    ctx.beginPath();
    ctx.moveTo(152, 0);
    ctx.lineTo(174, 0);
    ctx.lineTo(114, H);
    ctx.lineTo(92, H);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Sun-bleached chalk fade top + lunar regolith splash bottom
    const sunWash = ctx.createLinearGradient(0, 0, 0, H);
    sunWash.addColorStop(0.0, 'rgba(239, 230, 212, 0.22)');
    sunWash.addColorStop(0.5, 'rgba(239, 230, 212, 0.04)');
    sunWash.addColorStop(1.0, 'rgba(196, 184, 162, 0.36)');
    ctx.fillStyle = sunWash;
    ctx.fillRect(0, 0, W, H);

    // Crisp stenciled number with dark under-shadow for instant track readability
    ctx.save();
    ctx.font = '900 176px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(13, 10, 8, 0.58)';
    ctx.fillText(num, 314, 140);
    ctx.fillStyle = '#EFE6D4';
    ctx.fillText(num, 308, 134);
    ctx.restore();

    // Multi-layer peeling paint chips: bright bare steel rim around deep rust craters!
    const drng = mulberry32(num.charCodeAt(0) * 97 + num.charCodeAt(num.length - 1) * 31);
    for (let i = 0; i < 64; i++) {
      const fx = drng() * W;
      const fy = drng() * H;
      const fw = 8 + drng() * 26;
      const fh = 6 + drng() * 18;
      const isEdge = fx < 72 || fx > W - 72 || fy < 46 || fy > H - 46;
      if (!isEdge && drng() > 0.32) continue;

      // Outer exposed bare brushed steel halo
      ctx.fillStyle = 'rgba(198, 194, 186, 0.85)';
      ctx.fillRect(fx - 2.5, fy - 2, fw + 5, fh + 4);
      rctx.fillStyle = '#383838'; // shiny bare metal rim
      rctx.fillRect(fx - 2.5, fy - 2, fw + 5, fh + 4);

      // Inner deep matte rust crater
      ctx.fillStyle = drng() > 0.4 ? 'rgba(138, 56, 22, 0.9)' : 'rgba(64, 34, 20, 0.9)';
      ctx.fillRect(fx, fy, fw, fh);
      rctx.fillStyle = '#EBEBEB'; // matte oxidized pit
      rctx.fillRect(fx, fy, fw, fh);
    }

    // Crisp metal-on-metal horizontal battle scrapes
    for (let s = 0; s < 18; s++) {
      const sx = drng() * W;
      const sy = drng() * H;
      const ex = sx + (drng() - 0.5) * 210;
      const ey = sy + (drng() - 0.5) * 38;
      ctx.strokeStyle = s % 2 === 0 ? 'rgba(218, 214, 206, 0.82)' : 'rgba(20, 15, 11, 0.72)';
      ctx.lineWidth = 1.6 + drng() * 3.0;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      rctx.strokeStyle = '#323232';
      rctx.lineWidth = 2.8;
      rctx.beginPath();
      rctx.moveTo(sx, sy);
      rctx.lineTo(ex, ey);
      rctx.stroke();
    }

    // Corner steel rivets with weeping oil/rust trails
    for (const [rx, ry] of [
      [22, 22],
      [W - 22, 22],
      [22, H - 22],
      [W - 22, H - 22],
      [W * 0.5, 18],
    ]) {
      const dripLen = ry < H * 0.5 ? 42 + drng() * 110 : 0;
      if (dripLen > 0) {
        const og = ctx.createLinearGradient(rx, ry, rx, ry + dripLen);
        og.addColorStop(0, 'rgba(18, 12, 8, 0.68)');
        og.addColorStop(1, 'rgba(18, 12, 8, 0)');
        ctx.fillStyle = og;
        ctx.fillRect(rx - 4, ry, 8, dripLen);
        rctx.fillStyle = '#2B2B2B';
        rctx.fillRect(rx - 3, ry, 6, dripLen * 0.65);
      }
      ctx.fillStyle = '#1C1612';
      ctx.beginPath();
      ctx.arc(rx, ry, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#C4BEB4';
      ctx.beginPath();
      ctx.arc(rx - 1, ry - 1, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    const map = createConfiguredTexture(
      c,
      THREE.SRGBColorSpace,
      aniso,
      THREE.ClampToEdgeWrapping,
      THREE.ClampToEdgeWrapping,
      1,
      1,
      disposables
    );
    const roughnessMap = createConfiguredTexture(
      rc,
      THREE.NoColorSpace,
      aniso,
      THREE.ClampToEdgeWrapping,
      THREE.ClampToEdgeWrapping,
      1,
      1,
      disposables
    );
    return { map, roughnessMap };
  };

  const warFlagMap = (accentHex: string): THREE.CanvasTexture => {
    const W = 512;
    const H = 256;
    const [c, ctx] = makeCanvas(W, H);
    ctx.clearRect(0, 0, W, H);
    const [ar, ag, ab] = mixHexToRgb(accentHex);

    // Torn notched lunar scrap-racing pennant silhouette (pole attached along left x=0)
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.lineTo(486, 30);
    ctx.lineTo(392, 66);
    ctx.lineTo(506, 108);
    ctx.lineTo(348, 152);
    ctx.lineTo(474, 198);
    ctx.lineTo(378, 224);
    ctx.lineTo(0, 244);
    ctx.closePath();
    ctx.clip();

    // Base dark charcoal-obsidian canvas tinted subtly toward team accent along tail
    const baseGrad = ctx.createLinearGradient(0, 0, W, 0);
    baseGrad.addColorStop(0.0, '#191411');
    baseGrad.addColorStop(0.42, '#221C17');
    baseGrad.addColorStop(1.0, `rgb(${Math.round(lerp(34, ar, 0.42))}, ${Math.round(lerp(28, ag, 0.42))}, ${Math.round(lerp(23, ab, 0.42))})`);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    // Woven heavy canvas warp/weft grain
    for (let y = 0; y < H; y += 4) {
      ctx.fillStyle = y % 8 === 0 ? 'rgba(239, 230, 212, 0.06)' : 'rgba(13, 10, 8, 0.14)';
      ctx.fillRect(0, y, W, 2);
    }
    for (let x = 0; x < W; x += 6) {
      ctx.fillStyle = x % 12 === 0 ? 'rgba(239, 230, 212, 0.04)' : 'rgba(13, 10, 8, 0.1)';
      ctx.fillRect(x, 0, 2, H);
    }

    // Thin top/bottom team-accent trim rails (keeps bot identities distinct cleanly)
    ctx.fillStyle = `rgb(${ar}, ${ag}, ${ab})`;
    ctx.fillRect(28, 14, W, 18);
    ctx.fillRect(28, H - 30, W, 14);

    // Off-center vertical checkered finish strip (Bone #EFE6D4 / Obsidian #0D0A08)
    const chkX = 44;
    const chkCols = 3;
    const chkCell = 28;
    const chkRows = Math.ceil(H / chkCell);
    for (let r = 0; r < chkRows; r++) {
      for (let col = 0; col < chkCols; col++) {
        ctx.fillStyle = (r + col) % 2 === 0 ? '#EFE6D4' : '#0D0A08';
        ctx.fillRect(chkX + col * chkCell, r * chkCell, chkCell, chkCell);
      }
    }
    // Crisp dark pinstripe separating finish strip from hazard field
    ctx.fillStyle = '#0D0A08';
    ctx.fillRect(chkX + chkCols * chkCell, 0, 6, H);

    // Bold slanted cadmium hazard chevrons (#F2C200) pointing into the wind
    ctx.fillStyle = '#F2C200';
    for (let k = 0; k < 3; k++) {
      const cx = 166 + k * 54;
      ctx.beginPath();
      ctx.moveTo(cx, 54);
      ctx.lineTo(cx + 28, 54);
      ctx.lineTo(cx + 66, 128);
      ctx.lineTo(cx + 28, 202);
      ctx.lineTo(cx, 202);
      ctx.lineTo(cx + 38, 128);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp Apollo crescent-moon-over-crater silhouette tucked on the upper tail
    const moonX = 374;
    const moonY = 92;
    ctx.save();
    ctx.fillStyle = '#EFE6D4';
    ctx.beginPath();
    ctx.arc(moonX, moonY, 34, 0, Math.PI * 2);
    ctx.fill();
    // Carve crescent shadow seamlessly using the exact canvas base gradient
    ctx.fillStyle = baseGrad;
    ctx.beginPath();
    ctx.arc(moonX + 15, moonY - 9, 29, 0, Math.PI * 2);
    ctx.fill();
    // Minimal crater horizon bar underneath crescent
    ctx.fillStyle = '#EFE6D4';
    ctx.beginPath();
    ctx.moveTo(moonX - 38, 146);
    ctx.lineTo(moonX - 18, 134);
    ctx.lineTo(moonX + 2, 142);
    ctx.lineTo(moonX + 24, 132);
    ctx.lineTo(moonX + 42, 146);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Scorched soot grime & lunar dust weathering along lower trailing hem
    const grime = ctx.createLinearGradient(0, H * 0.62, 0, H);
    grime.addColorStop(0, 'rgba(13, 10, 8, 0)');
    grime.addColorStop(1, 'rgba(13, 10, 8, 0.56)');
    ctx.fillStyle = grime;
    ctx.fillRect(0, H * 0.62, W, H * 0.38);

    const burn = ctx.createRadialGradient(432, 140, 12, 432, 140, 165);
    burn.addColorStop(0, 'rgba(13, 10, 8, 0.58)');
    burn.addColorStop(1, 'rgba(13, 10, 8, 0)');
    ctx.fillStyle = burn;
    ctx.fillRect(240, 0, W - 240, H);

    // Subtle weathered dust speckles across checkered strip & chevrons
    const frng = mulberry32(ar * 17 + ag * 31 + ab * 13);
    for (let s = 0; s < 42; s++) {
      ctx.fillStyle = frng() > 0.45 ? 'rgba(26, 20, 15, 0.36)' : 'rgba(218, 206, 184, 0.22)';
      ctx.fillRect(36 + frng() * 380, 18 + frng() * 218, 4 + frng() * 14, 2 + frng() * 8);
    }

    // Reinforced stitched canvas sleeve along flagpole edge
    ctx.fillStyle = 'rgba(13, 10, 8, 0.58)';
    ctx.fillRect(0, 0, 32, H);
    ctx.strokeStyle = 'rgba(239, 230, 212, 0.38)';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(34, 14);
    ctx.lineTo(34, H - 14);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Shrapnel / bullet pinholes punched cleanly through the cloth
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    const hrng = mulberry32(ar * 23 + ag * 11 + ab * 37);
    for (let h = 0; h < 6; h++) {
      ctx.beginPath();
      ctx.arc(200 + hrng() * 230, 52 + hrng() * 150, 3 + hrng() * 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    return createConfiguredTexture(
      c,
      THREE.SRGBColorSpace,
      aniso,
      THREE.ClampToEdgeWrapping,
      THREE.ClampToEdgeWrapping,
      1,
      1,
      disposables
    );
  };

  // ---------------------------------------------------------------------------
  // 8. WASTELAND INDUSTRIAL TRIM SHEET PBR SUITE (1024x1024, 8 horizontal bands)
  //    Horizontal U wraps seamlessly; V is ClampToEdge (band 0 at v=0..0.125).
  //    Per-band clamped Sobel normal prevents cross-band bleeding.
  // ---------------------------------------------------------------------------
  const TS = compact ? 512 : 1024;
  const TS_MASK = TS - 1;
  const BAND_H = TS >> 3;
  const trimHeight = new Float32Array(TS * TS);
  const [tsMapC, tsMapCtx] = makeCanvas(TS, TS);
  const tsMapImg = tsMapCtx.createImageData(TS, TS);
  const [tsRoughC, tsRoughCtx] = makeCanvas(TS, TS);
  const tsRoughImg = tsRoughCtx.createImageData(TS, TS);
  const [tsMetalC, tsMetalCtx] = makeCanvas(TS, TS);
  const tsMetalImg = tsMetalCtx.createImageData(TS, TS);
  const [tsNormC, tsNormCtx] = makeCanvas(TS, TS);
  const tsNormImg = tsNormCtx.createImageData(TS, TS);

  const trRng2 = mulberry32(9917);
  const trG16 = makeGrid(16, trRng2);
  const trG32 = makeGrid(32, trRng2);
  const trG64 = makeGrid(64, trRng2);
  const trG128 = makeGrid(128, trRng2);

  const tmD = tsMapImg.data;
  const trD = tsRoughImg.data;
  const tmtD = tsMetalImg.data;

  // Precompute 1D X-dependent fields (sinU24, dripU, brushU) so inner pixel loop skips trig & 2D calls
  const sinU24 = new Float32Array(TS);
  const brushX = new Float32Array(TS);
  for (let x = 0; x < TS; x++) {
    const u = x / TS;
    sinU24[x] = Math.sin(u * Math.PI * 2 * 24);
    brushX[x] = u * 0.25;
  }

  // Fast row-specialized periodic grid sampler (precomputes y0, y1, sy per row!)
  const sampleRowGrid = (
    grid: PeriodicGrid,
    u: number,
    row0: number,
    row1: number,
    sy: number
  ): number => {
    const n = grid.cells;
    const mask = grid.mask;
    const x = u * n;
    const ix = Math.floor(x);
    const x0 = ix & mask;
    const x1 = (x0 + 1) & mask;
    const fx = x - ix;
    const sx = fx * fx * (3 - 2 * fx);
    const g = grid.g;
    const a = g[row0 + x0];
    const b = g[row0 + x1];
    const c = g[row1 + x0];
    const d = g[row1 + x1];
    const top = a + (b - a) * sx;
    return top + ((c + (d - c) * sx) - top) * sy;
  };
  const rowParams = (grid: PeriodicGrid, tv: number): [number, number, number] => {
    const y = tv * grid.cells;
    const iy = Math.floor(y);
    const y0 = iy & grid.mask;
    const y1 = (y0 + 1) & grid.mask;
    const fy = y - iy;
    return [y0 * grid.cells, y1 * grid.cells, fy * fy * (3 - 2 * fy)];
  };

  for (let y = 0; y < TS; y++) {
    // Match Three.js CanvasTexture flipY=true so band 0 sits at v=[0..0.125]
    const threeV = 1 - (y + 0.5) / TS;
    const bandFloat = threeV * 8;
    const bandIdx = Math.min(7, Math.max(0, Math.floor(bandFloat)));
    const lv = bandFloat - bandIdx; // 0 = band bottom, 1 = band top
    const rowOff = y * TS;

    const [g16r0, g16r1, g16sy] = rowParams(trG16, threeV);
    const [g32r0, g32r1, g32sy] = rowParams(trG32, threeV);
    const [g64r0, g64r1, g64sy] = rowParams(trG64, threeV);
    const [g128r0, g128r1, g128sy] = rowParams(trG128, threeV);
    const [br64r0, br64r1, br64sy] = rowParams(trG64, threeV * 4.0);
    const [dr32r0, dr32r1, dr32sy] = rowParams(trG32, 0.14 + bandIdx * 0.11);

    for (let x = 0; x < TS; x++) {
      const u = x * (1 / TS);
      const idx = rowOff + x;
      const pi = idx * 4;

      const n16 = sampleRowGrid(trG16, u, g16r0, g16r1, g16sy);
      const n32 = sampleRowGrid(trG32, u, g32r0, g32r1, g32sy);
      const n64 = sampleRowGrid(trG64, u, g64r0, g64r1, g64sy);
      const n128 = sampleRowGrid(trG128, u, g128r0, g128r1, g128sy);
      const brushH = sampleRowGrid(trG64, brushX[x], br64r0, br64r1, br64sy);
      const drip = bandIdx === 0 || bandIdx === 7 ? sampleRowGrid(trG32, u, dr32r0, dr32r1, dr32sy) : 0;

      let cr = 72;
      let cg = 65;
      let cb = 59;
      let rough = 0.52;
      let metal = 0.82;
      let h = 0.5;

      if (bandIdx === 0) {
        // Band 0 (v: 0.000-0.125): Corrugated rusted steel sheeting
        const rib = sinU24[x];
        const ribClamp = rib < -0.74 ? -1 : rib > 0.74 ? 1 : rib * 1.35;
        const crown = ribClamp * 0.5 + 0.5; // 0 valley, 1 crest
        const valleyAO = lerp(0.54, 1.04, crown);
        h = 0.24 + crown * 0.62;
        const rustPatch = smoothstep(0.42, 0.78, n16 * 0.55 + n32 * 0.45 + (1 - crown) * 0.22);
        const sootLen = drip > 0.58 ? (drip - 0.58) * 1.65 : 0;
        const soot = lv > 1 - sootLen ? clamp01((lv - (1 - sootLen)) / Math.max(0.05, sootLen)) * 0.68 : 0;

        cr = lerp(84, 186, rustPatch) * valleyAO;
        cg = lerp(76, 86, rustPatch) * valleyAO;
        cb = lerp(68, 34, rustPatch) * valleyAO;
        rough = lerp(0.42, 0.94, rustPatch);
        metal = lerp(0.86, 0.06, rustPatch);
        h -= rustPatch * 0.08 + (n128 - 0.5) * 0.04;

        if (soot > 0) {
          cr = lerp(cr, 18, soot);
          cg = lerp(cg, 14, soot);
          cb = lerp(cb, 12, soot);
          rough = lerp(rough, 0.92, soot);
          metal *= 1 - soot * 0.8;
        }
        // Subtle top/bottom hem shadow
        if (lv < 0.08 || lv > 0.92) {
          const edge = lv < 0.08 ? 1 - lv / 0.08 : (lv - 0.92) / 0.08;
          cr *= 1 - edge * 0.45;
          cg *= 1 - edge * 0.45;
          cb *= 1 - edge * 0.45;
          h -= edge * 0.14;
        }
      } else if (bandIdx === 1) {
        // Band 1 (v: 0.125-0.250): Riveted armor bulkhead seam
        const seamD = Math.abs(lv - 0.5);
        const inSeam = seamD < 0.055 ? 1 - seamD / 0.055 : 0;
        const lipChip = seamD < 0.14 ? clamp01((1 - seamD / 0.14) * (n32 * 1.45 - 0.3)) : 0;
        const pit = smoothstep(0.56, 0.78, n16 * 0.5 + n32 * 0.32 + n64 * 0.18);

        cr = 78 + (brushH - 0.5) * 20;
        cg = 72 + (brushH - 0.5) * 18;
        cb = 66 + (brushH - 0.5) * 16;
        rough = 0.44 + (n64 - 0.5) * 0.12;
        metal = 0.86;
        h = 0.58 - inSeam * 0.42 + (brushH - 0.5) * 0.04;

        // Bare chipped steel rim along seam & rust pockets
        if (lipChip > 0.15) {
          cr = lerp(cr, 184, lipChip);
          cg = lerp(cg, 180, lipChip);
          cb = lerp(cb, 174, lipChip);
          rough = lerp(rough, 0.22, lipChip);
          metal = lerp(metal, 0.95, lipChip);
        }
        if (pit > 0.05) {
          cr = lerp(cr, 152, pit);
          cg = lerp(cg, 66, pit);
          cb = lerp(cb, 28, pit);
          rough = lerp(rough, 0.92, pit);
          metal = lerp(metal, 0.05, pit);
          h -= pit * 0.14;
        }
        if (inSeam > 0.02) {
          cr *= 1 - inSeam * 0.72;
          cg *= 1 - inSeam * 0.72;
          cb *= 1 - inSeam * 0.72;
          rough = Math.max(rough, 0.9);
          metal *= 1 - inSeam * 0.7;
        }

        // 16 periodic rivet/bolt heads on upper & lower bulkhead rows
        const cellU = ((u * 16) % 1) - 0.5;
        const dxR = cellU * (TS / 16);
        const dyR = (lv < 0.5 ? lv - 0.27 : lv - 0.73) * BAND_H;
        const dSq = dxR * dxR + dyR * dyR;
        if (dSq < 169.0) {
          const d = Math.sqrt(dSq);
          if (d < 8.5) {
            const dome = Math.sqrt(Math.max(0, 1 - dSq * (1 / 72.25)));
            h = Math.max(h, 0.62 + dome * 0.36);
            cr = 62 + dome * 124;
            cg = 56 + dome * 116;
            cb = 52 + dome * 110;
            rough = 0.4 - dome * 0.18;
            metal = 0.94;
          } else {
            const ao = 1 - (d - 8.5) * (1 / 4.5);
            cr *= 1 - ao * 0.4;
            cg *= 1 - ao * 0.4;
            cb *= 1 - ao * 0.4;
          }
        }
      } else if (bandIdx === 2) {
        // Band 2 (v: 0.250-0.375): Cadmium/Obsidian diagonal hazard chevron rail
        const inRail = lv > 0.11 && lv < 0.89;
        if (!inRail) {
          cr = 44 + (n64 - 0.5) * 16;
          cg = 39 + (n64 - 0.5) * 14;
          cb = 35 + (n64 - 0.5) * 12;
          rough = 0.48;
          metal = 0.84;
          h = 0.72 - Math.abs(lv - 0.5) * 0.2;
        } else {
          const stripePhase = (u * 12 + lv * 0.68) % 1;
          const isYellow = stripePhase < 0.52;
          const scratch = smoothstep(0.68, 0.86, n64 * 0.55 + n128 * 0.45);
          const dust = clamp01((0.36 - lv) * 1.45 + (n32 - 0.45) * 0.4);

          if (isYellow) {
            cr = 240;
            cg = 192;
            cb = 12;
            rough = 0.46;
            metal = 0.08;
          } else {
            cr = 22;
            cg = 18;
            cb = 15;
            rough = 0.54;
            metal = 0.1;
          }
          h = 0.52 + (n128 - 0.5) * 0.05;

          if (scratch > 0.05) {
            cr = lerp(cr, 152, scratch * 0.85);
            cg = lerp(cg, 146, scratch * 0.85);
            cb = lerp(cb, 138, scratch * 0.85);
            rough = lerp(rough, 0.26, scratch);
            metal = lerp(metal, 0.92, scratch);
            h -= scratch * 0.12;
          }
          if (dust > 0.05) {
            const dm = dust * 0.42;
            cr = lerp(cr, 186, dm);
            cg = lerp(cg, 174, dm);
            cb = lerp(cb, 152, dm);
            rough = lerp(rough, 0.93, dm);
            metal *= 1 - dm * 0.75;
          }
        }
      } else if (bandIdx === 3) {
        // Band 3 (v: 0.375-0.500): Louvered industrial vent slats
        const frameV = lv < 0.09 || lv > 0.91;
        const u4 = (u * 4) % 1;
        const frameU = u4 < 0.045 || u4 > 0.955;
        if (frameV || frameU) {
          cr = 64 + (n64 - 0.5) * 18;
          cg = 58 + (n64 - 0.5) * 16;
          cb = 52 + (n64 - 0.5) * 14;
          rough = 0.48;
          metal = 0.82;
          h = 0.82;
        } else {
          const slatPhase = ((lv - 0.09) * (5 / 0.82)) % 1;
          if (slatPhase < 0.28) {
            // Deep recessed dark interior vent gap
            cr = 12;
            cg = 10;
            cb = 9;
            rough = 0.96;
            metal = 0.12;
            h = 0.12;
          } else {
            // Sloped metal fin with pale regolith dust settled along top face
            const finT = (slatPhase - 0.28) * (1 / 0.72);
            const shade = lerp(0.58, 1.06, finT);
            const dust = smoothstep(0.58, 0.96, finT) * (0.45 + n32 * 0.35);
            cr = lerp(74 * shade, 184, dust);
            cg = lerp(67 * shade, 172, dust);
            cb = lerp(62 * shade, 150, dust);
            rough = lerp(0.42, 0.95, dust);
            metal = lerp(0.84, 0.08, dust);
            h = 0.28 + finT * 0.58;
          }
        }
      } else if (bandIdx === 4) {
        // Band 4 (v: 0.500-0.625): Bolted structural I-beam / girder flange
        const isFlange = lv < 0.22 || lv > 0.78;
        const gussetU = (u * 4) % 1;
        const isGusset = Math.abs(gussetU - 0.5) < 0.04;
        const edgeRust = smoothstep(0.52, 0.78, n16 * 0.45 + n32 * 0.35 + (Math.abs(lv - 0.5) > 0.22 && Math.abs(lv - 0.5) < 0.34 ? 0.26 : 0));

        if (isFlange) {
          cr = 86 + (brushH - 0.5) * 20;
          cg = 79 + (brushH - 0.5) * 18;
          cb = 73 + (brushH - 0.5) * 16;
          rough = 0.4;
          metal = 0.88;
          h = 0.86;
          const cellU = ((u * 16) % 1) - 0.5;
          const dxB = cellU * (TS / 16);
          const dyB = (lv < 0.5 ? lv - 0.11 : lv - 0.89) * BAND_H;
          const bSq = dxB * dxB + dyB * dyB;
          if (bSq < 56.25) {
            const dome = Math.sqrt(Math.max(0, 1 - bSq * (1 / 56.25)));
            h = 0.9 + dome * 0.1;
            cr = 104 + dome * 78;
            cg = 98 + dome * 72;
            cb = 92 + dome * 68;
            rough = 0.28;
            metal = 0.94;
          }
        } else {
          // Recessed web channel + gusset stiffener ribs
          cr = isGusset ? 78 : 48;
          cg = isGusset ? 70 : 43;
          cb = isGusset ? 64 : 39;
          rough = isGusset ? 0.46 : 0.62;
          metal = isGusset ? 0.86 : 0.76;
          h = isGusset ? 0.68 : 0.28;
          if (Math.abs(Math.abs(gussetU - 0.5) - 0.04) < 0.012) {
            // Weld bead along gusset joint
            const bead = 0.7 + 0.3 * Math.sin(lv * Math.PI * 18);
            cr = lerp(cr, 128, bead * 0.55);
            cg = lerp(cg, 96, bead * 0.55);
            cb = lerp(cb, 74, bead * 0.55);
            h += bead * 0.12;
          }
        }
        if (edgeRust > 0.05) {
          cr = lerp(cr, 162, edgeRust * 0.72);
          cg = lerp(cg, 72, edgeRust * 0.72);
          cb = lerp(cb, 30, edgeRust * 0.72);
          rough = lerp(rough, 0.93, edgeRust * 0.8);
          metal = lerp(metal, 0.05, edgeRust * 0.8);
        }
      } else if (bandIdx === 5) {
        // Band 5 (v: 0.625-0.750): Embossed diamond-plate catwalk grating
        const gx = Math.floor(u * 24);
        const gy = Math.floor(lv * 4);
        const fx = (u * 24) - gx - 0.5;
        const fy = (lv * 4) - gy - 0.5;
        const sign = ((gx + gy) & 1) === 0 ? 1 : -1;
        const lx = (fx - fy * sign) * 0.70710678;
        const ly = (fx * sign + fy) * 0.70710678;
        const txN = lx * (1 / 0.34);
        const tyN = ly * (1 / 0.12);
        const tSq = txN * txN + tyN * tyN;
        const tread = tSq < 1.0 ? clamp01((1 - Math.sqrt(tSq)) * 2.4) : 0;

        const baseGrime = smoothstep(0.35, 0.78, n32 * 0.6 + n64 * 0.4);
        cr = lerp(48, 92, baseGrime * 0.4) * (1 - baseGrime * 0.18);
        cg = lerp(44, 58, baseGrime * 0.4) * (1 - baseGrime * 0.18);
        cb = lerp(40, 42, baseGrime * 0.4) * (1 - baseGrime * 0.18);
        rough = lerp(0.68, 0.92, baseGrime);
        metal = lerp(0.72, 0.25, baseGrime);
        h = 0.34 + (n128 - 0.5) * 0.06;

        if (tread > 0) {
          // Polished worn high-spots on raised diamond lozenges
          cr = lerp(cr, 182, tread * 0.85);
          cg = lerp(cg, 178, tread * 0.85);
          cb = lerp(cb, 172, tread * 0.85);
          rough = lerp(rough, 0.24, tread);
          metal = lerp(metal, 0.95, tread);
          h += tread * 0.48;
        }
      } else if (bandIdx === 6) {
        // Band 6 (v: 0.750-0.875): Brushed gunmetal steel trim strip
        const chamfer = lv < 0.1 || lv > 0.9;
        const seamU = (u * 2) % 1;
        const vSeam = seamU < 0.01 || seamU > 0.99;
        const streak = (brushH - 0.5) * 28 + (n128 - 0.5) * 10;

        cr = 98 + streak;
        cg = 94 + streak;
        cb = 89 + streak;
        rough = 0.32 + (brushH - 0.5) * 0.14;
        metal = 0.9;
        h = 0.62 + (brushH - 0.5) * 0.06;

        if (chamfer) {
          const edgeT = lv < 0.1 ? 1 - lv * 10 : (lv - 0.9) * 10;
          cr += edgeT * 26;
          cg += edgeT * 24;
          cb += edgeT * 22;
          rough = Math.max(0.22, rough - edgeT * 0.08);
          h -= edgeT * 0.22;
        }
        if (vSeam) {
          cr *= 0.35;
          cg *= 0.35;
          cb *= 0.35;
          rough = 0.86;
          metal = 0.25;
          h = 0.22;
        }
      } else {
        // Band 7 (v: 0.875-1.000): Heavily regolith-dusted & oil-stained Jersey base
        const agg = (n64 - 0.5) * 34 + (n128 - 0.5) * 24;
        cr = 98 + agg;
        cg = 92 + agg;
        cb = 84 + agg;
        rough = 0.92 + (n128 - 0.5) * 0.08;
        metal = 0.04;
        h = 0.52 + (n64 - 0.5) * 0.16 + (n128 - 0.5) * 0.09;

        // Heavy bone-dust regolith splash along bottom skirt
        const dustSplash = clamp01((0.55 - lv) * 1.9 + (n32 - 0.45) * 0.45);
        if (dustSplash > 0) {
          const dm = dustSplash * 0.68;
          cr = lerp(cr, 198, dm);
          cg = lerp(cg, 187, dm);
          cb = lerp(cb, 166, dm);
          rough = Math.max(rough, 0.97);
        }

        // Weeping dark oil/coolant drip trails from upper seam edge
        if (drip > 0.6) {
          const len = (drip - 0.6) * 2.2;
          if (lv > 1 - len) {
            const df = clamp01((lv - (1 - len)) / Math.max(0.08, len)) * 0.72;
            cr = lerp(cr, 20, df);
            cg = lerp(cg, 15, df);
            cb = lerp(cb, 11, df);
            rough = lerp(rough, 0.22, df);
            metal = lerp(metal, 0.12, df);
          }
        }
      }

      trimHeight[idx] = clamp01(h);
      tmD[pi] = clampByte(cr);
      tmD[pi + 1] = clampByte(cg);
      tmD[pi + 2] = clampByte(cb);
      tmD[pi + 3] = 255;

      const rB = clampByte(clamp01(rough) * 255);
      trD[pi] = rB;
      trD[pi + 1] = rB;
      trD[pi + 2] = rB;
      trD[pi + 3] = 255;

      const mB = clampByte(clamp01(metal) * 255);
      tmtD[pi] = mB;
      tmtD[pi + 1] = mB;
      tmtD[pi + 2] = mB;
      tmtD[pi + 3] = 255;
    }
  }
  tsMapCtx.putImageData(tsMapImg, 0, 0);
  tsRoughCtx.putImageData(tsRoughImg, 0, 0);
  tsMetalCtx.putImageData(tsMetalImg, 0, 0);

  // Per-band clamped Sobel normal (U wraps seamlessly, V clamps inside each 128px band)
  const tnD = tsNormImg.data;
  for (let y = 0; y < TS; y++) {
    const bandTop = Math.floor(y / BAND_H) * BAND_H;
    const bandBot = bandTop + BAND_H - 1;
    const yU = y > bandTop ? y - 1 : bandTop;
    const yD = y < bandBot ? y + 1 : bandBot;
    const rowU = yU * TS;
    const rowC = y * TS;
    const rowD = yD * TS;
    for (let x = 0; x < TS; x++) {
      const xL = (x - 1) & TS_MASK;
      const xR = (x + 1) & TS_MASK;
      const tl = trimHeight[rowU + xL];
      const t = trimHeight[rowU + x];
      const tr = trimHeight[rowU + xR];
      const l = trimHeight[rowC + xL];
      const r = trimHeight[rowC + xR];
      const bl = trimHeight[rowD + xL];
      const b = trimHeight[rowD + x];
      const br = trimHeight[rowD + xR];

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);
      const nx = -dX * 6.8;
      const ny = -dY * 6.8;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1.0);
      const pi = (rowC + x) * 4;
      tnD[pi] = clampByte((nx * inv * 0.5 + 0.5) * 255);
      tnD[pi + 1] = clampByte((ny * inv * 0.5 + 0.5) * 255);
      tnD[pi + 2] = clampByte((inv * 0.5 + 0.5) * 255);
      tnD[pi + 3] = 255;
    }
  }
  tsNormCtx.putImageData(tsNormImg, 0, 0);

  const trimSheetMap = createConfiguredTexture(
    tsMapC,
    THREE.SRGBColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );
  const trimSheetNormal = createConfiguredTexture(
    tsNormC,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );
  const trimSheetRoughness = createConfiguredTexture(
    tsRoughC,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );
  const trimSheetMetalness = createConfiguredTexture(
    tsMetalC,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 9. BAKED STATIC COLONY GROUND LIGHTMAP (512x512, additive-safe black edge)
  //    Warm sodium/amber gantry floodlight pools, cool sapphire Earthshine
  //    corner fill, projected truss shadows, and dark tire-oil center bays.
  // ---------------------------------------------------------------------------
  const LM = 512;
  const [lmCanvas, lmCtx] = makeCanvas(LM, LM);
  lmCtx.fillStyle = '#000000';
  lmCtx.fillRect(0, 0, LM, LM);

  // Cool sapphire Earthshine grazing outer diagonal corners
  for (const [ex, ey] of [
    [92, 92],
    [420, 420],
  ]) {
    const eg = lmCtx.createRadialGradient(ex, ey, 16, ex, ey, 220);
    eg.addColorStop(0.0, 'rgba(46, 98, 178, 0.56)');
    eg.addColorStop(0.5, 'rgba(26, 56, 112, 0.24)');
    eg.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    lmCtx.fillStyle = eg;
    lmCtx.fillRect(0, 0, LM, LM);
  }

  // Additive warm sodium/amber gantry floodlight pools across launch lanes
  lmCtx.save();
  lmCtx.globalCompositeOperation = 'lighter';
  const pools: Array<[number, number, number, string]> = [
    [138, 226, 165, 'rgba(255, 186, 92, 0.72)'],
    [374, 226, 165, 'rgba(255, 186, 92, 0.72)'],
    [164, 336, 132, 'rgba(224, 132, 42, 0.48)'],
    [348, 336, 132, 'rgba(224, 132, 42, 0.48)'],
    [256, 256, 196, 'rgba(182, 98, 34, 0.40)'],
  ];
  for (const [px, py, rad, col] of pools) {
    const pg = lmCtx.createRadialGradient(px, py, 10, px, py, rad);
    pg.addColorStop(0.0, col);
    pg.addColorStop(0.45, 'rgba(199, 91, 33, 0.24)');
    pg.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    lmCtx.fillStyle = pg;
    lmCtx.beginPath();
    lmCtx.arc(px, py, rad, 0, Math.PI * 2);
    lmCtx.fill();
  }
  lmCtx.restore();

  // Projected diagonal gantry truss shadow strips slicing across sodium pools
  lmCtx.save();
  lmCtx.translate(256, 240);
  lmCtx.rotate(-0.19);
  lmCtx.fillStyle = 'rgba(0, 0, 0, 0.62)';
  lmCtx.fillRect(-260, -18, 520, 12);
  lmCtx.fillRect(-260, 18, 520, 12);
  lmCtx.strokeStyle = 'rgba(0, 0, 0, 0.56)';
  lmCtx.lineWidth = 7;
  for (let bx = -220; bx <= 220; bx += 44) {
    lmCtx.beginPath();
    lmCtx.moveTo(bx, -16);
    lmCtx.lineTo(bx + 22, 26);
    lmCtx.lineTo(bx + 44, -16);
    lmCtx.stroke();
  }
  lmCtx.restore();

  // Dark tire-oil center bay darkening along starting grid slots
  for (const [bx, by] of [
    [214, 212],
    [298, 212],
    [214, 304],
    [298, 304],
    [214, 386],
    [298, 386],
  ]) {
    const og = lmCtx.createRadialGradient(bx, by, 6, bx, by, 40);
    og.addColorStop(0.0, 'rgba(0, 0, 0, 0.72)');
    og.addColorStop(0.65, 'rgba(0, 0, 0, 0.34)');
    og.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    lmCtx.fillStyle = og;
    lmCtx.beginPath();
    lmCtx.arc(bx, by, 40, 0, Math.PI * 2);
    lmCtx.fill();
  }

  // Smooth elliptical falloff to pure #000000 edges (zero quad border under AdditiveBlending)
  const edgeMask = lmCtx.createRadialGradient(256, 256, 130, 256, 256, 252);
  edgeMask.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
  edgeMask.addColorStop(0.7, 'rgba(0, 0, 0, 0.32)');
  edgeMask.addColorStop(1.0, 'rgba(0, 0, 0, 1)');
  lmCtx.fillStyle = edgeMask;
  lmCtx.fillRect(0, 0, LM, LM);

  const colonyLightmap = createConfiguredTexture(
    lmCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );

  return {
    regolithMap,
    regolithNormal,
    regolithRoughness,
    regolithBump,
    trackMap,
    trackBump,
    earthMap,
    earthCloudMap,
    dustSprite,
    tireTrackMap,
    contactShadow,
    rustPlateMap,
    rustNormal,
    rustRoughness,
    rustMetalness,
    rustAO,
    rustBump,
    paintWearMap,
    paintWearNormal,
    paintWearRoughness,
    paintWearMetalness,
    paintWearAO,
    burntExhaustMap,
    burntExhaustRoughness,
    burntExhaustMetalness,
    burntExhaustBump,
    oilStainDecal,
    trimSheetMap,
    trimSheetNormal,
    trimSheetRoughness,
    trimSheetMetalness,
    colonyLightmap,
    warFlagMap,
    colonySignMap,
    carNumberDecal,
    dispose: () => {
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
      disposables.length = 0;
    },
  };
}
