import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FrontierAssetLoader } from '../assets/AssetLoader';
import { AssetManager } from '../core/AssetManager';
import { mulberry32 } from '../world/TerrainNoise';

export interface SharedAssetPack {
  materials: {
    rustMetal: THREE.MeshStandardMaterial;
    rustRed: THREE.MeshStandardMaterial;
    darkSteel: THREE.MeshStandardMaterial;
    corrugated: THREE.MeshStandardMaterial;
    corrugatedTeal: THREE.MeshStandardMaterial;
    concrete: THREE.MeshStandardMaterial;
    sandstone: THREE.MeshStandardMaterial;
    basaltRock: THREE.MeshStandardMaterial;
    deadWood: THREE.MeshStandardMaterial;
    scrubDry: THREE.MeshStandardMaterial;
    tireRubber: THREE.MeshStandardMaterial;
    signAmber: THREE.MeshStandardMaterial;
    flagCloth: THREE.MeshStandardMaterial;
  };
  geometries: {
    rockSmall: THREE.BufferGeometry;
    boulderLarge: THREE.BufferGeometry;
    deadTree: THREE.BufferGeometry;
    desertBush: THREE.BufferGeometry;
    dryGrass: THREE.BufferGeometry;
    oilBarrel: THREE.BufferGeometry;
    shippingContainer: THREE.BufferGeometry;
    pipeSegment: THREE.BufferGeometry;
    wreckCar: THREE.BufferGeometry;
    wreckTruck: THREE.BufferGeometry;
    wreckBus: THREE.BufferGeometry;
    scrapMound: THREE.BufferGeometry;
    utilityPole: THREE.BufferGeometry;
    roadSign: THREE.BufferGeometry;
    fencePost: THREE.BufferGeometry;
  };
}

function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g.clone();
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  if (!out.getAttribute('uv')) {
    const count = out.getAttribute('position').count;
    out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  // Remove extraneous attributes so mergeGeometries never rejects
  for (const name of Object.keys(out.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') {
      out.deleteAttribute(name);
    }
  }
  return out;
}

function safeMerge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const cleaned = parts.map(normalizeForMerge);
  const merged = mergeGeometries(cleaned, false);
  for (const p of cleaned) p.dispose();
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge procedural asset geometry');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** Displaced faceted organic desert rock / boulder geometry. */
function makeDisplacedRock(radius: number, detail: number, seed: number, flattenY = 0.68): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const rng = mulberry32(seed);
  const p = g.attributes.position as THREE.BufferAttribute;
  // Randomize 6 plane directions to create natural stratified desert angularity
  const planes: [number, number, number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const th = rng() * Math.PI * 2;
    const ph = Math.acos(2 * rng() - 1);
    planes.push([
      Math.sin(ph) * Math.cos(th),
      Math.cos(ph),
      Math.sin(ph) * Math.sin(th),
      0.72 + rng() * 0.42,
    ]);
  }
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;
    let mod = 0.85 + Math.sin(nx * 4.3 + seed) * Math.cos(nz * 3.7) * 0.16;
    for (const [px, py, pz, lim] of planes) {
      const d = nx * px + ny * py + nz * pz;
      if (d > lim * 0.62) mod *= 0.86;
    }
    x *= mod * 1.15;
    y *= mod * flattenY;
    z *= mod * 1.0;
    // Slight flat bottom so boulders seat convincingly into sand
    if (y < -radius * flattenY * 0.42) y = -radius * flattenY * 0.42;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

