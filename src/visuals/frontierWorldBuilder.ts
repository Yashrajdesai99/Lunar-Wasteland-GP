import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CraterCircuit } from '../track/circuit';
import {
  createHeightGridGroundQuery,
  createRoadRibbonGroundQuery,
  createWorldGroundSampler,
} from '../track/meshRaycaster';
import type { ProceduralTexturePack } from './textures';
import { getWorldSssProfile, SSS_GLSL_HELPERS } from './subsurfaceScattering';
import { buildSectorLandmarks } from './sectorLandmarks';
import type {
  BoostZone,
  BuildWorldOptions,
  SolidCollisionResult,
  WorldCollider,
  WorldHandles,
  WorldLandmarkPin,
} from './worldBuilder';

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
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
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

/** Dual-wave analytical water caustics GLSL (super fast across all GPUs!). */
const FRONTIER_CAUSTICS_GLSL = /* glsl */ `
  float frCaustics(vec2 xz) {
    vec2 p1 = xz * 0.58 + vec2(uTime * 0.48, -uTime * 0.34);
    vec2 p2 = xz * 0.92 + vec2(-uTime * 0.36, uTime * 0.52) + vec2(1.7, 2.3);
    float w1 = sin(p1.x + sin(p1.y * 0.92) * 1.15) * cos(p1.y + cos(p1.x * 0.84) * 1.05);
    float w2 = sin(p2.x - cos(p2.y * 1.08) * 1.05) * cos(p2.y + sin(p2.x * 0.92) * 1.15);
    float r1 = 1.0 - abs(w1);
    float r2 = 1.0 - abs(w2);
    return clamp(pow(max(0.0, r1), 4.0) * 0.78 + pow(max(0.0, r2), 4.0) * 0.68, 0.0, 1.45);
  }
`;

/** Module-level persistent asset caches eliminate duplicate HTTP fetches & hitching on map swaps. */
const frontierTexCache = new Map<string, THREE.Texture>();
const frontierGlbCache = new Map<string, Promise<THREE.Group>>();
const sharedTexLoader = new THREE.TextureLoader();
const sharedGltfLoader = new GLTFLoader();
let cachedWaterNormalTex: THREE.CanvasTexture | null = null;
let cachedSmokePuffTex: THREE.CanvasTexture | null = null;

function loadTexCached(
  url: string,
  srgb: boolean,
  anisotropy: number,
  repeat = 1
): THREE.Texture {
  const key = `${url}|${srgb ? 1 : 0}|${repeat}`;
  const hit = frontierTexCache.get(key);
  if (hit) {
    if (anisotropy > hit.anisotropy) {
      hit.anisotropy = anisotropy;
      hit.needsUpdate = true;
    }
    return hit;
  }
  const t = sharedTexLoader.load(url);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  frontierTexCache.set(key, t);
  return t;
}

function loadGlbCached(url: string): Promise<THREE.Group> {
  let promise = frontierGlbCache.get(url);
  if (!promise) {
    promise = new Promise<THREE.Group>((resolve, reject) => {
      sharedGltfLoader.load(url, (gltf) => resolve(gltf.scene), undefined, reject);
    });
    frontierGlbCache.set(url, promise);
  }
  return promise.then((src) => src.clone(true));
}

/** Generates (once) a seamless tangent-space water ripple normal texture. */
function getWaterNormalTexture(): THREE.CanvasTexture {
  if (cachedWaterNormalTex) return cachedWaterNormalTex;
  const sz = 256;
  const h = new Float32Array(sz * sz);
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const u = (x / sz) * Math.PI * 2;
      const v = (y / sz) * Math.PI * 2;
      h[y * sz + x] =
        Math.sin(u * 3 + Math.sin(v * 2) * 0.8) * 0.35 +
        Math.cos(v * 4 - Math.cos(u * 3) * 0.6) * 0.32 +
        Math.sin((u + v) * 7) * 0.16 +
        Math.cos((u - v * 2) * 6) * 0.17;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = sz;
  canvas.height = sz;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(sz, sz);
  for (let y = 0; y < sz; y++) {
    const ym = (y - 1 + sz) % sz;
    const yp = (y + 1) % sz;
    for (let x = 0; x < sz; x++) {
      const xm = (x - 1 + sz) % sz;
      const xp = (x + 1) % sz;
      const nx = (h[y * sz + xm] - h[y * sz + xp]) * 1.4;
      const ny = (h[ym * sz + x] - h[yp * sz + x]) * 1.4;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const i = (y * sz + x) * 4;
      img.data[i] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.NoColorSpace;
  cachedWaterNormalTex = tex;
  return tex;
}

/** Angular fractured sandstone boulder with baked vertex cavity AO. */
function buildFracturedBoulderGeo(seed: number, detail: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const ao = new Float32Array(pos.count);

  const planes = Array.from({ length: 8 }, () => {
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    return {
      nx: Math.sin(ph) * Math.cos(th),
      ny: Math.cos(ph) * 0.85,
      nz: Math.sin(ph) * Math.sin(th),
      d: 0.56 + rng() * 0.28,
      cut: 0.34 + rng() * 0.32,
    };
  });
  const sx = 0.9 + rng() * 0.38;
  const sy = 0.65 + rng() * 0.4;
  const sz = 0.86 + rng() * 0.38;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let r = 1.0;
    let crevice = 0.0;
    for (const pl of planes) {
      const dot = x * pl.nx + y * pl.ny + z * pl.nz;
      if (dot > pl.d) r -= (dot - pl.d) * pl.cut;
    }
    const nVal = fbm2(x * 2.8 + seed * 0.01, z * 2.8 + y * 2.1);
    const strata = Math.sin(y * 10.5 + nVal * 2.0) * 0.04;
    const pit = Math.max(0, -nVal - 0.14) * 0.22;
    r += nVal * 0.12 + strata - pit;
    crevice += pit * 2.4;

    const ny = y * r * sy;
    pos.setXYZ(i, x * r * sx, ny < -0.52 * sy ? -0.52 * sy : ny, z * r * sz);
    const bottomDark = Math.max(0, Math.min(1, (-y - 0.12) * 1.1));
    ao[i] = Math.max(0.28, Math.min(1.0, 1.0 - crevice * 0.5 - bottomDark * 0.44));
  }
  geo.setAttribute('aCavityAo', new THREE.BufferAttribute(ao, 1));
  geo.computeVertexNormals();
  return geo;
}

/** Soft radial smoke puff sprite texture (cached once). */
function getSmokePuffTexture(): THREE.CanvasTexture {
  if (cachedSmokePuffTex) return cachedSmokePuffTex;
  const sz = 128;
  const canvas = document.createElement('canvas');
  canvas.width = sz;
  canvas.height = sz;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(sz / 2, sz / 2, 4, sz / 2, sz / 2, sz / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.68)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.22)');
  g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, sz, sz);
  cachedSmokePuffTex = new THREE.CanvasTexture(canvas);
  return cachedSmokePuffTex;
}

/**
 * Builds THE LAST FRONTIER directly inside APEX ZERO GP:
 *  - Loads all 5 Blender 5.2 GLB Hero Assets (/models/frontier_*.glb)
 *  - Wires all 24 Blender-generated PBR maps (/textures/frontier/*.png)
 *  - Implements ALL 12 requested rendering features:
 *      Procedural Noise, Normal Mapping, Roughness Map, Ambient Occlusion,
 *      Soft Directional Shadows, Subsurface Scattering, Planar Reflection,
 *      Water Caustics, Fresnel Rim Light, Volumetric Fog, Emissive Bloom,
 *      and ACES Filmic Tone Mapping.
 */
