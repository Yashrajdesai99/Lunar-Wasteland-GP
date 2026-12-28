import { Color } from 'three';
import type { MapId } from '../game/types';
import { CraterCircuit, DEFAULT_TRACK_SAMPLES, TRACK_SCALE } from '../track/circuit';

export interface LunarTerrainBufferJob {
  kind: 'lunarTerrain';
  mapId: MapId;
  isSoftwareGl: boolean;
}

export interface LunarTerrainBuffers {
  terrainCx: number;
  terrainCz: number;
  terrainSize: number;
  terrainSegs: number;
  rowLen: number;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  rawHeights: Float32Array;
  colors: Float32Array;
  terrainData: Float32Array;
}

export interface MdxFloorBufferJob {
  kind: 'mdxFloor';
  mapId: MapId;
  isLight: boolean;
}

export interface MdxFloorBuffers {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sz;
}

function fbm2(x: number, z: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += (noise2(x * freq, z * freq) - 0.5) * 2 * amp;
    freq *= 2.04;
    amp *= 0.49;
  }
  return v;
}

function computeIndexedVertexNormals(
  positions: Float32Array,
  indices: Uint32Array,
  outNormals: Float32Array
): void {
  outNormals.fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const abx = positions[b] - ax, aby = positions[b + 1] - ay, abz = positions[b + 2] - az;
    const acx = positions[c] - ax, acy = positions[c + 1] - ay, acz = positions[c + 2] - az;
    // Matches Three.js BufferGeometry.computeVertexNormals: (c - b) x (a - b)
    const cbx = positions[c] - positions[b];
    const cby = positions[c + 1] - positions[b + 1];
    const cbz = positions[c + 2] - positions[b + 2];
    const nx = cby * (-abz) - cbz * (-aby);
    const ny = cbz * (-abx) - cbx * (-abz);
    const nz = cbx * (-aby) - cby * (-abx);
    void acx; void acy; void acz;
    outNormals[a] += nx; outNormals[a + 1] += ny; outNormals[a + 2] += nz;
    outNormals[b] += nx; outNormals[b + 1] += ny; outNormals[b + 2] += nz;
    outNormals[c] += nx; outNormals[c + 1] += ny; outNormals[c + 2] += nz;
  }
  for (let i = 0; i < outNormals.length; i += 3) {
    const x = outNormals[i], y = outNormals[i + 1], z = outNormals[i + 2];
    const len = Math.hypot(x, y, z) || 1;
    outNormals[i] = x / len;
    outNormals[i + 1] = y / len;
    outNormals[i + 2] = z / len;
  }
}

