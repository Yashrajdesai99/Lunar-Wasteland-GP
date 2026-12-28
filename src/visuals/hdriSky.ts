import * as THREE from 'three';
import type { WorldEnvironment } from '../game/types';

export interface HdriSkyOptions {
  environment: WorldEnvironment;
  sunDir: { x: number; y: number; z: number };
  earthDir?: { x: number; y: number; z: number };
  /**
   * 'environment': full HDRI with blazing solar disc, corona, planetary bounce discs & ground albedo
   * for PMREM IBL baking.
   * 'background': clean sky background (omits duplicate 2D planet discs where 3D planet meshes exist).
   */
  mode?: 'environment' | 'background';
  /** Optional cloud cover override (0..1), used by standalone Frontier dynamic weather. */
  cloudCover?: number;
  /** Optional cloud storm darkness override (0..1). */
  cloudDarkness?: number;
  /** Optional dust haze strength override (0..1). */
  hazeStrength?: number;
  /** Optional equirectangular texture dimensions. */
  width?: number;
  height?: number;
}

export interface HdriSkyBundle {
  envTexture: THREE.DataTexture;
  backgroundTexture: THREE.DataTexture;
  dispose: () => void;
}

const TWO_PI = Math.PI * 2;
const INV_FOUR_PI = 1 / (4 * Math.PI);
const MAX_HDR_RADIANCE = 36;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash2(ix: number, iy: number): number {
  const h = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return fract(h);
}

function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm4(x: number, y: number): number {
  let v = valueNoise2(x, y) * 0.50;
  let nx = 0.8 * x + 0.6 * y;
  let ny = -0.6 * x + 0.8 * y;
  x = nx * 2.04 + 4.3;
  y = ny * 2.04 - 2.9;
  v += valueNoise2(x, y) * 0.27;
  nx = 0.8 * x - 0.6 * y;
  ny = 0.6 * x + 0.8 * y;
  x = nx * 2.11 - 3.1;
  y = ny * 2.11 + 5.7;
  v += valueNoise2(x, y) * 0.15;
  nx = 0.8 * x + 0.6 * y;
  ny = -0.6 * x + 0.8 * y;
  v += valueNoise2(nx * 2.19 + 1.4, ny * 2.19 - 2.2) * 0.08;
  return v;
}

function hgPhase(cosTheta: number, g: number): number {
  const g2 = g * g;
  const denom = Math.max(0.055, 1 + g2 - 2 * g * cosTheta);
  return (1 - g2) * INV_FOUR_PI / (denom * Math.sqrt(denom));
}

function normalizeVec(v: { x: number; y: number; z: number }): [number, number, number] {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return [0.7, 0.3, -0.6];
  return [v.x / len, v.y / len, v.z / len];
}

/**
 * Evaluates linear HDR equirectangular sky radiance for direction (dx, dy, dz).
 * Separated from UV trig so texture generation can use fast precomputed row/col LUTs (~3x faster!).
 */
