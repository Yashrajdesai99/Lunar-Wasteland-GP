import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import type { DrawDistanceLevel, ParticleQualityLevel, QualityTier } from '../game/types';

export interface AdaptiveQualityState {
  tier: QualityTier;
  lastSwitchMs: number;
}

export interface LodWeights {
  /** 1.0 = full near detail visible, 0.0 = culled */
  near: number;
  /** 1.0 = far proxy visible, 0.0 = culled */
  far: number;
}

/** Detect Android mobile devices so auto-quality targets 60 FPS instead of 120 FPS desktop. */
export function isAndroidDevice(userAgent = ''): boolean {
  return /Android/i.test(userAgent);
}

/**
 * Cap rendering pixel ratio per tier and device class to guarantee locked
 * 120 FPS desktop / 60 FPS Android without fill-rate bottlenecks.
 * Optional `resolutionScale` multiplies the base pixel ratio (clamped safely to [0.5, 2.5]).
 */
export function getCappedPixelRatio(
  tier: QualityTier,
  isAndroid: boolean,
  devicePixelRatio: number,
  isSoftwareGl: boolean,
  resolutionScale = 1.0
): number {
  if (isSoftwareGl) return 1;
  const dpr = Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1);
  const scale = Math.max(0.5, Math.min(1.5, Number.isFinite(resolutionScale) ? resolutionScale : 1.0));

  // On SMOOTH and LOW, anchor pixel ratio to 1.0 so Windows 125%-200% DPI scaling
  // never secretly inflates fragment shading cost!
  if (tier === 'smooth') {
    const smoothTarget = Math.abs(scale - 1.0) < 0.001 ? 0.75 : scale;
    return Math.max(0.5, Math.min(0.85, Math.round(smoothTarget * 100) / 100));
  }
  if (tier === 'low') {
    const lowTarget = Math.abs(scale - 1.0) < 0.001 ? 1.0 : scale;
    return Math.max(0.5, Math.min(1.0, Math.round(lowTarget * 100) / 100));
  }

  let base = 1;
  if (tier === 'medium') base = Math.min(dpr, isAndroid ? 1.15 : 1.4);
  else if (tier === 'high') base = Math.min(dpr, isAndroid ? 1.5 : 2.0);
  else if (tier === 'ultra') base = Math.min(dpr, isAndroid ? 1.75 : 2.25);
  else base = Math.min(dpr, isAndroid ? 2.0 : 2.5);

  if (Math.abs(scale - 1.0) < 0.001) return base;
  return Math.max(0.5, Math.min(2.5, Math.round(dpr * scale * 100) / 100));
}

/** Returns LOD draw-distance multiplier for the active quality tier. */
export function getLodDistanceScale(tier: QualityTier): number {
  if (tier === 'smooth') return 0.45;
  if (tier === 'low') return 0.58;
  if (tier === 'medium') return 0.8;
  if (tier === 'high') return 1.0;
  if (tier === 'ultra') return 1.22;
  return 1.45;
}

/** Returns explicit LOD draw-distance multiplier for customized DrawDistanceLevel. */
export function getDrawDistanceScale(level: DrawDistanceLevel): number {
  switch (level) {
    case 'near':
      return 0.45;
    case 'normal':
      return 0.8;
    case 'far':
      return 1.0;
    case 'ultra':
      return 1.22;
    case 'extreme':
      return 1.45;
  }
}

/** Returns particle density multiplier for customized ParticleQualityLevel. */
export function getParticleDensityScale(level: ParticleQualityLevel): number {
  switch (level) {
    case 'off':
      return 0;
    case 'low':
      return 0.45;
    case 'medium':
      return 0.75;
    case 'high':
      return 1.0;
    case 'ultra':
      return 1.2;
    case 'extreme':
      return 1.38;
  }
}

/** Returns dust emission interval (seconds) for customized ParticleQualityLevel. */
export function getDustEmitInterval(level: ParticleQualityLevel): number {
  switch (level) {
    case 'off':
      return Infinity;
    case 'low':
      return 0.058;
    case 'medium':
      return 0.036;
    case 'high':
      return 0.022;
    case 'ultra':
      return 0.017;
    case 'extreme':
      return 0.013;
  }
}

/**
 * Smooth pop-free LOD crossfade weights between `nearDist` and `farDist`.
 * Ensures `near + far >= 1.0` inside the transition band so meshes never vanish mid-fade.
 */
