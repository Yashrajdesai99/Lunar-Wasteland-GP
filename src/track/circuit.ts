import type { MapId, TrackSectionId, Vec3, WorldEnvironment } from '../game/types';

export interface TrackSample {
  s: number; // arc length from start (meters)
  t: number; // normalized 0..1 around loop
  position: Vec3;
  tangent: Vec3; // unit forward
  right: Vec3; // unit horizontal right (tangent x up)
  up: Vec3; // banked surface normal
  halfWidth: number;
  bankAngle: number; // radians, positive tilts right side down (leans left)
  section: TrackSectionId;
  isGap: boolean; // recessed canyon beneath The Jump
  gapDepth: number; // how deep the terrain drops beneath nominal height
  isRamp: boolean;
  curvature: number; // signed horizontal curvature (rad/m)
}

export interface CheckpointDef {
  index: number;
  s: number;
  t: number;
  position: Vec3;
  tangent: Vec3;
  right: Vec3;
  halfWidth: number;
  section: TrackSectionId;
}

export interface SurfaceQuery {
  sampleIndex: number;
  s: number;
  t: number;
  lateralOffset: number; // signed meters along sample.right
  distanceSq: number;
  groundY: number;
  surfaceNormal: Vec3;
  halfWidth: number;
  bankAngle: number;
  curvature: number;
  offTrack: boolean;
  hardWallClamp: number; // max allowed lateral distance
  section: TrackSectionId;
  isGap: boolean;
  tangent: Vec3;
  right: Vec3;
}

// Hand-tuned closed Catmull-Rom control points for ~2.8 km Crater Circuit.
// Heading at start (0, 0, 0) is -Z, looking straight toward the huge Earthrise!
interface ControlPoint {
  x: number;
  y: number;
  z: number;
  halfWidth: number;
  bankAngle: number; // positive = tilts left inward
  section: TrackSectionId;
}

export interface TrackPalette {
  highlandHex: number;
  basaltHex: number;
  ejectaHex: number;
  cliffHex: number;
  colonyDustHex: number;
  roadEdgeHex: number;
  solarShadowHex: number;
  sodiumBounceHex: number;
  roadMatHex: number;
  sunColorHex: number;
  sunIntensity: number;
  earthRimHex: number;
  earthRimIntensity: number;
  boostPrimaryHex: number;
  boostSecondaryHex: number;
  boostPadRgbA: [number, number, number];
  boostPadRgbB: [number, number, number];
  dustLitHex: number;
  dustShadowHex: number;
  dustBankLitRgb: [number, number, number];
  dustBankShadowRgb: [number, number, number];
  godRayRgbA: [number, number, number];
  godRayRgbB: [number, number, number];
  skyTintRgb: [number, number, number];
}

export interface StreamCrossingDef {
  x: number;
  z: number;
  halfLength: number; // extent along canyon path direction (Z)
  halfWidth: number;  // extent across canyon floor (X, tucks under cliffs)
  waterY: number;     // mirror surface elevation
  bedDepth: number;   // max shallow water depth at crossing center
}

export interface TrackMapConfig {
  id: MapId;
  environment: WorldEnvironment;
  name: string;
  controlPoints: readonly ControlPoint[];
  sectionLabels: Record<TrackSectionId, string>;
  craterCenter: Vec3;
  craters: readonly LunarCraterDef[];
  basaltPockets: ReadonlyArray<[number, number, number]>;
  sunOffset: Vec3;
  boostSpots: ReadonlyArray<{ frac: number; laneFrac: number }>;
  dustDevilSeeds: ReadonlyArray<[number, number, number, number, number, number, number, number]>;
  palette: TrackPalette;
  accentHex: string;
  secondaryHex: string;
  streamCrossing?: StreamCrossingDef;
  tunnelRanges?: ReadonlyArray<{ startFrac: number; endFrac: number; label: string }>;
  fogHex?: number;
  fogDensity?: number;
  hemiSkyHex?: number;
  hemiGroundHex?: number;
  hemiIntensity?: number;
  wispColorHex?: number;
  wispOpacity?: number;
  rockColorHex?: number;
  terrainRoughness?: number;
  terrainMetalness?: number;
  terrainEnvIntensity?: number;
  mtnCrestRgb?: [number, number, number];
  mtnBaseRgb?: [number, number, number];
  horizonLabel?: string;
}

const CRATER_CIRCUIT_POINTS: readonly ControlPoint[] = [
  // 1. Scrap Colony Start (wide straight heading -Z)
  { x: 0, y: 0, z: 0, halfWidth: 17, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 0, y: 0, z: -140, halfWidth: 17, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 24, y: 1.5, z: -280, halfWidth: 16, bankAngle: -0.06, section: 'scrap_colony_start' },

  // 2. Crater Bowl (huge sweeping banked right-hand bowl!)
  { x: 140, y: 6.5, z: -410, halfWidth: 16.5, bankAngle: -0.26, section: 'crater_bowl' },
  { x: 325, y: 11.5, z: -445, halfWidth: 17, bankAngle: -0.32, section: 'crater_bowl' },
  { x: 500, y: 9.5, z: -345, halfWidth: 16.5, bankAngle: -0.28, section: 'crater_bowl' },
  { x: 560, y: 3.5, z: -155, halfWidth: 15, bankAngle: -0.18, section: 'crater_bowl' },

  // 3. Bone Pass (tight twisting rock canyon — drift & ramming zone!)
  { x: 470, y: 1.0, z: 15, halfWidth: 10.5, bankAngle: 0.08, section: 'bone_pass' },
  { x: 335, y: 2.5, z: 110, halfWidth: 10.0, bankAngle: 0.14, section: 'bone_pass' },
  { x: 425, y: 4.0, z: 270, halfWidth: 10.0, bankAngle: -0.15, section: 'bone_pass' },
  { x: 300, y: 2.5, z: 425, halfWidth: 11.5, bankAngle: -0.08, section: 'bone_pass' },

  // 4. The Jump (climbs straight ramp heading -X, launches over deep crater trench, lands broad apron!)
  { x: 175, y: 3.5, z: 505, halfWidth: 14.5, bankAngle: 0, section: 'the_jump' },
  { x: 80, y: 14.0, z: 505, halfWidth: 15.0, bankAngle: 0, section: 'the_jump' }, // Launch lip!
  { x: -12, y: 9.5, z: 505, halfWidth: 16.5, bankAngle: 0, section: 'the_jump' }, // Mid-trench air space
  { x: -110, y: 2.0, z: 505, halfWidth: 18.0, bankAngle: 0, section: 'the_jump' }, // Broad landing apron!

  // 5. Earthrise Straight (blistering return curve -> straight nitro sprint aimed straight at Earth!)
  { x: -185, y: 0.5, z: 445, halfWidth: 15.5, bankAngle: -0.16, section: 'earthrise_straight' },
  { x: -135, y: 0, z: 325, halfWidth: 15.5, bankAngle: -0.12, section: 'earthrise_straight' },
  { x: -20, y: 0, z: 245, halfWidth: 17, bankAngle: -0.02, section: 'earthrise_straight' },
  { x: 0, y: 0, z: 140, halfWidth: 17, bankAngle: 0, section: 'earthrise_straight' },
] as const;

const MARE_CANYON_POINTS: readonly ControlPoint[] = [
  // 1. Iron Gate Start (clean straight heading -Z toward Earthrise)
  { x: 0, y: 0, z: 0, halfWidth: 17, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 0, y: 0, z: -140, halfWidth: 17, bankAngle: 0, section: 'scrap_colony_start' },
  { x: -26, y: 1.5, z: -285, halfWidth: 16, bankAngle: 0.08, section: 'scrap_colony_start' },

  // 2. Obsidian Basin (huge sweeping left-hand high-banked volcanic bowl, 21 deg!)
  { x: -165, y: 8.5, z: -435, halfWidth: 16.5, bankAngle: 0.30, section: 'crater_bowl' },
  { x: -375, y: 14.0, z: -465, halfWidth: 17, bankAngle: 0.36, section: 'crater_bowl' },
  { x: -555, y: 11.0, z: -345, halfWidth: 16, bankAngle: 0.30, section: 'crater_bowl' },
  { x: -595, y: 4.5, z: -135, halfWidth: 14.5, bankAngle: 0.20, section: 'crater_bowl' },

  // 3. Oxide Narrows (tight switchback basalt S-gorge!)
  { x: -475, y: 2.0, z: 25, halfWidth: 10.2, bankAngle: -0.14, section: 'bone_pass' },
  { x: -320, y: 5.0, z: 115, halfWidth: 9.8, bankAngle: -0.19, section: 'bone_pass' },
  { x: -445, y: 7.5, z: 275, halfWidth: 9.8, bankAngle: 0.19, section: 'bone_pass' },
  { x: -325, y: 4.0, z: 440, halfWidth: 11.2, bankAngle: 0.12, section: 'bone_pass' },

  // 4. Abyss Leap (dramatic climb heading +X over deep mare trench!)
  { x: -195, y: 4.0, z: 525, halfWidth: 14.5, bankAngle: 0, section: 'the_jump' },
  { x: -80, y: 18.0, z: 525, halfWidth: 15.0, bankAngle: 0, section: 'the_jump' }, // Launch lip!
  { x: 25, y: 11.5, z: 525, halfWidth: 16.8, bankAngle: 0, section: 'the_jump' }, // Deep trench airspace
  { x: 140, y: 2.5, z: 525, halfWidth: 18.5, bankAngle: 0, section: 'the_jump' }, // Broad landing apron

  // 5. Terminator Run (blistering return arc straight into blue Earthrise!)
  { x: 235, y: 1.0, z: 430, halfWidth: 15.8, bankAngle: -0.18, section: 'earthrise_straight' },
  { x: 175, y: 0.5, z: 305, halfWidth: 16.0, bankAngle: -0.14, section: 'earthrise_straight' },
  { x: 28, y: 0, z: 232, halfWidth: 17, bankAngle: -0.02, section: 'earthrise_straight' },
  { x: 0, y: 0, z: 140, halfWidth: 17, bankAngle: 0, section: 'earthrise_straight' },
] as const;

const TYCHO_RIDGE_POINTS: readonly ControlPoint[] = [
  // 1. Highland Pad (wide lunar launch avenue heading -Z)
  { x: 0, y: 0, z: 0, halfWidth: 17.5, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 0, y: 0, z: -140, halfWidth: 17.5, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 34, y: 3.0, z: -288, halfWidth: 16.8, bankAngle: -0.08, section: 'scrap_colony_start' },

  // 2. Apollo Bowl (sweeping high-speed climb up the silver massif to +27m!)
  { x: 178, y: 13.0, z: -428, halfWidth: 17.5, bankAngle: -0.25, section: 'crater_bowl' },
  { x: 372, y: 23.0, z: -478, halfWidth: 18.0, bankAngle: -0.32, section: 'crater_bowl' },
  { x: 548, y: 27.0, z: -332, halfWidth: 17.0, bankAngle: -0.28, section: 'crater_bowl' },
  { x: 572, y: 22.5, z: -118, halfWidth: 14.5, bankAngle: -0.20, section: 'crater_bowl' },

  // 3. Ejecta Spine (exposed alpine ridgeline chicane)
  { x: 478, y: 17.5, z: 48, halfWidth: 10.6, bankAngle: 0.11, section: 'bone_pass' },
  { x: 358, y: 23.0, z: 180, halfWidth: 10.4, bankAngle: 0.15, section: 'bone_pass' },
  { x: 416, y: 18.5, z: 348, halfWidth: 11.2, bankAngle: -0.14, section: 'bone_pass' },
  { x: 298, y: 16.5, z: 485, halfWidth: 13.8, bankAngle: -0.10, section: 'bone_pass' },

  // 4. Crater Vault (colossal +26m alpine jump plunging into lower plain!)
  { x: 162, y: 17.5, z: 525, halfWidth: 15.0, bankAngle: 0, section: 'the_jump' },
  { x: 64, y: 26.8, z: 525, halfWidth: 15.5, bankAngle: 0, section: 'the_jump' }, // High-altitude lip!
  { x: -38, y: 17.2, z: 525, halfWidth: 17.2, bankAngle: 0, section: 'the_jump' }, // Vast chasm
  { x: -152, y: 4.5, z: 525, halfWidth: 19.0, bankAngle: 0, section: 'the_jump' }, // Downhill landing bowl

  // 5. Blue Horizon (blistering downhill nitro sprint straight into Earthrise!)
  { x: -245, y: 2.0, z: 428, halfWidth: 16.5, bankAngle: -0.19, section: 'earthrise_straight' },
  { x: -182, y: 0.5, z: 292, halfWidth: 16.5, bankAngle: -0.14, section: 'earthrise_straight' },
  { x: -32, y: 0, z: 228, halfWidth: 17.5, bankAngle: -0.02, section: 'earthrise_straight' },
  { x: 0, y: 0, z: 140, halfWidth: 17.5, bankAngle: 0, section: 'earthrise_straight' },
] as const;