/** Multi-branch gnarled dead desert tree (Joshua/acacia silhouette). */
function makeDeadTreeGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.14, 0.34, 4.2, 6);
  trunk.rotateZ(0.08);
  trunk.translate(0.12, 2.0, 0);
  parts.push(trunk);

  const branches = [
    { pos: [0.22, 3.2, 0], rot: [0.45, 0.2, -0.68], r1: 0.05, r2: 0.14, h: 2.3 },
    { pos: [0.08, 2.75, 0.05], rot: [-0.5, 0.8, 0.62], r1: 0.04, r2: 0.12, h: 1.9 },
    { pos: [0.28, 3.85, -0.05], rot: [0.2, -0.9, 0.55], r1: 0.03, r2: 0.09, h: 1.5 },
    { pos: [-0.08, 2.2, -0.08], rot: [0.72, 0.0, 0.78], r1: 0.03, r2: 0.08, h: 1.25 },
  ];
  for (const b of branches) {
    const bg = new THREE.CylinderGeometry(b.r1, b.r2, b.h, 5);
    bg.translate(0, b.h * 0.45, 0);
    bg.rotateX(b.rot[0]);
    bg.rotateY(b.rot[1]);
    bg.rotateZ(b.rot[2]);
    bg.translate(b.pos[0], b.pos[1], b.pos[2]);
    parts.push(bg);
  }
  return safeMerge(parts);
}

/** Multi-card dry desert scrub bush (criss-crossed jagged twig clumps). */
function makeDesertBushGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = mulberry32(8123);
  for (let i = 0; i < 6; i++) {
    const blade = new THREE.ConeGeometry(0.18 + rng() * 0.14, 0.75 + rng() * 0.55, 4);
    blade.translate(0, 0.34, 0);
    blade.rotateX((rng() - 0.5) * 0.85);
    blade.rotateZ((rng() - 0.5) * 0.85);
    blade.rotateY((i / 6) * Math.PI * 2 + rng() * 0.4);
    blade.translate((rng() - 0.5) * 0.35, 0, (rng() - 0.5) * 0.35);
    parts.push(blade);
  }
  return safeMerge(parts);
}

function makeDryGrassGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2;
    const h = 0.38 + (i % 3) * 0.12;
    const b = new THREE.PlaneGeometry(0.09, h);
    b.translate(0, h * 0.5, 0);
    b.rotateX(0.18 + (i % 2) * 0.12);
    b.rotateY(ang);
    parts.push(b);
  }
  return safeMerge(parts);
}

/** Multi-part rusted sedan/muscle car wreck silhouette (lower hull, greenhouse roof, hood, trunk, wheel arches, 4 tires). */
function makeWreckCarGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const chassis = new THREE.BoxGeometry(1.9, 0.58, 4.55);
  chassis.translate(0, 0.62, 0);
  parts.push(chassis);

  const hood = new THREE.BoxGeometry(1.76, 0.16, 1.45);
  hood.rotateX(0.06);
  hood.translate(0, 0.94, 1.45);
  parts.push(hood);

  const cabin = new THREE.BoxGeometry(1.56, 0.56, 1.82);
  cabin.translate(0, 1.18, -0.22);
  parts.push(cabin);

  const roof = new THREE.BoxGeometry(1.42, 0.08, 1.45);
  roof.translate(0, 1.48, -0.28);
  parts.push(roof);

  const bumperF = new THREE.BoxGeometry(1.96, 0.18, 0.22);
  bumperF.translate(0, 0.42, 2.34);
  parts.push(bumperF);

  const bumperR = new THREE.BoxGeometry(1.96, 0.18, 0.22);
  bumperR.translate(0, 0.42, -2.34);
  parts.push(bumperR);

  // Exposed blower/engine block & roll cage detail
  const engine = new THREE.BoxGeometry(0.62, 0.28, 0.68);
  engine.translate(0, 1.08, 1.25);
  parts.push(engine);

  const wheelPos: [number, number][] = [
    [-0.94, 1.38],
    [0.94, 1.38],
    [-0.94, -1.32],
    [0.94, -1.32],
  ];
  for (const [wx, wz] of wheelPos) {
    const w = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 10);
    w.rotateZ(Math.PI / 2);
    w.translate(wx, 0.36, wz);
    parts.push(w);
  }
  return safeMerge(parts);
}

