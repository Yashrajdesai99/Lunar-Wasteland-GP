import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CraterCircuit } from '../track/circuit';
import type { WorldEnvironment } from '../game/types';

export const SECTOR_SPACING_M = 2000;
const SECTOR_ENTER_DIST = 2650;
const SECTOR_EXIT_DIST = 3250;
const SECTOR_ENTER_SQ = SECTOR_ENTER_DIST * SECTOR_ENTER_DIST;
const SECTOR_EXIT_SQ = SECTOR_EXIT_DIST * SECTOR_EXIT_DIST;
const MIN_ROAD_CLEAR_GROUND = 13.5;

export type SectorArchetype =
  | 'sector_gate'
  | 'solar_farm'
  | 'wind_corridor'
  | 'refinery_outpost'
  | 'tanker_convoy'
  | 'scrap_tower'
  | 'natural_arch'
  | 'ruined_bridge'
  | 'geodesic_colony'
  | 'thermal_vents'
  | 'radar_array'
  | 'mesa_canyon'
  | 'festival_overpass';

export interface SectorPlanEntry {
  index: number;
  kmLabel: string;
  s: number;
  archetype: SectorArchetype;
  side: -1 | 1;
  x: number;
  y: number;
  z: number;
  halfWidth: number;
  yaw: number;
  tangentX: number;
  tangentZ: number;
  rightX: number;
  rightZ: number;
  isGap: boolean;
}

export interface SectorLandmarksHandle {
  sectors: readonly SectorPlanEntry[];
  root: THREE.Group;
  update: (time: number, cameraPos?: THREE.Vector3, frustum?: THREE.Frustum | null) => void;
  getVisibleSectorCount: () => number;
  dispose: () => void;
}

export interface BuildSectorLandmarksOptions {
  circuit: CraterCircuit;
  parent: THREE.Group;
  getRenderedY: (x: number, z: number) => number;
  isLight: boolean;
  registerCollider?: (
    x: number,
    z: number,
    r: number,
    baseY: number,
    topY: number,
    kind: 'rock' | 'structure' | 'pillar' | 'spire',
    allowNearRoad?: boolean
  ) => void;
}

interface ThemeSpec {
  primaryHex: number;
  secondaryHex: number;
  accentHex: number;
  rockHex: number;
  metalHex: number;
  plumeColorA: THREE.Color;
  plumeColorB: THREE.Color;
  glbTintHex: number;
  spireMode: 'basalt' | 'mesa' | 'ice' | 'dune';
  labelPrefix: string;
}

const WORLD_THEMES: Record<WorldEnvironment, ThemeSpec> = {
  lunar: {
    primaryHex: 0x7b7873,
    secondaryHex: 0x3b3835,
    accentHex: 0xf2c200,
    rockHex: 0x625f5a,
    metalHex: 0x4d4a46,
    plumeColorA: new THREE.Color(0x88b4ff),
    plumeColorB: new THREE.Color(0xdbeafe),
    glbTintHex: 0xa29d96,
    spireMode: 'basalt',
    labelPrefix: 'SECTOR',
  },
  mars: {
    primaryHex: 0xa65332,
    secondaryHex: 0x5c3020,
    accentHex: 0x32d2f2,
    rockHex: 0x8f4124,
    metalHex: 0x5a4339,
    plumeColorA: new THREE.Color(0xd86b3a),
    plumeColorB: new THREE.Color(0xf6be8f),
    glbTintHex: 0xb96846,
    spireMode: 'mesa',
    labelPrefix: 'ARES',
  },
  europa: {
    primaryHex: 0x77b7dc,
    secondaryHex: 0x2c4f6d,
    accentHex: 0x38bdf8,
    rockHex: 0x88c8ec,
    metalHex: 0x3b5870,
    plumeColorA: new THREE.Color(0x38bdf8),
    plumeColorB: new THREE.Color(0xe6f7ff),
    glbTintHex: 0x9cd0f0,
    spireMode: 'ice',
    labelPrefix: 'CRYO',
  },
  mdx: {
    primaryHex: 0xc2834b,
    secondaryHex: 0x6b3e24,
    accentHex: 0x17b2c4,
    rockHex: 0xa15931,
    metalHex: 0x4a433e,
    plumeColorA: new THREE.Color(0xe09652),
    plumeColorB: new THREE.Color(0xfce3bd),
    glbTintHex: 0xc68a58,
    spireMode: 'mesa',
    labelPrefix: 'APEX',
  },
  frontier: {
    primaryHex: 0x9f754f,
    secondaryHex: 0x4f3e32,
    accentHex: 0xf2c200,
    rockHex: 0x8b623f,
    metalHex: 0x584f47,
    plumeColorA: new THREE.Color(0xff6b22),
    plumeColorB: new THREE.Color(0xffcf7a),
    glbTintHex: 0xb58d66,
    spireMode: 'dune',
    labelPrefix: 'OUTPOST',
  },
};

