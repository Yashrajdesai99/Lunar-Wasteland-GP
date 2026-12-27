import * as THREE from 'three';

export interface MdxTexturePack {
  sandAlbedo: THREE.CanvasTexture;
  sandNormal: THREE.CanvasTexture;
  sandRough: THREE.CanvasTexture;
  roadAlbedo: THREE.CanvasTexture;
  roadNormal: THREE.CanvasTexture;
  roadRough: THREE.CanvasTexture;
  cliffAlbedo: THREE.CanvasTexture;
  cliffNormal: THREE.CanvasTexture;
  boulderAlbedo: THREE.CanvasTexture;
  boulderNormal: THREE.CanvasTexture;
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
  list: THREE.Texture[]
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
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

      // Organic isotropic desert sand grain (zero harsh horizontal washboard stripes!)
      const ripple = 0.5 + 0.5 * Math.sin((v * 2.0 + u * 1.0 + (nMacro - 0.5) * 2.8 + (nMid - 0.5) * 1.1) * Math.PI * 2);

      const patchDark = Math.max(0, Math.min(1, (nMacro - 0.32) * 1.6));
      const h = ripple * 0.04 + nMid * 0.30 + nFine * 0.30 + nGrit * 0.22 + grain * 0.14;
      const idx = y * sz + x;
      sandH[idx] = h;

      // Cohesive warm sun-baked sand orange tones (matte, natural, zero blown-out white!)
      const gravelTint = nFine > 0.72 && nGrit > 0.60 ? -22 : 0;
      const r = 178 + ripple * 4 - patchDark * 28 + (nMid - 0.5) * 22 + (grain - 0.5) * 22 + gravelTint;
      const g = 109 + ripple * 3 - patchDark * 20 + (nMid - 0.5) * 16 + (grain - 0.5) * 15 + gravelTint * 0.72;
      const b = 60 + ripple * 2 - patchDark * 13 + (nMid - 0.5) * 10 + (grain - 0.5) * 10 + gravelTint * 0.5;

      const pi = idx * 4;
      sandImg.data[pi] = clampByte(r);
      sandImg.data[pi + 1] = clampByte(g);
      sandImg.data[pi + 2] = clampByte(b);
      sandImg.data[pi + 3] = 255;