const MARS_DUSTBOWL_POINTS: readonly ControlPoint[] = [
  // 1. Arestown Start (wide desert launch corridor heading -Z toward Phobos & Deimos)
  { x: 0, y: 0, z: 0, halfWidth: 17.5, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 0, y: 0, z: -140, halfWidth: 17.5, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 42, y: 2.0, z: -292, halfWidth: 17.0, bankAngle: -0.08, section: 'scrap_colony_start' },

  // 2. Olympus Bowl (massive wide high-banked terracotta mesa curve!)
  { x: 205, y: 9.5, z: -445, halfWidth: 18.0, bankAngle: -0.28, section: 'crater_bowl' },
  { x: 425, y: 15.5, z: -475, halfWidth: 18.5, bankAngle: -0.37, section: 'crater_bowl' },
  { x: 605, y: 12.0, z: -320, halfWidth: 17.5, bankAngle: -0.30, section: 'crater_bowl' },
  { x: 625, y: 6.0, z: -95, halfWidth: 15.0, bankAngle: -0.20, section: 'crater_bowl' },

  // 3. Rust Narrows (fast red-rock slot canyon double-apex S-bend!)
  { x: 505, y: 3.0, z: 75, halfWidth: 10.6, bankAngle: 0.14, section: 'bone_pass' },
  { x: 355, y: 6.5, z: 165, halfWidth: 10.2, bankAngle: 0.18, section: 'bone_pass' },
  { x: 480, y: 9.0, z: 335, halfWidth: 10.5, bankAngle: -0.18, section: 'bone_pass' },
  { x: 340, y: 5.0, z: 485, halfWidth: 12.5, bankAngle: -0.10, section: 'bone_pass' },

  // 4. Valles Leap (dramatic crimson ramp soaring straight -X over deep gorge!)
  { x: 185, y: 6.5, z: 545, halfWidth: 15.0, bankAngle: 0, section: 'the_jump' },
  { x: 75, y: 22.0, z: 545, halfWidth: 15.5, bankAngle: 0, section: 'the_jump' },
  { x: -35, y: 14.5, z: 545, halfWidth: 17.0, bankAngle: 0, section: 'the_jump' },
  { x: -155, y: 3.5, z: 545, halfWidth: 19.0, bankAngle: 0, section: 'the_jump' },

  // 5. Duststorm Straight (wide blistering sprint right back under twin moons!)
  { x: -245, y: 1.5, z: 455, halfWidth: 16.8, bankAngle: -0.18, section: 'earthrise_straight' },
  { x: -175, y: 0.5, z: 305, halfWidth: 17.0, bankAngle: -0.12, section: 'earthrise_straight' },
  { x: -28, y: 0, z: 235, halfWidth: 17.5, bankAngle: -0.02, section: 'earthrise_straight' },
  { x: 0, y: 0, z: 140, halfWidth: 17.5, bankAngle: 0, section: 'earthrise_straight' },
] as const;

const EUROPA_ICE_POINTS: readonly ControlPoint[] = [
  // 1. Icebase Start (frozen mirror straight aimed straight into colossal Jupiter!)
  { x: 0, y: 0, z: 0, halfWidth: 17.5, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 0, y: 0, z: -140, halfWidth: 17.5, bankAngle: 0, section: 'scrap_colony_start' },
  { x: -38, y: 1.5, z: -286, halfWidth: 17.0, bankAngle: 0.08, section: 'scrap_colony_start' },

  // 2. Jovian Bowl (sweeping left-hand high-banked glacial amphitheater!)
  { x: -185, y: 8.0, z: -435, halfWidth: 17.5, bankAngle: 0.28, section: 'crater_bowl' },
  { x: -405, y: 16.0, z: -468, halfWidth: 18.0, bankAngle: 0.34, section: 'crater_bowl' },
  { x: -575, y: 12.5, z: -315, halfWidth: 16.8, bankAngle: 0.28, section: 'crater_bowl' },
  { x: -585, y: 5.5, z: -105, halfWidth: 14.8, bankAngle: 0.18, section: 'crater_bowl' },

  // 3. Cryo Fissure (razor-sharp glacier canyon S-curves!)
  { x: -470, y: 3.0, z: 60, halfWidth: 10.4, bankAngle: -0.14, section: 'bone_pass' },
  { x: -325, y: 7.0, z: 155, halfWidth: 10.2, bankAngle: -0.18, section: 'bone_pass' },
  { x: -440, y: 8.5, z: 315, halfWidth: 10.4, bankAngle: 0.16, section: 'bone_pass' },
  { x: -315, y: 4.5, z: 465, halfWidth: 12.2, bankAngle: 0.10, section: 'bone_pass' },

  // 4. Geyser Vault (steep ice ramp launching +X over glowing sapphire cryo-rift!)
  { x: -175, y: 5.5, z: 535, halfWidth: 14.8, bankAngle: 0, section: 'the_jump' },
  { x: -68, y: 20.0, z: 535, halfWidth: 15.5, bankAngle: 0, section: 'the_jump' },
  { x: 35, y: 12.5, z: 535, halfWidth: 17.0, bankAngle: 0, section: 'the_jump' },
  { x: 148, y: 3.0, z: 535, halfWidth: 18.8, bankAngle: 0, section: 'the_jump' },

  // 5. Frostline Run (blinding drift exit & straightaway straight under the Great Red Spot!)
  { x: 242, y: 1.5, z: 432, halfWidth: 16.5, bankAngle: -0.18, section: 'earthrise_straight' },
  { x: 182, y: 0.5, z: 298, halfWidth: 16.8, bankAngle: -0.12, section: 'earthrise_straight' },
  { x: 32, y: 0, z: 228, halfWidth: 17.5, bankAngle: -0.02, section: 'earthrise_straight' },
  { x: 0, y: 0, z: 140, halfWidth: 17.5, bankAngle: 0, section: 'earthrise_straight' },
] as const;

const MDX_POINTS: readonly ControlPoint[] = [
  // 1. Canyon Floor Start (narrow stratified valley heading -Z into the mirror water crossing!)
  { x: 0, y: 0, z: 0, halfWidth: 15.2, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 0, y: 0, z: -68, halfWidth: 15.2, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 0, y: -0.34, z: -116, halfWidth: 16.2, bankAngle: 0, section: 'scrap_colony_start' }, // Shallow mirror stream crossing
  { x: 0, y: 0, z: -164, halfWidth: 15.2, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 24, y: 1.5, z: -278, halfWidth: 14.6, bankAngle: -0.06, section: 'scrap_colony_start' },

  // 2. Redwall Bowl (sweeping high-banked sandstone canyon curve carved through rust cliffs)
  { x: 138, y: 5.5, z: -406, halfWidth: 14.8, bankAngle: -0.25, section: 'crater_bowl' },
  { x: 318, y: 10.5, z: -444, halfWidth: 15.2, bankAngle: -0.31, section: 'crater_bowl' },
  { x: 488, y: 8.5, z: -340, halfWidth: 14.8, bankAngle: -0.27, section: 'crater_bowl' },
  { x: 546, y: 3.0, z: -155, halfWidth: 13.5, bankAngle: -0.18, section: 'crater_bowl' },

  // 3. Rust Gorge (tight narrow valley slot canyon S-bends between towering layered cliffs)
  { x: 466, y: 1.5, z: 14, halfWidth: 10.2, bankAngle: 0.08, section: 'bone_pass' },
  { x: 334, y: 3.5, z: 118, halfWidth: 9.8, bankAngle: 0.14, section: 'bone_pass' },
  { x: 428, y: 5.0, z: 278, halfWidth: 9.8, bankAngle: -0.15, section: 'bone_pass' },
  { x: 304, y: 3.0, z: 428, halfWidth: 11.2, bankAngle: -0.08, section: 'bone_pass' },

  // 4. Devil's Gap (climbs dry rock ramp heading -X over eroded canyon chasm)
  { x: 175, y: 4.5, z: 505, halfWidth: 13.8, bankAngle: 0, section: 'the_jump' },
  { x: 78, y: 15.5, z: 505, halfWidth: 14.2, bankAngle: 0, section: 'the_jump' }, // Launch lip
  { x: -16, y: 10.0, z: 505, halfWidth: 15.5, bankAngle: 0, section: 'the_jump' }, // Canyon chasm airspace
  { x: -115, y: 2.5, z: 505, halfWidth: 16.5, bankAngle: 0, section: 'the_jump' }, // Broad dusty landing apron

  // 5. Sunscorch Run (fast valley return straight into backlit red flags & golden haze)
  { x: -190, y: 1.0, z: 440, halfWidth: 14.8, bankAngle: -0.15, section: 'earthrise_straight' },
  { x: -135, y: 0.2, z: 320, halfWidth: 14.8, bankAngle: -0.11, section: 'earthrise_straight' },
  { x: -20, y: 0, z: 238, halfWidth: 15.2, bankAngle: -0.02, section: 'earthrise_straight' },
  { x: 0, y: 0, z: 132, halfWidth: 15.2, bankAngle: 0, section: 'earthrise_straight' },
] as const;

export const SECTION_LABELS: Record<TrackSectionId, string> = {
  scrap_colony_start: 'SCRAP COLONY START',
  crater_bowl: 'CRATER BOWL',
  bone_pass: 'BONE PASS',
  the_jump: 'THE JUMP',
  earthrise_straight: 'EARTHRISE STRAIGHT',
};

export const EARTH_DIRECTION: Vec3 = { x: 0, y: 0.145, z: -0.989 };

export const FRONTIER_POINTS: readonly ControlPoint[] = [
  // 1. Alkali Oasis Start (wide cracked salt-flat straight heading -Z through mirror water crossing & Canyon Arch #1!)
  { x: 0, y: 0, z: 0, halfWidth: 16.5, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 0, y: 0, z: -68, halfWidth: 16.5, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 0, y: -0.36, z: -118, halfWidth: 17.8, bankAngle: 0, section: 'scrap_colony_start' }, // Alkali Oasis mirror stream
  { x: 0, y: 0, z: -168, halfWidth: 16.5, bankAngle: 0, section: 'scrap_colony_start' },
  { x: 18, y: 1.5, z: -305, halfWidth: 16.2, bankAngle: -0.05, section: 'scrap_colony_start' },
  { x: 82, y: 4.5, z: -495, halfWidth: 16.8, bankAngle: -0.14, section: 'scrap_colony_start' },

  // 2. Refinery Bowl (sweeping high-banked northern desert amphitheater orbiting the colossal Burning Refinery!)
  { x: 245, y: 11.5, z: -655, halfWidth: 18.2, bankAngle: -0.28, section: 'crater_bowl' },
  { x: 485, y: 18.5, z: -715, halfWidth: 18.8, bankAngle: -0.35, section: 'crater_bowl' },
  { x: 725, y: 17.0, z: -610, halfWidth: 18.2, bankAngle: -0.32, section: 'crater_bowl' },
  { x: 855, y: 11.0, z: -405, halfWidth: 17.2, bankAngle: -0.25, section: 'crater_bowl' },
  { x: 825, y: 6.5, z: -185, halfWidth: 16.2, bankAngle: -0.18, section: 'crater_bowl' },
  { x: 695, y: 4.8, z: 5, halfWidth: 15.8, bankAngle: -0.08, section: 'crater_bowl' },

  // 3. Interior Bunker Tunnel -> Black Canyon -> Iron Graveyard!
  { x: 565, y: 3.2, z: 145, halfWidth: 11.4, bankAngle: 0.08, section: 'bone_pass' }, // Bunker portal entry
  { x: 505, y: 4.5, z: 295, halfWidth: 11.2, bankAngle: 0.04, section: 'bone_pass' }, // Interior bunker skylight run
  { x: 525, y: 5.0, z: 455, halfWidth: 11.2, bankAngle: -0.05, section: 'bone_pass' }, // Bunker exit into gorge
  { x: 655, y: 6.8, z: 580, halfWidth: 12.6, bankAngle: -0.14, section: 'bone_pass' }, // Black Canyon under Bridge Ruin
  { x: 750, y: 9.0, z: 735, halfWidth: 13.4, bankAngle: -0.20, section: 'bone_pass' }, // Iron Graveyard outer bend
  { x: 590, y: 7.4, z: 860, halfWidth: 13.8, bankAngle: -0.22, section: 'bone_pass' }, // Container yard sweep
  { x: 375, y: 5.8, z: 830, halfWidth: 14.2, bankAngle: -0.10, section: 'bone_pass' },

  // 4. Scrapyard Leap (massive launch -X past Giant Scrapyard Tower & glowing amber beacon!)
  { x: 205, y: 7.5, z: 755, halfWidth: 15.2, bankAngle: 0, section: 'the_jump' },
  { x: 82, y: 24.0, z: 755, halfWidth: 15.8, bankAngle: 0, section: 'the_jump' }, // High launch lip
  { x: -30, y: 14.5, z: 755, halfWidth: 17.5, bankAngle: 0, section: 'the_jump' }, // Ravine airspace
  { x: -162, y: 3.5, z: 755, halfWidth: 19.2, bankAngle: 0, section: 'the_jump' }, // Broad landing bowl

  // 5. Scarred Dunes Run (blistering extended dune sprint past buried tanker & radar dish back to Alkali Oasis!)
  { x: -375, y: 5.0, z: 735, halfWidth: 17.8, bankAngle: -0.20, section: 'earthrise_straight' },
  { x: -615, y: 11.5, z: 575, halfWidth: 18.0, bankAngle: -0.28, section: 'earthrise_straight' },
  { x: -665, y: 13.5, z: 325, halfWidth: 17.5, bankAngle: -0.22, section: 'earthrise_straight' },
  { x: -535, y: 8.0, z: 95, halfWidth: 17.0, bankAngle: -0.14, section: 'earthrise_straight' },
  { x: -315, y: 3.2, z: 135, halfWidth: 16.8, bankAngle: 0.12, section: 'earthrise_straight' },
  { x: -135, y: 1.0, z: 245, halfWidth: 17.0, bankAngle: 0.04, section: 'earthrise_straight' },
  { x: 0, y: 0, z: 195, halfWidth: 16.5, bankAngle: 0, section: 'earthrise_straight' },
  { x: 0, y: 0, z: 105, halfWidth: 16.5, bankAngle: 0, section: 'earthrise_straight' },
] as const;