const WORLD_PLAYLISTS: Record<WorldEnvironment, readonly SectorArchetype[]> = {
  lunar: [
    'sector_gate',
    'solar_farm',
    'radar_array',
    'geodesic_colony',
    'wind_corridor',
    'tanker_convoy',
    'scrap_tower',
    'thermal_vents',
    'natural_arch',
    'refinery_outpost',
    'ruined_bridge',
    'mesa_canyon',
  ],
  mars: [
    'sector_gate',
    'wind_corridor',
    'thermal_vents',
    'refinery_outpost',
    'natural_arch',
    'geodesic_colony',
    'tanker_convoy',
    'mesa_canyon',
    'solar_farm',
    'scrap_tower',
    'ruined_bridge',
    'radar_array',
  ],
  europa: [
    'thermal_vents',
    'natural_arch',
    'sector_gate',
    'radar_array',
    'solar_farm',
    'geodesic_colony',
    'ruined_bridge',
    'wind_corridor',
    'mesa_canyon',
    'scrap_tower',
    'tanker_convoy',
    'refinery_outpost',
  ],
  mdx: [
    'sector_gate',
    'mesa_canyon',
    'natural_arch',
    'wind_corridor',
    'tanker_convoy',
    'festival_overpass',
    'thermal_vents',
    'scrap_tower',
    'refinery_outpost',
    'ruined_bridge',
    'radar_array',
    'solar_farm',
  ],
  frontier: [
    'sector_gate',
    'tanker_convoy',
    'wind_corridor',
    'refinery_outpost',
    'mesa_canyon',
    'scrap_tower',
    'solar_farm',
    'natural_arch',
    'geodesic_colony',
    'thermal_vents',
    'ruined_bridge',
    'radar_array',
    'festival_overpass',
  ],
};

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashMapSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Pure deterministic planner: assigns a brand-new unique themed landmark every 2,000 m
 * across the entire closed circuit with zero consecutive duplicates.
 */
export function planSectorLandmarks(circuit: CraterCircuit): SectorPlanEntry[] {
  const env = circuit.config.environment;
  const playlist =
    circuit.mapId === 'mare_canyon'
      ? ([
          'thermal_vents',
          'natural_arch',
          'scrap_tower',
          'sector_gate',
          'refinery_outpost',
          'ruined_bridge',
          'tanker_convoy',
          'radar_array',
          'mesa_canyon',
          'geodesic_colony',
          'wind_corridor',
          'solar_farm',
        ] as const)
      : WORLD_PLAYLISTS[env];

  const offsetStart = hashMapSeed(circuit.mapId) % playlist.length;
  const entries: SectorPlanEntry[] = [];
  const firstS = Math.min(1200, circuit.totalLength * 0.12);
  let idx = 0;
  for (let s = firstS; s < circuit.totalLength - 750; s += SECTOR_SPACING_M) {
    const smp = circuit.getSampleAtS(s);
    const archetype = playlist[(offsetStart + idx) % playlist.length];
    const kmVal = Math.max(1, Math.round(s / 1000));
    entries.push({
      index: idx,
      kmLabel: `${String(kmVal).padStart(2, '0')} KM`,
      s,
      archetype,
      side: idx % 2 === 0 ? 1 : -1,
      x: smp.position.x,
      y: smp.position.y,
      z: smp.position.z,
      halfWidth: smp.halfWidth,
      yaw: Math.atan2(-smp.tangent.x, -smp.tangent.z),
      tangentX: smp.tangent.x,
      tangentZ: smp.tangent.z,
      rightX: smp.right.x,
      rightZ: smp.right.z,
      isGap: smp.isGap,
    });
    idx++;
  }
  return entries;
}

// ── Shared Module-Level GLB Cache (zero duplicate fetches, shared GPU geometries across ALL 7 maps!) ──
const sharedLoader = new GLTFLoader();
const glbPromiseCache = new Map<string, Promise<THREE.Group>>();
const GLB_URLS = {
  arch: '/models/frontier_canyon_arch.glb',
  refinery: '/models/frontier_refinery.glb',
  bridge: '/models/frontier_bridge_ruin.glb',
  tower: '/models/frontier_scrap_tower.glb',
  tanker: '/models/frontier_tanker_wreck.glb',
} as const;

function loadSharedGlb(url: string): Promise<THREE.Group> {
  const existing = glbPromiseCache.get(url);
  if (existing) return existing;
  const p = new Promise<THREE.Group>((resolve, reject) => {
    sharedLoader.load(
      url,
      (gltf) => {
        resolve(gltf.scene);
      },
      undefined,
      reject
    );
  });
  glbPromiseCache.set(url, p);
  return p;
}

function makeSectorSignTexture(
  title: string,
  subtitle: string,
  accentHex: number,
  secondaryHex: number
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const accent = `#${accentHex.toString(16).padStart(6, '0')}`;
  const sec = `#${secondaryHex.toString(16).padStart(6, '0')}`;

  ctx.fillStyle = '#0e1116';
  ctx.fillRect(0, 0, 1024, 256);

  // Diagonal caution stripes along top & bottom edges
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 1024, 22);
  ctx.fillRect(0, 234, 1024, 22);
  ctx.fillStyle = '#0e1116';
  for (let x = -40; x < 1060; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 28, 0);
    ctx.lineTo(x + 12, 22);
    ctx.lineTo(x - 16, 22);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x, 234);
    ctx.lineTo(x + 28, 234);
    ctx.lineTo(x + 12, 256);
    ctx.lineTo(x - 16, 256);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = sec;
  ctx.fillRect(0, 22, 18, 212);
  ctx.fillRect(1006, 22, 18, 212);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accent;
  ctx.font = '800 38px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(subtitle, 512, 74);

  ctx.fillStyle = '#f4f0e8';
  ctx.font = '900 108px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(title, 512, 158);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeSpireGeometry(mode: ThemeSpec['spireMode']): THREE.BufferGeometry {
  if (mode === 'mesa') {
    const g = new THREE.CylinderGeometry(0.46, 1.0, 1.0, 7, 3);
    g.translate(0, 0.5, 0);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const terrace = 1.0 + Math.sin(y * Math.PI * 5.0) * 0.14;
      const facet = 0.88 + 0.24 * Math.sin(Math.atan2(z, x) * 4.0 + y * 2.2);
      p.setXYZ(i, x * terrace * facet, y, z * terrace * facet);
    }
    g.computeVertexNormals();
    return g;
  }
  if (mode === 'ice') {
    const g = new THREE.ConeGeometry(0.68, 1.0, 5, 2);
    g.translate(0, 0.5, 0);
    g.computeVertexNormals();
    return g;
  }
  const g = new THREE.CylinderGeometry(0.28, 1.0, 1.0, 6, 3);
  g.translate(0, 0.5, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const jagged = 0.84 + 0.3 * Math.sin(Math.atan2(z, x) * 3.0 + y * 4.0);
    p.setXYZ(i, x * jagged, y, z * jagged);
  }
  g.computeVertexNormals();
  return g;
}

