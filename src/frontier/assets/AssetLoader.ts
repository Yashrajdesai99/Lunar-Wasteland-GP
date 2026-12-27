import * as THREE from 'three';
import { AssetManager } from '../core/AssetManager';
import { mulberry32 } from '../world/TerrainNoise';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  aoMap?: THREE.CanvasTexture;
}

/** Deterministic seamless tileable value noise in [0, 1] using toroidal wrapping. */
function makeTileNoise(size: number, cells: number, seed: number): Float32Array {
  const rng = mulberry32(seed);
  const grid = new Float32Array(cells * cells);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cells;
    const iy0 = Math.floor(gy) % cells;
    const iy1 = (iy0 + 1) % cells;
    const fy = gy - Math.floor(gy);
    const sy = fy * fy * (3 - 2 * fy);
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const ix0 = Math.floor(gx) % cells;
      const ix1 = (ix0 + 1) % cells;
      const fx = gx - Math.floor(gx);
      const sx = fx * fx * (3 - 2 * fx);
      const a = grid[iy0 * cells + ix0];
      const b = grid[iy0 * cells + ix1];
      const c = grid[iy1 * cells + ix0];
      const d = grid[iy1 * cells + ix1];
      out[y * size + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    }
  }
  return out;
}

function tileFbm(size: number, baseCells: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const n = makeTileNoise(size, Math.min(size, baseCells << o), seed + o * 1747);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    norm += amp;
    amp *= 0.5;
  }
  const inv = norm > 0 ? 1 / norm : 1;
  for (let i = 0; i < out.length; i++) out[i] *= inv;
  return out;
}

function heightToNormalData(height: Float32Array, size: number, strength: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const hL = height[y * size + xm];
      const hR = height[y * size + xp];
      const hU = height[ym * size + x];
      const hD = height[yp * size + x];
      let nx = (hL - hR) * strength;
      let ny = (hU - hD) * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  return data;
}

function makeCanvasTex(
  size: number,
  rgba: Uint8ClampedArray,
  srgb: boolean,
  anisotropy: number,
  repeat = 1
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  img.data.set(rgba);
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates crisp tileable procedural Voronoi crack edge field in [0, 1] (0 = on crack).
 */
function makeTileVoronoiEdge(size: number, cells: number, seed: number): Float32Array {
  const rng = mulberry32(seed);
  const ptsX = new Float32Array(cells * cells);
  const ptsY = new Float32Array(cells * cells);
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      ptsX[cy * cells + cx] = cx + 0.14 + rng() * 0.72;
      ptsY[cy * cells + cx] = cy + 0.14 + rng() * 0.72;
    }
  }
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const py = (y / size) * cells;
    const iy = Math.floor(py);
    for (let x = 0; x < size; x++) {
      const px = (x / size) * cells;
      const ix = Math.floor(px);
      let d1 = 999;
      let d2 = 999;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = ((ix + dx) % cells + cells) % cells;
          const cy = ((iy + dy) % cells + cells) % cells;
          const fx = ptsX[cy * cells + cx] + (ix + dx - cx);
          const fy = ptsY[cy * cells + cx] + (iy + dy - cy);
          const d = (fx - px) * (fx - px) + (fy - py) * (fy - py);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }
      out[y * size + x] = Math.min(1, Math.sqrt(d2) - Math.sqrt(d1));
    }
  }
  return out;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Generates and caches all procedural PBR material packs required by THE LAST FRONTIER:
 * fine sand, red sandstone rock, cracked salt/dry earth, weathered asphalt, industrial rust,
 * corrugated steel, weathered concrete, gravel/industrial dirt.
 */
export class FrontierAssetLoader {
  private readonly assets: AssetManager;
  private anisotropy: number;

  constructor(assets: AssetManager, anisotropy: number) {
    this.assets = assets;
    this.anisotropy = anisotropy;
  }

