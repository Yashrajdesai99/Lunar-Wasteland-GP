import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ProceduralTexturePack } from '../visuals/textures';
import type { WarCarRig } from './warCarBuilder';

export interface GlbWarCarOptions {
  url: string;
  targetLength: number; // ~4.9m matching physics carLength
  defaultYaw?: number; // extra Y rotation (rad) on top of standard glTF +Z -> Lunar -Z conversion
  textures: ProceduralTexturePack;
  isPlayer?: boolean;
  enableBoostLight?: boolean;
  bodyHex?: string;
  accentHex?: string;
  onProgress?: (pct: number) => void;
  fallbackSizeMb?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface CachedGlbPrototype {
  group: THREE.Group;
  halfW: number;
  height: number;
  frontZ: number; // negative Z (front bumper)
  rearZ: number; // positive Z (rear bumper)
  targetLength: number;
  rawInfo: string;
}

// ── Shared module-level caches (zero leaked geometries across swaps) ──
const prototypeCache = new Map<string, CachedGlbPrototype>();
interface InFlightEntry {
  promise: Promise<CachedGlbPrototype>;
  listeners: Set<(pct: number) => void>;
  controller: AbortController;
  refCount: number;
}
const inFlightCache = new Map<string, InFlightEntry>();
let cacheEpoch = 0;
const sharedLoader = new GLTFLoader();
let meshoptReadyPromise: Promise<void> | null = null;

function ensureMeshoptReady(): Promise<void> {
  if (!meshoptReadyPromise) {
    sharedLoader.setMeshoptDecoder(MeshoptDecoder);
    meshoptReadyPromise = MeshoptDecoder.ready.catch(() => {
      // Safe no-op for uncompressed GLBs if WASM decoder init fails
    });
  }
  return meshoptReadyPromise;
}

const _cHlGood = new THREE.Color(0xfff1c4);
const _cHlDim = new THREE.Color(0x694216);
const _cHlDead = new THREE.Color(0x1f120b);
const _cBrakeIdle = new THREE.Color(0x520f06);
const _cBrakeHot = new THREE.Color(0xff2e12);
const _cSootCool = new THREE.Color(0x000000);
const _cSootCherry = new THREE.Color(0x7c1604);

const sharedShadowGeo = new THREE.PlaneGeometry(1, 1);
sharedShadowGeo.rotateX(-Math.PI / 2);
const sharedBoostGlowGeo = new THREE.PlaneGeometry(1, 1);
sharedBoostGlowGeo.rotateX(-Math.PI / 2);
const sharedNozzleGeo = new THREE.CylinderGeometry(0.1, 0.135, 0.42, 14);
const sharedSootLipGeo = new THREE.TorusGeometry(0.102, 0.018, 6, 14);
const sharedOuterPlumeGeo = new THREE.CylinderGeometry(0.036, 0.145, 2.55, 14, 8, true);
sharedOuterPlumeGeo.translate(0, 1.275, 0);
const sharedCorePlumeGeo = new THREE.CylinderGeometry(0.018, 0.078, 1.78, 12, 8, true);
sharedCorePlumeGeo.translate(0, 0.89, 0);
const sharedThroatGeo = new THREE.CircleGeometry(0.095, 12);
const sharedHazeConeGeo = new THREE.CylinderGeometry(0.11, 0.27, 3.0, 12, 6, true);
sharedHazeConeGeo.translate(0, 1.5, 0);
const sharedHeadlightLensGeo = new THREE.SphereGeometry(0.075, 10, 8);
const sharedHeadlightConeGeo = new THREE.ConeGeometry(3.2, 20, 14, 1, true);
sharedHeadlightConeGeo.rotateX(Math.PI / 2);
sharedHeadlightConeGeo.translate(0, 0, -10);
const sharedBrakeStripGeo = new THREE.BoxGeometry(0.42, 0.065, 0.035);
const sharedDummyFlagGeo = new THREE.PlaneGeometry(0.01, 0.01);

const sharedNozzleMat = new THREE.MeshStandardMaterial({
  color: 0x262220,
  roughness: 0.44,
  metalness: 0.86,
  envMapIntensity: 0.65,
});

function createGlbPlasmaMaterial(isCore: boolean, phase: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0 },
      uPhase: { value: phase },
      uIsCore: { value: isCore ? 1.0 : 0.0 },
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
        float y = vUv.y;
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewPos)));
        float fresnel = pow(ndv, uIsCore > 0.5 ? 1.25 : 2.1);
        float head = smoothstep(0.0, 0.07, y);
        float tail = pow(1.0 - smoothstep(0.08, 1.0, y), uIsCore > 0.5 ? 1.45 : 1.9);
        float machWave = sin(y * mix(20.0, 27.0, uPower) - uTime * 18.0 + sin(uTime * 42.0 + uPhase) * 0.55);
        float diamonds = pow(max(0.0, machWave * 0.5 + 0.5), uIsCore > 0.5 ? 5.5 : 3.2);
        float swirl = sin(vUv.x * 24.0 + y * 22.0 - uTime * 52.0 + uPhase) * 0.5 + 0.5;
        float flicker = 0.84 + 0.16 * sin(uTime * 74.0 + uPhase * 3.7 + y * 14.0);

        vec3 hotWhite = vec3(2.3, 2.5, 2.8);
        vec3 cyanCore = vec3(0.36, 1.42, 2.75);
        vec3 cobaltTail = vec3(0.16, 0.56, 1.85);
        vec3 violetBase = vec3(0.72, 0.36, 2.15);

        vec3 col;
        float alpha;
        if (uIsCore > 0.5) {
          col = mix(cyanCore, hotWhite, clamp(diamonds * 1.12 + (1.0 - y) * 0.52, 0.0, 1.0));
          col *= mix(0.8, 1.22, uPower) * flicker;
          alpha = head * tail * fresnel * (0.58 + diamonds * 0.56) * (0.32 + 0.68 * uPower);
        } else {
          col = mix(violetBase, cyanCore, smoothstep(0.0, 0.3, y));
          col = mix(col, cobaltTail, smoothstep(0.32, 0.92, y));
          col += hotWhite * diamonds * 0.34 * (1.0 - y * 0.6);
          col *= mix(0.72, 1.12, uPower) * flicker;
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

function createGlbHeatHazeMaterial(phase: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0 },
      uPhase: { value: phase },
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
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float y = vUv.y;
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewPos)));
        float fresnel = pow(ndv, 1.65) * (1.0 - pow(ndv, 5.0) * 0.35);
        float env = smoothstep(0.0, 0.14, y) * pow(1.0 - smoothstep(0.18, 1.0, y), 1.7);
        float n1 = sin(y * 26.0 - uTime * 30.0 + sin(vUv.x * 16.0 + uTime * 7.0) * 2.0);
        float n2 = cos(y * 18.0 - uTime * 19.0 - vUv.x * 12.0);
        float ripple = smoothstep(0.1, 0.92, (n1 * 0.5 + n2 * 0.5) * 0.5 + 0.5);
        float a = env * fresnel * ripple * 0.19 * uPower;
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