/** Abandoned wasteland flatbed / cargo box truck wreck. */
function makeWreckTruckGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const frame = new THREE.BoxGeometry(2.35, 0.42, 7.6);
  frame.translate(0, 0.85, 0);
  parts.push(frame);

  const cab = new THREE.BoxGeometry(2.2, 1.55, 1.85);
  cab.translate(0, 1.8, 2.4);
  parts.push(cab);

  const snout = new THREE.BoxGeometry(1.95, 0.92, 1.35);
  snout.translate(0, 1.48, 3.65);
  parts.push(snout);

  const cargo = new THREE.BoxGeometry(2.42, 2.15, 4.75);
  cargo.translate(0, 2.12, -1.15);
  parts.push(cargo);

  const exhaust = new THREE.CylinderGeometry(0.08, 0.08, 2.3, 6);
  exhaust.translate(1.18, 2.15, 1.55);
  parts.push(exhaust);

  for (const wz of [3.1, -0.5, -2.15]) {
    for (const wx of [-1.12, 1.12]) {
      const w = new THREE.CylinderGeometry(0.52, 0.52, 0.34, 10);
      w.rotateZ(Math.PI / 2);
      w.translate(wx, 0.52, wz);
      parts.push(w);
    }
  }
  return safeMerge(parts);
}

/** Abandoned ruined transit bus hull. */
function makeWreckBusGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.BoxGeometry(2.55, 2.35, 10.4);
  body.translate(0, 1.65, 0);
  parts.push(body);

  const roof = new THREE.BoxGeometry(2.42, 0.2, 10.0);
  roof.translate(0, 2.9, 0);
  parts.push(roof);

  const ac = new THREE.BoxGeometry(1.5, 0.35, 1.8);
  ac.translate(0, 3.16, -1.2);
  parts.push(ac);

  for (const wz of [3.3, -2.8]) {
    for (const wx of [-1.22, 1.22]) {
      const w = new THREE.CylinderGeometry(0.48, 0.48, 0.3, 10);
      w.rotateZ(Math.PI / 2);
      w.translate(wx, 0.48, wz);
      parts.push(w);
    }
  }
  return safeMerge(parts);
}

/** Corrugated shipping container with corner castings and end frame ribs. */
function makeShippingContainerGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const box = new THREE.BoxGeometry(2.44, 2.59, 6.06);
  box.translate(0, 1.295, 0);
  parts.push(box);
  for (const z of [-2.98, 2.98]) {
    const rim = new THREE.BoxGeometry(2.54, 2.68, 0.14);
    rim.translate(0, 1.34, z);
    parts.push(rim);
  }
  return safeMerge(parts);
}

/** Jagged scrap-metal heap studded with steel I-beam protrusions. */
function makeScrapMoundGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = mulberry32(5519);
  const base = makeDisplacedRock(4.2, 1, 7711, 0.52);
  base.translate(0, 1.3, 0);
  parts.push(base);
  for (let i = 0; i < 6; i++) {
    const beam = new THREE.BoxGeometry(0.28 + rng() * 0.2, 0.24, 3.2 + rng() * 3.0);
    beam.rotateX((rng() - 0.5) * 1.1);
    beam.rotateY(rng() * Math.PI);
    beam.rotateZ((rng() - 0.5) * 0.8);
    beam.translate((rng() - 0.5) * 4.5, 1.4 + rng() * 1.6, (rng() - 0.5) * 4.5);
    parts.push(beam);
  }
  for (let i = 0; i < 4; i++) {
    const plate = new THREE.BoxGeometry(2.2 + rng() * 1.4, 0.14, 1.4 + rng() * 1.2);
    plate.rotateX((rng() - 0.5) * 1.4);
    plate.rotateY(rng() * Math.PI);
    plate.translate((rng() - 0.5) * 4.2, 1.2 + rng() * 1.5, (rng() - 0.5) * 4.2);
    parts.push(plate);
  }
  return safeMerge(parts);
}

