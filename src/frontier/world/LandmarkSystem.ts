import * as THREE from 'three';
import { type SharedAssetPack } from '../assets/AssetRegistry';
import { CollisionManager } from '../physics/CollisionManager';
import { TerrainSampler } from './TerrainSampler';
import { mulberry32 } from './TerrainNoise';

export interface LandmarkHandles {
  beaconMesh: THREE.Object3D | null;
  beaconLight: THREE.PointLight | null;
  flarePosition: THREE.Vector3;
  flareLight: THREE.PointLight | null;
  update: (timeSec: number, windStrength: number) => void;
}

/**
 * Constructs intricate, bespoke brutalist post-apocalyptic AAA landmarks across
 * all four regions — zero placeholder boxes!
 */
export class LandmarkSystem {
  private readonly group: THREE.Group;
  private readonly assets: SharedAssetPack;
  private readonly sampler: TerrainSampler;
  private readonly colliders: CollisionManager;

  public readonly handles: LandmarkHandles = {
    beaconMesh: null,
    beaconLight: null,
    flarePosition: new THREE.Vector3(525, 86, -455),
    flareLight: null,
    update: () => {},
  };

  private rotatingBeacon: THREE.Object3D | null = null;
  private beaconLight: THREE.PointLight | null = null;
  private flareLight: THREE.PointLight | null = null;
  private swayCraneCable: THREE.Object3D | null = null;

  constructor(
    landmarkGroup: THREE.Group,
    shared: SharedAssetPack,
    sampler: TerrainSampler,
    colliders: CollisionManager
  ) {
    this.group = landmarkGroup;
    this.assets = shared;
    this.sampler = sampler;
    this.colliders = colliders;

    // A. Scarred Dunes (tanker tucked cleanly outside asphalt shoulder in open sand)
    this.buildBuriedTankerConvoy(-335, 508, -0.58);
    this.buildCollapsedHighwayGantry(-255, 386);
    this.buildAbandonedFuelOutpost(-412, 468, -0.62);

    // B. Iron Graveyard
    this.buildScrapyardTower(485, 360);
    this.buildGantryCrane(428, 305, 0.25);
    this.buildBrokenFactoryHall(540, 290, -0.35);

    // C. Black Canyon
    this.buildNaturalRockArch(-312, -242, 0.66, 26, 25);
    this.buildNaturalRockArch(-498, -540, 0.85, 28, 28);
    this.buildBrokenSuspensionBridge(-418, -422, 0.72);
    this.buildAbandonedTunnelPortal(-605, -622, 0.88);

    // D. Burning Refinery
    this.buildRefineryComplex(470, -420);

    // Crossroads rust sign monument
    this.buildCrossroadsSignpost(-4, 58, 0.35);

    this.handles.update = (timeSec: number, windStrength: number) => {
      if (this.rotatingBeacon) {
        this.rotatingBeacon.rotation.y = timeSec * 1.9;
      }
      if (this.beaconLight) {
        this.beaconLight.intensity = 28 + Math.sin(timeSec * 4.2) * 18;
      }
      if (this.flareLight) {
        this.flareLight.intensity =
          185 +
          Math.sin(timeSec * 11.7) * 34 +
          Math.cos(timeSec * 7.3) * 24 +
          Math.sin(timeSec * 23.1) * 14;
      }
      if (this.swayCraneCable) {
        this.swayCraneCable.rotation.z =
          Math.sin(timeSec * 0.75) * (0.02 + windStrength * 0.0022);
      }
    };
  }

