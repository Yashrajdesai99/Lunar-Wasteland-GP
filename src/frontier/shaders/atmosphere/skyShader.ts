export const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = position;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/**
 * Physically inspired desert Rayleigh + Mie sky scattering dome with:
 *  - Natural azure zenith fading into dusty warm-pale horizon (never exaggerated orange!)
 *  - Crisp solar disc + restrained Mie forward scattering glow
 *  - Multi-octave drifting high-altitude desert cirrus & storm clouds
 *  - Dynamic weather cloud cover, darkness & dust haze elevation blending
 */
export const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uSunColor;
  uniform vec3 uCloudColor;
  uniform float uCloudCover;
  uniform float uCloudDarkness;
  uniform float uHazeStrength;
  uniform float uTime;

  varying vec3 vWorldDir;

  float sHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float sNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = sHash(i);
    float b = sHash(i + vec2(1.0, 0.0));
    float c = sHash(i + vec2(0.0, 1.0));
    float d = sHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float sFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 5; i++) {
      v += a * sNoise(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    vec3 sunD = normalize(uSunDir);
    float elev = dir.y;
    float sunDot = max(dot(dir, sunD), 0.0);
    float sunElev = clamp(sunD.y, -0.1, 1.0);

    // Rayleigh atmospheric vertical gradient
    float horizonFactor = pow(1.0 - max(elev, 0.0), 2.75);
    vec3 sky = mix(uZenithColor, uHorizonColor, horizonFactor);

    // Dust haze band thickening near horizon
    float dustBand = exp(-max(elev, 0.0) * mix(9.0, 2.2, uHazeStrength));
    sky = mix(sky, uHorizonColor * 1.04, dustBand * (0.28 + uHazeStrength * 0.62));

    // Subtle Mie solar scattering halo + crisp sun disc
    float mie = pow(sunDot, 10.0) * (0.26 + 0.35 * (1.0 - sunElev * 0.6)) * (1.0 - uCloudDarkness * 0.65);
    float disc = smoothstep(0.9991, 0.99975, sunDot) * (1.0 - uCloudCover * 0.85) * step(-0.02, sunD.y);
    sky += uSunColor * (mie * 0.55 + disc * 3.8);

    // Layered procedural drifting clouds (upper hemisphere only)
    if (elev > 0.015) {
      vec2 cloudUv = dir.xz / (elev + 0.16);
      float drift = uTime * 0.008;
      float n1 = sFbm(cloudUv * 0.85 + vec2(drift, drift * 0.35));
      float n2 = sFbm(cloudUv * 2.2 - vec2(drift * 0.6, drift * 0.25) + 4.3);
      float density = n1 * 0.72 + n2 * 0.28;
      float threshold = mix(0.76, 0.22, uCloudCover);
      float cloudAlpha = smoothstep(threshold, threshold + 0.26, density);
      cloudAlpha *= smoothstep(0.015, 0.16, elev);

      // Sun-side rim brightness vs dark storm underbelly
      float lightFactor = smoothstep(threshold, threshold + 0.34, n1);
      vec3 cDark = mix(vec3(0.42, 0.40, 0.39), vec3(0.20, 0.18, 0.17), uCloudDarkness);
      vec3 cLit = mix(uCloudColor, uSunColor * 1.15, pow(sunDot, 3.0) * 0.45);
      vec3 cCol = mix(cLit, cDark, lightFactor * (0.35 + uCloudDarkness * 0.55));
      sky = mix(sky, cCol, cloudAlpha * (0.72 + uCloudDarkness * 0.22));
    }

    // Subtle below-horizon bounce ground gradient
    if (elev < 0.0) {
      float t = smoothstep(0.0, -0.25, elev);
      sky = mix(uHorizonColor * 0.92, uGroundColor, t);
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;
