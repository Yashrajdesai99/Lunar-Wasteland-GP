import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import {
  createCinematicPostPipeline,
  type CinematicPostPipeline,
} from '../visuals/postProcessing';
import { HelmetAudioEngine } from '../audio/helmetAudio';
import {
  buildResultsSnapshot,
  createInitialRacerProgress,
  getRacerPosition,
  updateRacerProgress,
  type RacerProgress,
} from '../game/raceState';
import {
  BOT_PROFILES,
  DEFAULT_SETTINGS,
  DIFFICULTIES,
  FRAME_BOOST_MODES,
  GRAPHICS_PRESETS,
  PHYSICS_CONSTANTS,
  PLAYER_PAINTS,
  PLAYER_VEHICLES,
  TRACK_MAPS,
  type BootProgress,
  type CameraMode,
  type CarFinishSettings,
  type DifficultyId,
  type FrameBoostMode,
  type GamePhase,
  type GraphicsPresetMode,
  type GraphicsSettings,
  type HudSnapshot,
  type InputState,
  type MapId,
  type PlayerPaintId,
  type PlayerVehicleId,
  type QualityTier,
  type RaceResultsSnapshot,
  wrapAnglePi,
} from '../game/types';
import { getCircuitPois, type MapPoi } from '../hud/topoMapCanvas';
import { BotController } from '../opponents/BotController';
import { NetworkController } from '../opponents/NetworkController';
import type { OpponentController } from '../opponents/OpponentController';
import type { CarNetState, MultiplayerSession } from '../multiplayer/roomManager';
import { CraterCircuit, DEFAULT_TRACK_SAMPLES, EARTH_DIRECTION } from '../track/circuit';
import {
  DEFAULT_VEHICLE_COLLIDER,
  PlayerVehiclePhysics,
} from '../vehicle/playerPhysics';
import { buildWarCar, type WarCarRig } from '../vehicle/warCarBuilder';
import {
  disposeGlbCarCache,
  loadGlbWarCar,
  setCarEnvironmentLighting,
  setCarFinishTuning,
  setCarPaintTint,
} from '../vehicle/glbCarAdapter';
import { TireTrackPool, WastelandParticlePool } from '../visuals/particles';
import {
  createProceduralTexturesAsync,
  type ProceduralTexturePack,
} from '../visuals/textures';
import {
  disposeCachedMdxTextures,
  getCachedMdxTextures,
  preloadMdxTexturesAsync,
} from '../visuals/mdxTextures';
import {
  computeAdaptiveQualityTier,
  createCompressedAssetPipeline,
  getCappedPixelRatio,
  getDrawDistanceScale,
  getDustEmitInterval,
  getParticleDensityScale,
  isAndroidDevice,
  type AdaptiveQualityState,
  type CompressedAssetPipeline,
} from '../visuals/assetPipeline';
import { buildLunarWorld, type WorldHandles } from '../visuals/worldBuilder';
import { createHdriSkyBundle } from '../visuals/hdriSky';
import { getSoftShadowParams } from '../visuals/subsurfaceScattering';
import {
  clearGeometryBufferCache,
  generateLunarTerrainBuffersAsync,
  generateMdxFloorBuffersAsync,
} from '../visuals/geometryWorkerPool';
import {
  TransitionController,
  collectRenderableMeshes,
  compileObjectsAsyncChunked,
  disposeInSlices,
  initTexturesGradually,
  throwIfAborted,
  yieldToMainThread,
  type TransitionKind,
  type TransitionStatus,
} from './transitionPipeline';
import { createAdaptiveRenderer, type RendererHandle } from './rendererFactory';

export interface GameEngineCallbacks {
  onPhaseChange: (phase: GamePhase) => void;
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onResults: (results: RaceResultsSnapshot) => void;
  onBestRecord: (raceTime: number | null, lapTime: number | null, mapId: MapId) => void;
  onVehicleStatus?: (status: { loading: boolean; progress: number; error: string | null }) => void;
  onTransitionStatus?: (status: TransitionStatus) => void;
  onBootProgress?: (p: BootProgress) => void;
  onResolvedQuality?: (tier: QualityTier, graphics: GraphicsSettings) => void;
  onContextLoss?: (lost: boolean) => void;
}

type WorldUpdateWithCamera = (
  time: number,
  cameraPos?: THREE.Vector3,
  lodScale?: number,
  camera?: THREE.Camera
) => void;

type ParticleUpdateWithCamera = (dt: number, camera?: THREE.Camera) => void;

interface ExtendedPostUpdateParams {
  time: number;
  blurStrength: number;
  boostFactor: number;
  impactFlash: number;
  aoStrength?: number;
  heatStrength?: number;
  heatSources?: Float32Array;
  heatSourceCount?: number;
  horizonY?: number;
  bloomEnabled?: boolean;
  bloomStrength?: number;
  anamorphicEnabled?: boolean;
  chromaticAberrationEnabled?: boolean;
  filmGrainEnabled?: boolean;
  vignetteEnabled?: boolean;
  colorGradingEnabled?: boolean;
  contrast?: number;
  gradeProfile?: 'wasteland' | 'mdx' | 'frontier';
  energyPulse?: number;
  taaEnabled?: boolean;
  taaReset?: boolean;
}

interface WakeAdvectCapable {
  advectWake?: (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    radius: number,
    strength: number,
    dt: number
  ) => void;
  emitDebris?: (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    count?: number
  ) => void;
}

interface WorldExtHandles {
  isPointOccluded?: (camPos: THREE.Vector3, targetPos: THREE.Vector3, radius: number) => boolean;
  isOccluded?: (camPos: THREE.Vector3, x: number, y: number, z: number, radius: number) => boolean;
  setCameraFrustum?: (frustum: THREE.Frustum | null) => void;
  getStats?: () => {
    culledFrustum: number;
    culledOcclusion: number;
    impostorCount: number;
    quantBytesSaved: number;
    batchedCount: number;
  };
}

interface LodCapableRig {
  applyLod?: (distToCamera: number) => void;
}

interface ExtendedAudioInput {
  dt: number;
  active: boolean;
  racing: boolean;
  paused: boolean;
  speedKmh: number;
  throttle: number;
  boosting: boolean;
  airborne: boolean;
  offTrack: boolean;
  closestRivalDist: number;
  revengeNearby: boolean;
  damageStage: number;
  gearNum: number;
  engineRpm?: number;
  finalLap: boolean;
  engineProfile?: 'v8' | 'rotary';
}

interface LunarPerfSnapshot {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  fps: number;
  culledRivals: number;
  culledFrustum: number;
  culledOcclusion: number;
  impostorCount: number;
  quantBytesSaved: number;
  batchedCount: number;
  engineProfile: 'v8' | 'rotary';
  vehicleId: PlayerVehicleId;
  drsScale: number;
  frameBoost: FrameBoostMode;
  effectiveResPct: number;
  exploreMode: boolean;
}

const CAMERA_MODES: readonly CameraMode[] = ['chase_close', 'chase_wide', 'hood'];

const PLAYER_WHEEL_DEFS: ReadonlyArray<{
  side: number;
  zOff: number;
  isRear: boolean;
  wIdx: 0 | 1 | 2 | 3;
}> = [
  { side: -1.44, zOff: -1.85, isRear: false, wIdx: 0 }, // front left
  { side: 1.44, zOff: -1.85, isRear: false, wIdx: 1 },  // front right
  { side: -1.68, zOff: 1.56, isRear: true, wIdx: 2 },   // rear left
  { side: 1.68, zOff: 1.56, isRear: true, wIdx: 3 },    // rear right
];

type OpponentSnapshot = ReturnType<OpponentController['getState']>;
type VisualStatePayload = Parameters<WarCarRig['applyVisualState']>[0];
interface RivalSnapEntry {
  id: string;
  position: { x: number; y: number; z: number };
  speed: number;
  progress: number;
  isPlayer: boolean;
}
interface PendingBotSwap {
  botId: string;
  botIdx: number;
  bot: OpponentController;
  rig: WarCarRig;
}

