/**
 * Master deterministic terrain heightfield & surface attribute sampler.
 * Pure TypeScript (no Three.js/DOM) so Web Workers, physics heightfields,
 * road builders, landmarks, and instanced prop spawners stay 100% consistent.
 */

import { WORLD_CONFIG } from '../core/WorldConfig';
import { sampleBiomeWeights, type BiomeWeights } from './BiomeManager';
import {
  distanceToCanyonGorge,
  distanceToDryRiverbed,
  RoadNetworkIndex,
  type RoadType,
} from './RoadNetworkData';
import {
  clamp,
  duneWave,
  fbm2,
  lerp,
  ridged2,
  smoothstep,
  stratify,
  voronoiEdge2,
  warpedFbm2,
} from './TerrainNoise';

export interface TerrainSample {
  y: number;
  rawY: number;
  nx: number;
  ny: number;
  nz: number;
  slope: number; // 0 = flat, 1 = vertical
  biomes: BiomeWeights;
  roadMask: number;
  shoulderMask: number;
  roadType: RoadType | null;
  crackMask: number;
  riverMask: number;
}

const SEED = WORLD_CONFIG.SEED;

/** Raw un-graded geological elevation before road-bed smoothing. */
export function sampleRawElevation(x: number, z: number): number {
  const b = sampleBiomeWeights(x, z, SEED);

  // Low-frequency continental tilt so the entire 2x2 km basin reads naturally connected
  const macro = warpedFbm2(x * 0.00055, z * 0.00055, 0.55, 3, SEED + 7) * 14;
  const micro = fbm2(x * 0.032, z * 0.032, 3, 2.05, 0.45, SEED + 991) * 0.48;

  // --- A. SCARRED DUNES (SW): sweeping asymmetric sand dunes + sandy plains ---
  const duneLarge = duneWave(x * 1.0, z * 1.0, SEED + 11) * 26.0;
  const duneMed = duneWave(x * 2.15 + 140, z * 2.15 - 90, SEED + 37) * 5.2;
  const dunePlain = fbm2(x * 0.0028, z * 0.0028, 3, 2.0, 0.5, SEED + 17) * 8.0;
  const hDunes = 6.0 + macro * 0.55 + duneLarge + duneMed + dunePlain;

  // --- B. IRON GRAVEYARD (SE): compacted flat scrapyard basin ringed by slag hills ---
  const gyDist = Math.hypot(x - 480, z - 360);
  const gyFlatPad = 1 - smoothstep(130, 320, gyDist);
  const slagHills = ridged2(x * 0.0026 + 3.1, z * 0.0026 - 1.9, 4, 2.1, 0.52, SEED + 193) * 24.0;
  const gyRipple = fbm2(x * 0.008, z * 0.008, 4, 2.05, 0.48, SEED + 241) * 3.8;
  const hGraveyard = 4.5 + macro * 0.25 + lerp(slagHills + gyRipple, gyRipple * 0.16, gyFlatPad);

  // --- C. BLACK CANYON (NW): towering stratified sandstone plateau cut by deep winding gorge ---
  const gorge = distanceToCanyonGorge(x, z);
  const plateauNoise = warpedFbm2(x * 0.0018, z * 0.0018, 0.6, 4, SEED + 401);
  const ridgeBoost = ridged2(x * 0.0024, z * 0.0024, 4, 2.1, 0.52, SEED + 449) * 34.0;
  // Base high plateau (~58-105m) stratified into natural sandstone cliff benches
  const rawPlateau = 52.0 + plateauNoise * 22.0 + ridgeBoost;
  const terracedPlateau = stratify(rawPlateau, 9.5, 0.68);
  // Carve deep canyon gorge right through the spine (half-width ~30m floor, steep cliff rise to ~110m)
  const gorgeFloorW = 28 + Math.sin(gorge.t * 14.0) * 6;
  const gorgeRimW = 86 + Math.sin(gorge.t * 11.0 + 1.2) * 14;
  const gorgeWarp = fbm2(x * 0.012, z * 0.012, 3, 2.1, 0.5, SEED + 521) * 16;
  const canyonWallFactor = smoothstep(gorgeFloorW, gorgeRimW, gorge.dist + gorgeWarp);
  const canyonFloorY = 2.5 + gorge.t * 14.0 + fbm2(x * 0.014, z * 0.014, 3, 2.0, 0.5, SEED + 555) * 1.4;
  const hCanyon = lerp(canyonFloorY, terracedPlateau, Math.pow(canyonWallFactor, 0.72));

  // --- D. BURNING REFINERY (NE): flat engineered industrial terrace + rocky northern ridge ---
  const refDist = Math.hypot(x - 470, z - -420);
  const refPad = 1 - smoothstep(145, 290, refDist);
  const refBerms = ridged2(x * 0.0028 - 4.2, z * 0.0028 + 2.7, 4, 2.1, 0.5, SEED + 619) * 26.0;
  const refGround = fbm2(x * 0.009, z * 0.009, 3, 2.0, 0.45, SEED + 673) * 2.6;
  const hRefinery = 7.2 + macro * 0.2 + lerp(refBerms + refGround, refGround * 0.1, refPad);

  // --- E. ALKALI CROSSROADS (Center): crisp cracked dry salt lakebed ---
  const saltRipple = fbm2(x * 0.006, z * 0.006, 2, 2.0, 0.4, SEED + 733) * 0.65;
  const saltCracks = (1 - smoothstep(0.0, 0.07, voronoiEdge2(x * 0.18, z * 0.18, SEED + 757))) * -0.09;
  const hSalt = 2.2 + saltRipple + saltCracks;

  let h =
    hDunes * b.dunes +
    hGraveyard * b.graveyard +
    hCanyon * b.canyon +
    hRefinery * b.refinery +
    hSalt * b.salt;

  // Dry riverbed erosion channel winding from Black Canyon mouth toward the southern plains
  const riverDist = distanceToDryRiverbed(x, z);
  const riverWidth = 17 + fbm2(x * 0.007, z * 0.007, 2, 2.0, 0.5, SEED + 811) * 5;
  const riverCut = 1 - smoothstep(riverWidth * 0.35, riverWidth, riverDist);
  h -= riverCut * 3.8 * (1 - b.salt * 0.65);

  // Outer perimeter mountain ranges & horizon continuation (beyond 980m out to 8,000m!)
  const distBox = Math.max(Math.abs(x), Math.abs(z));
  const rimT = smoothstep(890, 1950, distBox);
  if (rimT > 0) {
    const mountainNoise =
      ridged2(x * 0.00072, z * 0.00072, 5, 2.12, 0.52, SEED + 1117) * 260 +
      warpedFbm2(x * 0.00045, z * 0.00045, 0.7, 4, SEED + 1231) * 95;
    const mesa = stratify(mountainNoise, 34, 0.45);
    const farFade = smoothstep(1600, 6800, distBox);
    h = lerp(h, 42 + mesa * (0.65 + 0.55 * farFade), rimT);
  }

  return clamp(h + micro * (1 - b.salt * 0.8), WORLD_CONFIG.MIN_ELEVATION, 380);
}