  private addMesh(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    castShadow = true
  ): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /** Helper: truss girder bar between two 3D points. */
  private addStrut(
    parent: THREE.Object3D,
    mat: THREE.Material,
    a: THREE.Vector3,
    b: THREE.Vector3,
    thickness: number
  ): THREE.Mesh {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const geo = new THREE.BoxGeometry(thickness, len, thickness);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(mid);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  // =========================================================
  // A. SCARRED DUNES LANDMARKS
  // =========================================================

  private buildBuriedTankerConvoy(x: number, z: number, yaw: number): void {
    const g = new THREE.Group();
    g.name = 'landmark_buried_tanker';
    const gy = this.sampler.sampleHeight(x, z);
    g.position.set(x, gy - 0.55, z);
    g.rotation.set(0.08, yaw, -0.17); // half-sunk tilted into sweeping sand

    const { rustMetal, rustRed, darkSteel, tireRubber } = this.assets.materials;

    // Articulated cab chassis + armored snout
    this.addMesh(g, new THREE.BoxGeometry(2.6, 0.55, 7.6), darkSteel, 0, 1.0, 5.2);
    this.addMesh(g, new THREE.BoxGeometry(2.5, 2.0, 2.3), rustRed, 0, 2.25, 4.3);
    this.addMesh(g, new THREE.BoxGeometry(2.3, 1.25, 2.7), rustMetal, 0, 1.85, 6.8);
    // Twin vertical exhaust stacks behind cab
    for (const sx of [-1.28, 1.28]) {
      this.addMesh(g, new THREE.CylinderGeometry(0.11, 0.12, 3.8, 8), darkSteel, sx, 2.9, 3.05);
    }
    // Cab bullbar grille
    for (let i = -3; i <= 3; i++) {
      this.addMesh(g, new THREE.BoxGeometry(0.12, 1.4, 0.12), darkSteel, i * 0.34, 1.75, 8.25);
    }

    // Massive double ribbed cylindrical fuel tanker trailer
    const tank = this.addMesh(
      g,
      new THREE.CylinderGeometry(1.75, 1.75, 13.5, 18),
      rustMetal,
      0,
      2.65,
      -4.2,
      Math.PI / 2,
      0,
      0
    );
    tank.castShadow = true;
    for (const rz of [-9.5, -6.5, -3.5, -0.5, 1.8]) {
      this.addMesh(
        g,
        new THREE.TorusGeometry(1.8, 0.11, 6, 18),
        darkSteel,
        0,
        2.65,
        rz
      );
    }
    // End dome caps
    this.addMesh(g, new THREE.SphereGeometry(1.74, 16, 10), rustMetal, 0, 2.65, -10.95);
    this.addMesh(g, new THREE.SphereGeometry(1.74, 16, 10), rustRed, 0, 2.65, 2.55);
    // Top catwalk
    this.addMesh(g, new THREE.BoxGeometry(0.85, 0.08, 12.2), darkSteel, 0, 4.48, -4.2);

    // Oversized desert tires protruding from sand
    for (const tz of [6.9, 3.6, -2.5, -4.2, -8.8, -10.2]) {
      for (const tx of [-1.42, 1.42]) {
        this.addMesh(
          g,
          new THREE.CylinderGeometry(0.68, 0.68, 0.44, 12),
          tireRubber,
          tx,
          0.68,
          tz,
          0,
          0,
          Math.PI / 2
        );
      }
    }

    this.group.add(g);
    this.colliders.addStaticBox({
      x,
      y: gy + 1.8,
      z,
      hx: 2.1,
      hy: 2.2,
      hz: 9.8,
      yaw,
      tag: 'buried_tanker',
    });
  }

  private buildCollapsedHighwayGantry(x: number, z: number): void {
    const hw = this.sampler.roadIndex.roads[0];
    let best = hw.points[0];
    let bestD = Infinity;
    for (const p of hw.points) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    const g = new THREE.Group();
    g.name = 'landmark_highway_gantry';
    const yaw = Math.atan2(best.tx, best.tz);
    g.position.set(best.x, best.y, best.z);
    g.rotation.y = yaw;

    const { darkSteel, concrete, rustMetal, signAmber } = this.assets.materials;
    const halfSpan = best.tx !== undefined ? 9.8 : 9.8;

    for (const sx of [-halfSpan, halfSpan]) {
      // Concrete plinth sunk deeply into dune shoulder
      this.addMesh(g, new THREE.BoxGeometry(1.9, 3.6, 1.9), concrete, sx, -0.4, 0);
      // Tapered vertical truss legs
      this.addStrut(g, darkSteel, new THREE.Vector3(sx, 0, -0.6), new THREE.Vector3(sx, 9.6, -0.35), 0.24);
      this.addStrut(g, darkSteel, new THREE.Vector3(sx, 0, 0.6), new THREE.Vector3(sx, 9.6, 0.35), 0.24);
      for (let h = 1; h < 9; h += 2) {
        this.addStrut(g, darkSteel, new THREE.Vector3(sx, h, -0.55), new THREE.Vector3(sx, h + 1.8, 0.52), 0.14);
      }
    }

    // Overhead sagging truss beam
    this.addMesh(g, new THREE.BoxGeometry(halfSpan * 2.08, 0.35, 0.35), darkSteel, 0, 9.4, -0.35, 0, 0, -0.025);
    this.addMesh(g, new THREE.BoxGeometry(halfSpan * 2.08, 0.35, 0.35), darkSteel, 0, 8.2, 0.35, 0, 0, -0.025);
    for (let sx = -halfSpan + 1; sx < halfSpan; sx += 2.2) {
      this.addStrut(g, rustMetal, new THREE.Vector3(sx, 8.2, 0.35), new THREE.Vector3(sx + 1.5, 9.4, -0.35), 0.12);
    }

    // Tilted weathered highway directional signs
    this.addMesh(g, new THREE.BoxGeometry(5.6, 2.2, 0.14), rustMetal, -3.2, 8.7, 0.62, 0.08, 0, -0.14);
    this.addMesh(g, new THREE.BoxGeometry(4.2, 1.8, 0.14), signAmber, 3.9, 8.9, 0.62, -0.04, 0, 0.06);

    this.group.add(g);
    for (const sx of [-halfSpan, halfSpan]) {
      const wx = best.x + Math.cos(yaw) * sx;
      const wz = best.z - Math.sin(yaw) * sx;
      this.colliders.addStaticBox({ x: wx, y: best.y + 4.5, z: wz, hx: 1.0, hy: 5.0, hz: 1.0, tag: 'gantry_leg' });
    }
  }

  private buildAbandonedFuelOutpost(x: number, z: number, yaw: number): void {
    const g = new THREE.Group();
    g.name = 'landmark_fuel_outpost';
    const gy = this.sampler.sampleHeight(x, z);
    g.position.set(x, gy - 0.15, z);
    g.rotation.y = yaw;

    const { concrete, corrugated, rustMetal, darkSteel, rustRed } = this.assets.materials;
    // Grounded concrete apron slab
    this.addMesh(g, new THREE.BoxGeometry(19, 1.8, 16), concrete, 0, -0.7, 0);
    // Cantilevered canopy deck & tilted corroded overhang
    this.addMesh(g, new THREE.BoxGeometry(13.5, 0.55, 8.8), rustMetal, -1.5, 5.4, 2.2, 0.05, 0, -0.04);
    this.addMesh(g, new THREE.BoxGeometry(13.8, 0.18, 9.1), corrugated, -1.5, 5.75, 2.2, 0.05, 0, -0.04);
    for (const px of [-6.0, 2.8]) {
      this.addMesh(g, new THREE.CylinderGeometry(0.26, 0.28, 5.8, 8), darkSteel, px, 2.8, 2.2);
    }
    // 3 dead rusted fuel pump islands
    for (const px of [-4.2, -1.5, 1.2]) {
      this.addMesh(g, new THREE.BoxGeometry(1.1, 0.35, 2.4), concrete, px, 0.35, 2.2);
      this.addMesh(g, new THREE.BoxGeometry(0.75, 1.75, 0.58), rustRed, px, 1.35, 2.2);
    }
    // Concrete bunker service building
    this.addMesh(g, new THREE.BoxGeometry(8.8, 3.8, 6.4), concrete, 4.2, 2.0, -4.2);
    this.addMesh(g, new THREE.BoxGeometry(9.6, 0.45, 7.2), corrugated, 4.2, 4.05, -4.2);
    // Elevated water tank on cross-braced stilts
    const wx = -7.6;
    const wz = -4.8;
    for (const dx of [-1.2, 1.2]) {
      for (const dz of [-1.2, 1.2]) {
        this.addStrut(g, darkSteel, new THREE.Vector3(wx + dx, 0, wz + dz), new THREE.Vector3(wx + dx * 0.72, 6.8, wz + dz * 0.72), 0.16);
      }
    }
    this.addMesh(g, new THREE.CylinderGeometry(1.65, 1.65, 3.4, 14), rustMetal, wx, 8.5, wz);
    this.addMesh(g, new THREE.ConeGeometry(1.8, 1.1, 14), darkSteel, wx, 10.7, wz);

    this.group.add(g);
    this.colliders.addStaticBox({ x: x + 4, y: gy + 2.0, z: z - 4, hx: 4.5, hy: 2.2, hz: 3.3, yaw, tag: 'outpost_bunker' });
  }

  // =========================================================
  // B. IRON GRAVEYARD LANDMARKS
  // =========================================================

  private buildScrapyardTower(x: number, z: number): void {
    const g = new THREE.Group();
    g.name = 'landmark_scrapyard_tower';
    const gy = this.sampler.sampleHeight(x, z);
    g.position.set(x, gy - 0.5, z);

    const { darkSteel, rustMetal, rustRed, concrete, corrugated, corrugatedTeal, signAmber } =
      this.assets.materials;

    // Massive brutalist concrete foundation apron sunk into slag basin
    this.addMesh(g, new THREE.BoxGeometry(24, 4.5, 24), concrete, 0, -0.5, 0);
    this.addMesh(g, new THREE.BoxGeometry(19, 2.2, 19), concrete, 0, 2.4, 0);

    // 4 tapering main steel lattice corner legs rising 58 m
    const tiers = [0, 12, 24, 36, 48, 58];
    const widths = [8.6, 7.2, 5.9, 4.7, 3.7, 2.9];
    const corners: [number, number][] = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];

    for (let t = 0; t < tiers.length - 1; t++) {
      const y0 = tiers[t] + 2.8;
      const y1 = tiers[t + 1] + 2.8;
      const w0 = widths[t];
      const w1 = widths[t + 1];
      for (let c = 0; c < 4; c++) {
        const [sx, sz] = corners[c];
        const [nx, nz] = corners[(c + 1) % 4];
        const p0 = new THREE.Vector3(sx * w0, y0, sz * w0);
        const p1 = new THREE.Vector3(sx * w1, y1, sz * w1);
        const q0 = new THREE.Vector3(nx * w0, y0, nz * w0);
        const q1 = new THREE.Vector3(nx * w1, y1, nz * w1);
        this.addStrut(g, darkSteel, p0, p1, 0.58);
        this.addStrut(g, rustMetal, p0, q0, 0.34);
        this.addStrut(g, rustMetal, p0, q1, 0.24);
        this.addStrut(g, rustMetal, q0, p1, 0.24);
      }
      // Cantilevered steel grating observation platform at mid/high tiers
      if (t === 1 || t === 3 || t === 4) {
        const pw = w1 * 2.55;
        this.addMesh(g, new THREE.BoxGeometry(pw, 0.45, pw), darkSteel, 0, y1, 0);
        for (const [rx, rz] of [
          [0, pw * 0.5],
          [0, -pw * 0.5],
        ]) {
          this.addMesh(g, new THREE.BoxGeometry(pw, 1.1, 0.14), rustRed, rx, y1 + 0.75, rz);
        }
      }
    }

    // Asymmetrically welded shipping-container control pods jammed into the steel cage!
    this.addMesh(g, new THREE.BoxGeometry(10.8, 3.6, 4.4), corrugatedTeal, -3.5, 29.0, 4.2, 0, 0.22, -0.05);
    this.addMesh(g, new THREE.BoxGeometry(9.6, 3.8, 4.6), rustRed, 4.2, 41.2, -2.5, 0, -0.35, 0.04);
    this.addMesh(g, new THREE.BoxGeometry(11.4, 4.4, 8.6), corrugated, 0, 52.8, 0);
    // Watchman shack rooftop antenna mast & rotating amber hazard beacon
    this.addMesh(g, new THREE.BoxGeometry(6.2, 3.8, 6.2), rustMetal, 0, 62.6, 0);
    this.addMesh(g, new THREE.CylinderGeometry(0.18, 0.32, 11.5, 8), darkSteel, 0, 70.0, 0);

    const beaconPivot = new THREE.Group();
    beaconPivot.position.set(0, 75.8, 0);
    const beaconGlowMat = new THREE.MeshBasicMaterial({ color: 0xff8a24 });
    const beaconLamp = new THREE.Mesh(new THREE.SphereGeometry(0.65, 10, 8), beaconGlowMat);
    beaconPivot.add(beaconLamp);
    const bLight = new THREE.PointLight(0xff7d1a, 40, 120, 1.6);
    beaconPivot.add(bLight);
    g.add(beaconPivot);
    this.rotatingBeacon = beaconPivot;
    this.beaconLight = bLight;

    // Massive cantilevered diagonal crane boom extending 42m west-southwest!
    const boomBase = new THREE.Vector3(0, 54.0, 0);
    const boomTip = new THREE.Vector3(-40, 67.5, -14);
    this.addStrut(g, signAmber, boomBase.clone().add(new THREE.Vector3(0, -1.8, 1.2)), boomTip, 0.62);
    this.addStrut(g, signAmber, boomBase.clone().add(new THREE.Vector3(0, -1.8, -1.2)), boomTip, 0.62);
    this.addStrut(g, darkSteel, new THREE.Vector3(0, 64.5, 0), boomTip, 0.24);
    // Counterweight truss tail
    const tailTip = new THREE.Vector3(18, 56.5, 6);
    this.addStrut(g, darkSteel, boomBase, tailTip, 0.52);
    this.addMesh(g, new THREE.BoxGeometry(5.5, 3.8, 4.2), concrete, tailTip.x, tailTip.y - 1.5, tailTip.z);

    // Dangling crane cable & steel scrap-magnet / wrecking ball swaying in wind
    const cableGroup = new THREE.Group();
    cableGroup.position.copy(boomTip);
    this.addMesh(g, new THREE.CylinderGeometry(0.11, 0.11, 32, 6), darkSteel, 0, -16, 0);
    this.addMesh(g, new THREE.CylinderGeometry(2.2, 2.2, 1.4, 12), rustRed, 0, -32.2, 0);
    g.add(cableGroup);
    this.swayCraneCable = cableGroup;

    this.group.add(g);
    this.colliders.addStaticBox({ x, y: gy + 12, z, hx: 9.8, hy: 14, hz: 9.8, tag: 'scrapyard_tower' });
  }

