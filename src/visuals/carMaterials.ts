import * as THREE from 'three';
import type { WorldEnvironment } from '../game/types';

export interface CarFinishTuning {
  /** 0 = factory clean, 0.55 = weathered rust, 1.0 = heavy oxidized wasteland rust */
  rustLevel: number;
  /** 0 = dry rubber, 0.55 = trail mud, 1.0 = heavy wet/dry caked mud */
  mudLevel: number;
  /** 0 = flat matte, 0.55 = satin metallic, 1.0 = mirror automotive clearcoat */
  glossLevel: number;
}

export const DEFAULT_CAR_FINISH: CarFinishTuning = {
  rustLevel: 0.62,
  mudLevel: 0.78,
  glossLevel: 0.86,
};

export interface WorldMudPalette {
  /** Dry caked mud albedo tint (linear-friendly RGB 0..1) */
  dryMud: readonly [number, number, number];
  /** Damp / wet mud sheen tint (linear-friendly RGB 0..1) */
  wetMud: readonly [number, number, number];
  /** Fine airborne dust / splash tint */
  dust: readonly [number, number, number];
  /** Default wetness contrast across tread grooves (0..1) */
  wetness: number;
}

export const WORLD_MUD_PALETTES: Record<WorldEnvironment, WorldMudPalette> = {
  lunar: {
    dryMud: [0.48, 0.44, 0.39],
    wetMud: [0.16, 0.14, 0.12],
    dust: [0.62, 0.59, 0.54],
    wetness: 0.46,
  },
  mars: {
    dryMud: [0.70, 0.28, 0.13],
    wetMud: [0.28, 0.095, 0.04],
    dust: [0.76, 0.38, 0.19],
    wetness: 0.52,
  },
  europa: {
    dryMud: [0.58, 0.72, 0.84],
    wetMud: [0.13, 0.22, 0.32],
    dust: [0.70, 0.82, 0.92],
    wetness: 0.78,
  },
  mdx: {
    dryMud: [0.56, 0.36, 0.18],
    wetMud: [0.20, 0.12, 0.06],
    dust: [0.68, 0.47, 0.26],
    wetness: 0.68,
  },
  frontier: {
    dryMud: [0.50, 0.34, 0.19],
    wetMud: [0.18, 0.11, 0.055],
    dust: [0.60, 0.44, 0.28],
    wetness: 0.72,
  },
};

export interface CarPbrDetailPack {
  /** sRGB multi-layer rust, flaking oxide & bare steel rim albedo */
  rustAlbedo: THREE.DataTexture;
  /** Linear Sobel tangent normal for blistered rust pits & flaking rims */
  rustNormal: THREE.DataTexture;
  /** Linear mask: R=rustAmt, G=roughness, B=metalness, A=bareSteelRim */
  rustMask: THREE.DataTexture;
  /** sRGB neutral clay/earth mud clump shading for dynamic world-tint blending */
  tireMudAlbedo: THREE.DataTexture;
  /** Linear Sobel tangent normal for packed mud clods & tire tread ribs */
  tireMudNormal: THREE.DataTexture;
  /** Linear mask: R=mudCoverage, G=wetSheen, B=grooveAo, A=rubberGrain */
  tireMudMask: THREE.DataTexture;
  /** Linear automotive metallic flake & orange-peel clearcoat normal */
  flakeNormal: THREE.DataTexture;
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

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

interface PeriodicGrid {
  cells: number;
  mask: number;
  g: Float32Array;
}

function makeGrid(cells: number, rng: () => number): PeriodicGrid {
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
  return top + (c + (d - c) * sx - top) * sy;
}

function bakeSobelNormalData(
  height: Float32Array,
  size: number,
  strength: number
): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const mask = size - 1;
  const at = (x: number, y: number): number => height[(y & mask) * size + (x & mask)];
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
      const nx = -dX * strength;
      const ny = -dY * strength;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      out[pi] = clampByte((nx * inv * 0.5 + 0.5) * 255);
      out[pi + 1] = clampByte((ny * inv * 0.5 + 0.5) * 255);
      out[pi + 2] = clampByte((nz * inv * 0.5 + 0.5) * 255);
      out[pi + 3] = 255;
    }
  }
  return out;
}