export function buildFrontierWorld(
  scene: THREE.Scene,
  circuit: CraterCircuit,
  _sharedTextures: ProceduralTexturePack,
  isLight: boolean,
  options?: BuildWorldOptions
): WorldHandles {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const attachToScene = options?.attachToScene !== false;
  const worldRoot = new THREE.Group();
  worldRoot.name = 'apex_the_last_frontier_world';
  if (attachToScene) {
    scene.add(worldRoot);
  }

  const crossing = circuit.config.streamCrossing ?? {
    x: 0,
    z: -118,
    halfLength: 24,
    halfWidth: 36,
    waterY: -0.05,
    bedDepth: 0.34,
  };

  const sunDirVec = new THREE.Vector3(
    circuit.config.sunOffset.x,
    circuit.config.sunOffset.y,
    circuit.config.sunOffset.z
  ).normalize();

  const sharedUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirVec.clone() },
    uStreamCenter: { value: new THREE.Vector2(crossing.x, crossing.z) },
    uStreamHalfSize: { value: new THREE.Vector2(crossing.halfWidth, crossing.halfLength) },
    uWaterY: { value: crossing.waterY },
  };

  // Volumetric atmospheric desert haze (only mutate live scene immediately when attached;
  // detached map transitions apply backgroundHex & fog atomically during swap!)
  const backgroundHex = 0xcfb596;
  const fogConfig = {
    hex: circuit.config.fogHex ?? 0xceb08d,
    density: circuit.config.fogDensity ?? 0.00102,
  };
  if (attachToScene) {
    scene.background = new THREE.Color(backgroundHex);
    scene.fog = new THREE.FogExp2(fogConfig.hex, fogConfig.density);
  }

  // Load Blender 5.2 seamless PBR texture maps from persistent module cache (zero duplicate fetches!)
  const aniso = isLight ? 2 : 4;
  const sandAlb = loadTexCached('/textures/frontier/sand_albedo.png', true, aniso, 1);
  const sandNrm = loadTexCached('/textures/frontier/sand_normal.png', false, aniso, 1);
  const sandRgh = loadTexCached('/textures/frontier/sand_rough.png', false, aniso, 1);
  const sandAo = loadTexCached('/textures/frontier/sand_ao.png', false, aniso, 1);

  const rockAlb = loadTexCached('/textures/frontier/rock_albedo.png', true, aniso, 1);
  const rockNrm = loadTexCached('/textures/frontier/rock_normal.png', false, aniso, 1);
  const rockRgh = loadTexCached('/textures/frontier/rock_rough.png', false, aniso, 1);
  const rockAo = loadTexCached('/textures/frontier/rock_ao.png', false, aniso, 1);

  const asphAlb = loadTexCached('/textures/frontier/asphalt_albedo.png', true, aniso, 1);
  const asphNrm = loadTexCached('/textures/frontier/asphalt_normal.png', false, aniso, 1);
  const asphRgh = loadTexCached('/textures/frontier/asphalt_rough.png', false, aniso, 1);
  const asphAo = loadTexCached('/textures/frontier/asphalt_ao.png', false, aniso, 1);

  const rustAlb = loadTexCached('/textures/frontier/rust_albedo.png', true, aniso, 1);
  const rustNrm = loadTexCached('/textures/frontier/rust_normal.png', false, aniso, 1);
  const rustRgh = loadTexCached('/textures/frontier/rust_rough.png', false, aniso, 1);
  const concAlb = loadTexCached('/textures/frontier/concrete_albedo.png', true, aniso, 1);
  const concNrm = loadTexCached('/textures/frontier/concrete_normal.png', false, aniso, 1);
  const waterNormal = getWaterNormalTexture();
  const smokePuffTex = getSmokePuffTexture();
  void rockAo;

  // ── Solid World Collider Spatial Grid (matches APEX WorldHandles contract!) ──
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
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(r) || r <= 0.15) return;
    const q = circuit.querySurface(x, z);
    const minClear = q.halfWidth + (allowNearRoad ? 4.5 : 8.5);
    if (
      Math.abs(q.lateralOffset) < minClear + r * 0.35 &&
      topY > q.groundY + 0.35 &&
      baseY < q.groundY + 3.2
    ) {
      return;
    }
    const idx = colliders.length;
    colliders.push({ x, z, r, baseY, topY, kind });
    const cMinX = Math.floor((x - r) / colCellSize);
    const cMaxX = Math.floor((x + r) / colCellSize);
    const cMinZ = Math.floor((z - r) / colCellSize);
    const cMaxZ = Math.floor((z + r) / colCellSize);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const key = `${cx},${cz}`;
        const list = colGrid.get(key);
        if (list) list.push(idx);
        else colGrid.set(key, [idx]);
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
    const cx = Math.floor(x / colCellSize);
    const cz = Math.floor(z / colCellSize);
    let bestPush = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = colGrid.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const c = colliders[list[i]];
          if (y + 1.8 < c.baseY || y > c.topY) continue;
          const ox = x - c.x;
          const oz = z - c.z;
          const dist = Math.hypot(ox, oz);
          const minD = radius + c.r;
          if (dist < minD) {
            const push = minD - dist;
            if (push > bestPush) {
              bestPush = push;
              out.hit = true;
              out.push = push;
              const inv = dist > 1e-4 ? 1 / dist : 1;
              out.nx = dist > 1e-4 ? ox * inv : 1;
              out.nz = dist > 1e-4 ? oz * inv : 0;
              out.kind = c.kind;
            }
          }
        }
      }
    }
    return out.hit;
  };

  // ── 1. Custom Desert Sky Dome (Rayleigh Azure Zenith -> Dusty Amber Horizon + Fresnel Sun Glow + Clouds) ──
  const earthGroup = new THREE.Group();
  const skyGeo = track(new THREE.SphereGeometry(42000, 32, 18));
  const skyMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: sharedUniforms.uTime,
        uSunDir: sharedUniforms.uSunDir,
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        varying vec3 vDir;
        float sh(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float sn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(sh(i),sh(i+vec2(1,0)),f.x),mix(sh(i+vec2(0,1)),sh(i+vec2(1,1)),f.x),f.y);}
        float sfbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<4;i++){v+=a*sn(p);p=mat2(0.8,-0.6,0.6,0.8)*p*2.05+1.7;a*=0.5;}return v;}
        void main() {
          vec3 d = normalize(vDir);
          vec3 s = normalize(uSunDir);
          float h = max(d.y, 0.0);
          vec3 zenith = vec3(0.16, 0.34, 0.56);
          vec3 horizon = vec3(0.82, 0.66, 0.48);
          vec3 sky = mix(zenith, horizon, pow(1.0 - h, 2.5));
          // Volumetric horizon dust band
          sky = mix(sky, vec3(0.88, 0.72, 0.54), exp(-h * 6.0) * 0.48);
          // Mie solar scatter + HDR blazing sun disc (triggers Emissive Bloom!)
          float sd = max(dot(d, s), 0.0);
          float sunSide = smoothstep(-0.35, 0.85, dot(d, s));
          // Chappuis ozone Belt-of-Venus lavender-rose twilight band opposite sun
          float belt = exp(-pow((h - 0.13) / 0.09, 2.0)) * (1.0 - sunSide);
          sky = mix(sky, vec3(0.62, 0.45, 0.56), belt * 0.28);
          sky += vec3(1.0, 0.76, 0.44) * pow(sd, 10.0) * 0.52;
          sky += vec3(3.8, 3.0, 2.1) * smoothstep(0.9988, 0.9997, sd);
          if (d.y > 0.02) {
            vec2 cuv = d.xz / (d.y + 0.18) + vec2(uTime * 0.006, 0.0);
            float cl = sfbm(cuv * 0.85);
            float alpha = smoothstep(0.49, 0.80, cl) * smoothstep(0.02, 0.16, d.y) * 0.68;
            // 2-tap Beer-Lambert directional sun self-shadowing + silver lining rim
            float clSun = sfbm(cuv * 0.85 + s.xz * 0.16) + sfbm(cuv * 0.85 + s.xz * 0.34);
            float trans = exp(-max(0.0, clSun - 0.88) * 1.45);
            float silver = (1.0 - alpha * 0.78) * pow(sd, 4.0) * 0.68;
            vec3 cCol = mix(vec3(0.36, 0.33, 0.38), mix(vec3(0.88, 0.80, 0.70), vec3(1.18, 0.94, 0.68), pow(sd, 3.0) * 0.6), trans) + vec3(1.1, 0.86, 0.56) * silver;
            sky = mix(sky, cCol, alpha);
          }
          sky += (sh(gl_FragCoord.xy) - 0.5) * 0.004;
          gl_FragColor = vec4(sky, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
  );
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -100;
  earthGroup.add(skyMesh);
  worldRoot.add(earthGroup);

  // ── 2. Procedural Multi-Biome Wasteland Terrain (expanded 28×28 km playable interior!) ──
  const tSegs = isLight ? 96 : 168;
  const tSpan = 28000;
  const tSegSize = tSpan / tSegs;
  const tGeo = track(new THREE.PlaneGeometry(tSpan, tSpan, tSegs, tSegs));
  tGeo.rotateX(-Math.PI / 2);
  const tPos = tGeo.attributes.position as THREE.BufferAttribute;
  const cx = circuit.terrainCenterX;
  const cz = circuit.terrainCenterZ;
  const side = tSegs + 1;
  const heightGrid = new Float32Array(side * side);
  const minX = cx - tSpan * 0.5;
  const minZ = cz - tSpan * 0.5;

  for (let i = 0; i < tPos.count; i++) {
    const wx = tPos.getX(i) + cx;
    const wz = tPos.getZ(i) + cz;
    const q = circuit.querySurface(wx, wz);
    let y = circuit.sampleTerrainBiome(wx, wz).height;
    // Safeguard: clamp lateralOffset to road halfWidth so banked slopes never project upward to bury the asphalt!
    const roadDist = Math.abs(q.lateralOffset);
    const innerFlat = q.halfWidth + tSegSize * 0.72;
    const outerLimit = q.halfWidth + tSegSize * 1.32;
    if (roadDist < outerLimit) {
      const roadY =
        circuit.samples[q.sampleIndex].position.y +
        Math.sin(q.bankAngle) * Math.max(-q.halfWidth, Math.min(q.halfWidth, q.lateralOffset));
      const apronT = Math.max(0, Math.min(1, (roadDist - innerFlat) / Math.max(24, outerLimit - innerFlat)));
      const smoothApron = apronT * apronT * (3 - 2 * apronT);
      const maxBedY = (roadY - 2.6) * (1 - smoothApron) + y * smoothApron;
      y = Math.min(y, maxBedY);
    }
    const dWater = Math.hypot((wx - crossing.x) * 0.85, wz - crossing.z);
    if (dWater < crossing.halfWidth + 14) {
      y = Math.min(y, crossing.waterY - crossing.bedDepth - 0.22);
    }
    tPos.setXYZ(i, wx, y, wz);
    heightGrid[i] = y;
  }
  tGeo.setAttribute('uv2', tGeo.attributes.uv.clone());
  tGeo.computeVertexNormals();
  tGeo.computeBoundingSphere();

  /** Exact bilinear interpolation of the rendered GPU terrain triangles (guarantees ZERO floating props!). */
  const sampleMeshHeight = (wx: number, wz: number): number => {
    const fx = ((wx - minX) / tSpan) * tSegs;
    const fz = ((wz - minZ) / tSpan) * tSegs;
    const ix = Math.max(0, Math.min(tSegs - 1, Math.floor(fx)));
    const iz = Math.max(0, Math.min(tSegs - 1, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - ix));
    const tz = Math.max(0, Math.min(1, fz - iz));
    const h00 = heightGrid[iz * side + ix];
    const h10 = heightGrid[iz * side + ix + 1];
    const h01 = heightGrid[(iz + 1) * side + ix];
    const h11 = heightGrid[(iz + 1) * side + ix + 1];
    return h00 + (h10 - h00) * tx + (h01 - h00) * tz + (h00 - h10 - h01 + h11) * tx * tz;
  };

  const terrainMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sandAlb,
      normalMap: sandNrm,
      roughnessMap: sandRgh,
      aoMap: sandAo,
      aoMapIntensity: 0.75,
      roughness: 0.94,
      metalness: 0.02,
      envMapIntensity: 0.34,
    })
  );
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;
    shader.uniforms.uRockAlb = { value: rockAlb };
    shader.uniforms.uRockNrm = { value: rockNrm };
    shader.uniforms.uRockRgh = { value: rockRgh };
    shader.uniforms.uStreamCenter = sharedUniforms.uStreamCenter;
    shader.uniforms.uStreamHalfSize = sharedUniforms.uStreamHalfSize;
    shader.uniforms.uWaterY = sharedUniforms.uWaterY;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFrPosW;
        varying vec3 vFrNormW;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 fWp = modelMatrix * vec4(transformed, 1.0);
        vFrPosW = fWp.xyz;
        vFrNormW = normalize(mat3(modelMatrix) * objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform sampler2D uRockAlb;
        uniform sampler2D uRockNrm;
        uniform sampler2D uRockRgh;
        uniform vec2 uStreamCenter;
        uniform vec2 uStreamHalfSize;
        uniform float uWaterY;
        varying vec3 vFrPosW;
        varying vec3 vFrNormW;
        ${FRONTIER_CAUSTICS_GLSL}
        ${SSS_GLSL_HELPERS}
        float frHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float frNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(frHash(i),frHash(i+vec2(1,0)),f.x),mix(frHash(i+vec2(0,1)),frHash(i+vec2(1,1)),f.x),f.y);}
        vec3 frTri(sampler2D s, vec3 wp, vec3 wn, float sc){
          vec3 w = pow(abs(wn), vec3(4.0));
          w /= max(w.x + w.y + w.z, 0.0001);
          return texture2D(s, wp.zy*sc).rgb*w.x + texture2D(s, wp.xz*sc).rgb*w.y + texture2D(s, wp.xy*sc).rgb*w.z;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 fWN = normalize(vFrNormW);
        vec3 fWP = vFrPosW;
        float slope = clamp(1.0 - fWN.y, 0.0, 1.0);
        float mN = frNoise(fWP.xz * 0.0085);
        // Dual-scale anti-tiled wind-rippled sand (Blender texture!)
        vec3 s1 = texture2D(map, fWP.xz * 0.055).rgb;
        vec3 s2 = texture2D(map, mat2(0.8,-0.6,0.6,0.8)*(fWP.xz * 0.015) + 0.4).rgb;
        vec3 colSand = mix(s1, s2, 0.35 + 0.30 * mN);
        // Branch-guarded triplanar rock (skips 3 texture fetches across flat sandy plains!)
        float cliffMask = smoothstep(0.24 + (mN - 0.5)*0.08, 0.46, slope);
        vec3 col = colSand;
        if (cliffMask > 0.01) {
          vec3 colRock = frTri(uRockAlb, fWP, fWN, 0.036);
          float strata = 0.5 + 0.5 * sin(fWP.y * 0.22 + frNoise(fWP.xz * 0.02) * 2.5);
          colRock *= mix(vec3(0.66, 0.42, 0.30), vec3(1.06, 0.84, 0.64), strata);
          col = mix(colSand, colRock, cliffMask);
        }
        // Crevice AO darkening on cliffs + macro noise variation
        col *= 0.86 + 0.24 * frNoise(fWP.xz * 0.0028);
        col *= mix(1.0, 0.68, smoothstep(0.28, 0.68, slope));
        // Alkali salt flat pale crust near central oasis start
        float saltD = length(fWP.xz - vec2(0.0, -75.0));
        float saltMask = 1.0 - smoothstep(45.0, 175.0, saltD);
        col = mix(col, mix(col, vec3(0.76, 0.72, 0.64), 0.48), saltMask);
        // Wet dark shoreline & branch-guarded underwater caustics near Alkali Oasis stream!
        vec2 sd = (fWP.xz - uStreamCenter) / uStreamHalfSize;
        float st = 1.0 - smoothstep(0.82, 1.18, max(abs(sd.x), abs(sd.y)));
        if (st > 0.005) {
          float wet = (1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.35, fWP.y)) * st;
          col = mix(col, col * vec3(0.36, 0.30, 0.24), wet * 0.85);
          float sub = smoothstep(uWaterY + 0.03, uWaterY - 0.08, fWP.y) * st;
          if (sub > 0.005) col += vec3(0.42, 0.68, 0.62) * frCaustics(fWP.xz) * sub * 0.65;
        }
        diffuseColor.rgb = col;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rSlope = clamp(1.0 - normalize(vFrNormW).y, 0.0, 1.0);
        float rMask = smoothstep(0.24, 0.46, rSlope);
        if (rMask > 0.01) {
          float rRock = frTri(uRockRgh, vFrPosW, normalize(vFrNormW), 0.036).r;
          roughnessFactor = mix(roughnessFactor, rRock, rMask);
        }
        vec2 rsd = (vFrPosW.xz - uStreamCenter) / uStreamHalfSize;
        float rst = 1.0 - smoothstep(0.82, 1.18, max(abs(rsd.x), abs(rsd.y)));
        if (rst > 0.005) {
          float rwet = (1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.35, vFrPosW.y)) * rst;
          roughnessFactor = mix(roughnessFactor, 0.22, rwet * 0.88);
        }`
      )
      .replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        // --- DUAL-LOBE CHROMATIC SSS + QUARTZ SAND MICRO-GLINTS ---
        vec3 sV = normalize(cameraPosition - vFrPosW);
        vec3 sL = normalize(uSunDir);
        vec3 sN = normalize(vFrNormW);
        float sThick = (1.0 - smoothstep(0.32, 0.68, 1.0 - sN.y)) * (0.45 + 0.55 * clamp(vFrPosW.y * 0.04 + 0.5, 0.0, 1.0));
        gl_FragColor.rgb += evalDualLobeSSS(
          sN, sV, sL,
          vec3(${getWorldSssProfile('frontier').tintRgb.map((c) => c.toFixed(3)).join(', ')}),
          vec3(${getWorldSssProfile('frontier').deepTintRgb.map((c) => c.toFixed(3)).join(', ')}),
          sThick,
          ${getWorldSssProfile('frontier').distortion.toFixed(3)},
          ${getWorldSssProfile('frontier').power.toFixed(3)},
          ${getWorldSssProfile('frontier').wrap.toFixed(3)},
          ${(getWorldSssProfile('frontier').intensity * 0.90).toFixed(3)}
        );
        float sGlint = evalMicroGlint(vFrPosW, sN, sV, sL, length(cameraPosition - vFrPosW));
        gl_FragColor.rgb += vec3(1.0, 0.88, 0.64) * (sGlint * ${getWorldSssProfile('frontier').glintStrength.toFixed(3)} * (1.0 - smoothstep(0.28, 0.55, 1.0 - sN.y)));
        // --- FRESNEL RIM LIGHT on canyon ridges & horizon silhouettes ---
        float rim = pow(1.0 - max(dot(sN, sV), 0.0), 4.0);
        float sunFacing = 0.35 + 0.65 * max(dot(sN, sL), 0.0);
        gl_FragColor.rgb += vec3(0.92, 0.72, 0.48) * rim * sunFacing * 0.16;
        // --- HEIGHT-LAYERED VOLUMETRIC DESERT FLOOR FOG ---
        float camDist = length(cameraPosition - vFrPosW);
        float lowHaze = exp(-max(0.0, vFrPosW.y + 4.0) * 0.038) * (1.0 - exp(-camDist * 0.0022));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.84, 0.70, 0.54), clamp(lowHaze * 0.36, 0.0, 0.42));`
      );
  };
  terrainMat.customProgramCacheKey = () => 'apex-frontier-terrain-v3-dlsss';

  const terrainMesh = new THREE.Mesh(tGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  worldRoot.add(terrainMesh);

  // ── 3. Sculpted Cracked Asphalt Racing Ribbon (Blender PBR Albedo + Normal + Roughness + AO + Oasis Caustics!) ──
  const samples = circuit.samples;
  const rCount = samples.length;
  const rPos = new Float32Array((rCount + 1) * 6 * 3);
  const rUv = new Float32Array((rCount + 1) * 6 * 2);
  const rIdx: number[] = [];

  for (let i = 0; i <= rCount; i++) {
    const s = samples[i % rCount];
    const hw = s.halfWidth;
    const offsets = [-(hw + 14.0), -(hw + 6.5), -hw, hw, hw + 6.5, hw + 14.0];
    const us = [0.0, 0.03, 0.06, 0.94, 0.97, 1.0];
    for (let c = 0; c < 6; c++) {
      const off = offsets[c];
      const vx = s.position.x + s.right.x * off;
      const vz = s.position.z + s.right.z * off;
      const bankLift = Math.max(-hw, Math.min(hw, off)) * Math.sin(s.bankAngle);
      const vy =
        c === 0 || c === 5
          ? s.position.y + bankLift - 18.0
          : c === 1 || c === 4
            ? s.position.y + bankLift - 0.35
            : s.position.y + bankLift + (s.isGap ? -0.45 : 0.04);
      const vi = i * 6 + c;
      rPos[vi * 3] = vx;
      rPos[vi * 3 + 1] = vy;
      rPos[vi * 3 + 2] = vz;
      rUv[vi * 2] = us[c];
      rUv[vi * 2 + 1] = (i / rCount) * (circuit.totalLength / 12.0);
    }
  }
  for (let i = 0; i < rCount; i++) {
    const i0 = i * 6;
    const i1 = (i + 1) * 6;
    for (let c = 0; c < 5; c++) {
      const a = i0 + c;
      const b = i0 + c + 1;
      const d = i1 + c;
      const e = i1 + c + 1;
      rIdx.push(a, b, d, b, e, d);
    }
  }
  const roadGeo = track(new THREE.BufferGeometry());
  roadGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
  roadGeo.setAttribute('uv', new THREE.BufferAttribute(rUv, 2));
  roadGeo.setAttribute('uv2', new THREE.BufferAttribute(rUv.slice(), 2));
  roadGeo.setIndex(rIdx);
  roadGeo.computeVertexNormals();

  const roadMat = track(
    new THREE.MeshStandardMaterial({
      map: asphAlb,
      normalMap: asphNrm,
      normalScale: new THREE.Vector2(0.72, 0.72),
      roughnessMap: asphRgh,
      aoMap: asphAo,
      aoMapIntensity: 0.85,
      roughness: 0.92,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    })
  );
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uStreamCenter = sharedUniforms.uStreamCenter;
    shader.uniforms.uStreamHalfSize = sharedUniforms.uStreamHalfSize;
    shader.uniforms.uWaterY = sharedUniforms.uWaterY;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRdWp;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvRdWp = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec2 uStreamCenter;
        uniform vec2 uStreamHalfSize;
        uniform float uWaterY;
        varying vec3 vRdWp;
        ${FRONTIER_CAUSTICS_GLSL}
        ${SSS_GLSL_HELPERS}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec2 rsd = (vRdWp.xz - uStreamCenter) / uStreamHalfSize;
        float rst = 1.0 - smoothstep(0.82, 1.15, max(abs(rsd.x), abs(rsd.y)));
        float rWet = (1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.34, vRdWp.y)) * rst;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.32, 0.28, 0.24), rWet * 0.85);
        float rSub = smoothstep(uWaterY + 0.03, uWaterY - 0.05, vRdWp.y) * rst;
        diffuseColor.rgb += vec3(0.45, 0.72, 0.66) * frCaustics(vRdWp.xz) * rSub * 0.85;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        vec2 wrsd = (vRdWp.xz - uStreamCenter) / uStreamHalfSize;
        float wrst = 1.0 - smoothstep(0.82, 1.15, max(abs(wrsd.x), abs(wrsd.y)));
        float wwet = (1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.34, vRdWp.y)) * wrst;
        roughnessFactor = mix(roughnessFactor, 0.16, wwet * 0.90);`
      );
  };
  roadMat.customProgramCacheKey = () => 'apex-frontier-road-v1';
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  worldRoot.add(roadMesh);

  // Exact vertical raycaster against rendered asphalt strip & Blender wasteland terrain height grid
  const frRoadSampler = createRoadRibbonGroundQuery({
    circuit,
    positions: rPos,
    ringCount: rCount,
    cols: 6,
    closedSeamRepeated: true,
    drivableColStart: 2,
    drivableColEnd: 3,
    skipGapRings: false,
    ringSearchRadius: 3,
  });
  const frTerrainSampler = createHeightGridGroundQuery({
    minX,
    minZ,
    span: tSpan,
    segs: tSegs,
    heights: heightGrid,
    steepRockNy: 0.72,
  });
  const sampleGround = createWorldGroundSampler({
    circuit,
    roadSampler: frRoadSampler,
    terrainSampler: frTerrainSampler,
    streamCrossing: crossing,
  });

  // ── 4. Real-Time Planar Reflection Mirror Water Pool (throttled & lean for buttery FPS!) ──
  const refSize = isLight ? 96 : 160;
  const reflectionRT = track(
    new THREE.WebGLRenderTarget(refSize, refSize, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    })
  );
  reflectionRT.texture.colorSpace = THREE.LinearSRGBColorSpace;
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
  const waterMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        tReflection: { value: reflectionRT.texture },
        uTexMatrix: { value: textureMatrix },
        tNormal: { value: waterNormal },
        uTime: sharedUniforms.uTime,
        uSunDir: sharedUniforms.uSunDir,
        uHasRealRefl: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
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
      fragmentShader: /* glsl */ `
        uniform sampler2D tReflection;
        uniform sampler2D tNormal;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uHasRealRefl;
        varying vec4 vReflUv;
        varying vec3 vWorldPos;
        varying vec2 vUv;
        void main() {
          vec2 e = abs(vUv * 2.0 - 1.0);
          float warp = sin(vWorldPos.x * 0.22 + 0.7) * 0.06 + cos(vWorldPos.x * 0.55) * 0.03;
          float alphaBank = (1.0 - smoothstep(0.66, 0.99, e.y + warp)) * (1.0 - smoothstep(0.84, 1.0, e.x));
          if (alphaBank <= 0.008) discard;

          vec2 uvA = vWorldPos.xz * 0.08 + vec2(uTime * 0.022, uTime * 0.007);
          vec2 uvB = vWorldPos.xz * 0.14 + vec2(-uTime * 0.014, uTime * 0.018);
          vec3 nA = texture2D(tNormal, uvA).rgb * 2.0 - 1.0;
          vec3 nB = texture2D(tNormal, uvB).rgb * 2.0 - 1.0;
          vec3 N = normalize(vec3((nA.x + nB.x) * 0.04, 1.0, (nA.y + nB.y) * 0.04));

          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          // Physical Schlick Fresnel Rim!
          float fresnel = clamp(0.08 + 0.90 * pow(1.0 - ndotv, 3.2), 0.08, 0.96);

          vec4 projUv = vReflUv;
          projUv.xy += N.xz * projUv.w * 0.042;
          vec3 reflCol = texture2DProj(tReflection, projUv).rgb;
          vec3 R = reflect(-V, N);
          vec3 skyFallback = mix(vec3(0.76, 0.58, 0.40), vec3(0.16, 0.38, 0.58), smoothstep(0.02, 0.52, max(0.0, R.y)));
          reflCol = mix(skyFallback, reflCol, uHasRealRefl);

          // Oasis subsurface turquoise glow along shallow sun-lit edges
          vec3 L = normalize(uSunDir);
          float sssWater = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * (1.0 - e.y) * 0.35;
          vec3 oasisTint = vec3(0.035, 0.25, 0.31) + vec3(0.08, 0.32, 0.28) * sssWater;

          vec3 H = normalize(L + V);
          float spec = pow(max(0.0, dot(N, H)), 210.0) * 1.85;
          vec3 sunSparkle = vec3(1.0, 0.80, 0.52) * spec;

          float foam = smoothstep(0.76, 0.91, e.y + warp) * (1.0 - smoothstep(0.92, 0.99, e.y + warp));
          vec3 outCol = mix(oasisTint, reflCol, 0.52 + fresnel * 0.45) + sunSparkle + vec3(0.84, 0.78, 0.68) * foam * 0.16;
          float outA = clamp(alphaBank * (0.28 + fresnel * 0.66 + (1.0 - e.y) * 0.10), 0.0, 0.96);
          gl_FragColor = vec4(outCol, outA);
        }
      `,
      transparent: true,
      depthWrite: false,
    })
  );
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.set(crossing.x, crossing.waterY, crossing.z);
  waterMesh.renderOrder = 3;
  worldRoot.add(waterMesh);

  // Planar reflection render callback with oblique near-plane clip + Frame Booster throttle
  let isReflecting = false;
  let reflFrameCount = 0;
  let hasInitialRefl = false;
  const lastReflCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
  let activeBoostMode: 'off' | 'balanced' | 'turbo' | 'max' = 'off';
  let reflCadence = isLight ? 6 : 4;
  let reflEnabled = true;
  const volumetricShafts: THREE.Mesh[] = [];
  const reflectionHiddenGroups: THREE.Object3D[] = [];

  waterMesh.onBeforeRender = (renderer, scn, cam) => {
    if (disposed || !worldRoot.parent || isReflecting || !(cam instanceof THREE.PerspectiveCamera)) return;
    if (!reflEnabled) {
      waterMat.uniforms.uHasRealRefl.value = 0.0;
      return;
    }
    reflectorWorldPosition.setFromMatrixPosition(waterMesh.matrixWorld);
    cameraWorldPosition.setFromMatrixPosition(cam.matrixWorld);
    if (cameraWorldPosition.distanceTo(reflectorWorldPosition) > 165) {
      waterMat.uniforms.uHasRealRefl.value = 0.0;
      return;
    }
    waterMat.uniforms.uHasRealRefl.value = 1.0;

    normal.set(0, 1, 0);
    view.subVectors(reflectorWorldPosition, cameraWorldPosition);
    if (view.dot(normal) > 0) return;

    const camMovedSq = cameraWorldPosition.distanceToSquared(lastReflCamPos);
    reflFrameCount++;
    if (hasInitialRefl && camMovedSq < 64 && (camMovedSq < 0.08 || reflFrameCount % reflCadence !== 0)) return;
    hasInitialRefl = true;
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

    textureMatrix.set(0.5,0,0,0.5, 0,0.5,0,0.5, 0,0,0.5,0.5, 0,0,0,1);
    textureMatrix.multiply(mirrorCamera.projectionMatrix);
    textureMatrix.multiply(mirrorCamera.matrixWorldInverse);
    textureMatrix.multiply(waterMesh.matrixWorld);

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

    const prevVis = waterMesh.visible;
    const savedShafts = volumetricShafts.map((s) => s.visible);
    const savedHidden = reflectionHiddenGroups.map((o) => o.visible);
    waterMesh.visible = false;
    volumetricShafts.forEach((s) => (s.visible = false));
    reflectionHiddenGroups.forEach((o) => (o.visible = false));

    isReflecting = true;
    const currentRT = renderer.getRenderTarget();
    const currentShadowAuto = renderer.shadowMap.autoUpdate;
    try {
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(reflectionRT);
      renderer.clear();
      renderer.render(scn, mirrorCamera);
    } finally {
      renderer.setRenderTarget(currentRT);
      renderer.shadowMap.autoUpdate = currentShadowAuto;
      isReflecting = false;
      waterMesh.visible = prevVis;
      volumetricShafts.forEach((s, idx) => (s.visible = savedShafts[idx]));
      reflectionHiddenGroups.forEach((o, idx) => (o.visible = savedHidden[idx]));
    }
  };

  // ── 5. Load All 5 Sculpted Blender 5.2 GLB Hero Landmarks (module-cached + no mid-race hitch!) ──
  const flareLights: THREE.Mesh[] = [];
  let beaconPivot: THREE.Object3D | null = null;
  let flareLight: THREE.PointLight | null = null;

  const patchLandmarkFresnel = (obj: THREE.Object3D) => {
    let meshIdx = 0;
    obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      meshIdx++;
      // Selective shadow casting: only every hero/major part casts shadows (keeps GPU shadow pass ultra fast!)
      const box = child.geometry?.boundingBox;
      const bigPart = !box || (box.max.y - box.min.y > 2.2 || box.max.x - box.min.x > 2.5);
      child.castShadow = !isLight && bigPart && meshIdx <= 18;
      child.receiveShadow = true;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
        if (mat.emissive && (mat.emissive.r + mat.emissive.g + mat.emissive.b) > 0.2) {
          mat.emissiveIntensity = Math.max(mat.emissiveIntensity || 1.0, 6.5);
          flareLights.push(child);
        } else if (!isLight) {
          mat.envMapIntensity = Math.max(mat.envMapIntensity, 0.72);
        }
      }
    });
  };

  let disposed = false;
  const loadHeroGlb = (
    url: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    onLoaded?: (root: THREE.Group) => void
  ) => {
    void loadGlbCached(url)
      .then((root) => {
        if (disposed) return;
        root.position.set(x, y, z);
        root.rotation.y = yaw;
        root.scale.setScalar(scale);
        patchLandmarkFresnel(root);
        worldRoot.add(root);
        onLoaded?.(root);
      })
      .catch(() => {
        // Silent fallback if asset skipped
      });
  };

  // Helper: massive tapered sandstone abutment rock pillar anchoring Canyon Arch ends solidly into ground/cliffs
  const archPillarMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: rockAlb,
      normalMap: rockNrm,
      roughnessMap: rockRgh,
      roughness: 0.94,
      metalness: 0.01,
    })
  );
  const addArchButtresses = (ax: number, az: number, yaw: number, halfSpan: number) => {
    const grp = new THREE.Group();
    grp.position.set(ax, 0, az);
    grp.rotation.y = yaw;
    for (const sx of [-halfSpan, halfSpan]) {
      const geo = track(new THREE.CylinderGeometry(8.8, 12.8, 38, 12));
      const p = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const vx = p.getX(i);
        const vy = p.getY(i);
        const vz = p.getZ(i);
        const n = 0.88 + Math.sin(vy * 0.45 + vx * 0.25) * 0.14;
        p.setXYZ(i, vx * n * 1.15, vy, vz * n * 1.05);
      }
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, archPillarMat);
      m.position.set(sx, -5.5, 0); // extends y=-24.5 up to y=+13.5 gripping arch shoulders solidly!
      m.castShadow = !isLight;
      m.receiveShadow = true;
      grp.add(m);
    }
    worldRoot.add(grp);
  };

  // Hero 1: Blender Natural Sandstone Rock Arch spanning dead-straight over Alkali Oasis (-Z)!
  const s0Hw = samples[0].halfWidth;
  const archHalfClear = s0Hw + 16.0;
  loadHeroGlb('/models/frontier_canyon_arch.glb', 0, -11.5, -1880, 0.0, 1.48);
  addArchButtresses(0, -1880, 0.0, archHalfClear + 8.0);
  registerCollider(-archHalfClear - 6, -1880, 6.8, -12, 28, 'pillar', true);
  registerCollider(archHalfClear + 6, -1880, 6.8, -12, 28, 'pillar', true);
  landmarks.push({ x: 0, z: -1180, kind: 'arch' });

  // Hero 2: Blender Burning Refinery Complex at heart of expanded Northern Refinery Bowl!
  const refX = 4200;
  const refZ = -3400;
  const refBaseY = sampleMeshHeight(refX, refZ);
  loadHeroGlb('/models/frontier_refinery.glb', refX, refBaseY - 2.2, refZ, -0.45, 2.2);
  registerCollider(refX, refZ, 32, -5, 110, 'structure');
  landmarks.push({ x: refX, z: refZ, kind: 'reactor' });

  // Hero 3: Blender Broken Suspension Bridge spanning across Black Canyon right after Bunker exit!
  const bridgeSmp = circuit.getSampleAtS(circuit.totalLength * 0.468);
  const bridgeYaw = Math.atan2(bridgeSmp.tangent.x, bridgeSmp.tangent.z) + Math.PI * 0.5;
  loadHeroGlb(
    '/models/frontier_bridge_ruin.glb',
    bridgeSmp.position.x,
    bridgeSmp.position.y - 10.5,
    bridgeSmp.position.z,
    bridgeYaw,
    1.55
  );
  landmarks.push({ x: bridgeSmp.position.x, z: bridgeSmp.position.z, kind: 'arch' });

  // Hero 4: Blender Giant Scrapyard Tower framing Scrapyard Leap!
  const towerX = -450;
  const towerZ = 6250;
  loadHeroGlb('/models/frontier_scrap_tower.glb', towerX, sampleMeshHeight(towerX, towerZ) - 2.5, towerZ, 0.52, 2.0, (root) => {
    const lamp = new THREE.Mesh(
      track(new THREE.SphereGeometry(1.4, 12, 10)),
      track(new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 1.8, 0.25) }))
    );
    lamp.position.set(0, 61.2, 0);
    root.add(lamp);
    flareLights.push(lamp);
    const bp = new THREE.Group();
    bp.position.set(0, 61.2, 0);
    const bl = new THREE.PointLight(0xff8e1a, 58, 260, 1.45);
    bp.add(bl);
    root.add(bp);
    beaconPivot = bp;
  });
  registerCollider(towerX, towerZ, 20.0, -5, 110, 'structure');
  landmarks.push({ x: towerX, z: towerZ, kind: 'tower' });

  // Hero 5: Blender War-Rig Fuel Tanker Wrecks (Alkali Oasis & Iron Graveyard — strictly off asphalt!)
  const tanker1X = -(s0Hw + 16.5);
  const tanker1Z = -720;
  const tankerY = sampleMeshHeight(tanker1X, tanker1Z);
  loadHeroGlb('/models/frontier_tanker_wreck.glb', tanker1X, tankerY - 0.85, tanker1Z, -0.35, 1.15, (root) => {
    root.rotation.z = -0.05;
    root.rotation.x = 0.0;
  });
  registerCollider(tanker1X, tanker1Z, 5.8, -3, 6, 'structure', false);

  const gyTankSmp = circuit.getSampleAtS(circuit.totalLength * 0.555);
  const gyOff = -(gyTankSmp.halfWidth + 16.5);
  const gyTx = gyTankSmp.position.x + gyTankSmp.right.x * gyOff;
  const gyTz = gyTankSmp.position.z + gyTankSmp.right.z * gyOff;
  loadHeroGlb('/models/frontier_tanker_wreck.glb', gyTx, sampleMeshHeight(gyTx, gyTz) - 0.85, gyTz, 1.15, 1.18, (root) => {
    root.rotation.z = 0.06;
  });
  registerCollider(gyTx, gyTz, 6.0, -3, 6, 'structure', false);

  // Second weathered Canyon Arch framing Iron Graveyard approach!
  const arch2Smp = circuit.getSampleAtS(circuit.totalLength * 0.506);
  const arch2Yaw = Math.atan2(arch2Smp.tangent.x, arch2Smp.tangent.z);
  loadHeroGlb(
    '/models/frontier_canyon_arch.glb',
    arch2Smp.position.x,
    arch2Smp.position.y - 11.5,
    arch2Smp.position.z,
    arch2Yaw,
    1.48
  );
  addArchButtresses(arch2Smp.position.x, arch2Smp.position.z, arch2Yaw, arch2Smp.halfWidth + 24.0);

  // ── 5b. SECTOR 04 // INTERIOR BUNKER TUNNEL (Drive-through reinforced concrete arch vault!) ──
  const bunkerRanges = circuit.config.tunnelRanges ?? [];
  const bunkerGroup = new THREE.Group();
  bunkerGroup.name = 'frontier_interior_bunker_tunnel';
  const tunnelConcMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xbcb3a4,
      map: concAlb,
      normalMap: concNrm,
      roughness: 0.9,
      metalness: 0.05,
      side: THREE.DoubleSide,
    })
  );
  const tunnelRibMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x45413e,
      map: rustAlb,
      normalMap: rustNrm,
      roughnessMap: rustRgh,
      roughness: 0.72,
      metalness: 0.58,
    })
  );
  const tunnelLightMat = track(
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 2.25, 0.72) })
  );
  const chevronCanvas = document.createElement('canvas');
  chevronCanvas.width = 512;
  chevronCanvas.height = 128;
  const cctx = chevronCanvas.getContext('2d')!;
  cctx.fillStyle = '#18191C';
  cctx.fillRect(0, 0, 512, 128);
  cctx.fillStyle = '#F2C200';
  for (let x = -64; x < 560; x += 64) {
    cctx.beginPath();
    cctx.moveTo(x, 118);
    cctx.lineTo(x + 28, 118);
    cctx.lineTo(x + 60, 10);
    cctx.lineTo(x + 32, 10);
    cctx.closePath();
    cctx.fill();
  }
  const chevronTex = track(new THREE.CanvasTexture(chevronCanvas));
  chevronTex.wrapS = THREE.RepeatWrapping;
  chevronTex.wrapT = THREE.ClampToEdgeWrapping;
  chevronTex.colorSpace = THREE.SRGBColorSpace;
  const chevronWallMat = track(
    new THREE.MeshBasicMaterial({ map: chevronTex })
  );

  // Overhead stenciled bunker portal sign texture
  const makePortalSignTex = (text: string) => {
    const cv = document.createElement('canvas');
    cv.width = 1024;
    cv.height = 160;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#121316';
    ctx.fillRect(0, 0, 1024, 160);
    ctx.fillStyle = '#F2C200';
    ctx.fillRect(0, 0, 1024, 12);
    ctx.fillRect(0, 148, 1024, 12);
    ctx.fillStyle = '#EDE8DF';
    ctx.font = 'bold 62px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 512, 84);
    const tx = track(new THREE.CanvasTexture(cv));
    tx.colorSpace = THREE.SRGBColorSpace;
    return tx;
  };
  const portalSignMat = track(
    new THREE.MeshBasicMaterial({ map: makePortalSignTex('SECTOR 04  //  BUNKER TUNNEL') })
  );

  const ribStepGeo = track(new THREE.BoxGeometry(1.15, 11.4, 1.35));
  const ventDuctGeo = track(new THREE.CylinderGeometry(0.62, 0.62, 13.5, 8));
  ventDuctGeo.rotateX(Math.PI / 2);
  const ceilLightGeo = track(new THREE.BoxGeometry(0.55, 0.25, 7.2));
  const sideStripeGeo = track(new THREE.BoxGeometry(0.18, 0.85, 6.4));
  const wallGlowGeo = track(new THREE.BoxGeometry(0.16, 0.24, 3.6));
  const warnLightGeo = track(new THREE.SphereGeometry(0.6, 8, 8));
  const portalSignGeo = track(new THREE.PlaneGeometry(18, 2.8));
  const topBeamGeoCache = new Map<number, THREE.BoxGeometry>();
  const fasciaGeoCache = new Map<number, THREE.BoxGeometry>();

  const tunnelRoofMats: THREE.Vector3[] = [];
  for (const tr of bunkerRanges) {
    const startS = circuit.totalLength * tr.startFrac;
    const endS = circuit.totalLength * tr.endFrac;
    const totalSegs = 34;
    const segStep = (endS - startS) / totalSegs;
    const portalMid = circuit.getSampleAtS((startS + endS) * 0.5);
    landmarks.push({ x: portalMid.position.x, z: portalMid.position.z, kind: 'shed' });

    // Build curved concrete inner shell vertices seamlessly along spline
    const shellPos: number[] = [];
    const shellUv: number[] = [];
    const shellIdx: number[] = [];
    const arcSegs = 9;
    for (let i = 0; i <= totalSegs; i++) {
      const s = circuit.getSampleAtS(startS + i * segStep);
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);
      const rx = s.halfWidth + 2.5;
      const wallH = 6.2;
      const archH = 5.4;

      for (let a = 0; a <= arcSegs; a++) {
        const th = Math.PI * (a / arcSegs); // 0 (right) -> PI (left)
        const lat = Math.cos(th) * rx;
        const upY = Math.sin(th) * archH + wallH * (a === 0 || a === arcSegs ? -0.32 : Math.sin(th) * 0.1 + 0.56);
        shellPos.push(
          s.position.x + s.right.x * lat,
          s.position.y + upY,
          s.position.z + s.right.z * lat
        );
        shellUv.push(a / arcSegs, i * 0.35);
      }

      // Skip every 6th vault panel at top for skylight shaft daylight? Keep concrete rib solid + crisp beams!
      if (i % 1 === 0) {
        const frame = new THREE.Group();
        frame.position.set(s.position.x, s.position.y, s.position.z);
        frame.rotation.y = yaw;

        // Left & right reinforced blast pillars
        for (const side of [-1, 1]) {
          const px = side * (s.halfWidth + 2.15);
          const pillar = new THREE.Mesh(ribStepGeo, tunnelRibMat);
          pillar.position.set(px, 5.1, 0);
          frame.add(pillar);
          // Warm glowing amber guide light strips on eye-level blast wall
          if (i % 2 === 0 && i < totalSegs) {
            const stripe = new THREE.Mesh(sideStripeGeo, chevronWallMat);
            stripe.position.set(side * (s.halfWidth + 1.48), 2.15, 0);
            frame.add(stripe);
            const wallGlow = new THREE.Mesh(wallGlowGeo, tunnelLightMat);
            wallGlow.position.set(side * (s.halfWidth + 1.5), 4.2, 0);
            frame.add(wallGlow);
          }
          // Solid outer wall collider placed cleanly behind the track barrier clamp to prevent snagging!
          const wx = s.position.x + s.right.x * side * (s.halfWidth + 4.1);
          const wz = s.position.z + s.right.z * side * (s.halfWidth + 4.1);
          registerCollider(wx, wz, 1.2, s.position.y - 2, s.position.y + 11, 'pillar', false);
        }

        // Cross ceiling steel truss beam (shared geometry bucketed to nearest 0.5m)
        const beamW = Math.round((s.halfWidth + 2.8) * 4) / 2;
        let topBeamGeo = topBeamGeoCache.get(beamW);
        if (!topBeamGeo) {
          topBeamGeo = track(new THREE.BoxGeometry(beamW, 1.15, 1.35));
          topBeamGeoCache.set(beamW, topBeamGeo);
        }
        const topBeam = new THREE.Mesh(topBeamGeo, tunnelRibMat);
        topBeam.position.set(0, 10.6, 0);
        frame.add(topBeam);

        // Twin ceiling industrial ventilation ducts + centerline warm sodium light strip
        if (i < totalSegs) {
          for (const dx of [-5.2, 5.2]) {
            const duct = new THREE.Mesh(ventDuctGeo, tunnelConcMat);
            duct.position.set(dx, 9.55, segStep * 0.5);
            frame.add(duct);
          }
          if (i % 2 === 0) {
            const cl = new THREE.Mesh(ceilLightGeo, tunnelLightMat);
            cl.position.set(0, 9.95, segStep * 0.5);
            frame.add(cl);
            flareLights.push(cl);
          }
        }

        // Monumental stenciled portal bulkhead at entrance (i=0) & exit (i=totalSegs)
        if (i === 0 || i === totalSegs) {
          const fasciaW = Math.round((s.halfWidth + 5.2) * 4) / 2;
          let fasciaGeo = fasciaGeoCache.get(fasciaW);
          if (!fasciaGeo) {
            fasciaGeo = track(new THREE.BoxGeometry(fasciaW, 4.2, 2.2));
            fasciaGeoCache.set(fasciaW, fasciaGeo);
          }
          const fascia = new THREE.Mesh(fasciaGeo, tunnelConcMat);
          fascia.position.set(0, 12.1, 0);
          frame.add(fascia);
          const sign = new THREE.Mesh(portalSignGeo, portalSignMat);
          sign.position.set(0, 12.1, i === 0 ? -1.16 : 1.16);
          if (i === 0) sign.rotation.y = Math.PI;
          frame.add(sign);
          const warnL = new THREE.Mesh(warnLightGeo, tunnelLightMat);
          warnL.position.set(-10.5, 12.1, i === 0 ? -1.3 : 1.3);
          const warnR = warnL.clone();
          warnR.position.x = 10.5;
          frame.add(warnL, warnR);
          flareLights.push(warnL, warnR);
          tunnelRoofMats.push(new THREE.Vector3(s.position.x, s.position.y + 4, s.position.z));
        }

        bunkerGroup.add(frame);
      }
    }

    const row = arcSegs + 1;
    for (let i = 0; i < totalSegs; i++) {
      // Leave rhythmic daylight skylight gap every 6th bay for jaw-dropping light contrast!
      const isSkylight = i > 2 && i < totalSegs - 2 && i % 6 === 3;
      for (let a = 0; a < arcSegs; a++) {
        if (isSkylight && a >= 3 && a <= 5) continue;
        const p0 = i * row + a;
        const p1 = p0 + 1;
        const p2 = p0 + row;
        const p3 = p2 + 1;
        shellIdx.push(p0, p2, p1, p1, p2, p3);
      }
    }
    const shellGeo = track(new THREE.BufferGeometry());
    shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(shellPos, 3));
    shellGeo.setAttribute('uv', new THREE.Float32BufferAttribute(shellUv, 2));
    shellGeo.setIndex(shellIdx);
    shellGeo.computeVertexNormals();
    const shellMesh = new THREE.Mesh(shellGeo, tunnelConcMat);
    shellMesh.receiveShadow = true;
    bunkerGroup.add(shellMesh);
  }
  worldRoot.add(bunkerGroup);
  reflectionHiddenGroups.push(bunkerGroup);
  void tunnelRoofMats;

  // ── 5c. FULL INTERIOR / INFIELD EXPLORATION POIs (Helipad Depot, Radar Array, Container Yard & Rally Trail!) ──
  const interiorGroup = new THREE.Group();
  interiorGroup.name = 'frontier_interior_pois';

  // (A) Abandoned Helipad & Fuel Depot at (-2150, -2950)
  const depotX = -2150;
  const depotZ = -2950;
  const depotY = sampleMeshHeight(depotX, depotZ);
  const depotGrp = new THREE.Group();
  depotGrp.position.set(depotX, depotY, depotZ);

  const heliCv = document.createElement('canvas');
  heliCv.width = 512;
  heliCv.height = 512;
  const hctx = heliCv.getContext('2d')!;
  hctx.fillStyle = '#33312E';
  hctx.fillRect(0, 0, 512, 512);
  hctx.strokeStyle = '#EDE8DF';
  hctx.lineWidth = 18;
  hctx.beginPath();
  hctx.arc(256, 256, 178, 0, Math.PI * 2);
  hctx.stroke();
  hctx.fillStyle = '#F2C200';
  hctx.fillRect(178, 148, 34, 216);
  hctx.fillRect(300, 148, 34, 216);
  hctx.fillRect(178, 238, 156, 36);
  const heliTex = track(new THREE.CanvasTexture(heliCv));
  heliTex.colorSpace = THREE.SRGBColorSpace;
  const heliPad = new THREE.Mesh(
    track(new THREE.CylinderGeometry(18, 19.5, 1.4, 20)),
    track(new THREE.MeshStandardMaterial({ map: heliTex, roughness: 0.9, metalness: 0.05 }))
  );
  heliPad.position.y = 0.05;
  heliPad.receiveShadow = true;
  depotGrp.add(heliPad);

  // 3 Towering Fuel Silos + connecting manifold
  const siloMat = track(
    new THREE.MeshStandardMaterial({ map: rustAlb, normalMap: rustNrm, roughnessMap: rustRgh, color: 0xb99a7a, roughness: 0.72, metalness: 0.45 })
  );
  for (let si = 0; si < 3; si++) {
    const sx = -26 + si * 11.5;
    const sz = -28;
    const silo = new THREE.Mesh(track(new THREE.CylinderGeometry(4.4, 4.4, 15.5, 16)), siloMat);
    silo.position.set(sx, 7.2, sz);
    silo.castShadow = !isLight;
    silo.receiveShadow = true;
    depotGrp.add(silo);
    const cap = new THREE.Mesh(track(new THREE.CylinderGeometry(4.6, 4.6, 0.8, 16)), tunnelRibMat);
    cap.position.set(sx, 15.0, sz);
    depotGrp.add(cap);
    registerCollider(depotX + sx, depotZ + sz, 4.9, depotY - 1, depotY + 17, 'structure');
  }
  const radioMast = new THREE.Mesh(track(new THREE.CylinderGeometry(0.45, 1.3, 38, 6)), tunnelRibMat);
  radioMast.position.set(24, 18.5, -22);
  depotGrp.add(radioMast);
  const mastBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.85, 8, 8)), tunnelLightMat);
  mastBeacon.position.set(24, 38.2, -22);
  depotGrp.add(mastBeacon);
  flareLights.push(mastBeacon);
  interiorGroup.add(depotGrp);
  landmarks.push({ x: depotX, z: depotZ, kind: 'dome' });

  // (B) Desert Radar Relay Array at (-2400, 3600)
  const radX = -2400;
  const radZ = 3600;
  const radY = sampleMeshHeight(radX, radZ);
  const radGrp = new THREE.Group();
  radGrp.position.set(radX, radY, radZ);
  const radBase = new THREE.Mesh(track(new THREE.BoxGeometry(16, 6.2, 12)), tunnelConcMat);
  radBase.position.y = 2.6;
  radBase.receiveShadow = true;
  radGrp.add(radBase);
  registerCollider(radX, radZ, 8.6, radY - 1, radY + 12, 'structure');
  const dishPivot = new THREE.Group();
  dishPivot.position.set(0, 14.2, 0);
  const dishPedestal = new THREE.Mesh(track(new THREE.CylinderGeometry(1.1, 2.2, 9.2, 8)), tunnelRibMat);
  dishPedestal.position.y = 9.8;
  radGrp.add(dishPedestal);
  const dishBowl = new THREE.Mesh(
    track(new THREE.CylinderGeometry(11.5, 2.2, 3.6, 18, 1, true)),
    track(new THREE.MeshStandardMaterial({ color: 0xd6cfc2, roughness: 0.65, metalness: 0.35, side: THREE.DoubleSide }))
  );
  dishBowl.rotation.x = Math.PI * 0.34;
  dishPivot.add(dishBowl);
  const dishFeed = new THREE.Mesh(track(new THREE.CylinderGeometry(0.18, 0.25, 7.5, 6)), tunnelRibMat);
  dishFeed.position.set(0, 2.5, 3.4);
  dishFeed.rotation.x = Math.PI * 0.34;
  dishPivot.add(dishFeed);
  radGrp.add(dishPivot);
  interiorGroup.add(radGrp);
  landmarks.push({ x: radX, z: radZ, kind: 'crane' });

  // (C) Iron Graveyard Shipping Container Yard + Infield Rally Jump Kickers
  const contGeo = track(new THREE.BoxGeometry(3.2, 3.0, 10.2));
  const contColors = [0x8c3a22, 0x4b5344, 0x474e56, 0xb8ad98, 0xa86426];
  const contMats = contColors.map((col) =>
    track(new THREE.MeshStandardMaterial({ color: col, roughness: 0.84, metalness: 0.25 }))
  );
  const contRng = mulberry32(441122);
  for (let i = 0; i < 20; i++) {
    const tFrac = 0.52 + (i / 20) * 0.085;
    const cs = circuit.getSampleAtS(circuit.totalLength * tFrac);
    const side = i % 2 === 0 ? -1 : 1;
    const off = cs.halfWidth + 16.5 + contRng() * 20.0;
    const cxP = cs.position.x + cs.right.x * side * off;
    const czP = cs.position.z + cs.right.z * side * off;
    const cyP = sampleMeshHeight(cxP, czP);
    const yawP = Math.atan2(cs.tangent.x, cs.tangent.z) + (contRng() - 0.5) * 0.65;
    const box = new THREE.Mesh(contGeo, contMats[i % contMats.length]);
    box.position.set(cxP, cyP + 1.1, czP);
    box.rotation.y = yawP;
    box.receiveShadow = true;
    interiorGroup.add(box);
    if (contRng() > 0.55) {
      const box2 = new THREE.Mesh(contGeo, contMats[(i + 2) % contMats.length]);
      box2.position.set(cxP, cyP + 4.1, czP);
      box2.rotation.y = yawP + (contRng() - 0.5) * 0.14;
      interiorGroup.add(box2);
    }
    registerCollider(cxP, czP, 4.4, cyP - 1, cyP + 7.5, 'structure', true);
  }

  // (D) Packed Dirt Infield Rally Trail connecting Oasis <-> Depot <-> Refinery <-> Radar <-> Scrapyard!
  const trailNodes: Array<[number, number]> = [
    [-2150, -2950],
    [-400, -2400],
    [1800, -2900],
    [4200, -3400],
    [2200, -400],
    [1200, 2200],
    [-2400, 3600],
    [-450, 6250],
  ];
  const trailMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x8b6745,
      roughness: 0.96,
      metalness: 0.01,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  for (let i = 0; i < trailNodes.length - 1; i++) {
    const [ax, az] = trailNodes[i];
    const [bx, bz] = trailNodes[i + 1];
    const segs = 14;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const rx = -dz / len;
    const rz = dx / len;
    const tVerts: number[] = [];
    const tIdx: number[] = [];
    for (let k = 0; k <= segs; k++) {
      const u = k / segs;
      const px = ax + dx * u;
      const pz = az + dz * u;
      const py = sampleMeshHeight(px, pz) + 0.14;
      tVerts.push(px - rx * 4.5, py, pz - rz * 4.5, px + rx * 4.5, py, pz + rz * 4.5);
      if (k < segs) {
        const b0 = k * 2;
        tIdx.push(b0, b0 + 2, b0 + 1, b0 + 1, b0 + 2, b0 + 3);
      }
    }
    const tg = track(new THREE.BufferGeometry());
    tg.setAttribute('position', new THREE.Float32BufferAttribute(tVerts, 3));
    tg.setIndex(tIdx);
    tg.computeVertexNormals();
    const tm = new THREE.Mesh(tg, trailMat);
    tm.receiveShadow = true;
    interiorGroup.add(tm);
  }
  worldRoot.add(interiorGroup);
  reflectionHiddenGroups.push(interiorGroup);

  // Live Roaring Flare Flame & Soft Billowing Radial Smoke Plume above Burning Refinery stack!
  const flareTip = new THREE.Vector3(refX + 7, refBaseY + 86.0, refZ - 24);
  flareLight = new THREE.PointLight(0xff7818, 240, 310, 1.4);
  flareLight.position.copy(flareTip).add(new THREE.Vector3(0, 5, 0));
  worldRoot.add(flareLight);

  const rng = mulberry32(887766);
  const fCount = 55;
  const fSeeds = new Float32Array(fCount);
  const fAngs = new Float32Array(fCount);
  for (let i = 0; i < fCount; i++) {
    fSeeds[i] = rng();
    fAngs[i] = rng() * Math.PI * 2;
  }
  const fGeo = track(new THREE.BufferGeometry());
  fGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fCount * 3), 3));
  fGeo.setAttribute('aSeed', new THREE.BufferAttribute(fSeeds, 1));
  fGeo.setAttribute('aAng', new THREE.BufferAttribute(fAngs, 1));
  const fMat = track(
    new THREE.ShaderMaterial({
      uniforms: { uTime: sharedUniforms.uTime, uOrigin: { value: flareTip } },
      vertexShader: /* glsl */ `
        attribute float aSeed; attribute float aAng;
        uniform float uTime; uniform vec3 uOrigin;
        varying float vLife;
        void main() {
          float life = fract(aSeed + uTime * 1.15);
          vLife = life;
          float r = (1.0 - life * 0.45) * 1.8 * (0.4 + 0.6 * sin(aAng));
          vec3 p = uOrigin + vec3(cos(aAng + uTime*2.0)*r + life*life*5.5, life*12.0, sin(aAng + uTime*2.0)*r - life*life*3.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((215.0 * (1.0 - life * 0.35)) / max(-mv.z, 1.0), 4.0, 96.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vLife;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float soft = pow(1.0 - d * 2.0, 1.6);
          vec3 col = mix(vec3(3.2, 2.1, 0.6), vec3(1.8, 0.42, 0.06), smoothstep(0.0, 0.72, vLife));
          gl_FragColor = vec4(col, soft * (1.0 - smoothstep(0.55, 1.0, vLife)) * 0.88);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const flamePts = new THREE.Points(fGeo, fMat);
  flamePts.frustumCulled = false;
  worldRoot.add(flamePts);
  reflectionHiddenGroups.push(flamePts);

  const sCount = 140;
  const sSeeds = new Float32Array(sCount);
  const sSpr = new Float32Array(sCount * 2);
  for (let i = 0; i < sCount; i++) {
    sSeeds[i] = i / sCount;
    sSpr[i * 2] = (rng() - 0.5) * 2.0;
    sSpr[i * 2 + 1] = (rng() - 0.5) * 2.0;
  }
  const sGeo = track(new THREE.BufferGeometry());
  sGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sCount * 3), 3));
  sGeo.setAttribute('aSeed', new THREE.BufferAttribute(sSeeds, 1));
  sGeo.setAttribute('aSpread', new THREE.BufferAttribute(sSpr, 2));
  const sMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: sharedUniforms.uTime,
        uOrigin: { value: flareTip.clone().add(new THREE.Vector3(0, 7.5, 0)) },
        uPuff: { value: smokePuffTex },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed; attribute vec2 aSpread;
        uniform float uTime; uniform vec3 uOrigin;
        varying float vLife;
        void main() {
          float life = fract(aSeed + uTime * 0.048);
          vLife = life;
          vec3 p = uOrigin + vec3(life*life*130.0 + aSpread.x*(4.0+life*26.0), life*98.0, -life*life*80.0 + aSpread.y*(4.0+life*26.0));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((520.0 * (0.6 + life * 2.0)) / max(-mv.z, 1.0), 18.0, 240.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uPuff;
        varying float vLife;
        void main() {
          float a = texture2D(uPuff, gl_PointCoord).a;
          if (a < 0.01) discard;
          vec3 col = mix(vec3(0.08, 0.065, 0.055), vec3(0.28, 0.24, 0.20), vLife);
          gl_FragColor = vec4(col, a * smoothstep(0.0, 0.08, vLife) * (1.0 - smoothstep(0.55, 1.0, vLife)) * 0.34);
        }
      `,
      transparent: true,
      depthWrite: false,
    })
  );
  const smokePts = new THREE.Points(sGeo, sMat);
  smokePts.frustumCulled = false;
  worldRoot.add(smokePts);
  reflectionHiddenGroups.push(smokePts);

  // ── 6. Start/Finish Brutalist Steel Gantry with HDR Emissive Floodlights (Bloom!) ──
  const gantry = new THREE.Group();
  const gSteelMat = track(new THREE.MeshStandardMaterial({ map: rustAlb, normalMap: rustNrm, roughnessMap: rustRgh, color: 0x625a54, roughness: 0.72, metalness: 0.65 }));
  const gConcMat = track(new THREE.MeshStandardMaterial({ map: concAlb, normalMap: concNrm, roughness: 0.92, metalness: 0.02 }));
  const gLampMat = track(new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 2.5, 0.75) }));
  const gLegOff = s0Hw + 6.8;
  for (const sx of [-gLegOff, gLegOff]) {
    const base = new THREE.Mesh(track(new THREE.BoxGeometry(3.2, 12.0, 3.2)), gConcMat);
    base.position.set(sx, -3.5, 0); // deeply anchored from y=-9.5 up to y=+2.5!
    base.castShadow = !isLight;
    base.receiveShadow = true;
    gantry.add(base);
    const leg = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 16.5, 1.1)), gSteelMat);
    leg.position.set(sx, 6.2, 0);
    leg.castShadow = !isLight;
    gantry.add(leg);
    registerCollider(sx, 0, 1.6, -2, 16, 'pillar', true);
  }
  const beam = new THREE.Mesh(track(new THREE.BoxGeometry(gLegOff * 2 + 6, 2.0, 1.5)), gSteelMat);
  beam.position.set(0, 14.2, 0);
  beam.castShadow = !isLight;
  gantry.add(beam);
  for (const lx of [-12, -4, 4, 12]) {
    const lamp = new THREE.Mesh(track(new THREE.BoxGeometry(2.2, 0.55, 0.85)), gLampMat);
    lamp.position.set(lx, 12.95, 0.5);
    gantry.add(lamp);
    flareLights.push(lamp);
  }
  worldRoot.add(gantry);

  // ── 7. Cracked Canyon Boulders (with Vertex Cavity AO + Underwater Caustics + Wetness!) ──
  const boulderGeos = [
    track(buildFracturedBoulderGeo(1101, isLight ? 1 : 2)),
    track(buildFracturedBoulderGeo(2203, isLight ? 1 : 2)),
    track(buildFracturedBoulderGeo(3307, isLight ? 1 : 2)),
  ];
  const boulderMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: rockAlb,
      normalMap: rockNrm,
      roughnessMap: rockRgh,
      roughness: 0.94,
      metalness: 0.01,
    })
  );
  boulderMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uStreamCenter = sharedUniforms.uStreamCenter;
    shader.uniforms.uStreamHalfSize = sharedUniforms.uStreamHalfSize;
    shader.uniforms.uWaterY = sharedUniforms.uWaterY;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aCavityAo;\nvarying float vCav;\nvarying vec3 vBWp;`)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 bWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          bWp = instanceMatrix * bWp;
        #endif
        vBWp = (modelMatrix * bWp).xyz;
        vCav = aCavityAo;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec2 uStreamCenter;
        uniform vec2 uStreamHalfSize;
        uniform float uWaterY;
        varying float vCav;
        varying vec3 vBWp;
        ${FRONTIER_CAUSTICS_GLSL}
        ${SSS_GLSL_HELPERS}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        diffuseColor.rgb *= mix(0.36, 1.05, clamp(vCav, 0.0, 1.0));
        vec2 bsd = (vBWp.xz - uStreamCenter) / uStreamHalfSize;
        float bSt = 1.0 - smoothstep(0.86, 1.18, max(abs(bsd.x), abs(bsd.y)));
        float bWet = (1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.28, vBWp.y)) * bSt;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.32, 0.28, 0.24), bWet * 0.88);
        float bSub = smoothstep(uWaterY + 0.03, uWaterY - 0.05, vBWp.y) * bSt;
        diffuseColor.rgb += vec3(0.45, 0.72, 0.66) * frCaustics(vBWp.xz) * bSub * 0.62;`
      );
  };
  boulderMat.customProgramCacheKey = () => 'apex-frontier-boulder-v1';

  const bDummy = new THREE.Object3D();
  const bLists: THREE.Matrix4[][] = [[], [], []];
  const isInsideTunnel = (frac: number) =>
    bunkerRanges.some((tr) => frac >= tr.startFrac - 0.01 && frac <= tr.endFrac + 0.01);
  for (let i = 0; i < samples.length; i += 2) {
    const s = samples[i];
    if (isInsideTunnel(s.t)) continue;
    if (Math.hypot(s.position.x - crossing.x, s.position.z - crossing.z) < crossing.halfWidth + 24) continue;
    for (const side of [-1, 1]) {
      if (rng() < 0.36) continue;
      const off = s.halfWidth + 8.5 + rng() * 18.0;
      const bx = s.position.x + s.right.x * side * off;
      const bz = s.position.z + s.right.z * side * off;
      const sc = 0.9 + Math.pow(rng(), 1.5) * 3.1;
      // Sample exact rendered GPU terrain mesh height and sink deeply so zero rocks ever float!
      const meshY = sampleMeshHeight(bx, bz);
      const by = meshY - sc * 0.56;
      bDummy.position.set(bx, by, bz);
      bDummy.rotation.set((rng() - 0.5) * 0.5, rng() * Math.PI * 2, (rng() - 0.5) * 0.5);
      bDummy.scale.set(sc * (0.9 + rng() * 0.4), sc * 0.75, sc * (0.85 + rng() * 0.4));
      bDummy.updateMatrix();
      bLists[(i + (side > 0 ? 1 : 0)) % 3].push(bDummy.matrix.clone());
      if (sc > 1.8 && off > s.halfWidth + 9.5) {
        registerCollider(bx, bz, sc * 0.82, by - 1.5, by + sc * 1.1, 'rock', true);
      }
    }
  }
  for (let g = 0; g < 3; g++) {
    if (bLists[g].length === 0) continue;
    const inst = track(new THREE.InstancedMesh(boulderGeos[g], boulderMat, bLists[g].length));
    bLists[g].forEach((m, idx) => inst.setMatrixAt(idx, m));
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = true;
    worldRoot.add(inst);
    reflectionHiddenGroups.push(inst);
  }

  // ── 8. Backlit Fluttering Red Wasteland Flags (Subsurface Scattering!) ──
  const flagGeo = track(new THREE.PlaneGeometry(3.8, 1.55, 8, 2));
  flagGeo.translate(1.9, 0, 0);
  const flagMat = track(
    new THREE.ShaderMaterial({
      uniforms: { uTime: sharedUniforms.uTime, uSunDir: sharedUniforms.uSunDir },
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vWp;
        varying vec3 vN;
        void main() {
          vUv = uv;
          vec3 p = position;
          float wave = sin(p.x * 2.4 - uTime * 7.2) * (p.x / 3.8) * 0.36;
          p.z += wave;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWp = wp.xyz;
          vN = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        varying vec2 vUv;
        varying vec3 vWp;
        varying vec3 vN;
        void main() {
          // Tattered pennant cutout tail
          if (vUv.x > 0.72 && abs(vUv.y - 0.5) < (vUv.x - 0.72) * 1.45) discard;
          vec3 base = vec3(0.68, 0.14, 0.08);
          vec3 V = normalize(cameraPosition - vWp);
          vec3 L = normalize(uSunDir);
          float wrap = max(0.0, (dot(vN, L) + 0.55) / 1.55);
          // Backlit Subsurface Scattering vermilion glow!
          float sss = pow(clamp(dot(V, -L), 0.0, 1.0), 2.4) * 1.25;
          vec3 col = base * (0.35 + wrap * 0.85) + vec3(1.1, 0.24, 0.06) * sss;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.DoubleSide,
    })
  );
  const poleGeo = track(new THREE.CylinderGeometry(0.08, 0.11, 9.6, 6));
  const poleMat = track(new THREE.MeshStandardMaterial({ color: 0x3b332d, roughness: 0.85, metalness: 0.6 }));
  for (let i = 6; i < samples.length; i += 24) {
    const s = samples[i];
    if (isInsideTunnel(s.t)) continue;
    const side = i % 48 === 6 ? -1 : 1;
    const fx = s.position.x + s.right.x * side * (s.halfWidth + 2.4);
    const fz = s.position.z + s.right.z * side * (s.halfWidth + 2.4);
    const fy = sampleMeshHeight(fx, fz);
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(fx, fy + 2.8, fz); // extends 2m underground so zero floating!
    worldRoot.add(pole);
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.set(fx, fy + 6.7, fz);
    flag.rotation.y = Math.atan2(s.tangent.x, s.tangent.z) + 0.55;
    worldRoot.add(flag);
  }

  // ── 9. Volumetric God-Ray Light Shafts (Black Canyon & Refinery Skyline!) ──
  const shaftMat = track(
    new THREE.ShaderMaterial({
      uniforms: { uTime: sharedUniforms.uTime },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float fadeY = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
          float fadeX = pow(max(0.0, sin(vUv.x * 3.14159)), 2.2);
          float shimmer = 0.85 + 0.15 * sin(uTime * 0.65 + vUv.y * 4.0);
          gl_FragColor = vec4(vec3(1.0, 0.80, 0.50), fadeY * fadeX * shimmer * 0.085);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const shaftGeo = track(new THREE.PlaneGeometry(38, 130));
  for (const [sx, sy, sz, ry] of [
    [-18, 48, -225, 0.35],
    [22, 52, -268, -0.25],
    [412, 62, -346, 0.52],
    [bridgeSmp.position.x - 10, bridgeSmp.position.y + 48, bridgeSmp.position.z - 6, -0.45],
  ]) {
    const sh = new THREE.Mesh(shaftGeo, shaftMat);
    sh.position.set(sx, sy, sz);
    sh.rotation.set(0.18, ry, -0.34);
    worldRoot.add(sh);
    volumetricShafts.push(sh);
  }

  // Skylight daylight shafts streaming inside Interior Bunker Tunnel!
  for (const tr of bunkerRanges) {
    for (const fracOff of [0.22, 0.5, 0.78]) {
      const skS = circuit.totalLength * (tr.startFrac + (tr.endFrac - tr.startFrac) * fracOff);
      const skSmp = circuit.getSampleAtS(skS);
      const sh = new THREE.Mesh(track(new THREE.PlaneGeometry(9.5, 22)), shaftMat);
      sh.position.set(skSmp.position.x, skSmp.position.y + 6.5, skSmp.position.z);
      sh.rotation.set(0.08, Math.atan2(skSmp.tangent.x, skSmp.tangent.z), -0.22);
      worldRoot.add(sh);
      volumetricShafts.push(sh);
    }
  }

  // ── 10. HDR Emissive Boost Pads (Trigger Bloom + Anamorphic Streak!) ──
  const boostZones: BoostZone[] = [];
  const boostGeo = track(new THREE.PlaneGeometry(5.6, 12.5));
  boostGeo.rotateX(-Math.PI / 2);
  const boostMat = track(
    new THREE.ShaderMaterial({
      uniforms: { uTime: sharedUniforms.uTime },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float chev = fract(vUv.y * 4.0 - uTime * 2.4 - abs(vUv.x - 0.5) * 2.4);
          float band = smoothstep(0.0, 0.14, chev) * (1.0 - smoothstep(0.32, 0.48, chev));
          float edge = 1.0 - smoothstep(0.38, 0.5, abs(vUv.x - 0.5));
          vec3 col = mix(vec3(2.3, 0.85, 0.14), vec3(2.5, 2.0, 0.35), vUv.y);
          gl_FragColor = vec4(col * (0.45 + band * 1.45), (0.35 + band * 0.65) * edge);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  circuit.config.boostSpots.forEach((spot, idx) => {
    const s = circuit.getSampleAtS(circuit.totalLength * spot.frac);
    const lat = spot.laneFrac * s.halfWidth * 0.8;
    const bx = s.position.x + s.right.x * lat;
    const bz = s.position.z + s.right.z * lat;
    const by = s.position.y + lat * Math.sin(s.bankAngle) + 0.16;
    const grp = new THREE.Group();
    const pad = new THREE.Mesh(boostGeo, boostMat);
    grp.add(pad);
    grp.position.set(bx, by, bz);
    grp.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
    worldRoot.add(grp);
    boostZones.push({ id: `fr_boost_${idx}`, x: bx, y: by, z: bz, cooldown: 0, mesh: grp });
  });

  // Streamed 2 km desert wasteland hero landmarks + GPU-instanced vistas across full 56.6 km Frontier loop
  const sectorSet = buildSectorLandmarks({
    circuit,
    parent: worldRoot,
    getRenderedY: sampleMeshHeight,
    isLight,
    registerCollider,
  });
  const frFrustum = new THREE.Frustum();
  const frProjScreen = new THREE.Matrix4();

  // Return APEX ZERO GP WorldHandles contract cleanly (root + fog + backgroundHex enable atomic swaps!)
  return {
    root: worldRoot,
    backgroundHex,
    fog: fogConfig,
    earthGroup,
    flareLights,
    boostZones,
    colliders,
    landmarks,
    worldRadius: circuit.worldPlayableRadius,
    resolveSolidCollision,
    sampleGround,
    setFrameBoost: (mode: 'off' | 'balanced' | 'turbo' | 'max') => {
      activeBoostMode = mode;
      reflEnabled = mode === 'off' || mode === 'balanced';
      reflCadence = mode === 'balanced' ? 8 : isLight ? 6 : 4;
      const showVol = mode !== 'turbo' && mode !== 'max';
      for (const sh of volumetricShafts) sh.visible = showVol;
      smokePts.visible = mode !== 'max';
    },
    update: (time: number, cameraPos?: THREE.Vector3, _lodScale?: number, camera?: THREE.Camera) => {
      sharedUniforms.uTime.value = time;
      if (cameraPos) {
        earthGroup.position.set(cameraPos.x, 0, cameraPos.z);
      }
      if (camera) {
        camera.updateMatrixWorld();
        frProjScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frFrustum.setFromProjectionMatrix(frProjScreen);
        sectorSet.update(time, cameraPos, frFrustum);
      } else {
        sectorSet.update(time, cameraPos, null);
      }
      if (beaconPivot) {
        beaconPivot.rotation.y = time * 2.2;
      }
      if (dishPivot) {
        dishPivot.rotation.y = time * 0.42;
      }
      if (flareLight && activeBoostMode !== 'max') {
        flareLight.intensity = 220 + Math.sin(time * 12.1) * 42 + Math.cos(time * 7.8) * 28;
      }
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      waterMesh.onBeforeRender = () => {};
      if (flareLight) {
        worldRoot.remove(flareLight);
        flareLight.dispose();
        flareLight = null;
      }
      sectorSet.dispose();
      scene.remove(worldRoot);
      for (const d of disposables) d.dispose();
      disposables.length = 0;
    },
  };
}
