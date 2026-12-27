import * as THREE from 'three';
import { FrontierAssetLoader } from '../assets/AssetLoader';
import { AssetManager } from '../core/AssetManager';
import { CollisionManager } from '../physics/CollisionManager';
import { type BakedRoad, type RoadType } from './RoadNetworkData';
import { TerrainSampler } from './TerrainSampler';
import { mulberry32 } from './TerrainNoise';

/**
 * Reusable procedural road mesh builder generating continuous ribbons along every
 * CatmullRom spline in RoadNetworkData:
 *  - Banked asphalt/concrete/dirt deck raised slightly over graded bed with polygonOffset
 *  - Sloped gravel skirt shoulders sinking below terrain to guarantee zero floating edges
 *  - Damaged Jersey concrete barriers along high bends, canyon cliffs & highway shoulders
 *  - Potholes, faded markings, roadside sand drifts & debris clusters
 */
export class RoadSystem {
  private readonly group: THREE.Group;
  private readonly assets: AssetManager;
  private readonly sampler: TerrainSampler;
  private readonly colliders: CollisionManager;

  constructor(
    roadGroup: THREE.Group,
    assets: AssetManager,
    anisotropy: number,
    sampler: TerrainSampler,
    colliders: CollisionManager
  ) {
    this.group = roadGroup;
    this.assets = assets;
    this.sampler = sampler;
    this.colliders = colliders;

    const loader = new FrontierAssetLoader(assets, anisotropy);
    const hwTex = loader.getRoadTextures('highway');
    const secTex = loader.getRoadTextures('secondary');
    const dirtTex = loader.getRoadTextures('dirt');
    const concTex = loader.getRoadTextures('concrete');
    const concSurf = loader.getSurfaceTextures('concrete');

    const makeRoadMat = (
      key: string,
      tex: ReturnType<FrontierAssetLoader['getRoadTextures']>,
      roughness: number,
      biasFactor: number
    ) => {
      const m = new THREE.MeshStandardMaterial({
        map: tex.map,
        normalMap: tex.normalMap,
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughnessMap: tex.roughnessMap,
        roughness,
        metalness: 0.03,
        polygonOffset: true,
        polygonOffsetFactor: biasFactor,
        polygonOffsetUnits: biasFactor * 2,
      });
      assets.registerMaterial(key, m);
      return m;
    };

    const mats: Record<RoadType, THREE.MeshStandardMaterial> = {
      main_highway: makeRoadMat('road:mat:hw', hwTex, 0.94, -2),
      secondary_asphalt: makeRoadMat('road:mat:sec', secTex, 0.95, -1),
      canyon_road: makeRoadMat('road:mat:canyon', secTex, 0.96, -1),
      mountain_switchback: makeRoadMat('road:mat:switch', dirtTex, 0.96, -1),
      offroad_track: makeRoadMat('road:mat:dirt', dirtTex, 0.98, -1),
      industrial_service: makeRoadMat('road:mat:ind', concTex, 0.92, -1),
      urban_road: makeRoadMat('road:mat:urban', secTex, 0.95, -1),
      sand_covered: makeRoadMat('road:mat:sandcov', dirtTex, 0.98, -1),
    };

    const barrierMat = new THREE.MeshStandardMaterial({
      map: concSurf.map,
      normalMap: concSurf.normalMap,
      roughnessMap: concSurf.roughnessMap,
      roughness: 0.92,
      metalness: 0.02,
      color: 0xbcb3a4,
    });
    assets.registerMaterial('road:barrier', barrierMat);

    // Build shared beveled Jersey barrier geometry
    const barrierGeo = RoadSystem.createJerseyBarrierGeo();
    assets.registerGeometry('road:jersey_barrier', barrierGeo);
    const barrierMatrices: THREE.Matrix4[] = [];
    const rng = mulberry32(99173);

    for (const road of sampler.roadIndex.roads) {
      const mesh = this.buildRoadRibbon(road, mats[road.def.type]);
      this.group.add(mesh);

      // Add damaged roadside concrete Jersey barriers selectively (highway, canyon drops, urban spur)
      const wantsBarriers =
        road.def.type === 'main_highway' ||
        road.def.type === 'canyon_road' ||
        road.def.type === 'industrial_service' ||
        road.def.type === 'urban_road';

      if (wantsBarriers) {
        const step = road.def.type === 'main_highway' ? 3 : 4;
        const dummy = new THREE.Object3D();
        for (let i = 4; i < road.points.length - 4; i += step) {
          const p = road.points[i];
          const sideDist = road.def.halfWidth + 0.95;

          for (const side of [-1, 1]) {
            // Leave realistic damaged gaps & occasional open shoulders
            if (rng() < (road.def.type === 'main_highway' ? 0.42 : 0.62)) continue;
            const bx = p.x + p.nx * sideDist * side;
            const bz = p.z + p.nz * sideDist * side;

            // Skip barriers right inside junctions with other roads so players cross cleanly!
            const nearOther = sampler.roadIndex.roads.some((other) => {
              if (other.def.id === road.def.id) return false;
              for (let j = 0; j < other.points.length; j += 3) {
                const op = other.points[j];
                const d = Math.hypot(bx - op.x, bz - op.z);
                if (d < other.def.halfWidth + 5.0) return true;
              }
              return false;
            });
            if (nearOther) continue;

            const groundY = sampler.sampleHeight(bx, bz);
            const roadY = p.y + sideDist * side * Math.sin(p.bank);
            const y = Math.max(groundY, roadY - 0.14);
            const yaw = Math.atan2(p.tx, p.tz) + (rng() - 0.5) * 0.14;
            const tilt = (rng() - 0.5) * 0.08;
            dummy.position.set(bx, y, bz);
            dummy.rotation.set((rng() - 0.5) * 0.06, yaw, tilt);
            dummy.scale.set(1, 0.95 + rng() * 0.12, 1);
            dummy.updateMatrix();
            barrierMatrices.push(dummy.matrix.clone());

            // Register simplified solid collision on main barriers
            if (rng() < 0.72) {
              this.colliders.addStaticBox({
                x: bx,
                y: y + 0.5,
                z: bz,
                hx: 0.34,
                hy: 0.55,
                hz: 1.55,
                yaw,
                tag: 'barrier',
              });
            }
          }
        }
      }
    }

    if (barrierMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(barrierGeo, barrierMat, barrierMatrices.length);
      inst.name = 'road_jersey_barriers';
      inst.castShadow = true;
      inst.receiveShadow = true;
      for (let i = 0; i < barrierMatrices.length; i++) {
        inst.setMatrixAt(i, barrierMatrices[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
    }

    // Add weathered intersection aprons flush with asphalt height (feathered outer rim)
    this.buildJunctionApron(-18, 42, 13.5, mats.main_highway);
    this.buildJunctionApron(210, -145, 11.0, mats.secondary_asphalt);
    this.buildJunctionApron(425, 360, 10.5, mats.industrial_service);
    // Add soft feathered sand drifts encroaching naturally onto Scarred Dunes highway
    this.buildHighwaySandDrifts(loader.getTerrainTextures().sandMap);
  }

  private buildJunctionApron(x: number, z: number, radius: number, mat: THREE.Material): void {
    const segs = 24;
    const geo = new THREE.CircleGeometry(radius, segs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const baseY = this.sampler.sampleHeight(x, z);
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const d = Math.hypot(lx, lz);
      const t = d / radius;
      const gY = this.sampler.sampleHeight(x + lx, z + lz);
      // Match highway deck height cleanly; gently tuck outer lip below shoulder terrain
      const y = THREE.MathUtils.lerp(Math.max(gY, baseY) + 0.14, gY - 0.16, Math.pow(t, 2.2));
      pos.setY(i, y);
    }
    geo.computeVertexNormals();
    const apron = new THREE.Mesh(geo, mat);
    apron.position.set(x, 0, z);
    apron.receiveShadow = true;
    apron.name = `road_junction_${Math.round(x)}_${Math.round(z)}`;
    this.group.add(apron);
  }

  private buildHighwaySandDrifts(sandTex: THREE.Texture): void {
    const hw = this.sampler.roadIndex.roads[0];
    // Generate soft radial-alpha noise-feathered mask so sand tongues blend smoothly with zero hard edges!
    const sz = 128;
    const canvas = document.createElement('canvas');
    canvas.width = sz;
    canvas.height = sz;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(sz, sz);
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const dx = (x / (sz - 1)) * 2 - 1;
        const dy = (y / (sz - 1)) * 2 - 1;
        const r = Math.hypot(dx * 1.1, dy * 0.9);
        const wisp = Math.sin(dx * 6.0 + dy * 3.0) * 0.12 + Math.cos(dy * 9.0 - dx * 2.5) * 0.08;
        const alpha = Math.max(0, Math.min(1, (1 - (r + wisp) / 0.92)));
        const idx = (y * sz + x) * 4;
        img.data[idx] = 255;
        img.data[idx + 1] = 255;
        img.data[idx + 2] = 255;
        img.data[idx + 3] = Math.round(Math.pow(alpha, 1.8) * 210);
      }
    }
    ctx.putImageData(img, 0, 0);
    const alphaMap = new THREE.CanvasTexture(canvas);
    this.assets.registerTexture('road:sand_drift_alpha', alphaMap);

    const driftMat = new THREE.MeshStandardMaterial({
      map: sandTex,
      alphaMap,
      roughness: 0.96,
      metalness: 0.0,
      color: 0xbda788,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -4,
    });
    this.assets.registerMaterial('road:sand_drift', driftMat);
    const geo = new THREE.PlaneGeometry(2.2, 2.2);
    geo.rotateX(-Math.PI / 2);
    const mats: THREE.Matrix4[] = [];
    const rng = mulberry32(44123);
    const dummy = new THREE.Object3D();

    for (let i = 8; i < Math.floor(hw.points.length * 0.44); i += 6) {
      if (rng() < 0.32) continue;
      const p = hw.points[i];
      const side = rng() < 0.5 ? -1 : 1;
      const off = hw.def.halfWidth * (0.58 + rng() * 0.32) * side;
      const x = p.x + p.nx * off;
      const z = p.z + p.nz * off;
      const gY = p.y + off * Math.sin(p.bank) + 0.19;
      dummy.position.set(x, gY, z);
      dummy.rotation.set(0, Math.atan2(p.tx, p.tz) + (rng() - 0.5) * 0.5, p.bank * 0.8);
      dummy.scale.set(2.4 + rng() * 2.8, 1, 3.6 + rng() * 4.8);
      dummy.updateMatrix();
      mats.push(dummy.matrix.clone());
    }
    if (mats.length > 0) {
      const inst = new THREE.InstancedMesh(geo, driftMat, mats.length);
      for (let i = 0; i < mats.length; i++) inst.setMatrixAt(i, mats[i]);
      inst.instanceMatrix.needsUpdate = true;
      inst.receiveShadow = true;
      this.group.add(inst);
    }
  }

  private buildRoadRibbon(road: BakedRoad, mat: THREE.MeshStandardMaterial): THREE.Mesh {
    const pts = road.points;
    const hw = road.def.halfWidth;
    const sh = road.def.shoulderWidth;
    const lift = road.def.type === 'offroad_track' || road.def.type === 'sand_covered' ? 0.11 : 0.14;
    const skirtDrop = -1.05;

    // 4 cross-section vertices per spline point:
    //  0: left skirt outer (-hw - sh, skirtDrop)
    //  1: left asphalt edge (-hw, lift)
    //  2: right asphalt edge (+hw, lift)
    //  3: right skirt outer (+hw + sh, skirtDrop)
    const count = pts.length;
    const positions = new Float32Array(count * 4 * 3);
    const uvs = new Float32Array(count * 4 * 2);
    const indices: number[] = [];

    const vTile = road.def.type === 'main_highway' ? 16 : road.def.type === 'industrial_service' ? 12 : 14;
    const offsets = [-(hw + sh), -hw, hw, hw + sh];
    const uCoords = [0.0, 0.04, 0.96, 1.0];

    for (let i = 0; i < count; i++) {
      const p = pts[i];
      const sinB = Math.sin(p.bank);
      for (let c = 0; c < 4; c++) {
        const off = offsets[c];
        const x = p.x + p.nx * off;
        const z = p.z + p.nz * off;
        const roadY = p.y + off * sinB;
        const terrainY = this.sampler.sampleHeight(x, z);
        let y: number;
        if (c === 1 || c === 2) {
          // Never dip below terrain (prevents buried road) and never hover high above it!
          y = Math.max(roadY + lift, terrainY + lift * 0.8);
        } else {
          // Shoulder skirts sink cleanly into the ground for airtight edge integration
          y = Math.min(roadY, terrainY) + skirtDrop;
        }
        const vi = i * 4 + c;
        positions[vi * 3] = x;
        positions[vi * 3 + 1] = y;
        positions[vi * 3 + 2] = z;
        uvs[vi * 2] = uCoords[c];
        uvs[vi * 2 + 1] = p.s / vTile;
      }
    }

    const segs = road.def.closed ? count : count - 1;
    for (let i = 0; i < segs; i++) {
      const i0 = i * 4;
      const i1 = ((i + 1) % count) * 4;
      for (let c = 0; c < 3; c++) {
        const a = i0 + c;
        const b = i0 + c + 1;
        const d = i1 + c;
        const e = i1 + c + 1;
        // Upward (+Y) winding: (right) x (forward) = (nx,0,nz) x (tx,0,tz) = +Y
        indices.push(a, b, d, b, e, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `road_${road.def.id}`;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  private static createJerseyBarrierGeo(): THREE.BufferGeometry {
    const shape = new THREE.Shape();
    shape.moveTo(-0.34, 0);
    shape.lineTo(0.34, 0);
    shape.lineTo(0.32, 0.22);
    shape.lineTo(0.16, 0.45);
    shape.lineTo(0.13, 0.98);
    shape.lineTo(-0.13, 0.98);
    shape.lineTo(-0.16, 0.45);
    shape.lineTo(-0.32, 0.22);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 2.9,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 1,
    });
    geo.translate(0, 0, -1.45);
    geo.computeVertexNormals();
    return geo;
  }
}