export function buildLunarTerrainBuffers(
  mapId: MapId,
  isSoftwareGl: boolean
): LunarTerrainBuffers {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES, mapId);
  const pal = circuit.config.palette;
  const sunOff = circuit.config.sunOffset;
  const sunLen = Math.hypot(sunOff.x, sunOff.y, sunOff.z) || 1;
  const sunDirX = sunOff.x / sunLen;
  const sunDirY = sunOff.y / sunLen;
  const sunDirZ = sunOff.z / sunLen;

  const mapSpan = Math.max(
    circuit.bounds.maxX - circuit.bounds.minX,
    circuit.bounds.maxZ - circuit.bounds.minZ
  );
  const terrainCx = circuit.terrainCenterX;
  const terrainCz = circuit.terrainCenterZ;
  const terrainSize = Math.max(3840 * TRACK_SCALE, Math.ceil((mapSpan + 18000) / 1000) * 1000);
  const terrainSegs = isSoftwareGl ? 96 : 168;
  const rowLen = terrainSegs + 1;
  const vertCount = rowLen * rowLen;
  const halfSize = terrainSize * 0.5;
  const segSize = terrainSize / terrainSegs;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array(terrainSegs * terrainSegs * 6);
  const rawHeights = new Float32Array(vertCount);
  const biomeBasalt = new Float32Array(vertCount);
  const biomeEjecta = new Float32Array(vertCount);
  const biomeRim = new Float32Array(vertCount);
  const biomeRoadDist = new Float32Array(vertCount);
  const biomeEdge = new Float32Array(vertCount);
  const terrainData = new Float32Array(vertCount * 4);

  // Exact match to PlaneGeometry(terrainSize, terrainSize, segs, segs).rotateX(-PI/2)
  let ptr = 0;
  for (let iy = 0; iy < rowLen; iy++) {
    const zLocal = iy * segSize - halfSize;
    const z = zLocal + terrainCz;
    const vUv = 1 - iy / terrainSegs;
    for (let ix = 0; ix < rowLen; ix++) {
      const xLocal = ix * segSize - halfSize;
      const x = xLocal + terrainCx;
      const b = circuit.sampleTerrainBiome(x, z);
      let h = b.height;
      if (b.roadDist <= b.trackEdge + segSize * 1.35) {
        const qSafe = circuit.querySurface(x, z);
        const roadY =
          circuit.samples[qSafe.sampleIndex].position.y +
          Math.sin(qSafe.bankAngle) * Math.max(-qSafe.halfWidth, Math.min(qSafe.halfWidth, qSafe.lateralOffset));
        const innerFlat = b.trackEdge + segSize * 0.72;
        const outerFade = Math.max(26, segSize * 0.63);
        const apronT = Math.max(0, Math.min(1, (b.roadDist - innerFlat) / outerFade));
        const smoothApron = apronT * apronT * (3 - 2 * apronT);
        const maxBedY = (roadY - 2.6) * (1 - smoothApron) + h * smoothApron;
        h = Math.min(h, maxBedY);
      }
      const over = Math.max(0, b.roadDist - (b.trackEdge + segSize * 0.72));
      const offMask = Math.min(1, over / Math.max(28, segSize * 0.5));
      const smoothOff = offMask * offMask * (3 - 2 * offMask);
      if (smoothOff > 0.001) {
        if (b.rimFactor > 0.08 && b.rimFactor < 0.85) {
          h += Math.sin(h * 0.65) * 0.72 * b.rimFactor * smoothOff;
        }
        const rilleWave = Math.sin(x * 0.0075 + Math.cos(z * 0.0055) * 2.1 + 0.8);
        const rilleDist = Math.abs(rilleWave);
        if (rilleDist < 0.085) {
          const rg = 1 - rilleDist / 0.085;
          h -= rg * rg * 4.2 * smoothOff;
        }
      }
      rawHeights[ptr] = h;
      positions[ptr * 3] = x;
      positions[ptr * 3 + 1] = h;
      positions[ptr * 3 + 2] = z;
      uvs[ptr * 2] = ix / terrainSegs;
      uvs[ptr * 2 + 1] = vUv;
      biomeBasalt[ptr] = b.basalt;
      biomeEjecta[ptr] = b.ejecta;
      biomeRim[ptr] = b.rimFactor;
      biomeRoadDist[ptr] = b.roadDist;
      biomeEdge[ptr] = b.trackEdge;
      ptr++;
    }
  }

  let idxPtr = 0;
  for (let iy = 0; iy < terrainSegs; iy++) {
    for (let ix = 0; ix < terrainSegs; ix++) {
      const a = ix + rowLen * iy;
      const b = ix + rowLen * (iy + 1);
      const c = ix + 1 + rowLen * (iy + 1);
      const d = ix + 1 + rowLen * iy;
      indices[idxPtr++] = a;
      indices[idxPtr++] = b;
      indices[idxPtr++] = d;
      indices[idxPtr++] = b;
      indices[idxPtr++] = c;
      indices[idxPtr++] = d;
    }
  }

  computeIndexedVertexNormals(positions, indices, normals);

  const terrainMinX = terrainCx - halfSize;
  const terrainMinZ = terrainCz - halfSize;
  const terrainInvCell = terrainSegs / terrainSize;
  const sampleBakedHeight = (x: number, z: number): number => {
    const gx = (x - terrainMinX) * terrainInvCell;
    const gz = (z - terrainMinZ) * terrainInvCell;
    if (gx < 0 || gz < 0 || gx >= terrainSegs || gz >= terrainSegs) return -2.5;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const i00 = iz * rowLen + ix;
    const h00 = rawHeights[i00];
    const h10 = rawHeights[i00 + 1];
    const h01 = rawHeights[i00 + rowLen];
    const h11 = rawHeights[i00 + rowLen + 1];
    return (h00 + (h10 - h00) * fx) * (1 - fz) + (h01 + (h11 - h01) * fx) * fz;
  };

  const cSolarShadow = new Color(pal.solarShadowHex);
  const cSodiumBounce = new Color(pal.sodiumBounceHex);
  const cHighland = new Color(pal.highlandHex);
  const cBasalt = new Color(pal.basaltHex);
  const cEjecta = new Color(pal.ejectaHex);
  const cCliff = new Color(pal.cliffHex);
  const cColonyDust = new Color(pal.colonyDustHex);
  const cRoadEdge = new Color(pal.roadEdgeHex);
  const vCol = new Color();
  const colors = new Float32Array(vertCount * 3);
  const sunStepDists = [20, 46, 88, 150];

  for (let i = 0; i < vertCount; i++) {
    const row = Math.floor(i / rowLen);
    const col = i - row * rowLen;
    const hc = rawHeights[i];
    let avgDiff = 0;
    let taps = 0;
    for (const st of [1, 3]) {
      const r0 = Math.max(0, row - st);
      const r1 = Math.min(terrainSegs, row + st);
      const c0 = Math.max(0, col - st);
      const c1 = Math.min(terrainSegs, col + st);
      const avgN =
        0.25 *
        (rawHeights[r0 * rowLen + col] +
          rawHeights[r1 * rowLen + col] +
          rawHeights[row * rowLen + c0] +
          rawHeights[row * rowLen + c1]);
      avgDiff += Math.max(0, avgN - hc) * (st === 1 ? 0.65 : 0.35);
      taps++;
    }
    const cavityAO = Math.max(0.42, Math.min(1.0, 1.0 - (avgDiff / Math.max(1, taps)) * 0.12));

    const vx = positions[i * 3];
    const vy = rawHeights[i];
    const vz = positions[i * 3 + 2];
    const ny = Math.max(0, Math.min(1, normals[i * 3 + 1]));
    const slope = 1 - ny;
    const basalt = biomeBasalt[i];
    const ejecta = biomeEjecta[i];
    const rim = biomeRim[i];
    const roadDist = biomeRoadDist[i];
    const roadEdge = biomeEdge[i];
    const shoulder =
      roadDist > roadEdge - 1 && roadDist < roadEdge + 17
        ? Math.max(0, Math.min(1, 1 - Math.abs(roadDist - (roadEdge + 4.5)) / 12.5))
        : 0;

    const elevLift = Math.max(-0.1, Math.min(0.14, (vy + 4) / 96));
    vCol.copy(cHighland).offsetHSL(0, 0, elevLift * 0.48);

    if (basalt > 0.01) vCol.lerp(cBasalt, Math.min(0.64, basalt * 0.66));
    if (ejecta > 0.01) vCol.lerp(cEjecta, Math.min(0.56, ejecta * 0.52));
    if (rim > 0.02 && slope < 0.36) vCol.lerp(cEjecta, Math.min(0.36, rim * 0.36));

    if (slope > 0.09) {
      const strata = 0.89 + 0.11 * Math.sin(vy * 0.65 + Math.sin(vx * 0.04) * 1.3);
      const cliffMix = Math.min(0.58, (slope - 0.09) * 1.65);
      vCol.lerp(cCliff, cliffMix);
      vCol.multiplyScalar(0.92 + strata * 0.12);
    }

    const colonyDist = Math.hypot(vx - 4, vz + 115);
    if (colonyDist < 130) {
      vCol.lerp(cColonyDust, (1 - colonyDist / 130) * 0.38);
    }

    if (roadDist < roadEdge + 6) {
      const rw = Math.max(0, Math.min(1, 1 - (roadDist - roadEdge) / 6));
      vCol.lerp(cRoadEdge, rw * 0.88);
    }

    let horOcc = 0;
    for (let s = 0; s < sunStepDists.length; s++) {
      const sd = sunStepDists[s];
      const sh = sampleBakedHeight(vx + sunDirX * sd, vz + sunDirZ * sd);
      const rayH = vy + sunDirY * sd;
      if (sh > rayH + 0.8) {
        horOcc += Math.min(1, (sh - rayH) / (sd * 0.25 + 6)) * 0.34;
      }
    }
    if (horOcc > 0.01) vCol.lerp(cSolarShadow, Math.min(0.46, horOcc * 0.55));

    const plazaDist = Math.hypot(vx, vz + 8);
    if (plazaDist < 95) {
      vCol.lerp(cSodiumBounce, Math.pow(1 - plazaDist / 95, 1.8) * 0.22);
    }

    vCol.multiplyScalar(0.62 + 0.38 * cavityAO);

    colors[i * 3] = vCol.r;
    colors[i * 3 + 1] = vCol.g;
    colors[i * 3 + 2] = vCol.b;

    terrainData[i * 4] = basalt;
    terrainData[i * 4 + 1] = ejecta;
    terrainData[i * 4 + 2] = shoulder;
    terrainData[i * 4 + 3] = cavityAO;
  }

  return {
    terrainCx,
    terrainCz,
    terrainSize,
    terrainSegs,
    rowLen,
    positions,
    normals,
    uvs,
    indices,
    rawHeights,
    colors,
    terrainData,
  };
}

