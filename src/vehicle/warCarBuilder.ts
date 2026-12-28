import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BotArchetype } from '../game/types';
import type { ProceduralTexturePack } from '../visuals/textures';
import {
  DEFAULT_CAR_FINISH,
  WORLD_MUD_PALETTES,
  type CarFinishTuning,
} from '../visuals/carMaterials';

export interface WarCarRig {
  root: THREE.Group; // world position + yaw
  chassis: THREE.Group; // pitch, roll, suspension bounce, squat/dive, idle shake
  frontWheels: THREE.Group[]; // steer + spin
  rearWheels: THREE.Group[]; // oversized deep-tread rear tires (6-wheeler for Blocker!)
  scoopFlaps: THREE.Mesh[]; // throttle-reactive blower butterflies
  pulleys: THREE.Mesh[]; // spinning supercharger belt pulleys
  exhaustFlames: THREE.Mesh[]; // side zoomie pipe flames on nitro / shift
  thrusterFlames: THREE.Mesh[]; // rear twin plasma afterburner plumes + shock diamonds
  flagMesh: THREE.Mesh; // notched tattered cloth battle flag with vertex wave
  goodHeadlight: THREE.Mesh;
  goodCone: THREE.Mesh;
  dimCone: THREE.Mesh;
  brakeLights: THREE.Mesh[];
  looseArmor: THREE.Object3D[]; // rattled / tilted on damage stage >= 1
  contactShadow: THREE.Mesh;
  boostLight: THREE.PointLight | null;
  dispose?: () => void;
  applyLod?: (distToCamera: number) => void;
  setPaint?: (bodyHex: string, accentHex: string) => void;
  applyVisualState: (params: {
    dt: number;
    time: number;
    speedMs: number;
    throttle: number;
    braking: boolean;
    steerAngle: number;
    wheelSpin: number;
    boosting: boolean;
    airborne: boolean;
    damageStage: number;
    suspensionCompression: number;
    groundYOffset: number;
    dustIntensity?: number;
    wheelOffsets?: readonly [number, number, number, number];
  }) => void;
}

export interface WarCarOptions {
  bodyHex: string;
  accentHex: string;
  number: string;
  archetype?: BotArchetype | 'player';
  textures: ProceduralTexturePack;
  isPlayer?: boolean;
  enableBoostLight?: boolean;
  lightweightShaders?: boolean;
}

// ── Shared environment lighting uniforms across procedural & GLB cars (zero recompile, zero per-car GC) ──
export type CarEnvironmentPreset = 'lunar' | 'mars' | 'europa' | 'mdx' | 'frontier';

export interface CarEnvironmentLightingOptions {
  preset?: CarEnvironmentPreset;
  sunDir?: { x: number; y: number; z: number };
  sunColor?: string | number | THREE.Color;
  fillDir?: { x: number; y: number; z: number };
  fillRimColor?: string | number | THREE.Color;
  skyColor?: string | number | THREE.Color;
  groundBounceColor?: string | number | THREE.Color;
  horizonColor?: string | number | THREE.Color;
  rimIntensity?: number;
  giIntensity?: number;
  ssrIntensity?: number;
  aoIntensity?: number;
}

interface CarEnvPresetValues {
  sunDir: readonly [number, number, number];
  sunColor: readonly [number, number, number];
  fillDir: readonly [number, number, number];
  fillRimColor: readonly [number, number, number];
  skyColor: readonly [number, number, number];
  groundBounceColor: readonly [number, number, number];
  horizonColor: readonly [number, number, number];
  rimIntensity: number;
  giIntensity: number;
  ssrIntensity: number;
  aoIntensity: number;
}

const CAR_ENV_PRESETS: Record<CarEnvironmentPreset, CarEnvPresetValues> = {
  lunar: {
    sunDir: [0.807, 0.192, -0.557],
    sunColor: [0.98, 0.80, 0.50],
    fillDir: [-0.678, 0.332, 0.656],
    fillRimColor: [0.30, 0.58, 1.04],
    skyColor: [0.08, 0.14, 0.26],
    groundBounceColor: [0.26, 0.23, 0.20],
    horizonColor: [0.42, 0.48, 0.58],
    rimIntensity: 1.0,
    giIntensity: 0.22,
    ssrIntensity: 0.48,
    aoIntensity: 1.0,
  },
  mars: {
    sunDir: [0.76, 0.28, -0.58],
    sunColor: [1.05, 0.72, 0.42],
    fillDir: [-0.72, 0.24, 0.65],
    fillRimColor: [0.92, 0.44, 0.24],
    skyColor: [0.58, 0.36, 0.24],
    groundBounceColor: [0.48, 0.21, 0.11],
    horizonColor: [0.86, 0.52, 0.32],
    rimIntensity: 1.05,
    giIntensity: 0.34,
    ssrIntensity: 0.56,
    aoIntensity: 1.0,
  },
  europa: {
    sunDir: [0.72, 0.34, -0.60],
    sunColor: [0.88, 0.95, 1.08],
    fillDir: [-0.68, 0.32, 0.66],
    fillRimColor: [0.36, 0.80, 1.06],
    skyColor: [0.14, 0.24, 0.36],
    groundBounceColor: [0.36, 0.52, 0.66],
    horizonColor: [0.56, 0.76, 0.94],
    rimIntensity: 1.0,
    giIntensity: 0.32,
    ssrIntensity: 0.62,
    aoIntensity: 1.0,
  },
  mdx: {
    sunDir: [0.62, 0.26, -0.74],
    sunColor: [1.12, 0.76, 0.38],
    fillDir: [-0.64, 0.20, 0.74],
    fillRimColor: [0.90, 0.56, 0.32],
    skyColor: [0.30, 0.48, 0.74],
    groundBounceColor: [0.56, 0.34, 0.18],
    horizonColor: [0.94, 0.66, 0.38],
    rimIntensity: 1.12,
    giIntensity: 0.40,
    ssrIntensity: 0.68,
    aoIntensity: 1.0,
  },
  frontier: {
    sunDir: [0.74, 0.30, -0.60],
    sunColor: [1.06, 0.80, 0.48],
    fillDir: [-0.68, 0.26, 0.68],
    fillRimColor: [0.54, 0.72, 0.92],
    skyColor: [0.26, 0.40, 0.56],
    groundBounceColor: [0.48, 0.32, 0.20],
    horizonColor: [0.84, 0.64, 0.44],
    rimIntensity: 1.02,
    giIntensity: 0.36,
    ssrIntensity: 0.58,
    aoIntensity: 1.0,
  },
};

export const CAR_ENV_UNIFORMS = {
  uCarSunDir: { value: new THREE.Vector3(...CAR_ENV_PRESETS.lunar.sunDir).normalize() },
  uCarSunColor: { value: new THREE.Color(...CAR_ENV_PRESETS.lunar.sunColor) },
  uCarFillDir: { value: new THREE.Vector3(...CAR_ENV_PRESETS.lunar.fillDir).normalize() },
  uCarFillRimColor: { value: new THREE.Color(...CAR_ENV_PRESETS.lunar.fillRimColor) },
  uCarSkyColor: { value: new THREE.Color(...CAR_ENV_PRESETS.lunar.skyColor) },
  uCarGroundBounce: { value: new THREE.Color(...CAR_ENV_PRESETS.lunar.groundBounceColor) },
  uCarHorizonColor: { value: new THREE.Color(...CAR_ENV_PRESETS.lunar.horizonColor) },
  uCarRimIntensity: { value: CAR_ENV_PRESETS.lunar.rimIntensity },
  uCarGiIntensity: { value: CAR_ENV_PRESETS.lunar.giIntensity },
  uCarSsrIntensity: { value: CAR_ENV_PRESETS.lunar.ssrIntensity },
  uCarAoIntensity: { value: CAR_ENV_PRESETS.lunar.aoIntensity },
  // World-synced tire mud, dust, and interactive car finish controls
  uCarMudColor: { value: new THREE.Color(...WORLD_MUD_PALETTES.lunar.dryMud) },
  uCarWetMudColor: { value: new THREE.Color(...WORLD_MUD_PALETTES.lunar.wetMud) },
  uCarDustColor: { value: new THREE.Color(...WORLD_MUD_PALETTES.lunar.dust) },
  uCarMudWetness: { value: WORLD_MUD_PALETTES.lunar.wetness },
  uCarRustLevel: { value: DEFAULT_CAR_FINISH.rustLevel },
  uCarMudLevel: { value: DEFAULT_CAR_FINISH.mudLevel },
  uCarGlossLevel: { value: DEFAULT_CAR_FINISH.glossLevel },
  // Live metallic paint override for ALL cars (including RX-7, VeilSide & MadMax stock liveries!)
  uCarPaintTint: { value: new THREE.Color('#B84418') },
  uCarPaintTintMix: { value: 0.0 },
};

/**
 * Sets or clears a live metallic body-paint tint on stock GLB showcase cars (O(1), zero recompile).
 * Pass mix=0 to restore the vehicle's authentic factory/stock livery.
 */
export function setCarPaintTint(hex: string | null, mixAmount = 0.86): void {
  if (!hex || mixAmount <= 0.001) {
    CAR_ENV_UNIFORMS.uCarPaintTintMix.value = 0.0;
    return;
  }
  CAR_ENV_UNIFORMS.uCarPaintTint.value.set(hex);
  CAR_ENV_UNIFORMS.uCarPaintTintMix.value = clamp01Car(mixAmount);
}

function clamp01Car(v: number): number {
  return Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : 0;
}

/**
 * Updates shared car material finish uniforms (rust patina, tire mud & wet clay sheen,
 * and clearcoat automotive reflection gloss) across ALL cars in O(1) with zero recompiles.
 */
export function setCarFinishTuning(tuning: Partial<CarFinishTuning>): void {
  if (tuning.rustLevel !== undefined) {
    CAR_ENV_UNIFORMS.uCarRustLevel.value = clamp01Car(tuning.rustLevel);
  }
  if (tuning.mudLevel !== undefined) {
    CAR_ENV_UNIFORMS.uCarMudLevel.value = clamp01Car(tuning.mudLevel);
  }
  if (tuning.glossLevel !== undefined) {
    CAR_ENV_UNIFORMS.uCarGlossLevel.value = clamp01Car(tuning.glossLevel);
  }
}

function assignEnvColor(target: THREE.Color, val: string | number | THREE.Color | undefined): void {
  if (val === undefined) return;
  if (val instanceof THREE.Color) target.copy(val);
  else target.set(val);
}

/**
 * Updates shared module-level car lighting uniforms (dual-tone Fresnel rim, analytical GI bounce,
 * horizon-matched zero-RT SSR reflection band, and underbody AO) across ALL procedural and GLB cars.
 * Zero shader recompiles, zero allocations, O(1) cost.
 */
export function setCarEnvironmentLighting(opts: CarEnvironmentLightingOptions): void {
  if (opts.preset) {
    const p = CAR_ENV_PRESETS[opts.preset];
    CAR_ENV_UNIFORMS.uCarSunDir.value.set(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize();
    CAR_ENV_UNIFORMS.uCarSunColor.value.setRGB(p.sunColor[0], p.sunColor[1], p.sunColor[2]);
    CAR_ENV_UNIFORMS.uCarFillDir.value.set(p.fillDir[0], p.fillDir[1], p.fillDir[2]).normalize();
    CAR_ENV_UNIFORMS.uCarFillRimColor.value.setRGB(p.fillRimColor[0], p.fillRimColor[1], p.fillRimColor[2]);
    CAR_ENV_UNIFORMS.uCarSkyColor.value.setRGB(p.skyColor[0], p.skyColor[1], p.skyColor[2]);
    CAR_ENV_UNIFORMS.uCarGroundBounce.value.setRGB(
      p.groundBounceColor[0],
      p.groundBounceColor[1],
      p.groundBounceColor[2]
    );
    CAR_ENV_UNIFORMS.uCarHorizonColor.value.setRGB(p.horizonColor[0], p.horizonColor[1], p.horizonColor[2]);
    CAR_ENV_UNIFORMS.uCarRimIntensity.value = p.rimIntensity;
    CAR_ENV_UNIFORMS.uCarGiIntensity.value = p.giIntensity;
    CAR_ENV_UNIFORMS.uCarSsrIntensity.value = p.ssrIntensity;
    CAR_ENV_UNIFORMS.uCarAoIntensity.value = p.aoIntensity;
    const mud = WORLD_MUD_PALETTES[opts.preset];
    CAR_ENV_UNIFORMS.uCarMudColor.value.setRGB(mud.dryMud[0], mud.dryMud[1], mud.dryMud[2]);
    CAR_ENV_UNIFORMS.uCarWetMudColor.value.setRGB(mud.wetMud[0], mud.wetMud[1], mud.wetMud[2]);
    CAR_ENV_UNIFORMS.uCarDustColor.value.setRGB(mud.dust[0], mud.dust[1], mud.dust[2]);
    CAR_ENV_UNIFORMS.uCarMudWetness.value = mud.wetness;
  }
  if (opts.sunDir) {
    const { x, y, z } = opts.sunDir;
    const len = Math.hypot(x, y, z);
    if (len > 1e-4) {
      CAR_ENV_UNIFORMS.uCarSunDir.value.set(x / len, y / len, z / len);
      if (!opts.fillDir) {
        CAR_ENV_UNIFORMS.uCarFillDir.value.set(-x / len, Math.max(0.18, (y / len) * 0.85), -z / len).normalize();
      }
    }
  }
  if (opts.fillDir) {
    const { x, y, z } = opts.fillDir;
    const len = Math.hypot(x, y, z);
    if (len > 1e-4) CAR_ENV_UNIFORMS.uCarFillDir.value.set(x / len, y / len, z / len);
  }
  assignEnvColor(CAR_ENV_UNIFORMS.uCarSunColor.value, opts.sunColor);
  assignEnvColor(CAR_ENV_UNIFORMS.uCarFillRimColor.value, opts.fillRimColor);
  assignEnvColor(CAR_ENV_UNIFORMS.uCarSkyColor.value, opts.skyColor);
  assignEnvColor(CAR_ENV_UNIFORMS.uCarGroundBounce.value, opts.groundBounceColor);
  assignEnvColor(CAR_ENV_UNIFORMS.uCarHorizonColor.value, opts.horizonColor);
  if (opts.rimIntensity !== undefined) CAR_ENV_UNIFORMS.uCarRimIntensity.value = opts.rimIntensity;
  if (opts.giIntensity !== undefined) CAR_ENV_UNIFORMS.uCarGiIntensity.value = opts.giIntensity;
  if (opts.ssrIntensity !== undefined) CAR_ENV_UNIFORMS.uCarSsrIntensity.value = opts.ssrIntensity;
  if (opts.aoIntensity !== undefined) CAR_ENV_UNIFORMS.uCarAoIntensity.value = opts.aoIntensity;
}

// ── Shared module-level caches (zero leaked geometries/textures across paint swaps) ──
const _upVec = new THREE.Vector3(0, 1, 0);
const _tmpDir = new THREE.Vector3();
const _tmpMid = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3(1, 1, 1);
const _tmpEuler = new THREE.Euler();

// Reusable color temporaries for zero-GC updates inside applyVisualState
const _cRotorCool = new THREE.Color(0x000000);
const _cRotorHot = new THREE.Color(0xff4206);
const _cExhCool = new THREE.Color(0x000000);
const _cExhCherry = new THREE.Color(0x8c1804);
const _cExhMolten = new THREE.Color(0xff520c);
const _cBrakeIdle = new THREE.Color(0x701508);
const _cBrakeHot = new THREE.Color(0xff3214);
const _cHlGood = new THREE.Color(0xfff1c4);
const _cHlDim = new THREE.Color(0x694216);
const _cHlDead = new THREE.Color(0x1f120b);
const _cAmberOff = new THREE.Color(0x3a1e04);
const _cAmberOn = new THREE.Color(0xffa814);
const _cFloodGood = new THREE.Color(0xffeec2);
const _cFloodDim = new THREE.Color(0x3b2a14);
const _cTmp = new THREE.Color();

// ── Procedural GPU mesh quantization (normals Float32→Int8 4× smaller, safe [0..1] UVs Float32→Uint16 2× smaller) ──
const quantizedGeos = new WeakSet<THREE.BufferGeometry>();

function quantizeCarGeometry(geo: THREE.BufferGeometry): number {
  if (quantizedGeos.has(geo)) return 0;
  quantizedGeos.add(geo);
  let saved = 0;

  const norm = geo.attributes.normal;
  if (norm && norm instanceof THREE.BufferAttribute && norm.array instanceof Float32Array && norm.itemSize === 3) {
    const src = norm.array;
    const dst = new Int8Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      const clamped = v < -1 ? -1 : v > 1 ? 1 : v;
      dst[i] = Math.round(clamped * 127);
    }
    saved += src.byteLength - dst.byteLength;
    geo.setAttribute('normal', new THREE.BufferAttribute(dst, 3, true));
  }

  const uv = geo.attributes.uv;
  if (uv && uv instanceof THREE.BufferAttribute && uv.array instanceof Float32Array && uv.itemSize === 2) {
    const src = uv.array;
    let inUnit = true;
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (!Number.isFinite(v) || v < -0.0001 || v > 1.0001) {
        inUnit = false;
        break;
      }
    }
    if (inUnit) {
      const dst = new Uint16Array(src.length);
      for (let i = 0; i < src.length; i++) {
        const v = src[i];
        const clamped = v < 0 ? 0 : v > 1 ? 1 : v;
        dst[i] = Math.round(clamped * 65535);
      }
      saved += src.byteLength - dst.byteLength;
      geo.setAttribute('uv', new THREE.BufferAttribute(dst, 2, true));
    }
  }

  if (!geo.boundingSphere) geo.computeBoundingSphere();
  return saved;
}

const sharedHexBoltGeo = new THREE.CylinderGeometry(0.031, 0.035, 0.034, 6);
sharedHexBoltGeo.rotateX(Math.PI / 2);
quantizeCarGeometry(sharedHexBoltGeo);
const sharedLugBoltGeo = new THREE.CylinderGeometry(0.022, 0.024, 0.042, 6);
sharedLugBoltGeo.rotateZ(Math.PI / 2);
quantizeCarGeometry(sharedLugBoltGeo);
const sharedChainLinkGeo = new THREE.TorusGeometry(0.092, 0.029, 5, 10);
quantizeCarGeometry(sharedChainLinkGeo);
const sharedUnitTubeGeo = new THREE.CylinderGeometry(1, 1, 1, 7);
quantizeCarGeometry(sharedUnitTubeGeo);
const sharedDringGeo = new THREE.TorusGeometry(0.11, 0.032, 6, 12, Math.PI * 1.45);
quantizeCarGeometry(sharedDringGeo);
const sharedSpringGeoCache = new Map<string, THREE.TubeGeometry>();
const sharedTireLatheCache = new Map<string, THREE.LatheGeometry>();
const sharedLugGeoCache = new Map<string, THREE.BoxGeometry>();

function isSharedCarGeometry(geo: THREE.BufferGeometry): boolean {
  if (
    geo === sharedHexBoltGeo ||
    geo === sharedLugBoltGeo ||
    geo === sharedChainLinkGeo ||
    geo === sharedUnitTubeGeo ||
    geo === sharedDringGeo
  ) {
    return true;
  }
  for (const g of sharedSpringGeoCache.values()) if (g === geo) return true;
  for (const g of sharedTireLatheCache.values()) if (g === geo) return true;
  for (const g of sharedLugGeoCache.values()) if (g === geo) return true;
  return false;
}

let cachedCrackedLensTex: THREE.CanvasTexture | null = null;
let cachedWindshieldTex: THREE.CanvasTexture | null = null;
let cachedHazardStripeTex: THREE.CanvasTexture | null = null;

function getCrackedLensTexture(): THREE.CanvasTexture {
  if (cachedCrackedLensTex) return cachedCrackedLensTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const gr = ctx.createRadialGradient(58, 60, 4, 64, 64, 62);
  gr.addColorStop(0, '#ffd480');
  gr.addColorStop(0.32, '#c98836');
  gr.addColorStop(0.7, '#5a3a18');
  gr.addColorStop(1, '#1a1109');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 128, 128);

  // Subtle fresnel reflector ribs behind glass
  ctx.strokeStyle = 'rgba(255,220,150,0.16)';
  ctx.lineWidth = 2;
  for (let x = 16; x < 128; x += 14) {
    ctx.beginPath();
    ctx.moveTo(x, 6);
    ctx.lineTo(x, 122);
    ctx.stroke();
  }
  // Spiderweb impact cracks
  ctx.strokeStyle = '#0d0906';
  ctx.lineWidth = 2.6;
  for (let a = 0; a < 9; a++) {
    const ang = a * 0.7 + 0.25;
    const len = 36 + (a % 3) * 18;
    ctx.beginPath();
    ctx.moveTo(56, 58);
    ctx.lineTo(56 + Math.cos(ang) * len * 0.48, 58 + Math.sin(ang) * len * 0.48);
    ctx.lineTo(56 + Math.cos(ang + 0.14) * len, 58 + Math.sin(ang + 0.14) * len);
    ctx.stroke();
  }
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(255,235,190,0.35)';
  ctx.beginPath();
  ctx.arc(56, 58, 22, 0.2, 5.4);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedCrackedLensTex = tex;
  return tex;
}

