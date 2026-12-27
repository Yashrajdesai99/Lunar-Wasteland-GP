import * as THREE from 'three';
import { type SharedAssetPack } from '../assets/AssetRegistry';
import { type QualityPreset, WORLD_CONFIG } from '../core/WorldConfig';
import { CollisionManager } from '../physics/CollisionManager';
import { TerrainSampler } from './TerrainSampler';
import { mulberry32 } from './TerrainNoise';

interface FlagAnimItem {
  mesh: THREE.Mesh;
  baseRotY: number;
  phase: number;
}

/**
 * Geographically meaningful, clustered environmental asset population using GPU InstancedMesh
 * (minimal draw calls!). Creates believable wasteland stories:
 *  - Roadside wreck collections & burned-out convoys
 *  - Scrapyard container yards & jagged scrap mounds
 *  - Desert boulder fields & canyon rockfall clusters
 *  - Dead Joshua/acacia trees, desert scrub & dried grass along dry washes & dune edges
 *  - Sagging wooden utility poles running along Route 09 Highway
 *  - Oil barrel clusters, concrete pipe stacks, broken fences & torn animated flags
 */
export class EnvironmentSpawner {
  private readonly group: THREE.Group;
  private readonly shared: SharedAssetPack;
  private readonly sampler: TerrainSampler;
  private readonly colliders: CollisionManager;
  private readonly flags: FlagAnimItem[] = [];
  private instancedCount = 0;

  constructor(
    propGroup: THREE.Group,
    shared: SharedAssetPack,
    sampler: TerrainSampler,
    colliders: CollisionManager,
    preset: QualityPreset
  ) {
    this.group = propGroup;
    this.shared = shared;
    this.sampler = sampler;
    this.colliders = colliders;

    const d = preset.propDensity;
    const rng = mulberry32(WORLD_CONFIG.SEED + 55117);

    const rocksSmall: THREE.Matrix4[] = [];
    const boulders: THREE.Matrix4[] = [];
    const trees: THREE.Matrix4[] = [];
    const bushes: THREE.Matrix4[] = [];
    const grasses: THREE.Matrix4[] = [];
    const barrels: THREE.Matrix4[] = [];
    const containers: THREE.Matrix4[] = [];
    const containersTeal: THREE.Matrix4[] = [];
    const pipes: THREE.Matrix4[] = [];
    const cars: THREE.Matrix4[] = [];
    const trucks: THREE.Matrix4[] = [];
    const buses: THREE.Matrix4[] = [];
    const scrapMounds: THREE.Matrix4[] = [];
    const poles: THREE.Matrix4[] = [];
    const signs: THREE.Matrix4[] = [];
    const fences: THREE.Matrix4[] = [];

    const dummy = new THREE.Object3D();

    const isOnRoad = (x: number, z: number, extraMargin = 2.0): boolean => {
      const hit = sampler.roadIndex.queryNearest(x, z);
      return Boolean(hit && hit.dist < hit.halfWidth + extraMargin);
    };

    const tmpUp = new THREE.Vector3(0, 1, 0);
    const tmpNormal = new THREE.Vector3();
    const tmpAlignQ = new THREE.Quaternion();
    const tmpYawQ = new THREE.Quaternion();
    const tmpTiltE = new THREE.Euler();
    const tmpTiltQ = new THREE.Quaternion();

    const pushMat = (
      arr: THREE.Matrix4[],
      x: number,
      z: number,
      sx: number,
      sy: number,
      sz: number,
      yaw: number,
      sink = 0.22,
      tiltX = 0,
      tiltZ = 0,
      slopeAlign = 0.65
    ): number => {
      const s = sampler.sample(x, z);
      const y = s.y - sink;
      dummy.position.set(x, y, z);
      tmpNormal.set(s.nx, s.ny, s.nz).normalize();
      tmpNormal.lerp(tmpUp, 1 - slopeAlign).normalize();
      tmpAlignQ.setFromUnitVectors(tmpUp, tmpNormal);
      tmpYawQ.setFromAxisAngle(tmpUp, yaw);
      tmpTiltQ.setFromEuler(tmpTiltE.set(tiltX, 0, tiltZ));
      dummy.quaternion.copy(tmpAlignQ).multiply(tmpYawQ).multiply(tmpTiltQ);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      arr.push(dummy.matrix.clone());
      return y;
    };

    // --- 1. Utility poles & warning signs lining the Main Desert Highway ---
    const hw = sampler.roadIndex.roads[0];
    const powerWirePts: THREE.Vector3[][] = [];
    for (let i = 6; i < hw.points.length - 6; i += 9) {
      const p = hw.points[i];
      const px = p.x + p.nx * (hw.def.halfWidth + 5.6);
      const pz = p.z + p.nz * (hw.def.halfWidth + 5.6);
      if (isOnRoad(px, pz, 0.5)) continue;
      const yaw = Math.atan2(p.tx, p.tz);
      const py = pushMat(poles, px, pz, 1, 0.94 + rng() * 0.14, 1, yaw, 0.45, (rng() - 0.5) * 0.06, (rng() - 0.5) * 0.08, 0.0);
      powerWirePts.push([new THREE.Vector3(px, py + 8.65, pz)]);
      if (rng() < 0.65) {
        this.colliders.addStaticCylinder({ x: px, y: py + 4, z: pz, halfHeight: 4.5, radius: 0.25, tag: 'pole' });
      }
      if (i % 18 === 6 && rng() < 0.72) {
        const sx = p.x - p.nx * (hw.def.halfWidth + 2.6);
        const sz = p.z - p.nz * (hw.def.halfWidth + 2.6);
        if (!isOnRoad(sx, sz, 0.6)) {
          pushMat(signs, sx, sz, 1, 1, 1, yaw + Math.PI, 0.25, (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.12, 0.0);
        }
      }
    }
    // Continuous sagging catenary power lines connecting utility poles cleanly
    if (powerWirePts.length >= 2) {
      const lineVerts: number[] = [];
      for (let i = 0; i < powerWirePts.length - 1; i++) {
        const a = powerWirePts[i][0];
        const b = powerWirePts[i + 1][0];
        if (a.distanceTo(b) > 125) continue;
        for (let s = 0; s < 6; s++) {
          const t0 = s / 6;
          const t1 = (s + 1) / 6;
          const sag0 = Math.sin(t0 * Math.PI) * 1.45;
          const sag1 = Math.sin(t1 * Math.PI) * 1.45;
          lineVerts.push(
            THREE.MathUtils.lerp(a.x, b.x, t0),
            THREE.MathUtils.lerp(a.y, b.y, t0) - sag0,
            THREE.MathUtils.lerp(a.z, b.z, t0),
            THREE.MathUtils.lerp(a.x, b.x, t1),
            THREE.MathUtils.lerp(a.y, b.y, t1) - sag1,
            THREE.MathUtils.lerp(a.z, b.z, t1)
          );
        }
      }
      if (lineVerts.length > 0) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(lineVerts, 3));
        const mat = new THREE.LineBasicMaterial({ color: 0x24201c, transparent: true, opacity: 0.72 });
        const wireLines = new THREE.LineSegments(geo, mat);
        wireLines.name = 'power_lines';
        this.group.add(wireLines);
      }
    }