function createGlbBeamMaterial(colorHex: number, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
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
}

/**
 * Gently adds dual-tone Fresnel lunar rimlight (Sapphire Earthshine + Warm Apollo Sun)
 * to opaque non-emissive, non-transmissive glTF PBR materials without altering livery textures.
 */
function applySubtleLunarRim(mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial): boolean {
  const isPhys = mat instanceof THREE.MeshPhysicalMaterial;
  const hasTransmission = isPhys && (mat.transmission ?? 0) > 0.01;
  if (
    mat.transparent ||
    mat.opacity < 0.99 ||
    mat.alphaTest > 0 ||
    hasTransmission ||
    mat.emissiveIntensity > 0.25 ||
    mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile
  ) {
    return false;
  }
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|glb_lunar_rim_v1`;
  mat.onBeforeCompile = (shader) => {
    if (
      !shader.vertexShader.includes('#include <begin_vertex>') ||
      !shader.fragmentShader.includes('#include <opaque_fragment>')
    ) {
      return;
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGlbWN;
        varying vec3 vGlbWPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 glbLN = length(normal) > 0.001 ? normalize(normal) : vec3(0.0, 1.0, 0.0);
        #ifdef USE_INSTANCING
          vGlbWN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * glbLN));
          vGlbWPos = (modelMatrix * (instanceMatrix * vec4(transformed, 1.0))).xyz;
        #else
          vGlbWN = normalize(mat3(modelMatrix) * glbLN);
          vGlbWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGlbWN;
        varying vec3 vGlbWPos;`
      )
      .replace(
        '#include <opaque_fragment>',
        `vec3 gRimN = length(vGlbWN) > 0.001 ? normalize(vGlbWN) : vec3(0.0, 1.0, 0.0);
        vec3 gRimV = normalize(cameraPosition - vGlbWPos);
        float gRimF = pow(1.0 - clamp(dot(gRimN, gRimV), 0.0, 1.0), 3.1);
        float gSun = smoothstep(-0.18, 0.72, dot(gRimN, vec3(0.807, 0.192, -0.557)));
        float gEarth = smoothstep(-0.22, 0.78, dot(gRimN, vec3(-0.678, 0.332, 0.656)));
        float gUp = smoothstep(-0.55, 0.25, gRimN.y);
        outgoingLight += (vec3(0.95, 0.78, 0.48) * gSun + vec3(0.3, 0.58, 1.02) * gEarth * 0.85) * gRimF * gUp * 0.2;
        #include <opaque_fragment>`
      );
  };
  return true;
}

