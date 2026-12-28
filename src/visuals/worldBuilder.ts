import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CraterCircuit, EARTH_DIRECTION, TRACK_SCALE } from '../track/circuit';
import { wrapAnglePi } from '../game/types';
import {
  createHeightGridGroundQuery,
  createRoadRibbonGroundQuery,
  createWorldGroundSampler,
  type GroundSamplerFn,
} from '../track/meshRaycaster';
import { quantizeGeometryAttributes } from './meshQuantize';
import { buildFrontierWorld } from './frontierWorldBuilder';
import { buildMdxWorld } from './mdxWorldBuilder';
import { buildSectorLandmarks } from './sectorLandmarks';
import { TerrainOcclusionCuller } from './occlusionCuller';
import { getWorldSssProfile, SSS_GLSL_HELPERS } from './subsurfaceScattering';
import type { ProceduralTexturePack } from './textures';
import type { LunarTerrainBuffers, MdxFloorBuffers } from './terrainBuffers';

export interface BoostZone {
  id: string;
  x: number;
  y: number;
  z: number;
  cooldown: number;
  mesh: THREE.Group;
}

export interface WorldCollider {
  x: number;
  z: number;
  r: number;
  baseY: number;
  topY: number;
  kind: 'structure' | 'rock' | 'pillar' | 'spire';
}

export interface WorldLandmarkPin {
  x: number;
  z: number;
  kind: 'dome' | 'tower' | 'crane' | 'lander' | 'reactor' | 'arch' | 'shed' | 'spire';
}

export interface SolidCollisionResult {
  hit: boolean;
  nx: number;
  nz: number;
  push: number;
  kind: string;
}

export interface BuildWorldOptions {
  /** If false, returns worldRoot detached so caller can compile/warm offscreen before adding to scene. */
  attachToScene?: boolean;
  /** Precomputed terrain vertex buffers from geometryGenWorker.ts (lunar/mars/europa). */
  precomputedTerrain?: LunarTerrainBuffers | null;
  /** Precomputed canyon floor buffers from geometryGenWorker.ts (mdx). */
  precomputedMdxFloor?: MdxFloorBuffers | null;
  /** Optional main-thread yield hook so lunar world building slices work under ~8 ms. */
  yieldToMain?: () => Promise<void>;
  /** Optional abort signal to cancel offscreen world construction cleanly. */
  signal?: AbortSignal;
}

export interface WorldHandles {
  root?: THREE.Group;
  disposables?: Array<{ dispose: () => void }>;
  backgroundHex?: number;
  fog?: { hex: number; density: number } | null;
  gantryLightAnchors?: Array<{ x: number; y: number; z: number }>;
  earthGroup: THREE.Group;
  flareLights: THREE.Mesh[];
  boostZones: BoostZone[];
  colliders: WorldCollider[];
  landmarks: WorldLandmarkPin[];
  worldRadius: number;
  resolveSolidCollision: (
    x: number,
    y: number,
    z: number,
    radius: number,
    out: SolidCollisionResult
  ) => boolean;
  sampleGround?: GroundSamplerFn;
  update: (time: number, cameraPos?: THREE.Vector3, lodScale?: number, camera?: THREE.Camera) => void;
  isPointOccluded?: (camPos: THREE.Vector3, targetPos: THREE.Vector3, radius: number) => boolean;
  isOccluded?: (camPos: THREE.Vector3, x: number, y: number, z: number, radius: number) => boolean;
  setCameraFrustum?: (frustum: THREE.Frustum | null) => void;
  setExploreMode?: (enabled: boolean) => void;
  setFrameBoost?: (mode: 'off' | 'balanced' | 'turbo' | 'max') => void;
  setCountdownLights?: (countdownValue: number, racing: boolean) => void;
  getStats?: () => {
    culledFrustum: number;
    culledOcclusion: number;
    impostorCount: number;
    quantBytesSaved: number;
    batchedCount: number;
  };
  dispose: () => void;
}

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

