import type { CraterCircuit } from './circuit';

export type GroundSurfaceKind = 'road' | 'sand' | 'rock' | 'water';

export interface GroundHitOut {
  hit: boolean;
  y: number;
  nx: number;
  ny: number;
  nz: number;
  looseSand: boolean;
  surface: GroundSurfaceKind;
  sampleIndex: number;
}

export interface TriangleHitOut {
  hit: boolean;
  y: number;
  nx: number;
  ny: number;
  nz: number;
}

export type GroundSamplerFn = (
  x: number,
  y: number,
  z: number,
  out: GroundHitOut,
  sampleHint?: number
) => boolean;

/**
 * Exact vertical downward ray-triangle intersection (ray origin [px, +inf, pz], dir [0, -1, 0]).
 * Mathematically identical to THREE.Raycaster hitting the same triangle while running in O(1)
 * with zero allocations and guaranteed upward unit face normal.
 */
export function raycastTriangleDown(
  px: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  out: TriangleHitOut
): boolean {
  const v0x = cx - ax;
  const v0z = cz - az;
  const v1x = bx - ax;
  const v1z = bz - az;
  const v2x = px - ax;
  const v2z = pz - az;

  const det = v1x * v0z - v0x * v1z;
  if (det > -1e-9 && det < 1e-9) {
    out.hit = false;
    return false;
  }

  const invDet = 1 / det;
  const u = (v2x * v0z - v0x * v2z) * invDet;
  const v = (v1x * v2z - v2x * v1z) * invDet;
  const eps = -1e-5;
  if (u < eps || v < eps || u + v > 1 - eps) {
    out.hit = false;
    return false;
  }

  const w = 1 - u - v;
  const y = w * ay + u * by + v * cy;

  const e1x = bx - ax;
  const e1y = by - ay;
  const e1z = bz - az;
  const e2x = cx - ax;
  const e2y = cy - ay;
  const e2z = cz - az;

  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz);
  if (len > 1e-8) {
    const sign = ny < 0 ? -1 : 1;
    const invLen = sign / len;
    nx *= invLen;
    ny *= invLen;
    nz *= invLen;
  } else {
    nx = 0;
    ny = 1;
    nz = 0;
  }

  out.hit = true;
  out.y = y;
  out.nx = nx;
  out.ny = ny;
  out.nz = nz;
  return true;
}

export interface HeightGridSamplerParams {
  minX: number;
  minZ: number;
  span: number;
  segs: number;
  heights: Float32Array;
  steepRockNy?: number; // normals below this verticality classify as rock rather than loose sand
}

/**
 * Exact O(1) vertical raycast against a Three.js PlaneGeometry terrain mesh (rotated -PI/2 around X).
 * Matches PlaneGeometry's exact diagonal split: (a, b, d) and (b, c, d).
 */
export function createHeightGridGroundQuery(params: HeightGridSamplerParams): GroundSamplerFn {
  const { minX, minZ, span, segs, heights, steepRockNy = 0.72 } = params;
  const invCell = segs / span;
  const cellSize = span / segs;
  const rowLen = segs + 1;
  const triOut: TriangleHitOut = { hit: false, y: 0, nx: 0, ny: 1, nz: 0 };

  return (x: number, _y: number, z: number, out: GroundHitOut): boolean => {
    const gx = (x - minX) * invCell;
    const gz = (z - minZ) * invCell;
    if (gx < 0 || gz < 0 || gx >= segs || gz >= segs) {
      out.hit = false;
      return false;
    }

    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;

    const x0 = minX + ix * cellSize;
    const x1 = x0 + cellSize;
    const z0 = minZ + iz * cellSize;
    const z1 = z0 + cellSize;

    const i00 = iz * rowLen + ix;
    const h00 = heights[i00];
    const h10 = heights[i00 + 1];
    const h01 = heights[i00 + rowLen];
    const h11 = heights[i00 + rowLen + 1];

    // Three.js PlaneGeometry split: (a=00, b=01, d=10) when fx + fz <= 1, else (b=01, c=11, d=10)
    const ok =
      fx + fz <= 1.0 + 1e-5
        ? raycastTriangleDown(x, z, x0, h00, z0, x0, h01, z1, x1, h10, z0, triOut)
        : raycastTriangleDown(x, z, x0, h01, z1, x1, h11, z1, x1, h10, z0, triOut);

    if (!ok) {
      // Edge fallback bilinear height so boundary rays never miss
      const h = (h00 + (h10 - h00) * fx) * (1 - fz) + (h01 + (h11 - h01) * fx) * fz;
      out.hit = true;
      out.y = h;
      out.nx = 0;
      out.ny = 1;
      out.nz = 0;
      out.surface = 'sand';
      out.looseSand = true;
      return true;
    }

    const isRock = triOut.ny < steepRockNy;
    out.hit = true;
    out.y = triOut.y;
    out.nx = triOut.nx;
    out.ny = triOut.ny;
    out.nz = triOut.nz;
    out.surface = isRock ? 'rock' : 'sand';
    out.looseSand = !isRock;
    return true;
  };
}