function evalHdriDirection(
  dx: number,
  dy: number,
  dz: number,
  phi: number,
  sx: number,
  sy: number,
  sz: number,
  ex: number,
  ey: number,
  ez: number,
  opts: HdriSkyOptions,
  out: [number, number, number]
): void {
  const cosSun = dx * sx + dy * sy + dz * sz;
  const cosEarth = dx * ex + dy * ey + dz * ez;
  const elev = Math.max(0, dy);
  const isEnv = (opts.mode ?? 'environment') === 'environment';
  const env = opts.environment;

  let r = 0;
  let g = 0;
  let b = 0;

  if (env === 'lunar') {
    // Pitch-black Apollo vacuum zenith so starfield & shadows keep razor contrast
    r = 0.0010;
    g = 0.0013;
    b = 0.0028;

    // Tilted Milky Way galactic dust lane + dark rift + warm Sagittarius core bulge
    const galY = dy * 0.80 - dx * 0.43 + dz * 0.41;
    const galBand = Math.exp(-galY * galY * 22.0);
    if (galBand > 0.02 && dy > -0.06) {
      const coreCos = Math.max(0, -dx * 0.56 + dy * 0.48 - dz * 0.68);
      const coreGlow = Math.pow(coreCos, 4.5);
      const mw = fbm4(phi * 2.5 + 3.1, galY * 8.2 - 1.4);
      const rift = smoothstep(0.46, 0.72, fbm4(phi * 5.2 - 1.3, galY * 14.0 + 0.7));
      const mwAmt = galBand * smoothstep(0.36, 0.80, mw) * (1 - rift * 0.68) * (isEnv ? 0.036 : 0.024);
      r += mwAmt * (0.76 + coreGlow * 0.65);
      g += mwAmt * (0.85 + coreGlow * 0.44);
      b += mwAmt * (1.22 + coreGlow * 0.14);
    }

    // Crisp spectral HDR star sparkles in background map (tiny high-intensity pinpoints)
    if (!isEnv && dy > -0.02) {
      const starCellX = Math.floor(phi * 72);
      const starCellY = Math.floor(dy * 180);
      const starSeed = hash2(starCellX, starCellY);
      if (starSeed > 0.986) {
        const temp = hash2(starCellX + 17.3, starCellY - 9.1);
        const mag = Math.pow((starSeed - 0.986) / 0.014, 2.2) * 1.45;
        r += mag * mix(0.72, 1.15, temp);
        g += mag * mix(0.84, 0.98, temp);
        b += mag * mix(1.22, 0.78, temp);
      }
    }

    if (isEnv) {
      // Crisp HDR Apollo sun disc + tight corona (strong highlights without blowing out terrain!)
      const sunCore = smoothstep(0.9966, 0.9988, cosSun);
      const sunInner = Math.pow(Math.max(0, cosSun), 180);
      const sunOuter = Math.pow(Math.max(0, cosSun), 32);
      r += sunCore * 16.5 + sunInner * 3.4 + sunOuter * 0.65;
      g += sunCore * 14.8 + sunInner * 2.8 + sunOuter * 0.52;
      b += sunCore * 12.0 + sunInner * 2.1 + sunOuter * 0.36;

      // Subtle cloud-swirled Sapphire-Blue Earthshine fill (clean cool rim without flooding road glare!)
      const eWide = Math.pow(Math.max(0, cosEarth), 6.0) * 0.18;
      const eHalo = smoothstep(0.92, 0.985, cosEarth) * 0.62;
      const eDisc = smoothstep(0.968, 0.976, cosEarth);
      if (eDisc > 0.001) {
        const cloudSwirl = smoothstep(0.42, 0.72, fbm4(phi * 9.0 + 1.1, dy * 14.0 - 2.3));
        const sunSideE = smoothstep(-0.3, 0.8, (dx - ex) * sx + (dy - ey) * sy + (dz - ez) * sz);
        const litE = 0.45 + 0.65 * sunSideE;
        r += eDisc * mix(0.16, 0.68, cloudSwirl) * litE;
        g += eDisc * mix(0.52, 0.86, cloudSwirl) * litE;
        b += eDisc * mix(1.38, 1.18, cloudSwirl) * litE;
      }
      r += eWide * 0.12 + eHalo * 0.18;
      g += eWide * 0.32 + eHalo * 0.44;
      b += eWide * 0.78 + eHalo * 0.98;

      // Warm-ash regolith albedo bounce + restrained sodium colony horizon ribbon
      if (dy < 0.03) {
        const gMask = smoothstep(0.03, -0.22, dy);
        const sunBounce = 0.62 + 0.48 * Math.max(0, cosSun);
        r = mix(r, 0.16 * sunBounce, gMask);
        g = mix(g, 0.135 * sunBounce, gMask);
        b = mix(b, 0.115 * sunBounce, gMask);
      }
      const colonyBand = Math.exp(-Math.pow((dy + 0.04) / 0.052, 2));
      const floodAz = Math.pow(Math.max(0, -dz * 0.85 - dx * 0.52), 5.0);
      r += colonyBand * floodAz * 0.22;
      g += colonyBand * floodAz * 0.10;
      b += colonyBand * floodAz * 0.035;
    } else if (dy < 0.0) {
      const gFade = smoothstep(0.0, -0.18, dy);
      r = mix(r, 0.011, gFade);
      g = mix(g, 0.010, gFade);
      b = mix(b, 0.013, gFade);
    }
  } else if (env === 'mars') {
    // Authentic Martian Rayleigh/Mie butterscotch sky + Chappuis twilight indigo + pale-blue solar halo!
    const airmass = Math.exp(-elev * 4.2);
    const upper = Math.exp(-elev * 1.55);
    const sunSide = smoothstep(-0.4, 0.85, cosSun);

    // Anti-solar zenith cools subtly to dusty plum-indigo; horizon glows blazing apricot-ochre
    r = mix(mix(0.11, 0.16, sunSide), 0.48, upper);
    g = mix(mix(0.068, 0.088, sunSide), 0.23, upper);
    b = mix(mix(0.082, 0.056, sunSide), 0.118, upper);
    r = mix(r, 0.90, airmass * 0.88);
    g = mix(g, 0.45, airmass * 0.88);
    b = mix(b, 0.21, airmass * 0.88);

    // High-altitude Martian water-ice / dust cirrus streaks with directional self-shadow
    if (dy > 0.02) {
      const cuvX = dx / (dy + 0.20);
      const cuvZ = dz / (dy + 0.20);
      const cn = fbm4(cuvX * 1.35 + 2.7, cuvZ * 2.2 - 1.3);
      const dens = smoothstep(0.45, 0.76, cn) * smoothstep(0.02, 0.16, dy) * 0.36;
      if (dens > 0.004) {
        const litN = fbm4(cuvX * 1.35 + 2.7 + sx * 0.18, cuvZ * 2.2 - 1.3 + sz * 0.18);
        const selfLit = clamp(1 - smoothstep(0.38, 0.72, litN), 0, 1);
        r = mix(r, mix(0.55, 1.08, selfLit), dens);
        g = mix(g, mix(0.30, 0.68, selfLit), dens);
        b = mix(b, mix(0.22, 0.42, selfLit), dens);
      }
    }

    // Authentic Perseverance/Curiosity pale slate-blue forward-scatter Mie aureole!
    const blueMie = Math.min(2.2, hgPhase(cosSun, 0.82) * 0.54);
    r += blueMie * 0.34;
    g += blueMie * 0.48;
    b += blueMie * 0.76;

    if (isEnv) {
      const sunCore = smoothstep(0.9966, 0.9988, cosSun);
      r += sunCore * 22.0;
      g += sunCore * 19.2;
      b += sunCore * 17.5;
    } else {
      const sunHalo = Math.pow(Math.max(0, cosSun), 32) * 0.48;
      const sunCore = smoothstep(0.9978, 0.9994, cosSun);
      r += sunHalo * 0.92 + sunCore * 4.2;
      g += sunHalo * 0.90 + sunCore * 3.8;
      b += sunHalo * 1.04 + sunCore * 3.6;
    }

    if (dy < 0.0) {
      const gm = smoothstep(0.0, -0.22, dy);
      r = mix(r, 0.40, gm);
      g = mix(g, 0.16, gm);
      b = mix(b, 0.075, gm);
    }
  } else if (env === 'europa') {
    // Deep cryosphere sapphire sky + shimmering Jovian-magnetosphere aurora + warm Jupiter IBL bounce
    const hor = Math.exp(-elev * 4.8);
    r = mix(0.006, 0.078, hor);
    g = mix(0.020, 0.215, hor);
    b = mix(0.052, 0.46, hor);

    // Subtle polar aurora veil across upper sky
    if (dy > 0.03) {
      const aurLat = dx * -0.32 + dy * 0.88 + dz * 0.35;
      const aurEnv = Math.exp(-aurLat * aurLat * 24.0) * smoothstep(0.03, 0.30, dy);
      const aurWave = fbm4(phi * 3.2 + 0.6, dy * 6.0 - 1.1);
      const aurAmt = aurEnv * smoothstep(0.34, 0.82, aurWave) * 0.30;
      r += aurAmt * 0.18;
      g += aurAmt * 0.88;
      b += aurAmt * 1.25;
      // Faint violet curtain top
      const topCurtain = smoothstep(0.42, 0.78, dy) * aurEnv * 0.14;
      r += topCurtain * 0.48;
      g += topCurtain * 0.18;
      b += topCurtain * 0.92;
    }

    if (!isEnv && dy > 0.0) {
      const starCellX = Math.floor(phi * 64);
      const starCellY = Math.floor(dy * 150);
      const sSeed = hash2(starCellX, starCellY);
      if (sSeed > 0.989) {
        const mag = Math.pow((sSeed - 0.989) / 0.011, 2.0) * 1.1;
        r += mag * 0.75;
        g += mag * 0.92;
        b += mag * 1.35;
      }
    }

    if (isEnv) {
      const sunCore = smoothstep(0.9966, 0.9988, cosSun);
      const sunHalo = Math.pow(Math.max(0, cosSun), 42) * 1.25;
      r += sunCore * 24.0 + sunHalo * 0.88;
      g += sunCore * 25.2 + sunHalo * 0.98;
      b += sunCore * 28.0 + sunHalo * 1.22;

      // Banded golden-amber Jupiter radiance lobe opposite/offset for cool/warm ice reflections!
      const jupCos = cosEarth;
      const jupDisc = smoothstep(0.84, 0.96, jupCos);
      const jupWide = Math.pow(Math.max(0, jupCos), 6.5) * 0.45;
      const jupBand = 0.78 + 0.22 * Math.sin(dy * 42.0 + fbm4(phi * 4.0, dy * 10.0) * 2.2);
      const grs = smoothstep(0.94, 0.985, jupCos) * 0.45;
      r += (jupDisc * 1.65 * jupBand + jupWide * 1.18 + grs * 1.15);
      g += (jupDisc * 1.05 * jupBand + jupWide * 0.78 + grs * 0.34);
      b += (jupDisc * 0.56 * jupBand + jupWide * 0.42 + grs * 0.14);
    }

    // Bright icy cerulean glacier albedo bounce underneath
    if (dy < 0.0) {
      const gm = smoothstep(0.0, -0.24, dy);
      r = mix(r, 0.26, gm);
      g = mix(g, 0.56, gm);
      b = mix(b, 0.84, gm);
    }
  } else if (env === 'mdx') {
    // Cinema-grade golden-hour HDRI sky: cobalt zenith -> cerulean -> Chappuis violet belt -> peach -> golden dust!
    const airmass = Math.exp(-elev * 5.4);
    const upper = Math.exp(-elev * 2.05);
    const sunSide = smoothstep(-0.38, 0.85, cosSun);

    r = mix(0.048, 0.19, smoothstep(0.62, 0.10, elev));
    g = mix(0.195, 0.47, smoothstep(0.62, 0.10, elev));
    b = mix(0.54, 0.78, smoothstep(0.62, 0.10, elev));

    // Chappuis ozone absorption Belt-of-Venus anti-solar twilight band!
    const beltOfVenus = Math.exp(-Math.pow((elev - 0.14) / 0.09, 2)) * (1 - sunSide);
    r = mix(r, 0.58, beltOfVenus * 0.34);
    g = mix(g, 0.36, beltOfVenus * 0.34);
    b = mix(b, 0.52, beltOfVenus * 0.34);

    const midW = Math.pow(upper, 1.42) * 0.70;
    r = mix(r, 0.90, midW);
    g = mix(g, 0.55, midW);
    b = mix(b, 0.31, midW);
    r = mix(r, 1.24, airmass * 0.92);
    g = mix(g, 0.58, airmass * 0.92);
    b = mix(b, 0.21, airmass * 0.92);

    r *= mix(0.88, 1.0, sunSide * 0.65 + 0.35);
    g *= mix(0.95, 1.0, sunSide * 0.65 + 0.35);
    b *= mix(1.08, 1.0, sunSide * 0.65 + 0.35);

    const mieBroad = Math.min(1.8, hgPhase(cosSun, 0.74) * (0.32 + 0.98 * airmass)) * 0.52;
    const mieTight = Math.min(2.6, hgPhase(cosSun, 0.935) * 0.18) * 0.74;
    r += mieBroad * 1.08 + mieTight * 1.32;
    g += mieBroad * 0.58 + mieTight * 0.86;
    b += mieBroad * 0.25 + mieTight * 0.42;

    // 2-layer volumetric clouds with 3-tap Beer-Lambert directional sun self-shadowing!
    if (dy > 0.016) {
      const cuvX = dx / (dy + 0.155);
      const cuvZ = dz / (dy + 0.155);
      const highFade = smoothstep(0.016, 0.12, dy);

      const cirN = fbm4(cuvX * 1.05 + 1.4, cuvZ * 2.95 - 0.8);
      const cirDens = smoothstep(0.49, 0.74, cirN) * highFade * 0.44;
      if (cirDens > 0.004) {
        const sLit = Math.pow(Math.max(0, cosSun), 3.0);
        r = mix(r, mix(0.98, 1.56, sLit), cirDens);
        g = mix(g, mix(0.68, 1.04, sLit), cirDens);
        b = mix(b, mix(0.52, 0.58, sLit), cirDens);
      }

      const cX = cuvX * 1.52 + 1.8;
      const cZ = cuvZ * 1.52 - 0.9;
      const cn = fbm4(cX, cZ);
      const dens = smoothstep(0.42, 0.65, cn) * highFade * 0.84;
      if (dens > 0.005) {
        let occ = 0;
        for (let k = 1; k <= 3; k++) {
          const step = k * 0.13;
          const sn = fbm4(cX + sx * step, cZ + sz * step);
          occ += Math.max(0, sn - 0.41) * 1.55;
        }
        const trans = Math.exp(-occ * 1.48);
        const silverRim = (1 - dens * 0.82) * Math.pow(Math.max(0, cosSun), 3.6) * 1.15;
        const cR = mix(0.20, mix(0.98, 1.56, sunSide), trans) + silverRim * 1.32;
        const cG = mix(0.15, mix(0.64, 0.99, sunSide), trans) + silverRim * 0.82;
        const cB = mix(0.26, mix(0.48, 0.56, sunSide), trans) + silverRim * 0.42;
        r = mix(r, cR, dens);
        g = mix(g, cG, dens);
        b = mix(b, cB, dens);
      }
    }

    if (isEnv) {
      const sunCore = smoothstep(0.9966, 0.9988, cosSun);
      r += sunCore * 25.0;
      g += sunCore * 18.8;
      b += sunCore * 11.2;

      if (dy < 0.04 && dy > -0.14) {
        const rim = smoothstep(0.04, -0.02, dy) * smoothstep(-0.14, -0.05, dy);
        r = mix(r, 0.58, rim * 0.62);
        g = mix(g, 0.25, rim * 0.62);
        b = mix(b, 0.11, rim * 0.62);
      }
      if (dy < 0.0) {
        const gm = smoothstep(0.0, -0.22, dy);
        const oasis = Math.pow(Math.max(0, -dz), 6.0) * smoothstep(-0.1, -0.5, dy) * 0.58;
        r = mix(r, mix(0.54, 0.07, oasis), gm);
        g = mix(g, mix(0.27, 0.36, oasis), gm);
        b = mix(b, mix(0.12, 0.46, oasis), gm);
      }
    }
  } else {
    // 'frontier': photographic high-desert HDRI sky + Chappuis anti-solar belt + Beer-Lambert clouds!
    const cloudCover = opts.cloudCover ?? 0.26;
    const cloudDark = opts.cloudDarkness ?? 0.08;
    const haze = opts.hazeStrength ?? 0.30;
    const horPow = Math.pow(1 - elev, 2.5);
    const sunSide = smoothstep(-0.35, 0.85, cosSun);

    const zR = mix(0.13, 0.34, cloudDark * 0.65);
    const zG = mix(0.32, 0.38, cloudDark * 0.65);
    const zB = mix(0.60, 0.42, cloudDark * 0.65);
    const hR = mix(0.86, 0.56, cloudDark * 0.45);
    const hG = mix(0.69, 0.56, cloudDark * 0.45);
    const hB = mix(0.50, 0.58, cloudDark * 0.45);

    r = mix(zR, hR, horPow);
    g = mix(zG, hG, horPow);
    b = mix(zB, hB, horPow);

    const belt = Math.exp(-Math.pow((elev - 0.13) / 0.10, 2)) * (1 - sunSide) * (1 - cloudDark * 0.7);
    r = mix(r, 0.62, belt * 0.26);
    g = mix(g, 0.46, belt * 0.26);
    b = mix(b, 0.54, belt * 0.26);

    const dustBand = Math.exp(-elev * mix(8.2, 2.4, haze)) * (0.30 + haze * 0.55);
    r = mix(r, hR * 1.06, dustBand);
    g = mix(g, hG * 1.04, dustBand);
    b = mix(b, hB * 1.02, dustBand);

    const mie = Math.min(2.2, hgPhase(cosSun, 0.80) * 0.48) * (1 - cloudDark * 0.6);
    r += mie * 1.18;
    g += mie * 0.88;
    b += mie * 0.52;

    if (dy > 0.015) {
      const cuvX = dx / (dy + 0.17);
      const cuvZ = dz / (dy + 0.17);
      const cX = cuvX * 0.92 + 0.5;
      const cZ = cuvZ * 0.92 + 1.4;
      const cn = fbm4(cX, cZ);
      const thresh = mix(0.70, 0.24, cloudCover);
      const dens = smoothstep(thresh, thresh + 0.24, cn) * smoothstep(0.015, 0.15, dy) * 0.76;
      if (dens > 0.005) {
        let occ = 0;
        for (let k = 1; k <= 3; k++) {
          const step = k * 0.13;
          const sn = fbm4(cX + sx * step, cZ + sz * step);
          occ += Math.max(0, sn - thresh) * 1.35;
        }
        const trans = Math.exp(-occ * 1.25);
        const silverRim = (1 - dens * 0.8) * Math.pow(Math.max(0, cosSun), 4.0) * 0.72 * (1 - cloudDark * 0.6);
        const darkFloor = mix(0.38, 0.18, cloudDark);
        const cR = mix(darkFloor, mix(0.92, 1.24, sunSide), trans) * (1 - cloudDark * 0.45) + silverRim * 1.12;
        const cG = mix(darkFloor * 0.96, mix(0.84, 1.02, sunSide), trans) * (1 - cloudDark * 0.45) + silverRim * 0.88;
        const cB = mix(darkFloor * 1.04, mix(0.74, 0.76, sunSide), trans) * (1 - cloudDark * 0.42) + silverRim * 0.58;
        r = mix(r, cR, dens);
        g = mix(g, cG, dens);
        b = mix(b, cB, dens);
      }
    }

    if (isEnv) {
      const sunCore = smoothstep(0.9966, 0.9989, cosSun);
      r += sunCore * 26.0 * (1 - cloudCover * 0.65);
      g += sunCore * 22.0 * (1 - cloudCover * 0.65);
      b += sunCore * 16.0 * (1 - cloudCover * 0.65);
    }

    if (dy < 0.0) {
      const gm = smoothstep(0.0, -0.22, dy);
      r = mix(r, 0.50, gm);
      g = mix(g, 0.34, gm);
      b = mix(b, 0.20, gm);
    }
  }

  out[0] = clamp(r, 0, MAX_HDR_RADIANCE);
  out[1] = clamp(g, 0, MAX_HDR_RADIANCE);
  out[2] = clamp(b, 0, MAX_HDR_RADIANCE);
}