  private buildGantryCrane(x: number, z: number, yaw: number): void {
    const g = new THREE.Group();
    g.name = 'landmark_gantry_crane';
    const gy = this.sampler.sampleHeight(x, z);
    g.position.set(x, gy - 0.3, z);
    g.rotation.y = yaw;

    const { signAmber, darkSteel, concrete } = this.assets.materials;
    for (const sx of [-13, 13]) {
      this.addMesh(g, new THREE.BoxGeometry(2.4, 1.8, 12), concrete, sx, 0.6, 0);
      this.addStrut(g, signAmber, new THREE.Vector3(sx, 1, -4.5), new THREE.Vector3(sx, 22, -0.8), 0.72);
      this.addStrut(g, signAmber, new THREE.Vector3(sx, 1, 4.5), new THREE.Vector3(sx, 22, 0.8), 0.72);
    }
    this.addMesh(g, new THREE.BoxGeometry(34, 2.2, 2.6), signAmber, 0, 22.8, 0);
    this.addMesh(g, new THREE.BoxGeometry(4.6, 2.4, 3.2), darkSteel, 3.5, 20.6, 0);
    this.addMesh(g, new THREE.CylinderGeometry(0.08, 0.08, 11, 5), darkSteel, 3.5, 14.5, 0);
    this.group.add(g);
    this.colliders.addStaticBox({ x: x - 12, y: gy + 10, z, hx: 1.5, hy: 10, hz: 4.5, yaw, tag: 'gantry_a' });
    this.colliders.addStaticBox({ x: x + 12, y: gy + 10, z, hx: 1.5, hy: 10, hz: 4.5, yaw, tag: 'gantry_b' });
  }