/** Weathered timber/steel utility pole with double crossarms & insulators. */
function makeUtilityPoleGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mast = new THREE.CylinderGeometry(0.11, 0.18, 9.6, 6);
  mast.translate(0, 4.8, 0);
  parts.push(mast);
  const arm1 = new THREE.BoxGeometry(2.8, 0.16, 0.16);
  arm1.translate(0, 8.75, 0);
  parts.push(arm1);
  const arm2 = new THREE.BoxGeometry(2.0, 0.13, 0.13);
  arm2.translate(0, 7.95, 0);
  parts.push(arm2);
  for (const x of [-1.15, -0.5, 0.5, 1.15]) {
    const ins = new THREE.CylinderGeometry(0.06, 0.08, 0.24, 5);
    ins.translate(x, 8.95, 0);
    parts.push(ins);
  }
  return safeMerge(parts);
}

function makeRoadSignGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const post = new THREE.CylinderGeometry(0.05, 0.06, 3.1, 5);
  post.translate(0, 1.55, 0);
  parts.push(post);
  const board = new THREE.BoxGeometry(0.95, 0.95, 0.05);
  board.rotateZ(Math.PI / 4);
  board.translate(0, 2.75, 0.04);
  parts.push(board);
  return safeMerge(parts);
}

function makeOilBarrelGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.CylinderGeometry(0.3, 0.3, 0.9, 10);
  body.translate(0, 0.45, 0);
  parts.push(body);
  for (const y of [0.22, 0.68]) {
    const rib = new THREE.TorusGeometry(0.305, 0.018, 5, 10);
    rib.rotateX(Math.PI / 2);
    rib.translate(0, y, 0);
    parts.push(rib);
  }
  return safeMerge(parts);
}