const TRACK_MAP_CONFIGS: Record<MapId, TrackMapConfig> = {
  crater_circuit: {
    id: 'crater_circuit',
    environment: 'lunar',
    name: 'CRATER CIRCUIT',
    controlPoints: CRATER_CIRCUIT_POINTS,
    sectionLabels: SECTION_LABELS,
    craterCenter: { x: 300, y: -12, z: -200 },
    craters: [
      { x: 300, z: -200, radius: 215, depth: 26, rimHeight: 11.5, erosionPhase: 0.4, erosionFreq: 7 },
      { x: -165, z: -135, radius: 74, depth: 12.5, rimHeight: 6.2, erosionPhase: 1.2, erosionFreq: 6 },
      { x: 180, z: 265, radius: 66, depth: 11.5, rimHeight: 5.4, erosionPhase: 2.3, erosionFreq: 5 },
      { x: -250, z: 165, radius: 96, depth: 16, rimHeight: 7.5, erosionPhase: 0.9, erosionFreq: 8 },
      { x: -320, z: -310, radius: 115, depth: 19, rimHeight: 9.2, erosionPhase: 3.1, erosionFreq: 7 },
      { x: 645, z: -55, radius: 82, depth: 14, rimHeight: 6.8, erosionPhase: 4.0, erosionFreq: 6 },
      { x: 660, z: -480, radius: 108, depth: 17.5, rimHeight: 8.6, erosionPhase: 1.7, erosionFreq: 8 },
      { x: 110, z: -610, radius: 92, depth: 15, rimHeight: 7.0, erosionPhase: 2.8, erosionFreq: 6 },
      { x: 610, z: 325, radius: 98, depth: 16, rimHeight: 7.8, erosionPhase: 5.1, erosionFreq: 7 },
      { x: 40, z: 665, radius: 88, depth: 14.5, rimHeight: 7.2, erosionPhase: 0.3, erosionFreq: 5 },
      { x: -345, z: 545, radius: 102, depth: 17, rimHeight: 8.1, erosionPhase: 3.9, erosionFreq: 7 },
      { x: 155, z: 75, radius: 44, depth: 7.5, rimHeight: 3.6, erosionPhase: 2.0, erosionFreq: 5 },
      { x: -125, z: -325, radius: 52, depth: 8.8, rimHeight: 4.4, erosionPhase: 4.6, erosionFreq: 6 },
      { x: 465, z: 510, radius: 68, depth: 11.2, rimHeight: 5.1, erosionPhase: 1.5, erosionFreq: 6 },
      { x: -510, z: 25, radius: 118, depth: 20, rimHeight: 9.6, erosionPhase: 0.7, erosionFreq: 8 },
    ],
    basaltPockets: [
      [-68, -88, 52],
      [78, -145, 58],
      [-58, -240, 62],
      [-74, 210, 56],
      [82, 165, 48],
    ],
    sunOffset: { x: 210, y: 50, z: -145 },
    boostSpots: [
      { frac: 0.14, laneFrac: 0.0 },
      { frac: 0.32, laneFrac: 0.56 },
      { frac: 0.52, laneFrac: -0.35 },
      { frac: 0.69, laneFrac: 0.0 },
      { frac: 0.84, laneFrac: -0.42 },
      { frac: 0.92, laneFrac: 0.42 },
    ],
    dustDevilSeeds: [
      [-156, -270, 0.85, 1.32, 22, -12, 0.16, 0.7],
      [215, -320, 0.78, 1.22, -24, 14, 0.13, 2.5],
      [355, 175, 1.05, 1.38, 18, -22, 0.16, 4.1],
      [-380, 120, 1.15, 1.48, 28, -16, 0.11, 5.4],
    ],
    palette: {
      highlandHex: 0x887f70,
      basaltHex: 0x161418,
      ejectaHex: 0xcabca5,
      cliffHex: 0x282320,
      colonyDustHex: 0x825e3f,
      roadEdgeHex: 0x9a8f7e,
      solarShadowHex: 0x162236,
      sodiumBounceHex: 0xd48a34,
      roadMatHex: 0xa39784,
      sunColorHex: 0xfff4df,
      sunIntensity: 4.05,
      earthRimHex: 0x6ca4ec,
      earthRimIntensity: 0.72,
      boostPrimaryHex: 0xf2c200,
      boostSecondaryHex: 0xf2c200,
      boostPadRgbA: [0.95, 0.35, 0.06],
      boostPadRgbB: [1.0, 0.88, 0.22],
      dustLitHex: 0xe6d3b2,
      dustShadowHex: 0x3a2f27,
      dustBankLitRgb: [0.84, 0.72, 0.52],
      dustBankShadowRgb: [0.18, 0.14, 0.12],
      godRayRgbA: [0.95, 0.68, 0.32],
      godRayRgbB: [1.0, 0.91, 0.70],
      skyTintRgb: [0.048, 0.068, 0.115],
    },
    accentHex: '#C75B21',
    secondaryHex: '#F2C200',
  },
  mare_canyon: {
    id: 'mare_canyon',
    environment: 'lunar',
    name: 'MARE CANYON',
    controlPoints: MARE_CANYON_POINTS,
    sectionLabels: {
      scrap_colony_start: 'IRON GATE START',
      crater_bowl: 'OBSIDIAN BASIN',
      bone_pass: 'OXIDE NARROWS',
      the_jump: 'ABYSS LEAP',
      earthrise_straight: 'TERMINATOR RUN',
    },
    craterCenter: { x: -315, y: -16, z: -200 },
    craters: [
      { x: -315, z: -200, radius: 225, depth: 30, rimHeight: 13.5, erosionPhase: 1.1, erosionFreq: 8 },
      { x: 185, z: -135, radius: 88, depth: 15, rimHeight: 7.4, erosionPhase: 0.6, erosionFreq: 6 },
      { x: -165, z: 255, radius: 74, depth: 13.5, rimHeight: 6.2, erosionPhase: 2.1, erosionFreq: 7 },
      { x: 265, z: 165, radius: 102, depth: 17, rimHeight: 8.1, erosionPhase: 3.3, erosionFreq: 6 },
      { x: 315, z: -340, radius: 118, depth: 20, rimHeight: 9.8, erosionPhase: 2.5, erosionFreq: 7 },
      { x: -690, z: -40, radius: 92, depth: 16, rimHeight: 7.6, erosionPhase: 4.1, erosionFreq: 6 },
      { x: -690, z: -490, radius: 116, depth: 19, rimHeight: 9.2, erosionPhase: 1.4, erosionFreq: 8 },
      { x: -135, z: -635, radius: 98, depth: 16.5, rimHeight: 7.8, erosionPhase: 3.8, erosionFreq: 7 },
      { x: -640, z: 335, radius: 104, depth: 18, rimHeight: 8.4, erosionPhase: 5.0, erosionFreq: 6 },
      { x: -20, z: 685, radius: 92, depth: 15, rimHeight: 7.2, erosionPhase: 0.9, erosionFreq: 5 },
      { x: 365, z: 545, radius: 106, depth: 18.5, rimHeight: 8.9, erosionPhase: 4.4, erosionFreq: 7 },
      { x: -155, z: 55, radius: 46, depth: 8.5, rimHeight: 4.1, erosionPhase: 1.8, erosionFreq: 6 },
      { x: 145, z: -325, radius: 56, depth: 9.8, rimHeight: 4.8, erosionPhase: 3.0, erosionFreq: 5 },
      { x: 475, z: 35, radius: 122, depth: 21, rimHeight: 10.2, erosionPhase: 0.4, erosionFreq: 8 },
    ],
    basaltPockets: [
      [78, -92, 58],
      [-76, -155, 62],
      [64, -255, 68],
      [84, 215, 58],
      [-86, 175, 56],
      [-310, 40, 88],
    ],
    sunOffset: { x: -225, y: 38, z: -110 },
    boostSpots: [
      { frac: 0.13, laneFrac: 0.0 },
      { frac: 0.28, laneFrac: -0.52 },
      { frac: 0.47, laneFrac: 0.35 },
      { frac: 0.63, laneFrac: 0.0 },
      { frac: 0.78, laneFrac: 0.38 },
      { frac: 0.90, laneFrac: -0.35 },
    ],
    dustDevilSeeds: [
      [190, -290, 0.95, 1.38, -22, 14, 0.17, 1.1],
      [-235, -310, 0.85, 1.28, 24, -12, 0.14, 2.9],
      [-375, 185, 1.10, 1.46, -18, 22, 0.15, 4.3],
      [395, 145, 1.18, 1.52, -26, 18, 0.12, 5.7],
    ],
    palette: {
      highlandHex: 0x5c463c,
      basaltHex: 0x0d0c13,
      ejectaHex: 0xb68d70,
      cliffHex: 0x3b1f15,
      colonyDustHex: 0x9c4d24,
      roadEdgeHex: 0x7b5d49,
      solarShadowHex: 0x10182d,
      sodiumBounceHex: 0xe66826,
      roadMatHex: 0x877060,
      sunColorHex: 0xffd2a0,
      sunIntensity: 4.35,
      earthRimHex: 0x3a8cff,
      earthRimIntensity: 0.92,
      boostPrimaryHex: 0xff9e2c,
      boostSecondaryHex: 0xe05a2b,
      boostPadRgbA: [0.92, 0.18, 0.05],
      boostPadRgbB: [1.0, 0.68, 0.18],
      dustLitHex: 0xdba074,
      dustShadowHex: 0x2b1812,
      dustBankLitRgb: [0.82, 0.48, 0.28],
      dustBankShadowRgb: [0.16, 0.09, 0.08],
      godRayRgbA: [0.98, 0.42, 0.16],
      godRayRgbB: [1.0, 0.78, 0.46],
      skyTintRgb: [0.068, 0.044, 0.088],
    },
    accentHex: '#E05A2B',
    secondaryHex: '#FF9E2C',
  },
  tycho_ridge: {
    id: 'tycho_ridge',
    environment: 'lunar',
    name: 'TYCHO RIDGE',
    controlPoints: TYCHO_RIDGE_POINTS,
    sectionLabels: {
      scrap_colony_start: 'HIGHLAND PAD',
      crater_bowl: 'APOLLO BOWL',
      bone_pass: 'EJECTA SPINE',
      the_jump: 'CRATER VAULT',
      earthrise_straight: 'BLUE HORIZON',
    },
    craterCenter: { x: 320, y: -6, z: -210 },
    craters: [
      { x: 320, z: -210, radius: 205, depth: 24, rimHeight: 12.0, erosionPhase: 2.0, erosionFreq: 6 },
      { x: -180, z: -155, radius: 82, depth: 14, rimHeight: 7.2, erosionPhase: 0.4, erosionFreq: 7 },
      { x: 175, z: 280, radius: 72, depth: 13, rimHeight: 6.5, erosionPhase: 3.1, erosionFreq: 6 },
      { x: -295, z: 145, radius: 108, depth: 18, rimHeight: 9.0, erosionPhase: 1.7, erosionFreq: 8 },
      { x: -340, z: -340, radius: 124, depth: 21, rimHeight: 10.6, erosionPhase: 4.0, erosionFreq: 7 },
      { x: 675, z: -40, radius: 94, depth: 16, rimHeight: 8.2, erosionPhase: 2.8, erosionFreq: 6 },
      { x: 685, z: -495, radius: 112, depth: 19, rimHeight: 9.6, erosionPhase: 0.7, erosionFreq: 8 },
      { x: 115, z: -635, radius: 96, depth: 16, rimHeight: 8.0, erosionPhase: 1.5, erosionFreq: 6 },
      { x: 645, z: 345, radius: 102, depth: 17, rimHeight: 8.6, erosionPhase: 4.6, erosionFreq: 7 },
      { x: 20, z: 695, radius: 96, depth: 16.5, rimHeight: 8.4, erosionPhase: 3.4, erosionFreq: 6 },
      { x: -395, z: 555, radius: 114, depth: 19, rimHeight: 9.5, erosionPhase: 1.0, erosionFreq: 7 },
      { x: -135, z: -345, radius: 58, depth: 10, rimHeight: 5.0, erosionPhase: 2.4, erosionFreq: 5 },
      { x: -535, z: 15, radius: 128, depth: 22, rimHeight: 11.2, erosionPhase: 5.2, erosionFreq: 8 },
    ],
    basaltPockets: [
      [-72, -94, 44],
      [82, -150, 48],
      [-64, -245, 50],
      [-78, 210, 46],
    ],
    sunOffset: { x: 165, y: 92, z: -195 },
    boostSpots: [
      { frac: 0.12, laneFrac: 0.0 },
      { frac: 0.30, laneFrac: 0.45 },
      { frac: 0.50, laneFrac: -0.32 },
      { frac: 0.65, laneFrac: 0.0 },
      { frac: 0.80, laneFrac: -0.36 },
      { frac: 0.91, laneFrac: 0.36 },
    ],
    dustDevilSeeds: [
      [-175, -280, 0.80, 1.25, 22, -10, 0.15, 0.3],
      [230, -340, 0.72, 1.18, -20, 12, 0.12, 2.2],
      [345, 190, 0.92, 1.32, 16, -20, 0.14, 3.8],
      [-410, 110, 1.08, 1.44, 26, -14, 0.11, 5.1],
    ],
    palette: {
      highlandHex: 0xa8aeb5,
      basaltHex: 0x18202c,
      ejectaHex: 0xe6edf5,
      cliffHex: 0x2d333d,
      colonyDustHex: 0x7b8896,
      roadEdgeHex: 0xc2cbd4,
      solarShadowHex: 0x0c1a30,
      sodiumBounceHex: 0x8eb8e8,
      roadMatHex: 0xb5bcc4,
      sunColorHex: 0xf2f7ff,
      sunIntensity: 4.15,
      earthRimHex: 0x84cbff,
      earthRimIntensity: 0.95,
      boostPrimaryHex: 0x7cc4fa,
      boostSecondaryHex: 0xf2c200,
      boostPadRgbA: [0.16, 0.58, 1.0],
      boostPadRgbB: [0.95, 0.90, 0.30],
      dustLitHex: 0xdce6f2,
      dustShadowHex: 0x24303e,
      dustBankLitRgb: [0.76, 0.84, 0.95],
      dustBankShadowRgb: [0.14, 0.19, 0.27],
      godRayRgbA: [0.56, 0.80, 1.0],
      godRayRgbB: [0.94, 0.97, 1.0],
      skyTintRgb: [0.044, 0.082, 0.148],
    },
    accentHex: '#7CC4FA',
    secondaryHex: '#F2C200',
  },
  mars_dustbowl: {
    id: 'mars_dustbowl',
    environment: 'mars',
    name: 'RED DUSTBOWL',
    controlPoints: MARS_DUSTBOWL_POINTS,
    sectionLabels: {
      scrap_colony_start: 'ARESTOWN START',
      crater_bowl: 'OLYMPUS BOWL',
      bone_pass: 'RUST NARROWS',
      the_jump: 'VALLES LEAP',
      earthrise_straight: 'DUSTSTORM STRAIGHT',
    },
    craterCenter: { x: 345, y: -14, z: -195 },
    craters: [
      { x: 345, z: -195, radius: 225, depth: 28, rimHeight: 15.0, erosionPhase: 0.9, erosionFreq: 6 },
      { x: -185, z: -145, radius: 88, depth: 15, rimHeight: 9.0, erosionPhase: 1.8, erosionFreq: 5 },
      { x: 190, z: 290, radius: 74, depth: 13, rimHeight: 8.2, erosionPhase: 2.7, erosionFreq: 6 },
      { x: -290, z: 165, radius: 112, depth: 18, rimHeight: 11.0, erosionPhase: 0.5, erosionFreq: 7 },
      { x: -350, z: -340, radius: 128, depth: 22, rimHeight: 13.5, erosionPhase: 3.4, erosionFreq: 6 },
      { x: 715, z: -30, radius: 102, depth: 17, rimHeight: 10.5, erosionPhase: 4.1, erosionFreq: 5 },
      { x: 720, z: -510, radius: 120, depth: 20, rimHeight: 12.2, erosionPhase: 1.3, erosionFreq: 7 },
      { x: 125, z: -655, radius: 104, depth: 17, rimHeight: 10.0, erosionPhase: 2.9, erosionFreq: 6 },
      { x: 675, z: 365, radius: 112, depth: 19, rimHeight: 11.8, erosionPhase: 4.8, erosionFreq: 6 },
      { x: 30, z: 720, radius: 98, depth: 16, rimHeight: 9.6, erosionPhase: 0.2, erosionFreq: 5 },
      { x: -410, z: 575, radius: 118, depth: 20, rimHeight: 12.0, erosionPhase: 3.7, erosionFreq: 7 },
      { x: -555, z: 20, radius: 135, depth: 23, rimHeight: 13.8, erosionPhase: 5.0, erosionFreq: 6 },
    ],
    basaltPockets: [
      [-76, -96, 56],
      [86, -158, 62],
      [-64, -252, 64],
      [-82, 225, 58],
      [94, 180, 52],
    ],
    sunOffset: { x: -185, y: 68, z: -185 },
    boostSpots: [
      { frac: 0.12, laneFrac: 0.0 },
      { frac: 0.29, laneFrac: 0.50 },
      { frac: 0.49, laneFrac: -0.34 },
      { frac: 0.65, laneFrac: 0.0 },
      { frac: 0.80, laneFrac: -0.38 },
      { frac: 0.91, laneFrac: 0.38 },
    ],
    dustDevilSeeds: [
      [-170, -280, 1.15, 1.55, 28, -16, 0.22, 0.5],
      [250, -330, 1.05, 1.48, -32, 18, 0.19, 2.1],
      [375, 195, 1.28, 1.68, 22, -28, 0.21, 3.6],
      [-415, 125, 1.32, 1.72, 34, -20, 0.17, 5.2],
    ],
    palette: {
      highlandHex: 0xb86238,
      basaltHex: 0x472115,
      ejectaHex: 0xdf9968,
      cliffHex: 0x6b2c16,
      colonyDustHex: 0xc9733c,
      roadEdgeHex: 0xc98454,
      solarShadowHex: 0x4a1d12,
      sodiumBounceHex: 0xf08c46,
      roadMatHex: 0xc27b4e,
      sunColorHex: 0xffd6a6,
      sunIntensity: 3.9,
      earthRimHex: 0xe89058,
      earthRimIntensity: 0.62,
      boostPrimaryHex: 0x32d2f2,
      boostSecondaryHex: 0xf2c200,
      boostPadRgbA: [0.08, 0.66, 0.95],
      boostPadRgbB: [0.95, 0.92, 0.35],
      dustLitHex: 0xe6955d,
      dustShadowHex: 0x5c2614,
      dustBankLitRgb: [0.88, 0.52, 0.30],
      dustBankShadowRgb: [0.32, 0.14, 0.09],
      godRayRgbA: [0.98, 0.52, 0.22],
      godRayRgbB: [1.0, 0.84, 0.58],
      skyTintRgb: [0.58, 0.28, 0.14],
    },
    fogHex: 0x9e5633,
    fogDensity: 0.00056,
    hemiSkyHex: 0xffb37d,
    hemiGroundHex: 0x522110,
    hemiIntensity: 0.78,
    wispColorHex: 0xd47e49,
    wispOpacity: 0.22,
    rockColorHex: 0xbc6c42,
    terrainRoughness: 0.96,
    terrainMetalness: 0.02,
    terrainEnvIntensity: 0.14,
    mtnBaseRgb: [0.16, 0.06, 0.03],
    mtnCrestRgb: [0.68, 0.34, 0.18],
    horizonLabel: 'PHOBOS',
    accentHex: '#E86A33',
    secondaryHex: '#32D2F2',
  },
  europa_ice: {
    id: 'europa_ice',
    environment: 'europa',
    name: 'EUROPA RIFT',
    controlPoints: EUROPA_ICE_POINTS,
    sectionLabels: {
      scrap_colony_start: 'ICEBASE START',
      crater_bowl: 'JOVIAN BOWL',
      bone_pass: 'CRYO FISSURE',
      the_jump: 'GEYSER VAULT',
      earthrise_straight: 'FROSTLINE RUN',
    },
    craterCenter: { x: -325, y: -12, z: -195 },
    craters: [
      { x: -325, z: -195, radius: 210, depth: 22, rimHeight: 11.5, erosionPhase: 1.6, erosionFreq: 7 },
      { x: 180, z: -140, radius: 84, depth: 12, rimHeight: 7.0, erosionPhase: 0.8, erosionFreq: 6 },
      { x: -175, z: 265, radius: 72, depth: 11, rimHeight: 6.4, erosionPhase: 2.4, erosionFreq: 5 },
      { x: 275, z: 165, radius: 98, depth: 15, rimHeight: 8.4, erosionPhase: 3.1, erosionFreq: 7 },
      { x: 335, z: -335, radius: 116, depth: 18, rimHeight: 9.8, erosionPhase: 1.9, erosionFreq: 6 },
      { x: -690, z: -35, radius: 92, depth: 14, rimHeight: 8.0, erosionPhase: 4.2, erosionFreq: 7 },
      { x: -695, z: -495, radius: 114, depth: 17, rimHeight: 9.4, erosionPhase: 0.7, erosionFreq: 8 },
      { x: -135, z: -635, radius: 96, depth: 14, rimHeight: 7.8, erosionPhase: 3.5, erosionFreq: 6 },
      { x: -645, z: 345, radius: 104, depth: 16, rimHeight: 8.6, erosionPhase: 4.9, erosionFreq: 7 },
      { x: -20, z: 695, radius: 92, depth: 14, rimHeight: 7.4, erosionPhase: 1.2, erosionFreq: 5 },
      { x: 375, z: 545, radius: 108, depth: 16, rimHeight: 9.0, erosionPhase: 3.9, erosionFreq: 6 },
      { x: 495, z: 30, radius: 124, depth: 19, rimHeight: 10.6, erosionPhase: 0.4, erosionFreq: 8 },
    ],
    basaltPockets: [
      [78, -94, 56],
      [-74, -155, 62],
      [66, -245, 62],
      [82, 215, 58],
      [-86, 178, 54],
      [-315, 35, 86],
    ],
    sunOffset: { x: 205, y: 62, z: -155 },
    boostSpots: [
      { frac: 0.13, laneFrac: 0.0 },
      { frac: 0.28, laneFrac: -0.48 },
      { frac: 0.48, laneFrac: 0.34 },
      { frac: 0.64, laneFrac: 0.0 },
      { frac: 0.79, laneFrac: 0.36 },
      { frac: 0.90, laneFrac: -0.34 },
    ],
    dustDevilSeeds: [
      [185, -275, 0.92, 1.48, -20, 12, 0.15, 0.9],
      [-235, -310, 0.85, 1.40, 22, -10, 0.13, 2.7],
      [-375, 185, 1.05, 1.62, -16, 18, 0.16, 4.1],
      [395, 145, 1.12, 1.66, -24, 14, 0.12, 5.4],
    ],
    palette: {
      highlandHex: 0xc2e2f8,
      basaltHex: 0x1e4c78,
      ejectaHex: 0xf0f8ff,
      cliffHex: 0x703e2c,
      colonyDustHex: 0x7ab4db,
      roadEdgeHex: 0xd4ecfc,
      solarShadowHex: 0x0b2547,
      sodiumBounceHex: 0x5ab2ee,
      roadMatHex: 0xbdd9ed,
      sunColorHex: 0xeaf6ff,
      sunIntensity: 3.85,
      earthRimHex: 0xf2b26b,
      earthRimIntensity: 0.72,
      boostPrimaryHex: 0x38bdf8,
      boostSecondaryHex: 0xe6f4ff,
      boostPadRgbA: [0.12, 0.56, 0.92],
      boostPadRgbB: [0.76, 0.94, 1.0],
      dustLitHex: 0xd8f0ff,
      dustShadowHex: 0x1c3f63,
      dustBankLitRgb: [0.76, 0.90, 1.0],
      dustBankShadowRgb: [0.09, 0.22, 0.36],
      godRayRgbA: [0.28, 0.72, 1.0],
      godRayRgbB: [0.92, 0.98, 1.0],
      skyTintRgb: [0.05, 0.12, 0.24],
    },
    fogHex: 0x0b1f38,
    fogDensity: 0.00034,
    hemiSkyHex: 0xa2dcff,
    hemiGroundHex: 0x153554,
    hemiIntensity: 0.56,
    wispColorHex: 0xcbe8ff,
    wispOpacity: 0.17,
    rockColorHex: 0x8cc6e8,
    terrainRoughness: 0.42,
    terrainMetalness: 0.14,
    terrainEnvIntensity: 0.58,
    mtnBaseRgb: [0.06, 0.12, 0.22],
    mtnCrestRgb: [0.58, 0.78, 0.94],
    horizonLabel: 'JUPITER',
    accentHex: '#38BDF8',
    secondaryHex: '#D4ECFC',
  },
  mdx: {
    id: 'mdx',
    environment: 'mdx',
    name: 'CANYON APEX CIRCUIT',
    controlPoints: MDX_POINTS,
    sectionLabels: {
      scrap_colony_start: 'GANTRY STRAIGHT',
      crater_bowl: 'APEX HAIRPIN',
      bone_pass: 'DUST DEVIL RIDGE',
      the_jump: 'CANYON S-BENDS',
      earthrise_straight: 'CLIFFSIDE SWEEP',
    },
    craterCenter: { x: 280, y: -12, z: -200 },
    craters: [
      { x: 280, z: -200, radius: 195, depth: 26, rimHeight: 16.0, erosionPhase: 0.6, erosionFreq: 6 },
      { x: -185, z: -140, radius: 92, depth: 15, rimHeight: 11.5, erosionPhase: 1.4, erosionFreq: 5 },
      { x: 190, z: 270, radius: 78, depth: 14, rimHeight: 10.2, erosionPhase: 2.3, erosionFreq: 7 },
      { x: -270, z: 165, radius: 112, depth: 20, rimHeight: 14.5, erosionPhase: 0.8, erosionFreq: 6 },
      { x: -340, z: -320, radius: 128, depth: 22, rimHeight: 16.0, erosionPhase: 3.1, erosionFreq: 6 },
      { x: 660, z: -45, radius: 96, depth: 18, rimHeight: 13.5, erosionPhase: 4.0, erosionFreq: 5 },
      { x: 680, z: -480, radius: 124, depth: 22, rimHeight: 15.8, erosionPhase: 1.5, erosionFreq: 7 },
      { x: 115, z: -620, radius: 102, depth: 18, rimHeight: 13.2, erosionPhase: 2.7, erosionFreq: 6 },
      { x: 625, z: 335, radius: 108, depth: 19, rimHeight: 14.0, erosionPhase: 4.8, erosionFreq: 6 },
      { x: 40, z: 685, radius: 96, depth: 17, rimHeight: 12.2, erosionPhase: 0.2, erosionFreq: 5 },
      { x: -365, z: 545, radius: 114, depth: 20, rimHeight: 14.8, erosionPhase: 3.8, erosionFreq: 7 },
      { x: -520, z: 25, radius: 132, depth: 24, rimHeight: 17.2, erosionPhase: 5.0, erosionFreq: 6 },
    ],
    basaltPockets: [
      [-64, -96, 48],
      [74, -148, 52],
      [-58, -238, 56],
      [-76, 205, 50],
    ],
    // Low golden-hour sun ahead-right down the canyon break: long soft shadows + glowing backlit red flags!
    sunOffset: { x: 142, y: 54, z: -255 },
    boostSpots: [
      { frac: 0.16, laneFrac: 0.0 },
      { frac: 0.33, laneFrac: 0.45 },
      { frac: 0.52, laneFrac: -0.32 },
      { frac: 0.68, laneFrac: 0.0 },
      { frac: 0.83, laneFrac: -0.38 },
      { frac: 0.92, laneFrac: 0.36 },
    ],
    dustDevilSeeds: [
      [-120, -250, 0.9, 1.45, 18, -10, 0.16, 0.6],
      [220, -320, 0.82, 1.35, -20, 12, 0.14, 2.3],
      [355, 185, 1.05, 1.55, 14, -18, 0.15, 3.9],
      [-355, 130, 1.15, 1.62, 22, -14, 0.12, 5.2],
    ],
    streamCrossing: {
      x: 0,
      z: -116,
      halfLength: 21,
      halfWidth: 30,
      waterY: -0.05,
      bedDepth: 0.30,
    },
    palette: {
      highlandHex: 0xc97b42,
      basaltHex: 0x6b3a22,
      ejectaHex: 0xdca06c,
      cliffHex: 0x8f3f21,
      colonyDustHex: 0xc87439,
      roadEdgeHex: 0xc9834c,
      solarShadowHex: 0x4b2413,
      sodiumBounceHex: 0xe6954f,
      roadMatHex: 0x9b6b47,
      sunColorHex: 0xfff0d4,
      sunIntensity: 2.35,
      earthRimHex: 0x7aaed8,
      earthRimIntensity: 0.32,
      boostPrimaryHex: 0xe88b2e,
      boostSecondaryHex: 0xe03a1e,
      boostPadRgbA: [0.85, 0.24, 0.08],
      boostPadRgbB: [1.0, 0.68, 0.28],
      dustLitHex: 0xd9b892,
      dustShadowHex: 0x62432c,
      dustBankLitRgb: [0.85, 0.72, 0.57],
      dustBankShadowRgb: [0.34, 0.22, 0.14],
      godRayRgbA: [0.98, 0.76, 0.48],
      godRayRgbB: [1.0, 0.93, 0.80],
      skyTintRgb: [0.68, 0.78, 0.88],
    },
    fogHex: 0xd2b89a,
    fogDensity: 0.00050,
    hemiSkyHex: 0x9ac0e6,
    hemiGroundHex: 0x4d2d1a,
    hemiIntensity: 0.34,
    wispColorHex: 0xdab894,
    wispOpacity: 0.10,
    rockColorHex: 0xb05d31,
    terrainRoughness: 0.96,
    terrainMetalness: 0.01,
    terrainEnvIntensity: 0.18,
    mtnBaseRgb: [0.32, 0.14, 0.07],
    mtnCrestRgb: [0.82, 0.49, 0.27],
    horizonLabel: 'SUN',
    accentHex: '#C84B24',
    secondaryHex: '#E03A1E',
  },
  frontier: {
    id: 'frontier',
    environment: 'frontier',
    name: 'THE LAST FRONTIER',
    controlPoints: FRONTIER_POINTS,
    sectionLabels: {
      scrap_colony_start: 'ALKALI OASIS',
      crater_bowl: 'REFINERY BOWL',
      bone_pass: 'BUNKER & CANYON',
      the_jump: 'SCRAPYARD LEAP',
      earthrise_straight: 'SCARRED DUNES',
    },
    craterCenter: { x: 420, y: -10, z: -340 },
    craters: [
      { x: 420, z: -340, radius: 220, depth: 22, rimHeight: 15.0, erosionPhase: 0.4, erosionFreq: 6 },
      { x: -290, z: -260, radius: 120, depth: 17, rimHeight: 12.5, erosionPhase: 1.2, erosionFreq: 5 },
      { x: -340, z: 420, radius: 145, depth: 20, rimHeight: 14.5, erosionPhase: 0.9, erosionFreq: 6 },
      { x: 960, z: -560, radius: 165, depth: 26, rimHeight: 20.0, erosionPhase: 2.1, erosionFreq: 6 },
      { x: 920, z: 540, radius: 150, depth: 24, rimHeight: 18.0, erosionPhase: 4.1, erosionFreq: 5 },
      { x: -780, z: 620, radius: 145, depth: 20, rimHeight: 16.0, erosionPhase: 3.4, erosionFreq: 7 },
      { x: 240, z: -900, radius: 138, depth: 20, rimHeight: 15.5, erosionPhase: 2.8, erosionFreq: 6 },
      { x: 80, z: 980, radius: 128, depth: 19, rimHeight: 14.5, erosionPhase: 0.7, erosionFreq: 5 },
      { x: -860, z: 40, radius: 160, depth: 24, rimHeight: 18.5, erosionPhase: 4.9, erosionFreq: 6 },
      { x: 1010, z: -40, radius: 135, depth: 20, rimHeight: 16.0, erosionPhase: 3.9, erosionFreq: 5 },
      { x: 185, z: 180, radius: 92, depth: 12, rimHeight: 7.5, erosionPhase: 1.9, erosionFreq: 5 },
      { x: 110, z: 485, radius: 74, depth: 10, rimHeight: 6.5, erosionPhase: 2.6, erosionFreq: 6 },
    ],
    basaltPockets: [
      [420, -340, 115],
      [-45, 625, 85],
      [560, 290, 90],
      [-260, -280, 75],
    ],
    // Crisp golden-afternoon sun casting long soft shadows across Refinery, Bunker, Arch & Bridge
    sunOffset: { x: 195, y: 78, z: -265 },
    boostSpots: [
      { frac: 0.08, laneFrac: 0.0 },
      { frac: 0.19, laneFrac: 0.35 },
      { frac: 0.28, laneFrac: -0.35 },
      { frac: 0.39, laneFrac: 0.0 }, // inside Interior Bunker Tunnel!
      { frac: 0.45, laneFrac: 0.0 }, // Bunker exit surge!
      { frac: 0.56, laneFrac: 0.28 },
      { frac: 0.65, laneFrac: 0.0 },
      { frac: 0.77, laneFrac: -0.34 },
      { frac: 0.87, laneFrac: 0.32 },
      { frac: 0.94, laneFrac: 0.0 },
    ],
    dustDevilSeeds: [
      [-185, -390, 1.0, 1.6, 22, -12, 0.14, 0.5],
      [340, -520, 0.95, 1.5, -24, 14, 0.13, 2.1],
      [620, 320, 1.15, 1.65, 16, -18, 0.14, 3.8],
      [-420, 390, 1.22, 1.72, 26, -14, 0.12, 5.0],
      [180, 120, 0.85, 1.38, -14, 16, 0.11, 1.4],
    ],
    streamCrossing: {
      x: 0,
      z: -118,
      halfLength: 24,
      halfWidth: 36,
      waterY: -0.05,
      bedDepth: 0.34,
    },
    tunnelRanges: [
      { startFrac: 0.372, endFrac: 0.448, label: 'SECTOR 04 // BUNKER TUNNEL' },
    ],
    palette: {
      highlandHex: 0xc99c6b,
      basaltHex: 0x5c3e2c,
      ejectaHex: 0xe2c396,
      cliffHex: 0x8f4b2c,
      colonyDustHex: 0xc68a52,
      roadEdgeHex: 0xc29567,
      solarShadowHex: 0x3b2416,
      sodiumBounceHex: 0xe5a55e,
      roadMatHex: 0x544a42,
      sunColorHex: 0xffe8c6,
      sunIntensity: 2.85,
      earthRimHex: 0x7fb2d9,
      earthRimIntensity: 0.48,
      boostPrimaryHex: 0xf29f2e,
      boostSecondaryHex: 0xf2c200,
      boostPadRgbA: [0.92, 0.46, 0.12],
      boostPadRgbB: [0.98, 0.84, 0.24],
      dustLitHex: 0xdcb486,
      dustShadowHex: 0x5c3a24,
      dustBankLitRgb: [0.86, 0.70, 0.52],
      dustBankShadowRgb: [0.34, 0.21, 0.13],
      godRayRgbA: [1.0, 0.74, 0.42],
      godRayRgbB: [1.0, 0.93, 0.78],
      skyTintRgb: [0.68, 0.66, 0.64],
    },
    fogHex: 0xceb08d,
    fogDensity: 0.00084,
    hemiSkyHex: 0x9ab8d8,
    hemiGroundHex: 0x6e482b,
    hemiIntensity: 0.68,
    wispColorHex: 0xd8b288,
    wispOpacity: 0.18,
    rockColorHex: 0x9c5938,
    terrainRoughness: 0.94,
    terrainMetalness: 0.02,
    terrainEnvIntensity: 0.26,
    mtnBaseRgb: [0.24, 0.14, 0.09],
    mtnCrestRgb: [0.76, 0.58, 0.42],
    horizonLabel: 'SUN',
    accentHex: '#D97A36',
    secondaryHex: '#F2C200',
  },
};