export interface RoadRibbonSamplerParams {
  circuit: CraterCircuit;
  positions: ArrayLike<number>;
  ringCount: number; // number of road segments (circuit.samples.length)
  cols: number;
  closedSeamRepeated: boolean; // true if positions has (ringCount + 1) rings, false if wrapping modulo ringCount
  drivableColStart: number; // inclusive quad column index considered packed track surface
  drivableColEnd: number; // exclusive quad column index considered packed track surface
  skipGapRings?: boolean; // true when roadMesh omits triangles where s0.isGap && s1.isGap
  ringSearchRadius?: number;
  maxLateralCheck?: number; // fast reject when outside road+berm width
}

/**
 * Exact vertical raycast against the rendered closed-loop road ribbon mesh vertices.
 * Inspects rings outward from circuit.querySurface().sampleIndex and exits early on hit.
 */
export function createRoadRibbonGroundQuery(params: RoadRibbonSamplerParams): GroundSamplerFn & {
  queryWithKnownSurface?: (
    x: number,
    maxY: number,
    z: number,
    out: GroundHitOut,
    sampleIndex: number,
    lateralOffset: number,
    halfWidth: number
  ) => boolean;
} {
  const {
    circuit,
    positions,
    ringCount,
    cols,
    closedSeamRepeated,
    drivableColStart,
    drivableColEnd,
    skipGapRings = false,
    ringSearchRadius = 2,
    maxLateralCheck = 28,
  } = params;
  const samples = circuit.samples;
  const triOut: TriangleHitOut = { hit: false, y: 0, nx: 0, ny: 1, nz: 0 };

  const queryInternal = (
    x: number,
    maxY: number,
    z: number,
    out: GroundHitOut,
    sampleIndex: number,
    lateralOffset: number,
    halfWidth: number
  ): boolean => {
    out.sampleIndex = sampleIndex;

    // Fast reject when outside road/berm/apron width
    if (Math.abs(lateralOffset) > halfWidth + maxLateralCheck) {
      out.hit = false;
      return false;
    }

    let bestHit = false;
    let bestY = -Infinity;
    let bestNx = 0;
    let bestNy = 1;
    let bestNz = 0;
    let bestIsRoad = false;

    // Search outward [0, -1, +1, -2, +2, ...] and stop as soon as we hit the active ring
    for (let ringStep = 0; ringStep <= ringSearchRadius; ringStep++) {
      const sideStart = ringStep === 0 ? 0 : -1;
      const sideEnd = ringStep === 0 ? 0 : 1;
      let hitThisStep = false;
      for (let side = sideStart; side <= sideEnd; side += 2) {
        const off = ringStep * side;
        const i = ((sampleIndex + off) % ringCount + ringCount) % ringCount;
        const iNext = (i + 1) % ringCount;
        if (skipGapRings && samples[i].isGap && samples[iNext].isGap) continue;

        const r0 = i * cols;
        const r1 = (closedSeamRepeated ? i + 1 : iNext) * cols;

        for (let c = 0; c < cols - 1; c++) {
          const a3 = (r0 + c) * 3;
          const b3 = (r0 + c + 1) * 3;
          const d3 = (r1 + c) * 3;
          const e3 = (r1 + c + 1) * 3;

          const ax = positions[a3];
          const ay = positions[a3 + 1];
          const az = positions[a3 + 2];
          const bx = positions[b3];
          const by = positions[b3 + 1];
          const bz = positions[b3 + 2];
          const dx = positions[d3];
          const dy = positions[d3 + 1];
          const dz = positions[d3 + 2];

          const hit1 = raycastTriangleDown(x, z, ax, ay, az, bx, by, bz, dx, dy, dz, triOut);
          if (hit1 && triOut.y <= maxY && triOut.y > bestY) {
            bestHit = true;
            hitThisStep = true;
            bestY = triOut.y;
            bestNx = triOut.nx;
            bestNy = triOut.ny;
            bestNz = triOut.nz;
            bestIsRoad = c >= drivableColStart && c < drivableColEnd;
            break;
          }
          const ex = positions[e3];
          const ey = positions[e3 + 1];
          const ez = positions[e3 + 2];
          const hit2 = raycastTriangleDown(x, z, bx, by, bz, ex, ey, ez, dx, dy, dz, triOut);
          if (hit2 && triOut.y <= maxY && triOut.y > bestY) {
            bestHit = true;
            hitThisStep = true;
            bestY = triOut.y;
            bestNx = triOut.nx;
            bestNy = triOut.ny;
            bestNz = triOut.nz;
            bestIsRoad = c >= drivableColStart && c < drivableColEnd;
            break;
          }
        }
        if (hitThisStep) break;
      }
      if (hitThisStep) break;
    }

    if (!bestHit) {
      out.hit = false;
      return false;
    }

    out.hit = true;
    out.y = bestY;
    out.nx = bestNx;
    out.ny = bestNy;
    out.nz = bestNz;
    out.surface = bestIsRoad ? 'road' : 'sand';
    out.looseSand = !bestIsRoad;
    return true;
  };

  const fn: GroundSamplerFn & {
    queryWithKnownSurface?: typeof queryInternal;
  } = (x: number, maxY: number, z: number, out: GroundHitOut, sampleHint?: number): boolean => {
    const q = circuit.querySurface(x, z, sampleHint);
    return queryInternal(x, maxY, z, out, q.sampleIndex, q.lateralOffset, q.halfWidth);
  };
  fn.queryWithKnownSurface = queryInternal;
  return fn;
}