function makeRepeatDataTex(
  data: Uint8Array,
  size: number,
  colorSpace: THREE.ColorSpace
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pure DOM-free procedural PBR detail pack designed for UV-less triplanar projection
 * on ALL GLB cars (War Rig, Rammer, Blocker, RX-7, VeilSide, MadMax) and procedural rigs.
 */
export function createCarPbrDetailPack(size = 256): CarPbrDetailPack {
  const texSize = Math.max(64, Math.min(512, size));
  const pixelCount = texSize * texSize;

  // ── 1. Multi-Layer Realistic Rust & Flaking Oxide ──
  const rngR = mulberry32(8419);
  const rg8 = makeGrid(8, rngR);
  const rg16 = makeGrid(16, rngR);
  const rg32 = makeGrid(32, rngR);
  const rg64 = makeGrid(64, rngR);
  const rDrip = makeGrid(16, rngR);

  const rustAlbedoData = new Uint8Array(pixelCount * 4);
  const rustMaskData = new Uint8Array(pixelCount * 4);
  const rustH = new Float32Array(pixelCount);

  for (let y = 0; y < texSize; y++) {
    const v = y / texSize;
    const row = y * texSize;
    for (let x = 0; x < texSize; x++) {
      const u = x / texSize;
      const idx = row + x;
      const pi = idx * 4;

      const warpU = (samplePeriodic(rg8, u, v) - 0.5) * 0.14;
      const warpV = (samplePeriodic(rg8, u + 0.43, v + 0.27) - 0.5) * 0.14;
      const n8 = samplePeriodic(rg8, u + warpU, v + warpV);
      const n16 = samplePeriodic(rg16, u + warpU * 0.5, v + warpV * 0.5);
      const n32 = samplePeriodic(rg32, u, v);
      const n64 = samplePeriodic(rg64, u, v);
      const brush = samplePeriodic(rg64, u * 0.22, v * 3.5);
      const streak = samplePeriodic(rDrip, u, v * 0.25);

      const corrosionField = n8 * 0.42 + n16 * 0.30 + n32 * 0.18 + n64 * 0.10;
      const pitBoost = smoothstep(0.46, 0.86, streak) * 0.14;
      const f = corrosionField + pitBoost;

      // Bare gunmetal base -> bright peeling steel rim -> orange oxide -> dark flaking scale
      let r = 88 + (brush - 0.5) * 28;
      let g = 84 + (brush - 0.5) * 24;
      let b = 80 + (brush - 0.5) * 22;
      let rough = 0.29 + (n64 - 0.5) * 0.10;
      let metal = 0.92;
      let h = 0.72 + (brush - 0.5) * 0.04;
      let rustAmt = 0;
      let bareRim = 0;

      // Peeling bright steel halo just outside rust craters
      if (f > 0.41 && f < 0.485) {
        const rimT = 1 - Math.abs(f - 0.448) / 0.038;
        bareRim = clamp01(rimT);
        r = lerp(r, 178, bareRim * 0.72);
        g = lerp(g, 174, bareRim * 0.72);
        b = lerp(b, 168, bareRim * 0.72);
        rough = lerp(rough, 0.19, bareRim);
        metal = lerp(metal, 0.97, bareRim);
        h += bareRim * 0.11;
      }

      if (f >= 0.47) {
        rustAmt = clamp01((f - 0.47) / 0.24);
        const deepScale = smoothstep(0.32, 0.86, rustAmt + (n32 - 0.5) * 0.26);
        const ochreRim = smoothstep(0.02, 0.28, rustAmt) * (1 - deepScale);
        // Bright oxidized rust orange (#C8561A) -> deep sienna (#7D2B0D) -> dark iron scale (#35160A)
        const orangeR = 204 + (n64 - 0.5) * 30;
        const orangeG = 86 + (n64 - 0.5) * 20;
        const orangeB = 26 + (n64 - 0.5) * 14;
        const darkR = 54 + (n64 - 0.5) * 18;
        const darkG = 24 + (n64 - 0.5) * 10;
        const darkB = 12 + (n64 - 0.5) * 8;
        let rr = lerp(orangeR, darkR, deepScale);
        let rg = lerp(orangeG, darkG, deepScale);
        let rb = lerp(orangeB, darkB, deepScale);
        // Subtle ochre primer dust bleed at shallow rust edges
        rr = lerp(rr, 172, ochreRim * 0.32);
        rg = lerp(rg, 114, ochreRim * 0.32);
        rb = lerp(rb, 48, ochreRim * 0.32);

        r = lerp(r, rr, rustAmt);
        g = lerp(g, rg, rustAmt);
        b = lerp(b, rb, rustAmt);
        rough = lerp(rough, 0.94 - (1 - deepScale) * 0.05, rustAmt);
        metal = lerp(metal, 0.04, rustAmt);
        h = lerp(h, 0.32 + (n32 - 0.5) * 0.26 + (n64 - 0.5) * 0.14, rustAmt);
      }

      rustH[idx] = clamp01(h);
      rustAlbedoData[pi] = clampByte(r);
      rustAlbedoData[pi + 1] = clampByte(g);
      rustAlbedoData[pi + 2] = clampByte(b);
      rustAlbedoData[pi + 3] = 255;

      rustMaskData[pi] = clampByte(rustAmt * 255);
      rustMaskData[pi + 1] = clampByte(clamp01(rough) * 255);
      rustMaskData[pi + 2] = clampByte(clamp01(metal) * 255);
      rustMaskData[pi + 3] = clampByte(bareRim * 255);
    }
  }
  const rustNormalData = bakeSobelNormalData(rustH, texSize, 6.2);

  // ── 2. Mud-Caked Tire Tread & Wet/Dry Clump Suite ──
  const rngM = mulberry32(3197);
  const mg8 = makeGrid(8, rngM);
  const mg16 = makeGrid(16, rngM);
  const mg32 = makeGrid(32, rngM);
  const mg64 = makeGrid(64, rngM);

  const mudAlbedoData = new Uint8Array(pixelCount * 4);
  const mudMaskData = new Uint8Array(pixelCount * 4);
  const mudH = new Float32Array(pixelCount);

  for (let y = 0; y < texSize; y++) {
    const v = y / texSize;
    const row = y * texSize;
    for (let x = 0; x < texSize; x++) {
      const u = x / texSize;
      const idx = row + x;
      const pi = idx * 4;

      const n8 = samplePeriodic(mg8, u, v);
      const n16 = samplePeriodic(mg16, u, v);
      const n32 = samplePeriodic(mg32, u, v);
      const n64 = samplePeriodic(mg64, u, v);

      // Diagonal chevron off-road tread ribs for crisp rubber/mud interlocking
      const chevU = Math.abs(u - 0.5) * 2.0;
      const treadPhase = (v * 10.0 + chevU * 1.45) * Math.PI * 2;
      const treadRib = smoothstep(-0.18, 0.32, Math.sin(treadPhase));
      const lateralSlot = smoothstep(0.16, 0.44, Math.abs(Math.sin(u * Math.PI * 6.0)));
      const lugMask = clamp01(treadRib * lateralSlot);

      // Mud prefers deep tread grooves (1 - lugMask) + organic splattered clumps on sidewalls
      const clump = n8 * 0.42 + n16 * 0.30 + n32 * 0.18 + n64 * 0.10;
      const mudCoverage = clamp01(
        smoothstep(0.30, 0.72, (1 - lugMask) * 0.62 + clump * 0.68)
      );
      // Damp/wet mud pools at thickest splatter edges for glossy specular highlights!
      const wetPatch = clamp01(
        smoothstep(0.56, 0.84, samplePeriodic(mg16, u + 0.31, v + 0.57) * 0.65 + n32 * 0.35) *
          smoothstep(0.25, 0.75, mudCoverage)
      );
      const grooveAo = lerp(0.54, 1.0, lugMask * 0.75 + (1 - mudCoverage) * 0.25);
      const grain = 0.78 + n64 * 0.44;

      // Neutral-warm multiplicative clump tone (shader tints cleanly to planet mud palette)
      const val = lerp(0.58, 1.08, clump) * lerp(1.0, 0.56, wetPatch) * grain;
      mudAlbedoData[pi] = clampByte(val * 240);
      mudAlbedoData[pi + 1] = clampByte(val * 228);
      mudAlbedoData[pi + 2] = clampByte(val * 212);
      mudAlbedoData[pi + 3] = 255;

      mudH[idx] = clamp01(0.18 + lugMask * 0.48 + mudCoverage * (0.20 + n32 * 0.18 + n64 * 0.10));

      mudMaskData[pi] = clampByte(mudCoverage * 255);
      mudMaskData[pi + 1] = clampByte(wetPatch * 255);
      mudMaskData[pi + 2] = clampByte(grooveAo * 255);
      mudMaskData[pi + 3] = clampByte(clamp01(n64) * 255);
    }
  }
  const mudNormalData = bakeSobelNormalData(mudH, texSize, 5.4);

  // ── 3. Automotive Metallic Flake & Orange-Peel Clearcoat Normal ──
  const flakeSize = Math.min(128, texSize);
  const rngF = mulberry32(9901);
  const fg16 = makeGrid(16, rngF);
  const flakeData = new Uint8Array(flakeSize * flakeSize * 4);
  for (let y = 0; y < flakeSize; y++) {
    const v = y / flakeSize;
    for (let x = 0; x < flakeSize; x++) {
      const u = x / flakeSize;
      const pi = (y * flakeSize + x) * 4;
      // Subtle automotive orange-peel wave + crisp random metallic flake tilt
      const px = (samplePeriodic(fg16, u + 0.03, v) - samplePeriodic(fg16, u - 0.03, v)) * 0.38;
      const py = (samplePeriodic(fg16, u, v + 0.03) - samplePeriodic(fg16, u, v - 0.03)) * 0.38;
      const fx = (rngF() - 0.5) * 0.55 + px;
      const fy = (rngF() - 0.5) * 0.55 + py;
      const fz = 1.0;
      const inv = 1 / Math.hypot(fx, fy, fz);
      flakeData[pi] = clampByte((fx * inv * 0.5 + 0.5) * 255);
      flakeData[pi + 1] = clampByte((fy * inv * 0.5 + 0.5) * 255);
      flakeData[pi + 2] = clampByte((fz * inv * 0.5 + 0.5) * 255);
      // Store discrete sparkle seed in alpha so sunlit flakes glint like real pearl paint!
      flakeData[pi + 3] = clampByte(rngF() * 255);
    }
  }

  const rustAlbedo = makeRepeatDataTex(rustAlbedoData, texSize, THREE.SRGBColorSpace);
  const rustNormal = makeRepeatDataTex(rustNormalData, texSize, THREE.NoColorSpace);
  const rustMask = makeRepeatDataTex(rustMaskData, texSize, THREE.NoColorSpace);
  const tireMudAlbedo = makeRepeatDataTex(mudAlbedoData, texSize, THREE.SRGBColorSpace);
  const tireMudNormal = makeRepeatDataTex(mudNormalData, texSize, THREE.NoColorSpace);
  const tireMudMask = makeRepeatDataTex(mudMaskData, texSize, THREE.NoColorSpace);
  const flakeNormal = makeRepeatDataTex(flakeData, flakeSize, THREE.NoColorSpace);

  return {
    rustAlbedo,
    rustNormal,
    rustMask,
    tireMudAlbedo,
    tireMudNormal,
    tireMudMask,
    flakeNormal,
    dispose() {
      rustAlbedo.dispose();
      rustNormal.dispose();
      rustMask.dispose();
      tireMudAlbedo.dispose();
      tireMudNormal.dispose();
      tireMudMask.dispose();
      flakeNormal.dispose();
    },
  };
}

let sharedCarPbrPack: CarPbrDetailPack | null = null;

/** Shared singleton car PBR detail pack (zero duplicate VRAM across all 6+ vehicles). */
export function getSharedCarPbrDetailPack(): CarPbrDetailPack {
  if (!sharedCarPbrPack) {
    sharedCarPbrPack = createCarPbrDetailPack(256);
  }
  return sharedCarPbrPack;
}

export function disposeSharedCarPbrDetailPack(): void {
  if (sharedCarPbrPack) {
    sharedCarPbrPack.dispose();
    sharedCarPbrPack = null;
  }
}

export interface VehicleDisplaySpecs {
  classLabel: string;
  topSpeed: number; // 0..100 normalized bar
  torque: number;
  armor: number;
}

export const VEHICLE_DISPLAY_SPECS: Record<string, VehicleDisplaySpecs> = {
  war_rig: { classLabel: 'V8 INTERCEPTOR', topSpeed: 84, torque: 88, armor: 82 },
  rx7_stock: { classLabel: 'TWIN-ROTOR JDM', topSpeed: 94, torque: 76, armor: 52 },
  rx7_veilside: { classLabel: 'WIDEBODY FD3S', topSpeed: 98, torque: 82, armor: 56 },
  madmax_sports: { classLabel: 'PURSUIT SPECIAL', topSpeed: 92, torque: 94, armor: 76 },
  rammer: { classLabel: 'SPIKED BRAWLER', topSpeed: 79, torque: 90, armor: 95 },
  blocker: { classLabel: '6X6 TANKER RIG', topSpeed: 74, torque: 98, armor: 100 },
  nitro_addict: { classLabel: 'DUNE SPRINTER', topSpeed: 95, torque: 74, armor: 46 },
  clean_killer: { classLabel: 'AERO TRACK SPEC', topSpeed: 96, torque: 80, armor: 64 },
  wildcard: { classLabel: 'TWIN-BLOWER V8', topSpeed: 88, torque: 96, armor: 72 },
};