/**
 * Evaluates linear HDR equirectangular sky radiance at UV (u, v) in [0, 1].
 * Matches Three.js `equirectUv(dir)` exactly with `flipY = false`:
 *   u = atan2(dir.z, dir.x) / (2*PI) + 0.5
 *   v = asin(dir.y) / PI + 0.5  (v=0 nadir -Y, v=1 zenith +Y)
 */
export function sampleHdriSkyRadiance(
  u: number,
  v: number,
  opts: HdriSkyOptions,
  out: [number, number, number]
): void {
  const phi = (u - 0.5) * TWO_PI;
  const theta = (v - 0.5) * Math.PI;
  const cosThetaEl = Math.cos(theta);
  const dx = cosThetaEl * Math.cos(phi);
  const dy = Math.sin(theta);
  const dz = cosThetaEl * Math.sin(phi);
  const [sx, sy, sz] = normalizeVec(opts.sunDir);
  const [ex, ey, ez] = normalizeVec(opts.earthDir ?? { x: -0.678, y: 0.332, z: 0.656 });
  evalHdriDirection(dx, dy, dz, phi, sx, sy, sz, ex, ey, ez, opts, out);
}

/**
 * Generates a linear HDR equirectangular THREE.DataTexture (`HalfFloatType`, `EquirectangularReflectionMapping`)
 * using precomputed row/column trig LUTs and subtle triangular anti-banding dither.
 */
