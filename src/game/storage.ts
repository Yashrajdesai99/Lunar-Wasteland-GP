import {
  DEFAULT_SETTINGS,
  FRAME_BOOST_MODES,
  GRAPHICS_PRESETS,
  MAP_IDS,
  PLAYER_PAINTS,
  PLAYER_VEHICLES,
  QUALITY_TIERS,
  type CarFinishSettings,
  type DrawDistanceLevel,
  type FpsCapOption,
  type FrameBoostMode,
  type GraphicsPresetMode,
  type GraphicsSettings,
  type MapId,
  type MapRecord,
  type ParticleQualityLevel,
  type PersistedSettings,
  type PlayerPaintId,
  type PlayerVehicleId,
  type QualityTier,
  type ShadowQualityLevel,
} from './types';

const STORAGE_KEY = 'lunar_wasteland_gp_v1';

const VALID_SHADOW_LEVELS: readonly ShadowQualityLevel[] = ['off', 'low', 'medium', 'high', 'ultra'];
const VALID_DRAW_LEVELS: readonly DrawDistanceLevel[] = ['near', 'normal', 'far', 'ultra', 'extreme'];
const VALID_PARTICLE_LEVELS: readonly ParticleQualityLevel[] = ['off', 'low', 'medium', 'high', 'ultra', 'extreme'];
const VALID_FPS_CAPS: readonly FpsCapOption[] = [0, 30, 60, 90, 120, 144];

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function sanitizeGraphics(raw: unknown, fallbackPreset: GraphicsPresetMode): GraphicsSettings {
  const baseTier: QualityTier =
    fallbackPreset !== 'auto' && fallbackPreset !== 'custom' ? fallbackPreset : 'high';
  const base = { ...GRAPHICS_PRESETS[baseTier] };
  if (!raw || typeof raw !== 'object') return base;
  const g = raw as Partial<GraphicsSettings>;
  const bool = (v: unknown, fb: boolean) => (typeof v === 'boolean' ? v : fb);
  return {
    shadows: bool(g.shadows, base.shadows),
    ambientOcclusion: bool(g.ambientOcclusion, base.ambientOcclusion),
    bloom: bool(g.bloom, base.bloom),
    anamorphicFlare: bool(g.anamorphicFlare, base.anamorphicFlare),
    heatHaze: bool(g.heatHaze, base.heatHaze),
    motionBlur: bool(g.motionBlur, base.motionBlur),
    chromaticAberration: bool(g.chromaticAberration, base.chromaticAberration),
    filmGrain: bool(g.filmGrain, base.filmGrain),
    vignette: bool(g.vignette, base.vignette),
    colorGrading: bool(g.colorGrading, base.colorGrading),
    particles: bool(g.particles, base.particles),
    tireTracks: bool(g.tireTracks, base.tireTracks),
    speedLines: bool(g.speedLines, base.speedLines),
    cameraShake: bool(g.cameraShake, base.cameraShake),
    showFps: bool(g.showFps, base.showFps),
    frameBoost: FRAME_BOOST_MODES.includes(g.frameBoost as FrameBoostMode)
      ? (g.frameBoost as FrameBoostMode)
      : base.frameBoost,
    resolutionScale: clampNum(g.resolutionScale, base.resolutionScale, 0.5, 1.5),
    fpsCap: VALID_FPS_CAPS.includes(g.fpsCap as FpsCapOption) ? (g.fpsCap as FpsCapOption) : base.fpsCap,
    shadowQuality: VALID_SHADOW_LEVELS.includes(g.shadowQuality as ShadowQualityLevel)
      ? (g.shadowQuality as ShadowQualityLevel)
      : base.shadowQuality,
    drawDistance: VALID_DRAW_LEVELS.includes(g.drawDistance as DrawDistanceLevel)
      ? (g.drawDistance as DrawDistanceLevel)
      : base.drawDistance,
    particleQuality: VALID_PARTICLE_LEVELS.includes(g.particleQuality as ParticleQualityLevel)
      ? (g.particleQuality as ParticleQualityLevel)
      : base.particleQuality,
    brightness: clampNum(g.brightness, base.brightness, 0.75, 1.35),
    bloomIntensity: clampNum(g.bloomIntensity, base.bloomIntensity, 0, 1.5),
    fovOffset: clampNum(g.fovOffset, base.fovOffset, -10, 15),
    contrast: clampNum(g.contrast, base.contrast, 0.9, 1.2),
  };
}