function tunePrototypeMaterials(root: THREE.Group): void {
  const seenMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let hasGlassLike = false;
    for (const rawMat of mats) {
      if (!rawMat) continue;
      if (
        rawMat.transparent ||
        rawMat.opacity < 0.99 ||
        (rawMat instanceof THREE.MeshPhysicalMaterial && (rawMat.transmission ?? 0) > 0.05)
      ) {
        hasGlassLike = true;
      }
      if (seenMats.has(rawMat)) continue;
      seenMats.add(rawMat);
      if (rawMat instanceof THREE.MeshStandardMaterial || rawMat instanceof THREE.MeshPhysicalMaterial) {
        rawMat.envMapIntensity = Math.min(rawMat.envMapIntensity ?? 1.0, 0.56);
        // Clamp Sketchfab KHR_materials_emissive_strength peaks so headlights glow crisply instead of blinding bloom
        if ((rawMat.emissiveIntensity ?? 0) > 1.35) {
          rawMat.emissiveIntensity = 1.35;
        }
        if (rawMat instanceof THREE.MeshPhysicalMaterial) {
          if ((rawMat.clearcoat ?? 0) > 0) {
            rawMat.clearcoat = Math.min(rawMat.clearcoat, 0.44);
            rawMat.clearcoatRoughness = Math.max(rawMat.clearcoatRoughness ?? 0, 0.28);
          }
          // Preserve transmission / glass transparency untouched
        }
        if (applySubtleLunarRim(rawMat)) {
          rawMat.needsUpdate = true;
        }
      }
    }
    mesh.castShadow = !hasGlassLike;
    mesh.receiveShadow = !hasGlassLike;
    mesh.frustumCulled = true;
    if (mesh.geometry && !mesh.geometry.boundingSphere) {
      mesh.geometry.computeBoundingSphere();
    }
  });
}

function buildPrototype(
  rawScene: THREE.Group,
  url: string,
  targetLength: number,
  defaultYaw: number
): CachedGlbPrototype {
  rawScene.updateMatrixWorld(true);
  // Use precise=true so tilted Sketchfab child nodes do not inflate AABB corners!
  const rawBox = new THREE.Box3().setFromObject(rawScene, true);
  const rawSize = rawBox.getSize(new THREE.Vector3());
  const rawCenter = rawBox.getCenter(new THREE.Vector3());

  const pivot = new THREE.Group();
  pivot.add(rawScene);

  // Align longest horizontal axis lengthwise along Z, then apply standard glTF +Z -> Lunar -Z flip + defaultYaw
  const swapXZ = rawSize.x > rawSize.z;
  const autoRotY = Math.PI + defaultYaw + (swapXZ ? Math.PI / 2 : 0);
  pivot.rotation.y = autoRotY;
  pivot.updateMatrixWorld(true);

  // Exact O(1) rotated/scaled/translated bounds for axis-aligned defaultYaw; fall back to 1 extra scan only for oblique yaw
  let finalSize: THREE.Vector3;
  let finalCenter: THREE.Vector3;
  let finalMinY: number;
  let normBoxMinZ: number;
  let normBoxMaxZ: number;
  let normBoxMaxY: number;
  if (Math.abs(defaultYaw) < 1e-6) {
    const rotLenZ = swapXZ ? rawSize.x : rawSize.z;
    const rotWidthX = swapXZ ? rawSize.z : rawSize.x;
    const uniformScale = targetLength / Math.max(0.01, rotLenZ);
    pivot.scale.setScalar(uniformScale);

    const cosY = Math.cos(autoRotY);
    const sinY = Math.sin(autoRotY);
    const rcx = (rawCenter.x * cosY + rawCenter.z * sinY) * uniformScale;
    const rcz = (-rawCenter.x * sinY + rawCenter.z * cosY) * uniformScale;
    const rMinY = rawBox.min.y * uniformScale;

    pivot.position.set(-rcx, -rMinY + 0.02, -rcz);
    pivot.updateMatrixWorld(true);

    finalSize = new THREE.Vector3(
      rotWidthX * uniformScale,
      rawSize.y * uniformScale,
      rotLenZ * uniformScale
    );
    finalCenter = new THREE.Vector3(0, finalSize.y * 0.5 + 0.02, 0);
    finalMinY = 0.02;
    normBoxMaxY = finalSize.y + 0.02;
    normBoxMinZ = -finalSize.z * 0.5;
    normBoxMaxZ = finalSize.z * 0.5;
  } else {
    const rotBox = new THREE.Box3().setFromObject(pivot, true);
    const rotSize = rotBox.getSize(new THREE.Vector3());
    const uniformScale = targetLength / Math.max(0.01, rotSize.z);
    pivot.scale.setScalar(uniformScale);
    const rotCenter = rotBox.getCenter(new THREE.Vector3());
    pivot.position.set(
      -rotCenter.x * uniformScale,
      -rotBox.min.y * uniformScale + 0.02,
      -rotCenter.z * uniformScale
    );
    pivot.updateMatrixWorld(true);
    finalSize = rotSize.multiplyScalar(uniformScale);
    finalCenter = new THREE.Vector3(0, finalSize.y * 0.5 + 0.02, 0);
    finalMinY = 0.02;
    normBoxMaxY = finalSize.y + 0.02;
    normBoxMinZ = -finalSize.z * 0.5;
    normBoxMaxZ = finalSize.z * 0.5;
  }
  void finalCenter;

  const halfW = Math.max(0.75, finalSize.x * 0.5);
  const height = Math.max(0.95, normBoxMaxY);
  const frontZ = normBoxMinZ;
  const rearZ = normBoxMaxZ;

  const group = new THREE.Group();
  group.add(pivot);
  tunePrototypeMaterials(group);

  const rotDeg = Math.round(((autoRotY * 180) / Math.PI) % 360);
  const rawInfo = `raw=[${rawSize.x.toFixed(2)},${rawSize.y.toFixed(2)},${rawSize.z.toFixed(2)}] norm=[${finalSize.x.toFixed(2)},${finalSize.y.toFixed(2)},${finalSize.z.toFixed(2)}] yaw=${rotDeg}deg minY=${finalMinY.toFixed(3)}`;
  console.info(`[glbCarAdapter] Loaded ${url} ${rawInfo}`);

  return { group, halfW, height, frontZ, rearZ, targetLength, rawInfo };
}

