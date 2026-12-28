import type { ShadowQualityLevel, WorldEnvironment } from '../game/types';

export interface SubsurfaceProfile {
  /** Linear RGB transmission tint for thin backlit rims (outer lobe). */
  tintRgb: readonly [number, number, number];
  /** Deep Beer-Lambert chromatic absorption tint for thicker interior scattering. */
  deepTintRgb: readonly [number, number, number];
  /** Normal distortion bending light through translucent edges (0.2..0.6). */
  distortion: number;
  /** Backlit view-dependent lobe sharpness (1.8..4.5). */
  power: number;
  /** Wrap-diffuse terminator softening factor (0.15..0.55). */
  wrap: number;
  /** Overall linear scatter intensity multiplier. */
  intensity: number;
  /** Anisotropic crystalline ice / quartz sand micro-glint sparkle strength (0..1.5). */
  glintStrength: number;
}

/**
 * Physically tuned Dual-Lobe Chromatic Beer-Lambert Subsurface Scattering profiles per world.
 * Thin backlit edges scatter `tintRgb` brightly while thicker terminator regions absorb toward
 * `deepTintRgb`, producing unmistakable glacier ice, warm sandstone, desert dune & dust glow!
 */
export const WORLD_SSS_PROFILES: Record<WorldEnvironment, SubsurfaceProfile> = {
  lunar: {
    tintRgb: [0.95, 0.86, 0.70],
    deepTintRgb: [0.46, 0.38, 0.30],
    distortion: 0.32,
    power: 3.8,
    wrap: 0.16,
    intensity: 0.14,
    glintStrength: 0.08,
  },
  mars: {
    tintRgb: [1.0, 0.62, 0.26],
    deepTintRgb: [0.78, 0.20, 0.06],
    distortion: 0.44,
    power: 2.7,
    wrap: 0.38,
    intensity: 0.56,
    glintStrength: 0.22,
  },
  europa: {
    tintRgb: [0.46, 0.96, 1.0],
    deepTintRgb: [0.05, 0.38, 0.86],
    distortion: 0.52,
    power: 2.15,
    wrap: 0.48,
    intensity: 0.92,
    glintStrength: 0.95,
  },
  mdx: {
    tintRgb: [1.0, 0.70, 0.30],
    deepTintRgb: [0.80, 0.22, 0.06],
    distortion: 0.44,
    power: 2.65,
    wrap: 0.40,
    intensity: 0.54,
    glintStrength: 0.42,
  },
  frontier: {
    tintRgb: [1.0, 0.76, 0.34],
    deepTintRgb: [0.72, 0.28, 0.08],
    distortion: 0.44,
    power: 2.8,
    wrap: 0.38,
    intensity: 0.52,
    glintStrength: 0.38,
  },
};

export function getWorldSssProfile(env: WorldEnvironment): SubsurfaceProfile {
  return WORLD_SSS_PROFILES[env] ?? WORLD_SSS_PROFILES.lunar;
}

/**
 * Pure-TS reference evaluation matching `evalSubsurfaceScattering` in GLSL for unit testing.
 */
export function evaluateSubsurfaceScalar(
  nDotL: number,
  vDotMinusH: number,
  thickness: number,
  profile: SubsurfaceProfile
): number {
  const safeVH = Math.max(0, Math.min(1, vDotMinusH));
  const clampedT = Math.max(0, Math.min(1, thickness));
  const backScatter = Math.pow(safeVH, profile.power) * clampedT;
  const wrapped = Math.max(0, Math.min(1, (nDotL + profile.wrap) / (1 + profile.wrap)));
  const direct = Math.max(0, nDotL);
  const terminatorScatter = Math.max(0, wrapped - direct) * clampedT * 0.55;
  return (backScatter + terminatorScatter) * profile.intensity;
}

/**
 * Reusable GLSL chunk implementing Dual-Lobe Chromatic Beer-Lambert Subsurface Scattering
 * plus sparse anisotropic crystalline ice / quartz sand micro-glints (zero extra texture fetches!).
 */