function sanitizeCarFinish(raw: unknown): CarFinishSettings {
  const fb = DEFAULT_SETTINGS.carFinish;
  if (!raw || typeof raw !== 'object') return { ...fb };
  const f = raw as Partial<CarFinishSettings>;
  return {
    rustLevel: clampNum(f.rustLevel, fb.rustLevel, 0, 1),
    mudLevel: clampNum(f.mudLevel, fb.mudLevel, 0, 1),
    glossLevel: clampNum(f.glossLevel, fb.glossLevel, 0, 1),
  };
}

export function loadSettings(): PersistedSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, graphics: { ...DEFAULT_SETTINGS.graphics } };
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
    const rawQuality = parsed.quality;
    const quality: GraphicsPresetMode =
      rawQuality === 'auto' ||
      rawQuality === 'custom' ||
      QUALITY_TIERS.includes(rawQuality as QualityTier)
        ? (rawQuality as GraphicsPresetMode)
        : DEFAULT_SETTINGS.quality;

    const mapId: MapId = MAP_IDS.includes(parsed.mapId as MapId)
      ? (parsed.mapId as MapId)
      : DEFAULT_SETTINGS.mapId;

    const bestRecordsByMap: Partial<Record<MapId, MapRecord>> = {};
    if (parsed.bestRecordsByMap && typeof parsed.bestRecordsByMap === 'object') {
      for (const id of MAP_IDS) {
        const rec = parsed.bestRecordsByMap[id];
        if (rec && typeof rec === 'object') {
          bestRecordsByMap[id] = {
            raceTime: typeof rec.raceTime === 'number' && Number.isFinite(rec.raceTime) ? rec.raceTime : null,
            bestLap: typeof rec.bestLap === 'number' && Number.isFinite(rec.bestLap) ? rec.bestLap : null,
          };
        }
      }
    }
    const legacyRace = typeof parsed.bestRaceTime === 'number' && Number.isFinite(parsed.bestRaceTime) ? parsed.bestRaceTime : null;
    const legacyLap = typeof parsed.bestLapTime === 'number' && Number.isFinite(parsed.bestLapTime) ? parsed.bestLapTime : null;
    if (!bestRecordsByMap.crater_circuit && (legacyRace !== null || legacyLap !== null)) {
      bestRecordsByMap.crater_circuit = { raceTime: legacyRace, bestLap: legacyLap };
    }
    const activeRec = bestRecordsByMap[mapId];

    return {
      mapId,
      difficulty:
        parsed.difficulty === 'rookie' || parsed.difficulty === 'pro' || parsed.difficulty === 'warlord'
          ? parsed.difficulty
          : DEFAULT_SETTINGS.difficulty,
      paint: PLAYER_PAINTS.some((p) => p.id === parsed.paint)
        ? (parsed.paint as PlayerPaintId)
        : DEFAULT_SETTINGS.paint,
      vehicle: PLAYER_VEHICLES.some((v) => v.id === parsed.vehicle)
        ? (parsed.vehicle as PlayerVehicleId)
        : DEFAULT_SETTINGS.vehicle,
      carFinish: sanitizeCarFinish(parsed.carFinish),
      quality,
      graphics: sanitizeGraphics(parsed.graphics, quality),
      muted: Boolean(parsed.muted),
      bestRaceTime: activeRec?.raceTime ?? (mapId === 'crater_circuit' ? legacyRace : null),
      bestLapTime: activeRec?.bestLap ?? (mapId === 'crater_circuit' ? legacyLap : null),
      bestRecordsByMap,
      credits: Math.round(clampNum(parsed.credits, DEFAULT_SETTINGS.credits, 0, 99999999)),
      driverLevel: Math.round(clampNum(parsed.driverLevel, DEFAULT_SETTINGS.driverLevel, 1, 999)),
    };
  } catch {
    return { ...DEFAULT_SETTINGS, graphics: { ...DEFAULT_SETTINGS.graphics } };
  }
}

export function saveSettings(settings: PersistedSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}