export function computeLodCrossfade(
  distance: number,
  nearDist: number,
  farDist: number
): LodWeights {
  if (distance <= nearDist) return { near: 1, far: 0 };
  if (distance >= farDist) return { near: 0, far: 1 };
  const t = (distance - nearDist) / Math.max(0.001, farDist - nearDist);
  const smooth = t * t * (3 - 2 * t);
  return {
    near: 1 - smooth,
    far: smooth,
  };
}

/**
 * Hysteresis-protected adaptive quality tier controller targeting:
 * - Desktop: 120 FPS (steps down < 84 FPS / < 54 FPS, recovers > 108 FPS / > 96 FPS)
 * - Android: 60 FPS (steps down < 48 FPS / < 36 FPS, recovers > 56 FPS / > 52 FPS)
 */
export function computeAdaptiveQualityTier(
  current: AdaptiveQualityState,
  avgFps: number,
  isAndroid: boolean,
  nowMs: number,
  cooldownMs = 4500
): AdaptiveQualityState {
  if (nowMs - current.lastSwitchMs < cooldownMs) return current;

  const targetDownFromHigh = isAndroid ? 48 : 84;
  const targetDownFromMed = isAndroid ? 36 : 54;
  const targetDownToSmooth = isAndroid ? 26 : 38;
  const targetUpFromSmooth = isAndroid ? 44 : 74;
  const targetUpFromLow = isAndroid ? 52 : 96;
  const targetUpFromMed = isAndroid ? 56 : 108;

  if ((current.tier === 'ultra' || current.tier === 'extreme') && avgFps < targetDownFromHigh) {
    return { tier: 'high', lastSwitchMs: nowMs };
  }
  if (current.tier === 'high' && avgFps < targetDownFromHigh) {
    return { tier: avgFps < targetDownFromMed ? 'low' : 'medium', lastSwitchMs: nowMs };
  }
  if (current.tier === 'medium') {
    if (avgFps < targetDownFromMed) return { tier: 'low', lastSwitchMs: nowMs };
    if (avgFps > targetUpFromMed) return { tier: 'high', lastSwitchMs: nowMs };
  }
  if (current.tier === 'low') {
    if (avgFps < targetDownToSmooth) return { tier: 'smooth', lastSwitchMs: nowMs };
    if (avgFps > targetUpFromLow) return { tier: 'medium', lastSwitchMs: nowMs };
  }
  if (current.tier === 'smooth' && avgFps > targetUpFromSmooth) {
    return { tier: 'low', lastSwitchMs: nowMs };
  }
  return current;
}

export interface CompressedAssetPipeline {
  ktx2Loader: KTX2Loader;
  meshoptReady: boolean;
  supportedFormats: {
    astc: boolean;
    bc7: boolean;
    etc2: boolean;
    dxt: boolean;
  };
  loadCompressedTexture: (url: string) => Promise<THREE.CompressedTexture>;
  dispose: () => void;
}

/**
 * Real Three.js KTX2Loader + MeshoptDecoder runtime pipeline.
 * Detects native GPU compressed texture formats (ASTC / BC7 / ETC2 / DXT) and
 * warms up the Meshopt WebAssembly decoder so external compressed assets can
 * stream cleanly without stalling initial frame startup.
 */
export function createCompressedAssetPipeline(
  renderer: THREE.WebGLRenderer,
  transcoderPath = '/basis/'
): CompressedAssetPipeline {
  const ktx2Loader = new KTX2Loader();
  ktx2Loader.setTranscoderPath(transcoderPath);
  ktx2Loader.detectSupport(renderer);

  const gl = renderer.getContext();
  const supportedFormats = {
    astc: Boolean(gl.getExtension('WEBGL_compressed_texture_astc')),
    bc7: Boolean(gl.getExtension('EXT_texture_compression_bptc')),
    etc2: Boolean(gl.getExtension('WEBGL_compressed_texture_etc')),
    dxt: Boolean(gl.getExtension('WEBGL_compressed_texture_s3tc')),
  };

  let meshoptReady = false;
  void MeshoptDecoder.ready
    .then(() => {
      meshoptReady = true;
    })
    .catch(() => {
      meshoptReady = false;
    });

  return {
    ktx2Loader,
    get meshoptReady() {
      return meshoptReady;
    },
    supportedFormats,
    loadCompressedTexture(url: string) {
      return ktx2Loader.loadAsync(url);
    },
    dispose() {
      ktx2Loader.dispose();
    },
  };
}
