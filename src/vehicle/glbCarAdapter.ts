import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ProceduralTexturePack } from '../visuals/textures';
import {
  CAR_ENV_UNIFORMS,
  setCarEnvironmentLighting,
  type CarEnvironmentLightingOptions,
  type CarEnvironmentPreset,
  type WarCarRig,
} from './warCarBuilder';

export {
  setCarEnvironmentLighting,
  type CarEnvironmentLightingOptions,
  type CarEnvironmentPreset,
};

export interface GlbWarCarOptions {
  url: string;
  targetLength: number; // ~4.9m matching physics carLength
  defaultYaw?: number; // extra Y rotation (rad) on top of standard glTF +Z -> Lunar -Z conversion
  textures: ProceduralTexturePack;
  isPlayer?: boolean;
  enableBoostLight?: boolean;
  bodyHex?: string;
  accentHex?: string;
  tintPaint?: boolean;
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
  roughness: 0.36,
  metalness: 0.9,
  envMapIntensity: 1.12,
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

        vec3 hotWhite = vec3(2.5, 2.35, 1.9);
        vec3 cyanCore = vec3(0.45, 1.38, 2.45);
        vec3 cobaltTail = vec3(0.14, 0.46, 1.45);
        vec3 amberBase = vec3(1.85, 0.82, 0.16);

