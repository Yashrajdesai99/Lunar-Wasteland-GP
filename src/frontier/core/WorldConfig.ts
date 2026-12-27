export type RegionId =
  | 'scarred_dunes'
  | 'iron_graveyard'
  | 'black_canyon'
  | 'burning_refinery'
  | 'salt_crossroads';

export type WeatherId =
  | 'clear'
  | 'light_dust'
  | 'approaching_storm'
  | 'heavy_storm'
  | 'dramatic_cloudy';

export type QualityPresetId = 'low' | 'medium' | 'high' | 'ultra';

export type CameraMode = 'first_person' | 'third_person' | 'aerial';

export interface RegionDefinition {
  readonly id: RegionId;
  readonly name: string;
  readonly subtitle: string;
  readonly centerX: number;
  readonly centerZ: number;
  readonly radius: number;
  readonly spawnX: number;
  readonly spawnZ: number;
  readonly spawnYaw: number;
}

export interface QualityPreset {
  readonly id: QualityPresetId;
  readonly label: string;
  readonly pixelRatioCap: number;
  readonly shadowsEnabled: boolean;
  readonly shadowMapSize: number;
  readonly shadowDistance: number;
  readonly chunkViewRadius: number;
  readonly lod0Radius: number;
  readonly lod1Radius: number;
  readonly lod0Segments: number;
  readonly lod1Segments: number;
  readonly lod2Segments: number;
  readonly dustCount: number;
  readonly propDensity: number;
  readonly postProcessing: boolean;
  readonly bloomEnabled: boolean;
  readonly smaaEnabled: boolean;
  readonly anisotropy: number;
}

export interface WeatherPreset {
  readonly id: WeatherId;
  readonly label: string;
  readonly fogDensity: number;
  readonly fogColor: number;
  readonly hazeStrength: number;
  readonly cloudCover: number;
  readonly cloudDarkness: number;
  readonly sunIntensityScale: number;
  readonly ambientScale: number;
  readonly windSpeed: number;
  readonly dustOpacity: number;
  readonly dustScale: number;
  readonly exposureOffset: number;
}

export const WORLD_CONFIG = {
  /** Deterministic world seed so identical terrain, roads & clusters regenerate consistently. */
  SEED: 20771337,
  /** Full planned open-world footprint in metres (16 × 16 km). */
  FULL_WORLD_SIZE: 16_000,
  /** Initial playable streamed terrain footprint in metres (2,048 × 2,048 m). */
  PLAYABLE_SIZE: 2_048,
  /** Half playable span: [-1024, +1024]. */
  HALF_PLAYABLE: 1_024,
  /** Single chunk dimension in metres (256 × 256 m). */
  CHUNK_SIZE: 256,
  /** Initial chunk grid dimension (8 × 8 = 64 chunks). */
  GRID_COUNT: 8,
  /** Min/max world elevation bounds for heightfield clamping and UI readout. */
  MIN_ELEVATION: -24,
  MAX_ELEVATION: 145,
  /** Outer horizon continuation skirt reaches 8,000 m radius (16 × 16 km world). */
  HORIZON_RADIUS: 7_800,
  /** Default ground-level player dimensions (metres). */
  PLAYER_EYE_HEIGHT: 1.72,
  PLAYER_CAPSULE_HALF_HEIGHT: 0.56,
  PLAYER_CAPSULE_RADIUS: 0.36,
  PLAYER_WALK_SPEED: 11.5,
  PLAYER_SPRINT_SPEED: 28.0,
  PLAYER_JUMP_SPEED: 7.4,
  /** Initial evaluation spawn: scenic ridge on the Main Desert Highway in Scarred Dunes facing Crossroads/Refinery/Scrapyard. */
  SPAWN_X: -368,
  SPAWN_Z: 512,
  SPAWN_YAW: -0.68, // radians looking roughly North-East down the highway
} as const;

export const REGIONS: readonly RegionDefinition[] = [
  {
    id: 'scarred_dunes',
    name: 'SCARRED DUNES',
    subtitle: 'Wind-carved dunes & buried highway convoy',
    centerX: -460,
    centerZ: 400,
    radius: 540,
    spawnX: -368,
    spawnZ: 512,
    spawnYaw: -0.68,
  },
  {
    id: 'iron_graveyard',
    name: 'IRON GRAVEYARD',
    subtitle: 'Scrapyard tower, cranes & vehicle skeletons',
    centerX: 480,
    centerZ: 360,
    radius: 520,
    spawnX: 342,
    spawnZ: 422,
    spawnYaw: -1.16,
  },
  {
    id: 'black_canyon',
    name: 'BLACK CANYON',
    subtitle: 'Layered cliffs, rock arches & broken bridge',
    centerX: -430,
    centerZ: -440,
    radius: 540,
    spawnX: -305,
    spawnZ: -175,
    spawnYaw: 0.38,
  },
  {
    id: 'burning_refinery',
    name: 'BURNING REFINERY',
    subtitle: 'Distillation towers, oil tanks & flare stacks',
    centerX: 470,
    centerZ: -420,
    radius: 520,
    spawnX: 245,
    spawnZ: -200,
    spawnYaw: -0.78,
  },
  {
    id: 'salt_crossroads',
    name: 'ALKALI CROSSROADS',
    subtitle: 'Cracked salt flat & regional highway junction',
    centerX: 10,
    centerZ: 20,
    radius: 260,
    spawnX: -25,
    spawnZ: 120,
    spawnYaw: -0.15,
  },
] as const;

