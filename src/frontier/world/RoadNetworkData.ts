/**
 * Shared pure-TS road network spline layout and O(1) spatial hash grid.
 * Imported by TerrainSampler (Web Worker + main thread), RoadSystem,
 * LandmarkSystem, and EnvironmentSpawner so terrain carving, asphalt geometry,
 * roadside props, and physics all match millimeter-for-millimeter.
 */

import { clamp, lerp, smoothstep } from './TerrainNoise';

export type RoadType =
  | 'main_highway'
  | 'secondary_asphalt'
  | 'canyon_road'
  | 'mountain_switchback'
  | 'offroad_track'
  | 'industrial_service'
  | 'urban_road'
  | 'sand_covered';

export interface RoadDef {
  readonly id: string;
  readonly name: string;
  readonly type: RoadType;
  readonly halfWidth: number;
  readonly shoulderWidth: number;
  readonly blendWidth: number;
  readonly sampleCount: number;
  readonly controlPoints: readonly [number, number][];
  readonly elevationBias?: number;
  readonly closed?: boolean;
  /** Optional explicit banking factor in radians * curvature. */
  readonly bankScale?: number;
}

export interface RoadPoint {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  bank: number;
  t: number;
  s: number;
}

export interface BakedRoad {
  readonly def: RoadDef;
  readonly points: RoadPoint[];
  readonly totalLength: number;
}

export interface RoadSampleHit {
  dist: number;
  signedDist: number;
  targetY: number;
  halfWidth: number;
  shoulderWidth: number;
  blendWidth: number;
  type: RoadType;
  roadId: string;
  bank: number;
  t: number;
}

/**
 * 9 interconnected roads spanning all 4 regions + Alkali Crossroads:
 *  - 1 continuous main desert highway
 *  - 2 secondary asphalt roads (canyon route + graveyard access)
 *  - 1 abandoned urban road spur
 *  - 1 industrial service loop inside Burning Refinery
 *  - 1 mountain switchback climbing the Black Canyon rim
 *  - 2 off-road desert shortcuts (south dune-to-graveyard & north canyon-to-refinery)
 *  - 1 sand-covered coastal/dune perimeter track
 */