function getWindshieldGrimeTexture(): THREE.CanvasTexture {
  if (cachedWindshieldTex) return cachedWindshieldTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  // Dark smoky armored glass base with light dusty lunar film at edges
  ctx.fillStyle = 'rgba(12,16,22,0.52)';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = 'rgba(116,102,84,0.22)';
  ctx.fillRect(0, 0, 256, 128);
  // Clear translucent wiper sweep arcs so interior roll cage & amber dash read sharply!
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = 'rgba(0,0,0,0.88)';
  for (const cx of [78, 178]) {
    ctx.beginPath();
    ctx.moveTo(cx, 128);
    ctx.arc(cx, 128, 88, -Math.PI * 0.88, -Math.PI * 0.16);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  // Subtle hairline cracks near passenger corner
  ctx.strokeStyle = 'rgba(204,196,184,0.42)';
  ctx.lineWidth = 1.25;
  for (let i = 0; i < 6; i++) {
    const a = -0.3 - i * 0.42;
    ctx.beginPath();
    ctx.moveTo(212, 34);
    ctx.lineTo(212 + Math.cos(a) * 32, 34 - Math.sin(a) * 32);
    ctx.stroke();
  }
  // Light settled dust along lower sill
  const g = ctx.createLinearGradient(0, 92, 0, 128);
  g.addColorStop(0, 'rgba(126,112,92,0)');
  g.addColorStop(1, 'rgba(126,112,92,0.34)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 92, 256, 36);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedWindshieldTex = tex;
  return tex;
}

function getHazardStripeTexture(): THREE.CanvasTexture {
  if (cachedHazardStripeTex) return cachedHazardStripeTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d4a10a';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#14100d';
  for (let x = -64; x < 192; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 14, 0);
    ctx.lineTo(x - 18, 64);
    ctx.lineTo(x - 32, 64);
    ctx.closePath();
    ctx.fill();
  }
  // Grime wear
  ctx.fillStyle = 'rgba(72,56,42,0.28)';
  ctx.fillRect(0, 0, 128, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  cachedHazardStripeTex = tex;
  return tex;
}

/**
 * Generates a realistic curved-sidewall off-road tire LatheGeometry aligned along the X axis.
 */
function getTireLatheGeometry(radius: number, width: number): THREE.LatheGeometry {
  const key = `${radius.toFixed(3)}_${width.toFixed(3)}`;
  const cached = sharedTireLatheCache.get(key);
  if (cached) return cached;

  const hw = width * 0.5;
  const rRim = radius * 0.54;
  const rMid = radius * 0.8;
  const rCrown = radius * 0.965;
  const rCenter = radius * 0.985;

  const pts = [
    new THREE.Vector2(rRim, -hw * 0.78),
    new THREE.Vector2(rRim + 0.03, -hw * 0.9),
    new THREE.Vector2(rMid, -hw * 1.04),
    new THREE.Vector2(rCrown * 0.98, -hw * 0.98),
    new THREE.Vector2(rCrown, -hw * 0.74),
    new THREE.Vector2(rCenter, -hw * 0.16),
    new THREE.Vector2(rCenter, hw * 0.16),
    new THREE.Vector2(rCrown, hw * 0.74),
    new THREE.Vector2(rCrown * 0.98, hw * 0.98),
    new THREE.Vector2(rMid, hw * 1.04),
    new THREE.Vector2(rRim + 0.03, hw * 0.9),
    new THREE.Vector2(rRim, hw * 0.78),
  ];
  const geo = new THREE.LatheGeometry(pts, 22);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  quantizeCarGeometry(geo);
  sharedTireLatheCache.set(key, geo);
  return geo;
}

/**
 * Generates a cached real 3D helical coilover spring TubeGeometry extending downward from y=0 to y=-length.
 */
function getHelicalSpringGeometry(radius: number, length: number, turns: number, wireR: number): THREE.TubeGeometry {
  const key = `${radius.toFixed(3)}_${length.toFixed(3)}_${turns}_${wireR.toFixed(3)}`;
  const cached = sharedSpringGeoCache.get(key);
  if (cached) return cached;

  const pts: THREE.Vector3[] = [];
  const steps = Math.max(24, turns * 9);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(ang) * radius, -t * length, Math.sin(ang) * radius));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, steps, wireR, 5, false);
  quantizeCarGeometry(geo);
  sharedSpringGeoCache.set(key, geo);
  return geo;
}

/**
 * Places a welded tubular roll-cage / frame strut between two 3D points reusing shared unit cylinder geometry.
 */
function addTube(
  parent: THREE.Object3D,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  radius: number,
  mat: THREE.Material,
  castShadow = true
): THREE.Mesh {
  _tmpDir.subVectors(p2, p1);
  const len = _tmpDir.length();
  const mesh = new THREE.Mesh(sharedUnitTubeGeo, mat);
  mesh.scale.set(radius, Math.max(0.001, len), radius);
  _tmpMid.addVectors(p1, p2).multiplyScalar(0.5);
  mesh.position.copy(_tmpMid);
  if (len > 1e-4) {
    _tmpDir.multiplyScalar(1 / len);
    mesh.quaternion.setFromUnitVectors(_upVec, _tmpDir);
  }
  mesh.castShadow = castShadow && radius >= 0.045;
  parent.add(mesh);
  return mesh;
}

/**
 * Collector for batching hundreds of 3D hex bolt/rivet studs into a single InstancedMesh draw call per car!
 */
interface RivetCollector {
  matrices: THREE.Matrix4[];
  add: (x: number, y: number, z: number, rx: number, ry: number, rz: number, scale?: number) => void;
  addOnPlate: (
    parent: THREE.Object3D,
    w: number,
    h: number,
    t: number,
    cols: number,
    rows: number
  ) => void;
  build: (parent: THREE.Object3D, mat: THREE.Material) => THREE.InstancedMesh | null;
}

function createRivetCollector(): RivetCollector {
  const matrices: THREE.Matrix4[] = [];
  const add = (x: number, y: number, z: number, rx: number, ry: number, rz: number, scale = 1) => {
    _tmpPos.set(x, y, z);
    _tmpEuler.set(rx, ry, rz);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpScale.setScalar(scale);
    _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
    matrices.push(_tmpMat.clone());
  };
  const addOnPlate = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    t: number,
    cols: number,
    rows: number
  ) => {
    parent.updateMatrix();
    const pm = parent.matrix;
    for (const faceZ of [-t * 0.5 - 0.011, t * 0.5 + 0.011]) {
      for (let r = 0; r < rows; r++) {
        const ry = rows > 1 ? (r / (rows - 1) - 0.5) * (h - 0.1) : 0;
        for (let c = 0; c < cols; c++) {
          const rx = cols > 1 ? (c / (cols - 1) - 0.5) * (w - 0.12) : 0;
          _tmpPos.set(rx, ry, faceZ);
          _tmpQuat.identity();
          _tmpScale.setScalar(1);
          _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
          _tmpMat.premultiply(pm);
          matrices.push(_tmpMat.clone());
        }
      }
    }
  };
  const build = (parent: THREE.Object3D, mat: THREE.Material): THREE.InstancedMesh | null => {
    if (matrices.length === 0) return null;
    const im = new THREE.InstancedMesh(sharedHexBoltGeo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) im.setMatrixAt(i, matrices[i]);
    im.instanceMatrix.needsUpdate = true;
    parent.add(im);
    return im;
  };
  return { matrices, add, addOnPlate, build };
}

/**
 * Builds a chunky deep-dish off-road wheel with Lathe curved sidewall, instanced chevron tread lugs,
 * deep-dish forged barrel, 6 sculpted spokes, beadlock ring + instanced hex bolts,
 * spiked hub cap, and a separate glowing slotted brake rotor!
 */
function mergeStaticSubtreeByMaterial(
  root: THREE.Group,
  excluded?: Set<THREE.Object3D>
): void {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const staticByMat = new Map<THREE.Material, THREE.Mesh[]>();

  const visit = (node: THREE.Object3D) => {
    if (excluded && excluded.has(node)) return;
    if (
      node instanceof THREE.Mesh &&
      !(node instanceof THREE.InstancedMesh) &&
      !Array.isArray(node.material) &&
      node.material &&
      !(node.material instanceof THREE.ShaderMaterial) &&
      !node.material.transparent &&
      node.children.length === 0 &&
      node.geometry.attributes.position &&
      node.geometry.attributes.normal &&
      node.geometry.attributes.uv
    ) {
      const list = staticByMat.get(node.material);
      if (list) list.push(node);
      else staticByMat.set(node.material, [node]);
      return;
    }
    for (let i = 0; i < node.children.length; i++) {
      visit(node.children[i]);
    }
  };
  visit(root);

  staticByMat.forEach((meshes, mat) => {
    if (meshes.length < 2) return;
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      relMat.multiplyMatrices(invRoot, m.matrixWorld);
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const attrName of ['position', 'normal', 'uv'] as const) {
        const attr = g.attributes[attrName];
        if (!attr) continue;
        if (!(attr instanceof THREE.BufferAttribute) || !(attr.array instanceof Float32Array)) {
          const itemSize = attr.itemSize;
          const out = new Float32Array(attr.count * itemSize);
          for (let k = 0; k < attr.count; k++) {
            out[k * itemSize] = attr.getX(k);
            if (itemSize > 1) out[k * itemSize + 1] = attr.getY(k);
            if (itemSize > 2) out[k * itemSize + 2] = attr.getZ(k);
          }
          g.setAttribute(attrName, new THREE.BufferAttribute(out, itemSize));
        }
      }
      g.applyMatrix4(relMat);
      for (const key of Object.keys(g.attributes)) {
        if (key !== 'position' && key !== 'normal' && key !== 'uv') {
          g.deleteAttribute(key);
        }
      }
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    if (!merged) return;
    let anyCast = false;
    let anyRecv = false;
    for (let i = 0; i < meshes.length; i++) {
      if (meshes[i].castShadow) anyCast = true;
      if (meshes[i].receiveShadow) anyRecv = true;
      const oldGeo = meshes[i].geometry;
      meshes[i].parent?.remove(meshes[i]);
      if (oldGeo && !isSharedCarGeometry(oldGeo)) oldGeo.dispose();
    }
    quantizeCarGeometry(merged);
    const batch = new THREE.Mesh(merged, mat);
    batch.castShadow = anyCast;
    batch.receiveShadow = anyRecv;
    root.add(batch);
  });
}

function mergeStaticGroupByMaterial(
  group: THREE.Group,
  excluded?: Set<THREE.Object3D>
): void {
  const staticByMat = new Map<THREE.Material, THREE.Mesh[]>();
  for (let i = 0; i < group.children.length; i++) {
    const ch = group.children[i];
    if (
      ch instanceof THREE.Mesh &&
      !(ch instanceof THREE.InstancedMesh) &&
      !Array.isArray(ch.material) &&
      (!excluded || !excluded.has(ch)) &&
      ch.children.length === 0 &&
      ch.geometry.attributes.position &&
      ch.geometry.attributes.normal &&
      ch.geometry.attributes.uv
    ) {
      const list = staticByMat.get(ch.material);
      if (list) list.push(ch);
      else staticByMat.set(ch.material, [ch]);
    }
  }
  staticByMat.forEach((meshes, mat) => {
    if (meshes.length < 2) return;
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      m.updateMatrix();
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const attrName of ['position', 'normal', 'uv'] as const) {
        const attr = g.attributes[attrName];
        if (!attr) continue;
        if (!(attr instanceof THREE.BufferAttribute) || !(attr.array instanceof Float32Array)) {
          const itemSize = attr.itemSize;
          const out = new Float32Array(attr.count * itemSize);
          for (let k = 0; k < attr.count; k++) {
            out[k * itemSize] = attr.getX(k);
            if (itemSize > 1) out[k * itemSize + 1] = attr.getY(k);
            if (itemSize > 2) out[k * itemSize + 2] = attr.getZ(k);
          }
          g.setAttribute(attrName, new THREE.BufferAttribute(out, itemSize));
        }
      }
      g.applyMatrix4(m.matrix);
      for (const key of Object.keys(g.attributes)) {
        if (key !== 'position' && key !== 'normal' && key !== 'uv') {
          g.deleteAttribute(key);
        }
      }
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    if (!merged) return;
    let anyCast = false;
    let anyRecv = false;
    for (let i = 0; i < meshes.length; i++) {
      if (meshes[i].castShadow) anyCast = true;
      if (meshes[i].receiveShadow) anyRecv = true;
      const oldGeo = meshes[i].geometry;
      group.remove(meshes[i]);
      if (oldGeo && !isSharedCarGeometry(oldGeo)) oldGeo.dispose();
    }
    quantizeCarGeometry(merged);
    const batch = new THREE.Mesh(merged, mat);
    batch.castShadow = anyCast;
    batch.receiveShadow = anyRecv;
    group.add(batch);
  });
}

function createHeroWheel(
  radius: number,
  width: number,
  isRear: boolean,
  mats: {
    tire: THREE.Material;
    lug: THREE.Material;
    rim: THREE.Material;
    bead: THREE.Material;
    chrome: THREE.Material;
    iron: THREE.Material;
    rotor: THREE.Material;
  },
  lod0Out?: THREE.Object3D[],
  lightweight = false
): THREE.Group {
  const g = new THREE.Group();

  // Curved Lathe tire carcass (eliminates flat-cylinder toy look in 1 draw call!)
  const tire = new THREE.Mesh(getTireLatheGeometry(radius, width), mats.tire);
  tire.castShadow = true;
  tire.receiveShadow = true;
  g.add(tire);

  // Instanced alternating chevron sand/mud tread lugs (1 draw call for up to 36 lugs!)
  const lugCount = isRear ? 18 : 12;
  const lugKey = `${radius.toFixed(3)}_${width.toFixed(3)}_${isRear ? 'r' : 'f'}`;
  let lugGeo = sharedLugGeoCache.get(lugKey);
  if (!lugGeo) {
    lugGeo = new THREE.BoxGeometry(width * 0.44, radius * 0.135, radius * 0.168);
    quantizeCarGeometry(lugGeo);
    sharedLugGeoCache.set(lugKey, lugGeo);
  }
  const lugInst = new THREE.InstancedMesh(lugGeo, mats.lug, lugCount * 2);
  let li = 0;
  for (let i = 0; i < lugCount; i++) {
    const a = (i / lugCount) * Math.PI * 2;
    for (const side of [-1, 1]) {
      const aOff = a + (side > 0 ? Math.PI / lugCount : 0);
      _tmpPos.set(
        side * width * 0.22,
        Math.sin(aOff) * radius * 0.945,
        Math.cos(aOff) * radius * 0.945
      );
      _tmpEuler.set(-aOff, side * 0.29, 0);
      _tmpQuat.setFromEuler(_tmpEuler);
      _tmpScale.setScalar(1);
      _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
      lugInst.setMatrixAt(li++, _tmpMat);
    }
  }
  lugInst.instanceMatrix.needsUpdate = true;
  g.add(lugInst);

  // Deep-dish inner rim barrel + stepped forged rim flange
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width * 0.86, 16), mats.iron);
  barrel.rotation.z = Math.PI / 2;
  g.add(barrel);

  // Glowing slotted brake rotor disc clearly visible through the 6 spokes!
  const rotor = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.43, radius * 0.43, width * 0.22, 18),
    mats.rotor
  );
  rotor.rotation.z = Math.PI / 2;
  rotor.position.x = 0;
  g.add(rotor);

  // Inner rotor hat bell
  const rotorHat = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.24, radius * 0.25, width * 0.26, 10),
    mats.iron
  );
  rotorHat.rotation.z = Math.PI / 2;
  g.add(rotorHat);

  // 6 heavy stamped steel wheel spokes on outer/inner faces (3 crossing bars per face)
  const spokeGeo = new THREE.BoxGeometry(0.058, radius * 0.88, radius * 0.125);
  const beadGeo = new THREE.TorusGeometry(radius * 0.535, radius * 0.058, 7, 18);
  const boltCount = 10;
  const beadBolts = lightweight
    ? null
    : new THREE.InstancedMesh(sharedLugBoltGeo, mats.chrome, boltCount * 2);
  let bi = 0;
  for (const side of [-1, 1]) {
    const faceX = side * (width * 0.34);
    for (let s = 0; s < 3; s++) {
      const spoke = new THREE.Mesh(spokeGeo, mats.rim);
      spoke.position.x = faceX;
      spoke.rotation.x = (s / 3) * Math.PI;
      g.add(spoke);
    }

    const bead = new THREE.Mesh(beadGeo, mats.bead);
    bead.rotation.y = Math.PI / 2;
    bead.position.x = side * (width * 0.44);
    g.add(bead);

    if (beadBolts) {
      for (let b = 0; b < boltCount; b++) {
        const ba = (b / boltCount) * Math.PI * 2;
        _tmpPos.set(
          side * (width * 0.49),
          Math.sin(ba) * radius * 0.535,
          Math.cos(ba) * radius * 0.535
        );
        _tmpQuat.identity();
        _tmpScale.setScalar(isRear ? 1.1 : 0.82);
        _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
        beadBolts.setMatrixAt(bi++, _tmpMat);
      }
    }
  }
  if (beadBolts) {
    beadBolts.instanceMatrix.needsUpdate = true;
    g.add(beadBolts);
    if (lod0Out) lod0Out.push(beadBolts);
  }

  // Spiked axle center hub cap
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.145, radius * 0.21, width + 0.16, 8), mats.rim);
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  const capSpikeGeo = new THREE.ConeGeometry(radius * 0.088, radius * 0.22, 6);
  for (const side of [-1, 1]) {
    const capSpike = new THREE.Mesh(capSpikeGeo, mats.chrome);
    capSpike.rotation.z = side * -Math.PI / 2;
    capSpike.position.x = side * (width * 0.5 + 0.165);
    g.add(capSpike);
  }

  // Merge barrel+rotorHat, 6 spokes+hub, 2 beads, and 2 capSpikes into 1 draw call per material (~220 fewer draw calls across 6 cars!)
  mergeStaticGroupByMaterial(g);

  return g;
}

/**
 * Lower sculpted wide muscle body tub: long sloped hood, low waist, kicked-up muscular rear haunches, short deck!
 */
function createSculptedLowerBodyGeometry(
  width: number,
  length: number,
  style: 'fastback' | 'interceptor' | 'tanker'
): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  const h = length * 0.5;
  if (style === 'tanker') {
    s.moveTo(-h, 0.08);
    s.lineTo(-h + 0.14, 0.7);
    s.lineTo(0.25, 0.8);
    s.lineTo(0.75, 0.88);
    s.lineTo(h - 0.12, 0.76);
    s.lineTo(h, 0.12);
    s.closePath();
  } else if (style === 'interceptor') {
    s.moveTo(-h, 0.06);
    s.lineTo(-h + 0.2, 0.48);
    s.lineTo(-0.34, 0.58);
    s.lineTo(1.22, 0.7);
    s.lineTo(h - 0.14, 0.62);
    s.lineTo(h, 0.16);
    s.closePath();
  } else {
    s.moveTo(-h, 0.06);
    s.lineTo(-h + 0.22, 0.54);
    s.lineTo(-0.28, 0.64);
    s.lineTo(1.18, 0.79);
    s.lineTo(h - 0.12, 0.66);
    s.lineTo(h, 0.14);
    s.closePath();
  }

  const extrude = new THREE.ExtrudeGeometry(s, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.085,
    bevelSize: 0.055,
    bevelSegments: 3,
    curveSegments: 4,
  });
  extrude.translate(0, 0, -width * 0.5);
  extrude.rotateY(-Math.PI / 2);
  extrude.computeVertexNormals();
  return extrude;
}

/**
 * Narrower chopped inset greenhouse cabin set REARWARD for unmistakable long-hood / short-deck stance!
 */
function createInsetCabinGeometry(width: number, style: 'fastback' | 'interceptor' | 'tanker'): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  if (style === 'tanker') {
    s.moveTo(-0.78, 0.7);
    s.lineTo(-0.48, 1.46);
    s.lineTo(0.62, 1.48);
    s.lineTo(0.84, 0.76);
    s.closePath();
  } else if (style === 'interceptor') {
    s.moveTo(-0.78, 0.56);
    s.lineTo(-0.08, 1.36);
    s.lineTo(0.84, 1.34);
    s.lineTo(1.86, 0.64);
    s.closePath();
  } else {
    s.moveTo(-0.7, 0.62);
    s.lineTo(0.02, 1.5);
    s.lineTo(0.92, 1.48);
    s.lineTo(1.9, 0.72);
    s.closePath();
  }

  const extrude = new THREE.ExtrudeGeometry(s, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.065,
    bevelSize: 0.048,
    bevelSegments: 2,
  });
  extrude.translate(0, 0, -width * 0.5);
  extrude.rotateY(-Math.PI / 2);
  extrude.computeVertexNormals();
  return extrude;
}

/**
 * Adds subtle hammered combat dents to sculpted metal geometry vertices (catching grazing lunar sun!).
 */