  public getTerrainTextures(): {
    sandMap: THREE.CanvasTexture;
    sandNormal: THREE.CanvasTexture;
    rockMap: THREE.CanvasTexture;
    rockNormal: THREE.CanvasTexture;
    saltMap: THREE.CanvasTexture;
    saltNormal: THREE.CanvasTexture;
    gravelMap: THREE.CanvasTexture;
    gravelNormal: THREE.CanvasTexture;
    detailNormal: THREE.CanvasTexture;
  } {
    const existing = this.assets.getTexture('terrain:sandMap') as THREE.CanvasTexture | undefined;
    if (existing) {
      return {
        sandMap: existing,
        sandNormal: this.assets.getTexture('terrain:sandNormal') as THREE.CanvasTexture,
        rockMap: this.assets.getTexture('terrain:rockMap') as THREE.CanvasTexture,
        rockNormal: this.assets.getTexture('terrain:rockNormal') as THREE.CanvasTexture,
        saltMap: this.assets.getTexture('terrain:saltMap') as THREE.CanvasTexture,
        saltNormal: this.assets.getTexture('terrain:saltNormal') as THREE.CanvasTexture,
        gravelMap: this.assets.getTexture('terrain:gravelMap') as THREE.CanvasTexture,
        gravelNormal: this.assets.getTexture('terrain:gravelNormal') as THREE.CanvasTexture,
        detailNormal: this.assets.getTexture('terrain:detailNormal') as THREE.CanvasTexture,
      };
    }

    const sz = 512;

    // 1. Fine wind-rippled desert sand
    const sandFbm = tileFbm(sz, 6, 5, 1001);
    const sandFine = makeTileNoise(sz, 96, 1099);
    const sandH = new Float32Array(sz * sz);
    const sandCol = new Uint8ClampedArray(sz * sz * 4);
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const i = y * sz + x;
        const ripplePhase =
          ((x * 10) / sz + (y * 3) / sz + (sandFbm[i] - 0.5) * 1.15) * Math.PI * 2;
        const ripple = Math.sin(ripplePhase) * 0.5 + 0.5;
        const sharpRipple = Math.pow(ripple, 0.8);
        const h = sharpRipple * 0.52 + sandFbm[i] * 0.34 + sandFine[i] * 0.14;
        sandH[i] = h;
        const shade = 0.86 + h * 0.24 + (sandFine[i] - 0.5) * 0.08;
        sandCol[i * 4] = clampByte(198 * shade);
        sandCol[i * 4 + 1] = clampByte(156 * shade);
        sandCol[i * 4 + 2] = clampByte(112 * shade);
        sandCol[i * 4 + 3] = 255;
      }
    }
    const sandMap = makeCanvasTex(sz, sandCol, true, this.anisotropy);
    const sandNormal = makeCanvasTex(sz, heightToNormalData(sandH, sz, 4.2), false, this.anisotropy);

    // 2. Stratified weathered red rock / sandstone
    const rockFbm = tileFbm(sz, 6, 5, 2003);
    const rockCracks = makeTileVoronoiEdge(sz, 10, 2111);
    const rockH = new Float32Array(sz * sz);
    const rockCol = new Uint8ClampedArray(sz * sz * 4);
    for (let y = 0; y < sz; y++) {
      const bandBase = y / sz;
      for (let x = 0; x < sz; x++) {
        const i = y * sz + x;
        const strataWarp = bandBase * 9.0 + (rockFbm[i] - 0.5) * 0.85;
        const band = Math.sin(strataWarp * Math.PI * 2) * 0.5 + 0.5;
        const band2 = Math.sin(strataWarp * Math.PI * 6 + 1.2) * 0.5 + 0.5;
        const crack = Math.min(1, rockCracks[i] * 10.5);
        const h = (band * 0.55 + band2 * 0.18 + rockFbm[i] * 0.27) * (0.76 + 0.24 * crack);
        rockH[i] = h;
        const iron = band * 0.5 + (rockFbm[i] - 0.5) * 0.35;
        const rBase = 142 + iron * 36;
        const gBase = 96 + iron * 18;
        const bBase = 70 + iron * 10;
        const ao = 0.78 + 0.22 * crack;
        rockCol[i * 4] = clampByte(rBase * ao);
        rockCol[i * 4 + 1] = clampByte(gBase * ao);
        rockCol[i * 4 + 2] = clampByte(bBase * ao);
        rockCol[i * 4 + 3] = 255;
      }
    }
    const rockMap = makeCanvasTex(sz, rockCol, true, this.anisotropy);
    const rockNormal = makeCanvasTex(sz, heightToNormalData(rockH, sz, 6.2), false, this.anisotropy);

    // 3. Cracked salt flat / alkali dry earth
    const saltFbm = tileFbm(sz, 8, 4, 3011);
    const saltV = makeTileVoronoiEdge(sz, 12, 3079);
    const saltH = new Float32Array(sz * sz);
    const saltCol = new Uint8ClampedArray(sz * sz * 4);
    for (let i = 0; i < sz * sz; i++) {
      const edge = Math.min(1, saltV[i] * 11.5);
      const ridge = edge < 0.35 ? 1.0 - Math.abs(edge - 0.16) * 2.5 : 0.72;
      const crack = edge < 0.065 ? edge / 0.065 : 1.0;
      const h = (0.58 + ridge * 0.18 + saltFbm[i] * 0.24) * (0.58 + 0.42 * crack);
      saltH[i] = h;
      const shade = 0.84 + saltFbm[i] * 0.14;
      const crackTint = 0.76 + 0.24 * crack;
      saltCol[i * 4] = clampByte(206 * shade * crackTint);
      saltCol[i * 4 + 1] = clampByte(192 * shade * crackTint);
      saltCol[i * 4 + 2] = clampByte(168 * shade * crackTint);
      saltCol[i * 4 + 3] = 255;
    }
    const saltMap = makeCanvasTex(sz, saltCol, true, this.anisotropy);
    const saltNormal = makeCanvasTex(sz, heightToNormalData(saltH, sz, 5.4), false, this.anisotropy);

    // 4. Coarse industrial gravel / scorched dirt
    const grvFbm = tileFbm(sz, 10, 5, 4007);
    const grvSpeck = makeTileNoise(sz, 128, 4129);
    const grvPebble = makeTileVoronoiEdge(sz, 24, 4211);
    const grvH = new Float32Array(sz * sz);
    const grvCol = new Uint8ClampedArray(sz * sz * 4);
    for (let i = 0; i < sz * sz; i++) {
      const pebble = Math.min(1, grvPebble[i] * 4.5);
      const h = grvFbm[i] * 0.46 + grvSpeck[i] * 0.34 + pebble * 0.2;
      grvH[i] = h;
      const soot = grvFbm[i] * 0.6 + grvSpeck[i] * 0.4;
      grvCol[i * 4] = clampByte((82 + soot * 52) * (0.78 + 0.28 * pebble));
      grvCol[i * 4 + 1] = clampByte((70 + soot * 44) * (0.78 + 0.28 * pebble));
      grvCol[i * 4 + 2] = clampByte((58 + soot * 36) * (0.78 + 0.28 * pebble));
      grvCol[i * 4 + 3] = 255;
    }
    const gravelMap = makeCanvasTex(sz, grvCol, true, this.anisotropy);
    const gravelNormal = makeCanvasTex(sz, heightToNormalData(grvH, sz, 5.8), false, this.anisotropy);

    // 5. Micro surface grain normal for close-range ground crispness
    const dsz = 256;
    const dH = tileFbm(dsz, 24, 4, 5011);
    const detailNormal = makeCanvasTex(dsz, heightToNormalData(dH, dsz, 3.0), false, this.anisotropy);

    this.assets.registerTexture('terrain:sandMap', sandMap);
    this.assets.registerTexture('terrain:sandNormal', sandNormal);
    this.assets.registerTexture('terrain:rockMap', rockMap);
    this.assets.registerTexture('terrain:rockNormal', rockNormal);
    this.assets.registerTexture('terrain:saltMap', saltMap);
    this.assets.registerTexture('terrain:saltNormal', saltNormal);
    this.assets.registerTexture('terrain:gravelMap', gravelMap);
    this.assets.registerTexture('terrain:gravelNormal', gravelNormal);
    this.assets.registerTexture('terrain:detailNormal', detailNormal);

    return {
      sandMap,
      sandNormal,
      rockMap,
      rockNormal,
      saltMap,
      saltNormal,
      gravelMap,
      gravelNormal,
      detailNormal,
    };
  }

  /** Generates weathered asphalt road surface with cracks, gravel aggregate, faded lane markings & sand drift. */
  public getRoadTextures(variant: 'highway' | 'secondary' | 'dirt' | 'concrete'): PbrTextureSet {
    const key = `road:${variant}:map`;
    const cached = this.assets.getTexture(key) as THREE.CanvasTexture | undefined;
    if (cached) {
      return {
        map: cached,
        normalMap: this.assets.getTexture(`road:${variant}:normal`) as THREE.CanvasTexture,
        roughnessMap: this.assets.getTexture(`road:${variant}:rough`) as THREE.CanvasTexture,
      };
    }

    const sz = 512;
    const fbm = tileFbm(sz, 8, 5, 6007 + variant.length * 97);
    const grain = makeTileNoise(sz, 160, 6131 + variant.length * 31);
    const cracks = makeTileVoronoiEdge(sz, 9, 6229 + variant.length * 53);
    const hArr = new Float32Array(sz * sz);
    const col = new Uint8ClampedArray(sz * sz * 4);
    const rough = new Uint8ClampedArray(sz * sz * 4);

    for (let y = 0; y < sz; y++) {
      const v = y / sz;
      for (let x = 0; x < sz; x++) {
        const u = x / sz; // across road width [0, 1]
        const i = y * sz + x;
        const crackLine = cracks[i] < 0.032 ? cracks[i] / 0.032 : 1.0;
        const edgeDist = Math.min(u, 1 - u);
        // Sand accumulation encroaching organically from road shoulders
        const sandDrift = Math.max(0, 1 - (edgeDist + (fbm[i] - 0.5) * 0.22) / 0.24);
        const h =
          variant === 'dirt'
            ? fbm[i] * 0.55 + grain[i] * 0.28 + sandDrift * 0.2
            : (0.42 + grain[i] * 0.22 + fbm[i] * 0.16) * (0.28 + 0.72 * crackLine) +
              sandDrift * 0.25;
        hArr[i] = h;

        let r = 64;
        let g = 60;
        let b = 56;
        let rg = 225;

        if (variant === 'highway' || variant === 'secondary') {
          const wear = (fbm[i] - 0.5) * 28 + (grain[i] - 0.5) * 18;
          // Subtle twin tire-wear dark polished tracks
          const track =
            Math.exp(-Math.pow((u - 0.3) / 0.09, 2)) + Math.exp(-Math.pow((u - 0.7) / 0.09, 2));
          r = 58 + wear - track * 10;
          g = 55 + wear - track * 9;
          b = 52 + wear - track * 8;
          rg = 212 - track * 26 + (grain[i] - 0.5) * 22;

          // Deep cracks filled with tan desert dust
          if (crackLine < 0.99) {
            const c = 1 - crackLine;
            r = r * (1 - c) + 122 * c;
            g = g * (1 - c) + 96 * c;
            b = b * (1 - c) + 70 * c;
            rg = rg * (1 - c) + 245 * c;
          }

          // Faded amber/bone double-dashed center line (highway) or single dashed (secondary)
          const dashOn = (v * 2) % 1 < 0.54;
          const centerDist = Math.abs(u - 0.5);
          if (variant === 'highway' && centerDist > 0.012 && centerDist < 0.032 && dashOn) {
            const fade = clamp01((fbm[i] - 0.22) * 2.2);
            r = r * (1 - fade * 0.85) + 206 * (fade * 0.85);
            g = g * (1 - fade * 0.85) + 158 * (fade * 0.85);
            b = b * (1 - fade * 0.85) + 64 * (fade * 0.85);
          } else if (variant === 'secondary' && centerDist < 0.016 && dashOn) {
            const fade = clamp01((fbm[i] - 0.28) * 1.9);
            r = r * (1 - fade * 0.7) + 196 * (fade * 0.7);
            g = g * (1 - fade * 0.7) + 186 * (fade * 0.7);
            b = b * (1 - fade * 0.7) + 162 * (fade * 0.7);
          }
          // Faded white shoulder stripes
          if (Math.abs(u - 0.075) < 0.014 || Math.abs(u - 0.925) < 0.014) {
            const fade = clamp01((fbm[i] - 0.34) * 1.8) * (1 - sandDrift);
            r = r * (1 - fade * 0.75) + 208 * (fade * 0.75);
            g = g * (1 - fade * 0.75) + 198 * (fade * 0.75);
            b = b * (1 - fade * 0.75) + 178 * (fade * 0.75);
          }
        } else if (variant === 'concrete') {
          const slabJoint = Math.abs((v * 4) % 1 - 0.5) > 0.485 || Math.abs(u - 0.5) < 0.008;
          const vShade = 122 + (fbm[i] - 0.5) * 34 + (grain[i] - 0.5) * 16;
          r = vShade * 1.03;
          g = vShade * 0.98;
          b = vShade * 0.91;
          rg = 228;
          if (slabJoint || crackLine < 0.8) {
            r *= 0.62;
            g *= 0.60;
            b *= 0.56;
          }
        } else {
          // Off-road desert dirt / tire-rutted sand track
          const rut =
            Math.exp(-Math.pow((u - 0.31) / 0.11, 2)) + Math.exp(-Math.pow((u - 0.69) / 0.11, 2));
          const shade = 0.84 + fbm[i] * 0.28 + (grain[i] - 0.5) * 0.12;
          r = (164 - rut * 22) * shade;
          g = (126 - rut * 19) * shade;
          b = (88 - rut * 14) * shade;
          rg = 240 - rut * 14;
        }

        // Sand drifting over road edges
        if (sandDrift > 0.01) {
          const s = Math.min(0.95, sandDrift * (0.65 + fbm[i] * 0.55));
          r = r * (1 - s) + 190 * s;
          g = g * (1 - s) + 148 * s;
          b = b * (1 - s) + 104 * s;
          rg = rg * (1 - s) + 244 * s;
        }

        col[i * 4] = clampByte(r);
        col[i * 4 + 1] = clampByte(g);
        col[i * 4 + 2] = clampByte(b);
        col[i * 4 + 3] = 255;

        const rv = clampByte(rg);
        rough[i * 4] = rv;
        rough[i * 4 + 1] = rv;
        rough[i * 4 + 2] = rv;
        rough[i * 4 + 3] = 255;
      }
    }

    const map = makeCanvasTex(sz, col, true, this.anisotropy);
    const normalMap = makeCanvasTex(sz, heightToNormalData(hArr, sz, 4.6), false, this.anisotropy);
    const roughnessMap = makeCanvasTex(sz, rough, false, this.anisotropy);
    this.assets.registerTexture(key, map);
    this.assets.registerTexture(`road:${variant}:normal`, normalMap);
    this.assets.registerTexture(`road:${variant}:rough`, roughnessMap);
    return { map, normalMap, roughnessMap };
  }

  /** Procedural PBR weathered metal / rust / corrugated steel / concrete for landmarks & industrial props. */
  public getSurfaceTextures(
    kind: 'rust_metal' | 'corrugated' | 'concrete' | 'dark_steel' | 'sandstone'
  ): PbrTextureSet {
    const key = `surf:${kind}:map`;
    const cached = this.assets.getTexture(key) as THREE.CanvasTexture | undefined;
    if (cached) {
      return {
        map: cached,
        normalMap: this.assets.getTexture(`surf:${kind}:normal`) as THREE.CanvasTexture,
        roughnessMap: this.assets.getTexture(`surf:${kind}:rough`) as THREE.CanvasTexture,
      };
    }

    const sz = 256;
    const fbm = tileFbm(sz, 6, 4, 7103 + kind.length * 149);
    const streak = makeTileNoise(sz, 32, 7213 + kind.length * 41);
    const fine = makeTileNoise(sz, 96, 7331);
    const hArr = new Float32Array(sz * sz);
    const col = new Uint8ClampedArray(sz * sz * 4);
    const rough = new Uint8ClampedArray(sz * sz * 4);

    for (let y = 0; y < sz; y++) {
      const v = y / sz;
      for (let x = 0; x < sz; x++) {
        const u = x / sz;
        const i = y * sz + x;
        const drip = Math.sin(u * Math.PI * 16 + streak[i] * 2.5) * 0.5 + 0.5;
        let r = 100;
        let g = 80;
        let b = 68;
        let rg = 180;
        let h = fbm[i];

        if (kind === 'rust_metal') {
          const rustAmt = clamp01(fbm[i] * 1.1 + drip * 0.25 - 0.15);
          r = 68 + rustAmt * 98 + (fine[i] - 0.5) * 18;
          g = 62 + rustAmt * 38 + (fine[i] - 0.5) * 14;
          b = 60 + rustAmt * 12 + (fine[i] - 0.5) * 12;
          rg = 128 + rustAmt * 105;
          h = fbm[i] * 0.65 + fine[i] * 0.35;
        } else if (kind === 'corrugated') {
          const rib = Math.sin(u * Math.PI * 24) * 0.5 + 0.5;
          const rust = clamp01(fbm[i] * 1.35 - 0.35);
          r = (76 + rib * 28) * (1 - rust * 0.35) + rust * 112;
          g = (78 + rib * 26) * (1 - rust * 0.6) + rust * 54;
          b = (80 + rib * 26) * (1 - rust * 0.72) + rust * 28;
          rg = 112 + rust * 110;
          h = rib * 0.72 + fbm[i] * 0.28;
        } else if (kind === 'concrete') {
          const panel = Math.abs((u * 2) % 1 - 0.5) > 0.48 || Math.abs((v * 2) % 1 - 0.5) > 0.48;
          const base = 132 + (fbm[i] - 0.5) * 38 + (fine[i] - 0.5) * 18;
          const stain = Math.max(0, 1 - v * 2.2) * 0.24 * drip;
          r = base * (1.03 - stain);
          g = base * (0.98 - stain);
          b = base * (0.9 - stain);
          if (panel) {
            r *= 0.7;
            g *= 0.68;
            b *= 0.66;
          }
          rg = 224;
          h = fbm[i] * 0.5 + fine[i] * 0.35 + (panel ? -0.35 : 0);
        } else if (kind === 'dark_steel') {
          const rust = clamp01(fbm[i] * 1.2 - 0.45);
          r = 46 + fine[i] * 18 + rust * 88;
          g = 48 + fine[i] * 16 + rust * 34;
          b = 52 + fine[i] * 16 + rust * 14;
          rg = 104 + rust * 95;
          h = fbm[i] * 0.4 + fine[i] * 0.6;
        } else {
          // Layered canyon sandstone
          const strata = Math.sin((v * 8 + fbm[i] * 0.7) * Math.PI * 2) * 0.5 + 0.5;
          r = 128 + strata * 46 + (fine[i] - 0.5) * 14;
          g = 82 + strata * 28 + (fine[i] - 0.5) * 12;
          b = 56 + strata * 18 + (fine[i] - 0.5) * 10;
          rg = 232;
          h = strata * 0.55 + fbm[i] * 0.3 + fine[i] * 0.15;
        }

        hArr[i] = h;
        col[i * 4] = clampByte(r);
        col[i * 4 + 1] = clampByte(g);
        col[i * 4 + 2] = clampByte(b);
        col[i * 4 + 3] = 255;
        const rv = clampByte(rg);
        rough[i * 4] = rv;
        rough[i * 4 + 1] = rv;
        rough[i * 4 + 2] = rv;
        rough[i * 4 + 3] = 255;
      }
    }

    const map = makeCanvasTex(sz, col, true, this.anisotropy);
    const normalMap = makeCanvasTex(sz, heightToNormalData(hArr, sz, 4.8), false, this.anisotropy);
    const roughnessMap = makeCanvasTex(sz, rough, false, this.anisotropy);
    this.assets.registerTexture(key, map);
    this.assets.registerTexture(`surf:${kind}:normal`, normalMap);
    this.assets.registerTexture(`surf:${kind}:rough`, roughnessMap);
    return { map, normalMap, roughnessMap };
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