export const ROAD_DEFS: readonly RoadDef[] = [
  {
    id: 'main_highway',
    name: 'Route 09 — Great Desert Highway',
    type: 'main_highway',
    halfWidth: 6.4,
    shoulderWidth: 2.8,
    blendWidth: 18.0,
    sampleCount: 280,
    bankScale: 0.22,
    controlPoints: [
      [-920, 940],
      [-740, 800],
      [-560, 680],
      [-370, 515],
      [-235, 360],
      [-120, 195],
      [-18, 42],
      [78, -58],
      [210, -145],
      [355, -215],
      [515, -245],
      [690, -340],
      [810, -540],
      [910, -860],
    ],
  },
  {
    id: 'canyon_route',
    name: 'Black Canyon Gorge Road',
    type: 'canyon_road',
    halfWidth: 5.1,
    shoulderWidth: 2.2,
    blendWidth: 14.0,
    sampleCount: 240,
    bankScale: 0.18,
    controlPoints: [
      [-18, 42],
      [-115, -45],
      [-210, -135],
      [-305, -230],
      [-365, -355],
      [-430, -455],
      [-500, -545],
      [-605, -620],
      [-715, -720],
      [-860, -870],
    ],
  },
  {
    id: 'graveyard_access',
    name: 'Iron Graveyard Haul Road',
    type: 'secondary_asphalt',
    halfWidth: 5.2,
    shoulderWidth: 2.3,
    blendWidth: 15.0,
    sampleCount: 200,
    bankScale: 0.16,
    controlPoints: [
      [-18, 42],
      [95, 118],
      [215, 220],
      [330, 315],
      [425, 360],
      [545, 395],
      [675, 495],
      [795, 650],
      [900, 845],
    ],
  },
  {
    id: 'refinery_service',
    name: 'Refinery Core Service Loop',
    type: 'industrial_service',
    halfWidth: 4.4,
    shoulderWidth: 2.0,
    blendWidth: 12.0,
    sampleCount: 160,
    closed: true,
    controlPoints: [
      [340, -210],
      [310, -355],
      [345, -515],
      [465, -595],
      [605, -555],
      [645, -405],
      [590, -265],
      [455, -225],
    ],
  },
  {
    id: 'mountain_switchback',
    name: 'North Mesa Switchback',
    type: 'mountain_switchback',
    halfWidth: 3.9,
    shoulderWidth: 1.7,
    blendWidth: 12.0,
    sampleCount: 170,
    elevationBias: 4.0,
    controlPoints: [
      [-210, -135],
      [-265, -285],
      [-190, -405],
      [-310, -520],
      [-210, -640],
      [-365, -725],
      [-515, -670],
      [-605, -620],
    ],
  },
  {
    id: 'urban_spur',
    name: 'Old Foundry Urban Spur',
    type: 'urban_road',
    halfWidth: 4.6,
    shoulderWidth: 1.9,
    blendWidth: 12.0,
    sampleCount: 130,
    controlPoints: [
      [215, 220],
      [205, 85],
      [230, -35],
      [210, -145],
    ],
  },
  {
    id: 'shortcut_south',
    name: 'Southern Dune Shortcut',
    type: 'offroad_track',
    halfWidth: 3.3,
    shoulderWidth: 1.6,
    blendWidth: 11.0,
    sampleCount: 140,
    controlPoints: [
      [-370, 515],
      [-210, 565],
      [-40, 580],
      [140, 540],
      [290, 475],
      [425, 360],
    ],
  },
  {
    id: 'shortcut_north',
    name: 'Dry Wash North Shortcut',
    type: 'offroad_track',
    halfWidth: 3.3,
    shoulderWidth: 1.6,
    blendWidth: 11.0,
    sampleCount: 130,
    controlPoints: [
      [-210, -640],
      [-40, -670],
      [140, -650],
      [345, -515],
    ],
  },
  {
    id: 'sand_drift_road',
    name: 'Buried Dune Bypass',
    type: 'sand_covered',
    halfWidth: 4.1,
    shoulderWidth: 2.4,
    blendWidth: 14.0,
    sampleCount: 140,
    controlPoints: [
      [-740, 800],
      [-785, 560],
      [-720, 310],
      [-590, 120],
      [-395, 25],
      [-210, -135],
    ],
  },
];