function applyBodyDents(geo: THREE.BufferGeometry, seed: number, strength = 0.032): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nrm = geo.attributes.normal as THREE.BufferAttribute;
  if (!pos || !nrm) return;
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const dents = [
    { x: bb.max.x * 0.96, y: (bb.min.y + bb.max.y) * 0.56, z: -0.95 + (seed % 3) * 0.35, r: 0.42 },
    { x: bb.min.x * 0.96, y: (bb.min.y + bb.max.y) * 0.48, z: 0.42 - (seed % 2) * 0.25, r: 0.38 },
    { x: 0.28 * (seed % 2 === 0 ? 1 : -1), y: bb.max.y * 0.95, z: -1.42, r: 0.34 },
  ];
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    for (const d of dents) {
      const dist = Math.hypot(px - d.x, py - d.y, pz - d.z);
      if (dist < d.r) {
        const t = 1 - dist / d.r;
        const push = t * t * strength;
        pos.setXYZ(i, px - nrm.getX(i) * push, py - nrm.getY(i) * push, pz - nrm.getZ(i) * push);
      }
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

interface WeatheringOpts {
  dustAmt: number;
  aoAmt: number;
  flakeAmt?: number;
  edgeWearAmt?: number;
  rimAmt?: number;
  wellAoAmt?: number;
  splatterAmt?: number;
  frontAxleZ?: number;
  rearAxleZ?: number;
  isChassisSpace?: boolean;
}

/**
 * Ultra-fast shared-uniform dual-tone Fresnel rim + analytical GI bounce + zero-RT horizon SSR
 * for integrated GPUs (zero 3D noise, zero dFdx/dFdy, zero extra render targets).
 */
function applyFastCarRimShader(mat: THREE.MeshStandardMaterial, rimAmt: number): void {
  mat.customProgramCacheKey = () => 'warcar_fast_rim_v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimAmt = { value: rimAmt };
    shader.uniforms.uCarSunDir = CAR_ENV_UNIFORMS.uCarSunDir;
    shader.uniforms.uCarSunColor = CAR_ENV_UNIFORMS.uCarSunColor;
    shader.uniforms.uCarFillDir = CAR_ENV_UNIFORMS.uCarFillDir;
    shader.uniforms.uCarFillRimColor = CAR_ENV_UNIFORMS.uCarFillRimColor;
    shader.uniforms.uCarSkyColor = CAR_ENV_UNIFORMS.uCarSkyColor;
    shader.uniforms.uCarGroundBounce = CAR_ENV_UNIFORMS.uCarGroundBounce;
    shader.uniforms.uCarHorizonColor = CAR_ENV_UNIFORMS.uCarHorizonColor;
    shader.uniforms.uCarRimIntensity = CAR_ENV_UNIFORMS.uCarRimIntensity;
    shader.uniforms.uCarGiIntensity = CAR_ENV_UNIFORMS.uCarGiIntensity;
    shader.uniforms.uCarSsrIntensity = CAR_ENV_UNIFORMS.uCarSsrIntensity;
    shader.uniforms.uCarAoIntensity = CAR_ENV_UNIFORMS.uCarAoIntensity;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFastWP;
        varying vec3 vFastWN;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 fLN = length(normal) > 0.001 ? normalize(normal) : vec3(0.0, 1.0, 0.0);
        #ifdef USE_INSTANCING
          vFastWN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * fLN));
          vFastWP = (modelMatrix * (instanceMatrix * vec4(transformed, 1.0))).xyz;
        #else
          vFastWN = normalize(mat3(modelMatrix) * fLN);
          vFastWP = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRimAmt;
        uniform vec3 uCarSunDir;
        uniform vec3 uCarSunColor;
        uniform vec3 uCarFillDir;
        uniform vec3 uCarFillRimColor;
        uniform vec3 uCarSkyColor;
        uniform vec3 uCarGroundBounce;
        uniform vec3 uCarHorizonColor;
        uniform float uCarRimIntensity;
        uniform float uCarGiIntensity;
        uniform float uCarSsrIntensity;
        uniform float uCarAoIntensity;
        varying vec3 vFastWP;
        varying vec3 vFastWN;`
      )
      .replace(
        '#include <opaque_fragment>',
        `vec3 fN = length(vFastWN) > 0.001 ? normalize(vFastWN) : vec3(0.0, 1.0, 0.0);
        vec3 fV = normalize(cameraPosition - vFastWP);
        float fNdv = clamp(dot(fN, fV), 0.0, 1.0);
        float fAo = mix(1.0 - 0.28 * uCarAoIntensity, 1.0, smoothstep(-0.78, 0.24, fN.y));
        outgoingLight *= mix(1.0, fAo, 0.7);
        vec3 fGi = mix(uCarGroundBounce, uCarSkyColor, fN.y * 0.5 + 0.5);
        outgoingLight += diffuseColor.rgb * fGi * (0.28 * uCarGiIntensity) * fAo;
        float fRim = pow(1.0 - fNdv, 2.8);
        float fSun = smoothstep(-0.2, 0.72, dot(fN, uCarSunDir));
        float fFill = smoothstep(-0.25, 0.75, dot(fN, uCarFillDir));
        outgoingLight += (uCarSunColor * fSun + uCarFillRimColor * fFill * 0.9) * fRim * smoothstep(-0.45, 0.3, fN.y) * uRimAmt * uCarRimIntensity;
        vec3 fRefl = reflect(-fV, fN);
        float fHoriz = 1.0 - smoothstep(0.0, 0.42, abs(fRefl.y));
        vec3 fSsr = mix(mix(uCarGroundBounce, uCarSkyColor, smoothstep(-0.18, 0.62, fRefl.y)), uCarHorizonColor, fHoriz * 0.78);
        fSsr += uCarSunColor * pow(max(0.0, dot(fRefl, uCarSunDir)), 12.0) * 0.55;
        float fGloss = (1.0 - roughnessFactor) * (1.0 - roughnessFactor);
        float fSsrF = mix(0.05, 1.0, pow(1.0 - fNdv, 3.5)) * fGloss * mix(0.28, 1.0, metalnessFactor);
        outgoingLight += fSsr * fSsrF * (0.42 * uCarSsrIntensity) * fAo;
        #include <opaque_fragment>`
      );
  };
}

/**
 * Extends PBR car materials with:
 * - True screen-space derivative edge wear (dFdx/dFdy on world normals) exposing bare brushed gunmetal steel
 * - Underbody & wheel-well micro-cavity ambient occlusion + directional dust settling & longitudinal blast splatter
 * - Shared-uniform dual-tone physical Fresnel rimlight, analytical GI bounce & zero-RT horizon SSR sheen
 * Uses universal Three.js r188 shader chunks with InstancedMesh & CSM compatibility.
 */
function applyWeatheringShader(
  mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  opts: WeatheringOpts
): void {
  const {
    dustAmt,
    aoAmt,
    flakeAmt = 0.0,
    edgeWearAmt = 0.65,
    rimAmt = 0.24,
    wellAoAmt = 0.0,
    splatterAmt = 0.0,
    frontAxleZ = -1.86,
    rearAxleZ = 1.56,
    isChassisSpace = true,
  } = opts;
  const isPhys = mat instanceof THREE.MeshPhysicalMaterial;
  mat.customProgramCacheKey = () => (isPhys ? 'warcar_pbr_v5_phys' : 'warcar_pbr_v5_std');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDustAmt = { value: dustAmt };
    shader.uniforms.uAoAmt = { value: aoAmt };
    shader.uniforms.uFlakeAmt = { value: flakeAmt };
    shader.uniforms.uEdgeWearAmt = { value: edgeWearAmt };
    shader.uniforms.uRimAmt = { value: rimAmt };
    shader.uniforms.uWellAoAmt = { value: wellAoAmt };
    shader.uniforms.uSplatterAmt = { value: splatterAmt };
    shader.uniforms.uFrontZ = { value: frontAxleZ };
    shader.uniforms.uRearZ = { value: rearAxleZ };
    shader.uniforms.uIsChassisSpace = { value: isChassisSpace ? 1.0 : 0.0 };
    shader.uniforms.uCarSunDir = CAR_ENV_UNIFORMS.uCarSunDir;
    shader.uniforms.uCarSunColor = CAR_ENV_UNIFORMS.uCarSunColor;
    shader.uniforms.uCarFillDir = CAR_ENV_UNIFORMS.uCarFillDir;
    shader.uniforms.uCarFillRimColor = CAR_ENV_UNIFORMS.uCarFillRimColor;
    shader.uniforms.uCarSkyColor = CAR_ENV_UNIFORMS.uCarSkyColor;
    shader.uniforms.uCarGroundBounce = CAR_ENV_UNIFORMS.uCarGroundBounce;
    shader.uniforms.uCarHorizonColor = CAR_ENV_UNIFORMS.uCarHorizonColor;
    shader.uniforms.uCarRimIntensity = CAR_ENV_UNIFORMS.uCarRimIntensity;
    shader.uniforms.uCarGiIntensity = CAR_ENV_UNIFORMS.uCarGiIntensity;
    shader.uniforms.uCarSsrIntensity = CAR_ENV_UNIFORMS.uCarSsrIntensity;
    shader.uniforms.uCarAoIntensity = CAR_ENV_UNIFORMS.uCarAoIntensity;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWeathPos;
        varying vec3 vWeathNorm;
        varying vec3 vWorldPosW;
        varying vec3 vWorldNW;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 wLocalN = length(normal) > 0.001 ? normalize(normal) : vec3(0.0, 1.0, 0.0);
        vWeathPos = position;
        vWeathNorm = wLocalN;
        #ifdef USE_INSTANCING
          mat3 wInstM = mat3(instanceMatrix);
          vWorldNW = normalize(mat3(modelMatrix) * (wInstM * wLocalN));
          vWorldPosW = (modelMatrix * (instanceMatrix * vec4(transformed, 1.0))).xyz;
        #else
          vWorldNW = normalize(mat3(modelMatrix) * wLocalN);
          vWorldPosW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uDustAmt;
        uniform float uAoAmt;
        uniform float uFlakeAmt;
        uniform float uEdgeWearAmt;
        uniform float uRimAmt;
        uniform float uWellAoAmt;
        uniform float uSplatterAmt;
        uniform float uFrontZ;
        uniform float uRearZ;
        uniform float uIsChassisSpace;
        uniform vec3 uCarSunDir;
        uniform vec3 uCarSunColor;
        uniform vec3 uCarFillDir;
        uniform vec3 uCarFillRimColor;
        uniform vec3 uCarSkyColor;
        uniform vec3 uCarGroundBounce;
        uniform vec3 uCarHorizonColor;
        uniform float uCarRimIntensity;
        uniform float uCarGiIntensity;
        uniform float uCarSsrIntensity;
        uniform float uCarAoIntensity;
        varying vec3 vWeathPos;
        varying vec3 vWeathNorm;
        varying vec3 vWorldPosW;
        varying vec3 vWorldNW;

        float wHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        float wNoise(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(wHash(i + vec3(0,0,0)), wHash(i + vec3(1,0,0)), f.x),
                mix(wHash(i + vec3(0,1,0)), wHash(i + vec3(1,1,0)), f.x), f.y),
            mix(mix(wHash(i + vec3(0,0,1)), wHash(i + vec3(1,0,1)), f.x),
                mix(wHash(i + vec3(0,1,1)), wHash(i + vec3(1,1,1)), f.x), f.y),
            f.z
          );
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 wnSafe = length(vWorldNW) > 0.001 ? normalize(vWorldNW) : vec3(0.0, 1.0, 0.0);
        float wn = wNoise(vWeathPos * 4.4) * 0.6 + wNoise(vWeathPos * 13.0) * 0.4;
        float wnFine = wNoise(vWeathPos * 29.0);
        // Longitudinal blast/splatter streaking swept aft along lower sills & rear diffuser
        float streakNoise = wNoise(vec3(vWeathPos.x * 5.2, vWeathPos.y * 13.5, vWeathPos.z * 2.1));
        float streakMask = (1.0 - smoothstep(0.05, 0.72, vWeathPos.y)) * smoothstep(0.32, 0.85, streakNoise) * uSplatterAmt * uIsChassisSpace;
        // Directional upward dust settling (world normal) + lower rocker sandblast
        float dustTop = smoothstep(0.32, 0.9, wnSafe.y) * smoothstep(0.28, 0.8, wn) * uIsChassisSpace;
        float dustLow = (1.0 - smoothstep(0.0, 0.56, vWeathPos.y)) * smoothstep(0.18, 0.82, wn) * uIsChassisSpace;
        float wDustMask = clamp((dustTop * 0.42 + dustLow * 0.88 + streakMask * 0.55) * uDustAmt * (0.78 + 0.34 * wn), 0.0, 0.92);
        float creviceMask = clamp((dustTop * 0.44 + dustLow * 0.86 + streakMask * 0.52) * uDustAmt * (0.72 + 0.45 * wnFine), 0.0, 0.64);
        vec3 envDust = mix(vec3(0.31, 0.27, 0.22), uCarGroundBounce * 1.15, 0.55);
        diffuseColor.rgb = mix(diffuseColor.rgb, envDust, creviceMask);

        // True shader-driven geometric edge wear via screen-space normal derivatives!
        float nDeriv = length(dFdx(wnSafe)) + length(dFdy(wnSafe));
        float curvMask = smoothstep(0.075, 0.32, nDeriv);
        float chipNoise = wNoise(vWeathPos * 14.5) * 0.65 + wNoise(vWeathPos * 38.0) * 0.35;
        float exposedLip = mix(1.0, smoothstep(-0.34, 0.22, vWeathNorm.y) * smoothstep(0.1, 0.42, vWeathPos.y), uIsChassisSpace);
        float wEdgeWear = clamp(curvMask * smoothstep(0.3, 0.72, chipNoise) * exposedLip * uEdgeWearAmt, 0.0, 1.0);
        vec3 brushedSteel = vec3(0.26, 0.28, 0.31); // linear equivalent of #8b929a bare gunmetal
        diffuseColor.rgb = mix(diffuseColor.rgb, brushedSteel, wEdgeWear * (1.0 - wDustMask * 0.35));

        // Subtle satin micro-grain sheen on clean upper panels (zero speckled white dots!)
        if (uFlakeAmt > 0.001) {
          float grain = (wnFine - 0.5) * (1.0 - creviceMask * 1.4) * (1.0 - wEdgeWear);
          diffuseColor.rgb += diffuseColor.rgb * grain * uFlakeAmt * 0.14;
        }

        // Underbody & wheel-well micro-cavity ambient occlusion (grounds tires deeply under arches!)
        float wAoMul = uCarAoIntensity;
        float underAO = mix(1.0 - uAoAmt * wAoMul, 1.0, smoothstep(-0.75, -0.08, vWeathNorm.y));
        float bellyAO = mix(1.0, mix(1.0 - uAoAmt * 0.62 * wAoMul, 1.0, smoothstep(0.02, 0.56, vWeathPos.y)), uIsChassisSpace);
        float dFrontW = length(vec2(vWeathPos.z - uFrontZ, vWeathPos.y - 0.44));
        float dRearW = length(vec2(vWeathPos.z - uRearZ, vWeathPos.y - 0.78));
        float archAO = max(
          (1.0 - smoothstep(0.46, 0.98, dFrontW)) * smoothstep(0.45, 1.05, abs(vWeathPos.x)),
          (1.0 - smoothstep(0.76, 1.34, dRearW)) * smoothstep(0.45, 1.05, abs(vWeathPos.x))
        );
        float wellAO = 1.0 - clamp(archAO * uWellAoAmt * wAoMul * uIsChassisSpace, 0.0, 0.6);
        float wCavAo = underAO * bellyAO * wellAO;
        diffuseColor.rgb *= wCavAo;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.98, wDustMask);
        if (uFlakeAmt > 0.001) {
          roughnessFactor = clamp(roughnessFactor - (1.0 - wDustMask) * 0.04, 0.32, 1.0);
        }
        roughnessFactor = mix(roughnessFactor, 0.30, wEdgeWear);`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        metalnessFactor *= (1.0 - wDustMask * 0.94);
        if (uFlakeAmt > 0.001) {
          metalnessFactor = clamp(metalnessFactor + (1.0 - wDustMask) * uFlakeAmt * 0.05, 0.0, 1.0);
        }
        metalnessFactor = mix(metalnessFactor, 0.88, wEdgeWear);`
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= (1.0 - wDustMask * 0.94) * (1.0 - wEdgeWear * 0.85);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.92, wDustMask);
        #endif`
      )
      .replace(
        '#include <opaque_fragment>',
        `// Shared-uniform dual-tone Fresnel rim + analytical GI bounce + zero-RT horizon SSR
        vec3 rimN = length(vWorldNW) > 0.001 ? normalize(vWorldNW) : vec3(0.0, 1.0, 0.0);
        vec3 rimV = normalize(cameraPosition - vWorldPosW);
        float rimNdv = clamp(dot(rimN, rimV), 0.0, 1.0);
        vec3 wGi = mix(uCarGroundBounce, uCarSkyColor, rimN.y * 0.5 + 0.5);
        outgoingLight += diffuseColor.rgb * wGi * (0.28 * uCarGiIntensity) * wCavAo;
        float rimF = pow(1.0 - rimNdv, 3.0);
        float sunSide = smoothstep(-0.18, 0.72, dot(rimN, uCarSunDir));
        float fillSide = smoothstep(-0.22, 0.78, dot(rimN, uCarFillDir));
        float rimUpMask = smoothstep(-0.55, 0.25, rimN.y);
        vec3 dualRim = (uCarSunColor * sunSide + uCarFillRimColor * fillSide * 0.88) * rimF * rimUpMask * uRimAmt * uCarRimIntensity;
        outgoingLight += dualRim * mix(0.65, 1.0, wEdgeWear);
        vec3 wRefl = reflect(-rimV, rimN);
        float wHoriz = 1.0 - smoothstep(0.0, 0.42, abs(wRefl.y));
        vec3 wSsr = mix(mix(uCarGroundBounce, uCarSkyColor, smoothstep(-0.18, 0.62, wRefl.y)), uCarHorizonColor, wHoriz * 0.78);
        wSsr += uCarSunColor * pow(max(0.0, dot(wRefl, uCarSunDir)), 12.0) * 0.6;
        float wGloss = (1.0 - roughnessFactor) * (1.0 - roughnessFactor);
        float wSsrF = mix(0.05, 1.0, pow(1.0 - rimNdv, 3.5)) * wGloss * mix(0.28, 1.0, metalnessFactor) * (1.0 - wDustMask * 0.85);
        outgoingLight += wSsr * wSsrF * (0.45 * uCarSsrIntensity) * wCavAo;
        #include <opaque_fragment>`
      );
  };
}

/**
 * Translucent heat-haze distortion sheath cone trailing behind active thruster throats & hot exhausts.
 */
function createHeatHazeConeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0 },
      uPhase: { value: 0 },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uPower;
      uniform float uPhase;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec3 p = position;
        float rWave = sin(uv.y * 14.0 - uTime * 22.0 + uPhase) * 0.06 * uv.y * (0.4 + uPower);
        p.x *= 1.0 + rWave;
        p.z *= 1.0 - rWave * 0.85;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vViewPos = -mv.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uPower;
      uniform float uPhase;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float y = vUv.y;
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewPos)));
        float fresnel = pow(ndv, 1.65) * (1.0 - pow(ndv, 5.0) * 0.35);
        float env = smoothstep(0.0, 0.14, y) * pow(1.0 - smoothstep(0.18, 1.0, y), 1.7);
        float n1 = sin(y * 26.0 - uTime * 30.0 + sin(vUv.x * 16.0 + uTime * 7.0 + uPhase) * 2.0);
        float n2 = cos(y * 18.0 - uTime * 19.0 - vUv.x * 12.0);
        float ripple = smoothstep(0.1, 0.92, (n1 * 0.5 + n2 * 0.5) * 0.5 + 0.5);
        float a = env * fresnel * ripple * 0.2 * uPower;
        if (a < 0.005) discard;
        vec3 col = mix(vec3(0.55, 0.78, 1.08), vec3(1.05, 0.82, 0.54), y * 0.85);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Custom GLSL plasma afterburner plume material with animated supersonic Mach shock diamonds,
 * flickering core intensity, and HDR output (>1.25) so selective bloom ignites cleanly!
 */