      // High dry desert roughness (225..252 -> 0.88..0.99)
      const rv = clampByte(234 - patchDark * 16 + (grain - 0.5) * 18 + ripple * 10);
      roughImg.data[pi] = rv;
      roughImg.data[pi + 1] = rv;
      roughImg.data[pi + 2] = rv;
      roughImg.data[pi + 3] = 255;
    }
  }
  sandCtx.putImageData(sandImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  // Scatter crisp pebbles & gravel specks with tiny darkened base shadows (wrapped seamlessly!)
  const pebbleCount = isLight ? 420 : 1200;
  for (let i = 0; i < pebbleCount; i++) {
    const px = rng() * sz;
    const py = rng() * sz;
    const pr = 0.7 + Math.pow(rng(), 2.6) * (isLight ? 2.6 : 3.8);
    const tone = rng();
    const fill =
      tone > 0.72
        ? 'rgba(218,162,110,0.85)'
        : tone > 0.35
          ? 'rgba(130,68,36,0.88)'
          : 'rgba(72,38,22,0.92)';
    for (const ox of [-sz, 0, sz]) {
      for (const oy of [-sz, 0, sz]) {
        const cx = px + ox;
        const cy = py + oy;
        if (cx < -6 || cx > sz + 6 || cy < -6 || cy > sz + 6) continue;
        sandCtx.fillStyle = 'rgba(42,20,10,0.34)';
        sandCtx.beginPath();
        sandCtx.ellipse(cx + pr * 0.35, cy + pr * 0.35, pr * 1.15, pr * 0.75, rng() * 3.14, 0, Math.PI * 2);
        sandCtx.fill();

        sandCtx.fillStyle = fill;
        sandCtx.beginPath();
        sandCtx.ellipse(cx, cy, pr * 1.05, pr * 0.68, rng() * 3.14, 0, Math.PI * 2);
        sandCtx.fill();

        const ix = Math.floor(cx) & (sz - 1);
        const iy = Math.floor(cy) & (sz - 1);
        sandH[iy * sz + ix] = Math.min(1, sandH[iy * sz + ix] + 0.42);
      }
    }
  }
  const sandNormC = bakeSobelNormal(sandH, sz, isLight ? 0.9 : 1.3);

  // ── 2. Packed Dirt Canyon Path (U across road, V along road: worn racing line + pressed tire tracks!) ──
  const roadH = new Float32Array(sz * sz);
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
      const tireTread = (0.68 + 0.32 * Math.sin(v * Math.PI * 2 * 48.0)) * Math.min(1, trackPairA + trackPairB);

      // Loose dusty sand & gravel shoulders outside racing line (zero horizontal stripes!)
      const shoulder = Math.max(0, Math.min(1, (distCenter - 0.48) / 0.52));
      const rockChip = nFine > 0.75 && nGrit > 0.56 ? 1 : 0;

      const h =
        0.5 +
        (nMid - 0.5) * 0.14 +
        (nFine - 0.5) * 0.14 +
        (grain - 0.5) * 0.10 -
        tireTread * 0.16 -
        groove * 0.05 +
        shoulder * rockChip * 0.12;
      const idx = y * sz + x;
      roadH[idx] = Math.max(0, Math.min(1, h));

      // Warm orange dusty dirt edges -> darker compacted terracotta-umber racing line -> crisp pressed tire ruts
      let r = 182 + shoulder * 12 - groove * 44 - tireTread * 36 + (nMacro - 0.5) * 20 + (grain - 0.5) * 16;
      let g = 112 + shoulder * 9 - groove * 32 - tireTread * 26 + (nMacro - 0.5) * 13 + (grain - 0.5) * 12;
      let b = 62 + shoulder * 6 - groove * 20 - tireTread * 16 + (nMacro - 0.5) * 8 + (grain - 0.5) * 8;
      if (shoulder > 0.22 && rockChip) {
        r -= 24;
        g -= 18;
        b -= 12;
      }

      const pi = idx * 4;
      roadImg.data[pi] = clampByte(r);
      roadImg.data[pi + 1] = clampByte(g);
      roadImg.data[pi + 2] = clampByte(b);
      roadImg.data[pi + 3] = 255;

      // Smoother packed dirt in racing groove & tire ruts (0.76..0.84) vs bone-dry dusty shoulders (0.95..0.99)
      const rough = clampByte(248 - groove * 36 - tireTread * 24 + shoulder * 8 + (grain - 0.5) * 10);
      roadRImg.data[pi] = rough;
      roadRImg.data[pi + 1] = rough;
      roadRImg.data[pi + 2] = rough;
      roadRImg.data[pi + 3] = 255;
    }
  }
  roadCtx.putImageData(roadImg, 0, 0);
  roadRCtx.putImageData(roadRImg, 0, 0);

  // Add dusty loose pebbles along road margins
  const edgePebbles = isLight ? 280 : 750;
  for (let i = 0; i < edgePebbles; i++) {
    const side = rng() > 0.5 ? 1 : -1;
    const u = 0.5 + side * (0.28 + Math.pow(rng(), 0.72) * 0.22);
    const px = u * sz;
    const py = rng() * sz;
    const pr = 0.8 + Math.pow(rng(), 2.4) * 3.0;
    roadCtx.fillStyle = rng() > 0.4 ? 'rgba(98,48,26,0.72)' : 'rgba(176,112,66,0.75)';
    roadCtx.beginPath();
    roadCtx.ellipse(px, py, pr * 1.15, pr * 0.72, rng() * 3.14, 0, Math.PI * 2);
    roadCtx.fill();
  }
  const roadNormC = bakeSobelNormal(roadH, sz, isLight ? 0.75 : 1.15);

  // ── 3. Stratified Canyon Cliff Wall (stacked pages of orange, rust-red, tan, brown + vertical fractures!) ──
  const cliffH = new Float32Array(sz * sz);
  const cliffC = document.createElement('canvas');
  cliffC.width = sz;
  cliffC.height = sz;
  const cliffCtx = cliffC.getContext('2d')!;
  const cliffImg = cliffCtx.createImageData(sz, sz);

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
      const bandCoord = ((warpV * 7.0) % strataStops.length + strataStops.length) % strataStops.length;
      const b0 = Math.floor(bandCoord);
      const b1 = (b0 + 1) % strataStops.length;
      const bf = bandCoord - b0;
      const shelf = bf * bf * (3 - 2 * bf);

      // Soft horizontal rock seam / ledge shadow between pages of stone
      const seamLine = Math.exp(-Math.pow(Math.min(bf, 1 - bf) / 0.14, 2));
      const thinStriation = Math.sin(warpV * Math.PI * 2 * 24.0 + nFine * 2.4) * 0.5 + 0.5;

      // Vertical erosion fractures / cracks running down cliff face (subtle, natural, zero aliasing)
      const vWarp = u + (nMid - 0.5) * 0.065 + (nFine - 0.5) * 0.028;
      const crackWave1 = Math.abs(Math.sin(vWarp * Math.PI * 2 * 3.0));
      const crackWave2 = Math.abs(Math.sin((vWarp * 7.0 + nMacro * 1.2) * Math.PI));
      const vCrack = Math.pow(1 - Math.min(1, crackWave1 * 3.2), 2.2) * 0.55 + Math.pow(1 - Math.min(1, crackWave2 * 3.8), 2.4) * 0.38;
      const slabEdge = Math.sin(vWarp * Math.PI * 2 * 3.0 + Math.floor(bandCoord) * 1.4) * 0.5 + 0.5;

      const idx = y * sz + x;
      const h =
        0.5 +
        (shelf - 0.5) * 0.18 +
        (thinStriation - 0.5) * 0.09 +
        (slabEdge - 0.5) * 0.14 +
        (nFine - 0.5) * 0.14 +
        (nGrit - 0.5) * 0.10 -
        seamLine * 0.22 -
        Math.min(1, vCrack) * 0.26;
      cliffH[idx] = Math.max(0, Math.min(1, h));

      const c0 = strataStops[b0];
      const c1 = strataStops[b1];
      let r = c0[0] + (c1[0] - c0[0]) * shelf;
      let g = c0[1] + (c1[1] - c0[1]) * shelf;
      let b = c0[2] + (c1[2] - c0[2]) * shelf;

      // Soft rock grain, dusting & subtle crevice darkening
      const lightMul =
        0.88 +
        thinStriation * 0.14 +
        (nGrit - 0.5) * 0.14 -
        seamLine * 0.20 -
        Math.min(1, vCrack) * 0.28;
      r *= lightMul;
      g *= lightMul;
      b *= lightMul;

      const pi = idx * 4;
      cliffImg.data[pi] = clampByte(r);
      cliffImg.data[pi + 1] = clampByte(g);
      cliffImg.data[pi + 2] = clampByte(b);
      cliffImg.data[pi + 3] = 255;
    }
  }
  cliffCtx.putImageData(cliffImg, 0, 0);
  const cliffNormC = bakeSobelNormal(cliffH, sz, isLight ? 1.1 : 1.6);

  // ── 4. Cracked Pitted Sandstone Boulder Texture ──
  const bldH = new Float32Array(sz * sz);
  const bldC = document.createElement('canvas');
  bldC.width = sz;
  bldC.height = sz;
  const bldCtx = bldC.getContext('2d')!;
  const bldImg = bldCtx.createImageData(sz, sz);

  for (let y = 0; y < sz; y++) {
    const v = y / sz;
    for (let x = 0; x < sz; x++) {
      const u = x / sz;
      const n1 = samplePeriodic(g8, u, v);
      const n2 = samplePeriodic(g16, u, v);
      const n3 = samplePeriodic(g32, u, v);
      const n4 = samplePeriodic(g64, u, v);
      const pit = n3 < 0.24 && n4 < 0.34 ? 1 : 0;
      const ridge = 1 - Math.abs(n2 * 2 - 1);
      const crack = Math.pow(Math.max(0, 1 - Math.abs(n1 * 2 - 1 + (n3 - 0.5) * 0.5) * 5.2), 2.4);
      const strata = Math.sin((v * 8.0 + n1 * 0.9) * Math.PI * 2) * 0.5 + 0.5;

      const idx = y * sz + x;
      bldH[idx] = Math.max(
        0,
        Math.min(1, 0.52 + (ridge - 0.5) * 0.22 + (n3 - 0.5) * 0.16 + (n4 - 0.5) * 0.12 - pit * 0.32 - crack * 0.45)
      );

      const shade = 0.80 + strata * 0.14 + (n4 - 0.5) * 0.16 - pit * 0.22 - crack * 0.36;
      const pi = idx * 4;
      bldImg.data[pi] = clampByte((158 + (n1 - 0.5) * 28) * shade);
      bldImg.data[pi + 1] = clampByte((92 + (n1 - 0.5) * 20) * shade);
      bldImg.data[pi + 2] = clampByte((54 + (n1 - 0.5) * 14) * shade);
      bldImg.data[pi + 3] = 255;
    }
  }
  bldCtx.putImageData(bldImg, 0, 0);
  const bldNormC = bakeSobelNormal(bldH, sz, isLight ? 1.9 : 2.8);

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
    roadAlbedo: makeTex(roadC, true, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list),
    roadNormal: makeTex(roadNormC, false, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list),
    roadRough: makeTex(roadRC, false, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list),
    cliffAlbedo: makeTex(cliffC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    cliffNormal: makeTex(cliffNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    boulderAlbedo: makeTex(bldC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
    boulderNormal: makeTex(bldNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list),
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