const ARCHETYPE_SUBTITLE: Record<SectorArchetype, string> = {
  sector_gate: 'CHECKPOINT GATE',
  solar_farm: 'SOLAR ARRAY',
  wind_corridor: 'TURBINE RIDGE',
  refinery_outpost: 'FUEL REFINERY',
  tanker_convoy: 'CONVOY WRECKAGE',
  scrap_tower: 'WATCH TOWER',
  natural_arch: 'CANYON ARCH',
  ruined_bridge: 'BROKEN BRIDGE',
  geodesic_colony: 'OUTPOST DOMES',
  thermal_vents: 'THERMAL VENTS',
  radar_array: 'RADAR ARRAY',
  mesa_canyon: 'MONOLITH GORGE',
  festival_overpass: 'APEX FESTIVAL',
};

interface ActiveSectorNode {
  entry: SectorPlanEntry;
  group: THREE.Group;
  sphere: THREE.Sphere;
  visible: boolean;
  turbines: THREE.Object3D[];
  dishes: THREE.Object3D[];
  plumeMats: THREE.ShaderMaterial[];
}

/**
 * Builds streamed 2 km biome-themed hero landmarks + global GPU-instanced vista fillers
 * across the entire 10x circuit while guaranteeing 100% clean unobstructed road corridors.
 */