export function createHdriSkyTexture(opts: HdriSkyOptions): THREE.DataTexture {
  const isEnv = (opts.mode ?? 'environment') === 'environment';
  const width = opts.width ?? (isEnv ? 768 : 1024);
  const height = opts.height ?? (isEnv ? 384 : 512);
  const data = new Uint16Array(width * height * 4);
  const rgb: [number, number, number] = [0, 0, 0];
  const oneHalf = THREE.DataUtils.toHalfFloat(1.0);

  const [sx, sy, sz] = normalizeVec(opts.sunDir);
  const [ex, ey, ez] = normalizeVec(opts.earthDir ?? { x: -0.678, y: 0.332, z: 0.656 });

  const phiLut = new Float32Array(width);
  const cosPhi = new Float32Array(width);
  const sinPhi = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const phi = ((x + 0.5) / width - 0.5) * TWO_PI;
    phiLut[x] = phi;
    cosPhi[x] = Math.cos(phi);
    sinPhi[x] = Math.sin(phi);
  }

  for (let y = 0; y < height; y++) {
    const theta = ((y + 0.5) / height - 0.5) * Math.PI;
    const cosTh = Math.cos(theta);
    const dy = Math.sin(theta);
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      evalHdriDirection(
        cosTh * cosPhi[x],
        dy,
        cosTh * sinPhi[x],
        phiLut[x],
        sx,
        sy,
        sz,
        ex,
        ey,
        ez,
        opts,
        rgb
      );
      // Subtle triangular anti-banding dither (keeps obsidian sky strictly >= 0)
      const dither = (hash2(x, y) - 0.5) * 0.0018;
      const i = rowOffset + x * 4;
      data[i] = THREE.DataUtils.toHalfFloat(Math.max(0, rgb[0] + dither));
      data[i + 1] = THREE.DataUtils.toHalfFloat(Math.max(0, rgb[1] + dither));
      data[i + 2] = THREE.DataUtils.toHalfFloat(Math.max(0, rgb[2] + dither));
      data[i + 3] = oneHalf;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates paired high-resolution equirectangular HDRI textures for both PMREM IBL
 * (`envTexture`) and visible sky background (`backgroundTexture`).
 */
export function createHdriSkyBundle(
  opts: Omit<HdriSkyOptions, 'mode'>,
  isLight = false
): HdriSkyBundle {
  const envW = isLight ? 384 : 768;
  const envH = isLight ? 192 : 384;
  const bgW = isLight ? 768 : 1024;
  const bgH = isLight ? 384 : 512;
  const envTexture = createHdriSkyTexture({
    ...opts,
    mode: 'environment',
    width: envW,
    height: envH,
  });
  const backgroundTexture = createHdriSkyTexture({
    ...opts,
    mode: 'background',
    width: bgW,
    height: bgH,
  });
  return {
    envTexture,
    backgroundTexture,
    dispose() {
      envTexture.dispose();
      backgroundTexture.dispose();
    },
  };
}
