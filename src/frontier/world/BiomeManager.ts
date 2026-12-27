import { type RegionId } from '../core/WorldConfig';
import { clamp, fbm2, smoothstep } from './TerrainNoise';

export interface BiomeWeights {
  dunes: number;
  graveyard: number;
  canyon: number;
  refinery: number;
  salt: number;
  region: RegionId;
}

/**
 * Pure deterministic region blend evaluator (usable in both Web Workers and main thread).
 * Smoothly blends Scarred Dunes (SW), Iron Graveyard (SE), Black Canyon (NW),
 * Burning Refinery (NE), and the Alkali Crossroads salt basin in the center.
 */
export function sampleBiomeWeights(x: number, z: number, seed = 20771337): BiomeWeights {
  // Subtle organic warp so regional transitions are winding and natural, never geometric lines
  const warpX = fbm2(x * 0.0014, z * 0.0014, 3, 2.0, 0.5, seed + 503) * 180;
  const warpZ = fbm2(x * 0.0014 + 4.3, z * 0.0014 - 7.1, 3, 2.0, 0.5, seed + 911) * 180;
  const wx = x + warpX;
  const wz = z + warpZ;

  // Quadrant soft weights
  const west = 1 - smoothstep(-160, 180, wx);
  const east = smoothstep(-160, 180, wx);
  const north = 1 - smoothstep(-160, 180, wz);
  const south = smoothstep(-160, 180, wz);

  let dunes = west * south;
  let graveyard = east * south;
  let canyon = west * north;
  let refinery = east * north;

  // Central Alkali Crossroads salt flat basin
  const distCenter = Math.hypot((x - 10) * 1.05, (z - 20) * 0.92) + warpX * 0.25;
  const salt = 1 - smoothstep(130, 310, distCenter);

  // Dampen quadrants inside salt flat
  const outer = 1 - salt * 0.92;
  dunes *= outer;
  graveyard *= outer;
  canyon *= outer;
  refinery *= outer;

  // Secondary salt-pan pockets near north-east & south edges
  const total = dunes + graveyard + canyon + refinery + salt;
  const inv = total > 1e-6 ? 1 / total : 1;
  dunes *= inv;
  graveyard *= inv;
  canyon *= inv;
  refinery *= inv;
  const saltN = clamp(salt * inv, 0, 1);

  let region: RegionId = 'scarred_dunes';
  let best = dunes;
  if (graveyard > best) {
    best = graveyard;
    region = 'iron_graveyard';
  }
  if (canyon > best) {
    best = canyon;
    region = 'black_canyon';
  }
  if (refinery > best) {
    best = refinery;
    region = 'burning_refinery';
  }
  if (saltN > best * 1.08) {
    region = 'salt_crossroads';
  }

  return {
    dunes,
    graveyard,
    canyon,
    refinery,
    salt: saltN,
    region,
  };
}