export function buildSectorLandmarks(opts: BuildSectorLandmarksOptions): SectorLandmarksHandle {
  const { circuit, parent, getRenderedY, isLight, registerCollider } = opts;
  const env = circuit.config.environment;
  const theme = WORLD_THEMES[env];
  const isVolcanic = circuit.mapId === 'mare_canyon';
  const rng = mulberry32(hashMapSeed(circuit.mapId) ^ 0x5f3759df);

  const root = new THREE.Group();
  root.name = `sector_landmarks_${circuit.mapId}`;
  parent.add(root);

  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  let disposed = false;

  // Shared low-overhead PBR materials across ALL sectors (keeps draw calls & shader compile minimal!)
  const matMetal = track(
    new THREE.MeshStandardMaterial({
      color: theme.metalHex,
      roughness: 0.62,
      metalness: 0.68,
    })
  );
  const matPrimary = track(
    new THREE.MeshStandardMaterial({
      color: theme.primaryHex,
      roughness: 0.78,
      metalness: 0.22,
    })
  );
  const matSecondary = track(
    new THREE.MeshStandardMaterial({
      color: theme.secondaryHex,
      roughness: 0.85,
      metalness: 0.14,
    })
  );
  const matSolar = track(
    new THREE.MeshStandardMaterial({
      color: env === 'europa' ? 0x164e63 : 0x182b4c,
      roughness: 0.22,
      metalness: 0.82,
      emissive: new THREE.Color(theme.accentHex),
      emissiveIntensity: 0.08,
    })
  );
  const matAccentGlow = track(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(theme.accentHex).multiplyScalar(1.85),
    })
  );
  const matHazardRed = track(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xff3818).multiplyScalar(2.1),
    })
  );
  const matRock = track(
    new THREE.MeshStandardMaterial({
      color: theme.rockHex,
      roughness: env === 'europa' ? 0.36 : 0.94,
      metalness: env === 'europa' ? 0.12 : 0.02,
      flatShading: true,
    })
  );
  const matWhite = track(
    new THREE.MeshStandardMaterial({
      color: env === 'lunar' ? 0xcfd1d4 : 0xdfd8cd,
      roughness: 0.64,
      metalness: 0.18,
    })
  );
  const matContainerA = track(new THREE.MeshStandardMaterial({ color: 0x9b3b24, roughness: 0.82, metalness: 0.28 }));
  const matContainerB = track(new THREE.MeshStandardMaterial({ color: 0x3b6672, roughness: 0.82, metalness: 0.28 }));

  // Shared reusable geometries (zero per-sector geometry duplication!)
  const geoBox1 = track(new THREE.BoxGeometry(1, 1, 1));
  const geoCyl8 = track(new THREE.CylinderGeometry(1, 1, 1, 8));
  const geoCyl12 = track(new THREE.CylinderGeometry(1, 1, 1, 12));
  const geoTowerPole = track(new THREE.CylinderGeometry(0.45, 1.35, 1, 8));
  const geoHub = track(new THREE.SphereGeometry(1.4, 8, 6));
  const geoBlade = track(new THREE.BoxGeometry(0.85, 16.5, 0.22));
  geoBlade.translate(0, 8.25, 0);
  const geoDome = track(new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52));
  const geoDish = track(new THREE.CylinderGeometry(1, 0.2, 0.36, 14, 1, true));
  const geoSignPlane = track(new THREE.PlaneGeometry(24, 6.0));
  const geoSpire = track(makeSpireGeometry(theme.spireMode));
  const geoPlume = track(new THREE.CylinderGeometry(9.5, 1.8, 56, 12, 8, true));
  geoPlume.translate(0, 28, 0);

  const isGroundSafe = (wx: number, wz: number, extraMargin = 0): boolean => {
    const q = circuit.querySurface(wx, wz);
    return Math.abs(q.lateralOffset) >= q.halfWidth + MIN_ROAD_CLEAR_GROUND + extraMargin;
  };

  const makePlumeMat = (seed: number): THREE.ShaderMaterial => {
    const colA = isVolcanic ? new THREE.Color(0xff420a) : theme.plumeColorA;
    const colB = isVolcanic ? new THREE.Color(0xffd066) : theme.plumeColorB;
    return track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: env === 'europa' || isVolcanic ? THREE.AdditiveBlending : THREE.NormalBlending,
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: seed },
          uColA: { value: colA },
          uColB: { value: colB },
        },
        vertexShader: `
          uniform float uTime;
          uniform float uPhase;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec3 p = position;
            float h = clamp(p.y / 56.0, 0.0, 1.0);
            float swirl = uTime * 2.1 + uPhase + h * 4.5;
            p.x += sin(swirl) * h * 3.8;
            p.z += cos(swirl) * h * 3.8;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uPhase;
          uniform vec3 uColA;
          uniform vec3 uColB;
          varying vec2 vUv;
          void main() {
            float y = vUv.y;
            float flow = 0.55 + 0.45 * sin(vUv.x * 18.84 - uTime * 4.2 + y * 10.0 + uPhase);
            float vFade = smoothstep(0.0, 0.14, y) * (1.0 - smoothstep(0.45, 1.0, y));
            float a = vFade * flow * ${env === 'europa' || isVolcanic ? '0.68' : '0.44'};
            if (a < 0.02) discard;
            vec3 col = mix(uColB, uColA, smoothstep(0.05, 0.85, y));
            gl_FragColor = vec4(col, a);
          }
        `,
      })
    );
  };

  // Helper: build overhead sector milepost portal (guaranteed clear of road & wide span!)
  const addOverheadPortal = (grp: THREE.Group, entry: SectorPlanEntry, accentTitle: string) => {
    const legOff = entry.halfWidth + 10.5;
    const h = 23.0;
    const portal = new THREE.Group();
    portal.position.set(entry.x, entry.y, entry.z);
    portal.rotation.y = entry.yaw;

    for (const s of [-1, 1]) {
      const lx = s * legOff;
      const base = new THREE.Mesh(geoBox1, matSecondary);
      base.scale.set(4.6, 12.0, 4.6);
      base.position.set(lx, 0.0, 0);
      portal.add(base);

      const tower = new THREE.Mesh(geoBox1, matMetal);
      tower.scale.set(2.4, h, 2.4);
      tower.position.set(lx, h * 0.5, 0);
      portal.add(tower);

      const beacon = new THREE.Mesh(geoHub, matHazardRed);
      beacon.scale.setScalar(0.58);
      beacon.position.set(lx, h + 3.2, 0);
      portal.add(beacon);

      const mast = new THREE.Mesh(geoBox1, matMetal);
      mast.scale.set(0.35, 3.4, 0.35);
      mast.position.set(lx, h + 1.4, 0);
      portal.add(mast);

      const cosY = Math.cos(entry.yaw);
      const sinY = Math.sin(entry.yaw);
      registerCollider?.(
        entry.x + lx * cosY,
        entry.z - lx * sinY,
        2.9,
        entry.y - 6,
        entry.y + h,
        'pillar',
        true
      );
    }

    const spanW = legOff * 2 + 4.4;
    const beam = new THREE.Mesh(geoBox1, matMetal);
    beam.scale.set(spanW, 2.8, 2.2);
    beam.position.set(0, h, 0);
    portal.add(beam);

    const lightBar = new THREE.Mesh(geoBox1, matAccentGlow);
    lightBar.scale.set(spanW - 6, 0.45, 0.55);
    lightBar.position.set(0, h - 1.65, 1.0);
    portal.add(lightBar);

    const signTex = track(
      makeSectorSignTexture(
        entry.kmLabel,
        `${theme.labelPrefix} // ${accentTitle}`,
        theme.accentHex,
        theme.primaryHex
      )
    );
    const signMat = track(
      new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide })
    );
    const board = new THREE.Mesh(geoSignPlane, signMat);
    board.position.set(0, h + 0.1, 1.25);
    portal.add(board);
    const boardBack = new THREE.Mesh(geoSignPlane, signMat);
    boardBack.position.set(0, h + 0.1, -1.25);
    boardBack.rotation.y = Math.PI;
    portal.add(boardBack);

    grp.add(portal);
  };

  // Async GLB slot attachment queue (clones cached GLBs cleanly into visible/loaded sectors)
  const pendingGlbSlots: Array<{
    kind: keyof typeof GLB_URLS;
    parent: THREE.Group;
    x: number;
    y: number;
    z: number;
    yaw: number;
    scale: number;
    tiltZ?: number;
  }> = [];

  const attachGlbMaterialClone = (rootObj: THREE.Object3D, tintHex: number) => {
    rootObj.traverse((ch) => {
      if ((ch as THREE.Mesh).isMesh) {
        const mesh = ch as THREE.Mesh;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        const src = mesh.material as THREE.MeshStandardMaterial;
        if (src && src.isMeshStandardMaterial && src.color) {
          const m = track(src.clone());
          m.color.lerp(new THREE.Color(tintHex), 0.32);
          mesh.material = m;
        }
      }
    });
  };

  const plan = planSectorLandmarks(circuit);
  const sectorNodes: ActiveSectorNode[] = [];

  for (const entry of plan) {
    const grp = new THREE.Group();
    grp.name = `sector_${entry.index}_${entry.archetype}`;
    const turbines: THREE.Object3D[] = [];
    const dishes: THREE.Object3D[] = [];
    const plumeMats: THREE.ShaderMaterial[] = [];

    // Every 2 km gets an unmistakable high-clearance glowing Milepost Portal overhead!
    addOverheadPortal(grp, entry, ARCHETYPE_SUBTITLE[entry.archetype]);

    const placeOff = (
      side: -1 | 1,
      lateralExtra: number,
      alongOffset: number,
      minClearExtra = 0
    ): { x: number; y: number; z: number } | null => {
      const dist = entry.halfWidth + lateralExtra;
      const wx = entry.x + entry.rightX * side * dist + entry.tangentX * alongOffset;
      const wz = entry.z + entry.rightZ * side * dist + entry.tangentZ * alongOffset;
      if (!isGroundSafe(wx, wz, minClearExtra)) return null;
      return { x: wx, y: getRenderedY(wx, wz), z: wz };
    };

    switch (entry.archetype) {
      case 'solar_farm': {
        for (const side of [-1, 1] as const) {
          for (let row = 0; row < 3; row++) {
            for (let col = 0; col < 3; col++) {
              const p = placeOff(side, 22 + col * 14, (row - 1) * 26, 2);
              if (!p) continue;
              const stand = new THREE.Mesh(geoCyl8, matMetal);
              stand.scale.set(0.65, 9.0, 0.65);
              stand.position.set(p.x, p.y + 1.5, p.z);
              grp.add(stand);

              const panel = new THREE.Mesh(geoBox1, matSolar);
              panel.scale.set(10.5, 0.35, 16.0);
              panel.position.set(p.x, p.y + 6.2, p.z);
              panel.rotation.set(0.32, entry.yaw, side * 0.28);
              grp.add(panel);
            }
          }
          const sub = placeOff(side, 24, 58, 4);
          if (sub) {
            const box = new THREE.Mesh(geoBox1, matSecondary);
            box.scale.set(10, 8, 18);
            box.position.set(sub.x, sub.y + 2.0, sub.z);
            box.rotation.y = entry.yaw;
            grp.add(box);
            const led = new THREE.Mesh(geoBox1, matAccentGlow);
            led.scale.set(10.4, 0.5, 1.2);
            led.position.set(sub.x, sub.y + 5.8, sub.z);
            led.rotation.y = entry.yaw;
            grp.add(led);
            registerCollider?.(sub.x, sub.z, 7.5, sub.y - 2, sub.y + 7, 'structure');
          }
        }
        break;
      }

      case 'wind_corridor': {
        for (const side of [-1, 1] as const) {
          for (let k = -2; k <= 2; k++) {
            const p = placeOff(side, 26 + Math.abs(k) * 8, k * 68, 4);
            if (!p) continue;
            const towerH = 34 + (k % 2 === 0 ? 10 : 0);
            const pole = new THREE.Mesh(geoTowerPole, matWhite);
            pole.scale.set(1.25, towerH + 6, 1.25);
            pole.position.set(p.x, p.y + (towerH - 6) * 0.5, p.z);
            grp.add(pole);

            const rotor = new THREE.Group();
            rotor.position.set(p.x, p.y + towerH, p.z);
            rotor.rotation.y = entry.yaw + side * 0.35;
            const hub = new THREE.Mesh(geoHub, matMetal);
            hub.scale.setScalar(0.95);
            rotor.add(hub);
            for (let b = 0; b < 3; b++) {
              const blade = new THREE.Mesh(geoBlade, matWhite);
              blade.rotation.z = (b / 3) * Math.PI * 2;
              rotor.add(blade);
            }
            grp.add(rotor);
            turbines.push(rotor);

            const warn = new THREE.Mesh(geoHub, matHazardRed);
            warn.scale.setScalar(0.45);
            warn.position.set(p.x, p.y + towerH + 3.2, p.z);
            grp.add(warn);
            registerCollider?.(p.x, p.z, 2.4, p.y - 3, p.y + towerH, 'pillar');
          }
        }
        break;
      }

      case 'refinery_outpost': {
        const p = placeOff(entry.side, 44, 0, 12);
        if (p) {
          // Instant procedural refinery silos + stack visible immediately on frame 0
          for (let i = -1; i <= 1; i++) {
            const sx = p.x + entry.tangentX * i * 16;
            const sz = p.z + entry.tangentZ * i * 16;
            const sy = getRenderedY(sx, sz);
            const silo = new THREE.Mesh(geoCyl12, matPrimary);
            silo.scale.set(6.5, 28, 6.5);
            silo.position.set(sx, sy + 9, sz);
            grp.add(silo);
            const ring = new THREE.Mesh(geoCyl12, matAccentGlow);
            ring.scale.set(6.9, 0.9, 6.9);
            ring.position.set(sx, sy + 20, sz);
            grp.add(ring);
          }
          const stack = new THREE.Mesh(geoCyl8, matMetal);
          stack.scale.set(2.4, 52, 2.4);
          stack.position.set(p.x + entry.rightX * entry.side * 16, p.y + 21, p.z + entry.rightZ * entry.side * 16);
          grp.add(stack);

          const plumeMat = makePlumeMat(entry.index * 1.3);
          const plume = new THREE.Mesh(geoPlume, plumeMat);
          plume.position.set(stack.position.x, p.y + 44, stack.position.z);
          grp.add(plume);
          plumeMats.push(plumeMat);

          pendingGlbSlots.push({
            kind: 'refinery',
            parent: grp,
            x: p.x,
            y: p.y - 3.5,
            z: p.z,
            yaw: entry.yaw + entry.side * 0.5,
            scale: 1.5,
          });
          registerCollider?.(p.x, p.z, 18, p.y - 4, p.y + 58, 'structure');
        }
        break;
      }

      case 'tanker_convoy': {
        for (let k = -1; k <= 1; k++) {
          const side = (k === 0 ? entry.side : -entry.side) as -1 | 1;
          const p = placeOff(side, 22 + Math.abs(k) * 8, k * 46, 5);
          if (!p) continue;
          const cMat = k % 2 === 0 ? matContainerA : matContainerB;
          const cont = new THREE.Mesh(geoBox1, cMat);
          cont.scale.set(4.5, 4.2, 14.5);
          cont.position.set(p.x, p.y + 1.2, p.z);
          cont.rotation.set(0.06, entry.yaw + (rng() - 0.5) * 0.7, side * 0.08);
          grp.add(cont);
          if (k === 0) {
            const pMat = makePlumeMat(entry.index * 2.1);
            const smoke = new THREE.Mesh(geoPlume, pMat);
            smoke.scale.set(0.75, 0.85, 0.75);
            smoke.position.set(p.x, p.y + 1.5, p.z);
            grp.add(smoke);
            plumeMats.push(pMat);
            pendingGlbSlots.push({
              kind: 'tanker',
              parent: grp,
              x: p.x,
              y: p.y - 1.2,
              z: p.z,
              yaw: entry.yaw + 0.4,
              scale: 1.25,
              tiltZ: side * 0.06,
            });
          }
          registerCollider?.(p.x, p.z, 5.2, p.y - 2, p.y + 7, 'structure');
        }
        break;
      }

      case 'scrap_tower': {
        const p = placeOff(entry.side, 32, 0, 8);
        if (p) {
          const base = new THREE.Mesh(geoBox1, matSecondary);
          base.scale.set(16, 10, 16);
          base.position.set(p.x, p.y + 1.0, p.z);
          grp.add(base);
          const mast = new THREE.Mesh(geoTowerPole, matMetal);
          mast.scale.set(2.8, 56, 2.8);
          mast.position.set(p.x, p.y + 24, p.z);
          grp.add(mast);
          const topLamp = new THREE.Mesh(geoHub, matHazardRed);
          topLamp.scale.setScalar(0.95);
          topLamp.position.set(p.x, p.y + 54, p.z);
          grp.add(topLamp);
          pendingGlbSlots.push({
            kind: 'tower',
            parent: grp,
            x: p.x,
            y: p.y - 3.5,
            z: p.z,
            yaw: entry.yaw + 0.6,
            scale: 1.45,
          });
          registerCollider?.(p.x, p.z, 11, p.y - 4, p.y + 62, 'structure');
        }
        break;
      }

      case 'natural_arch': {
        // Place monumental stone arch 95m past the glowing milepost portal so they frame in sequence without overlapping!
        const archSmp = circuit.getSampleAtS(entry.s + 95);
        const archYaw = Math.atan2(-archSmp.tangent.x, -archSmp.tangent.z);
        for (const side of [-1, 1] as const) {
          const dist = archSmp.halfWidth + 24;
          const px = archSmp.position.x + archSmp.right.x * side * dist;
          const pz = archSmp.position.z + archSmp.right.z * side * dist;
          if (!isGroundSafe(px, pz, 4)) continue;
          const py = getRenderedY(px, pz);
          const pillar = new THREE.Mesh(geoSpire, matRock);
          pillar.scale.set(14, 52, 16);
          pillar.position.set(px, py - 6, pz);
          pillar.rotation.y = archYaw + side * 0.4;
          grp.add(pillar);
        }
        pendingGlbSlots.push({
          kind: 'arch',
          parent: grp,
          x: archSmp.position.x,
          y: archSmp.position.y - 12.0,
          z: archSmp.position.z,
          yaw: archYaw,
          scale: 1.68,
        });
        break;
      }

      case 'ruined_bridge': {
        const p = placeOff(entry.side, 38, 12, 8);
        if (p) {
          pendingGlbSlots.push({
            kind: 'bridge',
            parent: grp,
            x: p.x,
            y: p.y - 6.0,
            z: p.z,
            yaw: entry.yaw + Math.PI * 0.5,
            scale: 1.35,
          });
        }
        for (const side of [-1, 1] as const) {
          const py = placeOff(side, 24, -18, 4);
          if (!py) continue;
          const col = new THREE.Mesh(geoBox1, matSecondary);
          col.scale.set(8, 36, 10);
          col.position.set(py.x, py.y + 11, py.z);
          col.rotation.z = side * 0.14;
          grp.add(col);
          registerCollider?.(py.x, py.z, 5.5, py.y - 3, py.y + 30, 'pillar');
        }
        break;
      }

      case 'geodesic_colony': {
        for (const [side, r, offA] of [
          [-1, 15, -18],
          [1, 19, 14],
          [-1, 12, 42],
        ] as const) {
          const p = placeOff(side, 26 + r * 0.5, offA, 4);
          if (!p) continue;
          const plinth = new THREE.Mesh(geoCyl12, matSecondary);
          plinth.scale.set(r * 1.05, 10, r * 1.05);
          plinth.position.set(p.x, p.y - 1.5, p.z);
          grp.add(plinth);
          const dome = new THREE.Mesh(geoDome, matWhite);
          dome.scale.setScalar(r);
          dome.position.set(p.x, p.y + 2.5, p.z);
          grp.add(dome);
          const glow = new THREE.Mesh(geoCyl12, matAccentGlow);
          glow.scale.set(r * 1.02, 0.7, r * 1.02);
          glow.position.set(p.x, p.y + 3.2, p.z);
          grp.add(glow);
          registerCollider?.(p.x, p.z, r * 1.05, p.y - 3, p.y + r, 'structure');
        }
        break;
      }

      case 'thermal_vents': {
        const pMat = makePlumeMat(entry.index * 0.9);
        plumeMats.push(pMat);
        for (let v = 0; v < 5; v++) {
          const side = (v % 2 === 0 ? 1 : -1) as -1 | 1;
          const p = placeOff(side, 24 + (v % 3) * 14, (v - 2) * 38, 4);
          if (!p) continue;
          const cone = new THREE.Mesh(geoSpire, matRock);
          cone.scale.set(8.5, 12, 8.5);
          cone.position.set(p.x, p.y - 3.5, p.z);
          grp.add(cone);

          const plume = new THREE.Mesh(geoPlume, pMat);
          const sc = 0.75 + rng() * 0.85;
          plume.scale.set(sc, sc * 1.25, sc);
          plume.position.set(p.x, p.y + 4.0, p.z);
          grp.add(plume);
          registerCollider?.(p.x, p.z, 6.2, p.y - 3, p.y + 10, 'rock');
        }
        break;
      }

      case 'radar_array': {
        for (let k = -1; k <= 1; k++) {
          const side = (k === 0 ? -entry.side : entry.side) as -1 | 1;
          const p = placeOff(side, 30 + Math.abs(k) * 14, k * 54, 6);
          if (!p) continue;
          const base = new THREE.Mesh(geoBox1, matSecondary);
          base.scale.set(14, 10, 12);
          base.position.set(p.x, p.y + 1, p.z);
          grp.add(base);
          const pivot = new THREE.Group();
          pivot.position.set(p.x, p.y + 16, p.z);
          const stem = new THREE.Mesh(geoCyl8, matMetal);
          stem.scale.set(1.6, 12, 1.6);
          stem.position.y = -5;
          pivot.add(stem);
          const dish = new THREE.Mesh(geoDish, matWhite);
          dish.scale.set(14, 14, 14);
          dish.rotation.x = Math.PI * 0.34;
          pivot.add(dish);
          grp.add(pivot);
          dishes.push(pivot);
          registerCollider?.(p.x, p.z, 8.2, p.y - 3, p.y + 18, 'structure');
        }
        break;
      }

      case 'mesa_canyon': {
        for (const side of [-1, 1] as const) {
          for (let k = -2; k <= 2; k++) {
            const p = placeOff(side, 32 + Math.abs(k) * 14 + rng() * 18, k * 56, 6);
            if (!p) continue;
            const h = 42 + rng() * 58;
            const w = 18 + rng() * 24;
            const monolith = new THREE.Mesh(geoSpire, matRock);
            monolith.scale.set(w, h, w * 0.85);
            monolith.position.set(p.x, p.y - 10, p.z);
            monolith.rotation.y = rng() * Math.PI * 2;
            grp.add(monolith);
          }
        }
        break;
      }

      case 'festival_overpass':
      case 'sector_gate': {
        for (const side of [-1, 1] as const) {
          for (let k = -1; k <= 1; k += 2) {
            const p = placeOff(side, 22, k * 34, 3);
            if (!p) continue;
            const tent = new THREE.Mesh(geoDome, k > 0 ? matContainerA : matContainerB);
            tent.scale.set(9.5, 8.2, 9.5);
            tent.position.set(p.x, p.y - 0.8, p.z);
            grp.add(tent);
            const flood = new THREE.Mesh(geoTowerPole, matMetal);
            flood.scale.set(0.75, 24, 0.75);
            flood.position.set(p.x, p.y + 9.5, p.z);
            grp.add(flood);
            const lightHead = new THREE.Mesh(geoBox1, matAccentGlow);
            lightHead.scale.set(5.2, 1.4, 1.1);
            lightHead.position.set(p.x, p.y + 21.5, p.z);
            lightHead.rotation.y = entry.yaw;
            grp.add(lightHead);
            registerCollider?.(p.x, p.z, 7.5, p.y - 3, p.y + 10, 'structure');
          }
        }
        break;
      }
    }

    // Exact sector bounding sphere for frustum + distance hysteresis streaming
    grp.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(grp);
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    sphere.radius = Math.max(sphere.radius, 180);
    grp.visible = false;
    root.add(grp);

    sectorNodes.push({
      entry,
      group: grp,
      sphere,
      visible: false,
      turbines,
      dishes,
      plumeMats,
    });
  }

  // Trigger non-blocking background loads for unique GLB types used across this map
  if (!isLight) {
    const neededKinds = new Set(pendingGlbSlots.map((s) => s.kind));
    for (const kind of neededKinds) {
      loadSharedGlb(GLB_URLS[kind])
        .then((template) => {
          if (disposed) return;
          for (const slot of pendingGlbSlots) {
            if (slot.kind !== kind) continue;
            const clone = template.clone(true);
            clone.position.set(slot.x, slot.y, slot.z);
            clone.rotation.set(0, slot.yaw, slot.tiltZ ?? 0);
            clone.scale.setScalar(slot.scale);
            attachGlbMaterialClone(clone, theme.glbTintHex);
            slot.parent.add(clone);
          }
        })
        .catch(() => {
          // Procedural fallback structures already render cleanly if a GLB is unavailable
        });
    }
  }

  // ── World-Wide GPU-Instanced Kilometer Fillers (keeps EVERY kilometer visually dense in <4 draw calls!) ──
  const dummy = new THREE.Object3D();
  const spireMatrices: THREE.Matrix4[] = [];
  const pylonMatrices: THREE.Matrix4[] = [];
  const beaconMatrices: THREE.Matrix4[] = [];
  const propMatrices: THREE.Matrix4[] = [];

  const spireStep = isLight ? 360 : 185;
  for (let s = 180; s < circuit.totalLength - 180; s += spireStep) {
    const smp = circuit.getSampleAtS(s);
    if (smp.isGap) continue;
    for (const side of [-1, 1] as const) {
      if (rng() < 0.25) continue;
      const dist = smp.halfWidth + 46 + rng() * 145;
      const wx = smp.position.x + smp.right.x * side * dist;
      const wz = smp.position.z + smp.right.z * side * dist;
      if (!isGroundSafe(wx, wz, 14)) continue;
      const wy = getRenderedY(wx, wz);
      const h = 16 + Math.pow(rng(), 1.35) * 64;
      const w = 9 + rng() * 24;
      dummy.position.set(wx, wy - 7.5, wz);
      dummy.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
      dummy.scale.set(w, h, w * (0.72 + rng() * 0.55));
      dummy.updateMatrix();
      spireMatrices.push(dummy.matrix.clone());
    }
  }

  // Alternating amber milepost beacons every 500 m (guides players through high-speed 10x straights!)
  for (let s = 500; s < circuit.totalLength - 250; s += 500) {
    const smp = circuit.getSampleAtS(s);
    if (smp.isGap) continue;
    const side = Math.round(s / 500) % 2 === 0 ? 1 : -1;
    const wx = smp.position.x + smp.right.x * side * (smp.halfWidth + 8.5);
    const wz = smp.position.z + smp.right.z * side * (smp.halfWidth + 8.5);
    const wy = getRenderedY(wx, wz);
    dummy.position.set(wx, wy + 3.4, wz);
    dummy.rotation.set(0, Math.atan2(-smp.tangent.x, -smp.tangent.z), 0);
    dummy.scale.set(0.75, 10.5, 0.75);
    dummy.updateMatrix();
    pylonMatrices.push(dummy.matrix.clone());

    dummy.position.set(wx, wy + 9.1, wz);
    dummy.scale.set(1.15, 1.15, 1.15);
    dummy.updateMatrix();
    beaconMatrices.push(dummy.matrix.clone());
  }

  // Roadside cargo containers / relay crates every ~380 m (cleanly behind shoulders!)
  const propStep = isLight ? 720 : 380;
  for (let s = 320; s < circuit.totalLength - 320; s += propStep) {
    const smp = circuit.getSampleAtS(s);
    if (smp.isGap) continue;
    const side = rng() > 0.5 ? 1 : -1;
    const dist = smp.halfWidth + 20 + rng() * 34;
    const wx = smp.position.x + smp.right.x * side * dist;
    const wz = smp.position.z + smp.right.z * side * dist;
    if (!isGroundSafe(wx, wz, 5)) continue;
    const wy = getRenderedY(wx, wz);
    dummy.position.set(wx, wy + 1.0, wz);
    dummy.rotation.set(0, Math.atan2(-smp.tangent.x, -smp.tangent.z) + (rng() - 0.5) * 0.45, 0);
    dummy.scale.set(4.2, 3.8 + rng() * 2.4, 12.0 + rng() * 6.0);
    dummy.updateMatrix();
    propMatrices.push(dummy.matrix.clone());
  }

  const buildInst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) => {
    if (mats.length === 0) return;
    const inst = track(new THREE.InstancedMesh(geo, mat, mats.length));
    for (let i = 0; i < mats.length; i++) {
      inst.setMatrixAt(i, mats[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.frustumCulled = false; // single batched megadraw stays safe across 30-56 km
    root.add(inst);
  };
  buildInst(geoSpire, matRock, spireMatrices);
  buildInst(geoBox1, matMetal, pylonMatrices);
  buildInst(geoBox1, matAccentGlow, beaconMatrices);
  buildInst(geoBox1, matSecondary, propMatrices);

  let visibleSectorCount = 0;

  return {
    sectors: plan,
    root,
    update(time: number, cameraPos?: THREE.Vector3, frustum?: THREE.Frustum | null) {
      let visCount = 0;
      for (let i = 0; i < sectorNodes.length; i++) {
        const node = sectorNodes[i];
        let nextVis = true;
        if (cameraPos) {
          const dx = node.sphere.center.x - cameraPos.x;
          const dy = node.sphere.center.y - cameraPos.y;
          const dz = node.sphere.center.z - cameraPos.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          // Distance hysteresis prevents pop-in/thrashing right at sector borders
          nextVis = node.visible ? dSq <= SECTOR_EXIT_SQ : dSq <= SECTOR_ENTER_SQ;
        }
        if (nextVis && frustum && !frustum.intersectsSphere(node.sphere)) {
          nextVis = false;
        }
        if (node.visible !== nextVis) {
          node.visible = nextVis;
          node.group.visible = nextVis;
        }
        if (!nextVis) continue;
        visCount++;

        // Animate ONLY currently visible sectors (zero CPU cost for distant 26 sectors!)
        for (let t = 0; t < node.turbines.length; t++) {
          const bladeGrp = node.turbines[t];
          bladeGrp.rotation.z = time * (1.25 + (t % 3) * 0.22) + i * 0.7 + t;
        }
        for (let d = 0; d < node.dishes.length; d++) {
          node.dishes[d].rotation.y = Math.sin(time * 0.35 + i + d * 1.4) * 0.85;
        }
        for (let p = 0; p < node.plumeMats.length; p++) {
          node.plumeMats[p].uniforms.uTime.value = time;
        }
      }
      visibleSectorCount = visCount;
    },
    getVisibleSectorCount() {
      return visibleSectorCount;
    },
    dispose() {
      disposed = true;
      parent.remove(root);
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
      disposables.length = 0;
    },
  };
}