function createPlasmaPlumeMaterial(isCore: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0 },
      uPhase: { value: 0 },
      uIsCore: { value: isCore ? 1.0 : 0.0 },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uPower;
      uniform float uPhase;
      uniform float uIsCore;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec3 p = position;
        // High-frequency exhaust expansion pulse along aft axis (uv.y: 0=nozzle, 1=tip)
        float wave = sin(uv.y * 18.0 - uTime * 54.0 + uPhase) * 0.045 * uv.y * uPower;
        float flutter = sin(uv.y * 34.0 - uTime * 88.0 + uPhase * 2.1) * 0.025 * uv.y;
        p.x *= 1.0 + wave + flutter;
        p.z *= 1.0 + wave - flutter;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vViewPos = -mv.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uPower;
      uniform float uPhase;
      uniform float uIsCore;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float y = vUv.y; // 0 = nozzle throat, 1 = plume tip
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewPos)));
        float fresnel = pow(ndv, uIsCore > 0.5 ? 1.25 : 2.1);

        // Axial envelope: blazing bright near throat, feathering smoothly toward tail
        float head = smoothstep(0.0, 0.07, y);
        float tail = pow(1.0 - smoothstep(0.08, 1.0, y), uIsCore > 0.5 ? 1.45 : 1.9);

        // Supersonic oscillating Mach shock diamonds (crisp standing nodes!)
        float machFreq = mix(20.0, 27.0, uPower);
        float machWave = sin(y * machFreq - uTime * 18.0 + sin(uTime * 42.0 + uPhase) * 0.55);
        float diamonds = pow(max(0.0, machWave * 0.5 + 0.5), uIsCore > 0.5 ? 5.5 : 3.2);

        // Swirling ionized turbulence wisps on outer sheath
        float swirl = sin(vUv.x * 24.0 + y * 22.0 - uTime * 52.0 + uPhase) * 0.5 + 0.5;
        float flicker = 0.84 + 0.16 * sin(uTime * 74.0 + uPhase * 3.7 + y * 14.0);

        vec3 hotWhite = vec3(2.5, 2.35, 1.9);
        vec3 cyanCore = vec3(0.45, 1.38, 2.45);
        vec3 cobaltTail = vec3(0.14, 0.46, 1.45);
        vec3 amberBase = vec3(1.85, 0.82, 0.16);

        vec3 col;
        float alpha;
        if (uIsCore > 0.5) {
          col = mix(cyanCore, hotWhite, clamp(diamonds * 1.12 + (1.0 - y) * 0.52, 0.0, 1.0));
          col *= mix(0.8, 1.25, uPower) * flicker;
          alpha = head * tail * fresnel * (0.58 + diamonds * 0.56) * (0.32 + 0.68 * uPower);
        } else {
          col = mix(amberBase, cyanCore, smoothstep(0.0, 0.28, y));
          col = mix(col, cobaltTail, smoothstep(0.32, 0.92, y));
          col += hotWhite * diamonds * 0.34 * (1.0 - y * 0.6);
          col *= mix(0.72, 1.15, uPower) * flicker;
          alpha = head * tail * fresnel * (0.38 + swirl * 0.25 + diamonds * 0.2) * (0.28 + 0.72 * uPower);
        }
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Custom GLSL side zoomie exhaust flame shader with incandescent yellow-white throat & orange lick!
 */
function createZoomieFlameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0 },
      uPhase: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uPower;
      uniform float uPhase;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float y = vUv.y;
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewPos)));
        float edge = pow(ndv, 1.45);
        float pulse = 0.72 + 0.28 * sin(uTime * 68.0 - y * 22.0 + uPhase);
        float env = smoothstep(0.0, 0.12, y) * pow(1.0 - smoothstep(0.12, 1.0, y), 1.65);
        vec3 baseCol = vec3(3.0, 2.5, 1.1);
        vec3 midCol = vec3(2.4, 0.78, 0.08);
        vec3 tipCol = vec3(1.4, 0.2, 0.02);
        vec3 col = mix(baseCol, midCol, smoothstep(0.0, 0.42, y));
        col = mix(col, tipCol, smoothstep(0.42, 1.0, y));
        float a = env * edge * pulse * (0.45 + 0.55 * uPower);
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function buildWarCar(opts: WarCarOptions): WarCarRig {
  const { bodyHex, accentHex, number, textures } = opts;
  const lightweight = Boolean(opts.lightweightShaders);
  const archetype = opts.archetype ?? 'player';

  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  // Batching collectors (dramatically trims draw calls across all 6 cars!)
  const chromeRivets = createRivetCollector();
  const darkRivets = createRivetCollector();

  // Ground contact shadow disc (rich obsidian AO locking wide chassis & tires onto regolith!)
  const csGeo = new THREE.PlaneGeometry(5.0, 7.8);
  csGeo.rotateX(-Math.PI / 2);
  const csMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    depthWrite: false,
    opacity: 0.92,
  });
  const contactShadow = new THREE.Mesh(csGeo, csMat);
  contactShadow.position.y = 0.08;
  contactShadow.renderOrder = 1;
  root.add(contactShadow);

  // Dynamic cobalt-blue plasma ground reflection pool lit beneath rear axle during nitro boost
  const bgGeo = new THREE.PlaneGeometry(7.2, 8.6);
  bgGeo.rotateX(-Math.PI / 2);
  const boostGroundGlow = new THREE.Mesh(
    bgGeo,
    new THREE.MeshBasicMaterial({
      map: textures.dustSprite,
      color: new THREE.Color(0x2890ff).multiplyScalar(1.45),
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  boostGroundGlow.position.set(0, 0.14, 2.3);
  boostGroundGlow.renderOrder = 2;
  root.add(boostGroundGlow);

  // Low, wide, long-hood pro-street muscle proportions (declared early so weathering AO aligns to wheel wells!)
  const archFrontAxleZ = archetype === 'blocker' ? -1.94 : -1.86;
  const archRearAxleZ = archetype === 'blocker' ? 1.72 : 1.56;

  // ── 1. Gritty Satin Physical PBR Materiality + Derivative Edge Wear + Dual-Tone Rimlight ──
  const clearcoatByArch: Record<BotArchetype | 'player', [number, number, number]> = {
    // [clearcoat, clearcoatRoughness, flakeAmt] — calibrated to avoid wet-chrome foil streaks
    player: [0.22, 0.5, 0.1],
    clean_killer: [0.4, 0.38, 0.18],
    rammer: [0.16, 0.58, 0.06],
    wildcard: [0.18, 0.56, 0.08],
    nitro_addict: [0.2, 0.52, 0.08],
    blocker: [0.14, 0.62, 0.04],
  };
  const [ccAmt, ccRough, flakeAmt] = clearcoatByArch[archetype];
  const isDarkPaint = bodyHex.toLowerCase() === '#26211e' || bodyHex.toLowerCase() === '#413834';

  const bodyMat = lightweight
    ? new THREE.MeshStandardMaterial({
        color: new THREE.Color(bodyHex),
        map: textures.paintWearMap,
        normalMap: textures.paintWearNormal,
        normalScale: new THREE.Vector2(0.58, 0.58),
        roughnessMap: textures.paintWearRoughness,
        roughness: 1.0,
        metalnessMap: textures.paintWearMetalness,
        metalness: 1.0,
        aoMap: textures.paintWearAO,
        aoMapIntensity: 0.72,
        envMapIntensity: 1.58,
      })
    : new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(bodyHex),
        map: textures.paintWearMap,
        normalMap: textures.paintWearNormal,
        normalScale: new THREE.Vector2(0.58, 0.58),
        roughnessMap: textures.paintWearRoughness,
        roughness: 1.0,
        metalnessMap: textures.paintWearMetalness,
        metalness: 1.0,
        aoMap: textures.paintWearAO,
        aoMapIntensity: 0.72,
        clearcoat: Math.max(ccAmt, 0.92),
        clearcoatRoughness: Math.min(ccRough, 0.085),
        specularIntensity: 1.0,
        specularColor: new THREE.Color(0xfff5e4),
        envMapIntensity: 1.92,
      });
  if (!lightweight) {
    applyWeatheringShader(bodyMat, {
      dustAmt: 0.38,
      aoAmt: 0.44,
      flakeAmt,
      edgeWearAmt: archetype === 'clean_killer' ? 0.55 : 0.92,
      rimAmt: isDarkPaint ? 0.36 : 0.28,
      wellAoAmt: 0.56,
      splatterAmt: 0.85,
      frontAxleZ: archFrontAxleZ,
      rearAxleZ: archRearAxleZ,
      isChassisSpace: true,
    });
  } else {
    applyFastCarRimShader(bodyMat, isDarkPaint ? 0.52 : 0.40);
  }

  const accentMat = lightweight
    ? new THREE.MeshStandardMaterial({
        color: new THREE.Color(accentHex),
        map: textures.paintWearMap,
        roughnessMap: textures.paintWearRoughness,
        roughness: 0.72,
        metalness: 0.28,
        envMapIntensity: 1.02,
      })
    : new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(accentHex),
        map: textures.paintWearMap,
        roughnessMap: textures.paintWearRoughness,
        roughness: 0.9,
        metalness: 0.22,
        clearcoat: 0.34,
        clearcoatRoughness: 0.34,
        envMapIntensity: 1.04,
      });
  if (!lightweight) {
    applyWeatheringShader(accentMat, {
      dustAmt: 0.24,
      aoAmt: 0.32,
      edgeWearAmt: 0.72,
      rimAmt: 0.24,
      isChassisSpace: true,
    });
  } else {
    applyFastCarRimShader(accentMat, 0.34);
  }

  const armorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.rustPlateMap,
    normalMap: textures.rustNormal,
    normalScale: new THREE.Vector2(0.68, 0.68),
    roughnessMap: textures.rustRoughness,
    roughness: 1.0,
    metalnessMap: textures.rustMetalness,
    metalness: 1.0,
    aoMap: textures.rustAO,
    aoMapIntensity: 0.88,
    envMapIntensity: 0.9,
  });
  if (!lightweight) {
    applyWeatheringShader(armorMat, {
      dustAmt: 0.36,
      aoAmt: 0.46,
      edgeWearAmt: 1.05,
      rimAmt: 0.3,
      wellAoAmt: 0.48,
      splatterAmt: 0.78,
      frontAxleZ: archFrontAxleZ,
      rearAxleZ: archRearAxleZ,
      isChassisSpace: true,
    });
  } else {
    applyFastCarRimShader(armorMat, 0.42);
  }

  // Per-car heat-reactive exhaust manifold & zoomie-pipe material (dull steel -> cherry -> molten orange!)
  const exhaustHeatMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.burntExhaustMap,
    roughnessMap: textures.burntExhaustRoughness,
    roughness: 1.0,
    metalnessMap: textures.burntExhaustMetalness,
    metalness: 1.0,
    bumpMap: textures.burntExhaustBump,
    bumpScale: 0.045,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
    envMapIntensity: 0.96,
  });
  if (!lightweight) {
    applyWeatheringShader(exhaustHeatMat, {
      dustAmt: 0.08,
      aoAmt: 0.14,
      edgeWearAmt: 0.35,
      rimAmt: 0.26,
      isChassisSpace: false,
    });
  }

  // Per-car glowing carbon soot exhaust rim material
  const sootRingMat = new THREE.MeshStandardMaterial({
    color: 0x161210,
    roughness: 0.94,
    metalness: 0.28,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
  });

  const exhaustWrapMat = new THREE.MeshStandardMaterial({
    color: 0x7a6852,
    bumpMap: textures.regolithBump,
    bumpScale: 0.08,
    roughness: 0.96,
    metalness: 0.05,
  });

  // Per-car glowing brake rotor material (visible inside deep-dish rims!)
  const brakeRotorMat = new THREE.MeshStandardMaterial({
    color: 0x5c534c,
    roughness: 0.36,
    metalness: 0.88,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
  });

  const caliperMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(archetype === 'blocker' ? '#c75b21' : archetype === 'clean_killer' ? '#d43c1a' : '#d6a500'),
    roughness: 0.36,
    metalness: 0.45,
  });

  const oilDecalMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.oilStainDecal,
    transparent: true,
    depthWrite: false,
    roughness: 0.14,
    metalness: 0.24,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const hazardMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: getHazardStripeTexture(),
    roughness: 0.72,
    metalness: 0.22,
  });

  const darkIronMat = new THREE.MeshStandardMaterial({
    color: 0x221c18,
    bumpMap: textures.rustBump,
    bumpScale: 0.05,
    roughness: 0.46,
    metalness: 0.84,
    envMapIntensity: 0.82,
  });
  if (!lightweight) {
    applyWeatheringShader(darkIronMat, {
      dustAmt: 0.26,
      aoAmt: 0.42,
      edgeWearAmt: 0.85,
      rimAmt: 0.34,
      splatterAmt: 0.5,
      isChassisSpace: true,
    });
  }

  const rivetChromeMat = new THREE.MeshStandardMaterial({
    color: 0xc8beb2,
    roughness: 0.28,
    metalness: 0.92,
  });
  const rivetDarkMat = new THREE.MeshStandardMaterial({
    color: 0x2b231e,
    roughness: 0.56,
    metalness: 0.78,
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xd8d0c4,
    roughness: 0.11,
    metalness: 0.97,
    envMapIntensity: 2.15,
  });

  const shockMat = new THREE.MeshStandardMaterial({
    color: 0xc9581c,
    roughness: 0.48,
    metalness: 0.46,
    envMapIntensity: 0.85,
  });

  const glassMat = lightweight
    ? new THREE.MeshStandardMaterial({
        color: 0x0b1016,
        map: getWindshieldGrimeTexture(),
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        roughness: 0.28,
        metalness: 0.18,
        envMapIntensity: 1.24,
      })
    : new THREE.MeshPhysicalMaterial({
        color: 0x0b1016,
        map: getWindshieldGrimeTexture(),
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
        roughness: 0.22,
        metalness: 0.16,
        clearcoat: 0.52,
        clearcoatRoughness: 0.16,
        envMapIntensity: 1.28,
      });

  const sideGlassMat = lightweight
    ? new THREE.MeshStandardMaterial({
        color: 0x0c1116,
        roughness: 0.22,
        metalness: 0.36,
        envMapIntensity: 1.22,
      })
    : new THREE.MeshPhysicalMaterial({
        color: 0x0c1116,
        roughness: 0.22,
        metalness: 0.32,
        clearcoat: 0.48,
        clearcoatRoughness: 0.18,
        envMapIntensity: 1.25,
      });

  const numDecalTex = textures.carNumberDecal(number, bodyHex, accentHex);
  const decalMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: numDecalTex.map,
    roughnessMap: numDecalTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.24,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const wheelMats = {
    tire: new THREE.MeshStandardMaterial({
      color: 0x181512,
      map: textures.regolithMap,
      bumpMap: textures.regolithBump,
      bumpScale: 0.09,
      roughnessMap: textures.regolithRoughness,
      roughness: 0.94,
      metalness: 0.03,
      envMapIntensity: 0.42,
    }),
    lug: new THREE.MeshStandardMaterial({
      color: 0x3b2c1e,
      bumpMap: textures.regolithBump,
      bumpScale: 0.11,
      roughness: 0.96,
      metalness: 0.02,
      envMapIntensity: 0.34,
    }),
    rim: new THREE.MeshStandardMaterial({
      color: 0x735b46,
      map: textures.rustPlateMap,
      normalMap: textures.rustNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: textures.rustRoughness,
      roughness: 0.92,
      metalnessMap: textures.rustMetalness,
      metalness: 0.88,
      envMapIntensity: 1.48,
    }),
    bead: new THREE.MeshStandardMaterial({
      color: 0xb09062,
      roughness: 0.36,
      metalness: 0.78,
      envMapIntensity: 1.52,
    }),
    chrome: chromeMat,
    iron: darkIronMat,
    rotor: brakeRotorMat,
  };
  if (!lightweight) {
    applyWeatheringShader(wheelMats.tire, {
      dustAmt: 0.0,
      aoAmt: 0.14,
      edgeWearAmt: 0.0,
      rimAmt: 0.2,
      isChassisSpace: false,
    });
    applyWeatheringShader(wheelMats.rim, {
      dustAmt: 0.0,
      aoAmt: 0.12,
      edgeWearAmt: 0.52,
      rimAmt: 0.26,
      isChassisSpace: false,
    });
    applyWeatheringShader(wheelMats.bead, {
      dustAmt: 0.0,
      aoAmt: 0.08,
      edgeWearAmt: 0.58,
      rimAmt: 0.24,
      isChassisSpace: false,
    });
  }

  // Helper to attach a riveted armor panel whose raised studs batch into the single car InstancedMesh
  const makeRivetedPlate = (
    w: number,
    h: number,
    t: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    cols = 3,
    rows = 2,
    useDarkRivets = false,
    parent: THREE.Object3D = chassis,
    plateAxis: 'z' | 'y' = 'z',
    attachLocalRivets = false
  ): THREE.Mesh => {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(w, h, t), armorMat);
    plate.position.set(x, y, z);
    plate.rotation.set(rx, ry, rz);
    plate.castShadow = true;
    plate.receiveShadow = true;
    parent.add(plate);
    const rivetMat = useDarkRivets ? rivetDarkMat : rivetChromeMat;
    if (attachLocalRivets) {
      // Child InstancedMesh so raised bolts rattle & tilt with loose/animated armor (e.g. popped hood!)
      const localMats: THREE.Matrix4[] = [];
      for (const faceSign of [-1, 1]) {
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const cx = cols > 1 ? (c / (cols - 1) - 0.5) * (w - 0.14) : 0;
            if (plateAxis === 'y') {
              const cz = rows > 1 ? (r / (rows - 1) - 0.5) * (t - 0.16) : 0;
              _tmpPos.set(cx, faceSign * (h * 0.5 + 0.011), cz);
              _tmpEuler.set(Math.PI / 2, 0, 0);
            } else {
              const cy = rows > 1 ? (r / (rows - 1) - 0.5) * (h - 0.1) : 0;
              _tmpPos.set(cx, cy, faceSign * (t * 0.5 + 0.011));
              _tmpEuler.set(0, 0, 0);
            }
            _tmpQuat.setFromEuler(_tmpEuler);
            _tmpScale.setScalar(1);
            _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
            localMats.push(_tmpMat.clone());
          }
        }
      }
      const im = new THREE.InstancedMesh(sharedHexBoltGeo, rivetMat, localMats.length);
      for (let i = 0; i < localMats.length; i++) im.setMatrixAt(i, localMats[i]);
      im.instanceMatrix.needsUpdate = true;
      plate.add(im);
      lod0Only.push(im);
    } else if (plateAxis === 'y') {
      plate.updateMatrix();
      const pm = plate.matrix;
      const collector = useDarkRivets ? darkRivets : chromeRivets;
      for (const faceSign of [-1, 1]) {
        for (let r = 0; r < rows; r++) {
          const cz = rows > 1 ? (r / (rows - 1) - 0.5) * (t - 0.16) : 0;
          for (let c = 0; c < cols; c++) {
            const cx = cols > 1 ? (c / (cols - 1) - 0.5) * (w - 0.14) : 0;
            _tmpPos.set(cx, faceSign * (h * 0.5 + 0.011), cz);
            _tmpEuler.set(Math.PI / 2, 0, 0);
            _tmpQuat.setFromEuler(_tmpEuler);
            _tmpScale.setScalar(1);
            _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
            _tmpMat.premultiply(pm);
            collector.matrices.push(_tmpMat.clone());
          }
        }
      }
    } else {
      (useDarkRivets ? darkRivets : chromeRivets).addOnPlate(plate, w, h, t, cols, rows);
    }
    return plate;
  };

  // Low, wide, long-hood pro-street muscle proportions!
  const bodyLift = archetype === 'nitro_addict' ? 0.72 : archetype === 'blocker' ? 0.48 : 0.38;
  const hullW = archetype === 'blocker' ? 2.68 : archetype === 'nitro_addict' ? 1.66 : 2.44;
  const hullL = archetype === 'blocker' ? 5.82 : archetype === 'clean_killer' ? 5.46 : 5.34;
  const frontAxleZ = archetype === 'blocker' ? -1.94 : -1.86;
  const rearAxleZ = archetype === 'blocker' ? 1.72 : 1.56;
  const frontRadius = 0.44;
  const rearRadius = archetype === 'blocker' ? 0.74 : 0.8;
  const frontTrack = hullW * 0.5 + 0.25;
  const rearTrack = hullW * 0.5 + 0.49;

  const looseArmor: THREE.Object3D[] = [];
  const scoopFlaps: THREE.Mesh[] = [];
  const pulleys: THREE.Mesh[] = [];
  const engineGroups: Array<{ group: THREE.Group; baseY: number }> = [];
  const exhaustFlames: THREE.Mesh[] = [];
  const thrusterFlames: THREE.Mesh[] = [];
  const brakeLights: THREE.Mesh[] = [];
  const heatShimmerMats: THREE.ShaderMaterial[] = [];
  const plasmaMats: THREE.ShaderMaterial[] = [];
  const zoomieFlameMats: THREE.ShaderMaterial[] = [];
  const heatHazeMats: THREE.ShaderMaterial[] = [];
  const floodLensMats: THREE.MeshBasicMaterial[] = [];
  const lod0Only: THREE.Object3D[] = [];
  const lod1AndUp: THREE.Object3D[] = [];
  const artArms: Array<{ pivot: THREE.Group; side: number; innerY: number; restWheelY: number; len: number }> = [];
  const coilSprings: THREE.Mesh[] = [];
  let hoodArmorPanel: THREE.Object3D | null = null;
  let strobeMat: THREE.MeshBasicMaterial | null = null;

  const createHeatShimmer = (w: number, h: number, baseIntensity = 0.35): THREE.Mesh => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: baseIntensity },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          float wave = sin(uv.y * 12.0 - uTime * 11.0 + uv.x * 6.0) * 0.05 * uv.y;
          p.x += wave * (0.6 + uIntensity * 0.9);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          float edgeX = smoothstep(0.0, 0.38, vUv.x) * (1.0 - smoothstep(0.62, 1.0, vUv.x));
          float edgeY = smoothstep(0.0, 0.16, vUv.y) * (1.0 - smoothstep(0.68, 1.0, vUv.y));
          float n1 = sin(vUv.y * 28.0 - uTime * 16.0 + sin(vUv.x * 14.0 + uTime * 4.0) * 2.2);
          float n2 = cos(vUv.y * 19.0 - uTime * 11.5 - vUv.x * 10.0);
          float band = smoothstep(0.12, 0.92, (n1 * 0.5 + n2 * 0.5) * 0.5 + 0.5);
          float a = edgeX * edgeY * band * 0.22 * uIntensity;
          if (a < 0.006) discard;
          vec3 col = mix(vec3(0.95, 0.86, 0.72), vec3(1.0, 0.74, 0.38), band);
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    heatShimmerMats.push(mat);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h, 4, 8), mat);
    mesh.renderOrder = 4;
    return mesh;
  };

  // Shared roof height reference for lightbar & hazard strobe placement
  let roofLightY = bodyLift + 1.56;
  let roofLightZ = -0.02;
  let roofLightW = hullW * 0.58;

  // ── 2. Sculpted Hull, Exposed Interior Roll Cage & Archetype Hero Silhouette ──
  if (archetype === 'nitro_addict') {
    const tub = new THREE.Mesh(new THREE.BoxGeometry(hullW, 0.44, hullL - 0.46), bodyMat);
    tub.position.set(0, bodyLift + 0.14, 0.08);
    tub.castShadow = true;
    tub.receiveShadow = true;
    chassis.add(tub);

    const noseSkid = makeRivetedPlate(hullW * 0.88, 0.22, 1.56, 0, bodyLift + 0.28, -1.78, 0.22, 0, 0, 4, 2, false, chassis, 'y', true);
    hoodArmorPanel = noseSkid;
    looseArmor.push(noseSkid);

    // Interior twin bucket seats & cockpit dash visible inside open dune cage!
    const seatGeo = new THREE.BoxGeometry(0.46, 0.58, 0.46);
    for (const sx of [-0.34, 0.34]) {
      const seat = new THREE.Mesh(seatGeo, darkIronMat);
      seat.position.set(sx, bodyLift + 0.58, 0.28);
      seat.rotation.x = -0.22;
      chassis.add(seat);
    }

    // Welded skeletal exoskeleton dune cage + cross bracing
    const pFL = new THREE.Vector3(-0.74, bodyLift + 0.32, -1.96);
    const pFR = new THREE.Vector3(0.74, bodyLift + 0.32, -1.96);
    const pML = new THREE.Vector3(-0.78, bodyLift + 0.5, -0.7);
    const pMR = new THREE.Vector3(0.78, bodyLift + 0.5, -0.7);
    const pRL = new THREE.Vector3(-0.68, bodyLift + 1.5, -0.15);
    const pRR = new THREE.Vector3(0.68, bodyLift + 1.5, -0.15);
    const pBL = new THREE.Vector3(-0.64, bodyLift + 1.46, 0.94);
    const pBR = new THREE.Vector3(0.64, bodyLift + 1.46, 0.94);
    const pTL = new THREE.Vector3(-0.76, bodyLift + 0.54, 2.08);
    const pTR = new THREE.Vector3(0.76, bodyLift + 0.54, 2.08);

    addTube(chassis, pFL, pML, 0.068, darkIronMat);
    addTube(chassis, pFR, pMR, 0.068, darkIronMat);
    addTube(chassis, pML, pRL, 0.068, accentMat);
    addTube(chassis, pMR, pRR, 0.068, accentMat);
    addTube(chassis, pRL, pBL, 0.072, accentMat);
    addTube(chassis, pRR, pBR, 0.072, accentMat);
    addTube(chassis, pBL, pTL, 0.068, darkIronMat);
    addTube(chassis, pBR, pTR, 0.068, darkIronMat);
    addTube(chassis, pRL, pRR, 0.072, accentMat);
    addTube(chassis, pBL, pBR, 0.072, accentMat);
    addTube(chassis, pRL, pBR, 0.048, darkIronMat);
    addTube(chassis, pRR, pBL, 0.048, darkIronMat);
    addTube(chassis, pBL, pTR, 0.046, shockMat);
    addTube(chassis, pBR, pTL, 0.046, darkIronMat);

    // NITRO ADDICT signature: oversized DUAL roof ram-air intakes!
    for (const ix of [-0.34, 0.34]) {
      const intakeBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.92), darkIronMat);
      intakeBox.position.set(ix, bodyLift + 1.66, 0.38);
      intakeBox.castShadow = true;
      chassis.add(intakeBox);
      const lip = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.36, 0.14), chromeMat);
      lip.position.set(ix, bodyLift + 1.67, -0.08);
      chassis.add(lip);
      const filterMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.24, 0.06),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9220).multiplyScalar(1.3) })
      );
      filterMesh.position.set(ix, bodyLift + 1.67, -0.14);
      chassis.add(filterMesh);
    }

    // NITRO ADDICT signature: exposed TWIN oversized gold/cadmium NOS bottles + anodized blue valves & lines!
    const nosBodyMat = lightweight
      ? new THREE.MeshStandardMaterial({
          color: 0xe6b400,
          roughness: 0.22,
          metalness: 0.86,
        })
      : new THREE.MeshPhysicalMaterial({
          color: 0xe6b400,
          roughness: 0.22,
          metalness: 0.86,
          clearcoat: 1.0,
          clearcoatRoughness: 0.1,
        });
    const valveMat = new THREE.MeshStandardMaterial({ color: 0x1c78e6, roughness: 0.3, metalness: 0.85 });
    const nosGeo = new THREE.CylinderGeometry(0.24, 0.24, 1.48, 14);
    const domeGeo = new THREE.SphereGeometry(0.24, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    for (const tx of [-0.46, 0.46]) {
      const tankGrp = new THREE.Group();
      const body = new THREE.Mesh(nosGeo, nosBodyMat);
      tankGrp.add(body);
      const cap = new THREE.Mesh(domeGeo, nosBodyMat);
      cap.position.y = 0.74;
      tankGrp.add(cap);
      const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.22, 8), valveMat);
      valve.position.y = 1.02;
      tankGrp.add(valve);
      for (const sy of [-0.36, 0.36]) {
        const strap = new THREE.Mesh(new THREE.TorusGeometry(0.255, 0.025, 6, 14), darkIronMat);
        strap.rotation.x = Math.PI / 2;
        strap.position.y = sy;
        tankGrp.add(strap);
      }
      tankGrp.position.set(tx, bodyLift + 0.96, 1.34);
      tankGrp.rotation.x = 0.64;
      tankGrp.castShadow = true;
      chassis.add(tankGrp);
    }
    // Center pressurized reserve canister
    const reserve = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 1.24, 12), chromeMat);
    reserve.position.set(0, bodyLift + 0.84, 1.56);
    reserve.rotation.x = 0.64;
    chassis.add(reserve);

    roofLightY = bodyLift + 1.62;
    roofLightZ = -0.22;
    roofLightW = 1.26;
  } else {
    const style =
      archetype === 'blocker' ? 'tanker' : archetype === 'clean_killer' ? 'interceptor' : 'fastback';

    // Wide lower muscle body with flared hip beltline + hammered battle dents
    const lowerGeo = createSculptedLowerBodyGeometry(hullW, hullL, style);
    applyBodyDents(lowerGeo, number.charCodeAt(0) + number.charCodeAt(number.length - 1), 0.038);
    const lowerHull = new THREE.Mesh(lowerGeo, bodyMat);
    lowerHull.position.set(0, bodyLift, 0);
    lowerHull.castShadow = true;
    lowerHull.receiveShadow = true;
    chassis.add(lowerHull);

    // Narrower rearward-set chopped cabin
    const cabinW = hullW * (style === 'tanker' ? 0.8 : 0.72);
    const cabin = new THREE.Mesh(createInsetCabinGeometry(cabinW, style), bodyMat);
    cabin.position.set(0, bodyLift, style === 'tanker' ? -0.35 : 0.16);
    cabin.castShadow = true;
    cabin.receiveShadow = true;
    chassis.add(cabin);

    // Lower armored rocker skirts (visual dust-sandblasted line along bottom of hull!)
    for (const side of [-1, 1]) {
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 2.38), darkIronMat);
      skirt.position.set(side * (hullW * 0.5 + 0.02), bodyLift + 0.12, -0.14);
      chassis.add(skirt);
    }

    // Long sculpted hood power-bulge armor panel (rattles crooked at damageStage >= 2!)
    hoodArmorPanel = makeRivetedPlate(
      hullW * 0.54,
      0.16,
      2.22,
      0,
      bodyLift + (style === 'interceptor' ? 0.64 : 0.69),
      -1.42,
      0.035,
      0,
      0,
      2,
      5,
      false,
      chassis,
      'y',
      true
    );
    looseArmor.push(hoodArmorPanel);

    // Twin hood heat-extractor louver vents + chrome hood pin latches
    if (style !== 'tanker') {
      const lvCount = archetype === 'clean_killer' ? 4 : 3;
      for (const side of [-1, 1]) {
        for (let lv = 0; lv < lvCount; lv++) {
          const vent = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.05, 0.13), darkIronMat);
          vent.position.set(side * (hullW * 0.34), bodyLift + 0.65, -1.92 + lv * 0.3);
          vent.rotation.x = 0.26;
          chassis.add(vent);
        }
        // Hood pins
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.08, 6), chromeMat);
        pin.position.set(side * (hullW * 0.24), bodyLift + 0.72, -2.36);
        chassis.add(pin);
      }
    }

    // Exposed interior cross-braced tubular roll cage + cockpit dash glow visible behind dusty glass!
    const cw = cabinW * 0.5 + 0.095;
    const hwRear = hullW * 0.45;
    const roofY = style === 'tanker' ? bodyLift + 1.52 : style === 'interceptor' ? bodyLift + 1.42 : bodyLift + 1.54;
    const zFront = style === 'tanker' ? -0.82 : 0.06;
    const zBack = style === 'tanker' ? 0.32 : 1.12;
    roofLightY = roofY + 0.13;
    roofLightZ = zFront - 0.04;
    roofLightW = cabinW * 0.86;

    // Subtle interior cockpit silhouette (bucket seats + steering wheel + glowing amber instrument strip!)
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x161311, roughness: 0.92, metalness: 0.1 });
    for (const sx of [-0.34, 0.34]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.4), seatMat);
      seat.position.set(sx, bodyLift + 0.9, zFront + 0.28);
      chassis.add(seat);
      lod0Only.push(seat);
    }
    const dashGlow = new THREE.Mesh(
      new THREE.BoxGeometry(cabinW * 0.68, 0.055, 0.06),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xf2a01a).multiplyScalar(1.3) })
    );
    dashGlow.position.set(0, bodyLift + 0.92, zFront - 0.32);
    chassis.add(dashGlow);
    lod0Only.push(dashGlow);

    // Internal bright-painted A-pillar cross-brace visible right through the cracked windshield!
    lod0Only.push(addTube(chassis, new THREE.Vector3(-cw + 0.12, bodyLift + 0.84, zFront - 0.36), new THREE.Vector3(cw - 0.12, roofY - 0.12, zFront + 0.06), 0.042, shockMat));
    lod0Only.push(addTube(chassis, new THREE.Vector3(cw - 0.12, bodyLift + 0.84, zFront - 0.36), new THREE.Vector3(-cw + 0.12, roofY - 0.12, zFront + 0.06), 0.042, shockMat));

    // Heavy welded EXTERNAL EXO-ROLL-CAGE wrapping chopped fastback!
    for (const side of [-1, 1]) {
      const fBase = new THREE.Vector3(side * (hwRear * 0.96), bodyLift + 0.68, zFront - 0.68);
      const fTop = new THREE.Vector3(side * cw, roofY, zFront + 0.05);
      const bTop = new THREE.Vector3(side * cw, roofY, zBack);
      const bBase = new THREE.Vector3(side * hwRear, bodyLift + 0.78, style === 'tanker' ? 1.08 : 2.38);
      addTube(chassis, fBase, fTop, 0.07, darkIronMat);
      addTube(chassis, fTop, bTop, 0.074, darkIronMat);
      addTube(chassis, bTop, bBase, 0.07, darkIronMat);
      addTube(chassis, new THREE.Vector3(side * hwRear, bodyLift + 0.74, zFront + 0.62), bTop, 0.048, darkIronMat);
    }
    addTube(chassis, new THREE.Vector3(-cw, roofY, zFront + 0.05), new THREE.Vector3(cw, roofY, zFront + 0.05), 0.072, darkIronMat);
    addTube(chassis, new THREE.Vector3(-cw, roofY, zBack), new THREE.Vector3(cw, roofY, zBack), 0.072, darkIronMat);
    // Welded X-brace visible through chopped rear window from chase cam!
    addTube(
      chassis,
      new THREE.Vector3(-cw + 0.06, roofY - 0.05, zBack),
      new THREE.Vector3(cw - 0.06, bodyLift + 0.76, style === 'tanker' ? 0.92 : 2.02),
      0.05,
      shockMat
    );
    addTube(
      chassis,
      new THREE.Vector3(cw - 0.06, roofY - 0.05, zBack),
      new THREE.Vector3(-cw + 0.06, bodyLift + 0.76, style === 'tanker' ? 0.92 : 2.02),
      0.05,
      darkIronMat
    );

    // Cracked dusty armored windshield + vertical welded prison bars!
    const wsZ = style === 'tanker' ? -1.04 : -0.24;
    const wsY = bodyLift + 1.12;
    const ws = new THREE.Mesh(new THREE.BoxGeometry(cabinW * 0.88, 0.66, 0.08), glassMat);
    ws.position.set(0, wsY, wsZ);
    ws.rotation.x = -0.82;
    chassis.add(ws);
    const barCount = archetype === 'rammer' ? 7 : 5;
    for (let i = 0; i < barCount; i++) {
      const f = barCount > 1 ? i / (barCount - 1) - 0.5 : 0;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.74, 0.058), darkIronMat);
      bar.position.set(f * (cabinW * 0.76), wsY, wsZ - 0.068);
      bar.rotation.x = -0.82;
      chassis.add(bar);
    }

    // Welded armor roof louver fins sitting flush on chopped cabin roof
    const louverCount = style === 'tanker' ? 4 : 5;
    for (let l = 0; l < louverCount; l++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(cabinW * 0.72, 0.088, 0.06), darkIronMat);
      fin.position.set(0, roofY + 0.04, zFront + 0.24 + l * 0.16);
      fin.rotation.x = -0.32;
      chassis.add(fin);
    }

    // Twin painted wasteland racing stripes running along roof!
    if (style !== 'tanker') {
      for (const sx of [-0.22, 0.22]) {
        const roofStripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.036, 1.02), accentMat);
        roofStripe.position.set(sx, roofY + 0.016, 0.62);
        chassis.add(roofStripe);
      }
    }

    // Side armored windows
    for (const side of [-1, 1]) {
      const sw = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.44), sideGlassMat);
      sw.position.set(side * (cabinW * 0.5 + 0.074), bodyLift + (style === 'tanker' ? 1.12 : 1.08), style === 'tanker' ? -0.25 : 0.54);
      sw.rotation.y = side * (Math.PI / 2);
      chassis.add(sw);
    }

    // Fastback rear window louvers + louvered rear deck vents!
    if (style !== 'tanker') {
      const rwBack = new THREE.Mesh(new THREE.BoxGeometry(cabinW * 0.72, 0.08, 1.06), sideGlassMat);
      rwBack.position.set(0, roofY - 0.32, 1.56);
      rwBack.rotation.x = style === 'interceptor' ? 0.58 : 0.64;
      chassis.add(rwBack);
      for (let s = 0; s < 6; s++) {
        const f = (s / 5 - 0.5) * 0.86;
        const slat = new THREE.Mesh(new THREE.BoxGeometry(cabinW * 0.76, 0.056, 0.1), darkIronMat);
        slat.position.set(0, roofY - 0.25 - f * 0.52, 1.56 + f * 0.66);
        slat.rotation.x = 0.26;
        chassis.add(slat);
      }
      // Louvered rear deck heat vents right ahead of ducktail
      for (let d = 0; d < 3; d++) {
        const dl = new THREE.Mesh(new THREE.BoxGeometry(hullW * 0.56, 0.045, 0.1), darkIronMat);
        dl.position.set(0, bodyLift + 0.75, 1.98 + d * 0.16);
        dl.rotation.x = -0.22;
        chassis.add(dl);
      }
    }

    // Overlapping riveted armor plates with instanced 3D raised bolt studs!
    for (const side of [-1, 1]) {
      const doorPlate = makeRivetedPlate(1.78, 0.44, 0.11, side * (hullW * 0.5 + 0.085), bodyLift + 0.38, -0.02, 0, side * (Math.PI / 2), 0, 5, 2);
      if (side === -1) looseArmor.push(doorPlate);

      makeRivetedPlate(1.22, 0.32, 0.09, side * (hullW * 0.5 + 0.05), bodyLift + 0.38, -1.78, 0, side * (Math.PI / 2), 0, 4, 2, true);
      makeRivetedPlate(1.06, 0.46, 0.12, side * (hullW * 0.5 + 0.11), bodyLift + 0.5, 2.04, 0, side * (Math.PI / 2), 0, 3, 2);

      // Rammer side knee-basher war blades!
      if (archetype === 'rammer') {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 1.65), hazardMat);
        blade.position.set(side * (hullW * 0.5 + 0.25), bodyLift + 0.32, -0.05);
        chassis.add(blade);
        for (let ks = 0; ks < 4; ks++) {
          const sp = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.52, 4), chromeMat);
          sp.rotation.z = side * -Math.PI / 2;
          sp.position.set(side * (hullW * 0.5 + 0.54), bodyLift + 0.32, -0.62 + ks * 0.42);
          chassis.add(sp);
        }
      }
    }

    // Riveted short-deck ducktail armor spoiler lip (Clean Killer replaces with razor-clean aero wing!)
    if (archetype !== 'clean_killer') {
      makeRivetedPlate(hullW * 0.88, 0.24, 0.1, 0, bodyLift + 0.78, hullL * 0.5 - 0.18, -0.36, 0, 0, 6, 1);
    }
  }

  // Hand-painted stencil number door panels (both sides)
  const panelGeo = new THREE.PlaneGeometry(1.48, 0.48);
  for (const side of [-1, 1]) {
    const door = new THREE.Mesh(panelGeo, decalMat);
    door.position.set(side * (hullW * 0.5 + 0.16), bodyLift + 0.42, 0.18);
    door.rotation.y = side * (Math.PI / 2);
    chassis.add(door);
  }

  // ── 3. Roof-Mounted Dusty Floodlight Lightbar + Pulsing Amber Hazard Strobe! ──
  const barY = roofLightY;
  const barZ = roofLightZ;
  const barFrame = new THREE.Mesh(new THREE.BoxGeometry(roofLightW, 0.08, 0.14), darkIronMat);
  barFrame.position.set(0, barY, barZ);
  chassis.add(barFrame);
  for (const side of [-1, 1]) {
    addTube(
      chassis,
      new THREE.Vector3(side * (roofLightW * 0.46), barY - 0.14, barZ + 0.04),
      new THREE.Vector3(side * (roofLightW * 0.46), barY, barZ),
      0.032,
      darkIronMat
    );
  }

  const lampCount = archetype === 'blocker' ? 5 : archetype === 'wildcard' ? 2 : 4;
  const lampHousingGeo = new THREE.BoxGeometry(0.24, 0.18, 0.18);
  const lampLensGeo = new THREE.PlaneGeometry(0.19, 0.13);
  for (let i = 0; i < lampCount; i++) {
    const f = lampCount > 1 ? i / (lampCount - 1) - 0.5 : 0;
    const isWild = archetype === 'wildcard';
    const lx = isWild ? (i === 0 ? -0.34 : 0.46) : f * (roofLightW - 0.28);
    const ly = isWild ? barY + (i === 0 ? 0.16 : 0.1) : barY + 0.11;
    const lz = barZ - 0.03;

    const housing = new THREE.Mesh(lampHousingGeo, isWild ? hazardMat : darkIronMat);
    housing.scale.setScalar(isWild ? 1.45 : 1);
    housing.position.set(lx, ly, lz);
    chassis.add(housing);

    const lensMat = new THREE.MeshBasicMaterial({
      color: (isWild && i === 0 ? _cAmberOn : _cFloodGood).clone().multiplyScalar(1.9),
    });
    const lens = new THREE.Mesh(lampLensGeo, lensMat);
    lens.scale.setScalar(isWild ? 1.45 : 1);
    lens.rotation.y = Math.PI;
    lens.position.set(lx, ly, lz - (isWild ? 0.135 : 0.095));
    chassis.add(lens);
    floodLensMats.push(lensMat);

    // Wildcard hazard-caged twin oversized roof lamps!
    if (isWild) {
      const cage = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.32), new THREE.MeshBasicMaterial({ color: 0x1a1512, wireframe: true }));
      cage.position.set(lx, ly, lz);
      chassis.add(cage);
    }
  }

  // Pulsing amber roof hazard strobe dome
  const strobeBase = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.12, 0.08, 10), darkIronMat);
  strobeBase.position.set(archetype === 'blocker' ? 0 : hullW * 0.26, barY + 0.08, barZ + 0.34);
  chassis.add(strobeBase);
  strobeMat = new THREE.MeshBasicMaterial({ color: _cAmberOn.clone().multiplyScalar(1.6) });
  const strobeDome = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.085, 0.14, 10), strobeMat);
  strobeDome.position.set(strobeBase.position.x, barY + 0.17, strobeBase.position.z);
  chassis.add(strobeDome);

  // ── 4. Riveted Fender Flares with Instanced Bolt Studs! ──
  const frontArchGeo = new THREE.TorusGeometry(frontRadius + 0.145, 0.068, 7, 16, Math.PI * 0.96);
  const rearArchGeo = new THREE.TorusGeometry(rearRadius + 0.155, 0.09, 7, 18, Math.PI * 0.98);
  const flareRearZs = archetype === 'blocker' ? [0.98, 2.52] : [rearAxleZ];
  for (const side of [-1, 1]) {
    const fa = new THREE.Mesh(frontArchGeo, bodyMat);
    fa.rotation.y = Math.PI / 2;
    fa.position.set(side * (frontTrack - 0.02), frontRadius + 0.08, frontAxleZ);
    fa.scale.set(1, 1, 2.85);
    fa.castShadow = true;
    chassis.add(fa);
    for (let b = 0; b < 5; b++) {
      const ang = 0.22 + (b / 4) * (Math.PI - 0.44);
      chromeRivets.add(
        side * (frontTrack + 0.06),
        frontRadius + 0.08 + Math.sin(ang) * (frontRadius + 0.17),
        frontAxleZ + Math.cos(ang) * (frontRadius + 0.17),
        0,
        side * (Math.PI / 2),
        0,
        0.9
      );
    }

    for (let rzIdx = 0; rzIdx < flareRearZs.length; rzIdx++) {
      const rz = flareRearZs[rzIdx];
      const ra = new THREE.Mesh(rearArchGeo, armorMat);
      ra.rotation.y = Math.PI / 2;
      ra.position.set(side * (rearTrack - 0.04), rearRadius + 0.09, rz);
      ra.scale.set(1, 1, 4.4);
      ra.castShadow = true;
      chassis.add(ra);
      if (side === 1 && rzIdx === 0) looseArmor.push(ra);
      for (let b = 0; b < 7; b++) {
        const ang = 0.18 + (b / 6) * (Math.PI - 0.36);
        chromeRivets.add(
          side * (rearTrack + 0.08),
          rearRadius + 0.09 + Math.sin(ang) * (rearRadius + 0.19),
          rz + Math.cos(ang) * (rearRadius + 0.19),
          0,
          side * (Math.PI / 2),
          0,
          1.05
        );
      }
    }
  }

  // ── 5. Articulating A-Arm Suspension, Helical Coilover Springs, Skid Plate & Differential! ──
  const frameRailGeo = new THREE.BoxGeometry(0.18, 0.22, hullL - 0.48);
  for (const fx of [-hullW * 0.34, hullW * 0.34]) {
    const rail = new THREE.Mesh(frameRailGeo, darkIronMat);
    rail.position.set(fx, bodyLift + 0.02, 0);
    chassis.add(rail);
  }

  // Angled brushed-steel underbody skid plate (clearly readable from low grazing angles!)
  makeRivetedPlate(hullW * 0.72, 0.08, 1.38, 0, bodyLift + 0.04, -hullL * 0.4, -0.26, 0, 0, 4, 2, true, chassis, 'y');

  // Solid rear axle tube + heavy finned differential housing pumpkin
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, rearTrack * 2, 10), darkIronMat);
  axle.rotation.z = Math.PI / 2;
  axle.position.set(0, rearRadius - 0.08, rearAxleZ);
  chassis.add(axle);

  const diff = new THREE.Mesh(new THREE.SphereGeometry(0.34, 12, 10), darkIronMat);
  diff.position.set(0, rearRadius - 0.06, rearAxleZ + 0.08);
  chassis.add(diff);
  const diffCover = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.09, 8), rivetChromeMat);
  diffCover.rotation.x = Math.PI / 2;
  diffCover.position.set(0, rearRadius - 0.06, rearAxleZ + 0.38);
  chassis.add(diffCover);

  // Articulating A-arm wishbones + real 3D helical coilover spring dampers!
  const frontSpringGeo = getHelicalSpringGeometry(0.095, 0.48, 6, 0.022);
  const rearSpringGeo = getHelicalSpringGeometry(0.115, 0.56, 6, 0.026);
  for (const side of [-1, 1]) {
    // Front lower A-arm wishbone pivot
    const innerX = side * (hullW * 0.22);
    const innerY = bodyLift - 0.04;
    const armLen = frontTrack - hullW * 0.22;
    const fArm = new THREE.Group();
    fArm.position.set(innerX, innerY, frontAxleZ);
    addTube(fArm, new THREE.Vector3(0, 0, -0.22), new THREE.Vector3(side * armLen, 0, 0), 0.046, darkIronMat, false);
    addTube(fArm, new THREE.Vector3(0, 0, 0.22), new THREE.Vector3(side * armLen, 0, 0), 0.046, darkIronMat, false);
    chassis.add(fArm);
    artArms.push({ pivot: fArm, side, innerY, restWheelY: frontRadius - 0.02, len: armLen });
    lod1AndUp.push(fArm);

    // Front helical coilover damper + chrome inner shaft
    const fTower = new THREE.Vector3(side * (hullW * 0.28), bodyLift + 0.54, frontAxleZ + 0.06);
    const fSpring = new THREE.Mesh(frontSpringGeo, shockMat);
    fSpring.position.copy(fTower);
    fSpring.rotation.z = side * -0.18;
    chassis.add(fSpring);
    coilSprings.push(fSpring);
    lod0Only.push(fSpring);
    lod1AndUp.push(addTube(chassis, fTower, new THREE.Vector3(side * (hullW * 0.36), frontRadius - 0.02, frontAxleZ), 0.036, chromeMat, false));

    // Rear lower trailing A-arm + oversized coilover spring damper
    const rInnerX = side * (hullW * 0.24);
    const rInnerY = bodyLift + 0.02;
    const rLen = rearTrack - hullW * 0.24;
    const rArm = new THREE.Group();
    rArm.position.set(rInnerX, rInnerY, rearAxleZ);
    addTube(rArm, new THREE.Vector3(0, 0, -0.32), new THREE.Vector3(side * rLen, 0, 0), 0.056, darkIronMat, false);
    addTube(rArm, new THREE.Vector3(0, 0, 0.28), new THREE.Vector3(side * rLen, 0, 0), 0.056, darkIronMat, false);
    chassis.add(rArm);
    artArms.push({ pivot: rArm, side, innerY: rInnerY, restWheelY: rearRadius - 0.06, len: rLen });
    lod1AndUp.push(rArm);

    const rTower = new THREE.Vector3(side * (hullW * 0.28), bodyLift + 0.72, rearAxleZ - 0.08);
    const rSpring = new THREE.Mesh(rearSpringGeo, shockMat);
    rSpring.position.copy(rTower);
    rSpring.rotation.z = side * -0.22;
    chassis.add(rSpring);
    coilSprings.push(rSpring);
    lod0Only.push(rSpring);
    lod1AndUp.push(addTube(chassis, rTower, new THREE.Vector3(side * (hullW * 0.38), rearRadius - 0.06, rearAxleZ + 0.08), 0.044, chromeMat, false));
  }

  // ── 6. Supercharged V8 Engine(s) + Coiled Exhaust Wrap + Heat-Glowing Zoomies + Pulleys ──
  const buildBlower = (x: number, zOffset = -1.48, scale = 1, asymmetricBank = false) => {
    const eg = new THREE.Group();
    eg.position.set(x, bodyLift + 0.78, zOffset);
    eg.scale.setScalar(scale);

    const block = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.48, 1.12), darkIronMat);
    block.castShadow = true;
    eg.add(block);

    // Finned aluminum valve covers + 8 heat-glowing curved zoomie exhaust stacks + coiled exhaust wrap!
    for (const side of [-1, 1]) {
      const vc = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.98), armorMat);
      vc.position.set(side * 0.36, 0.12, 0);
      vc.rotation.z = side * -0.45;
      eg.add(vc);
      for (let t = 0; t < 4; t++) {
        // Wildcard gets asymmetric staggered swept-up vs squat V8 headers!
        const pipeLen = asymmetricBank && side === -1 ? 0.72 + t * 0.06 : 0.56;
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.062, pipeLen, 8), exhaustHeatMat);
        tube.rotation.z = side * (asymmetricBank && side === -1 ? 0.52 : 0.74);
        tube.rotation.x = asymmetricBank && side === -1 ? 0.34 : 0.2;
        tube.position.set(side * 0.5, 0.16 + (asymmetricBank && side === -1 ? 0.08 : 0), -0.34 + t * 0.22);
        eg.add(tube);

        // Coiled fiberglass heat-wrap band around lower collector stub
        const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.069, 0.072, 0.16, 8), exhaustWrapMat);
        wrap.rotation.z = tube.rotation.z;
        wrap.rotation.x = tube.rotation.x;
        wrap.position.set(side * 0.42, 0.08, -0.34 + t * 0.22);
        eg.add(wrap);
      }
    }

    // Ribbed blower casing + chrome cooling fins
    const blower = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.4, 0.88), chromeMat);
    blower.position.set(0, 0.36, 0.04);
    eg.add(blower);
    for (let rib = -2; rib <= 2; rib++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.032, 0.06), darkIronMat);
      fin.position.set(0, 0.36, 0.04 + rib * 0.16);
      eg.add(fin);
    }

    const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.32, 0.82), darkIronMat);
    scoop.position.set(0, 0.66, -0.08);
    eg.add(scoop);

    // Recessed dark intake bores + gunmetal/anodized-crimson metallic butterfly valves + throttle shaft!
    const boreGeo = new THREE.CylinderGeometry(0.122, 0.122, 0.06, 14);
    boreGeo.rotateX(Math.PI / 2);
    const boreMat = new THREE.MeshStandardMaterial({ color: 0x070606, roughness: 0.96, metalness: 0.04 });
    const collarGeo = new THREE.TorusGeometry(0.118, 0.014, 6, 14);
    const flapGeo = new THREE.CylinderGeometry(0.098, 0.098, 0.022, 14);
    flapGeo.rotateX(Math.PI / 2);
    const flapMat = new THREE.MeshStandardMaterial({ color: 0x4e1e18, roughness: 0.44, metalness: 0.78 });
    for (const fx of [-0.2, 0, 0.2]) {
      const bore = new THREE.Mesh(boreGeo, boreMat);
      bore.position.set(fx, 0.66, -0.478);
      eg.add(bore);
      const collar = new THREE.Mesh(collarGeo, darkIronMat);
      collar.position.set(fx, 0.66, -0.502);
      eg.add(collar);
      const flap = new THREE.Mesh(flapGeo, flapMat);
      flap.position.set(fx, 0.66, -0.517);
      eg.add(flap);
      scoopFlaps.push(flap);
    }
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.64, 6), chromeMat);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.set(0, 0.66, -0.517);
    eg.add(shaft);

    // Gilmer toothed drive belt loop hugging 3 spinning chrome pulleys!
    const pulleySpecs = [
      { x: 0, y: 0.38, r: 0.15 },
      { x: 0, y: 0.04, r: 0.19 },
      { x: 0.18, y: 0.22, r: 0.075 },
    ];
    const beltMat = new THREE.MeshStandardMaterial({ color: 0x161311, roughness: 0.96, metalness: 0.08 });
    for (const ps of pulleySpecs) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(ps.r, ps.r, 0.12, 14), chromeMat);
      p.rotation.x = Math.PI / 2;
      p.position.set(ps.x, ps.y, -0.55);
      eg.add(p);
      pulleys.push(p);
    }
    addTube(eg, new THREE.Vector3(-0.145, 0.38, -0.55), new THREE.Vector3(-0.185, 0.04, -0.55), 0.028, beltMat, false);
    addTube(eg, new THREE.Vector3(0.145, 0.38, -0.55), new THREE.Vector3(0.24, 0.22, -0.55), 0.028, beltMat, false);
    addTube(eg, new THREE.Vector3(0.24, 0.22, -0.55), new THREE.Vector3(0.185, 0.04, -0.55), 0.028, beltMat, false);

    // Rising thermal heat shimmer over scorching V8 block
    const v8Shimmer = createHeatShimmer(1.15, 0.95, 0.45);
    v8Shimmer.position.set(0, 1.05, 0.05);
    eg.add(v8Shimmer);

    chassis.add(eg);
    engineGroups.push({ group: eg, baseY: bodyLift + 0.78 });
  };

  if (archetype === 'wildcard') {
    buildBlower(-0.56, -1.28, 0.92, true);
    buildBlower(0.56, -1.28, 0.92, false);
  } else {
    buildBlower(0, -1.32, archetype === 'player' ? 1.18 : 0.98, false);
  }

  // ── 7. Multi-Layered Custom GLSL Plasma Afterburner Thrusters (Core + Mach Diamonds + Heat Sheath!) ──
  const buildRearThrusters = () => {
    const outerGeo = new THREE.CylinderGeometry(0.055, 0.22, 3.25, 16, 10, true);
    outerGeo.translate(0, 1.625, 0);
    const coreGeo = new THREE.CylinderGeometry(0.025, 0.115, 2.25, 12, 8, true);
    coreGeo.translate(0, 1.125, 0);

    for (const side of [-1, 1]) {
      const pod = new THREE.Group();
      pod.position.set(side * (hullW * 0.45), bodyLift + 1.08, hullL * 0.34);
      pod.rotation.x = 1.54;
      pod.rotation.z = side * -0.02;

      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.46), armorMat);
      bracket.position.set(0, -0.12, -0.2);
      pod.add(bracket);

      const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 1.02, 14), exhaustHeatMat);
      housing.castShadow = true;
      pod.add(housing);

      // Heat-blued nozzle iris petals & glowing carbon soot exhaust rim ring!
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.042, 6, 14), chromeMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.y = 0.46;
      pod.add(collar);

      const sootLip = new THREE.Mesh(new THREE.TorusGeometry(0.172, 0.028, 6, 16), sootRingMat);
      sootLip.rotation.x = Math.PI / 2;
      sootLip.position.y = 0.505;
      pod.add(sootLip);

      // Custom GLSL Outer Ionized Heat-Cone Sheath
      const pOuterMat = createPlasmaPlumeMaterial(false);
      pOuterMat.uniforms.uPhase.value = side * 1.4;
      plasmaMats.push(pOuterMat);
      const pOuter = new THREE.Mesh(outerGeo, pOuterMat);
      pOuter.position.y = 0.44;
      pOuter.visible = false;
      pod.add(pOuter);
      thrusterFlames.push(pOuter);

      // Custom GLSL Inner Core with Oscillating Supersonic Mach Shock Diamonds
      const pCoreMat = createPlasmaPlumeMaterial(true);
      pCoreMat.uniforms.uPhase.value = side * 2.1;
      plasmaMats.push(pCoreMat);
      const pCore = new THREE.Mesh(coreGeo, pCoreMat);
      pCore.position.y = 0.44;
      pCore.visible = false;
      pod.add(pCore);
      thrusterFlames.push(pCore);

      // Crisp incandescent nozzle throat disc (tuned HDR for clean bloom separation!)
      const throatDisc = new THREE.Mesh(
        new THREE.CircleGeometry(0.155, 12),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(0x6bd4ff).multiplyScalar(1.95),
          blending: THREE.AdditiveBlending,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
        })
      );
      throatDisc.rotation.x = -Math.PI / 2;
      throatDisc.position.y = 0.47;
      throatDisc.visible = false;
      pod.add(throatDisc);
      thrusterFlames.push(throatDisc);

      if (!lightweight) {
        // Translucent heat-haze distortion sheath cone trailing past the Mach-diamond throat
        const hazeConeGeo = new THREE.CylinderGeometry(0.14, 0.34, 3.65, 14, 8, true);
        hazeConeGeo.translate(0, 1.825, 0);
        const hazeMat = createHeatHazeConeMaterial();
        hazeMat.uniforms.uPhase.value = side * 2.4;
        heatHazeMats.push(hazeMat);
        const hazeCone = new THREE.Mesh(hazeConeGeo, hazeMat);
        hazeCone.position.y = 0.56;
        hazeCone.renderOrder = 4;
        pod.add(hazeCone);

        // Blistering jet afterburner heat shimmer planes trailing aft
        const jetShimA = createHeatShimmer(0.82, 2.5, 0.45);
        jetShimA.position.set(0, 1.65, 0);
        pod.add(jetShimA);
        const jetShimB = createHeatShimmer(0.82, 2.5, 0.45);
        jetShimB.position.set(0, 1.65, 0);
        jetShimB.rotation.y = Math.PI / 2;
        pod.add(jetShimB);
      }

      chassis.add(pod);
    }
  };
  buildRearThrusters();

  const boostLight =
    opts.isPlayer && opts.enableBoostLight !== false
      ? new THREE.PointLight(0x3ba8ff, 0, 24, 1.55)
      : null;
  if (boostLight) {
    boostLight.position.set(0, bodyLift + 1.05, hullL * 0.5 + 1.45);
    chassis.add(boostLight);
  }

  // ── 8. Distinct Archetype Rear Rigs ──
  if (archetype === 'blocker') {
    // Dual side-by-side riveted armored fuel tanker drums + perforated steel catwalk & handrails!
    const drumGeo = new THREE.CylinderGeometry(0.56, 0.56, 2.22, 16);
    for (const tx of [-0.66, 0.66]) {
      const drum = new THREE.Mesh(drumGeo, armorMat);
      drum.rotation.x = Math.PI / 2;
      drum.position.set(tx, bodyLift + 1.24, 1.56);
      drum.castShadow = true;
      chassis.add(drum);
      for (const bz of [0.84, 1.56, 2.28]) {
        const band = new THREE.Mesh(
          new THREE.CylinderGeometry(0.585, 0.585, 0.14, 16),
          bz === 1.56 ? hazardMat : darkIronMat
        );
        band.rotation.x = Math.PI / 2;
        band.position.set(tx, bodyLift + 1.24, bz);
        chassis.add(band);
      }
      // Tank end-cap domes
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.56, 12, 8), armorMat);
      dome.scale.set(1, 1, 0.36);
      dome.position.set(tx, bodyLift + 1.24, 2.66);
      chassis.add(dome);
    }
    // Raised central steel catwalk + safety grab rails
    const catwalk = makeRivetedPlate(0.66, 0.08, 2.1, 0, bodyLift + 1.88, 1.56, 0, 0, 0, 2, 5, true, chassis, 'y');
    catwalk.material = darkIronMat;
    for (const rx of [-0.34, 0.34]) {
      addTube(chassis, new THREE.Vector3(rx, bodyLift + 1.88, 0.56), new THREE.Vector3(rx, bodyLift + 2.18, 0.56), 0.028, accentMat);
      addTube(chassis, new THREE.Vector3(rx, bodyLift + 1.88, 2.52), new THREE.Vector3(rx, bodyLift + 2.18, 2.52), 0.028, accentMat);
      addTube(chassis, new THREE.Vector3(rx, bodyLift + 2.18, 0.56), new THREE.Vector3(rx, bodyLift + 2.18, 2.52), 0.028, accentMat);
    }
    // Twin towering diesel smokestacks with heat glow & angled tips
    for (const sx of [-hullW * 0.44, hullW * 0.44]) {
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.145, 2.25, 10), exhaustHeatMat);
      stack.position.set(sx, bodyLift + 1.92, 0.25);
      chassis.add(stack);
      const stackTip = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.24, 10), chromeMat);
      stackTip.position.set(sx, bodyLift + 3.06, 0.3);
      stackTip.rotation.x = 0.28;
      chassis.add(stackTip);
    }
  } else if (archetype === 'clean_killer') {
    // Razor-clean low-slung louver spoiler + swept aero endplates + multi-fin rear aero diffuser!
    for (let lv = 0; lv < 3; lv++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(hullW + 0.3, 0.055, 0.28), lv === 1 ? accentMat : darkIronMat);
      slat.position.set(0, bodyLift + 0.94 + lv * 0.14, 2.18 + lv * 0.14);
      slat.rotation.x = 0.18 + lv * 0.06;
      chassis.add(slat);
    }
    for (const sx of [-hullW * 0.5 - 0.12, hullW * 0.5 + 0.12]) {
      const endPlate = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.48, 0.68), accentMat);
      endPlate.position.set(sx, bodyLift + 1.08, 2.34);
      chassis.add(endPlate);
    }
    // Multi-fin aggressive aero diffuser tunnel beneath tail
    const diffBase = new THREE.Mesh(new THREE.BoxGeometry(hullW * 0.86, 0.08, 0.72), darkIronMat);
    diffBase.position.set(0, bodyLift + 0.18, hullL * 0.5 - 0.14);
    diffBase.rotation.x = 0.22;
    chassis.add(diffBase);
    for (let s = -3; s <= 3; s++) {
      const strake = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.34, 0.7), darkIronMat);
      strake.position.set(s * 0.28, bodyLift + 0.14, hullL * 0.5 - 0.04);
      chassis.add(strake);
    }
  }

  // ── 9. Reinforced Front Bullbar/Plow, Tow Shackles, Spikes & Instanced Draped Chains ──
  const ramWidth = archetype === 'blocker' ? hullW + 0.84 : archetype === 'rammer' ? hullW + 0.96 : hullW + 0.64;
  const bumper = makeRivetedPlate(ramWidth, archetype === 'blocker' ? 0.72 : 0.58, 0.38, 0, bodyLift + 0.28, -hullL * 0.5 - 0.2, 0, 0, 0, 7, 2);
  looseArmor.push(bumper);

  // Heavy welded steel D-ring tow shackles snugged flush against front & rear bumpers!
  for (const side of [-1, 1]) {
    const fShackle = new THREE.Mesh(sharedDringGeo, shockMat);
    fShackle.position.set(side * (hullW * 0.32), bodyLift + 0.2, -hullL * 0.5 - 0.39);
    fShackle.rotation.x = 0.28;
    chassis.add(fShackle);

    const rShackle = new THREE.Mesh(sharedDringGeo, shockMat);
    rShackle.position.set(side * (hullW * 0.32), bodyLift + 0.2, hullL * 0.5 + 0.29);
    rShackle.rotation.x = -0.28;
    chassis.add(rShackle);
  }

  // Heavy angled V-shaped cowcatcher wedge guard bars + upper bullbar hoop
  const plowForward = archetype === 'rammer' ? 1.18 : 0.9;
  for (const side of [-1, 1]) {
    addTube(
      chassis,
      new THREE.Vector3(side * (ramWidth * 0.46), bodyLift + 0.16, -hullL * 0.5 - 0.34),
      new THREE.Vector3(0, bodyLift + 0.36, -hullL * 0.5 - plowForward),
      0.082,
      darkIronMat
    );
    addTube(
      chassis,
      new THREE.Vector3(side * (ramWidth * 0.44), bodyLift + 0.48, -hullL * 0.5 - 0.32),
      new THREE.Vector3(0, bodyLift + 0.66, -hullL * 0.5 - plowForward + 0.08),
      0.065,
      darkIronMat
    );
    addTube(
      chassis,
      new THREE.Vector3(side * (ramWidth * 0.38), bodyLift + 0.22, -hullL * 0.5 - 0.26),
      new THREE.Vector3(side * (ramWidth * 0.28), bodyLift + 0.84, -hullL * 0.5 + 0.18),
      0.062,
      darkIronMat
    );
  }

  const spikeCount = archetype === 'rammer' ? 15 : archetype === 'clean_killer' ? 5 : 9;
  const spikeLen = archetype === 'rammer' ? 1.72 : archetype === 'clean_killer' ? 0.68 : 1.08;
  const spikeGeo = new THREE.ConeGeometry(archetype === 'rammer' ? 0.13 : 0.11, spikeLen, 4);
  spikeGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < spikeCount; i++) {
    const frac = spikeCount > 1 ? i / (spikeCount - 1) - 0.5 : 0;
    const spike = new THREE.Mesh(spikeGeo, chromeMat);
    spike.position.set(
      frac * (ramWidth - 0.24),
      bodyLift + 0.3 + (i % 2 === 0 ? 0.16 : -0.11),
      -hullL * 0.5 - 0.46 - spikeLen * 0.4
    );
    spike.castShadow = true;
    chassis.add(spike);
  }

  // Rear haunch bone-spikes
  const rearSpikeGeo = new THREE.ConeGeometry(0.075, 0.72, 5);
  for (const side of [-1, 1]) {
    for (let s = 0; s < 4; s++) {
      const rs = new THREE.Mesh(rearSpikeGeo, chromeMat);
      rs.position.set(side * (hullW * 0.54), bodyLift + 0.82 + s * 0.03, hullL * 0.4 - s * 0.28);
      rs.rotation.z = side * -1.0;
      rs.rotation.x = 0.42;
      chassis.add(rs);
    }
  }

  // Interlocking iron recovery chains draped snugly shackle-to-shackle against front & rear bumpers!
  const chainMatrices: THREE.Matrix4[] = [];
  const shackleHalfSpan = hullW * 0.32;
  const fLinkCount = 13;
  for (let i = 0; i < fLinkCount; i++) {
    const t = i / (fLinkCount - 1) - 0.5; // -0.5 .. 0.5
    const sag = Math.cos(t * Math.PI) * 0.13;
    _tmpPos.set(t * shackleHalfSpan * 2, bodyLift + 0.18 - sag, -hullL * 0.5 - 0.415);
    _tmpEuler.set(0, i % 2 === 0 ? 0 : Math.PI / 2, 0);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpScale.setScalar(0.84);
    _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
    chainMatrices.push(_tmpMat.clone());
  }
  const rLinkCount = 13;
  for (let i = 0; i < rLinkCount; i++) {
    const t = i / (rLinkCount - 1) - 0.5;
    const sag = Math.cos(t * Math.PI) * 0.11;
    _tmpPos.set(t * shackleHalfSpan * 2, bodyLift + 0.18 - sag, hullL * 0.5 + 0.315);
    _tmpEuler.set(0, i % 2 === 0 ? 0 : Math.PI / 2, 0);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpScale.setScalar(0.84);
    _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
    chainMatrices.push(_tmpMat.clone());
  }
  const chainInst = new THREE.InstancedMesh(sharedChainLinkGeo, darkIronMat, chainMatrices.length);
  for (let i = 0; i < chainMatrices.length; i++) chainInst.setMatrixAt(i, chainMatrices[i]);
  chainInst.instanceMatrix.needsUpdate = true;
  chassis.add(chainInst);
  lod0Only.push(chainInst);

  // ── 10. Twin-Stacked Side Exhaust Pipes (Heat-Glowing!) + Custom GLSL Zoomie Flames ──
  const zFlameGeo = new THREE.ConeGeometry(0.22, 2.35, 10, 1, true);
  zFlameGeo.rotateX(Math.PI / 2);
  zFlameGeo.translate(0, 0, 1.175);
  for (const side of [-1, 1]) {
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 2.2), armorMat);
    shield.position.set(side * (hullW * 0.5 + 0.18), bodyLift + 0.23, 0.22);
    chassis.add(shield);
    for (const pyOff of [-0.06, 0.08]) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.082, 2.5, 10), exhaustHeatMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(side * (hullW * 0.5 + 0.28), bodyLift + 0.2 + pyOff, 0.34);
      chassis.add(pipe);
      const sootTip = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.015, 5, 12), sootRingMat);
      sootTip.position.set(side * (hullW * 0.5 + 0.28), bodyLift + 0.2 + pyOff, 1.595);
      chassis.add(sootTip);
    }

    const zMat = createZoomieFlameMaterial();
    zMat.uniforms.uPhase.value = side * 1.9;
    zoomieFlameMats.push(zMat);
    const flameOuter = new THREE.Mesh(zFlameGeo, zMat);
    flameOuter.position.set(side * (hullW * 0.5 + 0.32), bodyLift + 0.22, 1.56);
    flameOuter.visible = false;
    chassis.add(flameOuter);
    exhaustFlames.push(flameOuter);

    const sideShim = createHeatShimmer(0.58, 1.65, 0.4);
    sideShim.rotation.x = Math.PI / 2;
    sideShim.rotation.z = side * -0.18;
    sideShim.position.set(side * (hullW * 0.5 + 0.36), bodyLift + 0.32, 2.2);
    chassis.add(sideShim);
  }

  // ── 11. Heavy Rear Armor Bumper, Stencil Number, Jerry Cans, Spare Wheel & Tattered Flag ──
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(hullW + 0.42, 0.36, 0.36), armorMat);
  rearBumper.position.set(0, bodyLift + 0.26, hullL * 0.5 + 0.12);
  rearBumper.castShadow = true;
  chassis.add(rearBumper);

  if (archetype !== 'clean_killer') {
    for (let df = -1; df <= 1; df++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.32, 0.42), darkIronMat);
      fin.position.set(df * 0.58, bodyLift + 0.08, hullL * 0.5 + 0.06);
      chassis.add(fin);
    }
  }

  const tailArmor = new THREE.Mesh(new THREE.BoxGeometry(hullW * 0.94, 0.44, 0.12), armorMat);
  tailArmor.position.set(0, bodyLift + 0.56, hullL * 0.5 + 0.03);
  chassis.add(tailArmor);

  const rearNumPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.34), decalMat);
  rearNumPlate.position.set(0, bodyLift + 0.56, hullL * 0.5 + 0.11);
  chassis.add(rearNumPlate);

  const rSpikeGeo = new THREE.ConeGeometry(0.085, 0.62, 5);
  rSpikeGeo.rotateX(Math.PI / 2);
  for (const sx of [-hullW * 0.48, -hullW * 0.22, hullW * 0.22, hullW * 0.48]) {
    const rs = new THREE.Mesh(rSpikeGeo, chromeMat);
    rs.position.set(sx, bodyLift + 0.28, hullL * 0.5 + 0.52);
    chassis.add(rs);
  }

  // Wide rubber rear mudflaps
  for (const side of [-1, 1]) {
    const flap = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.5, 0.06), darkIronMat);
    flap.position.set(side * rearTrack, bodyLift + 0.18, rearAxleZ + rearRadius + 0.08);
    flap.rotation.x = 0.14;
    chassis.add(flap);
  }

  // Detailed jerry cans + bolted spare wheel
  const jerryGeo = new THREE.BoxGeometry(0.28, 0.4, 0.22);
  const jerryMat = new THREE.MeshStandardMaterial({ color: 0x9a2e1a, roughness: 0.68, metalness: 0.36 });
  for (let j = 0; j < 2; j++) {
    const jGrp = new THREE.Group();
    jGrp.add(new THREE.Mesh(jerryGeo, j === 0 ? jerryMat : accentMat));
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.05), darkIronMat);
    handle.position.set(0, 0.23, 0);
    jGrp.add(handle);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.06, 6), chromeMat);
    cap.position.set(0.08, 0.22, 0.06);
    jGrp.add(cap);
    jGrp.position.set(-0.58 + j * 0.34, bodyLift + 0.94, 2.12);
    chassis.add(jGrp);
  }
  if (archetype !== 'blocker' && archetype !== 'nitro_addict') {
    const spare = createHeroWheel(0.42, 0.24, false, wheelMats, lod0Only, lightweight);
    spare.rotation.set(0.32, 0, Math.PI / 2);
    spare.position.set(0.32, bodyLift + 0.94, 2.02);
    chassis.add(spare);
    const clampBar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, 0.06), darkIronMat);
    clampBar.position.set(0.32, bodyLift + 1.08, 2.08);
    clampBar.rotation.y = 0.25;
    chassis.add(clampBar);
    lod1AndUp.push(clampBar);
  }

  if (!lightweight) {
    // Glossy oil seepage decals
    const rearOil = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.72), oilDecalMat);
    rearOil.position.set(-0.42, bodyLift + 0.44, hullL * 0.5 + 0.105);
    chassis.add(rearOil);
    lod0Only.push(rearOil);

    const hoodOil = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.85), oilDecalMat);
    hoodOil.rotation.x = -Math.PI / 2;
    hoodOil.position.set(0, bodyLift + (archetype === 'clean_killer' ? 0.74 : 0.78), -0.68);
    chassis.add(hoodOil);
    lod0Only.push(hoodOil);

    for (const side of [-1, 1]) {
      const sillOil = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.36), oilDecalMat);
      sillOil.rotation.y = side * (Math.PI / 2);
      sillOil.position.set(side * (hullW * 0.5 + 0.245), bodyLift + 0.22, 0.32);
      chassis.add(sillOil);
      lod0Only.push(sillOil);
    }

    // Coiled spring whip antenna
    const antSpring = new THREE.Mesh(getHelicalSpringGeometry(0.055, 0.24, 5, 0.015), chromeMat);
    antSpring.position.set(-hullW * 0.46, bodyLift + 0.92, 2.14);
    chassis.add(antSpring);
    lod0Only.push(antSpring);
  }
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.038, 3.05, 6), darkIronMat);
  pole.position.set(-hullW * 0.46, bodyLift + 2.18, 2.14);
  chassis.add(pole);

  const flagGeo = new THREE.PlaneGeometry(1.48, 0.72, 12, 4);
  flagGeo.translate(0.74, 0, 0);
  const flagUniforms = {
    uFlagTime: { value: 0 },
    uFlagWaveSpeed: { value: 8.2 },
    uFlagWaveAmp: { value: 0.058 },
  };
  const flagMat = new THREE.MeshStandardMaterial({
    map: textures.warFlagMap(archetype === 'player' ? '#C75B21' : accentHex),
    alphaTest: 0.4,
    roughness: 0.88,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  flagMat.customProgramCacheKey = () => 'war-car-flag-wave-v1';
  flagMat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlagTime = flagUniforms.uFlagTime;
    shader.uniforms.uFlagWaveSpeed = flagUniforms.uFlagWaveSpeed;
    shader.uniforms.uFlagWaveAmp = flagUniforms.uFlagWaveAmp;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uFlagTime;
uniform float uFlagWaveSpeed;
uniform float uFlagWaveAmp;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float flagDist = transformed.x;
float flagVy = transformed.y;
float flagPrimary = sin(uFlagTime * uFlagWaveSpeed - flagDist * 4.1) * uFlagWaveAmp;
float flagSecondary = sin(uFlagTime * (uFlagWaveSpeed * 2.15) - flagDist * 8.6 + flagVy * 3.4) * uFlagWaveAmp * 0.34;
float flagTipWhip = cos(uFlagTime * (uFlagWaveSpeed * 1.4) + flagVy * 2.2) * 0.022 * flagDist * flagDist;
transformed.z += (flagPrimary + flagSecondary) * flagDist + flagTipWhip;`
      );
  };
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.position.set(-hullW * 0.46, bodyLift + 3.3, 2.14);
  flagMesh.rotation.y = Math.PI / 2;
  chassis.add(flagMesh);

  // ── 12. Crisp Headlight Projector Optics + Dust-Beam Cones + Rear Glowing LED Brake Bar ──
  const bezelGeo = new THREE.TorusGeometry(0.205, 0.036, 7, 14);
  const hlLensGeo = new THREE.CylinderGeometry(0.182, 0.182, 0.085, 14);
  hlLensGeo.rotateX(Math.PI / 2);
  // Dark satin gunmetal headlamp bezel (eliminates bright front-left corner blowout in garage turntable!)
  const hlBezelMat = new THREE.MeshStandardMaterial({
    color: 0x3b3530,
    roughness: 0.54,
    metalness: 0.7,
    envMapIntensity: 0.45,
  });

  for (const side of [-1, 1]) {
    const bezel = new THREE.Mesh(bezelGeo, hlBezelMat);
    bezel.position.set(side * (hullW * 0.34), bodyLift + 0.44, -hullL * 0.5 - 0.03);
    chassis.add(bezel);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.16, 0.18, 12), darkIronMat);
    bowl.rotation.x = Math.PI / 2;
    bowl.position.set(side * (hullW * 0.34), bodyLift + 0.44, -hullL * 0.5 + 0.04);
    chassis.add(bowl);
  }

  const goodHeadlight = new THREE.Mesh(
    hlLensGeo,
    new THREE.MeshBasicMaterial({ color: _cHlGood.clone().multiplyScalar(1.12) })
  );
  goodHeadlight.position.set(-hullW * 0.34, bodyLift + 0.44, -hullL * 0.5 - 0.045);
  chassis.add(goodHeadlight);

  const dimHeadlight = new THREE.Mesh(
    hlLensGeo,
    new THREE.MeshBasicMaterial({ map: getCrackedLensTexture() })
  );
  dimHeadlight.position.set(hullW * 0.34, bodyLift + 0.44, -hullL * 0.5 - 0.05);
  chassis.add(dimHeadlight);

  const coneGeo = new THREE.ConeGeometry(3.85, 24, 16, 1, true);
  coneGeo.rotateX(Math.PI / 2);
  coneGeo.translate(0, 0, -12);
  const createBeamMat = (colorHex: number, opacity: number) =>
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: opacity },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          vNormalV = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewPos))), 1.55);
          float distFade = smoothstep(0.0, 0.2, vUv.y) * smoothstep(1.0, 0.3, vUv.y);
          float dustWave = 0.72 + 0.28 * sin(vUv.y * 18.0 + uTime * 3.8 + sin(vUv.x * 16.0 - uTime * 2.1));
          float a = edge * distFade * dustWave * uOpacity;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

  const goodBeamBaseOpacity = opts.isPlayer ? 0.2 : 0.095;
  const goodBeamMat = createBeamMat(0xffe6a8, goodBeamBaseOpacity);
  const goodCone = new THREE.Mesh(coneGeo, goodBeamMat);
  goodCone.position.set(-hullW * 0.34, bodyLift + 0.54, -hullL * 0.5 - 0.02);
  chassis.add(goodCone);

  const dimBeamMat = createBeamMat(0xc49c56, opts.isPlayer ? 0.105 : 0.055);
  const dimCone = new THREE.Mesh(coneGeo, dimBeamMat);
  dimCone.scale.set(0.66, 0.66, 0.58);
  dimCone.position.set(hullW * 0.34, bodyLift + 0.54, -hullL * 0.5 - 0.02);
  chassis.add(dimCone);

  // Floating sunlit dust motes swirling inside the headlight cones! (skipped on lightweight GPUs)
  let moteMat: THREE.ShaderMaterial | null = null;
  if (!lightweight) {
    const moteCount = opts.isPlayer ? 92 : 18;
    const motePositions = new Float32Array(moteCount * 3);
    const moteSeeds = new Float32Array(moteCount);
    for (let i = 0; i < moteCount; i++) {
      const t = Math.pow(Math.random(), 0.78);
      const zDist = 1.4 + t * 20.5;
      const coneR = 0.28 + t * 3.2;
      const ang = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * coneR;
      const isGood = i % 3 !== 0;
      const baseX = isGood ? -hullW * 0.34 : hullW * 0.34;
      motePositions[i * 3] = baseX + Math.cos(ang) * rr;
      motePositions[i * 3 + 1] = bodyLift + 0.54 + Math.sin(ang) * rr * 0.7;
      motePositions[i * 3 + 2] = -hullL * 0.5 - zDist * (isGood ? 1.0 : 0.58);
      moteSeeds[i] = Math.random() * Math.PI * 2;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeeds, 1));
    moteMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: opts.isPlayer ? 0.72 : 0.25 },
        uSprite: { value: textures.dustSprite },
      },
      vertexShader: `
      attribute float aSeed;
      uniform float uTime;
      varying float vTwinkle;
      varying float vDistFade;
      void main() {
        vec3 p = position;
        p.x += sin(uTime * 1.4 + aSeed * 6.0) * 0.22;
        p.y += cos(uTime * 1.9 + aSeed * 4.5) * 0.16;
        p.z += mod(uTime * 6.5 + aSeed * 12.0, 4.0) - 2.0;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float d = max(1.0, -mv.z);
        vTwinkle = 0.45 + 0.55 * sin(uTime * 5.2 + aSeed * 19.0);
        vDistFade = smoothstep(26.0, 4.0, -p.z);
        gl_PointSize = clamp(${opts.isPlayer ? '115.0' : '78.0'} / d, 2.0, 14.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
      fragmentShader: `
      uniform sampler2D uSprite;
      uniform float uIntensity;
      varying float vTwinkle;
      varying float vDistFade;
      void main() {
        vec4 tex = texture2D(uSprite, gl_PointCoord);
        float a = tex.a * vTwinkle * vDistFade * uIntensity;
        if (a < 0.02) discard;
        gl_FragColor = vec4(vec3(1.0, 0.9, 0.68), a);
      }
    `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coneDustPoints = new THREE.Points(moteGeo, moteMat);
    coneDustPoints.frustumCulled = false;
    chassis.add(coneDustPoints);
    lod0Only.push(coneDustPoints);
  }

  // Crisp continuous recessed rear LED brake bar housing + 4 HDR blazing segments!
  const ledHousing = new THREE.Mesh(new THREE.BoxGeometry(hullW * 0.88, 0.2, 0.06), darkIronMat);
  ledHousing.position.set(0, bodyLift + 0.56, hullL * 0.5 + 0.085);
  chassis.add(ledHousing);
  const blGeo = new THREE.BoxGeometry(0.32, 0.13, 0.055);
  for (const bx of [-hullW * 0.36, -hullW * 0.22, hullW * 0.22, hullW * 0.36]) {
    const bl = new THREE.Mesh(blGeo, new THREE.MeshBasicMaterial({ color: _cBrakeIdle.clone() }));
    bl.position.set(bx, bodyLift + 0.56, hullL * 0.5 + 0.11);
    chassis.add(bl);
    brakeLights.push(bl);
  }

  // Finalize single InstancedMesh draw calls for all body hex rivets/bolt studs (skip tiny rivets on lightweight GPUs)!
  if (!lightweight) {
    const crInst = chromeRivets.build(chassis, rivetChromeMat);
    if (crInst) lod0Only.push(crInst);
    const drInst = darkRivets.build(chassis, rivetDarkMat);
    if (drInst) lod0Only.push(drInst);
  }

  // ── 13. Steerable Front Wheels & Oversized Deep-Tread Rear Wheels + Stationary Calipers! ──
  const frontCaliperGeo = new THREE.BoxGeometry(0.12, 0.19, 0.14);
  quantizeCarGeometry(frontCaliperGeo);
  const rearCaliperGeo = new THREE.BoxGeometry(0.16, 0.28, 0.22);
  quantizeCarGeometry(rearCaliperGeo);

  const frontWheels: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * frontTrack, frontRadius, frontAxleZ);
    const wheel = createHeroWheel(frontRadius, 0.38, false, wheelMats, lod0Only, lightweight);
    wheel.name = 'spinMesh';
    pivot.add(wheel);
    // Stationary brake caliper straddling the glowing rotor inside rim
    const caliper = new THREE.Mesh(frontCaliperGeo, caliperMat);
    caliper.position.set(side * 0.04, 0.09, 0.15);
    pivot.add(caliper);
    lod1AndUp.push(caliper);
    root.add(pivot);
    frontWheels.push(pivot);
  }

  const rearWheels: THREE.Group[] = [];
  const rearZPositions = archetype === 'blocker' ? [0.98, 2.52] : [rearAxleZ];
  for (const rz of rearZPositions) {
    for (const side of [-1, 1]) {
      const rGroup = createHeroWheel(rearRadius, 0.84, true, wheelMats, lod0Only, lightweight);
      rGroup.position.set(side * rearTrack, rearRadius, rz);
      root.add(rGroup);
      rearWheels.push(rGroup);
      // Stationary rear caliper attached to root/axle framing the glowing rotor behind spokes
      const rCaliper = new THREE.Mesh(rearCaliperGeo, caliperMat);
      rCaliper.position.set(side * (rearTrack + 0.09), rearRadius + 0.14, rz - 0.25);
      root.add(rCaliper);
      lod1AndUp.push(rCaliper);
    }
  }

  // Register close-up blower/pulley/flap micro-detail for LOD 2 hiding (>105m)
  for (let i = 0; i < scoopFlaps.length; i++) lod1AndUp.push(scoopFlaps[i]);
  for (let i = 0; i < pulleys.length; i++) lod1AndUp.push(pulleys[i]);

  // Safe recursive static mesh batcher: merges ALL static opaque meshes inside chassis & nested sub-groups.
  // On lightweight GPUs, also merges static lod0Only/lod1AndUp bars/tubes/seats (leaving only animated parts!)
  const dynamicOrLodMeshes = new Set<THREE.Object3D>([
    flagMesh,
    goodHeadlight,
    goodCone,
    dimCone,
    ...scoopFlaps,
    ...pulleys,
    ...exhaustFlames,
    ...thrusterFlames,
    ...brakeLights,
    ...looseArmor,
    ...coilSprings,
  ]);
  if (!lightweight) {
    for (let i = 0; i < lod0Only.length; i++) dynamicOrLodMeshes.add(lod0Only[i]);
    for (let i = 0; i < lod1AndUp.length; i++) dynamicOrLodMeshes.add(lod1AndUp[i]);
  }
  for (let i = 0; i < engineGroups.length; i++) dynamicOrLodMeshes.add(engineGroups[i].group);
  for (let i = 0; i < artArms.length; i++) dynamicOrLodMeshes.add(artArms[i].pivot);
  if (hoodArmorPanel) dynamicOrLodMeshes.add(hoodArmorPanel);

  // Batch static sub-parts inside each vibrating engine blower group & articulated A-arm
  const engineExclude = lightweight
    ? new Set<THREE.Object3D>([...scoopFlaps, ...pulleys])
    : new Set<THREE.Object3D>([...scoopFlaps, ...pulleys, ...lod0Only, ...lod1AndUp]);
  for (let i = 0; i < engineGroups.length; i++) {
    mergeStaticSubtreeByMaterial(engineGroups[i].group, engineExclude);
  }
  for (let i = 0; i < artArms.length; i++) {
    mergeStaticSubtreeByMaterial(artArms[i].pivot);
  }
  mergeStaticSubtreeByMaterial(chassis, dynamicOrLodMeshes);
  if (lightweight) {
    // Clear already-merged static refs so applyLod won't hide the merged chassis batch!
    const keptLod0 = lod0Only.filter((o) => o.parent !== null);
    const keptLod1 = lod1AndUp.filter((o) => o.parent !== null);
    lod0Only.length = 0;
    lod1AndUp.length = 0;
    lod0Only.push(...keptLod0);
    lod1AndUp.push(...keptLod1);
  }

  const VISUAL_SCALE = 1.25;
  root.scale.setScalar(VISUAL_SCALE);

  // ── 14. Zero-GC Stateful Animation Closure ──
  let rattlePhase = 0;
  let dynamicPitch = -0.025;
  let brakeHeat = 0;
  let exhaustHeat = 0;
  let boostPower = 0;
  let lastLodTier = -1;
  const frontSpinMeshes = frontWheels.map((fw) => fw.getObjectByName('spinMesh'));

  return {
    root,
    chassis,
    frontWheels,
    rearWheels,
    scoopFlaps,
    pulleys,
    exhaustFlames,
    thrusterFlames,
    flagMesh,
    goodHeadlight,
    goodCone,
    dimCone,
    brakeLights,
    looseArmor,
    contactShadow,
    boostLight,
    dispose() {
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh || (obj as THREE.Points).isPoints || (obj as THREE.LineSegments).isLineSegments) {
          const geo = mesh.geometry;
          if (geo && !disposedGeos.has(geo) && !isSharedCarGeometry(geo)) {
            disposedGeos.add(geo);
            geo.dispose();
          }
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (m && !disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        }
      });
      boostLight?.dispose();
    },
    applyLod(distToCamera: number) {
      // Zero-GC 3-tier distance LOD: <48m hero, 48-105m strip micro rivets/springs/chains/motes, >105m silhouette
      const tier = distToCamera < 48 ? 0 : distToCamera < 105 ? 1 : 2;
      if (tier === lastLodTier) return;
      lastLodTier = tier;
      const showLod0 = tier === 0;
      const showLod1 = tier <= 1;
      for (let i = 0; i < lod0Only.length; i++) lod0Only[i].visible = showLod0;
      for (let i = 0; i < lod1AndUp.length; i++) lod1AndUp[i].visible = showLod1;
    },
    applyVisualState({
      dt,
      time,
      speedMs,
      throttle,
      braking,
      steerAngle,
      wheelSpin,
      boosting,
      airborne,
      damageStage,
      suspensionCompression,
      groundYOffset,
      dustIntensity = 0.5,
      wheelOffsets,
    }) {
      // Smooth exponential thermal envelopes for glowing brake rotors, exhaust headers & plasma plumes
      const safeDt = Math.min(0.08, Math.max(0, dt));
      const brakeTarget = braking && speedMs > 3 ? Math.min(1, 0.55 + speedMs / 50) : 0;
      brakeHeat += (brakeTarget - brakeHeat) * (1 - Math.exp(-(braking ? 6.2 : 1.7) * safeDt));

      const exhTarget = boosting ? 1.0 : Math.max(0, (throttle - 0.45) * 0.92 + Math.min(0.32, speedMs / 150));
      exhaustHeat += (exhTarget - exhaustHeat) * (1 - Math.exp(-(exhTarget > exhaustHeat ? 2.4 : 0.85) * safeDt));

      const targetBoostPwr = boosting ? 1.0 : opts.isPlayer && speedMs > 38 ? 0.52 : 0.0;
      boostPower += (targetBoostPwr - boostPower) * (1 - Math.exp(-10.5 * safeDt));

      // Chassis suspension rattle + clamped travel so bumpers/skid plate never clip into ground!
      rattlePhase += safeDt * (24 + speedMs * 1.15 + throttle * 20 + (boosting ? 14 : 0));
      const dmgShake = damageStage >= 2 ? 0.016 * (damageStage - 1) : 0;
      const rattleAmp = (airborne ? 0.002 : 0.011 + throttle * 0.012 + Math.min(1, speedMs / 48) * 0.014) + dmgShake * 0.45;
      const clampedComp = Math.max(-0.22, Math.min(0.45, suspensionCompression));
      chassis.position.y = Math.sin(rattlePhase) * rattleAmp - clampedComp * 0.22;

      // Richer lopey blown-V8 idle engine vibration + throttle torque lean
      const idleFactor = Math.max(0.28, 1.0 - Math.min(0.72, speedMs / 28));
      const phaseSeed = opts.isPlayer ? 0 : 1.7;
      const lopeA = Math.sin(time * (23 + throttle * 26) + phaseSeed);
      const lopeB = Math.sin(time * (39 + throttle * 32) + phaseSeed * 0.6);
      const lopeC = Math.sin(time * (57 + throttle * 18));
      const torqueLean = -(throttle * 0.05 + (boosting ? 0.044 : 0));
      const engineShakeRoll = (lopeA * 0.028 + lopeB * 0.016 + lopeC * 0.006) * idleFactor + torqueLean;
      const engineShakeY = (lopeA * 0.015 + lopeB * 0.008) * idleFactor;
      for (let i = 0; i < engineGroups.length; i++) {
        const e = engineGroups[i];
        e.group.rotation.z = engineShakeRoll;
        e.group.position.y = e.baseY + engineShakeY;
      }

      // Dynamic pitch squat / brake nose dive (bounded so front bumper stays clear of terrain!)
      const targetPitch = -0.015 + (braking ? -0.044 : throttle * (boosting ? 0.056 : 0.028));
      dynamicPitch += (targetPitch - dynamicPitch) * (1 - Math.exp(-8.5 * safeDt));
      const dmgPitchShake =
        damageStage >= 2 ? Math.sin(time * (28 + speedMs * 0.55) + phaseSeed) * 0.014 * (damageStage - 1) : 0;
      chassis.rotation.x += dynamicPitch + dmgPitchShake;

      // Ground contact shadow & cobalt plasma ground glow flush on sand/road surface
      const localGroundOffset = groundYOffset / VISUAL_SCALE;
      contactShadow.position.y = Math.max(-14 / VISUAL_SCALE, localGroundOffset + 0.075);
      const shadowScale = 1 + Math.min(1.6, Math.abs(groundYOffset) * 0.08);
      contactShadow.scale.setScalar(shadowScale);
      (contactShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.14, 0.92 - Math.abs(groundYOffset) * 0.06);

      boostGroundGlow.position.y = Math.max(-14 / VISUAL_SCALE, localGroundOffset + 0.13);
      const bGlowMat = boostGroundGlow.material as THREE.MeshBasicMaterial;
      bGlowMat.opacity = boostPower > 0.04 ? (0.36 + Math.sin(time * 48) * 0.08) * boostPower : 0.0;
      boostGroundGlow.visible = bGlowMat.opacity > 0.01;

      // Wheel steer, spin, raycast-driven per-wheel vertical travel, droop & camber
      const wheelDroop = airborne ? -0.15 : Math.min(0.05, Math.max(-0.045, -clampedComp * 0.07));
      const camber = Math.max(0, clampedComp) * 0.052;
      const wheelLerp = 1 - Math.exp(-16 * safeDt);
      for (let i = 0; i < frontWheels.length; i++) {
        const fw = frontWheels[i];
        const sideSign = i === 0 ? -1 : 1;
        const wOff =
          !airborne && wheelOffsets
            ? Math.max(-0.14, Math.min(0.2, wheelOffsets[i]))
            : wheelDroop;
        fw.rotation.y = steerAngle * 1.18;
        fw.rotation.z = sideSign * camber;
        fw.position.y += (frontRadius + wOff - fw.position.y) * wheelLerp;
        const spinChild = frontSpinMeshes[i];
        if (spinChild) spinChild.rotation.x = -wheelSpin;
      }
      for (let i = 0; i < rearWheels.length; i++) {
        const rw = rearWheels[i];
        const rearIdx = i % 2 === 0 ? 2 : 3;
        const wOff =
          !airborne && wheelOffsets
            ? Math.max(-0.14, Math.min(0.2, wheelOffsets[rearIdx]))
            : wheelDroop;
        rw.rotation.x = -wheelSpin;
        rw.position.y += (rearRadius + wOff - rw.position.y) * wheelLerp;
      }

      // Visually articulate A-arm wishbones & compress/extend helical coilover springs!
      const springScaleY = Math.max(0.68, Math.min(1.32, 1.0 - clampedComp * 0.42 + (airborne ? 0.22 : 0)));
      for (let i = 0; i < coilSprings.length; i++) {
        coilSprings[i].scale.y = springScaleY;
      }
      for (let i = 0; i < artArms.length; i++) {
        const arm = artArms[i];
        // artArms push order is [FL, RL, FR, RR] -> map to wheelOffsets [FL, FR, RL, RR]
        const wIdx = (i & 1) * 2 + (i >> 1);
        const armOff =
          !airborne && wheelOffsets
            ? Math.max(-0.14, Math.min(0.2, wheelOffsets[wIdx]))
            : wheelDroop;
        const wheelY = arm.restWheelY + armOff + clampedComp * 0.2;
        arm.pivot.rotation.z = arm.side * Math.atan2(wheelY - arm.innerY, arm.len);
      }

      // Incandescent glowing brake rotors inside deep-dish rims (calibrated for crisp bloom separation!)
      brakeRotorMat.emissive.lerpColors(_cRotorCool, _cRotorHot, brakeHeat);
      brakeRotorMat.emissiveIntensity = brakeHeat > 0.05 ? brakeHeat * 2.15 : 0;

      // Exhaust manifold & zoomie-pipe heat glow: dull steel -> dark cherry -> molten orange!
      if (exhaustHeat < 0.48) {
        _cTmp.lerpColors(_cExhCool, _cExhCherry, exhaustHeat / 0.48);
      } else {
        _cTmp.lerpColors(_cExhCherry, _cExhMolten, (exhaustHeat - 0.48) / 0.52);
      }
      exhaustHeatMat.emissive.copy(_cTmp);
      exhaustHeatMat.emissiveIntensity = exhaustHeat > 0.08 ? Math.pow(exhaustHeat, 1.25) * 1.65 : 0;

      // Carbon soot exhaust rim rings glow faint dark-cherry ember when running hot
      const sootGlow = Math.max(0, (exhaustHeat - 0.3) / 0.7);
      sootRingMat.emissive.copy(_cExhCherry);
      sootRingMat.emissiveIntensity = sootGlow * 1.05;

      // Spinning supercharger belt pulleys & throttle-linked butterfly scoops
      const pulleyAngle = time * (9.5 + throttle * 26 + (boosting ? 22 : 0));
      for (let i = 0; i < pulleys.length; i++) pulleys[i].rotation.y = pulleyAngle;
      const flapOpen = 0.08 + throttle * 0.85 + (boosting ? 0.58 : 0);
      for (let i = 0; i < scoopFlaps.length; i++) scoopFlaps[i].rotation.x = flapOpen;

      // Side zoomie orange flames (custom GLSL animated cones)
      const showSide = boosting || (throttle > 0.78 && Math.sin(time * 38 + phaseSeed) > 0.62);
      for (let i = 0; i < exhaustFlames.length; i++) {
        const fl = exhaustFlames[i];
        fl.visible = showSide;
        if (showSide) {
          const pulse = boosting
            ? 1.05 + Math.sin(time * 58 + i * 2.1) * 0.36
            : 0.46 + Math.abs(Math.sin(time * 47 + i * 3.3)) * 0.32;
          fl.scale.set(boosting ? 1.15 : 0.72, boosting ? 1.15 : 0.72, pulse);
        }
      }
      for (let i = 0; i < zoomieFlameMats.length; i++) {
        zoomieFlameMats[i].uniforms.uTime.value = time;
        zoomieFlameMats[i].uniforms.uPower.value = boosting ? 1.0 : 0.45;
      }

      // Rear twin custom GLSL plasma afterburners + Mach shock diamonds!
      const showThruster =
        boostPower > 0.05 ||
        boosting ||
        (throttle > 0.88 && !airborne && Math.sin(time * 16 + phaseSeed) > 0.62);
      const effPower = showThruster ? Math.max(0.28, boostPower) : 0;
      for (let i = 0; i < thrusterFlames.length; i++) {
        const tf = thrusterFlames[i];
        tf.visible = showThruster;
        if (showThruster) {
          const isThroat = i % 3 === 2;
          const flick = 0.94 + Math.sin(time * 66 + i * 1.9) * 0.14;
          if (isThroat) {
            tf.scale.setScalar((0.7 + 0.45 * effPower) * flick);
          } else {
            const lenScale = (0.46 + 0.72 * effPower) * flick;
            const radScale = 0.74 + 0.34 * effPower;
            tf.scale.set(radScale, lenScale, radScale);
          }
        }
      }
      for (let i = 0; i < plasmaMats.length; i++) {
        plasmaMats[i].uniforms.uTime.value = time;
        plasmaMats[i].uniforms.uPower.value = effPower;
      }

      if (boostLight) {
        boostLight.intensity = boostPower > 0.02 ? (18 + Math.sin(time * 48) * 5) * boostPower : 0;
      }

      // Upgraded tattered battle-flag wave animated 100% on GPU (zero CPU vertex uploads!)
      if (lastLodTier <= 0) {
        flagUniforms.uFlagTime.value = time;
        flagUniforms.uFlagWaveSpeed.value = 8.2 + speedMs * 0.48 + (airborne ? 6.0 : 0);
        flagUniforms.uFlagWaveAmp.value = 0.058 + Math.min(0.19, speedMs * 0.0046);
      }

      // Crisp rear HDR LED brake bar pop (calibrated to avoid tail-panel washout!)
      for (let i = 0; i < brakeLights.length; i++) {
        const blMat = brakeLights[i].material as THREE.MeshBasicMaterial;
        if (braking) {
          blMat.color.copy(_cBrakeHot).multiplyScalar(2.15);
        } else {
          blMat.color.copy(_cBrakeIdle);
        }
      }

      // Pulsing amber roof hazard strobe (frantic warning strobe when heavily damaged!)
      if (strobeMat) {
        const freq = damageStage >= 2 ? 15.0 : archetype === 'blocker' || archetype === 'wildcard' ? 7.5 : 4.2;
        const pulse = Math.pow(Math.max(0, Math.sin(time * freq + phaseSeed)), 3.0);
        strobeMat.color.lerpColors(_cAmberOff, _cAmberOn, pulse).multiplyScalar(0.95 + pulse * 0.9);
      }

      // Escalating damage-stage visual storytelling: rattling loose armor + crooked hood & headlight!
      const rattleBase = damageStage >= 1 ? 0.015 + Math.min(0.06, speedMs * 0.0014) : 0;
      for (let i = 0; i < looseArmor.length; i++) {
        const obj = looseArmor[i];
        const sign = i % 2 === 0 ? 1 : -1;
        const isHood = obj === hoodArmorPanel;
        const stageScale =
          damageStage === 0 ? 0 : damageStage === 1 ? 0.11 : damageStage === 2 ? 0.22 : 0.36;
        const flap =
          damageStage >= 1
            ? Math.sin(time * (13 + speedMs * 0.45 + i * 2.1)) * rattleBase * (damageStage + 0.5)
            : 0;
        if (isHood) {
          obj.rotation.x = 0.035 + (damageStage >= 2 ? 0.14 * (damageStage - 1) : 0) + Math.abs(flap) * 1.4;
          obj.rotation.z = damageStage >= 1 ? sign * stageScale * 0.4 + flap : 0;
        } else {
          obj.rotation.z = sign * stageScale + flap;
          obj.rotation.x =
            damageStage >= 2
              ? sign * (damageStage === 3 ? 0.14 : 0.07) + Math.cos(time * 16 + i) * rattleBase
              : 0;
        }
      }

      // Crooked flickering good headlight at damageStage >= 2; calm in idle/garage, bright at race speed!
      const raceLightScale = Math.min(1, Math.max(0, (speedMs - 2.0) / 14.0));
      const flickerOn =
        damageStage < 2 ||
        (damageStage === 2 && Math.sin(time * 31 + phaseSeed) > -0.52);
      const goodAlive = damageStage < 3 && flickerOn;
      goodCone.visible = goodAlive;
      goodHeadlight.rotation.z = damageStage >= 2 ? 0.22 + Math.sin(time * 22) * 0.04 : 0;
      goodCone.rotation.z = damageStage >= 2 ? -0.14 : 0;
      const ghlMat = goodHeadlight.material as THREE.MeshBasicMaterial;
      if (damageStage >= 3) {
        ghlMat.color.copy(_cHlDead);
      } else if (goodAlive) {
        const hlGain = boosting ? 2.05 : 1.08 + raceLightScale * 0.78;
        ghlMat.color.copy(_cHlGood).multiplyScalar(hlGain);
      } else {
        ghlMat.color.copy(_cHlDim);
      }

      // Roof floodlight stutter on heavy damage (gentle idle intensity, crisp racing HDR)
      const floodGain = 1.24 + raceLightScale * 0.46;
      for (let i = 0; i < floodLensMats.length; i++) {
        const isAmber = archetype === 'wildcard' && i === 0;
        const alive =
          damageStage < 2 ||
          Math.sin(time * (19 + i * 7.3) + phaseSeed) > (damageStage === 3 ? 0.45 : -0.35);
        floodLensMats[i].color
          .copy(alive ? (isAmber ? _cAmberOn : _cFloodGood) : _cFloodDim)
          .multiplyScalar(alive ? floodGain : 0.5);
      }

      // Volumetric headlight beams, floating dust motes, heat-haze sheaths & shimmer
      goodBeamMat.uniforms.uTime.value = time;
      goodBeamMat.uniforms.uOpacity.value = goodBeamBaseOpacity * (0.44 + raceLightScale * 0.56);
      dimBeamMat.uniforms.uTime.value = time;
      if (moteMat) {
        moteMat.uniforms.uTime.value = time;
        const moteBoost = goodAlive ? 0.48 + raceLightScale * 0.35 + dustIntensity * 0.42 + (boosting ? 0.25 : 0) : 0.14;
        moteMat.uniforms.uIntensity.value = (opts.isPlayer ? 0.84 : 0.26) * moteBoost;
      }

      const hazePower = Math.min(1.0, throttle * 0.38 + boostPower * 0.92 + exhaustHeat * 0.3);
      for (let i = 0; i < heatHazeMats.length; i++) {
        heatHazeMats[i].uniforms.uTime.value = time;
        heatHazeMats[i].uniforms.uPower.value = hazePower;
      }

      const shimPower = 0.22 + throttle * 0.42 + boostPower * 0.9;
      for (let i = 0; i < heatShimmerMats.length; i++) {
        heatShimmerMats[i].uniforms.uTime.value = time;
        heatShimmerMats[i].uniforms.uIntensity.value = shimPower;
      }
    },
  };
}