export const TRACK_SCALE = 10;
export const TRACK_Y_SCALE = 1.75;
export const TRACK_WIDTH_SCALE = 1.28;
export const DEFAULT_TRACK_SAMPLES = 2400;

export function getTrackMapConfig(mapId: MapId): TrackMapConfig {
  return TRACK_MAP_CONFIGS[mapId] ?? TRACK_MAP_CONFIGS.crater_circuit;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-8) return { x: 0, y: 0, z: -1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function wrapIndex(i: number, n: number): number {
  return ((i % n) + n) % n;
}

export interface LunarCraterDef {
  x: number;
  z: number;
  radius: number;
  depth: number;
  rimHeight: number;
  erosionPhase: number;
  erosionFreq: number;
}

export interface TerrainBiomeSample {
  height: number;
  basalt: number; // 0 = highland bone regolith, 1 = dark mare basalt patch
  ejecta: number; // 0..1 pale ejecta blanket around fresh crater rims
  rimFactor: number; // 0..1 sharp eroded crater wall / rim crest
  roadDist: number;
  trackEdge: number;
}

// Deterministic fast value noise for procedural lunar heightmap & basalt mare patches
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
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sz;
}

function fbm2(x: number, z: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += (noise2(x * freq, z * freq) - 0.5) * 2 * amp;
    freq *= 2.03;
    amp *= 0.48;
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
    freq *= 2.11;
    amp *= 0.45;
  }
  return v;
}