    // --- 2. Clustered Natural Rocks, Boulders, Dead Trees, Scrub & Grass ---
    const rockClusterCount = Math.round(78 * d);
    for (let c = 0; c < rockClusterCount; c++) {
      const cx = (rng() * 2 - 1) * 930;
      const cz = (rng() * 2 - 1) * 930;
      const sCenter = sampler.sample(cx, cz);
      // Fewer boulders in pure central salt flat
      if (sCenter.slope > 0.30) continue;
      if (sCenter.biomes.salt > 0.65 && rng() < 0.78) continue;

      const clusterSize = sCenter.biomes.canyon > 0.4 ? 10 : 6;
      const spread = 14 + rng() * 22;
      for (let k = 0; k < clusterSize; k++) {
        const ang = rng() * Math.PI * 2;
        const rad = rng() * spread;
        const rx = cx + Math.cos(ang) * rad;
        const rz = cz + Math.sin(ang) * rad;
        if (Math.abs(rx) > 995 || Math.abs(rz) > 995 || isOnRoad(rx, rz, 2.2)) continue;
        const s = sampler.sample(rx, rz);
        if (s.slope > 0.30) continue;

        if (k === 0 && rng() < (s.biomes.canyon > 0.35 ? 0.85 : 0.48)) {
          const sc = 0.85 + rng() * 1.9;
          const by = pushMat(boulders, rx, rz, sc * (0.9 + rng() * 0.3), sc * (0.75 + rng() * 0.45), sc, rng() * Math.PI * 2, 0.55 * sc);
          this.colliders.addStaticCylinder({
            x: rx,
            y: by + sc * 0.9,
            z: rz,
            halfHeight: sc * 1.1,
            radius: sc * 1.9,
            tag: 'boulder',
          });
        } else {
          const sc = 0.45 + rng() * 1.6;
          pushMat(rocksSmall, rx, rz, sc * 1.1, sc * 0.75, sc, rng() * Math.PI * 2, 0.14 * sc, (rng() - 0.5) * 0.3, (rng() - 0.5) * 0.3);
        }
      }
    }