        vec3 col;
        float alpha;
        if (uIsCore > 0.5) {
          col = mix(cyanCore, hotWhite, clamp(diamonds * 1.12 + (1.0 - y) * 0.52, 0.0, 1.0));
          col *= mix(0.8, 1.22, uPower) * flicker;
          alpha = head * tail * fresnel * (0.58 + diamonds * 0.56) * (0.32 + 0.68 * uPower);
        } else {
          col = mix(amberBase, cyanCore, smoothstep(0.0, 0.28, y));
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

// ── Shared module-level unified PBR material for merged untextured opaque GLB meshes (1 draw call!) ──
let sharedMergedOpaqueMat: THREE.MeshStandardMaterial | null = null;
const _tmpNormalMat3 = new THREE.Matrix3();
const _tmpRelMat = new THREE.Matrix4();
const _tmpVec3 = new THREE.Vector3();
const _tmpWorldScale = new THREE.Vector3();

interface CalibratedPbr {
  roughness: number;
  metalness: number;
  envMapIntensity: number;
  ssrWeight: number;
  aoWeight: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
}

function isGlassLikeMat(rawMat: THREE.Material): boolean {
  const nm = (rawMat.name || '').toLowerCase();
  if (rawMat.transparent || rawMat.opacity < 0.99) return true;
  if (rawMat instanceof THREE.MeshPhysicalMaterial && (rawMat.transmission ?? 0) > 0.05) {
    return true;
  }
  return nm.includes('glass') || nm.includes('window') || nm.includes('windshield');
}

function isEmissiveOrExhaustGlowMat(rawMat: THREE.Material): boolean {
  const nm = (rawMat.name || '').toLowerCase();
  if (
    nm.includes('lamp') ||
    nm.includes('headlight') ||
    nm.includes('taillight') ||
    nm.includes('tailred') ||
    nm.includes('brake') ||
    nm.includes('ruby') ||
    nm.includes('reflector') ||
    nm.includes('dashglow') ||
    nm.includes('exhaustheat')
  ) {
    return true;
  }
  if (rawMat instanceof THREE.MeshStandardMaterial || rawMat instanceof THREE.MeshPhysicalMaterial) {
    const e = rawMat.emissive;
    if ((rawMat.emissiveIntensity ?? 0) > 0.05 && (e.r > 0.02 || e.g > 0.02 || e.b > 0.02)) {
      return true;
    }
  }
  return false;
}

function isPaintTintMat(rawMat: THREE.Material): boolean {
  const mn = rawMat.name || '';
  return (
    mn === 'Mat_BodyPaint' ||
    mn.startsWith('Mat_BodyPaint.') ||
    mn === 'Mat_AccentPaint' ||
    mn.startsWith('Mat_AccentPaint.')
  );
}

function hasAnyTexture(mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial): boolean {
  return Boolean(
    mat.map ||
      mat.normalMap ||
      mat.roughnessMap ||
      mat.metalnessMap ||
      mat.emissiveMap ||
      mat.aoMap ||
      mat.bumpMap ||
      mat.alphaMap ||
      (mat instanceof THREE.MeshPhysicalMaterial &&
        (mat.clearcoatMap || mat.clearcoatRoughnessMap || mat.clearcoatNormalMap))
  );
}

function classifyMaterialPbr(
  mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial
): CalibratedPbr {
  const nm = (mat.name || '').toLowerCase();
  const baseR = mat.roughness ?? 0.5;
  const baseM = mat.metalness ?? 0.0;

  if (isGlassLikeMat(mat)) {
    return {
      roughness: Math.min(baseR, 0.14),
      metalness: Math.max(baseM, 0.18),
      envMapIntensity: 1.3,
      ssrWeight: 1.0,
      aoWeight: 0.2,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
    };
  }
  if (
    nm.includes('tire') ||
    nm.includes('tyre') ||
    nm.includes('rubber') ||
    nm.includes('bore') ||
    nm.includes('wheelwell') ||
    nm.includes('wrap') ||
    nm.includes('seat') ||
    nm.includes('leather') ||
    nm.includes('carpet')
  ) {
    return {
      roughness: Math.max(baseR, 0.86),
      metalness: Math.min(baseM, 0.04),
      envMapIntensity: 0.28,
      ssrWeight: 0.05,
      aoWeight: 1.0,
    };
  }
  if (
    nm.includes('chrome') ||
    nm.includes('titanium') ||
    nm.includes('tiheat') ||
    nm.includes('tiblue') ||
    (baseM >= 0.86 && baseR <= 0.24)
  ) {
    return {
      roughness: Math.max(0.08, Math.min(baseR, 0.22)),
      metalness: Math.max(baseM, 0.94),
      envMapIntensity: 1.32,
      ssrWeight: 1.0,
      aoWeight: 0.55,
    };
  }
  if (
    isPaintTintMat(mat) ||
    nm.includes('rx7_body') ||
    nm.includes('paint') ||
    (mat instanceof THREE.MeshPhysicalMaterial && (mat.clearcoat ?? 0) >= 0.3 && baseM <= 0.78)
  ) {
    const isPhys = mat instanceof THREE.MeshPhysicalMaterial;
    const rawCc = isPhys ? (mat.clearcoat ?? 0.55) : 0.55;
    return {
      roughness: Math.max(0.16, Math.min(baseR, 0.44)),
      metalness: Math.max(0.32, Math.min(baseM, 0.76)),
      envMapIntensity: 1.12,
      ssrWeight: 0.88,
      aoWeight: 0.9,
      clearcoat: Math.max(0.5, Math.min(rawCc, 0.82)),
      clearcoatRoughness: isPhys
        ? Math.max(0.12, Math.min(mat.clearcoatRoughness ?? 0.2, 0.28))
        : 0.2,
    };
  }
  if (
    nm.includes('armor') ||
    nm.includes('iron') ||
    nm.includes('gunmetal') ||
    nm.includes('steel') ||
    nm.includes('rotor') ||
    nm.includes('caliper') ||
    nm.includes('spring') ||
    nm.includes('carbon') ||
    nm.includes('crimson') ||
    baseM >= 0.55
  ) {
    return {
      roughness: Math.max(0.22, Math.min(baseR, 0.58)),
      metalness: Math.max(0.52, Math.min(baseM, 0.94)),
      envMapIntensity: 0.92,
      ssrWeight: 0.62,
      aoWeight: 0.95,
    };
  }
  // Default matte plastics / interior / trim
  return {
    roughness: Math.max(0.45, baseR),
    metalness: Math.min(0.35, baseM),
    envMapIntensity: 0.42,
    ssrWeight: 0.16,
    aoWeight: 0.95,
  };
}

function bindSharedCarEnvUniforms(shader: THREE.WebGLProgramParametersWithUniforms): void {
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
}

const SHARED_CAR_ENV_PARS = `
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
  varying vec3 vGlbWN;
  varying vec3 vGlbWPos;`;

/**
 * Shared low-ALU GLB car shader hook:
 * - Step 4: Underbody / lower-chassis height AO
 * - Step 9: Shared-uniform dual-tone Fresnel rim light (Lunar Sapphire / Mars Terracotta / Europa Cyan / MDX Desert)
 * - Step 11: Analytical GI bounce fill + zero-RT horizon-matched SSR sheen for Intel UHD 620
 * Canonical cache keys keep ALL 6 cars sharing compiled WebGL shader programs!
 */
function applySharedCarEnvShader(
  mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  mode: 'std' | 'phys' | 'glass' | 'merged'
): void {
  const cacheKey =
    mode === 'merged'
      ? 'glb_car_env_v2_merged'
      : mode === 'glass'
        ? 'glb_car_env_v2_glass'
        : mode === 'phys'
          ? 'glb_car_env_v2_phys'
          : 'glb_car_env_v2_std';

  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    if (
      !shader.vertexShader.includes('#include <begin_vertex>') ||
      !shader.fragmentShader.includes('#include <opaque_fragment>')
    ) {
      return;
    }
    bindSharedCarEnvUniforms(shader);

    const extraVertPars =
      mode === 'merged'
        ? `attribute vec4 aCarPbr;
           attribute float aCarH;
           varying vec4 vCarPbr;
           varying float vCarH;`
        : '';
    const extraVertAssign =
      mode === 'merged'
        ? `vCarPbr = aCarPbr;
           vCarH = aCarH;`
        : '';

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGlbWN;
        varying vec3 vGlbWPos;
        varying vec3 vGlbLPos;
        ${extraVertPars}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 glbLN = length(normal) > 0.001 ? normalize(normal) : vec3(0.0, 1.0, 0.0);
        vGlbLPos = transformed;
        ${extraVertAssign}
        #ifdef USE_INSTANCING
          vGlbWN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * glbLN));
          vGlbWPos = (modelMatrix * (instanceMatrix * vec4(transformed, 1.0))).xyz;
        #else
          vGlbWN = normalize(mat3(modelMatrix) * glbLN);
          vGlbWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`
      );

    const extraFragPars =
      mode === 'merged'
        ? `varying vec4 vCarPbr;
           varying float vCarH;`
        : '';

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vGlbLPos;
      ${SHARED_CAR_ENV_PARS}
      ${extraFragPars}
      float carHash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      vec3 carHorizonRefl(vec3 r, vec3 skyCol, vec3 horizCol, vec3 gndCol, vec3 sunDir, vec3 sunCol) {
        // Razor-sharp automotive studio/desert horizon break line so curved paint & chrome read like real metal!
        float skyMask = smoothstep(-0.035, 0.025, r.y);
        float upperSky = smoothstep(0.04, 0.55, r.y);
        vec3 upper = mix(horizCol * 1.15, mix(skyCol * 0.92, vec3(0.07, 0.22, 0.52), 0.45), upperSky);
        vec3 lower = mix(gndCol * 0.38, gndCol * 1.08, smoothstep(-0.45, -0.02, r.y));
        vec3 env = mix(lower, upper, skyMask);
        // Bright solar horizon flare band right along curvature inflection
        float beltLine = exp(-abs(r.y - 0.01) * 26.0);
        env += horizCol * beltLine * 0.85;
        // Dual-lobe specular: broad metallic sheen + razor-sharp clearcoat glint
        float nds = max(0.0, dot(r, sunDir));
        env += sunCol * (pow(nds, 14.0) * 0.42 + pow(nds, 72.0) * 1.65);
        return env;
      }`
    );

    if (mode === 'merged') {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = clamp(vCarPbr.x, 0.05, 1.0);`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
          metalnessFactor = clamp(vCarPbr.y, 0.0, 1.0);`
        )
        .replace(
          '#include <opaque_fragment>',
          `vec3 gN = length(vGlbWN) > 0.001 ? normalize(vGlbWN) : vec3(0.0, 1.0, 0.0);
          vec3 gV = normalize(cameraPosition - vGlbWPos);
          float gNdv = clamp(dot(gN, gV), 0.0, 1.0);
          // Micro-surface texture: eliminates molded-plastic flatness (metallic flake + brushed grain + panel patina)
          float gMicro = carHash21(floor(vGlbLPos.xz * 78.0 + vGlbLPos.y * 54.0));
          float gBrush = carHash21(vec2(floor(vGlbLPos.x * 16.0), floor(vGlbLPos.y * 120.0 + vGlbLPos.z * 28.0)));
          float gIsMetal = smoothstep(0.45, 0.85, metalnessFactor);
          float gIsMatte = smoothstep(0.65, 0.90, roughnessFactor);
          outgoingLight *= mix(1.0, 0.91 + gBrush * 0.16, gIsMetal * 0.65);
          outgoingLight *= mix(1.0, 0.94 + gMicro * 0.12, gIsMatte * 0.55);
          // Grounded underbody, wheel-arch & crevice AO + subtle desert road-dust dusting along lower skirt
          float gAoW = uCarAoIntensity * vCarPbr.w;
          float gAo = mix(1.0 - 0.52 * gAoW, 1.0, smoothstep(0.02, 0.42, vCarH))
                    * mix(1.0 - 0.34 * gAoW, 1.0, smoothstep(-0.78, 0.28, gN.y));
          float gDust = (1.0 - smoothstep(0.06, 0.36, vCarH)) * (0.28 + 0.32 * gIsMatte) * (0.65 + 0.35 * gMicro);
          outgoingLight = mix(outgoingLight, diffuseColor.rgb * 0.65 + uCarGroundBounce * 0.38, gDust * 0.42);
          outgoingLight *= mix(1.0, gAo, 0.80);
          // Analytical canyon/sky GI hemisphere bounce
          vec3 gGi = mix(uCarGroundBounce, uCarSkyColor, gN.y * 0.5 + 0.5);
          outgoingLight += diffuseColor.rgb * gGi * (0.22 * uCarGiIntensity) * gAo;
          // Crisp automotive Fresnel rim (warm sunlit key vs cool sky crest for silhouette pop!)
          float gRimF = pow(1.0 - gNdv, 3.6);
          float gSun = smoothstep(-0.14, 0.72, dot(gN, uCarSunDir));
          float gFill = smoothstep(-0.18, 0.78, dot(gN, uCarFillDir));
          float gTop = smoothstep(0.10, 0.85, gN.y);
          vec3 gRimCol = uCarSunColor * gSun * 1.15 + uCarFillRimColor * gFill * 0.78 + uCarSkyColor * gTop * 0.55;
          outgoingLight += gRimCol * gRimF * smoothstep(-0.50, 0.22, gN.y) * (0.30 * uCarRimIntensity);
          // Crisp curved-panel horizon reflection + metallic flake glints
          vec3 gRefl = reflect(-gV, gN);
          vec3 gSsr = carHorizonRefl(gRefl, uCarSkyColor, uCarHorizonColor, uCarGroundBounce, uCarSunDir, uCarSunColor);
          float gFlake = smoothstep(0.86, 0.99, gMicro) * (1.0 - gIsMatte) * 0.55;
          float gEffRough = clamp(roughnessFactor + gDust * 0.35, 0.06, 1.0);
          float gGloss = (1.0 - gEffRough) * (1.0 - gEffRough);
          float gSsrF = mix(0.08, 1.0, pow(1.0 - gNdv, 3.2)) * gGloss * mix(0.35, 1.0, metalnessFactor);
          outgoingLight += (gSsr + uCarSunColor * gFlake) * gSsrF * (0.78 * vCarPbr.z * uCarSsrIntensity) * gAo;
          #include <opaque_fragment>`
        );
    } else if (mode === 'glass') {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `vec3 gN = length(vGlbWN) > 0.001 ? normalize(vGlbWN) : vec3(0.0, 1.0, 0.0);
        vec3 gV = normalize(cameraPosition - vGlbWPos);
        float gNdv = clamp(dot(gN, gV), 0.0, 1.0);
        float gFres = pow(1.0 - gNdv, 2.8);
        vec3 gRefl = reflect(-gV, gN);
        vec3 gSsr = carHorizonRefl(gRefl, uCarSkyColor, uCarHorizonColor, uCarGroundBounce, uCarSunDir, uCarSunColor);
        outgoingLight += gSsr * mix(0.14, 1.0, gFres) * (0.85 * uCarSsrIntensity);
        diffuseColor.a = clamp(diffuseColor.a + gFres * 0.28, 0.0, 0.94);
        #include <opaque_fragment>`
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `vec3 gN = length(vGlbWN) > 0.001 ? normalize(vGlbWN) : vec3(0.0, 1.0, 0.0);
        vec3 gV = normalize(cameraPosition - vGlbWPos);
        float gNdv = clamp(dot(gN, gV), 0.0, 1.0);
        float gMicro = carHash21(floor(vGlbLPos.xz * 82.0 + vGlbLPos.y * 58.0));
        float gAo = mix(1.0 - 0.44 * uCarAoIntensity, 1.0, smoothstep(-0.78, 0.28, gN.y));
        outgoingLight *= mix(1.0, gAo, 0.72);
        vec3 gGi = mix(uCarGroundBounce, uCarSkyColor, gN.y * 0.5 + 0.5);
        outgoingLight += diffuseColor.rgb * gGi * (0.22 * uCarGiIntensity) * gAo;
        float gRimF = pow(1.0 - gNdv, 3.6);
        float gSun = smoothstep(-0.14, 0.72, dot(gN, uCarSunDir));
        float gFill = smoothstep(-0.18, 0.78, dot(gN, uCarFillDir));
        float gTop = smoothstep(0.10, 0.85, gN.y);
        vec3 gRimCol = uCarSunColor * gSun * 1.15 + uCarFillRimColor * gFill * 0.78 + uCarSkyColor * gTop * 0.55;
        outgoingLight += gRimCol * gRimF * smoothstep(-0.50, 0.22, gN.y) * (0.30 * uCarRimIntensity);
        vec3 gRefl = reflect(-gV, gN);
        vec3 gSsr = carHorizonRefl(gRefl, uCarSkyColor, uCarHorizonColor, uCarGroundBounce, uCarSunDir, uCarSunColor);
        float gFlake = smoothstep(0.85, 0.99, gMicro) * (1.0 - roughnessFactor) * 0.65;
        float gGloss = (1.0 - roughnessFactor) * (1.0 - roughnessFactor);
        float gSsrF = mix(0.08, 1.0, pow(1.0 - gNdv, 3.0)) * gGloss * mix(0.42, 1.0, metalnessFactor);
        outgoingLight += (gSsr + uCarSunColor * gFlake) * gSsrF * (0.82 * uCarSsrIntensity) * gAo;
        #include <opaque_fragment>`
      );
    }
  };
}