export function buildMdxFloorBuffers(mapId: MapId, isLight: boolean): MdxFloorBuffers {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES, mapId);
  const crossing = circuit.config.streamCrossing ?? {
    x: 0,
    z: 0,
    halfLength: 28,
    halfWidth: 42,
    waterY: -1.4,
    bedDepth: 0.72,
  };
  const n = circuit.samples.length;
  const floorCross = isLight ? 14 : 20;
  const floorEdgeExtra = 26;
  const positions = new Float32Array(n * floorCross * 3);
  const normals = new Float32Array(n * floorCross * 3);
  const uvs = new Float32Array(n * floorCross * 2);
  const indices = new Uint32Array(n * (floorCross - 1) * 6);

  for (let i = 0; i < n; i++) {
    const smp = circuit.samples[i];
    const totalHalf = smp.halfWidth + floorEdgeExtra;
    const vCoord = smp.s / 24.0;
    for (let j = 0; j < floorCross; j++) {
      const f = j / (floorCross - 1);
      const lat = (f * 2 - 1) * totalHalf;
      const absLat = Math.abs(lat);
      const wx = smp.position.x + smp.right.x * lat;
      const wz = smp.position.z + smp.right.z * lat;

      let wy = smp.position.y + Math.sin(smp.bankAngle) * Math.max(-smp.halfWidth, Math.min(smp.halfWidth, lat));
      if (smp.isGap) wy -= smp.gapDepth;
      if (absLat > smp.halfWidth) {
        const over = absLat - smp.halfWidth;
        const micro = fbm2(wx * 0.08, wz * 0.08) * Math.min(1.4, over * 0.14);
        const rise = smp.section === 'bone_pass' ? Math.pow(over, 1.25) * 0.42 : over * 0.14 + Math.max(0, over - 7) * 0.25;
        wy += rise + micro;
      }
      const sdx = (wx - crossing.x) / crossing.halfWidth;
      const sdz = (wz - crossing.z) / crossing.halfLength;
      if (Math.abs(sdx) < 1.15 && Math.abs(sdz) < 1.15) {
        const edgeNoise = fbm2(wx * 0.09 + 1.4, wz * 0.09 - 2.3) * 0.11;
        const bankMask = Math.max(0, 1 - sdz * sdz) * Math.max(0, 1 - Math.pow(Math.max(0, Math.abs(sdx) - 0.5) / 0.65, 2));
        wy += edgeNoise * bankMask;
      }

      const vi = (i * floorCross + j) * 3;
      positions[vi] = wx;
      positions[vi + 1] = wy;
      positions[vi + 2] = wz;

      const ui = (i * floorCross + j) * 2;
      uvs[ui] = Math.max(0, Math.min(1, lat / (smp.halfWidth * 2.0) + 0.5));
      uvs[ui + 1] = vCoord;
    }
  }

  let idxPtr = 0;
  for (let i = 0; i < n; i++) {
    const nextI = (i + 1) % n;
    for (let j = 0; j < floorCross - 1; j++) {
      const a = i * floorCross + j;
      const b = nextI * floorCross + j;
      const c = nextI * floorCross + (j + 1);
      const d = i * floorCross + (j + 1);
      indices[idxPtr++] = a;
      indices[idxPtr++] = d;
      indices[idxPtr++] = b;
      indices[idxPtr++] = b;
      indices[idxPtr++] = d;
      indices[idxPtr++] = c;
    }
  }

  computeIndexedVertexNormals(positions, indices, normals);
  return { positions, normals, uvs, indices };
}