  private buildBrokenFactoryHall(x: number, z: number, yaw: number): void {
    const g = new THREE.Group();
    g.name = 'landmark_broken_factory';
    const gy = this.sampler.sampleHeight(x, z);
    g.position.set(x, gy - 0.35, z);
    g.rotation.y = yaw;

    const { concrete, darkSteel, corrugated, rustMetal } = this.assets.materials;
    this.addMesh(g, new THREE.BoxGeometry(38, 1.4, 24), concrete, 0, 0, 0);
    // Steel portal frames along 38m open hall (walk right inside!)
    for (let i = -3; i <= 3; i++) {
      const fx = i * 6.0;
      this.addMesh(g, new THREE.BoxGeometry(0.6, 13, 0.7), darkSteel, fx, 6.8, -11.2);
      this.addMesh(g, new THREE.BoxGeometry(0.6, 13, 0.7), darkSteel, fx, 6.8, 11.2);
      // Collapsed missing bay in middle
      if (i !== 0) {
        this.addStrut(g, darkSteel, new THREE.Vector3(fx, 13.2, -11.2), new THREE.Vector3(fx, 16.5, 0), 0.55);
        this.addStrut(g, darkSteel, new THREE.Vector3(fx, 13.2, 11.2), new THREE.Vector3(fx, 16.5, 0), 0.55);
      }
    }
    // Partial corrugated roof panels & blown-out side walls
    this.addMesh(g, new THREE.BoxGeometry(16, 0.3, 12.6), corrugated, -10.5, 14.9, -5.6, 0.27, 0, 0);
    this.addMesh(g, new THREE.BoxGeometry(14, 0.3, 12.6), rustMetal, 11.0, 14.9, 5.6, -0.27, 0, 0);
    this.addMesh(g, new THREE.BoxGeometry(36, 8.2, 0.5), concrete, 0, 4.4, -11.5);
    this.addMesh(g, new THREE.BoxGeometry(15, 7.6, 0.5), corrugated, -11, 4.1, 11.5);

    this.group.add(g);
    this.colliders.addStaticBox({ x, y: gy + 4.2, z: z - 11.2, hx: 18, hy: 4.5, hz: 0.6, yaw, tag: 'factory_wall' });
  }