export class TerrainSampler {
  public readonly roadIndex: RoadNetworkIndex;

  constructor() {
    this.roadIndex = new RoadNetworkIndex(sampleRawElevation);
  }

  public sampleHeight(x: number, z: number): number {
    const rawY = sampleRawElevation(x, z);
    const graded = this.roadIndex.applyRoadGrading(x, z, rawY);
    return graded.y;
  }

  public sample(x: number, z: number): TerrainSample {
    const eps = 1.0;
    const rawY = sampleRawElevation(x, z);
    const graded = this.roadIndex.applyRoadGrading(x, z, rawY);
    const h = graded.y;

    // Central difference normal across graded surface (guarantees seamless chunk-border normals!)
    const hL = this.sampleHeight(x - eps, z);
    const hR = this.sampleHeight(x + eps, z);
    const hD = this.sampleHeight(x, z - eps);
    const hU = this.sampleHeight(x, z + eps);
    const dx = hL - hR;
    const dz = hD - hU;
    const dy = 2 * eps;
    const invLen = 1 / Math.hypot(dx, dy, dz);
    const nx = dx * invLen;
    const ny = dy * invLen;
    const nz = dz * invLen;
    const slope = clamp(1 - ny, 0, 1);

    const biomes = sampleBiomeWeights(x, z, SEED);
    const crackMask =
      (1 - smoothstep(0.0, 0.14, voronoiEdge2(x * 0.14, z * 0.14, SEED + 757))) *
      clamp(biomes.salt + biomes.graveyard * 0.5 + biomes.refinery * 0.35, 0, 1);
    const riverDist = distanceToDryRiverbed(x, z);
    const riverMask = 1 - smoothstep(6, 20, riverDist);

    return {
      y: h,
      rawY,
      nx,
      ny,
      nz,
      slope,
      biomes,
      roadMask: graded.roadMask,
      shoulderMask: graded.shoulderMask,
      roadType: graded.roadType,
      crackMask,
      riverMask,
    };
  }
}

let cachedSampler: TerrainSampler | null = null;
export function getSharedTerrainSampler(): TerrainSampler {
  if (!cachedSampler) cachedSampler = new TerrainSampler();
  return cachedSampler;
}