export const QUALITY_PRESETS: Record<QualityPresetId, QualityPreset> = {
  low: {
    id: 'low',
    label: 'Low',
    pixelRatioCap: 1.0,
    shadowsEnabled: false,
    shadowMapSize: 1024,
    shadowDistance: 120,
    chunkViewRadius: 3000,
    lod0Radius: 290,
    lod1Radius: 680,
    lod0Segments: 48,
    lod1Segments: 24,
    lod2Segments: 12,
    dustCount: 900,
    propDensity: 0.5,
    postProcessing: false,
    bloomEnabled: false,
    smaaEnabled: false,
    anisotropy: 2,
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    pixelRatioCap: 1.15,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowDistance: 165,
    chunkViewRadius: 3000,
    lod0Radius: 340,
    lod1Radius: 780,
    lod0Segments: 48,
    lod1Segments: 24,
    lod2Segments: 12,
    dustCount: 1500,
    propDensity: 0.85,
    postProcessing: true,
    bloomEnabled: true,
    smaaEnabled: false,
    anisotropy: 4,
  },
  high: {
    id: 'high',
    label: 'High',
    pixelRatioCap: 1.75,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowDistance: 260,
    chunkViewRadius: 3000,
    lod0Radius: 480,
    lod1Radius: 960,
    lod0Segments: 96,
    lod1Segments: 48,
    lod2Segments: 20,
    dustCount: 3000,
    propDensity: 1.0,
    postProcessing: true,
    bloomEnabled: true,
    smaaEnabled: true,
    anisotropy: 8,
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    pixelRatioCap: 2.0,
    shadowsEnabled: true,
    shadowMapSize: 4096,
    shadowDistance: 340,
    chunkViewRadius: 3000,
    lod0Radius: 620,
    lod1Radius: 1120,
    lod0Segments: 128,
    lod1Segments: 64,
    lod2Segments: 24,
    dustCount: 4500,
    propDensity: 1.2,
    postProcessing: true,
    bloomEnabled: true,
    smaaEnabled: true,
    anisotropy: 8,
  },
};

export const WEATHER_PRESETS: Record<WeatherId, WeatherPreset> = {
  clear: {
    id: 'clear',
    label: 'Clear Desert',
    fogDensity: 0.00042,
    fogColor: 0xcab092,
    hazeStrength: 0.25,
    cloudCover: 0.22,
    cloudDarkness: 0.08,
    sunIntensityScale: 1.0,
    ambientScale: 1.0,
    windSpeed: 5.5,
    dustOpacity: 0.16,
    dustScale: 0.85,
    exposureOffset: 0.0,
  },
  light_dust: {
    id: 'light_dust',
    label: 'Light Wind & Dust',
    fogDensity: 0.00072,
    fogColor: 0xc4a17d,
    hazeStrength: 0.45,
    cloudCover: 0.34,
    cloudDarkness: 0.18,
    sunIntensityScale: 0.88,
    ambientScale: 1.04,
    windSpeed: 12.0,
    dustOpacity: 0.34,
    dustScale: 1.05,
    exposureOffset: -0.02,
  },
  approaching_storm: {
    id: 'approaching_storm',
    label: 'Approaching Sandstorm',
    fogDensity: 0.00145,
    fogColor: 0xb18359,
    hazeStrength: 0.72,
    cloudCover: 0.68,
    cloudDarkness: 0.46,
    sunIntensityScale: 0.62,
    ambientScale: 0.92,
    windSpeed: 22.0,
    dustOpacity: 0.62,
    dustScale: 1.35,
    exposureOffset: -0.04,
  },
  heavy_storm: {
    id: 'heavy_storm',
    label: 'Heavy Dust Storm',
    fogDensity: 0.0031,
    fogColor: 0x996a43,
    hazeStrength: 0.94,
    cloudCover: 0.88,
    cloudDarkness: 0.66,
    sunIntensityScale: 0.34,
    ambientScale: 0.78,
    windSpeed: 34.0,
    dustOpacity: 0.9,
    dustScale: 1.75,
    exposureOffset: -0.06,
  },
  dramatic_cloudy: {
    id: 'dramatic_cloudy',
    label: 'Dramatic Overcast',
    fogDensity: 0.00066,
    fogColor: 0x9fa3a6,
    hazeStrength: 0.38,
    cloudCover: 0.82,
    cloudDarkness: 0.52,
    sunIntensityScale: 0.48,
    ambientScale: 1.18,
    windSpeed: 14.5,
    dustOpacity: 0.22,
    dustScale: 0.95,
    exposureOffset: 0.08,
  },
};

export function getRegionDef(id: RegionId): RegionDefinition {
  return REGIONS.find((r) => r.id === id) ?? REGIONS[0];
}