/** Catmull-Rom interpolation in 2D (pure math, zero Three.js dependency). */
function catmullRom2(
  p0: readonly [number, number],
  p1: readonly [number, number],
  p2: readonly [number, number],
  p3: readonly [number, number],
  t: number
): [number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  const x =
    0.5 *
    (2 * p1[0] +
      (-p0[0] + p2[0]) * t +
      (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
      (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
  const z =
    0.5 *
    (2 * p1[1] +
      (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
  return [x, z];
}

export function sampleSplineXZ(def: RoadDef, u: number): [number, number] {
  const pts = def.controlPoints;
  const n = pts.length;
  if (def.closed) {
    const f = ((u % 1) + 1) % 1 * n;
    const i = Math.floor(f);
    const localT = f - i;
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i % n];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    return catmullRom2(p0, p1, p2, p3, localT);
  }
  const segs = n - 1;
  const f = clamp(u, 0, 1) * segs;
  const i = Math.min(segs - 1, Math.floor(f));
  const localT = f - i;
  const p0 = pts[Math.max(0, i - 1)];
  const p1 = pts[i];
  const p2 = pts[Math.min(n - 1, i + 1)];
  const p3 = pts[Math.min(n - 1, i + 2)];
  return catmullRom2(p0, p1, p2, p3, localT);
}

interface SegRef {
  roadIdx: number;
  segIdx: number;
}

const CELL_SIZE = 48;
const GRID_MIN = -1152;
const GRID_CELLS = 48; // 48 * 48 = 2304m covering [-1152, +1152]

export class RoadNetworkIndex {
  public readonly roads: BakedRoad[] = [];
  private readonly grid: SegRef[][];

  constructor(baseHeightFn: (x: number, z: number) => number) {
    this.grid = new Array(GRID_CELLS * GRID_CELLS);
    for (let i = 0; i < this.grid.length; i++) this.grid[i] = [];

    // First pass: sample XZ, tangents, normals, arc length, raw Y
    for (let r = 0; r < ROAD_DEFS.length; r++) {
      const def = ROAD_DEFS[r];
      const count = def.sampleCount;
      const pts: RoadPoint[] = [];
      let accumS = 0;

      for (let i = 0; i <= count; i++) {
        const t = i / count;
        const [x, z] = sampleSplineXZ(def, t);
        const y = baseHeightFn(x, z) + (def.elevationBias ?? 0);
        if (i > 0) {
          accumS += Math.hypot(x - pts[i - 1].x, z - pts[i - 1].z);
        }
        pts.push({ x, y, z, tx: 0, tz: 1, nx: 1, nz: 0, bank: 0, t, s: accumS });
      }

      // Multi-pass Gaussian-like elevation smoothing so roads drive smoothly without roller-coaster bumps
      const ys = pts.map((p) => p.y);
      const passes = def.type === 'main_highway' ? 14 : def.type === 'canyon_road' ? 10 : 8;
      for (let pass = 0; pass < passes; pass++) {
        const next = ys.slice();
        for (let i = 0; i < ys.length; i++) {
          if (!def.closed && (i === 0 || i === ys.length - 1)) continue;
          const prev = ys[(i - 1 + ys.length) % ys.length];
          const curr = ys[i];
          const fwd = ys[(i + 1) % ys.length];
          next[i] = prev * 0.25 + curr * 0.5 + fwd * 0.25;
        }
        for (let i = 0; i < ys.length; i++) ys[i] = next[i];
      }
      for (let i = 0; i < pts.length; i++) pts[i].y = ys[i];

      // Compute tangents, horizontal normals, and curvature-based banking
      for (let i = 0; i < pts.length; i++) {
        const a = pts[def.closed ? (i - 1 + pts.length) % pts.length : Math.max(0, i - 1)];
        const b = pts[def.closed ? (i + 1) % pts.length : Math.min(pts.length - 1, i + 1)];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        pts[i].tx = dx / len;
        pts[i].tz = dz / len;
        pts[i].nx = -pts[i].tz;
        pts[i].nz = pts[i].tx;
      }

      const bankScale = def.bankScale ?? 0.08;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[def.closed ? (i - 2 + pts.length) % pts.length : Math.max(0, i - 2)];
        const b = pts[def.closed ? (i + 2) % pts.length : Math.min(pts.length - 1, i + 2)];
        const cross = a.tx * b.tz - a.tz * b.tx;
        // Clamp banking softly for realistic highways
        pts[i].bank = clamp(cross * bankScale, -0.075, 0.075);
      }

      this.roads.push({ def, points: pts, totalLength: accumS });
    }

    // Second pass: stitch junction endpoints so secondary roads meet main roads flush (zero lip or step!)
    this.stitchJunctions(baseHeightFn);

    // Populate spatial hash grid for O(1) vertex grading queries
    for (let r = 0; r < this.roads.length; r++) {
      const road = this.roads[r];
      const pad = road.def.halfWidth + road.def.shoulderWidth + road.def.blendWidth + 6;
      for (let i = 0; i < road.points.length - 1; i++) {
        const a = road.points[i];
        const b = road.points[i + 1];
        const minX = Math.min(a.x, b.x) - pad;
        const maxX = Math.max(a.x, b.x) + pad;
        const minZ = Math.min(a.z, b.z) - pad;
        const maxZ = Math.max(a.z, b.z) + pad;
        const cx0 = clamp(Math.floor((minX - GRID_MIN) / CELL_SIZE), 0, GRID_CELLS - 1);
        const cx1 = clamp(Math.floor((maxX - GRID_MIN) / CELL_SIZE), 0, GRID_CELLS - 1);
        const cz0 = clamp(Math.floor((minZ - GRID_MIN) / CELL_SIZE), 0, GRID_CELLS - 1);
        const cz1 = clamp(Math.floor((maxZ - GRID_MIN) / CELL_SIZE), 0, GRID_CELLS - 1);
        for (let cz = cz0; cz <= cz1; cz++) {
          for (let cx = cx0; cx <= cx1; cx++) {
            this.grid[cz * GRID_CELLS + cx].push({ roadIdx: r, segIdx: i });
          }
        }
      }
    }
  }

  private findClosestHeightOnPriorityRoad(x: number, z: number, excludeId: string): number | null {
    let bestD2 = 16 * 16;
    let bestY: number | null = null;
    for (const road of this.roads) {
      if (road.def.id === excludeId) continue;
      // Prefer main highway, then secondary roads
      for (let i = 0; i < road.points.length; i++) {
        const p = road.points[i];
        const d2 = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestY = p.y;
        }
      }
    }
    return bestY;
  }

  private stitchJunctions(_baseHeightFn: (x: number, z: number) => number): void {
    // Run in priority order (index 0 = main_highway stays anchored)
    for (let r = 1; r < this.roads.length; r++) {
      const road = this.roads[r];
      if (road.def.closed) continue;
      const pts = road.points;
      const startSnap = this.findClosestHeightOnPriorityRoad(pts[0].x, pts[0].z, road.def.id);
      const endSnap = this.findClosestHeightOnPriorityRoad(
        pts[pts.length - 1].x,
        pts[pts.length - 1].z,
        road.def.id
      );

      const blendCount = 16;
      if (startSnap !== null) {
        const diff = startSnap - pts[0].y;
        for (let i = 0; i < Math.min(blendCount, pts.length); i++) {
          const w = 1 - smoothstep(0, blendCount, i);
          pts[i].y += diff * w;
        }
      }
      if (endSnap !== null) {
        const diff = endSnap - pts[pts.length - 1].y;
        for (let i = 0; i < Math.min(blendCount, pts.length); i++) {
          const idx = pts.length - 1 - i;
          const w = 1 - smoothstep(0, blendCount, i);
          pts[idx].y += diff * w;
        }
      }
    }
  }

  /** Fast O(1) distance query returning nearest road for terrain grading & placement filtering. */
  public queryNearest(x: number, z: number): RoadSampleHit | null {
    const cx = Math.floor((x - GRID_MIN) / CELL_SIZE);
    const cz = Math.floor((z - GRID_MIN) / CELL_SIZE);
    if (cx < 0 || cx >= GRID_CELLS || cz < 0 || cz >= GRID_CELLS) return null;

    const bucket = this.grid[cz * GRID_CELLS + cx];
    if (bucket.length === 0) return null;

    let bestDistSq = Infinity;
    let bestHit: RoadSampleHit | null = null;

    for (let k = 0; k < bucket.length; k++) {
      const ref = bucket[k];
      const road = this.roads[ref.roadIdx];
      const a = road.points[ref.segIdx];
      const b = road.points[ref.segIdx + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      const u = lenSq > 1e-6 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / lenSq, 0, 1) : 0;
      const px = a.x + abx * u;
      const pz = a.z + abz * u;
      const dx = x - px;
      const dz = z - pz;
      const d2 = dx * dx + dz * dz;
      const maxInfluence = road.def.halfWidth + road.def.shoulderWidth + road.def.blendWidth;
      if (d2 > maxInfluence * maxInfluence) continue;

      // Prefer primary roads slightly when overlapping inside junctions so widths stay smooth
      const effectiveD2 = road.def.id === 'main_highway' ? d2 * 0.92 : d2;
      if (effectiveD2 < bestDistSq) {
        bestDistSq = effectiveD2;
        const dist = Math.sqrt(d2);
        const nx = lerp(a.nx, b.nx, u);
        const nz = lerp(a.nz, b.nz, u);
        const signedDist = dx * nx + dz * nz;
        const bank = lerp(a.bank, b.bank, u);
        const y = lerp(a.y, b.y, u) + clamp(signedDist, -road.def.halfWidth, road.def.halfWidth) * Math.sin(bank);
        bestHit = {
          dist,
          signedDist,
          targetY: y,
          halfWidth: road.def.halfWidth,
          shoulderWidth: road.def.shoulderWidth,
          blendWidth: road.def.blendWidth,
          type: road.def.type,
          roadId: road.def.id,
          bank,
          t: lerp(a.t, b.t, u),
        };
      }
    }

    return bestHit;
  }

  /** Computes graded terrain height blending seamlessly into every road bed. */
  public applyRoadGrading(x: number, z: number, rawY: number): { y: number; roadMask: number; shoulderMask: number; roadType: RoadType | null } {
    const cx = Math.floor((x - GRID_MIN) / CELL_SIZE);
    const cz = Math.floor((z - GRID_MIN) / CELL_SIZE);
    if (cx < 0 || cx >= GRID_CELLS || cz < 0 || cz >= GRID_CELLS) {
      return { y: rawY, roadMask: 0, shoulderMask: 0, roadType: null };
    }
    const bucket = this.grid[cz * GRID_CELLS + cx];
    if (bucket.length === 0) return { y: rawY, roadMask: 0, shoulderMask: 0, roadType: null };

    // Gather best match (priority-aware so main highway controls junctions cleanly)
    const hit = this.queryNearest(x, z);
    if (!hit) return { y: rawY, roadMask: 0, shoulderMask: 0, roadType: null };

    const flatHalf = hit.halfWidth + hit.shoulderWidth;
    const outerRadius = flatHalf + hit.blendWidth;
    if (hit.dist >= outerRadius) {
      return { y: rawY, roadMask: 0, shoulderMask: 0, roadType: null };
    }

    const gradeWeight = 1 - smoothstep(flatHalf, outerRadius, hit.dist);
    // Keep terrain slightly tucked beneath asphalt deck (0.28m) to eliminate z-fighting forever!
    const roadSubOffset = hit.type === 'offroad_track' || hit.type === 'sand_covered' ? 0.04 : 0.30;
    const flatWeight = 1 - smoothstep(hit.halfWidth, flatHalf, hit.dist);
    const targetBed = hit.targetY - roadSubOffset * (0.4 + 0.6 * flatWeight);
    const y = lerp(rawY, targetBed, gradeWeight);

    const roadMask = 1 - smoothstep(hit.halfWidth - 0.6, hit.halfWidth + 0.5, hit.dist);
    const shoulderMask = 1 - smoothstep(hit.halfWidth, flatHalf + 2.8, hit.dist);
    return { y, roadMask, shoulderMask, roadType: hit.type };
  }
}

/**
 * Pure distance from a point to the Black Canyon gorge spine (used for carving the deep dramatic ravine).
 */
export function distanceToCanyonGorge(x: number, z: number): { dist: number; t: number } {
  const spine: readonly [number, number][] = [
    [-195, -125],
    [-295, -230],
    [-375, -355],
    [-440, -455],
    [-510, -545],
    [-615, -625],
    [-730, -735],
    [-870, -880],
  ];
  let best = Infinity;
  let bestT = 0;
  for (let i = 0; i < spine.length - 1; i++) {
    const a = spine[i];
    const b = spine[i + 1];
    const abx = b[0] - a[0];
    const abz = b[1] - a[1];
    const u = clamp(((x - a[0]) * abx + (z - a[1]) * abz) / (abx * abx + abz * abz), 0, 1);
    const px = a[0] + abx * u;
    const pz = a[1] + abz * u;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) {
      best = d;
      bestT = (i + u) / (spine.length - 1);
    }
  }
  return { dist: best, t: bestT };
}

/**
 * Secondary dry riverbed running south-west from Black Canyon through Alkali outskirts toward Scarred Dunes.
 */
export function distanceToDryRiverbed(x: number, z: number): number {
  const spine: readonly [number, number][] = [
    [-340, -240],
    [-280, -80],
    [-245, 70],
    [-185, 195],
    [-95, 315],
    [15, 445],
    [115, 620],
  ];
  let best = Infinity;
  for (let i = 0; i < spine.length - 1; i++) {
    const a = spine[i];
    const b = spine[i + 1];
    const abx = b[0] - a[0];
    const abz = b[1] - a[1];
    const u = clamp(((x - a[0]) * abx + (z - a[1]) * abz) / (abx * abx + abz * abz), 0, 1);
    const d = Math.hypot(x - (a[0] + abx * u), z - (a[1] + abz * u));
    if (d < best) best = d;
  }
  return best;
}