export class LunarGameEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: GameEngineCallbacks;

  private mapId: MapId = 'crater_circuit';
  private circuit: CraterCircuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES, 'crater_circuit');
  private cachedPois: MapPoi[] = getCircuitPois(this.circuit);
  private exploreMode = false;
  private mpActive = false;
  private mpSession: MultiplayerSession | null = null;
  private mpWaitingForSync = false;
  private mpGoAtMs = 0;
  private mpSendTimer = 0;
  private mpEmitStateCb: ((local: CarNetState, hostBots?: CarNetState[]) => void) | null = null;
  private readonly mpExtraRigPool: WarCarRig[] = [];
  private readonly mpRemoteById = new Map<string, NetworkController>();
  private readonly mpSlotById = new Map<string, number>();
  private readonly mpLocalNetBuf: CarNetState = {
    id: '', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speedKmh: 0,
    s: 0, lap: 1, checkpoint: 0, progress: 0, boosting: false, drifting: false, damageStage: 0, t: 0,
  };
  private readonly mpHostBotsBuf: CarNetState[] = [];
  private readonly playerPhysics = new PlayerVehiclePhysics(this.circuit);
  private readonly audio = new HelmetAudioEngine();
  private readonly opponents: OpponentController[] = [];

  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private handle!: RendererHandle;
  private textures!: ProceduralTexturePack;
  private world!: WorldHandles;
  private particles!: WastelandParticlePool;
  private tireTracks!: TireTrackPool;
  private sunLight!: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight | null = null;
  private earthRimLight: THREE.DirectionalLight | null = null;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private readonly envCache = new Map<string, THREE.WebGLRenderTarget>();
  private readonly bgCache = new Map<string, THREE.DataTexture>();
  private showroomKey: THREE.SpotLight | null = null;
  private showroomRim: THREE.PointLight | null = null;
  private showroomCoolFill: THREE.PointLight | null = null;
  private showroomAccent: THREE.PointLight | null = null;
  private gantryLights: THREE.PointLight[] = [];
  private showroomFade = 0;
  private paintSwapPulse = 0;
  private readonly paintPulseColor = new THREE.Color(0xf2c200);
  private csm: CSM | null = null;
  private readonly csmPatchedMats = new WeakSet<THREE.Material>();
  private warmedMatsRt = new WeakSet<THREE.Material>();
  private warmedMatsDirect = new WeakSet<THREE.Material>();
  private readonly sunOffset = new THREE.Vector3(210, 50, -145);

  private playerCar!: WarCarRig;
  private opponentCars = new Map<string, WarCarRig>();
  private readonly opponentRigList: Array<WarCarRig | undefined> = [];
  private readonly cachedBotStates: OpponentSnapshot[] = [];
  private readonly rivalSnapsCache: RivalSnapEntry[] = [];
  private readonly pendingBotSwaps: PendingBotSwap[] = [];
  private drainingBotSwaps = false;
  private proceduralCarCache = new Map<string, WarCarRig>();
  private readonly maxCachedProceduralCars = 8;

  private racersProgress: RacerProgress[] = [];
  private phase: GamePhase = 'title';
  private difficultyId: DifficultyId = 'pro';
  private paintId: PlayerPaintId = 'rust';
  private vehicleId: PlayerVehicleId = 'war_rig';
  private vehicleSwapSeq = 0;
  private mapSwapSeq = 0;
  private vehicleAbortController: AbortController | null = null;
  private mapSwapping = false;
  private pendingStartAfterMap: boolean | null = null;
  private shaderCompileToken = 0;
  private graphicsApplyRaf = 0;
  private pendingGraphicsApply = false;
  private lastAppliedPixelRatio = -1;
  private lastShadowsEnabled: boolean | null = null;
  private lastShadowAutoUpdate: boolean | null = null;
  private lastSunCastShadow: boolean | null = null;
  private lastSunShadowSize = 0;
  private lastSunShadowExtent = 0;
  private lastSunShadowRadius = -1;
  private lastCsmMapSize = 0;
  private lastCsmShadowMask = -1;
  private lastCsmRadiusScale = -1;
  private readonly prevTaaCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
  private lastTaaPhase: GamePhase = 'title';
  private playerCarIsGlb = false;
  private qualityMode: GraphicsPresetMode = 'auto';
  private activeQuality: QualityTier = 'high';
  private graphicsSettings: GraphicsSettings = { ...GRAPHICS_PRESETS.high };
  private cameraMode: CameraMode = 'chase_close';

  private rafId = 0;
  private resizeRaf = 0;
  private lastResizeW = 0;
  private lastResizeH = 0;
  private contextLost = false;
  private initialized = false;
  private pendingStart: boolean | null = null;
  private destroyed = false;
  private lastTimeMs = 0;
  private accumulator = 0;
  private simTime = 0;
  private raceTime = 0;
  private countdownTimer = 0;
  private lastCountdownShown = 4;
  private hitstopTimer = 0;
  private cameraTrauma = 0;
  private shakeDirX = 0;
  private shakeDirY = 1;
  private shakeDirZ = 0;
  private cameraDip = 0;
  private cameraDipVel = 0;
  private landingFovSnap = 0;
  private blurStrength = 0;
  private boostVisual = 0;
  private boostKick = 0;
  private prevBoosting = false;
  private lastGearNum = 1;
  private camRoll = 0;
  private camDriftYawLag = 0;
  private camAccelLag = 0;
  private camLatLead = 0;
  private lastPadHapticMs = 0;
  private camBlendDist = 8.2;
  private camBlendHeight = 2.58;
  private camBlendFov = 63;
  private camBlendLookAhead = 16.5;
  private camBlendLookHeight = 1.62;
  private camBlendHood = 0;
  private camSmoothY = 2.6;
  private camLookYaw = 0;
  private benchPose: { sFrac: number; speedMs: number } | null = null;
  private benchMode = false;
  private benchDrawCalls = 0;
  private benchTriangles = 0;
  private benchWorkMs = 0;
  private benchLastTimings: Record<string, number> = {};
  private benchVehicleLoading = false;
  private benchVehicleError: string | null = null;
  private readonly transition: TransitionController;
  private activeTransitionKind: TransitionKind | null = null;
  private lastTransitionStatus: TransitionStatus = {
    active: false,
    kind: 'boot',
    label: '',
    pct: 0,
    error: null,
  };
  private idlePreloadTimer: number | null = null;
  private idlePreloadAbort: AbortController | null = null;
  private idlePreloadCursor = 0;
  private idlePreloadBytesUsed = 0;
  private readonly idlePreloadBudgetBytes = 96 * 1024 * 1024;
  private reducedMotion = false;
  private motionMediaQuery: MediaQueryList | null = null;
  private onMotionPrefChangeBound: ((e: MediaQueryListEvent) => void) | null = null;

  // Interactive 360° Select Screen turntable orbit state (tight low hero framing!)
  private selectAzimuth = -Math.PI * 0.74;
  private selectElevation = 0.19;
  private selectDistance = 8.4;
  private selectTargetAz = -Math.PI * 0.74;
  private selectTargetEl = 0.19;
  private selectTargetDist = 8.4;
  private orbitVelAz = 0;
  private orbitVelEl = 0;
  private orbitDragging = false;
  private orbitPointerId = -1;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private orbitIdleTimer = 1.6;
  private ambientDustTimer = 0;

  private postPipeline: CinematicPostPipeline | null = null;
  private impactFlash = 0;
  private energyPulse = 0;
  private launchQuality: '' | 'PERFECT' | 'BURNOUT' | 'STALL' = '';
  private launchRpm = 0.14;
  private launchToastTimer = 0;
  private toastText = '';
  private toastTimer = 0;
  private perfectShiftTimer = 0;
  private shunts = 0;
  private overtakeCooldown = new Map<string, number>();
  private botSonicCooldown = new Map<string, number>();
  private dodgeCooldown = new Map<string, number>();
  private aceBotId = '';

  // Rolling FPS monitor & adaptive quality tier hysteresis (120 FPS desktop / 60 FPS Android)
  private readonly isAndroid = typeof navigator !== 'undefined' && isAndroidDevice(navigator.userAgent);
  private assetPipeline: CompressedAssetPipeline | null = null;
  private adaptiveQualityState: AdaptiveQualityState = { tier: 'high', lastSwitchMs: 0 };
  private pendingAutoTier: QualityTier | null = null;
  private frameSamples: number[] = [];
  private readonly frameSampleBuf = new Float32Array(36);
  private frameSampleHead = 0;
  private frameSampleCount = 0;
  private currentFps = 60;
  private emaFrameMs = 16.6;
  private drsScale = 1.0;
  private lastDrsSwitchMs = 0;
  private igpuShadowTick = 0;
  private csmShadowTick = 0;
  private lastDrsDataset = '';
  private lastFrameBoostDataset = '';
  private hudEmitTimer = 0;
  private dustEmitTimer = 0;

  // Input state (keyboard + mobile touch)
  private keys = new Set<string>();
  private lastSteerDir: -1 | 0 | 1 = 0;
  private cachedFrameInput: InputState = {
    throttle: 0,
    brake: 0,
    steer: 0,
    drift: false,
    boost: false,
    resetPressed: false,
  };
  private padPrevPause = false;
  private padPrevCam = false;
  private padPrevReset = false;
  private touchInput: Partial<InputState> = {};

  // Reusable scratch objects (zero GC inside tick!)
  private readonly camTargetPos = new THREE.Vector3();
  private readonly camLookAt = new THREE.Vector3();
  private readonly camDesiredPos = new THREE.Vector3();
  private readonly camCurrentLook = new THREE.Vector3();
  private readonly camFwdVec = new THREE.Vector3();
  private readonly camRightVec = new THREE.Vector3();
  private readonly camUpVec = new THREE.Vector3();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpVec = new THREE.Vector3();
  private readonly heatSources = new Float32Array(16); // up to 4 screen-space emitters: (u, v, radius, intensity)
  private readonly heatProjVec = new THREE.Vector3();
  private readonly postUpdatePayload: ExtendedPostUpdateParams = {
    time: 0,
    blurStrength: 0,
    boostFactor: 0,
    impactFlash: 0,
    aoStrength: 0,
    heatStrength: 0,
    heatSources: this.heatSources,
    heatSourceCount: 0,
    horizonY: 0.5,
  };
  private readonly topHeatIdx = new Int32Array(3);
  private readonly topHeatScore = new Float32Array(3);
  private readonly frameFrustum = new THREE.Frustum();
  private readonly frameProjMat = new THREE.Matrix4();
  private readonly cullSphere = new THREE.Sphere();
  private readonly tmpGroundHit: import('../track/meshRaycaster').GroundHitOut = {
    hit: false,
    y: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    looseSand: false,
    surface: 'road',
    sampleIndex: 0,
  };
  private readonly rivalInView: boolean[] = [];
  private culledRivals = 0;
  private perfEmitTimer = 0;
  private readonly botHitScratch = { hit: false, nx: 0, nz: 0, push: 0, kind: '' };
  private readonly playerVisualPayload: VisualStatePayload = {
    dt: 0,
    time: 0,
    speedMs: 0,
    throttle: 0,
    braking: false,
    steerAngle: 0,
    wheelSpin: 0,
    boosting: false,
    airborne: false,
    damageStage: 0,
    suspensionCompression: 0,
    groundYOffset: 0,
    dustIntensity: 0,
  };
  private readonly botVisualPayload: VisualStatePayload = {
    dt: 0,
    time: 0,
    speedMs: 0,
    throttle: 0,
    braking: false,
    steerAngle: 0,
    wheelSpin: 0,
    boosting: false,
    airborne: false,
    damageStage: 0,
    suspensionCompression: 0,
    groundYOffset: 0,
    dustIntensity: 0,
  };
  private readonly audioPayload: ExtendedAudioInput = {
    dt: 0,
    active: true,
    racing: false,
    paused: false,
    speedKmh: 0,
    throttle: 0,
    boosting: false,
    airborne: false,
    offTrack: false,
    closestRivalDist: 999,
    revengeNearby: false,
    damageStage: 0,
    gearNum: 1,
    finalLap: false,
    engineProfile: 'v8',
  };
  private readonly perfSnapshot: LunarPerfSnapshot = {
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    fps: 60,
    culledRivals: 0,
    culledFrustum: 0,
    culledOcclusion: 0,
    impostorCount: 0,
    quantBytesSaved: 0,
    batchedCount: 0,
    engineProfile: 'v8',
    vehicleId: 'war_rig',
    drsScale: 1.0,
    frameBoost: 'off',
    effectiveResPct: 100,
    exploreMode: false,
  };

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onBlurBound: () => void;
  private onVisibilityChangeBound: () => void;
  private onResizeBound: () => void;
  private onForcedResizeBound: () => void;
  private resizeObserver: ResizeObserver | null = null;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;
  private onWheelBound: (e: WheelEvent) => void;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;

  constructor(container: HTMLElement, callbacks: GameEngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.transition = new TransitionController((status) => {
      this.lastTransitionStatus = status;
      if (!status.active) this.activeTransitionKind = null;
      this.callbacks.onTransitionStatus?.(status);
    });

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onBlurBound = this.handleBlur.bind(this);
    this.onVisibilityChangeBound = this.handleVisibilityChange.bind(this);
    this.onResizeBound = () => this.handleResize(false);
    this.onForcedResizeBound = () => {
      this.handleResize(true);
      // Re-sample shortly after orientationchange/fullscreen animations finish settling
      window.setTimeout(() => {
        if (!this.destroyed) this.handleResize(true);
      }, 180);
    };
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onContextLostBound = this.handleContextLost.bind(this);
    this.onContextRestoredBound = this.handleContextRestored.bind(this);
  }

  private yieldBootFrame(): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      requestAnimationFrame(done);
      window.setTimeout(done, 40);
    });
  }

  private emitBoot(stage: string, pct: number, done = false): void {
    if (this.destroyed) return;
    this.callbacks.onBootProgress?.({ stage, pct: Math.max(0, Math.min(100, pct)), done });
  }

  public async init(opts: {
    mapId?: MapId;
    difficulty: DifficultyId;
    paint: PlayerPaintId;
    vehicle?: PlayerVehicleId;
    carFinish?: CarFinishSettings;
    quality: GraphicsPresetMode;
    graphics?: GraphicsSettings;
    muted: boolean;
    autostart: boolean;
  }): Promise<void> {
    this.mapId = opts.mapId ?? 'crater_circuit';
    this.circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES, this.mapId);
    this.cachedPois = getCircuitPois(this.circuit);
    this.playerPhysics.setCircuit(this.circuit);
    const sunCfg = this.circuit.config.sunOffset;
    this.sunOffset.set(sunCfg.x, sunCfg.y, sunCfg.z);
    setCarEnvironmentLighting({
      preset: this.circuit.config.environment,
      sunDir: this.sunOffset,
    });
    setCarFinishTuning(opts.carFinish ?? DEFAULT_SETTINGS.carFinish);
    const initVehicleOpt = PLAYER_VEHICLES.find((v) => v.id === (opts.vehicle ?? 'war_rig'));
    const initPaintOpt = PLAYER_PAINTS.find((p) => p.id === opts.paint) ?? PLAYER_PAINTS[0];
    if (initVehicleOpt && !initVehicleOpt.tintable) {
      setCarPaintTint(initPaintOpt.bodyHex, 1.0);
    } else {
      setCarPaintTint(null, 0);
    }
    this.difficultyId = opts.difficulty;
    this.paintId = opts.paint;
    this.vehicleId = opts.vehicle ?? 'war_rig';
    this.qualityMode = opts.quality;
    if (opts.graphics) {
      this.graphicsSettings = { ...opts.graphics };
    } else if (opts.quality !== 'auto' && opts.quality !== 'custom') {
      this.graphicsSettings = { ...GRAPHICS_PRESETS[opts.quality] };
    }
    this.audio.setMuted(opts.muted);

    this.emitBoot('INITIALIZING GRAPHICS PIPELINE', 10);
    await this.yieldBootFrame();
    if (this.destroyed) return;

    this.handle = await createAdaptiveRenderer(this.container, {
      resolveInitialPixelRatio: (isSoftwareGl, isIntegratedGpu) => {
        const tier =
          this.qualityMode === 'auto' || this.qualityMode === 'custom'
            ? isSoftwareGl || isIntegratedGpu
              ? 'smooth'
              : 'high'
            : this.qualityMode;
        const g =
          this.qualityMode === 'auto'
            ? GRAPHICS_PRESETS[tier]
            : this.graphicsSettings;
        const base = getCappedPixelRatio(
          tier,
          this.isAndroid,
          window.devicePixelRatio || 1,
          isSoftwareGl,
          g.resolutionScale
        );
        if (isSoftwareGl) return base;
        if (isIntegratedGpu) {
          return Math.max(tier === 'smooth' ? 0.65 : 0.85, Math.min(1.0, base));
        }
        return base;
      },
      onContextLost: () => {
        this.contextLost = true;
        cancelAnimationFrame(this.rafId);
        window.clearTimeout(this.rafId);
        this.rafId = 0;
      },
      onContextRestored: () => {
        this.contextLost = false;
        this.lastAppliedPixelRatio = -1;
        this.lastShadowsEnabled = null;
        this.lastShadowAutoUpdate = null;
        this.lastSunCastShadow = null;
        this.lastCsmShadowMask = -1;
        this.applyGraphicsSettingsNow();
        if (!this.destroyed && this.initialized && !this.rafId) {
          this.resetFrameClock();
          this.rafId = this.handle.afterDraw(this.loop);
        }
      },
    });
    if (this.destroyed) {
      this.handle.detachContextListeners?.();
      this.handle.renderer.dispose();
      return;
    }
    this.lastResizeW = Math.max(1, this.container.clientWidth || window.innerWidth);
    this.lastResizeH = Math.max(1, this.container.clientHeight || window.innerHeight);

    document.body.dataset.renderer = this.handle.backend;
    document.body.dataset.gpuTier = this.handle.isSoftwareGl
      ? 'software'
      : this.handle.isIntegratedGpu
        ? 'integrated'
        : 'discrete';
    const autoTier = this.getAutoStartTier();
    this.activeQuality =
      this.qualityMode === 'auto'
        ? autoTier
        : this.qualityMode === 'custom'
          ? autoTier
          : this.qualityMode;
    if (this.qualityMode === 'auto') {
      this.graphicsSettings = {
        ...GRAPHICS_PRESETS[autoTier],
        showFps: this.graphicsSettings.showFps,
        fpsCap: this.graphicsSettings.fpsCap,
        frameBoost: this.graphicsSettings.frameBoost ?? 'balanced',
      };
      this.callbacks.onResolvedQuality?.(autoTier, { ...this.graphicsSettings });
    }

    this.scene = new THREE.Scene();
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(64, w / h, 0.55, 42000);

    // Authentic Lunar Space PMREM Environment: pitch-black zenith space, blazing small Apollo
    // sun disc, luminous sapphire-blue Earthshine fill, and dim warm-ash regolith ground bounce
    if (this.handle.backend === 'webgl2' && this.handle.renderer instanceof THREE.WebGLRenderer) {
      this.buildLunarEnvironment(this.handle.renderer);
    }

    // Physically based environment lighting rig tuned per world (Lunar | Mars | Europa)
    const mapCfg = this.circuit.config;
    const isLunarInit = mapCfg.environment === 'lunar';
    const hemi = new THREE.HemisphereLight(
      mapCfg.hemiSkyHex ?? 0x7aa8e8,
      mapCfg.hemiGroundHex ?? 0x26201c,
      isLunarInit ? Math.min(0.36, mapCfg.hemiIntensity ?? 0.34) : Math.max(0.46, mapCfg.hemiIntensity ?? 0.48)
    );
    this.hemiLight = hemi;
    this.scene.add(hemi);

    const mapPal = mapCfg.palette;
    const initSoftShadows = getSoftShadowParams(
      mapCfg.environment,
      this.graphicsSettings.shadowQuality,
      this.handle.isIntegratedGpu,
      this.isAndroid
    );
    const sunScale = isLunarInit ? 0.78 : mapCfg.environment === 'europa' ? 0.84 : 1.0;
    this.sunLight = new THREE.DirectionalLight(mapPal.sunColorHex, mapPal.sunIntensity * sunScale);
    this.sunLight.position.copy(this.sunOffset);
    this.sunLight.castShadow = !this.handle.isSoftwareGl && !this.handle.isIntegratedGpu;
    const baseShadowSize = initSoftShadows.singleMapSize;
    this.sunLight.shadow.mapSize.width = baseShadowSize;
    this.sunLight.shadow.mapSize.height = baseShadowSize;
    this.lastSunShadowSize = baseShadowSize;
    this.lastSunShadowExtent = 96;
    const d = 96;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 480;
    this.sunLight.shadow.bias = initSoftShadows.singleBias;
    this.sunLight.shadow.normalBias = initSoftShadows.singleNormalBias;
    this.sunLight.shadow.radius = initSoftShadows.singleRadius;
    this.lastSunShadowRadius = initSoftShadows.singleRadius;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Cool sapphire Earthshine terminator rim light opposite the low sun for crisp shadow-side separation
    const earthRim = new THREE.DirectionalLight(
      mapPal.earthRimHex,
      mapPal.earthRimIntensity * (isLunarInit ? 0.40 : mapCfg.environment === 'europa' ? 0.48 : 0.72)
    );
    earthRim.position.set(-185, 88, 95);
    this.earthRimLight = earthRim;
    this.scene.add(earthRim);

    // Garage showcase key/rim rig (discrete GPUs only — permanently visible with intensity 0
    // when inactive so NUM_POINT_LIGHTS/NUM_SPOT_LIGHTS never change and trigger shader recompiles!)
    if (!this.handle.isSoftwareGl && !this.handle.isIntegratedGpu) {
      this.showroomKey = new THREE.SpotLight(0xffd8ad, 0, 26, Math.PI / 4.8, 0.84, 1.7);
      this.showroomKey.castShadow = false;
      this.showroomKey.visible = true;
      this.scene.add(this.showroomKey);
      this.scene.add(this.showroomKey.target);

      this.showroomRim = new THREE.PointLight(0xe66d2e, 0, 19, 1.9);
      this.showroomRim.castShadow = false;
      this.showroomRim.visible = true;
      this.scene.add(this.showroomRim);

      this.showroomCoolFill = new THREE.PointLight(0x6ea6f0, 0, 22, 1.8);
      this.showroomCoolFill.castShadow = false;
      this.showroomCoolFill.visible = true;
      this.scene.add(this.showroomCoolFill);

      this.showroomAccent = new THREE.PointLight(0xf2c200, 0, 16, 1.95);
      this.showroomAccent.castShadow = false;
      this.showroomAccent.visible = true;
      this.scene.add(this.showroomAccent);

      // Persistent finish-gantry fill lights (always visible so MDX <-> Lunar/Mars/Europa
      // never changes NUM_POINT_LIGHTS and triggers PBR shader recompilations!)
      for (let i = 0; i < 2; i++) {
        const gl = new THREE.PointLight(0xff822c, 0, 52, 1.6);
        gl.castShadow = false;
        gl.visible = true;
        this.scene.add(gl);
        this.gantryLights.push(gl);
      }
    }

    // KTX2Loader + MeshoptDecoder runtime pipeline (detects ASTC / BC7 / ETC2 / DXT)
    if (this.handle.backend === 'webgl2' && this.handle.renderer instanceof THREE.WebGLRenderer) {
      try {
        this.assetPipeline = createCompressedAssetPipeline(this.handle.renderer);
      } catch {
        this.assetPipeline = null;
      }
    }

    // Procedural PBR textures synthesized in parallel Web Workers (bit-identical output, zero UI freeze)
    this.emitBoot('GENERATING PBR TEXTURES', 26);
    await this.yieldBootFrame();
    if (this.destroyed) return;
    this.textures = await createProceduralTexturesAsync(this.handle.maxAnisotropy, (done, total) => {
      this.emitBoot('GENERATING PBR TEXTURES', 26 + (done / total) * 20);
    });
    if (this.destroyed) {
      this.textures.dispose();
      return;
    }

    // 3D lunar world (use lighter geometry/dust/star density on software & integrated GPUs)
    const useLightWorld = this.handle.isSoftwareGl || this.handle.isIntegratedGpu;
    if (this.circuit.config.environment === 'mdx' && !getCachedMdxTextures(useLightWorld)) {
      this.emitBoot('GENERATING CANYON TEXTURES', 46);
      await preloadMdxTexturesAsync(useLightWorld ? 2 : 6, useLightWorld);
      if (this.destroyed) return;
    }
    this.emitBoot('SCULPTING CRATER & TERRAIN', 48);
    await this.yieldBootFrame();
    if (this.destroyed) return;
    const isMdxBoot = this.circuit.config.environment === 'mdx';
    const isFrontierBoot = this.circuit.config.environment === 'frontier';
    const [bootLunarTerrain, bootMdxFloor] = isMdxBoot
      ? [null, await generateMdxFloorBuffersAsync(this.mapId, useLightWorld)]
      : isFrontierBoot
        ? [null, null]
        : [await generateLunarTerrainBuffersAsync(this.mapId, useLightWorld), null];
    if (this.destroyed) return;
    this.world = await buildLunarWorld(this.scene, this.circuit, this.textures, useLightWorld, {
      precomputedTerrain: bootLunarTerrain,
      precomputedMdxFloor: bootMdxFloor,
      yieldToMain: yieldToMainThread,
    });
    if (this.destroyed) {
      this.world.dispose();
      return;
    }
    this.syncGantryLights(this.world.gantryLightAnchors);
    this.playerPhysics.offRoadRoam = this.exploreMode;
    this.playerPhysics.worldRadius = this.world.worldRadius;
    this.playerPhysics.solidResolver = this.world.resolveSolidCollision;
    this.playerPhysics.groundSampler = this.world.sampleGround ?? null;
    this.world.setExploreMode?.(this.exploreMode);
    this.world.setFrameBoost?.(this.graphicsSettings.frameBoost ?? 'off');

    // War rigs & pooled VFX
    this.emitBoot('ASSEMBLING VEHICLES & PHYSICS', 68);
    await this.yieldBootFrame();
    if (this.destroyed) return;

    // Pooled particles & tire tracks (expanded for volumetric billowing dust & exhaust smoke)
    this.particles = new WastelandParticlePool(this.textures, useLightWorld ? 420 : 960);
    this.particles.setTheme({
      dustLitHex: mapPal.dustLitHex,
      dustShadowHex: mapPal.dustShadowHex,
      sunDir: this.sunOffset,
    });
    this.scene.add(
      this.particles.dustPoints,
      this.particles.sparkLines,
      this.particles.shockwaveObject
    );
    this.tireTracks = new TireTrackPool(this.textures.tireTrackMap);
    this.scene.add(this.tireTracks.object);

    // Build Player War Car + 5 distinct OpponentController bots
    this.buildPlayerCar();
    await this.initOpponentsAsync();
    if (this.destroyed) return;
    this.rivalInView.length = this.opponents.length;
    this.rivalInView.fill(true);

    // Razor-sharp Cascaded Shadow Maps (CSM) on discrete hardware WebGL 2 only.
    // Integrated/software GPUs stay on the single fast sunLight to avoid 4x per-pixel
    // directional lighting & cascade shader overhead across every material.
    if (!this.handle.isSoftwareGl && !this.handle.isIntegratedGpu && this.handle.backend === 'webgl2') {
      try {
        const lightDir = this.sunOffset.clone().negate().normalize();
        const cascades = this.isAndroid ? 3 : 4;
        this.csm = new CSM({
          maxFar: 360,
          cascades,
          mode: 'custom',
          customSplitsCallback: (count, _near, _far, breaks) => {
            if (count === 4) {
              breaks.push(0.032, 0.125, 0.36, 1.0);
            } else if (count === 3) {
              breaks.push(0.05, 0.24, 1.0);
            } else {
              for (let i = 1; i <= count; i++) breaks.push(i / count);
            }
          },
          parent: this.scene,
          shadowMapSize: initSoftShadows.cascadeMapSize,
          lightDirection: lightDir,
          lightIntensity: mapPal.sunIntensity * sunScale,
          camera: this.camera,
          lightMargin: 180,
          shadowBias: -0.00022,
        });
        this.csm.fade = true;
        this.lastCsmMapSize = initSoftShadows.cascadeMapSize;
        const cascadeBiases = [-0.00018, -0.00028, -0.00046, -0.00072];
        const cascadeNormalBiases = [0.022, 0.036, 0.056, 0.088];
        const cascadeRadii = initSoftShadows.cascadeRadii;
        for (let i = 0; i < this.csm.lights.length; i++) {
          const cl = this.csm.lights[i];
          const k = Math.min(i, cascadeBiases.length - 1);
          cl.color.setHex(mapPal.sunColorHex);
          cl.shadow.bias = cascadeBiases[k];
          cl.shadow.normalBias = cascadeNormalBiases[k];
          cl.shadow.radius = cascadeRadii[k];
        }
        this.csm.updateFrustums();
        // Mute redundant single directional light by default; applyGraphicsSettings() sets its
        // intensity to match any disabled CSM cascade lights so every preset matches HEAD lighting
        // while keeping NUM_DIR_LIGHTS and NUM_DIR_LIGHT_SHADOWS constant (zero shader recompiles!)
        this.sunLight.intensity = 0;
        this.sunLight.castShadow = false;
        this.sunLight.visible = true;
        this.registerObjectForCsm(this.scene);
      } catch {
        this.csm = null;
      }
    }

    // Place grid for initial title vista
    this.resetGridPositions();

    // Create post-processing pipeline early on WebGL2 so Smooth -> Extreme never allocates RTs mid-frame
    if (this.handle.backend === 'webgl2' && this.handle.renderer instanceof THREE.WebGLRenderer) {
      this.ensurePostPipeline();
    }

    // If persisted vehicle is a compressed GLB model, load ONLY that car right here during boot
    // (fallback safely to war_rig on error so boot never hangs!)
    const initialVehicleOpt = PLAYER_VEHICLES.find((v) => v.id === this.vehicleId);
    if (initialVehicleOpt?.source === 'glb' && initialVehicleOpt.modelUrl) {
      const bootSeq = ++this.vehicleSwapSeq;
      this.vehicleAbortController?.abort();
      const abortCtrl = new AbortController();
      this.vehicleAbortController = abortCtrl;
      const paint = PLAYER_PAINTS.find((p) => p.id === this.paintId) ?? PLAYER_PAINTS[0];
      this.emitBoot('LOADING 3D CAR · 0%', 70);
      this.callbacks.onVehicleStatus?.({ loading: true, progress: 0, error: null });
      try {
        const glbRig = await loadGlbWarCar({
          url: initialVehicleOpt.modelUrl,
          targetLength: initialVehicleOpt.targetLength ?? PHYSICS_CONSTANTS.carLength,
          defaultYaw: initialVehicleOpt.defaultYaw ?? 0,
          textures: this.textures,
          isPlayer: true,
          enableBoostLight: !this.handle.isSoftwareGl && !this.handle.isIntegratedGpu,
          bodyHex: paint.bodyHex,
          accentHex: paint.accentHex,
          tintPaint: Boolean(initialVehicleOpt.tintable),
          fallbackSizeMb: initialVehicleOpt.sizeMb,
          signal: abortCtrl.signal,
          timeoutMs: 15000,
          onProgress: (pct) => {
            if (bootSeq !== this.vehicleSwapSeq || this.destroyed) return;
            const rounded = Math.round(pct);
            this.emitBoot(`LOADING 3D CAR · ${rounded}%`, 70 + (rounded / 100) * 20);
            this.callbacks.onVehicleStatus?.({ loading: true, progress: pct, error: null });
          },
        });
        if (bootSeq === this.vehicleSwapSeq && !this.destroyed) {
          this.swapPlayerCarRig(glbRig, true);
          this.callbacks.onVehicleStatus?.({ loading: false, progress: 100, error: null });
        }
      } catch (err: unknown) {
        if (!this.destroyed && bootSeq === this.vehicleSwapSeq) {
          const msg = err instanceof Error ? err.message : 'Unable to load 3D vehicle.';
          this.vehicleId = 'war_rig';
          this.callbacks.onVehicleStatus?.({ loading: false, progress: 0, error: msg });
        }
      } finally {
        if (this.vehicleAbortController === abortCtrl) {
          this.vehicleAbortController = null;
        }
      }
      if (this.destroyed) return;
    }

    // Apply quality/shadow flags BEFORE shader compile so we never invalidate compiled programs.
    this.applyQualityTier(this.activeQuality);

    // Position camera cleanly before shader compile + warm-up render so frame 1 opens butter-smooth
    if (opts.autostart || this.pendingStart !== null) {
      const skip = opts.autostart ? true : (this.pendingStart ?? false);
      this.pendingStart = null;
      this.initialized = true;
      this.startRace(skip);
    } else {
      this.snapTitleCamera();
      this.setPhase('title');
      this.emitHud();
    }

    // Pre-upload textures gradually + pre-compile scene, race VFX & post passes offscreen before GRID READY
    this.emitBoot('PREPARING GPU RESOURCES', 91);
    await this.yieldBootFrame();
    if (this.destroyed) return;
    this.applyGraphicsSettingsNow();
    if (!this.handle.isSoftwareGl && this.handle.backend === 'webgl2' && this.handle.renderer instanceof THREE.WebGLRenderer) {
      const wr = this.handle.renderer;
      await initTexturesGradually(wr, this.scene, {
        budgetMs: 6,
        onProgress: (done, total) => this.emitBoot('UPLOADING TEXTURES', 91 + (done / total) * 3),
      });
      if (this.destroyed) return;
      this.emitBoot('PRE-COMPILING GPU SHADERS', 94);
      await this.yieldBootFrame();
      if (this.destroyed) return;
      await this.warmSceneAndEffectsAsync(wr, undefined, (done, total) => {
        this.emitBoot('PRE-COMPILING GPU SHADERS', 94 + (done / total) * 5);
      });
      if (this.destroyed) return;
      if (this.postPipeline) {
        await this.postPipeline.warmupAsync(wr);
      }
      if (this.destroyed) return;
      // Prime shadow maps once offscreen so disabled cascades on SMOOTH still have valid sampler textures
      if (this.csm) {
        const prevShadowUpdate = wr.shadowMap.autoUpdate;
        for (let i = 0; i < this.csm.lights.length; i++) {
          this.csm.lights[i].shadow.autoUpdate = false;
          this.csm.lights[i].shadow.needsUpdate = true;
        }
        wr.shadowMap.needsUpdate = true;
        wr.shadowMap.autoUpdate = prevShadowUpdate;
      }
    }
    try {
      this.world.update(
        this.simTime,
        this.camera.position,
        getDrawDistanceScale(this.graphicsSettings.drawDistance),
        this.camera
      );
    } catch {
      // Ignore warm-up guard
    }

    // Respect prefers-reduced-motion accessibility preference for camera shake, roll & FOV punches
    try {
      this.motionMediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = this.motionMediaQuery.matches;
      this.onMotionPrefChangeBound = (e: MediaQueryListEvent) => {
        this.reducedMotion = e.matches;
      };
      this.motionMediaQuery.addEventListener('change', this.onMotionPrefChangeBound);
    } catch {
      this.motionMediaQuery = null;
      this.onMotionPrefChangeBound = null;
    }

    const domEl = this.handle.renderer.domElement;
    domEl.addEventListener('pointerdown', this.onPointerDownBound);
    domEl.addEventListener('pointermove', this.onPointerMoveBound);
    domEl.addEventListener('pointerup', this.onPointerUpBound);
    domEl.addEventListener('pointercancel', this.onPointerUpBound);
    domEl.addEventListener('wheel', this.onWheelBound, { passive: false });
    domEl.addEventListener('webglcontextlost', this.onContextLostBound, false);
    domEl.addEventListener('webglcontextrestored', this.onContextRestoredBound, false);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('orientationchange', this.onForcedResizeBound);
    document.addEventListener('fullscreenchange', this.onForcedResizeBound);
    window.visualViewport?.addEventListener('resize', this.onResizeBound);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize(false));
      this.resizeObserver.observe(this.container);
    }

    // Catch any resize/rotation that occurred during the async loading phase
    this.handleResize(true);
    this.applyQualityTier(this.activeQuality);
    this.installBenchHook();
    this.initialized = true;
    this.emitBoot('GRID READY', 100, true);
    if (this.phase === 'title' || this.phase === 'select') {
      this.scheduleIdlePreload();
    }

    this.resetFrameClock();
    this.loop();
  }

  private installBenchHook(): void {
    if (typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('bench') !== '1') return;
    this.benchMode = true;
    const engine = this;
    (window as unknown as Record<string, unknown>).__LUNAR_BENCH__ = {
      getInfo: () => {
        const renderer = engine.handle?.renderer;
        const info = renderer instanceof THREE.WebGLRenderer ? renderer.info : null;
        let streamFrac: number | null = null;
        const sc = engine.circuit.config.streamCrossing;
        if (sc) {
          const q = engine.circuit.querySurface(sc.x, sc.z);
          streamFrac = q.s / Math.max(1, engine.circuit.totalLength);
        }
        return {
          initialized: engine.initialized,
          phase: engine.phase,
          mapId: engine.mapId,
          vehicleId: engine.vehicleId,
          qualityTier: engine.activeQuality,
          backend: engine.handle?.backend ?? 'webgl2',
          gpuName: engine.handle?.gpuName ?? 'Unknown',
          isSoftwareGl: engine.handle?.isSoftwareGl ?? false,
          isIntegratedGpu: engine.handle?.isIntegratedGpu ?? false,
          drawCalls: engine.benchDrawCalls || info?.render.calls || 0,
          triangles: engine.benchTriangles || info?.render.triangles || 0,
          workMs: Number(engine.benchWorkMs.toFixed(2)),
          geometries: info?.memory.geometries ?? 0,
          textures: info?.memory.textures ?? 0,
          programs: info?.programs?.length ?? 0,
          fps: Math.round(engine.currentFps),
          totalLength: engine.circuit.totalLength,
          streamFrac,
          vehicleLoading: engine.benchVehicleLoading,
          vehicleError: engine.benchVehicleError,
          transitionActive: engine.lastTransitionStatus.active,
          transitionKind: engine.lastTransitionStatus.kind,
          transitionPct: engine.lastTransitionStatus.pct,
          transitionError: engine.lastTransitionStatus.error,
          timings: { ...engine.benchLastTimings },
        };
      },
      resetTimings: () => {
        engine.benchLastTimings = {};
      },
      setQuality: (mode: GraphicsPresetMode) => engine.setQuality(mode),
      setMap: (mapId: MapId) => engine.setMap(mapId),
      setPaint: (paintId: PlayerPaintId) => engine.setPaint(paintId),
      setVehicle: (vehicleId: PlayerVehicleId) => engine.setVehicle(vehicleId),
      startRace: (skip = true) => engine.startRace(skip),
      togglePause: () => engine.togglePause(),
      setBoost: (on: boolean) => {
        engine.touchInput.throttle = on ? 1 : 0;
        engine.touchInput.boost = on;
        if (on && engine.playerPhysics.state.boost < 50) {
          engine.playerPhysics.state.boost = 100;
        }
      },
      triggerCollision: () => {
        const ps = engine.playerPhysics.state;
        engine.audio.playImpactCrunch(1.1);
        engine.particles.emitSparks(ps.pos.x, ps.pos.y + 0.7, ps.pos.z, 42, 0.7, 0.7, ps.groundY);
        engine.impactFlash = 0.42;
        engine.cameraTrauma = 0.55;
      },
      triggerLanding: () => {
        const ps = engine.playerPhysics.state;
        engine.audio.playLandingThud(1.3);
        engine.particles.emitLandingExplosion(ps.pos.x, ps.pos.y, ps.pos.z, 34, 1.3);
        engine.cameraTrauma = 0.45;
      },
      setBenchPose: (sFrac: number, speedMs = 38) => {
        engine.benchPose = { sFrac: ((sFrac % 1) + 1) % 1, speedMs };
        engine.applyBenchPose();
      },
      clearBenchPose: () => {
        engine.benchPose = null;
      },
    };
  }

  private applyBenchPose(): void {
    const bp = this.benchPose;
    if (!bp) return;
    const smp = this.circuit.getSampleAtS(bp.sFrac * this.circuit.totalLength);
    const ps = this.playerPhysics.state;
    ps.s = smp.s;
    ps.sampleHint = this.circuit.querySurface(smp.position.x, smp.position.z).sampleIndex;
    ps.pos.x = smp.position.x;
    ps.pos.y = smp.position.y;
    ps.pos.z = smp.position.z;
    ps.groundY = smp.position.y;
    ps.yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    ps.pitch = Math.atan2(smp.tangent.y, Math.hypot(smp.tangent.x, smp.tangent.z));
    ps.roll = smp.right.y;
    ps.bankRoll = smp.right.y;
    ps.vel.x = smp.tangent.x * bp.speedMs;
    ps.vel.y = 0;
    ps.vel.z = smp.tangent.z * bp.speedMs;
    ps.speedMs = bp.speedMs;
    ps.speedKmh = bp.speedMs * 3.6;
    ps.airborne = false;
    ps.offTrack = false;
    ps.boosting = false;
    ps.drifting = false;
    const dist = 8.2;
    const height = 2.58;
    const bx = Math.sin(ps.yaw) * dist;
    const bz = Math.cos(ps.yaw) * dist;
    this.camera.position.set(ps.pos.x + bx, ps.pos.y + height, ps.pos.z + bz);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(
      ps.pos.x - Math.sin(ps.yaw) * 16.5,
      ps.pos.y + 1.62,
      ps.pos.z - Math.cos(ps.yaw) * 16.5
    );
    this.camera.fov = 63;
    this.camera.updateProjectionMatrix();
    this.camLookYaw = ps.yaw;
    this.camSmoothY = this.camera.position.y;
    this.camCurrentLook.set(
      ps.pos.x - Math.sin(ps.yaw) * 16.5,
      ps.pos.y + 1.62,
      ps.pos.z - Math.cos(ps.yaw) * 16.5
    );
  }

  private buildLunarEnvironment(renderer: THREE.WebGLRenderer): void {
    const worldEnv = this.circuit.config.environment;
    const pal = this.circuit.config.palette;
    const envKey = `${worldEnv}|${this.sunOffset.x.toFixed(1)},${this.sunOffset.y.toFixed(1)},${this.sunOffset.z.toFixed(1)}|${pal.earthRimHex}`;
    const envIntensity =
      worldEnv === 'europa' ? 1.56 : worldEnv === 'lunar' ? 1.52 : worldEnv === 'mdx' ? 1.24 : worldEnv === 'mars' ? 1.48 : 1.46;
    const cached = this.envCache.get(envKey);
    const cachedBg = this.bgCache.get(envKey);
    if (cached && cachedBg) {
      this.envTarget = cached;
      this.scene.environment = cached.texture;
      this.scene.environmentIntensity = envIntensity;
      this.scene.background = cachedBg;
      return;
    }
    let pmrem: THREE.PMREMGenerator | null = null;
    try {
      const isLight = Boolean(this.handle?.isSoftwareGl || this.handle?.isIntegratedGpu);
      const bundle = createHdriSkyBundle(
        {
          environment: worldEnv,
          sunDir: this.sunOffset,
          earthDir: EARTH_DIRECTION,
        },
        isLight
      );
      pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const target = pmrem.fromEquirectangular(bundle.envTexture);
      // Dispose transient equirectangular IBL source once baked into PMREM mip chain
      bundle.envTexture.dispose();

      this.envCache.set(envKey, target);
      this.bgCache.set(envKey, bundle.backgroundTexture);
      this.envTarget = target;
      this.scene.environment = target.texture;
      this.scene.environmentIntensity = envIntensity;
      this.scene.background = bundle.backgroundTexture;
    } catch {
      this.envTarget = null;
      this.scene.environment = null;
    } finally {
      pmrem?.dispose();
    }
  }

  private addDirectionalTrauma(amount: number, dx: number, dy: number, dz: number): void {
    this.cameraTrauma = Math.min(1, this.cameraTrauma + amount);
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-4) {
      const inv = 1 / len;
      this.shakeDirX = dx * inv;
      this.shakeDirY = dy * inv;
      this.shakeDirZ = dz * inv;
    }
  }

  private applyFrustumOffset(
    target: THREE.Vector3,
    camPos: THREE.Vector3,
    fovDeg: number,
    aspect: number,
    ndcX: number,
    ndcY: number,
    outLook: THREE.Vector3
  ): void {
    outLook.copy(target);
    if (Math.abs(ndcX) < 1e-4 && Math.abs(ndcY) < 1e-4) return;
    this.camFwdVec.subVectors(target, camPos);
    const dist = this.camFwdVec.length();
    if (dist < 1e-3) return;
    this.camFwdVec.multiplyScalar(1 / dist);
    this.camRightVec.crossVectors(this.camFwdVec, this.worldUp);
    if (this.camRightVec.lengthSq() < 1e-5) {
      this.camRightVec.set(1, 0, 0);
    } else {
      this.camRightVec.normalize();
    }
    this.camUpVec.crossVectors(this.camRightVec, this.camFwdVec).normalize();
    const halfH = dist * Math.tan(THREE.MathUtils.degToRad(fovDeg) * 0.5);
    const halfW = halfH * aspect;
    outLook.addScaledVector(this.camRightVec, -halfW * ndcX);
    outLook.addScaledVector(this.camUpVec, -halfH * ndcY);
  }

  private updateShowroomLights(dt: number): void {
    const key = this.showroomKey;
    const rim = this.showroomRim;
    const cool = this.showroomCoolFill;
    const accent = this.showroomAccent;
    if (!key || !rim || !cool || !accent) return;

    const targetFade = this.phase === 'select' ? 1.0 : this.phase === 'title' ? 0.58 : 0.0;
    const rate = targetFade > this.showroomFade ? 4.2 : 5.8;
    this.showroomFade += (targetFade - this.showroomFade) * (1 - Math.exp(-rate * dt));
    if (this.showroomFade < 0.002 && targetFade === 0) this.showroomFade = 0;

    if (this.paintSwapPulse > 0) {
      this.paintSwapPulse = Math.max(0, this.paintSwapPulse - dt * 2.15);
    }

    const active = this.showroomFade > 0.004 || this.paintSwapPulse > 0.004;
    // Keep all showroom lights permanently visible so toggling Garage/Race/Swap never recompiles PBR shaders
    key.visible = true;
    rim.visible = true;
    cool.visible = true;
    accent.visible = true;

    if (!active) {
      key.intensity = 0;
      rim.intensity = 0;
      cool.intensity = 0;
      accent.intensity = 0;
      return;
    }

    const ps = this.playerPhysics.state;
    const f = this.showroomFade;
    // Key light offset higher/wider so grazing specular never blows out front-left headlight lens on turntable
    const angleToCam = Math.atan2(this.camera.position.x - ps.pos.x, this.camera.position.z - ps.pos.z);
    const keyAngle = angleToCam + 0.86;
    const rimAngle = angleToCam + Math.PI - 0.55;
    const coolAngle = angleToCam - 1.45;

    key.position.set(ps.pos.x + Math.sin(keyAngle) * 7.4, ps.pos.y + 4.8, ps.pos.z + Math.cos(keyAngle) * 7.4);
    key.target.position.set(ps.pos.x, ps.pos.y + 0.9, ps.pos.z);
    key.intensity = 22 * f;

    // Vivid copper-amber sculpted rim edge + crisp cool sapphire fill to ignite clearcoat & rust relief!
    const rimBreath = 1.0 + Math.sin(this.simTime * 2.3) * 0.05;
    rim.position.set(ps.pos.x + Math.sin(rimAngle) * 5.8, ps.pos.y + 2.15, ps.pos.z + Math.cos(rimAngle) * 5.8);
    rim.intensity = 18 * f * rimBreath;

    cool.position.set(ps.pos.x + Math.sin(coolAngle) * 7.2, ps.pos.y + 2.65, ps.pos.z + Math.cos(coolAngle) * 7.2);
    cool.intensity = 17 * f;

    if (accent.intensity >= 0 && this.paintSwapPulse > 0.004) {
      const pSq = this.paintSwapPulse * this.paintSwapPulse;
      accent.color.copy(this.paintPulseColor);
      accent.position.set(
        ps.pos.x + Math.sin(angleToCam + 0.25) * 5.4,
        ps.pos.y + 2.5,
        ps.pos.z + Math.cos(angleToCam + 0.25) * 5.4
      );
      accent.intensity = 20 * pSq;
    } else {
      accent.intensity = 0;
    }
  }

  private syncGantryLights(anchors?: Array<{ x: number; y: number; z: number }>): void {
    for (let i = 0; i < this.gantryLights.length; i++) {
      const gl = this.gantryLights[i];
      const a = anchors?.[i];
      if (a) {
        gl.position.set(a.x, a.y, a.z);
        gl.intensity = 34;
      } else {
        gl.intensity = 0;
      }
    }
  }

  private registerObjectForCsm(root: THREE.Object3D): void {
    const csm = this.csm;
    if (!csm) return;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (this.csmPatchedMats.has(mat)) continue;
        if (
          mat instanceof THREE.MeshStandardMaterial ||
          mat instanceof THREE.MeshPhysicalMaterial ||
          mat instanceof THREE.MeshLambertMaterial ||
          mat instanceof THREE.MeshPhongMaterial
        ) {
          this.csmPatchedMats.add(mat);
          const prevCompile = mat.onBeforeCompile;
          const hasCustom = prevCompile !== THREE.Material.prototype.onBeforeCompile;
          const prevCacheKey = mat.customProgramCacheKey;
          const hasCustomKey = prevCacheKey !== THREE.Material.prototype.customProgramCacheKey;
          csm.setupMaterial(mat);
          if (hasCustom) {
            const csmCompile = mat.onBeforeCompile;
            mat.onBeforeCompile = function (shader, renderer) {
              csmCompile.call(this, shader, renderer);
              prevCompile.call(this, shader, renderer);
            };
          }
          // Preserve custom shader cache keys (terrain splat, boulder rimlight, car edge-wear) isolated with |csm
          mat.customProgramCacheKey = () => (hasCustomKey ? prevCacheKey.call(mat) : '') + '|csm';
          mat.needsUpdate = true;
        }
      }
    });
  }

  private resetFrameClock(): void {
    this.lastTimeMs = performance.now();
    this.accumulator = 0;
    this.hitstopTimer = 0;
  }

  private getOrBuildProceduralCar(vehicleId: PlayerVehicleId, paintId: PlayerPaintId): WarCarRig {
    const opt = PLAYER_VEHICLES.find((v) => v.id === vehicleId) ?? PLAYER_VEHICLES[0];
    const useOpt = opt.source === 'procedural' ? opt : PLAYER_VEHICLES[0];
    const paint = PLAYER_PAINTS.find((p) => p.id === paintId) ?? PLAYER_PAINTS[0];
    const cacheKey = `${useOpt.id}|${paint.id}`;
    const cached = this.proceduralCarCache.get(cacheKey);
    if (cached) {
      // Refresh LRU insertion order
      this.proceduralCarCache.delete(cacheKey);
      this.proceduralCarCache.set(cacheKey, cached);
      return cached;
    }
    const built = buildWarCar({
      bodyHex: paint.bodyHex,
      accentHex: paint.accentHex,
      number: useOpt.number,
      archetype: useOpt.archetype ?? 'player',
      textures: this.textures,
      isPlayer: true,
      enableBoostLight: !this.handle.isSoftwareGl && !this.handle.isIntegratedGpu,
      lightweightShaders: this.handle.isSoftwareGl || this.handle.isIntegratedGpu,
    });
    if (this.proceduralCarCache.size >= this.maxCachedProceduralCars) {
      for (const [k, rig] of this.proceduralCarCache) {
        if (rig !== this.playerCar) {
          this.proceduralCarCache.delete(k);
          break;
        }
      }
    }
    this.proceduralCarCache.set(cacheKey, built);
    return built;
  }

  private buildPlayerCar(): void {
    const next = this.getOrBuildProceduralCar(this.vehicleId, this.paintId);
    this.swapPlayerCarRig(next, false);
  }

  private pruneCsmShaders(): void {
    const csm = this.csm;
    if (!csm || !this.scene) return;
    const liveMats = new Set<THREE.Material>();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      if (Array.isArray(mesh.material)) {
        for (let i = 0; i < mesh.material.length; i++) liveMats.add(mesh.material[i]);
      } else {
        liveMats.add(mesh.material);
      }
    });
    const shaders = csm.shaders as Map<THREE.Material, unknown>;
    for (const mat of shaders.keys()) {
      if (!liveMats.has(mat)) {
        shaders.delete(mat);
      }
    }
  }

  private swapPlayerCarRig(next: WarCarRig, isGlb: boolean): void {
    if (this.playerCar === next) return;
    const isFirstTime = !this.playerCar;
    if (this.playerCar) {
      next.root.position.copy(this.playerCar.root.position);
      next.root.quaternion.copy(this.playerCar.root.quaternion);
      next.root.scale.copy(this.playerCar.root.scale);
      this.scene.remove(this.playerCar.root);
      this.playerCar.dispose?.();
      this.pruneCsmShaders();
    }
    this.playerCar = next;
    this.playerCarIsGlb = isGlb;
    this.playerPhysics.colliderDims = isGlb
      ? {
          ...DEFAULT_VEHICLE_COLLIDER,
          frontAxleZ: -1.36,
          rearAxleZ: 1.36,
          frontHalfTrack: 0.9,
          rearHalfTrack: 0.92,
          frontBumperZ: -2.35,
          rearBumperZ: 2.35,
          restChassisClearance: 0.22,
          minGroundClearance: 0.08,
        }
      : { ...DEFAULT_VEHICLE_COLLIDER };
    this.scene.add(next.root);
    this.registerObjectForCsm(next.root);
    const ps = this.playerPhysics.state;
    this.syncCarVisuals(next, ps.pos, ps.yaw, ps.pitch, ps.roll, ps.slopePitch, ps.slopeRoll);
    if (!isFirstTime && this.initialized) {
      this.resetFrameClock();
      void this.compileShadersAsync(600);
    }
  }

  private triggerSwapPulse(accentHex: string): void {
    const ps = this.playerPhysics.state;
    this.paintPulseColor.set(accentHex);
    this.paintSwapPulse = 1.0;
    if (this.particles && (this.phase === 'select' || this.phase === 'title')) {
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + this.simTime * 0.7;
        const px = ps.pos.x + Math.cos(a) * 1.95;
        const pz = ps.pos.z + Math.sin(a) * 2.15;
        this.particles.emitDust(
          px,
          ps.pos.y + 0.16,
          pz,
          Math.cos(a) * (1.1 + Math.random() * 0.6),
          0.35 + Math.random() * 0.35,
          Math.sin(a) * (1.1 + Math.random() * 0.6),
          0.4,
          false,
          'wheel'
        );
      }
    }
  }

  private async initOpponentsAsync(): Promise<void> {
    const diff = DIFFICULTIES[this.difficultyId];
    let sliceStart = performance.now();
    this.opponentRigList.length = 0;
    this.cachedBotStates.length = 0;
    this.rivalSnapsCache.length = 0;
    this.rivalSnapsCache.push({
      id: 'player',
      position: { x: 0, y: 0, z: 0 },
      speed: 0,
      progress: 0,
      isPlayer: true,
    });
    for (let idx = 0; idx < BOT_PROFILES.length; idx++) {
      if (this.destroyed) return;
      const profile = BOT_PROFILES[idx];
      const bot = new BotController(profile, this.circuit, diff);
      bot.groundSampler = this.world?.sampleGround ?? null;
      this.opponents.push(bot);
      this.cachedBotStates.push(bot.getState());
      this.rivalSnapsCache.push({
        id: bot.id,
        position: { x: 0, y: 0, z: 0 },
        speed: 0,
        progress: 0,
        isPlayer: false,
      });
      const rig = buildWarCar({
        bodyHex: profile.color,
        accentHex: profile.accent,
        number: profile.number,
        archetype: profile.archetype,
        textures: this.textures,
        lightweightShaders: this.handle.isSoftwareGl || this.handle.isIntegratedGpu,
      });
      this.opponentCars.set(bot.id, rig);
      this.opponentRigList.push(rig);
      this.scene.add(rig.root);

      // Upgrade each AI bot seamlessly to its bespoke Blender 5.2 hero GLB in the background!
      const vOpt = PLAYER_VEHICLES.find((v) => v.archetype === profile.archetype && v.modelUrl);
      if (vOpt?.modelUrl) {
        const botId = bot.id;
        const botIdx = idx;
        void loadGlbWarCar({
          url: vOpt.modelUrl,
          targetLength: vOpt.targetLength ?? PHYSICS_CONSTANTS.carLength,
          defaultYaw: vOpt.defaultYaw ?? 0,
          textures: this.textures,
          isPlayer: false,
          bodyHex: profile.color,
          accentHex: profile.accent,
          tintPaint: true,
          fallbackSizeMb: vOpt.sizeMb,
        })
          .then((glbBotRig) => {
            if (this.destroyed || !this.scene) return;
            this.pendingBotSwaps.push({ botId, botIdx, bot, rig: glbBotRig });
            void this.drainBotSwapQueue();
          })
          .catch(() => {
            // Keep procedural fallback safely on load failure
          });
      }
      if (performance.now() - sliceStart >= 6) {
        await yieldToMainThread();
        sliceStart = performance.now();
      }
    }
  }

  private refreshBotSnapshots(): void {
    for (let i = 0; i < this.opponents.length; i++) {
      this.cachedBotStates[i] = this.opponents[i].getState();
    }
    this.cachedBotStates.length = this.opponents.length;
  }

  private async drainBotSwapQueue(): Promise<void> {
    if (this.drainingBotSwaps) return;
    this.drainingBotSwaps = true;
    try {
      const seenTex = new Set<THREE.Texture>();
      const texKeys = [
        'map',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'emissiveMap',
        'aoMap',
        'bumpMap',
        'alphaMap',
      ] as const;

      while (this.pendingBotSwaps.length > 0 && !this.destroyed && this.scene) {
        const entry = this.pendingBotSwaps.shift()!;
        const r =
          this.handle?.renderer instanceof THREE.WebGLRenderer
            ? (this.handle.renderer as THREE.WebGLRenderer & {
                compileAsync?: (obj: THREE.Object3D, cam: THREE.Camera, targetScene?: THREE.Scene | null) => Promise<unknown>;
              })
            : null;

        // Patch CSM hooks BEFORE compiling so compileAsync compiles the exact live shader variant
        this.registerObjectForCsm(entry.rig.root);

        // Discrete hardware only: stagger texture uploads & run compileAsync before swapping.
        // Never run initTexture / compileAsync on integrated GPUs (ANGLE D3D11 can stall 20s+
        // and eagerly uploads hidden/off-screen GLB sub-meshes & textures into shared RAM!).
        if (r && !this.handle.isSoftwareGl && !this.handle.isIntegratedGpu && !this.contextLost) {
          if (this.initialized) {
            const toUpload: THREE.Texture[] = [];
            entry.rig.root.traverse((obj) => {
              const mesh = obj as THREE.Mesh;
              if (!mesh.isMesh || !mesh.material) return;
              const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              for (let mi = 0; mi < mats.length; mi++) {
                const rec = mats[mi] as unknown as Record<string, unknown>;
                for (let ki = 0; ki < texKeys.length; ki++) {
                  const tex = rec[texKeys[ki]];
                  if (tex instanceof THREE.Texture && !seenTex.has(tex)) {
                    seenTex.add(tex);
                    toUpload.push(tex);
                  }
                }
              }
            });
            for (let ti = 0; ti < toUpload.length; ti++) {
              if (this.destroyed || this.contextLost) return;
              try {
                r.initTexture(toUpload[ti]);
              } catch {
                // Ignore if texture not yet ready
              }
              if ((ti & 1) === 1) await this.yieldBootFrame();
            }
          }

          if (this.camera && typeof r.compileAsync === 'function') {
            const gl = r.getContext?.();
            if (gl && gl.getExtension('KHR_parallel_shader_compile')) {
              let timer = 0;
              try {
                await Promise.race([
                  r.compileAsync(entry.rig.root, this.camera, this.scene),
                  new Promise<void>((resolve) => {
                    timer = window.setTimeout(resolve, 600);
                  }),
                ]);
              } catch {
                // Fallback safely
              } finally {
                if (timer) window.clearTimeout(timer);
              }
            }
          }
        }

        if (this.destroyed || !this.scene) return;
        const prev = this.opponentCars.get(entry.botId);
        if (prev) {
          entry.rig.root.position.copy(prev.root.position);
          entry.rig.root.quaternion.copy(prev.root.quaternion);
          entry.rig.root.scale.copy(prev.root.scale);
          entry.rig.root.visible = prev.root.visible;
          this.scene.remove(prev.root);
        }
        this.opponentCars.set(entry.botId, entry.rig);
        this.opponentRigList[entry.botIdx] = entry.rig;
        this.scene.add(entry.rig.root);
        const activeBot = this.opponents[entry.botIdx] ?? entry.bot;
        const st = activeBot.getState();
        this.cachedBotStates[entry.botIdx] = st;
        this.syncCarVisuals(entry.rig, st.position, st.yaw, st.pitch, st.roll);
        // Yield at least 1 frame between bot swaps so 5 GLBs never pile onto a single vblank
        await this.yieldBootFrame();
      }
    } finally {
      this.drainingBotSwaps = false;
    }
  }

  private initOpponents(): void {
    const diff = DIFFICULTIES[this.difficultyId];
    this.opponentRigList.length = 0;
    this.cachedBotStates.length = 0;
    this.rivalSnapsCache.length = 0;
    this.rivalSnapsCache.push({
      id: 'player',
      position: { x: 0, y: 0, z: 0 },
      speed: 0,
      progress: 0,
      isPlayer: true,
    });
    for (let idx = 0; idx < BOT_PROFILES.length; idx++) {
      const profile = BOT_PROFILES[idx];
      const bot = new BotController(profile, this.circuit, diff);
      bot.groundSampler = this.world?.sampleGround ?? null;
      this.opponents.push(bot);
      this.cachedBotStates.push(bot.getState());
      this.rivalSnapsCache.push({
        id: bot.id,
        position: { x: 0, y: 0, z: 0 },
        speed: 0,
        progress: 0,
        isPlayer: false,
      });
      const rig = buildWarCar({
        bodyHex: profile.color,
        accentHex: profile.accent,
        number: profile.number,
        archetype: profile.archetype,
        textures: this.textures,
        lightweightShaders: this.handle.isSoftwareGl || this.handle.isIntegratedGpu,
      });
      this.opponentCars.set(bot.id, rig);
      this.opponentRigList.push(rig);
      this.scene.add(rig.root);
      // Upgrade each AI bot seamlessly to its bespoke Blender 5.2 hero GLB in the background!
      const vOpt = PLAYER_VEHICLES.find((v) => v.archetype === profile.archetype && v.modelUrl);
      if (vOpt?.modelUrl) {
        const botId = bot.id;
        const botIdx = idx;
        void loadGlbWarCar({
          url: vOpt.modelUrl,
          targetLength: vOpt.targetLength ?? PHYSICS_CONSTANTS.carLength,
          defaultYaw: vOpt.defaultYaw ?? 0,
          textures: this.textures,
          isPlayer: false,
          bodyHex: profile.color,
          accentHex: profile.accent,
          tintPaint: true,
          fallbackSizeMb: vOpt.sizeMb,
        })
          .then((glbBotRig) => {
            if (this.destroyed || !this.scene) return;
            this.pendingBotSwaps.push({ botId, botIdx, bot, rig: glbBotRig });
            void this.drainBotSwapQueue();
          })
          .catch(() => {
            // Keep procedural fallback safely on load failure
          });
      }
    }
  }

  private resetGridPositions(): void {
    if (!this.playerCar || !this.particles || !this.tireTracks) return;
    const paint = PLAYER_PAINTS.find((p) => p.id === this.paintId) ?? PLAYER_PAINTS[0];
    // Player starts slot 4 in solo, or exact assigned slot in multiplayer!
    const playerSlot = this.mpActive && this.mpSession ? this.mpSession.localSlot : 4;
    const playerSpawn = this.circuit.getGridSpawn(playerSlot);
    this.playerPhysics.reset(playerSpawn.position, playerSpawn.yaw, playerSpawn.s, false);
    this.playerPhysics.step(0.016, this.cachedFrameInput, false);
    this.syncCarVisuals(
      this.playerCar,
      this.playerPhysics.state.pos,
      this.playerPhysics.state.yaw,
      this.playerPhysics.state.pitch,
      this.playerPhysics.state.roll,
      this.playerPhysics.state.slopePitch,
      this.playerPhysics.state.slopeRoll
    );

    const sectorLen = this.circuit.totalLength / PHYSICS_CONSTANTS.checkpointCount;
    const gridProgress = (s: number, slot: number): number =>
      (((s - this.circuit.totalLength) / sectorLen) * 900) - slot * 0.01;

    const vehicleOpt = PLAYER_VEHICLES.find((v) => v.id === this.vehicleId) ?? PLAYER_VEHICLES[0];
    const playerProg = createInitialRacerProgress({
      id: 'player',
      name: vehicleOpt.label,
      number: vehicleOpt.number,
      isPlayer: true,
      archetypeLabel: vehicleOpt.source === 'glb' ? vehicleOpt.shortLabel : paint.label,
      color: paint.bodyHex,
      initialS: playerSpawn.s,
    });
    playerProg.progress = gridProgress(playerSpawn.s, playerSlot);
    this.racersProgress = [playerProg];

    const gridMap = [0, 1, 2, 3, 5]; // bots occupy rest of 2x3 solo grid
    this.opponents.forEach((op, idx) => {
      const slot = this.mpActive ? (this.mpSlotById.get(op.id) ?? idx) : (gridMap[idx] ?? idx);
      const sp = this.circuit.getGridSpawn(slot);
      op.reset(sp.position, sp.yaw, sp.s);
      const rig = this.opponentRigList[idx] ?? this.opponentCars.get(op.id);
      if (rig) {
        const st = op.getState();
        this.cachedBotStates[idx] = st;
        this.syncCarVisuals(rig, st.position, st.yaw, st.pitch, st.roll);
      }
      const botProg = createInitialRacerProgress({
        id: op.id,
        name: op.name,
        number: op.number,
        isPlayer: false,
        archetypeLabel: op.archetypeLabel,
        color: op.color,
        initialS: sp.s,
      });
      botProg.progress = gridProgress(sp.s, slot);
      this.racersProgress.push(botProg);
    });

    this.particles.clear();
    this.tireTracks.clear();
    this.overtakeCooldown.clear();
    this.raceTime = 0;
    this.launchQuality = '';
    this.launchToastTimer = 0;
    this.toastText = '';
    this.toastTimer = 0;
    this.perfectShiftTimer = 0;
    this.shunts = 0;
    this.overtakeCooldown.clear();
    this.botSonicCooldown.clear();
    this.dodgeCooldown.clear();
    this.aceBotId = '';
    this.cameraTrauma = 0;
    this.shakeDirX = 0;
    this.shakeDirY = 1;
    this.shakeDirZ = 0;
    this.cameraDip = 0;
    this.cameraDipVel = 0;
    this.landingFovSnap = 0;
    this.blurStrength = 0;
    this.boostVisual = 0;
    this.boostKick = 0;
    this.energyPulse = 0;
    this.prevBoosting = false;
    this.lastGearNum = 1;
    this.camRoll = 0;
    this.camDriftYawLag = 0;
    this.camAccelLag = 0;
    this.camLatLead = 0;
    this.hitstopTimer = 0;
    // Also keep cachedBotStates in sync after map reset even if a bot rig hasn't mounted yet
    this.refreshBotSnapshots();
    if (this.world?.boostZones) {
      for (const bz of this.world.boostZones) bz.cooldown = 0;
    }
  }

  public setDifficulty(id: DifficultyId): void {
    this.difficultyId = id;
    const diff = DIFFICULTIES[id];
    for (const op of this.opponents) {
      if (op instanceof BotController) op.setDifficulty(diff);
    }
  }

  public setMap(mapId: MapId): void {
    const seq = ++this.mapSwapSeq;
    if (this.mapId === mapId && this.initialized && !this.transition.isActive && !this.mapSwapping) return;
    if (!this.initialized || !this.scene || !this.textures || !this.handle) {
      this.mapId = mapId;
      return;
    }
    this.cancelIdlePreload();
    this.mapSwapping = true;
    this.activeTransitionKind = 'map';
    const label = `LOADING ${mapId.replace(/_/g, ' ').toUpperCase()}`;
    const handle = this.transition.begin('map', label);
    void this.runMapTransitionAsync(mapId, seq, handle.seq, handle.signal, label);
  }

  private async runMapTransitionAsync(
    mapId: MapId,
    mapSeq: number,
    trSeq: number,
    signal: AbortSignal,
    label: string
  ): Promise<void> {
    const t0 = this.benchMode ? performance.now() : 0;
    const useLightWorld = this.handle.isSoftwareGl || this.handle.isIntegratedGpu;
    let nextWorld: WorldHandles | null = null;
    try {
      // 1. Textures (worker / IndexedDB cache)
      if (mapId === 'mdx' && !getCachedMdxTextures(useLightWorld)) {
        this.transition.progress(trSeq, 'map', label, 10);
        await preloadMdxTexturesAsync(useLightWorld ? 2 : 6, useLightWorld);
      }
      throwIfAborted(signal);
      if (mapSeq !== this.mapSwapSeq || this.destroyed) return;

      // 2. Heavy terrain / canyon floor geometry in Web Worker
      this.transition.progress(trSeq, 'map', label, 28);
      const nextCircuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES, mapId);
      const isMdx = nextCircuit.config.environment === 'mdx';
      const isFrontier = nextCircuit.config.environment === 'frontier';
      const [preTerrain, preMdxFloor] = isMdx
        ? [null, await generateMdxFloorBuffersAsync(mapId, useLightWorld, signal)]
        : isFrontier
          ? [null, null]
          : [await generateLunarTerrainBuffersAsync(mapId, useLightWorld, signal), null];
      const tGeo = this.benchMode ? performance.now() : 0;
      throwIfAborted(signal);
      if (mapSeq !== this.mapSwapSeq || this.destroyed) return;

      // 3. Build detached world hierarchy offscreen (old world remains visible & responsive!)
      this.transition.progress(trSeq, 'map', label, 52);
      await yieldToMainThread();
      throwIfAborted(signal);
      nextWorld = await buildLunarWorld(this.scene, nextCircuit, this.textures, useLightWorld, {
        attachToScene: false,
        precomputedTerrain: preTerrain,
        precomputedMdxFloor: preMdxFloor,
        yieldToMain: yieldToMainThread,
        signal,
      });
      const tWorld = this.benchMode ? performance.now() : 0;
      if (nextWorld.root) {
        this.registerObjectForCsm(nextWorld.root);
      }

      // 4. Gradually upload textures + compile shaders against final scene lights/fog/shadows
      const wr =
        !this.handle.isSoftwareGl &&
        this.handle.backend === 'webgl2' &&
        this.handle.renderer instanceof THREE.WebGLRenderer
          ? this.handle.renderer
          : null;
      if (wr && nextWorld.root) {
        this.transition.progress(trSeq, 'map', label, 64);
        await initTexturesGradually(wr, nextWorld.root, {
          budgetMs: 6,
          signal,
          onProgress: (done, total) =>
            this.transition.progress(trSeq, 'map', label, 64 + (done / total) * 16),
        });
        throwIfAborted(signal);
        this.transition.progress(trSeq, 'map', label, 80);
        const meshes = collectRenderableMeshes(nextWorld.root);
        const activeRt = this.getActiveRenderTarget();
        await compileObjectsAsyncChunked(wr, meshes, this.camera, this.scene, {
          chunkSize: 3,
          signal,
          targetRenderTarget: activeRt,
          skipMaterials: activeRt ? this.warmedMatsRt : this.warmedMatsDirect,
          onProgress: (done, total) =>
            this.transition.progress(trSeq, 'map', label, 80 + (done / total) * 16),
        });
      }
      throwIfAborted(signal);
      if (mapSeq !== this.mapSwapSeq || this.destroyed) {
        nextWorld.dispose();
        return;
      }
      const tCompile = this.benchMode ? performance.now() : 0;

      // 5. Atomic swap (only once everything is uploaded & compiled!)
      const oldWorld = this.world;
      this.mapId = mapId;
      this.circuit = nextCircuit;
      this.cachedPois = getCircuitPois(this.circuit);
      const pal = this.circuit.config.palette;
      this.sunOffset.set(
        this.circuit.config.sunOffset.x,
        this.circuit.config.sunOffset.y,
        this.circuit.config.sunOffset.z
      );
      setCarEnvironmentLighting({
        preset: this.circuit.config.environment,
        sunDir: this.sunOffset,
      });
      const isLunarSwap = this.circuit.config.environment === 'lunar';
      const isEuropaSwap = this.circuit.config.environment === 'europa';
      const swapSunScale = isLunarSwap ? 0.78 : isEuropaSwap ? 0.84 : 1.0;
      if (this.hemiLight) {
        this.hemiLight.color.setHex(this.circuit.config.hemiSkyHex ?? 0x6496d8);
        this.hemiLight.groundColor.setHex(this.circuit.config.hemiGroundHex ?? 0x16110e);
        this.hemiLight.intensity = isLunarSwap
          ? Math.min(0.36, this.circuit.config.hemiIntensity ?? 0.34)
          : isEuropaSwap
            ? Math.min(0.42, this.circuit.config.hemiIntensity ?? 0.42)
            : Math.max(0.46, this.circuit.config.hemiIntensity ?? 0.48);
      }
      if (this.sunLight) {
        this.sunLight.color.setHex(pal.sunColorHex);
        if (!this.csm) this.sunLight.intensity = pal.sunIntensity * swapSunScale;
        this.sunLight.position.copy(this.sunOffset);
      }
      if (this.particles) {
        this.particles.setTheme({
          dustLitHex: pal.dustLitHex,
          dustShadowHex: pal.dustShadowHex,
          sunDir: this.sunOffset,
        });
      }
      if (this.earthRimLight) {
        this.earthRimLight.color.setHex(pal.earthRimHex);
        this.earthRimLight.intensity = pal.earthRimIntensity * (isLunarSwap ? 0.40 : isEuropaSwap ? 0.48 : 0.72);
      }

      if (oldWorld?.root) this.scene.remove(oldWorld.root);
      if (nextWorld.root) this.scene.add(nextWorld.root);
      if (nextWorld.backgroundHex !== undefined) {
        this.scene.background = new THREE.Color(nextWorld.backgroundHex);
      }
      if (nextWorld.fog) {
        if (this.scene.fog instanceof THREE.FogExp2) {
          this.scene.fog.color.setHex(nextWorld.fog.hex);
          this.scene.fog.density = nextWorld.fog.density;
        } else {
          this.scene.fog = new THREE.FogExp2(nextWorld.fog.hex, nextWorld.fog.density);
        }
      }
      this.world = nextWorld;
      this.syncGantryLights(nextWorld.gantryLightAnchors);
      nextWorld = null;
      this.playerPhysics.offRoadRoam = this.exploreMode;
      this.playerPhysics.worldRadius = this.world.worldRadius;
      this.playerPhysics.solidResolver = this.world.resolveSolidCollision;
      this.playerPhysics.groundSampler = this.world.sampleGround ?? null;
      this.world.setExploreMode?.(this.exploreMode);
      this.world.setFrameBoost?.(this.graphicsSettings.frameBoost ?? 'off');

      if (this.csm) {
        const isMdxOrFrontier = isMdx || this.circuit.config.environment === 'frontier';
        this.csm.maxFar = isMdxOrFrontier ? 210 : 360;
        const lightDir = this.sunOffset.clone().negate().normalize();
        this.csm.lightDirection.copy(lightDir);
        const csmSunScale = swapSunScale;
        for (let i = 0; i < this.csm.lights.length; i++) {
          this.csm.lights[i].color.setHex(pal.sunColorHex);
          this.csm.lights[i].intensity = pal.sunIntensity * csmSunScale;
        }
        this.csm.updateFrustums();
      }

      if (wr) {
        this.buildLunarEnvironment(wr);
      }
      const tPmrem = this.benchMode ? performance.now() : 0;

      if (this.mpActive && this.mpSession) {
        this.configureMultiplayerOpponents(this.mpSession);
      } else {
        this.playerPhysics.setCircuit(this.circuit);
        const diff = DIFFICULTIES[this.difficultyId];
        this.opponents.length = 0;
        for (const profile of BOT_PROFILES) {
          const bot = new BotController(profile, this.circuit, diff);
          bot.groundSampler = this.world.sampleGround ?? null;
          this.opponents.push(bot);
        }
        this.rivalSnapsCache.length = 0;
        this.rivalSnapsCache.push({
          id: 'player',
          position: { x: 0, y: 0, z: 0 },
          speed: 0,
          progress: 0,
          isPlayer: true,
        });
        for (const op of this.opponents) {
          this.rivalSnapsCache.push({
            id: op.id,
            position: { x: 0, y: 0, z: 0 },
            speed: 0,
            progress: 0,
            isPlayer: false,
          });
        }
      }
      this.playerPhysics.setCircuit(this.circuit);

      this.resetGridPositions();
      if (this.phase === 'title') this.snapTitleCamera();
      this.applyGraphicsSettingsNow();
      this.triggerSwapPulse(this.circuit.config.accentHex);
      this.world.update(
        this.simTime,
        this.camera.position,
        getDrawDistanceScale(this.graphicsSettings.drawDistance),
        this.camera
      );
      this.mapSwapping = false;
      this.resetFrameClock();
      this.emitHud();
      this.showToast(`TRACK: ${this.circuit.config.name}`);

      if (this.benchMode) {
        this.benchLastTimings = {
          ...this.benchLastTimings,
          geoWorkerMs: Number((tGeo - t0).toFixed(1)),
          worldBuildMs: Number((tWorld - tGeo).toFixed(1)),
          compileWarmMs: Number((tCompile - tWorld).toFixed(1)),
          pmremMs: Number((tPmrem - tCompile).toFixed(1)),
          applyMapTotalMs: Number((performance.now() - t0).toFixed(1)),
        };
      }

      this.transition.complete(trSeq, 'map', label);

      // Process queued startRace() if user launched next map from Results
      if (this.pendingStart !== null) {
        const skip = this.pendingStart;
        this.pendingStart = null;
        this.startRace(skip);
      } else if (this.pendingStartAfterMap !== null) {
        const skip = this.pendingStartAfterMap;
        this.pendingStartAfterMap = null;
        this.startRace(skip);
      }

      // 6. Dispose old world in ~6ms idle slices so tearing down never spikes the swap frame
      if (oldWorld) {
        if (oldWorld.disposables && oldWorld.disposables.length > 0) {
          void disposeInSlices(oldWorld.disposables, 6).then(() => {
            if (!this.destroyed) this.pruneCsmShaders();
          });
        } else {
          oldWorld.dispose();
          this.pruneCsmShaders();
        }
      }

      if (this.phase === 'title' || this.phase === 'select') {
        this.scheduleIdlePreload();
      }
    } catch (err: unknown) {
      if (nextWorld) {
        try { nextWorld.dispose(); } catch {}
      }
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (mapSeq !== this.mapSwapSeq || this.destroyed) return;
      const msg = err instanceof Error ? err.message : 'Unable to switch circuit.';
      this.transition.fail(trSeq, 'map', label, msg);
    } finally {
      if (mapSeq === this.mapSwapSeq) this.mapSwapping = false;
    }
  }

  public setVehicle(id: PlayerVehicleId): void {
    if (id === this.vehicleId && this.playerCar && this.initialized) return;
    const seq = ++this.vehicleSwapSeq;
    this.vehicleAbortController?.abort();
    this.vehicleAbortController = null;
    if (!this.initialized || !this.scene || !this.textures) {
      this.vehicleId = id;
      return;
    }

    const opt = PLAYER_VEHICLES.find((v) => v.id === id) ?? PLAYER_VEHICLES[0];
    const paint = PLAYER_PAINTS.find((p) => p.id === this.paintId) ?? PLAYER_PAINTS[0];
    const abortCtrl = new AbortController();
    this.vehicleAbortController = abortCtrl;
    this.cancelIdlePreload();
    this.activeTransitionKind = 'vehicle';
    const label = `LOADING ${opt.label.toUpperCase()}`;
    const tr = this.transition.begin('vehicle', label);
    this.benchVehicleLoading = true;
    this.benchVehicleError = null;
    this.callbacks.onVehicleStatus?.({ loading: true, progress: 0, error: null });

    const onAbortCombine = () => abortCtrl.abort();
    tr.signal.addEventListener('abort', onAbortCombine, { once: true });

    void (async () => {
      let nextRig: WarCarRig | null = null;
      const t0 = this.benchMode ? performance.now() : 0;
      try {
        if (opt.source === 'procedural') {
          this.transition.progress(tr.seq, 'vehicle', label, 20);
          await yieldToMainThread();
          throwIfAborted(abortCtrl.signal);
          if (seq !== this.vehicleSwapSeq || this.destroyed) return;
          nextRig = buildWarCar({
            bodyHex: paint.bodyHex,
            accentHex: paint.accentHex,
            number: opt.number,
            archetype: opt.archetype ?? 'player',
            textures: this.textures,
            isPlayer: true,
            enableBoostLight: !this.handle.isSoftwareGl && !this.handle.isIntegratedGpu,
            lightweightShaders: this.handle.isSoftwareGl || this.handle.isIntegratedGpu,
          });
        } else {
          if (!opt.modelUrl) throw new Error('Missing 3D model URL.');
          nextRig = await loadGlbWarCar({
            url: opt.modelUrl,
            targetLength: opt.targetLength ?? PHYSICS_CONSTANTS.carLength,
            defaultYaw: opt.defaultYaw ?? 0,
            textures: this.textures,
            isPlayer: true,
            enableBoostLight: !this.handle.isSoftwareGl && !this.handle.isIntegratedGpu,
            bodyHex: paint.bodyHex,
            accentHex: paint.accentHex,
            tintPaint: Boolean(opt.tintable),
            fallbackSizeMb: opt.sizeMb,
            signal: abortCtrl.signal,
            timeoutMs: 15000,
            onProgress: (pct) => {
              if (seq !== this.vehicleSwapSeq || this.destroyed) return;
              this.transition.progress(tr.seq, 'vehicle', label, (pct / 100) * 58);
              this.callbacks.onVehicleStatus?.({ loading: true, progress: pct, error: null });
            },
          });
        }
        const tBuild = this.benchMode ? performance.now() : 0;
        throwIfAborted(abortCtrl.signal);
        if (seq !== this.vehicleSwapSeq || this.destroyed) {
          nextRig.dispose?.();
          return;
        }

        // Pre-patch CSM, gradually upload textures & compile chunked offscreen BEFORE swapping
        this.registerObjectForCsm(nextRig.root);
        const wr =
          !this.handle.isSoftwareGl &&
          this.handle.backend === 'webgl2' &&
          this.handle.renderer instanceof THREE.WebGLRenderer
            ? this.handle.renderer
            : null;
        if (wr) {
          this.transition.progress(tr.seq, 'vehicle', label, 64);
          await initTexturesGradually(wr, nextRig.root, {
            budgetMs: 6,
            signal: abortCtrl.signal,
            onProgress: (done, total) =>
              this.transition.progress(tr.seq, 'vehicle', label, 64 + (done / total) * 14),
          });
          throwIfAborted(abortCtrl.signal);
          const meshes = collectRenderableMeshes(nextRig.root);
          // Hide staged boostLight during compileAsync against this.scene so Three.js doesn't
          // double-count oldPlayerCar.boostLight + nextRig.boostLight (which forces a recompile on swap!)
          const stagedBoostLight = nextRig.boostLight;
          const prevBoostVis = stagedBoostLight?.visible ?? true;
          if (stagedBoostLight) stagedBoostLight.visible = false;
          try {
            const activeRt = this.getActiveRenderTarget();
            await compileObjectsAsyncChunked(wr, meshes, this.camera, this.scene, {
              chunkSize: 6,
              signal: abortCtrl.signal,
              targetRenderTarget: activeRt,
              skipMaterials: activeRt ? this.warmedMatsRt : this.warmedMatsDirect,
              onProgress: (done, total) =>
                this.transition.progress(tr.seq, 'vehicle', label, 78 + (done / total) * 20),
            });
          } finally {
            if (stagedBoostLight) stagedBoostLight.visible = prevBoostVis;
          }
        }
        throwIfAborted(abortCtrl.signal);
        if (seq !== this.vehicleSwapSeq || this.destroyed) {
          nextRig.dispose?.();
          return;
        }

        const tSwap = this.benchMode ? performance.now() : 0;
        this.vehicleId = id;
        if (this.racersProgress[0]) {
          this.racersProgress[0].name = opt.label;
          this.racersProgress[0].number = opt.number;
          this.racersProgress[0].archetypeLabel = opt.source === 'glb' ? opt.shortLabel : paint.label;
        }
        const staged = nextRig;
        nextRig = null;
        this.swapPlayerCarRig(staged, opt.source === 'glb');
        if (opt.tintable) {
          setCarPaintTint(null, 0);
        } else {
          setCarPaintTint(paint.bodyHex, 1.0);
        }
        if (this.benchMode) {
          this.benchLastTimings = {
            ...this.benchLastTimings,
            buildCarMs: Number((tBuild - t0).toFixed(1)),
            compileCarMs: Number((tSwap - tBuild).toFixed(1)),
            swapCarMs: Number((performance.now() - tSwap).toFixed(1)),
          };
        }
        this.triggerSwapPulse(paint.accentHex);
        this.benchVehicleLoading = false;
        this.benchVehicleError = null;
        this.callbacks.onVehicleStatus?.({ loading: false, progress: 100, error: null });
        this.transition.complete(tr.seq, 'vehicle', label);
        if (this.phase === 'title' || this.phase === 'select') this.scheduleIdlePreload();
      } catch (err: unknown) {
        if (nextRig) nextRig.dispose?.();
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== this.vehicleSwapSeq || this.destroyed) return;
        const msg = err instanceof Error ? err.message : 'Unable to load 3D vehicle.';
        this.benchVehicleLoading = false;
        this.benchVehicleError = msg;
        this.callbacks.onVehicleStatus?.({ loading: false, progress: 0, error: msg });
        this.transition.fail(tr.seq, 'vehicle', label, msg);
      } finally {
        tr.signal.removeEventListener('abort', onAbortCombine);
        if (this.vehicleAbortController === abortCtrl) {
          this.vehicleAbortController = null;
        }
      }
    })();
  }

  public setCarFinish(finish: Partial<CarFinishSettings>): void {
    setCarFinishTuning(finish);
    this.paintSwapPulse = Math.max(this.paintSwapPulse, 0.55);
  }

  public setPaint(id: PlayerPaintId): void {
    if (this.paintId === id) return;
    this.paintId = id;
    if (!this.initialized || !this.scene || !this.textures) return;
    const paint = PLAYER_PAINTS.find((p) => p.id === id) ?? PLAYER_PAINTS[0];
    const opt = PLAYER_VEHICLES.find((v) => v.id === this.vehicleId);
    // Live-repaint tintable Blender hero GLBs in-place; preserve stock RX-7 liveries!
    if (this.playerCarIsGlb) {
      if (opt?.tintable && this.playerCar?.setPaint) {
        this.playerCar.setPaint(paint.bodyHex, paint.accentHex);
        setCarPaintTint(null, 0);
      } else {
        // Pure live metallic recolor on stock GLB showcase cars (RX-7, VeilSide, MadMax) — zero red bleed!
        setCarPaintTint(paint.bodyHex, 1.0);
      }
    } else {
      setCarPaintTint(null, 0);
      this.buildPlayerCar();
      const ps = this.playerPhysics.state;
      this.syncCarVisuals(
        this.playerCar,
        ps.pos,
        ps.yaw,
        ps.pitch,
        ps.roll,
        ps.slopePitch,
        ps.slopeRoll
      );
    }
    this.triggerSwapPulse(paint.accentHex);
  }

  private graphicsNeedsPostPipeline(g: GraphicsSettings = this.graphicsSettings): boolean {
    if ((g.frameBoost ?? 'off') === 'max') return false;
    return (
      g.ambientOcclusion ||
      (g.bloom && g.bloomIntensity > 0.01) ||
      g.anamorphicFlare ||
      g.heatHaze ||
      g.motionBlur ||
      g.chromaticAberration ||
      g.filmGrain ||
      g.vignette ||
      g.colorGrading ||
      Math.abs(g.contrast - 1.0) > 0.005
    );
  }

  private getActiveRenderTarget(g: GraphicsSettings = this.graphicsSettings): THREE.WebGLRenderTarget | null {
    return this.graphicsNeedsPostPipeline(g) ? (this.postPipeline?.composer.readBuffer ?? null) : null;
  }

  private ensurePostPipeline(): CinematicPostPipeline | null {
    if (this.postPipeline) return this.postPipeline;
    if (!this.handle || this.handle.backend !== 'webgl2' || !(this.handle.renderer instanceof THREE.WebGLRenderer)) {
      return null;
    }
    try {
      const t0 = this.benchMode ? performance.now() : 0;
      const w = Math.max(1, this.container.clientWidth || window.innerWidth);
      const h = Math.max(1, this.container.clientHeight || window.innerHeight);
      this.postPipeline = createCinematicPostPipeline(
        this.handle.renderer,
        this.scene,
        this.camera,
        w,
        h,
        this.handle.isSoftwareGl,
        this.handle.isIntegratedGpu
      );
      const ratio = this.computeEffectivePixelRatio();
      this.postPipeline.setPixelRatio(ratio);
      if (this.benchMode) {
        this.benchLastTimings = {
          ...this.benchLastTimings,
          postPipelineCreateMs: Number((performance.now() - t0).toFixed(1)),
        };
      }
      this.lastAppliedPixelRatio = ratio;
      this.resetFrameClock();
    } catch {
      this.postPipeline = null;
    }
    return this.postPipeline;
  }

  private getAutoStartTier(): QualityTier {
    if (!this.handle) return 'high';
    return this.handle.isSoftwareGl || this.handle.isIntegratedGpu ? 'smooth' : 'high';
  }

  public setQuality(mode: GraphicsPresetMode, graphics?: GraphicsSettings): void {
    this.qualityMode = mode;
    const preserveFrameBoost = this.graphicsSettings.frameBoost ?? 'balanced';
    const nextGraphics = graphics
      ? { ...graphics }
      : mode !== 'auto' && mode !== 'custom'
        ? {
            ...GRAPHICS_PRESETS[mode],
            showFps: this.graphicsSettings.showFps,
            fpsCap: this.graphicsSettings.fpsCap,
            frameBoost: preserveFrameBoost,
          }
        : mode === 'auto'
          ? {
              ...GRAPHICS_PRESETS[this.getAutoStartTier()],
              showFps: this.graphicsSettings.showFps,
              fpsCap: this.graphicsSettings.fpsCap,
              frameBoost: preserveFrameBoost,
            }
          : { ...this.graphicsSettings };
    const nextTier: QualityTier =
      mode === 'auto' ? this.getAutoStartTier() : mode === 'custom' ? this.activeQuality : mode;

    if (!this.handle) {
      this.graphicsSettings = nextGraphics;
      this.activeQuality = nextTier;
      return;
    }

    if (!this.initialized) {
      this.graphicsSettings = nextGraphics;
      this.applyQualityTier(nextTier);
      return;
    }

    this.cancelIdlePreload();
    this.activeTransitionKind = 'quality';
    const label = `QUALITY · ${nextTier.toUpperCase()}`;
    const tr = this.transition.begin('quality', label);
    void (async () => {
      try {
        this.transition.progress(tr.seq, 'quality', label, 25);
        await yieldToMainThread();
        throwIfAborted(tr.signal);
        const prevNeedsPost = this.graphicsNeedsPostPipeline();
        const nextNeedsPost = this.graphicsNeedsPostPipeline(nextGraphics);
        if (this.handle.backend === 'webgl2' && this.handle.renderer instanceof THREE.WebGLRenderer) {
          const wr = this.handle.renderer;
          if (!this.postPipeline) {
            const pp = this.ensurePostPipeline();
            if (pp) {
              this.transition.progress(tr.seq, 'quality', label, 45);
              await pp.warmupAsync(wr, tr.signal);
            }
          }
          // Pre-compile & warm program uniforms offscreen whenever switching between
          // EffectComposer readBuffer (NoToneMapping/Linear) and direct canvas (ACES/sRGB)
          // so presets like SMOOTH never stall on ACTIVE_UNIFORMS during the first draw!
          if (!this.handle.isSoftwareGl && nextNeedsPost !== prevNeedsPost) {
            const targetRT = this.getActiveRenderTarget(nextGraphics);
            this.transition.progress(tr.seq, 'quality', label, 55);
            await this.warmSceneAndEffectsAsync(
              wr,
              tr.signal,
              (done, total) =>
                this.transition.progress(tr.seq, 'quality', label, 55 + (done / total) * 32),
              targetRT
            );
          }
        }
        throwIfAborted(tr.signal);
        this.graphicsSettings = nextGraphics;
        this.applyQualityTier(nextTier);
        this.transition.progress(tr.seq, 'quality', label, 92);
        await yieldToMainThread();
        this.transition.complete(tr.seq, 'quality', label);
        if (this.phase === 'title' || this.phase === 'select') this.scheduleIdlePreload();
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Unable to switch quality preset.';
        this.transition.fail(tr.seq, 'quality', label, msg);
      }
    })();
  }

  public setGraphicsSettings(graphics: GraphicsSettings, mode: GraphicsPresetMode = 'custom'): void {
    this.qualityMode = mode;
    if (mode !== 'auto') {
      this.drsScale = 1.0;
    }
    this.graphicsSettings = { ...graphics };
    if (mode !== 'auto' && mode !== 'custom') {
      this.activeQuality = mode;
    }
    if (!this.handle) return;
    // Coalesce rapid slider drags / setting toggles / preset switches onto a single animation frame
    this.scheduleGraphicsSettings();
  }

  private scheduleGraphicsSettings(): void {
    if (this.pendingGraphicsApply) return;
    this.pendingGraphicsApply = true;
    this.graphicsApplyRaf = requestAnimationFrame(() => {
      this.graphicsApplyRaf = 0;
      if (!this.pendingGraphicsApply || this.destroyed) return;
      this.pendingGraphicsApply = false;
      this.applyGraphicsSettingsNow();
    });
  }

  private applyQualityTier(tier: QualityTier): void {
    this.activeQuality = tier;
    this.adaptiveQualityState = { tier, lastSwitchMs: performance.now() };
    if (this.qualityMode === 'auto') {
      this.graphicsSettings = {
        ...GRAPHICS_PRESETS[tier],
        showFps: this.graphicsSettings.showFps,
        fpsCap: this.graphicsSettings.fpsCap,
        frameBoost: this.graphicsSettings.frameBoost,
      };
      this.callbacks.onResolvedQuality?.(tier, { ...this.graphicsSettings });
    }
    this.scheduleGraphicsSettings();
  }

  private scheduleAsyncShaderPrewarm(): void {
    if (this.destroyed || this.handle?.isSoftwareGl || this.handle?.backend !== 'webgl2') return;
    const r = this.handle.renderer as THREE.WebGLRenderer & {
      compileAsync?: (scene: THREE.Scene, camera: THREE.Camera) => Promise<unknown>;
    };
    if (typeof r.compileAsync !== 'function' || !this.scene || !this.camera) return;
    const scene = this.scene;
    const camera = this.camera;
    // Defer one tick and compile off the critical path via KHR_parallel_shader_compile
    void Promise.resolve().then(() => {
      if (this.destroyed || this.contextLost || this.scene !== scene) return;
      void r.compileAsync?.(scene, camera).catch(() => {
        // Ignore driver compile rejections; shaders will compile on demand
      });
    });
  }

  private async warmSceneAndEffectsAsync(
    renderer: THREE.WebGLRenderer,
    signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void,
    targetRenderTarget?: THREE.WebGLRenderTarget | null
  ): Promise<void> {
    if (!this.scene || !this.camera) return;
    // Temporarily reveal pooled VFX & car flames strictly during compileAsync so zero race-start hitches happen
    const restore: Array<{ obj: THREE.Object3D; vis: boolean; count?: number }> = [];
    const forceVis = (obj: THREE.Object3D | null | undefined) => {
      if (!obj) return;
      const inst = obj as THREE.InstancedMesh;
      if (inst.isInstancedMesh) {
        restore.push({ obj, vis: obj.visible, count: inst.count });
        inst.count = Math.max(1, inst.count);
      } else {
        restore.push({ obj, vis: obj.visible });
      }
      obj.visible = true;
    };
    const targets: THREE.Object3D[] = [];
      if (this.particles) {
        forceVis(this.particles.dustPoints);
        forceVis(this.particles.sparkLines);
        targets.push(this.particles.dustPoints, this.particles.sparkLines);
        this.particles.shockwaveObject.traverse((child) => {
          if ((child as THREE.Mesh).isMesh || (child as THREE.Points).isPoints) {
            forceVis(child);
            targets.push(child);
          }
        });
      }
    if (this.tireTracks) {
      forceVis(this.tireTracks.object);
      targets.push(this.tireTracks.object);
    }
    if (this.playerCar) {
      for (const fl of this.playerCar.exhaustFlames) {
        forceVis(fl);
        targets.push(fl);
      }
      for (const tf of this.playerCar.thrusterFlames) {
        forceVis(tf);
        targets.push(tf);
      }
    }
    const allObjs = [...collectRenderableMeshes(this.scene), ...targets];
    try {
      const finalRt =
        targetRenderTarget !== undefined ? targetRenderTarget : this.getActiveRenderTarget();
      await compileObjectsAsyncChunked(renderer, allObjs, this.camera, this.scene, {
        chunkSize: 4,
        signal,
        targetRenderTarget: finalRt,
        skipMaterials: finalRt ? this.warmedMatsRt : this.warmedMatsDirect,
        onProgress,
      });
    } finally {
      for (let i = 0; i < restore.length; i++) {
        restore[i].obj.visible = restore[i].vis;
        if (restore[i].count !== undefined) {
          (restore[i].obj as THREE.InstancedMesh).count = restore[i].count!;
        }
      }
    }
  }

  private scheduleIdlePreload(): void {
    if (this.destroyed || this.phase !== 'title' && this.phase !== 'select') return;
    if (this.transition.isActive || this.idlePreloadTimer !== null) return;
    const useLightWorld = this.handle?.isSoftwareGl || this.handle?.isIntegratedGpu;
    const queue: Array<() => Promise<number>> = [];
    if (this.mapId !== 'mdx' && !getCachedMdxTextures(useLightWorld)) {
      queue.push(async () => {
        await preloadMdxTexturesAsync(useLightWorld ? 2 : 6, useLightWorld);
        return 18 * 1024 * 1024;
      });
    }
    for (const candidate of ['mare_canyon', 'mars_dustbowl'] as MapId[]) {
      if (candidate !== this.mapId) {
        queue.push(async () => {
          await generateLunarTerrainBuffersAsync(
            candidate,
            useLightWorld,
            this.idlePreloadAbort?.signal
          );
          return 4 * 1024 * 1024;
        });
      }
    }
    if (this.idlePreloadCursor >= queue.length || this.idlePreloadBytesUsed >= this.idlePreloadBudgetBytes) {
      return;
    }
    const runNext = () => {
      this.idlePreloadTimer = null;
      if (
        this.destroyed ||
        (this.phase !== 'title' && this.phase !== 'select') ||
        this.transition.isActive ||
        this.idlePreloadCursor >= queue.length ||
        this.idlePreloadBytesUsed >= this.idlePreloadBudgetBytes
      ) {
        return;
      }
      this.idlePreloadAbort = new AbortController();
      const job = queue[this.idlePreloadCursor++];
      void job()
        .then((bytes) => {
          this.idlePreloadBytesUsed += bytes;
          if (!this.destroyed && (this.phase === 'title' || this.phase === 'select')) {
            this.scheduleIdlePreload();
          }
        })
        .catch(() => {
          // Non-fatal idle preload failure
        })
        .finally(() => {
          this.idlePreloadAbort = null;
        });
    };
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    this.idlePreloadTimer =
      typeof ric === 'function'
        ? ric(runNext, { timeout: 1800 })
        : window.setTimeout(runNext, 900);
  }

  private cancelIdlePreload(): void {
    if (this.idlePreloadTimer !== null) {
      const cic = (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      if (typeof cic === 'function') cic(this.idlePreloadTimer);
      else window.clearTimeout(this.idlePreloadTimer);
      this.idlePreloadTimer = null;
    }
    this.idlePreloadAbort?.abort();
    this.idlePreloadAbort = null;
  }

  private async compileShadersAsync(timeoutMs = 1200): Promise<void> {
    if (
      this.destroyed ||
      this.contextLost ||
      !this.handle ||
      this.handle.isSoftwareGl ||
      this.handle.isIntegratedGpu ||
      this.handle.backend !== 'webgl2' ||
      !this.scene ||
      !this.camera
    ) {
      return;
    }
    const r = this.handle.renderer as THREE.WebGLRenderer & {
      compileAsync?: (scene: THREE.Scene, camera: THREE.Camera) => Promise<unknown>;
    };
    if (typeof r.compileAsync !== 'function') return;
    // Skip eager bulk compile unless driver supports non-blocking parallel shader compilation
    const gl = r.getContext?.();
    if (!gl || !gl.getExtension('KHR_parallel_shader_compile')) return;

    const token = ++this.shaderCompileToken;
    const restoreVfx = this.particles?.beginShaderPrewarm() ?? null;
    let compileTimer = 0;
    try {
      await Promise.race([
        r.compileAsync(this.scene, this.camera),
        new Promise<void>((resolve) => {
          compileTimer = window.setTimeout(resolve, timeoutMs);
        }),
      ]);
    } catch {
      // Safe fallback if driver rejects async compile
    } finally {
      if (compileTimer) window.clearTimeout(compileTimer);
      restoreVfx?.();
    }
    if (token !== this.shaderCompileToken || this.destroyed) return;
  }

  private computeEffectivePixelRatio(): number {
    const fb = this.graphicsSettings.frameBoost ?? 'off';
    const baseRatio = getCappedPixelRatio(
      this.activeQuality,
      this.isAndroid,
      window.devicePixelRatio || 1,
      this.handle.isSoftwareGl,
      this.graphicsSettings.resolutionScale
    );
    if (this.handle.isSoftwareGl) return baseRatio;
    if (fb === 'max') {
      return Math.max(0.5, Math.min(0.58, baseRatio));
    }
    if (fb === 'turbo') {
      const cap = Math.min(0.74, baseRatio);
      return Math.max(0.52, Math.round(cap * this.drsScale * 100) / 100);
    }
    if (fb === 'balanced') {
      // Keep scene crisp & sharp while preserving responsive frame pacing
      const maxCap = this.handle.isIntegratedGpu ? 0.90 : this.isAndroid ? 0.96 : 1.22;
      const cap = Math.min(maxCap, baseRatio);
      const minFloor = this.handle.isIntegratedGpu ? 0.68 : 0.78;
      return Math.max(minFloor, Math.round(cap * this.drsScale * 100) / 100);
    }
    // Crisp 1:1 native ceiling on integrated GPUs & Brave masked GPUs (locked 60 FPS!)
    if (this.handle.isIntegratedGpu) {
      return Math.max(this.activeQuality === 'smooth' ? 0.65 : 0.85, Math.min(1.0, baseRatio));
    }
    // Keep MDX & Frontier crisp and responsive across integrated & laptop GPUs (prevents pixel-fill drops!)
    if (this.circuit.config.environment === 'mdx' || this.circuit.config.environment === 'frontier') {
      const cap = Math.min(this.handle.isIntegratedGpu ? 0.85 : 1.08, baseRatio);
      return Math.max(0.55, Math.round(cap * this.drsScale * 100) / 100);
    }
    return Math.max(0.55, Math.round(baseRatio * this.drsScale * 100) / 100);
  }

  private applyGraphicsSettingsNow(): void {
    if (!this.handle) return;
    this.pendingGraphicsApply = false;
    if (this.graphicsApplyRaf) {
      cancelAnimationFrame(this.graphicsApplyRaf);
      this.graphicsApplyRaf = 0;
    }
    const g = this.graphicsSettings;
    const r = this.handle.renderer;
    const ratio = this.computeEffectivePixelRatio();
    if (Math.abs(ratio - this.lastAppliedPixelRatio) > 0.002) {
      this.lastAppliedPixelRatio = ratio;
      r.setPixelRatio(ratio);
      this.postPipeline?.setPixelRatio(ratio);
    }

    if (r instanceof THREE.WebGLRenderer) {
      // Step 12: ACES Filmic tone mapping runs on EVERY preset incl. smooth (no extra pass;
      // EffectComposer's RenderPass renders linear HDR into baseRT so OutputPass applies ACES once).
      r.toneMapping = THREE.ACESFilmicToneMapping;
      const baseExp = this.circuit.config.environment === 'mdx' ? 1.07 : this.circuit.config.environment === 'frontier' ? 1.05 : 1.04;
      r.toneMappingExposure = baseExp * Math.max(0.75, Math.min(1.35, g.brightness));
    }

    const fb = g.frameBoost ?? 'off';
    const isMdxEnv = this.circuit.config.environment === 'mdx';
    // Lean 768px soft directional PCFShadowMap strictly on MDX for Intel i3 / UHD 620 so boulders,
    // gantry & flags cast long golden-hour shadows even on auto/smooth (refreshed every 4th frame).
    const mdxIgpuLeanShadow =
      isMdxEnv && !this.handle.isSoftwareGl && this.handle.isIntegratedGpu && fb !== 'max';
    const shadowsOn =
      mdxIgpuLeanShadow ||
      (!this.handle.isSoftwareGl &&
        fb !== 'max' &&
        !(fb === 'turbo' && (this.handle.isIntegratedGpu || this.isAndroid)) &&
        g.shadows &&
        g.shadowQuality !== 'off');
    const shadowAutoUpdate = shadowsOn && !this.handle.isIntegratedGpu && fb === 'off';
    if (r instanceof THREE.WebGLRenderer) {
      // Keep shadowMap.enabled true when CSM is active so Smooth <-> Extreme never flips
      // USE_SHADOWMAP / NUM_DIR_LIGHT_SHADOWS and stalls the main thread with shader recompiles!
      const nextEnabled = this.csm ? !this.handle.isSoftwareGl : shadowsOn;
      if (this.lastShadowsEnabled !== nextEnabled) {
        this.lastShadowsEnabled = nextEnabled;
        r.shadowMap.enabled = nextEnabled;
      }
      if (this.lastShadowAutoUpdate !== shadowAutoUpdate) {
        this.lastShadowAutoUpdate = shadowAutoUpdate;
        r.shadowMap.autoUpdate = shadowAutoUpdate;
      }
      if (shadowsOn && !shadowAutoUpdate) {
        this.igpuShadowTick = -1;
        r.shadowMap.needsUpdate = true;
      }
    }
    const softShadows = getSoftShadowParams(
      this.circuit.config.environment,
      g.shadowQuality,
      this.handle.isIntegratedGpu,
      this.isAndroid
    );
    if (this.sunLight && !this.csm) {
      const targetMapSize = softShadows.singleMapSize;
      const targetExtent = mdxIgpuLeanShadow ? 64 : 96;
      if (this.lastSunShadowSize !== targetMapSize) {
        this.lastSunShadowSize = targetMapSize;
        this.sunLight.shadow.mapSize.width = targetMapSize;
        this.sunLight.shadow.mapSize.height = targetMapSize;
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
      if (this.lastSunShadowExtent !== targetExtent) {
        this.lastSunShadowExtent = targetExtent;
        this.sunLight.shadow.camera.left = -targetExtent;
        this.sunLight.shadow.camera.right = targetExtent;
        this.sunLight.shadow.camera.top = targetExtent;
        this.sunLight.shadow.camera.bottom = -targetExtent;
        this.sunLight.shadow.camera.near = mdxIgpuLeanShadow ? 12 : 10;
        this.sunLight.shadow.camera.far = mdxIgpuLeanShadow ? 360 : 480;
        this.sunLight.shadow.camera.updateProjectionMatrix();
      }
      if (Math.abs(this.lastSunShadowRadius - softShadows.singleRadius) > 0.01) {
        this.lastSunShadowRadius = softShadows.singleRadius;
        this.sunLight.shadow.radius = softShadows.singleRadius;
        this.sunLight.shadow.bias = softShadows.singleBias;
        this.sunLight.shadow.normalBias = softShadows.singleNormalBias;
      }
    }
    if (this.csm) {
      const isMdx = this.circuit.config.environment === 'mdx' || this.circuit.config.environment === 'frontier';
      const maxCsm = isMdx ? Math.min(this.csm.lights.length, 2) : this.csm.lights.length;
      const fbCascadeCap = fb === 'turbo' ? 1 : fb === 'balanced' ? Math.min(maxCsm, 2) : maxCsm;
      const rawCascades =
        g.shadowQuality === 'ultra'
          ? maxCsm
          : g.shadowQuality === 'high'
            ? Math.min(maxCsm, 2)
            : g.shadowQuality === 'medium'
              ? Math.min(maxCsm, 2)
              : g.shadowQuality === 'low'
                ? 1
                : 0;
      const shadowMaxActiveCascades = Math.min(rawCascades, fbCascadeCap);
      const baseRadii = softShadows.cascadeRadii;
      const targetCsmSize = softShadows.cascadeMapSize;
      if (this.lastCsmMapSize !== targetCsmSize && targetCsmSize > 0) {
        this.lastCsmMapSize = targetCsmSize;
        this.csm.shadowMapSize = targetCsmSize;
        for (let i = 0; i < this.csm.lights.length; i++) {
          const cl = this.csm.lights[i];
          cl.shadow.mapSize.set(targetCsmSize, targetCsmSize);
          cl.shadow.map?.dispose();
          cl.shadow.map = null;
        }
      }
      const activeCount = shadowsOn ? shadowMaxActiveCascades : 0;
      for (let i = 0; i < this.csm.lights.length; i++) {
        const cl = this.csm.lights[i];
        const active = i < activeCount;
        cl.castShadow = true; // constant NUM_DIR_LIGHT_SHADOWS across all tiers = 0 shader recompiles
        cl.shadow.autoUpdate = active;
        cl.shadow.needsUpdate = active && r instanceof THREE.WebGLRenderer && !r.shadowMap.autoUpdate;
        cl.shadow.intensity = active ? 1.0 : 0.0;
        cl.shadow.radius = baseRadii[Math.min(i, baseRadii.length - 1)];
      }
      if (this.sunLight) {
        // Reproduce HEAD's exact CSMShader lighting parity: inactive cascades in HEAD fell into the
        // unshadowed directional-light loop (adding sunIntensity per disabled cascade). Keeping
        // sunLight permanently visible with that exact fill keeps visuals identical AND avoids recompiles.
        const inactiveCascades = Math.max(0, this.csm.lights.length - activeCount);
        const sunScale =
          this.circuit.config.environment === 'lunar'
            ? 0.78
            : this.circuit.config.environment === 'europa'
              ? 0.84
              : 1.0;
        this.sunLight.visible = true;
        this.sunLight.castShadow = false;
        this.sunLight.color.setHex(this.circuit.config.palette.sunColorHex);
        this.sunLight.intensity = inactiveCascades * this.circuit.config.palette.sunIntensity * sunScale;
        this.sunLight.position.copy(this.sunOffset);
      }
    } else if (this.sunLight && this.lastSunCastShadow !== shadowsOn) {
      this.lastSunCastShadow = shadowsOn;
      this.sunLight.castShadow = shadowsOn;
    }

    const fbParticleMult = fb === 'max' ? 0 : fb === 'turbo' ? 0.42 : fb === 'balanced' ? 0.72 : 1.0;
    const particleScale = g.particles
      ? getParticleDensityScale(g.particleQuality) * fbParticleMult * (this.handle.isSoftwareGl ? 0.78 : 1.0)
      : 0;
    this.particles?.setDensityScale(particleScale);

    if (this.tireTracks) {
      this.tireTracks.object.visible = g.tireTracks && fb !== 'turbo' && fb !== 'max';
    }
    this.world?.setFrameBoost?.(fb);
    this.world?.setExploreMode?.(this.exploreMode);
    this.resetFrameClock();
  }

  public setFrameBoost(mode: FrameBoostMode): void {
    this.graphicsSettings = { ...this.graphicsSettings, frameBoost: mode };
    if (mode === 'off') this.drsScale = 1.0;
    if (this.handle) this.applyGraphicsSettingsNow();
    const label =
      mode === 'off'
        ? 'FRAME BOOST: OFF'
        : mode === 'balanced'
          ? 'FRAME BOOST: BALANCED'
          : mode === 'turbo'
            ? 'FRAME BOOST: TURBO'
            : 'FRAME BOOST: MAX FPS';
    this.showToast(label);
    this.emitHud();
  }

  public cycleFrameBoost(): FrameBoostMode {
    const cur = this.graphicsSettings.frameBoost ?? 'off';
    const next = FRAME_BOOST_MODES[(FRAME_BOOST_MODES.indexOf(cur) + 1) % FRAME_BOOST_MODES.length];
    this.setFrameBoost(next);
    return next;
  }

  private configureMultiplayerOpponents(session: MultiplayerSession): void {
    this.mpRemoteById.clear();
    this.mpSlotById.clear();

    // Hide any previously shown opponent rigs before re-assigning
    const availableRigs: WarCarRig[] = [];
    for (const rig of this.opponentRigList) {
      if (!rig) continue;
      rig.root.visible = false;
      availableRigs.push(rig);
    }
    for (const rig of this.mpExtraRigPool) {
      rig.root.visible = false;
    }

    const nextOpponents: OpponentController[] = [];
    const nextMap = new Map<string, WarCarRig>();
    const nextRigList: WarCarRig[] = [];

    let extraIdx = 0;
    const claimRig = (color: string, accent: string, number: string): WarCarRig => {
      if (availableRigs.length > 0) {
        const rig = availableRigs.shift()!;
        rig.root.visible = true;
        return rig;
      }
      if (extraIdx < this.mpExtraRigPool.length) {
        const rig = this.mpExtraRigPool[extraIdx++];
        rig.root.visible = true;
        return rig;
      }
      const extra = buildWarCar({
        bodyHex: color,
        accentHex: accent,
        number,
        archetype: 'wildcard',
        textures: this.textures,
        lightweightShaders: this.handle.isSoftwareGl || this.handle.isIntegratedGpu,
      });
      this.scene.add(extra.root);
      this.mpExtraRigPool.push(extra);
      extraIdx = this.mpExtraRigPool.length;
      return extra;
    };

    const usedSlots = new Set<number>();
    usedSlots.add(session.localSlot);

    // 1. Add every remote human player as a NetworkController
    for (const p of session.players) {
      if (p.id === session.localId) continue;
      const net = new NetworkController({
        id: p.id,
        name: p.name,
        number: p.number,
        color: p.color,
        accent: p.accent,
      });
      nextOpponents.push(net);
      this.mpRemoteById.set(p.id, net);
      this.mpSlotById.set(p.id, p.slot);
      usedSlots.add(p.slot);
      const rig = claimRig(p.color, p.accent, p.number);
      nextMap.set(net.id, rig);
      nextRigList.push(rig);
    }

    // 2. For 1v6 with Fill Bots enabled, fill remaining slots up to 7 total racers (1 vs 6)
    const targetTotal = session.mode === '1v1' ? 2 : 7;
    if (session.mode === '1v6' && session.fillBots) {
      const diff = DIFFICULTIES[this.difficultyId];
      let slotCursor = 0;
      let botIdx = 0;
      while (1 + nextOpponents.length < targetTotal) {
        while (usedSlots.has(slotCursor)) slotCursor++;
        const profile = BOT_PROFILES[botIdx % BOT_PROFILES.length];
        const botId = `mp_bot_${botIdx}`;
        if (session.role === 'host') {
          const bot = new BotController({ ...profile, id: botId }, this.circuit, diff);
          bot.groundSampler = this.world?.sampleGround ?? null;
          nextOpponents.push(bot);
          this.mpSlotById.set(botId, slotCursor);
          const rig = claimRig(profile.color, profile.accent, profile.number);
          nextMap.set(botId, rig);
          nextRigList.push(rig);
        } else {
          const netBot = new NetworkController({
            id: botId,
            name: profile.name,
            number: profile.number,
            archetype: profile.archetype,
            color: profile.color,
            accent: profile.accent,
          });
          nextOpponents.push(netBot);
          this.mpRemoteById.set(botId, netBot);
          this.mpSlotById.set(botId, slotCursor);
          const rig = claimRig(profile.color, profile.accent, profile.number);
          nextMap.set(botId, rig);
          nextRigList.push(rig);
        }
        usedSlots.add(slotCursor);
        slotCursor++;
        botIdx++;
      }
    }

    this.opponents.length = 0;
    this.opponents.push(...nextOpponents);
    this.opponentCars = nextMap;
    this.opponentRigList.length = 0;
    this.opponentRigList.push(...nextRigList);
    this.rivalInView.length = this.opponents.length;
    this.cachedBotStates.length = this.opponents.length;
    this.rivalSnapsCache.length = 0;
    this.rivalSnapsCache.push({
      id: 'player',
      position: { x: 0, y: 0, z: 0 },
      speed: 0,
      progress: 0,
      isPlayer: true,
    });
    for (const op of this.opponents) {
      this.rivalSnapsCache.push({
        id: op.id,
        position: { x: 0, y: 0, z: 0 },
        speed: 0,
        progress: 0,
        isPlayer: false,
      });
    }
    this.refreshBotSnapshots();
  }

  /**
   * Phase 1 of synchronized multiplayer start:
   * Loads the host's chosen circuit, places every player & bot in assigned grid slots,
   * and holds the race in `mpWaitingForSync = true` until EVERY peer reports ready.
   */
  public async prepareMultiplayerRace(
    session: MultiplayerSession,
    onSendState: (local: CarNetState, hostBots?: CarNetState[]) => void
  ): Promise<void> {
    this.mpActive = true;
    this.mpSession = session;
    this.mpEmitStateCb = onSendState;
    this.mpSendTimer = 0;
    this.mpWaitingForSync = true;
    this.mpGoAtMs = 0;
    this.exploreMode = false;
    this.playerPhysics.offRoadRoam = false;
    this.world?.setExploreMode?.(false);

    if (this.mapId !== session.mapId && this.initialized) {
      this.setMap(session.mapId);
      // Wait for async circuit swap + shader compile to complete before signalling ready
      const deadline = performance.now() + 10000;
      while ((this.mapSwapping || this.activeTransitionKind === 'map') && !this.destroyed && performance.now() < deadline) {
        await yieldToMainThread();
      }
    }
    if (this.initialized && !this.destroyed) {
      this.configureMultiplayerOpponents(session);
      this.resetGridPositions();
      this.countdownTimer = 3.2;
      this.lastCountdownShown = 4;
      this.launchRpm = 0.14;
      this.setPhase('countdown');
      this.world?.setCountdownLights?.(3, false);
      this.resetFrameClock();
      this.emitHud();
    }
  }

  /**
   * Phase 3 of synchronized multiplayer start:
   * Releases all players onto the exact shared wall-clock countdown target so everyone hits GO together.
   */
  public beginSynchronizedCountdown(localGoAtMs: number): void {
    if (!this.mpActive) return;
    this.mpWaitingForSync = false;
    this.mpGoAtMs = localGoAtMs;
    const remSec = Math.max(0, (localGoAtMs - Date.now()) / 1000);
    this.countdownTimer = remSec;
    this.lastCountdownShown = 4;
    if (remSec > 0.05) {
      this.setPhase('countdown');
      this.world?.setCountdownLights?.(Math.min(3, Math.ceil(remSec)), false);
    } else {
      this.setPhase('playing');
      this.world?.setCountdownLights?.(0, true);
    }
    this.resetFrameClock();
    this.emitHud();
  }

  public startMultiplayerRace(
    session: MultiplayerSession,
    onSendState: (local: CarNetState, hostBots?: CarNetState[]) => void
  ): void {
    void this.prepareMultiplayerRace(session, onSendState).then(() => {
      if (this.mpActive && this.mpWaitingForSync) {
        this.beginSynchronizedCountdown(Date.now() + 3000);
      }
    });
  }

  public ingestRemoteCarStates(cars: CarNetState[]): void {
    if (!this.mpActive || !this.mpSession) return;
    const localId = this.mpSession.localId;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.id === localId) continue;
      const net = this.mpRemoteById.get(c.id);
      if (!net) continue;
      net.ingestSnapshot({
        serverTime: c.t,
        position: { x: c.x, y: c.y, z: c.z },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        yaw: c.yaw,
        pitch: c.pitch,
        roll: c.roll,
        speed: c.speedKmh,
        s: c.s,
        lap: c.lap,
        checkpoint: c.checkpoint,
        progress: c.progress,
        boosting: c.boosting,
        drifting: c.drifting,
        damageStage: c.damageStage,
      });
    }
  }

  public exitMultiplayer(): void {
    if (!this.mpActive && !this.mpSession) return;
    this.mpActive = false;
    this.mpSession = null;
    this.mpWaitingForSync = false;
    this.mpGoAtMs = 0;
    this.mpEmitStateCb = null;
    this.mpHostBotsBuf.length = 0;
    this.mpRemoteById.clear();
    this.mpSlotById.clear();
    for (const rig of this.mpExtraRigPool) {
      this.scene?.remove(rig.root);
    }
    this.mpExtraRigPool.length = 0;
    if (this.initialized && this.scene && this.textures) {
      // Dispose old list refs and rebuild clean 5-bot solo grid
      for (const rig of this.opponentRigList) {
        if (rig) this.scene.remove(rig.root);
      }
      this.opponentCars.clear();
      this.opponentRigList.length = 0;
      this.opponents.length = 0;
      this.initOpponents();
      this.rivalInView.length = this.opponents.length;
    }
  }

  public startExplore(): void {
    this.exitMultiplayer();
    this.exploreMode = true;
    this.playerPhysics.offRoadRoam = true;
    this.world?.setExploreMode?.(true);
    this.startRace(true, true);
    this.showToast(`EXPLORE: ${this.circuit.config.name}`);
  }

  public teleportTo(x: number, z: number, yaw?: number): void {
    if (!this.initialized) return;
    const q = this.circuit.querySurface(x, z);
    const groundY = this.world?.sampleGround
      ? (() => {
          const out = { hit: false, y: 0, nx: 0, ny: 1, nz: 0, looseSand: false, surface: 'road' as const, sampleIndex: 0 };
          this.world.sampleGround(x, q.groundY + 12, z, out, q.sampleIndex);
          return out.hit ? out.y : this.circuit.terrainHeightAt(x, z);
        })()
      : this.circuit.terrainHeightAt(x, z);
    const targetYaw = yaw !== undefined ? yaw : Math.atan2(-q.tangent.x, -q.tangent.z);
    this.playerPhysics.reset({ x, y: groundY + 0.55, z }, targetYaw, q.s, true);
    this.playerPhysics.offRoadRoam = this.exploreMode;
    this.camSmoothY = groundY + 2.8;
    this.camLookYaw = targetYaw;
    this.showToast('RELOCATED');
    this.emitHud();
  }

  public unlockAudio(): void {
    this.audio.unlock();
  }

  public setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  public openSelect(): void {
    this.audio.unlock();
    if (this.phase === 'paused' || this.phase === 'playing' || this.phase === 'results' || this.phase === 'countdown') {
      this.keys.clear();
      this.touchInput = {};
      this.resetGridPositions();
    }
    this.orbitDragging = false;
    this.orbitPointerId = -1;
    this.orbitVelAz = 0;
    this.orbitVelEl = 0;
    this.orbitIdleTimer = 1.6;
    if (this.camera) {
      // Seed current orbit angle around car so transition arcs cleanly outside the chassis
      const ps = this.playerPhysics.state;
      const dx = this.camera.position.x - ps.pos.x;
      const dy = this.camera.position.y - (ps.pos.y + 1.08);
      const dz = this.camera.position.z - (ps.pos.z - 0.18);
      const curDist = Math.hypot(dx, dy, dz);
      if (curDist > 2.0) {
        this.selectAzimuth = Math.atan2(dx, dz);
        this.selectElevation = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dy / curDist, -0.9, 0.9)), 0.06, 0.76);
        this.selectDistance = THREE.MathUtils.clamp(curDist, 6.2, 13.5);
      }
    }
    this.selectTargetAz = -Math.PI * 0.72;
    this.selectTargetEl = 0.23;
    this.selectTargetDist = 9.6;
    this.setPhase('select');
    this.emitHud();
  }

  public backToTitle(): void {
    this.keys.clear();
    this.touchInput = {};
    this.pendingStart = null;
    this.pendingStartAfterMap = null;
    this.orbitDragging = false;
    this.orbitPointerId = -1;
    if (!this.initialized) {
      this.setPhase('title');
      return;
    }
    this.resetGridPositions();
    this.snapTitleCamera();
    this.setPhase('title');
    this.emitHud();
  }

  private snapTitleCamera(): void {
    if (!this.camera) return;
    const ps = this.playerPhysics.state;
    const vw = this.container.clientWidth || window.innerWidth;
    const vh = Math.max(1, this.container.clientHeight || window.innerHeight);
    const isNarrow = vw < 768;
    const fov = isNarrow ? 54 : 47;
    const orbitAngle = -0.28;
    const orbitDist = 9.4;
    this.camTargetPos.set(ps.pos.x, ps.pos.y + 1.25, ps.pos.z - 0.6);
    this.camDesiredPos.set(
      this.camTargetPos.x + Math.sin(orbitAngle) * orbitDist,
      ps.pos.y + 1.95,
      this.camTargetPos.z + Math.cos(orbitAngle) * orbitDist
    );
    const groundY = this.circuit.terrainHeightAt(this.camDesiredPos.x, this.camDesiredPos.z);
    if (this.camDesiredPos.y < groundY + 1.05) this.camDesiredPos.y = groundY + 1.05;
    this.applyFrustumOffset(
      this.camTargetPos,
      this.camDesiredPos,
      fov,
      vw / vh,
      isNarrow ? 0 : 0.28,
      isNarrow ? 0.08 : -0.02,
      this.camCurrentLook
    );
    this.camRoll = 0;
    this.camSmoothY = this.camDesiredPos.y;
    this.camLookYaw = ps.yaw;
    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(this.camDesiredPos);
    this.camera.lookAt(this.camCurrentLook);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  public startRace(skipCountdown = false, keepExplore = false): void {
    const t0 = this.benchMode ? performance.now() : 0;
    if (!keepExplore) {
      this.exploreMode = false;
      this.playerPhysics.offRoadRoam = false;
      this.world?.setExploreMode?.(false);
    }
    this.audio.unlock();
    const tAudio = this.benchMode ? performance.now() : 0;
    this.keys.clear();
    this.touchInput = {};
    this.orbitDragging = false;
    this.orbitPointerId = -1;
    if (!this.initialized || this.destroyed || this.activeTransitionKind === 'map') {
      // Queue start until async renderer / map transition finishes initializing
      this.pendingStart = skipCountdown;
      return;
    }
    this.cancelIdlePreload();
    if (this.mapSwapping) {
      // Wait for the queued map swap to finish so we start on the newly selected circuit
      this.pendingStartAfterMap = skipCountdown;
      return;
    }
    this.resetGridPositions();

    // Snap chase camera cleanly behind player car facing down Scrap Colony Start toward Earthrise!
    const ps = this.playerPhysics.state;
    const preset = this.getCameraModePreset(this.cameraMode);
    this.camBlendDist = preset.dist;
    this.camBlendHeight = preset.height;
    this.camBlendFov = preset.fov;
    this.camBlendLookAhead = preset.lookAhead;
    this.camBlendLookHeight = preset.lookHeight;
    this.camBlendHood = preset.hood;
    this.camRoll = 0;
    this.camSmoothY = ps.pos.y + preset.height;
    this.camLookYaw = ps.yaw;
    this.camera.up.set(0, 1, 0);
    const backX = Math.sin(ps.yaw) * preset.dist;
    const backZ = Math.cos(ps.yaw) * preset.dist;
    this.camDesiredPos.set(ps.pos.x + backX, ps.pos.y + preset.height, ps.pos.z + backZ);
    this.camera.position.copy(this.camDesiredPos);
    this.camCurrentLook.set(
      ps.pos.x - Math.sin(ps.yaw) * preset.lookAhead,
      ps.pos.y + preset.lookHeight,
      ps.pos.z - Math.cos(ps.yaw) * preset.lookAhead
    );
    this.camera.lookAt(this.camCurrentLook);
    this.camera.fov = preset.fov;
    this.camera.updateProjectionMatrix();

    if (skipCountdown) {
      this.countdownTimer = 0;
      this.lastCountdownShown = 0;
      this.launchRpm = 0;
      this.setPhase('playing');
      this.world?.setCountdownLights?.(0, true);
    } else {
      this.countdownTimer = 3.2;
      this.lastCountdownShown = 4;
      this.launchRpm = 0.14;
      this.setPhase('countdown');
      this.world?.setCountdownLights?.(3, false);
    }
    if (this.benchMode) {
      this.benchLastTimings = {
        ...this.benchLastTimings,
        audioUnlockMs: Number((tAudio - t0).toFixed(1)),
        startRaceMs: Number((performance.now() - t0).toFixed(1)),
      };
    }
    this.resetFrameClock();
    this.emitHud();
  }

  public togglePause(): void {
    if (this.phase === 'playing' || this.phase === 'countdown') {
      this.keys.clear();
      this.touchInput = {};
      this.setPhase('paused');
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.lastTimeMs = performance.now();
      this.setPhase(this.countdownTimer > 0 ? 'countdown' : 'playing');
      this.emitHud();
    }
  }

  public cycleCamera(): void {
    const idx = CAMERA_MODES.indexOf(this.cameraMode);
    this.cameraMode = CAMERA_MODES[(idx + 1) % CAMERA_MODES.length];
    this.showToast(
      this.cameraMode === 'chase_close'
        ? 'CAM: CHASE CLOSE'
        : this.cameraMode === 'chase_wide'
          ? 'CAM: CHASE WIDE'
          : 'CAM: HOOD BLOWER'
    );
    this.emitHud();
  }

  public triggerReset(): void {
    if (this.phase === 'playing') {
      this.playerPhysics.resetToTrack();
      this.showToast('TRACK RESET');
    }
  }

  public shiftUp(): void {
    if (this.phase !== 'playing' && this.phase !== 'countdown') return;
    this.audio.unlock();
    this.playerPhysics.requestShiftUp();
  }

  public shiftDown(): void {
    if (this.phase !== 'playing' && this.phase !== 'countdown') return;
    this.audio.unlock();
    this.playerPhysics.requestShiftDown();
  }

  public toggleAutoGear(): void {
    const auto = this.playerPhysics.toggleAutoGear();
    this.showToast(auto ? 'GEARBOX: AUTO' : 'GEARBOX: MANUAL [Q/E]');
    this.emitHud();
  }

  public setTouchControl(key: keyof InputState, value: number | boolean): void {
    this.audio.unlock();
    if (key === 'throttle' || key === 'brake' || key === 'steer') {
      this.touchInput[key] = value as number;
    } else {
      this.touchInput[key] = value as boolean;
    }
  }

  private setPhase(next: GamePhase): void {
    this.phase = next;
    if (next === 'title' || next === 'select') {
      if (this.initialized) this.scheduleIdlePreload();
    } else {
      this.cancelIdlePreload();
    }
    // Sync pointer interaction cue for the live 3D garage turntable
    if (this.handle?.renderer?.domElement) {
      const el = this.handle.renderer.domElement;
      if (next === 'select') {
        el.style.cursor = this.orbitDragging ? 'grabbing' : 'grab';
        el.style.touchAction = 'none';
      } else {
        this.orbitDragging = false;
        this.orbitPointerId = -1;
        el.style.cursor = '';
        el.style.touchAction = '';
      }
    }
    // Mirror game state cleanly for tests & accessibility
    document.body.dataset.state =
      next === 'countdown' ? 'playing' : next === 'results' ? 'gameover' : next === 'select' ? 'title' : next;
    this.callbacks.onPhaseChange(next);
    // Apply any deferred auto-quality tier change safely outside active racing
    if (
      this.pendingAutoTier !== null &&
      this.qualityMode === 'auto' &&
      (next === 'title' || next === 'select' || next === 'paused' || next === 'results')
    ) {
      const deferred = this.pendingAutoTier;
      this.pendingAutoTier = null;
      if (deferred !== this.activeQuality) {
        this.applyQualityTier(deferred);
      }
    }
  }

  private showToast(text: string): void {
    this.toastText = text;
    this.toastTimer = 1.65;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    this.audio.unlock();

    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.phase === 'playing' || this.phase === 'countdown' || this.phase === 'paused') {
        this.togglePause();
      }
      return;
    }
    if (e.code === 'KeyM') {
      this.setMuted(!this.audio.isMuted());
      this.emitHud();
      return;
    }
    if (e.code === 'KeyC' && (this.phase === 'playing' || this.phase === 'countdown')) {
      this.cycleCamera();
      return;
    }
    if (e.code === 'KeyR' && this.phase === 'playing') {
      this.triggerReset();
      return;
    }
    if (e.code === 'KeyG' && (this.phase === 'playing' || this.phase === 'countdown')) {
      this.toggleAutoGear();
      return;
    }
    if (e.code === 'KeyQ' && (this.phase === 'playing' || this.phase === 'countdown')) {
      this.shiftDown();
      return;
    }
    if (e.code === 'KeyE' && (this.phase === 'playing' || this.phase === 'countdown')) {
      this.shiftUp();
      return;
    }
    if (e.code === 'KeyF') {
      this.cycleFrameBoost();
      return;
    }
    if (e.code === 'KeyE' && this.phase === 'title') {
      this.startExplore();
      return;
    }
    if ((e.code === 'Enter' || e.code === 'Space') && this.phase === 'title') {
      this.startRace(false);
      return;
    }
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') this.lastSteerDir = -1;
    if (e.code === 'KeyD' || e.code === 'ArrowRight') this.lastSteerDir = 1;
    this.keys.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
      const rightHeld = this.keys.has('KeyD') || this.keys.has('ArrowRight');
      this.lastSteerDir = rightHeld ? 1 : 0;
    } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
      const leftHeld = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
      this.lastSteerDir = leftHeld ? -1 : 0;
    }
  }

  private handleBlur(): void {
    this.keys.clear();
    this.lastSteerDir = 0;
    this.touchInput = {};
  }

  private handleVisibilityChange(): void {
    this.keys.clear();
    this.lastSteerDir = 0;
    this.touchInput = {};
    this.resetFrameClock();
  }

  private handleResize(force = false): void {
    if (!this.handle || !this.camera) return;
    if (force) {
      this.lastResizeW = 0;
      this.lastResizeH = 0;
    }
    if (this.resizeRaf) return;
    this.resizeRaf = requestAnimationFrame(() => {
      this.resizeRaf = 0;
      if (this.destroyed || !this.handle || !this.camera) return;
      const rect = this.container.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width || this.container.clientWidth || window.innerWidth));
      const h = Math.max(1, Math.round(rect.height || this.container.clientHeight || window.innerHeight));
      if (w === this.lastResizeW && h === this.lastResizeH) return;
      this.lastResizeW = w;
      this.lastResizeH = h;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      if (this.csm && this.graphicsSettings.shadows && this.graphicsSettings.shadowQuality !== 'off') {
        this.csm.updateFrustums();
      }
      this.handle.renderer.setSize(w, h, false);
      this.postPipeline?.setSize(w, h);
    });
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.phase !== 'select') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = this.handle.renderer.domElement;
    this.orbitDragging = true;
    this.orbitPointerId = e.pointerId;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.orbitVelAz = 0;
    this.orbitVelEl = 0;
    this.orbitIdleTimer = 0;
    el.style.cursor = 'grabbing';
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events without capture support
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.orbitDragging || e.pointerId !== this.orbitPointerId || this.phase !== 'select') return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    const dAz = -dx * 0.0085;
    const dEl = dy * 0.006;
    this.selectTargetAz += dAz;
    this.selectTargetEl = THREE.MathUtils.clamp(this.selectTargetEl + dEl, 0.055, 0.76);
    this.orbitVelAz = dAz * 26;
    this.orbitVelEl = dEl * 20;
    this.orbitIdleTimer = 0;
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.pointerId !== this.orbitPointerId && !this.orbitDragging) return;
    const el = this.handle.renderer.domElement;
    try {
      if (this.orbitPointerId >= 0) el.releasePointerCapture(this.orbitPointerId);
    } catch {
      // Ignore release errors for uncaptured pointers
    }
    this.orbitDragging = false;
    this.orbitPointerId = -1;
    el.style.cursor = this.phase === 'select' ? 'grab' : '';
  }

  private handleWheel(e: WheelEvent): void {
    if (this.phase !== 'select') return;
    e.preventDefault();
    this.selectTargetDist = THREE.MathUtils.clamp(this.selectTargetDist + e.deltaY * 0.0055, 6.2, 13.5);
    this.orbitIdleTimer = 0;
  }

  private getCameraModePreset(mode: CameraMode): {
    dist: number;
    height: number;
    fov: number;
    lookAhead: number;
    lookHeight: number;
    hood: number;
  } {
    if (mode === 'hood') {
      return { dist: -1.42, height: 2.24, fov: 72, lookAhead: 46.0, lookHeight: 1.54, hood: 1 };
    }
    if (mode === 'chase_wide') {
      return { dist: 12.6, height: 4.05, fov: 65, lookAhead: 20.0, lookHeight: 1.95, hood: 0 };
    }
    return { dist: 8.2, height: 2.58, fov: 63, lookAhead: 16.5, lookHeight: 1.62, hood: 0 };
  }

  private readInput(): InputState {
    const k = this.keys;
    const kbThrottle = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    const kbBrake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    const kbLeft = k.has('KeyA') || k.has('ArrowLeft');
    const kbRight = k.has('KeyD') || k.has('ArrowRight');
    // Last-key-wins steering so snappy counter-steering never drops to 0 when overlapping A & D
    const kbSteer =
      kbLeft && kbRight
        ? this.lastSteerDir
        : kbRight
          ? 1
          : kbLeft
            ? -1
            : 0;
    const kbDrift = k.has('ShiftLeft') || k.has('ShiftRight') || k.has('ControlLeft') || k.has('ControlRight');
    const kbBoost = k.has('Space');

    // Optional zero-overhead HTML5 Gamepad API support (Xbox / PlayStation controllers)
    let padThrottle = 0;
    let padBrake = 0;
    let padSteer = 0;
    let padDrift = false;
    let padBoost = false;
    let padReset = false;
    try {
      const pads = navigator.getGamepads ? navigator.getGamepads() : null;
      let pad: Gamepad | null = null;
      if (pads) {
        for (let i = 0; i < pads.length; i++) {
          const p = pads[i];
          if (p && p.connected) {
            pad = p;
            break;
          }
        }
      }
      if (pad) {
        const rawX = pad.axes[0] ?? 0;
        const deadzone = 0.09;
        if (Math.abs(rawX) > deadzone) {
          const norm = (Math.abs(rawX) - deadzone) / (1 - deadzone);
          // Smooth exponential curve for fine center precision + full lock authority
          padSteer = Math.sign(rawX) * Math.pow(Math.min(1, norm), 1.38);
        }
        const rawRt = pad.buttons[7]?.value ?? 0; // RT / R2
        const rawLt = pad.buttons[6]?.value ?? 0; // LT / L2
        padThrottle = rawRt > 0.02 ? Math.pow(rawRt, 1.15) : 0;
        padBrake = rawLt > 0.02 ? Math.pow(rawLt, 1.15) : 0;
        if (pad.buttons[12]?.pressed) padThrottle = Math.max(padThrottle, 1); // D-pad up
        if (pad.buttons[13]?.pressed) padBrake = Math.max(padBrake, 1); // D-pad down
        if (pad.buttons[14]?.pressed && Math.abs(padSteer) < 0.05) padSteer = -1; // D-pad left
        if (pad.buttons[15]?.pressed && Math.abs(padSteer) < 0.05) padSteer = 1; // D-pad right
        padBoost = Boolean(pad.buttons[0]?.pressed || pad.buttons[5]?.pressed); // A / RB
        padDrift = Boolean(pad.buttons[1]?.pressed || pad.buttons[2]?.pressed || pad.buttons[4]?.pressed); // B / X / LB

        const pauseBtn = Boolean(pad.buttons[9]?.pressed); // Start / Options
        if (pauseBtn && !this.padPrevPause) {
          if (this.phase === 'playing' || this.phase === 'countdown' || this.phase === 'paused') {
            this.togglePause();
          } else if (this.phase === 'title') {
            this.startRace(false);
          }
        }
        this.padPrevPause = pauseBtn;

        const camBtn = Boolean(pad.buttons[3]?.pressed); // Y / Triangle
        if (camBtn && !this.padPrevCam && (this.phase === 'playing' || this.phase === 'countdown')) {
          this.cycleCamera();
        }
        this.padPrevCam = camBtn;

        const resetBtn = Boolean(pad.buttons[8]?.pressed); // Select / Share
        if (resetBtn && !this.padPrevReset && this.phase === 'playing') {
          this.triggerReset();
          padReset = true;
        }
        this.padPrevReset = resetBtn;
      }
    } catch {
      // Ignore restricted gamepad access
    }

    const touchSteer = this.touchInput.steer ?? 0;
    const steer =
      kbSteer !== 0
        ? kbSteer
        : Math.abs(padSteer) > 0.01
          ? padSteer
          : touchSteer;

    const out = this.cachedFrameInput;
    out.throttle = Math.max(kbThrottle, padThrottle, this.touchInput.throttle ?? 0);
    out.brake = Math.max(kbBrake, padBrake, this.touchInput.brake ?? 0);
    out.steer = steer;
    out.drift = kbDrift || padDrift || Boolean(this.touchInput.drift);
    out.boost = kbBoost || padBoost || Boolean(this.touchInput.boost);
    out.resetPressed = padReset || Boolean(this.touchInput.resetPressed);
    return out;
  }

  private handleContextLost(e: Event): void {
    e.preventDefault();
    if (this.destroyed || this.contextLost) return;
    this.contextLost = true;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.rafId);
    this.callbacks.onContextLoss?.(true);
  }

  private handleContextRestored(): void {
    if (this.destroyed) return;
    this.contextLost = false;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.rafId);
    this.rafId = 0;
    this.postPipeline?.dispose();
    this.postPipeline = null;
    this.warmedMatsRt = new WeakSet<THREE.Material>();
    this.warmedMatsDirect = new WeakSet<THREE.Material>();
    if (this.handle?.backend === 'webgl2' && this.handle.renderer instanceof THREE.WebGLRenderer) {
      this.buildLunarEnvironment(this.handle.renderer);
    }
    this.applyGraphicsSettingsNow();
    this.handleResize();
    this.callbacks.onContextLoss?.(false);
    this.resetFrameClock();
    this.loop();
  }


  private loop = (): void => {
    if (this.destroyed || this.contextLost) return;
    let rescheduledEarly = false;
    try {
      const now = performance.now();
      const fpsCap = this.graphicsSettings.fpsCap;
      if (fpsCap > 0 && !this.handle.isSoftwareGl) {
        const minMs = 1000 / fpsCap;
        if (now - this.lastTimeMs < minMs - 1.5) {
          rescheduledEarly = true;
          this.rafId = requestAnimationFrame(this.loop);
          return;
        }
      }
    const rawDt = Math.max(0.001, (now - this.lastTimeMs) / 1000);
    this.lastTimeMs = now;
    // Clamp max frame step to 2x fixed ticks (33.4ms) so slow frames never spiral into 3x physics work
    const frameDt = Math.min(rawDt, 0.034);

    // Exclude extreme tab-switch pauses (>450ms) from rolling FPS samples, while catching real GPU stalls!
    if (rawDt < 0.45) {
      const ms = rawDt * 1000;
      this.emaFrameMs = this.emaFrameMs * 0.86 + ms * 0.14;
      this.frameSampleBuf[this.frameSampleHead] = 1 / Math.max(0.005, rawDt);
      this.frameSampleHead = (this.frameSampleHead + 1) % this.frameSampleBuf.length;
      if (this.frameSampleCount < this.frameSampleBuf.length) this.frameSampleCount++;

      // Dynamic Resolution Scaling (DRS) FPS Booster: active in AUTO or Frame Boost BALANCED/TURBO
      // Responds quickly to heavy GPU stalls even in menus so the game never stays stuck/frozen!
      const fb = this.graphicsSettings.frameBoost ?? 'off';
      const severeStall = ms > 48 && (fb === 'balanced' || fb === 'turbo' || this.qualityMode === 'auto');
      const drsEnabled =
        (this.qualityMode === 'auto' || fb === 'balanced' || fb === 'turbo') &&
        this.phase !== 'paused';
      const cooldownMs = severeStall ? 450 : fb === 'turbo' ? 700 : 1100;
      if (
        drsEnabled &&
        !this.handle.isSoftwareGl &&
        (this.activeQuality !== 'smooth' || fb !== 'off') &&
        now - this.lastDrsSwitchMs > cooldownMs
      ) {
        const budgetHighMs = fb === 'turbo' ? 15.0 : fb === 'balanced' ? 17.0 : this.isAndroid ? 21.0 : 20.5;
        const budgetLowMs = fb === 'turbo' ? 10.0 : fb === 'balanced' ? 12.0 : this.isAndroid ? 13.5 : 12.5;
        const drsFloor =
          fb === 'turbo'
            ? 0.58
            : fb === 'balanced'
              ? this.handle.isIntegratedGpu
                ? 0.68
                : 0.78
              : 0.74;
        if (this.emaFrameMs > budgetHighMs && this.drsScale > drsFloor) {
          const dropStep = this.emaFrameMs > 42 ? 0.12 : this.emaFrameMs > 28 ? 0.08 : 0.05;
          this.drsScale = Math.max(drsFloor, Math.round((this.drsScale - dropStep) * 100) / 100);
          this.lastDrsSwitchMs = now;
          const effRatio = this.computeEffectivePixelRatio();
          if (Math.abs(effRatio - this.lastAppliedPixelRatio) > 0.002) {
            this.lastAppliedPixelRatio = effRatio;
            this.handle.renderer.setPixelRatio(effRatio);
            this.postPipeline?.setPixelRatio(effRatio);
          }
        } else if (this.emaFrameMs < budgetLowMs && this.drsScale < 1.0) {
          this.drsScale = Math.min(1.0, Math.round((this.drsScale + 0.05) * 100) / 100);
          this.lastDrsSwitchMs = now;
          const effRatio = this.computeEffectivePixelRatio();
          if (Math.abs(effRatio - this.lastAppliedPixelRatio) > 0.002) {
            this.lastAppliedPixelRatio = effRatio;
            this.handle.renderer.setPixelRatio(effRatio);
            this.postPipeline?.setPixelRatio(effRatio);
          }
        }
      }
    }
    if (this.frameSampleCount >= 12) {
      let sum = 0;
      for (let i = 0; i < this.frameSampleCount; i++) sum += this.frameSampleBuf[i];
      this.currentFps = sum / this.frameSampleCount;

      if (this.frameSampleCount >= 24 && this.qualityMode === 'auto' && !this.handle.isSoftwareGl) {
        const nextTier = computeAdaptiveQualityTier(
          this.adaptiveQualityState,
          this.currentFps,
          this.isAndroid,
          now
        );
        // Keep integrated GPUs from jumping above medium automatically in AUTO mode
        const allowed =
          this.handle.isIntegratedGpu &&
          (nextTier.tier === 'high' || nextTier.tier === 'ultra' || nextTier.tier === 'extreme')
            ? 'medium'
            : nextTier.tier;
        if (allowed !== this.activeQuality) {
          if (this.phase === 'playing' || this.phase === 'countdown') {
            this.pendingAutoTier = allowed;
          } else {
            this.pendingAutoTier = null;
            this.applyQualityTier(allowed);
          }
        }
      }
    }

    // Smooth shadow refresh cadence on integrated GPUs & Frame Boost modes (paused freezes shadow map)
    const fbShadow = this.graphicsSettings.frameBoost ?? 'off';
    if (
      this.phase !== 'paused' &&
      (this.handle.isIntegratedGpu || fbShadow === 'balanced' || fbShadow === 'turbo') &&
      this.handle.renderer instanceof THREE.WebGLRenderer &&
      this.handle.renderer.shadowMap.enabled
    ) {
      const mod = fbShadow === 'turbo' ? 6 : fbShadow === 'balanced' ? 3 : 4;
      if (this.igpuShadowTick < 0) {
        this.igpuShadowTick = 0;
        this.handle.renderer.shadowMap.needsUpdate = true;
      } else {
        this.igpuShadowTick = (this.igpuShadowTick + 1) % mod;
        this.handle.renderer.shadowMap.needsUpdate = this.igpuShadowTick === 0;
      }
    }

    this.simTime += frameDt;
    if (this.toastTimer > 0) this.toastTimer = Math.max(0, this.toastTimer - frameDt);
    if (this.launchToastTimer > 0) this.launchToastTimer = Math.max(0, this.launchToastTimer - frameDt);
    if (this.perfectShiftTimer > 0) this.perfectShiftTimer = Math.max(0, this.perfectShiftTimer - frameDt);
    if (this.impactFlash > 0) this.impactFlash = Math.max(0, this.impactFlash - frameDt * 2.8);
    if (this.energyPulse > 0) this.energyPulse = Math.max(0, this.energyPulse - frameDt * 2.4);

    // Poll keyboard/gamepad/touch ONCE per frame (mutates cachedFrameInput in-place, zero GC)
    this.readInput();

    if (this.benchPose) {
      this.applyBenchPose();
    } else if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - frameDt);
    } else if (this.phase === 'countdown' || this.phase === 'playing') {
      this.accumulator += frameDt;
      const fixed = PHYSICS_CONSTANTS.fixedDt;
      // Strict max-2 substeps prevents physics spiral-of-death freezes on slow frames!
      let substeps = 0;
      while (this.accumulator >= fixed && substeps < 2) {
        this.stepSimulation(fixed);
        this.accumulator -= fixed;
        substeps++;
      }
      if (this.accumulator >= fixed) this.accumulator = 0;
    }

    // Cache opponent states ONCE per rendered frame for culling, audio, heat, dust, rig-sync & HUD
    this.refreshBotSnapshots();

    // Update camera FIRST so frustum culling for rivals, world & particles uses exact current-frame pose
    if (!this.benchPose) {
      this.updateCamera(frameDt);
    }
    this.updateShowroomLights(frameDt);

    // Zero-GC frame camera frustum + crater-ridge occlusion culling for rivals, world & particles
    this.camera.updateMatrixWorld();
    this.frameProjMat.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    this.frameFrustum.setFromProjectionMatrix(this.frameProjMat);
    this.particles.setCameraFrustum(this.frameFrustum);
    const worldExt = this.world as WorldHandles & WorldExtHandles;
    worldExt.setCameraFrustum?.(this.frameFrustum);
    const camX = this.camera.position.x;
    const camY = this.camera.position.y;
    const camZ = this.camera.position.z;
    let culledRivals = 0;
    for (let i = 0; i < this.opponents.length; i++) {
      const st = this.cachedBotStates[i];
      const dx = st.position.x - camX;
      const dy = st.position.y - camY;
      const dz = st.position.z - camZ;
      const distSq = dx * dx + dy * dy + dz * dz;
      const nearShadow = distSq < 95 * 95;
      this.cullSphere.center.set(st.position.x, st.position.y + 1.0, st.position.z);
      this.cullSphere.radius = 6.5;
      let visible = nearShadow || this.frameFrustum.intersectsSphere(this.cullSphere);
      if (visible && !nearShadow && distSq > 42 * 42) {
        const occluded =
          typeof worldExt.isPointOccluded === 'function'
            ? worldExt.isPointOccluded(this.camera.position, this.cullSphere.center, 6.5)
            : typeof worldExt.isOccluded === 'function'
              ? worldExt.isOccluded(
                  this.camera.position,
                  this.cullSphere.center.x,
                  this.cullSphere.center.y,
                  this.cullSphere.center.z,
                  6.5
                )
              : false;
        if (occluded) visible = false;
      }
      if (!visible) culledRivals++;
      this.rivalInView[i] = visible;
      const rig = this.opponentRigList[i];
      if (rig) rig.root.visible = visible;
    }
    this.culledRivals = culledRivals;

    // Visual world updates + camera-distance LOD crossfade + camera frustum culling
    const fbLodMult =
      fbShadow === 'max' ? 0.48 : fbShadow === 'turbo' ? 0.64 : fbShadow === 'balanced' ? 0.84 : 1.0;
    (this.world.update as WorldUpdateWithCamera)(
      this.simTime,
      this.camera.position,
      getDrawDistanceScale(this.graphicsSettings.drawDistance) * fbLodMult,
      this.camera
    );
    if (
      this.phase !== 'paused' &&
      fbShadow !== 'max' &&
      this.graphicsSettings.particles &&
      this.graphicsSettings.particleQuality !== 'off'
    ) {
      const pSt = this.playerPhysics.state;
      this.particles.setPlayerSightline(pSt.pos.x, pSt.pos.y, pSt.pos.z, this.camera.position);
      this.particles.updateVfxOverlays(
        frameDt,
        pSt.pos.x,
        pSt.pos.y,
        pSt.pos.z,
        pSt.yaw,
        pSt.speedMs,
        pSt.boosting,
        pSt.drifting,
        pSt.driftCharge,
        this.camera,
        this.phase === 'playing',
        this.graphicsSettings.speedLines && !this.reducedMotion
      );
      (this.particles.update as ParticleUpdateWithCamera)(frameDt, this.camera);
    }
    this.updateCarRigsAndDust(frameDt);

    // Keep directional sun / CSM shadow frustums synced when shadows are active
    const ps = this.playerPhysics.state;
    if (!this.csm) {
      // Snap shadow camera target to texel grid so soft PCF penumbras never crawl/shimmer while moving
      const extent = this.lastSunShadowExtent > 0 ? this.lastSunShadowExtent : 96;
      const mapSz = this.lastSunShadowSize > 0 ? this.lastSunShadowSize : 1024;
      const texelWorld = (extent * 2) / mapSz;
      const tx = Math.floor(ps.pos.x / texelWorld) * texelWorld;
      const tz = Math.floor(ps.pos.z / texelWorld) * texelWorld;
      const ty = ps.pos.y;
      this.sunLight.position.set(
        tx + this.sunOffset.x,
        ty + this.sunOffset.y,
        tz + this.sunOffset.z
      );
      this.sunLight.target.position.set(tx, ty, tz);
    }
    const csmRefreshNow =
      !this.handle.isIntegratedGpu &&
      fbShadow !== 'turbo' &&
      fbShadow !== 'max' &&
      (fbShadow === 'off' &&
      this.emaFrameMs < 15.5 &&
      (this.graphicsSettings.shadowQuality === 'ultra' ||
        this.graphicsSettings.shadowQuality === 'high')
        ? true
        : (this.csmShadowTick = (this.csmShadowTick + 1) % (fbShadow === 'balanced' ? 3 : 2)) === 0);
    if (
      this.phase !== 'paused' &&
      this.csm &&
      this.graphicsSettings.shadows &&
      this.graphicsSettings.shadowQuality !== 'off' &&
      csmRefreshNow
    ) {
      this.csm.update();
    }

    // Audio synthesizer update (helmet radio, rattle, revenge static & vacuum silence!)
    const input = this.cachedFrameInput;
    let closestDist = 999;
    let revengeNearby = false;
    for (let i = 0; i < this.opponents.length; i++) {
      const st = this.cachedBotStates[i];
      const d = Math.hypot(st.position.x - ps.pos.x, st.position.z - ps.pos.z);
      if (d < closestDist) closestDist = d;
      if (st.revengeActive && d < 28) revengeNearby = true;
    }
    const pProg = this.racersProgress[0];
    this.audioPayload.dt = frameDt;
    this.audioPayload.active = this.phase !== 'paused';
    this.audioPayload.racing = this.phase === 'playing';
    this.audioPayload.paused = this.phase === 'paused';
    this.audioPayload.speedKmh = ps.speedKmh;
    this.audioPayload.throttle = input.throttle;
    this.audioPayload.boosting = ps.boosting;
    this.audioPayload.airborne = ps.airborne;
    this.audioPayload.offTrack = ps.offTrack;
    this.audioPayload.closestRivalDist = closestDist;
    this.audioPayload.revengeNearby = revengeNearby;
    this.audioPayload.damageStage = ps.damageStage;
    this.audioPayload.gearNum = ps.gearNum;
    this.audioPayload.engineRpm = ps.engineRpm;
    this.audioPayload.finalLap = pProg ? pProg.lap === PHYSICS_CONSTANTS.totalLaps : false;
    this.audioPayload.engineProfile = this.playerCarIsGlb ? 'rotary' : 'v8';
    this.audio.update(this.audioPayload);

    // Render frame through cinematic supersonic post-processing pipeline
    const targetBlur =
      this.phase === 'playing'
        ? Math.min(
            1,
            Math.max(0, (ps.speedKmh - 160) / 300) * 0.62 +
              (ps.supersonic ? 0.24 : 0) +
              (ps.boosting ? 0.44 : 0)
          )
        : 0;
    this.blurStrength += (targetBlur - this.blurStrength) * (1 - Math.exp(-8 * frameDt));
    const targetBoostVis = this.phase === 'playing' && ps.boosting ? 1 : 0;
    this.boostVisual += (targetBoostVis - this.boostVisual) * (1 - Math.exp(-10 * frameDt));
    const g = this.graphicsSettings;
    const needsPostPipeline = this.graphicsNeedsPostPipeline();
    const pipeline = needsPostPipeline ? this.ensurePostPipeline() : null;

    const loopWorkT0 = this.benchMode ? performance.now() : 0;
    const wr = this.benchMode && this.handle.renderer instanceof THREE.WebGLRenderer ? this.handle.renderer : null;
    if (wr) {
      wr.info.autoReset = false;
      wr.info.reset();
    }
    // Self-heal if container dimensions shifted without firing a window resize event
    const curW = this.container.clientWidth;
    const curH = this.container.clientHeight;
    if (
      curW > 0 &&
      curH > 0 &&
      (Math.abs(curW - this.lastResizeW) > 1 || Math.abs(curH - this.lastResizeH) > 1)
    ) {
      this.handleResize(false);
    }

    if (pipeline && needsPostPipeline) {
      // Zero-GC projection of active afterburner/exhaust heat-haze emitters & world horizon band
      let heatCount = 0;
      let horizonY = 0.5;
      const isShowroom = this.phase === 'title' || this.phase === 'select';
      if (isShowroom) {
        // Keep showroom car, rust grain, clearcoat reflections & mud treads sharp!
        this.drsScale = Math.max(this.drsScale, this.handle.isSoftwareGl ? 0.72 : 0.94);
      }
      const isRaceLive = this.phase === 'playing' || this.phase === 'countdown';
      if (g.heatHaze && (isRaceLive || isShowroom)) {
        const pBackX = Math.sin(ps.yaw);
        const pBackZ = Math.cos(ps.yaw);
        const pIntensity = isShowroom
          ? 0.24
          : Math.min(1.0, 0.20 + input.throttle * 0.45 + (ps.boosting ? 0.55 : 0));
        if (
          this.projectHeatSource(
            ps.pos.x + pBackX * 2.25,
            ps.pos.y + 0.72,
            ps.pos.z + pBackZ * 2.25,
            ps.boosting ? 2.45 : 1.55,
            pIntensity,
            heatCount
          )
        ) {
          heatCount++;
        }

        if (isRaceLive) {
          // Track top 3 closest hot/boosting rivals without allocating arrays
          this.topHeatIdx[0] = -1;
          this.topHeatIdx[1] = -1;
          this.topHeatIdx[2] = -1;
          this.topHeatScore[0] = 1e9;
          this.topHeatScore[1] = 1e9;
          this.topHeatScore[2] = 1e9;
          for (let i = 0; i < this.opponents.length; i++) {
            const st = this.cachedBotStates[i];
            const d = Math.hypot(
              st.position.x - this.camera.position.x,
              st.position.z - this.camera.position.z
            );
            if (d > 68) continue;
            const score = st.boosting ? d * 0.55 : d;
            if (score < this.topHeatScore[0]) {
              this.topHeatScore[2] = this.topHeatScore[1];
              this.topHeatIdx[2] = this.topHeatIdx[1];
              this.topHeatScore[1] = this.topHeatScore[0];
              this.topHeatIdx[1] = this.topHeatIdx[0];
              this.topHeatScore[0] = score;
              this.topHeatIdx[0] = i;
            } else if (score < this.topHeatScore[1]) {
              this.topHeatScore[2] = this.topHeatScore[1];
              this.topHeatIdx[2] = this.topHeatIdx[1];
              this.topHeatScore[1] = score;
              this.topHeatIdx[1] = i;
            } else if (score < this.topHeatScore[2]) {
              this.topHeatScore[2] = score;
              this.topHeatIdx[2] = i;
            }
          }
          for (let k = 0; k < 3 && heatCount < 4; k++) {
            const oi = this.topHeatIdx[k];
            if (oi < 0) continue;
            const st = this.cachedBotStates[oi];
            const rBackX = Math.sin(st.yaw);
            const rBackZ = Math.cos(st.yaw);
            const rInt = st.boosting ? 0.92 : Math.min(0.62, st.speedMs / 50 + 0.14);
            if (
              this.projectHeatSource(
                st.position.x + rBackX * 2.15,
                st.position.y + 0.72,
                st.position.z + rBackZ * 2.15,
                st.boosting ? 2.25 : 1.45,
                rInt,
                heatCount
              )
            ) {
              heatCount++;
            }
          }
        }

        // Project level horizontal ray for distant solar mirage horizon band
        this.camera.getWorldDirection(this.camFwdVec);
        this.camFwdVec.y = 0;
        const flatLen = Math.hypot(this.camFwdVec.x, this.camFwdVec.z);
        if (flatLen > 1e-4) {
          const inv = 2000 / flatLen;
          this.heatProjVec.set(
            this.camera.position.x + this.camFwdVec.x * inv,
            this.camera.position.y,
            this.camera.position.z + this.camFwdVec.z * inv
          );
          this.heatProjVec.project(this.camera);
          horizonY = THREE.MathUtils.clamp(this.heatProjVec.y * 0.5 + 0.5, 0.15, 0.85);
        }
      }

      const fbPost = g.frameBoost ?? 'off';
      const trimHeavy = fbPost === 'balanced' || fbPost === 'turbo';
      const aoScaleByTier =
        this.activeQuality === 'extreme'
          ? 1.25
          : this.activeQuality === 'ultra'
            ? 1.12
            : this.activeQuality === 'high'
              ? 1.0
              : this.activeQuality === 'medium'
                ? 0.6
                : 0.45;
      const aoStrength =
        this.handle.isSoftwareGl || this.handle.isIntegratedGpu || trimHeavy || !g.ambientOcclusion
          ? 0
          : aoScaleByTier;
      const heatStrength =
        !g.heatHaze || this.handle.isIntegratedGpu || trimHeavy
          ? 0
          : isRaceLive
            ? Math.min(0.55, 0.10 + input.throttle * 0.18 + (ps.speedMs / 65) * 0.14 + this.boostVisual * 0.22)
            : isShowroom
              ? 0.10
              : 0.0;

      this.postUpdatePayload.time = this.simTime;
      this.postUpdatePayload.blurStrength =
        g.motionBlur && !this.handle.isIntegratedGpu && fbPost !== 'turbo' ? this.blurStrength : 0;
      this.postUpdatePayload.boostFactor = this.boostVisual;
      this.postUpdatePayload.impactFlash = g.cameraShake ? this.impactFlash : 0;
      this.postUpdatePayload.aoStrength = aoStrength;
      this.postUpdatePayload.heatStrength = heatStrength;
      this.postUpdatePayload.heatSources = this.heatSources;
      this.postUpdatePayload.heatSourceCount =
        g.heatHaze && !this.handle.isIntegratedGpu && !trimHeavy ? heatCount : 0;
      this.postUpdatePayload.horizonY = horizonY;
      this.postUpdatePayload.bloomEnabled =
        g.bloom && g.bloomIntensity > 0.01 && !this.handle.isIntegratedGpu && fbPost !== 'turbo';
      const dynamicBloomSurge = 1 + this.boostKick * 0.16 + this.energyPulse * 0.14;
      this.postUpdatePayload.bloomStrength =
        g.bloom && !this.handle.isIntegratedGpu && fbPost !== 'turbo'
          ? 0.11 * g.bloomIntensity * dynamicBloomSurge
          : 0;
      this.postUpdatePayload.anamorphicEnabled =
        g.anamorphicFlare && !this.handle.isIntegratedGpu && fbPost !== 'turbo';
      this.postUpdatePayload.chromaticAberrationEnabled =
        g.chromaticAberration && fbPost !== 'turbo';
      this.postUpdatePayload.filmGrainEnabled = g.filmGrain && fbPost !== 'turbo';
      this.postUpdatePayload.vignetteEnabled = g.vignette;
      this.postUpdatePayload.colorGradingEnabled = g.colorGrading;
      this.postUpdatePayload.contrast = g.contrast;
      this.postUpdatePayload.energyPulse = g.cameraShake ? this.energyPulse : 0;
      this.postUpdatePayload.gradeProfile =
        this.circuit.config.environment === 'frontier'
          ? 'frontier'
          : this.circuit.config.environment === 'mdx'
            ? 'mdx'
            : 'wasteland';
      const allowTaa =
        !this.handle.isSoftwareGl &&
        !this.handle.isIntegratedGpu &&
        !this.isAndroid &&
        fbPost === 'off' &&
        this.emaFrameMs < 15.0 &&
        (this.activeQuality === 'medium' ||
          this.activeQuality === 'high' ||
          this.activeQuality === 'ultra' ||
          this.activeQuality === 'extreme');
      const taaCamCut =
        this.lastTaaPhase !== this.phase ||
        this.camera.position.distanceToSquared(this.prevTaaCamPos) > 36;
      this.lastTaaPhase = this.phase;
      this.prevTaaCamPos.copy(this.camera.position);
      this.postUpdatePayload.taaEnabled = allowTaa;
      this.postUpdatePayload.taaReset = taaCamCut;

      pipeline.update(this.postUpdatePayload);
      pipeline.renderFrame(this.camera);
    } else {
      this.handle.renderer.render(this.scene, this.camera);
    }
    if (wr) {
      this.benchDrawCalls = wr.info.render.calls;
      this.benchTriangles = wr.info.render.triangles;
      wr.info.autoReset = true;
      this.benchWorkMs = performance.now() - loopWorkT0;
    }

    // Throttled HUD updates (~12 Hz) ONLY during active race phases, and read-only perf diagnostics (~2 Hz)
    this.perfEmitTimer += frameDt;
    if (this.phase === 'playing' || this.phase === 'countdown') {
      this.hudEmitTimer += frameDt;
      if (this.hudEmitTimer >= 0.055) {
        this.hudEmitTimer = 0;
        this.emitHud();
      }
    }
    if (this.perfEmitTimer >= 0.5) {
      this.perfEmitTimer = 0;
      this.updatePerfSnapshot();
    }

      // Stay strictly vsync-locked via afterDraw (requestAnimationFrame on hardware/iGPU) — never drop to setTimeout jitter!
    } catch (frameErr) {
      console.error('[LunarGameEngine] frame loop recovered from error:', frameErr);
    } finally {
      if (!rescheduledEarly && !this.destroyed && !this.contextLost) {
        this.rafId = this.handle.afterDraw(this.loop);
      }
    }
  };

  private projectHeatSource(
    wx: number,
    wy: number,
    wz: number,
    worldRadius: number,
    intensity: number,
    slotIdx: number
  ): boolean {
    if (slotIdx < 0 || slotIdx >= 4) return false;
    this.heatProjVec.set(wx, wy, wz);
    const dist = this.camera.position.distanceTo(this.heatProjVec);
    this.heatProjVec.project(this.camera);
    if (
      this.heatProjVec.z < -1 ||
      this.heatProjVec.z > 1 ||
      this.heatProjVec.x < -1.15 ||
      this.heatProjVec.x > 1.15 ||
      this.heatProjVec.y < -1.15 ||
      this.heatProjVec.y > 1.15
    ) {
      return false;
    }
    const base = slotIdx * 4;
    this.heatSources[base] = this.heatProjVec.x * 0.5 + 0.5;
    this.heatSources[base + 1] = this.heatProjVec.y * 0.5 + 0.5;
    this.heatSources[base + 2] = THREE.MathUtils.clamp(
      (worldRadius / Math.max(2.5, dist)) * 0.85,
      0.035,
      0.22
    );
    this.heatSources[base + 3] = intensity;
    return true;
  }

  private stepSimulation(dt: number): void {
    const input = this.cachedFrameInput;

    // War-start countdown sequence with wall-clock multiplayer synchronization + launch sweet-spot
    if (this.phase === 'countdown') {
      if (this.mpActive && this.mpWaitingForSync) {
        this.countdownTimer = 3.0;
        const targetRpm = 0.12 + input.throttle * 0.84;
        this.launchRpm += (targetRpm - this.launchRpm) * (1 - Math.exp(-(input.throttle > 0.1 ? 4.8 : 3.2) * dt));
        this.playerPhysics.step(dt, input, false);
        return;
      }
      if (this.mpActive && this.mpGoAtMs > 0) {
        this.countdownTimer = Math.max(0, (this.mpGoAtMs - Date.now()) / 1000);
      } else {
        this.countdownTimer -= dt;
      }
      const shown = Math.max(0, Math.ceil(this.countdownTimer));
      // Smoothly rev launch needle with throttle so players can feather into the 5.5-7.8 sweet spot!
      const targetRpm = 0.12 + input.throttle * 0.84;
      this.launchRpm += (targetRpm - this.launchRpm) * (1 - Math.exp(-(input.throttle > 0.1 ? 4.8 : 3.2) * dt));
      if (shown !== this.lastCountdownShown && shown >= 1 && shown <= 3) {
        this.lastCountdownShown = shown;
        this.audio.playCountdownBeep(false);
        this.world?.setCountdownLights?.(shown, false);
        this.emitHud();
      }
      this.playerPhysics.step(dt, input, false);
      if (this.countdownTimer <= 0) {
        this.audio.playCountdownBeep(true);
        this.world?.setCountdownLights?.(0, true);
        this.setPhase('playing');
        this.resetFrameClock();
        // Reward feathering throttle in the highlighted sweet spot (0.50..0.82)!
        const inSweetSpot = this.launchRpm >= 0.5 && this.launchRpm <= 0.82;
        if (inSweetSpot || input.throttle > 0.6) {
          this.playerPhysics.grantLaunchSurge(inSweetSpot ? 18.5 : 13.5);
          this.launchQuality = inSweetSpot ? 'PERFECT' : 'BURNOUT';
          this.launchToastTimer = 1.4;
          this.particles.emitLandingExplosion(
            this.playerPhysics.state.pos.x,
            this.playerPhysics.state.pos.y,
            this.playerPhysics.state.pos.z,
            inSweetSpot ? 28 : 18,
            inSweetSpot ? 1.25 : 0.95
          );
          this.particles.emitSonicBurst(
            this.playerPhysics.state.pos.x + Math.sin(this.playerPhysics.state.yaw) * 2.4,
            this.playerPhysics.state.pos.y + 0.65,
            this.playerPhysics.state.pos.z + Math.cos(this.playerPhysics.state.yaw) * 2.4,
            -Math.sin(this.playerPhysics.state.yaw),
            0.05,
            -Math.cos(this.playerPhysics.state.yaw),
            { colorHexA: inSweetSpot ? 0x62d2d0 : 0xf2c200, colorHexB: 0xffffff, maxScale: 10.5, life: 0.44, strength: 1.2 }
          );
          this.energyPulse = inSweetSpot ? 1.0 : 0.65;
          this.cameraTrauma = inSweetSpot ? 0.36 : 0.2;
        }
        this.launchRpm = 0;
        this.emitHud();
      }
      return;
    }

    this.raceTime += dt;

    // 1. Detect slipstream drafting behind any rival car ahead!
    const pre = this.playerPhysics.state;
    const fwdX = -Math.sin(pre.yaw);
    const fwdZ = -Math.cos(pre.yaw);
    const rightX = Math.cos(pre.yaw);
    const rightZ = -Math.sin(pre.yaw);
    let isDrafting = false;
    if (pre.speedMs > 18 && !pre.airborne) {
      for (const op of this.opponents) {
        const ost = op.getState();
        const dx = ost.position.x - pre.pos.x;
        const dz = ost.position.z - pre.pos.z;
        const along = dx * fwdX + dz * fwdZ;
        const side = Math.abs(dx * rightX + dz * rightZ);
        if (along > 6.0 && along < 30.0 && side < 3.6) {
          isDrafting = true;
          break;
        }
      }
    }

    // Player physics step
    this.playerPhysics.step(dt, input, true, isDrafting);
    const ps = this.playerPhysics.state;
    if (this.exploreMode) {
      ps.wrongWay = false;
      this.playerPhysics.addBoost(dt * 10);
    }

    // Live exhaust backfire pop on high-speed gear upshift, dogbox shift clack & supersonic Mach vapor cone!
    const vfxActive =
      this.graphicsSettings.particles && this.graphicsSettings.particleQuality !== 'off';
    if (ps.upshiftEvent) {
      this.audio.playGearShiftClack(ps.gearNum, ps.perfectShiftEvent, false);
      this.boostKick = Math.max(this.boostKick, ps.perfectShiftEvent ? 0.78 : 0.34);
      this.landingFovSnap = Math.max(this.landingFovSnap, ps.perfectShiftEvent ? 2.4 : 1.35);
      this.pulseGamepadRumble(ps.perfectShiftEvent ? 0.36 : 0.16, ps.perfectShiftEvent ? 0.58 : 0.32, ps.perfectShiftEvent ? 95 : 58);
      if (ps.perfectShiftEvent) {
        this.perfectShiftTimer = 0.85;
        this.showToast('PERFECT SHIFT +NITRO');
        this.energyPulse = Math.max(this.energyPulse, 0.68);
      } else {
        this.energyPulse = Math.max(this.energyPulse, 0.26);
      }
      if (vfxActive && !ps.airborne) {
        const bx = Math.sin(ps.yaw);
        const bz = Math.cos(ps.yaw);
        this.particles.emitGlowBurst(
          ps.pos.x + bx * 2.25,
          ps.pos.y + 0.56,
          ps.pos.z + bz * 2.25,
          ps.perfectShiftEvent ? 18 : 9,
          bx * 0.95,
          bz * 0.95,
          ps.perfectShiftEvent ? 16 : 10,
          ps.perfectShiftEvent ? 1 : 0,
          ps.groundY
        );
        if (ps.perfectShiftEvent) {
          this.particles.emitSonicBurst(
            ps.pos.x + bx * 2.35,
            ps.pos.y + 0.62,
            ps.pos.z + bz * 2.35,
            -bx,
            0.04,
            -bz,
            { colorHexA: 0x62d2d0, colorHexB: 0xffffff, maxScale: 7.4, life: 0.3, strength: 1.0 }
          );
        }
      }
    } else if (ps.downshiftEvent) {
      this.audio.playGearShiftClack(ps.gearNum, false, true);
      if (vfxActive && ps.speedMs > 28 && !ps.airborne) {
        const bx = Math.sin(ps.yaw);
        const bz = Math.cos(ps.yaw);
        this.particles.emitGlowBurst(
          ps.pos.x + bx * 2.25,
          ps.pos.y + 0.54,
          ps.pos.z + bz * 2.25,
          6,
          bx * 0.85,
          bz * 0.85,
          8,
          0,
          ps.groundY
        );
      }
    }
    this.lastGearNum = ps.gearNum;

    if (ps.sonicBoomEvent) {
      this.audio.playSonicBoom();
      this.showToast('MACH 1 · SONIC BOOM');
      this.boostKick = Math.max(this.boostKick, 1.42);
      this.landingFovSnap = Math.max(this.landingFovSnap, 4.4);
      this.energyPulse = Math.max(this.energyPulse, 1.0);
      this.cameraTrauma = Math.min(1, this.cameraTrauma + 0.42);
      this.pulseGamepadRumble(0.76, 0.9, 175);
      if (vfxActive) {
        const fx = -Math.sin(ps.yaw);
        const fz = -Math.cos(ps.yaw);
        this.particles.emitSonicBurst(ps.pos.x - fx * 0.8, ps.pos.y + 1.05, ps.pos.z - fz * 0.8, fx, 0.04, fz, {
          colorHexA: 0xffffff,
          colorHexB: 0x8ef2ff,
          maxScale: 15.5,
          life: 0.52,
          strength: 1.45,
        });
        this.particles.emitSonicBurst(ps.pos.x - fx * 2.6, ps.pos.y + 1.05, ps.pos.z - fz * 2.6, fx, 0.04, fz, {
          colorHexA: 0x26d4ff,
          colorHexB: 0xffffff,
          maxScale: 12.2,
          life: 0.42,
          strength: 1.3,
        });
      }
    }

    if (ps.driftTierUp === 1 || ps.driftTierUp === 2) {
      const isTier2 = ps.driftTierUp === 2;
      this.audio.playDriftTierChime(ps.driftTierUp);
      if (vfxActive) {
        const bx = Math.sin(ps.yaw);
        const bz = Math.cos(ps.yaw);
        this.particles.emitGlowBurst(
          ps.pos.x + bx * 1.9,
          ps.pos.y + 0.36,
          ps.pos.z + bz * 1.9,
          isTier2 ? 14 : 8,
          bx * 0.85,
          bz * 0.85,
          isTier2 ? 14 : 9,
          isTier2 ? 1 : 0,
          ps.groundY
        );
      }
      this.pulseGamepadRumble(isTier2 ? 0.28 : 0.14, isTier2 ? 0.52 : 0.28, isTier2 ? 85 : 55);
    }
    if (vfxActive && ps.boosting && Math.random() < 0.65) {
      const bx = Math.sin(ps.yaw);
      const bz = Math.cos(ps.yaw);
      this.particles.emitGlowBurst(
        ps.pos.x + bx * 2.45 + (Math.random() - 0.5) * 1.1,
        ps.pos.y + 0.5 + (Math.random() - 0.5) * 0.2,
        ps.pos.z + bz * 2.45 + (Math.random() - 0.5) * 1.1,
        2,
        bx * 1.25,
        bz * 1.25,
        8,
        1,
        ps.groundY
      );
    }

    if (ps.driftReleasedBoost) {
      const isSuper = ps.driftReleasedTier === 2;
      const bx = Math.sin(ps.yaw);
      const bz = Math.cos(ps.yaw);
      this.audio.playCheckpointBeep(isSuper);
      this.particles.emitSparks(
        ps.pos.x + bx * 2.1,
        ps.pos.y + 0.35,
        ps.pos.z + bz * 2.1,
        isSuper ? 26 : 14,
        bx,
        bz,
        ps.groundY
      );
      this.particles.emitGlowBurst(
        ps.pos.x + bx * 2.35,
        ps.pos.y + 0.55,
        ps.pos.z + bz * 2.35,
        isSuper ? 26 : 14,
        bx,
        bz,
        isSuper ? 18 : 12,
        isSuper ? 1 : 0,
        ps.groundY
      );
      this.particles.emitSonicBurst(
        ps.pos.x + bx * 2.45,
        ps.pos.y + 0.65,
        ps.pos.z + bz * 2.45,
        -bx,
        0.04,
        -bz,
        {
          colorHexA: isSuper ? 0x26d4ff : 0xffa626,
          colorHexB: 0xffffff,
          maxScale: isSuper ? 11.0 : 7.0,
          life: isSuper ? 0.46 : 0.34,
          strength: isSuper ? 1.3 : 0.9,
        }
      );
      this.showToast(isSuper ? 'SUPER SLINGSHOT +16 NITRO' : 'DRIFT SLINGSHOT +NITRO');
      this.boostKick = Math.max(this.boostKick, isSuper ? 1.25 : 0.72);
      this.energyPulse = Math.max(this.energyPulse, isSuper ? 0.95 : 0.55);
      this.cameraTrauma = Math.min(1, this.cameraTrauma + (isSuper ? 0.3 : 0.16));
      this.pulseGamepadRumble(isSuper ? 0.52 : 0.28, isSuper ? 0.72 : 0.42, isSuper ? 140 : 90);
    }
    if (ps.cleanLandingBonus) {
      this.showToast('CLEAN LANDING +22 NITRO');
      this.audio.playCheckpointBeep(true);
      this.energyPulse = Math.max(this.energyPulse, 0.72);
      this.particles.emitSonicBurst(ps.pos.x, ps.pos.y + 0.45, ps.pos.z, 0, 1, 0, {
        colorHexA: 0xf2c200,
        colorHexB: 0xffffff,
        maxScale: 12.5,
        life: 0.48,
        strength: 1.1,
      });
    }

    if (ps.landedImpact > 0) {
      this.audio.playLandingThud(ps.landedImpact);
      this.particles.emitLandingExplosion(
        ps.pos.x,
        ps.pos.y,
        ps.pos.z,
        this.handle.isSoftwareGl ? 18 : 34,
        ps.landedImpact
      );
      if (ps.landedImpact > 0.65) {
        this.particles.emitSparks(
          ps.pos.x,
          ps.pos.y + 0.35,
          ps.pos.z,
          12,
          -Math.sin(ps.yaw) * 0.5,
          -Math.cos(ps.yaw) * 0.5,
          ps.groundY
        );
      }
      if (ps.landedImpact > 0.35) {
        (this.particles as WakeAdvectCapable).emitDebris?.(
          ps.pos.x,
          ps.pos.y + 0.25,
          ps.pos.z,
          -Math.sin(ps.yaw) * 2.5,
          3.2 + ps.landedImpact * 4.0,
          -Math.cos(ps.yaw) * 2.5,
          this.handle.isSoftwareGl ? 6 : Math.round(8 + ps.landedImpact * 8)
        );
      }
      this.addDirectionalTrauma(0.68 * ps.landedImpact, 0, -1, 0);
      this.cameraDipVel -= Math.min(14, ps.landedImpact * 8.5);
      this.landingFovSnap = Math.max(-4.5, -ps.landedImpact * 3.6);
      this.pulseGamepadRumble(Math.min(0.85, 0.35 + ps.landedImpact * 0.45), 0.5, 130);
    }
    if (ps.wallScrape > 0.1) {
      this.particles.emitSparks(
        ps.pos.x,
        ps.pos.y + 0.72,
        ps.pos.z,
        9,
        Math.sin(ps.yaw),
        Math.cos(ps.yaw),
        ps.groundY
      );
      if (ps.wallScrape > 0.28) {
        (this.particles as WakeAdvectCapable).emitDebris?.(
          ps.pos.x,
          ps.pos.y + 0.45,
          ps.pos.z,
          Math.sin(ps.yaw) * 3.2,
          2.8,
          Math.cos(ps.yaw) * 3.2,
          this.handle.isSoftwareGl ? 3 : 5
        );
      }
      this.addDirectionalTrauma(0.14 * ps.wallScrape, Math.cos(ps.yaw), 0.15, -Math.sin(ps.yaw));
      if (ps.wallScrape > 0.35) this.audio.playImpactCrunch(ps.wallScrape * 0.65);
    }

    // Check Cadmium Nitro Fuel Canister Pickups!
    for (const bz of this.world.boostZones) {
      if (bz.cooldown > 0) {
        bz.cooldown = Math.max(0, bz.cooldown - dt);
        continue;
      }
      const dist = Math.hypot(ps.pos.x - bz.x, ps.pos.z - bz.z);
      if (dist < 4.2 && Math.abs(ps.pos.y - bz.y) < 3.5) {
        bz.cooldown = 7.5;
        this.playerPhysics.triggerSpeedBurst(1.15, 32);
        this.audio.playCheckpointBeep(true);
        this.particles.emitSparks(bz.x, bz.y + 1.0, bz.z, 26, 0, 0, bz.y);
        this.particles.emitGlowBurst(bz.x, bz.y + 1.1, bz.z, 28, 0, 0, 22, 1, bz.y);
        this.particles.emitSonicBurst(bz.x, bz.y + 1.0, bz.z, 0, 1, 0, {
          colorHexA: 0xf2c200,
          colorHexB: 0x62e5ff,
          maxScale: 11.5,
          life: 0.45,
          strength: 1.25,
        });
        this.energyPulse = Math.max(this.energyPulse, 0.88);
        this.boostKick = Math.max(this.boostKick, 0.95);
        this.cameraTrauma = Math.min(1, this.cameraTrauma + 0.32);
        this.showToast('FUEL CANISTER +32 NITRO');
      }
    }

    // 2. Step all OpponentControllers with zero-GC reused snapshot array
    const pProg = this.racersProgress[0];
    this.refreshBotSnapshots();
    const pSnap = this.rivalSnapsCache[0];
    pSnap.id = 'player';
    pSnap.position.x = ps.pos.x;
    pSnap.position.y = ps.pos.y;
    pSnap.position.z = ps.pos.z;
    pSnap.speed = ps.speedMs;
    pSnap.progress = pProg ? pProg.progress : 0;
    pSnap.isPlayer = true;
    for (let i = 0; i < this.opponents.length; i++) {
      const st = this.cachedBotStates[i];
      const entry = this.rivalSnapsCache[i + 1];
      entry.id = this.opponents[i].id;
      entry.position.x = st.position.x;
      entry.position.y = st.position.y;
      entry.position.z = st.position.z;
      entry.speed = st.speedMs;
      entry.progress = st.progress;
      entry.isPlayer = false;
    }

    for (let i = 0; i < this.opponents.length; i++) {
      this.opponents[i].update(dt, {
        raceTime: this.raceTime,
        racingActive: true,
        playerProgress: pProg ? pProg.progress : 0,
        playerPosition: ps.pos,
        playerId: 'player',
        rivals: this.rivalSnapsCache,
      });
    }

    // 3. Vehicle-to-vehicle contact & ramming impulses (deterministic resolveCollisions handles 100% of contacts)
    this.refreshBotSnapshots();
    this.resolveCollisions(dt);

    // 4. Update sequential checkpoint progression & standings
    const pRes = updateRacerProgress(pProg, {
      id: 'player',
      s: ps.s,
      trackLength: this.circuit.totalLength,
      checkpointCount: PHYSICS_CONSTANTS.checkpointCount,
      raceTime: this.raceTime,
      damageStage: ps.damageStage,
    });
    if (pRes.crossedCheckpoint) {
      this.playerPhysics.addBoost(pRes.completedLap ? 24 : 10);
      this.audio.playCheckpointBeep(pRes.completedLap);
      if (pRes.completedLap && !pRes.finishedRace) {
        const isFinal = pProg.lap === PHYSICS_CONSTANTS.totalLaps;
        this.showToast(isFinal ? 'FINAL LAP' : `LAP ${pProg.lap}/3`);
        if (this.graphicsSettings.particles && this.graphicsSettings.particleQuality !== 'off') {
          this.particles.emitLapCelebration(ps.pos.x, ps.pos.y, ps.pos.z, ps.yaw, isFinal);
          this.energyPulse = Math.max(this.energyPulse, isFinal ? 1.0 : 0.78);
          this.boostKick = Math.max(this.boostKick, 0.75);
        }
      }
      if (pRes.finishedRace && !this.exploreMode) {
        const snapshot = buildResultsSnapshot(
          this.racersProgress,
          'player',
          this.difficultyId,
          this.raceTime,
          this.mapId,
          this.circuit.config.name
        );
        this.callbacks.onBestRecord(snapshot.totalTime, snapshot.bestLap, this.mapId);
        this.callbacks.onResults(snapshot);
        this.setPhase('results');
        this.emitHud();
        return;
      }
    }

    let bestBotProg = -1e9;
    let nextAceId = '';
    for (let i = 0; i < this.opponents.length; i++) {
      const op = this.opponents[i];
      const rp = this.racersProgress[i + 1];
      const st = this.cachedBotStates[i];
      updateRacerProgress(rp, {
        id: op.id,
        s: st.s,
        trackLength: this.circuit.totalLength,
        checkpointCount: PHYSICS_CONSTANTS.checkpointCount,
        raceTime: this.raceTime,
        damageStage: st.damageStage,
      });
      if (op instanceof BotController) {
        op.lap = rp.lap;
        op.checkpoint = rp.checkpointsPassed;
        op.progress = rp.progress;
        if (rp.progress > bestBotProg) {
          bestBotProg = rp.progress;
          nextAceId = op.id;
        }
      }
      // Nearby supersonic AI bots burst Mach vapor cones as they tear past!
      const bCd = this.botSonicCooldown.get(op.id) ?? 0;
      if (bCd > 0) {
        this.botSonicCooldown.set(op.id, Math.max(0, bCd - dt));
      } else if (vfxActive && st.supersonic) {
        const bd = Math.hypot(st.position.x - ps.pos.x, st.position.z - ps.pos.z);
        if (bd < 72) {
          const bfx = -Math.sin(st.yaw);
          const bfz = -Math.cos(st.yaw);
          this.particles.emitSonicBurst(st.position.x, st.position.y + 1.0, st.position.z, bfx, 0.04, bfz, {
            colorHexA: 0x62d2d0,
            colorHexB: 0xffffff,
            maxScale: 10.5,
            life: 0.36,
            strength: 1.05,
          });
          this.botSonicCooldown.set(op.id, 6.0);
        }
      }
    }
    this.aceBotId = nextAceId;
    for (let i = 0; i < this.opponents.length; i++) {
      const op = this.opponents[i];
      if (op instanceof BotController) {
        op.setAce(op.id === this.aceBotId);
      }
    }

    // 5. Broadcast local car state (+ host-simulated bots) at 20 Hz with zero-GC reused buffers!
    if (this.mpActive && this.mpSession && this.mpEmitStateCb) {
      this.mpSendTimer += dt;
      if (this.mpSendTimer >= 0.05) {
        this.mpSendTimer = 0;
        const lc = this.mpLocalNetBuf;
        lc.id = this.mpSession.localId;
        lc.x = ps.pos.x;
        lc.y = ps.pos.y;
        lc.z = ps.pos.z;
        lc.yaw = ps.yaw;
        lc.pitch = ps.pitch;
        lc.roll = ps.roll;
        lc.speedKmh = ps.speedKmh;
        lc.s = ps.s;
        lc.lap = pProg ? pProg.lap : 1;
        lc.checkpoint = pProg ? pProg.checkpointsPassed : 0;
        lc.progress = pProg ? pProg.progress : 0;
        lc.boosting = ps.boosting;
        lc.drifting = ps.drifting;
        lc.damageStage = ps.damageStage;
        lc.t = this.raceTime;

        let hostBots: CarNetState[] | undefined;
        if (this.mpSession.role === 'host') {
          let bCount = 0;
          for (let i = 0; i < this.opponents.length; i++) {
            const op = this.opponents[i];
            if (!(op instanceof BotController)) continue;
            const st = this.cachedBotStates[i];
            const rp = this.racersProgress[i + 1];
            let slot = this.mpHostBotsBuf[bCount];
            if (!slot) {
              slot = {
                id: op.id, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speedKmh: 0,
                s: 0, lap: 1, checkpoint: 0, progress: 0, boosting: false, drifting: false, damageStage: 0, t: 0,
              };
              this.mpHostBotsBuf.push(slot);
            }
            slot.id = op.id;
            slot.x = st.position.x;
            slot.y = st.position.y;
            slot.z = st.position.z;
            slot.yaw = st.yaw;
            slot.pitch = st.pitch;
            slot.roll = st.roll;
            slot.speedKmh = st.speed;
            slot.s = st.s;
            slot.lap = rp ? rp.lap : 1;
            slot.checkpoint = rp ? rp.checkpointsPassed : 0;
            slot.progress = rp ? rp.progress : 0;
            slot.boosting = st.boosting;
            slot.drifting = st.drifting;
            slot.damageStage = st.damageStage;
            slot.t = this.raceTime;
            bCount++;
          }
          this.mpHostBotsBuf.length = bCount;
          hostBots = this.mpHostBotsBuf;
        }
        this.mpEmitStateCb(lc, hostBots);
      }
    }
  }

  private resolveCollisions(dt: number): void {
    const ps = this.playerPhysics.state;
    const minSep = PHYSICS_CONSTANTS.carRadius * 2.05;

    // Player vs each opponent
    for (let i = 0; i < this.opponents.length; i++) {
      const op = this.opponents[i];
      const ost = this.cachedBotStates[i];
      const dx = ps.pos.x - ost.position.x;
      const dz = ps.pos.z - ost.position.z;
      const dy = Math.abs(ps.pos.y - ost.position.y);
      const dist = Math.hypot(dx, dz);

      // Reward close overtake & ACE bounty pass / ram dodge with nitro boost!
      const isAceBot = op.id === this.aceBotId;
      const cd = this.overtakeCooldown.get(op.id) ?? 0;
      if (cd > 0) {
        this.overtakeCooldown.set(op.id, cd - dt);
      } else if (dist > 3.2 && dist < 10.0 && ps.speedMs > ost.speedMs + 6 && dy < 3.0) {
        this.playerPhysics.addBoost(isAceBot ? 30 : 10);
        this.overtakeCooldown.set(op.id, 6.5);
        this.showToast(isAceBot ? 'ACE PASS! +30 NITRO' : 'CLOSE PASS +10 NITRO');
      }
      const dCd = this.dodgeCooldown.get(op.id) ?? 0;
      if (dCd > 0) {
        this.dodgeCooldown.set(op.id, dCd - dt);
      } else if (
        dist >= minSep + 0.3 &&
        dist < 7.8 &&
        dy < 2.6 &&
        (ost.aiIntent === 'ram' || ost.aiIntent === 'revenge') &&
        Math.abs(ps.speedMs - ost.speedMs) > 3.0
      ) {
        this.playerPhysics.addBoost(14);
        this.dodgeCooldown.set(op.id, 5.5);
        this.showToast('DODGED RAM! +14 NITRO');
      }

      if (dist < minSep && dy < 2.2 && dist > 0.001) {
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minSep - dist;

        // Separate cars cleanly & immediately clamp inside canyon walls so no pinch pushes a car outside!
        ps.pos.x += nx * overlap * 0.55;
        ps.pos.z += nz * overlap * 0.55;
        if (op instanceof BotController) {
          op.nudgePosition(-nx * overlap * 0.45, -nz * overlap * 0.45);
          op.clampToTrack();
        }
        const pSurf = this.circuit.querySurface(ps.pos.x, ps.pos.z, ps.sampleHint);
        const roadDist = Math.abs(pSurf.lateralOffset);
        let pFloor =
          roadDist <= pSurf.halfWidth + 4.0
            ? pSurf.groundY
            : Math.max(pSurf.groundY * Math.max(0, 1 - (roadDist - (pSurf.halfWidth + 4.0)) / 10), this.circuit.terrainHeightAt(ps.pos.x, ps.pos.z));
        if (this.world.sampleGround) {
          if (this.world.sampleGround(ps.pos.x, ps.pos.y + 1.0, ps.pos.z, this.tmpGroundHit, pSurf.sampleIndex)) {
            pFloor = this.tmpGroundHit.y - (this.tmpGroundHit.looseSand ? 0.045 : 0.008);
          }
        }
        ps.pos.y = Math.max(ps.pos.y, pFloor);

        const impactStrength = Math.max(4.5, Math.min(18, Math.abs(ps.speedMs - ost.speedMs) * 0.6 + 6.5));
        const isShunt = (ps.boosting && impactStrength > 7.2) || impactStrength > 10.5;
        this.playerPhysics.applyImpact(
          { x: nx * impactStrength * (isShunt ? 0.28 : 0.52), y: isShunt ? 0.5 : 1.0, z: nz * impactStrength * (isShunt ? 0.28 : 0.52) },
          impactStrength * (isShunt ? 0.35 : 0.8)
        );
        op.applyImpact(
          { x: -nx * impactStrength * (isShunt ? 1.55 : 0.9), y: isShunt ? 1.9 : 0.9, z: -nz * impactStrength * (isShunt ? 1.55 : 0.9) },
          impactStrength * (isShunt ? 2.1 : 1.15),
          'player'
        );

        const mx = (ps.pos.x + ost.position.x) * 0.5;
        const my = ps.pos.y + 0.9;
        const mz = (ps.pos.z + ost.position.z) * 0.5;
        this.particles.emitShuntExplosion(mx, my, mz, nx, nz, ps.groundY, isShunt);
        this.audio.playImpactCrunch(isShunt ? 1.35 : impactStrength / 10);
        this.addDirectionalTrauma(isShunt ? 0.82 : 0.56, nx, 0.25, nz);
        this.impactFlash = Math.min(0.42, isShunt ? 0.42 : impactStrength / 16);
        if (isShunt) {
          this.shunts += 1;
          this.energyPulse = Math.max(this.energyPulse, 1.0);
          const shuntBonus = isAceBot ? 42 : 28;
          this.playerPhysics.addBoost(shuntBonus);
          this.showToast(isAceBot ? `ACE SHUNT! +${shuntBonus} NITRO` : `SHUNT! +${shuntBonus} NITRO`);
        }
      }
    }

    // Opponent vs Opponent soft spacing with 50/50 positional separation + wall clamping so bots never glue/overlap
    this.refreshBotSnapshots();
    for (let i = 0; i < this.opponents.length; i++) {
      for (let j = i + 1; j < this.opponents.length; j++) {
        const a = this.opponents[i];
        const b = this.opponents[j];
        const sa = this.cachedBotStates[i];
        const sb = this.cachedBotStates[j];
        const dx = sa.position.x - sb.position.x;
        const dz = sa.position.z - sb.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < minSep && dist > 0.001 && Math.abs(sa.position.y - sb.position.y) < 2.2) {
          const nx = dx / dist;
          const nz = dz / dist;
          const overlap = (minSep - dist) * 0.52;
          if (a instanceof BotController) {
            a.nudgePosition(nx * overlap, nz * overlap);
            a.clampToTrack();
          }
          if (b instanceof BotController) {
            b.nudgePosition(-nx * overlap, -nz * overlap);
            b.clampToTrack();
          }
          const impact = sa.boosting || sb.boosting ? 5.8 : 3.6;
          a.applyImpact({ x: nx * impact, y: 0, z: nz * impact }, sa.boosting || sb.boosting ? 5.5 : 2.2, b.id);
          b.applyImpact({ x: -nx * impact, y: 0, z: -nz * impact }, sa.boosting || sb.boosting ? 5.5 : 2.2, a.id);
          this.cachedBotStates[i] = a.getState();
          this.cachedBotStates[j] = b.getState();
          this.particles.emitSparks(
            (sa.position.x + sb.position.x) * 0.5,
            sa.position.y + 0.85,
            (sa.position.z + sb.position.z) * 0.5,
            sa.boosting || sb.boosting ? 18 : 12,
            nx,
            nz,
            Math.min(sa.position.y, sb.position.y)
          );
        }
      }
    }

    // Bots vs solid world colliders (zero clipping into boulders, gantry legs, domes, spires, etc.)
    const botHit = this.botHitScratch;
    botHit.hit = false;
    for (let i = 0; i < this.opponents.length; i++) {
      const op = this.opponents[i];
      if (!(op instanceof BotController)) continue;
      const st = this.cachedBotStates[i];
      if (this.world.resolveSolidCollision(st.position.x, st.position.y, st.position.z, PHYSICS_CONSTANTS.carRadius, botHit)) {
        op.nudgePosition(botHit.nx * botHit.push, botHit.nz * botHit.push);
        op.applyImpact({ x: botHit.nx * 5.2, y: 0, z: botHit.nz * 5.2 }, 1.2);
      }
    }
    this.refreshBotSnapshots();
  }

  private syncCarVisuals(
    rig: WarCarRig | undefined,
    pos: { x: number; y: number; z: number },
    yaw: number,
    pitch: number,
    roll: number,
    slopePitch = pitch,
    slopeRoll = roll
  ): void {
    if (!rig) return;
    // Align root (wheels, axles, calipers, shadow) directly to the 4-wheel terrain slope plane!
    rig.root.position.set(pos.x, pos.y, pos.z);
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.set(slopePitch, yaw, slopeRoll);
    // Apply only relative dynamic suspension squat/dive/body-roll on top of the slope-aligned frame
    rig.chassis.rotation.order = 'YXZ';
    rig.chassis.rotation.set(pitch - slopePitch, 0, roll - slopeRoll);
  }

  private updateCarRigsAndDust(dt: number): void {
    const input = this.cachedFrameInput;
    const ps = this.playerPhysics.state;
    const isPlaying = this.phase === 'playing';

    const dustLoad =
      (ps.offTrack ? 0.55 : 0.0) +
      (ps.drifting ? 0.48 : 0.0) +
      Math.min(0.45, ps.speedMs / 60);

    this.syncCarVisuals(
      this.playerCar,
      ps.pos,
      ps.yaw,
      ps.pitch,
      ps.roll,
      ps.slopePitch,
      ps.slopeRoll
    );
    const idlePulse =
      this.phase === 'title' || this.phase === 'select'
        ? 0.05 + Math.pow(Math.max(0, Math.sin(this.simTime * 0.65)), 8) * 0.14
        : 0.05;
    const pvp = this.playerVisualPayload;
    pvp.dt = dt;
    pvp.time = this.simTime;
    pvp.speedMs = ps.speedMs;
    pvp.throttle = this.phase === 'countdown' ? input.throttle : isPlaying ? input.throttle : idlePulse;
    pvp.braking = isPlaying && input.brake > 0.2;
    pvp.steerAngle = ps.steerAngle;
    pvp.wheelSpin = ps.wheelSpin;
    pvp.boosting = ps.boosting;
    pvp.airborne = ps.airborne;
    pvp.damageStage = ps.damageStage;
    pvp.suspensionCompression = ps.suspensionCompression;
    pvp.groundYOffset = ps.groundY - ps.pos.y;
    pvp.dustIntensity = dustLoad;
    pvp.wheelOffsets = ps.wheelOffsets;
    this.playerCar.applyVisualState(pvp);

    // Subtle sunlit drifting lunar dust rolling across the Scrap Colony grid during Title / Select
    if (
      this.graphicsSettings.particles &&
      this.graphicsSettings.particleQuality !== 'off' &&
      (this.phase === 'title' || this.phase === 'select')
    ) {
      this.ambientDustTimer += dt;
      if (this.ambientDustTimer >= 0.28) {
        this.ambientDustTimer = 0;
        const spreadX = (Math.random() - 0.5) * 18;
        const spreadZ = (Math.random() - 0.5) * 20;
        this.particles.emitDust(
          ps.pos.x + spreadX,
          ps.pos.y + 0.35 + Math.random() * 0.9,
          ps.pos.z + spreadZ,
          1.4 + Math.random() * 1.1,
          0.18 + Math.random() * 0.32,
          -0.6 + (Math.random() - 0.5) * 0.8,
          0.62 + Math.random() * 0.38,
          false,
          'wheel'
        );
      }
    }

    // 4-wheel persistent lunar chevron tire tracks seated right on the ground surface
    if (this.graphicsSettings.tireTracks && isPlaying && !ps.airborne && ps.speedMs > 4.2) {
      this.tireTracks.stamp(
        ps.pos.x,
        ps.groundY,
        ps.pos.z,
        ps.yaw,
        ps.slopePitch,
        ps.slopeRoll,
        ps.drifting,
        ps.offTrack || ps.sandFactor > 0.35
      );
    }

    // Aerodynamic curl-noise dust wake advection behind speeding player & nearby rivals (only when particles are active!)
    const particlesOn = this.graphicsSettings.particles && this.graphicsSettings.particleQuality !== 'off';
    const wakePool = this.particles as WakeAdvectCapable;
    if (particlesOn && this.phase !== 'paused' && typeof wakePool.advectWake === 'function') {
      if (ps.speedMs > 8) {
        const pBx = Math.sin(ps.yaw);
        const pBz = Math.cos(ps.yaw);
        wakePool.advectWake(
          ps.pos.x + pBx * 2.6,
          ps.pos.y + 0.85,
          ps.pos.z + pBz * 2.6,
          pBx * ps.speedMs * 0.42,
          1.35 + (ps.boosting ? 1.1 : 0),
          pBz * ps.speedMs * 0.42,
          5.2,
          THREE.MathUtils.clamp(ps.speedMs / 28, 0.25, 1.45),
          dt
        );
      }
      for (let i = 0; i < this.opponents.length; i++) {
        if (!this.rivalInView[i]) continue;
        const st = this.cachedBotStates[i];
        if (st.speedMs <= 12) continue;
        const dSq =
          (st.position.x - ps.pos.x) * (st.position.x - ps.pos.x) +
          (st.position.z - ps.pos.z) * (st.position.z - ps.pos.z);
        if (dSq > 85 * 85) continue;
        const rBx = Math.sin(st.yaw);
        const rBz = Math.cos(st.yaw);
        wakePool.advectWake(
          st.position.x + rBx * 2.4,
          st.position.y + 0.82,
          st.position.z + rBz * 2.4,
          rBx * st.speedMs * 0.38,
          1.1 + (st.boosting ? 0.9 : 0),
          rBz * st.speedMs * 0.38,
          4.6,
          THREE.MathUtils.clamp(st.speedMs / 34, 0.2, 1.1),
          dt
        );
      }
    }

    this.dustEmitTimer += dt;
    const dustInterval = this.graphicsSettings.particles
      ? getDustEmitInterval(this.graphicsSettings.particleQuality)
      : Infinity;
    if (this.dustEmitTimer >= dustInterval) {
      this.dustEmitTimer = 0;

      const rightX = Math.cos(ps.yaw);
      const rightZ = -Math.sin(ps.yaw);
      const backX = Math.sin(ps.yaw);
      const backZ = Math.cos(ps.yaw);

      // Exhaust soot smoke wisps from both side zoomie pipes (rich idle revving, throttle & boost!)
      if (
        this.phase === 'playing' ||
        this.phase === 'countdown' ||
        this.phase === 'title' ||
        this.phase === 'select'
      ) {
        const emitExhaust =
          this.phase === 'playing'
            ? input.throttle > 0.1 || ps.boosting || Math.random() > 0.3
            : this.phase === 'countdown'
              ? input.throttle > 0.1 || Math.random() > 0.38
              : Math.random() > 0.45;
        if (emitExhaust) {
          for (const side of [-1, 1]) {
            const ex = ps.pos.x + rightX * (side * 1.78) + backX * 2.15;
            const ey = ps.pos.y + 0.56;
            const ez = ps.pos.z + rightZ * (side * 1.78) + backZ * 2.15;
            const puffSpd = 3.2 + (ps.boosting ? 5.6 : input.throttle * 2.8);
            this.particles.emitDust(
              ex,
              ey,
              ez,
              backX * puffSpd + rightX * (side * 2.55) + (Math.random() - 0.5) * 1.25,
              1.45 + Math.random() * 1.85,
              backZ * puffSpd + rightZ * (side * 2.55) + (Math.random() - 0.5) * 1.25,
              ps.boosting ? 1.22 : this.phase === 'title' ? 0.92 : 0.85,
              true,
              'exhaust'
            );
          }
        }
      }

      // Player PER-WHEEL regolith dust (ALL 4 WHEELS individually!)
      if (!ps.airborne && ps.speedMs > 2.8) {
        const spdRatio = Math.min(1, ps.speedMs / 36);
        const isSliding = ps.drifting || Math.abs(ps.driftSlipAngle) > 0.14;
        for (let wi = 0; wi < PLAYER_WHEEL_DEFS.length; wi++) {
          const w = PLAYER_WHEEL_DEFS[wi];
          // Always emit rear wheels; front wheels spray at speed, off-track, or drifting!
          if (!w.isRear && spdRatio < 0.25 && !ps.offTrack && !isSliding) continue;
          if (!w.isRear && this.activeQuality === 'low' && Math.random() > 0.55) continue;

          const wx = ps.pos.x + rightX * w.side + backX * w.zOff;
          const wy = ps.pos.y + (w.isRear ? 0.42 : 0.28);
          const wz = ps.pos.z + rightZ * w.side + backZ * w.zOff;
          const sideOut = w.side > 0 ? 1 : -1;
          // Zero-raycast water lookup straight from physics 4-wheel probe cache!
          const isWater = ps.wheelSurfaces[w.wIdx] === 'water';

          if (w.isRear && isSliding) {
            if (isWater) {
              this.particles.emitWaterSplash(
                wx,
                ps.groundY,
                wz,
                backX * 5.2 + rightX * (sideOut * 5.0),
                backZ * 5.2 + rightZ * (sideOut * 5.0),
                ps.speedMs
              );
            } else {
              // Dramatic high-arcing DRIFT ROOSTER-TAIL plume blasting backward & outward!
              const slipPush = -ps.driftSlipAngle * 14.5;
              const tailSpd = 7.2 + spdRatio * 10.5 + (ps.boosting ? 5.2 : 0);
              this.particles.emitDust(
                wx,
                wy + 0.14,
                wz,
                backX * tailSpd + rightX * (sideOut * 5.2 + slipPush) + (Math.random() - 0.5) * 2.4,
                4.0 + Math.random() * 4.4 + ps.driftCharge * 3.1,
                backZ * tailSpd + rightZ * (sideOut * 5.2 + slipPush) + (Math.random() - 0.5) * 2.4,
                1.5 + Math.random() * 0.55,
                false,
                'rooster'
              );
              // Live diegetic tire friction sparks ramping amber -> electric cyan at Super Slingshot ready!
              if (ps.driftCharge > 0.18) {
                const isSuperReady = ps.driftCharge >= 0.72;
                this.particles.emitGlowBurst(
                  wx,
                  wy - 0.12,
                  wz,
                  isSuperReady ? 3 : 2,
                  backX * 0.6 + rightX * (sideOut * 0.25),
                  backZ * 0.6 + rightZ * (sideOut * 0.25),
                  isSuperReady ? 9 : 6,
                  isSuperReady ? 1 : 0,
                  ps.groundY
                );
              }
            }
          } else {
            if (isWater) {
              this.particles.emitWaterSplash(
                wx,
                ps.groundY,
                wz,
                backX * (3.5 + spdRatio * 4.5) + rightX * (sideOut * 3.4),
                backZ * (3.5 + spdRatio * 4.5) + rightZ * (sideOut * 3.4),
                ps.speedMs
              );
            } else {
              const spraySpd = (w.isRear ? 4.8 : 2.3) + spdRatio * (w.isRear ? 6.5 : 2.9);
              this.particles.emitDust(
                wx,
                wy,
                wz,
                backX * spraySpd + rightX * (sideOut * (w.isRear ? 2.75 : 1.35)) + (Math.random() - 0.5) * 1.6,
                (w.isRear ? 2.0 : 1.15) + Math.random() * (w.isRear ? 2.9 : 1.35) + (ps.offTrack ? 1.6 : 0),
                backZ * spraySpd + rightZ * (sideOut * (w.isRear ? 2.75 : 1.35)) + (Math.random() - 0.5) * 1.6,
                ps.offTrack ? 1.58 : w.isRear ? 1.28 : 0.85,
                false,
                ps.offTrack && w.isRear ? 'rooster' : 'wheel'
              );
            }
          }
        }
      }

      // Engine hood smoke & damage sparks for Player (escalates across Stage 1 → 2 → 3!)
      if (ps.damageStage >= 2) {
        const heavy = ps.damageStage >= 3;
        this.particles.emitDust(
          ps.pos.x - Math.sin(ps.yaw) * 1.4,
          ps.pos.y + 1.35,
          ps.pos.z - Math.cos(ps.yaw) * 1.4,
          (Math.random() - 0.5) * (heavy ? 2.1 : 1.4),
          heavy ? 4.2 : 3.2,
          (Math.random() - 0.5) * (heavy ? 2.1 : 1.4),
          heavy ? 1.55 : 1.15,
          true,
          'hoodSmoke'
        );
        if (heavy || Math.random() > 0.72) {
          this.particles.emitSparks(
            ps.pos.x + rightX * (Math.random() > 0.5 ? 1.05 : -1.05),
            ps.pos.y + 0.55,
            ps.pos.z + rightZ * (Math.random() > 0.5 ? 1.05 : -1.05),
            heavy ? 6 : 3,
            backX * 0.8,
            backZ * 0.8,
            ps.groundY
          );
        }
      } else if (ps.damageStage === 1 && ps.speedMs > 12 && Math.random() > 0.82) {
        this.particles.emitSparks(
          ps.pos.x + rightX * 1.1,
          ps.pos.y + 0.45,
          ps.pos.z + rightZ * 1.1,
          2,
          backX * 0.7,
          backZ * 0.7,
          ps.groundY
        );
      }

      // Opponent per-wheel rear dust plumes, exhaust smoke, damage smoke trails & scraping sparks!
      for (let i = 0; i < this.opponents.length; i++) {
        if (!this.rivalInView[i]) continue;
        const st = this.cachedBotStates[i];
        const oRx = Math.cos(st.yaw);
        const oRz = -Math.sin(st.yaw);
        const oBx = Math.sin(st.yaw);
        const oBz = Math.cos(st.yaw);

        if (!st.airborne && st.speedMs > 7 && Math.random() > 0.22) {
          const side = Math.random() > 0.5 ? 1.62 : -1.62;
          this.particles.emitDust(
            st.position.x + oRx * side + oBx * 1.6,
            st.position.y + 0.42,
            st.position.z + oRz * side + oBz * 1.6,
            oBx * 4.8 + (Math.random() - 0.5) * 2.2,
            2.0 + Math.random() * 2.5,
            oBz * 4.8 + (Math.random() - 0.5) * 2.2,
            1.15,
            false,
            Math.abs(st.steerAngle) > 0.22 ? 'rooster' : 'wheel'
          );
        }
        if ((st.boosting || Math.random() > 0.65) && this.phase !== 'title') {
          this.particles.emitDust(
            st.position.x + oRx * 1.52 + oBx * 1.45,
            st.position.y + 0.65,
            st.position.z + oRz * 1.52 + oBz * 1.45,
            oBx * 3.4 + (Math.random() - 0.5) * 1.25,
            1.4 + Math.random() * 1.4,
            oBz * 3.4 + (Math.random() - 0.5) * 1.25,
            st.boosting ? 0.92 : 0.68,
            true,
            'exhaust'
          );
        }
        if (st.damageStage >= 2) {
          this.particles.emitDust(
            st.position.x - oBx * 1.35,
            st.position.y + 1.32,
            st.position.z - oBz * 1.35,
            (Math.random() - 0.5) * 1.6,
            st.damageStage >= 3 ? 4.0 : 2.9,
            (Math.random() - 0.5) * 1.6,
            st.damageStage >= 3 ? 1.45 : 1.05,
            true,
            'hoodSmoke'
          );
          if (st.damageStage >= 3 || Math.random() > 0.78) {
            this.particles.emitSparks(
              st.position.x,
              st.position.y + 0.45,
              st.position.z,
              st.damageStage >= 3 ? 5 : 2,
              oBx * 0.8,
              oBz * 0.8,
              st.position.y
            );
          }
        }
      }
    }

    const pCamDist = this.camera
      ? Math.hypot(
          ps.pos.x - this.camera.position.x,
          ps.pos.y - this.camera.position.y,
          ps.pos.z - this.camera.position.z
        )
      : 0;
    (this.playerCar as LodCapableRig).applyLod?.(pCamDist);

    const bvp = this.botVisualPayload;
    for (let i = 0; i < this.opponents.length; i++) {
      if (!this.rivalInView[i]) continue;
      const rig = this.opponentRigList[i];
      if (!rig) continue;
      const st = this.cachedBotStates[i];
      const q = this.circuit.querySurface(st.position.x, st.position.z);
      // Zero extra raycast: reuse grounded bot position directly (BotController already ran groundSampler!)
      const botGroundRaw = st.airborne ? q.groundY : st.position.y + 0.01;
      const botSlopePitch = st.airborne
        ? st.pitch
        : Math.atan2(q.tangent.y, Math.max(0.2, Math.hypot(q.tangent.x, q.tangent.z)));
      const botSlopeRoll = st.airborne ? 0 : q.bankAngle;
      this.syncCarVisuals(rig, st.position, st.yaw, st.pitch, st.roll, botSlopePitch, botSlopeRoll);
      const rCamDist = this.camera
        ? Math.hypot(
            st.position.x - this.camera.position.x,
            st.position.y - this.camera.position.y,
            st.position.z - this.camera.position.z
          )
        : 0;
      (rig as LodCapableRig).applyLod?.(rCamDist);
      bvp.dt = dt;
      bvp.time = this.simTime;
      bvp.speedMs = st.speedMs;
      bvp.throttle = st.braking ? 0.0 : isPlaying ? 0.92 : 0.08;
      bvp.braking = st.braking;
      bvp.steerAngle = st.steerAngle;
      bvp.wheelSpin = st.wheelSpin;
      bvp.boosting = st.boosting;
      bvp.airborne = st.airborne;
      bvp.damageStage = st.damageStage;
      bvp.suspensionCompression = st.braking ? 0.14 : 0;
      bvp.groundYOffset = botGroundRaw - st.position.y;
      bvp.dustIntensity = st.speedMs > 12 ? 0.72 : 0.25;
      rig.applyVisualState(bvp);
    }
  }

  private updateCamera(dt: number): void {
    const ps = this.playerPhysics.state;
    const vw = this.container.clientWidth || window.innerWidth;
    const vh = Math.max(1, this.container.clientHeight || window.innerHeight);
    const aspect = vw / vh;
    const isNarrow = vw < 768;
    const motionScale = !this.graphicsSettings.cameraShake ? 0.0 : this.reducedMotion ? 0.2 : 1.0;

    if (this.phase === 'title') {
      // Sweeping low-angle rear-3/4 hero framing parked cleanly in the open RIGHT half beside the Horizon left menu!
      const orbitAngle = -0.66 + Math.sin(this.simTime * 0.2) * 0.14;
      const orbitDist = 9.75 + Math.cos(this.simTime * 0.17) * 0.42;
      const orbitHeight = 2.08 + Math.sin(this.simTime * 0.24) * 0.16;
      const targetFov = isNarrow ? 50 : 44;

      this.camTargetPos.set(ps.pos.x, ps.pos.y + 1.24, ps.pos.z - 0.35);
      this.camDesiredPos.set(
        this.camTargetPos.x + Math.sin(orbitAngle) * orbitDist,
        ps.pos.y + orbitHeight,
        this.camTargetPos.z + Math.cos(orbitAngle) * orbitDist
      );
      const groundY = this.circuit.terrainHeightAt(this.camDesiredPos.x, this.camDesiredPos.z);
      if (this.camDesiredPos.y < groundY + 0.95) this.camDesiredPos.y = groundY + 0.95;

      this.applyFrustumOffset(
        this.camTargetPos,
        this.camDesiredPos,
        targetFov,
        aspect,
        isNarrow ? 0 : 0.25,
        isNarrow ? 0.08 : -0.05,
        this.camLookAt
      );
      this.camRoll += (0 - this.camRoll) * (1 - Math.exp(-6 * dt));
      this.camera.up.set(0, 1, 0);
      const follow = 1 - Math.exp(-3.4 * dt);
      this.camera.position.lerp(this.camDesiredPos, follow);
      this.camCurrentLook.lerp(this.camLookAt, follow);
      this.camera.lookAt(this.camCurrentLook);
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-3.6 * dt));
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.phase === 'select') {
      // Interactive 360° live showroom turntable (right-of-center on desktop away from left Garage deck!)
      if (!this.orbitDragging) {
        this.orbitIdleTimer += dt;
        const velDamp = Math.exp(-6.0 * dt);
        this.selectTargetAz += this.orbitVelAz * dt;
        this.selectTargetEl = THREE.MathUtils.clamp(
          this.selectTargetEl + this.orbitVelEl * dt,
          0.055,
          0.76
        );
        this.orbitVelAz *= velDamp;
        this.orbitVelEl *= velDamp;
        if (this.orbitIdleTimer > 2.8) {
          const autoRamp = Math.min(1, (this.orbitIdleTimer - 2.8) * 0.9);
          this.selectTargetAz += 0.16 * autoRamp * dt;
        }
      }

      const orbitK = 1 - Math.exp(-(this.orbitDragging ? 22 : 9.5) * dt);
      this.selectAzimuth += (this.selectTargetAz - this.selectAzimuth) * orbitK;
      this.selectElevation += (this.selectTargetEl - this.selectElevation) * orbitK;
      this.selectDistance += (this.selectTargetDist - this.selectDistance) * orbitK;

      const effDist = Math.max(5.5, this.selectDistance - this.paintSwapPulse * 0.22);
      const cosEl = Math.cos(this.selectElevation);
      const targetFov = isNarrow ? 52 : 42;

      this.camTargetPos.set(ps.pos.x, ps.pos.y + 1.12, ps.pos.z - 0.15);
      this.camDesiredPos.set(
        this.camTargetPos.x + Math.sin(this.selectAzimuth) * effDist * cosEl,
        this.camTargetPos.y + Math.sin(this.selectElevation) * effDist + 0.12,
        this.camTargetPos.z + Math.cos(this.selectAzimuth) * effDist * cosEl
      );
      const groundY = this.circuit.terrainHeightAt(this.camDesiredPos.x, this.camDesiredPos.z);
      if (this.camDesiredPos.y < groundY + 0.65) this.camDesiredPos.y = groundY + 0.65;

      this.applyFrustumOffset(
        this.camTargetPos,
        this.camDesiredPos,
        targetFov,
        aspect,
        isNarrow ? 0 : aspect < 1.45 ? 0.34 : 0.26,
        isNarrow ? 0.22 : -0.02,
        this.camLookAt
      );
      this.camRoll += (0 - this.camRoll) * (1 - Math.exp(-7 * dt));
      this.camera.up.set(0, 1, 0);
      const glideK = 1 - Math.exp(-(this.orbitDragging ? 22 : 12.0) * dt);
      this.camera.position.lerp(this.camDesiredPos, glideK);
      this.camCurrentLook.lerp(this.camLookAt, glideK);
      this.camera.lookAt(this.camCurrentLook);
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-7.5 * dt));
      this.camera.updateProjectionMatrix();
      return;
    }

    // Smooth camera mode cross-blending between chase_close, chase_wide, and hood
    const preset = this.getCameraModePreset(this.cameraMode);
    const blendK = 1 - Math.exp(-9.0 * dt);
    this.camBlendDist += (preset.dist - this.camBlendDist) * blendK;
    this.camBlendHeight += (preset.height - this.camBlendHeight) * blendK;
    this.camBlendFov += (preset.fov - this.camBlendFov) * blendK;
    this.camBlendLookAhead += (preset.lookAhead - this.camBlendLookAhead) * blendK;
    this.camBlendLookHeight += (preset.lookHeight - this.camBlendLookHeight) * blendK;
    this.camBlendHood += (preset.hood - this.camBlendHood) * blendK;

    // Detect rising edge of boost ignition for punchy pullback, FOV kick & sonic-boom shock ring!
    if (ps.boosting && !this.prevBoosting) {
      this.boostKick = 1.0;
      this.energyPulse = Math.max(this.energyPulse, 0.72);
      if (this.graphicsSettings.particles && this.graphicsSettings.particleQuality !== 'off') {
        const bx = Math.sin(ps.yaw);
        const bz = Math.cos(ps.yaw);
        this.particles.emitSonicBurst(
          ps.pos.x + bx * 2.55,
          ps.pos.y + 0.62,
          ps.pos.z + bz * 2.55,
          -bx,
          0.03,
          -bz,
          { colorHexA: 0x2bd6ff, colorHexB: 0xffffff, maxScale: 9.2, life: 0.38, strength: 1.15 }
        );
        this.particles.emitGlowBurst(
          ps.pos.x + bx * 2.5,
          ps.pos.y + 0.55,
          ps.pos.z + bz * 2.5,
          16,
          bx * 1.1,
          bz * 1.1,
          14,
          1,
          ps.groundY
        );
      }
    }
    this.prevBoosting = ps.boosting;
    this.boostKick *= Math.exp(-3.4 * dt);

    // Drift yaw lag trails heading proportionally to lateral slip so the sliding flank fills frame
    const chaseWeight = 1 - this.camBlendHood;
    const targetYawLag = THREE.MathUtils.clamp(ps.driftSlipAngle * 0.40, -0.26, 0.26) * chaseWeight;
    this.camDriftYawLag += (targetYawLag - this.camDriftYawLag) * (1 - Math.exp(-6.8 * dt));
    const camYaw = ps.yaw - this.camDriftYawLag;
    const backX = Math.sin(camYaw);
    const backZ = Math.cos(camYaw);
    const rightX = Math.cos(camYaw);
    const rightZ = -Math.sin(camYaw);

    // Decoupled longitudinal weight-transfer camera spring: dramatic lunge on shift/launch/nitro, leans in under braking!
    const fInput = this.cachedFrameInput;
    const targetAccelLag =
      (Math.max(0, fInput.throttle * (1 - Math.min(1, ps.speedMs / 135))) * 1.15 +
        ps.shiftKick * 0.72 -
        fInput.brake * Math.min(1, ps.speedMs / 44) * 1.08) *
      chaseWeight *
      motionScale;
    this.camAccelLag += (targetAccelLag - this.camAccelLag) * (1 - Math.exp(-(targetAccelLag < this.camAccelLag ? 9.5 : 6.4) * dt));
    const effDist =
      this.camBlendDist +
      this.camAccelLag +
      (this.boostKick * 1.12 * motionScale + this.boostVisual * 0.56 + (ps.supersonic ? 0.34 : 0)) * chaseWeight;

    // Gentle outward apex camera lead opens visibility down the corner ahead
    const targetLatLead =
      THREE.MathUtils.clamp(ps.driftSlipAngle * 4.8 + fInput.steer * Math.min(1, ps.speedMs / 56) * 0.75, -3.1, 3.1) *
      chaseWeight;
    this.camLatLead += (targetLatLead - this.camLatLead) * (1 - Math.exp(-7.2 * dt));
    const airLift = (ps.airborne ? 0.62 : 0) * chaseWeight;
    // Supersonic ground-hug drop dramatically intensifies road-rush sensation!
    const sonicDrop =
      ps.airborne
        ? 0
        : -Math.min(0.38, Math.max(0, (ps.speedKmh - 190) / 290) * 0.38) * chaseWeight * motionScale;

    // Velocity-blended apex look-ahead: glides eye smoothly into sweeping corners instead of snapping on steering taps
    const speedBlend = THREE.MathUtils.clamp((ps.speedMs - 14) / 56, 0, 0.58) * chaseWeight;
    const travelYaw = ps.speedMs > 8 ? Math.atan2(-ps.vel.x, -ps.vel.z) : ps.yaw;
    const deltaTravel = wrapAnglePi(travelYaw - ps.yaw);
    const aheadSmp = this.circuit.getSampleAtS(ps.s + 52 + ps.speedMs * 0.28);
    const curveYaw = Math.atan2(-aheadSmp.tangent.x, -aheadSmp.tangent.z);
    const deltaCurve = wrapAnglePi(curveYaw - ps.yaw);
    const desiredLookYaw = ps.yaw + deltaTravel * speedBlend * 0.68 + THREE.MathUtils.clamp(deltaCurve, -0.45, 0.45) * 0.30 * speedBlend;
    const dLookYaw = wrapAnglePi(desiredLookYaw - this.camLookYaw);
    this.camLookYaw = wrapAnglePi(this.camLookYaw + dLookYaw * (1 - Math.exp(-(this.camBlendHood > 0.5 ? 22 : 9.6) * dt)));

    const hoodPitchLook = ps.airborne ? ps.airPitchOffset * 4.5 * this.camBlendHood : 0;
    this.camDesiredPos.set(
      ps.pos.x + backX * effDist + rightX * this.camLatLead,
      ps.pos.y + this.camBlendHeight + airLift + sonicDrop,
      ps.pos.z + backZ * effDist + rightZ * this.camLatLead
    );
    this.camLookAt.set(
      ps.pos.x - Math.sin(this.camLookYaw) * this.camBlendLookAhead,
      ps.pos.y + this.camBlendLookHeight + hoodPitchLook,
      ps.pos.z - Math.cos(this.camLookYaw) * this.camBlendLookAhead
    );

    // Spring-damped vertical camera dip on heavy landing slam!
    const dipSpring = -56 * this.cameraDip - 9.5 * this.cameraDipVel;
    this.cameraDipVel += dipSpring * dt;
    this.cameraDip = Math.max(-0.95, Math.min(0.45, this.cameraDip + this.cameraDipVel * dt));
    this.camDesiredPos.y += this.cameraDip * motionScale;

    // Never clip camera into barrier mounds or beneath roadbed/terrain!
    if (!this.playerPhysics.offRoadRoam) {
      const camQ = this.circuit.querySurface(this.camDesiredPos.x, this.camDesiredPos.z, ps.sampleHint);
      const maxCamLat = Math.max(2, camQ.halfWidth + 1.25);
      if (Math.abs(camQ.lateralOffset) > maxCamLat) {
        const cSign = camQ.lateralOffset > 0 ? 1 : -1;
        const cOver = Math.abs(camQ.lateralOffset) - maxCamLat;
        this.camDesiredPos.x -= camQ.right.x * cSign * cOver;
        this.camDesiredPos.z -= camQ.right.z * cSign * cOver;
      }
      if (this.camDesiredPos.y < camQ.groundY + 1.55) {
        this.camDesiredPos.y = camQ.groundY + 1.55;
      }
    }
    const camGround = this.circuit.terrainHeightAt(this.camDesiredPos.x, this.camDesiredPos.z);
    if (this.camDesiredPos.y < camGround + 1.35) {
      this.camDesiredPos.y = camGround + 1.35;
    }

    // Decoupled horizontal vs vertical damping eliminates horizon micro-jitter on regolith bumps
    const followK = THREE.MathUtils.lerp(11.8, 28.0, this.camBlendHood);
    const yFollowK = THREE.MathUtils.lerp(ps.airborne ? 8.8 : 6.2, 28.0, this.camBlendHood);
    const lookK = THREE.MathUtils.lerp(14.0, 28.0, this.camBlendHood);
    const kXZ = 1 - Math.exp(-followK * dt);
    const kY = 1 - Math.exp(-yFollowK * dt);
    this.camSmoothY += (this.camDesiredPos.y - this.camSmoothY) * kY;
    this.camera.position.x += (this.camDesiredPos.x - this.camera.position.x) * kXZ;
    this.camera.position.z += (this.camDesiredPos.z - this.camera.position.z) * kXZ;
    const dxCam = this.camera.position.x - this.camDesiredPos.x;
    const dzCam = this.camera.position.z - this.camDesiredPos.z;
    const actualCamGround =
      dxCam * dxCam + dzCam * dzCam < 0.01
        ? camGround
        : this.circuit.terrainHeightAt(this.camera.position.x, this.camera.position.z);
    this.camera.position.y = Math.max(Math.max(camGround, actualCamGround) + 1.35, this.camSmoothY);
    this.camCurrentLook.lerp(this.camLookAt, 1 - Math.exp(-lookK * dt));

    // Decaying trauma^2 directional impact shake + visceral supersonic rumble & boost vibration
    this.cameraTrauma = Math.max(0, this.cameraTrauma - dt * 1.65);
    const speedNorm = Math.min(1, ps.speedKmh / 460);
    const traumaSq = this.cameraTrauma * this.cameraTrauma;
    const speedShake = ps.airborne
      ? 0
      : Math.max(0, (ps.speedKmh - 190) / 280) * (ps.offTrack ? 0.14 : 0.056) +
        (ps.supersonic ? 0.036 : 0);
    const curbBuzz = ps.airborne ? 0 : ps.curbRumble * 0.078;
    const totalShake = (traumaSq * 0.56 + speedShake + curbBuzz + (ps.boosting ? 0.068 : 0)) * motionScale;

    this.tmpVec.copy(this.camCurrentLook);
    if (totalShake > 0.002) {
      const hx = Math.sin(this.simTime * 47.0) * 0.6 + Math.sin(this.simTime * 89.0) * 0.4;
      const hy = Math.cos(this.simTime * 53.0) * 0.6 + Math.sin(this.simTime * 97.0) * 0.4;
      this.tmpVec.x += hx * totalShake * 1.85;
      this.tmpVec.y += hy * totalShake * 1.4;
      const dirJolt = traumaSq * 0.42 * motionScale * Math.sin(this.simTime * 36.0);
      this.camera.position.x += this.shakeDirX * dirJolt;
      this.camera.position.y += hy * totalShake * 0.14 + this.shakeDirY * dirJolt * 0.5;
      this.camera.position.z += this.shakeDirZ * dirJolt;
    }

    // Banking Dutch-roll proportional to lateral slip & track banking
    const targetRoll = this.reducedMotion || !this.graphicsSettings.cameraShake
      ? 0
      : THREE.MathUtils.clamp(
          (ps.bankRoll * 0.34 - ps.driftSlipAngle * 0.11) * (0.55 + chaseWeight * 0.45),
          -0.17,
          0.17
        );
    this.camRoll += (targetRoll - this.camRoll) * (1 - Math.exp(-6.5 * dt));
    this.camFwdVec.subVectors(this.tmpVec, this.camera.position).normalize();
    this.camUpVec.copy(this.worldUp).applyAxisAngle(this.camFwdVec, this.camRoll);
    this.camera.up.copy(this.camUpVec);
    this.camera.lookAt(this.tmpVec);

    // Non-linear supersonic speed-reactive FOV curve + boost ignition kick + gear shift punch + landing snap
    this.landingFovSnap += (0 - this.landingFovSnap) * (1 - Math.exp(-9.0 * dt));
    const speedFov = Math.pow(speedNorm, 1.24) * 21.0 * (this.reducedMotion ? 0.5 : 1.0);
    const boostFov =
      this.boostVisual * (this.reducedMotion ? 6.5 : 15.0) +
      this.boostKick * (this.reducedMotion ? 0 : 4.8);
    const targetFov =
      this.camBlendFov +
      this.graphicsSettings.fovOffset +
      speedFov +
      boostFov +
      this.landingFovSnap * (this.reducedMotion ? 0.25 : 1.0);
    const fovRate = ps.boosting || ps.supersonic ? 10.5 : 5.8;
    this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-fovRate * dt));
    this.camera.updateProjectionMatrix();
  }

  private pulseGamepadRumble(strong: number, weak: number, durationMs: number): void {
    const now = performance.now();
    if (now - this.lastPadHapticMs < 48) return;
    try {
      const pads = navigator.getGamepads ? navigator.getGamepads() : null;
      if (!pads) return;
      for (let i = 0; i < pads.length; i++) {
        const actuator = pads[i]?.vibrationActuator as
          | { playEffect?: (type: string, params: Record<string, number>) => Promise<unknown> }
          | undefined;
        if (actuator?.playEffect) {
          this.lastPadHapticMs = now;
          void actuator
            .playEffect('dual-rumble', {
              startDelay: 0,
              duration: durationMs,
              weakMagnitude: Math.max(0, Math.min(1, weak)),
              strongMagnitude: Math.max(0, Math.min(1, strong)),
            })
            .catch(() => {});
          break;
        }
      }
    } catch {
      // Gamepad vibration not supported in this browser/device
    }
  }

  private emitHud(): void {
    const ps = this.playerPhysics.state;
    const pProg = this.racersProgress[0];
    const surface = this.circuit.querySurface(ps.pos.x, ps.pos.z, ps.sampleHint);
    const paint = PLAYER_PAINTS.find((p) => p.id === this.paintId) ?? PLAYER_PAINTS[0];

    const minimapRacers = [
      {
        id: 'player',
        name: this.racersProgress[0]?.name ?? 'YOU',
        x: ps.pos.x,
        z: ps.pos.z,
        yaw: ps.yaw,
        s: ps.s,
        color: '#F2C200',
        isPlayer: true,
      },
      ...this.opponents.map((op, i) => {
        const st = this.cachedBotStates[i] ?? op.getState();
        return {
          id: op.id,
          name: op.name,
          x: st.position.x,
          z: st.position.z,
          yaw: st.yaw,
          s: st.s,
          color: op.color,
          isPlayer: false,
        };
      }),
    ];

    const rivalMarkers: HudSnapshot['rivalMarkers'] = [];
    let closestRivalGapM: number | undefined;
    let closestRivalLabel = '';
    let closestRivalThreat = '';
    let minAbsGap = 1e9;
    const pFwdX = -Math.sin(ps.yaw);
    const pFwdZ = -Math.cos(ps.yaw);
    if (this.camera && (this.phase === 'playing' || this.phase === 'countdown')) {
      const vw = this.container.clientWidth || window.innerWidth;
      const vh = this.container.clientHeight || window.innerHeight;
      const isNarrow = vw < 640;
      const maxMarkers = isNarrow ? 2 : 5;
      const candidates: HudSnapshot['rivalMarkers'] = [];
      for (let i = 0; i < this.opponents.length; i++) {
        const op = this.opponents[i];
        const st = this.cachedBotStates[i] ?? op.getState();
        const dx = st.position.x - ps.pos.x;
        const dz = st.position.z - ps.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < minAbsGap && dist > 1.5 && dist < 180) {
          minAbsGap = dist;
          const along = dx * pFwdX + dz * pFwdZ;
          closestRivalGapM = Math.round(along >= 0 ? dist : -dist);
          closestRivalLabel = op.name.replace('THE ', '');
          closestRivalThreat =
            st.revengeActive
              ? 'REVENGE'
              : st.aiIntent === 'ram'
                ? 'RAMMING'
                : st.aiIntent === 'block'
                  ? 'BLOCKING'
                  : st.aiIntent === 'overdrive'
                    ? 'OVERDRIVE'
                    : st.aiIntent === 'draft'
                      ? 'DRAFTING'
                      : st.isAce
                        ? 'ACE'
                        : '';
        }
        if (dist < 4.5 || dist > 140) continue;
        this.tmpVec.set(st.position.x, st.position.y + 3.5, st.position.z);
        this.tmpVec.project(this.camera);
        if (
          this.tmpVec.z >= -1 &&
          this.tmpVec.z <= 1 &&
          this.tmpVec.x > -0.9 &&
          this.tmpVec.x < 0.9 &&
          this.tmpVec.y > -0.82 &&
          this.tmpVec.y < 0.82
        ) {
          candidates.push({
            id: op.id,
            label: op.name.replace('THE ', ''),
            color: op.color,
            sx: (this.tmpVec.x * 0.5 + 0.5) * vw,
            sy: (-this.tmpVec.y * 0.5 + 0.5) * vh,
            dist: Math.round(dist),
            revenge: st.revengeActive,
            intent: st.aiIntent,
            isAce: st.isAce,
          });
        }
      }
      // Sort nearest-first and reject overlapping labels cleanly!
      candidates.sort((a, b) => a.dist - b.dist);
      for (const c of candidates) {
        if (rivalMarkers.length >= maxMarkers) break;
        const overlaps = rivalMarkers.some(
          (m) => Math.abs(m.sx - c.sx) < (isNarrow ? 128 : 112) && Math.abs(m.sy - c.sy) < 34
        );
        if (!overlaps) rivalMarkers.push(c);
      }
    }

    void paint;
    const effRatio = this.handle ? this.computeEffectivePixelRatio() : 1;
    const dprBase = typeof window !== 'undefined' ? Math.max(1, window.devicePixelRatio || 1) : 1;
    const effectiveResPct = Math.round((effRatio / dprBase) * 100);
    let nearestLandmark = '';
    let nearestLandmarkDist = Infinity;
    for (let i = 0; i < this.cachedPois.length; i++) {
      const poi = this.cachedPois[i];
      const d = Math.hypot(ps.pos.x - poi.x, ps.pos.z - poi.z);
      if (d < nearestLandmarkDist) {
        nearestLandmarkDist = d;
        nearestLandmark = poi.label;
      }
    }
    const headingDeg = (((-ps.yaw * 180) / Math.PI) % 360 + 360) % 360;
    this.callbacks.onHudUpdate({
      phase: this.phase,
      mapId: this.mapId,
      mapName: this.circuit.config.name,
      countdownValue: Math.max(0, Math.ceil(this.countdownTimer)),
      position: this.racersProgress.length > 0 ? getRacerPosition(this.racersProgress, 'player') : 1,
      totalRacers: this.mpActive ? Math.max(2, this.racersProgress.length) : 6,
      lap: pProg ? Math.min(PHYSICS_CONSTANTS.totalLaps, pProg.lap) : 1,
      totalLaps: PHYSICS_CONSTANTS.totalLaps,
      raceTime: this.raceTime,
      currentLapTime: pProg ? pProg.currentLapTime : 0,
      bestLapTime: pProg ? pProg.bestLap : null,
      speedKmh: Math.round(ps.speedKmh),
      gear: ps.gear,
      gearNum: ps.gearNum,
      engineRpm: ps.engineRpm,
      autoGear: ps.autoGear,
      supersonic: ps.supersonic,
      machLevel: ps.machLevel,
      shiftLight:
        ps.engineRpm >= 0.94
          ? 'redline'
          : ps.engineRpm >= 0.78
            ? 'optimal'
            : ps.engineRpm >= 0.65
              ? 'amber'
              : 'off',
      gearShiftPulse: ps.gearShiftPulse,
      perfectShiftFlash: this.perfectShiftTimer > 0,
      boost: Math.round(ps.boost),
      boosting: ps.boosting,
      drifting: ps.drifting,
      drafting: ps.drafting,
      driftCharge: ps.driftCharge,
      shunts: this.shunts,
      airborne: ps.airborne,
      airTime: ps.airTime,
      wrongWay: this.exploreMode ? false : ps.wrongWay,
      offTrack: this.exploreMode ? false : ps.offTrack,
      damageStage: ps.damageStage,
      finalLap: !this.exploreMode && (pProg ? pProg.lap === PHYSICS_CONSTANTS.totalLaps : false),
      sectionLabel: this.circuit.getSectionLabel(surface.section),
      toastText: this.toastTimer > 0 ? this.toastText : '',
      rendererBackend: this.handle?.backend ?? 'webgl2',
      qualityTier: this.activeQuality,
      graphicsPreset: this.qualityMode,
      showFps: this.graphicsSettings.showFps,
      speedLinesEnabled: this.graphicsSettings.speedLines,
      cameraMode: this.cameraMode,
      fps: Math.round(this.currentFps),
      frameTimeMs: Math.round(this.emaFrameMs * 10) / 10,
      frameBoost: this.graphicsSettings.frameBoost ?? 'off',
      drsScale: this.drsScale,
      effectiveResPct,
      exploreMode: this.exploreMode,
      playerX: Math.round(ps.pos.x),
      playerZ: Math.round(ps.pos.z),
      headingDeg: Math.round(headingDeg),
      altitudeM: Math.round(ps.pos.y),
      nearestLandmark,
      nearestLandmarkDist: Number.isFinite(nearestLandmarkDist) ? Math.round(nearestLandmarkDist) : 0,
      closestRivalGapM,
      closestRivalLabel,
      closestRivalThreat,
      muted: this.audio.isMuted(),
      mpWaiting: this.mpActive && this.mpWaitingForSync,
      launchQuality: this.launchToastTimer > 0 ? this.launchQuality : '',
      launchRpm: this.phase === 'countdown' ? this.launchRpm : undefined,
      impactFlash: this.impactFlash,
      rivalMarkers,
      minimapRacers,
    });
  }

  private updatePerfSnapshot(): void {
    const snap = this.perfSnapshot;
    const renderer = this.handle?.renderer;
    if (renderer instanceof THREE.WebGLRenderer) {
      snap.drawCalls = renderer.info.render.calls;
      snap.triangles = renderer.info.render.triangles;
      snap.geometries = renderer.info.memory.geometries;
      snap.textures = renderer.info.memory.textures;
    }
    const worldStats = (this.world as WorldHandles & WorldExtHandles)?.getStats?.();
    snap.fps = Math.round(this.currentFps);
    snap.culledRivals = this.culledRivals;
    snap.culledFrustum = worldStats?.culledFrustum ?? 0;
    snap.culledOcclusion = worldStats?.culledOcclusion ?? 0;
    snap.impostorCount = worldStats?.impostorCount ?? 0;
    snap.quantBytesSaved = worldStats?.quantBytesSaved ?? 0;
    snap.batchedCount = worldStats?.batchedCount ?? 0;
    snap.engineProfile = this.playerCarIsGlb ? 'rotary' : 'v8';
    snap.vehicleId = this.vehicleId;
    snap.drsScale = this.drsScale;
    snap.frameBoost = this.graphicsSettings.frameBoost ?? 'off';
    const effRatio = this.handle ? this.computeEffectivePixelRatio() : 1;
    const dprBase = typeof window !== 'undefined' ? Math.max(1, window.devicePixelRatio || 1) : 1;
    snap.effectiveResPct = Math.round((effRatio / dprBase) * 100);
    snap.exploreMode = this.exploreMode;
    const drsStr = this.drsScale.toFixed(2);
    if (this.lastDrsDataset !== drsStr) {
      this.lastDrsDataset = drsStr;
      document.body.dataset.drs = drsStr;
    }
    if (this.lastFrameBoostDataset !== snap.frameBoost) {
      this.lastFrameBoostDataset = snap.frameBoost;
      document.body.dataset.frameBoost = snap.frameBoost;
    }
    (window as unknown as { __LUNAR_PERF__?: LunarPerfSnapshot }).__LUNAR_PERF__ = snap;
  }

  public getCircuit(): CraterCircuit {
    return this.circuit;
  }

  public dispose(): void {
    this.destroyed = true;
    this.initialized = false;
    this.pendingStart = null;
    this.vehicleAbortController?.abort();
    this.vehicleAbortController = null;
    this.pendingStartAfterMap = null;
    this.mapSwapping = false;
    this.pendingGraphicsApply = false;
    if (this.graphicsApplyRaf) {
      cancelAnimationFrame(this.graphicsApplyRaf);
      this.graphicsApplyRaf = 0;
    }
    if (this.resizeRaf) {
      cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = 0;
    }
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.rafId);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('orientationchange', this.onForcedResizeBound);
    document.removeEventListener('fullscreenchange', this.onForcedResizeBound);
    window.visualViewport?.removeEventListener('resize', this.onResizeBound);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.motionMediaQuery && this.onMotionPrefChangeBound) {
      this.motionMediaQuery.removeEventListener('change', this.onMotionPrefChangeBound);
      this.motionMediaQuery = null;
      this.onMotionPrefChangeBound = null;
    }
    const domEl = this.handle?.renderer?.domElement;
    if (domEl) {
      domEl.removeEventListener('pointerdown', this.onPointerDownBound);
      domEl.removeEventListener('pointermove', this.onPointerMoveBound);
      domEl.removeEventListener('pointerup', this.onPointerUpBound);
      domEl.removeEventListener('pointercancel', this.onPointerUpBound);
      domEl.removeEventListener('wheel', this.onWheelBound);
      domEl.removeEventListener('webglcontextlost', this.onContextLostBound);
      domEl.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
      domEl.style.cursor = '';
      domEl.style.touchAction = '';
    }
    this.transition.cancel();
    this.cancelIdlePreload();
    clearGeometryBufferCache();
    this.audio.dispose();
    this.csm?.remove();
    this.csm?.dispose();
    this.csm = null;
    if (this.hemiLight) {
      this.scene?.remove(this.hemiLight);
      this.hemiLight.dispose();
      this.hemiLight = null;
    }
    if (this.earthRimLight) {
      this.scene?.remove(this.earthRimLight);
      this.earthRimLight.dispose();
      this.earthRimLight = null;
    }
    if (this.showroomKey) {
      this.scene?.remove(this.showroomKey.target);
      this.scene?.remove(this.showroomKey);
      this.showroomKey.dispose();
      this.showroomKey = null;
    }
    if (this.showroomRim) {
      this.scene?.remove(this.showroomRim);
      this.showroomRim.dispose();
      this.showroomRim = null;
    }
    if (this.showroomCoolFill) {
      this.scene?.remove(this.showroomCoolFill);
      this.showroomCoolFill.dispose();
      this.showroomCoolFill = null;
    }
    if (this.showroomAccent) {
      this.scene?.remove(this.showroomAccent);
      this.showroomAccent.dispose();
      this.showroomAccent = null;
    }
    for (const gl of this.gantryLights) {
      this.scene?.remove(gl);
      gl.dispose();
    }
    this.gantryLights.length = 0;
    if (this.scene) {
      this.scene.environment = null;
      this.scene.background = null;
    }
    for (const rt of this.envCache.values()) rt.dispose();
    this.envCache.clear();
    for (const tex of this.bgCache.values()) tex.dispose();
    this.bgCache.clear();
    this.envTarget = null;
    this.world?.dispose();
    this.playerCar?.dispose?.();
    for (const rig of this.opponentCars.values()) {
      rig.dispose?.();
    }
    this.opponentCars.clear();
    this.particles?.dispose();
    this.tireTracks?.dispose();
    disposeCachedMdxTextures();
    this.textures?.dispose();
    this.proceduralCarCache.clear();
    this.assetPipeline?.dispose();
    this.assetPipeline = null;
    disposeGlbCarCache();
    this.postPipeline?.dispose();
    this.postPipeline = null;
    if (typeof window !== 'undefined') {
      delete (window as unknown as Record<string, unknown>).__LUNAR_PERF__;
      delete (window as unknown as Record<string, unknown>).__LUNAR_BENCH__;
    }
    this.pendingBotSwaps.length = 0;
    this.handle?.detachContextListeners?.();
    if (this.handle?.renderer) {
      this.handle.renderer.dispose();
      const el = this.handle.renderer.domElement;
      if (el.parentNode) el.parentNode.removeChild(el);
    }
  }
}
