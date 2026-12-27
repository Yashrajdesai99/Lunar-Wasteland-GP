import * as THREE from 'three';
import { DebugPanel } from '../debug/DebugPanel';
import { PerformanceMonitor } from '../debug/PerformanceMonitor';
import { WorldInspector } from '../debug/WorldInspector';
import { ParticleManager } from '../effects/ParticleManager';
import { FrontierPostProcessing } from '../effects/PostProcessing';
import { DustSystem } from '../environment/DustSystem';
import { LightingSystem } from '../environment/LightingSystem';
import { SkySystem } from '../environment/SkySystem';
import { WeatherSystem } from '../environment/WeatherSystem';
import { WindSystem } from '../environment/WindSystem';
import { CollisionManager } from '../physics/CollisionManager';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { CameraController } from '../player/CameraController';
import { PlayerController } from '../player/PlayerController';
import { PlayerPhysics } from '../player/PlayerPhysics';
import { WorldManager } from '../world/WorldManager';
import { AssetManager } from './AssetManager';
import { CameraManager } from './CameraManager';
import { FrontierRenderer } from './Renderer';
import { SceneManager } from './SceneManager';
import {
  getRegionDef,
  QUALITY_PRESETS,
  type QualityPresetId,
  WORLD_CONFIG,
} from './WorldConfig';

export interface FrontierGameHooks {
  onProgress?: (pct: number, status: string) => void;
  onReady?: () => void;
}

export class FrontierGame {
  private readonly host: HTMLElement;
  private readonly uiRoot: HTMLElement;
  private readonly assets = new AssetManager();
  private readonly scenes = new SceneManager();
  private readonly perf = new PerformanceMonitor();
  private readonly inspector = new WorldInspector();
  private readonly physics = new PhysicsWorld();
  private readonly weather = new WeatherSystem();
  private readonly wind = new WindSystem();

  private renderer!: FrontierRenderer;
  private camManager!: CameraManager;
  private colliders!: CollisionManager;
  private world!: WorldManager;
  private sky!: SkySystem;
  private lighting!: LightingSystem;
  private dust!: DustSystem;
  private particles!: ParticleManager;
  private post!: FrontierPostProcessing;
  private playerPhysics!: PlayerPhysics;
  private cameraCtrl!: CameraController;
  private player!: PlayerController;
  private debugPanel!: DebugPanel;

  private qualityId: QualityPresetId = 'high';
  private timeOfDay = 15.2; // Dramatic crisp desert afternoon sun casting long dune & tower shadows
  private rafId = 0;
  private disposed = false;
  private lastTime = 0;
  private streamTimer = 0;
  private lastRegionId = 'scarred_dunes';
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpFog = new THREE.Color();

  private readonly handleResize = () => {
    const { width, height } = this.renderer.resize();
    this.camManager.resize(width, height);
    this.post.resize(width, height);
  };

  constructor(host: HTMLElement, uiRoot: HTMLElement) {
    this.host = host;
    this.uiRoot = uiRoot;
  }