export interface StreamCrossingBounds {
  x: number;
  z: number;
  halfWidth: number;
  halfLength: number;
  waterY: number;
}

/**
 * Combines rendered road-ribbon and terrain-mesh raycasters, always returning whichever
 * surface triangle is physically on top beneath the wheel or chassis ray origin.
 */
export function createWorldGroundSampler(opts: {
  circuit: CraterCircuit;
  roadSampler: GroundSamplerFn;
  terrainSampler?: GroundSamplerFn | null;
  streamCrossing?: StreamCrossingBounds;
  maxRayCeiling?: number;
}): GroundSamplerFn {
  const { circuit, roadSampler, terrainSampler = null, streamCrossing, maxRayCeiling = 16 } = opts;
  const roadHit: GroundHitOut = {
    hit: false,
    y: -Infinity,
    nx: 0,
    ny: 1,
    nz: 0,
    looseSand: false,
    surface: 'road',
    sampleIndex: 0,
  };
  const terrHit: GroundHitOut = {
    hit: false,
    y: -Infinity,
    nx: 0,
    ny: 1,
    nz: 0,
    looseSand: true,
    surface: 'sand',
    sampleIndex: 0,
  };

  const roadWithKnown = roadSampler as GroundSamplerFn & {
    queryWithKnownSurface?: (
      x: number,
      maxY: number,
      z: number,
      out: GroundHitOut,
      sampleIndex: number,
      lateralOffset: number,
      halfWidth: number
    ) => boolean;
  };

  return (x: number, y: number, z: number, out: GroundHitOut, sampleHint?: number): boolean => {
    const q = circuit.querySurface(x, z, sampleHint);
    const maxY = Math.max(y, q.groundY) + maxRayCeiling;

    // Single querySurface pass shared with roadSampler (halves track lookup cost per wheel!)
    const gotRoad = roadWithKnown.queryWithKnownSurface
      ? roadWithKnown.queryWithKnownSurface(x, maxY, z, roadHit, q.sampleIndex, q.lateralOffset, q.halfWidth)
      : roadSampler(x, maxY, z, roadHit, q.sampleIndex);
    const gotTerr = terrainSampler ? terrainSampler(x, maxY, z, terrHit, q.sampleIndex) : false;

    if (!gotRoad && !gotTerr) {
      out.hit = true;
      out.y = q.groundY;
      out.nx = q.surfaceNormal.x;
      out.ny = q.surfaceNormal.y;
      out.nz = q.surfaceNormal.z;
      out.looseSand = q.offTrack;
      out.surface = q.offTrack ? 'sand' : 'road';
      out.sampleIndex = q.sampleIndex;
      return true;
    }

    const useRoad = gotRoad && (!gotTerr || roadHit.y >= terrHit.y - 0.005);
    const winner = useRoad ? roadHit : terrHit;
    out.hit = true;
    out.y = winner.y;
    out.nx = winner.nx;
    out.ny = winner.ny;
    out.nz = winner.nz;
    out.looseSand = winner.looseSand;
    out.surface = winner.surface;
    out.sampleIndex = q.sampleIndex;

    if (
      streamCrossing &&
      Math.abs(x - streamCrossing.x) <= streamCrossing.halfWidth &&
      Math.abs(z - streamCrossing.z) <= streamCrossing.halfLength &&
      out.y <= streamCrossing.waterY + 0.04
    ) {
      out.surface = 'water';
      out.looseSand = true;
    }

    return true;
  };
}