function disposePrototypeGroup(group: THREE.Group): void {
  const disposedMats = new Set<THREE.Material>();
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedTex = new Set<THREE.Texture>();
  const texKeys = [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'emissiveMap',
    'aoMap',
    'bumpMap',
    'alphaMap',
  ] as const;

  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
      disposedGeos.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat || disposedMats.has(mat)) continue;
      disposedMats.add(mat);
      const rec = mat as unknown as Record<string, unknown>;
      for (const k of texKeys) {
        const tex = rec[k];
        if (tex instanceof THREE.Texture && !disposedTex.has(tex)) {
          disposedTex.add(tex);
          tex.dispose();
        }
      }
      mat.dispose();
    }
  });
}

async function fetchArrayBufferWithProgress(
  url: string,
  fallbackTotal: number,
  signal: AbortSignal,
  onProgress: (pct: number) => void
): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} loading ${url}`);
  }
  const contentLen = Number(res.headers.get('content-length')) || 0;
  const total = contentLen > 0 ? contentLen : fallbackTotal;
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = await res.arrayBuffer();
    onProgress(99);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        onProgress(Math.min(99, Math.max(0, (loaded / total) * 100)));
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore already released lock
    }
  }
  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

function getOrLoadPrototype(opts: GlbWarCarOptions): Promise<CachedGlbPrototype> {
  const key = `${opts.url}|${opts.targetLength.toFixed(3)}|${(opts.defaultYaw ?? 0).toFixed(4)}`;
  const cached = prototypeCache.get(key);
  if (cached) {
    opts.onProgress?.(100);
    return Promise.resolve(cached);
  }
  if (opts.signal?.aborted) {
    return Promise.reject(new DOMException('3D vehicle load aborted.', 'AbortError'));
  }

  const wrapWithCallerSignal = (entry: InFlightEntry): Promise<CachedGlbPrototype> => {
    const listener = opts.onProgress;
    if (listener) entry.listeners.add(listener);
    entry.refCount += 1;

    const timeoutMs = opts.timeoutMs ?? 15000;
    return new Promise<CachedGlbPrototype>((resolve, reject) => {
      let settled = false;
      let timerId = 0;
      const cleanup = () => {
        if (timerId) {
          window.clearTimeout(timerId);
          timerId = 0;
        }
        if (listener) entry.listeners.delete(listener);
        opts.signal?.removeEventListener('abort', onAbort);
      };
      const releaseWaiter = () => {
        entry.refCount = Math.max(0, entry.refCount - 1);
        if (entry.refCount === 0 && inFlightCache.get(key) === entry) {
          inFlightCache.delete(key);
          entry.controller.abort();
        }
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        releaseWaiter();
        reject(new DOMException('3D vehicle load aborted.', 'AbortError'));
      };
      if (timeoutMs > 0) {
        timerId = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          releaseWaiter();
          reject(new Error('3D vehicle timed out; fell back to War Rig.'));
        }, timeoutMs);
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      entry.promise.then(
        (proto) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(proto);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        }
      );
    });
  };

  const existing = inFlightCache.get(key);
  if (existing) {
    return wrapWithCallerSignal(existing);
  }

  const listeners = new Set<(pct: number) => void>();
  const controller = new AbortController();
  const epochAtStart = cacheEpoch;
  const fallbackTotal = Math.max(1, opts.fallbackSizeMb ?? 10) * 1048576;

  const entry: InFlightEntry = {
    listeners,
    controller,
    refCount: 0,
    promise: Promise.resolve(null as unknown as CachedGlbPrototype),
  };
  entry.promise = (async () => {
    try {
      await ensureMeshoptReady();
      if (controller.signal.aborted || epochAtStart !== cacheEpoch) {
        throw new DOMException('3D vehicle load aborted.', 'AbortError');
      }
      const buffer = await fetchArrayBufferWithProgress(
        opts.url,
        fallbackTotal,
        controller.signal,
        (pct) => {
          for (const cb of listeners) cb(pct);
        }
      );
      if (controller.signal.aborted || epochAtStart !== cacheEpoch) {
        throw new DOMException('3D vehicle load aborted.', 'AbortError');
      }
      const basePath = opts.url.slice(0, opts.url.lastIndexOf('/') + 1);
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        try {
          sharedLoader.parse(
            buffer,
            basePath,
            (parsed) => resolve(parsed),
            (err) => reject(err instanceof Error ? err : new Error(String(err)))
          );
        } catch (syncErr) {
          reject(syncErr instanceof Error ? syncErr : new Error(String(syncErr)));
        }
      });
      if (controller.signal.aborted || epochAtStart !== cacheEpoch) {
        disposePrototypeGroup(gltf.scene);
        throw new DOMException('3D vehicle load aborted.', 'AbortError');
      }
      const proto = buildPrototype(
        gltf.scene,
        opts.url,
        opts.targetLength,
        opts.defaultYaw ?? 0
      );
      if (epochAtStart !== cacheEpoch) {
        disposePrototypeGroup(proto.group);
        throw new DOMException('3D vehicle cache disposed.', 'AbortError');
      }
      prototypeCache.set(key, proto);
      for (const cb of listeners) cb(100);
      return proto;
    } finally {
      if (inFlightCache.get(key) === entry) {
        inFlightCache.delete(key);
      }
      listeners.clear();
    }
  })();

  inFlightCache.set(key, entry);
  return wrapWithCallerSignal(entry);
}

function buildWarCarRigFromPrototype(
  proto: CachedGlbPrototype,
  opts: GlbWarCarOptions
): WarCarRig {
  const { textures } = opts;
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  // Clone parsed GLB hierarchy safely (shares cached geometries/materials/textures!)
  const modelClone = proto.group.clone(true);
  const smallShadowCasters: Array<{ mesh: THREE.Mesh; origCastShadow: boolean }> = [];
  const tmpScale = new THREE.Vector3();
  modelClone.updateMatrixWorld(true);
  modelClone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = true;
    if (mesh.geometry && !mesh.geometry.boundingSphere) {
      mesh.geometry.computeBoundingSphere();
    }
    const localR = mesh.geometry?.boundingSphere?.radius ?? 0;
    mesh.getWorldScale(tmpScale);
    const worldR = localR * Math.max(tmpScale.x, tmpScale.y, tmpScale.z);
    if (worldR > 0 && worldR < 0.25 && mesh.castShadow) {
      smallShadowCasters.push({ mesh, origCastShadow: true });
    }
  });
  chassis.add(modelClone);

  const { halfW, height, frontZ, rearZ, targetLength } = proto;

  // Ground contact shadow scaled cleanly to car footprint
  const csMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    depthWrite: false,
    opacity: 0.9,
  });
  const contactShadow = new THREE.Mesh(sharedShadowGeo, csMat);
  contactShadow.scale.set(halfW * 2.6, 1, targetLength * 1.48);
  contactShadow.position.y = 0.08;
  contactShadow.renderOrder = 1;
  root.add(contactShadow);

  // Dynamic cobalt-blue plasma ground glow beneath rear diffuser during boost
  const boostGlowMat = new THREE.MeshBasicMaterial({
    map: textures.dustSprite,
    color: new THREE.Color(0x2890ff).multiplyScalar(1.4),
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const boostGroundGlow = new THREE.Mesh(sharedBoostGlowGeo, boostGlowMat);
  boostGroundGlow.scale.set(halfW * 3.4, 1, targetLength * 1.55);
  boostGroundGlow.position.set(0, 0.14, rearZ + 0.65);
  boostGroundGlow.renderOrder = 2;
  root.add(boostGroundGlow);

  // Twin rear plasma afterburner nozzles + GLSL flames + Mach shock diamonds + heat-haze cone
  const thrusterFlames: THREE.Mesh[] = [];
  const plasmaMats: THREE.ShaderMaterial[] = [];
  const heatHazeMats: THREE.ShaderMaterial[] = [];
  const sootRingMat = new THREE.MeshStandardMaterial({
    color: 0x161210,
    roughness: 0.94,
    metalness: 0.25,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
  });

  const nozzleOffsetX = halfW * 0.44;
  const nozzleY = Math.max(0.24, Math.min(0.38, height * 0.24));
  const nozzleZ = rearZ - 0.1;

  for (const side of [-1, 1]) {
    const pod = new THREE.Group();
    pod.position.set(side * nozzleOffsetX, nozzleY, nozzleZ);
    pod.rotation.x = Math.PI * 0.5;

    const housing = new THREE.Mesh(sharedNozzleGeo, sharedNozzleMat);
    housing.castShadow = true;
    pod.add(housing);

    const lip = new THREE.Mesh(sharedSootLipGeo, sootRingMat);
    lip.rotation.x = Math.PI / 2;
    lip.position.y = 0.21;
    pod.add(lip);

    const pOuterMat = createGlbPlasmaMaterial(false, side * 1.4);
    plasmaMats.push(pOuterMat);
    const pOuter = new THREE.Mesh(sharedOuterPlumeGeo, pOuterMat);
    pOuter.position.y = 0.19;
    pOuter.visible = false;
    pod.add(pOuter);
    thrusterFlames.push(pOuter);

    const pCoreMat = createGlbPlasmaMaterial(true, side * 2.1);
    plasmaMats.push(pCoreMat);
    const pCore = new THREE.Mesh(sharedCorePlumeGeo, pCoreMat);
    pCore.position.y = 0.19;
    pCore.visible = false;
    pod.add(pCore);
    thrusterFlames.push(pCore);

    const throatDisc = new THREE.Mesh(
      sharedThroatGeo,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0x6bd4ff).multiplyScalar(1.95),
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
    );
    throatDisc.rotation.x = -Math.PI / 2;
    throatDisc.position.y = 0.21;
    throatDisc.visible = false;
    pod.add(throatDisc);
    thrusterFlames.push(throatDisc);

    const hazeMat = createGlbHeatHazeMaterial(side * 2.4);
    heatHazeMats.push(hazeMat);
    const hazeCone = new THREE.Mesh(sharedHazeConeGeo, hazeMat);
    hazeCone.position.y = 0.26;
    hazeCone.renderOrder = 4;
    pod.add(hazeCone);

    chassis.add(pod);
  }

  // Headlight anchors (hidden so GLB cars show their real sculpted headlights with zero floating white spheres!)
  // Subtle forward volumetric dust-beam cones emanate tucked cleanly inside the tapered bumper width.
  const hlY = height * 0.39;
  const hlX = halfW * 0.56;
  const hlZ = frontZ + 0.36;
  const goodHeadlight = new THREE.Mesh(
    sharedHeadlightLensGeo,
    new THREE.MeshBasicMaterial({ color: _cHlGood.clone().multiplyScalar(1.06), visible: false })
  );
  goodHeadlight.visible = false;
  goodHeadlight.position.set(-hlX, hlY, hlZ);
  chassis.add(goodHeadlight);

  const goodBeamBaseOpacity = opts.isPlayer ? 0.16 : 0.08;
  const goodBeamMat = createGlbBeamMaterial(0xffe6a8, goodBeamBaseOpacity * 0.42);
  const goodCone = new THREE.Mesh(sharedHeadlightConeGeo, goodBeamMat);
  goodCone.position.set(-hlX, hlY, hlZ);
  chassis.add(goodCone);

  const dimBeamBaseOpacity = opts.isPlayer ? 0.1 : 0.048;
  const dimBeamMat = createGlbBeamMaterial(0xe0c482, dimBeamBaseOpacity * 0.42);
  const dimCone = new THREE.Mesh(sharedHeadlightConeGeo, dimBeamMat);
  dimCone.scale.set(0.75, 0.75, 0.72);
  dimCone.position.set(hlX, hlY, hlZ);
  chassis.add(dimCone);

  // Rear red HDR brake-light glow strips tucked cleanly inside the tapered tail fascia
  const brakeLights: THREE.Mesh[] = [];
  const blY = Math.max(0.52, height * 0.49);
  const blZ = rearZ - 0.16;
  for (const bx of [-halfW * 0.42, halfW * 0.42]) {
    const strip = new THREE.Mesh(
      sharedBrakeStripGeo,
      new THREE.MeshBasicMaterial({ color: _cBrakeIdle.clone() })
    );
    strip.scale.set(0.86, 0.85, 0.85);
    strip.position.set(bx, blY, blZ);
    chassis.add(strip);
    brakeLights.push(strip);
  }

  // Hidden dummy flag mesh to preserve iconic RX-7 roofline & satisfy WarCarRig contract
  const flagMesh = new THREE.Mesh(
    sharedDummyFlagGeo,
    new THREE.MeshBasicMaterial({ visible: false })
  );
  flagMesh.visible = false;
  chassis.add(flagMesh);

  const boostLight =
    opts.isPlayer && opts.enableBoostLight !== false
      ? new THREE.PointLight(0x3ba8ff, 0, 24, 1.55)
      : null;
  if (boostLight) {
    boostLight.position.set(0, Math.max(0.65, height * 0.52), rearZ + 1.15);
    chassis.add(boostLight);
  }

  // Zero-GC animation state
  let rattlePhase = 0;
  let dynamicPitch = 0;
  let exhaustHeat = 0;
  let boostPower = 0;
  let lastLodTier = -1;

  const ownedMats: THREE.Material[] = [
    csMat,
    boostGlowMat,
    sootRingMat,
    ...plasmaMats,
    ...heatHazeMats,
    goodBeamMat,
    dimBeamMat,
  ];
  for (const tf of thrusterFlames) {
    if (tf.material instanceof THREE.Material && !ownedMats.includes(tf.material)) {
      ownedMats.push(tf.material);
    }
  }
  if (goodHeadlight.material instanceof THREE.Material) ownedMats.push(goodHeadlight.material);
  for (const bl of brakeLights) {
    if (bl.material instanceof THREE.Material) ownedMats.push(bl.material);
  }
  if (flagMesh.material instanceof THREE.Material) ownedMats.push(flagMesh.material);

  return {
    root,
    chassis,
    frontWheels: [],
    rearWheels: [],
    scoopFlaps: [],
    pulleys: [],
    exhaustFlames: [],
    thrusterFlames,
    flagMesh,
    goodHeadlight,
    goodCone,
    dimCone,
    brakeLights,
    looseArmor: [],
    contactShadow,
    boostLight,
    dispose() {
      const seen = new Set<THREE.Material>();
      for (const m of ownedMats) {
        if (!seen.has(m)) {
          seen.add(m);
          m.dispose();
        }
      }
      boostLight?.dispose();
    },
    applyLod(distToCamera: number) {
      // Disable shadow-casting on tiny sub-0.25m interior/caliper/trim meshes beyond 75m
      const tier = distToCamera < 75 ? 0 : 1;
      if (tier === lastLodTier) return;
      lastLodTier = tier;
      const cast = tier === 0;
      for (let i = 0; i < smallShadowCasters.length; i++) {
        smallShadowCasters[i].mesh.castShadow = cast && smallShadowCasters[i].origCastShadow;
      }
    },
    applyVisualState({
      dt,
      time,
      speedMs,
      throttle,
      braking,
      boosting,
      airborne,
      damageStage,
      suspensionCompression,
      groundYOffset,
    }) {
      const safeDt = Math.min(0.08, Math.max(0, dt));
      const exhTarget = boosting ? 1.0 : Math.max(0, (throttle - 0.5) * 0.85 + Math.min(0.28, speedMs / 160));
      exhaustHeat += (exhTarget - exhaustHeat) * (1 - Math.exp(-(exhTarget > exhaustHeat ? 2.4 : 0.9) * safeDt));

      const targetBoostPwr = boosting ? 1.0 : opts.isPlayer && speedMs > 40 ? 0.45 : 0.0;
      boostPower += (targetBoostPwr - boostPower) * (1 - Math.exp(-10.5 * safeDt));

      // Subtle engine idle vibration + road rattle + suspension squat/bounce
      rattlePhase += safeDt * (22 + speedMs * 1.1 + throttle * 18 + (boosting ? 14 : 0));
      const dmgShake = damageStage >= 2 ? 0.015 * (damageStage - 1) : 0;
      const rattleAmp = (airborne ? 0.002 : 0.008 + throttle * 0.01 + Math.min(1, speedMs / 48) * 0.012) + dmgShake * 0.45;
      chassis.position.y = Math.sin(rattlePhase) * rattleAmp - suspensionCompression * 0.3;

      const targetPitch = braking ? -0.055 : throttle * (boosting ? 0.068 : 0.032);
      dynamicPitch += (targetPitch - dynamicPitch) * (1 - Math.exp(-8.5 * safeDt));
      const dmgPitchShake =
        damageStage >= 2 ? Math.sin(time * (28 + speedMs * 0.55)) * 0.012 * (damageStage - 1) : 0;
      chassis.rotation.x += dynamicPitch + dmgPitchShake;

      // Ground contact shadow & cobalt plasma ground glow
      contactShadow.position.y = Math.max(-14, groundYOffset + 0.09);
      const shadowScale = 1 + Math.min(1.4, Math.abs(groundYOffset) * 0.07);
      contactShadow.scale.set(halfW * 2.6 * shadowScale, 1, targetLength * 1.48 * shadowScale);
      csMat.opacity = Math.max(0.14, 0.9 - Math.abs(groundYOffset) * 0.06);

      boostGroundGlow.position.y = Math.max(-14, groundYOffset + 0.14);
      boostGlowMat.opacity = boostPower > 0.04 ? (0.34 + Math.sin(time * 48) * 0.08) * boostPower : 0.0;
      boostGroundGlow.visible = boostGlowMat.opacity > 0.01;

      // Rear twin custom GLSL plasma afterburners + Mach shock diamonds
      const showThruster =
        boostPower > 0.05 ||
        boosting ||
        (throttle > 0.88 && !airborne && Math.sin(time * 16) > 0.65);
      const effPower = showThruster ? Math.max(0.28, boostPower) : 0;
      for (let i = 0; i < thrusterFlames.length; i++) {
        const tf = thrusterFlames[i];
        tf.visible = showThruster;
        if (showThruster) {
          const isThroat = i % 3 === 2;
          const flick = 0.94 + Math.sin(time * 66 + i * 1.9) * 0.14;
          if (isThroat) {
            tf.scale.setScalar((0.7 + 0.42 * effPower) * flick);
          } else {
            tf.scale.set(0.74 + 0.34 * effPower, (0.46 + 0.7 * effPower) * flick, 0.74 + 0.34 * effPower);
          }
        }
      }
      for (let i = 0; i < plasmaMats.length; i++) {
        plasmaMats[i].uniforms.uTime.value = time;
        plasmaMats[i].uniforms.uPower.value = effPower;
      }

      const sootGlow = Math.max(0, (exhaustHeat - 0.32) / 0.68);
      sootRingMat.emissive.lerpColors(_cSootCool, _cSootCherry, sootGlow);
      sootRingMat.emissiveIntensity = sootGlow * 1.05;

      const hazePower = Math.min(1.0, throttle * 0.35 + boostPower * 0.9 + exhaustHeat * 0.25);
      for (let i = 0; i < heatHazeMats.length; i++) {
        heatHazeMats[i].uniforms.uTime.value = time;
        heatHazeMats[i].uniforms.uPower.value = hazePower;
      }

      if (boostLight) {
        boostLight.intensity = boostPower > 0.02 ? (17 + Math.sin(time * 48) * 4.5) * boostPower : 0;
      }

      // Rear HDR brake bar pop
      for (let i = 0; i < brakeLights.length; i++) {
        const blMat = brakeLights[i].material as THREE.MeshBasicMaterial;
        if (braking) {
          blMat.color.copy(_cBrakeHot).multiplyScalar(2.2);
        } else {
          blMat.color.copy(_cBrakeIdle);
        }
      }

      // Calm idle garage headlights, punchy racing beams, flicker on damage
      const raceLightScale = Math.min(1, Math.max(0, (speedMs - 2.0) / 14.0));
      const flickerOn = damageStage < 2 || (damageStage === 2 && Math.sin(time * 31) > -0.52);
      const goodAlive = damageStage < 3 && flickerOn;
      goodCone.visible = goodAlive;
      dimCone.visible = damageStage < 3;
      const ghlMat = goodHeadlight.material as THREE.MeshBasicMaterial;
      if (damageStage >= 3) {
        ghlMat.color.copy(_cHlDead);
      } else if (goodAlive) {
        ghlMat.color.copy(_cHlGood).multiplyScalar(boosting ? 1.98 : 1.04 + raceLightScale * 0.78);
      } else {
        ghlMat.color.copy(_cHlDim);
      }
      goodBeamMat.uniforms.uTime.value = time;
      goodBeamMat.uniforms.uOpacity.value = goodBeamBaseOpacity * (0.42 + raceLightScale * 0.58);
      dimBeamMat.uniforms.uTime.value = time;
      dimBeamMat.uniforms.uOpacity.value = dimBeamBaseOpacity * (0.42 + raceLightScale * 0.58);
    },
  };
}

/**
 * Loads and caches a local `.glb` vehicle and adapts it to the full `WarCarRig` contract.
 * Safe to call repeatedly: parses once per URL+scale, deduplicates concurrent loads, and clones cleanly.
 */
export async function loadGlbWarCar(opts: GlbWarCarOptions): Promise<WarCarRig> {
  const proto = await getOrLoadPrototype(opts);
  return buildWarCarRigFromPrototype(proto, opts);
}

/**
 * Disposes all cached GLB prototypes, geometries, materials, and embedded textures on engine shutdown.
 */
export function disposeGlbCarCache(): void {
  cacheEpoch += 1;
  for (const entry of inFlightCache.values()) {
    entry.controller.abort();
    entry.listeners.clear();
  }
  inFlightCache.clear();
  for (const proto of prototypeCache.values()) {
    disposePrototypeGroup(proto.group);
  }
  prototypeCache.clear();
}