  public async init(hooks: FrontierGameHooks = {}): Promise<void> {
    hooks.onProgress?.(6, 'INITIALIZING WEBGL2 RENDERER');
    // Pick smart initial preset based on GPU detection
    const tempPreset = QUALITY_PRESETS.high;
    this.renderer = new FrontierRenderer(this.host, tempPreset);
    if (this.renderer.gpu.isSoftware) {
      this.qualityId = 'medium';
    } else if (this.renderer.gpu.isIntegrated) {
      this.qualityId = 'medium';
    } else {
      this.qualityId = 'high';
    }
    const preset = QUALITY_PRESETS[this.qualityId];
    this.renderer.applyQuality(preset);

    const w = Math.max(1, this.host.clientWidth || window.innerWidth);
    const h = Math.max(1, this.host.clientHeight || window.innerHeight);
    this.camManager = new CameraManager(w, h);

    hooks.onProgress?.(16, 'BOOTING RAPIER PHYSICS ENGINE');
    await this.physics.init();
    this.colliders = new CollisionManager(this.physics, this.scenes.debugGroup);

    hooks.onProgress?.(28, 'SYNTHESIZING PBR MATERIALS, ROADS & LANDMARKS');
    this.world = new WorldManager(
      this.scenes,
      this.assets,
      this.colliders,
      this.renderer.getMaxAnisotropy(),
      preset,
      (loaded, total) => {
        const pct = 42 + Math.round((loaded / Math.max(1, total)) * 48);
        hooks.onProgress?.(pct, `STREAMING TERRAIN CHUNKS (${loaded}/${total})`);
      }
    );

    hooks.onProgress?.(36, 'BUILDING ATMOSPHERE & WEATHER');
    this.sky = new SkySystem(this.scenes.scene, this.renderer.webgl);
    this.lighting = new LightingSystem(this.scenes.scene, preset);
    const initSky = this.sky.setTimeOfDay(
      this.timeOfDay,
      this.weather.state.cloudCover,
      this.weather.state.cloudDarkness,
      this.weather.state.hazeStrength
    );
    this.sky.bakeEnvironmentIfNeeded(this.scenes.scene, true);
    this.lighting.update(
      new THREE.Vector3(WORLD_CONFIG.SPAWN_X, 20, WORLD_CONFIG.SPAWN_Z),
      this.sky.sunDir,
      initSky.sunColor,
      1,
      1
    );

    this.dust = new DustSystem(
      this.scenes.weatherGroup,
      QUALITY_PRESETS.ultra.dustCount,
      this.renderer.webgl.getPixelRatio()
    );
    this.dust.setCount(preset.dustCount);
    this.particles = new ParticleManager(
      this.scenes.effectsGroup,
      this.world.landmarks.handles.flarePosition
    );

    this.post = new FrontierPostProcessing(
      this.renderer.webgl,
      this.scenes.scene,
      this.camManager.camera,
      preset
    );

    // Ground-level player controller & physics
    this.playerPhysics = new PlayerPhysics(this.physics, (x, z) => this.world.sampleHeight(x, z));
    this.playerPhysics.initAt(WORLD_CONFIG.SPAWN_X, WORLD_CONFIG.SPAWN_Z);
    this.cameraCtrl = new CameraController(this.scenes.scene, this.camManager, (x, z) =>
      this.world.sampleHeight(x, z)
    );
    this.cameraCtrl.yaw = WORLD_CONFIG.SPAWN_YAW;

    const hintEl = this.uiRoot.querySelector('.lf-hint-bar') as HTMLElement | null;
    const reticleEl = this.uiRoot.querySelector('.lf-reticle') as HTMLElement | null;
    this.player = new PlayerController(this.renderer.domElement, this.playerPhysics, this.cameraCtrl, {
      onPointerLockChange: (locked) => {
        reticleEl?.classList.toggle('visible', locked);
        if (hintEl) hintEl.style.opacity = locked ? '0.45' : '1';
      },
      onToggleDebug: () => this.debugPanel?.toggle(),
      onModeChange: (m) => this.debugPanel?.setActiveCamera(m),
    });

    // Warm all initial 8×8 terrain chunks asynchronously on Web Workers!
    hooks.onProgress?.(42, 'STREAMING INITIAL 2×2 KM TERRAIN');
    this.camManager.camera.getWorldDirection(this.tmpDir);
    await this.world.terrain.streaming.warmInitialWorld(
      WORLD_CONFIG.SPAWN_X,
      WORLD_CONFIG.SPAWN_Z,
      this.tmpDir.x,
      this.tmpDir.z
    );

    // Snap player feet cleanly onto final streamed heightfield
    this.playerPhysics.teleport(WORLD_CONFIG.SPAWN_X, WORLD_CONFIG.SPAWN_Z);

    // Build collapsible Developer Debug Panel
    this.debugPanel = new DebugPanel(this.uiRoot, {
      onToggleWireframe: (on) => this.world.terrain.materials.setWireframe(on),
      onToggleChunkBounds: (on) => this.world.terrain.streaming.setShowBoundaries(on),
      onToggleCollision: (on) => this.colliders.setDebugVisible(on),
      onToggleLodDebug: (on) => this.world.terrain.materials.setLodDebug(on),
      onWeatherChange: (id) => this.weather.setWeather(id),
      onWeatherIntensity: (v) => this.weather.setIntensity(v),
      onTimeOfDay: (h) => {
        this.timeOfDay = h;
      },
      onQualityChange: (id) => this.applyQuality(id),
      onCameraMode: (m) => this.player.setMode(m),
      onTeleport: (x, z, yaw) => this.player.teleport(x, z, yaw),
    });
    this.debugPanel.setQualitySelect(this.qualityId);

    // Expose lightweight evaluation API for automated visual verification/debugging
    (window as unknown as Record<string, unknown>).__FRONTIER__ = {
      teleport: (x: number, z: number, yaw?: number) => this.player.teleport(x, z, yaw),
      setCameraMode: (m: 'first_person' | 'third_person' | 'aerial') => this.player.setMode(m),
      setAerial: (x: number, y: number, z: number, yaw: number, pitch: number) => {
        this.player.setMode('aerial');
        this.cameraCtrl.aerialPos.set(x, y, z);
        this.cameraCtrl.aerialYaw = yaw;
        this.cameraCtrl.aerialPitch = pitch;
      },
      setWeather: (id: 'clear' | 'light_dust' | 'approaching_storm' | 'heavy_storm' | 'dramatic_cloudy') =>
        this.weather.setWeather(id),
      setTimeOfDay: (h: number) => {
        this.timeOfDay = h;
      },
      toggleDebug: () => this.debugPanel.toggle(),
      getStats: () => ({
        perf: this.perf.snapshot,
        chunks: this.world.terrain.streaming.getActiveChunkCount(),
        instances: this.world.spawner.getTotalInstanceCount(),
        colliders: this.colliders.getStats(),
        player: this.playerPhysics.position.toArray(),
        region: this.world.getRegionAt(this.playerPhysics.position.x, this.playerPhysics.position.z),
      }),
    };

    window.addEventListener('resize', this.handleResize);
    hooks.onProgress?.(100, 'READY');
    hooks.onReady?.();

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private applyQuality(id: QualityPresetId): void {
    this.qualityId = id;
    const preset = QUALITY_PRESETS[id];
    this.renderer.applyQuality(preset);
    this.lighting.applyQuality(preset);
    this.dust.setCount(preset.dustCount);
    this.world.terrain.streaming.setQuality(preset);
    this.post.applyQuality(preset);
    const { width, height } = this.renderer.resize();
    this.post.resize(width, height);
  }

  private readonly loop = (now: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const deltaSec = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    const timeSec = now * 0.001;

    // 1. Update player input & Rapier character movement
    this.player.update(deltaSec);
    this.physics.step(deltaSec);

    // 2. Weather, wind & atmospheric sky/lighting updates
    this.weather.update(deltaSec);
    const ws = this.weather.state;
    this.wind.update(timeSec, ws.windSpeed);

    const skyInfo = this.sky.setTimeOfDay(
      this.timeOfDay,
      ws.cloudCover,
      ws.cloudDarkness,
      ws.hazeStrength
    );
    this.sky.bakeEnvironmentIfNeeded(this.scenes.scene);
    this.sky.update(timeSec, this.camManager.camera.position);

    this.tmpFog.copy(skyInfo.fogBase).lerp(ws.fogColor, 0.52);
    this.scenes.setFog(this.tmpFog.getHex(), ws.fogDensity);
    this.renderer.setExposure(1.0 + ws.exposureOffset);

    this.lighting.update(
      this.camManager.camera.position,
      this.sky.sunDir,
      skyInfo.sunColor,
      ws.sunIntensityScale,
      ws.ambientScale
    );

    // 3. Particles, animated flags, beacon, flare flame & smoke plume
    this.dust.update(
      timeSec,
      this.camManager.camera.position,
      this.wind.direction,
      this.wind.currentSpeed,
      ws.dustOpacity,
      ws.dustScale,
      this.tmpFog.getHex()
    );
    this.particles.update(timeSec, this.wind.direction, this.wind.currentSpeed);
    this.world.update(timeSec, this.wind.currentSpeed);

    // 4. Periodic chunk streaming & LOD evaluation
    this.streamTimer += deltaSec;
    if (this.streamTimer >= 0.45) {
      this.streamTimer = 0;
      this.camManager.camera.getWorldDirection(this.tmpDir);
      this.world.terrain.streaming.update(
        this.camManager.camera.position.x,
        this.camManager.camera.position.z,
        this.tmpDir.x,
        this.tmpDir.z
      );
    }

    // 5. Render scene with accurate per-frame renderer stats (not reset by OutputPass/SMAA)
    this.renderer.webgl.info.reset();
    this.post.render(this.scenes.scene, this.camManager.camera);

    // 6. Telemetry & region header updates
    const regionId = this.world.getRegionAt(
      this.playerPhysics.position.x,
      this.playerPhysics.position.z
    );
    if (regionId !== this.lastRegionId) {
      this.lastRegionId = regionId;
      const def = getRegionDef(regionId);
      this.debugPanel.setRegionHeader(def.name, def.subtitle);
    }

    if (this.perf.tick(deltaSec, this.renderer.webgl)) {
      const cs = this.colliders.getStats();
      this.debugPanel.updateTelemetry(this.perf.snapshot, {
        activeChunks: this.world.terrain.streaming.getActiveChunkCount(),
        pendingChunks: this.world.terrain.streaming.getInFlightCount(),
        loadedInstances: this.world.spawner.getTotalInstanceCount(),
        colliderSummary: `${cs.terrainChunks}t / ${cs.boxes}b / ${cs.cylinders}c`,
        camPos: this.inspector.formatVec(this.camManager.camera.position),
        playerPos: this.inspector.formatVec(this.playerPhysics.position),
        regionName: this.inspector.getRegionName(regionId),
        regionId,
        weatherLabel: this.weather.getWeatherLabel(),
        gpuName: this.renderer.gpu.rendererName,
      });
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.player?.dispose();
    this.playerPhysics?.dispose();
    this.colliders?.dispose();
    this.world?.dispose();
    this.particles?.dispose();
    this.dust?.dispose();
    this.sky?.dispose();
    this.post?.dispose();
    this.physics.dispose();
    this.assets.dispose();
    this.scenes.dispose();
    this.renderer?.dispose();
  }
}
