import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CraterCircuit } from '../track/circuit';
import {
  createRoadRibbonGroundQuery,
  createWorldGroundSampler,
} from '../track/meshRaycaster';
import { createMdxTextures } from './mdxTextures';
import type { ProceduralTexturePack } from './textures';
import { getWorldSssProfile, SSS_GLSL_HELPERS } from './subsurfaceScattering';
import { buildSectorLandmarks } from './sectorLandmarks';
import type { BoostZone, BuildWorldOptions, SolidCollisionResult, WorldCollider, WorldHandles, WorldLandmarkPin } from './worldBuilder';

const mdxGlbCache = new Map<string, Promise<THREE.Group>>();
const mdxGltfLoader = new GLTFLoader();

function loadMdxGlbCached(url: string): Promise<THREE.Group> {
  let promise = mdxGlbCache.get(url);
  if (!promise) {
    promise = new Promise<THREE.Group>((resolve, reject) => {
      mdxGltfLoader.load(url, (gltf) => resolve(gltf.scene), undefined, reject);
    });
    mdxGlbCache.set(url, promise);
  }
  return promise.then((proto) => proto.clone(true));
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

function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sz;
}

function fbm2(x: number, z: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += (noise2(x * freq, z * freq) - 0.5) * 2 * amp;
    freq *= 2.04;
    amp *= 0.49;
  }
  return v;
}

function ridged2(x: number, z: number): number {
  let v = 0;
  let amp = 0.55;
  let freq = 1;
  for (let i = 0; i < 3; i++) {
    const n = 1 - Math.abs(noise2(x * freq, z * freq) * 2 - 1);
    v += n * n * amp;
    freq *= 2.1;
    amp *= 0.46;
  }
  return v;
}

// Zero-loop dual-wave analytical water caustics (no pow(), crisp intersecting light webs on iGPU!)
const MDX_CAUSTICS_GLSL = `
  float mdxCaustics(vec2 xz) {
    vec2 p1 = xz * 0.72 + vec2(uTime * 0.54, -uTime * 0.38);
    vec2 p2 = xz * 1.08 + vec2(-uTime * 0.44, uTime * 0.62) + vec2(1.7, 2.3);
    float w1 = sin(p1.x + sin(p1.y * 0.95) * 1.18) * cos(p1.y + cos(p1.x * 0.88) * 1.08);
    float w2 = sin(p2.x - cos(p2.y * 1.12) * 1.08) * cos(p2.y + sin(p2.x * 0.92) * 1.18);
    float r1 = max(0.0, 1.0 - abs(w1));
    float r2 = max(0.0, 1.0 - abs(w2));
    float r1s = r1 * r1;
    float r2s = r2 * r2;
    return clamp(r1s * r1s * 0.88 + r2s * r2s * 0.76 + r1s * r2s * 0.35, 0.0, 1.65);
  }
`;

// Shared analytical desert GI bounce, warm Fresnel rim, zero-RT wet SSR sheen, and valley height fog
const MDX_WORLD_LIGHT_GLSL = `
  vec3 mdxCanyonGI(vec3 N, vec3 albedo) {
    float skyHem = N.y * 0.5 + 0.5;
    vec3 coolSky = vec3(0.14, 0.25, 0.42);
    vec3 warmSand = vec3(0.35, 0.145, 0.052);
    return albedo * mix(warmSand, coolSky, skyHem) * 0.42;
  }
  vec3 mdxFresnelRim(vec3 N, vec3 V, vec3 L, float strength) {
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float inv = 1.0 - ndotv;
    float fres = inv * inv * inv;
    float sunWrap = 0.26 + 0.74 * clamp(dot(-V, L) * 0.55 + 0.45, 0.0, 1.0);
    return vec3(1.08, 0.56, 0.22) * (fres * sunWrap * strength);
  }
  vec3 mdxWetSsr(vec3 N, vec3 V, vec3 L, float wet) {
    if (wet <= 0.01) return vec3(0.0);
    vec3 R = reflect(-V, N);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float inv = 1.0 - ndotv;
    float fres = (0.14 + 0.86 * inv * inv * inv) * wet;
    vec3 skyTint = mix(vec3(0.72, 0.34, 0.14), vec3(0.18, 0.38, 0.54), smoothstep(0.02, 0.48, max(0.0, R.y)));
    float sunGlow = max(0.0, dot(R, L));
    float s2 = sunGlow * sunGlow;
    skyTint += vec3(0.95, 0.55, 0.24) * (s2 * s2 * 0.48);
    return skyTint * (fres * 0.46);
  }
  float mdxHeightFogFactor(vec3 wp, vec3 camPos, float waterY) {
    float dist = length(wp - camPos);
    float hLow = exp(-max(0.0, (wp.y - waterY) * 0.032));
    float hCam = exp(-max(0.0, (camPos.y - waterY) * 0.024));
    float density = 0.0020 * (0.5 * (hLow + hCam));
    return clamp(1.0 - exp(-dist * density), 0.0, 0.46);
  }
  ${SSS_GLSL_HELPERS}
`;

// Generates a tiny 64x64 soft radial contact-shadow sprite texture (zero external deps, 1-draw-call grounding!)
function makeContactShadowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(26, 12, 5, 0.62)');
  grad.addColorStop(0.45, 'rgba(32, 15, 7, 0.36)');
  grad.addColorStop(0.78, 'rgba(40, 19, 9, 0.12)');
  grad.addColorStop(1.0, 'rgba(40, 19, 9, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// Generates crisp white/charcoal Horizon Festival sponsor barrier canvas texture
function makeSponsorBarrierTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ece9e2';
  ctx.fillRect(0, 0, 1024, 256);
  ctx.fillStyle = '#182026';
  ctx.fillRect(0, 0, 1024, 34);
  ctx.fillRect(0, 222, 1024, 34);
  ctx.fillStyle = '#17b2c4';
  ctx.fillRect(0, 34, 1024, 14);
  ctx.fillStyle = '#182026';
  ctx.fillRect(42, 76, 104, 104);
  ctx.fillStyle = '#ece9e2';
  ctx.font = '900 72px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('H', 94, 132);
  ctx.fillStyle = '#1a2026';
  ctx.font = '900 74px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('HORIZON FESTIVAL', 176, 132);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// Step 01 Geometry: craggy sheared stratified sandstone rock slab (replaces cylindrical pillars!)
function buildCliffButtressGeometry(seed: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const g = new THREE.BoxGeometry(11.5, 29, 10.5, 6, 12, 5);
  g.translate(0, 14.5, 0);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const hFrac = y / 29;
    // Broad base tapering into stepped sandstone benches + vertical fracture fissures
    const taper = 1.18 - hFrac * 0.42;
    const ledge = Math.floor(hFrac * 7.0) * 0.045;
    const nSlab = noise2(x * 0.26 + seed * 0.13, hFrac * 5.2);
    const nCrack = noise2(z * 0.34 - seed * 0.07, hFrac * 3.8);
    const shelf = 1.0 - ledge + Math.sin(hFrac * 24.0 + nSlab * 2.1) * 0.085;
    x = x * taper * shelf * (0.84 + nCrack * 0.34) + (rng() - 0.5) * 0.35;
    z = z * taper * shelf * (0.82 + nSlab * 0.36) + (rng() - 0.5) * 0.35;
    pos.setX(i, x);
    pos.setZ(i, z);
  }
  g.computeVertexNormals();
  return g;
}

// Generates weathered checkered Start/Finish strip painted flush onto the dirt road
function makeCheckeredLineTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const cols = 16;
  const rows = 4;
  const cw = c.width / cols;
  const ch = c.height / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? 'rgba(240,234,220,0.88)' : 'rgba(30,28,26,0.78)';
      ctx.fillRect(col * cw, r * ch, cw, ch);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// Generates black-and-yellow corner chevron warning board texture
function makeChevronTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#181a1d';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#f2c200';
  ctx.beginPath();
  ctx.moveTo(40, 18);
  ctx.lineTo(132, 18);
  ctx.lineTo(222, 128);
  ctx.lineTo(132, 238);
  ctx.lineTo(40, 238);
  ctx.lineTo(130, 128);
  ctx.closePath();
  ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// Generates giant trackside Jumbotron live screen canvas
function makeJumbotronTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#5a94c8');
  grad.addColorStop(0.55, '#d6b48c');
  grad.addColorStop(1, '#7c4424');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = '#141b22';
  ctx.fillRect(0, 0, 512, 42);
  ctx.fillStyle = '#17b2c4';
  ctx.fillRect(0, 38, 512, 6);
  ctx.fillStyle = '#e84a2a';
  ctx.beginPath();
  ctx.arc(28, 20, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f4f8fa';
  ctx.font = '800 20px sans-serif';
  ctx.fillText('LIVE · CANYON APEX CIRCUIT', 46, 27);
  ctx.fillStyle = 'rgba(20,27,34,0.82)';
  ctx.fillRect(0, 204, 512, 52);
  ctx.fillStyle = '#f2c200';
  ctx.font = '900 28px sans-serif';
  ctx.fillText('HORIZON DIRT SERIES · 3 LAPS', 24, 239);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// Builds LED race timing board texture hung beneath the APEX gantry bridge
function makeLedBoardTex(label: string, value: string, accent: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0e1318';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#2e3842';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 504, 120);
  ctx.fillStyle = accent;
  ctx.font = '700 28px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(label, 256, 38);
  ctx.fillStyle = '#fff5dc';
  ctx.font = '900 58px monospace';
  ctx.fillText(value, 256, 98);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// Builds a spiky desert agave rosette geometry (1-draw-call InstancedMesh trackside accent)
function buildAgaveGeometry(): THREE.BufferGeometry {
  const leafCount = 11;
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < leafCount; i++) {
    const ring = i < 6 ? 0 : 1;
    const ang = (i / (ring === 0 ? 6 : 5)) * Math.PI * 2 + ring * 0.62;
    const tilt = ring === 0 ? 0.92 : 0.48;
    const len = ring === 0 ? 1.38 : 1.08;
    const w = ring === 0 ? 0.24 : 0.19;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const tx = -sa;
    const tz = ca;
    const b = pos.length / 3;
    const dx = ca * Math.sin(tilt);
    const dz = sa * Math.sin(tilt);
    const dy = Math.cos(tilt);
    pos.push(
      tx * w, 0.02, tz * w,
      -tx * w, 0.02, -tz * w,
      dx * len * 0.55 + tx * w * 0.62, dy * len * 0.55 + 0.06, dz * len * 0.55 + tz * w * 0.62,
      dx * len * 0.55 - tx * w * 0.62, dy * len * 0.55 + 0.06, dz * len * 0.55 - tz * w * 0.62,
      dx * len, dy * len - 0.08, dz * len
    );
    const nx = ca * 0.35;
    const ny = 0.88;
    const nz = sa * 0.35;
    for (let k = 0; k < 5; k++) norm.push(nx, ny, nz);
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Generates colorful Horizon Festival hot-air balloon striped gore texture
function makeBalloonTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const stripes = ['#e65322', '#f4f0e6', '#169cb0', '#f2b824', '#222831', '#f4f0e6', '#c8352a', '#169cb0'];
  const sw = c.width / stripes.length;
  for (let i = 0; i < stripes.length; i++) {
    ctx.fillStyle = stripes[i];
    ctx.fillRect(i * sw, 0, sw + 1, c.height);
  }
  // Crisp white/dark equatorial festival band
  ctx.fillStyle = '#181e24';
  ctx.fillRect(0, 108, 256, 36);
  ctx.fillStyle = '#1bc6da';
  ctx.fillRect(0, 114, 256, 6);
  ctx.fillRect(0, 132, 256, 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

// Builds a single 3-blade curved desert scrub/grass tuft for 1-draw-call GPU wind shader (0 colliders!)
function buildDesertScrubGeometry(): THREE.BufferGeometry {
  const bladeCount = 5;
  const segsY = 3;
  const verts: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vBase = 0;

  for (let b = 0; b < bladeCount; b++) {
    const ang = (b / bladeCount) * Math.PI * 2 + (b % 2) * 0.25;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const lean = 0.28 + (b % 3) * 0.14;
    const h = 0.58 + (b % 3) * 0.22;
    const w0 = 0.075 + (b % 2) * 0.025;

    for (let s = 0; s <= segsY; s++) {
      const t = s / segsY;
      const w = w0 * (1.0 - t * 0.88);
      const out = lean * t * t;
      const y = h * t;
      const px = ca * out;
      const pz = sa * out;
      const tx = -sa * w;
      const tz = ca * w;
      verts.push(px - tx, y, pz - tz);
      uvs.push(0, t);
      verts.push(px + tx, y, pz + tz);
      uvs.push(1, t);
    }
    for (let s = 0; s < segsY; s++) {
      const i0 = vBase + s * 2;
      indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
    }
    vBase += (segsY + 1) * 2;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Builds a heavily cracked, chipped, angular sandstone boulder with baked cavity AO attribute!
function buildCrackedBoulderGeometry(seed: number, detail: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const ao = new Float32Array(pos.count);

  // Random planar cleavage cuts create sharp fractured rock faces instead of blobby spheres!
  const planes: Array<{ nx: number; ny: number; nz: number; d: number; cut: number }> = [];
  const planeCount = 7 + Math.floor(rng() * 4);
  for (let i = 0; i < planeCount; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    planes.push({
      nx: Math.sin(phi) * Math.cos(theta),
      ny: Math.cos(phi) * 0.85,
      nz: Math.sin(phi) * Math.sin(theta),
      d: 0.56 + rng() * 0.30,
      cut: 0.32 + rng() * 0.35,
    });
  }

  // Sharp crack fissure planes for deep angular grooves
  const cracks: Array<{ nx: number; ny: number; nz: number; off: number; w: number }> = [];
  for (let i = 0; i < 4; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    cracks.push({
      nx: Math.sin(phi) * Math.cos(theta),
      ny: Math.cos(phi),
      nz: Math.sin(phi) * Math.sin(theta),
      off: (rng() - 0.5) * 0.65,
      w: 0.055 + rng() * 0.055,
    });
  }

  const sx = 0.88 + rng() * 0.42;
  const sy = 0.64 + rng() * 0.42;
  const sz = 0.88 + rng() * 0.40;
  const offX = rng() * 20;
  const offZ = rng() * 20;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    let r = 1.0;
    let crevice = 0.0;

    // Planar rock fracture cleavage
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = x * pl.nx + y * pl.ny + z * pl.nz;
      if (dot > pl.d) {
        const excess = dot - pl.d;
        r -= excess * pl.cut;
      }
    }

    // Horizontal sedimentary stepping subtle notch
    const strataStep = Math.sin(y * 10.5 + noise2(x * 3.1 + offX, z * 3.1 + offZ) * 2.2) * 0.042;
    r += strataStep;

    // Rock pits & weathered fBM
    const nVal = fbm2(x * 2.8 + offX, z * 2.8 + y * 2.1 + offZ);
    const pit = Math.max(0, -nVal - 0.16) * 0.24;
    r += nVal * 0.12 - pit;
    crevice += pit * 2.6;

    // Sharp angular crack grooves carved directly into geometry
    for (let c = 0; c < cracks.length; c++) {
      const cr = cracks[c];
      const dist = Math.abs(x * cr.nx + y * cr.ny + z * cr.nz - cr.off);
      if (dist < cr.w) {
        const g = 1 - dist / cr.w;
        const gSq = g * g;
        r -= gSq * 0.11;
        crevice += gSq * 0.85;
      }
    }

    // Slight flat bottom seating
    const ny = y * r * sy;
    pos.setXYZ(i, x * r * sx, ny < -0.52 * sy ? -0.52 * sy : ny, z * r * sz);

    // Baked vertex cavity AO: darker in cracks, pits, and underneath
    const bottomDark = Math.max(0, Math.min(1, (-y - 0.15) * 1.15));
    ao[i] = Math.max(0.28, Math.min(1.0, 1.0 - crevice * 0.55 - bottomDark * 0.42));
  }

  geo.setAttribute('aCavityAo', new THREE.BufferAttribute(ao, 1));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the dedicated MDX sun-scorched desert canyon world:
 * - Pale blue-to-dusty-orange golden hour sky & warm atmospheric haze
 * - Tall continuous stratified canyon cliffs tightly flanking both sides of the path
 *   + receding hazy outer cliff/mesa layers visible through canyon breaks
 * - Packed orange dirt/sand canyon floor with darker smoother worn racing line & tire tracks
 * - Multi-zone cracked, pitted boulders (pathside, cliff-base talus, inside water crossing)
 * - ONE shallow mirror-like stream crossing with real-time planar reflection, cool blue-green
 *   absorption, animated caustics on bed & sunken rocks, and dark wet sandy shoreline
 * - Tattered red flags on tall thin poles with GPU wind flutter & glowing backlit translucency
 * - Golden volumetric light shafts cutting between canyon cliffs & suspended canyon dust motes
 */
export function buildMdxWorld(
  scene: THREE.Scene,
  circuit: CraterCircuit,
  _sharedTextures: ProceduralTexturePack,
  isLight: boolean,
  options?: BuildWorldOptions
): WorldHandles {
  const disposables: Array<{ dispose: () => void }> = [];
  const worldRoot = new THREE.Group();
  worldRoot.name = 'mdx_desert_canyon_world';
  if (options?.attachToScene !== false) {
    scene.add(worldRoot);
  }

  let disposed = false;
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Cached across map switches (disposed on engine shutdown via disposeCachedMdxTextures)
  const mdxTex = createMdxTextures(isLight ? 2 : 6, isLight);

  const crossing = circuit.config.streamCrossing ?? {
    x: 0,
    z: -116,
    halfLength: 21,
    halfWidth: 30,
    waterY: -0.05,
    bedDepth: 0.30,
  };

  const sunDirVec = new THREE.Vector3(
    circuit.config.sunOffset.x,
    circuit.config.sunOffset.y,
    circuit.config.sunOffset.z
  ).normalize();

  // Shared live shader uniforms across floor, boulders, cliffs, water, flags, scrub, and shafts
  const fogHex = circuit.config.fogHex ?? 0xd89b65;
  const sharedUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirVec.clone() },
    uStreamCenter: { value: new THREE.Vector2(crossing.x, crossing.z) },
    uStreamHalfSize: { value: new THREE.Vector2(crossing.halfWidth, crossing.halfLength) },
    uWaterY: { value: crossing.waterY },
    uFogColorLin: { value: new THREE.Color(fogHex) },
    uFogDensity: { value: circuit.config.fogDensity ?? 0.00108 },
  };

  // Warm golden dusty horizon fog so every receding cliff layer melts into heat & dust!
  // Only mutate scene background/fog immediately when attaching; staged swaps apply at commit time.
  const worldBgHex = 0xdca06a;
  const worldFog = {
    hex: circuit.config.fogHex ?? 0xd89b65,
    density: circuit.config.fogDensity ?? 0.00108,
  };
  if (options?.attachToScene !== false) {
    scene.background = new THREE.Color(worldBgHex);
    scene.fog = new THREE.FogExp2(worldFog.hex, worldFog.density);
  }

  // ── Solid World Collider Spatial Grid (matches WorldHandles contract!) ──
  const colliders: WorldCollider[] = [];
  const landmarks: WorldLandmarkPin[] = [];
  const colCellSize = 24;
  const colGrid = new Map<string, number[]>();

  const registerCollider = (
    x: number,
    z: number,
    r: number,
    baseY: number,
    topY: number,
    kind: WorldCollider['kind'],
    allowNearRoad = false
  ): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(r) || r <= 0.2) return;
    const q = circuit.querySurface(x, z);
    const minClear = q.halfWidth + (allowNearRoad ? 4.5 : 8.5);
    if (Math.abs(q.lateralOffset) < minClear + r * 0.32 && topY > q.groundY + 0.35 && baseY < q.groundY + 3.0) {
      return;
    }
    const idx = colliders.length;
    colliders.push({ x, z, r, baseY, topY, kind });
    const minCx = Math.floor((x - r) / colCellSize);
    const maxCx = Math.floor((x + r) / colCellSize);
    const minCz = Math.floor((z - r) / colCellSize);
    const maxCz = Math.floor((z + r) / colCellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = `${cx},${cz}`;
        let list = colGrid.get(key);
        if (!list) {
          list = [];
          colGrid.set(key, list);
        }
        list.push(idx);
      }
    }
  };

  const resolveSolidCollision = (
    x: number,
    y: number,
    z: number,
    radius: number,
    out: SolidCollisionResult
  ): boolean => {
    out.hit = false;
    out.nx = 0;
    out.nz = 0;
    out.push = 0;
    out.kind = '';
    const minCx = Math.floor((x - radius) / colCellSize);
    const maxCx = Math.floor((x + radius) / colCellSize);
    const minCz = Math.floor((z - radius) / colCellSize);
    const maxCz = Math.floor((z + radius) / colCellSize);
    let bestPush = 0;
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = colGrid.get(`${cx},${cz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const c = colliders[bucket[i]];
          if (y + 2.1 < c.baseY || y > c.topY) continue;
          const dx = x - c.x;
          const dz = z - c.z;
          const minDist = radius + c.r;
          const dSq = dx * dx + dz * dz;
          if (dSq >= minDist * minDist) continue;
          const d = Math.sqrt(dSq);
          const push = minDist - d;
          if (push > bestPush) {
            bestPush = push;
            out.hit = true;
            if (d > 1e-4) {
              out.nx = dx / d;
              out.nz = dz / d;
            } else {
              out.nx = 1;
              out.nz = 0;
            }
            out.push = push;
            out.kind = c.kind;
          }
        }
      }
    }
    return out.hit;
  };

  const rng = mulberry32(202604);
  const n = circuit.samples.length;

  // ── 1. Photoreal Golden-Hour Desert Sky Dome (1 texture fetch, zero FBM ALU, seamless mirrored wrap!) ──
  let photoSkyReady = false;
  const skyGeo = track(new THREE.SphereGeometry(36000, isLight ? 24 : 40, isLight ? 14 : 24));
  const skyPlaceholderData = new Uint8Array([190, 125, 75, 255]);
  const skyFallbackTex = track(new THREE.DataTexture(skyPlaceholderData, 1, 1, THREE.RGBAFormat));
  skyFallbackTex.needsUpdate = true;

  const skyMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: sharedUniforms.uSunDir,
        uTime: sharedUniforms.uTime,
        uSkyMap: { value: skyFallbackTex },
        uHasSkyMap: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform float uTime;
        uniform sampler2D uSkyMap;
        uniform float uHasSkyMap;
        varying vec3 vDir;

        void main() {
          vec3 d = normalize(vDir);
          vec3 L = normalize(uSunDir);
          float elev = clamp(d.y, -1.0, 1.0);
          float cosTheta = dot(d, L);

          // Align horizontal center-right of sky photo directly down the sun/canyon break azimuth
          float sunAz = atan(L.x, -L.z);
          float az = atan(d.x, -d.z) - sunAz;
          // Seamless triangle-wave wrap (0 -> 1 -> 0) eliminates 360-degree seam completely!
          float rawU = fract(az * 0.15915494 + 0.36);
          float u = 1.0 - abs(rawU * 2.0 - 1.0);
          // Clamp edges slightly away from border texels to keep bilinear filtering artifact-free
          u = mix(0.01, 0.99, u);
          // Map upper hemisphere smoothly from horizon dust band (v=0.05) to deep cerulean zenith (v=0.98)
          float v = clamp(0.14 + pow(max(0.0, elev), 0.78) * 0.85, 0.02, 0.99);

          vec3 texCol = texture2D(uSkyMap, vec2(u, v)).rgb;
          // Crisp bright Forza Horizon daylight sky: azure blue zenith + bright sunlit white cumulus!
          vec3 dayBlue = mix(vec3(0.76, 0.80, 0.86), vec3(0.16, 0.48, 0.92), smoothstep(0.0, 0.58, elev));
          float luma = dot(texCol, vec3(0.30, 0.44, 0.26));
          float cloudMask = smoothstep(0.30, 0.66, luma);
          vec3 crispCloud = mix(vec3(0.72, 0.76, 0.84), vec3(1.18, 1.15, 1.08), smoothstep(0.34, 0.74, luma));
          vec3 clearSky = mix(texCol * 0.85, dayBlue, smoothstep(0.04, 0.46, elev) * 0.78);
          vec3 col = mix(clearSky, crispCloud, cloudMask * 0.78);
          // Warm golden horizon strip right above distant cliffs
          col = mix(vec3(0.94, 0.82, 0.68), col, smoothstep(-0.02, 0.14, elev));
          // Step 04: Tamed solar corona + subtle golden anamorphic sun-line lens streak
          float sunHalo = pow(max(0.0, cosTheta), 26.0) * 0.14;
          float sunCore = smoothstep(0.9985, 0.9996, cosTheta);
          float streakH = exp(-abs(d.y - L.y) * 28.0) * pow(max(0.0, cosTheta), 8.0) * 0.12;
          col += vec3(1.08, 0.86, 0.56) * sunHalo + vec3(2.2, 1.9, 1.35) * sunCore + vec3(1.15, 0.92, 0.62) * streakH;

          // Ground-hemisphere warm sand bounce so planar reflection/grazing cracks never sample black
          vec3 groundBounce = vec3(0.32, 0.13, 0.05);
          col = mix(groundBounce, col, smoothstep(-0.14, 0.02, elev));

          // Fallback before async JPG completes
          col = mix(vec3(0.55, 0.30, 0.14), col, uHasSkyMap);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
  );
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.visible = false;
  worldRoot.add(skyMesh);

  // Load photoreal golden-hour desert sky JPG asynchronously (zero boot stall; falls back to HDRI sky until ready!)
  const skyLoader = new THREE.TextureLoader();
  skyLoader.load(
    '/textures/mdx/desert_sky_sunset.jpg',
    (tex) => {
      if (disposed) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.MirroredRepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      track(tex);
      skyMat.uniforms.uSkyMap.value = tex;
      skyMat.uniforms.uHasSkyMap.value = 1.0;
      photoSkyReady = true;
      skyMesh.visible = true;
    },
    undefined,
    () => {
      // Silent fallback to equirectangular hdriSky scene.background
    }
  );

  // ── 2. Sculpted Canyon Floor & Worn Dirt Racing Path (darker smooth racing line + wet stream banks + caustics!) ──
  const preFloor = options?.precomputedMdxFloor;
  const floorGeo = track(new THREE.BufferGeometry());
  let floorCross = isLight ? 14 : 20;
  let floorVerts: Float32Array;
  if (preFloor) {
    floorVerts = preFloor.positions;
    floorCross = Math.max(2, Math.round(preFloor.positions.length / 3 / n));
    floorGeo.setAttribute('position', new THREE.BufferAttribute(preFloor.positions, 3));
    floorGeo.setAttribute('normal', new THREE.BufferAttribute(preFloor.normals, 3));
    floorGeo.setAttribute('uv', new THREE.BufferAttribute(preFloor.uvs, 2));
    floorGeo.setIndex(new THREE.BufferAttribute(preFloor.indices, 1));
    floorGeo.computeBoundingBox();
    floorGeo.computeBoundingSphere();
  } else {
    const floorEdgeExtra = 26;
    floorVerts = new Float32Array(n * floorCross * 3);
    const floorNorms = new Float32Array(n * floorCross * 3);
    const floorUvs = new Float32Array(n * floorCross * 2);
    const floorIndices: number[] = [];

    for (let i = 0; i < n; i++) {
      const smp = circuit.samples[i];
      const totalHalf = smp.halfWidth + floorEdgeExtra;
      const vCoord = smp.s / 24.0;
      for (let j = 0; j < floorCross; j++) {
        const f = j / (floorCross - 1);
        const lat = (f * 2 - 1) * totalHalf;
        const absLat = Math.abs(lat);
        const wx = smp.position.x + smp.right.x * lat;
        const wz = smp.position.z + smp.right.z * lat;

        let wy = smp.position.y + Math.sin(smp.bankAngle) * Math.max(-smp.halfWidth, Math.min(smp.halfWidth, lat));
        if (smp.isGap) wy -= smp.gapDepth;
        if (absLat > smp.halfWidth) {
          const over = absLat - smp.halfWidth;
          const micro = fbm2(wx * 0.08, wz * 0.08) * Math.min(1.4, over * 0.14);
          const rise = smp.section === 'bone_pass' ? Math.pow(over, 1.25) * 0.42 : over * 0.14 + Math.max(0, over - 7) * 0.25;
          wy += rise + micro;
        }
        const sdx = (wx - crossing.x) / crossing.halfWidth;
        const sdz = (wz - crossing.z) / crossing.halfLength;
        if (Math.abs(sdx) < 1.15 && Math.abs(sdz) < 1.15) {
          const edgeNoise = fbm2(wx * 0.09 + 1.4, wz * 0.09 - 2.3) * 0.11;
          const bankMask = Math.max(0, 1 - sdz * sdz) * Math.max(0, 1 - Math.pow(Math.max(0, Math.abs(sdx) - 0.5) / 0.65, 2));
          wy += edgeNoise * bankMask;
        }

        const vi = (i * floorCross + j) * 3;
        floorVerts[vi] = wx;
        floorVerts[vi + 1] = wy;
        floorVerts[vi + 2] = wz;
        floorNorms[vi] = smp.up.x;
        floorNorms[vi + 1] = smp.up.y;
        floorNorms[vi + 2] = smp.up.z;

        const ui = (i * floorCross + j) * 2;
        floorUvs[ui] = Math.max(0, Math.min(1, lat / (smp.halfWidth * 2.0) + 0.5));
        floorUvs[ui + 1] = vCoord;
      }
    }
    for (let i = 0; i < n; i++) {
      const nextI = (i + 1) % n;
      for (let j = 0; j < floorCross - 1; j++) {
        const a = i * floorCross + j;
        const b = nextI * floorCross + j;
        const c = nextI * floorCross + (j + 1);
        const d = i * floorCross + (j + 1);
        floorIndices.push(a, d, b, b, d, c);
      }
    }
    floorGeo.setAttribute('position', new THREE.BufferAttribute(floorVerts, 3));
    floorGeo.setAttribute('normal', new THREE.BufferAttribute(floorNorms, 3));
    floorGeo.setAttribute('uv', new THREE.BufferAttribute(floorUvs, 2));
    floorGeo.setIndex(floorIndices);
    floorGeo.computeVertexNormals();
  }

  mdxTex.roadAlbedo.repeat.set(1, 1);
  mdxTex.roadNormal.repeat.set(1, 1);
  mdxTex.roadRough.repeat.set(1, 1);

  const floorMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: mdxTex.roadAlbedo,
      normalMap: mdxTex.roadNormal,
      normalScale: new THREE.Vector2(0.46, 0.46),
      roughnessMap: mdxTex.roadRough,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.10,
    })
  );
  floorMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uStreamCenter = sharedUniforms.uStreamCenter;
    shader.uniforms.uStreamHalfSize = sharedUniforms.uStreamHalfSize;
    shader.uniforms.uWaterY = sharedUniforms.uWaterY;
    shader.uniforms.uSandMap = { value: mdxTex.sandAlbedo };
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;
    shader.uniforms.uFogColorLin = sharedUniforms.uFogColorLin;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMdxPosW;\nvarying vec3 vMdxNormW;\nvarying vec2 vMdxRoadUv;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vMdxPosW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vMdxNormW = normalize(mat3(modelMatrix) * objectNormal);
        vMdxRoadUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec2 uStreamCenter;
        uniform vec2 uStreamHalfSize;
        uniform float uWaterY;
        uniform sampler2D uSandMap;
        uniform vec3 uSunDir;
        uniform vec3 uFogColorLin;
        varying vec3 vMdxPosW;
        varying vec3 vMdxNormW;
        varying vec2 vMdxRoadUv;
        float mdxHash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float mdxNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = mdxHash21(i);
          float b = mdxHash21(i + vec2(1.0, 0.0));
          float c = mdxHash21(i + vec2(0.0, 1.0));
          float d = mdxHash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        ${MDX_CAUSTICS_GLSL}
        ${MDX_WORLD_LIGHT_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Blend rich wind-rippled desert sand & pebbles outside the worn center groove (decode sRGB -> linear!)
        vec2 mdxPW = vMdxPosW.xz;
        vec2 mdxCamD = mdxPW - cameraPosition.xz;
        float mdxDistSq = dot(mdxCamD, mdxCamD);
        float mdxGrainFade = 1.0 / (1.0 + mdxDistSq * 0.0014);
        float mdxRippleFade = 1.0 / (1.0 + mdxDistSq * 0.00065);

        // Multi-scale procedural noise: broad canyon drift zones, warped dark mineral pockets, clumps, and foreground sand grain
        float mdxMacroN = mdxNoise(mdxPW * 0.036);
        float mdxPatchN = mdxNoise(mdxPW * 0.135 + vec2(3.7, -5.1) + mdxMacroN * 1.15);
        float mdxMidN = mdxNoise(mdxPW * 0.56 + vec2(-2.3, 4.4));
        float mdxGrainN = mdxNoise(mdxPW * 3.1 + vec2(7.1, -1.9));

        vec3 sandRaw = texture2D(uSandMap, mdxPW * 0.068).rgb;
        vec3 sandTile = pow(max(sandRaw, vec3(0.0)), vec3(2.2));
        float mdxLatAbs = abs(vMdxRoadUv.x - 0.5);
        float edgeMix = smoothstep(0.24, 0.49, mdxLatAbs + (mdxPatchN - 0.5) * 0.12);
        diffuseColor.rgb = mix(diffuseColor.rgb, sandTile * 1.02, edgeMix * 0.86);

        // Texture Splatting: outer talus gravel scree & wind-blown sand drifts near cliff aprons
        float mdxTalus = smoothstep(0.39, 0.50, mdxLatAbs + (mdxMidN - 0.5) * 0.06);
        vec3 mdxScreeCol = mix(vec3(0.16, 0.078, 0.038), vec3(0.28, 0.135, 0.062), mdxGrainN);
        diffuseColor.rgb = mix(diffuseColor.rgb, mdxScreeCol, mdxTalus * 0.48);
        // Subtle cliff-foot contact AO darkening where valley walls sit on sand
        diffuseColor.rgb *= (1.0 - mdxTalus * 0.28);

        // Grounded dusty packed-gravel racing soil (rich brown-ochre contrast, zero washed-out caramel!)
        float mdxGroove = 1.0 - smoothstep(0.055, 0.22, abs(vMdxRoadUv.x - 0.5));
        float mdxRutL = exp(-pow((vMdxRoadUv.x - 0.415) / 0.048, 2.0));
        float mdxRutR = exp(-pow((vMdxRoadUv.x - 0.585) / 0.048, 2.0));
        float mdxTrackMarks = clamp(mdxRutL + mdxRutR, 0.0, 1.0);
        diffuseColor.rgb *= mix(0.84, 0.72, edgeMix) * (1.0 - mdxGroove * 0.20 - mdxTrackMarks * 0.24);
        // Subtle crisp gravel speckle across compacted dirt lane
        diffuseColor.rgb *= (1.0 + (mdxGrainN - 0.5) * 0.30 * mdxGrainFade);

        // Weathered dusty cream shoulder lines + subtle center dashes (authentic Horizon gravel look)
        float mdxShoulderDist = abs(mdxLatAbs - 0.305);
        float mdxEdgeLine = (1.0 - smoothstep(0.008, 0.017, mdxShoulderDist)) * (0.48 + 0.38 * mdxMidN);
        float mdxDashPattern = step(0.54, fract(vMdxRoadUv.y * 1.45));
        float mdxCenterDash = (1.0 - smoothstep(0.004, 0.009, abs(vMdxRoadUv.x - 0.5))) * mdxDashPattern * 0.42;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.68, 0.56), max(mdxEdgeLine * 0.42, mdxCenterDash * 0.35));

        // Weathered muted red/cream rumble curb strips dusted with sand
        float mdxCurbZone = (1.0 - smoothstep(0.018, 0.032, abs(mdxLatAbs - 0.335))) * (0.72 + 0.28 * mdxMidN);
        float mdxCurbStripe = step(0.5, fract(vMdxRoadUv.y * 3.1));
        vec3 mdxCurbCol = mix(vec3(0.58, 0.14, 0.10), vec3(0.78, 0.74, 0.66), mdxCurbStripe);
        diffuseColor.rgb = mix(diffuseColor.rgb, mdxCurbCol, mdxCurbZone * 0.38);

        // Subtle warm-ochre to deep terracotta color variation so dry canyon sand never looks flat or plastic
        vec3 mdxDeepTerra = vec3(0.80, 0.70, 0.65);
        vec3 mdxWarmOchre = vec3(1.18, 1.14, 0.92);
        vec3 mdxSandTint = mix(mdxDeepTerra, mdxWarmOchre, clamp(mdxMacroN * 0.70 + mdxMidN * 0.30, 0.0, 1.0));
        diffuseColor.rgb *= mdxSandTint;

        // Step 02 PBR: Fine multi-scale loose gravel grit + compacted clay ridges (replaces uniform wavy ripples!)
        float mdxGritFine = mdxNoise(mdxPW * 5.8 + vec2(mdxMidN * 1.4, -mdxPatchN * 1.1));
        float mdxClump = smoothstep(0.32, 0.78, mdxPatchN * 0.55 + mdxMidN * 0.45);
        float mdxShoulderGrit = smoothstep(0.18, 0.42, mdxLatAbs);
        diffuseColor.rgb *= (1.0 + (mdxGritFine - 0.5) * 0.28 * mdxGrainFade + (mdxClump - 0.5) * 0.16 * mdxRippleFade);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.08, 1.01, 0.89), mdxShoulderGrit * mdxClump * 0.26);

        // Scattered dark iron-oxide / mineral gravel patches
        float mdxMineral = smoothstep(0.54, 0.78, mdxPatchN * 0.60 + mdxMidN * 0.40);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.46, 0.37, 0.31), mdxMineral * (0.38 + 0.24 * edgeMix));

        // Fine sand grain & mid-scale soil clumping (zero shimmer far away)
        diffuseColor.rgb *= (1.0 + (mdxMidN - 0.5) * 0.19 + (mdxGrainN - 0.5) * 0.26 * mdxGrainFade);

        // Dark wet sand ring hugging the single shallow water crossing!
        vec2 sd = (vMdxPosW.xz - uStreamCenter) / uStreamHalfSize;
        float edgeWarp = (mdxNoise(vMdxPosW.xz * 0.11) - 0.5) * 0.26;
        float streamEnv = 1.0 - smoothstep(0.75, 1.28, abs(sd.y + edgeWarp * 0.4));
        float wetByHeight = 1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.34, vMdxPosW.y + edgeWarp * 0.09);
        float mdxWet = clamp(wetByHeight * streamEnv, 0.0, 1.0);
        // Dark wet terracotta earth makes surrounding dry orange sand look scorched!
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.26, 0.21, 0.18), mdxWet * 0.94);

        // Underwater sandy bed with crisp animated sunlight caustics!
        float mdxSubmerged = smoothstep(uWaterY + 0.02, uWaterY - 0.08, vMdxPosW.y) * streamEnv;
        if (mdxSubmerged > 0.01) {
          float depthAmt = clamp((uWaterY - vMdxPosW.y) / 0.38, 0.0, 1.0);
          float cVal = mdxCaustics(vMdxPosW.xz);
          vec3 bedTint = mix(diffuseColor.rgb, vec3(0.045, 0.23, 0.27), depthAmt * 0.44);
          bedTint += vec3(0.52, 0.72, 0.58) * cVal * (0.38 + depthAmt * 0.46);
          diffuseColor.rgb = mix(diffuseColor.rgb, bedTint, mdxSubmerged);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Distinct PBR roughness separation: compacted clay tire ruts (0.60) vs loose dusty gravel (0.95)
        float mdxRutSmooth = clamp(exp(-pow((vMdxRoadUv.x - 0.415) / 0.055, 2.0)) + exp(-pow((vMdxRoadUv.x - 0.585) / 0.055, 2.0)), 0.0, 1.0);
        roughnessFactor = clamp(mix(0.86 + (mdxMidN - 0.5) * 0.12 + mdxTalus * 0.09, 0.60 + (mdxGrainN - 0.5) * 0.10 * mdxGrainFade, mdxRutSmooth * 0.85), 0.54, 0.98);
        roughnessFactor = mix(roughnessFactor, 0.24, mdxWet * 0.90);
        roughnessFactor = mix(roughnessFactor, 0.84, mdxSubmerged * 0.42);`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse += mdxCanyonGI(normalize(vMdxNormW), diffuseColor.rgb);`
      )
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        vec3 mdxFlrN = normalize(vMdxNormW);
        vec3 mdxFlrV = normalize(cameraPosition - vMdxPosW);
        vec3 mdxFlrL = normalize(uSunDir);
        float mdxSandThick = clamp((0.32 + edgeMix * 0.52) * (1.0 - mdxWet * 0.85) * (1.0 - mdxSubmerged), 0.0, 1.0);
        gl_FragColor.rgb += evalDualLobeSSS(
          mdxFlrN, mdxFlrV, mdxFlrL,
          vec3(${getWorldSssProfile('mdx').tintRgb.map((c) => c.toFixed(3)).join(', ')}),
          vec3(${getWorldSssProfile('mdx').deepTintRgb.map((c) => c.toFixed(3)).join(', ')}),
          mdxSandThick,
          ${getWorldSssProfile('mdx').distortion.toFixed(3)},
          ${getWorldSssProfile('mdx').power.toFixed(3)},
          ${getWorldSssProfile('mdx').wrap.toFixed(3)},
          ${(getWorldSssProfile('mdx').intensity * 0.78).toFixed(3)}
        );
        float mdxSandGlint = evalMicroGlint(vMdxPosW, mdxFlrN, mdxFlrV, mdxFlrL, sqrt(mdxDistSq));
        gl_FragColor.rgb += vec3(1.0, 0.84, 0.54) * (mdxSandGlint * ${(getWorldSssProfile('mdx').glintStrength * 0.25).toFixed(3)} * (1.0 - mdxWet) * (1.0 - mdxSubmerged));
        gl_FragColor.rgb += mdxWetSsr(mdxFlrN, mdxFlrV, mdxFlrL, mdxWet * (1.0 - mdxSubmerged * 0.65));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColorLin, mdxHeightFogFactor(vMdxPosW, cameraPosition, uWaterY));`
      );
  };
  floorMat.customProgramCacheKey = () => 'mdx-canyon-floor-v7-aaa';

  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.receiveShadow = true;
  worldRoot.add(floorMesh);

  // Exact vertical raycaster against rendered canyon floor & sand apron triangles
  const mdxFloorSampler = createRoadRibbonGroundQuery({
    circuit,
    positions: floorVerts,
    ringCount: n,
    cols: floorCross,
    closedSeamRepeated: false,
    drivableColStart: Math.floor(floorCross * 0.25),
    drivableColEnd: Math.ceil(floorCross * 0.75),
    skipGapRings: false,
    ringSearchRadius: 3,
  });
  const mdxCombinedSampler = createWorldGroundSampler({
    circuit,
    roadSampler: mdxFloorSampler,
    streamCrossing: crossing,
  });
  const sampleGround: typeof mdxCombinedSampler = (x, y, z, out, hint) => {
    const ok = mdxCombinedSampler(x, y, z, out, hint);
    if (ok && out.surface !== 'water') {
      const q = circuit.querySurface(x, z, out.sampleIndex);
      const isLoose = Math.abs(q.lateralOffset) > q.halfWidth * 0.84;
      out.looseSand = isLoose;
      out.surface = isLoose ? 'sand' : 'road';
    }
    return ok;
  };

  // Broad warm sand basin floor sitting safely below the chasm & canyon edges so zero sky leaks underneath
  const basePlaneGeo = track(new THREE.PlaneGeometry(38000, 38000));
  basePlaneGeo.rotateX(-Math.PI / 2);
  mdxTex.sandAlbedo.repeat.set(480, 480);
  mdxTex.sandNormal.repeat.set(480, 480);
  mdxTex.sandRough.repeat.set(480, 480);
  const basePlaneMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xd0894f,
      map: mdxTex.sandAlbedo,
      normalMap: mdxTex.sandNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: mdxTex.sandRough,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.14,
    })
  );
  const basePlane = new THREE.Mesh(basePlaneGeo, basePlaneMat);
  basePlane.position.set(circuit.terrainCenterX, -12.5, circuit.terrainCenterZ);
  basePlane.receiveShadow = false;
  worldRoot.add(basePlane);

  // ── 3. Tall Layered Stratified Canyon Cliff Walls (Hydraulic Erosion, AO, Roughness, Fresnel Rim, GI!) ──
  const cliffMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      normalMap: mdxTex.cliffNormal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.10,
      side: THREE.FrontSide,
    })
  );
  cliffMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCliffMap = { value: mdxTex.cliffAlbedo };
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;
    shader.uniforms.uWaterY = sharedUniforms.uWaterY;
    shader.uniforms.uFogColorLin = sharedUniforms.uFogColorLin;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCliffPosW;\nvarying vec3 vCliffNormW;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 cWp = vec4(transformed, 1.0);
        vec3 cN = objectNormal;
        #ifdef USE_INSTANCING
          cWp = instanceMatrix * cWp;
          cN = mat3(instanceMatrix) * cN;
        #endif
        cWp = modelMatrix * cWp;
        vCliffPosW = cWp.xyz;
        vCliffNormW = normalize(mat3(modelMatrix) * cN);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uCliffMap;
        uniform vec3 uSunDir;
        uniform float uWaterY;
        uniform vec3 uFogColorLin;
        varying vec3 vCliffPosW;
        varying vec3 vCliffNormW;
        float cfHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float cfNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(cfHash(i), cfHash(i + vec2(1.0, 0.0)), f.x),
            mix(cfHash(i + vec2(0.0, 1.0)), cfHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        ${MDX_WORLD_LIGHT_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // World-space horizontal strata mapping: pages of stacked orange, rust, tan & brown stone!
        vec3 nw = normalize(vCliffNormW);
        float along = (abs(nw.x) > abs(nw.z)) ? vCliffPosW.z : vCliffPosW.x;
        float strataWarp = cfNoise(vec2(along * 0.012, vCliffPosW.y * 0.02)) * 4.2 + cfNoise(vec2(along * 0.055, vCliffPosW.y * 0.04)) * 1.1;
        float sy = vCliffPosW.y + strataWarp;

        vec3 texRaw = texture2D(uCliffMap, vec2(along * 0.016, sy * 0.026)).rgb;
        vec3 texWall = pow(max(texRaw, vec3(0.0)), vec3(2.2));
        // Deep rich Monument Valley sedimentary sandstone layers + sharp crevice AO lines
        float band1 = sin(sy * 0.28) * 0.5 + 0.5;
        float band2 = sin(sy * 0.74 + 1.4) * 0.5 + 0.5;
        float band3 = sin(sy * 1.65 + 0.7) * 0.5 + 0.5;
        float ledgeCrevice = 1.0 - pow(max(0.0, sin(sy * 1.05 + strataWarp * 0.35)), 12.0) * 0.42;
        vec3 cRust   = vec3(0.18, 0.044, 0.015);
        vec3 cOrange = vec3(0.32, 0.112, 0.036);
        vec3 cTan    = vec3(0.27, 0.148, 0.068);
        vec3 cUmber  = vec3(0.068, 0.025, 0.011);
        vec3 strataCol = mix(cRust, cOrange, smoothstep(0.22, 0.76, band1));
        strataCol = mix(strataCol, cTan, smoothstep(0.50, 0.88, band2) * 0.52);
        strataCol = mix(strataCol, cUmber, smoothstep(0.70, 0.97, band3) * 0.58);
        strataCol *= ledgeCrevice;

        // Soft vertical weathering crevices + Hydraulic Erosion rainwater drainage gullies & desert varnish!
        float vf = abs(sin(along * 0.085 + cfNoise(vec2(along * 0.04, sy * 0.03)) * 2.1));
        float crackAO = 1.0 - (1.0 - min(1.0, vf * 2.8)) * (1.0 - min(1.0, vf * 2.8)) * 0.34;
        float gullyWave = abs(sin(along * 0.19 + cfNoise(vec2(along * 0.05, vCliffPosW.y * 0.018)) * 3.1));
        float g1 = max(0.0, 1.0 - gullyWave * 3.4);
        float gullyMask = g1 * g1 * smoothstep(-0.25, 0.55, 1.0 - abs(nw.y));
        // Under-ledge crevice darkening on overhangs / cliff foot contact AO
        float overhangAO = smoothstep(-0.65, 0.32, nw.y);
        float texLuma = clamp(dot(texWall, vec3(0.34, 0.46, 0.20)), 0.05, 0.55);
        vec3 rockCol = mix(texWall, strataCol * (0.72 + texLuma * 0.92), 0.72) * crackAO * (0.64 + 0.36 * overhangAO);
        // Mineral desert varnish stain darkens vertical rainwater erosion gullies
        rockCol = mix(rockCol, rockCol * vec3(0.42, 0.31, 0.26), gullyMask * 0.62);

        // Texture Splatting: sun-baked orange sand settled onto flat ledges & alluvial talus dust at bases
        float ledgeDust = smoothstep(0.40, 0.86, nw.y);
        rockCol = mix(rockCol, vec3(0.44, 0.185, 0.068), ledgeDust * 0.68);
        float baseDust = 1.0 - smoothstep(-1.0, 13.5, vCliffPosW.y);
        float alluvialFan = baseDust * (0.55 + 0.45 * gullyMask);
        rockCol = mix(rockCol, vec3(0.39, 0.165, 0.064), alluvialFan * 0.52);
        // Subtle grounded contact AO right where canyon walls seat into floor sand
        float baseAO = smoothstep(-2.0, 4.5, vCliffPosW.y);
        rockCol *= (0.72 + 0.28 * baseAO);

        diffuseColor.rgb = rockCol;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Blend cliffRough map with dusty flat ledges matte (0.90..0.98) & varnished vertical gullies slightly tighter
        roughnessFactor = clamp(mix(roughnessFactor, 0.95, smoothstep(0.38, 0.85, abs(normalize(vCliffNormW).y)) * 0.70), 0.68, 0.98);`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse += mdxCanyonGI(normalize(vCliffNormW), diffuseColor.rgb);`
      )
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        vec3 cfV = normalize(cameraPosition - vCliffPosW);
        vec3 cfN = normalize(vCliffNormW);
        vec3 cfL = normalize(uSunDir);
        float cfDist = length(cameraPosition - vCliffPosW);
        float cfRimFade = 1.0 - smoothstep(140.0, 520.0, cfDist);
        float cfSssThick = clamp((0.35 + 0.55 * (1.0 - abs(cfN.y))) * cfRimFade, 0.0, 1.0);
        gl_FragColor.rgb += evalDualLobeSSS(
          cfN, cfV, cfL,
          vec3(${getWorldSssProfile('mdx').tintRgb.map((c) => c.toFixed(3)).join(', ')}),
          vec3(${getWorldSssProfile('mdx').deepTintRgb.map((c) => c.toFixed(3)).join(', ')}),
          cfSssThick,
          ${getWorldSssProfile('mdx').distortion.toFixed(3)},
          ${getWorldSssProfile('mdx').power.toFixed(3)},
          ${getWorldSssProfile('mdx').wrap.toFixed(3)},
          ${(getWorldSssProfile('mdx').intensity * 0.34).toFixed(3)}
        );
        gl_FragColor.rgb += mdxFresnelRim(cfN, cfV, cfL, 0.16 * cfRimFade);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColorLin, mdxHeightFogFactor(vCliffPosW, cameraPosition, uWaterY));`
      );
  };
  cliffMat.customProgramCacheKey = () => 'mdx-stratified-cliff-v5-horizon';

  // Helper using circuit's 2D spatial grid (only values < 14m matter; max halfWidth = 19.5m -> radius 36m is exact)
  const nearIdxTmp: number[] = [];
  const minDistToOtherTrack = (wx: number, wz: number, ownIdx: number): number => {
    const candidates = circuit.getSampleIndicesNear(wx, wz, 36, nearIdxTmp);
    let best = Infinity;
    for (let j = 0; j < candidates.length; j++) {
      const k = candidates[j];
      if ((k & 3) !== 0) continue;
      const diff = Math.min((k - ownIdx + n) % n, (ownIdx - k + n) % n);
      if (diff < 18) continue;
      const p = circuit.samples[k];
      const d = Math.hypot(wx - p.position.x, wz - p.position.z) - p.halfWidth;
      if (d < best) best = d;
    }
    return best;
  };

  // Build towering layered left & right canyon walls tightly hugging BOTH sides of the path!
  // FrontSide inward-facing winding cuts cliff fragment shading in HALF (2x faster!).
  const cliffRows = isLight ? 5 : 7;
  const cliffStep = isLight ? 3 : 2;
  const cliffRingCount = Math.ceil(n / cliffStep);

  for (const side of [-1, 1]) {
    const verts = new Float32Array(cliffRingCount * cliffRows * 3);
    const uvs = new Float32Array(cliffRingCount * cliffRows * 2);
    const indices: number[] = [];

    for (let ri = 0; ri < cliffRingCount; ri++) {
      const i = (ri * cliffStep) % n;
      const smp = circuit.samples[i];

      // Carve dramatic canyon notch right along sun vector behind start straight so light shafts cut through!
      const isSunNotch =
        side === 1 && smp.position.z < -1300 && smp.position.z > -2200 && Math.abs(smp.position.x) < 400;
      const baseGap = smp.halfWidth + (smp.section === 'bone_pass' ? 5.6 : 8.2) + (Math.abs(smp.position.z - crossing.z) < 48 ? 6.5 : 0);

      // Vary peak cliff height organically along the canyon (46m..92m!)
      const macroH =
        noise2(smp.position.x * 0.011 + side * 5.2, smp.position.z * 0.011 - side * 3.1);
      const peakH = isSunNotch
        ? 26 + macroH * 14
        : (smp.section === 'bone_pass' ? 62 : 48) + macroH * 38;
      // Don't block view cleanly along the tight water crossing jump gap
      const gapFade = smp.isGap ? 0.85 : 1.0;

      // Clamp outward flare slightly on tight concave bends to prevent folding
      const innerTurn = (side === 1 && smp.curvature < -0.004) || (side === -1 && smp.curvature > 0.004);
      const flareScale = innerTurn ? 0.55 : 1.0;

      for (let r = 0; r < cliffRows; r++) {
        const hFrac = r / (cliffRows - 1); // 0 = buried base -> 1 = flat/eroded rim crest
        // Stepped geological benches mimicking stacked rock layers
        const shelfStep =
          hFrac * 18.0 +
          Math.sin(hFrac * Math.PI * 5.0 + macroH * 2.0) * 1.9 +
          Math.pow(hFrac, 1.35) * 32.0 * flareScale;

        // Sharp vertical fracture column ribs along cliff face
        const ribNoise = fbm2(smp.s * 0.045 + side * 12.1, hFrac * 4.5);
        const ridge = ridged2(smp.s * 0.022 + side * 2.7, hFrac * 2.2) - 0.35;
        const flare =
          r === 0
            ? 0.0 // talus toe tucks tightly beside path
            : r === cliffRows - 1
              ? (56 + ridge * 24) * flareScale // wide plateau back rim
              : Math.max(0.5, shelfStep + ribNoise * 4.2 + ridge * 6.5 * Math.sin(hFrac * Math.PI));

        const dist = baseGap + flare;
        const wx = smp.position.x + smp.right.x * side * dist;
        const wz = smp.position.z + smp.right.z * side * dist;

        // Prevent cliff wall from invading another part of the track loop
        const otherClear = minDistToOtherTrack(wx, wz, i);
        const safeHeightMul = otherClear < 14 ? Math.max(0, (otherClear - 5) / 9) : 1.0;

        let wy = smp.position.y + (r === 0 ? -3.2 : Math.pow(hFrac, 0.88) * peakH * gapFade * safeHeightMul);
        if (r === cliffRows - 1) {
          wy -= 4.0 + Math.max(0, ridge) * 10.0; // slight rugged plateau rim drop-off
        }

        const vi = (ri * cliffRows + r) * 3;
        verts[vi] = wx;
        verts[vi + 1] = wy;
        verts[vi + 2] = wz;

        const ui = (ri * cliffRows + r) * 2;
        uvs[ui] = smp.s * 0.03;
        uvs[ui + 1] = hFrac * 2.5;
      }
    }

    for (let ri = 0; ri < cliffRingCount; ri++) {
      const nri = (ri + 1) % cliffRingCount;
      for (let r = 0; r < cliffRows - 1; r++) {
        const a = ri * cliffRows + r;
        const b = nri * cliffRows + r;
        const c = nri * cliffRows + (r + 1);
        const d = ri * cliffRows + (r + 1);
        // Verified inward-facing FrontSide winding (right wall faces -X, left wall faces +X)
        if (side === 1) {
          indices.push(a, d, b, b, d, c);
        } else {
          indices.push(a, b, d, b, c, d);
        }
      }
    }

    const cg = track(new THREE.BufferGeometry());
    cg.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    cg.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    cg.setIndex(indices);
    cg.computeVertexNormals();
    const cm = new THREE.Mesh(cg, cliffMat);
    cm.castShadow = !isLight;
    cm.receiveShadow = true;
    worldRoot.add(cm);
  }

  // ── 4. Multi-Tier Distant Layered Cliffs & Canyon Silhouettes (visible through every gap, receding into dust!) ──
  const distantGroup = new THREE.Group();
  const distantOuterRings: THREE.Object3D[] = [];
  const buildMesaGeo = (seed: number): THREE.BufferGeometry => {
    const r = mulberry32(seed);
    const g = track(new THREE.CylinderGeometry(0.58 + r() * 0.16, 1.0, 1.0, 9, 4, false));
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i);
      let y = p.getY(i);
      let z = p.getZ(i);
      const ang = Math.atan2(z, x);
      const rad = Math.hypot(x, z);
      const hFrac = y + 0.5;
      // Stepped horizontal rock terraces + fluted vertical canyon ribs
      const step = Math.sin(hFrac * Math.PI * 5.0) * 0.08;
      const flute = Math.sin(ang * (5 + Math.floor(r() * 4)) + seed) * 0.16;
      const erode = fbm2(Math.cos(ang) * 2.5 + seed * 0.1, hFrac * 3.0) * 0.18;
      const scale = 1.0 + step + flute + erode;
      if (rad > 0.01) {
        x *= scale;
        z *= scale;
      }
      if (hFrac > 0.92) {
        y -= Math.abs(erode) * 0.12;
      }
      p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    return g;
  };
  const mesaGeos = [buildMesaGeo(101), buildMesaGeo(202), buildMesaGeo(303)];
  const distantMesasPerRing = isLight ? 14 : 22;
  const cx = circuit.terrainCenterX;
  const cz = circuit.terrainCenterZ;
  for (let tier = 0; tier < 2; tier++) {
    const inst = track(new THREE.InstancedMesh(mesaGeos[tier % mesaGeos.length], cliffMat, distantMesasPerRing));
    const dummy = new THREE.Object3D();
    const baseDist = tier === 0 ? 8200 : 12800;
    const baseH = tier === 0 ? 380 : 620;
    for (let i = 0; i < distantMesasPerRing; i++) {
      const ang = (i / distantMesasPerRing) * Math.PI * 2 + (rng() - 0.5) * 0.18 + tier * 0.25;
      const dist = baseDist + (rng() - 0.5) * 1800;
      const mx = cx + Math.cos(ang) * dist;
      const mz = cz + Math.sin(ang) * dist;
      const h = baseH + rng() * (tier === 0 ? 280 : 420);
      const w = 1150 + rng() * 980;
      dummy.position.set(mx, h * 0.36 - 48, mz);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.set(w, h, w * (0.62 + rng() * 0.45));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    distantGroup.add(inst);
    distantOuterRings.push(inst);
  }
  // Hero scenic layered cliffs framing the gap right down the Start / Water Crossing straight (-Z)!
  const heroVistaSpecs: ReadonlyArray<[number, number, number, number, number]> = [
    [-680, -3650, 960, 320, 680],
    [820, -3950, 1120, 360, 740],
    [120, -5250, 1450, 480, 920],
    [-1100, -6100, 1850, 560, 1100],
    [1450, -6400, 1980, 620, 1200],
  ];
  const heroInst = track(new THREE.InstancedMesh(mesaGeos[2], cliffMat, heroVistaSpecs.length));
  {
    const d = new THREE.Object3D();
    heroVistaSpecs.forEach(([x, z, sx, sy, sz], idx) => {
      d.position.set(x, sy * 0.42 - 14, z);
      d.rotation.set(0, idx * 1.17 + 0.4, 0);
      d.scale.set(sx, sy, sz);
      d.updateMatrix();
      heroInst.setMatrixAt(idx, d.matrix);
    });
    heroInst.instanceMatrix.needsUpdate = true;
    heroInst.computeBoundingSphere();
    distantGroup.add(heroInst);
  }
  worldRoot.add(distantGroup);

  // ── 5. Cracked, Pitted Boulders (4x-16x leaner triangles + 4 spatial frustum-culled quadrants!) ──
  const boulderGeos = [
    buildCrackedBoulderGeometry(5501, isLight ? 1 : 2),
    buildCrackedBoulderGeometry(7723, isLight ? 1 : 2),
    buildCrackedBoulderGeometry(9941, isLight ? 1 : 2),
  ];
  for (const bg of boulderGeos) track(bg);

  const boulderMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: mdxTex.boulderAlbedo,
      normalMap: mdxTex.boulderNormal,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.18,
    })
  );
  boulderMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uStreamCenter = sharedUniforms.uStreamCenter;
    shader.uniforms.uStreamHalfSize = sharedUniforms.uStreamHalfSize;
    shader.uniforms.uWaterY = sharedUniforms.uWaterY;
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;
    shader.uniforms.uFogColorLin = sharedUniforms.uFogColorLin;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aCavityAo;
        varying float vCavityAo;
        varying vec3 vBldPosW;
        varying vec3 vBldNormW;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 bWp = vec4(transformed, 1.0);
        vec3 bN = objectNormal;
        #ifdef USE_INSTANCING
          bWp = instanceMatrix * bWp;
          bN = mat3(instanceMatrix) * bN;
        #endif
        bWp = modelMatrix * bWp;
        vBldPosW = bWp.xyz;
        vBldNormW = normalize(mat3(modelMatrix) * bN);
        vCavityAo = aCavityAo;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec2 uStreamCenter;
        uniform vec2 uStreamHalfSize;
        uniform float uWaterY;
        uniform vec3 uSunDir;
        uniform vec3 uFogColorLin;
        varying float vCavityAo;
        varying vec3 vBldPosW;
        varying vec3 vBldNormW;
        ${MDX_CAUSTICS_GLSL}
        ${MDX_WORLD_LIGHT_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 bNW = normalize(vBldNormW);
        // Subtle geological color banding & heavy dark crevice AO
        float bBand = sin(vBldPosW.y * 1.4 + vBldPosW.x * 0.25) * 0.5 + 0.5;
        diffuseColor.rgb *= mix(vec3(0.92, 0.72, 0.56), vec3(1.08, 0.94, 0.76), bBand);
        diffuseColor.rgb *= mix(0.30, 1.04, clamp(vCavityAo, 0.0, 1.0));
        // Dry orange dust sitting on top faces (linear matte!)
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.175, 0.065), smoothstep(0.52, 0.92, bNW.y) * 0.52);

        // Water crossing shoreline wetness + animated underwater caustics on sunken rocks!
        vec2 bsd = (vBldPosW.xz - uStreamCenter) / uStreamHalfSize;
        float bStream = 1.0 - smoothstep(0.88, 1.18, max(abs(bsd.x), abs(bsd.y)));
        float bWet = (1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.26, vBldPosW.y)) * bStream;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.30, 0.24, 0.20), bWet * 0.92);
        float bSub = smoothstep(uWaterY + 0.03, uWaterY - 0.05, vBldPosW.y) * bStream;
        if (bSub > 0.01) {
          float cVal = mdxCaustics(vBldPosW.xz);
          diffuseColor.rgb += vec3(0.56, 0.74, 0.60) * cVal * bSub * 0.68;
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.26, bWet * 0.90);`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse += mdxCanyonGI(normalize(vBldNormW), diffuseColor.rgb);`
      )
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        vec3 bV = normalize(cameraPosition - vBldPosW);
        vec3 bL = normalize(uSunDir);
        vec3 bNrm = normalize(vBldNormW);
        float bSssThick = clamp((0.28 + 0.50 * clamp(vCavityAo, 0.0, 1.0)) * (1.0 - bSub * 0.85) * (1.0 - bWet * 0.55), 0.0, 1.0);
        gl_FragColor.rgb += evalDualLobeSSS(
          bNrm, bV, bL,
          vec3(${getWorldSssProfile('mdx').tintRgb.map((c) => c.toFixed(3)).join(', ')}),
          vec3(${getWorldSssProfile('mdx').deepTintRgb.map((c) => c.toFixed(3)).join(', ')}),
          bSssThick,
          ${getWorldSssProfile('mdx').distortion.toFixed(3)},
          ${getWorldSssProfile('mdx').power.toFixed(3)},
          ${getWorldSssProfile('mdx').wrap.toFixed(3)},
          ${(getWorldSssProfile('mdx').intensity * 0.78).toFixed(3)}
        );
        gl_FragColor.rgb += mdxFresnelRim(bNrm, bV, bL, 0.36 * (1.0 - bSub * 0.78));
        gl_FragColor.rgb += mdxWetSsr(bNrm, bV, bL, bWet * (1.0 - bSub * 0.7));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColorLin, mdxHeightFogFactor(vBldPosW, cameraPosition, uWaterY));`
      );
  };
  boulderMat.customProgramCacheKey = () => 'mdx-cracked-boulder-v4-dlsss';

  interface BoulderEntry {
    x: number;
    y: number;
    z: number;
    rx: number;
    ry: number;
    rz: number;
    sx: number;
    sy: number;
    sz: number;
    tint: number;
  }
  const boulderLists: [BoulderEntry[], BoulderEntry[], BoulderEntry[]] = [[], [], []];
  const pushBoulder = (entry: BoulderEntry, geoIdx: number, solid: boolean) => {
    boulderLists[geoIdx % 3].push(entry);
    if (solid && Math.max(entry.sx, entry.sz) >= 1.15) {
      registerCollider(
        entry.x,
        entry.z,
        Math.max(entry.sx, entry.sz) * 0.82,
        entry.y - 1.5,
        entry.y + entry.sy * 0.98,
        'rock',
        true
      );
    }
  };

  // Zone A: Sunken pebbles & dramatic half-submerged cracked boulders INSIDE the water crossing!
  // Keep center driving corridor open (only low sunken flat cobbles < 0.16m high in the lane!).
  for (let i = 0; i < 36; i++) {
    const u = (rng() * 2 - 1) * 0.92;
    const v = (rng() * 2 - 1) * 0.78;
    const bx = crossing.x + u * crossing.halfWidth * 0.86;
    const bz = crossing.z + v * crossing.halfLength * 0.86;
    const q = circuit.querySurface(bx, bz);
    const inLane = Math.abs(bx) < 12.2;
    if (inLane) {
      // Flat sunken river rocks visible right under the clear water & caustics (zero vehicle snagging!)
      const s = 0.28 + rng() * 0.55;
      pushBoulder(
        {
          x: bx,
          y: q.groundY + s * 0.04,
          z: bz,
          rx: (rng() - 0.5) * 0.25,
          ry: rng() * Math.PI * 2,
          rz: (rng() - 0.5) * 0.25,
          sx: s * 1.4,
          sy: 0.14 + rng() * 0.12,
          sz: s * 1.2,
          tint: 0.85 + rng() * 0.28,
        },
        i,
        false
      );
    } else {
      // Tall dramatic wet boulders emerging cleanly out of the mirror stream!
      const s = 1.15 + Math.pow(rng(), 1.35) * 3.1;
      pushBoulder(
        {
          x: bx,
          y: crossing.waterY - s * 0.22,
          z: bz,
          rx: (rng() - 0.5) * 0.4,
          ry: rng() * Math.PI * 2,
          rz: (rng() - 0.5) * 0.4,
          sx: s * (0.9 + rng() * 0.45),
          sy: s * (0.65 + rng() * 0.48),
          sz: s * (0.85 + rng() * 0.4),
          tint: 0.8 + rng() * 0.3,
        },
        i,
        Math.abs(bx) > circuit.samples[0].halfWidth + 6.0
      );
    }
  }

  // Zone B & C: Pathside rubble + massive car-dwarfing boulders piled at canyon cliff bases all around the loop!
  const bStep = isLight ? 6 : 3;
  for (let i = 0; i < n; i += bStep) {
    const smp = circuit.samples[i];
    if (smp.isGap) continue;
    for (const side of [-1, 1]) {
      // Small/mid pathside cracked rock (strictly off drivable surface!)
      if (rng() > 0.28) {
        const dOff = smp.halfWidth + 8.5 + rng() * 10.0;
        const bx = smp.position.x + smp.right.x * side * dOff;
        const bz = smp.position.z + smp.right.z * side * dOff;
        const s = 0.55 + Math.pow(rng(), 1.7) * 1.85;
        const by = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth + Math.max(0, dOff - smp.halfWidth) * 0.14;
        pushBoulder(
          {
            x: bx,
            y: by + s * 0.14,
            z: bz,
            rx: (rng() - 0.5) * 0.65,
            ry: rng() * Math.PI * 2,
            rz: (rng() - 0.5) * 0.65,
            sx: s * (0.9 + rng() * 0.5),
            sy: s * (0.65 + rng() * 0.42),
            sz: s * (0.85 + rng() * 0.45),
            tint: 0.78 + rng() * 0.34,
          },
          i + (side > 0 ? 1 : 2),
          dOff > smp.halfWidth + 9.5 && s > 0.9
        );
      }

      // Monumental fallen cliff-base boulders taller than a car!
      if (rng() > 0.56) {
        const dOff = smp.halfWidth + 13.5 + rng() * 16.0;
        const bx = smp.position.x + smp.right.x * side * dOff;
        const bz = smp.position.z + smp.right.z * side * dOff;
        const s = 2.6 + Math.pow(rng(), 1.35) * 4.8;
        const by = smp.position.y + Math.max(0, dOff - smp.halfWidth) * 0.20;
        pushBoulder(
          {
            x: bx,
            y: by + s * 0.22,
            z: bz,
            rx: (rng() - 0.5) * 0.45,
            ry: rng() * Math.PI * 2,
            rz: (rng() - 0.5) * 0.45,
            sx: s * (0.85 + rng() * 0.55),
            sy: s * (0.68 + rng() * 0.45),
            sz: s * (0.82 + rng() * 0.5),
            tint: 0.72 + rng() * 0.32,
          },
          i + 2,
          true
        );
      }
    }
  }

  // Bucket boulders into 4 spatial quadrants for zero-GC frustum culling (off-screen rocks never draw!)
  const boulderQuadGroups: Array<{ grp: THREE.Group; sphere: THREE.Sphere }> = [];
  const qBuckets: Array<[BoulderEntry[], BoulderEntry[], BoulderEntry[]]> = [
    [[], [], []],
    [[], [], []],
    [[], [], []],
    [[], [], []],
  ];
  for (let g = 0; g < 3; g++) {
    const list = boulderLists[g];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const qi = (it.x >= cx ? 1 : 0) + (it.z >= cz ? 2 : 0);
      qBuckets[qi][g].push(it);
    }
  }
  const dBld = new THREE.Object3D();
  const cBld = new THREE.Color();
  const boxTmp = new THREE.Box3();
  for (let qi = 0; qi < 4; qi++) {
    const qGrp = new THREE.Group();
    for (let g = 0; g < 3; g++) {
      const list = qBuckets[qi][g];
      if (list.length === 0) continue;
      const inst = track(new THREE.InstancedMesh(boulderGeos[g], boulderMat, list.length));
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        dBld.position.set(it.x, it.y, it.z);
        dBld.rotation.set(it.rx, it.ry, it.rz);
        dBld.scale.set(it.sx, it.sy, it.sz);
        dBld.updateMatrix();
        inst.setMatrixAt(i, dBld.matrix);
        cBld.setRGB(it.tint * 1.04, it.tint * 0.94, it.tint * 0.85);
        inst.setColorAt(i, cBld);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.castShadow = !isLight; // Hero/world boulders cast crisp shadows when shadow maps are active
      inst.receiveShadow = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = true;
      qGrp.add(inst);
    }
    if (qGrp.children.length > 0) {
      boxTmp.setFromObject(qGrp);
      const qSphere = new THREE.Sphere();
      boxTmp.getBoundingSphere(qSphere);
      qSphere.radius += 10;
      worldRoot.add(qGrp);
      boulderQuadGroups.push({ grp: qGrp, sphere: qSphere });
    }
  }

  // ── 6. ONE Shallow Mirror-Like Water Crossing (Dynamic Half-Res Planar Reflection + Cool Blue-Green + Fresnel!) ──
  const refType = isLight ? THREE.UnsignedByteType : THREE.HalfFloatType;
  let curRefW = isLight ? 384 : 512;
  let curRefH = isLight ? 216 : 288;
  const reflectionRT = track(
    new THREE.WebGLRenderTarget(curRefW, curRefH, {
      type: refType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    })
  );
  reflectionRT.texture.colorSpace = THREE.LinearSRGBColorSpace;
  const tmpBufSize = new THREE.Vector2();
  const mirrorCamera = new THREE.PerspectiveCamera();
  const reflectorPlane = new THREE.Plane();
  const normal = new THREE.Vector3(0, 1, 0);
  const reflectorWorldPosition = new THREE.Vector3(crossing.x, crossing.waterY, crossing.z);
  const cameraWorldPosition = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3(0, 0, -1);
  const clipPlane = new THREE.Vector4();
  const view = new THREE.Vector3();
  const target = new THREE.Vector3();
  const qVec = new THREE.Vector4();
  const textureMatrix = new THREE.Matrix4();

  const waterGeo = track(new THREE.PlaneGeometry(crossing.halfWidth * 2.0, crossing.halfLength * 2.15, 24, 24));
  waterGeo.rotateX(-Math.PI / 2);

  mdxTex.waterNormal.repeat.set(3, 2);
  const waterMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        tReflection: { value: reflectionRT.texture },
        uTexMatrix: { value: textureMatrix },
        tNormal: { value: mdxTex.waterNormal },
        uTime: sharedUniforms.uTime,
        uSunDir: sharedUniforms.uSunDir,
        uHasRealRefl: { value: 1.0 },
      },
      vertexShader: `
        uniform mat4 uTexMatrix;
        varying vec4 vReflUv;
        varying vec3 vWorldPos;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vReflUv = uTexMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform sampler2D tReflection;
        uniform sampler2D tNormal;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uHasRealRefl;
        varying vec4 vReflUv;
        varying vec3 vWorldPos;
        varying vec2 vUv;

        void main() {
          // Soft organic edge fade along upstream/downstream banks so water melts into dark wet sand!
          vec2 edgeCoord = abs(vUv * 2.0 - 1.0);
          float bankWarp = sin(vWorldPos.x * 0.24 + 0.7) * 0.06 + cos(vWorldPos.x * 0.58) * 0.03;
          float streamAlpha = (1.0 - smoothstep(0.68, 0.99, edgeCoord.y + bankWarp))
                            * (1.0 - smoothstep(0.84, 1.0, edgeCoord.x));
          if (streamAlpha <= 0.008) discard;

          // Subtle calm multi-directional flowing ripples (keeps mirror image razor sharp!)
          vec2 uvA = vWorldPos.xz * 0.085 + vec2(uTime * 0.022, uTime * 0.006);
          vec2 uvB = vWorldPos.xz * 0.145 + vec2(-uTime * 0.015, uTime * 0.018);
          vec3 nA = texture2D(tNormal, uvA).rgb * 2.0 - 1.0;
          vec3 nB = texture2D(tNormal, uvB).rgb * 2.0 - 1.0;
          vec3 N = normalize(vec3((nA.x + nB.x) * 0.042, 1.0, (nA.y + nB.y) * 0.042));

          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          float inv = 1.0 - ndotv;
          // Physical Fresnel tuned for mirror-like grazing reflection while transparent looking straight down!
          float fresnel = clamp(0.08 + 0.88 * inv * inv * inv, 0.08, 0.96);

          // Sample real planar mirror reflection distorted gently by calm surface ripples
          vec4 projUv = vReflUv;
          projUv.xy += N.xz * projUv.w * 0.042;
          vec3 reflCol = texture2DProj(tReflection, projUv).rgb;

          // Smooth Rayleigh/Mie analytical fallback if camera is far away from crossing (linear HDR!)
          vec3 R = reflect(-V, N);
          vec3 L = normalize(uSunDir);
          vec3 skyRefl = mix(vec3(0.80, 0.37, 0.14), vec3(0.11, 0.30, 0.50), smoothstep(0.02, 0.48, max(0.0, R.y)));
          float sunRefl = max(0.0, dot(R, L));
          float sr2 = sunRefl * sunRefl;
          skyRefl += vec3(0.95, 0.55, 0.24) * (sr2 * sr2 * 0.35);
          reflCol = mix(skyRefl, reflCol, uHasRealRefl);

          // ONLY cool blue-green tint in the entire warm orange canyon! (linear HDR!)
          vec3 coolTint = vec3(0.024, 0.22, 0.28);
          float centerDepth = 1.0 - smoothstep(0.0, 0.82, edgeCoord.y);
          vec3 tintedRefl = mix(reflCol, coolTint * (0.72 + 0.85 * clamp(reflCol.b, 0.0, 1.4)), 0.32);

          // Golden-hour sun specular glint dancing across ripples
          vec3 H = normalize(L + V);
          float spec = pow(max(0.0, dot(N, H)), 190.0) * 1.45;
          float sheen = pow(max(0.0, dot(N, H)), 24.0) * 0.16;
          vec3 sunSparkle = vec3(1.0, 0.68, 0.36) * (spec + sheen);

          // Micro foam whisper right along shoreline shallow edge
          float shoreLine = smoothstep(0.76, 0.91, edgeCoord.y + bankWarp) * (1.0 - smoothstep(0.92, 0.99, edgeCoord.y + bankWarp));
          vec3 foamCol = vec3(0.72, 0.56, 0.42) * shoreLine * 0.14;

          // Clear shallow water reveals bed & caustics when viewed steeply; mirror dominates at racing angle!
          vec3 outCol = mix(coolTint, tintedRefl, 0.58 + fresnel * 0.40) + sunSparkle + foamCol;
          float outAlpha = clamp(streamAlpha * (0.28 + fresnel * 0.64 + centerDepth * 0.12), 0.0, 0.95);
          gl_FragColor = vec4(outCol, outAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
    })
  );

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.set(crossing.x, crossing.waterY, crossing.z);
  waterMesh.renderOrder = 3;

  let isReflecting = false;
  let reflFrameCount = 0;
  let hasInitialRefl = false;
  let lastReflMs = 0;
  const lastReflCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
  const savedShaftVis: boolean[] = [];
  const savedWispVis: boolean[] = [];
  const savedOuterVis: boolean[] = [];
  const savedExtPoints: THREE.Object3D[] = [];
  const savedExtPointsVis: boolean[] = [];
  let contactShadowsRef: THREE.Object3D | null = null;
  let scrubMeshRef: THREE.Object3D | null = null;
  waterMesh.onBeforeRender = (renderer, scn, cam) => {
    if (isReflecting || !(cam instanceof THREE.PerspectiveCamera)) return;
    reflectorWorldPosition.setFromMatrixPosition(waterMesh.matrixWorld);
    cameraWorldPosition.setFromMatrixPosition(cam.matrixWorld);
    const dist = cameraWorldPosition.distanceTo(reflectorWorldPosition);
    if (dist > 225) {
      waterMat.uniforms.uHasRealRefl.value = 0.0;
      return;
    }
    // Smooth distance fade between 195m and 225m so mirror never pops!
    waterMat.uniforms.uHasRealRefl.value = 1.0 - Math.max(0, Math.min(1, (dist - 195) / 30));

    normal.set(0, 1, 0);
    view.subVectors(reflectorWorldPosition, cameraWorldPosition);
    if (view.dot(normal) > 0) return; // Camera below water plane

    // Throttle secondary mirror pass with min wall-clock interval (breaks camJumped FPS death spiral!)
    const nowMs = performance.now();
    const teleported = cameraWorldPosition.distanceToSquared(lastReflCamPos) > 900; // >30m jump/reset
    const reflCadence = isLight ? (dist < 45 ? 3 : dist < 90 ? 4 : 6) : dist < 70 ? 2 : 3;
    reflFrameCount++;
    if (
      hasInitialRefl &&
      !teleported &&
      (nowMs - lastReflMs < 24 || reflFrameCount % reflCadence !== 0)
    ) {
      return;
    }
    hasInitialRefl = true;
    lastReflMs = nowMs;
    lastReflCamPos.copy(cameraWorldPosition);

    view.reflect(normal).negate().add(reflectorWorldPosition);

    rotationMatrix.extractRotation(cam.matrixWorld);
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);

    target.subVectors(reflectorWorldPosition, lookAtPosition).reflect(normal).negate().add(reflectorWorldPosition);

    mirrorCamera.position.copy(view);
    mirrorCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(normal);
    mirrorCamera.lookAt(target);
    mirrorCamera.far = cam.far;
    mirrorCamera.fov = cam.fov;
    mirrorCamera.aspect = cam.aspect;
    mirrorCamera.updateMatrixWorld();
    mirrorCamera.projectionMatrix.copy(cam.projectionMatrix);

    // Build projective texture matrix mapping water mesh local position -> reflected UV
    textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    textureMatrix.multiply(mirrorCamera.projectionMatrix);
    textureMatrix.multiply(mirrorCamera.matrixWorldInverse);
    textureMatrix.multiply(waterMesh.matrixWorld);

    // Oblique near-plane clipping (prevents sunken rocks / riverbed below waterY leaking into reflection!)
    reflectorPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
    reflectorPlane.applyMatrix4(mirrorCamera.matrixWorldInverse);
    clipPlane.set(reflectorPlane.normal.x, reflectorPlane.normal.y, reflectorPlane.normal.z, reflectorPlane.constant);

    const proj = mirrorCamera.projectionMatrix;
    qVec.x = (Math.sign(clipPlane.x) + proj.elements[8]) / proj.elements[0];
    qVec.y = (Math.sign(clipPlane.y) + proj.elements[9]) / proj.elements[5];
    qVec.z = -1.0;
    qVec.w = (1.0 + proj.elements[10]) / proj.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(qVec));
    proj.elements[2] = clipPlane.x;
    proj.elements[6] = clipPlane.y;
    proj.elements[10] = clipPlane.z + 1.0 - 0.003;
    proj.elements[14] = clipPlane.w;

    // Render lean mirror scene (sky + canyon cliffs + hero mesas + red flags + gantry + cars only!)
    // Temporarily hides additive shafts, dust wisps, motes, contact shadows, and external particle Points.
    isReflecting = true;
    const prevRT = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevShadow = renderer.shadowMap.autoUpdate;
    const prevMotes = motes.visible;
    const prevBase = basePlane.visible;
    const prevContact = contactShadowsRef ? contactShadowsRef.visible : false;
    const prevScrub = scrubMeshRef ? scrubMeshRef.visible : false;
    for (let i = 0; i < shaftMeshes.length; i++) {
      savedShaftVis[i] = shaftMeshes[i].visible;
      shaftMeshes[i].visible = false;
    }
    for (let i = 0; i < wisps.length; i++) {
      savedWispVis[i] = wisps[i].mesh.visible;
      wisps[i].mesh.visible = false;
    }
    for (let i = 0; i < distantOuterRings.length; i++) {
      savedOuterVis[i] = distantOuterRings[i].visible;
      distantOuterRings[i].visible = false;
    }
    savedExtPoints.length = 0;
    savedExtPointsVis.length = 0;
    for (let i = 0; i < scn.children.length; i++) {
      const ch = scn.children[i];
      if (ch instanceof THREE.Points) {
        savedExtPoints.push(ch);
        savedExtPointsVis.push(ch.visible);
        ch.visible = false;
      }
    }
    waterMesh.visible = false;
    motes.visible = false;
    basePlane.visible = false;
    if (contactShadowsRef) contactShadowsRef.visible = false;
    if (scrubMeshRef) scrubMeshRef.visible = false;
    try {
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(reflectionRT);
      renderer.state.buffers.depth.setMask(true);
      renderer.clear();
      renderer.render(scn, mirrorCamera);
    } finally {
      waterMesh.visible = true;
      motes.visible = prevMotes;
      basePlane.visible = prevBase;
      if (contactShadowsRef) contactShadowsRef.visible = prevContact;
      if (scrubMeshRef) scrubMeshRef.visible = prevScrub;
      for (let i = 0; i < shaftMeshes.length; i++) shaftMeshes[i].visible = savedShaftVis[i];
      for (let i = 0; i < wisps.length; i++) wisps[i].mesh.visible = savedWispVis[i];
      for (let i = 0; i < distantOuterRings.length; i++) distantOuterRings[i].visible = savedOuterVis[i];
      for (let i = 0; i < savedExtPoints.length; i++) savedExtPoints[i].visible = savedExtPointsVis[i];
      renderer.xr.enabled = prevXr;
      renderer.shadowMap.autoUpdate = prevShadow;
      renderer.setRenderTarget(prevRT);
      isReflecting = false;
    }
  };
  worldRoot.add(waterMesh);

  // ── 7. Tattered Red Flags on Tall Thin Poles (Glowing Translucent Backlit Lanterns!) ──
  const flagPlacements: Array<{ x: number; y: number; z: number; poleH: number; leanX: number; leanZ: number; yaw: number; phase: number }> = [];
  for (let i = 0; i < n; i += 6) {
    const smp = circuit.samples[i];
    if (smp.isGap) continue;
    const nearStream = Math.abs(smp.position.z - crossing.z) < 42 && Math.abs(smp.position.x) < 40;
    const nearStart = Math.abs(smp.position.z) < 60 && Math.abs(smp.position.x) < 40;
    // Extra dense dramatic flag avenue framing the start line & water crossing!
    if (!nearStream && !nearStart && i % 12 !== 0) continue;

    for (const side of [-1, 1]) {
      const dist = smp.halfWidth + 5.2 + rng() * 2.2;
      const fx = smp.position.x + smp.right.x * side * dist;
      const fz = smp.position.z + smp.right.z * side * dist;
      const fy = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth;
      // Blow flags gently across/down canyon along wind vector (-X, -Z) so backlit red cloth faces camera nicely!
      flagPlacements.push({
        x: fx,
        y: fy,
        z: fz,
        poleH: 5.2 + rng() * 2.1,
        leanX: (rng() - 0.5) * 0.08,
        leanZ: (rng() - 0.5) * 0.08,
        yaw: -0.45 + (rng() - 0.5) * 0.35, // Angled nicely toward wind & low sun!
        phase: rng() * Math.PI * 2,
      });
    }
  }

  // Tall thin weathered iron poles (1 instanced draw call, calibrated metallic PBR!)
  const poleGeo = track(new THREE.CylinderGeometry(0.045, 0.068, 1.0, 6));
  poleGeo.translate(0, 0.5, 0);
  const poleMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x62402d,
      map: mdxTex.rustedIron,
      roughness: 0.38,
      metalness: 0.70,
      envMapIntensity: 0.80,
    })
  );
  const poleInst = track(new THREE.InstancedMesh(poleGeo, poleMat, flagPlacements.length));

  // Build single batched BufferGeometry of ALL tattered flags with GPU wind wave & backlit translucency!
  const flagSegX = 8;
  const flagSegY = 4;
  const flagW = 3.2;
  const flagH = 1.62;
  const vPerFlag = (flagSegX + 1) * (flagSegY + 1);
  const iPerFlag = flagSegX * flagSegY * 6;
  const totalFlags = flagPlacements.length;

  const fPos = new Float32Array(totalFlags * vPerFlag * 3);
  const fNorm = new Float32Array(totalFlags * vPerFlag * 3);
  const fUv = new Float32Array(totalFlags * vPerFlag * 2);
  const fPhase = new Float32Array(totalFlags * vPerFlag);
  const fAnchor = new Float32Array(totalFlags * vPerFlag * 3);
  const fIdx = new Uint32Array(totalFlags * iPerFlag);

  const dPole = new THREE.Object3D();
  const rotMat = new THREE.Matrix4();
  const localP = new THREE.Vector3();

  for (let fi = 0; fi < totalFlags; fi++) {
    const fp = flagPlacements[fi];
    dPole.position.set(fp.x, fp.y - 0.35, fp.z);
    dPole.rotation.set(fp.leanX, fp.yaw, fp.leanZ);
    dPole.scale.set(1, fp.poleH + 0.35, 1);
    dPole.updateMatrix();
    poleInst.setMatrixAt(fi, dPole.matrix);

    const topX = fp.x + Math.sin(fp.leanZ) * -fp.poleH;
    const topY = fp.y + fp.poleH - 0.12;
    const topZ = fp.z + Math.sin(fp.leanX) * fp.poleH;

    rotMat.makeRotationY(fp.yaw);
    const vBase = fi * vPerFlag;
    for (let y = 0; y <= flagSegY; y++) {
      const v = y / flagSegY;
      for (let x = 0; x <= flagSegX; x++) {
        const u = x / flagSegX;
        const lv = vBase + y * (flagSegX + 1) + x;
        localP.set(u * flagW, (v - 0.5) * flagH - flagH * 0.45, 0).applyMatrix4(rotMat);
        fPos[lv * 3] = topX + localP.x;
        fPos[lv * 3 + 1] = topY + localP.y;
        fPos[lv * 3 + 2] = topZ + localP.z;

        const nTmp = new THREE.Vector3(0, 0, 1).applyMatrix4(rotMat);
        fNorm[lv * 3] = nTmp.x;
        fNorm[lv * 3 + 1] = nTmp.y;
        fNorm[lv * 3 + 2] = nTmp.z;

        fUv[lv * 2] = u;
        fUv[lv * 2 + 1] = v;
        fPhase[lv] = fp.phase;
        fAnchor[lv * 3] = Math.sin(fp.yaw + Math.PI * 0.5);
        fAnchor[lv * 3 + 1] = 0;
        fAnchor[lv * 3 + 2] = Math.cos(fp.yaw + Math.PI * 0.5);
      }
    }

    const iBase = fi * iPerFlag;
    let ptr = 0;
    for (let y = 0; y < flagSegY; y++) {
      for (let x = 0; x < flagSegX; x++) {
        const a = vBase + y * (flagSegX + 1) + x;
        const b = a + 1;
        const c = a + (flagSegX + 1);
        const d = c + 1;
        fIdx[iBase + ptr++] = a;
        fIdx[iBase + ptr++] = b;
        fIdx[iBase + ptr++] = c;
        fIdx[iBase + ptr++] = b;
        fIdx[iBase + ptr++] = d;
        fIdx[iBase + ptr++] = c;
      }
    }
  }
  poleInst.instanceMatrix.needsUpdate = true;
  poleInst.castShadow = true;
  poleInst.computeBoundingSphere();
  worldRoot.add(poleInst);

  const flagGeo = track(new THREE.BufferGeometry());
  flagGeo.setAttribute('position', new THREE.BufferAttribute(fPos, 3));
  flagGeo.setAttribute('normal', new THREE.BufferAttribute(fNorm, 3));
  flagGeo.setAttribute('uv', new THREE.BufferAttribute(fUv, 2));
  flagGeo.setAttribute('aPhase', new THREE.BufferAttribute(fPhase, 1));
  flagGeo.setAttribute('aWaveDir', new THREE.BufferAttribute(fAnchor, 3));
  flagGeo.setIndex(new THREE.BufferAttribute(fIdx, 1));

  // Translucent sun-backlit flag lantern shader (vivid crimson Subsurface Scattering + GI + Height Fog!)
  const flagMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        tMap: { value: mdxTex.flagAlbedo },
        tAlpha: { value: mdxTex.flagAlpha },
        uTime: sharedUniforms.uTime,
        uSunDir: sharedUniforms.uSunDir,
        uWaterY: sharedUniforms.uWaterY,
        uFogColor: sharedUniforms.uFogColorLin,
        uFogDensity: sharedUniforms.uFogDensity,
      },
      vertexShader: `
        attribute float aPhase;
        attribute vec3 aWaveDir;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vFold;
        void main() {
          vUv = uv;
          float flutterMask = pow(uv.x, 1.35);
          float waveA = sin(uv.x * 7.8 - uTime * 6.4 + aPhase + uv.y * 1.4);
          float waveB = cos(uv.x * 13.5 - uTime * 10.2 + aPhase * 1.7) * 0.35;
          float disp = (waveA + waveB) * 0.34 * flutterMask;
          vec3 p = position + aWaveDir * disp;
          p.y += sin(uv.x * 5.2 - uTime * 4.8 + aPhase) * 0.10 * flutterMask;

          // Approximate perturbed cloth normal for sunlit shading & translucent folds
          float dWave = cos(uv.x * 7.8 - uTime * 6.4 + aPhase) * 0.55 * flutterMask;
          vNormalW = normalize(normal + vec3(dWave * 0.6, 0.08 * waveB, -dWave * 0.4));
          vFold = waveA;
          vWorldPos = (modelMatrix * vec4(p, 1.0)).xyz;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tMap;
        uniform sampler2D tAlpha;
        uniform vec3 uSunDir;
        uniform float uWaterY;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vFold;
        ${MDX_WORLD_LIGHT_GLSL}
        void main() {
          float alpha = texture2D(tAlpha, vUv).r;
          if (alpha < 0.42) discard;

          // Decode sRGB flag cloth albedo to linear HDR so crimson stays deep & punchy!
          vec3 albedo = pow(max(texture2D(tMap, vUv).rgb, vec3(0.0)), vec3(2.2));
          vec3 N = normalize(gl_FrontFacing ? vNormalW : -vNormalW);
          vec3 L = normalize(uSunDir);
          vec3 V = normalize(cameraPosition - vWorldPos);

          // Rich crimson-red front diffuse + warm canyon bounce GI fill
          float diff = max(0.0, dot(N, L));
          vec3 col = albedo * (0.26 + diff * 1.08) + mdxCanyonGI(N, albedo);

          // HERO DETAIL: Translucent crimson/red-orange Subsurface Scattering lantern glow!
          float viewThrough = pow(clamp(dot(V, -L), 0.0, 1.0), 1.65);
          float backWrap = clamp(dot(-N, L) * 0.62 + 0.38, 0.0, 1.0);
          float edgeWear = 0.52 + 0.48 * vUv.x + 0.22 * (vFold * 0.5 + 0.5);
          float sss = (0.34 + viewThrough * 1.15) * backWrap * edgeWear;
          vec3 lanternGlow = vec3(1.28, 0.145, 0.015) * sss;
          // Warm sun-edge scatter crest along flapping folds
          float crest = smoothstep(0.35, 1.0, vFold) * (0.35 + 0.65 * diff);
          col += lanternGlow + vec3(0.65, 0.18, 0.04) * crest * 0.22;

          // Height fog + warm canyon exponential dust fog (linear HDR before ACES!)
          float hFog = mdxHeightFogFactor(vWorldPos, cameraPosition, uWaterY);
          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
          col = mix(col, uFogColor, clamp(max(hFog, fogFactor), 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.DoubleSide,
    })
  );
  const flagsMesh = new THREE.Mesh(flagGeo, flagMat);
  flagsMesh.frustumCulled = false;
  worldRoot.add(flagsMesh);

  // ── 8. Volumetric Golden Light Shafts Cutting Through Canyon Gaps + Suspended Dust Motes ──
  const shaftCount = isLight ? 3 : 6;
  const shaftGeo = track(new THREE.PlaneGeometry(30, 118));
  const shaftMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: sharedUniforms.uTime,
        uTex: { value: mdxTex.dustWisp },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform sampler2D uTex;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          // Soft edges across width and top/bottom so zero hard card edges show!
          float across = sin(vUv.x * 3.14159);
          across = pow(max(0.0, across), 2.1);
          float along = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.38, vUv.y);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float viewFade = pow(abs(dot(normalize(vNormalW), V)), 0.75);
          float drift = texture2D(uTex, vec2(vUv.x * 0.9 + uTime * 0.015, vUv.y * 0.8 - uTime * 0.008)).a;
          float beam = across * along * viewFade * (0.48 + 0.52 * drift);
          float distFade = smoothstep(22.0, 56.0, length(cameraPosition - vWorldPos))
                         * (1.0 - smoothstep(240.0, 480.0, length(cameraPosition - vWorldPos)));
          float a = beam * distFade * 0.07;
          if (a < 0.002) discard;
          vec3 gold = vec3(1.0, 0.78, 0.48);
          gl_FragColor = vec4(gold * a, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );

  const shaftMeshes: THREE.Mesh[] = [];
  const shaftSpots = [0.03, 0.07, 0.25, 0.48, 0.72, 0.90];
  for (let i = 0; i < Math.min(shaftCount, shaftSpots.length); i++) {
    const smp = circuit.getSampleAtS(circuit.totalLength * shaftSpots[i]);
    const shaft = new THREE.Mesh(shaftGeo, shaftMat);
    shaft.position.set(smp.position.x + sunDirVec.x * 18, smp.position.y + 38, smp.position.z + sunDirVec.z * 18);
    // Tilt diagonally right along golden sun vector
    shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sunDirVec);
    shaft.rotateY(i * 0.45);
    shaft.renderOrder = 4;
    worldRoot.add(shaft);
    shaftMeshes.push(shaft);
  }

  // Distant horizon dust haze only (removed distracting foreground white bokeh dots across viewport!)
  const motes = new THREE.Group();
  motes.visible = false;
  worldRoot.add(motes);

  // Low drifting canyon dust wisps hovering just above the packed-dirt floor
  const wispGeo = track(new THREE.PlaneGeometry(24, 9));
  const wispMat = track(
    new THREE.MeshBasicMaterial({
      map: mdxTex.dustWisp,
      color: 0xe3a870,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const wisps: Array<{ mesh: THREE.Mesh; bx: number; by: number; bz: number; speed: number; phase: number }> = [];
  const wispCount = isLight ? 6 : 14;
  for (let i = 0; i < wispCount; i++) {
    const smp = circuit.getSampleAtS((i / wispCount) * circuit.totalLength);
    const m = new THREE.Mesh(wispGeo, wispMat);
    const sideOff = (rng() - 0.5) * smp.halfWidth * 1.4;
    const bx = smp.position.x + smp.right.x * sideOff;
    const by = smp.position.y + 2.6 + rng() * 2.5;
    const bz = smp.position.z + smp.right.z * sideOff;
    m.position.set(bx, by, bz);
    worldRoot.add(m);
    wisps.push({ mesh: m, bx, by, bz, speed: 0.16 + rng() * 0.22, phase: rng() * Math.PI * 2 });
  }

  // ── 9. Architectural Truss Start/Finish Gantry, Speed Markers, Guardrails, Tire Barriers & Sponsors! ──
  const steelMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x26292e,
      roughness: 0.58,
      metalness: 0.72,
      envMapIntensity: 0.78,
    })
  );
  const concreteMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x9c8b78,
      roughness: 0.9,
      metalness: 0.05,
    })
  );
  const rustMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xb67652,
      map: mdxTex.rustedIron,
      roughness: 0.46,
      metalness: 0.45,
      envMapIntensity: 0.82,
    })
  );

  // Dynamic countdown light pod meshes (5 F1/GT lamps wired to game countdown!)
  const countdownBulbMats: THREE.MeshStandardMaterial[] = [];
  const pennantMeshes: THREE.Mesh[] = [];
  const gantryPostWorld: Array<{ x: number; y: number; z: number }> = [];

  {
    const s0 = circuit.samples[0];
    const gantry = new THREE.Group();
    gantry.position.set(s0.position.x, s0.position.y, s0.position.z);
    gantry.rotation.y = Math.atan2(-s0.tangent.x, -s0.tangent.z);

    const span = s0.halfWidth + 6.5;
    const h = 11.4;
    const chordGeo = track(new THREE.BoxGeometry(0.32, h, 0.32));
    const braceGeo = track(new THREE.BoxGeometry(0.14, 2.35, 0.14));
    const footingGeo = track(new THREE.BoxGeometry(2.6, 1.35, 2.6));

    // Twin open-lattice steel scaffolding towers + concrete footings
    for (const side of [-1, 1]) {
      const tx = side * span;
      const foot = new THREE.Mesh(footingGeo, concreteMat);
      foot.position.set(tx, 0.55, 0);
      foot.receiveShadow = true;
      gantry.add(foot);

      for (const ox of [-0.65, 0.65]) {
        for (const oz of [-0.65, 0.65]) {
          const chord = new THREE.Mesh(chordGeo, steelMat);
          chord.position.set(tx + ox, h * 0.5 + 0.5, oz);
          chord.castShadow = !isLight;
          gantry.add(chord);
        }
      }
      // Diagonal tower X-bracing bays
      for (let bay = 0; bay < 5; bay++) {
        const by = 1.6 + bay * 2.0;
        for (const zf of [-0.65, 0.65]) {
          const d1 = new THREE.Mesh(braceGeo, steelMat);
          d1.position.set(tx, by, zf);
          d1.rotation.z = 0.68;
          gantry.add(d1);
          const d2 = new THREE.Mesh(braceGeo, steelMat);
          d2.position.set(tx, by, zf);
          d2.rotation.z = -0.68;
          gantry.add(d2);
        }
      }
      // Flapping tall cloth vertical race pennant on outer tower flank
      const penGeo = track(new THREE.PlaneGeometry(1.5, 5.2, 2, 6));
      const penMat = track(
        new THREE.MeshStandardMaterial({
          color: side < 0 ? 0x17b2c4 : 0xe8f4f6,
          roughness: 0.78,
          side: THREE.DoubleSide,
        })
      );
      const pen = new THREE.Mesh(penGeo, penMat);
      pen.position.set(tx + side * 1.45, 7.6, 0);
      gantry.add(pen);
      pennantMeshes.push(pen);

      const px = s0.position.x + s0.right.x * side * span;
      const pz = s0.position.z + s0.right.z * side * span;
      gantryPostWorld.push({ x: px, y: s0.position.y + 0.05, z: pz });
      registerCollider(px, pz, 1.25, s0.position.y - 1, s0.position.y + h, 'pillar', true);
    }

    // Overhead deep box-truss bridge (upper + lower chords + diagonal web)
    const bridgeLen = span * 2 + 2.6;
    const hChordGeo = track(new THREE.BoxGeometry(bridgeLen, 0.34, 0.34));
    for (const oy of [9.6, 11.2]) {
      for (const oz of [-0.72, 0.72]) {
        const hc = new THREE.Mesh(hChordGeo, steelMat);
        hc.position.set(0, oy, oz);
        hc.castShadow = !isLight;
        gantry.add(hc);
      }
    }
    const diagLen = Math.hypot(2.2, 1.6);
    const webGeo = track(new THREE.BoxGeometry(0.14, diagLen, 0.14));
    const webCount = Math.floor(bridgeLen / 2.2);
    for (let w = 0; w < webCount; w++) {
      const wx = -bridgeLen * 0.5 + 1.1 + w * 2.2;
      const sign = w % 2 === 0 ? 1 : -1;
      for (const oz of [-0.72, 0.72]) {
        const strut = new THREE.Mesh(webGeo, steelMat);
        strut.position.set(wx, 10.4, oz);
        strut.rotation.z = sign * 0.92;
        gantry.add(strut);
      }
    }

    // High-res 2048x384 Horizon Festival overhead banner (bold readable APEX + crisp teal wings!)
    const bannerTexCanvas = document.createElement('canvas');
    bannerTexCanvas.width = 2048;
    bannerTexCanvas.height = 384;
    const bctx = bannerTexCanvas.getContext('2d')!;
    bctx.fillStyle = '#141b22';
    bctx.fillRect(0, 0, 2048, 384);
    bctx.fillStyle = '#1ac2d6';
    bctx.fillRect(0, 0, 2048, 32);
    bctx.fillRect(0, 352, 2048, 32);
    bctx.fillRect(28, 32, 520, 320);
    bctx.fillRect(1500, 32, 520, 320);
    bctx.fillStyle = '#0c1820';
    bctx.font = '900 72px sans-serif';
    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    bctx.fillText('HORIZON', 288, 148);
    bctx.fillText('FESTIVAL', 288, 240);
    bctx.fillText('CANYON', 1760, 148);
    bctx.fillText('APEX GP', 1760, 240);
    bctx.fillStyle = '#f8fbfc';
    bctx.font = '900 208px sans-serif';
    bctx.fillText('APEX', 1024, 198);
    const gantryBannerTex = track(new THREE.CanvasTexture(bannerTexCanvas));
    gantryBannerTex.colorSpace = THREE.SRGBColorSpace;
    gantryBannerTex.anisotropy = 4;
    const boardGeo = track(new THREE.BoxGeometry(22.0, 2.75, 0.28));
    const boardMat = track(
      new THREE.MeshStandardMaterial({
        map: gantryBannerTex,
        emissive: 0x0b161a,
        emissiveIntensity: 0.06,
        roughness: 0.56,
        metalness: 0.22,
      })
    );
    const boardFront = new THREE.Mesh(boardGeo, boardMat);
    boardFront.position.set(0, 10.4, 0.88);
    gantry.add(boardFront);
    const boardBack = new THREE.Mesh(boardGeo, boardMat);
    boardBack.position.set(0, 10.4, -0.88);
    gantry.add(boardBack);

    // Overhead twin floodlight fixtures illuminating the starting grid
    const lampHousingGeo = track(new THREE.BoxGeometry(1.8, 0.42, 0.65));
    const lampLensGeo = track(new THREE.PlaneGeometry(1.5, 0.36));
    const lampLensMat = track(
      new THREE.MeshBasicMaterial({ color: 0xfff0cc })
    );
    for (const lx of [-8.2, -3.5, 3.5, 8.2]) {
      const hsg = new THREE.Mesh(lampHousingGeo, steelMat);
      hsg.position.set(lx, 11.7, 0.55);
      hsg.rotation.x = 0.35;
      gantry.add(hsg);
      const lens = new THREE.Mesh(lampLensGeo, lampLensMat);
      lens.position.set(lx, 11.5, 0.86);
      lens.rotation.x = 0.85;
      gantry.add(lens);
    }

    // 5-Lamp Start/Finish Countdown Light Pod (facing both directions!)
    const podHousing = new THREE.Mesh(
      track(new THREE.BoxGeometry(7.2, 1.35, 1.05)),
      track(new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.45, metalness: 0.55 }))
    );
    podHousing.position.set(0, 8.35, 0);
    gantry.add(podHousing);

    const bulbGeo = track(new THREE.CircleGeometry(0.42, 20));
    for (let b = 0; b < 5; b++) {
      const bm = track(
        new THREE.MeshStandardMaterial({
          color: 0x2a1414,
          emissive: 0xff2b1e,
          emissiveIntensity: 0.0,
          roughness: 0.25,
        })
      );
      countdownBulbMats.push(bm);
      const bx = -2.4 + b * 1.2;
      const fBulb = new THREE.Mesh(bulbGeo, bm);
      fBulb.position.set(bx, 8.35, 0.56);
      gantry.add(fBulb);
      const bBulb = new THREE.Mesh(bulbGeo, bm);
      bBulb.position.set(bx, 8.35, -0.56);
      bBulb.rotation.y = Math.PI;
      gantry.add(bBulb);
    }

    // Step 05: Dual LED Race Timing & Telemetry Boards flanking the 5-lamp countdown pod!
    const ledLeftTex = track(makeLedBoardTex('LAP RECORD', '01:08.42', '#1ac2d6'));
    const ledRightTex = track(makeLedBoardTex('HEAT 01', '6 RACERS', '#f2a824'));
    const ledGeo = track(new THREE.BoxGeometry(4.2, 1.08, 0.24));
    for (const [lx, tex] of [[-6.8, ledLeftTex], [6.8, ledRightTex]] as const) {
      const lm = track(new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.65, roughness: 0.35 }));
      const led = new THREE.Mesh(ledGeo, lm);
      led.position.set(lx, 8.45, 0.56);
      gantry.add(led);
    }

    worldRoot.add(gantry);
  }

  // Batched roadside speed-marker posts (both shoulders every ~24m — 80% of speed sensation!)
  {
    const postGeo = track(new THREE.BoxGeometry(0.24, 1.55, 0.14));
    const capGeo = track(new THREE.BoxGeometry(0.26, 0.34, 0.16));
    const postMat = track(new THREE.MeshStandardMaterial({ color: 0xded9cf, roughness: 0.65, metalness: 0.15 }));
    const capMat = track(new THREE.MeshBasicMaterial({ color: 0xff9a28 }));
    const postCoords: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    const stepIdx = Math.max(4, Math.round(n / 110));
    for (let i = 4; i < n - 4; i += stepIdx) {
      const smp = circuit.samples[i];
      if (smp.isGap) continue;
      const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
      for (const side of [-1, 1]) {
        const off = smp.halfWidth + 5.2;
        const x = smp.position.x + smp.right.x * side * off;
        const z = smp.position.z + smp.right.z * side * off;
        const y = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth;
        if (y < crossing.waterY + 0.15) continue;
        postCoords.push({ x, y, z, yaw });
      }
    }
    if (postCoords.length > 0) {
      const pInst = track(new THREE.InstancedMesh(postGeo, postMat, postCoords.length));
      const cInst = track(new THREE.InstancedMesh(capGeo, capMat, postCoords.length));
      const pd = new THREE.Object3D();
      for (let i = 0; i < postCoords.length; i++) {
        const pc = postCoords[i];
        pd.position.set(pc.x, pc.y + 0.72, pc.z);
        pd.rotation.set(0, pc.yaw, 0);
        pd.scale.setScalar(1);
        pd.updateMatrix();
        pInst.setMatrixAt(i, pd.matrix);
        pd.position.set(pc.x, pc.y + 1.24, pc.z);
        pd.updateMatrix();
        cInst.setMatrixAt(i, pd.matrix);
      }
      pInst.instanceMatrix.needsUpdate = true;
      cInst.instanceMatrix.needsUpdate = true;
      worldRoot.add(pInst, cInst);
    }
  }

  // Batched steel W-beam guardrails hugging outer curve shoulders!
  {
    const railGeo = track(new THREE.BoxGeometry(0.28, 0.56, 12.8));
    const railCoords: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    for (let i = 8; i < n - 8; i += 2) {
      const smp = circuit.samples[i];
      if (Math.abs(smp.curvature) < 0.00028 || smp.isGap) continue;
      const outerSide = smp.curvature > 0 ? -1 : 1;
      const off = smp.halfWidth + 6.4;
      const x = smp.position.x + smp.right.x * outerSide * off;
      const z = smp.position.z + smp.right.z * outerSide * off;
      const y = smp.position.y + Math.sin(smp.bankAngle) * outerSide * smp.halfWidth;
      if (y < crossing.waterY + 0.25) continue;
      railCoords.push({ x, y, z, yaw: Math.atan2(-smp.tangent.x, -smp.tangent.z) });
    }
    if (railCoords.length > 0) {
      const railInst = track(new THREE.InstancedMesh(railGeo, steelMat, railCoords.length));
      const rd = new THREE.Object3D();
      for (let i = 0; i < railCoords.length; i++) {
        const rc = railCoords[i];
        rd.position.set(rc.x, rc.y + 0.68, rc.z);
        rd.rotation.set(0, rc.yaw, 0);
        rd.scale.setScalar(1);
        rd.updateMatrix();
        railInst.setMatrixAt(i, rd.matrix);
      }
      railInst.instanceMatrix.needsUpdate = true;
      worldRoot.add(railInst);
    }
  }

  // Batched stacked red/white tire barriers hugging tight hairpins!
  {
    const tireGeo = track(new THREE.CylinderGeometry(0.68, 0.68, 0.92, 10));
    const redTireMat = track(new THREE.MeshStandardMaterial({ color: 0xcc2c1e, roughness: 0.78 }));
    const whtTireMat = track(new THREE.MeshStandardMaterial({ color: 0xe6e1d7, roughness: 0.78 }));
    const redPos: Array<{ x: number; y: number; z: number }> = [];
    const whtPos: Array<{ x: number; y: number; z: number }> = [];
    let toggle = 0;
    for (let i = 6; i < n - 6; i += 2) {
      const smp = circuit.samples[i];
      if (Math.abs(smp.curvature) < 0.00056 || smp.isGap) continue;
      const outerSide = smp.curvature > 0 ? -1 : 1;
      const off = smp.halfWidth + 5.4;
      const x = smp.position.x + smp.right.x * outerSide * off;
      const z = smp.position.z + smp.right.z * outerSide * off;
      const y = smp.position.y + Math.sin(smp.bankAngle) * outerSide * smp.halfWidth;
      if (toggle++ % 2 === 0) redPos.push({ x, y, z });
      else whtPos.push({ x, y, z });
    }
    const td = new THREE.Object3D();
    if (redPos.length > 0) {
      const ri = track(new THREE.InstancedMesh(tireGeo, redTireMat, redPos.length));
      for (let i = 0; i < redPos.length; i++) {
        td.position.set(redPos[i].x, redPos[i].y + 0.46, redPos[i].z);
        td.rotation.set(0, 0, 0);
        td.updateMatrix();
        ri.setMatrixAt(i, td.matrix);
      }
      ri.instanceMatrix.needsUpdate = true;
      worldRoot.add(ri);
    }
    if (whtPos.length > 0) {
      const wi = track(new THREE.InstancedMesh(tireGeo, whtTireMat, whtPos.length));
      for (let i = 0; i < whtPos.length; i++) {
        td.position.set(whtPos[i].x, whtPos[i].y + 0.46, whtPos[i].z);
        td.rotation.set(0, 0, 0);
        td.updateMatrix();
        wi.setMatrixAt(i, td.matrix);
      }
      wi.instanceMatrix.needsUpdate = true;
      worldRoot.add(wi);
    }
  }

  // Weathered motorsport sponsor billboards spaced rhythmically along straights!
  {
    const sponsorNames = ['APEX ZERO', 'NITRO CORP', 'REDLINE OIL', 'CANYON GP'];
    const sponsorColors = ['#f2c200', '#62d2d0', '#e3392b', '#efe6d4'];
    const boardGeo = track(new THREE.PlaneGeometry(7.6, 2.2));
    const poleGeo = track(new THREE.CylinderGeometry(0.11, 0.13, 3.0, 6));
    const sponsorMats = sponsorNames.map((label, idx) => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 148;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#14181e';
      ctx.fillRect(0, 0, 512, 148);
      ctx.fillStyle = sponsorColors[idx];
      ctx.fillRect(0, 0, 512, 14);
      ctx.fillRect(0, 134, 512, 14);
      ctx.fillStyle = '#f4f6f8';
      ctx.font = '900 58px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 256, 76);
      const tex = track(new THREE.CanvasTexture(c));
      tex.colorSpace = THREE.SRGBColorSpace;
      return track(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.65,
          metalness: 0.18,
          side: THREE.DoubleSide,
        })
      );
    });
    const spStep = Math.max(18, Math.round(n / 18));
    let spIdx = 0;
    for (let i = 10; i < n - 10; i += spStep) {
      const smp = circuit.samples[i];
      if (smp.isGap) continue;
      const side = spIdx % 2 === 0 ? -1 : 1;
      const off = smp.halfWidth + 7.6;
      const x = smp.position.x + smp.right.x * side * off;
      const z = smp.position.z + smp.right.z * side * off;
      const y = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth;
      if (y < crossing.waterY + 0.3) continue;
      const grp = new THREE.Group();
      grp.position.set(x, y, z);
      grp.lookAt(smp.position.x - smp.tangent.x * 24, y + 1.5, smp.position.z - smp.tangent.z * 24);
      const b = new THREE.Mesh(boardGeo, sponsorMats[spIdx % sponsorMats.length]);
      b.position.y = 2.6;
      grp.add(b);
      for (const px of [-2.8, 2.8]) {
        const p = new THREE.Mesh(poleGeo, steelMat);
        p.position.set(px, 1.4, -0.08);
        grp.add(p);
      }
      worldRoot.add(grp);
      spIdx++;
    }
  }

  // Batched retro-reflective corner chevron boards framing sharp canyon turns (tighter spacing!)
  const chevGeo = track(new THREE.PlaneGeometry(3.8, 2.8));
  const chevMat = track(
    new THREE.MeshStandardMaterial({
      map: mdxTex.chevronTex,
      emissive: 0xff8a18,
      emissiveMap: mdxTex.chevronTex,
      emissiveIntensity: 0.42,
      roughness: 0.72,
      side: THREE.DoubleSide,
    })
  );
  const chevStickGeo = track(new THREE.CylinderGeometry(0.1, 0.12, 2.2, 5));
  const chevPositions: Array<{ x: number; y: number; z: number; lx: number; lz: number }> = [];
  for (let i = 0; i < n; i += 5) {
    const smp = circuit.samples[i];
    if (Math.abs(smp.curvature) < 0.0042 || smp.isGap) continue;
    const outerSide = smp.curvature > 0 ? -1 : 1;
    const off = smp.halfWidth + 2.0;
    const x = smp.position.x + smp.right.x * outerSide * off;
    const z = smp.position.z + smp.right.z * outerSide * off;
    const y = smp.position.y + Math.sin(smp.bankAngle) * outerSide * smp.halfWidth;
    chevPositions.push({ x, y, z, lx: smp.position.x - smp.tangent.x * 16, lz: smp.position.z - smp.tangent.z * 16 });
  }
  if (chevPositions.length > 0) {
    const chevInst = track(new THREE.InstancedMesh(chevGeo, chevMat, chevPositions.length));
    const stickInst = track(new THREE.InstancedMesh(chevStickGeo, rustMat, chevPositions.length));
    const cDummy = new THREE.Object3D();
    for (let i = 0; i < chevPositions.length; i++) {
      const cp = chevPositions[i];
      cDummy.position.set(cp.x, cp.y + 2.1, cp.z);
      cDummy.lookAt(cp.lx, cp.y + 2.1, cp.lz);
      cDummy.scale.setScalar(1);
      cDummy.updateMatrix();
      chevInst.setMatrixAt(i, cDummy.matrix);
      cDummy.position.set(cp.x, cp.y + 0.9, cp.z);
      cDummy.rotation.set(0, 0, 0);
      cDummy.updateMatrix();
      stickInst.setMatrixAt(i, cDummy.matrix);
    }
    chevInst.instanceMatrix.needsUpdate = true;
    stickInst.instanceMatrix.needsUpdate = true;
    worldRoot.add(chevInst, stickInst);
  }

  // Warm amber-red rusted fuel-drum boost zones matching WorldHandles.boostZones (zero neon!)
  const boostZones: BoostZone[] = [];
  const drumGeo = track(new THREE.CylinderGeometry(0.45, 0.48, 1.25, 10));
  const drumMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xb83618,
      map: mdxTex.rustedIron,
      roughness: 0.40,
      metalness: 0.58,
      envMapIntensity: 0.78,
    })
  );
  const emberMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xff9438,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const ringGeo = track(new THREE.RingGeometry(1.4, 2.05, 24));
  ringGeo.rotateX(-Math.PI / 2);

  circuit.config.boostSpots.forEach((bs, idx) => {
    const smp = circuit.getSampleAtS(circuit.totalLength * bs.frac);
    const lat = bs.laneFrac * (smp.halfWidth - 2.6);
    const bx = smp.position.x + smp.right.x * lat;
    const by = smp.position.y + Math.sin(smp.bankAngle) * lat;
    const bz = smp.position.z + smp.right.z * lat;

    const grp = new THREE.Group();
    grp.position.set(bx, by, bz);

    const ring = new THREE.Mesh(ringGeo, emberMat);
    ring.position.y = 0.08;
    grp.add(ring);

    for (const dx of [-0.55, 0.55]) {
      const drum = new THREE.Mesh(drumGeo, drumMat);
      drum.position.set(dx, 0.68, 0);
      drum.castShadow = !isLight;
      grp.add(drum);
    }
    worldRoot.add(grp);
    boostZones.push({ id: `mdx_boost_${idx}`, x: bx, y: by, z: bz, cooldown: 0, mesh: grp });
  });

  // ── 10. Grounded Elongated Sun-Direction Contact Shadows (1 draw call — works on EVERY tier incl. smooth!) ──
  {
    const shadowTex = track(makeContactShadowTex());
    const shadowGeo = track(new THREE.PlaneGeometry(1, 1));
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = track(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -2,
      })
    );
    const shEntries: Array<{ x: number; y: number; z: number; sx: number; sz: number; yaw: number }> = [];
    const castYaw = Math.atan2(-sunDirVec.x, -sunDirVec.z);
    const castDx = -sunDirVec.x;
    const castDz = -sunDirVec.z;
    const castLen = Math.hypot(castDx, castDz) || 1;
    const dirX = castDx / castLen;
    const dirZ = castDz / castLen;

    for (let g = 0; g < 3; g++) {
      const list = boulderLists[g];
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        // Skip flat sunken river cobbles inside the water crossing
        if (it.sy < 0.32 || it.y < crossing.waterY - 0.1) continue;
        const rad = Math.max(it.sx, it.sz);
        const shift = it.sy * 0.55;
        shEntries.push({
          x: it.x + dirX * shift,
          y: it.y - it.sy * 0.24 + 0.06,
          z: it.z + dirZ * shift,
          sx: rad * 2.55,
          sz: rad * 2.55 + it.sy * 1.9,
          yaw: castYaw,
        });
      }
    }
    for (let i = 0; i < flagPlacements.length; i++) {
      const fp = flagPlacements[i];
      shEntries.push({
        x: fp.x + dirX * 1.75,
        y: fp.y + 0.05,
        z: fp.z + dirZ * 1.75,
        sx: 0.95,
        sz: 4.8,
        yaw: castYaw,
      });
    }
    for (let i = 0; i < gantryPostWorld.length; i++) {
      const gp = gantryPostWorld[i];
      shEntries.push({
        x: gp.x + dirX * 2.9,
        y: gp.y,
        z: gp.z + dirZ * 2.9,
        sx: 2.6,
        sz: 7.4,
        yaw: castYaw,
      });
    }

    if (shEntries.length > 0) {
      const shInst = track(new THREE.InstancedMesh(shadowGeo, shadowMat, shEntries.length));
      const sDummy = new THREE.Object3D();
      for (let i = 0; i < shEntries.length; i++) {
        const se = shEntries[i];
        sDummy.position.set(se.x, se.y, se.z);
        sDummy.rotation.set(0, se.yaw, 0);
        sDummy.scale.set(se.sx, 1, se.sz);
        sDummy.updateMatrix();
        shInst.setMatrixAt(i, sDummy.matrix);
      }
      shInst.instanceMatrix.needsUpdate = true;
      shInst.computeBoundingSphere();
      shInst.renderOrder = 1;
      worldRoot.add(shInst);
      contactShadowsRef = shInst;
    }
  }

  // ── 11. Step 11 Vegetation Wind Shader (1-draw-call sparse desert scrub STRICTLY outside road bounds!) ──
  {
    const scrubCount = isLight ? 88 : 190;
    const scrubGeo = track(buildDesertScrubGeometry());
    const scrubMat = track(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: sharedUniforms.uTime,
          uSunDir: sharedUniforms.uSunDir,
          uWaterY: sharedUniforms.uWaterY,
          uFogColor: sharedUniforms.uFogColorLin,
          uFogDensity: sharedUniforms.uFogDensity,
        },
        vertexShader: `
          uniform float uTime;
          varying float vH;
          varying vec3 vWorldPos;
          varying vec3 vNormW;
          void main() {
            vH = uv.y;
            vec4 instPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            float phase = instPos.x * 0.21 + instPos.z * 0.17;
            float gust = sin(uTime * 2.2 + phase) * 0.16 + sin(uTime * 4.7 + phase * 1.9) * 0.06;
            float sway = vH * vH;
            vec3 p = position;
            p.x += gust * sway;
            p.z += gust * 0.55 * sway;
            vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
            vWorldPos = wp.xyz;
            vNormW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          uniform float uWaterY;
          uniform vec3 uFogColor;
          uniform float uFogDensity;
          varying float vH;
          varying vec3 vWorldPos;
          varying vec3 vNormW;
          ${MDX_WORLD_LIGHT_GLSL}
          void main() {
            // Grounded dark umber base -> dry desert sage-ochre -> warm sunlit straw tips
            vec3 baseCol = vec3(0.09, 0.065, 0.032);
            vec3 tipCol = vec3(0.32, 0.24, 0.095);
            vec3 albedo = mix(baseCol, tipCol, smoothstep(0.08, 0.92, vH));
            vec3 N = normalize(gl_FrontFacing ? vNormW : -vNormW);
            vec3 L = normalize(uSunDir);
            vec3 V = normalize(cameraPosition - vWorldPos);
            float diff = 0.35 + 0.65 * max(0.0, dot(N, L));
            float trans = pow(clamp(dot(V, -L), 0.0, 1.0), 2.5) * vH * 0.42;
            vec3 col = albedo * diff + mdxCanyonGI(N, albedo) + vec3(0.55, 0.38, 0.12) * trans;
            float hFog = mdxHeightFogFactor(vWorldPos, cameraPosition, uWaterY);
            float dist = length(cameraPosition - vWorldPos);
            float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
            col = mix(col, uFogColor, clamp(max(hFog, fogFactor), 0.0, 1.0));
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
        side: THREE.DoubleSide,
      })
    );
    const scrubInst = track(new THREE.InstancedMesh(scrubGeo, scrubMat, scrubCount));
    const scDummy = new THREE.Object3D();
    let placed = 0;
    for (let attempt = 0; attempt < scrubCount * 4 && placed < scrubCount; attempt++) {
      // Cluster naturally near the water crossing banks & outer boulder/talus margins — NEVER on road!
      const nearCrossing = placed < scrubCount * 0.28;
      let sx: number;
      let sz: number;
      let sy: number;
      if (nearCrossing) {
        const side = rng() > 0.5 ? 1 : -1;
        sx = crossing.x + side * (13.8 + rng() * 14.5);
        sz = crossing.z + (rng() * 2 - 1) * (crossing.halfLength + 9);
        const q = circuit.querySurface(sx, sz);
        if (Math.abs(q.lateralOffset) < q.halfWidth + 1.35) continue;
        sy = Math.max(crossing.waterY + 0.02, q.groundY - 0.03);
      } else {
        const smp = circuit.samples[Math.floor(rng() * n)];
        if (smp.isGap) continue;
        const side = rng() > 0.5 ? 1 : -1;
        const off = smp.halfWidth + 1.55 + rng() * 5.8;
        sx = smp.position.x + smp.right.x * side * off;
        sz = smp.position.z + smp.right.z * side * off;
        const q = circuit.querySurface(sx, sz);
        if (Math.abs(q.lateralOffset) < q.halfWidth + 1.35) continue;
        sy = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth + Math.max(0, off - smp.halfWidth) * 0.14 - 0.04;
      }
      const sc = 0.72 + rng() * 0.92;
      scDummy.position.set(sx, sy, sz);
      scDummy.rotation.set(0, rng() * Math.PI * 2, 0);
      scDummy.scale.set(sc, sc * (0.85 + rng() * 0.55), sc);
      scDummy.updateMatrix();
      scrubInst.setMatrixAt(placed++, scDummy.matrix);
    }
    scrubInst.count = placed;
    scrubInst.instanceMatrix.needsUpdate = true;
    scrubInst.computeBoundingSphere();
    worldRoot.add(scrubInst);
    scrubMeshRef = scrubInst;
  }

  // ── 11b. Forza Horizon Desert Flora (1-draw-call Agave Rosettes + Saguaro Cacti!) ──
  const balloonEnvs: Array<{ x: number; y: number; z: number; phase: number; scale: number }> = [];
  let balloonInst: THREE.InstancedMesh | null = null;
  let basketInst: THREE.InstancedMesh | null = null;
  const balloonDummy = new THREE.Object3D();
  {
    // Spiky blue-green agave rosettes hugging trackside rocks & shoulders
    const agaveCount = isLight ? 32 : 72;
    const agaveGeo = track(buildAgaveGeometry());
    const agaveMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x456250,
        roughness: 0.86,
        metalness: 0.02,
        side: THREE.DoubleSide,
      })
    );
    const agaveInst = track(new THREE.InstancedMesh(agaveGeo, agaveMat, agaveCount));
    const agDummy = new THREE.Object3D();
    let agPlaced = 0;
    for (let attempt = 0; attempt < agaveCount * 4 && agPlaced < agaveCount; attempt++) {
      const smp = circuit.samples[Math.floor(rng() * n)];
      if (smp.isGap) continue;
      const side = rng() > 0.5 ? 1 : -1;
      const off = smp.halfWidth + 2.2 + rng() * 9.5;
      const ax = smp.position.x + smp.right.x * side * off;
      const az = smp.position.z + smp.right.z * side * off;
      const q = circuit.querySurface(ax, az);
      if (Math.abs(q.lateralOffset) < q.halfWidth + 1.8) continue;
      const ay = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth + Math.max(0, off - smp.halfWidth) * 0.14 - 0.05;
      const sc = 0.85 + rng() * 1.15;
      agDummy.position.set(ax, ay, az);
      agDummy.rotation.set(0, rng() * Math.PI * 2, 0);
      agDummy.scale.setScalar(sc);
      agDummy.updateMatrix();
      agaveInst.setMatrixAt(agPlaced++, agDummy.matrix);
    }
    agaveInst.count = agPlaced;
    agaveInst.instanceMatrix.needsUpdate = true;
    agaveInst.castShadow = !isLight;
    agaveInst.receiveShadow = true;
    worldRoot.add(agaveInst);

    // Tall Saguaro cacti trunks (single instanced pass + shorter arm pass for crisp Arizona silhouettes)
    const cacCount = isLight ? 20 : 42;
    const cacTrunkGeo = track(new THREE.CylinderGeometry(0.28, 0.34, 5.2, 7));
    cacTrunkGeo.translate(0, 2.6, 0);
    const cacArmGeo = track(new THREE.CylinderGeometry(0.20, 0.22, 1.85, 6));
    cacArmGeo.translate(0, 0.92, 0);
    const cacMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x3b5830,
        roughness: 0.92,
        metalness: 0.0,
      })
    );
    const cacTrunks = track(new THREE.InstancedMesh(cacTrunkGeo, cacMat, cacCount));
    const cacArms = track(new THREE.InstancedMesh(cacArmGeo, cacMat, cacCount * 2));
    let cPlaced = 0;
    let aPlaced = 0;
    for (let attempt = 0; attempt < cacCount * 5 && cPlaced < cacCount; attempt++) {
      const smp = circuit.samples[Math.floor(rng() * n)];
      if (smp.isGap) continue;
      const side = rng() > 0.5 ? 1 : -1;
      const off = smp.halfWidth + 4.2 + rng() * 14.0;
      const cx = smp.position.x + smp.right.x * side * off;
      const cz = smp.position.z + smp.right.z * side * off;
      const q = circuit.querySurface(cx, cz);
      if (Math.abs(q.lateralOffset) < q.halfWidth + 3.4) continue;
      const cy = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth + Math.max(0, off - smp.halfWidth) * 0.16 - 0.12;
      const sc = 0.78 + rng() * 0.95;
      const yaw = rng() * Math.PI * 2;
      agDummy.position.set(cx, cy, cz);
      agDummy.rotation.set((rng() - 0.5) * 0.06, yaw, (rng() - 0.5) * 0.06);
      agDummy.scale.setScalar(sc);
      agDummy.updateMatrix();
      cacTrunks.setMatrixAt(cPlaced++, agDummy.matrix);
      // Left & right upright cactus arms
      for (const armSide of [-1, 1]) {
        if (rng() > 0.78 && armSide === 1) continue;
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        const offX = armSide * 0.62 * sc;
        const armH = (armSide < 0 ? 1.85 + rng() * 0.7 : 2.35 + rng() * 0.8) * sc;
        agDummy.position.set(cx + cosY * offX, cy + armH, cz - sinY * offX);
        agDummy.rotation.set(0, yaw, armSide * -0.14);
        agDummy.scale.setScalar(sc);
        agDummy.updateMatrix();
        cacArms.setMatrixAt(aPlaced++, agDummy.matrix);
      }
    }
    cacTrunks.count = cPlaced;
    cacArms.count = aPlaced;
    cacTrunks.instanceMatrix.needsUpdate = true;
    cacArms.instanceMatrix.needsUpdate = true;
    cacTrunks.castShadow = !isLight;
    cacTrunks.receiveShadow = true;
    cacArms.castShadow = !isLight;
    worldRoot.add(cacTrunks);
    worldRoot.add(cacArms);

    // 6 Forza Horizon Festival Hot-Air Balloons gently bobbing high over the canyon ridge!
    const balloonTex = track(makeBalloonTex());
    const balloonGeo = track(new THREE.SphereGeometry(7.2, 16, 14));
    balloonGeo.scale(1, 1.24, 1);
    const balloonMat = track(
      new THREE.MeshStandardMaterial({
        map: balloonTex,
        roughness: 0.72,
        metalness: 0.04,
      })
    );
    const basketGeo = track(new THREE.BoxGeometry(2.2, 1.8, 2.2));
    const basketMat = track(
      new THREE.MeshStandardMaterial({ color: 0x5c3c22, roughness: 0.92 })
    );
    const bDefs: ReadonlyArray<[number, number, number, number]> = [
      [crossing.x - 95, 76, crossing.z - 210, 1.05],
      [crossing.x + 82, 92, crossing.z - 255, 0.92],
      [crossing.x + 150, 68, crossing.z - 120, 1.15],
      [crossing.x - 165, 84, crossing.z - 135, 0.86],
      [crossing.x + 28, 108, crossing.z - 320, 1.22],
      [crossing.x - 190, 96, crossing.z + 180, 0.96],
    ];
    balloonInst = track(new THREE.InstancedMesh(balloonGeo, balloonMat, bDefs.length));
    basketInst = track(new THREE.InstancedMesh(basketGeo, basketMat, bDefs.length));
    balloonInst.frustumCulled = false;
    basketInst.frustumCulled = false;
    for (let i = 0; i < bDefs.length; i++) {
      const [bx, by, bz, bs] = bDefs[i];
      balloonEnvs.push({ x: bx, y: by, z: bz, phase: i * 1.31, scale: bs });
      balloonDummy.position.set(bx, by, bz);
      balloonDummy.rotation.set(0, i * 0.85, 0);
      balloonDummy.scale.setScalar(bs);
      balloonDummy.updateMatrix();
      balloonInst.setMatrixAt(i, balloonDummy.matrix);
      balloonDummy.position.set(bx, by - 10.6 * bs, bz);
      balloonDummy.scale.setScalar(bs);
      balloonDummy.updateMatrix();
      basketInst.setMatrixAt(i, balloonDummy.matrix);
    }
    balloonInst.instanceMatrix.needsUpdate = true;
    basketInst.instanceMatrix.needsUpdate = true;
    worldRoot.add(balloonInst);
    worldRoot.add(basketInst);
  }

  // ── 12. AAA Hero Wasteland GLB Landmarks (async cached, zero boot stall, strictly outside racing lane!) ──
  const patchMdxLandmark = (root: THREE.Group, castShadow: boolean) => {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.frustumCulled = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (m instanceof THREE.MeshStandardMaterial) {
          m.envMapIntensity = Math.max(0.45, Math.min(0.92, m.envMapIntensity ?? 0.68));
          m.fog = true;
        }
      }
    });
  };
  const placeMdxHeroGlb = (
    url: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    opts?: { tiltX?: number; tiltZ?: number; castShadow?: boolean }
  ) => {
    void loadMdxGlbCached(url)
      .then((root) => {
        if (disposed) return;
        root.position.set(x, y, z);
        root.rotation.set(opts?.tiltX ?? 0, yaw, opts?.tiltZ ?? 0);
        root.scale.setScalar(scale);
        patchMdxLandmark(root, opts?.castShadow ?? !isLight);
        worldRoot.add(root);
      })
      .catch(() => {
        // Optional landmark — silent fallback if asset omitted
      });
  };

  // Hero 1: Monumental Canyon Arch pushed further downrange to frame the sunlit canyon sky, balloons & helicopter!
  const archZ = crossing.z - 108;
  const archQ = circuit.querySurface(crossing.x, archZ);
  placeMdxHeroGlb('/models/frontier_canyon_arch.glb', crossing.x, archQ.groundY - 12.2, archZ, 0.0, 1.58);
  landmarks.push({ x: crossing.x, z: archZ, kind: 'arch' });

  // Hero 2: Half-buried War-Rig Fuel Tanker Wreck framing the left canyon apron approaching the crossing
  const tankerX = -(circuit.samples[0].halfWidth + 15.0);
  const tankerZ = crossing.z + 36;
  const tankerQ = circuit.querySurface(tankerX, tankerZ);
  placeMdxHeroGlb(
    '/models/frontier_tanker_wreck.glb',
    tankerX,
    tankerQ.groundY - 0.85,
    tankerZ,
    -0.42,
    1.04,
    { tiltZ: -0.07 }
  );
  registerCollider(tankerX, tankerZ, 5.2, tankerQ.groundY - 2, tankerQ.groundY + 7, 'structure', false);

  // Hero 3: Towering Scrapyard Radar/Lookout Tower silhouetted against the golden sunset right of the arch
  const towerSmp = circuit.getSampleAtS(circuit.totalLength * 0.08);
  const towerX = towerSmp.position.x + 56;
  const towerZ = towerSmp.position.z - 68;
  placeMdxHeroGlb(
    '/models/frontier_scrap_tower.glb',
    towerX,
    towerSmp.position.y + 4.0,
    towerZ,
    0.58,
    1.18,
    { castShadow: false }
  );
  landmarks.push({ x: towerX, z: towerZ, kind: 'tower' });

  // Hero 4: Distant Refinery Complex rising behind the western mesas for skyline depth
  placeMdxHeroGlb(
    '/models/frontier_refinery.glb',
    crossing.x - 135,
    crossing.waterY + 12.0,
    crossing.z - 190,
    -0.38,
    1.32,
    { castShadow: false }
  );
  landmarks.push({ x: crossing.x - 135, z: crossing.z - 190, kind: 'reactor' });

  // Hero 5: Ruined Suspension Bridge spanning overhead mid-circuit
  const bridgeSmp = circuit.getSampleAtS(circuit.totalLength * 0.52);
  const bridgeYaw = Math.atan2(bridgeSmp.tangent.x, bridgeSmp.tangent.z) + Math.PI * 0.5;
  placeMdxHeroGlb(
    '/models/frontier_bridge_ruin.glb',
    bridgeSmp.position.x,
    bridgeSmp.position.y - 9.8,
    bridgeSmp.position.z,
    bridgeYaw,
    1.15,
    { castShadow: false }
  );

    // ── 13. Alternating Blue & Orange Vertical Corner Smoke Flare Plumes across Canyon Apex Circuit! ──
  {
    const flareGeo = track(new THREE.PlaneGeometry(16, 42, 1, 8));
    flareGeo.translate(0, 21, 0);
    const flareMat = track(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: sharedUniforms.uTime,
          uSunDir: sharedUniforms.uSunDir,
        },
        vertexShader: `
          attribute float aIsBlue;
          uniform float uTime;
          varying vec2 vUv;
          varying float vPhase;
          varying float vIsBlue;
          void main() {
            vUv = uv;
            vIsBlue = aIsBlue;
            vec4 instOrigin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            float phase = instOrigin.x * 0.37 + instOrigin.z * 0.19;
            vPhase = phase;
            float h = uv.y;
            vec3 p = position;
            float spread = 0.45 + pow(h, 0.85) * 1.85;
            p.x *= spread;
            p.x += sin(uTime * 1.1 + h * 4.2 + phase) * (0.7 + h * 2.4) + h * h * 5.2;
            p.z += cos(uTime * 0.85 + h * 3.1 + phase) * (0.4 + h * 1.2);
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          varying vec2 vUv;
          varying float vPhase;
          varying float vIsBlue;
          float flHash(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.5);
            return fract(p.x * p.y);
          }
          float flNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(flHash(i), flHash(i + vec2(1.0, 0.0)), f.x),
              mix(flHash(i + vec2(0.0, 1.0)), flHash(i + vec2(1.0, 1.0)), f.x),
              f.y
            );
          }
          void main() {
            vec2 uv = vUv;
            float dx = (uv.x - 0.5) * 2.0;
            float scrollY = uv.y * 3.2 - uTime * 0.52 + vPhase;
            float n1 = flNoise(vec2(uv.x * 3.4 + sin(scrollY * 0.7) * 0.55, scrollY));
            float n2 = flNoise(vec2(uv.x * 6.8 - uTime * 0.14, scrollY * 1.85 + 3.1));
            float turb = n1 * 0.65 + n2 * 0.35;
            float width = mix(0.28, 0.96, pow(uv.y, 0.75));
            float radial = 1.0 - smoothstep(width * 0.25, width, abs(dx) + (turb - 0.5) * 0.38);
            float vert = smoothstep(0.0, 0.08, uv.y) * smoothstep(1.0, 0.24, uv.y);
            float alpha = radial * vert * clamp(0.45 + turb * 0.85, 0.0, 1.0) * 0.38;
            if (alpha < 0.015) discard;
            vec3 orangeBase = vec3(1.25, 0.42, 0.08);
            vec3 orangeMid  = vec3(0.95, 0.36, 0.09);
            vec3 blueBase   = vec3(0.16, 0.56, 1.25);
            vec3 blueMid    = vec3(0.18, 0.46, 0.98);
            vec3 baseC = mix(orangeBase, blueBase, vIsBlue);
            vec3 midC  = mix(orangeMid, blueMid, vIsBlue);
            vec3 col = mix(midC * 0.45, midC, clamp(turb * 0.95 + smoothstep(0.0, 0.7, dx) * 0.35, 0.0, 1.0));
            col = mix(baseC, col, smoothstep(0.0, 0.20, uv.y));
            gl_FragColor = vec4(col, alpha);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const flareFracs: ReadonlyArray<[number, number, number]> = [
      [0.06, -1, 1], [0.16, 1, 0], [0.27, -1, 1], [0.38, 1, 0], [0.56, -1, 0], [0.71, 1, 1], [0.85, -1, 1], [0.93, 1, 0],
    ];
    const isBlueArr = new Float32Array(flareFracs.length * 2);
    const flareInst = track(new THREE.InstancedMesh(flareGeo, flareMat, flareFracs.length * 2));
    const fd = new THREE.Object3D();
    let fli = 0;
    for (let i = 0; i < flareFracs.length; i++) {
      const [frac, side, isBlue] = flareFracs[i];
      const smp = circuit.getSampleAtS(circuit.totalLength * frac);
      const off = smp.halfWidth + 4.8;
      const fx = smp.position.x + smp.right.x * side * off;
      const fz = smp.position.z + smp.right.z * side * off;
      const fy = smp.position.y + 0.2;
      for (const ang of [0.18, 1.48]) {
        fd.position.set(fx, fy, fz);
        fd.rotation.set(0, ang, 0);
        fd.scale.setScalar(1);
        fd.updateMatrix();
        flareInst.setMatrixAt(fli, fd.matrix);
        isBlueArr[fli] = isBlue;
        fli++;
      }
    }
    flareGeo.setAttribute('aIsBlue', new THREE.InstancedBufferAttribute(isBlueArr, 1));
    flareInst.instanceMatrix.needsUpdate = true;
    flareInst.renderOrder = 3;
    flareInst.frustumCulled = false;
    worldRoot.add(flareInst);
  }

  // ── 14. Horizon Festival Start Straight: Sponsor Barriers, Cheering Crowds, Tents, Cliff Buttresses, Flora, Pebbles & Helicopter! ──
  const crowdTorsos: Array<{ x: number; y: number; z: number; yaw: number; phase: number; scale: number }> = [];
  let crowdTorsoInst: THREE.InstancedMesh | null = null;
  let crowdHeadInst: THREE.InstancedMesh | null = null;
  const crowdDummy = new THREE.Object3D();
  let crowdLastUpdate = -1;
  let heliGroup: THREE.Group | null = null;
  let heliMainRotor: THREE.Mesh | null = null;
  let heliTailRotor: THREE.Mesh | null = null;
  {
    const sponsorTex = track(makeSponsorBarrierTex());
    const jbGeo = track(new THREE.BoxGeometry(0.70, 1.24, 5.8));
    const jbMat = track(
      new THREE.MeshStandardMaterial({
        map: sponsorTex,
        roughness: 0.72,
        metalness: 0.08,
      })
    );
    const jbEntries: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    // Seamless unbroken sponsor barrier walls (step by 1 sample!) along the entire start straight
    for (let i = 1; i < n; i++) {
      const smp = circuit.samples[i];
      if (smp.isGap) continue;
      const inShowcase = smp.position.z <= 58 && smp.position.z >= crossing.z + 18 && Math.abs(smp.position.x) < 34;
      if (!inShowcase) continue;
      const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
      for (const side of [-1, 1]) {
        const off = smp.halfWidth + 2.35;
        const x = smp.position.x + smp.right.x * side * off;
        const z = smp.position.z + smp.right.z * side * off;
        const y = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth;
        if (Math.abs(z - crossing.z) < crossing.halfLength + 4 || y < crossing.waterY + 0.01) continue;
        jbEntries.push({ x, y, z, yaw });
      }
    }
    if (jbEntries.length > 0) {
      const jbInst = track(new THREE.InstancedMesh(jbGeo, jbMat, jbEntries.length));
      const jd = new THREE.Object3D();
      for (let i = 0; i < jbEntries.length; i++) {
        const je = jbEntries[i];
        jd.position.set(je.x, je.y + 0.56, je.z);
        jd.rotation.set(0, je.yaw, 0);
        jd.scale.setScalar(1);
        jd.updateMatrix();
        jbInst.setMatrixAt(i, jd.matrix);
      }
      jbInst.instanceMatrix.needsUpdate = true;
      jbInst.castShadow = false;
      jbInst.receiveShadow = true;
      jbInst.computeBoundingSphere();
      worldRoot.add(jbInst);

      // Motorsport rubber tire barrier stacks protecting the gantry tower footings
      const tireGeo = track(new THREE.TorusGeometry(0.55, 0.28, 7, 12));
      tireGeo.rotateX(Math.PI * 0.5);
      const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x1c1c1e, roughness: 0.90, metalness: 0.04 }));
      const tireInst = track(new THREE.InstancedMesh(tireGeo, tireMat, 24));
      let ti = 0;
      for (const side of [-1, 1]) {
        for (const zOff of [-2.2, 2.2]) {
          for (let stack = 0; stack < 3; stack++) {
            jd.position.set(side * (circuit.samples[0].halfWidth + 1.45), 0.34 + stack * 0.54, zOff);
            jd.rotation.set(0, 0, 0);
            jd.scale.setScalar(1);
            jd.updateMatrix();
            tireInst.setMatrixAt(ti++, jd.matrix);
          }
        }
      }
      tireInst.count = ti;
      tireInst.instanceMatrix.needsUpdate = true;
      worldRoot.add(tireInst);

      // Catch-fence vertical steel posts behind the unbroken sponsor barriers
      const fencePostGeo = track(new THREE.BoxGeometry(0.10, 2.8, 0.10));
      const fencePostInst = track(new THREE.InstancedMesh(fencePostGeo, steelMat, Math.ceil(jbEntries.length / 2)));
      let fpi = 0;
      for (let i = 0; i < jbEntries.length; i += 2) {
        const je = jbEntries[i];
        const sOut = je.x >= 0 ? 1 : -1;
        jd.position.set(je.x + sOut * 0.65, je.y + 1.4, je.z);
        jd.rotation.set(0, je.yaw, 0);
        jd.scale.setScalar(1);
        jd.updateMatrix();
        fencePostInst.setMatrixAt(fpi++, jd.matrix);
      }
      fencePostInst.count = fpi;
      fencePostInst.instanceMatrix.needsUpdate = true;
      worldRoot.add(fencePostInst);

      // Cheering animated Festival Spectators packed shoulder-to-shoulder behind both unbroken barriers!
      const shirtPalette = [0xf2f4f7, 0x17b2c4, 0xe85a26, 0xf2c200, 0x2a313c, 0xd83b3b, 0x3f88d4, 0x7fb069];
      const torsoGeo = track(new THREE.CylinderGeometry(0.24, 0.28, 1.12, 6));
      const headGeo = track(new THREE.SphereGeometry(0.20, 7, 6));
      const torsoMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }));
      const headMat = track(new THREE.MeshStandardMaterial({ color: 0xc99672, roughness: 0.82 }));
      const perBarrier = isLight ? 2 : 3;
      const maxCrowd = jbEntries.length * perBarrier;
      crowdTorsoInst = track(new THREE.InstancedMesh(torsoGeo, torsoMat, maxCrowd));
      crowdHeadInst = track(new THREE.InstancedMesh(headGeo, headMat, maxCrowd));
      const tmpCol = new THREE.Color();
      let ci = 0;
      for (let i = 0; i < jbEntries.length; i++) {
        const je = jbEntries[i];
        const sideSign = je.x >= 0 ? 1 : -1;
        for (let k = 0; k < perBarrier; k++) {
          const zOff = (k - (perBarrier - 1) * 0.5) * 1.15 + (rng() - 0.5) * 0.25;
          const xOff = sideSign * (1.2 + rng() * 1.9);
          const sc = 0.88 + rng() * 0.22;
          const ph = rng() * Math.PI * 2;
          crowdTorsos.push({ x: je.x + xOff, y: je.y, z: je.z + zOff, yaw: sideSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5, phase: ph, scale: sc });
          crowdDummy.position.set(je.x + xOff, je.y + 0.62 * sc, je.z + zOff);
          crowdDummy.rotation.set(0, sideSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5, 0);
          crowdDummy.scale.setScalar(sc);
          crowdDummy.updateMatrix();
          crowdTorsoInst.setMatrixAt(ci, crowdDummy.matrix);
          tmpCol.setHex(shirtPalette[Math.floor(rng() * shirtPalette.length)]);
          crowdTorsoInst.setColorAt(ci, tmpCol);
          crowdDummy.position.set(je.x + xOff, je.y + 1.38 * sc, je.z + zOff);
          crowdDummy.updateMatrix();
          crowdHeadInst.setMatrixAt(ci, crowdDummy.matrix);
          ci++;
        }
      }
      crowdTorsoInst.count = ci;
      crowdHeadInst.count = ci;
      crowdTorsoInst.instanceMatrix.needsUpdate = true;
      crowdHeadInst.instanceMatrix.needsUpdate = true;
      if (crowdTorsoInst.instanceColor) crowdTorsoInst.instanceColor.needsUpdate = true;
      crowdTorsoInst.castShadow = false;
      worldRoot.add(crowdTorsoInst);
      worldRoot.add(crowdHeadInst);
    }

    // White & Magenta Festival Pop-up Canopy Tents framing Start/Finish
    const tentRoofGeo = track(new THREE.ConeGeometry(4.2, 2.2, 4));
    tentRoofGeo.rotateY(Math.PI * 0.25);
    const tentMat = track(new THREE.MeshStandardMaterial({ color: 0xf0ede6, roughness: 0.78 }));
    const magentaTentMat = track(new THREE.MeshStandardMaterial({ color: 0xd92e7f, roughness: 0.72 }));
    const tentLegGeo = track(new THREE.BoxGeometry(0.18, 3.0, 0.18));
    const tentDefs: ReadonlyArray<[number, number, boolean]> = [
      [-24, 18, false], [24, 16, false], [-25, -14, true], [25, -16, false], [-26, -42, false], [26, -46, true], [-26, -74, false], [27, -78, false],
    ];
    for (let i = 0; i < tentDefs.length; i++) {
      const [tx, tz, isMagenta] = tentDefs[i];
      const tq = circuit.querySurface(tx, tz);
      const tGrp = new THREE.Group();
      tGrp.position.set(tx, tq.groundY + 0.1, tz);
      const roof = new THREE.Mesh(tentRoofGeo, isMagenta ? magentaTentMat : tentMat);
      roof.position.y = 3.9;
      roof.castShadow = false;
      tGrp.add(roof);
      for (const lx of [-2.4, 2.4]) {
        for (const lz of [-2.4, 2.4]) {
          const leg = new THREE.Mesh(tentLegGeo, steelMat);
          leg.position.set(lx, 1.5, lz);
          tGrp.add(leg);
        }
      }
      worldRoot.add(tGrp);
    }

    // Checkered Start/Finish Line painted flush across dirt straight directly under APEX gantry
    const checkTex = track(makeCheckeredLineTex());
    const checkStrip = new THREE.Mesh(
      track(new THREE.PlaneGeometry(circuit.samples[0].halfWidth * 1.88, 3.8)),
      track(
        new THREE.MeshStandardMaterial({
          map: checkTex,
          roughness: 0.90,
          transparent: true,
          polygonOffset: true,
          polygonOffsetFactor: -4,
        })
      )
    );
    checkStrip.rotation.x = -Math.PI * 0.5;
    checkStrip.position.set(0, 0.08, 0);
    checkStrip.receiveShadow = true;
    worldRoot.add(checkStrip);

    // Covered White/Steel Spectator Grandstands flanking START/FINISH + Cliffside Viewing Deck at Apex Hairpin
    const standDeckMat = track(new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.78, metalness: 0.45 }));
    const standRoofMat = track(new THREE.MeshStandardMaterial({ color: 0xeae7df, roughness: 0.65, metalness: 0.18 }));
    const addGrandstand = (gx: number, gz: number, yaw: number, len = 18) => {
      const gq = circuit.querySurface(gx, gz);
      const gs = new THREE.Group();
      gs.position.set(gx, gq.groundY, gz);
      gs.rotation.y = yaw;
      for (let tier = 0; tier < 4; tier++) {
        const b = new THREE.Mesh(track(new THREE.BoxGeometry(1.4, 0.8 + tier * 0.85, len)), standDeckMat);
        b.position.set(tier * 1.35, 0.4 + tier * 0.425, 0);
        gs.add(b);
      }
      const canopy = new THREE.Mesh(track(new THREE.BoxGeometry(7.2, 0.35, len + 1.2)), standRoofMat);
      canopy.position.set(2.2, 6.2, 0);
      canopy.rotation.z = -0.14;
      gs.add(canopy);
      for (const lz of [-len * 0.46, 0, len * 0.46]) {
        const p = new THREE.Mesh(track(new THREE.BoxGeometry(0.28, 6.4, 0.28)), steelMat);
        p.position.set(4.8, 3.2, lz);
        gs.add(p);
      }
      worldRoot.add(gs);
    };
    addGrandstand(-27.5, 22, Math.PI, 20);
    addGrandstand(27.5, 22, 0, 20);
    // Viewing deck overlooking Apex Hairpin (crater_bowl apex)
    const apexSmp = circuit.getSampleAtS(circuit.totalLength * 0.28);
    addGrandstand(
      apexSmp.position.x + apexSmp.right.x * (apexSmp.halfWidth + 8.5),
      apexSmp.position.z + apexSmp.right.z * (apexSmp.halfWidth + 8.5),
      Math.atan2(-apexSmp.tangent.x, -apexSmp.tangent.z) + Math.PI,
      14
    );

    // Giant Trackside Jumbotron Live Screen just past the gantry left shoulder
    const jumboTex = track(makeJumbotronTex());
    const jumboGrp = new THREE.Group();
    const jq = circuit.querySurface(-23.5, -24);
    jumboGrp.position.set(-23.5, jq.groundY, -24);
    jumboGrp.rotation.y = 0.42;
    const jScreen = new THREE.Mesh(
      track(new THREE.PlaneGeometry(11.6, 5.8)),
      track(new THREE.MeshStandardMaterial({ map: jumboTex, emissive: 0xffffff, emissiveMap: jumboTex, emissiveIntensity: 0.35, roughness: 0.3 }))
    );
    jScreen.position.y = 8.4;
    jumboGrp.add(jScreen);
    const jBack = new THREE.Mesh(track(new THREE.BoxGeometry(12.2, 6.4, 0.7)), steelMat);
    jBack.position.set(0, 8.4, -0.4);
    jumboGrp.add(jBack);
    for (const px of [-4.2, 4.2]) {
      const jp = new THREE.Mesh(track(new THREE.BoxGeometry(0.45, 5.6, 0.45)), steelMat);
      jp.position.set(px, 2.8, -0.4);
      jumboGrp.add(jp);
    }
    worldRoot.add(jumboGrp);

    // Tall Stadium Floodlight Towers flanking Start/Finish
    const ltPoleGeo = track(new THREE.CylinderGeometry(0.18, 0.26, 15, 6));
    const ltHeadGeo = track(new THREE.BoxGeometry(3.2, 1.4, 0.6));
    const ltGlowMat = track(new THREE.MeshBasicMaterial({ color: 0xfff3d4 }));
    for (const [lx, lz] of [[-29, 36], [29, 36], [-29, -4], [29, -4]]) {
      const lq = circuit.querySurface(lx, lz);
      const pole = new THREE.Mesh(ltPoleGeo, steelMat);
      pole.position.set(lx, lq.groundY + 7.5, lz);
      worldRoot.add(pole);
      const head = new THREE.Mesh(ltHeadGeo, ltGlowMat);
      head.position.set(lx, lq.groundY + 15.2, lz);
      head.rotation.y = lx < 0 ? Math.PI * 0.45 : -Math.PI * 0.45;
      worldRoot.add(head);
    }

    // Black-and-Yellow Chevron Corner Warning Signs automatically lining the outer bank of every major curve!
    const chevTex = track(makeChevronTex());
    const chevGeo = track(new THREE.BoxGeometry(2.1, 1.65, 0.16));
    const chevMat = track(new THREE.MeshStandardMaterial({ map: chevTex, roughness: 0.48, metalness: 0.18 }));
    const chevList: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    for (let i = 0; i < n; i += 4) {
      const smp = circuit.samples[i];
      if (smp.isGap || Math.abs(smp.curvature) < 0.0055) continue;
      const outSide = smp.curvature > 0 ? -1 : 1;
      const off = smp.halfWidth + 2.4;
      chevList.push({
        x: smp.position.x + smp.right.x * outSide * off,
        y: smp.position.y + 1.35,
        z: smp.position.z + smp.right.z * outSide * off,
        yaw: Math.atan2(-smp.tangent.x, -smp.tangent.z) + (outSide < 0 ? Math.PI * 0.12 : -Math.PI * 0.12),
      });
    }
    if (chevList.length > 0) {
      const chevInst = track(new THREE.InstancedMesh(chevGeo, chevMat, chevList.length));
      const cd = new THREE.Object3D();
      for (let i = 0; i < chevList.length; i++) {
        const ch = chevList[i];
        cd.position.set(ch.x, ch.y, ch.z);
        cd.rotation.set(0, ch.yaw, 0);
        cd.scale.setScalar(1);
        cd.updateMatrix();
        chevInst.setMatrixAt(i, cd.matrix);
      }
      chevInst.instanceMatrix.needsUpdate = true;
      worldRoot.add(chevInst);
    }

    // Parked Desert Camper RVs / Travel Trailers overlooking key corners (straight from Canyon Apex Circuit map!)
    const rvBodyMat = track(new THREE.MeshStandardMaterial({ color: 0xe6dfd2, roughness: 0.62, metalness: 0.15 }));
    const rvWinMat = track(new THREE.MeshStandardMaterial({ color: 0x1d2730, roughness: 0.12, metalness: 0.65 }));
    const rvDefs: ReadonlyArray<[number, number, number]> = [
      [0.09, 1, 0.2], [0.22, 1, -0.4], [0.35, -1, 0.6], [0.58, 1, -0.2], [0.76, -1, 0.5], [0.91, 1, 0.1],
    ];
    for (let i = 0; i < rvDefs.length; i++) {
      const [frac, side, yawOff] = rvDefs[i];
      const smp = circuit.getSampleAtS(circuit.totalLength * frac);
      const off = smp.halfWidth + 11.5;
      const rx = smp.position.x + smp.right.x * side * off;
      const rz = smp.position.z + smp.right.z * side * off;
      const rq = circuit.querySurface(rx, rz);
      const rv = new THREE.Group();
      rv.position.set(rx, rq.groundY + 0.1, rz);
      rv.rotation.y = Math.atan2(-smp.tangent.x, -smp.tangent.z) + yawOff;
      const box = new THREE.Mesh(track(new THREE.BoxGeometry(2.6, 2.5, 6.8)), rvBodyMat);
      box.position.y = 1.65;
      rv.add(box);
      const win = new THREE.Mesh(track(new THREE.BoxGeometry(2.68, 0.72, 3.8)), rvWinMat);
      win.position.set(0, 2.05, -0.6);
      rv.add(win);
      const ac = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 0.42, 1.4)), rvBodyMat);
      ac.position.set(0, 3.05, 0.4);
      rv.add(ac);
      worldRoot.add(rv);
    }

    // Tall Festival Feather Flags (teal, white, orange) lining the start straight
    const ffPoleGeo = track(new THREE.CylinderGeometry(0.05, 0.07, 6.2, 5));
    const ffFlagGeo = track(new THREE.PlaneGeometry(0.95, 4.2));
    const ffColors = [0x17b2c4, 0xf2f0ea, 0xe85a26];
    const ffMats = ffColors.map((hx) => track(new THREE.MeshStandardMaterial({ color: hx, roughness: 0.65, side: THREE.DoubleSide })));
    for (let i = 0; i < 16; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const fz = 36 - Math.floor(i / 2) * 14;
      const fx = side * 21.8;
      const fq = circuit.querySurface(fx, fz);
      const p = new THREE.Mesh(ffPoleGeo, steelMat);
      p.position.set(fx, fq.groundY + 3.1, fz);
      worldRoot.add(p);
      const fl = new THREE.Mesh(ffFlagGeo, ffMats[i % ffMats.length]);
      fl.position.set(fx + side * 0.52, fq.groundY + 4.1, fz);
      fl.rotation.y = Math.PI * 0.5;
      worldRoot.add(fl);
    }

    // Hero Chunky Terraced Red-Rock Cliff Buttresses breaking up the smooth flanking canyon walls!
    const butGeo = track(buildCliffButtressGeometry(7741));
    const butDefs: ReadonlyArray<[number, number, number, number, number]> = [
      [-35, 10, 1.25, 1.45, 0.4], [-38, -18, 1.65, 1.95, 1.8], [-34, -46, 1.42, 1.72, 2.7], [-39, -78, 1.88, 2.25, 0.9], [-36, -112, 1.72, 2.0, 3.6],
      [35, 8, 1.32, 1.55, 2.1], [38, -22, 1.58, 1.85, 0.5], [34, -52, 1.48, 1.78, 4.1], [39, -86, 1.92, 2.15, 1.2], [36, -118, 1.76, 1.95, 3.1],
      [-46, -148, 2.2, 2.45, 0.7], [46, -155, 2.15, 2.38, 2.9],
    ];
    const butInst = track(new THREE.InstancedMesh(butGeo, cliffMat, butDefs.length));
    const bd = new THREE.Object3D();
    for (let i = 0; i < butDefs.length; i++) {
      const [bx, bz, sw, sh, byaw] = butDefs[i];
      const bq = circuit.querySurface(bx, bz);
      bd.position.set(bx, bq.groundY - 4.0, bz);
      bd.rotation.set(0, byaw, 0);
      bd.scale.set(sw, sh, sw * 0.88);
      bd.updateMatrix();
      butInst.setMatrixAt(i, bd.matrix);
    }
    butInst.instanceMatrix.needsUpdate = true;
    butInst.castShadow = false;
    butInst.receiveShadow = true;
    worldRoot.add(butInst);

    // Explicit Hero Starting-Straight Saguaro Cacti & Spiky Agave Rosettes (visible right on frame 0!)
    const heroCacMat = track(new THREE.MeshStandardMaterial({ color: 0x3b5830, roughness: 0.90 }));
    const heroCacTrunk = track(new THREE.CylinderGeometry(0.32, 0.38, 5.6, 8));
    heroCacTrunk.translate(0, 2.8, 0);
    const heroCacArm = track(new THREE.CylinderGeometry(0.22, 0.25, 2.1, 7));
    heroCacArm.translate(0, 1.05, 0);
    const heroCacElbow = track(new THREE.CylinderGeometry(0.22, 0.22, 0.92, 6));
    heroCacElbow.rotateZ(Math.PI * 0.5);
    const cacDefs: ReadonlyArray<[number, number, number, number]> = [
      [-22.5, 22, 1.05, 0.8], [23.0, 26, 1.12, 1.9], [-23.5, -4, 1.08, 0.4], [24.2, -12, 1.15, 2.2],
      [-25.0, -28, 0.96, 1.5], [25.6, -42, 1.24, 0.9], [-24.8, -58, 1.12, 2.8], [26.2, -68, 1.05, 1.1],
      [-27.5, -88, 1.28, 0.3], [27.0, -96, 1.18, 2.6],
    ];
    for (let i = 0; i < cacDefs.length; i++) {
      const [cx, cz, sc, yaw] = cacDefs[i];
      const cq = circuit.querySurface(cx, cz);
      const grp = new THREE.Group();
      grp.position.set(cx, cq.groundY - 0.1, cz);
      grp.rotation.y = yaw;
      grp.scale.setScalar(sc);
      const tr = new THREE.Mesh(heroCacTrunk, heroCacMat);
      tr.castShadow = !isLight;
      grp.add(tr);
      for (const s of [-1, 1]) {
        const eh = s < 0 ? 2.1 : 2.7;
        const elb = new THREE.Mesh(heroCacElbow, heroCacMat);
        elb.position.set(s * 0.48, eh, 0);
        grp.add(elb);
        const arm = new THREE.Mesh(heroCacArm, heroCacMat);
        arm.position.set(s * 0.88, eh, 0);
        arm.castShadow = !isLight;
        grp.add(arm);
      }
      worldRoot.add(grp);
    }

    const heroAgaveGeo = track(buildAgaveGeometry());
    const heroAgaveMat = track(new THREE.MeshStandardMaterial({ color: 0x456652, roughness: 0.84, side: THREE.DoubleSide }));
    const heroAgaveDefs: ReadonlyArray<[number, number, number]> = [
      [-18.8, 30, 1.32], [19.4, 28, 1.22], [-19.4, 20, 1.28], [19.8, 18, 1.18], [-19.8, 10, 1.35],
      [20.2, 8, 1.20], [-20.8, 2, 1.25], [21.2, 0, 1.15], [-21.6, -12, 1.38], [22.0, -18, 1.22],
      [-22.4, -24, 1.10], [21.4, -30, 1.32], [-21.8, -38, 1.18], [22.2, -46, 1.40], [-22.5, -52, 1.24],
      [21.6, -60, 1.12], [-23.0, -70, 1.35], [23.2, -74, 1.20], [-22.0, -82, 1.28], [22.8, -88, 1.15],
    ];
    const hAgInst = track(new THREE.InstancedMesh(heroAgaveGeo, heroAgaveMat, heroAgaveDefs.length));
    for (let i = 0; i < heroAgaveDefs.length; i++) {
      const [ax, az, sc] = heroAgaveDefs[i];
      const aq = circuit.querySurface(ax, az);
      bd.position.set(ax, aq.groundY - 0.04, az);
      bd.rotation.set(0, i * 1.17, 0);
      bd.scale.setScalar(sc);
      bd.updateMatrix();
      hAgInst.setMatrixAt(i, bd.matrix);
    }
    hAgInst.instanceMatrix.needsUpdate = true;
    worldRoot.add(hAgInst);

    // 3D Scattered Foreground Gravel Stones & Cobbles flanking the start-line shoulders (1 draw call!)
    const pebbleCount = isLight ? 72 : 160;
    const pebbleGeo = track(new THREE.DodecahedronGeometry(0.28, 0));
    const pebbleMat = track(new THREE.MeshStandardMaterial({ color: 0x7b563a, roughness: 0.94, metalness: 0.0 }));
    const pebbleInst = track(new THREE.InstancedMesh(pebbleGeo, pebbleMat, pebbleCount));
    for (let i = 0; i < pebbleCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const pz = 24 - rng() * 130;
      const px = side * (11.5 + rng() * 8.2);
      const pq = circuit.querySurface(px, pz);
      bd.position.set(px, pq.groundY + 0.02, pz);
      bd.rotation.set(rng() * 3, rng() * 6, rng() * 3);
      bd.scale.set(0.55 + rng() * 1.1, 0.35 + rng() * 0.45, 0.55 + rng() * 1.1);
      bd.updateMatrix();
      pebbleInst.setMatrixAt(i, bd.matrix);
    }
    pebbleInst.instanceMatrix.needsUpdate = true;
    pebbleInst.receiveShadow = true;
    worldRoot.add(pebbleInst);

    // Circling Animated Broadcast Helicopter high above the sunlit canyon gap!
    heliGroup = new THREE.Group();
    const hBodyMat = track(new THREE.MeshStandardMaterial({ color: 0x20262e, roughness: 0.38, metalness: 0.72 }));
    const hGlassMat = track(new THREE.MeshStandardMaterial({ color: 0x7cb8d8, roughness: 0.08, metalness: 0.35, envMapIntensity: 1.6 }));
    const hBody = new THREE.Mesh(track(new THREE.BoxGeometry(2.6, 2.2, 6.2)), hBodyMat);
    heliGroup.add(hBody);
    const hNose = new THREE.Mesh(track(new THREE.SphereGeometry(1.3, 10, 8)), hGlassMat);
    hNose.position.set(0, 0.1, -3.0);
    hNose.scale.set(1.0, 0.85, 1.35);
    heliGroup.add(hNose);
    const hTail = new THREE.Mesh(track(new THREE.BoxGeometry(0.65, 0.75, 7.6)), hBodyMat);
    hTail.position.set(0, 0.45, 6.4);
    heliGroup.add(hTail);
    const hFin = new THREE.Mesh(track(new THREE.BoxGeometry(0.28, 2.6, 1.2)), hBodyMat);
    hFin.position.set(0, 1.35, 9.8);
    heliGroup.add(hFin);
    heliMainRotor = new THREE.Mesh(track(new THREE.BoxGeometry(15.5, 0.12, 0.55)), hBodyMat);
    heliMainRotor.position.set(0, 1.65, 0);
    heliGroup.add(heliMainRotor);
    heliTailRotor = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 2.8, 0.36)), hBodyMat);
    heliTailRotor.position.set(0.52, 1.85, 9.9);
    heliGroup.add(heliTailRotor);
    heliGroup.position.set(34, 52, -118);
    worldRoot.add(heliGroup);
  }

  // Landmark pin for the shallow water crossing on minimap/blueprint
  landmarks.push({ x: crossing.x, z: crossing.z, kind: 'arch' });

  // Streamed 2 km canyon hero landmarks + GPU-instanced mesas, mileposts & festival vistas
  const mdxGetRenderedY = (x: number, z: number): number => {
    const q = circuit.querySurface(x, z);
    const smp = circuit.samples[q.sampleIndex];
    const over = Math.max(0, Math.abs(q.lateralOffset) - q.halfWidth);
    const shoulder = smp.position.y + Math.sin(q.bankAngle) * Math.max(-q.halfWidth, Math.min(q.halfWidth, q.lateralOffset));
    return shoulder + Math.min(14, over * 0.14);
  };
  const sectorSet = buildSectorLandmarks({
    circuit,
    parent: worldRoot,
    getRenderedY: mdxGetRenderedY,
    isLight,
    registerCollider,
  });

  // Zero-GC frustum culling scratch state inside update() (supports optional external frustum reuse!)
  const cullFrustum = new THREE.Frustum();
  const cullProjScreen = new THREE.Matrix4();
  const cullTmpSphere = new THREE.Sphere();
  let externalFrustum: THREE.Frustum | null = null;
  const wispCullDistSq = isLight ? 165 * 165 : 195 * 195;

  return {
    root: worldRoot,
    disposables,
    backgroundHex: worldBgHex,
    fog: worldFog,
    gantryLightAnchors: [],
    earthGroup: new THREE.Group(),
    flareLights: [],
    boostZones,
    colliders,
    landmarks,
    worldRadius: circuit.worldPlayableRadius,
    resolveSolidCollision,
    sampleGround,
    setCameraFrustum(frustum: THREE.Frustum | null) {
      externalFrustum = frustum;
    },
    setCountdownLights(countdownValue: number, racing: boolean) {
      for (let i = 0; i < countdownBulbMats.length; i++) {
        const m = countdownBulbMats[i];
        if (racing) {
          m.color.setHex(0x163820);
          m.emissive.setHex(0x36e67a);
          m.emissiveIntensity = 1.15;
        } else {
          // 3 -> 2 red lamps, 2 -> 3 red lamps, 1 -> 5 red lamps lit!
          const litCount = countdownValue <= 1 ? 5 : countdownValue === 2 ? 3 : countdownValue === 3 ? 2 : 0;
          const lit = i < litCount;
          m.color.setHex(lit ? 0x621414 : 0x221010);
          m.emissive.setHex(countdownValue === 0 ? 0x36e67a : 0xff281c);
          m.emissiveIntensity = countdownValue === 0 ? 2.4 : lit ? 2.2 : 0.0;
        }
      }
    },
    update(time: number, cameraPos?: THREE.Vector3, _lodScale?: number, camera?: THREE.Camera) {
      sharedUniforms.uTime.value = time;
      skyMesh.visible = photoSkyReady;

      // Animate start gantry cloth pennants gently fluttering in desert wind
      for (let i = 0; i < pennantMeshes.length; i++) {
        const pen = pennantMeshes[i];
        pen.rotation.y = Math.sin(time * 2.8 + i * 1.4) * 0.16;
        pen.rotation.z = Math.sin(time * 1.9 + i * 0.9) * 0.04;
      }

      // Keep sky centered on camera so horizon never shifts
      if (cameraPos) {
        skyMesh.position.copy(cameraPos);
      }

      const activeFrustum = externalFrustum ?? (camera ? cullFrustum : null);
      if (!externalFrustum && camera) {
        cullProjScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        cullFrustum.setFromProjectionMatrix(cullProjScreen);
      }

      // Frustum-cull spatial boulder quadrants & stream 2 km canyon landmarks
      for (let i = 0; i < boulderQuadGroups.length; i++) {
        const bq = boulderQuadGroups[i];
        bq.grp.visible = !activeFrustum || activeFrustum.intersectsSphere(bq.sphere);
      }
      sectorSet.update(time, cameraPos, activeFrustum);

      // Frustum & distance-cull giant additive light shafts (prevents screen-filling overdraw!)
      for (let i = 0; i < shaftMeshes.length; i++) {
        const s = shaftMeshes[i];
        let vis = true;
        if (cameraPos) {
          const dSq = s.position.distanceToSquared(cameraPos);
          vis = dSq < 250 * 250;
        }
        if (vis && activeFrustum) {
          cullTmpSphere.center.copy(s.position);
          cullTmpSphere.radius = 64;
          vis = activeFrustum.intersectsSphere(cullTmpSphere);
        }
        s.visible = vis;
      }

      // Gently bob Forza Horizon Festival hot-air balloons over canyon ridge
      if (balloonInst && basketInst) {
        for (let i = 0; i < balloonEnvs.length; i++) {
          const be = balloonEnvs[i];
          const bobY = be.y + Math.sin(time * 0.36 + be.phase) * 2.4;
          const driftX = be.x + Math.cos(time * 0.14 + be.phase) * 4.5;
          balloonDummy.position.set(driftX, bobY, be.z);
          balloonDummy.rotation.set(0, be.phase + time * 0.08, 0);
          balloonDummy.scale.setScalar(be.scale);
          balloonDummy.updateMatrix();
          balloonInst.setMatrixAt(i, balloonDummy.matrix);
          balloonDummy.position.set(driftX, bobY - 10.6 * be.scale, be.z);
          balloonDummy.scale.setScalar(be.scale);
          balloonDummy.updateMatrix();
          basketInst.setMatrixAt(i, balloonDummy.matrix);
        }
        balloonInst.instanceMatrix.needsUpdate = true;
        basketInst.instanceMatrix.needsUpdate = true;
      }

      // Animate cheering Horizon Festival spectators (~15 Hz throttle to protect frame pacing)
      if (crowdTorsoInst && crowdHeadInst && crowdTorsos.length > 0 && time - crowdLastUpdate > 0.066) {
        crowdLastUpdate = time;
        for (let i = 0; i < crowdTorsos.length; i++) {
          const sp = crowdTorsos[i];
          const bounce = Math.max(0, Math.sin(time * 4.8 + sp.phase)) * 0.12;
          crowdDummy.position.set(sp.x, sp.y + (0.62 + bounce) * sp.scale, sp.z);
          crowdDummy.rotation.set(0, sp.yaw, 0);
          crowdDummy.scale.setScalar(sp.scale);
          crowdDummy.updateMatrix();
          crowdTorsoInst.setMatrixAt(i, crowdDummy.matrix);
          crowdDummy.position.set(sp.x, sp.y + (1.38 + bounce) * sp.scale, sp.z);
          crowdDummy.updateMatrix();
          crowdHeadInst.setMatrixAt(i, crowdDummy.matrix);
        }
        crowdTorsoInst.instanceMatrix.needsUpdate = true;
        crowdHeadInst.instanceMatrix.needsUpdate = true;
      }

      // Orbit broadcast helicopter visibly across the sunlit canyon sky gap right beside the balloons!
      if (heliGroup && heliMainRotor && heliTailRotor) {
        const ha = time * 0.12 + 0.15;
        const hx = crossing.x + Math.sin(ha) * 18 + 6;
        const hz = crossing.z - 42 + Math.cos(ha) * 12;
        const hy = 40 + Math.sin(time * 0.48) * 1.8;
        heliGroup.position.set(hx, hy, hz);
        heliGroup.rotation.y = ha + Math.PI * 0.5;
        heliGroup.rotation.z = -0.14;
        heliMainRotor.rotation.y = time * 32;
        heliTailRotor.rotation.x = time * 42;
      }

      // Gently drift & cull low canyon dust wisps
      for (let i = 0; i < wisps.length; i++) {
        const w = wisps[i];
        const dSq = cameraPos ? w.mesh.position.distanceToSquared(cameraPos) : 0;
        const vis = !cameraPos || dSq < wispCullDistSq;
        w.mesh.visible = vis;
        if (vis) {
          w.mesh.position.x = w.bx + Math.sin(time * w.speed + w.phase) * 5.2;
          w.mesh.position.y = w.by + Math.cos(time * w.speed * 0.7 + w.phase) * 0.45;
          if (cameraPos) {
            w.mesh.lookAt(cameraPos.x, w.mesh.position.y, cameraPos.z);
          }
        }
      }
      for (let i = 0; i < boostZones.length; i++) {
        const bz = boostZones[i];
        bz.mesh.visible = bz.cooldown <= 0;
        if (bz.mesh.visible) {
          bz.mesh.rotation.y = time * 1.4 + i;
        }
      }
    },
    getStats() {
      return {
        culledFrustum: 0,
        culledOcclusion: 0,
        impostorCount: 0,
        quantBytesSaved: 0,
        batchedCount: totalFlags + boulderLists[0].length + boulderLists[1].length + boulderLists[2].length,
      };
    },
    dispose() {
      disposed = true;
      sectorSet.dispose();
      scene.remove(worldRoot);
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
    },
  };
}