export async function buildLunarWorld(
  scene: THREE.Scene,
  circuit: CraterCircuit,
  textures: ProceduralTexturePack,
  isSoftwareGl: boolean,
  options?: BuildWorldOptions
): Promise<WorldHandles> {
  if (circuit.config.environment === 'frontier') {
    return buildFrontierWorld(scene, circuit, textures, isSoftwareGl, options);
  }
  if (circuit.config.environment === 'mdx') {
    return buildMdxWorld(scene, circuit, textures, isSoftwareGl, options);
  }
  const disposables: Array<{ dispose: () => void }> = [];
  const worldRoot = new THREE.Group();
  worldRoot.name = `lunar_world_${circuit.mapId}`;
  if (options?.attachToScene !== false) {
    scene.add(worldRoot);
  }
  let sliceStart = performance.now();
  const abortAndDispose = (): never => {
    scene.remove(worldRoot);
    for (let i = 0; i < disposables.length; i++) {
      try {
        disposables[i].dispose();
      } catch {
        // Ignore already-disposed items
      }
    }
    throw new DOMException('World build cancelled', 'AbortError');
  };
  const maybeYield = async (force = false): Promise<void> => {
    if (options?.signal?.aborted) abortAndDispose();
    if (!options?.yieldToMain) return;
    if (force || performance.now() - sliceStart >= 6) {
      await options.yieldToMain();
      if (options?.signal?.aborted) abortAndDispose();
      sliceStart = performance.now();
    }
  };

  // ── Solid World Collider Spatial Grid (O(1) zero-GC lookup across all structures, rocks & spires) ──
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
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(r) || r <= 0.15) return;
    // Never place a solid blocker onto the drivable racing surface or starting grid!
    const q = circuit.querySurface(x, z);
    const minClear = q.halfWidth + (allowNearRoad ? 4.5 : 8.5);
    if (Math.abs(q.lateralOffset) < minClear + r * 0.35 && topY > q.groundY + 0.35 && baseY < q.groundY + 3.2) {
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
          // Vertical clearance check so cars fly over low boulders & pass cleanly under gantries/arches!
          if (y + 2.1 < c.baseY || y > c.topY) continue;
          const dx = x - c.x;
          const dz = z - c.z;
          const minDist = radius + c.r;
          const distSq = dx * dx + dz * dz;
          if (distSq >= minDist * minDist) continue;
          const dist = Math.sqrt(distSq);
          const push = minDist - dist;
          if (push > bestPush) {
            bestPush = push;
            out.hit = true;
            if (dist > 1e-4) {
              out.nx = dx / dist;
              out.nz = dz / dist;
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
  const pal = circuit.config.palette;
  const worldEnv = circuit.config.environment;
  const isMars = worldEnv === 'mars';
  const isEuropa = worldEnv === 'europa';
  const dustSettleRgb: [number, number, number] = isMars
    ? [0.34, 0.14, 0.06]
    : isEuropa
      ? [0.46, 0.64, 0.80]
      : [0.14, 0.125, 0.10];
  const dustSettleVec = new THREE.Vector3(dustSettleRgb[0], dustSettleRgb[1], dustSettleRgb[2]);
  const trackGeom = <T extends { dispose: () => void }>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends { dispose: () => void }>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposables.push(t);
    return t;
  };
  const trackInst = <T extends THREE.InstancedMesh>(inst: T): T => {
    disposables.push(inst);
    return inst;
  };

  let quantBytesSaved = 0;
  let batchedCount = 0;
  let culledFrustumCount = 0;
  let culledOcclusionCount = 0;
  let lastBeaconUpdate = -1;
  const worldStats = {
    culledFrustum: 0,
    culledOcclusion: 0,
    impostorCount: 0,
    quantBytesSaved: 0,
    batchedCount: 0,
  };

  const quantizeTracked = (geo: THREE.BufferGeometry): THREE.BufferGeometry => {
    quantBytesSaved += quantizeGeometryAttributes(geo);
    return geo;
  };

  const remapUvToTrimBand = (geo: THREE.BufferGeometry, bandIndex: number): THREE.BufferGeometry => {
    const uv = geo.attributes.uv;
    if (!(uv instanceof THREE.BufferAttribute) || !(uv.array instanceof Float32Array)) return geo;
    const vMin = bandIndex / 8 + 0.008;
    const vSpan = 1 / 8 - 0.016;
    for (let i = 0; i < uv.count; i++) {
      const clampedV = Math.max(0, Math.min(1, uv.getY(i)));
      uv.setY(i, vMin + clampedV * vSpan);
    }
    uv.needsUpdate = true;
    return geo;
  };

  const toFloat32MergeClone = (geom: THREE.BufferGeometry): THREE.BufferGeometry => {
    const src = geom.index ? geom.toNonIndexed() : geom.clone();
    for (const attrName of ['position', 'normal', 'uv'] as const) {
      const attr = src.attributes[attrName];
      if (!attr) continue;
      if (!(attr instanceof THREE.BufferAttribute) || !(attr.array instanceof Float32Array)) {
        const itemSize = attr.itemSize;
        const out = new Float32Array(attr.count * itemSize);
        for (let k = 0; k < attr.count; k++) {
          out[k * itemSize] = attr.getX(k);
          if (itemSize > 1) out[k * itemSize + 1] = attr.getY(k);
          if (itemSize > 2) out[k * itemSize + 2] = attr.getZ(k);
        }
        src.setAttribute(attrName, new THREE.BufferAttribute(out, itemSize));
      }
    }
    // Normalize strictly to position/normal/uv Float32 so mergeGeometries never mismatches
    for (const key of Object.keys(src.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        src.deleteAttribute(key);
      }
    }
    return src;
  };

  // Safe static draw-call batcher: merges direct Mesh children sharing exact material & attributes into 1 draw call
  const mergeGroupStaticMeshes = (
    group: THREE.Group,
    targetMat: THREE.Material,
    castShadow: boolean,
    receiveShadow = false
  ) => {
    const candidates: THREE.Mesh[] = [];
    for (let i = 0; i < group.children.length; i++) {
      const ch = group.children[i];
      if (
        ch instanceof THREE.Mesh &&
        !(ch instanceof THREE.InstancedMesh) &&
        ch.material === targetMat &&
        ch.geometry.attributes.position
      ) {
        candidates.push(ch);
      }
    }
    if (candidates.length < 2) return;
    const clones: THREE.BufferGeometry[] = [];
    const kept: THREE.Mesh[] = [];
    for (let i = 0; i < candidates.length; i++) {
      const m = candidates[i];
      if (!m.geometry.attributes.normal || !m.geometry.attributes.uv) continue;
      m.updateMatrix();
      const src = toFloat32MergeClone(m.geometry);
      src.applyMatrix4(m.matrix);
      clones.push(src);
      kept.push(m);
    }
    if (clones.length < 2) {
      for (let i = 0; i < clones.length; i++) clones[i].dispose();
      return;
    }
    const merged = mergeGeometries(clones, false);
    for (let i = 0; i < clones.length; i++) clones[i].dispose();
    if (!merged) return;
    for (let i = 0; i < kept.length; i++) {
      group.remove(kept[i]);
    }
    quantizeTracked(merged);
    trackGeom(merged);
    const batchMesh = new THREE.Mesh(merged, targetMat);
    batchMesh.castShadow = castShadow;
    batchMesh.receiveShadow = receiveShadow;
    group.add(batchMesh);
    batchedCount += kept.length - 1;
  };

  // Deep static subtree batcher: collapses entire landmark hierarchies (gantries, cranes, domes, sheds, towers, landers)
  // down to 1 draw call per opaque non-shader material while leaving animated/transparent children untouched!
  const batchSubtreeStaticMeshes = (root: THREE.Object3D, excluded: Set<THREE.Object3D>) => {
    if (excluded.has(root) || !(root instanceof THREE.Group)) return;
    root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const relMat = new THREE.Matrix4();
    const byMat = new Map<THREE.Material, THREE.Mesh[]>();

    const visit = (node: THREE.Object3D) => {
      if (excluded.has(node)) return;
      if (
        node instanceof THREE.Mesh &&
        !(node instanceof THREE.InstancedMesh) &&
        !Array.isArray(node.material) &&
        node.material &&
        !(node.material instanceof THREE.ShaderMaterial) &&
        !node.material.transparent &&
        node.geometry.attributes.position &&
        node.geometry.attributes.normal &&
        node.geometry.attributes.uv &&
        node.children.length === 0
      ) {
        const list = byMat.get(node.material);
        if (list) list.push(node);
        else byMat.set(node.material, [node]);
        return;
      }
      for (let i = 0; i < node.children.length; i++) {
        visit(node.children[i]);
      }
    };
    visit(root);

    byMat.forEach((meshes, mat) => {
      if (meshes.length < 2) return;
      const clones: THREE.BufferGeometry[] = [];
      for (let i = 0; i < meshes.length; i++) {
        const m = meshes[i];
        relMat.multiplyMatrices(invRoot, m.matrixWorld);
        const src = toFloat32MergeClone(m.geometry);
        src.applyMatrix4(relMat);
        clones.push(src);
      }
      const merged = mergeGeometries(clones, false);
      for (let i = 0; i < clones.length; i++) clones[i].dispose();
      if (!merged) return;
      let anyCast = false;
      let anyRecv = false;
      for (let i = 0; i < meshes.length; i++) {
        if (meshes[i].castShadow) anyCast = true;
        if (meshes[i].receiveShadow) anyRecv = true;
        meshes[i].parent?.remove(meshes[i]);
      }
      quantizeTracked(merged);
      trackGeom(merged);
      const batch = new THREE.Mesh(merged, mat);
      batch.castShadow = anyCast;
      batch.receiveShadow = anyRecv;
      root.add(batch);
      batchedCount += meshes.length - 1;
    });
  };

  // Helper for crisp procedural CanvasTextures owned by worldBuilder (disposed in world.dispose())
  const makeWorldTexture = (
    w: number,
    h: number,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
    isSrgb = true,
    repeatX = 1,
    repeatY = 1
  ): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    draw(ctx, w, h);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.wrapT = repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = isSoftwareGl ? 1 : 4;
    return trackTex(tex);
  };

  // Local procedural textures for track readability & wasteland landmarks
  const chevronTex = makeWorldTexture(256, 256, (ctx, w, h) => {
    const r = mulberry32(9901);
    ctx.fillStyle = '#0d0a08';
    ctx.fillRect(0, 0, w, h);
    // Bold brutalist cadmium yellow double chevron pointing RIGHT (+X)
    ctx.fillStyle = '#f2c200';
    for (const ox of [-26, 98]) {
      ctx.beginPath();
      ctx.moveTo(ox, 16);
      ctx.lineTo(ox + 72, 16);
      ctx.lineTo(ox + 150, h * 0.5);
      ctx.lineTo(ox + 72, h - 16);
      ctx.lineTo(ox, h - 16);
      ctx.lineTo(ox + 78, h * 0.5);
      ctx.closePath();
      ctx.fill();
    }
    // Bone stencil edge trim & rivets
    ctx.strokeStyle = '#efe6d4';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, w - 12, h - 12);
    // Rust chips & regolith dust grime
    for (let i = 0; i < 420; i++) {
      const px = r() * w;
      const py = r() * h;
      const sz = 2 + r() * 8;
      ctx.fillStyle = r() > 0.45 ? 'rgba(13,10,8,0.34)' : 'rgba(199,91,33,0.28)';
      ctx.fillRect(px, py, sz, sz * 0.7);
    }
    // Dust fade along bottom
    const dg = ctx.createLinearGradient(0, h * 0.65, 0, h);
    dg.addColorStop(0, 'rgba(165,152,130,0)');
    dg.addColorStop(1, 'rgba(165,152,130,0.42)');
    ctx.fillStyle = dg;
    ctx.fillRect(0, h * 0.65, w, h * 0.35);
  });

  const hazardStripeTex = makeWorldTexture(
    256,
    128,
    (ctx, w, h) => {
      const r = mulberry32(6611);
      ctx.fillStyle = '#3f3831';
      ctx.fillRect(0, 0, w, h);
      // Lower dark weathered basalt-concrete base (never pale grey glare!)
      ctx.fillStyle = '#2a2520';
      ctx.fillRect(0, h * 0.48, w, h * 0.52);
      // Top diagonal cadmium / obsidian hazard band
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h * 0.5);
      ctx.clip();
      ctx.fillStyle = '#0d0a08';
      ctx.fillRect(0, 0, w, h * 0.5);
      ctx.fillStyle = '#dfae00';
      for (let x = -h; x < w + h; x += 44) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 22, 0);
        ctx.lineTo(x - 16, h * 0.5);
        ctx.lineTo(x - 38, h * 0.5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      // Scratches, rust streaks & lunar grit
      for (let i = 0; i < 650; i++) {
        const px = r() * w;
        const py = r() * h;
        ctx.fillStyle =
          r() > 0.55
            ? 'rgba(199,91,33,0.28)'
            : r() > 0.25
              ? 'rgba(13,10,8,0.34)'
              : 'rgba(220,206,184,0.12)';
        ctx.fillRect(px, py, 2 + r() * 6, 1 + r() * 4);
      }
    },
    true,
    1,
    1
  );

  const checkeredBannerTex = makeWorldTexture(512, 128, (ctx, w, h) => {
    const r = mulberry32(4242);
    ctx.clearRect(0, 0, w, h);
    const cols = 16;
    const rows = 4;
    const cw = w / cols;
    const ch = h / rows;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const isBone = (x + y) % 2 === 0;
        ctx.fillStyle = isBone ? '#dfd4be' : '#120e0b';
        ctx.fillRect(x * cw, y * ch, cw + 0.5, ch + 0.5);
      }
    }
    // Scorched rust border top & bottom
    ctx.fillStyle = '#c75b21';
    ctx.fillRect(0, 0, w, 7);
    // Oil stains & dust streaks
    for (let i = 0; i < 240; i++) {
      ctx.fillStyle = r() > 0.45 ? 'rgba(13,10,8,0.22)' : 'rgba(199,91,33,0.18)';
      ctx.fillRect(r() * w, r() * h, 4 + r() * 14, 3 + r() * 8);
    }
    // Tattered jagged bottom edge cuts
    ctx.globalCompositeOperation = 'destination-out';
    for (let x = 0; x < w; x += 14) {
      const cutH = 6 + r() * 44;
      ctx.beginPath();
      ctx.moveTo(x - 3, h);
      ctx.lineTo(x + 4 + r() * 8, h - cutH);
      ctx.lineTo(x + 15, h);
      ctx.closePath();
      ctx.fill();
    }
    // Bullet/debris rips
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.arc(30 + r() * (w - 60), 22 + r() * (h - 50), 3 + r() * 8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  });

  // Normalized grazing lunar sun direction sourced from active map config
  const sunDirVec = new THREE.Vector3(
    circuit.config.sunOffset.x,
    circuit.config.sunOffset.y,
    circuit.config.sunOffset.z
  ).normalize();

  // Reusable zero-GC scratch objects shared inside world.update() & helpers
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const cullFrustum = new THREE.Frustum();
  const cullProjScreen = new THREE.Matrix4();
  const cullSphere = new THREE.Sphere();
  const cullWorldTmp = new THREE.Vector3();
  const earthDirVec = new THREE.Vector3(EARTH_DIRECTION.x, EARTH_DIRECTION.y, EARTH_DIRECTION.z).normalize();
  interface CullableObject {
    obj: THREE.Object3D;
    wx: number;
    wy: number;
    wz: number;
    radius: number;
    maxDist: number;
    shadowGuard: boolean;
  }
  const cullableLandmarks: CullableObject[] = [];
  const registerLandmarkCull = (
    obj: THREE.Object3D,
    wx: number,
    wy: number,
    wz: number,
    radius: number,
    maxDist = 1100,
    shadowGuard = true
  ) => {
    obj.frustumCulled = true;
    cullableLandmarks.push({ obj, wx, wy, wz, radius, maxDist, shadowGuard });
  };
  const lwSharedUniforms = {
    uLwSunDir: { value: sunDirVec.clone() },
    uLwEarthDir: { value: earthDirVec.clone() },
  };

  // Shared CSM-safe Lunar Weathering Hook (Upward dust settling + fwidth Edge Wear + Dual-Tone Fresnel Rimlight!)
  const applyLunarWeathering = (
    mat: THREE.MeshStandardMaterial,
    opts: {
      tag: string;
      dustAmt: number;
      edgeAmt: number;
      rimStrength: number;
      withRockLod?: boolean;
    },
    lodUniforms?: {
      uLodCamPos: { value: THREE.Vector3 };
      uLodNear: { value: number };
      uLodFar: { value: number };
    }
  ) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uLwSunDir = lwSharedUniforms.uLwSunDir;
      shader.uniforms.uLwEarthDir = lwSharedUniforms.uLwEarthDir;
      shader.uniforms.uLwDustAmt = { value: opts.dustAmt };
      shader.uniforms.uLwEdgeAmt = { value: opts.edgeAmt };
      shader.uniforms.uLwRimStr = { value: opts.rimStrength };
      shader.uniforms.uLwDustCol = { value: dustSettleVec };
      if (opts.withRockLod && lodUniforms) {
        shader.uniforms.uLodCamPos = lodUniforms.uLodCamPos;
        shader.uniforms.uLodNear = lodUniforms.uLodNear;
        shader.uniforms.uLodFar = lodUniforms.uLodFar;
      }

      const lodVertDecl = opts.withRockLod ? 'varying float vRockCamDist;\nuniform vec3 uLodCamPos;\n' : '';
      const lodVertBody = opts.withRockLod ? 'vRockCamDist = distance(lwWp.xyz, uLodCamPos);\n' : '';
      const lodFragDecl = opts.withRockLod ? 'varying float vRockCamDist;\nuniform float uLodNear;\nuniform float uLodFar;\n' : '';
      const lodFragClip = opts.withRockLod
        ? `if (vRockCamDist > uLodNear) {
            float lodFade = 1.0 - smoothstep(uLodNear, uLodFar, vRockCamDist);
            float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            if (lodFade < dither) discard;
          }`
        : '';

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vLwPosW;
          varying vec3 vLwNormW;
          ${lodVertDecl}`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 lwWp = vec4(transformed, 1.0);
          vec3 lwObjN = objectNormal;
          #ifdef USE_INSTANCING
            lwWp = instanceMatrix * lwWp;
            lwObjN = mat3(instanceMatrix) * lwObjN;
          #endif
          lwWp = modelMatrix * lwWp;
          vLwPosW = lwWp.xyz;
          vLwNormW = normalize(mat3(modelMatrix) * lwObjN);
          ${lodVertBody}`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uLwSunDir;
          uniform vec3 uLwEarthDir;
          uniform float uLwDustAmt;
          uniform float uLwEdgeAmt;
          uniform float uLwRimStr;
          uniform vec3 uLwDustCol;
          varying vec3 vLwPosW;
          varying vec3 vLwNormW;
          ${lodFragDecl}
          float lwHash(vec3 p) {
            p = fract(p * vec3(443.897, 441.423, 437.195));
            p += dot(p, p.yzx + 19.19);
            return fract((p.x + p.y) * p.z);
          }`
        )
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          ${lodFragClip}`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec3 lwNW = normalize(vLwNormW);
          float lwChip = lwHash(floor(vLwPosW * 4.5));
          // Upward-facing world dust / frost settling on ledges, rock tops & girders
          float lwUpDust = smoothstep(0.32, 0.90, lwNW.y) * (0.65 + 0.35 * lwHash(floor(vLwPosW * 1.1))) * uLwDustAmt;
          diffuseColor.rgb = mix(diffuseColor.rgb, uLwDustCol, clamp(lwUpDust, 0.0, 0.52));
          // Derivative edge wear exposing raw brushed gunmetal steel along sharp structural creases
          float lwEdgeRaw = length(dFdx(lwNW)) + length(dFdy(lwNW));
          float lwEdgeMask = smoothstep(0.11, 0.42, lwEdgeRaw) * smoothstep(0.28, 0.78, lwChip) * uLwEdgeAmt;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.37, 0.41), clamp(lwEdgeMask, 0.0, 0.82));`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.97, clamp(lwUpDust * 0.85, 0.0, 0.65));
          roughnessFactor = mix(roughnessFactor, 0.34, clamp(lwEdgeMask, 0.0, 0.82));`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
          metalnessFactor = mix(metalnessFactor, 0.06, clamp(lwUpDust * 0.85, 0.0, 0.65));
          metalnessFactor = mix(metalnessFactor, 0.84, clamp(lwEdgeMask, 0.0, 0.82));`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 lwViewW = normalize(cameraPosition - vLwPosW);
          float lwFres = pow(max(0.0, 1.0 - clamp(dot(lwNW, lwViewW), 0.0, 1.0)), 3.2);
          float lwSunRim = smoothstep(-0.18, 0.72, dot(lwNW, normalize(uLwSunDir)));
          float lwEarthRim = smoothstep(-0.22, 0.70, dot(lwNW, normalize(uLwEarthDir)));
          vec3 lwRimCol = vec3(0.95, 0.76, 0.46) * lwSunRim + vec3(0.22, 0.48, 0.88) * lwEarthRim * 0.85;
          totalEmissiveRadiance += lwRimCol * lwFres * uLwRimStr;`
        );
    };
    // Share compiled GLSL programs across all weathered materials (only std vs lod differ!)
    mat.customProgramCacheKey = () => `lunar-weather-${opts.withRockLod ? 'lod' : 'std'}-v2`;
  };

  // ── 1. Environment-Specific Sky Dome (Lunar Vacuum | Mars Dust Sky | Europa Cryo Sky) ──
  // Keep FogExp2 active with density 0 on lunar maps (visually identical to fog=null: exp(0)=1)
  // so switching Moon <-> Mars <-> Europa <-> MDX never toggles USE_FOG and recompiles all shaders!
  const worldBgHex = isMars ? (circuit.config.fogHex ?? 0x9e5633) : isEuropa ? 0x051020 : 0x000000;
  const worldFog = isMars
    ? { hex: circuit.config.fogHex ?? 0x9e5633, density: circuit.config.fogDensity ?? 0.00056 }
    : isEuropa
      ? { hex: circuit.config.fogHex ?? 0x0b1f38, density: circuit.config.fogDensity ?? 0.00034 }
      : { hex: 0x000000, density: 0.0 };
  if (options?.attachToScene !== false) {
    scene.background = new THREE.Color(worldBgHex);
    scene.fog = new THREE.FogExp2(worldFog.hex, worldFog.density);
  }

  const skyDomeGeo = trackGeom(new THREE.SphereGeometry(36000, isSoftwareGl ? 24 : 48, isSoftwareGl ? 14 : 32));
  const skyDomeFrag = isMars
    ? `
        uniform vec3 uSunDir;
        uniform vec3 uSkyTint;
        varying vec3 vDir;
        float mHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float mNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(mHash(i),mHash(i+vec2(1,0)),f.x),mix(mHash(i+vec2(0,1)),mHash(i+vec2(1,1)),f.x),f.y);}
        float mFbm(vec2 p){float v=mNoise(p)*0.55;p=mat2(0.8,-0.6,0.6,0.8)*p*2.08+3.1;v+=mNoise(p)*0.30;p=mat2(0.8,0.6,-0.6,0.8)*p*2.14-1.7;return v+mNoise(p)*0.15;}
        void main() {
          vec3 d = normalize(vDir);
          vec3 L = normalize(uSunDir);
          float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
          float elev = max(0.0, d.y);
          float sunDot = max(0.0, dot(d, L));
          float sunSide = smoothstep(-0.4, 0.85, dot(d, L));
          // Authentic Martian Rayleigh/Mie sky: dusky plum-indigo anti-solar zenith -> apricot-butterscotch horizon
          vec3 horizonCol = vec3(0.90, 0.45, 0.21);
          vec3 midCol = vec3(0.50, 0.23, 0.12);
          vec3 zenithCol = mix(vec3(0.11, 0.068, 0.088), vec3(0.19, 0.095, 0.060), sunSide);
          vec3 col = mix(horizonCol, midCol, smoothstep(0.0, 0.28, elev));
          col = mix(col, zenithCol, smoothstep(0.20, 0.88, elev));
          // High-altitude Martian dust & water-ice cirrus wisps with sun self-shadow
          if (d.y > 0.025) {
            vec2 cuv = d.xz / (d.y + 0.20);
            float cn = mFbm(cuv * vec2(1.35, 2.2) + vec2(2.4, -1.1));
            float cd = smoothstep(0.47, 0.78, cn) * smoothstep(0.025, 0.18, d.y) * 0.34;
            float lit = 1.0 - smoothstep(0.42, 0.76, mFbm(cuv * vec2(1.35, 2.2) + L.xz * 0.18 + vec2(2.4, -1.1)));
            col = mix(col, mix(vec3(0.52, 0.28, 0.20), vec3(1.06, 0.68, 0.42), lit), cd);
          }
          // Subtle horizontal blowing dust storm strata near horizon
          float band = 0.5 + 0.5 * sin(d.y * 28.0 + d.x * 4.5 + cos(d.z * 3.8) * 1.6);
          col += vec3(0.16, 0.075, 0.032) * exp(-elev * 7.5) * band;
          // Authentic Curiosity/Perseverance pale slate-blue Mie forward-scatter solar aureole!
          float g = 0.80;
          float mieBlue = (1.0 - g*g) / (4.0 * 3.14159 * pow(max(0.06, 1.0 + g*g - 2.0*g*dot(d, L)), 1.5));
          col += vec3(0.34, 0.48, 0.76) * min(mieBlue * 0.48, 1.45);
          col += vec3(1.0, 0.88, 0.78) * pow(sunDot, 72.0) * 0.85;
          // Below-horizon dust bounce + anti-banding dither
          col = mix(vec3(0.34, 0.14, 0.07), col, smoothstep(0.36, 0.52, h));
          col += (mHash(gl_FragCoord.xy) - 0.5) * 0.004;
          gl_FragColor = vec4(col, 1.0);
        }
      `
    : isEuropa
      ? `
        uniform vec3 uSunDir;
        uniform vec3 uSkyTint;
        varying vec3 vDir;
        float eHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float eNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(eHash(i),eHash(i+vec2(1,0)),f.x),mix(eHash(i+vec2(0,1)),eHash(i+vec2(1,1)),f.x),f.y);}
        void main() {
          vec3 d = normalize(vDir);
          float elev = clamp(d.y, -0.2, 1.0);
          // Deep arctic sapphire zenith fading into luminous icy-cyan cryo horizon veil
          vec3 zenithCol = vec3(0.003, 0.011, 0.032);
          vec3 midCol = vec3(0.015, 0.048, 0.112);
          vec3 horCol = vec3(0.088, 0.225, 0.38);
          vec3 col = mix(horCol, midCol, smoothstep(0.0, 0.24, max(0.0, elev)));
          col = mix(col, zenithCol, smoothstep(0.18, 0.78, max(0.0, elev)));
          // Multi-layered shimmering Jovian-magnetosphere aurora curtains (cyan/teal -> violet crown!)
          float aurLat = dot(d, normalize(vec3(-0.32, 0.88, 0.35)));
          float aurMask = exp(-(aurLat * aurLat) * 24.0) * smoothstep(0.03, 0.32, elev);
          float n1 = eNoise(vec2(atan(d.z, d.x) * 4.5, elev * 6.0));
          float n2 = eNoise(vec2(atan(d.z, d.x) * 11.0 - 2.1, elev * 14.0 + 1.4));
          float curtain = smoothstep(0.32, 0.82, n1 * 0.65 + n2 * 0.35);
          col += vec3(0.04, 0.28, 0.42) * aurMask * curtain * 0.85;
          col += vec3(0.22, 0.08, 0.36) * aurMask * curtain * smoothstep(0.34, 0.76, elev) * 0.55;
          // Crisp spectral diamond star dust
          if (elev > 0.02) {
            float st = eHash(floor(vec2(atan(d.z, d.x) * 190.0, elev * 190.0)));
            col += vec3(0.75, 0.90, 1.25) * smoothstep(0.992, 0.999, st) * 0.65;
          }
          // Crisp cool solar corona scatter + anti-banding dither
          float sunDot = max(0.0, dot(d, normalize(uSunDir)));
          col += vec3(0.20, 0.38, 0.60) * pow(sunDot, 18.0) * 0.42;
          col += (eHash(gl_FragCoord.xy) - 0.5) * 0.003;
          gl_FragColor = vec4(col, 1.0);
        }
      `
      : isSoftwareGl
        ? `
        uniform vec3 uSunDir;
        uniform vec3 uSkyTint;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 col = vec3(0.001, 0.0012, 0.0022);
          // Zero-loop analytical Milky Way band for fast integrated/software GPU rendering
          float galLat = dot(d, normalize(vec3(0.42, 0.78, 0.46)));
          float bandMask = exp(-(galLat * galLat) * 24.0);
          float coreGlow = pow(max(0.0, dot(d, normalize(vec3(-0.56, 0.48, -0.68)))), 5.0);
          float aboveHor = smoothstep(-0.18, 0.08, d.y);
          col += uSkyTint * 0.85 * bandMask * (0.65 + coreGlow * 0.45);
          col += vec3(0.085, 0.064, 0.044) * bandMask * coreGlow * 0.35;
          col *= (0.35 + 0.65 * aboveHor);
          float sunDot = max(0.0, dot(d, normalize(uSunDir)));
          col += vec3(0.032, 0.024, 0.015) * pow(sunDot, 22.0);
          gl_FragColor = vec4(col, 1.0);
        }
      `
        : `
        uniform vec3 uSunDir;
        uniform vec3 uSkyTint;
        varying vec3 vDir;

        float skyHash(vec3 p) {
          p = fract(p * vec3(443.8975, 397.2973, 491.1871));
          p += dot(p.zxy, p.yxz + 19.19);
          return fract(p.x * p.y * p.z);
        }

        float skyNoise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n000 = skyHash(i + vec3(0.0, 0.0, 0.0));
          float n100 = skyHash(i + vec3(1.0, 0.0, 0.0));
          float n010 = skyHash(i + vec3(0.0, 1.0, 0.0));
          float n110 = skyHash(i + vec3(1.0, 1.0, 0.0));
          float n001 = skyHash(i + vec3(0.0, 0.0, 1.0));
          float n101 = skyHash(i + vec3(1.0, 0.0, 1.0));
          float n011 = skyHash(i + vec3(0.0, 1.0, 1.0));
          float n111 = skyHash(i + vec3(1.0, 1.0, 1.0));
          float nx00 = mix(n000, n100, f.x);
          float nx10 = mix(n010, n110, f.x);
          float nx01 = mix(n001, n101, f.x);
          float nx11 = mix(n011, n111, f.x);
          return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
        }

        float skyFbm(vec3 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += skyNoise(p) * a;
            p = p * 2.07 + vec3(7.1, -3.4, 5.3);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 d = normalize(vDir);
          // Pitch-black obsidian base — ZERO murky brown mud!
          vec3 col = vec3(0.001, 0.0012, 0.0022);

          // Tilted galactic plane sweeping dramatically across the upper sky behind Earthrise
          vec3 galNormal = normalize(vec3(0.42, 0.78, 0.46));
          float galLat = dot(d, galNormal);
          float bandMask = exp(-(galLat * galLat) * 28.0);
          float wideHalo = exp(-(galLat * galLat) * 6.5);

          // Galactic longitude bias toward warm Sagittarius core bulge (opposite-left upper sky)
          vec3 coreDir = normalize(vec3(-0.56, 0.48, -0.68));
          float coreGlow = pow(max(0.0, dot(d, coreDir)), 5.0);

          // Star clouds + dramatic dark dust rift cutting cleanly down the Milky Way spine
          vec3 gp = d * 3.8 + vec3(1.2, 2.7, -0.9);
          float cloudA = skyFbm(gp);
          float cloudB = skyFbm(gp * 2.3 + vec3(4.1, -1.7, 2.2));
          float dustRift = smoothstep(0.40, 0.68, skyFbm(d * 6.4 + vec3(-2.1, 0.8, 3.6)));
          float riftBand = exp(-(galLat * galLat) * 145.0) * dustRift;

          float mwDensity = clamp((cloudA * 0.65 + cloudB * 0.55 - 0.28) * bandMask, 0.0, 1.0);
          mwDensity *= (1.0 - riftBand * 0.78);

          // Map-themed galactic star cloud + whisper-subtle warm bone-amber core bulge
          vec3 coolCloud = uSkyTint;
          vec3 warmCore = vec3(0.115, 0.088, 0.062);
          vec3 nebulaTeal = vec3(0.022, 0.048, 0.068);
          float nebPatch = smoothstep(0.56, 0.82, cloudB) * wideHalo;

          col += coolCloud * mwDensity * (0.72 + coreGlow * 0.45);
          col += warmCore * bandMask * coreGlow * (0.28 + cloudA * 0.48) * (1.0 - riftBand * 0.65);
          col += nebulaTeal * nebPatch * 0.42;

          // Ultra-fine embedded galactic micro-star dust sparkle
          float micro = skyHash(floor(d * 240.0));
          float microSpark = smoothstep(0.985, 0.999, micro) * bandMask * (1.0 - riftBand * 0.55);
          col += vec3(0.55, 0.65, 0.82) * microSpark * 0.36;

          // Keep strictly zero glow below lower horizon so vacuum stays crisp
          float aboveHor = smoothstep(-0.18, 0.08, d.y);
          col *= (0.35 + 0.65 * aboveHor);

          // Ultra-subtle zodiacal sheen right around the grazing sun
          float sunDot = max(0.0, dot(d, normalize(uSunDir)));
          col += vec3(0.032, 0.024, 0.015) * pow(sunDot, 22.0);

          gl_FragColor = vec4(col, 1.0);
        }
      `;
  const skyDomeMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: sunDirVec.clone() },
        uSkyTint: { value: new THREE.Vector3(pal.skyTintRgb[0], pal.skyTintRgb[1], pal.skyTintRgb[2]) },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: skyDomeFrag,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    })
  );
  const skyDome = new THREE.Mesh(skyDomeGeo, skyDomeMat);
  // Draw after opaque terrain/mountains/earth so hardware Early-Z skips occluded sky shader pixels
  skyDome.renderOrder = 2;
  skyDome.frustumCulled = false;
  worldRoot.add(skyDome);
  const skyFollowers: THREE.Object3D[] = [skyDome];

  // Twinkling multi-temperature GLSL starfield layers
  const starShaderMats: THREE.ShaderMaterial[] = [];
  const buildStarLayer = (
    count: number,
    baseSize: number,
    brightMin: number,
    brightSpan: number,
    seed: number,
    twinkleAmp: number
  ) => {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const rng = mulberry32(seed);
    for (let i = 0; i < count; i++) {
      const theta = rng() * Math.PI * 2;
      const phi = Math.acos(Math.max(-0.08, 1 - rng() * 1.12));
      const r = 2160 + rng() * 340;
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const b = brightMin + Math.pow(rng(), 1.55) * brightSpan;
      const temp = rng();
      // O/B blue-white, A/F bone-white, K/M warm pale amber-gold
      col[i * 3] = b * (temp > 0.74 ? 1.0 : temp < 0.24 ? 0.78 : 0.96);
      col[i * 3 + 1] = b * (temp > 0.74 ? 0.88 : temp < 0.24 ? 0.89 : 0.96);
      col[i * 3 + 2] = b * (temp > 0.74 ? 0.70 : temp < 0.24 ? 1.0 : 0.94);

      sizes[i] = baseSize * (0.7 + Math.pow(rng(), 2.2) * 1.45);
      phases[i] = rng() * Math.PI * 2;
    }
    const geo = trackGeom(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    const mat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uTwinkle: { value: twinkleAmp },
        },
        vertexShader: `
          uniform float uTime;
          uniform float uTwinkle;
          attribute vec3 aColor;
          attribute float aSize;
          attribute float aPhase;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * (1.2 + fract(aPhase) * 2.4) + aPhase));
            vColor = aColor;
            vAlpha = tw;
            gl_PointSize = aSize * (0.88 + 0.22 * tw);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d = length(c) * 2.0;
            float core = exp(-d * d * 8.4);
            float halo = exp(-d * d * 2.6) * 0.14;
            float alpha = (core + halo) * vAlpha;
            if (alpha < 0.02) discard;
            gl_FragColor = vec4(vColor * (1.05 + core * 0.65), alpha);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    starShaderMats.push(mat);
    const pts = new THREE.Points(geo, mat);
    pts.scale.setScalar(12.5);
    pts.renderOrder = -15;
    pts.frustumCulled = false;
    pts.visible = !isMars; // Hidden during bright dusty Martian daylight sky
    worldRoot.add(pts);
    skyFollowers.push(pts);
  };

  buildStarLayer(isSoftwareGl ? 900 : 4000, isSoftwareGl ? 1.9 : 1.7, 0.22, 0.46, 1969, 0.22);
  buildStarLayer(isSoftwareGl ? 160 : 700, isSoftwareGl ? 2.9 : 2.6, 0.62, 0.52, 1972, 0.38);

  // Crisp InstancedMesh hero diamond stars (1 draw call)
  const heroStarCount = isSoftwareGl ? 120 : 480;
  const heroStarGeo = trackGeom(new THREE.OctahedronGeometry(2.6, 0));
  const heroStarMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      fog: false,
      depthWrite: false,
    })
  );
  const heroStarInst = trackInst(new THREE.InstancedMesh(heroStarGeo, heroStarMat, heroStarCount));
  const heroStarRng = mulberry32(2026);
  for (let i = 0; i < heroStarCount; i++) {
    const theta = heroStarRng() * Math.PI * 2;
    const phi = Math.acos(Math.max(-0.08, 1 - heroStarRng() * 1.1));
    const r = 2130 + heroStarRng() * 240;
    dummy.position.set(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.cos(phi),
      r * Math.sin(phi) * Math.sin(theta)
    );
    const s = 0.68 + Math.pow(heroStarRng(), 2.2) * 1.15;
    dummy.scale.setScalar(s);
    dummy.rotation.set(heroStarRng() * 3.14, heroStarRng() * 3.14, 0);
    dummy.updateMatrix();
    heroStarInst.setMatrixAt(i, dummy.matrix);

    const b = 0.78 + heroStarRng() * 0.36;
    const temp = heroStarRng();
    tmpColor.setRGB(
      b * (temp > 0.72 ? 1.0 : temp < 0.22 ? 0.80 : 0.96),
      b * (temp > 0.72 ? 0.90 : temp < 0.22 ? 0.91 : 0.96),
      b * (temp > 0.72 ? 0.74 : temp < 0.22 ? 1.0 : 0.94)
    );
    heroStarInst.setColorAt(i, tmpColor);
  }
  heroStarInst.instanceMatrix.needsUpdate = true;
  if (heroStarInst.instanceColor) heroStarInst.instanceColor.needsUpdate = true;
  heroStarInst.scale.setScalar(12.5);
  heroStarInst.frustumCulled = false;
  heroStarInst.renderOrder = 3;
  heroStarInst.visible = !isMars;
  skyFollowers.push(heroStarInst);
  worldRoot.add(heroStarInst);

  // Silent shooting meteors / orbital debris re-entry streaks arcing across upper sky
  interface MeteorActor {
    mesh: THREE.Mesh;
    mat: THREE.ShaderMaterial;
    start: THREE.Vector3;
    end: THREE.Vector3;
    period: number;
    duration: number;
    offset: number;
  }
  const meteors: MeteorActor[] = [];
  const meteorGeo = trackGeom(new THREE.PlaneGeometry(2350, 95));
  const meteorCount = isSoftwareGl ? 2 : 4;
  const meteorSeeds = [
    { start: [-13500, 9600, -21000], end: [5800, 5600, -21500], period: 13.5, duration: 1.55, offset: 2.2 },
    { start: [9800, 10800, -20500], end: [-6800, 6200, -21800], period: 19.0, duration: 1.85, offset: 9.4 },
    { start: [-18500, 8200, -11000], end: [-13500, 4800, -19500], period: 16.2, duration: 1.4, offset: 14.1 },
    { start: [16500, 9400, -10000], end: [9200, 5400, -19800], period: 23.0, duration: 1.65, offset: 5.8 },
  ];
  const meteorTmpPos = new THREE.Vector3();
  const meteorTmpDir = new THREE.Vector3();
  const meteorTmpZ = new THREE.Vector3();
  const meteorTmpY = new THREE.Vector3();
  const meteorBasisMat = new THREE.Matrix4();
  for (let i = 0; i < meteorCount; i++) {
    const cfg = meteorSeeds[i];
    const start = new THREE.Vector3(cfg.start[0], cfg.start[1], cfg.start[2]);
    const end = new THREE.Vector3(cfg.end[0], cfg.end[1], cfg.end[2]);
    const mat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uLife: { value: 0 },
          uHeadColor: { value: new THREE.Color(0xfff4d6).multiplyScalar(2.4) },
          uTailColor: { value: new THREE.Color(0xc75b21).multiplyScalar(1.35) },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uLife;
          uniform vec3 uHeadColor;
          uniform vec3 uTailColor;
          varying vec2 vUv;
          void main() {
            // u = 1 is blazing meteor head, u = 0 is fading cooling tail
            float along = vUv.x;
            float crossDist = abs(vUv.y - 0.5) * 2.0;
            float taper = mix(0.18, 1.0, pow(along, 0.7));
            float core = exp(-pow(crossDist / max(0.05, taper * 0.42), 2.0));
            float tail = pow(along, 2.6) * (1.0 - smoothstep(0.95, 1.0, along));
            float headGlow = exp(-pow((along - 0.94) / 0.06, 2.0)) * exp(-crossDist * crossDist * 6.0);
            float env = sin(uLife * 3.14159265);
            vec3 col = mix(uTailColor, uHeadColor, smoothstep(0.35, 0.95, along));
            float alpha = (core * tail * 0.9 + headGlow * 1.6) * env;
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(col * alpha, alpha);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    const mesh = new THREE.Mesh(meteorGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = -12;
    mesh.frustumCulled = false;
    // Align local +X strictly along 3D trajectory while facing arena origin
    meteorTmpDir.subVectors(end, start).normalize();
    meteorTmpZ.addVectors(start, end).multiplyScalar(-0.5).normalize();
    meteorTmpY.crossVectors(meteorTmpZ, meteorTmpDir).normalize();
    meteorTmpZ.crossVectors(meteorTmpDir, meteorTmpY).normalize();
    meteorBasisMat.makeBasis(meteorTmpDir, meteorTmpY, meteorTmpZ);
    mesh.quaternion.setFromRotationMatrix(meteorBasisMat);
    worldRoot.add(mesh);
    meteors.push({ mesh, mat, start, end, period: cfg.period, duration: cfg.duration, offset: cfg.offset });
  }

  // ── 2. Blazing Grazing Apollo Sun + Radial Corona Halo + Diffraction Spikes + Panavision Anamorphic Streak ──
  const sunGroupScale = 13.0;
  const sunDist = 2050 * sunGroupScale;
  const sunGroup = new THREE.Group();
  sunGroup.scale.setScalar(sunGroupScale);
  sunGroup.position.copy(sunDirVec).multiplyScalar(sunDist);

  const sunDiscGeo = trackGeom(new THREE.SphereGeometry(38, 20, 16));
  const sunDiscMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(pal.sunColorHex).multiplyScalar(2.6),
      fog: false,
    })
  );
  const sunDisc = new THREE.Mesh(sunDiscGeo, sunDiscMat);
  sunGroup.add(sunDisc);

  // Camera-facing HDR radial corona, subtle Webb/Panavision diffraction spikes & horizontal anamorphic streak
  const sunFlareGeo = trackGeom(
    new THREE.PlaneGeometry(isSoftwareGl ? 1180 : 1650, isSoftwareGl ? 680 : 920)
  );
  const sunFlareMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: isSoftwareGl
        ? `
        varying vec2 vUv;
        void main() {
          vec2 p = vUv - 0.5;
          vec2 pa = vec2(p.x * 1.735, p.y);
          float r = length(pa);
          float core = exp(-r * r * 1200.0) * 2.2;
          float corona = exp(-r * 13.5) * 0.82 + exp(-r * 5.0) * 0.18;
          float anam = exp(-abs(pa.y) * 52.0) * exp(-abs(pa.x) * 2.2) * 0.68;
          vec3 col = vec3(1.0, 0.96, 0.86) * core + vec3(1.0, 0.78, 0.44) * corona + vec3(0.95, 0.66, 0.34) * anam;
          float edgeFade = smoothstep(0.5, 0.34, abs(p.x)) * smoothstep(0.5, 0.28, abs(p.y));
          gl_FragColor = vec4(col * edgeFade, 1.0);
        }
      `
        : `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          // Aspect-correct coordinates centered on the solar disc
          vec2 p = vUv - 0.5;
          vec2 pa = vec2(p.x * 1.793, p.y);
          float r = length(pa);
          float ang = atan(pa.y, pa.x);

          // Intense solar core + layered exponential corona halo
          float core = exp(-r * r * 1450.0) * 2.4;
          float innerCorona = exp(-r * 16.5) * 0.95;
          float outerCorona = exp(-r * 5.2) * 0.24;

          // Delicate living coronal streamers radiating softly
          float streamer = 0.78 + 0.22 * sin(ang * 9.0 + uTime * 0.35) * cos(ang * 5.0 - uTime * 0.22);
          float corona = (innerCorona + outerCorona) * streamer;

          // Crisp delicate 4-point primary + faint diagonal diffraction spikes
          float spH = exp(-abs(pa.y) * 95.0) * exp(-abs(pa.x) * 4.8);
          float spV = exp(-abs(pa.x) * 105.0) * exp(-abs(pa.y) * 7.8);
          float d1 = abs(pa.x * 0.7071 + pa.y * 0.7071);
          float d2 = abs(pa.x * 0.7071 - pa.y * 0.7071);
          float spDiag = (exp(-d1 * 125.0) + exp(-d2 * 125.0)) * exp(-r * 10.5) * 0.28;

          // Panavision warm-amber / bone horizontal anamorphic streak!
          float anamCore = exp(-abs(pa.y) * 58.0) * exp(-abs(pa.x) * 2.05) * 0.72;
          float anamWide = exp(-abs(pa.y) * 18.0) * exp(-abs(pa.x) * 1.35) * 0.20;
          // Delicate tinted secondary lens ghost rings flanking horizontally
          float ghostRing = exp(-pow((abs(pa.x) - 0.36) / 0.045, 2.0)) * exp(-abs(pa.y) * 22.0) * 0.09;

          vec3 coreCol = vec3(1.0, 0.96, 0.86);
          vec3 coronaCol = vec3(1.0, 0.78, 0.44);
          vec3 anamCol = vec3(0.95, 0.66, 0.34);
          vec3 ghostCol = vec3(0.55, 0.76, 1.0);

          vec3 col = coreCol * (core + (spH + spV) * 0.46 + spDiag);
          col += coronaCol * corona;
          col += anamCol * (anamCore + anamWide);
          col += ghostCol * ghostRing;

          float edgeFade = smoothstep(0.5, 0.36, abs(p.x)) * smoothstep(0.5, 0.30, abs(p.y));
          col *= edgeFade;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    })
  );
  const sunFlareQuad = new THREE.Mesh(sunFlareGeo, sunFlareMat);
  sunFlareQuad.position.copy(sunDirVec).multiplyScalar(-46);
  sunFlareQuad.lookAt(0, 4, 16);
  sunGroup.add(sunFlareQuad);
  worldRoot.add(sunGroup);

  // ── 3. Jaw-Dropping Crescent Earth (skipped on Mars/Europa to avoid allocating & clearing 16k tris!) ──
  const earthGroupScale = 15.5;
  const earthOffX = (EARTH_DIRECTION.x * 1650 + 60) * earthGroupScale;
  const earthOffY = (EARTH_DIRECTION.y * 1650 + 115) * earthGroupScale;
  const earthOffZ = EARTH_DIRECTION.z * 1650 * earthGroupScale;
  const earthGroup = new THREE.Group();
  earthGroup.scale.setScalar(earthGroupScale);
  earthGroup.position.set(earthOffX, earthOffY, earthOffZ);

  let earthMesh: THREE.Mesh | null = null;
  let earthClouds: THREE.Mesh | null = null;
  let orbitalSpinner: THREE.Group | null = null;
  const earthUniforms = {
    uEarthMap: { value: textures.earthMap },
    uCloudMap: { value: textures.earthCloudMap },
    uSunDir: { value: sunDirVec.clone() },
    uCloudDeltaU: { value: -0.7 / (Math.PI * 2) },
    uTime: { value: 0 },
  };
  if (!isMars && !isEuropa) {
  const earthGeo = trackGeom(new THREE.SphereGeometry(325, isSoftwareGl ? 48 : 64, isSoftwareGl ? 36 : 48));
  const earthMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: earthUniforms,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        varying vec3 vObjPos;
        void main() {
          vUv = uv;
          vObjPos = normalize(position);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDirW = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: isSoftwareGl
        ? `
        uniform sampler2D uEarthMap;
        uniform sampler2D uCloudMap;
        uniform vec3 uSunDir;
        uniform float uCloudDeltaU;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          vec3 n = normalize(vNormalW);
          vec3 v = normalize(vViewDirW);
          vec3 s = normalize(uSunDir);
          vec3 albedo = texture2D(uEarthMap, vUv).rgb;
          float ndl = dot(n, s);
          float cloudShadow = texture2D(uCloudMap, vec2(fract(vUv.x - uCloudDeltaU + 0.0085), clamp(vUv.y + 0.003, 0.001, 0.999))).a;
          float dayMask = smoothstep(-0.08, 0.24, ndl);
          float blueExcess = albedo.b - max(albedo.r * 1.35, albedo.g * 1.05);
          float oceanMask = smoothstep(0.004, 0.036, blueExcess);
          vec3 hVec = normalize(s + v);
          float spec = pow(max(0.0, dot(n, hVec)), 36.0) * oceanMask * (1.0 - cloudShadow * 0.5) * dayMask;
          float terminator = exp(-pow((ndl + 0.02) / 0.16, 2.0));
          vec3 duskTint = vec3(0.45, 0.56, 0.78) * terminator * 0.04;
          vec3 nightBase = mix(albedo * vec3(0.068, 0.118, 0.22), vec3(0.010, 0.028, 0.072), oceanMask * 0.62);
          vec3 dayCol = albedo * (0.06 + 1.18 * pow(max(0.0, ndl), 0.85)) * (1.0 - cloudShadow * 0.52);
          dayCol += vec3(0.75, 0.88, 1.0) * spec * 0.6;
          float limb = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.2);
          vec3 limbBlue = vec3(0.28, 0.62, 1.0) * limb * (0.28 + 0.72 * dayMask);
          gl_FragColor = vec4(mix(nightBase, dayCol, dayMask) + duskTint * (1.0 - oceanMask * 0.35) + limbBlue, 1.0);
        }
      `
        : `
        uniform sampler2D uEarthMap;
        uniform sampler2D uCloudMap;
        uniform vec3 uSunDir;
        uniform float uCloudDeltaU;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        varying vec3 vObjPos;

        float eHash(vec3 p) {
          p = fract(p * vec3(443.897, 441.423, 437.195));
          p += dot(p, p.yzx + 19.19);
          return fract((p.x + p.y) * p.z);
        }

        float eNoise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = eHash(i);
          float b = eHash(i + vec3(1.0, 0.0, 0.0));
          float c = eHash(i + vec3(0.0, 1.0, 0.0));
          float d = eHash(i + vec3(1.0, 1.0, 0.0));
          float e = eHash(i + vec3(0.0, 0.0, 1.0));
          float f1 = eHash(i + vec3(1.0, 0.0, 1.0));
          float g = eHash(i + vec3(0.0, 1.0, 1.0));
          float h = eHash(i + vec3(1.0, 1.0, 1.0));
          return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, f1, f.x), mix(g, h, f.x), f.y), f.z);
        }

        void main() {
          vec3 n = normalize(vNormalW);
          vec3 v = normalize(vViewDirW);
          vec3 s = normalize(uSunDir);

          vec3 albedo = texture2D(uEarthMap, vUv).rgb;
          float ndl = dot(n, s);

          // Crisp drifting cyclone cloud shadows projected onto oceans & continents!
          vec2 shadowUv = vec2(fract(vUv.x - uCloudDeltaU + 0.0085), clamp(vUv.y + 0.003, 0.001, 0.999));
          float cloudShadow = texture2D(uCloudMap, shadowUv).a;
          vec2 directCloudUv = vec2(fract(vUv.x - uCloudDeltaU), vUv.y);
          float cloudAbove = texture2D(uCloudMap, directCloudUv).a;

          // Day illumination + sharp terminator shadow
          float dayMask = smoothstep(-0.08, 0.24, ndl);
          float diffuse = max(0.0, ndl);
          float shadowAtten = 1.0 - cloudShadow * 0.56;

          // Linear-space ocean detection (WebGL2 decodes sRGB #082258 -> ~0.002,0.015,0.097!)
          float blueExcess = albedo.b - max(albedo.r * 1.35, albedo.g * 1.05);
          float blueRatio = (albedo.b + 0.001) / (albedo.r + albedo.g + 0.002);
          float oceanMask = max(smoothstep(0.004, 0.036, blueExcess), smoothstep(0.84, 1.24, blueRatio));

          // Grazing solar ocean specular glint on sunlit crescent
          vec3 hVec = normalize(s + v);
          float spec = pow(max(0.0, dot(n, hVec)), 46.0) * oceanMask * shadowAtten * dayMask;

          // Subtle photographic terminator scatter (pure Blue Marble Earthrise, zero orange stripe!)
          float terminator = exp(-pow((ndl + 0.02) / 0.16, 2.0));
          vec3 duskTint = vec3(0.45, 0.56, 0.78) * terminator * 0.04;

          // Iconic Blue Marble sapphire Earthshine on the dark hemisphere (crisp dark sapphire, never muddy!)
          vec3 nightBase = mix(albedo * vec3(0.115, 0.19, 0.35), vec3(0.016, 0.044, 0.115), oceanMask * 0.62);

          vec3 dayCol = albedo * (0.06 + 1.18 * pow(diffuse, 0.85)) * shadowAtten;
          dayCol += vec3(0.75, 0.88, 1.0) * spec * 0.65;

          // Sparse pinpoint NIGHT-SIDE CITY LIGHTS exclusively on dark crescent land masses!
          float nightMask = smoothstep(0.06, -0.16, ndl);
          float landMask = (1.0 - oceanMask) * (1.0 - smoothstep(0.60, 0.74, abs(vObjPos.y)));
          // Sample neighbor ocean proximity in linear space so coastal metros cluster cleanly
          vec3 s1 = texture2D(uEarthMap, vec2(fract(vUv.x + 0.014), vUv.y)).rgb;
          vec3 s2 = texture2D(uEarthMap, vec2(fract(vUv.x - 0.014), vUv.y)).rgb;
          vec3 s3 = texture2D(uEarthMap, vec2(vUv.x, clamp(vUv.y + 0.02, 0.001, 0.999))).rgb;
          float nMax = max(max(s1.b - max(s1.r * 1.3, s1.g * 1.05), s2.b - max(s2.r * 1.3, s2.g * 1.05)), s3.b - max(s3.r * 1.3, s3.g * 1.05));
          float coastal = smoothstep(0.005, 0.035, nMax);

          vec3 cp = vObjPos * 16.0;
          float macroRegion = eNoise(cp * 0.42 + vec3(2.4, -1.1, 4.7));
          float subCluster = eNoise(cp * 1.65 - vec3(1.8, 3.2, -0.6));
          float pinpoints = smoothstep(0.77, 0.96, eNoise(cp * 8.5 + vec3(-3.3, 4.1, 2.7)));
          float fineDots = smoothstep(0.83, 0.98, eNoise(cp * 18.0 + vec3(1.7, -5.2, 3.9)));
          float metroCore = smoothstep(0.58, 0.82, macroRegion + coastal * 0.24) * smoothstep(0.48, 0.80, subCluster);
          float cityIntensity = metroCore * (pinpoints * 0.9 + fineDots * 0.65) * landMask * nightMask;
          // Thick storm clouds softly obscure urban pinpoints beneath them
          cityIntensity *= (1.0 - cloudAbove * 0.78);
          float twinkle = 0.94 + 0.06 * sin(uTime * 1.6 + vObjPos.x * 42.0 + vObjPos.z * 31.0);
          vec3 cityCol = mix(vec3(1.0, 0.58, 0.18), vec3(1.0, 0.88, 0.62), fineDots) * cityIntensity * 0.72 * twinkle;

          // Subtle Rayleigh limb scatter kissing both day crescent & dark sapphire silhouette
          float ndv = clamp(dot(n, v), 0.0, 1.0);
          float limb = pow(1.0 - ndv, 3.2);
          vec3 limbBlue = vec3(0.28, 0.62, 1.0) * limb * (0.28 + 0.72 * dayMask);

          vec3 col = mix(nightBase, dayCol, dayMask) + duskTint * (1.0 - oceanMask * 0.35) + cityCol + limbBlue;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      fog: false,
    })
  );
  earthMesh = new THREE.Mesh(earthGeo, earthMat);
  earthMesh.rotation.set(0.24, -1.3, -0.26);
  earthGroup.add(earthMesh);

  // Crisp drifting cyclone cloud shell with terminator dusk lighting & soft city-light underglow
  const cloudGeo = trackGeom(new THREE.SphereGeometry(330.6, isSoftwareGl ? 40 : 56, isSoftwareGl ? 28 : 40));
  const cloudMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uCloudMap: { value: textures.earthCloudMap },
        uSunDir: { value: sunDirVec.clone() },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalW;
        void main() {
          vUv = uv;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uCloudMap;
        uniform vec3 uSunDir;
        varying vec2 vUv;
        varying vec3 vNormalW;
        void main() {
          vec4 c = texture2D(uCloudMap, vUv);
          if (c.a < 0.02) discard;
          vec3 n = normalize(vNormalW);
          float ndl = dot(n, normalize(uSunDir));
          float day = smoothstep(-0.14, 0.28, ndl);
          float dusk = exp(-pow((ndl + 0.03) / 0.14, 2.0));
          vec3 litCol = mix(vec3(0.16, 0.30, 0.54), vec3(0.95, 0.97, 1.0), day) * (0.14 + 0.94 * day);
          vec3 duskCol = vec3(0.55, 0.68, 0.92) * dusk * 0.06;
          vec3 col = litCol + duskCol;
          float alpha = c.a * (0.38 + 0.56 * day);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      fog: false,
    })
  );
  earthClouds = new THREE.Mesh(cloudGeo, cloudMat);
  earthClouds.rotation.set(0.24, -0.6, -0.26);
  earthGroup.add(earthClouds);

  // Inner Rayleigh atmospheric Fresnel limb scatter (sapphire day crescent + warm dusk amber terminator!)
  const innerRimGeo = trackGeom(new THREE.SphereGeometry(332.4, 48, 36));
  const innerRimMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: sunDirVec.clone() },
        uDayColor: { value: new THREE.Color(0x4ea8ff) },
        uHighColor: { value: new THREE.Color(0xc4ebff) },
        uDuskColor: { value: new THREE.Color(0xff7a2e) },
      },
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDirW = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uDayColor;
        uniform vec3 uHighColor;
        uniform vec3 uDuskColor;
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          vec3 n = normalize(vNormalW);
          float ndotv = clamp(dot(n, normalize(vViewDirW)), 0.0, 1.0);
          float ndl = dot(n, normalize(uSunDir));
          float fresnel = pow(1.0 - ndotv, 4.0);
          float sunSide = smoothstep(-0.32, 0.50, ndl);
          float duskBand = exp(-pow((ndl + 0.08) / 0.22, 2.0));
          float glow = fresnel * (0.18 + 0.85 * sunSide + duskBand * 0.28);
          vec3 col = mix(uDayColor, uHighColor, pow(fresnel, 2.2));
          col = mix(col, uDuskColor, duskBand * 0.04 * (1.0 - smoothstep(0.1, 0.45, ndl)));
          gl_FragColor = vec4(col * glow * 1.15, glow);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  earthGroup.add(new THREE.Mesh(innerRimGeo, innerRimMat));

  // Outer atmospheric halo shell fading smoothly into pitch-black vacuum
  const outerRimGeo = trackGeom(new THREE.SphereGeometry(364, 44, 32));
  const outerRimMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: sunDirVec.clone() },
        uRimColor: { value: new THREE.Color(0x287ee8) },
        uDuskColor: { value: new THREE.Color(0xc75b21) },
      },
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDirW = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uRimColor;
        uniform vec3 uDuskColor;
        varying vec3 vNormalW;
        varying vec3 vViewDirW;
        void main() {
          vec3 n = normalize(vNormalW);
          float ndotv = clamp(dot(-n, normalize(vViewDirW)), 0.0, 1.0);
          float ndl = dot(n, normalize(uSunDir));
          // BackSide outer halo: ndotv=0 at sphere boundary, 1 at center -> fade strictly to 0 at boundary!
          float innerFalloff = pow(ndotv, 2.4);
          float outerSoft = smoothstep(0.0, 0.36, ndotv);
          float limbPeak = exp(-pow((ndotv - 0.34) / 0.19, 2.0));
          float halo = (limbPeak * 0.82 + innerFalloff * 0.18) * outerSoft;
          float sunSide = smoothstep(-0.42, 0.46, ndl);
          float duskBand = exp(-pow((ndl + 0.14) / 0.24, 2.0));
          vec3 col = mix(uRimColor, uDuskColor, duskBand * 0.04);
          float alpha = halo * (0.14 + 0.74 * sunSide) * 0.56;
          gl_FragColor = vec4(col * alpha * 1.25, alpha);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  earthGroup.add(new THREE.Mesh(outerRimGeo, outerRimMat));

  // Tilted Orbital Wreckage Ring (inner spinner rotates strictly inside its inclined orbital plane!)
  const orbitalRingGroup = new THREE.Group();
  orbitalRingGroup.rotation.set(0.32, 0.2, -0.44);
  orbitalSpinner = new THREE.Group();
  orbitalRingGroup.add(orbitalSpinner);
  const debrisRng = mulberry32(7751);
  const panelCount = isSoftwareGl ? 64 : 138;
  const trussCount = isSoftwareGl ? 36 : 78;
  const glintCount = isSoftwareGl ? 14 : 28;

  const panelGeo = trackGeom(new THREE.BoxGeometry(8.5, 0.55, 3.8));
  const panelMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x263445,
      fog: false,
    })
  );
  const panelInst = trackInst(new THREE.InstancedMesh(panelGeo, panelMat, panelCount));
  for (let i = 0; i < panelCount; i++) {
    const ang = (i / panelCount) * Math.PI * 2 + (debrisRng() - 0.5) * 0.25;
    const rad = 398 + debrisRng() * 145;
    dummy.position.set(
      Math.cos(ang) * rad,
      (debrisRng() - 0.5) * 32,
      Math.sin(ang) * rad
    );
    dummy.rotation.set(debrisRng() * 3.14, ang + debrisRng() * 2.2, debrisRng() * 3.14);
    const sc = 0.55 + Math.pow(debrisRng(), 1.8) * 1.65;
    dummy.scale.set(sc * (0.8 + debrisRng() * 1.3), sc * 0.7, sc * (0.6 + debrisRng() * 1.1));
    dummy.updateMatrix();
    panelInst.setMatrixAt(i, dummy.matrix);
    // Sunlit metallic wreckage shards mixed with charred silhouettes!
    const lit = 0.35 + debrisRng() * 0.9;
    if (debrisRng() > 0.76) {
      tmpColor.setRGB(lit * 1.05, lit * 0.78, lit * 0.42); // gold foil shard
    } else {
      tmpColor.setRGB(lit * 0.72, lit * 0.80, lit * 0.92); // solar slate/titanium
    }
    panelInst.setColorAt(i, tmpColor);
  }
  panelInst.instanceMatrix.needsUpdate = true;
  if (panelInst.instanceColor) panelInst.instanceColor.needsUpdate = true;
  panelInst.computeBoundingSphere();
  orbitalSpinner.add(panelInst);

  const trussGeo = trackGeom(new THREE.BoxGeometry(13.5, 0.72, 0.72));
  const trussMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x453e38, fog: false }));
  const trussInst = trackInst(new THREE.InstancedMesh(trussGeo, trussMat, trussCount));
  for (let i = 0; i < trussCount; i++) {
    const ang = (i / trussCount) * Math.PI * 2 + debrisRng() * 0.3;
    const rad = 415 + debrisRng() * 120;
    dummy.position.set(
      Math.cos(ang) * rad,
      (debrisRng() - 0.5) * 26,
      Math.sin(ang) * rad
    );
    dummy.rotation.set(debrisRng() * 1.4, ang + debrisRng() * 3.1, debrisRng() * 1.4);
    dummy.scale.set(0.6 + debrisRng() * 1.5, 0.7 + debrisRng() * 0.8, 0.7 + debrisRng() * 0.8);
    dummy.updateMatrix();
    trussInst.setMatrixAt(i, dummy.matrix);
  }
  trussInst.instanceMatrix.needsUpdate = true;
  trussInst.computeBoundingSphere();
  orbitalSpinner.add(trussInst);

  const glintGeo = trackGeom(new THREE.SphereGeometry(2.6, 6, 5));
  const glintMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffb44c).multiplyScalar(1.9),
      fog: false,
    })
  );
  const glintInst = trackInst(new THREE.InstancedMesh(glintGeo, glintMat, glintCount));
  for (let i = 0; i < glintCount; i++) {
    const ang = (i / glintCount) * Math.PI * 2 + debrisRng() * 0.4;
    const rad = 408 + debrisRng() * 126;
    dummy.position.set(
      Math.cos(ang) * rad,
      (debrisRng() - 0.5) * 22,
      Math.sin(ang) * rad
    );
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(0.65 + debrisRng() * 0.85);
    dummy.updateMatrix();
    glintInst.setMatrixAt(i, dummy.matrix);
  }
  glintInst.instanceMatrix.needsUpdate = true;
  glintInst.computeBoundingSphere();
  orbitalSpinner.add(glintInst);
  earthGroup.add(orbitalRingGroup);
  }

  // Swap hero celestial horizon body cleanly for Mars (Phobos + Deimos) and Europa (Colossal Jupiter + Io)!
  let jupiterMesh: THREE.Mesh | null = null;
  let phobosMesh: THREE.Mesh | null = null;
  let ioOrbitPivot: THREE.Group | null = null;
  if (isMars) {
    earthGroup.clear();
    // Sculpted irregular cratered Phobos with Stickney depression + warm ochre shading
    const phobosGeo = trackGeom(new THREE.IcosahedronGeometry(148, 3));
    const pp = phobosGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pp.count; i++) {
      const vx = pp.getX(i);
      const vy = pp.getY(i);
      const vz = pp.getZ(i);
      const dLen = Math.hypot(vx, vy, vz) || 1;
      const nx = vx / dLen;
      const ny = vy / dLen;
      const nz = vz / dLen;
      const stickney = Math.max(0, nx * 0.65 + ny * 0.25 + nz * 0.72);
      const dent = stickney > 0.78 ? (stickney - 0.78) * 1.15 : 0;
      const lumpy = 1 + 0.08 * Math.sin(nx * 5.2 + ny * 4.1) + 0.06 * Math.cos(nz * 6.4 - nx * 3.0) - dent;
      pp.setXYZ(i, vx * 1.24 * lumpy, vy * 0.88 * lumpy, vz * 1.02 * lumpy);
    }
    phobosGeo.computeVertexNormals();
    const phobosMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb98d70,
        roughness: 0.96,
        metalness: 0.02,
        map: textures.regolithMap,
        fog: false,
      })
    );
    phobosMesh = new THREE.Mesh(phobosGeo, phobosMat);
    phobosMesh.position.set(-140, 260, 0);
    phobosMesh.rotation.set(0.2, 0.5, -0.35);
    earthGroup.add(phobosMesh);

    const deimosGeo = trackGeom(new THREE.IcosahedronGeometry(46, 2));
    const deimosMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9b898,
        roughness: 0.95,
        metalness: 0.02,
        fog: false,
      })
    );
    const deimosMesh = new THREE.Mesh(deimosGeo, deimosMat);
    deimosMesh.position.set(275, 420, -80);
    earthGroup.add(deimosMesh);

    // Soft radial sun-scatter backlight glow softening Phobos against terracotta sky (no hard disc edge!)
    const dustHaloMat = trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec2 vUv;
          void main() {
            float r = length((vUv - 0.5) * 2.0);
            float g = pow(max(0.0, 1.0 - r), 2.8) * 0.24;
            if (g < 0.004) discard;
            gl_FragColor = vec4(vec3(0.86, 0.51, 0.27) * g, g);
          }
        `,
      })
    );
    const dustHalo = new THREE.Mesh(trackGeom(new THREE.PlaneGeometry(780, 780)), dustHaloMat);
    dustHalo.position.set(-140, 260, -180);
    earthGroup.add(dustHalo);
  } else if (isEuropa) {
    earthGroup.clear();
    // Procedural 1024x512 banded gas giant Jupiter texture with Great Red Spot!
    const jupTex = makeWorldTexture(
      1024,
      512,
      (ctx, w, h) => {
        const jr = mulberry32(8814);
        const bands = [
          { y: 0.0, col: '#4e5d70' },
          { y: 0.08, col: '#8d7a69' },
          { y: 0.17, col: '#e2cfb5' },
          { y: 0.27, col: '#a96843' },
          { y: 0.35, col: '#f0e2c8' },
          { y: 0.44, col: '#c4814e' },
          { y: 0.51, col: '#eedec4' },
          { y: 0.58, col: '#9e5435' },
          { y: 0.67, col: '#dec6a8' },
          { y: 0.77, col: '#98725a' },
          { y: 0.87, col: '#c4b29a' },
          { y: 1.0, col: '#465466' },
        ];
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        for (const b of bands) grad.addColorStop(b.y, b.col);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        // Turbulent zonal streaks & festoons
        for (let i = 0; i < 240; i++) {
          const sy = jr() * h;
          const sh = 2 + jr() * 14;
          const light = jr() > 0.48;
          ctx.fillStyle = light
            ? `rgba(248, 236, 214, ${(0.08 + jr() * 0.16).toFixed(3)})`
            : `rgba(128, 62, 34, ${(0.08 + jr() * 0.18).toFixed(3)})`;
          ctx.fillRect(0, sy, w, sh);
        }
        // Subtle billowing shear eddies
        for (let i = 0; i < 85; i++) {
          const ex = jr() * w;
          const ey = (0.15 + jr() * 0.7) * h;
          const rx = 18 + jr() * 52;
          const ry = 3 + jr() * 9;
          ctx.fillStyle = jr() > 0.5 ? 'rgba(245,232,208,0.16)' : 'rgba(135,70,40,0.16)';
          ctx.beginPath();
          ctx.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        // Iconic Great Red Spot!
        const grsX = w * 0.46;
        const grsY = h * 0.61;
        const rg = ctx.createRadialGradient(grsX, grsY, 8, grsX, grsY, 72);
        rg.addColorStop(0, '#c44b2b');
        rg.addColorStop(0.55, '#d96b38');
        rg.addColorStop(0.85, '#e8a878');
        rg.addColorStop(1, 'rgba(232,168,120,0)');
        ctx.save();
        ctx.translate(grsX, grsY);
        ctx.scale(1.65, 0.72);
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(0, 0, 68, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(250, 232, 200, 0.45)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.ellipse(0, 0, 44, 38, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      },
      true,
      1,
      1
    );

    const jupGeo = trackGeom(new THREE.SphereGeometry(415, isSoftwareGl ? 48 : 64, isSoftwareGl ? 36 : 48));
    const jupMat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: jupTex },
          uSunDir: { value: sunDirVec.clone() },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewDirW;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vNormalW = normalize(mat3(modelMatrix) * normal);
            vViewDirW = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          uniform vec3 uSunDir;
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewDirW;
          void main() {
            vec3 n = normalize(vNormalW);
            vec3 s = normalize(uSunDir);
            vec3 v = normalize(vViewDirW);
            vec3 albedo = texture2D(uMap, vUv).rgb;
            float ndl = dot(n, s);
            float day = smoothstep(-0.18, 0.34, ndl);
            float limb = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.4);
            vec3 dusk = vec3(0.96, 0.56, 0.28) * exp(-pow((ndl + 0.02) / 0.14, 2.0)) * 0.22;
            vec3 col = albedo * (0.04 + 1.18 * day) + dusk + vec3(0.45, 0.72, 1.0) * limb * (0.14 + 0.5 * day);
            gl_FragColor = vec4(col, 1.0);
          }
        `,
        fog: false,
      })
    );
    jupiterMesh = new THREE.Mesh(jupGeo, jupMat);
    jupiterMesh.position.set(0, 68, -60);
    jupiterMesh.rotation.set(0.08, -1.55, 0.16);
    earthGroup.add(jupiterMesh);

    // Subtle glowing icy halo enveloping Jupiter
    const jupHalo = new THREE.Mesh(
      trackGeom(new THREE.SphereGeometry(456, 40, 28)),
      trackMat(
        new THREE.ShaderMaterial({
          uniforms: { uSunDir: { value: sunDirVec.clone() } },
          vertexShader: `
            varying vec3 vNormalW;
            varying vec3 vViewDirW;
            void main() {
              vec4 wp = modelMatrix * vec4(position, 1.0);
              vNormalW = normalize(mat3(modelMatrix) * normal);
              vViewDirW = normalize(cameraPosition - wp.xyz);
              gl_Position = projectionMatrix * viewMatrix * wp;
            }
          `,
          fragmentShader: `
            uniform vec3 uSunDir;
            varying vec3 vNormalW;
            varying vec3 vViewDirW;
            void main() {
              vec3 n = normalize(vNormalW);
              float ndv = clamp(dot(-n, normalize(vViewDirW)), 0.0, 1.0);
              float halo = pow(max(0.0, 1.0 - ndv), 4.0);
              float sunSide = smoothstep(-0.35, 0.5, dot(n, normalize(uSunDir)));
              float a = halo * (0.16 + 0.65 * sunSide) * 0.55;
              gl_FragColor = vec4(vec3(0.65, 0.80, 1.0) * a * 1.4, a);
            }
          `,
          side: THREE.BackSide,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      )
    );
    jupHalo.position.set(0, 68, -60);
    earthGroup.add(jupHalo);

    // Golden volcanic Io moonlet orbiting slowly across Jupiter's face
    ioOrbitPivot = new THREE.Group();
    ioOrbitPivot.position.set(0, 68, -60);
    const ioMesh = new THREE.Mesh(
      trackGeom(new THREE.SphereGeometry(36, 20, 16)),
      trackMat(new THREE.MeshBasicMaterial({ color: 0xf4c85b, fog: false }))
    );
    ioMesh.position.set(520, 95, 190);
    ioOrbitPivot.add(ioMesh);
    earthGroup.add(ioOrbitPivot);
  }

  worldRoot.add(earthGroup);

  // ── 4. Sculpted Lunar Crater Heightmap Terrain (Terraced Craters + Rilles + Baked Cavity AO + 4-Layer GPU Splatting!) ──
  await maybeYield();
  const pre = options?.precomputedTerrain;
  const mapSpan = Math.max(
    circuit.bounds.maxX - circuit.bounds.minX,
    circuit.bounds.maxZ - circuit.bounds.minZ
  );
  const terrainCx = pre ? pre.terrainCx : circuit.terrainCenterX;
  const terrainCz = pre ? pre.terrainCz : circuit.terrainCenterZ;
  const terrainSize = pre ? pre.terrainSize : Math.max(3840 * TRACK_SCALE, Math.ceil((mapSpan + 18000) / 1000) * 1000);
  const terrainSegs = pre ? pre.terrainSegs : (isSoftwareGl ? 96 : 168);
  const terrainSegSize = terrainSize / terrainSegs;
  const rowLen = terrainSegs + 1;
  let terrainGeo: THREE.BufferGeometry;
  let rawHeights: Float32Array;
  const terrainMinX = terrainCx - terrainSize * 0.5;
  const terrainMinZ = terrainCz - terrainSize * 0.5;
  const terrainInvCell = terrainSegs / terrainSize;
  const sampleBakedHeight = (x: number, z: number): number => {
    const gx = (x - terrainMinX) * terrainInvCell;
    const gz = (z - terrainMinZ) * terrainInvCell;
    if (gx < 0 || gz < 0 || gx >= terrainSegs || gz >= terrainSegs) {
      return -2.5;
    }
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
  const getRenderedY = (x: number, z: number): number => {
    const gx = (x - terrainMinX) * terrainInvCell;
    const gz = (z - terrainMinZ) * terrainInvCell;
    if (gx < 0 || gz < 0 || gx >= terrainSegs || gz >= terrainSegs) {
      return circuit.terrainHeightAt(x, z);
    }
    return sampleBakedHeight(x, z);
  };
  let occlusionCuller!: TerrainOcclusionCuller;

  if (pre) {
    // Fast zero-CPU path: attach worker-generated typed arrays straight onto BufferGeometry
    terrainGeo = trackGeom(new THREE.BufferGeometry());
    rawHeights = pre.rawHeights;
    terrainGeo.setAttribute('position', new THREE.BufferAttribute(pre.positions, 3));
    terrainGeo.setAttribute('normal', new THREE.BufferAttribute(pre.normals, 3));
    terrainGeo.setAttribute('uv', new THREE.BufferAttribute(pre.uvs, 2));
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(pre.colors, 3));
    terrainGeo.setAttribute('aTerrainData', new THREE.BufferAttribute(pre.terrainData, 4));
    terrainGeo.setIndex(new THREE.BufferAttribute(pre.indices, 1));
    terrainGeo.computeBoundingBox();
    terrainGeo.computeBoundingSphere();
    occlusionCuller = new TerrainOcclusionCuller(sampleBakedHeight, 2.0, 42.0);
    quantizeTracked(terrainGeo);
  } else {
    terrainGeo = trackGeom(new THREE.PlaneGeometry(terrainSize, terrainSize, terrainSegs, terrainSegs));
    terrainGeo.rotateX(-Math.PI / 2);
    const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
    const vertCount = posAttr.count;
    rawHeights = new Float32Array(vertCount);
    const biomeBasalt = new Float32Array(vertCount);
    const biomeEjecta = new Float32Array(vertCount);
    const biomeRim = new Float32Array(vertCount);
    const biomeRoadDist = new Float32Array(vertCount);
    const biomeEdge = new Float32Array(vertCount);
    const terrainData = new Float32Array(vertCount * 4); // x: basalt, y: ejecta, z: shoulder, w: cavityAO

    for (let i = 0; i < vertCount; i++) {
      const x = posAttr.getX(i) + terrainCx;
      const z = posAttr.getZ(i) + terrainCz;
      const b = circuit.sampleTerrainBiome(x, z);
      let h = b.height;
      if (b.roadDist <= b.trackEdge + terrainSegSize * 1.35) {
        const qSafe = circuit.querySurface(x, z);
        const roadY =
          circuit.samples[qSafe.sampleIndex].position.y +
          Math.sin(qSafe.bankAngle) * Math.max(-qSafe.halfWidth, Math.min(qSafe.halfWidth, qSafe.lateralOffset));
        const innerFlat = b.trackEdge + terrainSegSize * 0.72;
        const outerFade = Math.max(26, terrainSegSize * 0.63);
        const apronT = Math.max(0, Math.min(1, (b.roadDist - innerFlat) / outerFade));
        const smoothApron = apronT * apronT * (3 - 2 * apronT);
        const maxBedY = (roadY - 2.6) * (1 - smoothApron) + h * smoothApron;
        h = Math.min(h, maxBedY);
      }

      const over = Math.max(0, b.roadDist - (b.trackEdge + terrainSegSize * 0.72));
      const offMask = Math.min(1, over / Math.max(28, terrainSegSize * 0.5));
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

      rawHeights[i] = h;
      posAttr.setXYZ(i, x, h, z);
      biomeBasalt[i] = b.basalt;
      biomeEjecta[i] = b.ejecta;
      biomeRim[i] = b.rimFactor;
      biomeRoadDist[i] = b.roadDist;
      biomeEdge[i] = b.trackEdge;
    }
    terrainGeo.computeVertexNormals();

    occlusionCuller = new TerrainOcclusionCuller(sampleBakedHeight, 2.0, 42.0);
    const cSolarShadow = new THREE.Color(pal.solarShadowHex);
    const cSodiumBounce = new THREE.Color(pal.sodiumBounceHex);
    const normAttr = terrainGeo.attributes.normal as THREE.BufferAttribute;
    const terrainColors = new Float32Array(vertCount * 3);
    const cHighland = new THREE.Color(pal.highlandHex);
    const cBasalt = new THREE.Color(pal.basaltHex);
    const cEjecta = new THREE.Color(pal.ejectaHex);
    const cCliff = new THREE.Color(pal.cliffHex);
    const cColonyDust = new THREE.Color(pal.colonyDustHex);
    const cRoadEdge = new THREE.Color(pal.roadEdgeHex);
    const vCol = new THREE.Color();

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
          0.25 * (rawHeights[r0 * rowLen + col] + rawHeights[r1 * rowLen + col] + rawHeights[row * rowLen + c0] + rawHeights[row * rowLen + c1]);
        avgDiff += Math.max(0, avgN - hc) * (st === 1 ? 0.65 : 0.35);
        taps++;
      }
      const cavityAO = Math.max(0.42, Math.min(1.0, 1.0 - (avgDiff / Math.max(1, taps)) * 0.12));

      const vx = posAttr.getX(i);
      const vy = rawHeights[i];
      const vz = posAttr.getZ(i);
      const ny = Math.max(0, Math.min(1, normAttr.getY(i)));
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
      if (colonyDist < 130) vCol.lerp(cColonyDust, (1 - colonyDist / 130) * 0.38);

      if (roadDist < roadEdge + 6) {
        const rw = Math.max(0, Math.min(1, 1 - (roadDist - roadEdge) / 6));
        vCol.lerp(cRoadEdge, rw * 0.88);
      }

      let horOcc = 0;
      const sunStepDists = [20, 46, 88, 150];
      for (let s = 0; s < sunStepDists.length; s++) {
        const sd = sunStepDists[s];
        const sh = sampleBakedHeight(vx + sunDirVec.x * sd, vz + sunDirVec.z * sd);
        const rayH = vy + sunDirVec.y * sd;
        if (sh > rayH + 0.8) {
          horOcc += Math.min(1, (sh - rayH) / (sd * 0.25 + 6)) * 0.34;
        }
      }
      if (horOcc > 0.01) vCol.lerp(cSolarShadow, Math.min(0.46, horOcc * 0.55));

      const plazaDist = Math.hypot(vx, vz + 8);
      if (plazaDist < 95) vCol.lerp(cSodiumBounce, Math.pow(1 - plazaDist / 95, 1.8) * 0.22);

      vCol.multiplyScalar(0.62 + 0.38 * cavityAO);

      terrainColors[i * 3] = vCol.r;
      terrainColors[i * 3 + 1] = vCol.g;
      terrainColors[i * 3 + 2] = vCol.b;

      terrainData[i * 4] = basalt;
      terrainData[i * 4 + 1] = ejecta;
      terrainData[i * 4 + 2] = shoulder;
      terrainData[i * 4 + 3] = cavityAO;
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(terrainColors, 3));
    terrainGeo.setAttribute('aTerrainData', new THREE.BufferAttribute(terrainData, 4));
    quantizeTracked(terrainGeo);
  }

  let fastTerrainMap: THREE.Texture | null = null;
  let fastTerrainNormal: THREE.Texture | null = null;
  let fastTerrainRoughness: THREE.Texture | null = null;
  if (isSoftwareGl) {
    fastTerrainMap = trackTex(textures.regolithMap.clone());
    fastTerrainMap.wrapS = THREE.RepeatWrapping;
    fastTerrainMap.wrapT = THREE.RepeatWrapping;
    fastTerrainMap.repeat.set(112, 112);
    fastTerrainMap.anisotropy = 4;
    fastTerrainMap.needsUpdate = true;

    fastTerrainNormal = trackTex(textures.regolithNormal.clone());
    fastTerrainNormal.wrapS = THREE.RepeatWrapping;
    fastTerrainNormal.wrapT = THREE.RepeatWrapping;
    fastTerrainNormal.repeat.set(112, 112);
    fastTerrainNormal.anisotropy = 4;
    fastTerrainNormal.needsUpdate = true;

    fastTerrainRoughness = trackTex(textures.regolithRoughness.clone());
    fastTerrainRoughness.wrapS = THREE.RepeatWrapping;
    fastTerrainRoughness.wrapT = THREE.RepeatWrapping;
    fastTerrainRoughness.repeat.set(112, 112);
    fastTerrainRoughness.anisotropy = 4;
    fastTerrainRoughness.needsUpdate = true;
  }

  const terrainMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: isSoftwareGl && fastTerrainMap ? fastTerrainMap : textures.regolithMap,
      normalMap: isSoftwareGl && fastTerrainNormal ? fastTerrainNormal : textures.regolithNormal,
      normalScale: new THREE.Vector2(isSoftwareGl ? 0.85 : 0.82, isSoftwareGl ? 0.85 : 0.82),
      roughnessMap: isSoftwareGl && fastTerrainRoughness ? fastTerrainRoughness : textures.regolithRoughness,
      roughness: isEuropa ? 0.56 : 0.96,
      metalness: circuit.config.terrainMetalness ?? 0.03,
      envMapIntensity: isSoftwareGl ? (isEuropa ? 0.14 : isMars ? 0.09 : 0.05) : (circuit.config.terrainEnvIntensity ?? 0.09),
    })
  );

  // 4-Layer GPU Texture Splatting + Rotated Domain-Warped Anti-Tiling + Dual-Tone Horizon Rim (CSM-safe v3!)
  // Skipped on integrated/software GPUs where baked vertex colors + 1 planar lookup cut fragment cost by ~90%!
  if (!isSoftwareGl) {
    const sssProf = getWorldSssProfile(isMars ? 'mars' : isEuropa ? 'europa' : 'lunar');
    terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uLwSunDir = lwSharedUniforms.uLwSunDir;
    shader.uniforms.uLwEarthDir = lwSharedUniforms.uLwEarthDir;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aTerrainData;
        varying vec3 vWorldPosTri;
        varying vec3 vWorldNormTri;
        varying vec4 vTerrainData;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 triWp = modelMatrix * vec4(transformed, 1.0);
        vWorldPosTri = triWp.xyz;
        vWorldNormTri = normalize(mat3(modelMatrix) * objectNormal);
        vTerrainData = aTerrainData;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uLwSunDir;
        uniform vec3 uLwEarthDir;
        varying vec3 vWorldPosTri;
        varying vec3 vWorldNormTri;
        varying vec4 vTerrainData;

        float triHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float triNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = triHash(i);
          float b = triHash(i + vec2(1.0, 0.0));
          float c = triHash(i + vec2(0.0, 1.0));
          float d = triHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        vec2 triRot(vec2 p) {
          // ~36.7° rotation breaks repeating square tiling completely across km vistas!
          return vec2(p.x * 0.801 - p.y * 0.598, p.x * 0.598 + p.y * 0.801);
        }

        vec3 triWeights(vec3 n) {
          vec3 w = pow(max(vec3(0.0001), abs(n)), vec3(4.5));
          return w / (w.x + w.y + w.z);
        }
        ${SSS_GLSL_HELPERS}`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec3 twMap = triWeights(vWorldNormTri);
          float triSlope = 1.0 - clamp(vWorldNormTri.y, 0.0, 1.0);
          // Dual-scale rotated domain-warped anti-tiling UV coordinates
          float warp = (triNoise(vWorldPosTri.xz * 0.017) - 0.5) * 2.4;
          vec2 pXZMacro = triRot(vWorldPosTri.xz * 0.036 + warp * 0.09);
          vec2 pXZDetail = vWorldPosTri.xz * 0.135 + vec2(warp * 0.14, -warp * 0.11);
          float sCliff = 0.068;

          vec3 triAlbedo = vec3(0.0);
          if (twMap.x > 0.004) {
            vec3 colX = mix(
              texture2D(map, vWorldPosTri.zy * sCliff).rgb,
              texture2D(map, triRot(vWorldPosTri.zy * 0.14)).rgb,
              0.45
            );
            triAlbedo += colX * twMap.x;
          }
          if (twMap.y > 0.004) {
            vec3 colY = mix(
              texture2D(map, pXZMacro).rgb,
              texture2D(map, pXZDetail).rgb,
              0.48
            );
            triAlbedo += colY * twMap.y;
          }
          if (twMap.z > 0.004) {
            vec3 colZ = mix(
              texture2D(map, vWorldPosTri.xy * sCliff).rgb,
              texture2D(map, triRot(vWorldPosTri.xy * 0.14)).rgb,
              0.45
            );
            triAlbedo += colZ * twMap.z;
          }

          float mnFine = triNoise(vWorldPosTri.xz * 1.15) * 0.52 + triNoise(vWorldPosTri.xz * 3.8) * 0.48;
          float mnMacro = triNoise(vWorldPosTri.xz * 0.044 + vec2(13.7, 7.3));
          float mnBasaltNoise = smoothstep(0.58, 0.80, triNoise(vWorldPosTri.xz * 0.022 - vec2(4.1, 9.2)));

          // 4-Layer Splat Weights: basalt mare, bone ejecta, vertical bedrock scree, compacted shoulder gravel
          float wBasalt = clamp(vTerrainData.x * 0.85 + mnBasaltNoise * 0.42, 0.0, 1.0);
          float wEjecta = clamp(vTerrainData.y * 0.85, 0.0, 1.0);
          float wCliff = smoothstep(0.14, 0.44, triSlope);
          float wShoulder = clamp(vTerrainData.z, 0.0, 1.0);
          float cavAO = clamp(vTerrainData.w, 0.42, 1.0);

          ${
            isMars
              ? `// Mars iron-oxide terracotta plains, basalt mesas, sandstone canyon strata & apricot dust
          vec3 layerTint = mix(vec3(1.18, 0.72, 0.46), vec3(1.32, 0.88, 0.62), wEjecta);
          float fleck = smoothstep(0.72, 0.92, triNoise(vWorldPosTri.xz * 2.4));
          vec3 basaltCol = mix(vec3(0.55, 0.28, 0.18), vec3(0.76, 0.38, 0.22), fleck * 0.35);
          layerTint = mix(layerTint, basaltCol, wBasalt * 0.65);
          float strataCoord = vWorldPosTri.y * 0.58 + triNoise(vWorldPosTri.xz * 0.048) * 2.2;
          float strataBand = 0.82 + 0.18 * sin(strataCoord * 3.4) * cos(strataCoord * 1.4);
          float fissure = smoothstep(0.28, 0.62, abs(sin(strataCoord * 5.2 + mnFine * 1.4)));
          layerTint = mix(layerTint, vec3(0.95, 0.42, 0.20) * strataBand * (0.86 + 0.14 * fissure), wCliff * 0.76);
          float gravel = triNoise(vWorldPosTri.xz * 2.9) * 0.6 + triNoise(vWorldPosTri.xz * 7.2) * 0.4;
          vec3 shoulderCol = vec3(1.14, 0.70, 0.44) * mix(0.78, 1.18, gravel);
          layerTint = mix(layerTint, shoulderCol, wShoulder * 0.55);`
              : isEuropa
                ? `// Europa glistening glacier-white & cerulean ice, indigo crevasses & reddish tholin chaos cracks!
          vec3 layerTint = mix(vec3(0.84, 0.98, 1.18), vec3(1.06, 1.16, 1.28), wEjecta);
          float fleck = smoothstep(0.70, 0.92, triNoise(vWorldPosTri.xz * 2.2));
          vec3 basaltCol = mix(vec3(0.22, 0.46, 0.72), vec3(0.36, 0.64, 0.88), fleck * 0.4);
          layerTint = mix(layerTint, basaltCol, wBasalt * 0.68);
          float strataCoord = vWorldPosTri.y * 0.52 + triNoise(vWorldPosTri.xz * 0.048) * 2.1;
          float strataBand = 0.88 + 0.12 * sin(strataCoord * 2.8);
          float fissure = smoothstep(0.28, 0.62, abs(sin(strataCoord * 5.2 + mnFine * 1.4)));
          // Reddish-brown hydrated salt / tholin lineae fracturing icy ridges!
          layerTint = mix(layerTint, vec3(0.68, 0.36, 0.24) * strataBand * (0.84 + 0.16 * fissure), wCliff * 0.74);
          float gravel = triNoise(vWorldPosTri.xz * 2.9) * 0.6 + triNoise(vWorldPosTri.xz * 7.2) * 0.4;
          vec3 shoulderCol = vec3(0.92, 1.05, 1.22) * mix(0.84, 1.14, gravel);
          layerTint = mix(layerTint, shoulderCol, wShoulder * 0.55);`
                : `// Layer 1: Powdery bone regolith base
          vec3 layerTint = mix(vec3(0.92, 0.89, 0.84), vec3(1.12, 1.07, 0.98), wEjecta);
          // Layer 2: Compacted dark basalt mare with charcoal pyroclastic flecks
          float fleck = smoothstep(0.72, 0.92, triNoise(vWorldPosTri.xz * 2.4));
          vec3 basaltCol = mix(vec3(0.36, 0.36, 0.40), vec3(0.58, 0.57, 0.60), fleck * 0.35);
          layerTint = mix(layerTint, basaltCol, wBasalt * 0.68);
          // Layer 3: Fractured vertical bedrock scree + subtle horizontal strata
          float strataCoord = vWorldPosTri.y * 0.52 + triNoise(vWorldPosTri.xz * 0.048) * 2.1;
          float strataBand = 0.87 + 0.13 * sin(strataCoord * 2.9) * cos(strataCoord * 1.15);
          float fissure = smoothstep(0.28, 0.62, abs(sin(strataCoord * 5.2 + mnFine * 1.4)));
          layerTint = mix(layerTint, vec3(0.68, 0.63, 0.58) * strataBand * (0.86 + 0.14 * fissure), wCliff * 0.72);
          // Layer 4: Gritty compacted track-shoulder apron & loose gravel aggregate
          float gravel = triNoise(vWorldPosTri.xz * 2.9) * 0.6 + triNoise(vWorldPosTri.xz * 7.2) * 0.4;
          vec3 shoulderCol = vec3(0.86, 0.80, 0.72) * mix(0.74, 1.16, gravel);
          layerTint = mix(layerTint, shoulderCol, wShoulder * 0.55);`
          }

          float detailMod = mix(0.76, 1.16, mnFine) * mix(0.82, 1.12, mnMacro);
          diffuseColor.rgb *= triAlbedo * layerTint * detailMod * mix(0.70, 1.0, cavAO);
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          vec3 twR = triWeights(vWorldNormTri);
          float triRough = 0.0;
          if (twR.x > 0.004) triRough += texture2D(roughnessMap, vWorldPosTri.zy * 0.085).g * twR.x;
          if (twR.y > 0.004) triRough += texture2D(roughnessMap, triRot(vWorldPosTri.xz * 0.085)).g * twR.y;
          if (twR.z > 0.004) triRough += texture2D(roughnessMap, vWorldPosTri.xy * 0.085).g * twR.z;
          // Dark basalt mare floors catch slightly sharper pyroclastic sheen (~0.72); bone dust stays dead matte (~0.98)
          float rBasalt = clamp(vTerrainData.x, 0.0, 1.0);
          float rEjecta = clamp(vTerrainData.y, 0.0, 1.0);
          float targetR = mix(triRough, 0.74, rBasalt * 0.55);
          targetR = mix(targetR, 0.98, rEjecta * 0.45);
          roughnessFactor *= clamp(targetR, ${isEuropa ? '0.24, 0.68' : '0.70, 1.0'});
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 twN = triWeights(vWorldNormTri);
          float nScale = 0.092;
          float cliffBoost = 1.0 + smoothstep(0.16, 0.48, 1.0 - clamp(vWorldNormTri.y, 0.0, 1.0)) * 0.42;
          vec3 wN = normalize(vWorldNormTri);
          vec3 triWorldN = wN;
          if (twN.x > 0.004) {
            vec3 tNormX = texture2D(normalMap, vWorldPosTri.zy * nScale).xyz * 2.0 - 1.0;
            tNormX.xy *= normalScale * cliffBoost;
            triWorldN += vec3(0.0, tNormX.y, tNormX.x) * twN.x;
          }
          if (twN.y > 0.004) {
            vec3 tNormY = texture2D(normalMap, triRot(vWorldPosTri.xz * nScale)).xyz * 2.0 - 1.0;
            tNormY.xy *= normalScale;
            triWorldN += vec3(tNormY.x, 0.0, tNormY.y) * twN.y;
          }
          if (twN.z > 0.004) {
            vec3 tNormZ = texture2D(normalMap, vWorldPosTri.xy * nScale).xyz * 2.0 - 1.0;
            tNormZ.xy *= normalScale * cliffBoost;
            triWorldN += vec3(tNormZ.x, tNormZ.y, 0.0) * twN.z;
          }
          triWorldN = normalize(triWorldN);
          normal = normalize(mat3(viewMatrix) * triWorldN);
        #endif`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 tViewW = normalize(cameraPosition - vWorldPosTri);
        vec3 tNW = normalize(vWorldNormTri);
        float tFres = pow(max(0.0, 1.0 - clamp(dot(tNW, tViewW), 0.0, 1.0)), 3.6);
        float tRidge = smoothstep(0.10, 0.42, 1.0 - clamp(tNW.y, 0.0, 1.0));
        float tSunRim = smoothstep(-0.15, 0.72, dot(tNW, normalize(uLwSunDir)));
        float tEarthRim = smoothstep(-0.2, 0.68, dot(tNW, normalize(uLwEarthDir)));
        totalEmissiveRadiance += (vec3(0.95, 0.76, 0.46) * tSunRim + vec3(0.20, 0.44, 0.85) * tEarthRim * 0.65) * tFres * tRidge * 0.14;
        // Dual-Lobe Chromatic Beer-Lambert Subsurface Scattering (AO-gated so deep cracks stay dark!)
        // + sparse HDR crystalline ice / quartz regolith micro-glints!
        vec3 tSunL = normalize(uLwSunDir);
        float tCavGate = smoothstep(0.18, 0.92, clamp(vTerrainData.w, 0.0, 1.0));
        float tSssThickness = clamp((0.26 + tRidge * 0.50 + clamp(vTerrainData.y, 0.0, 1.0) * 0.36) * tCavGate, 0.0, 1.0);
        vec3 tSssBright = vec3(${sssProf.tintRgb[0].toFixed(3)}, ${sssProf.tintRgb[1].toFixed(3)}, ${sssProf.tintRgb[2].toFixed(3)});
        vec3 tSssDeep = vec3(${sssProf.deepTintRgb[0].toFixed(3)}, ${sssProf.deepTintRgb[1].toFixed(3)}, ${sssProf.deepTintRgb[2].toFixed(3)});
        totalEmissiveRadiance += evalDualLobeSSS(
          tNW,
          tViewW,
          tSunL,
          tSssBright,
          tSssDeep,
          tSssThickness,
          ${sssProf.distortion.toFixed(3)},
          ${sssProf.power.toFixed(3)},
          ${sssProf.wrap.toFixed(3)},
          ${sssProf.intensity.toFixed(3)}
        );
        float tCamDist = length(cameraPosition - vWorldPosTri);
        float tGlint = evalMicroGlint(vWorldPosTri, tNW, tViewW, tSunL, tCamDist);
        totalEmissiveRadiance += tSssBright * (tGlint * ${sssProf.glintStrength.toFixed(3)} * tCavGate);`
      );
    };
    terrainMat.customProgramCacheKey = () => `lunar-splat-pbr-v5-dlsss-${isMars ? 'mars' : isEuropa ? 'europa' : 'lunar'}`;
  }

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.renderOrder = -1;
  worldRoot.add(terrainMesh);

  // ── 4b. Distant 360° Lunar Mountain Range Ring (Colossal Hadley-Apennine / Olympus / Europa massifs framing horizon!) ──
  await maybeYield();
  const mtnRadSegs = isSoftwareGl ? 96 : 224;
  const mtnRingSegs = isSoftwareGl ? 10 : 24;
  const mtnInnerR = Math.max(14500, mapSpan * 1.15);
  const mtnOuterR = mtnInnerR + 9500;
  const mtnCx = terrainCx;
  const mtnCz = terrainCz;
  const mtnVerts: number[] = [];
  const mtnUvs: number[] = [];
  const mtnColors: number[] = [];
  const mtnIndices: number[] = [];
  const earthAng = Math.atan2(EARTH_DIRECTION.z, EARTH_DIRECTION.x);

  for (let r = 0; r <= mtnRingSegs; r++) {
    const rf = r / mtnRingSegs;
    const rad = mtnInnerR + rf * (mtnOuterR - mtnInnerR);
    const env = Math.pow(Math.sin(rf * Math.PI), 0.85);
    for (let a = 0; a <= mtnRadSegs; a++) {
      const af = a / mtnRadSegs;
      const ang = af * Math.PI * 2;
      const px = mtnCx + Math.cos(ang) * rad;
      const pz = mtnCz + Math.sin(ang) * rad;

      const r1 = 1 - Math.abs(Math.sin(ang * 8.0 + 0.55 + rf * 1.7));
      const r2 = 1 - Math.abs(Math.cos(ang * 17.0 - 1.15 - rf * 2.6));
      const r3 = 1 - Math.abs(Math.sin(ang * 33.0 + 2.1 + rf * 3.6));
      const r4 = 1 - Math.abs(Math.cos(ang * 61.0 + rf * 5.4));
      const r5 = Math.sin(ang * 97.0 - rf * 7.2) * 0.5 + 0.5;
      const terrace = Math.sin(r1 * 5.2 + rf * 4.0) * 0.04;
      const ridgeShape = r1 * r1 * 0.45 + r2 * r2 * 0.27 + r3 * r3 * 0.15 + r4 * r4 * 0.09 + r5 * 0.04 + terrace;

      const dAng = wrapAnglePi(ang - earthAng);
      const earthNotch = 1 - Math.exp(-Math.pow(dAng / 0.22, 2)) * 0.68;
      const flankBoost = Math.exp(-Math.pow((Math.abs(dAng) - 0.36) / 0.13, 2)) * 0.58;

      const peakH = (440 + Math.max(0, ridgeShape) * 1260) * (earthNotch + flankBoost);
      const py = -64 + env * peakH;

      mtnVerts.push(px, py, pz);
      mtnUvs.push(af * 64, rf * 11.5);

      // World-themed mountain scree bases -> sunlit crests with sharper geological bands
      const crest = Math.max(0, Math.min(1, (py - 28) / 260));
      const gullyShade = 0.66 + 0.34 * r3;
      const strata = 0.84 + 0.16 * Math.sin(py * 0.14 + ang * 13);
      const mbR = circuit.config.mtnBaseRgb?.[0] ?? 0.065;
      const mbG = circuit.config.mtnBaseRgb?.[1] ?? 0.062;
      const mbB = circuit.config.mtnBaseRgb?.[2] ?? 0.058;
      const mcR = circuit.config.mtnCrestRgb?.[0] ?? 0.525;
      const mcG = circuit.config.mtnCrestRgb?.[1] ?? 0.482;
      const mcB = circuit.config.mtnCrestRgb?.[2] ?? 0.418;
      const mr = (mbR + crest * crest * (mcR - mbR)) * strata * gullyShade;
      const mg = (mbG + crest * crest * (mcG - mbG)) * strata * gullyShade;
      const mb = (mbB + crest * crest * (mcB - mbB)) * strata * gullyShade;
      mtnColors.push(mr, mg, mb);
    }
  }

  for (let r = 0; r < mtnRingSegs; r++) {
    for (let a = 0; a < mtnRadSegs; a++) {
      const i0 = r * (mtnRadSegs + 1) + a;
      const i1 = i0 + 1;
      const i2 = i0 + (mtnRadSegs + 1);
      const i3 = i2 + 1;
      mtnIndices.push(i0, i2, i1, i1, i2, i3);
    }
  }

  const mtnGeo = trackGeom(new THREE.BufferGeometry());
  mtnGeo.setAttribute('position', new THREE.Float32BufferAttribute(mtnVerts, 3));
  mtnGeo.setAttribute('uv', new THREE.Float32BufferAttribute(mtnUvs, 2));
  mtnGeo.setAttribute('color', new THREE.Float32BufferAttribute(mtnColors, 3));
  mtnGeo.setIndex(mtnIndices);
  mtnGeo.computeVertexNormals();
  quantizeTracked(mtnGeo);

  const mtnMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isMars || isEuropa ? 0xffffff : 0xb4aea5,
      vertexColors: true,
      map: textures.regolithMap,
      normalMap: textures.regolithNormal,
      normalScale: new THREE.Vector2(1.55, 1.55),
      roughnessMap: textures.regolithRoughness,
      roughness: 1.0,
      metalness: 0.03,
      envMapIntensity: isEuropa ? 0.06 : 0.025,
      flatShading: false,
      side: THREE.DoubleSide,
    })
  );
  applyLunarWeathering(mtnMat, { tag: 'mtn', dustAmt: 0.08, edgeAmt: 0.0, rimStrength: 0.06 });
  const mountainMesh = new THREE.Mesh(mtnGeo, mtnMat);
  mountainMesh.castShadow = false;
  mountainMesh.receiveShadow = false;
  worldRoot.add(mountainMesh);

  // ── 5. Sculpted Organic Lunar Sand Track Ribbon ──
  await maybeYield();
  const n = circuit.samples.length;
  const cols = 9;
  const roadVerts: number[] = [];
  const roadUvs: number[] = [];
  const roadColors: number[] = [];
  const roadIndices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const smp = circuit.samples[idx];
    const hw = smp.halfWidth;
    const sinB = Math.sin(smp.bankAngle);

    const bermWaveL = 0.85 + Math.sin(idx * 0.41) * 0.34 + Math.cos(idx * 0.93) * 0.16;
    const bermWaveR = 0.85 + Math.cos(idx * 0.37) * 0.36 + Math.sin(idx * 0.87) * 0.18;
    const edgeWobbleL = Math.sin(idx * 0.29) * 1.15;
    const edgeWobbleR = Math.cos(idx * 0.31) * 1.15;

    const profile: Array<[number, number, number, number, number, number]> = [
      [-(hw + 14.0 + edgeWobbleL), -18.0, 0.0, 0.84, 0.80, 0.74],
      [-(hw + 5.2 + edgeWobbleL * 0.55), 0.78 * bermWaveL, 0.08, 0.88, 0.84, 0.78],
      [-(hw * 0.88), 0.08, 0.19, 0.90, 0.86, 0.80],
      [-(hw * 0.46), -0.02, 0.34, 0.62, 0.57, 0.52],
      [0, 0.09, 0.5, 0.84, 0.80, 0.75],
      [hw * 0.46, -0.02, 0.66, 0.62, 0.57, 0.52],
      [hw * 0.88, 0.08, 0.81, 0.90, 0.86, 0.80],
      [hw + 5.2 + edgeWobbleR * 0.55, 0.78 * bermWaveR, 0.92, 0.88, 0.84, 0.78],
      [hw + 14.0 + edgeWobbleR, -18.0, 1.0, 0.84, 0.80, 0.74],
    ];

    const v = i / n;
    for (let c = 0; c < cols; c++) {
      const [lat, dy, u, r, g, b] = profile[c];
      const px = smp.position.x + smp.right.x * lat;
      const py = smp.position.y + sinB * Math.max(-hw, Math.min(hw, lat)) + 0.05 + dy;
      const pz = smp.position.z + smp.right.z * lat;
      roadVerts.push(px, py, pz);
      roadUvs.push(u, v);
      roadColors.push(r, g, b);
    }
  }

  for (let i = 0; i < n; i++) {
    const s0 = circuit.samples[i];
    const s1 = circuit.samples[(i + 1) % n];
    if (s0.isGap && s1.isGap) continue;
    const base = i * cols;
    const next = (i + 1) * cols;
    for (let c = 0; c < cols - 1; c++) {
      roadIndices.push(base + c, base + c + 1, next + c, next + c, base + c + 1, next + c + 1);
    }
  }

  const roadGeo = trackGeom(new THREE.BufferGeometry());
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadVerts, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setAttribute('color', new THREE.Float32BufferAttribute(roadColors, 3));
  roadGeo.setIndex(roadIndices);
  roadGeo.computeVertexNormals();

  const roadMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: pal.roadMatHex,
      vertexColors: true,
      map: textures.trackMap,
      bumpMap: textures.trackBump,
      bumpScale: 0.28,
      roughness: 0.68,
      metalness: 0.06,
      envMapIntensity: 0.68,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  // Forza-grade basalt tarmac: multi-scale grain, fissures, burnished twin rubber racing grooves
  // catching Earthshine/sun/headlight specular reflections & mineral micro-flake glint!
  roadMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vRoadPosW;
        varying vec2 vRoadUv;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vRoadPosW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vRoadUv = uv;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vRoadPosW;
        varying vec2 vRoadUv;
        float rdHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float rdNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(rdHash(i), rdHash(i + vec2(1.0, 0.0)), f.x),
            mix(rdHash(i + vec2(0.0, 1.0)), rdHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec2 rdP = vRoadPosW.xz;
        float rdMacro = rdNoise(rdP * 0.24 - vec2(3.2, 5.8));
        float rdMid = rdNoise(rdP * 1.15 + vec2(7.3, -4.1));
        float rdFine = rdNoise(rdP * 4.2 + rdMid * 0.8);
        // Burnished twin rubber racing grooves aligned to track ribbon profile (u = 0.34, 0.66)
        float grooveL = exp(-pow((vRoadUv.x - 0.34) / 0.082, 2.0));
        float grooveR = exp(-pow((vRoadUv.x - 0.66) / 0.082, 2.0));
        float rdGroove = clamp(grooveL + grooveR, 0.0, 1.0);
        // Organic basalt micro-aggregate mineral flake sparkle (noise-warped so zero grid pattern)
        vec2 flakeUv = mat2(0.8, -0.6, 0.6, 0.8) * (rdP * 22.0) + vec2(rdMid * 5.7, rdMacro * 4.3);
        float rdFlake = smoothstep(0.89, 0.995, rdHash(floor(flakeUv))) * (1.0 - rdGroove * 0.45);
        // Subtle weathered micro-fissures layered cleanly over trackMap ruts & curbs
        float rdCrackA = 1.0 - smoothstep(0.0, 0.048, abs(rdNoise(rdP * 0.42 + rdMacro * 0.7) - 0.5));
        float rdGrit = mix(0.86, 1.14, rdMacro * 0.34 + rdMid * 0.36 + rdFine * 0.30);
        float rdLaneMask = smoothstep(0.14, 0.24, vRoadUv.x) * (1.0 - smoothstep(0.76, 0.86, vRoadUv.x));
        diffuseColor.rgb *= rdGrit * (1.0 - rdCrackA * 0.18) * mix(1.0, 0.84, rdGroove * rdLaneMask);
        diffuseColor.rgb += vec3(0.11, 0.12, 0.14) * rdFlake * rdLaneMask;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rdSpecBreak = rdNoise(vRoadPosW.xz * 1.45);
        float rdPatch = smoothstep(0.32, 0.78, rdNoise(vRoadPosW.xz * 0.19 + vec2(4.1, -2.7)));
        float rdGL = exp(-pow((vRoadUv.x - 0.34) / 0.088, 2.0));
        float rdGR = exp(-pow((vRoadUv.x - 0.66) / 0.088, 2.0));
        float rdLane = smoothstep(0.14, 0.22, vRoadUv.x) * (1.0 - smoothstep(0.78, 0.86, vRoadUv.x));
        float rdPolish = clamp(rdGL + rdGR, 0.0, 1.0) * rdLane;
        float rdBaseRough = mix(0.92, 0.58 + rdSpecBreak * 0.20, rdLane);
        roughnessFactor = clamp(mix(rdBaseRough, 0.27 + rdPatch * 0.15, rdPolish * 0.85), 0.24, 0.96);`
      );
  };
  roadMat.customProgramCacheKey = () => 'lunar-road-forza-v5';
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.castShadow = false;
  roadMesh.renderOrder = 0;
  worldRoot.add(roadMesh);

  // Exact zero-GC vertical raycaster against rendered road ribbon (including crown/ruts/berms) & terrain triangles
  const roadPosAttr = roadGeo.attributes.position as THREE.BufferAttribute;
  const lunarRoadSampler = createRoadRibbonGroundQuery({
    circuit,
    positions: roadPosAttr.array,
    ringCount: n,
    cols,
    closedSeamRepeated: true,
    drivableColStart: 2,
    drivableColEnd: 6,
    skipGapRings: true,
    ringSearchRadius: 3,
  });
  const lunarTerrainSampler = createHeightGridGroundQuery({
    minX: terrainMinX,
    minZ: terrainMinZ,
    span: terrainSize,
    segs: terrainSegs,
    heights: rawHeights,
    steepRockNy: 0.72,
  });
  const sampleGround = createWorldGroundSampler({
    circuit,
    roadSampler: lunarRoadSampler,
    terrainSampler: lunarTerrainSampler,
  });

  // Shared industrial materials
  const rustMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.rustPlateMap,
      normalMap: textures.rustNormal,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughnessMap: textures.rustRoughness,
      metalnessMap: textures.rustMetalness,
      aoMap: textures.rustAO,
      aoMapIntensity: 0.72,
      roughness: 0.88,
      metalness: 0.74,
    })
  );
  applyLunarWeathering(rustMetalMat, { tag: 'rustMetal', dustAmt: 0.34, edgeAmt: 0.75, rimStrength: 0.24 });
  // Shared industrial Trim Sheet PBR material (falls back gracefully to rustMetalMat during parallel build!)
  const trimSheetMat = textures.trimSheetMap
    ? trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: textures.trimSheetMap,
          normalMap: textures.trimSheetNormal,
          normalScale: new THREE.Vector2(1.05, 1.05),
          roughnessMap: textures.trimSheetRoughness,
          metalnessMap: textures.trimSheetMetalness,
          roughness: 1.0,
          metalness: 0.85,
          envMapIntensity: 0.26,
        })
      )
    : rustMetalMat;
  if (textures.trimSheetMap) {
    applyLunarWeathering(trimSheetMat, { tag: 'trimSheet', dustAmt: 0.26, edgeAmt: 0.58, rimStrength: 0.22 });
  }
  const hasTrimTex = Boolean(textures.trimSheetMap);
  const rustOrangeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc75b21,
      map: textures.rustPlateMap,
      roughness: 0.74,
      metalness: 0.38,
    })
  );
  applyLunarWeathering(rustOrangeMat, { tag: 'rustOrange', dustAmt: 0.28, edgeAmt: 0.65, rimStrength: 0.22 });
  const burntIronMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x241d19,
      roughness: 0.52,
      metalness: 0.84,
    })
  );
  applyLunarWeathering(burntIronMat, { tag: 'burntIron', dustAmt: 0.26, edgeAmt: 0.82, rimStrength: 0.26 });
  const chainIronMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b2c23,
      roughness: 0.52,
      metalness: 0.88,
    })
  );
  const burntFoilMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb58424,
      map: textures.rustPlateMap,
      bumpMap: textures.rustBump,
      bumpScale: 0.24,
      roughness: 0.34,
      metalness: 0.88,
      flatShading: true,
    })
  );
  const concreteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8b8274,
      map: textures.regolithMap,
      roughness: 0.96,
      metalness: 0.04,
      envMapIntensity: 0.16,
    })
  );
  const jerseyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: hazardStripeTex,
      roughness: 0.92,
      metalness: 0.06,
      envMapIntensity: 0.07,
    })
  );
  applyLunarWeathering(jerseyMat, { tag: 'jersey', dustAmt: 0.36, edgeAmt: 0.38, rimStrength: 0.16 });
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a1715,
      roughness: 0.94,
      metalness: 0.05,
      envMapIntensity: 0.1,
    })
  );
  const cadmiumMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xf2c200).multiplyScalar(1.42),
    })
  );
  const amberLampMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffa438).multiplyScalar(1.65),
    })
  );
  const boneRockMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xa89b87,
      roughness: 0.94,
      metalness: 0.04,
      envMapIntensity: 0.24,
      vertexColors: false,
      flatShading: false,
    })
  );
  applyLunarWeathering(boneRockMat, { tag: 'boneRock', dustAmt: 0.24, edgeAmt: 0.0, rimStrength: 0.20 });

  // Animation & culling registries (all zero-GC!)
  const flareLights: THREE.Mesh[] = [];
  const flareScales: number[] = [];
  const flareCores: THREE.Mesh[] = [];
  const flareCoreScales: number[] = [];
  const flameShaderMats: THREE.ShaderMaterial[] = [];
  const flareSmokePuffs: Array<{
    mesh: THREE.Mesh;
    basePos: THREE.Vector3;
    phase: number;
    speed: number;
    driftX: number;
    driftZ: number;
    maxRise: number;
  }> = [];
  const flareClusters: Array<{
    grp: THREE.Group;
    wx: number;
    wy: number;
    wz: number;
    flame: THREE.Mesh;
    core: THREE.Mesh;
    flameMat: THREE.ShaderMaterial;
    coreMat: THREE.ShaderMaterial;
    bs: number;
    coreBs: number;
    puffsStart: number;
    puffsCount: number;
  }> = [];
  const emberAnchors: Array<{ x: number; y: number; z: number; scale: number }> = [];
  const swayingChains: Array<{
    grp: THREE.Object3D;
    phase: number;
    amp: number;
    wx: number;
    wy: number;
    wz: number;
  }> = [];
  const wavingFlags: Array<{
    mesh: THREE.Mesh;
    baseX: Float32Array;
    baseY: Float32Array;
    phase: number;
    wx: number;
    wy: number;
    wz: number;
  }> = [];
  const beaconPositions: Array<{ x: number; y: number; z: number; phase: number; size: number }> = [];
  const rotatingRadars: Array<{
    obj: THREE.Object3D;
    speed: number;
    phase: number;
    wx: number;
    wy: number;
    wz: number;
    radius: number;
  }> = [];
  const volumetricBeamMats: THREE.ShaderMaterial[] = [];
  const reactorEntries: Array<{
    grp: THREE.Group;
    mat: THREE.ShaderMaterial;
    wx: number;
    wy: number;
    wz: number;
    radius: number;
  }> = [];
  const reactorMats: THREE.ShaderMaterial[] = [];
  const dustDevils: Array<{
    group: THREE.Group;
    baseX: number;
    baseZ: number;
    gy: number;
    radius: number;
    driftX: number;
    driftZ: number;
    speed: number;
    phase: number;
    material: THREE.ShaderMaterial;
    skirt: THREE.Mesh;
  }> = [];

  // Shared custom GLSL volumetric amber floodlight dust-beam cone material
  const makeVolumetricBeamMat = (intensity = 0.24, seed = 0) => {
    const mat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: seed },
          uColor: { value: new THREE.Color(0xffb44a) },
          uIntensity: { value: intensity },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vNormalV = normalize(normalMatrix * normal);
            vViewDir = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uPhase;
          uniform vec3 uColor;
          uniform float uIntensity;
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          void main() {
            // Soft Fresnel edge fade so cone never has hard silhouette lines
            float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
            float edge = pow(clamp(ndv, 0.0, 1.0), 1.85);
            // Smooth axial falloff from flood lamp lens (uv.y = 1) to sand floor (uv.y = 0)
            float axial = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
            // Drifting suspended lunar dust motes shimmering slowly inside beam
            float dust = ${isSoftwareGl ? '0.82 + 0.18 * sin(vUv.y * 14.0 - uTime * 1.2 + uPhase)' : '0.72 + 0.28 * sin(vUv.y * 18.0 - uTime * 1.4 + uPhase + sin(vUv.x * 12.566 + uTime * 0.6))'};
            float alpha = edge * axial * dust * uIntensity;
            gl_FragColor = vec4(uColor * alpha * 1.65, alpha);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    volumetricBeamMats.push(mat);
    return mat;
  };
  const gridBeamGeo = trackGeom(new THREE.CylinderGeometry(0.42, 4.4, 15.5, 16, 1, true));
  const gridBeamMat = makeVolumetricBeamMat(0.21, 0.4);

  const chainLinkGeo = trackGeom(
    isSoftwareGl
      ? new THREE.TorusGeometry(0.24, 0.068, 3, 6)
      : new THREE.TorusGeometry(0.24, 0.068, 5, 10)
  );
  const addCatenaryChain = (
    parent: THREE.Object3D,
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    sag: number,
    linkCount: number,
    scale = 1.0,
    swayAmp = 0.0
  ) => {
    const chainGrp = new THREE.Group();
    const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
    if (swayAmp > 0) {
      chainGrp.position.copy(mid);
    }
    const cur = new THREE.Vector3();
    const next = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < linkCount; i++) {
      const t = (i + 0.5) / linkCount;
      const tNext = Math.min(1, t + 0.04);
      cur.lerpVectors(p0, p1, t);
      cur.y -= 4 * sag * t * (1 - t);
      next.lerpVectors(p0, p1, tNext);
      next.y -= 4 * sag * tNext * (1 - tNext);
      dir.subVectors(next, cur).normalize();
      const link = new THREE.Mesh(chainLinkGeo, chainIronMat);
      link.position.copy(swayAmp > 0 ? cur.clone().sub(mid) : cur);
      link.scale.set(scale * 0.85, scale * 1.15, scale * 0.85);
      q.setFromUnitVectors(up, dir);
      link.quaternion.copy(q);
      if (i % 2 === 1) link.rotateY(Math.PI * 0.5);
      link.castShadow = !isSoftwareGl && scale >= 0.95;
      chainGrp.add(link);
    }
    // Collapse all links in this chain into ONE single draw call (preserves sway!)
    mergeGroupStaticMeshes(chainGrp, chainIronMat, !isSoftwareGl && scale >= 0.95);
    parent.add(chainGrp);
    if (swayAmp > 0) {
      parent.updateMatrixWorld(true);
      cullWorldTmp.copy(mid).applyMatrix4(parent.matrixWorld);
      swayingChains.push({
        grp: chainGrp,
        phase: p0.x * 0.37 + p0.z * 0.23,
        amp: swayAmp,
        wx: cullWorldTmp.x,
        wy: cullWorldTmp.y,
        wz: cullWorldTmp.z,
      });
    }
  };

  const hookGeo = trackGeom(new THREE.BoxGeometry(0.28, 0.42, 0.14));
  const addHangingChainDrop = (
    parent: THREE.Object3D,
    anchor: THREE.Vector3,
    links: number,
    scale = 1.0
  ) => {
    const grp = new THREE.Group();
    grp.position.copy(anchor);
    const step = 0.36 * scale;
    for (let i = 0; i < links; i++) {
      const link = new THREE.Mesh(chainLinkGeo, chainIronMat);
      link.position.y = -(i + 0.5) * step;
      link.scale.set(scale * 0.78, scale * 1.1, scale * 0.78);
      if (i % 2 === 1) link.rotation.y = Math.PI * 0.5;
      grp.add(link);
    }
    const hook = new THREE.Mesh(hookGeo, burntIronMat);
    hook.scale.setScalar(scale);
    hook.position.y = -links * step - 0.14 * scale;
    grp.add(hook);
    // Collapse all links in this hanging drop into ONE single draw call (preserves sway!)
    mergeGroupStaticMeshes(grp, chainIronMat, false);
    parent.add(grp);
    parent.updateMatrixWorld(true);
    cullWorldTmp.copy(anchor).applyMatrix4(parent.matrixWorld);
    swayingChains.push({
      grp,
      phase: anchor.x * 0.51 + anchor.y * 0.29,
      amp: 0.055,
      wx: cullWorldTmp.x,
      wy: cullWorldTmp.y,
      wz: cullWorldTmp.z,
    });
  };

  // Upgraded custom GLSL volumetric flame tongues + rising embers!
  const flareOuterGeo = trackGeom(new THREE.ConeGeometry(0.56, 2.85, 10, 6, true));
  const flareCoreGeo = trackGeom(new THREE.ConeGeometry(0.28, 1.75, 8, 4, true));
  const makeFlameMat = (phase: number, isCore: boolean) => {
    const mat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: phase },
          uIsCore: { value: isCore ? 1.0 : 0.0 },
        },
        vertexShader: `
          uniform float uTime;
          uniform float uPhase;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            float tip = smoothstep(0.0, 1.0, uv.y);
            vec3 p = position;
            p.x += sin(uTime * 11.5 + uv.y * 5.2 + uPhase) * 0.19 * tip;
            p.z += cos(uTime * 9.8 + uv.y * 4.5 + uPhase * 1.4) * 0.15 * tip;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uPhase;
          uniform float uIsCore;
          varying vec2 vUv;
          void main() {
            float y = vUv.y;
            float a = vUv.x * 6.2831853;
            float lick = 0.5 + 0.5 * sin(a * 3.0 + uTime * 12.0 - y * 8.0 + uPhase);
            float lick2 = 0.5 + 0.5 * cos(a * 5.0 - uTime * 16.0 - y * 11.0 + uPhase * 0.7);
            float shape = smoothstep(0.0, 0.14, y) * (1.0 - smoothstep(0.32 + lick * 0.35 + lick2 * 0.25, 0.98, y));
            vec3 hot = vec3(1.0, 0.94, 0.62) * 2.5;
            vec3 mid = vec3(1.0, 0.52, 0.10) * 1.95;
            vec3 tip = vec3(0.75, 0.16, 0.04) * 1.1;
            vec3 col = mix(hot, mid, smoothstep(0.08, 0.48, y));
            col = mix(col, tip, smoothstep(0.55, 0.92, y));
            if (uIsCore > 0.5) {
              col = mix(vec3(1.0, 0.98, 0.85) * 2.8, vec3(1.0, 0.72, 0.20) * 2.1, y);
            }
            float alpha = shape * mix(0.82, 0.95, uIsCore);
            if (alpha < 0.03) discard;
            gl_FragColor = vec4(col * alpha, alpha);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    flameShaderMats.push(mat);
    return mat;
  };
  const sharedBarrelGeo = trackGeom(new THREE.CylinderGeometry(0.46, 0.5, 1.32, 10));
  const sharedBarrelRimGeo = trackGeom(new THREE.TorusGeometry(0.47, 0.05, 5, 10));
  const sharedGlowPoolGeo = trackGeom(new THREE.PlaneGeometry(12.2, 12.2));
  const sharedGlowPoolMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.dustSprite,
      color: 0xff6e18,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    })
  );
  const flareSmokeGeo = trackGeom(new THREE.PlaneGeometry(2.6, 2.6));
  const flareSmokeMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.dustSprite,
      color: 0x261e1a,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const tmpWorldAnchor = new THREE.Vector3();
  let flareCounter = 0;

  const addBurningFlare = (
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    scale = 1.0,
    withBarrel = true,
    withSmoke = true
  ) => {
    const fg = new THREE.Group();
    fg.position.set(x, y, z);

    let flameY = 1.25 * scale;
    if (withBarrel) {
      const barrel = new THREE.Mesh(sharedBarrelGeo, rustOrangeMat);
      barrel.scale.setScalar(scale);
      barrel.position.y = 0.58 * scale;
      barrel.castShadow = !isSoftwareGl;
      fg.add(barrel);

      const rim = new THREE.Mesh(sharedBarrelRimGeo, burntIronMat);
      rim.scale.setScalar(scale);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 1.22 * scale;
      fg.add(rim);
      flameY = 2.48 * scale;
    }

    const phase = flareCounter++ * 1.73;
    const flameMat = makeFlameMat(phase, false);
    const flame = new THREE.Mesh(flareOuterGeo, flameMat);
    flame.scale.setScalar(scale);
    flame.position.y = flameY;
    fg.add(flame);
    flareLights.push(flame);
    flareScales.push(scale);

    const coreMat = makeFlameMat(phase + 2.1, true);
    const core = new THREE.Mesh(flareCoreGeo, coreMat);
    core.scale.setScalar(scale * 0.96);
    core.position.y = flameY - 0.38 * scale;
    fg.add(core);
    flareCores.push(core);
    flareCoreScales.push(scale * 0.96);

    const glowPool = new THREE.Mesh(sharedGlowPoolGeo, sharedGlowPoolMat);
    glowPool.scale.setScalar(scale);
    glowPool.rotation.x = -Math.PI / 2;
    glowPool.position.y = 0.16;
    fg.add(glowPool);

    if (parent !== worldRoot) parent.updateMatrixWorld(true);
    tmpWorldAnchor.set(x, y + flameY + 0.65 * scale, z).applyMatrix4(parent.matrixWorld);
    emberAnchors.push({ x: tmpWorldAnchor.x, y: tmpWorldAnchor.y, z: tmpWorldAnchor.z, scale });

    const puffsStart = flareSmokePuffs.length;
    let puffsCount = 0;
    if (withSmoke) {
      puffsCount = isSoftwareGl ? 1 : 2;
      for (let p = 0; p < puffsCount; p++) {
        const puff = new THREE.Mesh(flareSmokeGeo, flareSmokeMat);
        puff.position.copy(tmpWorldAnchor);
        worldRoot.add(puff);
        flareSmokePuffs.push({
          mesh: puff,
          basePos: tmpWorldAnchor.clone(),
          phase: p / puffsCount + (Math.abs(x * 0.13 + z * 0.07) % 1),
          speed: 0.34 + (p % 2) * 0.08,
          driftX: 3.6 * scale * (x < 0 ? -1 : 1),
          driftZ: -1.4 * scale,
          maxRise: 10.6 * scale,
        });
      }
    }
    flareClusters.push({
      grp: fg,
      wx: tmpWorldAnchor.x,
      wy: tmpWorldAnchor.y,
      wz: tmpWorldAnchor.z,
      flame,
      core,
      flameMat,
      coreMat,
      bs: scale,
      coreBs: scale * 0.96,
      puffsStart,
      puffsCount,
    });

    parent.add(fg);
  };

  // Helper to register world-space aviation beacon coordinates cleanly
  const registerBeacon = (parent: THREE.Object3D, lx: number, ly: number, lz: number, phase: number, size = 1.0) => {
    parent.updateMatrixWorld(true);
    tmpWorldAnchor.set(lx, ly, lz).applyMatrix4(parent.matrixWorld);
    beaconPositions.push({ x: tmpWorldAnchor.x, y: tmpWorldAnchor.y, z: tmpWorldAnchor.z, phase, size });
  };

  const flagTimeUniform = { value: 0 };
  const addTatteredBanner = (
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    accentHex: string,
    rotY = 0,
    customTex?: THREE.Texture
  ) => {
    const geo = trackGeom(new THREE.PlaneGeometry(w, h, 6, 3));
    const phase = x * 0.4 + z * 0.19;
    const mat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: customTex ?? textures.warFlagMap(accentHex) },
          uTime: flagTimeUniform,
          uPhase: { value: phase },
        },
        vertexShader: `
          uniform float uTime;
          uniform float uPhase;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec3 pos = position;
            float edge = max(0.0, 0.5 - pos.y * 0.25) + abs(pos.x) * 0.18;
            pos.z += sin(uTime * 5.2 + uPhase + pos.y * 1.8 + pos.x * 2.1) * 0.22 * edge;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          varying vec2 vUv;
          void main() {
            vec4 tex = texture2D(uMap, vUv);
            if (tex.a < 0.12) discard;
            gl_FragColor = tex;
          }
        `,
        side: THREE.DoubleSide,
        transparent: true,
      })
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    parent.add(mesh);
    if (parent !== worldRoot) parent.updateMatrixWorld(true);
    cullWorldTmp.set(x, y, z).applyMatrix4(parent.matrixWorld);
    wavingFlags.push({
      mesh,
      baseX: new Float32Array(0),
      baseY: new Float32Array(0),
      phase,
      wx: cullWorldTmp.x,
      wy: cullWorldTmp.y,
      wz: cullWorldTmp.z,
    });
  };

  // ── 6. Supercharged Scrap Colony Start/Finish Gantries (Floodlight Cones, Checkered Banner, Radar, Beacons) ──
  await maybeYield();
  const gantryLightAnchors: Array<{ x: number; y: number; z: number }> = [];
  const buildGantry = (sPos: number, signLabel: string, isFinish: boolean) => {
    const smp = circuit.getSampleAtS(sPos);
    const g = new THREE.Group();
    g.position.set(smp.position.x, smp.position.y, smp.position.z);
    g.rotation.y = Math.atan2(-smp.tangent.x, -smp.tangent.z);

    const span = smp.halfWidth * 2 + 12.0;
    const h = 11.8;

    for (const side of [-1, 1]) {
      const tx = side * (span * 0.5);
      // Beefed-up twin open-lattice truss towers
      for (const ox of [-1.05, 1.05]) {
        for (const oz of [-1.05, 1.05]) {
          const leg = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(0.44, h + 1.2, 0.44)), rustMetalMat);
          leg.position.set(tx + ox, h * 0.5 - 0.1, oz);
          leg.castShadow = !isSoftwareGl;
          g.add(leg);
        }
      }
      for (let ry = 1.6; ry < h + 0.2; ry += 2.35) {
        const rung = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(2.4, 0.26, 2.4)), burntIronMat);
        rung.position.set(tx, ry, 0);
        g.add(rung);
        const xStrutLen = Math.hypot(2.1, 2.35);
        const xAngle = Math.atan2(2.1, 2.35);
        for (const diag of [-1, 1]) {
          const strut = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(0.15, xStrutLen, 0.15)), rustMetalMat);
          strut.position.set(tx, ry + 1.18, 1.05);
          strut.rotation.z = diag * xAngle;
          g.add(strut);
        }
      }
      const baseFoot = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(3.4, 0.72, 3.4)), burntIronMat);
      baseFoot.position.set(tx, -0.1, 0);
      g.add(baseFoot);

      // Massive angled diagonal gusset brace
      const brace = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(0.52, h * 0.92, 0.52)), burntIronMat);
      brace.position.set(side * (span * 0.5 - 2.35), h * 0.36, 0);
      brace.rotation.z = side * 0.34;
      g.add(brace);

      // Aviation beacon mast rising cleanly above each gantry tower
      const mast = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.08, 0.14, 3.6, 6)), burntIronMat);
      mast.position.set(tx, h + 2.8, 0);
      g.add(mast);
      registerBeacon(g, tx, h + 4.7, 0, isFinish ? side * 0.8 : side * 1.4 + 2.0, 1.15);

      const pipe = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.16, 0.16, h * 0.88, 6)), rustOrangeMat);
      pipe.position.set(tx + side * 1.28, h * 0.44, 0.55);
      pipe.rotation.z = side * -0.04;
      g.add(pipe);

      // Fire-barrel braziers with volumetric GLSL flame tongues + soot + sparks!
      addBurningFlare(g, side * (smp.halfWidth + 5.2), 0, 2.2, 1.12, true, true);
      addBurningFlare(g, side * (smp.halfWidth + 7.4), 0, -2.8, 0.88, true, true);

      // Solid gantry tower base leg & brazier colliders (road span between legs remains completely open!)
      const gCos = Math.cos(g.rotation.y);
      const gSin = Math.sin(g.rotation.y);
      const legWx = smp.position.x + tx * gCos;
      const legWz = smp.position.z - tx * gSin;
      registerCollider(legWx, legWz, 2.35, smp.position.y - 2, smp.position.y + h + 4, 'pillar', true);
      for (const [fx, fz, fr] of [
        [side * (smp.halfWidth + 5.2), 2.2, 0.95],
        [side * (smp.halfWidth + 7.4), -2.8, 0.85],
      ] as Array<[number, number, number]>) {
        registerCollider(
          smp.position.x + fx * gCos + fz * gSin,
          smp.position.z - fx * gSin + fz * gCos,
          fr,
          smp.position.y - 1,
          smp.position.y + 3,
          'pillar',
          true
        );
      }

      // Tattered colony banners along outer tower edge
      addTatteredBanner(
        g,
        side * (span * 0.5 + 2.1),
        h - 4.0,
        0.55,
        1.55,
        4.8,
        '#C75B21',
        side * -0.18
      );

      // Volumetric amber floodlight bank mounted at upper shoulder shining diagonally onto the grid!
      const bankHousing = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(2.6, 0.95, 0.85)), burntIronMat);
      bankHousing.position.set(side * (span * 0.42), h - 1.55, 1.15);
      bankHousing.rotation.set(0.32, side * -0.22, side * 0.25);
      g.add(bankHousing);
      const bankLens = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(2.2, 0.56, 0.22)), amberLampMat);
      bankLens.position.set(side * (span * 0.42), h - 1.62, 1.52);
      bankLens.rotation.copy(bankHousing.rotation);
      g.add(bankLens);

      // Soft diagonal volumetric dust-beam light cone cutting across the starting grid!
      const beamPivot = new THREE.Group();
      beamPivot.position.set(side * (span * 0.42), h - 1.85, 1.55);
      beamPivot.rotation.set(0.28, 0, side * -0.44);
      const cone = new THREE.Mesh(gridBeamGeo, gridBeamMat);
      cone.position.y = -7.6;
      beamPivot.add(cone);
      g.add(beamPivot);

      if (isFinish && !isSoftwareGl) {
        g.updateMatrixWorld(true);
        tmpWorldAnchor.set(side * (smp.halfWidth - 1.0), 5.6, 3.8).applyMatrix4(g.matrixWorld);
        gantryLightAnchors.push({ x: tmpWorldAnchor.x, y: tmpWorldAnchor.y, z: tmpWorldAnchor.z });
      }
    }

    // Overhead heavy scrap box-truss beam + catwalk + rebar spikes
    const beam = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(span + 3.2, 2.35, 1.95)), burntIronMat);
    beam.position.set(0, h - 0.5, 0);
    beam.castShadow = !isSoftwareGl;
    g.add(beam);

    // Secondary lower cross-girder (Trim Band 4 girder flange) & catwalk (Trim Band 5 diamond-plate grating!)
    const lowerGirder = new THREE.Mesh(
      trackGeom(
        hasTrimTex
          ? remapUvToTrimBand(new THREE.BoxGeometry(span + 0.8, 0.48, 0.65), 4)
          : new THREE.BoxGeometry(span + 0.8, 0.48, 0.65)
      ),
      trimSheetMat
    );
    lowerGirder.position.set(0, h - 2.35, -0.55);
    g.add(lowerGirder);

    const catwalk = new THREE.Mesh(
      trackGeom(
        hasTrimTex
          ? remapUvToTrimBand(new THREE.BoxGeometry(span + 2.8, 0.26, 2.85), 5)
          : new THREE.BoxGeometry(span + 2.8, 0.26, 2.85)
      ),
      trimSheetMat
    );
    catwalk.position.set(0, h + 0.72, 0.25);
    g.add(catwalk);
    for (let sx = -span * 0.46; sx <= span * 0.47; sx += 2.35) {
      const spike = new THREE.Mesh(
        trackGeom(new THREE.ConeGeometry(0.18, 1.3 + (Math.abs(sx) % 3) * 0.35, 4)),
        burntIronMat
      );
      spike.position.set(sx, h + 1.45, 0.05);
      spike.rotation.z = Math.sin(sx * 1.4) * 0.22;
      g.add(spike);
    }

    // Iconic checkered tattered overhead banner hanging cleanly along the top catwalk underside (Start/Finish!)
    if (isFinish) {
      addTatteredBanner(
        g,
        0,
        h - 2.95,
        -0.95,
        Math.min(18.5, span * 0.62),
        2.05,
        '#F2C200',
        0,
        checkeredBannerTex
      );
    }

    const signMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.colonySignMap(signLabel, isFinish ? '#F2C200' : '#C75B21'),
        side: THREE.DoubleSide,
      })
    );
    const signW = Math.min(21.0, span * 0.72);
    const signH = signW * (176 / 768);
    const sign = new THREE.Mesh(trackGeom(new THREE.PlaneGeometry(signW, signH)), signMat);
    sign.position.set(0, h - 0.75, 1.48);
    g.add(sign);

    const signBack = sign.clone();
    signBack.position.z = -1.48;
    signBack.rotation.y = Math.PI;
    g.add(signBack);

    // Sagging catenary iron chains framing arch corners
    addCatenaryChain(
      g,
      new THREE.Vector3(-span * 0.48, h - 1.65, 1.1),
      new THREE.Vector3(-span * 0.28, h - 1.9, 1.1),
      2.35,
      15,
      1.18,
      0.032
    );
    addCatenaryChain(
      g,
      new THREE.Vector3(span * 0.28, h - 1.9, 1.1),
      new THREE.Vector3(span * 0.48, h - 1.65, 1.1),
      2.35,
      15,
      1.18,
      0.032
    );
    addCatenaryChain(
      g,
      new THREE.Vector3(-span * 0.48, h - 1.5, -1.05),
      new THREE.Vector3(span * 0.48, h - 1.5, -1.05),
      1.85,
      26,
      1.05,
      0.024
    );
    for (const dropX of [-span * 0.43, -span * 0.36, span * 0.36, span * 0.43]) {
      addHangingChainDrop(g, new THREE.Vector3(dropX, h - 1.65, 1.28), 7 + Math.round(Math.abs(dropX) % 4), 1.02);
    }
    for (const side of [-1, 1]) {
      addCatenaryChain(
        g,
        new THREE.Vector3(side * (span * 0.5 - 1.05), h - 2.6, 1.1),
        new THREE.Vector3(side * (span * 0.5 + 1.15), 2.4, 1.15),
        1.1,
        14,
        0.92,
        0.0
      );
    }

    // Overhead cadmium floodlights in cages
    const cageGeo = trackGeom(new THREE.BoxGeometry(1.22, 0.54, 0.74));
    const lampGeo = trackGeom(new THREE.BoxGeometry(0.95, 0.36, 0.54));
    for (let lx = -span * 0.34; lx <= span * 0.35; lx += span * 0.17) {
      const cage = new THREE.Mesh(cageGeo, burntIronMat);
      cage.position.set(lx, h - 3.65, 0.96);
      cage.rotation.z = Math.abs(lx) > span * 0.2 ? Math.sign(lx) * 0.14 : 0;
      g.add(cage);

      const lamp = new THREE.Mesh(lampGeo, cadmiumMat);
      lamp.position.set(lx, h - 3.68, 1.06);
      lamp.rotation.z = cage.rotation.z;
      g.add(lamp);
    }

    // Faded chalk start-line markers sunk into regolith
    const chalkRng = mulberry32(isFinish ? 701 : 709);
    const stripeMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: isFinish ? 0xd9ad1a : 0xcbc0aa,
        transparent: true,
        opacity: 0.54,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      })
    );
    const sqGeo = trackGeom(new THREE.PlaneGeometry(1.6, 1.4));
    for (let sx = -smp.halfWidth + 2.2; sx < smp.halfWidth - 1.8; sx += 3.2) {
      const sq = new THREE.Mesh(sqGeo, stripeMat);
      sq.rotation.x = -Math.PI / 2;
      sq.rotation.z = (chalkRng() - 0.5) * 0.16;
      sq.scale.set(0.92 + chalkRng() * 0.36, 0.92 + chalkRng() * 0.32, 1);
      sq.position.set(sx, 0.24, (chalkRng() - 0.5) * 0.35);
      g.add(sq);
    }
    // Collapse all chalk start-line squares into 1 single draw call per gantry!
    mergeGroupStaticMeshes(g, stripeMat, false);

    // Rotating radar dish mounted atop right gantry tower of Start/Finish!
    if (isFinish) {
      const radarPivot = new THREE.Group();
      radarPivot.position.set(span * 0.5, h + 1.15, -0.7);
      const dishPed = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.42, 0.55, 1.4, 8)), burntIronMat);
      dishPed.position.y = 0.7;
      radarPivot.add(dishPed);
      const dishCup = new THREE.Mesh(
        trackGeom(new THREE.SphereGeometry(2.6, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.42)),
        rustOrangeMat
      );
      dishCup.position.set(0, 2.2, 0);
      dishCup.rotation.x = -Math.PI * 0.62;
      radarPivot.add(dishCup);
      const feedHorn = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.08, 0.14, 2.1, 6)), burntIronMat);
      feedHorn.position.set(0, 2.9, 1.25);
      feedHorn.rotation.x = 0.92;
      radarPivot.add(feedHorn);
      g.add(radarPivot);
      g.updateMatrixWorld(true);
      cullWorldTmp.set(span * 0.5, h + 2.2, -0.7).applyMatrix4(g.matrixWorld);
      rotatingRadars.push({
        obj: radarPivot,
        speed: 0.62,
        phase: 0.3,
        wx: cullWorldTmp.x,
        wy: cullWorldTmp.y,
        wz: cullWorldTmp.z,
        radius: 6,
      });
    }

    // Batch repeated static gantry steel trusses into 2 draw calls instead of ~60!
    mergeGroupStaticMeshes(g, rustMetalMat, !isSoftwareGl, false);
    mergeGroupStaticMeshes(g, burntIronMat, !isSoftwareGl, false);

    worldRoot.add(g);
    registerLandmarkCull(g, smp.position.x, smp.position.y + 6, smp.position.z, span * 0.65 + 12, 1200, true);
  };

  buildGantry(0, 'SCRAP COLONY GP', true);
  buildGantry(circuit.totalLength - 220, 'EARTHRISE STRAIGHT', false);

  // ── 6b. Iconic Wasteland Skyline: Cooling Towers, Construction Cranes, Habitat Domes, Landers, Rovers, Reactor Pylons ──
  await maybeYield();
  const domeInteriorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0c0a09,
      roughness: 0.96,
      metalness: 0.12,
      side: THREE.BackSide,
    })
  );

  // Towering hyperbolic industrial cooling towers framing Scrap Colony flanks (zero Earth sightline block!)
  const coolingPoints: THREE.Vector2[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const rad = 11.5 * Math.sqrt(1 + Math.pow((t - 0.62) / 0.38, 2) * 0.42) * (1 - t * 0.12);
    coolingPoints.push(new THREE.Vector2(rad, t * 48));
  }
  const coolingGeo = trackGeom(new THREE.LatheGeometry(coolingPoints, isSoftwareGl ? 16 : 22));
  if (hasTrimTex) {
    // Use Band 7 (weathered regolith-dusted concrete base) with wider U wrap so tower reads monolithic, not pinstriped!
    const uvAttr = coolingGeo.attributes.uv;
    if (uvAttr instanceof THREE.BufferAttribute && uvAttr.array instanceof Float32Array) {
      for (let i = 0; i < uvAttr.count; i++) uvAttr.setX(i, uvAttr.getX(i) * 0.55);
      uvAttr.needsUpdate = true;
    }
    remapUvToTrimBand(coolingGeo, 7);
  }
  quantizeTracked(coolingGeo);
  const coolingMat = trackMat(
    hasTrimTex
      ? new THREE.MeshStandardMaterial({
          color: 0x746d64,
          map: textures.trimSheetMap,
          normalMap: textures.trimSheetNormal,
          normalScale: new THREE.Vector2(0.38, 0.38),
          roughnessMap: textures.trimSheetRoughness,
          metalnessMap: textures.trimSheetMetalness,
          roughness: 1.0,
          metalness: 0.18,
          envMapIntensity: 0.10,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshStandardMaterial({
          color: 0x625a50,
          map: textures.rustPlateMap,
          roughness: 0.92,
          metalness: 0.18,
          side: THREE.DoubleSide,
        })
  );
  applyLunarWeathering(coolingMat, { tag: 'cooling', dustAmt: 0.28, edgeAmt: 0.24, rimStrength: 0.20 });
  const buildCoolingTower = (x: number, z: number, scale: number) => {
    const y = getRenderedY(x, z);
    const tg = new THREE.Group();
    tg.position.set(x, y - 5.5, z);
    tg.scale.setScalar(scale);
    const shell = new THREE.Mesh(coolingGeo, coolingMat);
    shell.castShadow = !isSoftwareGl;
    shell.receiveShadow = true;
    tg.add(shell);
    const collar = new THREE.Mesh(trackGeom(new THREE.TorusGeometry(12.05, 0.85, 6, 20)), burntIronMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 47.6;
    tg.add(collar);
    // Faint warm furnace core glow deep inside throat
    const glowDisk = new THREE.Mesh(
      trackGeom(new THREE.CircleGeometry(9.6, 16)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(0xc75b21).multiplyScalar(1.35),
          transparent: true,
          opacity: 0.42,
        })
      )
    );
    glowDisk.rotation.x = -Math.PI / 2;
    glowDisk.position.y = 36;
    tg.add(glowDisk);
    registerBeacon(tg, 12.05, 49.0, 0, x * 0.1, 1.35);
    registerBeacon(tg, -12.05, 49.0, 0, x * 0.1 + 1.5, 1.35);
    worldRoot.add(tg);
    registerCollider(x, z, 12.8 * scale, y - 6, y + 49 * scale, 'structure');
    landmarks.push({ x, z, kind: 'tower' });
    registerLandmarkCull(tg, x, y + 22 * scale, z, 34 * scale, 1300, true);
  };
  buildCoolingTower(-78, -112, 1.08);
  buildCoolingTower(86, -158, 0.92);

  // Towering rusted skeletal shipyard crane silhouettes
  const buildWastelandCrane = (x: number, z: number, rotY: number, height = 42) => {
    const y = getRenderedY(x, z);
    const cg = new THREE.Group();
    cg.position.set(x, y - 3.5, z);
    cg.rotation.y = rotY;
    // Main lattice mast
    for (const cx of [-1.4, 1.4]) {
      for (const cz of [-1.4, 1.4]) {
        const leg = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(0.42, height, 0.42)), rustMetalMat);
        leg.position.set(cx, height * 0.5, cz);
        leg.castShadow = !isSoftwareGl;
        cg.add(leg);
      }
    }
    for (let ry = 4; ry < height; ry += 4.5) {
      const bay = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(3.1, 0.28, 3.1)), burntIronMat);
      bay.position.y = ry;
      cg.add(bay);
    }
    // Rotating jib arm + counterweight
    const jibPivot = new THREE.Group();
    jibPivot.position.y = height;
    const jib = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(38, 1.6, 1.8)), rustOrangeMat);
    jib.position.set(11, 1.2, 0);
    jib.rotation.z = 0.08;
    jibPivot.add(jib);
    const counterweight = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(6.5, 3.2, 3.0)), burntIronMat);
    counterweight.position.set(-8.5, 0.6, 0);
    jibPivot.add(counterweight);
    // Dangling heavy iron hook chain from jib tip!
    addHangingChainDrop(jibPivot, new THREE.Vector3(24.5, 2.0, 0), 16, 1.35);
    cg.add(jibPivot);
    // Batch repeated static crane tower legs & bays into 2 draw calls!
    mergeGroupStaticMeshes(cg, rustMetalMat, !isSoftwareGl, false);
    mergeGroupStaticMeshes(cg, burntIronMat, false, false);
    rotatingRadars.push({ obj: jibPivot, speed: 0.045, phase: z * 0.1, wx: x, wy: y + height, wz: z, radius: 34 });
    registerBeacon(cg, 0, height + 3.2, 0, z * 0.08, 1.25);
    worldRoot.add(cg);
    registerCollider(x, z, 2.85, y - 4, y + height + 3, 'structure');
    landmarks.push({ x, z, kind: 'crane' });
    registerLandmarkCull(cg, x, y + height * 0.55, z, height * 0.9 + 18, 1300, true);
  };
  buildWastelandCrane(-64, -44, -0.45, 38);
  buildWastelandCrane(70, -78, 2.45, 44);

  // Towering glowing Fuel-Reactor Pylons marking dramatic corner zones across the circuit!
  const makeReactorGlowMat = (phase: number) => {
    const mat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: phase },
          uColor: { value: new THREE.Color(0xf2a800) },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uPhase;
          uniform vec3 uColor;
          varying vec2 vUv;
          void main() {
            float pulse = 0.72 + 0.28 * sin(uTime * 3.8 + uPhase - vUv.y * 8.0);
            float scan = 0.65 + 0.35 * sin(vUv.y * 28.0 - uTime * 5.2 + uPhase);
            vec3 col = mix(vec3(0.95, 0.36, 0.08), vec3(1.0, 0.88, 0.32), scan) * (1.75 * pulse);
            gl_FragColor = vec4(col, 0.92);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    reactorMats.push(mat);
    return mat;
  };
  const buildFuelReactorPylon = (x: number, z: number, height: number, phase: number) => {
    const y = getRenderedY(x, z);
    const rg = new THREE.Group();
    rg.position.set(x, y - 1.8, z);

    // 3 armored tripod buttress legs
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(1.15, 11.5, 1.15)), burntIronMat);
      leg.position.set(Math.cos(a) * 3.4, 4.4, Math.sin(a) * 3.4);
      leg.rotation.z = Math.cos(a) * 0.42;
      leg.rotation.x = -Math.sin(a) * 0.42;
      rg.add(leg);
    }
    // Central dark containment column + glowing plasma core jacket
    const rMat = makeReactorGlowMat(phase);
    const core = new THREE.Mesh(
      trackGeom(new THREE.CylinderGeometry(1.65, 1.95, height, 10)),
      rMat
    );
    core.position.y = height * 0.5 + 3.0;
    rg.add(core);
    // Horizontal armored cooling fins / containment rings
    for (let ry = 5.5; ry < height + 2; ry += 3.6) {
      const fin = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(2.85, 2.85, 0.55, 8)), burntIronMat);
      fin.position.y = ry;
      rg.add(fin);
    }
    const cap = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.9, 2.4, 2.6, 8)), rustOrangeMat);
    cap.position.y = height + 4.3;
    rg.add(cap);
    registerBeacon(rg, 0, height + 6.4, 0, phase, 1.25);
    worldRoot.add(rg);
    registerCollider(x, z, 3.85, y - 2, y + height + 6, 'structure');
    landmarks.push({ x, z, kind: 'reactor' });
    reactorEntries.push({ grp: rg, mat: rMat, wx: x, wy: y + height * 0.5, wz: z, radius: height * 0.65 + 8 });
    registerLandmarkCull(rg, x, y + height * 0.5, z, height * 0.65 + 10, 950, false);
  };
  for (const [frac, side, h] of [
    [0.24, 1, 21],
    [0.37, 1, 24],
    [0.50, -1, 22],
    [0.64, -1, 25],
    [0.82, 1, 20],
  ] as Array<[number, number, number]>) {
    const smp = circuit.getSampleAtS(circuit.totalLength * frac);
    const off = smp.halfWidth + 16.0;
    buildFuelReactorPylon(
      smp.position.x + smp.right.x * side * off,
      smp.position.z + smp.right.z * side * off,
      h,
      frac * 14.0
    );
  }

  // Wrecked breached habitat domes
  const buildHabitatDome = (x: number, z: number, radius: number, rotY: number, breachWidth = 0.95) => {
    const hC = getRenderedY(x, z);
    const hMin = Math.min(
      hC,
      getRenderedY(x + radius * 0.9, z),
      getRenderedY(x - radius * 0.9, z),
      getRenderedY(x, z + radius * 0.9),
      getRenderedY(x, z - radius * 0.9)
    );
    const dg = new THREE.Group();
    dg.position.set(x, hMin + 0.4, z);
    dg.rotation.y = rotY;

    const shell = new THREE.Mesh(
      trackGeom(
        new THREE.SphereGeometry(radius, 20, 14, breachWidth * 0.5, Math.PI * 2 - breachWidth, 0.16, Math.PI * 0.48)
      ),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x8a7b6a,
          map: textures.rustPlateMap,
          bumpMap: textures.rustBump,
          bumpScale: 0.3,
          roughness: 0.92,
          metalness: 0.28,
          side: THREE.DoubleSide,
        })
      )
    );
    shell.castShadow = !isSoftwareGl;
    shell.receiveShadow = true;
    dg.add(shell);

    dg.add(
      new THREE.Mesh(
        trackGeom(new THREE.SphereGeometry(radius * 0.94, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)),
        domeInteriorMat
      )
    );

    for (let r = 0; r < 4; r++) {
      const rib = new THREE.Mesh(
        trackGeom(new THREE.TorusGeometry(radius * 1.01, Math.max(0.28, radius * 0.025), 6, 20, Math.PI)),
        burntIronMat
      );
      rib.rotation.y = (r / 4) * Math.PI;
      if (r === 1) rib.rotation.z = 0.08;
      dg.add(rib);
    }
    const baseRing = new THREE.Mesh(
      trackGeom(new THREE.TorusGeometry(radius * 0.99, Math.max(0.42, radius * 0.034), 6, 20)),
      burntIronMat
    );
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.6;
    dg.add(baseRing);

    const foundation = new THREE.Mesh(
      trackGeom(new THREE.CylinderGeometry(radius * 0.99, radius * 1.12, 20.0, 20)),
      rustMetalMat
    );
    foundation.position.y = -9.6;
    foundation.castShadow = !isSoftwareGl;
    foundation.receiveShadow = true;
    dg.add(foundation);

    for (let t = 0; t < 4; t++) {
      const side = t % 2 === 0 ? 1 : -1;
      const plate = new THREE.Mesh(
        trackGeom(new THREE.BoxGeometry(radius * 0.34, radius * 0.28, 0.22)),
        t === 0 ? rustOrangeMat : rustMetalMat
      );
      const ang = side * (breachWidth * 0.5 + 0.04);
      const elev = 0.22 + t * 0.24;
      plate.position.set(
        Math.cos(ang) * Math.cos(elev) * (radius * 1.02),
        Math.sin(elev) * (radius * 1.02),
        Math.sin(ang) * Math.cos(elev) * (radius * 1.02)
      );
      plate.rotation.set(0.45 * side, ang + 0.65 * side, 0.3 * side);
      dg.add(plate);
    }

    for (let p = 0; p < 5; p++) {
      const patch = new THREE.Mesh(
        trackGeom(new THREE.BoxGeometry(radius * 0.4, radius * 0.32, 0.18)),
        rustMetalMat
      );
      const a = breachWidth + 0.55 + (p / 5) * (Math.PI * 2 - breachWidth - 1.1);
      const elev = 0.28 + (p % 2) * 0.2;
      patch.position.set(
        Math.cos(a) * Math.cos(elev) * (radius * 0.995),
        Math.sin(elev) * (radius * 0.995),
        Math.sin(a) * Math.cos(elev) * (radius * 0.995)
      );
      patch.lookAt(0, 0, 0);
      dg.add(patch);
    }

    const soot = new THREE.Mesh(
      trackGeom(new THREE.PlaneGeometry(radius * 1.35, radius * 1.1)),
      trackMat(
        new THREE.MeshBasicMaterial({
          map: textures.dustSprite,
          color: 0x0b0807,
          transparent: true,
          opacity: 0.58,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
        })
      )
    );
    soot.rotation.x = -Math.PI / 2;
    soot.position.set(radius * 0.95, 0.85, 0);
    dg.add(soot);

    const lockR = Math.min(2.85, radius * 0.155);
    const lockLen = radius * 0.52;
    const lock = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(lockR, lockR, lockLen, 8)), rustMetalMat);
    lock.rotation.z = Math.PI / 2;
    lock.position.set(radius * 0.96, lockR * 0.95, 0);
    dg.add(lock);
    const lockCollar = new THREE.Mesh(trackGeom(new THREE.TorusGeometry(lockR * 1.03, 0.24, 6, 12)), burntIronMat);
    lockCollar.rotation.y = Math.PI / 2;
    lockCollar.position.set(radius * 0.96 + lockLen * 0.5, lockR * 0.95, 0);
    dg.add(lockCollar);
    const lockPier = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(lockLen * 0.72, 10, lockR * 1.75)), rustMetalMat);
    lockPier.position.set(radius * 1.02, -5.0 + lockR * 0.35, 0);
    dg.add(lockPier);
    addHangingChainDrop(dg, new THREE.Vector3(radius * 0.96 + lockLen * 0.48, lockR * 1.78, -lockR * 0.35), 5, 0.8);
    addHangingChainDrop(dg, new THREE.Vector3(radius * 0.96 + lockLen * 0.48, lockR * 1.78, lockR * 0.35), 4, 0.8);

    const ladderGrp = new THREE.Group();
    ladderGrp.position.set(radius * 0.65, 0.4, radius * 0.72);
    ladderGrp.rotation.set(-0.34, 0.78, 0.22);
    for (const railX of [-0.42, 0.42]) {
      const rail = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(0.14, radius * 0.92, 0.14)), rustOrangeMat);
      rail.position.set(railX, radius * 0.42, 0);
      ladderGrp.add(rail);
    }
    for (let ry = 0.8; ry < radius * 0.82; ry += 1.15) {
      const rung = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(0.92, 0.09, 0.09)), burntIronMat);
      rung.position.y = ry;
      ladderGrp.add(rung);
    }
    dg.add(ladderGrp);

    const mast = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.16, 0.34, radius * 1.35, 6)), rustOrangeMat);
    mast.position.set(radius * 0.14, radius * 0.95, 0);
    mast.rotation.z = 0.38;
    dg.add(mast);
    const crossArm = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(radius * 0.56, 0.16, 0.16)), burntIronMat);
    crossArm.position.set(-radius * 0.08, radius * 1.38, 0);
    crossArm.rotation.z = -0.22;
    dg.add(crossArm);

    mergeGroupStaticMeshes(dg, burntIronMat, false, false);
    mergeGroupStaticMeshes(dg, rustMetalMat, !isSoftwareGl, true);
    worldRoot.add(dg);
    registerCollider(x, z, radius * 1.04, hMin - 10, hMin + radius * 1.15, 'structure');
    const lockWx = x + Math.cos(rotY) * (radius * 0.98);
    const lockWz = z - Math.sin(rotY) * (radius * 0.98);
    registerCollider(lockWx, lockWz, Math.min(3.1, radius * 0.2), hMin - 6, hMin + 7, 'structure');
    landmarks.push({ x, z, kind: 'dome' });
    registerLandmarkCull(dg, x, hMin + radius * 0.5, z, radius * 1.65 + 8, 1250, true);
  };

  buildHabitatDome(-70, -58, 16, 0.35, 1.05);
  buildHabitatDome(74, -98, 22, -0.42, 1.15);
  buildHabitatDome(-72, -195, 19, 0.65, 0.95);
  buildHabitatDome(70, -245, 14, -0.35, 1.1);
  buildHabitatDome(-70, 130, 17, 0.5, 0.9);

  // Crashed Apollo Lunar Landers
  await maybeYield();
  const buildCrashedLander = (x: number, z: number, tiltX: number, tiltZ: number) => {
    const y = getRenderedY(x, z);
    const lg = new THREE.Group();
    lg.position.set(x, y + 1.15, z);
    lg.rotation.set(tiltX, tiltX * 2.1 + 0.5, tiltZ);

    const descentStage = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(2.85, 3.15, 2.35, 8)), burntFoilMat);
    descentStage.castShadow = !isSoftwareGl;
    descentStage.receiveShadow = true;
    lg.add(descentStage);

    const collar = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(2.96, 3.04, 0.42, 8)), burntIronMat);
    collar.position.y = 1.02;
    lg.add(collar);

    const ascentCab = new THREE.Mesh(trackGeom(new THREE.DodecahedronGeometry(2.15, 0)), rustMetalMat);
    ascentCab.position.set(0.35, 2.55, -0.2);
    ascentCab.rotation.set(0.18, 0.4, -0.22);
    ascentCab.castShadow = !isSoftwareGl;
    lg.add(ascentCab);

    const hatch = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(1.15, 0.85, 0.35)), burntIronMat);
    hatch.position.set(0.35, 2.75, 1.72);
    hatch.rotation.x = -0.25;
    lg.add(hatch);

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const buckled = i === 2;
      const legLen = buckled ? 4.4 : 5.6;
      const leg = new THREE.Mesh(
        trackGeom(new THREE.CylinderGeometry(0.16, 0.22, legLen, 6)),
        i % 2 === 0 ? burntIronMat : rustOrangeMat
      );
      leg.position.set(Math.cos(a) * 3.1, buckled ? -1.1 : -0.65, Math.sin(a) * 3.1);
      leg.rotation.z = Math.cos(a) * (buckled ? 0.92 : 0.62);
      leg.rotation.x = -Math.sin(a) * (buckled ? 0.92 : 0.62);
      lg.add(leg);

      const pad = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.68, 0.82, 0.22, 8)), rustMetalMat);
      pad.position.set(
        Math.cos(a) * (buckled ? 4.65 : 4.35),
        buckled ? -2.25 : -2.65,
        Math.sin(a) * (buckled ? 4.65 : 4.35)
      );
      pad.rotation.z = buckled ? 0.38 : 0.08;
      lg.add(pad);
    }

    const bell = new THREE.Mesh(trackGeom(new THREE.ConeGeometry(1.15, 2.1, 10, 1, true)), burntIronMat);
    bell.position.set(-4.2, -1.75, 2.4);
    bell.rotation.set(1.25, 0.5, 0.4);
    lg.add(bell);

    for (let d = 0; d < 4; d++) {
      const ang = (d / 4) * Math.PI * 2 + 0.4;
      const chunk = new THREE.Mesh(
        trackGeom(new THREE.BoxGeometry(1.4 + d * 0.2, 0.24, 1.05)),
        d % 2 === 0 ? burntFoilMat : rustMetalMat
      );
      chunk.position.set(Math.cos(ang) * (5.2 + d * 0.5), -1.8, Math.sin(ang) * (5.2 + d * 0.4));
      chunk.rotation.set(0.15 * d, ang, 0.22 - d * 0.1);
      lg.add(chunk);
    }

    worldRoot.add(lg);
    registerCollider(x, z, 4.4, y - 3, y + 6.2, 'structure');
    landmarks.push({ x, z, kind: 'lander' });
    registerLandmarkCull(lg, x, y + 1.2, z, 12, 850, true);
  };
  buildCrashedLander(29.5, -38, 0.26, -0.32);
  buildCrashedLander(-31, -112, -0.28, 0.38);
  buildCrashedLander(415, 20, 0.35, -0.45);
  buildCrashedLander(485, 210, -0.42, 0.32);
  buildCrashedLander(250, -300, 0.55, 0.22);

  // Bare tubular Lunar Rover Skeleton Wrecks
  await maybeYield();
  const roverWheelGeo = trackGeom(new THREE.TorusGeometry(0.62, 0.16, 6, 12));
  const roverSpokeGeo = trackGeom(new THREE.BoxGeometry(1.18, 0.08, 0.08));
  const buildRoverSkeleton = (x: number, z: number, rotY: number, tiltZ: number) => {
    const y = getRenderedY(x, z);
    const rg = new THREE.Group();
    rg.position.set(x, y + 0.52, z);
    rg.rotation.set(0.08, rotY, tiltZ);

    for (const side of [-0.72, 0.72]) {
      const rail = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(0.14, 0.16, 4.4)), burntIronMat);
      rail.position.set(side, 0.28, 0);
      rg.add(rail);
    }
    for (let cz = -1.9; cz <= 1.95; cz += 0.95) {
      const xBar = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(1.56, 0.12, 0.14)), rustMetalMat);
      xBar.position.set(0, 0.28, cz);
      rg.add(xBar);
    }
    const batt = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(1.22, 0.62, 1.05)), rustOrangeMat);
    batt.position.set(0, 0.62, 1.38);
    batt.rotation.z = 0.08;
    rg.add(batt);
    const hoop = new THREE.Mesh(trackGeom(new THREE.TorusGeometry(0.84, 0.08, 5, 12, Math.PI)), burntIronMat);
    hoop.position.set(0, 0.36, 0.25);
    hoop.rotation.x = -0.18;
    rg.add(hoop);
    const column = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.06, 0.08, 1.35, 6)), rustMetalMat);
    column.position.set(-0.22, 0.78, -0.78);
    column.rotation.x = 0.52;
    rg.add(column);
    const dishMast = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.05, 0.07, 1.9, 6)), rustMetalMat);
    dishMast.position.set(0.55, 1.15, -1.55);
    dishMast.rotation.z = -0.34;
    rg.add(dishMast);
    const dish = new THREE.Mesh(trackGeom(new THREE.RingGeometry(0.28, 0.85, 8, 1, 0, Math.PI * 1.45)), burntFoilMat);
    dish.position.set(0.88, 1.95, -1.55);
    dish.rotation.set(0.6, 0.4, -0.3);
    rg.add(dish);

    const wheelSlots: Array<[number, number, boolean]> = [
      [-1.08, -1.55, false],
      [1.08, -1.55, false],
      [-1.08, 1.55, true],
      [1.08, 1.55, false],
    ];
    for (const [wx, wz, detached] of wheelSlots) {
      const wg = new THREE.Group();
      const wMesh = new THREE.Mesh(roverWheelGeo, burntIronMat);
      wMesh.rotation.y = Math.PI / 2;
      wg.add(wMesh);
      for (let sp = 0; sp < 3; sp++) {
        const spoke = new THREE.Mesh(roverSpokeGeo, rustMetalMat);
        spoke.rotation.x = (sp / 3) * Math.PI;
        wg.add(spoke);
      }
      if (detached) {
        wg.position.set(wx - 1.35, -0.18, wz + 0.85);
        wg.rotation.set(0.32, 0.48, 1.32);
      } else {
        wg.position.set(wx, 0.14, wz);
      }
      rg.add(wg);
    }
    worldRoot.add(rg);
    registerCollider(x, z, 2.3, y - 1.5, y + 2.8, 'structure', true);
    registerLandmarkCull(rg, x, y + 1.0, z, 8, 700, true);
  };
  buildRoverSkeleton(-36, -26, 0.62, -0.16);
  buildRoverSkeleton(38, -62, -0.84, 0.14);
  buildRoverSkeleton(-40, -142, 1.15, -0.12);
  for (const [frac, side] of [
    [0.34, 1],
    [0.54, -1],
  ] as Array<[number, number]>) {
    const smp = circuit.getSampleAtS(circuit.totalLength * frac);
    const off = smp.halfWidth + 12.0;
    buildRoverSkeleton(
      smp.position.x + smp.right.x * side * off,
      smp.position.z + smp.right.z * side * off,
      Math.atan2(smp.tangent.x, smp.tangent.z) + side * 0.7,
      side * 0.18
    );
  }

  // Tilted lattice comm towers with blinking red aviation warning beacons!
  await maybeYield();
  const buildCommTower = (x: number, z: number, height: number, tiltX: number, tiltZ: number) => {
    const y = getRenderedY(x, z);
    const tg = new THREE.Group();
    tg.position.set(x, y - 0.5, z);
    tg.rotation.set(tiltX, 0.35, tiltZ);

    const spread = 1.65;
    for (const cx of [-1, 1]) {
      for (const cz of [-1, 1]) {
        const leg = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(0.28, height, 0.28)), rustMetalMat);
        leg.position.set(cx * spread * 0.6, height * 0.5, cz * spread * 0.6);
        leg.rotation.z = cx * 0.05;
        leg.rotation.x = -cz * 0.05;
        leg.castShadow = !isSoftwareGl;
        tg.add(leg);
      }
    }
    for (let ry = 3.2; ry < height - 1; ry += 3.4) {
      const w = Math.max(0.9, spread * 1.45 * (1 - ry / (height * 1.35)));
      const ring = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(w, 0.18, w)), burntIronMat);
      ring.position.y = ry;
      tg.add(ring);
    }
    const dish = new THREE.Mesh(trackGeom(new THREE.ConeGeometry(2.6, 0.9, 10, 1, true)), rustOrangeMat);
    dish.position.set(1.4, height * 0.76, 0.4);
    dish.rotation.set(0.85, 0.3, -0.9);
    tg.add(dish);
    addHangingChainDrop(tg, new THREE.Vector3(1.1, height * 0.68, 0), 9, 0.95);
    registerBeacon(tg, 0, height + 0.6, 0, x * 0.13 + z * 0.07, 1.05);

    const upVec = new THREE.Vector3(0, 1, 0);
    for (const [ax, ay, az, gx, gz] of [
      [-0.9, height * 0.72, 0, -10.5, 3.8],
      [0.9, height * 0.64, -0.4, 9.8, -4.2],
      [0.0, height * 0.58, 0.9, 1.5, 9.2],
    ] as Array<[number, number, number, number, number]>) {
      const startPt = new THREE.Vector3(ax, ay, az);
      const endPt = new THREE.Vector3(gx, -2.5, gz);
      const delta = new THREE.Vector3().subVectors(endPt, startPt);
      const wire = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.055, 0.055, delta.length(), 5)), burntIronMat);
      wire.position.copy(startPt).addScaledVector(delta, 0.5);
      wire.quaternion.setFromUnitVectors(upVec, delta.clone().normalize());
      tg.add(wire);
    }
    worldRoot.add(tg);
    registerCollider(x, z, 2.35, y - 2, y + height + 2, 'structure');
    landmarks.push({ x, z, kind: 'tower' });
    registerLandmarkCull(tg, x, y + height * 0.5, z, height * 0.65 + 14, 1200, true);
  };
  buildCommTower(-52, -24, 24, 0.08, -0.14);
  buildCommTower(58, -126, 21, -0.06, 0.12);

  const buildScrapShed = (x: number, z: number, rotY: number) => {
    const y = getRenderedY(x, z);
    const sg = new THREE.Group();
    sg.position.set(x, y - 0.3, z);
    sg.rotation.y = rotY;
    const body = new THREE.Mesh(
      trackGeom(
        hasTrimTex
          ? remapUvToTrimBand(new THREE.BoxGeometry(8.2, 3.8, 4.4), 0)
          : new THREE.BoxGeometry(8.2, 3.8, 4.4)
      ),
      trimSheetMat
    );
    body.position.y = 1.9;
    body.castShadow = !isSoftwareGl;
    body.receiveShadow = true;
    sg.add(body);
    const roof = new THREE.Mesh(
      trackGeom(
        hasTrimTex
          ? remapUvToTrimBand(new THREE.BoxGeometry(9.4, 0.32, 5.2), 5)
          : new THREE.BoxGeometry(9.4, 0.32, 5.2)
      ),
      hasTrimTex ? trimSheetMat : rustOrangeMat
    );
    roof.position.set(0.3, 4.05, 0);
    roof.rotation.z = -0.16;
    sg.add(roof);
    const crate = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(3.2, 2.2, 2.6)), burntIronMat);
    crate.position.set(-5.6, 1.0, 0.9);
    crate.rotation.y = 0.28;
    sg.add(crate);
    worldRoot.add(sg);
    registerCollider(x, z, 4.5, y - 2, y + 4.8, 'structure');
    landmarks.push({ x, z, kind: 'shed' });
    registerLandmarkCull(sg, x, y + 2.2, z, 12, 900, true);
  };
  buildScrapShed(39, -18, -0.35);
  buildScrapShed(-33, -92, 0.42);
  buildScrapShed(38, -72, 0.18);

  const buildWarningSign = (
    x: number,
    z: number,
    rotY: number,
    label: string,
    accentHex: string,
    width = 6.4,
    tiltZ = 0.07
  ) => {
    const y = getRenderedY(x, z);
    const sg = new THREE.Group();
    sg.position.set(x, y - 0.25, z);
    sg.rotation.y = rotY;
    sg.rotation.z = tiltZ;

    const h = width * (176 / 768) * 1.45;
    for (const px of [-width * 0.36, width * 0.36]) {
      const post = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.14, 0.17, 5.2, 6)), burntIronMat);
      post.position.set(px, 2.4, 0);
      post.castShadow = !isSoftwareGl;
      sg.add(post);
    }
    const board = new THREE.Mesh(
      trackGeom(new THREE.PlaneGeometry(width, h)),
      trackMat(new THREE.MeshBasicMaterial({ map: textures.colonySignMap(label, accentHex), side: THREE.DoubleSide }))
    );
    board.position.set(0, 3.85, 0.16);
    sg.add(board);
    const backing = new THREE.Mesh(
      trackGeom(
        hasTrimTex
          ? remapUvToTrimBand(new THREE.BoxGeometry(width + 0.35, h + 0.28, 0.16), 1)
          : new THREE.BoxGeometry(width + 0.35, h + 0.28, 0.16)
      ),
      trimSheetMat
    );
    backing.position.set(0, 3.85, 0.04);
    sg.add(backing);
    addHangingChainDrop(sg, new THREE.Vector3(-width * 0.44, 3.85 - h * 0.5, 0.18), 4, 0.65);
    worldRoot.add(sg);
    registerLandmarkCull(sg, x, y + 3.2, z, width * 0.8 + 4, 650, false);
  };
  buildWarningSign(35, -16, -0.4, 'DEAD COLONY', '#F2C200', 6.8, 0.06);
  buildWarningSign(-35, -82, 0.34, 'NO BRAKES', '#C75B21', 6.4, -0.08);
  for (const [frac, side, label, accent] of [
    [0.2, 1, 'DANGER: CRATER', '#F2C200'],
    [0.41, -1, 'BONE PASS', '#C75B21'],
    [0.78, -1, 'EARTHRISE', '#F2C200'],
  ] as Array<[number, number, string, string]>) {
    const smp = circuit.getSampleAtS(circuit.totalLength * frac);
    const off = smp.halfWidth + 9.5;
    buildWarningSign(
      smp.position.x + smp.right.x * side * off,
      smp.position.z + smp.right.z * side * off,
      Math.atan2(-smp.tangent.x, -smp.tangent.z) + side * -0.28,
      label,
      accent,
      7.2,
      side * 0.06
    );
  }

  for (const [px, pz, accent] of [
    [-34, -40, '#C75B21'],
    [34, -40, '#F2C200'],
    [-34, -110, '#F2C200'],
    [34, -110, '#C75B21'],
  ] as Array<[number, number, string]>) {
    const py = getRenderedY(px, pz);
    const poleGrp = new THREE.Group();
    poleGrp.position.set(px, py - 0.2, pz);
    const pole = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.11, 0.14, 7.6, 6)), burntIronMat);
    pole.position.y = 3.8;
    pole.rotation.z = px < 0 ? 0.09 : -0.09;
    poleGrp.add(pole);
    addTatteredBanner(poleGrp, 1.4, 6.2, 0, 2.8, 1.5, accent, 0.18);
    worldRoot.add(poleGrp);
  }

  // Dramatic Canyon Rock Arches framing the horizon & towering cleanly above Bone Pass entry!
  await maybeYield();
  const buildCanyonArch = (x: number, z: number, span: number, archH: number, thick: number, yaw: number, seed: number) => {
    const r = mulberry32(seed);
    const baseY = Math.min(
      getRenderedY(x + Math.cos(yaw) * span * 0.5, z + Math.sin(yaw) * span * 0.5),
      getRenderedY(x - Math.cos(yaw) * span * 0.5, z - Math.sin(yaw) * span * 0.5)
    );
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-span * 0.5, -10, 0),
      new THREE.Vector3(-span * 0.42, archH * 0.48, (r() - 0.5) * 4),
      new THREE.Vector3(-span * 0.16, archH * 0.94, (r() - 0.5) * 3),
      new THREE.Vector3(span * 0.14, archH * 1.0, (r() - 0.5) * 3),
      new THREE.Vector3(span * 0.44, archH * 0.52, (r() - 0.5) * 4),
      new THREE.Vector3(span * 0.5, -10, 0),
    ]);
    const g = trackGeom(new THREE.TubeGeometry(curve, 18, thick, 7, false));
    const p = g.attributes.position as THREE.BufferAttribute;
    const cPt = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      const t = Math.max(0, Math.min(1, (vx + span * 0.5) / span));
      curve.getPoint(t, cPt);
      const taper = 1.25 - Math.sin(t * Math.PI) * 0.48;
      const facet = 0.85 + 0.25 * Math.sin(vy * 0.55 + vx * 0.28 + seed);
      p.setXYZ(
        i,
        cPt.x + (vx - cPt.x) * taper * facet,
        cPt.y + (vy - cPt.y) * taper,
        cPt.z + (vz - cPt.z) * taper * 1.15 * facet
      );
    }
    g.computeVertexNormals();
    const archMesh = new THREE.Mesh(g, boneRockMat);
    archMesh.position.set(x, baseY, z);
    archMesh.rotation.y = yaw;
    archMesh.castShadow = !isSoftwareGl;
    archMesh.receiveShadow = true;
    worldRoot.add(archMesh);
    // Solid left & right rock arch pillar feet (center opening remains wide open to drive through!)
    const aCos = Math.cos(yaw);
    const aSin = Math.sin(yaw);
    for (const side of [-1, 1]) {
      const fx = x + side * span * 0.5 * aCos;
      const fz = z - side * span * 0.5 * aSin;
      registerCollider(fx, fz, Math.max(3.6, thick * 1.25), baseY - 12, baseY + archH * 0.72, 'pillar', true);
    }
    landmarks.push({ x, z, kind: 'arch' });
    registerLandmarkCull(archMesh, x, baseY + archH * 0.45, z, span * 0.62 + archH * 0.35, 1650, true);
  };
  // High overhead arch safely spanning far above Bone Pass entry (road clearance > 28m!)
  const bpEntry = circuit.getSampleAtS(circuit.totalLength * 0.43);
  buildCanyonArch(
    bpEntry.position.x,
    bpEntry.position.z,
    bpEntry.halfWidth * 2 + 32,
    34,
    4.6,
    Math.atan2(-bpEntry.right.z, bpEntry.right.x),
    5501
  );
  // Distant & outer off-road framing rock arches completely outside the 10x road corridor!
  buildCanyonArch(-2100, -2950, 210, 102, 14.5, 0.35, 5507);
  buildCanyonArch(3150, -5600, 250, 122, 16.5, -0.22, 5513);
  buildCanyonArch(6800, 1400, 198, 94, 13.5, 1.38, 5521);
  buildCanyonArch(-7800, 6200, 295, 148, 19.5, 0.62, 5531);
  buildCanyonArch(9600, -3400, 320, 165, 21.0, -0.84, 5543);
  buildCanyonArch(1100, 9800, 274, 136, 18.2, 0.14, 5557);

  // ── 7. Track Surface Readability: Marker Posts, Hazard Barriers, Tire Walls, Apex Chevrons & Solar Flares ──
  await maybeYield();
  const markerRng = mulberry32(3141);
  const postGeo = trackGeom(new THREE.CylinderGeometry(0.11, 0.16, 2.8, 6));
  const lampGeo = trackGeom(new THREE.BoxGeometry(0.46, 0.30, 0.56));
  const lampCasingGeo = trackGeom(new THREE.BoxGeometry(0.58, 0.44, 0.48));
  const postCount = Math.floor(n / 6) * 2;
  const postInst = trackInst(new THREE.InstancedMesh(postGeo, burntIronMat, postCount));
  const lampInst = trackInst(new THREE.InstancedMesh(lampGeo, amberLampMat, postCount));
  const lampCasingInst = trackInst(new THREE.InstancedMesh(lampCasingGeo, burntIronMat, postCount));
  const drumGeo = trackGeom(new THREE.CylinderGeometry(0.46, 0.48, 1.15, 8));
  const drumInst = trackInst(new THREE.InstancedMesh(drumGeo, rustOrangeMat, Math.floor(n / 8)));

  // Pre-size batched barrier InstancedMeshes (seamless widths matching 12.5m sample spacing!)
  const jerseyGeo = trackGeom(new THREE.BoxGeometry(13.4, 1.68, 0.96));
  const railGeo = trackGeom(new THREE.BoxGeometry(12.6, 0.46, 0.24));
  const railPostGeo = trackGeom(new THREE.BoxGeometry(0.22, 1.45, 0.22));
  const tireGeo = trackGeom(
    isSoftwareGl
      ? new THREE.TorusGeometry(0.54, 0.22, 4, 7)
      : new THREE.TorusGeometry(0.54, 0.22, 6, 10)
  );
  const chevronFaceGeo = trackGeom(new THREE.PlaneGeometry(2.35, 1.55));
  const chevronFrameGeo = trackGeom(new THREE.BoxGeometry(2.48, 1.66, 0.16));
  const chevronFaceMat = trackMat(
    new THREE.MeshBasicMaterial({ map: chevronTex, side: THREE.DoubleSide })
  );
  const solarMarkerGeo = trackGeom(new THREE.CylinderGeometry(0.26, 0.32, 0.36, 8));
  const solarCasingGeo = trackGeom(new THREE.CylinderGeometry(0.38, 0.48, 0.46, 8));
  const solarMarkerMat = trackMat(
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a18).multiplyScalar(1.65) })
  );

  const jerseyInst = trackInst(new THREE.InstancedMesh(jerseyGeo, jerseyMat, n * 2));
  const railInst = trackInst(new THREE.InstancedMesh(railGeo, rustMetalMat, 800));
  const railPostInst = trackInst(new THREE.InstancedMesh(railPostGeo, burntIronMat, 800));
  const tireInst = trackInst(new THREE.InstancedMesh(tireGeo, tireMat, 640));
  const chevronFaceInst = trackInst(new THREE.InstancedMesh(chevronFaceGeo, chevronFaceMat, 480));
  const chevronFrameInst = trackInst(new THREE.InstancedMesh(chevronFrameGeo, burntIronMat, 480));
  const chevronPostGeo = trackGeom(new THREE.BoxGeometry(0.18, 2.8, 0.18));
  const chevronPostInst = trackInst(new THREE.InstancedMesh(chevronPostGeo, burntIronMat, 960));
  const solarInst = trackInst(new THREE.InstancedMesh(solarMarkerGeo, solarMarkerMat, 480));
  const solarCasingInst = trackInst(new THREE.InstancedMesh(solarCasingGeo, burntIronMat, 480));

  let pIdx = 0;
  let dIdx = 0;
  let jIdx = 0;
  let rIdx = 0;
  let tIdx = 0;
  let cIdx = 0;
  let cpIdx = 0;
  let sIdx = 0;

  for (let i = 0; i < n; i++) {
    const smp = circuit.samples[i];
    if (smp.isGap) continue;
    const tanYaw = Math.atan2(smp.tangent.x, smp.tangent.z);
    const roadPerpYaw = tanYaw + Math.PI * 0.5;

    // 1. Cadmium marker posts & half-buried drums every 6 samples (strictly off road edge)
    if (i % 6 === 0) {
      for (const side of [-1, 1]) {
        const dist = smp.halfWidth + 5.2 + (markerRng() - 0.5) * 0.65;
        const px = smp.position.x + smp.right.x * side * dist;
        const py = smp.position.y + Math.sin(smp.bankAngle) * side * Math.min(smp.halfWidth, dist) + 0.32;
        const pz = smp.position.z + smp.right.z * side * dist;
        const tiltX = (markerRng() - 0.5) * 0.14;
        const tiltZ = (markerRng() - 0.5) * 0.16;
        dummy.position.set(px, py + 1.32, pz);
        dummy.rotation.set(tiltX, markerRng() * 6.28, tiltZ);
        dummy.scale.set(1, 0.88 + markerRng() * 0.24, 1);
        dummy.updateMatrix();
        postInst.setMatrixAt(pIdx, dummy.matrix);

        dummy.position.set(px + tiltZ * 1.1, py + 2.75, pz + tiltX * 1.1);
        dummy.rotation.set(0, Math.atan2(-smp.tangent.x, -smp.tangent.z), 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        lampCasingInst.setMatrixAt(pIdx, dummy.matrix);
        dummy.updateMatrix();
        lampInst.setMatrixAt(pIdx, dummy.matrix);
        pIdx++;

        if (dIdx < drumInst.count && markerRng() > 0.62) {
          dummy.position.set(px - smp.right.x * side * 0.45, py - 0.14, pz + (markerRng() - 0.5) * 1.8);
          dummy.rotation.set((markerRng() - 0.5) * 0.35, markerRng() * 6.28, (markerRng() - 0.5) * 0.35);
          dummy.scale.setScalar(0.95 + markerRng() * 0.22);
          dummy.updateMatrix();
          drumInst.setMatrixAt(dIdx++, dummy.matrix);
        }
      }
    }

    // 2. Continuous unbroken concrete Jersey hazard wall framing every meter outside the road shoulder!
    if (jIdx + 2 <= jerseyInst.count) {
      for (const side of [-1, 1]) {
        const dist = smp.halfWidth + 6.4;
        const px = smp.position.x + smp.right.x * side * dist;
        const py = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth + 0.72;
        const pz = smp.position.z + smp.right.z * side * dist;
        dummy.position.set(px, py, pz);
        dummy.rotation.set(0, roadPerpYaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        jerseyInst.setMatrixAt(jIdx++, dummy.matrix);
      }
    }

    // 3. Elevated rusty steel guardrail W-beams around sweeping Crater Bowl & fast bends
    if (smp.section === 'crater_bowl' && rIdx < railInst.count) {
      const outerSide = smp.curvature < 0 ? -1 : 1;
      const dist = smp.halfWidth + 5.6;
      const px = smp.position.x + smp.right.x * outerSide * dist;
      const py = smp.position.y + Math.sin(smp.bankAngle) * outerSide * smp.halfWidth + 0.3;
      const pz = smp.position.z + smp.right.z * outerSide * dist;
      dummy.position.set(px, py + 1.05, pz);
      dummy.rotation.set(0, roadPerpYaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      railInst.setMatrixAt(rIdx, dummy.matrix);
      dummy.position.set(px, py + 0.58, pz);
      dummy.rotation.set(0, roadPerpYaw, 0);
      dummy.updateMatrix();
      railPostInst.setMatrixAt(rIdx, dummy.matrix);
      rIdx++;
    }

    // 4. Stacked salvage-tire walls flanking tight Bone Pass hairpins
    if (smp.section === 'bone_pass' && i % 5 === 0 && tIdx + 4 <= tireInst.count) {
      const side = (i / 5) % 2 === 0 ? -1 : 1;
      const dist = smp.halfWidth + 5.4;
      const px = smp.position.x + smp.right.x * side * dist;
      const py = smp.position.y + Math.sin(smp.bankAngle) * side * smp.halfWidth + 0.25;
      const pz = smp.position.z + smp.right.z * side * dist;
      for (let stack = 0; stack < 2; stack++) {
        dummy.position.set(px + (markerRng() - 0.5) * 0.25, py + 0.22 + stack * 0.44, pz + (markerRng() - 0.5) * 0.25);
        dummy.rotation.set(Math.PI * 0.5 + (markerRng() - 0.5) * 0.14, markerRng() * 6.28, (markerRng() - 0.5) * 0.14);
        dummy.scale.setScalar(1.0 + markerRng() * 0.14);
        dummy.updateMatrix();
        tireInst.setMatrixAt(tIdx++, dummy.matrix);
      }
    }

    // 5. Crisp apex chevron boards & glowing solar flare markers lining hairpin turn-ins!
    // Curvature scales inversely with TRACK_SCALE (10x).
    const absCurv = Math.abs(smp.curvature);
    if (absCurv > 0.00042 && i % 4 === 0 && cIdx < chevronFaceInst.count) {
      const turnRight = smp.curvature < 0;
      const outerSide = turnRight ? -1 : 1;
      const dist = smp.halfWidth + 7.2;
      const px = smp.position.x + smp.right.x * outerSide * dist;
      const py = smp.position.y + Math.sin(smp.bankAngle) * outerSide * smp.halfWidth + 2.15;
      const pz = smp.position.z + smp.right.z * outerSide * dist;
      const faceYaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
      dummy.position.set(px, py, pz);
      dummy.rotation.set(0, faceYaw + (turnRight ? 0 : Math.PI), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      chevronFaceInst.setMatrixAt(cIdx, dummy.matrix);
      dummy.position.set(px + smp.tangent.x * 0.14, py, pz + smp.tangent.z * 0.14);
      dummy.rotation.set(0, faceYaw, 0);
      dummy.updateMatrix();
      chevronFrameInst.setMatrixAt(cIdx, dummy.matrix);
      // Grounding steel support legs so chevron boards never float above the berm!
      for (const legOff of [-0.78, 0.78]) {
        if (cpIdx < chevronPostInst.count) {
          dummy.position.set(
            px + smp.right.x * legOff + smp.tangent.x * 0.16,
            py - 1.35,
            pz + smp.right.z * legOff + smp.tangent.z * 0.16
          );
          dummy.rotation.set(0, faceYaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          chevronPostInst.setMatrixAt(cpIdx++, dummy.matrix);
        }
      }
      cIdx++;

      if (sIdx < solarInst.count) {
        dummy.position.set(px, py + 0.94, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1.0);
        dummy.updateMatrix();
        solarCasingInst.setMatrixAt(sIdx, dummy.matrix);
        dummy.position.set(px, py + 1.18, pz);
        dummy.updateMatrix();
        solarInst.setMatrixAt(sIdx++, dummy.matrix);
      }
    }
    // Additional collared amber solar flare markers leading straight up The Jump launch ramp!
    if (smp.isRamp && i % 2 === 0 && sIdx + 2 <= solarInst.count) {
      for (const side of [-1, 1]) {
        const dist = smp.halfWidth + 4.8;
        const fx = smp.position.x + smp.right.x * side * dist;
        const fz = smp.position.z + smp.right.z * side * dist;
        dummy.position.set(fx, smp.position.y + 0.25, fz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1.1);
        dummy.updateMatrix();
        solarCasingInst.setMatrixAt(sIdx, dummy.matrix);
        dummy.position.set(fx, smp.position.y + 0.54, fz);
        dummy.updateMatrix();
        solarInst.setMatrixAt(sIdx++, dummy.matrix);
      }
    }
  }

  for (const [inst, count] of [
    [postInst, pIdx],
    [lampInst, pIdx],
    [lampCasingInst, pIdx],
    [drumInst, dIdx],
    [jerseyInst, jIdx],
    [railInst, rIdx],
    [railPostInst, rIdx],
    [tireInst, tIdx],
    [chevronFaceInst, cIdx],
    [chevronFrameInst, cIdx],
    [chevronPostInst, cpIdx],
    [solarInst, sIdx],
    [solarCasingInst, sIdx],
  ] as Array<[THREE.InstancedMesh, number]>) {
    inst.count = count;
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    worldRoot.add(inst);
  }

  // Distinct Checkpoint Banners (CP1..CP7)
  const cpPylonGeo = trackGeom(new THREE.BoxGeometry(0.9, 6.4, 0.9));
  const cpBeaconGeo = trackGeom(new THREE.BoxGeometry(1.18, 0.85, 1.18));
  for (let c = 1; c < circuit.checkpoints.length; c++) {
    const cp = circuit.checkpoints[c];
    const cpGroup = new THREE.Group();
    cpGroup.position.set(cp.position.x, cp.position.y, cp.position.z);
    cpGroup.rotation.y = Math.atan2(-cp.tangent.x, -cp.tangent.z);
    for (const side of [-1, 1]) {
      const pylon = new THREE.Mesh(cpPylonGeo, rustOrangeMat);
      pylon.position.set(side * (cp.halfWidth + 5.8), 2.9, 0);
      pylon.castShadow = !isSoftwareGl;
      cpGroup.add(pylon);
      const beacon = new THREE.Mesh(cpBeaconGeo, cadmiumMat);
      beacon.position.set(side * (cp.halfWidth + 5.8), 6.4, 0);
      cpGroup.add(beacon);
      registerBeacon(cpGroup, side * (cp.halfWidth + 5.8), 7.25, 0, c * 0.9 + side, 0.85);
      // Solid checkpoint pylon footprint
      const pCos = Math.cos(cpGroup.rotation.y);
      const pSin = Math.sin(cpGroup.rotation.y);
      const pOffX = side * (cp.halfWidth + 5.8);
      registerCollider(
        cp.position.x + pOffX * pCos,
        cp.position.z - pOffX * pSin,
        0.95,
        cp.position.y - 2,
        cp.position.y + 8,
        'pillar',
        true
      );
    }
    worldRoot.add(cpGroup);
  }

  // The Jump warning board + twin blazing launch flares
  const lipSmp = circuit.samples[circuit.jumpLipIndex];
  const jumpSignMat = trackMat(
    new THREE.MeshBasicMaterial({ map: textures.colonySignMap('LOW-G JUMP', '#F2C200'), side: THREE.DoubleSide })
  );
  const jumpBoard = new THREE.Mesh(trackGeom(new THREE.PlaneGeometry(12, 3.2)), jumpSignMat);
  jumpBoard.position.set(
    lipSmp.position.x + lipSmp.right.x * -(lipSmp.halfWidth + 9.5) - lipSmp.tangent.x * 36,
    lipSmp.position.y + 4.8,
    lipSmp.position.z + lipSmp.right.z * -(lipSmp.halfWidth + 9.5) - lipSmp.tangent.z * 36
  );
  jumpBoard.rotation.y = Math.atan2(-lipSmp.tangent.x, -lipSmp.tangent.z);
  worldRoot.add(jumpBoard);
  for (const side of [-1, 1]) {
    const fx = lipSmp.position.x + lipSmp.right.x * side * (lipSmp.halfWidth + 6.5);
    const fz = lipSmp.position.z + lipSmp.right.z * side * (lipSmp.halfWidth + 6.5);
    addBurningFlare(worldRoot, fx, lipSmp.position.y, fz, 1.4, true, true);
    registerCollider(fx, fz, 1.1, lipSmp.position.y - 1, lipSmp.position.y + 3.2, 'pillar', true);
  }

  // Batched blinking red aviation warning beacons (crisp pinpoint red strobe dots — zero cotton balls!)
  const beaconCoreGeo = trackGeom(new THREE.SphereGeometry(0.26, 8, 6));
  const beaconCoreMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xff2a14).multiplyScalar(1.9),
      fog: false,
    })
  );
  const beaconHaloGeo = trackGeom(new THREE.PlaneGeometry(1.35, 1.35));
  const beaconHaloMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r2 = dot(p, p);
          float pin = exp(-r2 * 52.0) * 1.45;
          float halo = exp(-r2 * 13.0) * 0.55;
          float a = pin + halo;
          if (a < 0.02) discard;
          vec3 col = mix(vec3(1.0, 0.14, 0.06), vec3(1.0, 0.58, 0.42), exp(-r2 * 48.0));
          gl_FragColor = vec4(col * a, clamp(a, 0.0, 1.0));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    })
  );
  const beaconCoreInst = trackInst(new THREE.InstancedMesh(beaconCoreGeo, beaconCoreMat, Math.max(1, beaconPositions.length)));
  const beaconHaloInst = trackInst(new THREE.InstancedMesh(beaconHaloGeo, beaconHaloMat, Math.max(1, beaconPositions.length)));
  beaconCoreInst.count = beaconPositions.length;
  beaconHaloInst.count = beaconPositions.length;
  beaconCoreInst.frustumCulled = false;
  beaconHaloInst.frustumCulled = false;
  worldRoot.add(beaconCoreInst, beaconHaloInst);

  // Single batched GPU ember-spark particle cloud rising from ALL fire-barrel braziers!
  await maybeYield();
  const embersPerFlare = isSoftwareGl ? 6 : 12;
  const totalEmbers = Math.max(1, emberAnchors.length * embersPerFlare);
  const emberOrigin = new Float32Array(totalEmbers * 3);
  const emberSeed = new Float32Array(totalEmbers * 3);
  const emberRng = mulberry32(9007);
  let ePtr = 0;
  for (let i = 0; i < emberAnchors.length; i++) {
    const a = emberAnchors[i];
    for (let k = 0; k < embersPerFlare; k++) {
      emberOrigin[ePtr * 3] = a.x;
      emberOrigin[ePtr * 3 + 1] = a.y;
      emberOrigin[ePtr * 3 + 2] = a.z;
      emberSeed[ePtr * 3] = emberRng(); // phase 0..1
      emberSeed[ePtr * 3 + 1] = (0.6 + emberRng() * 0.9) * a.scale; // rise speed / height
      emberSeed[ePtr * 3 + 2] = emberRng() * Math.PI * 2; // swirl angle
      ePtr++;
    }
  }
  const emberGeo = trackGeom(new THREE.BufferGeometry());
  emberGeo.setAttribute('position', new THREE.BufferAttribute(emberOrigin, 3));
  emberGeo.setAttribute('aSeed', new THREE.BufferAttribute(emberSeed, 3));
  const emberMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `
        uniform float uTime;
        attribute vec3 aSeed;
        varying float vLife;
        void main() {
          float life = fract(uTime * (0.28 + aSeed.y * 0.16) + aSeed.x);
          vLife = life;
          float ang = aSeed.z + uTime * 2.2 + life * 4.5;
          float rad = life * 1.45 * aSeed.y;
          vec3 p = position + vec3(cos(ang) * rad + life * 1.2, life * 8.5 * aSeed.y, sin(ang) * rad);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((38.0 * (1.0 - life * 0.65)) / max(1.0, -mv.z), 1.5, 9.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying float vLife;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c) * 2.0;
          float glow = exp(-d * d * 4.2);
          float env = smoothstep(0.0, 0.12, vLife) * (1.0 - smoothstep(0.55, 1.0, vLife));
          vec3 col = mix(vec3(1.0, 0.92, 0.45) * 2.6, vec3(1.0, 0.30, 0.05) * 1.5, vLife);
          float alpha = glow * env;
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const emberPoints = new THREE.Points(emberGeo, emberMat);
  emberPoints.frustumCulled = false;
  worldRoot.add(emberPoints);

  // ── 8. Scattered Instanced Lunar Rocks (3 archetypes + crater rim aprons + GPU dithered LOD) ──
  await maybeYield();
  const rockRng = mulberry32(8842);
  const makeLunarRockGeo = (detail: number, seed: number, squashY: number, ridgeAmp: number): THREE.BufferGeometry => {
    const raw = new THREE.IcosahedronGeometry(1.0, detail);
    raw.deleteAttribute('normal');
    // Index shared vertices (~5x fewer VS invocations at exact same rockDetail=2 poly count!)
    const g = trackGeom(mergeVertices(raw, 1e-4));
    raw.dispose();
    const p = g.attributes.position as THREE.BufferAttribute;
    const r = mulberry32(seed);
    const planes: Array<{ nx: number; ny: number; nz: number; d: number }> = [];
    for (let k = 0; k < 5; k++) {
      const th = r() * Math.PI * 2;
      const ph = Math.acos(r() * 2 - 1);
      planes.push({
        nx: Math.sin(ph) * Math.cos(th),
        ny: Math.cos(ph),
        nz: Math.sin(ph) * Math.sin(th),
        d: 0.58 + r() * 0.28,
      });
    }
    for (let i = 0; i < p.count; i++) {
      let vx = p.getX(i);
      let vy = p.getY(i);
      let vz = p.getZ(i);
      const disp =
        1 +
        Math.sin(vx * 3.7 + seed) * Math.cos(vy * 3.1 - seed * 0.4) * ridgeAmp +
        Math.cos(vz * 4.3 + vy * 2.5) * (ridgeAmp * 0.6);
      vx *= disp;
      vy *= disp * squashY;
      vz *= disp;
      for (let k = 0; k < planes.length; k++) {
        const pl = planes[k];
        const dot = vx * pl.nx + vy * pl.ny + vz * pl.nz;
        if (dot > pl.d) {
          const push = (dot - pl.d) * 0.72;
          vx -= pl.nx * push;
          vy -= pl.ny * push;
          vz -= pl.nz * push;
        }
      }
      if (vy < -0.45 * squashY) vy *= 0.68;
      p.setXYZ(i, vx, vy, vz);
    }
    g.computeVertexNormals();
    return g;
  };

  const rockDetail = 2;
  const boulderGeo = quantizeTracked(makeLunarRockGeo(rockDetail, 1301, 0.78, 0.22));
  const slabGeo = quantizeTracked(makeLunarRockGeo(rockDetail, 2707, 0.44, 0.18));
  const outcropGeo = quantizeTracked(makeLunarRockGeo(rockDetail, 4111, 1.32, 0.26));

  const rockMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: circuit.config.rockColorHex ?? 0xc4b8a6,
      map: textures.regolithMap,
      normalMap: textures.regolithNormal,
      normalScale: new THREE.Vector2(0.78, 0.78),
      roughnessMap: textures.regolithRoughness,
      roughness: isEuropa ? 0.34 : 0.95,
      metalness: isEuropa ? 0.16 : 0.04,
      envMapIntensity: isEuropa ? 0.58 : 0.24,
      flatShading: false,
    })
  );
  const rockLodUniforms = {
    uLodCamPos: { value: new THREE.Vector3(0, 0, 0) },
    uLodNear: { value: 460.0 },
    uLodFar: { value: 680.0 },
  };
  applyLunarWeathering(
    rockMat,
    { tag: 'rock', dustAmt: 0.22, edgeAmt: 0.0, rimStrength: 0.20, withRockLod: true },
    rockLodUniforms
  );

  // 4 Spatial Quadrant Buckets (NW / NE / SW / SE around centroid 180, 40) so behind-camera rock quadrants render in 0 draw calls!
  const qCentroidX = terrainCx;
  const qCentroidZ = terrainCz;
  const boulderCapTotal = isSoftwareGl ? 320 : 1200;
  const slabCapTotal = isSoftwareGl ? 180 : 620;
  const outcropCapTotal = isSoftwareGl ? 110 : 380;

  interface RockPlacement {
    rx: number;
    ry: number;
    rz: number;
    sx: number;
    sy: number;
    sz: number;
    basalt: number;
    rotX: number;
    rotY: number;
    rotZ: number;
    shade: number;
  }
  const rockBuckets: Array<{ b: RockPlacement[]; sl: RockPlacement[]; oc: RockPlacement[] }> = [
    { b: [], sl: [], oc: [] },
    { b: [], sl: [], oc: [] },
    { b: [], sl: [], oc: [] },
    { b: [], sl: [], oc: [] },
  ];
  let bPlaced = 0;
  let slPlaced = 0;
  let ocPlaced = 0;

  const pushRock = (kind: 'b' | 'sl' | 'oc', rx: number, ry: number, rz: number, sx: number, sy: number, sz: number, basalt: number) => {
    const qIdx = (rx >= qCentroidX ? 1 : 0) + (rz >= qCentroidZ ? 2 : 0);
    const baseShade = (0.48 + rockRng() * 0.26) * (1 - basalt * 0.28);
    rockBuckets[qIdx][kind].push({
      rx,
      ry,
      rz,
      sx,
      sy,
      sz,
      basalt,
      rotX: (rockRng() - 0.5) * 0.85,
      rotY: rockRng() * 6.28,
      rotZ: (rockRng() - 0.5) * 0.85,
      shade: baseShade,
    });
  };

  for (let i = 0; i < circuit.craters.length; i++) {
    const cr = circuit.craters[i];
    const ringCount = cr.radius > 100 ? 18 : 10;
    for (let j = 0; j < ringCount && bPlaced < boulderCapTotal; j++) {
      const ang = (j / ringCount) * Math.PI * 2 + (rockRng() - 0.5) * 0.35;
      const dist = cr.radius * (0.94 + rockRng() * 0.34);
      const rx = cr.x + Math.cos(ang) * dist;
      const rz = cr.z + Math.sin(ang) * dist;
      const q = circuit.querySurface(rx, rz);
      if (Math.abs(q.lateralOffset) < q.halfWidth + 11.5) continue;
      const bm = circuit.sampleTerrainBiome(rx, rz);
      const sc = 1.6 + rockRng() * 4.6;
      if (j % 3 === 0 && ocPlaced < outcropCapTotal) {
        pushRock('oc', rx, bm.height, rz, sc * 0.85, sc * 1.4, sc * 0.8, bm.basalt);
        ocPlaced++;
      } else {
        pushRock('b', rx, bm.height, rz, sc * 1.15, sc * 0.85, sc * 1.05, bm.basalt);
        bPlaced++;
      }
    }
  }
  const rockScatterSpan = Math.max(mapSpan * 1.18, 12500);
  for (let attempt = 0; attempt < 9600 && (bPlaced < boulderCapTotal || slPlaced < slabCapTotal || ocPlaced < outcropCapTotal); attempt++) {
    if (attempt > 0 && (attempt & 511) === 0) await maybeYield();
    const rx = (rockRng() - 0.5) * rockScatterSpan + qCentroidX;
    const rz = (rockRng() - 0.5) * rockScatterSpan + qCentroidZ;
    const q = circuit.querySurface(rx, rz);
    if (Math.abs(q.lateralOffset) < q.halfWidth + 11.5) continue;
    const bm = circuit.sampleTerrainBiome(rx, rz);
    const roll = rockRng();
    if (roll < 0.56 && bPlaced < boulderCapTotal) {
      const s = 1.1 + rockRng() * 4.8;
      pushRock('b', rx, bm.height, rz, s * (0.9 + rockRng() * 0.5), s * (0.7 + rockRng() * 0.5), s * (0.85 + rockRng() * 0.45), bm.basalt);
      bPlaced++;
    } else if (roll < 0.84 && slPlaced < slabCapTotal) {
      const s = 1.6 + rockRng() * 5.2;
      pushRock('sl', rx, bm.height, rz, s * 1.25, s * 0.72, s * 1.0, bm.basalt);
      slPlaced++;
    } else if (ocPlaced < outcropCapTotal) {
      const s = 2.0 + rockRng() * 5.5;
      pushRock('oc', rx, bm.height, rz, s * 0.82, s * 1.45, s * 0.78, bm.basalt);
      ocPlaced++;
    }
  }

  const quadrantRockGroups: Array<{ grp: THREE.Group; sphere: THREE.Sphere }> = [];
  for (let qIdx = 0; qIdx < 4; qIdx++) {
    await maybeYield();
    const bkt = rockBuckets[qIdx];
    const qGrp = new THREE.Group();
    const fillRockInst = (geo: THREE.BufferGeometry, list: RockPlacement[]) => {
      if (list.length === 0) return;
      const inst = trackInst(new THREE.InstancedMesh(geo, rockMat, list.length));
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        // Sample exact baked terrain triangle surface at center + 4 footprint edges so boulders NEVER float on slopes!
        const rad = Math.max(it.sx, it.sz) * 0.72;
        const hMin = Math.min(
          sampleBakedHeight(it.rx, it.rz),
          sampleBakedHeight(it.rx + rad, it.rz),
          sampleBakedHeight(it.rx - rad, it.rz),
          sampleBakedHeight(it.rx, it.rz + rad),
          sampleBakedHeight(it.rx, it.rz - rad)
        );
        // Seat boulder firmly into slope regolith (-0.34 * sy bury eliminates daylight gaps under tilted faces)
        const baseY = hMin - it.sy * 0.34;
        dummy.position.set(it.rx, baseY, it.rz);
        dummy.rotation.set(it.rotX * 0.6, it.rotY, it.rotZ * 0.6);
        dummy.scale.set(it.sx, it.sy, it.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        tmpColor.setRGB(
          it.shade * (1.03 - it.basalt * 0.06),
          it.shade * (0.98 - it.basalt * 0.03),
          it.shade * (0.90 + it.basalt * 0.04)
        );
        inst.setColorAt(i, tmpColor);
        // Solid rock/slab/outcrop collider matching visual footprint!
        registerCollider(it.rx, it.rz, Math.max(it.sx, it.sz) * 0.86, baseY - 2.0, baseY + it.sy * 1.15, 'rock');
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = true;
      qGrp.add(inst);
    };
    fillRockInst(boulderGeo, bkt.b);
    fillRockInst(slabGeo, bkt.sl);
    fillRockInst(outcropGeo, bkt.oc);
    // Compute exact quadrant union sphere for zero-GC frustum + proximity shadow culling!
    const qSphere = new THREE.Sphere();
    const boxTmp = new THREE.Box3().setFromObject(qGrp);
    boxTmp.getBoundingSphere(qSphere);
    qSphere.radius += 16;
    worldRoot.add(qGrp);
    quadrantRockGroups.push({ grp: qGrp, sphere: qSphere });
  }

  // Shoulder boulders
  const shoulderCap = isSoftwareGl ? 180 : 320;
  const shoulderInst = trackInst(new THREE.InstancedMesh(boulderGeo, rockMat, shoulderCap));
  let shPlaced = 0;
  for (let i = 0; i < n && shPlaced < shoulderCap; i += Math.max(1, Math.floor((n * 2) / shoulderCap))) {
    const smp = circuit.samples[i];
    if (smp.isGap) continue;
    for (const side of [-1, 1]) {
      if (shPlaced >= shoulderCap) break;
      const dist = smp.halfWidth + 8.5 + rockRng() * 14.0;
      const sx = smp.position.x + smp.right.x * side * dist;
      const sz = smp.position.z + smp.right.z * side * dist;
      const sy = Math.min(
        smp.position.y + Math.sin(smp.bankAngle) * side * dist,
        sampleBakedHeight(sx, sz)
      );
      const scale = 0.48 + rockRng() * 1.15;
      dummy.position.set(sx, sy - scale * 0.26, sz);
      dummy.rotation.set(rockRng() * 3, rockRng() * 6.28, rockRng() * 3);
      dummy.scale.set(scale * 1.35, scale * 0.72, scale * 1.1);
      dummy.updateMatrix();
      shoulderInst.setMatrixAt(shPlaced, dummy.matrix);
      const shade = 0.48 + rockRng() * 0.24;
      tmpColor.setRGB(shade * 1.03, shade * 0.96, shade * 0.89);
      shoulderInst.setColorAt(shPlaced++, tmpColor);
      // Register solid shoulder boulder collider (only clears cars off-road edge!)
      if (dist >= smp.halfWidth + 9.5 && scale > 0.65) {
        registerCollider(sx, sz, scale * 0.92, sy - 1.5, sy + scale * 1.15, 'rock', true);
      }
    }
  }
  shoulderInst.count = shPlaced;
  shoulderInst.instanceMatrix.needsUpdate = true;
  if (shoulderInst.instanceColor) shoulderInst.instanceColor.needsUpdate = true;
  shoulderInst.computeBoundingSphere();
  worldRoot.add(shoulderInst);

  // Curved Bone-Rib Rock Formations framing Bone Pass & colony vista
  const makeBoneRibGeo = (): THREE.BufferGeometry => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -1.5, 0),
      new THREE.Vector3(0.4, 5.2, 0.2),
      new THREE.Vector3(2.8, 12.6, 0.4),
      new THREE.Vector3(7.4, 18.8, -0.1),
      new THREE.Vector3(10.8, 22.0, -0.4),
    ]);
    const g = trackGeom(new THREE.TubeGeometry(curve, 12, 1.35, 7, false));
    const p = g.attributes.position as THREE.BufferAttribute;
    const samplePt = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      const vy = p.getY(i);
      const t = Math.max(0, Math.min(1, (vy + 1.5) / 23.5));
      curve.getPoint(t, samplePt);
      const dx = p.getX(i) - samplePt.x;
      const dy = p.getY(i) - samplePt.y;
      const dz = p.getZ(i) - samplePt.z;
      const taper = (1 - t * 0.78) * (1 + Math.sin(t * Math.PI * 3) * 0.14);
      const ridge = 1 + Math.cos(i * 1.9) * 0.12;
      p.setXYZ(i, samplePt.x + dx * taper * ridge, samplePt.y + dy * taper, samplePt.z + dz * taper * 1.28);
    }
    g.computeVertexNormals();
    return g;
  };
  const boneRibGeo = quantizeTracked(makeBoneRibGeo());
  const boneSpireSamples = circuit.samples.filter((s) => s.section === 'bone_pass');
  const spireInst = trackInst(new THREE.InstancedMesh(boneRibGeo, boneRockMat, Math.min(140, boneSpireSamples.length * 2)));
  let sPlaced = 0;
  for (let i = 0; i < boneSpireSamples.length && sPlaced < 140; i += 3) {
    const smp = boneSpireSamples[i];
    for (const side of [-1, 1]) {
      if (sPlaced >= 140) break;
      const offset = smp.halfWidth + 14.0 + rockRng() * 20.0;
      const sx = smp.position.x + smp.right.x * side * offset;
      const sz = smp.position.z + smp.right.z * side * offset;
      const sy = Math.min(getRenderedY(sx, sz), sampleBakedHeight(sx, sz));
      const scale = 0.85 + rockRng() * 0.82;
      const yawToRoad = Math.atan2(-smp.right.z * side, -smp.right.x * side);
      dummy.position.set(sx, sy - 3.2, sz);
      dummy.rotation.set((rockRng() - 0.5) * 0.18, yawToRoad + (rockRng() - 0.5) * 0.25, (rockRng() - 0.5) * 0.14);
      dummy.scale.set(scale, scale * (0.9 + rockRng() * 0.35), scale * 0.92);
      dummy.updateMatrix();
      spireInst.setMatrixAt(sPlaced++, dummy.matrix);
      registerCollider(sx, sz, 2.05 * scale, sy - 3, sy + 20 * scale, 'spire', true);
    }
  }
  spireInst.count = sPlaced;
  spireInst.instanceMatrix.needsUpdate = true;
  spireInst.computeBoundingSphere();
  worldRoot.add(spireInst);

  for (const [bx, bz, yaw, sc] of [
    [-46, -138, 0.24, 1.48],
    [48, -148, Math.PI - 0.22, 1.56],
    [-56, -172, 0.16, 1.24],
    [58, -178, Math.PI + 0.14, 1.32],
  ] as Array<[number, number, number, number]>) {
    const by = getRenderedY(bx, bz);
    const rib = new THREE.Mesh(boneRibGeo, boneRockMat);
    rib.position.set(bx, by - 3.2, bz);
    rib.rotation.y = yaw;
    rib.scale.setScalar(sc);
    rib.castShadow = !isSoftwareGl;
    worldRoot.add(rib);
    registerCollider(bx, bz, 2.15 * sc, by - 3, by + 22 * sc, 'spire', true);
    landmarks.push({ x: bx, z: bz, kind: 'spire' });
  }

  // ── 9. Bolder Towering Sunlit Dust Devil Cyclones (Grazing-Sun Phase Shading!) ──
  const dustDevilGeo = trackGeom(new THREE.CylinderGeometry(16.5, 3.6, 86, 26, 18, true));
  {
    const dp = dustDevilGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < dp.count; i++) {
      const y = dp.getY(i);
      const t = (y + 43) / 86;
      const flare = 0.68 + Math.pow(t, 1.52) * 1.28;
      dp.setX(i, dp.getX(i) * flare);
      dp.setZ(i, dp.getZ(i) * flare);
    }
    dustDevilGeo.computeVertexNormals();
  }
  const dustSkirtGeo = trackGeom(new THREE.RingGeometry(2.2, 22, 22));
  dustSkirtGeo.rotateX(-Math.PI / 2);

  const buildDustDevil = (
    x: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    driftX: number,
    driftZ: number,
    speed: number,
    phase: number
  ) => {
    const mat = trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: phase },
          uSunDir: { value: sunDirVec.clone() },
          uLitColor: { value: new THREE.Color(pal.dustLitHex) },
          uShadowColor: { value: new THREE.Color(pal.dustShadowHex) },
        },
        vertexShader: `
          uniform float uTime;
          uniform float uPhase;
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewDirW;
          void main() {
            vUv = uv;
            float h = uv.y;
            vec3 p = position;
            float sway = sin(h * 4.4 - uTime * 1.05 + uPhase) * h * 7.8 + h * h * 9.5 * sin(uPhase + 0.8);
            p.x += sway;
            p.z += cos(h * 3.8 - uTime * 0.85 + uPhase) * h * 5.0;
            vec4 wp = modelMatrix * vec4(p, 1.0);
            vNormalW = normalize(mat3(modelMatrix) * normal);
            vViewDirW = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uPhase;
          uniform vec3 uSunDir;
          uniform vec3 uLitColor;
          uniform vec3 uShadowColor;
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewDirW;
          void main() {
            float angle = vUv.x * 6.2831853;
            float h = vUv.y;
            vec3 n = normalize(vNormalW);
            float ndv = abs(dot(n, normalize(vViewDirW)));
            float edgeFade = pow(clamp(ndv, 0.0, 1.0), 1.45);
            // Wrap grazing Apollo sunlight so sunward vortex rim gleams bone-amber while shadow side drops dark!
            float sunWrap = smoothstep(-0.35, 0.65, dot(n, normalize(uSunDir)));
            float wispA = sin(angle * 3.0 - h * 13.5 - uTime * 2.4 + uPhase);
            float wispB = sin(angle * 5.0 - h * 21.0 - uTime * 3.5 - uPhase * 0.9 + sin(angle * 2.0 + h * 7.0));
            float wispC = cos(angle * 2.0 - h * 8.0 - uTime * 1.6 + uPhase * 1.7);
            float density = clamp(0.45 + 0.30 * wispA + 0.24 * wispB + 0.14 * wispC, 0.0, 1.0);
            float verticalFade = smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.42, 0.98, h));
            float baseBoost = (1.0 - smoothstep(0.0, 0.26, h)) * 0.34 * (0.55 + 0.45 * wispA);
            float alpha = clamp((density * verticalFade * 0.54 + baseBoost) * edgeFade, 0.0, 0.48);
            vec3 col = mix(uShadowColor, uLitColor, 0.25 + 0.75 * sunWrap) * (0.78 + 0.28 * density);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      })
    );
    const dg = new THREE.Group();
    const gy = getRenderedY(x, z);
    dg.position.set(x, gy - 1.5, z);
    const funnel = new THREE.Mesh(dustDevilGeo, mat);
    funnel.position.y = 42 * scaleY;
    funnel.scale.set(scaleXZ, scaleY, scaleXZ);
    dg.add(funnel);

    const skirt = new THREE.Mesh(
      dustSkirtGeo,
      trackMat(
        new THREE.MeshBasicMaterial({
          map: textures.dustSprite,
          color: 0xcab694,
          transparent: true,
          opacity: 0.38,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      )
    );
    skirt.position.y = 2.4;
    skirt.scale.setScalar(scaleXZ * 1.18);
    dg.add(skirt);
    worldRoot.add(dg);
    dustDevils.push({
      group: dg,
      baseX: x,
      baseZ: z,
      gy: gy - 1.5,
      radius: Math.max(68, 92 * scaleY),
      driftX,
      driftZ,
      speed,
      phase,
      material: mat,
      skirt,
    });
  };
  const dustSeeds = circuit.config.dustDevilSeeds;
  for (let i = 0; i < dustSeeds.length; i++) {
    if (isSoftwareGl && i >= 3) break;
    const [dx, dz, sx, sy, driftX, driftZ, speed, phase] = dustSeeds[i];
    buildDustDevil(dx, dz, sx, sy, driftX, driftZ, speed, phase);
  }

  // ── 10. Unmistakable Custom-GLSL Plasma/Cadmium Boost Zones + Holographic Shimmer Pillars ──
  const boostZones: BoostZone[] = [];
  const boostAnim: Array<{
    bz: BoostZone;
    spinner: THREE.Object3D;
    spinnerBand: THREE.Object3D;
    ringOuter: THREE.Object3D;
    deckMat: THREE.ShaderMaterial;
    pillarMat: THREE.ShaderMaterial;
    phase: number;
  }> = [];
  const boostSpots = circuit.config.boostSpots;
  const canisterGeo = trackGeom(new THREE.CylinderGeometry(0.46, 0.46, 1.4, 10));
  const bandGeo = trackGeom(new THREE.CylinderGeometry(0.49, 0.49, 0.28, 10));
  const canisterMat = trackMat(new THREE.MeshBasicMaterial({ color: new THREE.Color(pal.boostPrimaryHex).multiplyScalar(1.65) }));
  const glowRingGeo = trackGeom(new THREE.RingGeometry(1.35, 2.05, 22));
  glowRingGeo.rotateX(-Math.PI / 2);
  const glowRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(pal.boostPrimaryHex).multiplyScalar(1.7),
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    })
  );
  const boostDeckGeo = trackGeom(new THREE.PlaneGeometry(6.8, 13.5));
  boostDeckGeo.rotateX(-Math.PI / 2);
  const boostPillarGeo = trackGeom(new THREE.CylinderGeometry(2.35, 1.55, 10.5, 20, 1, true));
  const boostFrameGeo = trackGeom(new THREE.BoxGeometry(7.2, 0.22, 13.8));

  boostSpots.forEach((spot, idx) => {
    const smp = circuit.getSampleAtS(circuit.totalLength * spot.frac);
    const lat = smp.halfWidth * spot.laneFrac;
    const x = smp.position.x + smp.right.x * lat;
    const y = smp.position.y + Math.sin(smp.bankAngle) * lat;
    const z = smp.position.z + smp.right.z * lat;

    const grp = new THREE.Group();
    grp.position.set(x, y + 0.14, z);
    // Align forward chevron deck flush with oncoming road tangent & banking!
    grp.rotation.order = 'YXZ';
    grp.rotation.y = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    grp.rotation.z = smp.bankAngle;

    // Low dark armored perimeter curb framing the boost deck
    const frame = new THREE.Mesh(boostFrameGeo, burntIronMat);
    frame.position.y = -0.09;
    grp.add(frame);

    // Animated custom-GLSL plasma/cadmium scrolling chevron energy pad!
    const deckMat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: idx * 1.1 },
          uColA: { value: new THREE.Vector3(pal.boostPadRgbA[0], pal.boostPadRgbA[1], pal.boostPadRgbA[2]) },
          uColB: { value: new THREE.Vector3(pal.boostPadRgbB[0], pal.boostPadRgbB[1], pal.boostPadRgbB[2]) },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uPhase;
          uniform vec3 uColA;
          uniform vec3 uColB;
          varying vec2 vUv;
          void main() {
            vec2 uv = vUv;
            // Forward-pointing chevron stripe pattern (-Z is uv.y = 1, center leads ahead of wings!)
            float chev = fract(uv.y * 4.0 - uTime * 2.35 + abs(uv.x - 0.5) * 2.25 + uPhase);
            float stripe = smoothstep(0.18, 0.34, chev) * (1.0 - smoothstep(0.56, 0.72, chev));
            float edge = smoothstep(0.0, 0.08, uv.x) * smoothstep(1.0, 0.92, uv.x);
            float ends = smoothstep(0.0, 0.10, uv.y) * smoothstep(1.0, 0.90, uv.y);
            float sideRail = smoothstep(0.41, 0.48, abs(uv.x - 0.5));
            float baseGlow = 0.22 * edge * ends;
            vec3 col = mix(uColA, uColB, stripe) * 1.85;
            col += vec3(1.0, 0.95, 0.85) * sideRail * 1.55 * ends;
            float alpha = clamp((stripe * 0.88 + baseGlow + sideRail * 0.72) * ends, 0.0, 0.95);
            gl_FragColor = vec4(col * alpha, alpha);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      })
    );
    const deck = new THREE.Mesh(boostDeckGeo, deckMat);
    deck.position.y = 0.06;
    grp.add(deck);

    // Rising holographic shimmer pillar visible down long straights at 230 km/h!
    const pillarMat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: idx * 1.3 },
          uColA: { value: new THREE.Vector3(pal.boostPadRgbA[0], pal.boostPadRgbA[1], pal.boostPadRgbA[2]) },
          uColB: { value: new THREE.Vector3(pal.boostPadRgbB[0], pal.boostPadRgbB[1], pal.boostPadRgbB[2]) },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vNormalV = normalize(normalMatrix * normal);
            vViewDir = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uPhase;
          uniform vec3 uColA;
          uniform vec3 uColB;
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          void main() {
            float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
            float rim = pow(clamp(1.0 - ndv, 0.0, 1.0), 1.35) * 0.75 + 0.25;
            float scan = smoothstep(0.35, 0.85, sin(vUv.y * 22.0 - uTime * 5.2 + uPhase));
            float vert = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.35, 0.98, vUv.y));
            vec3 col = mix(uColA, uColB, scan) * 1.65;
            float alpha = rim * vert * (0.24 + 0.34 * scan);
            gl_FragColor = vec4(col * alpha, alpha);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const pillar = new THREE.Mesh(boostPillarGeo, pillarMat);
    pillar.position.y = 5.2;
    grp.add(pillar);

    const ringOuter = new THREE.Mesh(glowRingGeo, glowRingMat);
    ringOuter.position.y = 0.14;
    grp.add(ringOuter);

    const canister = new THREE.Mesh(canisterGeo, canisterMat);
    canister.position.y = 1.25;
    canister.rotation.z = 0.22;
    canister.name = 'spinner';
    grp.add(canister);

    const band = new THREE.Mesh(bandGeo, burntIronMat);
    band.position.y = 1.25;
    band.rotation.z = 0.22;
    band.name = 'spinnerBand';
    grp.add(band);

    worldRoot.add(grp);
    const bz: BoostZone = { id: `boost_${idx}`, x, y, z, cooldown: 0, mesh: grp };
    boostZones.push(bz);
    boostAnim.push({ bz, spinner: canister, spinnerBand: band, ringOuter, deckMat, pillarMat, phase: idx * 1.0 });
  });

  // ── 11. Volumetric Ground-Hugging Dust Banks & Grazing Apollo God-Ray Light Sheets ──
  const dustBankUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirVec.clone() },
    uCamPos: { value: new THREE.Vector3(0, 4, 16) },
    uMaxDist: { value: 640.0 },
  };
  const dustBankGeo = trackGeom(new THREE.PlaneGeometry(1, 1));
  dustBankGeo.rotateX(-Math.PI / 2);
  const dustBankMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: dustBankUniforms,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uCamPos;
        uniform float uMaxDist;
        varying vec2 vUv;
        varying vec3 vWorldPos;

        float dbHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float dbNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(dbHash(i), dbHash(i + vec2(1.0, 0.0)), f.x),
            mix(dbHash(i + vec2(0.0, 1.0)), dbHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float dbFbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 3; i++) {
            v += dbNoise(p) * a;
            p = p * 2.08 + vec2(3.7, -2.1);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          // Soft elliptical edge falloff kills hard rectangular boundaries completely
          vec2 e = (vUv - 0.5) * 2.0;
          float r = length(e);
          float edgeMask = smoothstep(1.0, 0.28, r);
          if (edgeMask < 0.01) discard;

          // Reject fragments outside fade range before running 2x 3-octave dbFbm (24 hashes/px)
          vec3 toFrag = vWorldPos - uCamPos;
          float camDist = length(toFrag);
          float nearFade = smoothstep(5.0, 22.0, camDist);
          float farFade = 1.0 - smoothstep(uMaxDist * 0.55, uMaxDist, camDist);
          if (nearFade * farFade < 0.005) discard;

          vec2 flowUv = vWorldPos.xz * 0.019 + vec2(uTime * 0.032, -uTime * 0.018);
          float nA = ${isSoftwareGl ? 'dbNoise(flowUv)' : 'dbFbm(flowUv)'};
          float nB = ${isSoftwareGl ? 'dbNoise(flowUv * 1.9 - vec2(uTime * 0.02, uTime * 0.025))' : 'dbFbm(flowUv * 1.9 - vec2(uTime * 0.02, uTime * 0.025))'};
          float billow = smoothstep(0.32, 0.80, nA * 0.6 + nB * 0.48);

          // Grazing Apollo-sun Mie forward scattering (golden-bone backlit crest vs obsidian underside!)
          vec3 viewDir = toFrag / max(0.001, camDist);
          float mie = pow(max(0.0, dot(viewDir, normalize(uSunDir))), 3.5);

          vec3 shadowCol = vec3(${pal.dustBankShadowRgb[0].toFixed(2)}, ${pal.dustBankShadowRgb[1].toFixed(2)}, ${pal.dustBankShadowRgb[2].toFixed(2)});
          vec3 litCol = vec3(${pal.dustBankLitRgb[0].toFixed(2)}, ${pal.dustBankLitRgb[1].toFixed(2)}, ${pal.dustBankLitRgb[2].toFixed(2)});
          vec3 col = mix(shadowCol, litCol, 0.30 + 0.70 * clamp(mie + nB * 0.45, 0.0, 1.0));
          float alpha = edgeMask * billow * nearFade * farFade * (0.095 + mie * 0.075);
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    })
  );

  const bankRng = mulberry32(6123);
  const dustBankEntries: Array<{ mesh: THREE.Mesh; wx: number; wy: number; wz: number; radius: number }> = [];
  const placeDustBank = (bx: number, by: number, bz: number, sx: number, sz: number, yaw = 0, tiltX = 0) => {
    const m = new THREE.Mesh(dustBankGeo, dustBankMat);
    m.position.set(bx, by, bz);
    m.rotation.set(tiltX, yaw, 0);
    m.scale.set(sx, 1, sz);
    m.frustumCulled = true;
    worldRoot.add(m);
    dustBankEntries.push({ mesh: m, wx: bx, wy: by, wz: bz, radius: Math.max(sx, sz) * 0.58 + 14 });
  };
  // Giant pooling dust lake inside active map's Crater Bowl basin floor
  placeDustBank(circuit.craterCenter.x - 5, circuit.craterCenter.y - 4, circuit.craterCenter.z - 5, 320, 290, 0.25, 0);
  placeDustBank(circuit.craterCenter.x - 30, circuit.craterCenter.y + 2, circuit.craterCenter.z + 20, 240, 220, -0.4, 0.02);
  // Low drifting haze across Scrap Colony start & flanks
  const bankColonyCount = isSoftwareGl ? 2 : 6;
  for (let i = 0; i < bankColonyCount; i++) {
    const sPos = (i / bankColonyCount) * 185 - 20;
    const smp = circuit.getSampleAtS(((sPos % circuit.totalLength) + circuit.totalLength) % circuit.totalLength);
    const lat = (bankRng() - 0.5) * 44;
    placeDustBank(
      smp.position.x + smp.right.x * lat,
      smp.position.y + 0.85 + i * 0.22,
      smp.position.z + smp.right.z * lat,
      68 + bankRng() * 44,
      54 + bankRng() * 38,
      bankRng() * Math.PI
    );
  }
  // Eerie canyon haze pooling in Bone Pass lows & abyss beneath The Jump trench!
  const jumpGapSmp = circuit.samples[(circuit.jumpLipIndex + 5) % circuit.samples.length];
  placeDustBank(jumpGapSmp.position.x, jumpGapSmp.position.y - 4.2, jumpGapSmp.position.z, 92, 68, 0.1);
  placeDustBank(jumpGapSmp.position.x - 10, jumpGapSmp.position.y - 1.5, jumpGapSmp.position.z, 68, 52, 0.8);
  const bpLowCount = isSoftwareGl ? 2 : 6;
  for (let i = 0; i < bpLowCount; i++) {
    const smp = boneSpireSamples[Math.floor((i / bpLowCount) * boneSpireSamples.length)];
    if (!smp) continue;
    placeDustBank(smp.position.x, smp.position.y + 0.75, smp.position.z, 62, 54, bankRng() * Math.PI);
  }

  // Faint Diagonal Grazing Apollo God-Ray Light Sheets slanting through arches & gantry!
  const godRayGeo = trackGeom(new THREE.PlaneGeometry(1, 1));
  const godRayUniforms = {
    uTime: { value: 0 },
  };
  const godRayMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: godRayUniforms,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          float edgeX = smoothstep(0.0, 0.36, vUv.x) * smoothstep(1.0, 0.64, vUv.x);
          float edgeY = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
          float streak = 0.55 + 0.45 * sin(vUv.x * 19.0 + uTime * 0.42 + sin(vUv.y * 6.0 - uTime * 0.22));
          float facing = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 0.65);
          float alpha = edgeX * edgeY * streak * facing * 0.068;
          if (alpha < 0.004) discard;
          vec3 col = mix(vec3(${pal.godRayRgbA[0].toFixed(2)}, ${pal.godRayRgbA[1].toFixed(2)}, ${pal.godRayRgbA[2].toFixed(2)}), vec3(${pal.godRayRgbB[0].toFixed(2)}, ${pal.godRayRgbB[1].toFixed(2)}, ${pal.godRayRgbB[2].toFixed(2)}), vUv.y);
          gl_FragColor = vec4(col * alpha * 1.45, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    })
  );
  const godRayEntries: Array<{ mesh: THREE.Mesh; wx: number; wy: number; wz: number; radius: number }> = [];
  const placeGodRay = (gx: number, gy: number, gz: number, w: number, h: number, rotY: number, tiltZ: number) => {
    const gr = new THREE.Mesh(godRayGeo, godRayMat);
    gr.position.set(gx, gy, gz);
    gr.rotation.set(0, rotY, tiltZ);
    gr.scale.set(w, h, 1);
    gr.frustumCulled = true;
    worldRoot.add(gr);
    godRayEntries.push({ mesh: gr, wx: gx, wy: gy, wz: gz, radius: Math.max(w, h) * 0.62 + 12 });
  };
  const bowlRaySmp = circuit.getSampleAtS(circuit.totalLength * 0.25);
  const startSign = circuit.config.sunOffset.x >= 0 ? -1 : 1;
  placeGodRay(startSign * 14, 14, -8, 28, 38, 0.28 * -startSign, 0.58 * startSign);
  if (!isSoftwareGl) {
    placeGodRay(bpEntry.position.x, bpEntry.position.y + 18, bpEntry.position.z, 34, 48, Math.atan2(-bpEntry.right.z, bpEntry.right.x), 0.64 * startSign);
    placeGodRay(circuit.craterCenter.x + startSign * 110, 34, circuit.craterCenter.z - 60, 62, 74, 0.35, 0.62 * startSign);
    placeGodRay(bowlRaySmp.position.x, bowlRaySmp.position.y + 30, bowlRaySmp.position.z, 76, 86, -0.22, 0.60 * startSign);
  }

  // ── 12. Baked Zero-Cost Scrap Colony Ground Lightmap & Single-Draw-Call Distant Billboard Impostors ──
  await maybeYield();
  const colonyLightmapTex =
    textures.colonyLightmap ??
    makeWorldTexture(256, 256, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const gL = ctx.createRadialGradient(w * 0.22, h * 0.56, 6, w * 0.22, h * 0.56, w * 0.34);
      gL.addColorStop(0, 'rgba(255, 168, 62, 0.85)');
      gL.addColorStop(1, 'rgba(255, 120, 30, 0)');
      ctx.fillStyle = gL;
      ctx.fillRect(0, 0, w, h);
      const gR = ctx.createRadialGradient(w * 0.78, h * 0.56, 6, w * 0.78, h * 0.56, w * 0.34);
      gR.addColorStop(0, 'rgba(255, 168, 62, 0.85)');
      gR.addColorStop(1, 'rgba(255, 120, 30, 0)');
      ctx.fillStyle = gR;
      ctx.fillRect(0, 0, w, h);
      const gE = ctx.createRadialGradient(w * 0.5, h * 0.14, 10, w * 0.5, h * 0.14, w * 0.55);
      gE.addColorStop(0, 'rgba(72, 132, 224, 0.24)');
      gE.addColorStop(1, 'rgba(72, 132, 224, 0)');
      ctx.fillStyle = gE;
      ctx.fillRect(0, 0, w, h);
    });
  const colonyLightmapGeo = trackGeom(new THREE.PlaneGeometry(58, 92));
  colonyLightmapGeo.rotateX(-Math.PI / 2);
  quantizeTracked(colonyLightmapGeo);
  const colonyLightmapMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: colonyLightmapTex,
      transparent: true,
      opacity: 0.10,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    })
  );
  const colonyLightmapMesh = new THREE.Mesh(colonyLightmapGeo, colonyLightmapMat);
  colonyLightmapMesh.position.set(0, 0.06, -8);
  colonyLightmapMesh.renderOrder = 0;
  worldRoot.add(colonyLightmapMesh);

  // Single-draw-call InstancedMesh cylindrical billboard impostors framing distant lunar horizon (340m–1180m)
  await maybeYield();
  const impostorCount = isSoftwareGl ? 120 : 280;
  const impostorGeo = trackGeom(new THREE.PlaneGeometry(1, 1));
  // Shift card base to y = 0 so scaling anchors directly on the lunar terrain floor
  impostorGeo.translate(0, 0.5, 0);
  quantizeTracked(impostorGeo);
  const impVariants = new Float32Array(impostorCount);
  const impScales = new Float32Array(impostorCount * 2);
  const impRng = mulberry32(8217);
  const impMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: sunDirVec.clone() },
        uEarthDir: { value: earthDirVec.clone() },
      },
      vertexShader: `
        attribute float aVariant;
        attribute vec2 aImpScale;
        varying vec2 vUv;
        varying float vVar;
        varying float vCamDist;
        varying vec3 vCenterW;
        void main() {
          vUv = uv;
          vVar = aVariant;
          vec3 instCenter = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vCenterW = instCenter;
          vec3 toCam = cameraPosition - instCenter;
          vCamDist = length(toCam);
          vec3 rightXZ = normalize(vec3(toCam.z, 0.0, -toCam.x) + vec3(0.0001, 0.0, 0.0));
          vec3 worldPos = instCenter + rightXZ * (position.x * aImpScale.x) + vec3(0.0, position.y * aImpScale.y, 0.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uEarthDir;
        varying vec2 vUv;
        varying float vVar;
        varying float vCamDist;
        varying vec3 vCenterW;
        void main() {
          // 3 jagged asymmetric fractured basalt crag silhouettes (zero smooth rounded eggs/domes!)
          float x = (vUv.x - 0.5) * 2.0;
          float y = vUv.y;
          float seed = fract(sin(dot(vCenterW.xz, vec2(12.9898, 78.233))) * 43758.5453);
          float xs = x * (seed > 0.5 ? 1.0 : -1.0);
          float crag = 0.0;
          if (vVar < 0.5) {
            // Sharp skewed tooth spire with broken shoulder ledge
            float jag = 0.08 * sin(y * 17.0 + seed * 6.28) + 0.04 * cos(y * 31.0 - seed * 4.0);
            float main = 1.0 - abs(xs + 0.12 - y * 0.26 + jag) * 1.95 - y * 0.62;
            float spur = 0.68 - abs(xs - 0.36 + y * 0.12) * 2.4 - y * 0.78;
            crag = max(main, spur);
          } else if (vVar < 1.5) {
            // Jagged twin-fang fractured monolith (angular ridges, not Gaussians!)
            float jagA = 0.07 * abs(sin(xs * 13.0 + seed * 5.0)) - 0.04 * sin(xs * 27.0);
            float pA = 0.96 - abs(xs + 0.28 + y * 0.14) * 2.15 - y * 0.58 - jagA;
            float pB = 0.78 - abs(xs - 0.32 - y * 0.08) * 2.35 - y * 0.64 + 0.05 * sin(y * 23.0);
            crag = max(pA, pB);
          } else {
            // Stepped angular basalt mesa ridge with jagged top notches
            float notch = 0.14 * (1.0 - abs(sin(xs * 4.6 + seed * 6.28))) + 0.06 * (1.0 - abs(cos(xs * 11.3 - seed * 3.0)));
            float ridge = 0.72 + notch - abs(xs) * 0.78 - y * 0.88;
            crag = ridge;
          }
          // Wide grounded rock apron tapering into angular crest teeth
          float topMask = step(0.0, crag);
          float distFade = smoothstep(260.0, 480.0, vCamDist) * (1.0 - smoothstep(3400.0, 4800.0, vCamDist));
          if (topMask * distFade < 0.5) discard;
          // Dark basaltic fracture facets & subtle horizontal rock strata
          float facet = 0.72 + 0.28 * sin(xs * 9.5 + y * 11.0 + seed * 6.28);
          float strata = 0.82 + 0.18 * sin(y * 18.0 + sin(xs * 5.0) * 1.4);
          vec3 toCam = normalize(cameraPosition - vCenterW);
          vec3 rightXZ = normalize(vec3(toCam.z, 0.0, -toCam.x) + vec3(0.0001, 0.0, 0.0));
          float faceSlope = sign(xs + 0.12 * sin(y * 14.0)) * 0.72;
          vec3 pseudoN = normalize(rightXZ * faceSlope + toCam * 0.52 + vec3(0.0, 0.38, 0.0));
          float sunLit = smoothstep(-0.12, 0.68, dot(pseudoN, normalize(uSunDir)));
          float earthLit = smoothstep(-0.12, 0.65, dot(pseudoN, normalize(uEarthDir)));
          float rim = pow(clamp(1.0 - abs(pseudoN.z), 0.0, 1.0), 3.0) * 0.10;
          // World-themed distant monolith crag silhouettes
          vec3 darkCol = ${isMars ? 'vec3(0.085, 0.032, 0.015)' : isEuropa ? 'vec3(0.020, 0.048, 0.088)' : 'vec3(0.014, 0.013, 0.016)'};
          vec3 litCol = ${isMars ? 'vec3(0.28, 0.115, 0.052)' : isEuropa ? 'vec3(0.14, 0.25, 0.38)' : 'vec3(0.078, 0.070, 0.059)'};
          vec3 col = mix(darkCol, litCol, sunLit) * facet * strata;
          col += ${isMars ? 'vec3(0.18, 0.075, 0.035)' : isEuropa ? 'vec3(0.045, 0.11, 0.18)' : 'vec3(0.018, 0.036, 0.070)'} * earthLit * 0.45 + vec3(0.11, 0.088, 0.062) * rim * sunLit;
          col *= smoothstep(0.0, 0.22, y) * 0.62 + 0.38;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.DoubleSide,
      fog: false,
    })
  );
  const impostorInst = trackInst(new THREE.InstancedMesh(impostorGeo, impMat, impostorCount));
  let impPlaced = 0;
  for (let i = 0; i < impostorCount * 3 && impPlaced < impostorCount; i++) {
    const ang = impRng() * Math.PI * 2;
    const rad = 340 + impRng() * 840;
    const ix = qCentroidX + Math.cos(ang) * rad;
    const iz = qCentroidZ + Math.sin(ang) * rad;
    const q = circuit.querySurface(ix, iz);
    if (Math.abs(q.lateralOffset) < q.hardWallClamp + 24) continue;
    const iy = sampleBakedHeight(ix, iz) - 1.5;
    dummy.position.set(ix, iy, iz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    impostorInst.setMatrixAt(impPlaced, dummy.matrix);
    impVariants[impPlaced] = Math.floor(impRng() * 3);
    impScales[impPlaced * 2] = 16 + impRng() * 34;
    impScales[impPlaced * 2 + 1] = 14 + impRng() * 38;
    impPlaced++;
  }
  impostorGeo.setAttribute('aVariant', new THREE.InstancedBufferAttribute(impVariants, 1));
  impostorGeo.setAttribute('aImpScale', new THREE.InstancedBufferAttribute(impScales, 2));
  impostorInst.count = impPlaced;
  impostorInst.instanceMatrix.needsUpdate = true;
  impostorInst.computeBoundingSphere();
  impostorInst.frustumCulled = false;
  worldRoot.add(impostorInst);
  worldStats.impostorCount = impPlaced;
  worldStats.quantBytesSaved = quantBytesSaved;
  worldStats.batchedCount = batchedCount;

  // Drifting low-altitude sunlit lunar regolith mist wisps across Scrap Colony Start
  const colonyDustWisps: Array<{
    mesh: THREE.Mesh;
    baseX: number;
    baseY: number;
    baseZ: number;
    phase: number;
    speed: number;
    drift: number;
  }> = [];
  const wispGeo = trackGeom(new THREE.PlaneGeometry(18, 4.8));
  const wispMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.dustSprite,
      color: circuit.config.wispColorHex ?? 0xd4c3a4,
      transparent: true,
      opacity: circuit.config.wispOpacity ?? 0.11,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const wispRng = mulberry32(4409);
  const wispCount = isSoftwareGl ? 5 : 14;
  for (let i = 0; i < wispCount; i++) {
    const sPos = (i / wispCount) * 145 - 12;
    const smp = circuit.getSampleAtS(((sPos % circuit.totalLength) + circuit.totalLength) % circuit.totalLength);
    const lat = (wispRng() - 0.5) * smp.halfWidth * 1.9;
    const bx = smp.position.x + smp.right.x * lat;
    const bz = smp.position.z + smp.right.z * lat;
    const by = smp.position.y + 1.05 + wispRng() * 1.35;
    const m = new THREE.Mesh(wispGeo, wispMat);
    m.position.set(bx, by, bz);
    m.scale.set(0.85 + wispRng() * 0.9, 0.75 + wispRng() * 0.6, 1);
    worldRoot.add(m);
    colonyDustWisps.push({
      mesh: m,
      baseX: bx,
      baseY: by,
      baseZ: bz,
      phase: wispRng() * Math.PI * 2,
      speed: 0.28 + wispRng() * 0.34,
      drift: 4.5 + wispRng() * 5.2,
    });
  }

  // Batch every static landmark subtree (gantries, cranes, domes, sheds, towers, landers, rigs)
  // collapsing ~1,200+ draw calls down to ~60-120 while preserving frustum culling, radar spin, chain sway & flames!
  const dynamicWorldObjs = new Set<THREE.Object3D>();
  for (let i = 0; i < swayingChains.length; i++) dynamicWorldObjs.add(swayingChains[i].grp);
  for (let i = 0; i < rotatingRadars.length; i++) dynamicWorldObjs.add(rotatingRadars[i].obj);
  for (let i = 0; i < flareClusters.length; i++) dynamicWorldObjs.add(flareClusters[i].grp);
  for (let i = 0; i < flareSmokePuffs.length; i++) dynamicWorldObjs.add(flareSmokePuffs[i].mesh);
  for (let i = 0; i < dustBankEntries.length; i++) dynamicWorldObjs.add(dustBankEntries[i].mesh);
  for (let i = 0; i < godRayEntries.length; i++) dynamicWorldObjs.add(godRayEntries[i].mesh);
  for (let i = 0; i < colonyDustWisps.length; i++) dynamicWorldObjs.add(colonyDustWisps[i].mesh);
  for (let i = 0; i < boostZones.length; i++) dynamicWorldObjs.add(boostZones[i].mesh);
  for (let i = 0; i < cullableLandmarks.length; i++) {
    await maybeYield();
    batchSubtreeStaticMeshes(cullableLandmarks[i].obj, dynamicWorldObjs);
  }

  // Streamed 2 km biome-themed hero landmarks + global GPU-instanced vista fillers across ALL 10x circuits
  const sectorSet = buildSectorLandmarks({
    circuit,
    parent: worldRoot,
    getRenderedY,
    isLight: isSoftwareGl,
    registerCollider,
  });

  return {
    root: worldRoot,
    disposables,
    backgroundHex: worldBgHex,
    fog: worldFog,
    gantryLightAnchors,
    earthGroup,
    flareLights,
    boostZones,
    colliders,
    landmarks,
    worldRadius: circuit.worldPlayableRadius,
    resolveSolidCollision,
    sampleGround,
    update(time: number, cameraPos?: THREE.Vector3, lodScale = 1.0, camera?: THREE.Camera) {
      let hasFrustum = false;
      culledFrustumCount = 0;
      culledOcclusionCount = 0;
      if (camera) {
        camera.updateMatrixWorld();
        cullProjScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        cullFrustum.setFromProjectionMatrix(cullProjScreen);
        hasFrustum = true;
      }
      const inView = (wx: number, wy: number, wz: number, r: number, maxDist: number, shadowGuard = false): boolean => {
        if (cameraPos) {
          const dx = wx - cameraPos.x;
          const dy = wy - cameraPos.y;
          const dz = wz - cameraPos.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (shadowGuard && dSq < 95 * 95) return true;
          if (dSq > maxDist * maxDist) {
            culledFrustumCount++;
            return false;
          }
        }
        if (hasFrustum) {
          cullSphere.center.set(wx, wy, wz);
          cullSphere.radius = r;
          if (!cullFrustum.intersectsSphere(cullSphere)) {
            culledFrustumCount++;
            return false;
          }
        }
        if (cameraPos && occlusionCuller.isOccluded(cameraPos.x, cameraPos.y, cameraPos.z, wx, wy, wz, r)) {
          culledOcclusionCount++;
          return false;
        }
        return true;
      };

      if (cameraPos) {
        rockLodUniforms.uLodCamPos.value.copy(cameraPos);
        dustBankUniforms.uCamPos.value.copy(cameraPos);
        for (let i = 0; i < skyFollowers.length; i++) {
          skyFollowers[i].position.set(cameraPos.x, 0, cameraPos.z);
        }
        sunGroup.position.set(
          cameraPos.x + sunDirVec.x * sunDist,
          cameraPos.y + sunDirVec.y * sunDist,
          cameraPos.z + sunDirVec.z * sunDist
        );
        earthGroup.position.set(
          cameraPos.x + earthOffX,
          cameraPos.y + earthOffY,
          cameraPos.z + earthOffZ
        );
        sunFlareQuad.lookAt(cameraPos.x, cameraPos.y, cameraPos.z);
      }
      rockLodUniforms.uLodNear.value = 920.0 * lodScale;
      rockLodUniforms.uLodFar.value = 1520.0 * lodScale;
      dustBankUniforms.uMaxDist.value = 1280.0 * lodScale;

      // Sky & Solar corona animation (always active, never culled)
      for (let i = 0; i < starShaderMats.length; i++) {
        starShaderMats[i].uniforms.uTime.value = time;
      }
      sunFlareMat.uniforms.uTime.value = time;

      // Silent shooting meteors streaking across upper vacuum (disabled during Mars dusty daytime)
      for (let i = 0; i < meteors.length; i++) {
        const mt = meteors[i];
        if (isMars) {
          mt.mesh.visible = false;
          continue;
        }
        const cycle = (time + mt.offset) % mt.period;
        if (cycle < mt.duration) {
          const life = cycle / mt.duration;
          mt.mesh.visible = true;
          meteorTmpPos.lerpVectors(mt.start, mt.end, life);
          if (cameraPos) {
            meteorTmpPos.x += cameraPos.x;
            meteorTmpPos.y += cameraPos.y;
            meteorTmpPos.z += cameraPos.z;
          }
          mt.mesh.position.copy(meteorTmpPos);
          mt.mat.uniforms.uLife.value = life;
        } else {
          mt.mesh.visible = false;
        }
      }

      // Hero horizon body rotation (Earth+Clouds | Phobos | Jupiter+Io)
      if (isEuropa) {
        if (jupiterMesh) jupiterMesh.rotation.y = -1.55 + time * 0.0085;
        if (ioOrbitPivot) ioOrbitPivot.rotation.y = time * 0.022;
      } else if (isMars) {
        if (phobosMesh) phobosMesh.rotation.y = 0.5 + time * 0.009;
      } else {
        const earthRotY = -1.3 + time * 0.0038;
        const cloudRotY = -0.6 + time * 0.0062;
        if (earthMesh) earthMesh.rotation.y = earthRotY;
        if (earthClouds) earthClouds.rotation.y = cloudRotY;
        earthUniforms.uCloudDeltaU.value = (cloudRotY - earthRotY) / (Math.PI * 2);
        earthUniforms.uTime.value = time;
        if (orbitalSpinner) orbitalSpinner.rotation.y = time * 0.018;
      }

      // Spatial landmark & 4-quadrant boulder culling (95m shadow proximity guard!)
      for (let i = 0; i < cullableLandmarks.length; i++) {
        const cl = cullableLandmarks[i];
        cl.obj.visible = inView(cl.wx, cl.wy, cl.wz, cl.radius, cl.maxDist * lodScale, cl.shadowGuard);
      }
      for (let q = 0; q < quadrantRockGroups.length; q++) {
        const qr = quadrantRockGroups[q];
        const s = qr.sphere;
        qr.grp.visible = inView(s.center.x, s.center.y, s.center.z, s.radius, 1800, true);
      }

      // In SMOOTH mode (lodScale <= 0.46), skip heavy alpha-overdraw FX & CPU flag updates entirely!
      const isUltraSmooth = lodScale <= 0.46;

      // Frustum-culled volumetric dust banks & diagonal Apollo god-rays
      let anyDustBank = false;
      const bankMaxDist = isUltraSmooth ? 0 : 420.0 * lodScale;
      for (let i = 0; i < dustBankEntries.length; i++) {
        const db = dustBankEntries[i];
        const vis = !isUltraSmooth && inView(db.wx, db.wy, db.wz, db.radius, bankMaxDist, false);
        db.mesh.visible = vis;
        if (vis) anyDustBank = true;
      }
      if (anyDustBank) dustBankUniforms.uTime.value = time;

      let anyGodRay = false;
      for (let i = 0; i < godRayEntries.length; i++) {
        const gr = godRayEntries[i];
        const vis = !isUltraSmooth && inView(gr.wx, gr.wy, gr.wz, gr.radius, bankMaxDist, false);
        gr.mesh.visible = vis;
        if (vis) anyGodRay = true;
      }
      if (anyGodRay) godRayUniforms.uTime.value = time;

      // Volumetric floodlight cones, fuel-reactor pylons, rotating radars & cranes
      for (let i = 0; i < volumetricBeamMats.length; i++) {
        volumetricBeamMats[i].uniforms.uTime.value = time;
      }
      for (let i = 0; i < reactorEntries.length; i++) {
        const re = reactorEntries[i];
        if (re.grp.visible && inView(re.wx, re.wy, re.wz, re.radius, 680 * lodScale, false)) {
          re.mat.uniforms.uTime.value = time;
        }
      }
      for (let i = 0; i < rotatingRadars.length; i++) {
        const rr = rotatingRadars[i];
        if (inView(rr.wx, rr.wy, rr.wz, rr.radius, 900 * lodScale, true)) {
          rr.obj.rotation.y = time * rr.speed + rr.phase;
        }
      }

      // Blinking red aviation warning beacons (throttled to ~16 Hz to avoid per-frame GPU buffer uploads)
      if (beaconPositions.length > 0 && (lastBeaconUpdate < 0 || time - lastBeaconUpdate >= 0.06)) {
        lastBeaconUpdate = time;
        for (let i = 0; i < beaconPositions.length; i++) {
          const bp = beaconPositions[i];
          const blink = Math.pow(0.5 + 0.5 * Math.sin(time * 3.4 + bp.phase), 6.0);
          const sCore = bp.size * (0.34 + blink * 0.54);
          dummy.position.set(bp.x, bp.y, bp.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(sCore);
          dummy.updateMatrix();
          beaconCoreInst.setMatrixAt(i, dummy.matrix);

          if (cameraPos) {
            dummy.lookAt(cameraPos.x, cameraPos.y, cameraPos.z);
          }
          dummy.scale.setScalar(bp.size * (0.18 + blink * 0.72));
          dummy.updateMatrix();
          beaconHaloInst.setMatrixAt(i, dummy.matrix);
        }
        beaconCoreInst.instanceMatrix.needsUpdate = true;
        beaconHaloInst.instanceMatrix.needsUpdate = true;
      }

      // Low-altitude drifting sunlit dust wisps (skipped in SMOOTH mode)
      const wispMaxDist = isUltraSmooth ? 0 : 260.0 * lodScale;
      for (let i = 0; i < colonyDustWisps.length; i++) {
        const w = colonyDustWisps[i];
        const vis = !isUltraSmooth && inView(w.baseX, w.baseY, w.baseZ, 18, wispMaxDist, false);
        w.mesh.visible = vis;
        if (vis) {
          w.mesh.position.x = w.baseX + Math.sin(time * w.speed + w.phase) * w.drift;
          w.mesh.position.y = w.baseY + Math.cos(time * w.speed * 0.7 + w.phase) * 0.32;
          if (cameraPos) {
            w.mesh.lookAt(cameraPos.x, w.mesh.position.y, cameraPos.z);
          }
        }
      }

      // Frustum- & distance-culled fire-barrel flames, soot plumes & embers
      const flareMaxDist = 260.0 * lodScale;
      let anyFlareVis = false;
      for (let i = 0; i < flareClusters.length; i++) {
        const fc = flareClusters[i];
        const vis = inView(fc.wx, fc.wy, fc.wz, 16, flareMaxDist, false);
        fc.grp.visible = vis;
        if (vis) {
          anyFlareVis = true;
          fc.flameMat.uniforms.uTime.value = time;
          fc.coreMat.uniforms.uTime.value = time;
          const flicker = (0.92 + Math.sin(time * 18 + i * 3.1) * 0.16) * fc.bs;
          fc.flame.scale.set(flicker, (0.94 + Math.cos(time * 24 + i) * 0.22) * fc.bs, flicker);
          const fCore = (0.88 + Math.cos(time * 26 + i * 2.3) * 0.18) * fc.coreBs;
          fc.core.scale.set(fCore, (0.95 + Math.sin(time * 31 + i) * 0.22) * fc.coreBs, fCore);
          for (let p = 0; p < fc.puffsCount; p++) {
            const idxP = fc.puffsStart + p;
            const pf = flareSmokePuffs[idxP];
            if (isUltraSmooth) {
              pf.mesh.visible = false;
              continue;
            }
            pf.mesh.visible = true;
            const life = (time * pf.speed + pf.phase) % 1;
            pf.mesh.position.set(
              pf.basePos.x + pf.driftX * life + Math.sin(time * 2.1 + idxP) * 0.45 * life,
              pf.basePos.y + pf.maxRise * life,
              pf.basePos.z + pf.driftZ * life
            );
            if (cameraPos) {
              pf.mesh.lookAt(cameraPos.x, cameraPos.y, cameraPos.z);
            }
            pf.mesh.rotation.z += life * 1.4 + idxP;
            pf.mesh.scale.setScalar(0.65 + life * 2.15);
          }
        } else {
          for (let p = 0; p < fc.puffsCount; p++) {
            flareSmokePuffs[fc.puffsStart + p].mesh.visible = false;
          }
        }
      }
      emberPoints.visible = anyFlareVis;
      if (anyFlareVis) emberMat.uniforms.uTime.value = time;

      // Slow chain sway beneath rusted gantries (skipped outside 220m*lodScale / frustum)
      const detailAnimDist = 220.0 * lodScale;
      for (let i = 0; i < swayingChains.length; i++) {
        const sc = swayingChains[i];
        if (inView(sc.wx, sc.wy, sc.wz, 16, detailAnimDist, false)) {
          sc.grp.rotation.z = Math.sin(time * 1.35 + sc.phase) * sc.amp;
        }
      }

      // Fluttering tattered colony & checkered banners animated 100% on GPU (zero CPU vertex uploads!)
      if (!isUltraSmooth && wavingFlags.length > 0) {
        flagTimeUniform.value = time;
      }

      // Giant sunlit dust devils drifting slowly across wasteland plains (hidden in SMOOTH!)
      const devilMaxDist = isUltraSmooth ? 0 : 1150.0 * lodScale;
      for (let i = 0; i < dustDevils.length; i++) {
        const dd = dustDevils[i];
        if (isUltraSmooth) {
          dd.group.visible = false;
          continue;
        }
        const nx = dd.baseX + Math.sin(time * dd.speed + dd.phase) * dd.driftX;
        const nz = dd.baseZ + Math.cos(time * dd.speed * 0.8 + dd.phase) * dd.driftZ;
        const vis = inView(nx, dd.gy + 42, nz, dd.radius, devilMaxDist, false);
        dd.group.visible = vis;
        if (vis) {
          dd.material.uniforms.uTime.value = time;
          dd.group.position.x = nx;
          dd.group.position.z = nz;
          dd.skirt.rotation.z = time * 1.8 + dd.phase;
        }
      }

      // Frustum-, distance-, & ridge-occlusion-culled boost zones (skip shader uniform writes & spinners off-screen!)
      const boostMaxDist = 340.0 * lodScale;
      for (let i = 0; i < boostAnim.length; i++) {
        const ba = boostAnim[i];
        const active = ba.bz.cooldown <= 0 && inView(ba.bz.x, ba.bz.y + 4, ba.bz.z, 16, boostMaxDist, false);
        ba.bz.mesh.visible = active;
        if (active) {
          ba.deckMat.uniforms.uTime.value = time;
          ba.pillarMat.uniforms.uTime.value = time;
          const bob = 1.18 + Math.sin(time * 4.2 + ba.phase) * 0.22;
          ba.spinner.rotation.y = time * 2.4 + ba.phase;
          ba.spinner.position.y = bob;
          ba.spinnerBand.rotation.y = time * 2.4 + ba.phase;
          ba.spinnerBand.position.y = bob;
          const ringPulse = 0.94 + Math.sin(time * 5.0 + ba.phase) * 0.12;
          ba.ringOuter.scale.setScalar(ringPulse);
        }
      }
      sectorSet.update(time, cameraPos, hasFrustum ? cullFrustum : null);
      worldStats.culledFrustum = culledFrustumCount;
      worldStats.culledOcclusion = culledOcclusionCount;
    },
    isPointOccluded(camPos: THREE.Vector3, targetPos: THREE.Vector3, radius: number): boolean {
      return occlusionCuller.isPointOccluded(camPos, targetPos, radius);
    },
    isOccluded(camPos: THREE.Vector3, x: number, y: number, z: number, radius: number): boolean {
      return occlusionCuller.isOccluded(camPos.x, camPos.y, camPos.z, x, y, z, radius);
    },
    getStats() {
      return worldStats;
    },
    setExploreMode(enabled: boolean) {
      jerseyInst.visible = !enabled;
    },
    dispose() {
      sectorSet.dispose();
      scene.remove(worldRoot);
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
    },
  };
}
