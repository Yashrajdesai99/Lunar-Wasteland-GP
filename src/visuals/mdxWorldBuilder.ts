import * as THREE from 'three';
import { CraterCircuit } from '../track/circuit';
import { createMdxTextures } from './mdxTextures';
import type { ProceduralTexturePack } from './textures';
import type { BoostZone, BuildWorldOptions, SolidCollisionResult, WorldCollider, WorldHandles, WorldLandmarkPin } from './worldBuilder';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

function ridged2(x: number, z: number): number {
  let v = 0;
  let amp = 0.55;
  let freq = 1;
  for (let i = 0; i < 3; i++) {
    const n = 1 - Math.abs(noise2(x * freq, z * freq) * 2 - 1);
    v += n * n * amp;
    freq *= 2.1;
    amp *= 0.46;
  }
  return v;
}

// Zero-loop dual-wave analytical water caustics (20x faster than Voronoi loops on Brave/ANGLE/SwiftShader!)
const MDX_CAUSTICS_GLSL = `
  float mdxCaustics(vec2 xz) {
    vec2 p1 = xz * 0.62 + vec2(uTime * 0.48, -uTime * 0.34);
    vec2 p2 = xz * 0.94 + vec2(-uTime * 0.38, uTime * 0.54) + vec2(1.7, 2.3);
    float w1 = sin(p1.x + sin(p1.y * 0.9) * 1.15) * cos(p1.y + cos(p1.x * 0.8) * 1.05);
    float w2 = sin(p2.x - cos(p2.y * 1.1) * 1.05) * cos(p2.y + sin(p2.x * 0.9) * 1.15);
    float ridge1 = 1.0 - abs(w1);
    float ridge2 = 1.0 - abs(w2);
    return clamp(pow(max(0.0, ridge1), 4.0) * 0.72 + pow(max(0.0, ridge2), 4.0) * 0.62, 0.0, 1.35);
  }
`;

// Builds a heavily cracked, chipped, angular sandstone boulder with baked cavity AO attribute!
function buildCrackedBoulderGeometry(seed: number, detail: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const ao = new Float32Array(pos.count);

  // Random planar cleavage cuts create sharp fractured rock faces instead of blobby spheres!
  const planes: Array<{ nx: number; ny: number; nz: number; d: number; cut: number }> = [];
  const planeCount = 7 + Math.floor(rng() * 4);
  for (let i = 0; i < planeCount; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    planes.push({
      nx: Math.sin(phi) * Math.cos(theta),
      ny: Math.cos(phi) * 0.85,
      nz: Math.sin(phi) * Math.sin(theta),
      d: 0.56 + rng() * 0.30,
      cut: 0.32 + rng() * 0.35,
    });
  }

  // Sharp crack fissure planes for deep angular grooves
  const cracks: Array<{ nx: number; ny: number; nz: number; off: number; w: number }> = [];
  for (let i = 0; i < 4; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    cracks.push({
      nx: Math.sin(phi) * Math.cos(theta),
      ny: Math.cos(phi),
      nz: Math.sin(phi) * Math.sin(theta),
      off: (rng() - 0.5) * 0.65,
      w: 0.055 + rng() * 0.055,
    });
  }

  const sx = 0.88 + rng() * 0.42;
  const sy = 0.64 + rng() * 0.42;
  const sz = 0.88 + rng() * 0.40;
  const offX = rng() * 20;
  const offZ = rng() * 20;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    let r = 1.0;
    let crevice = 0.0;

    // Planar rock fracture cleavage
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = x * pl.nx + y * pl.ny + z * pl.nz;
      if (dot > pl.d) {
        const excess = dot - pl.d;
        r -= excess * pl.cut;
      }
    }

    // Horizontal sedimentary stepping subtle notch
    const strataStep = Math.sin(y * 10.5 + noise2(x * 3.1 + offX, z * 3.1 + offZ) * 2.2) * 0.042;
    r += strataStep;

    // Rock pits & weathered fBM
    const nVal = fbm2(x * 2.8 + offX, z * 2.8 + y * 2.1 + offZ);
    const pit = Math.max(0, -nVal - 0.16) * 0.24;
    r += nVal * 0.12 - pit;
    crevice += pit * 2.6;

    // Sharp angular crack grooves carved directly into geometry
    for (let c = 0; c < cracks.length; c++) {
      const cr = cracks[c];
      const dist = Math.abs(x * cr.nx + y * cr.ny + z * cr.nz - cr.off);
      if (dist < cr.w) {
        const g = 1 - dist / cr.w;
        const gSq = g * g;
        r -= gSq * 0.11;
        crevice += gSq * 0.85;
      }
    }

    // Slight flat bottom seating
    const ny = y * r * sy;
    pos.setXYZ(i, x * r * sx, ny < -0.52 * sy ? -0.52 * sy : ny, z * r * sz);

    // Baked vertex cavity AO: darker in cracks, pits, and underneath
    const bottomDark = Math.max(0, Math.min(1, (-y - 0.15) * 1.15));
    ao[i] = Math.max(0.28, Math.min(1.0, 1.0 - crevice * 0.55 - bottomDark * 0.42));
  }

  geo.setAttribute('aCavityAo', new THREE.BufferAttribute(ao, 1));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the dedicated MDX sun-scorched desert canyon world:
 * - Pale blue-to-dusty-orange golden hour sky & warm atmospheric haze
 * - Tall continuous stratified canyon cliffs tightly flanking both sides of the path
 *   + receding hazy outer cliff/mesa layers visible through canyon breaks
 * - Packed orange dirt/sand canyon floor with darker smoother worn racing line & tire tracks
 * - Multi-zone cracked, pitted boulders (pathside, cliff-base talus, inside water crossing)
 * - ONE shallow mirror-like stream crossing with real-time planar reflection, cool blue-green
 *   absorption, animated caustics on bed & sunken rocks, and dark wet sandy shoreline
 * - Tattered red flags on tall thin poles with GPU wind flutter & glowing backlit translucency
 * - Golden volumetric light shafts cutting between canyon cliffs & suspended canyon dust motes
 */