export class CraterCircuit {
  public readonly mapId: MapId;
  public readonly config: TrackMapConfig;
  public readonly sectionLabels: Record<TrackSectionId, string>;
  public readonly samples: TrackSample[];
  public readonly totalLength: number;
  public readonly checkpoints: CheckpointDef[];
  public readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  public readonly elevationStats: { minY: number; maxY: number; rangeY: number };
  public readonly jumpLipIndex: number;
  public readonly jumpLandIndex: number;
  public readonly craterCenter: Vec3;
  public readonly craters: readonly LunarCraterDef[];
  public readonly basaltPockets: ReadonlyArray<[number, number, number]>;
  public readonly terrainCenterX: number;
  public readonly terrainCenterZ: number;
  public readonly worldPlayableRadius: number;
  private readonly sampleGridCellSize = 400;
  private readonly sampleGridMinX: number;
  private readonly sampleGridMinZ: number;
  private readonly sampleGridCols: number;
  private readonly sampleGridRows: number;
  private readonly sampleGridCells: Int32Array[];

  constructor(sampleCount = DEFAULT_TRACK_SAMPLES, mapId: MapId = 'crater_circuit') {
    this.mapId = mapId;
    const baseCfg = getTrackMapConfig(mapId);
    // Scale horizontal world 10x, vertical elevation 1.75x (epic drivable climbs), width 1.28x (clean 230 km/h lanes)
    const scaledBoosts: Array<{ frac: number; laneFrac: number }> = [];
    for (const bs of baseCfg.boostSpots) {
      scaledBoosts.push({ frac: bs.frac, laneFrac: bs.laneFrac });
      const midFrac = (bs.frac + 0.055) % 1;
      if (!baseCfg.boostSpots.some((other) => Math.abs(other.frac - midFrac) < 0.025)) {
        scaledBoosts.push({ frac: midFrac, laneFrac: -bs.laneFrac * 0.6 });
      }
    }
    this.config = {
      ...baseCfg,
      controlPoints: baseCfg.controlPoints.map((cp) => ({
        ...cp,
        x: cp.x * TRACK_SCALE,
        y: cp.y * TRACK_Y_SCALE,
        z: cp.z * TRACK_SCALE,
        halfWidth: Math.min(25, cp.halfWidth * TRACK_WIDTH_SCALE),
      })),
      craterCenter: {
        x: baseCfg.craterCenter.x * TRACK_SCALE,
        y: baseCfg.craterCenter.y * TRACK_Y_SCALE,
        z: baseCfg.craterCenter.z * TRACK_SCALE,
      },
      craters: baseCfg.craters.map((c) => ({
        ...c,
        x: c.x * TRACK_SCALE,
        z: c.z * TRACK_SCALE,
        radius: c.radius * TRACK_SCALE,
        depth: c.depth * TRACK_Y_SCALE,
        rimHeight: c.rimHeight * TRACK_Y_SCALE,
      })),
      basaltPockets: baseCfg.basaltPockets.map(([bx, bz, br]) => [
        bx * TRACK_SCALE,
        bz * TRACK_SCALE,
        br * TRACK_SCALE,
      ]),
      dustDevilSeeds: baseCfg.dustDevilSeeds.map(([x, z, r, h, vx, vz, op, ph]) => [
        x * TRACK_SCALE,
        z * TRACK_SCALE,
        r * 2.2,
        h * 2.2,
        vx * 1.8,
        vz * 1.8,
        op,
        ph,
      ]),
      boostSpots: scaledBoosts,
      streamCrossing: baseCfg.streamCrossing
        ? {
            ...baseCfg.streamCrossing,
            x: baseCfg.streamCrossing.x * TRACK_SCALE,
            z: baseCfg.streamCrossing.z * TRACK_SCALE,
            halfLength: baseCfg.streamCrossing.halfLength * 1.65,
            halfWidth: baseCfg.streamCrossing.halfWidth * 1.65,
            bedDepth: baseCfg.streamCrossing.bedDepth,
          }
        : undefined,
      fogDensity: baseCfg.fogDensity !== undefined ? baseCfg.fogDensity * 0.16 : undefined,
    };
    this.sectionLabels = this.config.sectionLabels;
    this.craterCenter = { ...this.config.craterCenter };
    this.craters = this.config.craters;
    this.basaltPockets = this.config.basaltPockets;
    const controlPoints = this.config.controlPoints;
    const n = controlPoints.length;
    const rawPoints: Array<{
      position: Vec3;
      halfWidth: number;
      bankAngle: number;
      section: TrackSectionId;
    }> = [];

    for (let i = 0; i < sampleCount; i++) {
      const u = (i / sampleCount) * n;
      const seg = Math.floor(u);
      const lt = u - seg;

      const p0 = controlPoints[wrapIndex(seg - 1, n)];
      const p1 = controlPoints[wrapIndex(seg, n)];
      const p2 = controlPoints[wrapIndex(seg + 1, n)];
      const p3 = controlPoints[wrapIndex(seg + 2, n)];

      const x = catmullRom(p0.x, p1.x, p2.x, p3.x, lt);
      const y = catmullRom(p0.y, p1.y, p2.y, p3.y, lt);
      const z = catmullRom(p0.z, p1.z, p2.z, p3.z, lt);
      const halfWidth = catmullRom(p0.halfWidth, p1.halfWidth, p2.halfWidth, p3.halfWidth, lt);
      const bankAngle = catmullRom(p0.bankAngle, p1.bankAngle, p2.bankAngle, p3.bankAngle, lt);

      rawPoints.push({
        position: { x, y, z },
        halfWidth: Math.max(12.5, Math.min(25.5, halfWidth)),
        bankAngle: Math.max(-0.38, Math.min(0.38, bankAngle)),
        section: lt < 0.5 ? p1.section : p2.section,
      });
    }

    // Keep stream crossings crisp & punchy on 10x-scaled maps (dry approach, submerged splash ford)
    const cr = this.config.streamCrossing;
    if (cr) {
      const dipHalf = cr.halfLength * 0.85;
      const dipOuter = cr.halfLength * 1.45;
      for (const p of rawPoints) {
        const dx = Math.abs(p.position.x - cr.x);
        const dz = Math.abs(p.position.z - cr.z);
        if (dx < cr.halfWidth * 1.6 && dz < 950) {
          if (dz <= dipHalf) {
            p.position.y = cr.waterY - cr.bedDepth - 0.18;
          } else if (dz < dipOuter) {
            const u = (dz - dipHalf) / Math.max(1, dipOuter - dipHalf);
            const smooth = u * u * (3 - 2 * u);
            const bed = cr.waterY - cr.bedDepth - 0.18;
            const dry = Math.max(p.position.y, cr.waterY + 0.42);
            p.position.y = bed + (dry - bed) * smooth;
          } else {
            const liftT = Math.min(1, (dz - dipOuter) / 360);
            const smoothLift = liftT * liftT * (3 - 2 * liftT);
            p.position.y = Math.max(p.position.y, cr.waterY + 0.42 + smoothLift * 0.45);
          }
        }
      }
    }

    // Compute arc lengths
    const cumS: number[] = [0];
    let total = 0;
    for (let i = 1; i <= sampleCount; i++) {
      const a = rawPoints[i - 1].position;
      const b = rawPoints[i % sampleCount].position;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      total += Math.hypot(dx, dy, dz);
      cumS.push(total);
    }

    // Build final uniform-ish TrackSample list
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    // Locate the Jump section lip (highest point in the_jump)
    let bestJumpY = -Infinity;
    let lipIdx = 0;
    for (let i = 0; i < sampleCount; i++) {
      const p = rawPoints[i];
      minY = Math.min(minY, p.position.y);
      maxY = Math.max(maxY, p.position.y);
      if (p.section === 'the_jump' && p.position.y > bestJumpY) {
        bestJumpY = p.position.y;
        lipIdx = i;
      }
    }
    this.jumpLipIndex = lipIdx;
    this.jumpLandIndex = wrapIndex(lipIdx + Math.max(4, Math.round((68 / total) * sampleCount)), sampleCount);
    this.elevationStats = { minY, maxY, rangeY: Math.max(1, maxY - minY) };

    this.samples = rawPoints.map((p, i) => {
      const prev = rawPoints[wrapIndex(i - 1, sampleCount)].position;
      const next = rawPoints[wrapIndex(i + 1, sampleCount)].position;
      const prev2 = rawPoints[wrapIndex(i - 3, sampleCount)].position;
      const next2 = rawPoints[wrapIndex(i + 3, sampleCount)].position;

      const tan = normalize3({
        x: next.x - prev.x,
        y: next.y - prev.y,
        z: next.z - prev.z,
      });
      const flatTan = normalize3({ x: tan.x, y: 0, z: tan.z });
      const flatRight = normalize3(cross3(flatTan, { x: 0, y: 1, z: 0 }));

      // Apply banking rotation around forward tangent
      const cosB = Math.cos(p.bankAngle);
      const sinB = Math.sin(p.bankAngle);
      const bankedRight: Vec3 = {
        x: flatRight.x * cosB,
        y: sinB,
        z: flatRight.z * cosB,
      };
      const up = normalize3(cross3(bankedRight, tan));

      // Compute horizontal curvature
      const dir1 = normalize3({ x: p.position.x - prev2.x, y: 0, z: p.position.z - prev2.z });
      const dir2 = normalize3({ x: next2.x - p.position.x, y: 0, z: next2.z - p.position.z });
      const crossY = dir1.z * dir2.x - dir1.x * dir2.z;
      const segDist = Math.max(1, Math.hypot(next2.x - prev2.x, next2.z - prev2.z) * 0.5);
      const curvature = crossY / segDist;

      // Determine jump ramp & recessed canyon gap cleanly in real METERS (clearable at racing speed even on 10x maps!)
      const lipS = cumS[lipIdx];
      let deltaS = cumS[i] - lipS;
      if (deltaS > total * 0.5) deltaS -= total;
      if (deltaS < -total * 0.5) deltaS += total;
      const isRamp = p.section === 'the_jump' && deltaS >= -165 && deltaS <= 0;
      const isGap = deltaS > 6 && deltaS <= 68;
      let gapDepth = 0;
      if (isGap) {
        const g = (deltaS - 6) / 62; // 0..1 across 62m trench
        gapDepth = Math.sin(g * Math.PI) * 9.5;
      }

      minX = Math.min(minX, p.position.x);
      maxX = Math.max(maxX, p.position.x);
      minZ = Math.min(minZ, p.position.z);
      maxZ = Math.max(maxZ, p.position.z);

      return {
        s: cumS[i],
        t: cumS[i] / total,
        position: { ...p.position },
        tangent: tan,
        right: bankedRight,
        up,
        halfWidth: p.halfWidth,
        bankAngle: p.bankAngle,
        section: p.section,
        isGap,
        gapDepth,
        isRamp,
        curvature,
      };
    });

    this.totalLength = total;
    this.bounds = { minX, maxX, minZ, maxZ };
    this.terrainCenterX = (minX + maxX) * 0.5;
    this.terrainCenterZ = (minZ + maxZ) * 0.5;
    const mapSpan = Math.max(maxX - minX, maxZ - minZ);
    this.worldPlayableRadius = Math.max(15200, mapSpan * 1.12);

    // Build exact 2D spatial grid over track samples so unhinted querySurface runs in O(1) amortized time
    const cs = this.sampleGridCellSize;
    this.sampleGridMinX = minX - cs * 0.5;
    this.sampleGridMinZ = minZ - cs * 0.5;
    this.sampleGridCols = Math.max(1, Math.ceil((maxX - minX + cs) / cs));
    this.sampleGridRows = Math.max(1, Math.ceil((maxZ - minZ + cs) / cs));
    const buckets: number[][] = Array.from(
      { length: this.sampleGridCols * this.sampleGridRows },
      () => []
    );
    for (let i = 0; i < sampleCount; i++) {
      const p = this.samples[i].position;
      const cx = Math.max(0, Math.min(this.sampleGridCols - 1, Math.floor((p.x - this.sampleGridMinX) / cs)));
      const cz = Math.max(0, Math.min(this.sampleGridRows - 1, Math.floor((p.z - this.sampleGridMinZ) / cs)));
      buckets[cz * this.sampleGridCols + cx].push(i);
    }
    this.sampleGridCells = buckets.map((b) => Int32Array.from(b));

    // Build 8 ordered checkpoints evenly spaced by arc length
    this.checkpoints = [];
    for (let c = 0; c < 8; c++) {
      const targetS = (c / 8) * total;
      const smp = this.getSampleAtS(targetS);
      this.checkpoints.push({
        index: c,
        s: targetS,
        t: c / 8,
        position: { ...smp.position },
        tangent: { ...smp.tangent },
        right: { ...smp.right },
        halfWidth: smp.halfWidth,
        section: smp.section,
      });
    }
  }