    // Dead trees & desert bushes concentrated along dry riverbeds, dune flanks & canyon ledges
    const floraClusters = Math.round(95 * d);
    for (let c = 0; c < floraClusters; c++) {
      const cx = (rng() * 2 - 1) * 900;
      const cz = (rng() * 2 - 1) * 900;
      const s = sampler.sample(cx, cz);
      if (s.biomes.refinery > 0.6 || s.biomes.salt > 0.6 || s.slope > 0.32) continue;
      if (s.biomes.graveyard > 0.65 && rng() < 0.7) continue;

      if (rng() < 0.42 && !isOnRoad(cx, cz, 4.0)) {
        const sc = 0.85 + rng() * 0.75;
        pushMat(trees, cx, cz, sc, sc, sc, rng() * Math.PI * 2, 0.15, (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.12);
      }
      const bushCount = 4 + Math.floor(rng() * 6);
      for (let k = 0; k < bushCount; k++) {
        const bx = cx + (rng() - 0.5) * 26;
        const bz = cz + (rng() - 0.5) * 26;
        if (Math.abs(bx) > 995 || Math.abs(bz) > 995 || isOnRoad(bx, bz, 1.4)) continue;
        const sc = 0.7 + rng() * 1.1;
        pushMat(bushes, bx, bz, sc, sc * (0.85 + rng() * 0.45), sc, rng() * Math.PI * 2, 0.08);
      }
      const gCount = 5 + Math.floor(rng() * 7);
      for (let k = 0; k < gCount; k++) {
        const gx = cx + (rng() - 0.5) * 22;
        const gz = cz + (rng() - 0.5) * 22;
        if (Math.abs(gx) > 995 || Math.abs(gz) > 995 || isOnRoad(gx, gz, 0.9)) continue;
        const sc = 0.85 + rng() * 0.9;
        pushMat(grasses, gx, gz, sc, sc, sc, rng() * Math.PI * 2, 0.04);
      }
    }

    // --- 3. Iron Graveyard: dense shipping container yards, scrap-metal mountains & vehicle skeletons ---
    const gyX = 480;
    const gyZ = 360;
    for (let i = 0; i < Math.round(34 * d); i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 28 + rng() * 185;
      const x = gyX + Math.cos(ang) * rad;
      const z = gyZ + Math.sin(ang) * rad;
      if (isOnRoad(x, z, 5.2) || sampler.sample(x, z).slope > 0.22) continue;
      const yaw = Math.floor(rng() * 4) * (Math.PI / 2) + (rng() - 0.5) * 0.35;
      const stack = rng() < 0.38 ? 2 : 1;
      for (let layer = 0; layer < stack; layer++) {
        const target = rng() < 0.42 ? containersTeal : containers;
        const cy = pushMat(
          target,
          x + (layer > 0 ? (rng() - 0.5) * 0.5 : 0),
          z + (layer > 0 ? (rng() - 0.5) * 0.5 : 0),
          1,
          1,
          1,
          yaw + (layer > 0 ? (rng() - 0.5) * 0.14 : 0),
          -layer * 2.55 + 0.12
        );
        if (layer === 0) {
          this.colliders.addStaticBox({ x, y: cy + 1.3 * stack, z, hx: 1.3, hy: 1.3 * stack, hz: 3.1, yaw, tag: 'container' });
        }
      }
    }
    for (let i = 0; i < Math.round(20 * d); i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 35 + rng() * 210;
      const x = gyX + Math.cos(ang) * rad;
      const z = gyZ + Math.sin(ang) * rad;
      if (isOnRoad(x, z, 7.5)) continue;
      if (Math.hypot(x - 342, z - 422) < 42) continue; // keep Iron Graveyard spawn vista clear to tower
      const sc = 1.4 + rng() * 2.2;
      const sy = pushMat(scrapMounds, x, z, sc * (0.9 + rng() * 0.4), sc * (1.0 + rng() * 0.7), sc, rng() * Math.PI * 2, 1.35, 0, 0, 0.85);
      this.colliders.addStaticCylinder({ x, y: sy + sc * 1.4, z, halfHeight: sc * 1.6, radius: sc * 3.2, tag: 'scrap_mound' });
    }

    // --- 4. Abandoned Vehicle Wrecks (Roadside convoys + Graveyard + Dunes) ---
    const placeWreck = (x: number, z: number, yaw: number, kind: 'car' | 'truck' | 'bus', bury = 0.24) => {
      if (isOnRoad(x, z, 2.2)) return;
      if (sampler.sample(x, z).slope > 0.22) return; // never spawn vehicles sticking out of steep cliffs!
      const tiltX = (rng() - 0.5) * 0.16;
      const tiltZ = (rng() - 0.5) * 0.20;
      if (kind === 'car') {
        const y = pushMat(cars, x, z, 1, 1, 1, yaw, bury, tiltX, tiltZ, 0.78);
        this.colliders.addStaticBox({ x, y: y + 0.75, z, hx: 1.0, hy: 0.75, hz: 2.3, yaw, tag: 'wreck_car' });
      } else if (kind === 'truck') {
        const y = pushMat(trucks, x, z, 1, 1, 1, yaw, bury, tiltX * 0.45, tiltZ * 0.45, 0.72);
        this.colliders.addStaticBox({ x, y: y + 1.4, z, hx: 1.3, hy: 1.4, hz: 3.9, yaw, tag: 'wreck_truck' });
      } else {
        const y = pushMat(buses, x, z, 1, 1, 1, yaw, bury, tiltX * 0.35, tiltZ * 0.35, 0.68);
        this.colliders.addStaticBox({ x, y: y + 1.5, z, hx: 1.35, hy: 1.5, hz: 5.2, yaw, tag: 'wreck_bus' });
      }
    };

    // Roadside wrecks along ALL roads (storytelling: stranded exodus!)
    for (const road of sampler.roadIndex.roads) {
      const steps = road.def.id === 'main_highway' ? 14 : 9;
      for (let i = 0; i < steps; i++) {
        if (rng() > d * 0.85) continue;
        const p = road.points[Math.floor((0.08 + rng() * 0.84) * (road.points.length - 1))];
        const side = rng() < 0.5 ? -1 : 1;
        const off = road.def.halfWidth + 4.5 + rng() * 14.0;
        const wx = p.x + p.nx * off * side;
        const wz = p.z + p.nz * off * side;
        const yaw = Math.atan2(p.tx, p.tz) + (rng() - 0.5) * 1.6;
        const roll = rng();
        placeWreck(wx, wz, yaw, roll < 0.62 ? 'car' : roll < 0.88 ? 'truck' : 'bus', 0.1 + rng() * 0.25);
      }
    }

    // Iron Graveyard vehicle skeleton clusters
    for (let i = 0; i < Math.round(32 * d); i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 22 + rng() * 195;
      const roll = rng();
      placeWreck(gyX + Math.cos(ang) * rad, gyZ + Math.sin(ang) * rad, rng() * Math.PI * 2, roll < 0.68 ? 'car' : 'truck', 0.16);
    }

    // --- 5. Oil barrels, pipe stacks, fences & torn animated camp flags ---
    const campAnchors: [number, number][] = [
      [-398, 474], // Scarred Dunes Fuel Outpost
      [-335, 502], // Spawn roadside convoy camp
      [455, 330],  // Iron Graveyard yard
      [510, 392],  // Scrap tower base
      [445, -395], // Burning Refinery yard
      [498, -365], // Refinery south gate
      [-12, 68],   // Alkali Crossroads signpost
      [-285, -210], // Black Canyon entry
    ];

    for (const [ax, az] of campAnchors) {
      // Barrel clusters
      const bCount = Math.round((6 + rng() * 7) * d);
      for (let i = 0; i < bCount; i++) {
        const bx = ax + (rng() - 0.5) * 16;
        const bz = az + (rng() - 0.5) * 16;
        if (isOnRoad(bx, bz, 2.0)) continue;
        const knocked = rng() < 0.22;
        const bSample = sampler.sample(bx, bz);
        if (bSample.slope > 0.28) continue; // keep oil barrels grounded, never dangling on steep dunes!
        pushMat(barrels, bx, bz, 1, 1, 1, rng() * Math.PI * 2, knocked ? -0.18 : 0.12, knocked ? Math.PI / 2 : 0, 0, knocked ? 0.9 : 0.18);
      }
      // Industrial pipe stacks near refinery & graveyard
      if (ax > 200) {
        const pCount = Math.round(4 * d);
        for (let i = 0; i < pCount; i++) {
          const px = ax + (rng() - 0.5) * 28;
          const pz = az + (rng() - 0.5) * 28;
          if (isOnRoad(px, pz, 3.0)) continue;
          pushMat(pipes, px, pz, 1, 1, 1, Math.floor(rng() * 2) * (Math.PI / 2) + (rng() - 0.5) * 0.2, -0.35);
        }
      }
      // Broken fence runs
      for (let i = 0; i < 4; i++) {
        const fx = ax + Math.cos(i * 1.4) * 14;
        const fz = az + Math.sin(i * 1.4) * 14;
        if (isOnRoad(fx, fz, 2.0)) continue;
        pushMat(fences, fx, fz, 1, 1, 1, i * 1.4 + Math.PI * 0.5, 0.12, 0, (rng() - 0.5) * 0.15);
      }
      // Torn red cloth banner/flag fluttering on steel pole
      const fy = sampler.sampleHeight(ax + 6, az + 6);
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.09, 6.2, 6),
        this.shared.materials.darkSteel
      );
      pole.position.set(ax + 6, fy + 2.9, az + 6);
      pole.castShadow = true;
      this.group.add(pole);

