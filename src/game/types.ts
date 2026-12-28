export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const TWO_PI = Math.PI * 2;

/** O(1) modulo wrap to [-PI, PI]; returns 0 for non-finite inputs so angle math can never hang. */
export function wrapAnglePi(a: number): number {
  if (!Number.isFinite(a)) return 0;
  return (((a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI - Math.PI;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const PALETTE = {
  obsidian: '#0D0A08',
  bone: '#EFE6D4',
  rust: '#C75B21',
  burnt: '#2A2320',
  cadmium: '#F2C200',
  basalt: '#1D1916',
  ash: '#8B8275',
  dustLight: '#D8CEBA',
  dustDark: '#706659',
  oxideRed: '#9A2E1A',
} as const;

export type GamePhase = 'title' | 'select' | 'countdown' | 'playing' | 'paused' | 'results';

export interface BootProgress {
  stage: string;
  pct: number; // 0..100
  done: boolean;
}

export type MapId =
  | 'crater_circuit'
  | 'mare_canyon'
  | 'tycho_ridge'
  | 'mars_dustbowl'
  | 'europa_ice'
  | 'mdx'
  | 'frontier';

export type WorldEnvironment = 'lunar' | 'mars' | 'europa' | 'mdx' | 'frontier';

export interface TrackMapMeta {
  id: MapId;
  environment: WorldEnvironment;
  planetLabel: string;
  name: string;
  shortName: string;
  subtitle: string;
  biomeLabel: string;
  lengthLabel: string;
  difficultyTag: 'BALANCED' | 'TECHNICAL' | 'AIRBORNE' | 'EXTREME';
  difficultyRank: 1 | 2 | 3;
  laps: number;
  bankDeg: number;
  elevationM: number;
  accentHex: string;
  secondaryHex: string;
  sunColorHex: string;
  earthRimHex: string;
  badgeText: string;
}

export const TRACK_MAPS: readonly TrackMapMeta[] = [
  {
    id: 'crater_circuit',
    environment: 'lunar',
    planetLabel: 'MOON',
    name: 'CRATER CIRCUIT',
    shortName: 'CRATER',
    subtitle: 'Scrap colony start, banked basalt bowl, canyon pinch & The Jump.',
    biomeLabel: 'BONE HIGHLANDS',
    lengthLabel: '28.7 KM',
    difficultyTag: 'BALANCED',
    difficultyRank: 1,
    laps: 1,
    bankDeg: 18,
    elevationM: 25,
    accentHex: '#C75B21',
    secondaryHex: '#F2C200',
    sunColorHex: '#FFF4DF',
    earthRimHex: '#4EA8FF',
    badgeText: 'CLASSIC GP',
  },
  {
    id: 'mare_canyon',
    environment: 'lunar',
    planetLabel: 'MOON',
    name: 'MARE CANYON',
    shortName: 'CANYON',
    subtitle: 'Obsidian basin switchbacks, oxide S-gorge & high-speed Abyss Leap.',
    biomeLabel: 'VOLCANIC MARE',
    lengthLabel: '31.3 KM',
    difficultyTag: 'TECHNICAL',
    difficultyRank: 3,
    laps: 1,
    bankDeg: 21,
    elevationM: 32,
    accentHex: '#E05A2B',
    secondaryHex: '#FF9E2C',
    sunColorHex: '#FFD2A0',
    earthRimHex: '#3A8CFF',
    badgeText: 'APEX GORGE',
  },
  {
    id: 'tycho_ridge',
    environment: 'lunar',
    planetLabel: 'MOON',
    name: 'TYCHO RIDGE',
    shortName: 'TYCHO',
    subtitle: 'Silver alpine climbs, exposed ejecta spine & colossal Crater Vault.',
    biomeLabel: 'SILVER ALPINE',
    lengthLabel: '30.5 KM',
    difficultyTag: 'AIRBORNE',
    difficultyRank: 2,
    laps: 1,
    bankDeg: 18,
    elevationM: 47,
    accentHex: '#7CC4FA',
    secondaryHex: '#F2C200',
    sunColorHex: '#F2F7FF',
    earthRimHex: '#84CBFF',
    badgeText: 'LOW-G DROP',
  },
  {
    id: 'mars_dustbowl',
    environment: 'mars',
    planetLabel: 'MARS',
    name: 'RED DUSTBOWL',
    shortName: 'MARS',
    subtitle: 'Butterscotch dust haze, terracotta mesas, twin moons & Valles Leap.',
    biomeLabel: 'RED CANYON',
    lengthLabel: '32.6 KM',
    difficultyTag: 'EXTREME',
    difficultyRank: 3,
    laps: 1,
    bankDeg: 21,
    elevationM: 39,
    accentHex: '#E86A33',
    secondaryHex: '#32D2F2',
    sunColorHex: '#FFD4A3',
    earthRimHex: '#E89058',
    badgeText: 'DUST STORM',
  },
  {
    id: 'europa_ice',
    environment: 'europa',
    planetLabel: 'EUROPA',
    name: 'EUROPA RIFT',
    shortName: 'EUROPA',
    subtitle: 'Glacial ice plains, tholin fractures, Jupiter horizon & Geyser Vault.',
    biomeLabel: 'GLACIAL RIFT',
    lengthLabel: '31.4 KM',
    difficultyTag: 'TECHNICAL',
    difficultyRank: 2,
    laps: 1,
    bankDeg: 19,
    elevationM: 35,
    accentHex: '#38BDF8',
    secondaryHex: '#D4ECFC',
    sunColorHex: '#EAF6FF',
    earthRimHex: '#F2B26B',
    badgeText: 'ICE WORLD',
  },
  {
    id: 'mdx',
    environment: 'mdx',
    planetLabel: 'MEXICO',
    name: 'CANYON APEX CIRCUIT',
    shortName: 'CANYON APEX',
    subtitle: 'Gantry Straight, Cliffside Sweep, Dust Devil Ridge, Apex Hairpin & Canyon S-Bends.',
    biomeLabel: 'MEXICO CANYON',
    lengthLabel: '28.6 KM',
    difficultyTag: 'BALANCED',
    difficultyRank: 2,
    laps: 1,
    bankDeg: 18,
    elevationM: 28,
    accentHex: '#17B2C4',
    secondaryHex: '#E85A26',
    sunColorHex: '#FFE0B5',
    earthRimHex: '#7AAED8',
    badgeText: 'HORIZON DIRT',
  },
  {
    id: 'frontier',
    environment: 'frontier',
    planetLabel: 'FRONTIER',
    name: 'THE LAST FRONTIER',
    shortName: 'FRONTIER',
    subtitle: 'Extended 56.6 km desert wasteland: Alkali Oasis, Burning Refinery, Interior Bunker Tunnel, Black Canyon bridge & Scrapyard Leap.',
    biomeLabel: 'SCARRED WASTELAND',
    lengthLabel: '56.6 KM',
    difficultyTag: 'EXTREME',
    difficultyRank: 3,
    laps: 1,
    bankDeg: 21,
    elevationM: 46,
    accentHex: '#D97A36',
    secondaryHex: '#F2C200',
    sunColorHex: '#FFE9C8',
    earthRimHex: '#7FB2D9',
    badgeText: 'FULL INTERIOR',
  },
] as const;

export const MAP_IDS: readonly MapId[] = TRACK_MAPS.map((m) => m.id);

export type DifficultyId = 'rookie' | 'pro' | 'warlord';

export type QualityTier = 'smooth' | 'low' | 'medium' | 'high' | 'ultra' | 'extreme';

export type GraphicsPresetMode = 'auto' | QualityTier | 'custom';

export type ShadowQualityLevel = 'off' | 'low' | 'medium' | 'high' | 'ultra';

export type DrawDistanceLevel = 'near' | 'normal' | 'far' | 'ultra' | 'extreme';

export type ParticleQualityLevel = 'off' | 'low' | 'medium' | 'high' | 'ultra' | 'extreme';

export type FpsCapOption = 0 | 30 | 60 | 90 | 120 | 144;

export type FrameBoostMode = 'off' | 'balanced' | 'turbo' | 'max';

export const FRAME_BOOST_MODES: readonly FrameBoostMode[] = [
  'off',
  'balanced',
  'turbo',
  'max',
] as const;

export const QUALITY_TIERS: readonly QualityTier[] = [
  'smooth',
  'low',
  'medium',
  'high',
  'ultra',
  'extreme',
] as const;

export interface GraphicsSettings {
  // Feature ON / OFF toggles
  shadows: boolean;
  ambientOcclusion: boolean;
  bloom: boolean;
  anamorphicFlare: boolean;
  heatHaze: boolean;
  motionBlur: boolean;
  chromaticAberration: boolean;
  filmGrain: boolean;
  vignette: boolean;
  colorGrading: boolean;
  particles: boolean;
  tireTracks: boolean;
  speedLines: boolean;
  cameraShake: boolean;
  showFps: boolean;
  frameBoost: FrameBoostMode;
  // Customizable levels & numeric tuning
  resolutionScale: number; // 0.5 .. 1.5
  fpsCap: FpsCapOption;
  shadowQuality: ShadowQualityLevel;
  drawDistance: DrawDistanceLevel;
  particleQuality: ParticleQualityLevel;
  brightness: number; // 0.75 .. 1.35 (exposure multiplier)
  bloomIntensity: number; // 0 .. 1.5
  fovOffset: number; // -10 .. 15 (deg)
  contrast: number; // 0.90 .. 1.20
}

export const GRAPHICS_PRESETS: Record<QualityTier, GraphicsSettings> = {
  smooth: {
    shadows: false,
    ambientOcclusion: false,
    bloom: false,
    anamorphicFlare: false,
    heatHaze: false,
    motionBlur: false,
    chromaticAberration: false,
    filmGrain: false,
    vignette: false,
    colorGrading: false,
    particles: false,
    tireTracks: false,
    speedLines: false,
    cameraShake: false,
    showFps: true,
    frameBoost: 'balanced',
    resolutionScale: 0.7,
    fpsCap: 0,
    shadowQuality: 'off',
    drawDistance: 'near',
    particleQuality: 'off',
    brightness: 1.0,
    bloomIntensity: 0,
    fovOffset: 0,
    contrast: 1.0,
  },
  low: {
    shadows: false,
    ambientOcclusion: false,
    bloom: false,
    anamorphicFlare: false,
    heatHaze: false,
    motionBlur: false,
    chromaticAberration: false,
    filmGrain: false,
    vignette: true,
    colorGrading: true,
    particles: true,
    tireTracks: false,
    speedLines: false,
    cameraShake: true,
    showFps: false,
    frameBoost: 'balanced',
    resolutionScale: 0.85,
    fpsCap: 0,
    shadowQuality: 'off',
    drawDistance: 'near',
    particleQuality: 'low',
    brightness: 1.0,
    bloomIntensity: 0.4,
    fovOffset: 0,
    contrast: 1.04,
  },
  medium: {
    shadows: true,
    ambientOcclusion: false,
    bloom: true,
    anamorphicFlare: false,
    heatHaze: false,
    motionBlur: true,
    chromaticAberration: false,
    filmGrain: false,
    vignette: true,
    colorGrading: true,
    particles: true,
    tireTracks: true,
    speedLines: true,
    cameraShake: true,
    showFps: false,
    frameBoost: 'balanced',
    resolutionScale: 0.95,
    fpsCap: 0,
    shadowQuality: 'medium',
    drawDistance: 'normal',
    particleQuality: 'medium',
    brightness: 1.0,
    bloomIntensity: 0.75,
    fovOffset: 0,
    contrast: 1.055,
  },
  high: {
    shadows: true,
    ambientOcclusion: true,
    bloom: true,
    anamorphicFlare: true,
    heatHaze: true,
    motionBlur: true,
    chromaticAberration: true,
    filmGrain: true,
    vignette: true,
    colorGrading: true,
    particles: true,
    tireTracks: true,
    speedLines: true,
    cameraShake: true,
    showFps: false,
    frameBoost: 'balanced',
    resolutionScale: 1.0,
    fpsCap: 0,
    shadowQuality: 'high',
    drawDistance: 'far',
    particleQuality: 'high',
    brightness: 1.0,
    bloomIntensity: 1.0,
    fovOffset: 0,
    contrast: 1.055,
  },
  ultra: {
    shadows: true,
    ambientOcclusion: true,
    bloom: true,
    anamorphicFlare: true,
    heatHaze: true,
    motionBlur: true,
    chromaticAberration: true,
    filmGrain: true,
    vignette: true,
    colorGrading: true,
    particles: true,
    tireTracks: true,
    speedLines: true,
    cameraShake: true,
    showFps: false,
    frameBoost: 'balanced',
    resolutionScale: 1.15,
    fpsCap: 0,
    shadowQuality: 'ultra',
    drawDistance: 'ultra',
    particleQuality: 'ultra',
    brightness: 1.02,
    bloomIntensity: 1.15,
    fovOffset: 2,
    contrast: 1.07,
  },
  extreme: {
    shadows: true,
    ambientOcclusion: true,
    bloom: true,
    anamorphicFlare: true,
    heatHaze: true,
    motionBlur: true,
    chromaticAberration: true,
    filmGrain: true,
    vignette: true,
    colorGrading: true,
    particles: true,
    tireTracks: true,
    speedLines: true,
    cameraShake: true,
    showFps: false,
    frameBoost: 'balanced',
    resolutionScale: 1.35,
    fpsCap: 0,
    shadowQuality: 'ultra',
    drawDistance: 'extreme',
    particleQuality: 'extreme',
    brightness: 1.03,
    bloomIntensity: 1.25,
    fovOffset: 4,
    contrast: 1.085,
  },
};

export function getPresetGraphics(tier: QualityTier, preservePrefs?: Partial<GraphicsSettings>): GraphicsSettings {
  return {
    ...GRAPHICS_PRESETS[tier],
    ...(preservePrefs?.showFps !== undefined ? { showFps: preservePrefs.showFps } : {}),
    ...(preservePrefs?.fpsCap !== undefined ? { fpsCap: preservePrefs.fpsCap } : {}),
    ...(preservePrefs?.frameBoost !== undefined ? { frameBoost: preservePrefs.frameBoost } : {}),
  };
}

export function matchGraphicsPreset(graphics: GraphicsSettings): QualityTier | 'custom' {
  for (const tier of QUALITY_TIERS) {
    const p = GRAPHICS_PRESETS[tier];
    if (
      graphics.shadows === p.shadows &&
      graphics.ambientOcclusion === p.ambientOcclusion &&
      graphics.bloom === p.bloom &&
      graphics.anamorphicFlare === p.anamorphicFlare &&
      graphics.heatHaze === p.heatHaze &&
      graphics.motionBlur === p.motionBlur &&
      graphics.chromaticAberration === p.chromaticAberration &&
      graphics.filmGrain === p.filmGrain &&
      graphics.vignette === p.vignette &&
      graphics.colorGrading === p.colorGrading &&
      graphics.particles === p.particles &&
      graphics.tireTracks === p.tireTracks &&
      graphics.speedLines === p.speedLines &&
      graphics.cameraShake === p.cameraShake &&
      Math.abs(graphics.resolutionScale - p.resolutionScale) < 0.01 &&
      graphics.shadowQuality === p.shadowQuality &&
      graphics.drawDistance === p.drawDistance &&
      graphics.particleQuality === p.particleQuality &&
      Math.abs(graphics.brightness - p.brightness) < 0.01 &&
      Math.abs(graphics.bloomIntensity - p.bloomIntensity) < 0.01 &&
      Math.abs(graphics.fovOffset - p.fovOffset) < 0.01 &&
      Math.abs(graphics.contrast - p.contrast) < 0.005
    ) {
      return tier;
    }
  }
  return 'custom';
}

export type CameraMode = 'chase_close' | 'chase_wide' | 'hood';

export type PlayerPaintId = 'rust' | 'bone' | 'obsidian' | 'crimson' | 'cobalt' | 'military';

export type PlayerVehicleId =
  | 'war_rig'
  | 'rx7_stock'
  | 'rx7_veilside'
  | 'madmax_sports'
  | 'rammer'
  | 'blocker'
  | 'nitro_addict'
  | 'clean_killer'
  | 'wildcard';

export interface PlayerVehicleOption {
  id: PlayerVehicleId;
  label: string;
  shortLabel: string;
  source: 'procedural' | 'glb';
  category?: 'garage' | 'wasteland';
  tintable?: boolean;
  tag: string;
  archetype?: BotArchetype | 'player';
  modelUrl?: string;
  sizeMb?: number;
  defaultYaw?: number;
  targetLength?: number;
  number: string;
}

export const PLAYER_VEHICLES: readonly PlayerVehicleOption[] = [
  { id: 'war_rig', label: 'WAR RIG #07', shortLabel: 'WAR RIG', source: 'glb', category: 'wasteland', tintable: true, tag: 'MUSCLE', archetype: 'player', modelUrl: '/models/car_war_rig.glb', sizeMb: 0.3, defaultYaw: 0, targetLength: 6.58, number: '07' },
  { id: 'rx7_stock', label: 'MAZDA RX-7', shortLabel: 'RX-7', source: 'glb', category: 'garage', tintable: false, tag: '3D · 0.3 MB', modelUrl: '/models/mazda_rx-7_car.glb', sizeMb: 0.3, defaultYaw: 0, targetLength: 6.13, number: '07' },
  { id: 'rx7_veilside', label: 'VEILSIDE RX-7', shortLabel: 'VEILSIDE', source: 'glb', category: 'garage', tintable: false, tag: '3D · 3.9 MB', modelUrl: '/models/1997_veilside_fortune_mazda_rx-7_fd_tokyo_drift.glb', sizeMb: 3.9, defaultYaw: 0, targetLength: 6.19, number: '97' },
  { id: 'madmax_sports', label: 'MADMAX INTERCEPTOR', shortLabel: 'MADMAX', source: 'glb', category: 'garage', tintable: false, tag: '3D · 2.4 MB', modelUrl: '/models/madmax_sports_car.glb?v=2', sizeMb: 2.4, defaultYaw: 0, targetLength: 6.56, number: '00' },
  { id: 'rammer', label: 'THE RAMMER', shortLabel: 'RAMMER', source: 'glb', category: 'wasteland', tintable: true, tag: 'SPIKED', archetype: 'rammer', modelUrl: '/models/car_rammer.glb', sizeMb: 0.3, defaultYaw: 0, targetLength: 6.58, number: '13' },
  { id: 'blocker', label: 'THE BLOCKER', shortLabel: 'TANKER', source: 'glb', category: 'wasteland', tintable: true, tag: '6X6 RIG', archetype: 'blocker', modelUrl: '/models/car_blocker.glb', sizeMb: 0.4, defaultYaw: 0, targetLength: 7.19, number: '44' },
  { id: 'nitro_addict', label: 'NITRO ADDICT', shortLabel: 'NITRO', source: 'glb', category: 'wasteland', tintable: true, tag: 'DUNE', archetype: 'nitro_addict', modelUrl: '/models/car_nitro_addict.glb', sizeMb: 0.3, defaultYaw: 0, targetLength: 6.06, number: '88' },
  { id: 'clean_killer', label: 'CLEAN KILLER', shortLabel: 'INTERCEPT', source: 'glb', category: 'wasteland', tintable: true, tag: 'AERO', archetype: 'clean_killer', modelUrl: '/models/car_clean_killer.glb', sizeMb: 0.3, defaultYaw: 0, targetLength: 6.78, number: '01' },
  { id: 'wildcard', label: 'THE WILDCARD', shortLabel: 'WILDCARD', source: 'glb', category: 'wasteland', tintable: true, tag: 'TWIN V8', archetype: 'wildcard', modelUrl: '/models/car_wildcard.glb', sizeMb: 0.3, defaultYaw: 0, targetLength: 6.58, number: '69' },
] as const;

export interface PaintOption {
  id: PlayerPaintId;
  label: string;
  bodyHex: string;
  accentHex: string;
  stripeHex: string;
}

export const PLAYER_PAINTS: readonly PaintOption[] = [
  { id: 'rust', label: 'OXIDE RUST', bodyHex: '#B84418', accentHex: '#F2C200', stripeHex: '#EFE6D4' },
  { id: 'crimson', label: 'CANDY CRIMSON', bodyHex: '#8F171A', accentHex: '#E8A838', stripeHex: '#EFE6D4' },
  { id: 'cobalt', label: 'COBALT PEARL', bodyHex: '#1A4678', accentHex: '#7CC4FA', stripeHex: '#F2F4F8' },
  { id: 'military', label: 'OLIVE TACTICAL', bodyHex: '#3F4A32', accentHex: '#D97A2B', stripeHex: '#CFC2A8' },
  { id: 'bone', label: 'BONE DUST', bodyHex: '#CFC2A8', accentHex: '#C75B21', stripeHex: '#2A2320' },
  { id: 'obsidian', label: 'OBSIDIAN IRON', bodyHex: '#1C1D22', accentHex: '#F2C200', stripeHex: '#C75B21' },
] as const;

export interface DifficultyConfig {
  id: DifficultyId;
  label: string;
  summary: string;
  botSpeedScale: number;
  botAggression: number;
  botMistakeRate: number;
  rubberBandStrength: number;
}

export const DIFFICULTIES: Record<DifficultyId, DifficultyConfig> = {
  rookie: {
    id: 'rookie',
    label: 'ROOKIE',
    summary: 'Wider lines, forgiving contact.',
    botSpeedScale: 0.85,
    botAggression: 0.45,
    botMistakeRate: 0.36,
    rubberBandStrength: 0.08,
  },
  pro: {
    id: 'pro',
    label: 'PRO',
    summary: 'Hard packs, brutal blocking.',
    botSpeedScale: 0.98,
    botAggression: 0.78,
    botMistakeRate: 0.16,
    rubberBandStrength: 0.06,
  },
  warlord: {
    id: 'warlord',
    label: 'WARLORD',
    summary: 'No mercy. Pack hunts together.',
    botSpeedScale: 1.07,
    botAggression: 1.0,
    botMistakeRate: 0.06,
    rubberBandStrength: 0.05,
  },
};

export type BotArchetype =
  | 'rammer'
  | 'blocker'
  | 'nitro_addict'
  | 'clean_killer'
  | 'wildcard';

export interface BotProfile {
  id: string;
  name: string;
  number: string;
  archetype: BotArchetype;
  carLabel: string;
  color: string;
  accent: string;
  baseSpeedFactor: number;
  cornerSkill: number;
  aggression: number;
  blockFactor: number;
  nitroWaste: number;
  erraticness: number;
  preferredLane: number; // -1..1 normalized across road width
  gridSlot: number;
}

export const BOT_PROFILES: readonly BotProfile[] = [
  {
    id: 'bot_rammer',
    name: 'THE RAMMER',
    number: '13',
    archetype: 'rammer',
    carLabel: 'Spiked Buggy-Muscle',
    color: '#7A2616',
    accent: '#EFE6D4',
    baseSpeedFactor: 0.97,
    cornerSkill: 0.82,
    aggression: 0.98,
    blockFactor: 0.45,
    nitroWaste: 0.4,
    erraticness: 0.25,
    preferredLane: -0.25,
    gridSlot: 1,
  },
  {
    id: 'bot_blocker',
    name: 'THE BLOCKER',
    number: '44',
    archetype: 'blocker',
    carLabel: 'Armored Tanker-Car',
    color: '#5C4A32',
    accent: '#F2C200',
    baseSpeedFactor: 0.95,
    cornerSkill: 0.68,
    aggression: 0.55,
    blockFactor: 0.98,
    nitroWaste: 0.25,
    erraticness: 0.12,
    preferredLane: 0.0,
    gridSlot: 2,
  },
  {
    id: 'bot_nitro',
    name: 'NITRO ADDICT',
    number: '88',
    archetype: 'nitro_addict',
    carLabel: 'Skeletal Dune Racer',
    color: '#D6A500',
    accent: '#2A2320',
    baseSpeedFactor: 0.99,
    cornerSkill: 0.64,
    aggression: 0.4,
    blockFactor: 0.2,
    nitroWaste: 0.96,
    erraticness: 0.42,
    preferredLane: 0.4,
    gridSlot: 3,
  },
  {
    id: 'bot_clean',
    name: 'CLEAN KILLER',
    number: '01',
    archetype: 'clean_killer',
    carLabel: 'Rusted Interceptor',
    color: '#B8AD99',
    accent: '#C75B21',
    baseSpeedFactor: 1.035,
    cornerSkill: 0.97,
    aggression: 0.25,
    blockFactor: 0.35,
    nitroWaste: 0.15,
    erraticness: 0.05,
    preferredLane: -0.1,
    gridSlot: 4,
  },
  {
    id: 'bot_wildcard',
    name: 'THE WILDCARD',
    number: '69',
    archetype: 'wildcard',
    carLabel: 'Twin-Engine Monster',
    color: '#413834',
    accent: '#C75B21',
    baseSpeedFactor: 0.98,
    cornerSkill: 0.78,
    aggression: 0.72,
    blockFactor: 0.4,
    nitroWaste: 0.55,
    erraticness: 0.92,
    preferredLane: 0.2,
    gridSlot: 5,
  },
] as const;

export const PHYSICS_CONSTANTS = {
  fixedDt: 1 / 60,
  gravity: 5.5, // Tuned lunar sweet spot (~2s airtime on jump; real Moon = 1.62)
  baseTopSpeed: 105.0, // 378 km/h (m/s) - calibrated for 10x scaled hyper-circuits
  boostTopSpeed: 146.0, // 525.6 km/h (m/s) - overdrive nitro supersonic top end
  supersonicSpeedKmh: 380.0, // Sound-barrier Mach cone / sonic boom threshold
  offTrackMaxSpeed: 58.0, // ~208.8 km/h penalty on loose regolith
  reverseMaxSpeed: 22.0,
  totalLaps: 1,
  checkpointCount: 8,
  carRadius: 1.55,
  carLength: 4.9,
  carWidth: 2.35,
} as const;

export interface InputState {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  drift: boolean;
  boost: boolean;
  resetPressed: boolean;
}

export interface RaceRacerResult {
  id: string;
  name: string;
  number: string;
  isPlayer: boolean;
  archetypeLabel: string;
  color: string;
  position: number;
  finished: boolean;
  totalTime: number;
  bestLap: number | null;
  lapsCompleted: number;
  damageStage: number;
}

export interface RaceResultsSnapshot {
  mapId: MapId;
  mapName: string;
  playerPosition: number;
  totalTime: number;
  bestLap: number | null;
  difficulty: DifficultyId;
  standings: RaceRacerResult[];
}

export type TrackSectionId =
  | 'scrap_colony_start'
  | 'crater_bowl'
  | 'bone_pass'
  | 'the_jump'
  | 'earthrise_straight';

export interface HudSnapshot {
  phase: GamePhase;
  mapId: MapId;
  mapName: string;
  countdownValue: number; // 3, 2, 1, 0 (GO)
  position: number;
  totalRacers: number;
  lap: number;
  totalLaps: number;
  raceTime: number;
  currentLapTime: number;
  bestLapTime: number | null;
  speedKmh: number;
  gear: string;
  gearNum?: number;
  engineRpm?: number;
  autoGear?: boolean;
  supersonic?: boolean;
  machLevel?: number;
  shiftLight?: 'off' | 'amber' | 'optimal' | 'redline';
  gearShiftPulse?: number;
  perfectShiftFlash?: boolean;
  boost: number; // 0..100
  boosting: boolean;
  drifting: boolean;
  drafting: boolean;
  driftCharge: number; // 0..1 fill toward slingshot mini-turbo
  shunts: number;
  airborne: boolean;
  airTime: number;
  wrongWay: boolean;
  offTrack: boolean;
  damageStage: number; // 0..3
  finalLap: boolean;
  sectionLabel: string;
  toastText: string;
  rendererBackend: 'webgpu' | 'webgl2';
  qualityTier: QualityTier;
  graphicsPreset: GraphicsPresetMode;
  showFps: boolean;
  speedLinesEnabled: boolean;
  cameraMode: CameraMode;
  fps: number;
  frameTimeMs?: number;
  frameBoost?: FrameBoostMode;
  drsScale?: number;
  effectiveResPct?: number;
  exploreMode?: boolean;
  playerX?: number;
  playerZ?: number;
  headingDeg?: number;
  altitudeM?: number;
  nearestLandmark?: string;
  nearestLandmarkDist?: number;
  closestRivalGapM?: number;
  closestRivalLabel?: string;
  closestRivalThreat?: string;
  muted: boolean;
  mpWaiting?: boolean;
  launchQuality: '' | 'PERFECT' | 'BURNOUT' | 'STALL';
  launchRpm?: number; // 0..1 live rev needle during countdown sweet-spot launch
  impactFlash: number; // 0..1 red-rust ram flash
  rivalMarkers: Array<{
    id: string;
    label: string;
    color: string;
    sx: number;
    sy: number;
    dist: number;
    revenge?: boolean;
    intent?: 'race' | 'draft' | 'overtake' | 'block' | 'ram' | 'revenge' | 'overdrive';
    isAce?: boolean;
  }>;
  minimapRacers: Array<{ id: string; name?: string; x: number; z: number; yaw: number; s?: number; color: string; isPlayer: boolean }>;
}

export interface MapRecord {
  raceTime: number | null;
  bestLap: number | null;
}

export interface CarFinishSettings {
  rustLevel: number; // 0..1
  mudLevel: number; // 0..1
  glossLevel: number; // 0..1
}

export interface PersistedSettings {
  mapId: MapId;
  difficulty: DifficultyId;
  paint: PlayerPaintId;
  vehicle: PlayerVehicleId;
  carFinish: CarFinishSettings;
  quality: GraphicsPresetMode;
  graphics: GraphicsSettings;
  muted: boolean;
  bestRaceTime: number | null;
  bestLapTime: number | null;
  bestRecordsByMap: Partial<Record<MapId, MapRecord>>;
  credits: number;
  driverLevel: number;
}

export const DEFAULT_SETTINGS: PersistedSettings = {
  mapId: 'frontier',
  difficulty: 'pro',
  paint: 'rust',
  vehicle: 'war_rig',
  carFinish: { rustLevel: 0.62, mudLevel: 0.78, glossLevel: 0.86 },
  quality: 'auto',
  graphics: { ...GRAPHICS_PRESETS.high, frameBoost: 'balanced' },
  muted: false,
  bestRaceTime: null,
  bestLapTime: null,
  bestRecordsByMap: {},
  credits: 50000,
  driverLevel: 1,
};