export function buildMdxWorld(
  scene: THREE.Scene,
  circuit: CraterCircuit,
  _sharedTextures: ProceduralTexturePack,
  isLight: boolean,
  options?: BuildWorldOptions
): WorldHandles {
  const disposables: Array<{ dispose: () => void }> = [];
  const worldRoot = new THREE.Group();
  worldRoot.name = 'mdx_desert_canyon_world';
  if (options?.attachToScene !== false) {
    scene.add(worldRoot);
  }

  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Cached across map switches (disposed on engine shutdown via disposeCachedMdxTextures)
  const mdxTex = createMdxTextures(isLight ? 2 : 6, isLight);

  const crossing = circuit.config.streamCrossing ?? {
    x: 0,
    z: -116,
    halfLength: 21,
    halfWidth: 30,
    waterY: -0.05,
    bedDepth: 0.30,
  };

  const sunDirVec = new THREE.Vector3(
    circuit.config.sunOffset.x,
    circuit.config.sunOffset.y,
    circuit.config.sunOffset.z
  ).normalize();

  // Shared live shader uniforms across floor, boulders, cliffs, water, flags, and shafts
  const sharedUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirVec.clone() },
    uStreamCenter: { value: new THREE.Vector2(crossing.x, crossing.z) },
    uStreamHalfSize: { value: new THREE.Vector2(crossing.halfWidth, crossing.halfLength) },
    uWaterY: { value: crossing.waterY },
  };

  // Warm golden dusty horizon fog so every receding cliff layer melts into heat & dust!
  // Only mutate scene background/fog immediately when attaching; staged swaps apply at commit time.
  const worldBgHex = 0xdca06a;
  const worldFog = {
    hex: circuit.config.fogHex ?? 0xd89b65,
    density: circuit.config.fogDensity ?? 0.00108,
  };
  if (options?.attachToScene !== false) {
    scene.background = new THREE.Color(worldBgHex);
    scene.fog = new THREE.FogExp2(worldFog.hex, worldFog.density);
  }

  // ── Solid World Collider Spatial Grid (matches WorldHandles contract!) ──
  const colliders: WorldCollider[] = [];
  const landmarks: WorldLandmarkPin[] = [];
  const colCellSize = 24;
  const colGrid = new Map<string, number[]>();

  const registerCollider = (
    x: number,
    z: number,
    r: number,
    baseY: number,
    topY: number,
    kind: WorldCollider['kind'],
    allowNearRoad = false
  ): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(r) || r <= 0.2) return;
    const q = circuit.querySurface(x, z);
    const minClear = q.halfWidth + (allowNearRoad ? 0.55 : 1.15);
    if (Math.abs(q.lateralOffset) < minClear + r * 0.32 && topY > q.groundY + 0.35 && baseY < q.groundY + 3.0) {
      return;
    }
    const idx = colliders.length;
    colliders.push({ x, z, r, baseY, topY, kind });
    const minCx = Math.floor((x - r) / colCellSize);
    const maxCx = Math.floor((x + r) / colCellSize);
    const minCz = Math.floor((z - r) / colCellSize);
    const maxCz = Math.floor((z + r) / colCellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = `${cx},${cz}`;
        let list = colGrid.get(key);
        if (!list) {
          list = [];
          colGrid.set(key, list);
        }
        list.push(idx);
      }
    }
  };

  const resolveSolidCollision = (
    x: number,
    y: number,
    z: number,
    radius: number,
    out: SolidCollisionResult
  ): boolean => {
    out.hit = false;
    out.nx = 0;
    out.nz = 0;
    out.push = 0;
    out.kind = '';
    const minCx = Math.floor((x - radius) / colCellSize);
    const maxCx = Math.floor((x + radius) / colCellSize);
    const minCz = Math.floor((z - radius) / colCellSize);
    const maxCz = Math.floor((z + radius) / colCellSize);
    let bestPush = 0;
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = colGrid.get(`${cx},${cz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const c = colliders[bucket[i]];
          if (y + 2.1 < c.baseY || y > c.topY) continue;
          const dx = x - c.x;
          const dz = z - c.z;
          const minDist = radius + c.r;
          const dSq = dx * dx + dz * dz;
          if (dSq >= minDist * minDist) continue;
          const d = Math.sqrt(dSq);
          const push = minDist - d;
          if (push > bestPush) {
            bestPush = push;
            out.hit = true;
            if (d > 1e-4) {
              out.nx = dx / d;
              out.nz = dz / d;
            } else {
              out.nx = 1;
              out.nz = 0;
            }
            out.push = push;
            out.kind = c.kind;
          }
        }
      }
    }
    return out.hit;
  };

  const rng = mulberry32(202604);
  const n = circuit.samples.length;

  // ── 1. Golden Hour Desert Sky Dome (pale warm blue zenith -> dusty orange horizon!) ──
  const skyGeo = track(new THREE.SphereGeometry(4800, isLight ? 24 : 44, isLight ? 14 : 28));
  const skyMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: sharedUniforms.uSunDir,
        uTime: sharedUniforms.uTime,
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform float uTime;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float elev = max(0.0, d.y);

          // Pale warm muted blue at top -> dusty cream peach -> hazy dusty orange horizon (linear HDR values!)
          vec3 horizonCol = vec3(0.68, 0.30, 0.11);
          vec3 dustyMid   = vec3(0.68, 0.46, 0.26);
          vec3 zenithBlue = vec3(0.18, 0.34, 0.52);

          vec3 col = mix(horizonCol, dustyMid, smoothstep(0.0, 0.18, elev));
          col = mix(col, zenithBlue, smoothstep(0.11, 0.50, elev));

          // Soft dusty horizon cream haze band (no sharp blue near the distance!)
          float hazeBand = exp(-elev * 7.8);
          col = mix(col, vec3(0.76, 0.41, 0.17), hazeBand * 0.65);

          // Faint drifting desert dust veil wisps across low sky
          float dustWave = 0.5 + 0.5 * sin(d.x * 7.5 + d.z * 5.2 + uTime * 0.04) * cos(d.y * 22.0 - d.x * 2.5);
          col += vec3(0.06, 0.036, 0.015) * hazeBand * dustWave;

          // Golden-hour Mie halo + soft filmic sun disc (warm orange-white, never blowing out!)
          float sunDot = max(0.0, dot(d, normalize(uSunDir)));
          col += vec3(0.88, 0.45, 0.18) * pow(sunDot, 5.5) * 0.32;
          col += vec3(0.98, 0.64, 0.30) * pow(sunDot, 28.0) * 0.48;
          float sunCore = smoothstep(0.9974, 0.9994, sunDot);
          col += vec3(2.1, 1.62, 1.05) * sunCore;

          // Below-horizon warm bounce so cracks/mirror never sample black
          col = mix(vec3(0.28, 0.11, 0.04), col, smoothstep(-0.18, 0.04, d.y));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
  );
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  worldRoot.add(skyMesh);

  // ── 2. Sculpted Canyon Floor & Worn Dirt Racing Path (darker smooth racing line + wet stream banks + caustics!) ──
  const preFloor = options?.precomputedMdxFloor;
  const floorGeo = track(new THREE.BufferGeometry());
  if (preFloor) {
    floorGeo.setAttribute('position', new THREE.BufferAttribute(preFloor.positions, 3));
    floorGeo.setAttribute('normal', new THREE.BufferAttribute(preFloor.normals, 3));
    floorGeo.setAttribute('uv', new THREE.BufferAttribute(preFloor.uvs, 2));
    floorGeo.setIndex(new THREE.BufferAttribute(preFloor.indices, 1));
    floorGeo.computeBoundingBox();
    floorGeo.computeBoundingSphere();
  } else {
    const floorCross = isLight ? 14 : 20;
    const floorEdgeExtra = 26;
    const floorVerts = new Float32Array(n * floorCross * 3);
    const floorNorms = new Float32Array(n * floorCross * 3);
    const floorUvs = new Float32Array(n * floorCross * 2);
    const floorIndices: number[] = [];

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
        floorVerts[vi] = wx;
        floorVerts[vi + 1] = wy;
        floorVerts[vi + 2] = wz;
        floorNorms[vi] = smp.up.x;
        floorNorms[vi + 1] = smp.up.y;
        floorNorms[vi + 2] = smp.up.z;

        const ui = (i * floorCross + j) * 2;
        floorUvs[ui] = Math.max(0, Math.min(1, lat / (smp.halfWidth * 2.0) + 0.5));
        floorUvs[ui + 1] = vCoord;
      }
    }
    for (let i = 0; i < n; i++) {
      const nextI = (i + 1) % n;
      for (let j = 0; j < floorCross - 1; j++) {
        const a = i * floorCross + j;
        const b = nextI * floorCross + j;
        const c = nextI * floorCross + (j + 1);
        const d = i * floorCross + (j + 1);
        floorIndices.push(a, d, b, b, d, c);
      }
    }
    floorGeo.setAttribute('position', new THREE.BufferAttribute(floorVerts, 3));
    floorGeo.setAttribute('normal', new THREE.BufferAttribute(floorNorms, 3));
    floorGeo.setAttribute('uv', new THREE.BufferAttribute(floorUvs, 2));
    floorGeo.setIndex(floorIndices);
    floorGeo.computeVertexNormals();
  }

  mdxTex.roadAlbedo.repeat.set(1, 1);
  mdxTex.roadNormal.repeat.set(1, 1);
  mdxTex.roadRough.repeat.set(1, 1);

  const floorMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: mdxTex.roadAlbedo,
      normalMap: mdxTex.roadNormal,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: mdxTex.roadRough,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.05,
    })
  );
  floorMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uStreamCenter = sharedUniforms.uStreamCenter;
    shader.uniforms.uStreamHalfSize = sharedUniforms.uStreamHalfSize;
    shader.uniforms.uWaterY = sharedUniforms.uWaterY;
    shader.uniforms.uSandMap = { value: mdxTex.sandAlbedo };
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMdxPosW;\nvarying vec2 vMdxRoadUv;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vMdxPosW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vMdxRoadUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec2 uStreamCenter;
        uniform vec2 uStreamHalfSize;
        uniform float uWaterY;
        uniform sampler2D uSandMap;
        uniform vec3 uSunDir;
        varying vec3 vMdxPosW;
        varying vec2 vMdxRoadUv;
        float mdxHash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float mdxNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = mdxHash21(i);
          float b = mdxHash21(i + vec2(1.0, 0.0));
          float c = mdxHash21(i + vec2(0.0, 1.0));
          float d = mdxHash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        ${MDX_CAUSTICS_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Blend rich wind-rippled desert sand & pebbles outside the worn center groove (decode sRGB -> linear!)
        vec3 sandRaw = texture2D(uSandMap, vMdxPosW.xz * 0.068).rgb;
        vec3 sandTile = pow(max(sandRaw, vec3(0.0)), vec3(2.2));
        float edgeMix = smoothstep(0.28, 0.49, abs(vMdxRoadUv.x - 0.5));
        float macroVar = mdxNoise(vMdxPosW.xz * 0.032) * 0.24 - 0.12;
        float gritFine = (mdxNoise(vMdxPosW.xz * 1.45) - 0.5) * 0.11;
        diffuseColor.rgb = mix(diffuseColor.rgb, sandTile * 1.02, edgeMix * 0.85);
        diffuseColor.rgb *= (1.0 + macroVar + gritFine);

        // Dark wet sand ring hugging the single shallow water crossing!
        vec2 sd = (vMdxPosW.xz - uStreamCenter) / uStreamHalfSize;
        float edgeWarp = (mdxNoise(vMdxPosW.xz * 0.11) - 0.5) * 0.26;
        float streamEnv = 1.0 - smoothstep(0.75, 1.28, abs(sd.y + edgeWarp * 0.4));
        float wetByHeight = 1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.34, vMdxPosW.y + edgeWarp * 0.09);
        float mdxWet = clamp(wetByHeight * streamEnv, 0.0, 1.0);
        // Dark wet terracotta earth makes surrounding dry orange sand look scorched!
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.28, 0.23, 0.20), mdxWet * 0.94);

        // Underwater sandy bed with crisp animated sunlight caustics!
        float mdxSubmerged = smoothstep(uWaterY + 0.02, uWaterY - 0.08, vMdxPosW.y) * streamEnv;
        if (mdxSubmerged > 0.01) {
          float depthAmt = clamp((uWaterY - vMdxPosW.y) / 0.38, 0.0, 1.0);
          float cVal = mdxCaustics(vMdxPosW.xz);
          vec3 bedTint = mix(diffuseColor.rgb, vec3(0.06, 0.22, 0.24), depthAmt * 0.38);
          bedTint += vec3(0.42, 0.54, 0.42) * cVal * (0.28 + depthAmt * 0.42);
          diffuseColor.rgb = mix(diffuseColor.rgb, bedTint, mdxSubmerged);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Dry desert sand is powdery matte; wet stream shoreline turns dark & damp without white blowout!
        roughnessFactor = mix(roughnessFactor, 0.34, mdxWet * 0.88);
        roughnessFactor = mix(roughnessFactor, 0.88, mdxSubmerged * 0.35);`
      );
  };
  floorMat.customProgramCacheKey = () => 'mdx-canyon-floor-v1';

  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.receiveShadow = true;
  worldRoot.add(floorMesh);

  // Broad warm sand basin floor sitting safely below the chasm & canyon edges so zero sky leaks underneath
  const basePlaneGeo = track(new THREE.PlaneGeometry(3400, 3400));
  basePlaneGeo.rotateX(-Math.PI / 2);
  mdxTex.sandAlbedo.repeat.set(95, 95);
  mdxTex.sandNormal.repeat.set(95, 95);
  mdxTex.sandRough.repeat.set(95, 95);
  const basePlaneMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xd0894f,
      map: mdxTex.sandAlbedo,
      normalMap: mdxTex.sandNormal,
      roughnessMap: mdxTex.sandRough,
      roughness: 0.97,
      metalness: 0.0,
      envMapIntensity: 0.15,
    })
  );
  const basePlane = new THREE.Mesh(basePlaneGeo, basePlaneMat);
  basePlane.position.set(circuit.terrainCenterX, -12.5, circuit.terrainCenterZ);
  basePlane.receiveShadow = false;
  worldRoot.add(basePlane);

  // ── 3. Tall Layered Stratified Canyon Cliff Walls (THE BIGGEST FEATURE OF MDX!) ──
  const cliffMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      normalMap: mdxTex.cliffNormal,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.03,
      side: THREE.FrontSide,
    })
  );
  cliffMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCliffMap = { value: mdxTex.cliffAlbedo };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCliffPosW;\nvarying vec3 vCliffNormW;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 cWp = vec4(transformed, 1.0);
        vec3 cN = objectNormal;
        #ifdef USE_INSTANCING
          cWp = instanceMatrix * cWp;
          cN = mat3(instanceMatrix) * cN;
        #endif
        cWp = modelMatrix * cWp;
        vCliffPosW = cWp.xyz;
        vCliffNormW = normalize(mat3(modelMatrix) * cN);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uCliffMap;
        varying vec3 vCliffPosW;
        varying vec3 vCliffNormW;
        float cfHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float cfNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(cfHash(i), cfHash(i + vec2(1.0, 0.0)), f.x),
            mix(cfHash(i + vec2(0.0, 1.0)), cfHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // World-space horizontal strata mapping: pages of stacked orange, rust, tan & brown stone!
        vec3 nw = normalize(vCliffNormW);
        float along = (abs(nw.x) > abs(nw.z)) ? vCliffPosW.z : vCliffPosW.x;
        float strataWarp = cfNoise(vec2(along * 0.012, vCliffPosW.y * 0.02)) * 4.2 + cfNoise(vec2(along * 0.055, vCliffPosW.y * 0.04)) * 1.1;
        float sy = vCliffPosW.y + strataWarp;

        vec3 texRaw = texture2D(uCliffMap, vec2(along * 0.016, sy * 0.026)).rgb;
        vec3 texWall = pow(max(texRaw, vec3(0.0)), vec3(2.2));
        // Cohesive horizontal geological sandstone layers (zero stark white/black zebra stripes!)
        float band1 = sin(sy * 0.22) * 0.5 + 0.5;
        float band2 = sin(sy * 0.58 + 1.4) * 0.5 + 0.5;
        float band3 = sin(sy * 1.15 + 0.7) * 0.5 + 0.5;
        vec3 cRust   = vec3(0.24, 0.062, 0.022);
        vec3 cOrange = vec3(0.42, 0.155, 0.052);
        vec3 cTan    = vec3(0.36, 0.205, 0.095);
        vec3 cUmber  = vec3(0.11, 0.042, 0.018);
        vec3 strataCol = mix(cRust, cOrange, smoothstep(0.20, 0.80, band1));
        strataCol = mix(strataCol, cTan, smoothstep(0.50, 0.92, band2) * 0.58);
        strataCol = mix(strataCol, cUmber, smoothstep(0.76, 0.99, band3) * 0.42);

        // Soft vertical weathering crevices (avoids aliased stripes on steep faces!)
        float vf = abs(sin(along * 0.085 + cfNoise(vec2(along * 0.04, sy * 0.03)) * 2.1));
        float crackAO = 1.0 - pow(1.0 - min(1.0, vf * 2.8), 2.0) * 0.34;
        // Under-ledge crevice darkening on overhangs / lower cliff base dust accumulation
        float overhangAO = smoothstep(-0.65, 0.32, nw.y);
        float texLuma = clamp(dot(texWall, vec3(0.34, 0.46, 0.20)), 0.05, 0.55);
        vec3 rockCol = mix(texWall, strataCol * (0.72 + texLuma * 0.92), 0.78) * crackAO * (0.64 + 0.36 * overhangAO);

        // Sun-baked orange sand settled onto flat ledges & cliff benches
        float ledgeDust = smoothstep(0.42, 0.88, nw.y);
        rockCol = mix(rockCol, vec3(0.44, 0.185, 0.068), ledgeDust * 0.65);
        // Dust coating low cliff bases
        float baseDust = 1.0 - smoothstep(0.0, 12.0, vCliffPosW.y);
        rockCol = mix(rockCol, vec3(0.42, 0.175, 0.065), baseDust * 0.36);

        diffuseColor.rgb = rockCol;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.84, 0.98, smoothstep(0.35, 0.85, abs(normalize(vCliffNormW).y)));`
      );
  };
  cliffMat.customProgramCacheKey = () => 'mdx-stratified-cliff-v1';

  // Helper using circuit's 2D spatial grid (only values < 14m matter; max halfWidth = 19.5m -> radius 36m is exact)
  const nearIdxTmp: number[] = [];
  const minDistToOtherTrack = (wx: number, wz: number, ownIdx: number): number => {
    const candidates = circuit.getSampleIndicesNear(wx, wz, 36, nearIdxTmp);
    let best = Infinity;
    for (let j = 0; j < candidates.length; j++) {
      const k = candidates[j];
      if ((k & 3) !== 0) continue;
      const diff = Math.min((k - ownIdx + n) % n, (ownIdx - k + n) % n);
      if (diff < 18) continue;
      const p = circuit.samples[k];
      const d = Math.hypot(wx - p.position.x, wz - p.position.z) - p.halfWidth;
      if (d < best) best = d;
    }
    return best;
  };

  // Build towering layered left & right canyon walls tightly hugging BOTH sides of the path!
  // FrontSide inward-facing winding cuts cliff fragment shading in HALF (2x faster!).
  const cliffRows = isLight ? 5 : 7;
  const cliffStep = isLight ? 3 : 2;
  const cliffRingCount = Math.ceil(n / cliffStep);

  for (const side of [-1, 1]) {
    const verts = new Float32Array(cliffRingCount * cliffRows * 3);
    const uvs = new Float32Array(cliffRingCount * cliffRows * 2);
    const indices: number[] = [];

    for (let ri = 0; ri < cliffRingCount; ri++) {
      const i = (ri * cliffStep) % n;
      const smp = circuit.samples[i];

      // Carve dramatic canyon notch right along sun vector behind start straight so light shafts cut through!
      const isSunNotch =
        side === 1 && smp.position.z < -130 && smp.position.z > -220 && Math.abs(smp.position.x) < 40;
      const baseGap = smp.halfWidth + (smp.section === 'bone_pass' ? 2.4 : 4.6) + (Math.abs(smp.position.z - crossing.z) < 28 ? 5.2 : 0);

      // Vary peak cliff height organically along the canyon (46m..92m!)
      const macroH =
        noise2(smp.position.x * 0.011 + side * 5.2, smp.position.z * 0.011 - side * 3.1);
      const peakH = isSunNotch
        ? 26 + macroH * 14
        : (smp.section === 'bone_pass' ? 62 : 48) + macroH * 38;
      // Don't block view cleanly along the tight water crossing jump gap
      const gapFade = smp.isGap ? 0.85 : 1.0;

      // Clamp outward flare slightly on tight concave bends to prevent folding
      const innerTurn = (side === 1 && smp.curvature < -0.004) || (side === -1 && smp.curvature > 0.004);
      const flareScale = innerTurn ? 0.55 : 1.0;

      for (let r = 0; r < cliffRows; r++) {
        const hFrac = r / (cliffRows - 1); // 0 = buried base -> 1 = flat/eroded rim crest
        // Stepped geological benches mimicking stacked rock layers
        const shelfStep =
          hFrac * 18.0 +
          Math.sin(hFrac * Math.PI * 5.0 + macroH * 2.0) * 1.9 +
          Math.pow(hFrac, 1.35) * 32.0 * flareScale;

        // Sharp vertical fracture column ribs along cliff face
        const ribNoise = fbm2(smp.s * 0.045 + side * 12.1, hFrac * 4.5);
        const ridge = ridged2(smp.s * 0.022 + side * 2.7, hFrac * 2.2) - 0.35;
        const flare =
          r === 0
            ? 0.0 // talus toe tucks tightly beside path
            : r === cliffRows - 1
              ? (56 + ridge * 24) * flareScale // wide plateau back rim
              : Math.max(0.5, shelfStep + ribNoise * 4.2 + ridge * 6.5 * Math.sin(hFrac * Math.PI));

        const dist = baseGap + flare;
        const wx = smp.position.x + smp.right.x * side * dist;
        const wz = smp.position.z + smp.right.z * side * dist;

        // Prevent cliff wall from invading another part of the track loop
        const otherClear = minDistToOtherTrack(wx, wz, i);
        const safeHeightMul = otherClear < 14 ? Math.max(0, (otherClear - 5) / 9) : 1.0;

        let wy = smp.position.y + (r === 0 ? -3.2 : Math.pow(hFrac, 0.88) * peakH * gapFade * safeHeightMul);
        if (r === cliffRows - 1) {
          wy -= 4.0 + Math.max(0, ridge) * 10.0; // slight rugged plateau rim drop-off
        }

        const vi = (ri * cliffRows + r) * 3;
        verts[vi] = wx;
        verts[vi + 1] = wy;
        verts[vi + 2] = wz;

        const ui = (ri * cliffRows + r) * 2;
        uvs[ui] = smp.s * 0.03;
        uvs[ui + 1] = hFrac * 2.5;
      }
    }

    for (let ri = 0; ri < cliffRingCount; ri++) {
      const nri = (ri + 1) % cliffRingCount;
      for (let r = 0; r < cliffRows - 1; r++) {
        const a = ri * cliffRows + r;
        const b = nri * cliffRows + r;
        const c = nri * cliffRows + (r + 1);
        const d = ri * cliffRows + (r + 1);
        // Verified inward-facing FrontSide winding (right wall faces -X, left wall faces +X)
        if (side === 1) {
          indices.push(a, d, b, b, d, c);
        } else {
          indices.push(a, b, d, b, c, d);
        }
      }
    }

    const cg = track(new THREE.BufferGeometry());
    cg.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    cg.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    cg.setIndex(indices);
    cg.computeVertexNormals();
    const cm = new THREE.Mesh(cg, cliffMat);
    cm.castShadow = !isLight;
    cm.receiveShadow = true;
    worldRoot.add(cm);
  }

  // ── 4. Multi-Tier Distant Layered Cliffs & Canyon Silhouettes (visible through every gap, receding into dust!) ──
  const distantGroup = new THREE.Group();
  const distantOuterRings: THREE.Object3D[] = [];
  const buildMesaGeo = (seed: number): THREE.BufferGeometry => {
    const r = mulberry32(seed);
    const g = track(new THREE.CylinderGeometry(0.58 + r() * 0.16, 1.0, 1.0, 9, 4, false));
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i);
      let y = p.getY(i);
      let z = p.getZ(i);
      const ang = Math.atan2(z, x);
      const rad = Math.hypot(x, z);
      const hFrac = y + 0.5;
      // Stepped horizontal rock terraces + fluted vertical canyon ribs
      const step = Math.sin(hFrac * Math.PI * 5.0) * 0.08;
      const flute = Math.sin(ang * (5 + Math.floor(r() * 4)) + seed) * 0.16;
      const erode = fbm2(Math.cos(ang) * 2.5 + seed * 0.1, hFrac * 3.0) * 0.18;
      const scale = 1.0 + step + flute + erode;
      if (rad > 0.01) {
        x *= scale;
        z *= scale;
      }
      if (hFrac > 0.92) {
        y -= Math.abs(erode) * 0.12;
      }
      p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    return g;
  };
  const mesaGeos = [buildMesaGeo(101), buildMesaGeo(202), buildMesaGeo(303)];
  const distantMesasPerRing = isLight ? 14 : 22;
  const cx = circuit.terrainCenterX;
  const cz = circuit.terrainCenterZ;
  for (let tier = 0; tier < 2; tier++) {
    const inst = track(new THREE.InstancedMesh(mesaGeos[tier % mesaGeos.length], cliffMat, distantMesasPerRing));
    const dummy = new THREE.Object3D();
    const baseDist = tier === 0 ? 780 : 1220;
    const baseH = tier === 0 ? 115 : 195;
    for (let i = 0; i < distantMesasPerRing; i++) {
      const ang = (i / distantMesasPerRing) * Math.PI * 2 + (rng() - 0.5) * 0.18 + tier * 0.25;
      const dist = baseDist + (rng() - 0.5) * 220;
      const mx = cx + Math.cos(ang) * dist;
      const mz = cz + Math.sin(ang) * dist;
      const h = baseH + rng() * (tier === 0 ? 95 : 160);
      const w = 135 + rng() * 145;
      dummy.position.set(mx, h * 0.36 - 22, mz);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.set(w, h, w * (0.62 + rng() * 0.45));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    distantGroup.add(inst);
    distantOuterRings.push(inst);
  }
  // Hero scenic layered cliffs framing the gap right down the Start / Water Crossing straight (-Z)!
  const heroVistaSpecs: ReadonlyArray<[number, number, number, number, number]> = [
    [-68, -365, 118, 92, 68],
    [82, -395, 134, 108, 74],
    [12, -525, 165, 145, 92],
    [-110, -610, 210, 175, 110],
    [145, -640, 225, 190, 120],
  ];
  const heroInst = track(new THREE.InstancedMesh(mesaGeos[2], cliffMat, heroVistaSpecs.length));
  {
    const d = new THREE.Object3D();
    heroVistaSpecs.forEach(([x, z, sx, sy, sz], idx) => {
      d.position.set(x, sy * 0.42 - 14, z);
      d.rotation.set(0, idx * 1.17 + 0.4, 0);
      d.scale.set(sx, sy, sz);
      d.updateMatrix();
      heroInst.setMatrixAt(idx, d.matrix);
    });
    heroInst.instanceMatrix.needsUpdate = true;
    heroInst.computeBoundingSphere();
    distantGroup.add(heroInst);
  }
  worldRoot.add(distantGroup);

  // ── 5. Cracked, Pitted Boulders (4x-16x leaner triangles + 4 spatial frustum-culled quadrants!) ──
  const boulderGeos = [
    buildCrackedBoulderGeometry(5501, isLight ? 1 : 2),
    buildCrackedBoulderGeometry(7723, isLight ? 1 : 2),
    buildCrackedBoulderGeometry(9941, isLight ? 1 : 2),
  ];
  for (const bg of boulderGeos) track(bg);

  const boulderMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: mdxTex.boulderAlbedo,
      normalMap: mdxTex.boulderNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.12,
    })
  );
  boulderMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uStreamCenter = sharedUniforms.uStreamCenter;
    shader.uniforms.uStreamHalfSize = sharedUniforms.uStreamHalfSize;
    shader.uniforms.uWaterY = sharedUniforms.uWaterY;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aCavityAo;
        varying float vCavityAo;
        varying vec3 vBldPosW;
        varying vec3 vBldNormW;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 bWp = vec4(transformed, 1.0);
        vec3 bN = objectNormal;
        #ifdef USE_INSTANCING
          bWp = instanceMatrix * bWp;
          bN = mat3(instanceMatrix) * bN;
        #endif
        bWp = modelMatrix * bWp;
        vBldPosW = bWp.xyz;
        vBldNormW = normalize(mat3(modelMatrix) * bN);
        vCavityAo = aCavityAo;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec2 uStreamCenter;
        uniform vec2 uStreamHalfSize;
        uniform float uWaterY;
        varying float vCavityAo;
        varying vec3 vBldPosW;
        varying vec3 vBldNormW;
        ${MDX_CAUSTICS_GLSL}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 bNW = normalize(vBldNormW);
        // Subtle geological color banding & heavy dark crevice AO
        float bBand = sin(vBldPosW.y * 1.4 + vBldPosW.x * 0.25) * 0.5 + 0.5;
        diffuseColor.rgb *= mix(vec3(0.92, 0.72, 0.56), vec3(1.08, 0.94, 0.76), bBand);
        diffuseColor.rgb *= mix(0.32, 1.04, clamp(vCavityAo, 0.0, 1.0));
        // Dry orange dust sitting on top faces (linear matte!)
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.175, 0.065), smoothstep(0.52, 0.92, bNW.y) * 0.52);

        // Water crossing shoreline wetness + animated underwater caustics on sunken rocks!
        vec2 bsd = (vBldPosW.xz - uStreamCenter) / uStreamHalfSize;
        float bStream = 1.0 - smoothstep(0.88, 1.18, max(abs(bsd.x), abs(bsd.y)));
        float bWet = (1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.26, vBldPosW.y)) * bStream;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.32, 0.26, 0.22), bWet * 0.90);
        float bSub = smoothstep(uWaterY + 0.03, uWaterY - 0.05, vBldPosW.y) * bStream;
        if (bSub > 0.01) {
          float cVal = mdxCaustics(vBldPosW.xz);
          diffuseColor.rgb += vec3(0.46, 0.60, 0.46) * cVal * bSub * 0.52;
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.32, bWet * 0.88);`
      );
  };
  boulderMat.customProgramCacheKey = () => 'mdx-cracked-boulder-v1';

  interface BoulderEntry {
    x: number;
    y: number;
    z: number;
    rx: number;
    ry: number;
    rz: number;
    sx: number;
    sy: number;
    sz: number;
    tint: number;
  }
  const boulderLists: [BoulderEntry[], BoulderEntry[], BoulderEntry[]] = [[], [], []];
  const pushBoulder = (entry: BoulderEntry, geoIdx: number, solid: boolean) => {
    boulderLists[geoIdx % 3].push(entry);
    if (solid && Math.max(entry.sx, entry.sz) >= 1.15) {
      registerCollider(
        entry.x,
        entry.z,
        Math.max(entry.sx, entry.sz) * 0.82,
        entry.y - 1.5,
        entry.y + entry.sy * 0.98,
        'rock',
        true
      );
    }
  };

  // Zone A: Sunken pebbles & dramatic half-submerged cracked boulders INSIDE the water crossing!
  // Keep center driving corridor open (only low sunken flat cobbles < 0.16m high in the lane!).
  for (let i = 0; i < 36; i++) {
    const u = (rng() * 2 - 1) * 0.92;
    const v = (rng() * 2 - 1) * 0.78;
    const bx = crossing.x + u * crossing.halfWidth * 0.86;
    const bz = crossing.z + v * crossing.halfLength * 0.86;
    const q = circuit.querySurface(bx, bz);
    const inLane = Math.abs(bx) < 12.2;
    if (inLane) {
      // Flat sunken river rocks visible right under the clear water & caustics (zero vehicle snagging!)
      const s = 0.28 + rng() * 0.55;
      pushBoulder(
        {
          x: bx,
          y: q.groundY + s * 0.04,
          z: bz,
          rx: (rng() - 0.5) * 0.25,
          ry: rng() * Math.PI * 2,
          rz: (rng() - 0.5) * 0.25,
          sx: s * 1.4,
          sy: 0.14 + rng() * 0.12,
          sz: s * 1.2,
          tint: 0.85 + rng() * 0.28,
        },
        i,
        false
      );
    } else {
      // Tall dramatic wet boulders emerging cleanly out of the mirror stream!
      const s = 1.15 + Math.pow(rng(), 1.35) * 3.1;
      pushBoulder(
        {
          x: bx,
          y: crossing.waterY - s * 0.22,
          z: bz,
          rx: (rng() - 0.5) * 0.4,
          ry: rng() * Math.PI * 2,
          rz: (rng() - 0.5) * 0.4,
          sx: s * (0.9 + rng() * 0.45),
          sy: s * (0.65 + rng() * 0.48),
          sz: s * (0.85 + rng() * 0.4),
          tint: 0.8 + rng() * 0.3,
        },
        i,
        Math.abs(bx) > 15.8
      );
    }
  }

  // Zone B & C: Pathside rubble + massive car-dwarfing boulders piled at canyon cliff bases all around the loop!
  const bStep = isLight ? 6 : 3;
  for (let i = 0; i < n; i += bStep) {
    const smp = circuit.samples[i];
    if (smp.isGap) continue;
    for (const side of [-1, 1]) {
      // Small/mid pathside cracked rock
      if (rng() > 0.28) {
        const dOff = smp.halfWidth + 1.4 + rng() * 3.4;
        const bx = smp.position.x + smp.right.x * side * dOff;
        const bz = smp.position.z + smp.right.z * side * dOff;
        const s = 0.55 + Math.pow(rng(), 1.7) * 1.85;
        const by = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth + Math.max(0, dOff - smp.halfWidth) * 0.14;
        pushBoulder(
          {
            x: bx,
            y: by + s * 0.14,
            z: bz,
            rx: (rng() - 0.5) * 0.65,
            ry: rng() * Math.PI * 2,
            rz: (rng() - 0.5) * 0.65,
            sx: s * (0.9 + rng() * 0.5),
            sy: s * (0.65 + rng() * 0.42),
            sz: s * (0.85 + rng() * 0.45),
            tint: 0.78 + rng() * 0.34,
          },
          i + (side > 0 ? 1 : 2),
          dOff > smp.halfWidth + 2.35 && s > 0.9
        );
      }

      // Monumental fallen cliff-base boulders taller than a car!
      if (rng() > 0.56) {
        const dOff = smp.halfWidth + 4.4 + rng() * 6.5;
        const bx = smp.position.x + smp.right.x * side * dOff;
        const bz = smp.position.z + smp.right.z * side * dOff;
        const s = 2.6 + Math.pow(rng(), 1.35) * 4.8;
        const by = smp.position.y + Math.max(0, dOff - smp.halfWidth) * 0.20;
        pushBoulder(
          {
            x: bx,
            y: by + s * 0.22,
            z: bz,
            rx: (rng() - 0.5) * 0.45,
            ry: rng() * Math.PI * 2,
            rz: (rng() - 0.5) * 0.45,
            sx: s * (0.85 + rng() * 0.55),
            sy: s * (0.68 + rng() * 0.45),
            sz: s * (0.82 + rng() * 0.5),
            tint: 0.72 + rng() * 0.32,
          },
          i + 2,
          true
        );
      }
    }
  }

  // Bucket boulders into 4 spatial quadrants for zero-GC frustum culling (off-screen rocks never draw!)
  const boulderQuadGroups: Array<{ grp: THREE.Group; sphere: THREE.Sphere }> = [];
  const qBuckets: Array<[BoulderEntry[], BoulderEntry[], BoulderEntry[]]> = [
    [[], [], []],
    [[], [], []],
    [[], [], []],
    [[], [], []],
  ];
  for (let g = 0; g < 3; g++) {
    const list = boulderLists[g];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const qi = (it.x >= cx ? 1 : 0) + (it.z >= cz ? 2 : 0);
      qBuckets[qi][g].push(it);
    }
  }
  const dBld = new THREE.Object3D();
  const cBld = new THREE.Color();
  const boxTmp = new THREE.Box3();
  for (let qi = 0; qi < 4; qi++) {
    const qGrp = new THREE.Group();
    for (let g = 0; g < 3; g++) {
      const list = qBuckets[qi][g];
      if (list.length === 0) continue;
      const inst = track(new THREE.InstancedMesh(boulderGeos[g], boulderMat, list.length));
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        dBld.position.set(it.x, it.y, it.z);
        dBld.rotation.set(it.rx, it.ry, it.rz);
        dBld.scale.set(it.sx, it.sy, it.sz);
        dBld.updateMatrix();
        inst.setMatrixAt(i, dBld.matrix);
        cBld.setRGB(it.tint * 1.04, it.tint * 0.94, it.tint * 0.85);
        inst.setColorAt(i, cBld);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.castShadow = false; // Keeps shadow passes razor-fast across every GPU tier
      inst.receiveShadow = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = true;
      qGrp.add(inst);
    }
    if (qGrp.children.length > 0) {
      boxTmp.setFromObject(qGrp);
      const qSphere = new THREE.Sphere();
      boxTmp.getBoundingSphere(qSphere);
      qSphere.radius += 10;
      worldRoot.add(qGrp);
      boulderQuadGroups.push({ grp: qGrp, sphere: qSphere });
    }
  }

  // ── 6. ONE Shallow Mirror-Like Water Crossing (Fast RGBA8 Planar Reflection + Cool Blue-Green + Fresnel!) ──
  const refSize = isLight ? 192 : 256;
  const reflectionRT = track(
    new THREE.WebGLRenderTarget(refSize, refSize, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    })
  );
  reflectionRT.texture.colorSpace = THREE.LinearSRGBColorSpace;
  const mirrorCamera = new THREE.PerspectiveCamera();
  const reflectorPlane = new THREE.Plane();
  const normal = new THREE.Vector3(0, 1, 0);
  const reflectorWorldPosition = new THREE.Vector3(crossing.x, crossing.waterY, crossing.z);
  const cameraWorldPosition = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3(0, 0, -1);
  const clipPlane = new THREE.Vector4();
  const view = new THREE.Vector3();
  const target = new THREE.Vector3();
  const qVec = new THREE.Vector4();
  const textureMatrix = new THREE.Matrix4();

  const waterGeo = track(new THREE.PlaneGeometry(crossing.halfWidth * 2.0, crossing.halfLength * 2.15, 24, 24));
  waterGeo.rotateX(-Math.PI / 2);

  mdxTex.waterNormal.repeat.set(3, 2);
  const waterMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        tReflection: { value: reflectionRT.texture },
        uTexMatrix: { value: textureMatrix },
        tNormal: { value: mdxTex.waterNormal },
        uTime: sharedUniforms.uTime,
        uSunDir: sharedUniforms.uSunDir,
        uHasRealRefl: { value: 1.0 },
      },
      vertexShader: `
        uniform mat4 uTexMatrix;
        varying vec4 vReflUv;
        varying vec3 vWorldPos;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vReflUv = uTexMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform sampler2D tReflection;
        uniform sampler2D tNormal;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uHasRealRefl;
        varying vec4 vReflUv;
        varying vec3 vWorldPos;
        varying vec2 vUv;

        void main() {
          // Soft organic edge fade along upstream/downstream banks so water melts into dark wet sand!
          vec2 edgeCoord = abs(vUv * 2.0 - 1.0);
          float bankWarp = sin(vWorldPos.x * 0.24 + 0.7) * 0.06 + cos(vWorldPos.x * 0.58) * 0.03;
          float streamAlpha = (1.0 - smoothstep(0.68, 0.99, edgeCoord.y + bankWarp))
                            * (1.0 - smoothstep(0.84, 1.0, edgeCoord.x));
          if (streamAlpha <= 0.008) discard;

          // Subtle calm multi-directional flowing ripples (keeps mirror image razor sharp!)
          vec2 uvA = vWorldPos.xz * 0.085 + vec2(uTime * 0.022, uTime * 0.006);
          vec2 uvB = vWorldPos.xz * 0.145 + vec2(-uTime * 0.015, uTime * 0.018);
          vec3 nA = texture2D(tNormal, uvA).rgb * 2.0 - 1.0;
          vec3 nB = texture2D(tNormal, uvB).rgb * 2.0 - 1.0;
          vec3 N = normalize(vec3((nA.x + nB.x) * 0.042, 1.0, (nA.y + nB.y) * 0.042));

          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          // Physical Fresnel tuned for mirror-like grazing reflection while transparent looking straight down!
          float fresnel = clamp(0.08 + 0.88 * pow(1.0 - ndotv, 3.0), 0.08, 0.95);

          // Sample real planar mirror reflection distorted gently by calm surface ripples
          vec4 projUv = vReflUv;
          projUv.xy += N.xz * projUv.w * 0.045;
          vec3 reflCol = texture2DProj(tReflection, projUv).rgb;

          // Smooth analytical fallback if camera is far away from crossing (linear!)
          vec3 R = reflect(-V, N);
          vec3 skyRefl = mix(vec3(0.68, 0.30, 0.11), vec3(0.14, 0.36, 0.50), smoothstep(0.02, 0.50, max(0.0, R.y)));
          reflCol = mix(skyRefl, reflCol, uHasRealRefl);

          // ONLY cool blue-green tint in the entire warm orange canyon! (linear HDR!)
          vec3 coolTint = vec3(0.028, 0.21, 0.27);
          float centerDepth = 1.0 - smoothstep(0.0, 0.82, edgeCoord.y);
          vec3 tintedRefl = mix(reflCol, coolTint * (0.72 + 0.85 * clamp(reflCol.b, 0.0, 1.4)), 0.34);

          // Golden-hour sun specular glint dancing across ripples
          vec3 L = normalize(uSunDir);
          vec3 H = normalize(L + V);
          float spec = pow(max(0.0, dot(N, H)), 190.0) * 1.35;
          float sheen = pow(max(0.0, dot(N, H)), 24.0) * 0.15;
          vec3 sunSparkle = vec3(1.0, 0.68, 0.36) * (spec + sheen);

          // Micro foam whisper right along shoreline shallow edge
          float shoreLine = smoothstep(0.76, 0.91, edgeCoord.y + bankWarp) * (1.0 - smoothstep(0.92, 0.99, edgeCoord.y + bankWarp));
          vec3 foamCol = vec3(0.72, 0.56, 0.42) * shoreLine * 0.14;

          // Clear shallow water reveals bed & caustics when viewed steeply; mirror dominates at racing angle!
          vec3 outCol = mix(coolTint, tintedRefl, 0.55 + fresnel * 0.42) + sunSparkle + foamCol;
          float outAlpha = clamp(streamAlpha * (0.28 + fresnel * 0.64 + centerDepth * 0.12), 0.0, 0.95);
          gl_FragColor = vec4(outCol, outAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    })
  );

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.set(crossing.x, crossing.waterY, crossing.z);
  waterMesh.renderOrder = 3;

  let isReflecting = false;
  let reflFrameCount = 0;
  let hasInitialRefl = false;
  let lastReflMs = 0;
  const lastReflCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
  const reflCadence = isLight ? 3 : 2;
  const savedShaftVis: boolean[] = [];
  const savedWispVis: boolean[] = [];
  const savedOuterVis: boolean[] = [];
  waterMesh.onBeforeRender = (renderer, scn, cam) => {
    if (isReflecting || !(cam instanceof THREE.PerspectiveCamera)) return;
    reflectorWorldPosition.setFromMatrixPosition(waterMesh.matrixWorld);
    cameraWorldPosition.setFromMatrixPosition(cam.matrixWorld);
    if (cameraWorldPosition.distanceTo(reflectorWorldPosition) > 195) {
      waterMat.uniforms.uHasRealRefl.value = 0.0;
      return;
    }
    waterMat.uniforms.uHasRealRefl.value = 1.0;

    normal.set(0, 1, 0);
    view.subVectors(reflectorWorldPosition, cameraWorldPosition);
    if (view.dot(normal) > 0) return; // Camera below water plane

    // Throttle secondary mirror pass with min wall-clock interval (breaks camJumped FPS death spiral!)
    const nowMs = performance.now();
    const teleported = cameraWorldPosition.distanceToSquared(lastReflCamPos) > 900; // >30m jump/reset
    reflFrameCount++;
    if (
      hasInitialRefl &&
      !teleported &&
      (nowMs - lastReflMs < 24 || reflFrameCount % reflCadence !== 0)
    ) {
      return;
    }
    hasInitialRefl = true;
    lastReflMs = nowMs;
    lastReflCamPos.copy(cameraWorldPosition);

    view.reflect(normal).negate().add(reflectorWorldPosition);

    rotationMatrix.extractRotation(cam.matrixWorld);
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);

    target.subVectors(reflectorWorldPosition, lookAtPosition).reflect(normal).negate().add(reflectorWorldPosition);

    mirrorCamera.position.copy(view);
    mirrorCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(normal);
    mirrorCamera.lookAt(target);
    mirrorCamera.far = cam.far;
    mirrorCamera.fov = cam.fov;
    mirrorCamera.aspect = cam.aspect;
    mirrorCamera.updateMatrixWorld();
    mirrorCamera.projectionMatrix.copy(cam.projectionMatrix);

    // Build projective texture matrix mapping water mesh local position -> reflected UV
    textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    textureMatrix.multiply(mirrorCamera.projectionMatrix);
    textureMatrix.multiply(mirrorCamera.matrixWorldInverse);
    textureMatrix.multiply(waterMesh.matrixWorld);

    // Oblique near-plane clipping (prevents sunken rocks / riverbed below waterY leaking into reflection!)
    reflectorPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
    reflectorPlane.applyMatrix4(mirrorCamera.matrixWorldInverse);
    clipPlane.set(reflectorPlane.normal.x, reflectorPlane.normal.y, reflectorPlane.normal.z, reflectorPlane.constant);

    const proj = mirrorCamera.projectionMatrix;
    qVec.x = (Math.sign(clipPlane.x) + proj.elements[8]) / proj.elements[0];
    qVec.y = (Math.sign(clipPlane.y) + proj.elements[9]) / proj.elements[5];
    qVec.z = -1.0;
    qVec.w = (1.0 + proj.elements[10]) / proj.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(qVec));
    proj.elements[2] = clipPlane.x;
    proj.elements[6] = clipPlane.y;
    proj.elements[10] = clipPlane.z + 1.0 - 0.003;
    proj.elements[14] = clipPlane.w;

    // Render lean mirror scene (sky + canyon cliffs + hero mesas + red flags + gantry + cars only!)
    isReflecting = true;
    const prevRT = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevShadow = renderer.shadowMap.autoUpdate;
    const prevMotes = motes.visible;
    const prevBase = basePlane.visible;
    for (let i = 0; i < shaftMeshes.length; i++) {
      savedShaftVis[i] = shaftMeshes[i].visible;
      shaftMeshes[i].visible = false;
    }
    for (let i = 0; i < wisps.length; i++) {
      savedWispVis[i] = wisps[i].mesh.visible;
      wisps[i].mesh.visible = false;
    }
    for (let i = 0; i < distantOuterRings.length; i++) {
      savedOuterVis[i] = distantOuterRings[i].visible;
      distantOuterRings[i].visible = false;
    }
    waterMesh.visible = false;
    motes.visible = false;
    basePlane.visible = false;
    try {
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(reflectionRT);
      renderer.state.buffers.depth.setMask(true);
      renderer.clear();
      renderer.render(scn, mirrorCamera);
    } finally {
      waterMesh.visible = true;
      motes.visible = prevMotes;
      basePlane.visible = prevBase;
      for (let i = 0; i < shaftMeshes.length; i++) shaftMeshes[i].visible = savedShaftVis[i];
      for (let i = 0; i < wisps.length; i++) wisps[i].mesh.visible = savedWispVis[i];
      for (let i = 0; i < distantOuterRings.length; i++) distantOuterRings[i].visible = savedOuterVis[i];
      renderer.xr.enabled = prevXr;
      renderer.shadowMap.autoUpdate = prevShadow;
      renderer.setRenderTarget(prevRT);
      isReflecting = false;
    }
  };
  worldRoot.add(waterMesh);

  // ── 7. Tattered Red Flags on Tall Thin Poles (Glowing Translucent Backlit Lanterns!) ──
  const flagPlacements: Array<{ x: number; y: number; z: number; poleH: number; leanX: number; leanZ: number; yaw: number; phase: number }> = [];
  for (let i = 0; i < n; i += 6) {
    const smp = circuit.samples[i];
    if (smp.isGap) continue;
    const nearStream = Math.abs(smp.position.z - crossing.z) < 42 && Math.abs(smp.position.x) < 40;
    const nearStart = Math.abs(smp.position.z) < 60 && Math.abs(smp.position.x) < 40;
    // Extra dense dramatic flag avenue framing the start line & water crossing!
    if (!nearStream && !nearStart && i % 12 !== 0) continue;

    for (const side of [-1, 1]) {
      const dist = smp.halfWidth + 1.05 + rng() * 0.9;
      const fx = smp.position.x + smp.right.x * side * dist;
      const fz = smp.position.z + smp.right.z * side * dist;
      const fy = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth;
      // Blow flags gently across/down canyon along wind vector (-X, -Z) so backlit red cloth faces camera nicely!
      flagPlacements.push({
        x: fx,
        y: fy,
        z: fz,
        poleH: 5.2 + rng() * 2.1,
        leanX: (rng() - 0.5) * 0.08,
        leanZ: (rng() - 0.5) * 0.08,
        yaw: -0.45 + (rng() - 0.5) * 0.35, // Angled nicely toward wind & low sun!
        phase: rng() * Math.PI * 2,
      });
    }
  }

  // Tall thin weathered iron poles (1 instanced draw call)
  const poleGeo = track(new THREE.CylinderGeometry(0.045, 0.068, 1.0, 6));
  poleGeo.translate(0, 0.5, 0);
  const poleMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x3a2419,
      map: mdxTex.rustedIron,
      roughness: 0.78,
      metalness: 0.55,
    })
  );
  const poleInst = track(new THREE.InstancedMesh(poleGeo, poleMat, flagPlacements.length));

  // Build single batched BufferGeometry of ALL tattered flags with GPU wind wave & backlit translucency!
  const flagSegX = 8;
  const flagSegY = 4;
  const flagW = 3.2;
  const flagH = 1.62;
  const vPerFlag = (flagSegX + 1) * (flagSegY + 1);
  const iPerFlag = flagSegX * flagSegY * 6;
  const totalFlags = flagPlacements.length;

  const fPos = new Float32Array(totalFlags * vPerFlag * 3);
  const fNorm = new Float32Array(totalFlags * vPerFlag * 3);
  const fUv = new Float32Array(totalFlags * vPerFlag * 2);
  const fPhase = new Float32Array(totalFlags * vPerFlag);
  const fAnchor = new Float32Array(totalFlags * vPerFlag * 3);
  const fIdx = new Uint32Array(totalFlags * iPerFlag);

  const dPole = new THREE.Object3D();
  const rotMat = new THREE.Matrix4();
  const localP = new THREE.Vector3();

  for (let fi = 0; fi < totalFlags; fi++) {
    const fp = flagPlacements[fi];
    dPole.position.set(fp.x, fp.y - 0.35, fp.z);
    dPole.rotation.set(fp.leanX, fp.yaw, fp.leanZ);
    dPole.scale.set(1, fp.poleH + 0.35, 1);
    dPole.updateMatrix();
    poleInst.setMatrixAt(fi, dPole.matrix);

    const topX = fp.x + Math.sin(fp.leanZ) * -fp.poleH;
    const topY = fp.y + fp.poleH - 0.12;
    const topZ = fp.z + Math.sin(fp.leanX) * fp.poleH;

    rotMat.makeRotationY(fp.yaw);
    const vBase = fi * vPerFlag;
    for (let y = 0; y <= flagSegY; y++) {
      const v = y / flagSegY;
      for (let x = 0; x <= flagSegX; x++) {
        const u = x / flagSegX;
        const lv = vBase + y * (flagSegX + 1) + x;
        localP.set(u * flagW, (v - 0.5) * flagH - flagH * 0.45, 0).applyMatrix4(rotMat);
        fPos[lv * 3] = topX + localP.x;
        fPos[lv * 3 + 1] = topY + localP.y;
        fPos[lv * 3 + 2] = topZ + localP.z;

        const nTmp = new THREE.Vector3(0, 0, 1).applyMatrix4(rotMat);
        fNorm[lv * 3] = nTmp.x;
        fNorm[lv * 3 + 1] = nTmp.y;
        fNorm[lv * 3 + 2] = nTmp.z;

        fUv[lv * 2] = u;
        fUv[lv * 2 + 1] = v;
        fPhase[lv] = fp.phase;
        fAnchor[lv * 3] = Math.sin(fp.yaw + Math.PI * 0.5);
        fAnchor[lv * 3 + 1] = 0;
        fAnchor[lv * 3 + 2] = Math.cos(fp.yaw + Math.PI * 0.5);
      }
    }

    const iBase = fi * iPerFlag;
    let ptr = 0;
    for (let y = 0; y < flagSegY; y++) {
      for (let x = 0; x < flagSegX; x++) {
        const a = vBase + y * (flagSegX + 1) + x;
        const b = a + 1;
        const c = a + (flagSegX + 1);
        const d = c + 1;
        fIdx[iBase + ptr++] = a;
        fIdx[iBase + ptr++] = b;
        fIdx[iBase + ptr++] = c;
        fIdx[iBase + ptr++] = b;
        fIdx[iBase + ptr++] = d;
        fIdx[iBase + ptr++] = c;
      }
    }
  }
  poleInst.instanceMatrix.needsUpdate = true;
  poleInst.castShadow = !isLight;
  poleInst.computeBoundingSphere();
  worldRoot.add(poleInst);

  const flagGeo = track(new THREE.BufferGeometry());
  flagGeo.setAttribute('position', new THREE.BufferAttribute(fPos, 3));
  flagGeo.setAttribute('normal', new THREE.BufferAttribute(fNorm, 3));
  flagGeo.setAttribute('uv', new THREE.BufferAttribute(fUv, 2));
  flagGeo.setAttribute('aPhase', new THREE.BufferAttribute(fPhase, 1));
  flagGeo.setAttribute('aWaveDir', new THREE.BufferAttribute(fAnchor, 3));
  flagGeo.setIndex(new THREE.BufferAttribute(fIdx, 1));

  // Translucent sun-backlit flag lantern shader (THE ONLY STRONG RED IN THE MAP!)
  const flagMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        tMap: { value: mdxTex.flagAlbedo },
        tAlpha: { value: mdxTex.flagAlpha },
        uTime: sharedUniforms.uTime,
        uSunDir: sharedUniforms.uSunDir,
        uFogColor: { value: new THREE.Color(circuit.config.fogHex ?? 0xd89b65) },
        uFogDensity: { value: circuit.config.fogDensity ?? 0.00108 },
      },
      vertexShader: `
        attribute float aPhase;
        attribute vec3 aWaveDir;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vFold;
        void main() {
          vUv = uv;
          float flutterMask = pow(uv.x, 1.35);
          float waveA = sin(uv.x * 7.8 - uTime * 6.4 + aPhase + uv.y * 1.4);
          float waveB = cos(uv.x * 13.5 - uTime * 10.2 + aPhase * 1.7) * 0.35;
          float disp = (waveA + waveB) * 0.34 * flutterMask;
          vec3 p = position + aWaveDir * disp;
          p.y += sin(uv.x * 5.2 - uTime * 4.8 + aPhase) * 0.10 * flutterMask;

          // Approximate perturbed cloth normal for sunlit shading & translucent folds
          float dWave = cos(uv.x * 7.8 - uTime * 6.4 + aPhase) * 0.55 * flutterMask;
          vNormalW = normalize(normal + vec3(dWave * 0.6, 0.08 * waveB, -dWave * 0.4));
          vFold = waveA;
          vWorldPos = (modelMatrix * vec4(p, 1.0)).xyz;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tMap;
        uniform sampler2D tAlpha;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vFold;
        void main() {
          float alpha = texture2D(tAlpha, vUv).r;
          if (alpha < 0.42) discard;

          // Decode sRGB flag cloth albedo to linear HDR so crimson stays deep & punchy!
          vec3 albedo = pow(max(texture2D(tMap, vUv).rgb, vec3(0.0)), vec3(2.2));
          vec3 N = normalize(gl_FrontFacing ? vNormalW : -vNormalW);
          vec3 L = normalize(uSunDir);
          vec3 V = normalize(cameraPosition - vWorldPos);

          // Rich crimson-red front diffuse + warm canyon bounce fill
          float diff = max(0.0, dot(N, L));
          vec3 col = albedo * (0.28 + diff * 1.05);

          // HERO DETAIL: Translucent crimson red-orange lantern glow when sunlit from behind!
          // Kept under ACESFilmic desaturation knee so flags glow vivid red-orange instead of pale peach.
          float viewThrough = pow(clamp(dot(V, -L), 0.0, 1.0), 1.85);
          float backWrap = clamp(dot(-N, L) * 0.6 + 0.4, 0.0, 1.0);
          float thinEdge = 0.50 + 0.50 * vUv.x + 0.16 * (vFold * 0.5 + 0.5);
          float sss = (0.26 + viewThrough * 0.95) * backWrap * thinEdge;
          vec3 lanternGlow = vec3(1.05, 0.085, 0.012) * sss;
          col += lanternGlow;

          // Match warm canyon dust fog
          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.DoubleSide,
    })
  );
  const flagsMesh = new THREE.Mesh(flagGeo, flagMat);
  flagsMesh.frustumCulled = false;
  worldRoot.add(flagsMesh);

  // ── 8. Volumetric Golden Light Shafts Cutting Through Canyon Gaps + Suspended Dust Motes ──
  const shaftCount = isLight ? 3 : 6;
  const shaftGeo = track(new THREE.PlaneGeometry(34, 128));
  const shaftMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: sharedUniforms.uTime,
        uTex: { value: mdxTex.dustWisp },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform sampler2D uTex;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          // Soft edges across width and top/bottom so zero hard card edges show!
          float across = sin(vUv.x * 3.14159);
          across = pow(max(0.0, across), 2.1);
          float along = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.38, vUv.y);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float viewFade = pow(abs(dot(normalize(vNormalW), V)), 0.75);
          float drift = texture2D(uTex, vec2(vUv.x * 0.9 + uTime * 0.015, vUv.y * 0.8 - uTime * 0.008)).a;
          float beam = across * along * viewFade * (0.48 + 0.52 * drift);
          float distFade = smoothstep(18.0, 52.0, length(cameraPosition - vWorldPos))
                         * (1.0 - smoothstep(260.0, 520.0, length(cameraPosition - vWorldPos)));
          float a = beam * distFade * 0.22;
          if (a < 0.002) discard;
          vec3 gold = vec3(1.0, 0.78, 0.48);
          gl_FragColor = vec4(gold * a, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );

  const shaftMeshes: THREE.Mesh[] = [];
  const shaftSpots = [0.03, 0.07, 0.25, 0.48, 0.72, 0.90];
  for (let i = 0; i < Math.min(shaftCount, shaftSpots.length); i++) {
    const smp = circuit.getSampleAtS(circuit.totalLength * shaftSpots[i]);
    const shaft = new THREE.Mesh(shaftGeo, shaftMat);
    shaft.position.set(smp.position.x + sunDirVec.x * 18, smp.position.y + 38, smp.position.z + sunDirVec.z * 18);
    // Tilt diagonally right along golden sun vector
    shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sunDirVec);
    shaft.rotateY(i * 0.45);
    shaft.renderOrder = 4;
    worldRoot.add(shaft);
    shaftMeshes.push(shaft);
  }

  // Suspended golden canyon dust motes floating everywhere in the air (1 GPU Points draw call!)
  const moteCount = isLight ? 140 : 360;
  const motePos = new Float32Array(moteCount * 3);
  const moteSeed = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i++) {
    motePos[i * 3] = (rng() - 0.5) * 95;
    motePos[i * 3 + 1] = rng() * 28;
    motePos[i * 3 + 2] = (rng() - 0.5) * 95;
    moteSeed[i] = rng();
  }
  const moteGeo = track(new THREE.BufferGeometry());
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeed, 1));
  const moteMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: sharedUniforms.uTime,
        uSunDir: sharedUniforms.uSunDir,
      },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        uniform vec3 uSunDir;
        varying float vAlpha;
        void main() {
          vec3 box = vec3(95.0, 28.0, 95.0);
          vec3 p = position + vec3(uTime * (1.2 + aSeed * 1.4), sin(uTime * 0.4 + aSeed * 20.0) * 1.1, uTime * 0.5);
          vec3 rel = mod(p - cameraPosition + box * 0.5, box) - box * 0.5;
          vec3 wp = cameraPosition + rel;
          vec4 mv = viewMatrix * vec4(wp, 1.0);
          if (mv.z > -1.0) { gl_PointSize = 0.0; gl_Position = vec4(2.0); return; }
          float dist = -mv.z;
          vec3 ray = normalize(mv.xyz);
          vec3 sunV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
          float forward = pow(max(0.0, dot(ray, sunV)), 2.5);
          vAlpha = (0.14 + forward * 0.36) * smoothstep(2.0, 8.0, dist);
          gl_PointSize = clamp((2.4 + aSeed * 2.8) * (150.0 / dist), 1.0, 10.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c);
          if (r > 0.5) discard;
          float a = pow(1.0 - r * 2.0, 1.8) * vAlpha;
          gl_FragColor = vec4(vec3(0.95, 0.72, 0.44), a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.frustumCulled = false;
  worldRoot.add(motes);

  // Low drifting canyon dust wisps hovering just above the packed-dirt floor
  const wispGeo = track(new THREE.PlaneGeometry(24, 9));
  const wispMat = track(
    new THREE.MeshBasicMaterial({
      map: mdxTex.dustWisp,
      color: 0xe3a870,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const wisps: Array<{ mesh: THREE.Mesh; bx: number; by: number; bz: number; speed: number; phase: number }> = [];
  const wispCount = isLight ? 6 : 14;
  for (let i = 0; i < wispCount; i++) {
    const smp = circuit.getSampleAtS((i / wispCount) * circuit.totalLength);
    const m = new THREE.Mesh(wispGeo, wispMat);
    const sideOff = (rng() - 0.5) * smp.halfWidth * 1.4;
    const bx = smp.position.x + smp.right.x * sideOff;
    const by = smp.position.y + 2.6 + rng() * 2.5;
    const bz = smp.position.z + smp.right.z * sideOff;
    m.position.set(bx, by, bz);
    worldRoot.add(m);
    wisps.push({ mesh: m, bx, by, bz, speed: 0.16 + rng() * 0.22, phase: rng() * Math.PI * 2 });
  }

  // ── 9. Brutalist Canyon Race Dressing (Start Gantry, Rusted Chevrons & Warm Fuel Drum Boosts — ZERO Neon!) ──
  const rustMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x7d452b,
      map: mdxTex.rustedIron,
      roughness: 0.78,
      metalness: 0.38,
    })
  );

  // Weathered rusted-iron Start/Finish gantry straddling the canyon path at s=0
  {
    const s0 = circuit.samples[0];
    const gantry = new THREE.Group();
    gantry.position.set(s0.position.x, s0.position.y, s0.position.z);
    gantry.rotation.y = Math.atan2(-s0.tangent.x, -s0.tangent.z);

    const postGeo = track(new THREE.BoxGeometry(0.95, 10.5, 0.95));
    const span = s0.halfWidth + 2.4;
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, rustMat);
      post.position.set(side * span, 5.1, 0);
      post.castShadow = !isLight;
      gantry.add(post);
      registerCollider(s0.position.x + s0.right.x * side * span, s0.position.z + s0.right.z * side * span, 1.0, s0.position.y - 1, s0.position.y + 10.5, 'pillar', true);
    }
    const crossGeo = track(new THREE.BoxGeometry(span * 2 + 2.2, 0.85, 0.85));
    const beam = new THREE.Mesh(crossGeo, rustMat);
    beam.position.set(0, 9.8, 0);
    gantry.add(beam);

    const bannerGeo = track(new THREE.PlaneGeometry(16, 3.8));
    const bannerMat = track(
      new THREE.MeshStandardMaterial({
        map: mdxTex.bannerTex,
        transparent: true,
        alphaTest: 0.35,
        roughness: 0.92,
        side: THREE.DoubleSide,
      })
    );
    const banner = new THREE.Mesh(bannerGeo, bannerMat);
    banner.position.set(0, 7.6, 0);
    gantry.add(banner);
    worldRoot.add(gantry);
  }

  // Batched rusted corner chevron boards framing sharp canyon turns (2 InstancedMeshes instead of ~80 draw calls!)
  const chevGeo = track(new THREE.PlaneGeometry(3.8, 2.8));
  const chevMat = track(new THREE.MeshStandardMaterial({ map: mdxTex.chevronTex, roughness: 0.88, side: THREE.DoubleSide }));
  const chevStickGeo = track(new THREE.CylinderGeometry(0.1, 0.12, 2.0, 5));
  const chevPositions: Array<{ x: number; y: number; z: number; lx: number; lz: number }> = [];
  for (let i = 0; i < n; i += 10) {
    const smp = circuit.samples[i];
    if (Math.abs(smp.curvature) < 0.0055 || smp.isGap) continue;
    const outerSide = smp.curvature > 0 ? -1 : 1;
    const off = smp.halfWidth + 1.8;
    const x = smp.position.x + smp.right.x * outerSide * off;
    const z = smp.position.z + smp.right.z * outerSide * off;
    const y = smp.position.y + Math.sin(smp.bankAngle) * outerSide * smp.halfWidth;
    chevPositions.push({ x, y, z, lx: smp.position.x - smp.tangent.x * 16, lz: smp.position.z - smp.tangent.z * 16 });
  }
  if (chevPositions.length > 0) {
    const chevInst = track(new THREE.InstancedMesh(chevGeo, chevMat, chevPositions.length));
    const stickInst = track(new THREE.InstancedMesh(chevStickGeo, rustMat, chevPositions.length));
    const cDummy = new THREE.Object3D();
    for (let i = 0; i < chevPositions.length; i++) {
      const cp = chevPositions[i];
      cDummy.position.set(cp.x, cp.y + 2.1, cp.z);
      cDummy.lookAt(cp.lx, cp.y + 2.1, cp.lz);
      cDummy.scale.setScalar(1);
      cDummy.updateMatrix();
      chevInst.setMatrixAt(i, cDummy.matrix);
      cDummy.position.set(cp.x, cp.y + 0.9, cp.z);
      cDummy.rotation.set(0, 0, 0);
      cDummy.updateMatrix();
      stickInst.setMatrixAt(i, cDummy.matrix);
    }
    chevInst.instanceMatrix.needsUpdate = true;
    stickInst.instanceMatrix.needsUpdate = true;
    worldRoot.add(chevInst, stickInst);
  }

  // Warm amber-red rusted fuel-drum boost zones matching WorldHandles.boostZones (zero neon!)
  const boostZones: BoostZone[] = [];
  const drumGeo = track(new THREE.CylinderGeometry(0.45, 0.48, 1.25, 10));
  const drumMat = track(new THREE.MeshStandardMaterial({ color: 0xb83618, map: mdxTex.rustedIron, roughness: 0.65, metalness: 0.35 }));
  const emberMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xff9438,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const ringGeo = track(new THREE.RingGeometry(1.4, 2.05, 24));
  ringGeo.rotateX(-Math.PI / 2);

  circuit.config.boostSpots.forEach((bs, idx) => {
    const smp = circuit.getSampleAtS(circuit.totalLength * bs.frac);
    const lat = bs.laneFrac * (smp.halfWidth - 2.6);
    const bx = smp.position.x + smp.right.x * lat;
    const by = smp.position.y + Math.sin(smp.bankAngle) * lat;
    const bz = smp.position.z + smp.right.z * lat;

    const grp = new THREE.Group();
    grp.position.set(bx, by, bz);

    const ring = new THREE.Mesh(ringGeo, emberMat);
    ring.position.y = 0.08;
    grp.add(ring);

    for (const dx of [-0.55, 0.55]) {
      const drum = new THREE.Mesh(drumGeo, drumMat);
      drum.position.set(dx, 0.68, 0);
      drum.castShadow = !isLight;
      grp.add(drum);
    }
    worldRoot.add(grp);
    boostZones.push({ id: `mdx_boost_${idx}`, x: bx, y: by, z: bz, cooldown: 0, mesh: grp });
  });

  // Landmark pin for the shallow water crossing on minimap/blueprint
  landmarks.push({ x: crossing.x, z: crossing.z, kind: 'arch' });

  // Zero-GC frustum culling scratch state inside update()
  const cullFrustum = new THREE.Frustum();
  const cullProjScreen = new THREE.Matrix4();
  const cullTmpSphere = new THREE.Sphere();

  return {
    root: worldRoot,
    disposables,
    backgroundHex: worldBgHex,
    fog: worldFog,
    gantryLightAnchors: [],
    earthGroup: new THREE.Group(),
    flareLights: [],
    boostZones,
    colliders,
    landmarks,
    worldRadius: circuit.worldPlayableRadius,
    resolveSolidCollision,
    update(time: number, cameraPos?: THREE.Vector3, _lodScale?: number, camera?: THREE.Camera) {
      sharedUniforms.uTime.value = time;

      // Keep sky centered on camera so horizon never shifts
      if (cameraPos) {
        skyMesh.position.copy(cameraPos);
      }

      const hasCam = Boolean(camera);
      if (camera) {
        cullProjScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        cullFrustum.setFromProjectionMatrix(cullProjScreen);
      }

      // Frustum-cull spatial boulder quadrants
      for (let i = 0; i < boulderQuadGroups.length; i++) {
        const bq = boulderQuadGroups[i];
        bq.grp.visible = !hasCam || cullFrustum.intersectsSphere(bq.sphere);
      }

      // Frustum & distance-cull giant additive light shafts (prevents screen-filling overdraw!)
      for (let i = 0; i < shaftMeshes.length; i++) {
        const s = shaftMeshes[i];
        let vis = true;
        if (cameraPos) {
          const dSq = s.position.distanceToSquared(cameraPos);
          vis = dSq < 250 * 250;
        }
        if (vis && hasCam) {
          cullTmpSphere.center.copy(s.position);
          cullTmpSphere.radius = 68;
          vis = cullFrustum.intersectsSphere(cullTmpSphere);
        }
        s.visible = vis;
      }

      // Gently drift & cull low canyon dust wisps
      for (let i = 0; i < wisps.length; i++) {
        const w = wisps[i];
        const dSq = cameraPos ? w.mesh.position.distanceToSquared(cameraPos) : 0;
        const vis = !cameraPos || dSq < 185 * 185;
        w.mesh.visible = vis;
        if (vis) {
          w.mesh.position.x = w.bx + Math.sin(time * w.speed + w.phase) * 5.2;
          w.mesh.position.y = w.by + Math.cos(time * w.speed * 0.7 + w.phase) * 0.45;
          if (cameraPos) {
            w.mesh.lookAt(cameraPos.x, w.mesh.position.y, cameraPos.z);
          }
        }
      }
      for (let i = 0; i < boostZones.length; i++) {
        const bz = boostZones[i];
        bz.mesh.visible = bz.cooldown <= 0;
        if (bz.mesh.visible) {
          bz.mesh.rotation.y = time * 1.4 + i;
        }
      }
    },
    getStats() {
      return {
        culledFrustum: 0,
        culledOcclusion: 0,
        impostorCount: 0,
        quantBytesSaved: 0,
        batchedCount: totalFlags + boulderLists[0].length + boulderLists[1].length + boulderLists[2].length,
      };
    },
    dispose() {
      scene.remove(worldRoot);
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
    },
  };
}
