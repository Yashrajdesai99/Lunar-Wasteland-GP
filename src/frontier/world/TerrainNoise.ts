/**
 * Pure deterministic procedural noise math (zero DOM/Three.js imports)
 * so Web Workers and the main thread produce bit-identical terrain heights.
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(ix: number, iz: number, seed = 20771337): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Smooth 2D value noise in [-1, 1]. */
export function valueNoise2(x: number, z: number, seed = 20771337): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const sz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);

  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return (top + (bot - top) * sz) * 2 - 1;
}

/** Multi-octave fractal Brownian motion in roughly [-1, 1]. */
export function fbm2(
  x: number,
  z: number,
  octaves = 5,
  lacunarity = 2.04,
  gain = 0.5,
  seed = 20771337
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2(x * freq, z * freq, seed + i * 7919) * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Domain-warped FBM for organic geological formations & dune sweeping. */
export function warpedFbm2(
  x: number,
  z: number,
  warpStrength = 0.45,
  octaves = 4,
  seed = 20771337
): number {
  const qx = fbm2(x + 1.7, z + 9.2, 3, 2.02, 0.5, seed + 101);
  const qz = fbm2(x + 8.3, z + 2.8, 3, 2.02, 0.5, seed + 307);
  return fbm2(x + warpStrength * qx, z + warpStrength * qz, octaves, 2.05, 0.49, seed + 613);
}

/** Ridged multifractal noise in [0, 1] for sharp mountain crests, dune spines, and cliff ridges. */
export function ridged2(
  x: number,
  z: number,
  octaves = 4,
  lacunarity = 2.1,
  gain = 0.5,
  seed = 20771337
): number {
  let sum = 0;
  let amp = 0.55;
  let weight = 1;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(valueNoise2(x * freq, z * freq, seed + i * 4099));
    n = n * n;
    n *= weight;
    weight = clamp(n * 1.85, 0.15, 1);
    sum += n * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Wind-carved asymmetric barchan/star dune ridge profile in [0, 1]. */
export function duneWave(x: number, z: number, seed = 20771337): number {
  const wx = x + fbm2(x * 0.0022, z * 0.0022, 3, 2.0, 0.5, seed + 41) * 95;
  const wz = z + fbm2(x * 0.0022 + 5.1, z * 0.0022 - 3.7, 3, 2.0, 0.5, seed + 89) * 85;
  // Diagonal prevailing desert wind axis (~34 degrees)
  const u = wx * 0.017 + wz * 0.011;
  const v = -wx * 0.0045 + wz * 0.0052;
  const phase = u + valueNoise2(v * 0.5, u * 0.08, seed + 131) * 1.65;
  // Asymmetric slip-face: gentle windward slope, crisp crest, steeper leeward face
  const s = phase - Math.floor(phase);
  const ramp = s < 0.68 ? Math.pow(s / 0.68, 0.85) : Math.pow(1 - (s - 0.68) / 0.32, 0.62);
  // Modulate dune height along ridge crest so dunes are never identical stripes
  const crestMod = 0.62 + 0.38 * (fbm2(x * 0.0038, z * 0.0038, 3, 2.0, 0.5, seed + 223) * 0.5 + 0.5);
  return Math.pow(ramp, 1.15) * crestMod;
}

/** Smooth sandstone terrace stratification curve for canyon walls & mesas. */
export function stratify(h: number, stepHeight = 8.5, sharpness = 0.62): number {
  const scaled = h / stepHeight;
  const i = Math.floor(scaled);
  const f = scaled - i;
  // Flat bench followed by steeper riser
  const smooth = smoothstep(0.18, 0.86, f);
  const stepped = lerp(f, smooth, sharpness);
  return (i + stepped) * stepHeight;
}

/** Fast 2D cellular F2-F1 edge distance for cracked dry mud / salt flat polygons. */
export function voronoiEdge2(x: number, z: number, seed = 20771337): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let d1 = 999;
  let d2 = 999;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cz = iz + dz;
      const px = cx + hash2(cx, cz, seed + 17) * 0.82 + 0.09;
      const pz = cz + hash2(cx, cz, seed + 53) * 0.82 + 0.09;
      const distSq = (px - x) * (px - x) + (pz - z) * (pz - z);
      if (distSq < d1) {
        d2 = d1;
        d1 = distSq;
      } else if (distSq < d2) {
        d2 = distSq;
      }
    }
  }
  return Math.sqrt(d2) - Math.sqrt(d1);
}