export function buildSharedAssets(assets: AssetManager, anisotropy: number): SharedAssetPack {
  const loader = new FrontierAssetLoader(assets, anisotropy);
  const rustTex = loader.getSurfaceTextures('rust_metal');
  const corrTex = loader.getSurfaceTextures('corrugated');
  const concTex = loader.getSurfaceTextures('concrete');
  const steelTex = loader.getSurfaceTextures('dark_steel');
  const sandRockTex = loader.getSurfaceTextures('sandstone');

  const regM = (key: string, m: THREE.MeshStandardMaterial) => {
    assets.registerMaterial(key, m);
    return m;
  };
  const regG = <T extends THREE.BufferGeometry>(key: string, g: T) => {
    assets.registerGeometry(key, g);
    return g;
  };

  const materials = {
    rustMetal: regM(
      'mat:rustMetal',
      new THREE.MeshStandardMaterial({
        map: rustTex.map,
        normalMap: rustTex.normalMap,
        roughnessMap: rustTex.roughnessMap,
        roughness: 0.82,
        metalness: 0.55,
      })
    ),
    rustRed: regM(
      'mat:rustRed',
      new THREE.MeshStandardMaterial({
        map: rustTex.map,
        normalMap: rustTex.normalMap,
        roughnessMap: rustTex.roughnessMap,
        color: 0xa84b2c,
        roughness: 0.84,
        metalness: 0.42,
      })
    ),
    darkSteel: regM(
      'mat:darkSteel',
      new THREE.MeshStandardMaterial({
        map: steelTex.map,
        normalMap: steelTex.normalMap,
        roughnessMap: steelTex.roughnessMap,
        roughness: 0.62,
        metalness: 0.72,
      })
    ),
    corrugated: regM(
      'mat:corrugated',
      new THREE.MeshStandardMaterial({
        map: corrTex.map,
        normalMap: corrTex.normalMap,
        roughnessMap: corrTex.roughnessMap,
        color: 0xa58e7c,
        roughness: 0.78,
        metalness: 0.52,
      })
    ),
    corrugatedTeal: regM(
      'mat:corrugatedTeal',
      new THREE.MeshStandardMaterial({
        map: corrTex.map,
        normalMap: corrTex.normalMap,
        roughnessMap: corrTex.roughnessMap,
        color: 0x5c7274,
        roughness: 0.8,
        metalness: 0.48,
      })
    ),
    concrete: regM(
      'mat:concrete',
      new THREE.MeshStandardMaterial({
        map: concTex.map,
        normalMap: concTex.normalMap,
        roughnessMap: concTex.roughnessMap,
        roughness: 0.92,
        metalness: 0.02,
      })
    ),
    sandstone: regM(
      'mat:sandstone',
      new THREE.MeshStandardMaterial({
        map: sandRockTex.map,
        normalMap: sandRockTex.normalMap,
        roughnessMap: sandRockTex.roughnessMap,
        roughness: 0.92,
        metalness: 0.01,
      })
    ),
    basaltRock: regM(
      'mat:basaltRock',
      new THREE.MeshStandardMaterial({
        map: sandRockTex.map,
        normalMap: sandRockTex.normalMap,
        color: 0x6f594c,
        roughness: 0.9,
        metalness: 0.02,
      })
    ),
    deadWood: regM(
      'mat:deadWood',
      new THREE.MeshStandardMaterial({
        color: 0x5a4635,
        roughness: 0.96,
        metalness: 0.0,
      })
    ),
    scrubDry: regM(
      'mat:scrubDry',
      new THREE.MeshStandardMaterial({
        color: 0x706142,
        roughness: 0.96,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    ),
    tireRubber: regM(
      'mat:tireRubber',
      new THREE.MeshStandardMaterial({
        color: 0x1e1b18,
        roughness: 0.92,
        metalness: 0.04,
      })
    ),
    signAmber: regM(
      'mat:signAmber',
      new THREE.MeshStandardMaterial({
        color: 0xc28a36,
        map: rustTex.map,
        roughness: 0.72,
        metalness: 0.3,
      })
    ),
    flagCloth: regM(
      'mat:flagCloth',
      new THREE.MeshStandardMaterial({
        color: 0x9e3622,
        roughness: 0.92,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    ),
  };

  const geometries = {
    rockSmall: regG('geo:rockSmall', makeDisplacedRock(0.75, 1, 101, 0.56)),
    boulderLarge: regG('geo:boulderLarge', makeDisplacedRock(2.4, 2, 202, 0.68)),
    deadTree: regG('geo:deadTree', makeDeadTreeGeo()),
    desertBush: regG('geo:desertBush', makeDesertBushGeo()),
    dryGrass: regG('geo:dryGrass', makeDryGrassGeo()),
    oilBarrel: regG('geo:oilBarrel', makeOilBarrelGeo()),
    shippingContainer: regG('geo:container', makeShippingContainerGeo()),
    pipeSegment: regG(
      'geo:pipe',
      (() => {
        const g = new THREE.CylinderGeometry(0.42, 0.42, 8.0, 10);
        g.rotateZ(Math.PI / 2);
        return g;
      })()
    ),
    wreckCar: regG('geo:wreckCar', makeWreckCarGeo()),
    wreckTruck: regG('geo:wreckTruck', makeWreckTruckGeo()),
    wreckBus: regG('geo:wreckBus', makeWreckBusGeo()),
    scrapMound: regG('geo:scrapMound', makeScrapMoundGeo()),
    utilityPole: regG('geo:utilityPole', makeUtilityPoleGeo()),
    roadSign: regG('geo:roadSign', makeRoadSignGeo()),
    fencePost: regG(
      'geo:fencePost',
      (() => {
        const p1 = new THREE.BoxGeometry(0.14, 2.0, 0.14);
        p1.translate(-1.3, 1.0, 0);
        const p2 = new THREE.BoxGeometry(0.14, 2.0, 0.14);
        p2.translate(1.3, 1.0, 0);
        const r1 = new THREE.BoxGeometry(2.8, 0.1, 0.08);
        r1.translate(0, 1.55, 0);
        const r2 = new THREE.BoxGeometry(2.8, 0.1, 0.08);
        r2.translate(0, 0.9, 0);
        return safeMerge([p1, p2, r1, r2]);
      })()
    ),
  };

  return { materials, geometries };
}