function getSharedMergedCarMaterial(): THREE.MeshStandardMaterial {
  if (!sharedMergedOpaqueMat) {
    sharedMergedOpaqueMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 1.0,
      metalness: 1.0,
      envMapIntensity: 1.02,
      side: THREE.DoubleSide,
    });
    applySharedCarEnvShader(sharedMergedOpaqueMat, 'merged');
    sharedMergedOpaqueMat.needsUpdate = true;
  }
  return sharedMergedOpaqueMat;
}

/**
 * Normalizes and merges meshes into one non-indexed BufferGeometry transformed into targetInv space.
 * Supports indexed/non-indexed inputs, missing normals/uvs, and negative scale via inverse-transpose normal matrix.
 */
function mergeNormalizedMeshes(
  entries: Array<{ mesh: THREE.Mesh; mat?: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial; pbr?: CalibratedPbr }>,
  targetInv: THREE.Matrix4,
  options: { withVertexPbr: boolean; withUv: boolean; isWheel: boolean }
): THREE.BufferGeometry | null {
  if (entries.length === 0) return null;
  let totalVerts = 0;
  let keepUv = options.withUv;
  const prepared: Array<{
    geo: THREE.BufferGeometry;
    mat?: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
    pbr?: CalibratedPbr;
    worldMat: THREE.Matrix4;
  }> = [];

  for (let i = 0; i < entries.length; i++) {
    const { mesh, mat, pbr } = entries[i];
    const src = mesh.geometry;
    const posAttr = src?.attributes?.position;
    if (!posAttr || posAttr.count === 0) continue;
    if (keepUv && !src.attributes.uv) keepUv = false;
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    totalVerts += g.attributes.position.count;
    prepared.push({ geo: g, mat, pbr, worldMat: mesh.matrixWorld });
  }

  if (totalVerts === 0 || prepared.length === 0) {
    for (let i = 0; i < prepared.length; i++) prepared[i].geo.dispose();
    return null;
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outUv = keepUv ? new Float32Array(totalVerts * 2) : null;
  const outCol = options.withVertexPbr ? new Float32Array(totalVerts * 3) : null;
  const outPbr = options.withVertexPbr ? new Float32Array(totalVerts * 4) : null;
  const outH = options.withVertexPbr ? new Float32Array(totalVerts) : null;

  let cursor = 0;
  for (let i = 0; i < prepared.length; i++) {
    const { geo, mat, pbr, worldMat } = prepared[i];
    const posAttr = geo.attributes.position;
    const normAttr = geo.attributes.normal;
    const uvAttr = keepUv ? geo.attributes.uv : null;
    const count = posAttr.count;

    _tmpRelMat.multiplyMatrices(targetInv, worldMat);
    _tmpNormalMat3.getNormalMatrix(_tmpRelMat);

    const cr = mat?.color.r ?? 1;
    const cg = mat?.color.g ?? 1;
    const cb = mat?.color.b ?? 1;
    const pr = pbr?.roughness ?? 0.5;
    const pm = pbr?.metalness ?? 0.5;
    const pSsr = pbr?.ssrWeight ?? 0.5;
    const pAo = pbr?.aoWeight ?? 0.9;

    for (let v = 0; v < count; v++) {
      const idx = cursor + v;
      const i3 = idx * 3;
      _tmpVec3.set(posAttr.getX(v), posAttr.getY(v), posAttr.getZ(v)).applyMatrix4(_tmpRelMat);
      outPos[i3] = _tmpVec3.x;
      outPos[i3 + 1] = _tmpVec3.y;
      outPos[i3 + 2] = _tmpVec3.z;
      const vy = _tmpVec3.y;

      _tmpVec3.set(normAttr.getX(v), normAttr.getY(v), normAttr.getZ(v)).applyMatrix3(_tmpNormalMat3);
      const nl = _tmpVec3.length();
      if (nl > 1e-5) _tmpVec3.divideScalar(nl);
      else _tmpVec3.set(0, 1, 0);
      outNorm[i3] = _tmpVec3.x;
      outNorm[i3 + 1] = _tmpVec3.y;
      outNorm[i3 + 2] = _tmpVec3.z;

      if (outUv && uvAttr) {
        const i2 = idx * 2;
        outUv[i2] = uvAttr.getX(v);
        outUv[i2 + 1] = uvAttr.getY(v);
      }
      if (outCol && outPbr && outH) {
        const i4 = idx * 4;
        outCol[i3] = cr;
        outCol[i3 + 1] = cg;
        outCol[i3 + 2] = cb;
        outPbr[i4] = pr;
        outPbr[i4 + 1] = pm;
        outPbr[i4 + 2] = pSsr;
        outPbr[i4 + 3] = pAo;
        outH[idx] = options.isWheel ? 0.88 : Math.max(0, Math.min(1, (vy - 0.04) / 0.54));
      }
    }
    cursor += count;
    geo.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  if (outUv) merged.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  if (outCol) merged.setAttribute('color', new THREE.BufferAttribute(outCol, 3));
  if (outPbr) merged.setAttribute('aCarPbr', new THREE.BufferAttribute(outPbr, 4));
  if (outH) merged.setAttribute('aCarH', new THREE.BufferAttribute(outH, 1));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

function tuneSingleMaterial(
  rawMat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial
): void {
  const pbr = classifyMaterialPbr(rawMat);
  const isGlass = isGlassLikeMat(rawMat);
  rawMat.envMapIntensity = pbr.envMapIntensity;
  // Clamp Sketchfab KHR_materials_emissive_strength peaks so headlights glow crisply instead of blinding bloom
  if ((rawMat.emissiveIntensity ?? 0) > 1.35) {
    rawMat.emissiveIntensity = 1.35;
  }
  if (!hasAnyTexture(rawMat)) {
    rawMat.roughness = pbr.roughness;
    rawMat.metalness = pbr.metalness;
  }
  if (rawMat instanceof THREE.MeshPhysicalMaterial) {
    if (pbr.clearcoat !== undefined) {
      rawMat.clearcoat = pbr.clearcoat;
      rawMat.clearcoatRoughness = pbr.clearcoatRoughness ?? 0.2;
    } else if ((rawMat.clearcoat ?? 0) > 0) {
      rawMat.clearcoat = Math.min(rawMat.clearcoat, 0.58);
      rawMat.clearcoatRoughness = Math.max(rawMat.clearcoatRoughness ?? 0, 0.2);
    }
  }
  if (rawMat.onBeforeCompile === THREE.Material.prototype.onBeforeCompile) {
    if (isGlass) {
      applySharedCarEnvShader(rawMat, 'glass');
    } else if (
      !rawMat.transparent &&
      rawMat.opacity >= 0.99 &&
      rawMat.alphaTest === 0 &&
      !isEmissiveOrExhaustGlowMat(rawMat)
    ) {
      applySharedCarEnvShader(
        rawMat,
        rawMat instanceof THREE.MeshPhysicalMaterial ? 'phys' : 'std'
      );
    }
  }
  rawMat.needsUpdate = true;
}

/**
 * Optimizes a normalized GLB prototype in place:
 * 1. Consolidates untextured opaque non-emissive non-tintable static sub-meshes into 1 vertex-colored PBR draw call
 * 2. Merges same-material static opaque meshes (preserving paint tinting, headlights, brake lights, exhaust glow, glass)
 * 3. Merges untextured opaque non-tintable sub-meshes inside each spinning wheel group into 1 draw call per wheel
 * 4. Calibrates PBR clearcoat/metalness/roughness/envMapIntensity and applies canonical shared rim/GI/SSR shaders
 * 5. Disables castShadow on glass, emissives, and tiny decorative meshes (< 0.25m world radius)
 */
function tuneAndMergePrototype(root: THREE.Group, url: string): void {
  root.updateMatrixWorld(true);
  const protoInv = new THREE.Matrix4().copy(root.matrixWorld).invert();

  // Identify animated subtrees (spinning/steering wheels, blower pulleys, throttle flaps)
  const wheelRoots: THREE.Object3D[] = [];
  const animatedSet = new Set<THREE.Object3D>();
  const markSubtree = (node: THREE.Object3D) => {
    animatedSet.add(node);
    for (let i = 0; i < node.children.length; i++) markSubtree(node.children[i]);
  };
  root.traverse((obj) => {
    const nm = obj.name || '';
    if (/^Wheel_(FL|FR|RL2?|RR2?)$/.test(nm)) {
      wheelRoots.push(obj);
      markSubtree(obj);
    } else if (nm.startsWith('Blower_Pulley_') || nm.startsWith('Scoop_Flap_')) {
      markSubtree(obj);
    }
  });

  const seenMats = new Set<THREE.Material>();
  let beforeCount = 0;
  let afterCount = 0;

  // Collect static meshes into either unified untextured PBR batch or per-material same-attr buckets
  const unifiedStatic: Array<{
    mesh: THREE.Mesh;
    mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
    pbr: CalibratedPbr;
  }> = [];
  const sameMatStatic = new Map<
    string,
    { mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial; entries: Array<{ mesh: THREE.Mesh }>; hasUv: boolean }
  >();
  const toRemove: THREE.Object3D[] = [];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    beforeCount++;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let hasGlassLike = false;
    let hasEmissive = false;
    for (const rawMat of mats) {
      if (!rawMat) continue;
      if (isGlassLikeMat(rawMat)) hasGlassLike = true;
      if (isEmissiveOrExhaustGlowMat(rawMat)) hasEmissive = true;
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
        const isPhys = rawMat instanceof THREE.MeshPhysicalMaterial;
        const hasTransmission = isPhys && (rawMat.transmission ?? 0) > 0.01;
        const nm = (rawMat.name || '').toLowerCase();
        if (
          !rawMat.transparent &&
          rawMat.opacity >= 0.99 &&
          rawMat.alphaTest === 0 &&
          !hasTransmission &&
          rawMat.emissiveIntensity <= 0.25 &&
          !nm.includes('glass') &&
          !nm.includes('window') &&
          !nm.includes('windshield') &&
          rawMat.onBeforeCompile === THREE.Material.prototype.onBeforeCompile
        ) {
          applySharedCarEnvShader(rawMat, isPhys ? 'phys' : 'std');
          rawMat.needsUpdate = true;
        }
      }
    }

    if (mesh.geometry && !mesh.geometry.boundingSphere) {
      mesh.geometry.computeBoundingSphere();
    }
    mesh.getWorldScale(_tmpWorldScale);
    const worldR =
      (mesh.geometry?.boundingSphere?.radius ?? 0) *
      Math.max(_tmpWorldScale.x, _tmpWorldScale.y, _tmpWorldScale.z);

    mesh.frustumCulled = true;
    mesh.castShadow = !hasGlassLike && !hasEmissive && worldR >= 0.25;
    mesh.receiveShadow = !hasGlassLike && !hasEmissive;

    // Leave animated meshes untouched in this pass (wheels merged separately below!)
    if (animatedSet.has(mesh)) return;
    if (Array.isArray(mesh.material) || mesh.children.length > 0) return;
    if ((mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return;

    const mat = mesh.material;
    if (!(mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial)) return;
    if (hasGlassLike || mat.alphaTest > 0 || !mesh.geometry?.attributes?.position) return;

    const canUnify =
      !hasEmissive &&
      !isPaintTintMat(mat) &&
      !hasAnyTexture(mat) &&
      mat.opacity >= 0.99;

    if (canUnify) {
      unifiedStatic.push({ mesh, mat, pbr: classifyMaterialPbr(mat) });
    } else if (mat.opacity >= 0.99) {
      const hasUv = Boolean(mesh.geometry.attributes.uv);
      const bKey = `${mat.uuid}|${hasUv ? 1 : 0}`;
      let bucket = sameMatStatic.get(bKey);
      if (!bucket) {
        bucket = { mat, entries: [], hasUv };
        sameMatStatic.set(bKey, bucket);
      }
      bucket.entries.push({ mesh });
    }
  });

  // 1) Merge untextured opaque non-tintable non-emissive static body meshes into 1 draw call!
  if (unifiedStatic.length >= 2) {
    const geo = mergeNormalizedMeshes(unifiedStatic, protoInv, {
      withVertexPbr: true,
      withUv: false,
      isWheel: false,
    });
    if (geo) {
      const batch = new THREE.Mesh(geo, getSharedMergedCarMaterial());
      batch.name = 'GlbStaticMergedPbr';
      batch.castShadow = true;
      batch.receiveShadow = true;
      batch.frustumCulled = true;
      root.add(batch);
      for (let i = 0; i < unifiedStatic.length; i++) toRemove.push(unifiedStatic[i].mesh);
    }
  }

  // 2) Merge same-material static opaque meshes (e.g. duplicate paint, headlights, taillights, titanium)
  sameMatStatic.forEach(({ mat, entries, hasUv }) => {
    if (entries.length < 2) return;
    const geo = mergeNormalizedMeshes(entries, protoInv, {
      withVertexPbr: false,
      withUv: hasUv,
      isWheel: false,
    });
    if (geo) {
      let anyCast = false;
      let anyRecv = false;
      for (let i = 0; i < entries.length; i++) {
        if (entries[i].mesh.castShadow) anyCast = true;
        if (entries[i].mesh.receiveShadow) anyRecv = true;
        toRemove.push(entries[i].mesh);
      }
      const batch = new THREE.Mesh(geo, mat);
      batch.name = `GlbSameMat_${mat.name || 'part'}`;
      batch.castShadow = anyCast && !isEmissiveOrExhaustGlowMat(mat);
      batch.receiveShadow = anyRecv;
      batch.frustumCulled = true;
      root.add(batch);
    }
  });

  // 3) Merge untextured opaque non-tintable sub-meshes inside each wheel group into 1 draw call per wheel!
  for (let w = 0; w < wheelRoots.length; w++) {
    const wRoot = wheelRoots[w];
    const wInv = new THREE.Matrix4().copy(wRoot.matrixWorld).invert();
    const wheelMeshes: Array<{
      mesh: THREE.Mesh;
      mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
      pbr: CalibratedPbr;
    }> = [];
    wRoot.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material) || m.children.length > 0) return;
      const mat = m.material;
      if (!(mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial)) return;
      if (isGlassLikeMat(mat) || isEmissiveOrExhaustGlowMat(mat) || isPaintTintMat(mat) || hasAnyTexture(mat)) {
        return;
      }
      if (mat.alphaTest > 0 || mat.opacity < 0.99 || !m.geometry?.attributes?.position) return;
      wheelMeshes.push({ mesh: m, mat, pbr: classifyMaterialPbr(mat) });
    });
    if (wheelMeshes.length >= 2) {
      const geo = mergeNormalizedMeshes(wheelMeshes, wInv, {
        withVertexPbr: true,
        withUv: false,
        isWheel: true,
      });
      if (geo) {
        const batch = new THREE.Mesh(geo, getSharedMergedCarMaterial());
        batch.name = `${wRoot.name}_MergedPbr`;
        batch.castShadow = true;
        batch.receiveShadow = true;
        batch.frustumCulled = true;
        wRoot.add(batch);
        for (let i = 0; i < wheelMeshes.length; i++) toRemove.push(wheelMeshes[i].mesh);
      }
    }
  }

  for (let i = 0; i < toRemove.length; i++) {
    toRemove[i].parent?.remove(toRemove[i]);
  }

  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) afterCount++;
  });
  console.info(
    `[glbCarAdapter] Merged ${url}: ${beforeCount} -> ${afterCount} meshes (saved ${beforeCount - afterCount} draw calls)`
  );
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
  tuneAndMergePrototype(group, url);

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
  const bodyPaintMats: THREE.MeshStandardMaterial[] = [];
  const accentPaintMats: THREE.MeshStandardMaterial[] = [];
  const wheelEntries: Array<{ obj: THREE.Object3D; steerPivot: THREE.Group | null; isFront: boolean }> = [];
  const pulleyObjs: THREE.Object3D[] = [];
  const flapObjs: THREE.Object3D[] = [];
  const mounts = new Map<string, THREE.Vector3>();
  const clonedPaintBySource = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const tmpScale = new THREE.Vector3();
  const seenWheelNames = new Set<string>();

  modelClone.updateMatrixWorld(true);
  const foundWheels: Array<{ obj: THREE.Object3D; isFront: boolean }> = [];

  modelClone.traverse((obj) => {
    const nm = obj.name || '';
    if (nm.startsWith('Mount_')) {
      const wp = new THREE.Vector3();
      obj.getWorldPosition(wp);
      mounts.set(nm, wp);
    } else if (/^Wheel_(FL|FR|RL2?|RR2?)$/.test(nm) && !seenWheelNames.has(nm)) {
      seenWheelNames.add(nm);
      foundWheels.push({ obj, isFront: nm === 'Wheel_FL' || nm === 'Wheel_FR' });
    } else if (nm.startsWith('Blower_Pulley_')) {
      pulleyObjs.push(obj);
    } else if (nm.startsWith('Scoop_Flap_')) {
      flapObjs.push(obj);
    }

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

    // Per-rig cloned paint materials ONLY for Mat_BodyPaint / Mat_AccentPaint when tintable!
    if (opts.tintPaint) {
      const origMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      let replaced = false;
      const nextMats = origMats.map((m) => {
        if (!m || !(m instanceof THREE.MeshStandardMaterial)) return m;
        const mn = m.name || '';
        const isBody = mn === 'Mat_BodyPaint' || mn.startsWith('Mat_BodyPaint.');
        const isAccent = mn === 'Mat_AccentPaint' || mn.startsWith('Mat_AccentPaint.');
        if (!isBody && !isAccent) return m;
        replaced = true;
        let cm = clonedPaintBySource.get(m);
        if (!cm) {
          cm = m.clone();
          cm.onBeforeCompile = m.onBeforeCompile;
          cm.customProgramCacheKey = m.customProgramCacheKey;
          cm.needsUpdate = true;
          clonedPaintBySource.set(m, cm);
          if (isBody) bodyPaintMats.push(cm);
          else accentPaintMats.push(cm);
        }
        return cm;
      });
      if (replaced) {
        mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
      }
    }
  });

  // Apply initial war-paint / bot livery tint immediately if present
  if (opts.tintPaint) {
    if (opts.bodyHex) {
      for (const m of bodyPaintMats) m.color.set(opts.bodyHex);
    }
    if (opts.accentHex) {
      for (const m of accentPaintMats) m.color.set(opts.accentHex);
    }
  }

  // Wrap front wheels in steering pivot groups so steerAngle (Y) & wheelSpin (X) never gimbal-lock!
  for (const fw of foundWheels) {
    if (fw.isFront && fw.obj.parent) {
      const steerPivot = new THREE.Group();
      steerPivot.position.copy(fw.obj.position);
      steerPivot.rotation.set(0, 0, 0);
      steerPivot.scale.set(1, 1, 1);
      fw.obj.parent.add(steerPivot);
      fw.obj.position.set(0, 0, 0);
      steerPivot.add(fw.obj);
      wheelEntries.push({ obj: fw.obj, steerPivot, isFront: true });
    } else {
      wheelEntries.push({ obj: fw.obj, steerPivot: null, isFront: false });
    }
  }

  chassis.add(modelClone);
  chassis.updateMatrixWorld(true);
  const localMount = (key: string): THREE.Vector3 | null => {
    const wp = mounts.get(key);
    return wp ? chassis.worldToLocal(wp.clone()) : null;
  };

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
    color: new THREE.Color(0x2890ff).multiplyScalar(0.85),
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const boostGroundGlow = new THREE.Mesh(sharedBoostGlowGeo, boostGlowMat);
  boostGroundGlow.scale.set(halfW * 2.4, 1, targetLength * 1.15);
  boostGroundGlow.position.set(0, 0.14, rearZ + 0.55);
  boostGroundGlow.renderOrder = 2;
  root.add(boostGroundGlow);

  // Twin rear plasma afterburner nozzles + GLSL flames + Mach shock diamonds + heat-haze cone
  const thrusterFlames: THREE.Mesh[] = [];
  const plasmaMats: THREE.ShaderMaterial[] = [];
  const heatHazeMats: THREE.ShaderMaterial[] = [];
  const heatHazeMeshes: THREE.Mesh[] = [];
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
  const thrusterMountL = localMount('Mount_Thruster_L');
  const thrusterMountR = localMount('Mount_Thruster_R');

  for (const side of [-1, 1]) {
    const customMount = side < 0 ? thrusterMountL : thrusterMountR;
    const pod = new THREE.Group();
    if (customMount) {
      pod.position.copy(customMount);
      pod.position.z -= 0.18;
    } else {
      pod.position.set(side * nozzleOffsetX, nozzleY, nozzleZ);
    }
    pod.rotation.x = Math.PI * 0.5;

    // Only attach procedural cylinder housings when no Blender-exported turbine mount exists!
    if (!customMount) {
      const housing = new THREE.Mesh(sharedNozzleGeo, sharedNozzleMat);
      housing.castShadow = true;
      pod.add(housing);
    }

    const lip = new THREE.Mesh(sharedSootLipGeo, sootRingMat);
    lip.rotation.x = Math.PI / 2;
    lip.position.y = customMount ? 0.19 : 0.21;
    lip.visible = !customMount;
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
    hazeCone.visible = false;
    pod.add(hazeCone);
    heatHazeMeshes.push(hazeCone);

    chassis.add(pod);
  }

  // Headlight anchors (hidden so GLB cars show their real sculpted headlights with zero floating white spheres!)
  // Subtle forward volumetric dust-beam cones emanate tucked cleanly inside the tapered bumper width.
  const hlY = height * 0.39;
  const hlX = halfW * 0.56;
  const hlZ = frontZ + 0.36;
  const hlMountL = localMount('Mount_Headlight_L') ?? new THREE.Vector3(-hlX, hlY, hlZ);
  const hlMountR = localMount('Mount_Headlight_R') ?? new THREE.Vector3(hlX, hlY, hlZ);
  const goodHeadlight = new THREE.Mesh(
    sharedHeadlightLensGeo,
    new THREE.MeshBasicMaterial({ color: _cHlGood.clone().multiplyScalar(1.06), visible: false })
  );
  goodHeadlight.visible = false;
  goodHeadlight.position.copy(hlMountL);
  chassis.add(goodHeadlight);

  const goodBeamBaseOpacity = opts.isPlayer ? 0.16 : 0.08;
  const goodBeamMat = createGlbBeamMaterial(0xffe6a8, goodBeamBaseOpacity * 0.42);
  const goodCone = new THREE.Mesh(sharedHeadlightConeGeo, goodBeamMat);
  goodCone.position.copy(hlMountL);
  chassis.add(goodCone);

  const dimBeamBaseOpacity = opts.isPlayer ? 0.1 : 0.048;
  const dimBeamMat = createGlbBeamMaterial(0xe0c482, dimBeamBaseOpacity * 0.42);
  const dimCone = new THREE.Mesh(sharedHeadlightConeGeo, dimBeamMat);
  dimCone.scale.set(0.75, 0.75, 0.72);
  dimCone.position.copy(hlMountR);
  chassis.add(dimCone);

  // Rear red HDR brake-light glow strips snapped directly to exported Mount_Brake_L/R anchors!
  const brakeLights: THREE.Mesh[] = [];
  const blY = Math.max(0.52, height * 0.49);
  const blZ = rearZ - 0.16;
  const blMounts = [
    localMount('Mount_Brake_L') ?? new THREE.Vector3(-halfW * 0.42, blY, blZ),
    localMount('Mount_Brake_R') ?? new THREE.Vector3(halfW * 0.42, blY, blZ),
  ];
  for (const bm of blMounts) {
    const strip = new THREE.Mesh(
      sharedBrakeStripGeo,
      new THREE.MeshBasicMaterial({ color: _cBrakeIdle.clone() })
    );
    strip.scale.set(0.86, 0.85, 0.85);
    strip.position.copy(bm);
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
  let pulleyAngle = 0;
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
    setPaint(bodyHex: string, accentHex: string) {
      for (let i = 0; i < bodyPaintMats.length; i++) bodyPaintMats[i].color.set(bodyHex);
      for (let i = 0; i < accentPaintMats.length; i++) accentPaintMats[i].color.set(accentHex);
    },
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
      steerAngle,
      wheelSpin,
      boosting,
      airborne,
      damageStage,
      suspensionCompression,
      groundYOffset,
    }) {
      const safeDt = Math.min(0.08, Math.max(0, dt));

      // Animate real Blender-exported spinning wheels, front steering pivots, pulleys & throttle butterflies!
      for (let i = 0; i < wheelEntries.length; i++) {
        const we = wheelEntries[i];
        if (we.steerPivot) we.steerPivot.rotation.y = steerAngle;
        we.obj.rotation.x = wheelSpin;
      }
      if (pulleyObjs.length > 0) {
        pulleyAngle += safeDt * (10 + throttle * 26 + speedMs * 0.6 + (boosting ? 18 : 0));
        for (let i = 0; i < pulleyObjs.length; i++) {
          pulleyObjs[i].rotation.z = pulleyAngle * (i % 3 === 2 ? -1.8 : 1.0);
        }
      }
      if (flapObjs.length > 0) {
        const flapRot = Math.min(1.15, throttle * 1.15 + (boosting ? 0.25 : 0));
        for (let i = 0; i < flapObjs.length; i++) {
          flapObjs[i].rotation.x = flapRot;
        }
      }
      const exhTarget = boosting ? 1.0 : Math.max(0, (throttle - 0.5) * 0.85 + Math.min(0.28, speedMs / 160));
      exhaustHeat += (exhTarget - exhaustHeat) * (1 - Math.exp(-(exhTarget > exhaustHeat ? 2.4 : 0.9) * safeDt));

      const targetBoostPwr = boosting ? 1.0 : opts.isPlayer && speedMs > 40 ? 0.45 : 0.0;
      boostPower += (targetBoostPwr - boostPower) * (1 - Math.exp(-10.5 * safeDt));

      // Subtle engine idle vibration + road rattle + strictly clamped suspension flex so fused tires never clip ground
      rattlePhase += safeDt * (22 + speedMs * 1.1 + throttle * 18 + (boosting ? 14 : 0));
      const dmgShake = damageStage >= 2 ? 0.012 * (damageStage - 1) : 0;
      const rattleAmp = (airborne ? 0.002 : 0.006 + throttle * 0.008 + Math.min(1, speedMs / 48) * 0.01) + dmgShake * 0.35;
      const clampedComp = Math.max(-0.14, Math.min(0.18, suspensionCompression));
      chassis.position.y = Math.sin(rattlePhase) * rattleAmp - clampedComp * 0.14;

      const targetPitch = braking ? -0.026 : throttle * (boosting ? 0.036 : 0.018);
      dynamicPitch += (targetPitch - dynamicPitch) * (1 - Math.exp(-8.5 * safeDt));
      const dmgPitchShake =
        damageStage >= 2 ? Math.sin(time * (28 + speedMs * 0.55)) * 0.01 * (damageStage - 1) : 0;
      chassis.rotation.x += dynamicPitch + dmgPitchShake;

      // Ground contact shadow & cobalt plasma ground glow flush on sand/road surface
      contactShadow.position.y = Math.max(-14, groundYOffset + 0.075);
      const shadowScale = 1 + Math.min(1.4, Math.abs(groundYOffset) * 0.07);
      contactShadow.scale.set(halfW * 2.6 * shadowScale, 1, targetLength * 1.48 * shadowScale);
      csMat.opacity = Math.max(0.14, 0.9 - Math.abs(groundYOffset) * 0.06);

      boostGroundGlow.position.y = Math.max(-14, groundYOffset + 0.13);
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
      const showHaze = hazePower > 0.02;
      for (let i = 0; i < heatHazeMats.length; i++) {
        heatHazeMats[i].uniforms.uTime.value = time;
        heatHazeMats[i].uniforms.uPower.value = hazePower;
      }
      for (let i = 0; i < heatHazeMeshes.length; i++) {
        heatHazeMeshes[i].visible = showHaze;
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