  public getSectionLabel(section: TrackSectionId): string {
    return this.sectionLabels[section] ?? SECTION_LABELS[section];
  }

  public getSampleAtS(s: number): TrackSample {
    const wrapped = ((s % this.totalLength) + this.totalLength) % this.totalLength;
    const n = this.samples.length;
    let i1 = 0;
    if (wrapped <= this.samples[n - 1].s) {
      let lo = 0;
      let hi = n - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (this.samples[mid].s < wrapped) lo = mid + 1;
        else hi = mid;
      }
      i1 = lo;
    }
    const i0 = wrapIndex(i1 - 1, n);
    const s0 = this.samples[i0];
    const s1 = this.samples[i1];
    const segLen = i1 === 0 ? this.totalLength - s0.s : s1.s - s0.s;
    const alpha = segLen > 1e-4 ? Math.max(0, Math.min(1, ((wrapped - s0.s + this.totalLength) % this.totalLength) / segLen)) : 0;

    return {
      s: wrapped,
      t: wrapped / this.totalLength,
      position: {
        x: s0.position.x + (s1.position.x - s0.position.x) * alpha,
        y: s0.position.y + (s1.position.y - s0.position.y) * alpha,
        z: s0.position.z + (s1.position.z - s0.position.z) * alpha,
      },
      tangent: normalize3({
        x: s0.tangent.x + (s1.tangent.x - s0.tangent.x) * alpha,
        y: s0.tangent.y + (s1.tangent.y - s0.tangent.y) * alpha,
        z: s0.tangent.z + (s1.tangent.z - s0.tangent.z) * alpha,
      }),
      right: normalize3({
        x: s0.right.x + (s1.right.x - s0.right.x) * alpha,
        y: s0.right.y + (s1.right.y - s0.right.y) * alpha,
        z: s0.right.z + (s1.right.z - s0.right.z) * alpha,
      }),
      up: normalize3({
        x: s0.up.x + (s1.up.x - s0.up.x) * alpha,
        y: s0.up.y + (s1.up.y - s0.up.y) * alpha,
        z: s0.up.z + (s1.up.z - s0.up.z) * alpha,
      }),
      halfWidth: s0.halfWidth + (s1.halfWidth - s0.halfWidth) * alpha,
      bankAngle: s0.bankAngle + (s1.bankAngle - s0.bankAngle) * alpha,
      section: s0.section,
      isGap: s0.isGap || s1.isGap,
      gapDepth: s0.gapDepth + (s1.gapDepth - s0.gapDepth) * alpha,
      isRamp: s0.isRamp || s1.isRamp,
      curvature: s0.curvature + (s1.curvature - s0.curvature) * alpha,
    };
  }

  public getGridSpawn(slotIndex: number): { position: Vec3; yaw: number; s: number } {
    // 2x3 staggered starting grid just behind the Start/Finish gantry
    const row = Math.floor(slotIndex / 2); // 0, 1, 2
    const col = slotIndex % 2 === 0 ? -1 : 1; // left/right
    const sBack = this.totalLength - (14 + row * 12);
    const smp = this.getSampleAtS(sBack);
    const lat = col * 5.2;
    const position: Vec3 = {
      x: smp.position.x + smp.right.x * lat,
      y: smp.position.y + Math.sin(smp.bankAngle) * lat + 0.05,
      z: smp.position.z + smp.right.z * lat,
    };
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    return { position, yaw, s: sBack };
  }

  /**
   * Exact O(1)-amortized nearest track sample index using the 2D spatial cell grid
   * (with fast local ring shortcut when `hintIndex` is close). Guaranteed identical to O(n) scan.
   */
  public findNearestSampleIndex(x: number, z: number, hintIndex?: number): number {
    const n = this.samples.length;
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < n) {
      for (let off = -28; off <= 28; off++) {
        const idx = wrapIndex(hintIndex + off, n);
        const p = this.samples[idx].position;
        const dx = x - p.x;
        const dz = z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
      if (bestDistSq <= 55 * 55) return bestIdx;
    }

    const cs = this.sampleGridCellSize;
    const cols = this.sampleGridCols;
    const rows = this.sampleGridRows;
    const gx = Math.floor((x - this.sampleGridMinX) / cs);
    const gz = Math.floor((z - this.sampleGridMinZ) / cs);
    const clampedGx = Math.max(0, Math.min(cols - 1, gx));
    const clampedGz = Math.max(0, Math.min(rows - 1, gz));
    const maxRing = Math.max(
      Math.max(clampedGx, cols - 1 - clampedGx),
      Math.max(clampedGz, rows - 1 - clampedGz)
    );

    const checkCell = (cx: number, cz: number): void => {
      if (cx < 0 || cx >= cols || cz < 0 || cz >= rows) return;
      const cell = this.sampleGridCells[cz * cols + cx];
      for (let i = 0; i < cell.length; i++) {
        const idx = cell[i];
        const p = this.samples[idx].position;
        const dx = x - p.x;
        const dz = z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
    };

    // Distance from (x, z) to the clamped start cell bounds
    const startMinX = this.sampleGridMinX + clampedGx * cs;
    const startMaxX = startMinX + cs;
    const startMinZ = this.sampleGridMinZ + clampedGz * cs;
    const startMaxZ = startMinZ + cs;
    const gapX = x < startMinX ? startMinX - x : x > startMaxX ? x - startMaxX : 0;
    const gapZ = z < startMinZ ? startMinZ - z : z > startMaxZ ? z - startMaxZ : 0;

    for (let r = 0; r <= maxRing; r++) {
      if (r === 0) {
        checkCell(clampedGx, clampedGz);
      } else {
        // Early-exit when ring r is strictly farther than our best sample found so far
        const minRingDistX = Math.max(0, (r - 1) * cs + (x >= startMinX && x <= startMaxX ? Math.min(x - startMinX, startMaxX - x) : gapX));
        const minRingDistZ = Math.max(0, (r - 1) * cs + (z >= startMinZ && z <= startMaxZ ? Math.min(z - startMinZ, startMaxZ - z) : gapZ));
        const minPossible = Math.min(minRingDistX, minRingDistZ);
        if (bestDistSq < Infinity && minPossible * minPossible >= bestDistSq) {
          break;
        }
        const x0 = clampedGx - r;
        const x1 = clampedGx + r;
        const z0 = clampedGz - r;
        const z1 = clampedGz + r;
        for (let cx = x0; cx <= x1; cx++) {
          checkCell(cx, z0);
          checkCell(cx, z1);
        }
        for (let cz = z0 + 1; cz < z1; cz++) {
          checkCell(x0, cz);
          checkCell(x1, cz);
        }
      }
    }
    return bestIdx;
  }

  /**
   * Returns all sample indices within `radius` world meters of `(x, z)` using the spatial grid.
   * Useful for neighbor-branch clearance checks without O(n^2) scans.
   */
  public getSampleIndicesNear(x: number, z: number, radius: number, out: number[] = []): number[] {
    out.length = 0;
    const cs = this.sampleGridCellSize;
    const minCx = Math.max(0, Math.floor((x - radius - this.sampleGridMinX) / cs));
    const maxCx = Math.min(this.sampleGridCols - 1, Math.floor((x + radius - this.sampleGridMinX) / cs));
    const minCz = Math.max(0, Math.floor((z - radius - this.sampleGridMinZ) / cs));
    const maxCz = Math.min(this.sampleGridRows - 1, Math.floor((z + radius - this.sampleGridMinZ) / cs));
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const cell = this.sampleGridCells[cz * this.sampleGridCols + cx];
        for (let i = 0; i < cell.length; i++) out.push(cell[i]);
      }
    }
    return out;
  }

  public querySurface(x: number, z: number, hintIndex?: number): SurfaceQuery {
    const n = this.samples.length;
    const bestIdx = this.findNearestSampleIndex(x, z, hintIndex);

    const smp = this.samples[bestIdx];
    const next = this.samples[wrapIndex(bestIdx + 1, n)];
    const prev = this.samples[wrapIndex(bestIdx - 1, n)];

    // Interpolate finely along track segment tangent
    const dx = x - smp.position.x;
    const dz = z - smp.position.z;
    const bestDistSq = dx * dx + dz * dz;
    const flatTan = normalize3({ x: smp.tangent.x, y: 0, z: smp.tangent.z });
    const flatRight = normalize3(cross3(flatTan, { x: 0, y: 1, z: 0 }));
    const along = dx * flatTan.x + dz * flatTan.z;
    const lateral = dx * flatRight.x + dz * flatRight.z;

    const segLen = Math.max(
      1,
      Math.hypot(next.position.x - prev.position.x, next.position.z - prev.position.z) * 0.5
    );
    const frac = Math.max(-0.5, Math.min(0.5, along / segLen));
    const nbr = frac >= 0 ? next : prev;
    const fAbs = Math.abs(frac) * 2;

    const centerY = smp.position.y + (nbr.position.y - smp.position.y) * Math.min(0.5, Math.abs(frac));
    const bankAngle = smp.bankAngle + (nbr.bankAngle - smp.bankAngle) * Math.min(0.5, Math.abs(frac));
    const halfWidth = smp.halfWidth + (nbr.halfWidth - smp.halfWidth) * Math.min(0.5, Math.abs(frac));
    const gapDepth = smp.gapDepth + (nbr.gapDepth - smp.gapDepth) * Math.min(0.5, Math.abs(frac));
    const isGap = smp.isGap && gapDepth > 0.8;

    const absLat = Math.abs(lateral);
    const offTrack = absLat > halfWidth;
    // Airtight closed-circuit barrier clamp: car's outer fender stops cleanly INSIDE the Jersey wall (halfWidth + 2.85)!
    const extraMargin = smp.section === 'bone_pass' ? 0.65 : 1.05;
    const hardWallClamp = halfWidth + extraMargin;

    // Ground height combines banked road surface + crater rim rise outside the track + jump canyon gap
    let groundY = centerY + Math.sin(bankAngle) * Math.max(-halfWidth, Math.min(halfWidth, lateral));
    if (isGap) {
      groundY -= gapDepth;
    }
    if (offTrack) {
      const over = absLat - halfWidth;
      // Gentle shoulder berm / canyon wall rise outside road edge
      const berm = smp.section === 'bone_pass' ? Math.pow(over, 1.35) * 0.9 : over * 0.14 + Math.max(0, over - 6) * 0.32;
      groundY += berm;
    }

    // Recompute slight normal blending
    const normal: Vec3 = fAbs > 0.1
      ? normalize3({
          x: smp.up.x * (1 - fAbs * 0.5) + nbr.up.x * (fAbs * 0.5),
          y: smp.up.y * (1 - fAbs * 0.5) + nbr.up.y * (fAbs * 0.5),
          z: smp.up.z * (1 - fAbs * 0.5) + nbr.up.z * (fAbs * 0.5),
        })
      : smp.up;

    return {
      sampleIndex: bestIdx,
      s: (smp.s + along + this.totalLength) % this.totalLength,
      t: ((smp.s + along + this.totalLength) % this.totalLength) / this.totalLength,
      lateralOffset: lateral,
      distanceSq: bestDistSq,
      groundY,
      surfaceNormal: normal,
      halfWidth,
      bankAngle,
      curvature: smp.curvature,
      offTrack,
      hardWallClamp,
      section: smp.section,
      isGap,
      tangent: smp.tangent,
      right: flatRight,
    };
  }

  /**
   * Samples unified lunar heightmap displacement, crater rim erosion, dark basalt mare basins,
   * ejecta blankets, and road-corridor blend data at any world (x, z).
   */
  public sampleTerrainBiome(
    x: number,
    z: number,
    hintIndex?: number,
    heightOnly = false
  ): TerrainBiomeSample {
    const q = this.querySurface(x, z, hintIndex);
    const roadDist = Math.abs(q.lateralOffset);
    const trackEdge = this.samples[q.sampleIndex].halfWidth;
    // Depress underlying heightmap bed safely below the sculpted road ribbon so coarse terrain triangles
    // can never poke upward through the starting grid, banking, or car wheels!
    const bedY = q.groundY - 0.95;

    // Dedicated multi-biome sculpted wasteland profile for THE LAST FRONTIER:
    //  - Sweeping wind-carved sand dunes on SW/West
    //  - Flat engineered industrial bowls for Burning Refinery (NE) & Scrapyard Leap (S)
    //  - Towering stratified sandstone cliffs flanking Black Canyon (SE)!
    if (this.config.environment === 'frontier') {
      const frBedY = q.groundY - 1.65;
      const cr = this.config.streamCrossing;
      if (cr) {
        const dWater = Math.hypot((x - cr.x) * 0.85, z - cr.z);
        if (dWater < cr.halfWidth + 8) {
          return { height: cr.waterY - cr.bedDepth - 0.12, basalt: 0.18, ejecta: 0, rimFactor: 0, roadDist, trackEdge };
        }
      }
      const over = roadDist - (trackEdge + 28.0);
      if (over <= 0) {
        return { height: frBedY, basalt: 0.18, ejecta: 0, rimFactor: 0, roadDist, trackEdge };
      }
      const strataN = fbm2(x * 0.00125 + 2.4, z * 0.00125 - 4.1);
      const ridgeN = ridged2(x * 0.0020 - 3.6, z * 0.0020 + 5.1);
      const fine = fbm2(x * 0.0095, z * 0.0095) * 2.2;
      // Flat engineered yards for Burning Refinery, Helipad Depot, and Desert Radar Array (10x scaled)
      const distRef = Math.hypot(x - 420 * TRACK_SCALE, z + 340 * TRACK_SCALE);
      const refFlat = Math.max(0, 1 - Math.max(0, (distRef - 85 * TRACK_SCALE * 0.3) / 600));
      const distDepot = Math.hypot(x + 215 * TRACK_SCALE, z + 295 * TRACK_SCALE);
      const depotFlat = Math.max(0, 1 - Math.max(0, (distDepot - 180) / 480));
      const distRadar = Math.hypot(x + 240 * TRACK_SCALE, z - 360 * TRACK_SCALE);
      const radarFlat = Math.max(0, 1 - Math.max(0, (distRadar - 160) / 420));
      const flatMask = Math.max(refFlat, depotFlat, radarFlat);
      // Tall sandstone gorge walls framing Black Canyon & Bunker Tunnel approaches (SE sector)
      const cxT = Math.max(0, Math.min(1, (x - 420 * TRACK_SCALE) / (155 * TRACK_SCALE)));
      const czT = Math.max(0, Math.min(1, (z - 80 * TRACK_SCALE) / (160 * TRACK_SCALE)));
      const inCanyon = cxT * czT;

      const riseT = Math.min(1, over / 360);
      const duneH = Math.pow(riseT, 1.12) * (24 + strataN * 18 + ridgeN * 16);
      const canyonH = Math.pow(riseT, 0.82) * (88 + strataN * 32 + ridgeN * 28) + Math.sin(riseT * Math.PI * 3.0) * 4.5 * riseT * (1 - riseT * 0.35);
      // Vast climbable interior desert floor spanning 15+ km!
      const loopD = Math.hypot(x - this.terrainCenterX, z - this.terrainCenterZ);
      const farT = Math.max(0, Math.min(1, (loopD - 9800) / 3600));
      const outerMountains = farT * (78 + ridgeN * 115 + strataN * 54);
      const rawH = (duneH * (1 - inCanyon) + canyonH * inCanyon) * (1 - flatMask * 0.90) + outerMountains;
      return {
        height: frBedY + rawH + fine * Math.min(1, over / 140) * (1 - flatMask * 0.7),
        basalt: Math.max(0, Math.min(1, 0.25 + strataN * 0.35 + flatMask * 0.45)),
        ejecta: Math.max(0, Math.min(1, riseT * 0.72 * (1 - flatMask * 0.6))),
        rimFactor: Math.max(0, Math.min(1, Math.pow(riseT, 0.6) * (0.4 + inCanyon * 0.6))),
        roadDist,
        trackEdge,
      };
    }

    // Dedicated deep carved sandstone canyon profile for MDX (steep layered valley walls flanking the dusty path!)
    if (this.config.environment === 'mdx') {
      const over = roadDist - (trackEdge + 26.0);
      if (over <= 0) {
        return { height: bedY, basalt: 0.22, ejecta: 0, rimFactor: 0, roadDist, trackEdge };
      }
      const strataNoise = fbm2(x * 0.0016 + 3.7, z * 0.0016 - 2.1);
      const cragNoise = ridged2(x * 0.0028 - 5.2, z * 0.0028 + 4.3);
      const fine = fbm2(x * 0.011, z * 0.011) * 2.4;
      // Steep stepped cliff rise starting cleanly outside road shoulder (zero encroachment on road!)
      const riseT = Math.min(1, over / 180);
      const cliffWall = Math.pow(riseT, 0.72) * (95 + strataNoise * 32 + cragNoise * 28);
      const stepTerrace = Math.sin(riseT * Math.PI * 3.0) * 5.2 * riseT * (1 - riseT * 0.4);
      const distantT = Math.max(0, Math.min(1, (over - 220) / 1400));
      const distantMesas = distantT * (58 + cragNoise * 84 + strataNoise * 44);
      const canyonH = bedY + cliffWall + stepTerrace + distantMesas + fine * Math.min(1, over / 70);
      return {
        height: canyonH,
        basalt: Math.max(0, Math.min(1, 0.35 + strataNoise * 0.45)),
        ejecta: Math.max(0, Math.min(1, riseT * 0.8)),
        rimFactor: Math.max(0, Math.min(1, Math.pow(riseT, 0.6))),
        roadDist,
        trackEdge,
      };
    }

    // Early-out flat roadbed when caller only needs height (exact same bedY result!)
    if (heightOnly && roadDist <= trackEdge + 26) {
      return { height: bedY, basalt: 0, ejecta: 0, rimFactor: 0, roadDist, trackEdge };
    }

    // Multi-octave fBm heightmap displacement + ridged lunar ridges scaled cleanly to 10x macro landforms!
    const macroFbm = fbm2(x * 0.00068 + 11.3, z * 0.00068 - 7.1) * 32.0;
    const midFbm = fbm2(x * 0.0026 - 3.2, z * 0.0026 + 5.7) * 11.0;
    const microFbm = fbm2(x * 0.0095 + 2.1, z * 0.0095 - 4.4) * 2.8;
    const ridgeUndulation = (ridged2(x * 0.00125 + 4.8, z * 0.00125 + 2.9) - 0.35) * 16.0;

    // Eroded impact crater field (flat/terraced floor, gullied inner walls, raised asymmetric rim, ejecta)
    let craterDelta = 0;
    let ejecta = 0;
    let rimFactor = 0;
    for (let i = 0; i < this.craters.length; i++) {
      const c = this.craters[i];
      const dx = x - c.x;
      const dz = z - c.z;
      const maxR = c.radius * 1.95;
      if (Math.abs(dx) > maxR || Math.abs(dz) > maxR) continue;
      const dist = Math.hypot(dx, dz);
      if (dist >= maxR) continue;

      const r = dist / c.radius;
      const ang = Math.atan2(dz, dx);
      // Angular rim erosion noise (slumping & radial gullies along crater crests!)
      const gully =
        0.78 +
        0.18 * Math.sin(ang * c.erosionFreq + c.erosionPhase) +
        0.12 * fbm2(Math.cos(ang) * 3.1 + i * 2.7, Math.sin(ang) * 3.1 - i * 1.9);
      const rEroded = r / (0.94 + 0.08 * gully);

      if (rEroded < 0.88) {
        // Terraced crater bowl floor with slight central rebound mound on large craters
        const u = rEroded / 0.88;
        const bowl = Math.pow(1 - u * u, 1.35);
        const terrace = Math.sin(u * Math.PI * 5.0) * 0.045 * u * (1 - u);
        const centralPeak = c.radius > 120 && u < 0.24 ? Math.cos((u / 0.24) * Math.PI * 0.5) * 4.5 : 0;
        craterDelta += (-bowl + terrace) * c.depth + centralPeak;
        if (u > 0.62) {
          rimFactor = Math.max(rimFactor, (u - 0.62) / 0.26);
        }
      }
      // Sharp eroded raised crater rim peaking at r = 1.0
      const rimPeak = Math.exp(-Math.pow((rEroded - 1.0) / 0.21, 2));
      craterDelta += rimPeak * c.rimHeight * gully;
      rimFactor = Math.max(rimFactor, rimPeak * gully);

      // Smooth outer ejecta apron decaying with distance
      if (rEroded > 0.9 && rEroded < 1.92) {
        const ejEnv = Math.pow(1 - (rEroded - 0.9) / 1.02, 2.2) * (0.65 + 0.35 * gully);
        ejecta = Math.max(ejecta, ejEnv * (c.radius > 80 ? 0.95 : 0.78));
      }
    }

    // Dark basaltic mare lava flow patches (scaled to 10x basins!)
    const mareWarp = fbm2(x * 0.00086 + 7.4, z * 0.00086 + 1.9) * 0.48;
    const mareField =
      noise2(x * 0.00056 + mareWarp, z * 0.00056 - mareWarp) * 0.58 +
      noise2(x * 0.0019 - 5.1, z * 0.0019 + 3.4) * 0.42;
    let basalt = Math.max(0, Math.min(1, (mareField - 0.47) * 4.2));
    // Deepen basalt inside giant Crater Bowl floor for striking lunar mare contrast
    const bowlDist = Math.hypot(x - this.craterCenter.x, z - this.craterCenter.z);
    if (bowlDist < 2050) {
      basalt = Math.max(basalt, Math.pow(1 - bowlDist / 2050, 0.85) * 0.94);
    }
    // Crisp dark basalt lava pockets flanking start/finish avenues
    const basaltPockets = this.basaltPockets;
    for (let i = 0; i < basaltPockets.length; i++) {
      const [bx, bz, br] = basaltPockets[i];
      const bd = Math.hypot(x - bx, z - bz);
      if (bd < br) {
        const edgeNoise = 0.72 + 0.35 * noise2(x * 0.0075, z * 0.0075);
        basalt = Math.max(basalt, Math.pow(1 - bd / br, 0.75) * 0.92 * edgeNoise);
      }
    }
    // Suppress basalt slightly beneath fresh pale ejecta aprons
    basalt = Math.max(0, Math.min(1, basalt - ejecta * 0.42));

    // Subtle outer foothills transitioning smoothly into colossal climbable alpine ridges & natural amphitheater walls!
    const loopDist = Math.hypot(x - this.terrainCenterX, z - this.terrainCenterZ);
    let outerLift = 0;
    if (loopDist > 6400) {
      const u = (loopDist - 6400) / 9600; // 0..1 across vast climbable mountain foothills!
      const uClamped = Math.min(1.65, u);
      const ang = Math.atan2(z - this.terrainCenterZ, x - this.terrainCenterX);
      const ridgeSculpt =
        0.55 +
        0.45 * ridged2(x * 0.00046 + 3.1, z * 0.00046 - 5.4) +
        0.22 * Math.sin(ang * 7.0 + 0.8) +
        0.14 * Math.cos(ang * 13.0 - 1.4);
      // Climbable rolling foothills ramping dramatically into towering alpine massif wall!
      outerLift = Math.pow(uClamped, 1.48) * 185 * ridgeSculpt;
      if (loopDist > 12800) {
        const wallU = Math.min(1.2, (loopDist - 12800) / 4800);
        outerLift += wallU * wallU * 260 * (0.7 + 0.5 * ridged2(x * 0.00086, z * 0.00086));
      }
      // Dramatic mountain massif relief in the outer off-road basin (still climbable!)
      outerLift += Math.max(0, ridged2(x * 0.00062 - 6.2, z * 0.00062 + 4.3) - 0.32) * Math.min(1, u) * 95;
    }

    // Mid-basin rolling off-road hills & crater dunes (outside road blend corridor)
    const midRidgeBoost =
      loopDist > 3400 && loopDist <= 12800
        ? Math.max(0, ridged2(x * 0.00105 + 1.9, z * 0.00105 - 2.3) - 0.42) * 44
        : 0;

    if (roadDist <= trackEdge + 26) {
      return { height: bedY, basalt: basalt * 0.35, ejecta: ejecta * 0.35, rimFactor: 0, roadDist, trackEdge };
    }

    const blendDist = q.section === 'bone_pass' ? 140 : 280;
    const blend = Math.max(0, Math.min(1, (roadDist - (trackEdge + 26)) / blendDist));
    const smooth = blend * blend * (3 - 2 * blend);

    // Tall jagged canyon shoulders framing Bone Pass (pushed cleanly outside road shoulder!)
    const wallBoost =
      q.section === 'bone_pass' && roadDist < trackEdge + 240
        ? Math.sin(((roadDist - (trackEdge + 26)) / 214) * Math.PI) * (34 + ridged2(x * 0.006, z * 0.006) * 24)
        : 0;

    const ambientY =
      -2.6 + macroFbm + midFbm + microFbm + ridgeUndulation + craterDelta + outerLift + midRidgeBoost + wallBoost;
    return {
      height: bedY * (1 - smooth) + ambientY * smooth,
      basalt: basalt * (0.32 + 0.68 * smooth),
      ejecta: ejecta * smooth,
      rimFactor: rimFactor * smooth,
      roadDist,
      trackEdge,
    };
  }

  /**
   * Returns ambient lunar terrain height at any world (x, z), seamlessly blending
   * into the sculpted track bed, eroded craters, Bone Pass canyon walls, and outer foothills.
   */
  public terrainHeightAt(x: number, z: number, hintIndex?: number): number {
    return this.sampleTerrainBiome(x, z, hintIndex, true).height;
  }

  /**
   * Fast central finite-difference 3D unit surface normal of terrainHeightAt(x, z)
   * for real mountain off-roading alignment, slope gravity, and topographic hillshading.
   */
  public terrainNormalAt(x: number, z: number, eps = 1.8, hintIndex?: number): Vec3 {
    const h = hintIndex !== undefined ? hintIndex : this.findNearestSampleIndex(x, z);
    const hL = this.terrainHeightAt(x - eps, z, h);
    const hR = this.terrainHeightAt(x + eps, z, h);
    const hD = this.terrainHeightAt(x, z - eps, h);
    const hU = this.terrainHeightAt(x, z + eps, h);
    return normalize3({ x: hL - hR, y: 2 * eps, z: hD - hU });
  }
}

const previewCircuitCache = new Map<MapId, CraterCircuit>();

export function getPreviewCircuit(mapId: MapId): CraterCircuit {
  let c = previewCircuitCache.get(mapId);
  if (!c) {
    c = new CraterCircuit(240, mapId);
    previewCircuitCache.set(mapId, c);
  }
  return c;
}