      const flagGeo = new THREE.PlaneGeometry(2.6, 1.15, 6, 2);
      flagGeo.translate(1.3, 0, 0);
      const flag = new THREE.Mesh(flagGeo, this.shared.materials.flagCloth);
      const baseRotY = rng() * Math.PI * 2;
      flag.position.set(ax + 6, fy + 5.2, az + 6);
      flag.rotation.y = baseRotY;
      flag.castShadow = true;
      this.group.add(flag);
      this.flags.push({ mesh: flag, baseRotY, phase: rng() * Math.PI * 2 });
    }

    // Build GPU InstancedMeshes (one draw call per category!)
    const addInst = (
      name: string,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      list: THREE.Matrix4[],
      castShadow: boolean
    ) => {
      if (list.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, list.length);
      inst.name = name;
      inst.castShadow = castShadow;
      inst.receiveShadow = true;
      for (let i = 0; i < list.length; i++) inst.setMatrixAt(i, list[i]);
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
      this.instancedCount += list.length;
    };

    const m = this.shared.materials;
    const g = this.shared.geometries;
    addInst('props_rocks_small', g.rockSmall, m.sandstone, rocksSmall, false);
    addInst('props_boulders', g.boulderLarge, m.sandstone, boulders, true);
    addInst('props_dead_trees', g.deadTree, m.deadWood, trees, true);
    addInst('props_desert_bushes', g.desertBush, m.scrubDry, bushes, false);
    addInst('props_dry_grass', g.dryGrass, m.scrubDry, grasses, false);
    addInst('props_barrels', g.oilBarrel, m.rustRed, barrels, true);
    addInst('props_containers_rust', g.shippingContainer, m.corrugated, containers, true);
    addInst('props_containers_teal', g.shippingContainer, m.corrugatedTeal, containersTeal, true);
    addInst('props_pipes', g.pipeSegment, m.rustMetal, pipes, true);
    addInst('props_wrecks_cars', g.wreckCar, m.rustMetal, cars, true);
    addInst('props_wrecks_trucks', g.wreckTruck, m.rustRed, trucks, true);
    addInst('props_wrecks_buses', g.wreckBus, m.corrugated, buses, true);
    addInst('props_scrap_mounds', g.scrapMound, m.rustMetal, scrapMounds, true);
    addInst('props_utility_poles', g.utilityPole, m.deadWood, poles, true);
    addInst('props_road_signs', g.roadSign, m.signAmber, signs, true);
    addInst('props_fences', g.fencePost, m.darkSteel, fences, false);
  }

  public getTotalInstanceCount(): number {
    return this.instancedCount;
  }

  public update(timeSec: number, windSpeed: number): void {
    const strength = Math.min(1.6, 0.25 + windSpeed * 0.04);
    for (const f of this.flags) {
      f.mesh.rotation.y = f.baseRotY + Math.sin(timeSec * (1.8 + windSpeed * 0.12) + f.phase) * 0.16 * strength;
      const pos = f.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const wave = Math.sin(lx * 3.1 - timeSec * (5.5 + windSpeed * 0.35) + f.phase) * (lx / 2.6) * 0.22 * strength;
        pos.setZ(i, wave);
      }
      pos.needsUpdate = true;
    }
  }
}
