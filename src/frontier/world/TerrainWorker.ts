/**
 * Dedicated Web Worker for off-main-thread procedural terrain chunk generation.
 * Produces seamless 256×256 m vertex grids with neighboring-edge continuity,
 * anti-seam downward skirts, exact central-difference normals, and biome weights.
 */

import { WORLD_CONFIG } from '../core/WorldConfig';
import { TerrainSampler } from './TerrainSampler';

export interface ChunkRequest {
  id: number;
  cx: number;
  cz: number;
  lod: number;
  segments: number;
}

export interface ChunkResult {
  id: number;
  cx: number;
  cz: number;
  lod: number;
  segments: number;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  biomeA: Float32Array;
  biomeB: Float32Array;
  indices: Uint32Array;
  minY: number;
  maxY: number;
  /** Simplified heightfield grid for Rapier physics (only generated for LOD0). */
  physicsHeights?: Float32Array;
  physicsSize?: number;
}

const sampler = new TerrainSampler();
const CHUNK_SIZE = WORLD_CONFIG.CHUNK_SIZE;
const HALF_WORLD = WORLD_CONFIG.HALF_PLAYABLE;
const SKIRT_DROP = 6.5;

function buildChunkData(req: ChunkRequest): ChunkResult {
  const { id, cx, cz, lod, segments } = req;
  const side = segments + 1;
  const mainVerts = side * side;
  // Add 4 skirts (one per edge) so LOD transitions never show a single hairline crack
  const skirtVerts = side * 4;
  const totalVerts = mainVerts + skirtVerts;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const biomeA = new Float32Array(totalVerts * 4);
  const biomeB = new Float32Array(totalVerts * 4);

  const originX = -HALF_WORLD + cx * CHUNK_SIZE;
  const originZ = -HALF_WORLD + cz * CHUNK_SIZE;
  const step = CHUNK_SIZE / segments;

  let minY = Infinity;
  let maxY = -Infinity;

  for (let iz = 0; iz < side; iz++) {
    const wz = originZ + iz * step;
    for (let ix = 0; ix < side; ix++) {
      const wx = originX + ix * step;
      const vi = iz * side + ix;
      const s = sampler.sample(wx, wz);
      if (s.y < minY) minY = s.y;
      if (s.y > maxY) maxY = s.y;

      positions[vi * 3] = wx - (originX + CHUNK_SIZE * 0.5);
      positions[vi * 3 + 1] = s.y;
      positions[vi * 3 + 2] = wz - (originZ + CHUNK_SIZE * 0.5);

      normals[vi * 3] = s.nx;
      normals[vi * 3 + 1] = s.ny;
      normals[vi * 3 + 2] = s.nz;

      uvs[vi * 2] = ix / segments;
      uvs[vi * 2 + 1] = iz / segments;

      biomeA[vi * 4] = s.biomes.dunes;
      biomeA[vi * 4 + 1] = s.biomes.graveyard;
      biomeA[vi * 4 + 2] = s.biomes.canyon;
      biomeA[vi * 4 + 3] = s.biomes.refinery;

      biomeB[vi * 4] = s.biomes.salt;
      biomeB[vi * 4 + 1] = s.roadMask;
      biomeB[vi * 4 + 2] = s.shoulderMask;
      biomeB[vi * 4 + 3] = s.riverMask;
    }
  }

  const mainTriCount = segments * segments * 2;
  const skirtTriCount = segments * 4 * 2;
  const indices = new Uint32Array((mainTriCount + skirtTriCount) * 3);
  let ptr = 0;

  // Main surface grid (CCW facing +Y)
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * side + ix;
      const b = a + 1;
      const c = a + side;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  // Copy helper for skirt vertices
  const writeSkirtVert = (dstIdx: number, srcIdx: number) => {
    positions[dstIdx * 3] = positions[srcIdx * 3];
    positions[dstIdx * 3 + 1] = positions[srcIdx * 3 + 1] - SKIRT_DROP;
    positions[dstIdx * 3 + 2] = positions[srcIdx * 3 + 2];
    normals[dstIdx * 3] = normals[srcIdx * 3];
    normals[dstIdx * 3 + 1] = normals[srcIdx * 3 + 1];
    normals[dstIdx * 3 + 2] = normals[srcIdx * 3 + 2];
    uvs[dstIdx * 2] = uvs[srcIdx * 2];
    uvs[dstIdx * 2 + 1] = uvs[srcIdx * 2 + 1];
    biomeA[dstIdx * 4] = biomeA[srcIdx * 4];
    biomeA[dstIdx * 4 + 1] = biomeA[srcIdx * 4 + 1];
    biomeA[dstIdx * 4 + 2] = biomeA[srcIdx * 4 + 2];
    biomeA[dstIdx * 4 + 3] = biomeA[srcIdx * 4 + 3];
    biomeB[dstIdx * 4] = biomeB[srcIdx * 4];
    biomeB[dstIdx * 4 + 1] = biomeB[srcIdx * 4 + 1];
    biomeB[dstIdx * 4 + 2] = biomeB[srcIdx * 4 + 2];
    biomeB[dstIdx * 4 + 3] = biomeB[srcIdx * 4 + 3];
  };

  let sBase = mainVerts;
  // North edge (iz = 0)
  for (let ix = 0; ix < side; ix++) writeSkirtVert(sBase + ix, ix);
  for (let ix = 0; ix < segments; ix++) {
    const t0 = ix;
    const t1 = ix + 1;
    const b0 = sBase + ix;
    const b1 = sBase + ix + 1;
    indices[ptr++] = t0;
    indices[ptr++] = t1;
    indices[ptr++] = b0;
    indices[ptr++] = t1;
    indices[ptr++] = b1;
    indices[ptr++] = b0;
  }
  sBase += side;

  // South edge (iz = segments)
  for (let ix = 0; ix < side; ix++) writeSkirtVert(sBase + ix, segments * side + ix);
  for (let ix = 0; ix < segments; ix++) {
    const t0 = segments * side + ix;
    const t1 = t0 + 1;
    const b0 = sBase + ix;
    const b1 = sBase + ix + 1;
    indices[ptr++] = t0;
    indices[ptr++] = b0;
    indices[ptr++] = t1;
    indices[ptr++] = t1;
    indices[ptr++] = b0;
    indices[ptr++] = b1;
  }
  sBase += side;

  // West edge (ix = 0)
  for (let iz = 0; iz < side; iz++) writeSkirtVert(sBase + iz, iz * side);
  for (let iz = 0; iz < segments; iz++) {
    const t0 = iz * side;
    const t1 = (iz + 1) * side;
    const b0 = sBase + iz;
    const b1 = sBase + iz + 1;
    indices[ptr++] = t0;
    indices[ptr++] = b0;
    indices[ptr++] = t1;
    indices[ptr++] = t1;
    indices[ptr++] = b0;
    indices[ptr++] = b1;
  }
  sBase += side;

  // East edge (ix = segments)
  for (let iz = 0; iz < side; iz++) writeSkirtVert(sBase + iz, iz * side + segments);
  for (let iz = 0; iz < segments; iz++) {
    const t0 = iz * side + segments;
    const t1 = (iz + 1) * side + segments;
    const b0 = sBase + iz;
    const b1 = sBase + iz + 1;
    indices[ptr++] = t0;
    indices[ptr++] = t1;
    indices[ptr++] = b0;
    indices[ptr++] = t1;
    indices[ptr++] = b1;
    indices[ptr++] = b0;
  }

  // Optional column-major 33x33 heightfield for fast Rapier collision (only on LOD 0)
  let physicsHeights: Float32Array | undefined;
  let physicsSize: number | undefined;
  if (lod === 0) {
    const pSeg = 32;
    physicsSize = pSeg;
    physicsHeights = new Float32Array((pSeg + 1) * (pSeg + 1));
    const pStep = CHUNK_SIZE / pSeg;
    for (let ix = 0; ix <= pSeg; ix++) {
      const wx = originX + ix * pStep;
      for (let iz = 0; iz <= pSeg; iz++) {
        const wz = originZ + iz * pStep;
        // Rapier heightfield expects column-major: h[col * nrows + row] where col=ix, row=iz
        physicsHeights[ix * (pSeg + 1) + iz] = sampler.sampleHeight(wx, wz);
      }
    }
  }

  return {
    id,
    cx,
    cz,
    lod,
    segments,
    positions,
    normals,
    uvs,
    biomeA,
    biomeB,
    indices,
    minY,
    maxY,
    physicsHeights,
    physicsSize,
  };
}

self.onmessage = (ev: MessageEvent<ChunkRequest>) => {
  const res = buildChunkData(ev.data);
  const transfers: Transferable[] = [
    res.positions.buffer,
    res.normals.buffer,
    res.uvs.buffer,
    res.biomeA.buffer,
    res.biomeB.buffer,
    res.indices.buffer,
  ];
  if (res.physicsHeights) transfers.push(res.physicsHeights.buffer);
  (self as unknown as Worker).postMessage(res, transfers);
};