  // =========================================================
  // C. BLACK CANYON LANDMARKS
  // =========================================================

  private buildNaturalRockArch(
    x: number,
    z: number,
    yaw: number,
    halfSpan: number,
    height: number
  ): void {
    const g = new THREE.Group();
    g.name = `landmark_rock_arch_${Math.round(x)}`;
    const baseFloor = this.sampler.sampleHeight(x, z);
    g.position.set(x, baseFloor - 2.0, z);
    g.rotation.y = yaw;

    const pts: THREE.Vector3[] = [];
    const segs = 16;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI;
      pts.push(
        new THREE.Vector3(
          Math.cos(a) * halfSpan,
          Math.sin(a) * height + (i % 3) * 0.65,
          Math.sin(a * 2.5) * 1.8
        )
      );
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, 28, 4.8, 9, false);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const rng = mulberry32(Math.abs(Math.round(x * 13 + z * 7)));
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      // Natural stratified erosion displacement
      const s = 0.85 + Math.sin(vy * 0.55) * 0.22 + Math.cos(vx * 0.22 + vz * 0.35) * 0.16;
      pos.setXYZ(i, vx, vy * (0.94 + rng() * 0.04), vz * s * 1.18);
    }
    geo.computeVertexNormals();
    this.addMesh(g, geo, this.assets.materials.sandstone, 0, 0, 0);

    // Anchor abutments deeply into both canyon cliff walls (extends well below gorge floor!)
    for (const sx of [-halfSpan, halfSpan]) {
      const ab = new THREE.CylinderGeometry(5.8, 13.5, 58, 10);
      this.addMesh(g, ab, this.assets.materials.sandstone, sx, -18, 0);
    }

    this.group.add(g);
    for (const sx of [-halfSpan, halfSpan]) {
      const wx = x + Math.cos(yaw) * sx;
      const wz = z - Math.sin(yaw) * sx;
      this.colliders.addStaticCylinder({
        x: wx,
        y: baseFloor + 4,
        z: wz,
        halfHeight: 10,
        radius: 5.8,
        tag: 'arch_pillar',
      });
    }
  }

  private buildBrokenSuspensionBridge(x: number, z: number, yaw: number): void {
    const g = new THREE.Group();
    g.name = 'landmark_broken_bridge';
    const floorY = this.sampler.sampleHeight(x, z);
    // Deck spans ~50m overhead across the carved gorge
    const deckY = Math.max(floorY + 46, 56);
    g.position.set(x, 0, z);
    g.rotation.y = yaw;

    const { concrete, darkSteel, rustMetal, signAmber } = this.assets.materials;
    const span = 62; // each tower ±62m from gorge centerline

    for (const sx of [-span, span]) {
      // Towering H-frame concrete bridge pylons anchored down to canyon walls!
      const towerBaseY = floorY - 12;
      const towerTopY = deckY + 34;
      const th = towerTopY - towerBaseY;
      for (const sz of [-6.4, 6.4]) {
        this.addMesh(g, new THREE.BoxGeometry(3.2, th, 3.2), concrete, sx, towerBaseY + th * 0.5, sz);
      }
      // Cross beams
      for (const cy of [deckY - 1.5, deckY + 14, towerTopY - 3.5]) {
        this.addMesh(g, new THREE.BoxGeometry(2.8, 2.4, 15.6), concrete, sx, cy, 0);
      }
    }

    // Broken tilted deck slabs anchored deep into canyon rim cliffs leaving a central chasm gap
    this.addMesh(g, new THREE.BoxGeometry(68, 2.0, 12.2), darkSteel, -50, deckY - 0.8, 0, 0, 0, -0.04);
    this.addMesh(g, new THREE.BoxGeometry(16, 1.6, 12.0), rustMetal, -11, deckY - 5.2, 0.4, 0.08, 0, -0.38);
    this.addMesh(g, new THREE.BoxGeometry(64, 2.0, 12.2), darkSteel, 52, deckY - 0.5, 0, 0, 0, 0.035);

    // Bridge side guardrail trusses
    for (const sz of [-5.8, 5.8]) {
      this.addMesh(g, new THREE.BoxGeometry(46, 1.6, 0.45), signAmber, -39, deckY + 0.8, sz, 0, 0, -0.05);
      this.addMesh(g, new THREE.BoxGeometry(42, 1.6, 0.45), signAmber, 41, deckY + 1.1, sz, 0, 0, 0.04);
    }

    // Main catenary cables: one side spanning unbroken, the other dramatically snapped!
    const topY = deckY + 32;
    const intactCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-span - 36, deckY - 2, -6.4),
      new THREE.Vector3(-span, topY, -6.4),
      new THREE.Vector3(0, deckY + 8, -6.4),
      new THREE.Vector3(span, topY, -6.4),
      new THREE.Vector3(span + 36, deckY - 2, -6.4),
    ]);
    this.addMesh(g, new THREE.TubeGeometry(intactCurve, 40, 0.42, 6, false), darkSteel, 0, 0, 0);

    const snapLeft = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-span - 36, deckY - 2, 6.4),
      new THREE.Vector3(-span, topY, 6.4),
      new THREE.Vector3(-18, deckY + 2, 6.4),
      new THREE.Vector3(-10, deckY - 26, 7.6),
    ]);
    this.addMesh(g, new THREE.TubeGeometry(snapLeft, 24, 0.42, 6, false), darkSteel, 0, 0, 0);

    const snapRight = new THREE.CatmullRomCurve3([
      new THREE.Vector3(span + 36, deckY - 2, 6.4),
      new THREE.Vector3(span, topY, 6.4),
      new THREE.Vector3(24, deckY + 8, 6.4),
      new THREE.Vector3(12, deckY - 19, 5.2),
    ]);
    this.addMesh(g, new THREE.TubeGeometry(snapRight, 24, 0.42, 6, false), darkSteel, 0, 0, 0);

    // Vertical suspender cables
    for (let sx = -span + 8; sx < span; sx += 8) {
      if (Math.abs(sx) < 14) continue;
      const t = (sx + span) / (span * 2);
      const sagY = deckY + 8 + Math.pow((t - 0.5) * 2, 2) * (topY - (deckY + 8));
      const h = sagY - deckY;
      this.addMesh(g, new THREE.CylinderGeometry(0.09, 0.09, h, 4), darkSteel, sx, deckY + h * 0.5, -6.4);
    }

    this.group.add(g);
  }

  private buildAbandonedTunnelPortal(x: number, z: number, yaw: number): void {
    const g = new THREE.Group();
    g.name = 'landmark_abandoned_tunnel';
    const gy = this.sampler.sampleHeight(x, z);
    g.position.set(x, gy - 0.3, z);
    g.rotation.y = yaw;

    const { concrete, darkSteel, signAmber, sandstone } = this.assets.materials;
    // Heavy brutalist portal headwall framing the Canyon Road
    this.addMesh(g, new THREE.BoxGeometry(19, 12.5, 4.2), concrete, -11.5, 6.0, 0);
    // Actually carve the roadway opening with twin flanking piers + lintel arch
    g.clear();
    for (const sx of [-7.8, 7.8]) {
      this.addMesh(g, new THREE.BoxGeometry(4.4, 11.5, 16), concrete, sx, 5.4, 0);
      // Angled retaining wing walls
      this.addMesh(g, new THREE.BoxGeometry(2.6, 8.2, 8.0), concrete, sx * 1.38, 3.6, 9.5, 0, sx < 0 ? 0.35 : -0.35, 0);
    }
    this.addMesh(g, new THREE.BoxGeometry(20.0, 4.2, 16.4), concrete, 0, 10.6, 0);
    // Arched concrete barrel lining inside portal
    const archGeo = new THREE.CylinderGeometry(6.8, 6.8, 16.2, 16, 1, true, 0, Math.PI);
    archGeo.rotateX(Math.PI / 2);
    archGeo.rotateZ(Math.PI / 2);
    this.addMesh(g, archGeo, darkSteel, 0, 4.8, 0);
    // Faded hazard lintel bar
    this.addMesh(g, new THREE.BoxGeometry(13.2, 0.9, 0.45), signAmber, 0, 8.7, 8.3);
    // Rock cap over tunnel roof so it integrates organically into cliff flank
    this.addMesh(g, new THREE.BoxGeometry(24, 5.5, 18), sandstone, 0, 14.5, -0.5);

    this.group.add(g);
    this.colliders.addStaticBox({ x: x - 7.8 * Math.cos(yaw), y: gy + 5, z: z + 7.8 * Math.sin(yaw), hx: 2.2, hy: 5.5, hz: 7.5, yaw, tag: 'tunnel_left' });
    this.colliders.addStaticBox({ x: x + 7.8 * Math.cos(yaw), y: gy + 5, z: z - 7.8 * Math.sin(yaw), hx: 2.2, hy: 5.5, hz: 7.5, yaw, tag: 'tunnel_right' });
  }

  // =========================================================
  // D. BURNING REFINERY LANDMARKS
  // =========================================================

  private buildRefineryComplex(cx: number, cz: number): void {
    const g = new THREE.Group();
    g.name = 'landmark_burning_refinery';
    const baseY = this.sampler.sampleHeight(cx, cz);

    const { darkSteel, rustMetal, rustRed, concrete, corrugated, signAmber } = this.assets.materials;

    // Helper for placing giant ribbed oil storage tanks
    const addOilTank = (x: number, z: number, radius: number, height: number) => {
      const gy = this.sampler.sampleHeight(x, z);
      const t = new THREE.Group();
      t.position.set(x, gy - 0.6, z);
      this.addMesh(t, new THREE.CylinderGeometry(radius, radius, height, 24), rustMetal, 0, height * 0.5, 0);
      this.addMesh(t, new THREE.ConeGeometry(radius * 1.02, radius * 0.24, 24), darkSteel, 0, height + radius * 0.12, 0);
      // Structural stiffening rings
      for (const frac of [0.22, 0.52, 0.82, 0.99]) {
        this.addMesh(t, new THREE.TorusGeometry(radius + 0.16, 0.14, 6, 24), darkSteel, 0, height * frac, 0, Math.PI / 2, 0, 0);
      }
      // Side steel ladder & rim railing
      this.addMesh(t, new THREE.BoxGeometry(0.9, height + 0.8, 0.35), signAmber, radius + 0.35, height * 0.5, 0);
      g.add(t);
      this.colliders.addStaticCylinder({ x, y: gy + height * 0.5, z, halfHeight: height * 0.5 + 1, radius, tag: 'oil_tank' });
    };

    // 4 Giant oil storage tanks framing the refinery silhouette
    addOilTank(cx - 48, cz - 28, 13.5, 16);
    addOilTank(cx - 16, cz - 54, 15.2, 18);
    addOilTank(cx + 52, cz - 14, 12.8, 15);
    addOilTank(cx + 42, cz + 42, 14.0, 14.5);

    // Twin Towering Distillation Columns (~62 m and ~54 m)
    const addDistillationTower = (x: number, z: number, radius: number, height: number) => {
      const gy = this.sampler.sampleHeight(x, z);
      const t = new THREE.Group();
      t.position.set(x, gy - 0.5, z);
      // Concrete foundation pedestal
      this.addMesh(t, new THREE.CylinderGeometry(radius * 1.45, radius * 1.7, 5.2, 12), concrete, 0, 2.0, 0);
      // Main banded column
      this.addMesh(t, new THREE.CylinderGeometry(radius, radius * 1.06, height, 18), darkSteel, 0, height * 0.5 + 3.0, 0);
      this.addMesh(t, new THREE.SphereGeometry(radius * 0.99, 16, 10), rustMetal, 0, height + 3.0, 0);
      // Multi-tier circular steel grating walkway rings + flange collars
      const tiers = 5;
      for (let i = 1; i <= tiers; i++) {
        const py = 6 + (height / (tiers + 0.6)) * i;
        this.addMesh(t, new THREE.CylinderGeometry(radius + 2.1, radius + 2.1, 0.36, 16), rustRed, 0, py, 0);
        this.addMesh(t, new THREE.TorusGeometry(radius + 2.05, 0.12, 5, 18), signAmber, 0, py + 1.05, 0, Math.PI / 2, 0, 0);
      }
      // Vertical steel pipe risers
      for (const a of [0.4, 2.2, 4.1]) {
        this.addMesh(
          t,
          new THREE.CylinderGeometry(0.45, 0.45, height * 0.92, 8),
          rustMetal,
          Math.cos(a) * (radius + 0.95),
          height * 0.48 + 3,
          Math.sin(a) * (radius + 0.95)
        );
      }
      g.add(t);
      this.colliders.addStaticCylinder({ x, y: gy + height * 0.5, z, halfHeight: height * 0.5, radius: radius + 1.2, tag: 'distillation_tower' });
    };

    addDistillationTower(cx + 2, cz - 4, 4.6, 56);
    addDistillationTower(cx + 20, cz - 14, 3.8, 48);

    // High steel crossover catwalk bridge linking twin towers
    const ty = this.sampler.sampleHeight(cx + 11, cz - 9);
    this.addMesh(g, new THREE.BoxGeometry(20, 1.3, 2.8), rustRed, cx + 11, ty + 34, cz - 9, 0, 0.5, 0);
    this.addMesh(g, new THREE.BoxGeometry(20, 1.3, 2.8), rustRed, cx + 11, ty + 47, cz - 9, 0, 0.5, 0);

    // Colossal 78 m Flare Chimney Stack with guy wires & roaring live flame anchor!
    const fx = cx + 52;
    const fz = cz - 52;
    const fy = this.sampler.sampleHeight(fx, fz);
    const flareH = 74;
    this.addMesh(g, new THREE.BoxGeometry(9.5, 4.2, 9.5), concrete, fx, fy + 1.4, fz);
    this.addMesh(g, new THREE.CylinderGeometry(1.15, 2.55, flareH, 16), darkSteel, fx, fy + flareH * 0.5, fz);
    for (const bandY of [20, 38, 56, 68]) {
      this.addMesh(g, new THREE.CylinderGeometry(1.65, 1.75, 4.2, 16), rustRed, fx, fy + bandY, fz);
    }
    // Guy wires anchoring stack into concrete deadmen
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2 + 0.4;
      const anchor = new THREE.Vector3(fx + Math.cos(ang) * 32, fy + 0.5, fz + Math.sin(ang) * 32);
      this.addStrut(g, darkSteel, new THREE.Vector3(fx, fy + 52, fz), anchor, 0.14);
      this.addMesh(g, new THREE.BoxGeometry(2.6, 2.0, 2.6), concrete, anchor.x, fy + 0.5, anchor.z);
    }
    const flareTip = new THREE.Vector3(fx, fy + flareH + 1.2, fz);
    this.handles.flarePosition.copy(flareTip);

    const fLight = new THREE.PointLight(0xff721c, 220, 240, 1.4);
    fLight.position.copy(flareTip).add(new THREE.Vector3(0, 5, 0));
    g.add(fLight);
    this.flareLight = fLight;
    this.handles.flareLight = fLight;

    // Overhead industrial pipe rack bridges spanning across refinery yard (above highest terrain point)
    const buildPipeBridge = (ax: number, az: number, bx: number, bz: number) => {
      const len = Math.hypot(bx - ax, bz - az);
      const midX = (ax + bx) * 0.5;
      const midZ = (az + bz) * 0.5;
      const yA = this.sampler.sampleHeight(ax, az);
      const yB = this.sampler.sampleHeight(bx, bz);
      const yMid = this.sampler.sampleHeight(midX, midZ);
      const py = Math.max(yA, yB, yMid) + 7.6;
      const yaw = Math.atan2(bx - ax, bz - az);
      const bridge = new THREE.Group();
      bridge.position.set(midX, py, midZ);
      bridge.rotation.y = yaw;
      for (const px of [-1.2, 0, 1.2]) {
        this.addMesh(bridge, new THREE.CylinderGeometry(0.45, 0.45, len, 8), px === 0 ? rustRed : rustMetal, px, 0.6, 0, Math.PI / 2, 0, 0);
      }
      // Supporting H-frames every 16m extended generously downward to embed in terrain
      const frames = Math.max(2, Math.floor(len / 16));
      for (let i = 0; i <= frames; i++) {
        const fzLocal = -len * 0.5 + (i / frames) * len;
        this.addMesh(bridge, new THREE.BoxGeometry(3.8, 0.4, 0.4), darkSteel, 0, -0.1, fzLocal);
        this.addMesh(bridge, new THREE.BoxGeometry(0.4, 14.0, 0.4), darkSteel, -1.7, -6.9, fzLocal);
        this.addMesh(bridge, new THREE.BoxGeometry(0.4, 14.0, 0.4), darkSteel, 1.7, -6.9, fzLocal);
      }
      g.add(bridge);
    };

    buildPipeBridge(cx - 42, cz - 24, cx + 2, cz - 4);
    buildPipeBridge(cx + 2, cz - 4, cx + 46, cz - 14);
    buildPipeBridge(cx - 12, cz - 48, cx + 20, cz - 14);
    buildPipeBridge(cx + 2, cz - 4, cx + 38, cz + 38);

    // Abandoned Brutalist Control Building
    const bx = cx - 22;
    const bz = cz + 34;
    const by = this.sampler.sampleHeight(bx, bz);
    const ctrl = new THREE.Group();
    ctrl.position.set(bx, by - 0.4, bz);
    ctrl.rotation.y = 0.28;
    this.addMesh(ctrl, new THREE.BoxGeometry(22, 9.2, 13), concrete, 0, 4.6, 0);
    this.addMesh(ctrl, new THREE.BoxGeometry(23.5, 0.8, 14.5), corrugated, 0, 9.4, 0);
    // Dark recessed ribbon windows
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0d1012, roughness: 0.2, metalness: 0.85 });
    this.addMesh(ctrl, new THREE.BoxGeometry(19, 1.8, 0.3), glassMat, 0, 6.2, 6.45);
    this.addMesh(ctrl, new THREE.BoxGeometry(19, 1.8, 0.3), glassMat, 0, 6.2, -6.45);
    // Rooftop collapsed radio mast & vents
    this.addMesh(ctrl, new THREE.CylinderGeometry(0.18, 0.34, 14, 6), darkSteel, -6, 15.6, -2, 0.16, 0, -0.22);
    this.addMesh(ctrl, new THREE.BoxGeometry(4.2, 1.8, 3.0), rustMetal, 5.5, 10.6, 1.5);
    g.add(ctrl);
    this.colliders.addStaticBox({ x: bx, y: by + 4.5, z: bz, hx: 11.2, hy: 4.8, hz: 6.7, yaw: 0.28, tag: 'control_bldg' });
    this.colliders.addStaticCylinder({ x: fx, y: fy + 16, z: fz, halfHeight: 16, radius: 3.4, tag: 'flare_stack' });

    // Low weathered concrete retaining pad under central refinery towers
    this.addMesh(g, new THREE.BoxGeometry(62, 1.6, 48), concrete, cx + 10, baseY - 0.65, cz - 8);

    this.group.add(g);
  }

  private buildCrossroadsSignpost(x: number, z: number, yaw: number): void {
    const g = new THREE.Group();
    g.name = 'landmark_crossroads_sign';
    const gy = this.sampler.sampleHeight(x, z);
    g.position.set(x, gy - 0.15, z);
    g.rotation.y = yaw;
    const { darkSteel, signAmber, rustRed } = this.assets.materials;
    this.addMesh(g, new THREE.CylinderGeometry(0.14, 0.18, 7.6, 8), darkSteel, 0, 3.8, 0);
    // 4 directional blades pointing toward each region
    this.addMesh(g, new THREE.BoxGeometry(3.4, 0.65, 0.08), signAmber, -1.6, 6.9, 0.15, 0, 0.4, 0.05);
    this.addMesh(g, new THREE.BoxGeometry(3.6, 0.65, 0.08), rustRed, 1.7, 6.1, -0.1, 0, -0.5, -0.06);
    this.addMesh(g, new THREE.BoxGeometry(3.2, 0.65, 0.08), signAmber, -0.8, 5.2, -1.1, 0, 1.25, 0.04);
    this.addMesh(g, new THREE.BoxGeometry(3.5, 0.65, 0.08), rustRed, 1.1, 4.4, 1.0, 0, -1.15, -0.04);
    this.group.add(g);
  }
}