export const SSS_GLSL_HELPERS = /* glsl */ `
  vec3 evalSubsurfaceScattering(
    vec3 N,
    vec3 V,
    vec3 L,
    vec3 sssTint,
    float thickness,
    float distortion,
    float power,
    float wrap,
    float intensity
  ) {
    vec3 H = normalize(L + N * distortion);
    float VdotH = clamp(dot(V, -H), 0.0, 1.0);
    float backScatter = pow(VdotH, power) * thickness;
    float NdotL = dot(N, L);
    float wrapTerm = clamp((NdotL + wrap) / (1.0 + wrap), 0.0, 1.0) - max(NdotL, 0.0);
    float terminatorScatter = max(0.0, wrapTerm) * thickness * 0.55;
    float fresnelTrans = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.6) * thickness * 0.30 * smoothstep(-0.35, 0.65, -dot(V, L) + 0.5);
    return sssTint * (backScatter + terminatorScatter + fresnelTrans) * intensity;
  }

  vec3 evalDualLobeSSS(
    vec3 N,
    vec3 V,
    vec3 L,
    vec3 brightTint,
    vec3 deepTint,
    float thickness,
    float distortion,
    float power,
    float wrap,
    float intensity
  ) {
    vec3 H = normalize(L + N * distortion);
    float VdotH = clamp(dot(V, -H), 0.0, 1.0);
    float thinLobe = pow(VdotH, power) * thickness;
    float broadLobe = pow(VdotH, max(1.0, power * 0.48)) * (1.0 - thickness * 0.35) * 0.36;
    float NdotL = dot(N, L);
    float wrapTerm = clamp((NdotL + wrap) / (1.0 + wrap), 0.0, 1.0) - max(NdotL, 0.0);
    float termScatter = max(0.0, wrapTerm) * (0.35 + thickness * 0.65) * 0.62;
    float edgeFres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.8) * thickness * 0.34;
    // Chromatic Beer-Lambert shift: bright core edges, deep saturated interior transmission!
    vec3 deepCol = deepTint * (termScatter + broadLobe);
    vec3 thinCol = brightTint * (thinLobe + edgeFres * smoothstep(-0.25, 0.85, VdotH + 0.3));
    return (deepCol + thinCol) * intensity;
  }

  float evalMicroGlint(vec3 worldPos, vec3 N, vec3 V, vec3 L, float camDist) {
    if (camDist > 135.0) return 0.0;
    vec3 cell = floor(worldPos * 6.5);
    vec3 p = fract(cell * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    float h1 = fract((p.x + p.y) * p.z);
    if (h1 < 0.90) return 0.0;
    float h2 = fract((p.x + p.z) * p.y * 17.3);
    vec3 jitter = normalize(vec3(h1 - 0.95, 0.25, h2 - 0.5) * 2.0);
    vec3 mfN = normalize(N + jitter * 0.48);
    vec3 H = normalize(V + L);
    float spec = pow(max(0.0, dot(mfN, H)), 72.0);
    float fade = 1.0 - smoothstep(25.0, 135.0, camDist);
    return spec * fade * smoothstep(0.0, 0.35, dot(N, L));
  }
`;

export interface SoftShadowParams {
  /** Base PCF penumbra radius for single directional shadow light. */
  singleRadius: number;
  /** Soft PCF penumbra radii per CSM cascade (near -> far). */
  cascadeRadii: readonly [number, number, number, number];
  /** Shadow map resolution for single directional light. */
  singleMapSize: number;
  /** Shadow map resolution for each CSM cascade. */
  cascadeMapSize: number;
  /** Depth bias preventing shadow acne without peter-panning at soft penumbra radii. */
  singleBias: number;
  singleNormalBias: number;
}

/**
 * Computes soft PCF shadow parameters tailored to each world's atmosphere & quality tier.
 * Paired with the upgraded 16-tap (discrete) / 9-tap (iGPU) Golden-Angle Vogel disk PCF kernel.
 */
export function getSoftShadowParams(
  env: WorldEnvironment,
  quality: ShadowQualityLevel,
  isIntegratedGpu: boolean,
  isAndroid: boolean
): SoftShadowParams {
  const isVacuum = env === 'lunar';
  const isMdxIgpuLean = env === 'mdx' && isIntegratedGpu;
  const atmSoftness = isVacuum ? 0.78 : env === 'europa' ? 1.12 : 1.24;
  const tierScale =
    quality === 'ultra'
      ? 0.96
      : quality === 'high'
        ? 1.12
        : quality === 'medium'
          ? 1.32
          : quality === 'low'
            ? 1.55
            : 1.0;

  const singleRadius = Number(((isMdxIgpuLean ? 3.2 : 3.8) * atmSoftness * tierScale).toFixed(2));
  const cascadeRadii: [number, number, number, number] = [
    Number((2.2 * atmSoftness * tierScale).toFixed(2)),
    Number((3.2 * atmSoftness * tierScale).toFixed(2)),
    Number((4.4 * atmSoftness * tierScale).toFixed(2)),
    Number((5.8 * atmSoftness * tierScale).toFixed(2)),
  ];

  const singleMapSize = isMdxIgpuLean
    ? 768
    : isIntegratedGpu || isAndroid
      ? 1024
      : 2048;
  const cascadeMapSize =
    isIntegratedGpu || isAndroid ? 1024 : quality === 'ultra' || quality === 'high' ? 2048 : 1024;

  return {
    singleRadius,
    cascadeRadii,
    singleMapSize,
    cascadeMapSize,
    singleBias: isMdxIgpuLean ? -0.00115 : -0.00075,
    singleNormalBias: isMdxIgpuLean ? 0.08 : 0.058,
  };
}
