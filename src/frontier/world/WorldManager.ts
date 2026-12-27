import { AssetManager } from '../core/AssetManager';
import { buildSharedAssets, type SharedAssetPack } from '../assets/AssetRegistry';
import { SceneManager } from '../core/SceneManager';
import { type QualityPreset, type RegionId } from '../core/WorldConfig';
import { CollisionManager } from '../physics/CollisionManager';
import { sampleBiomeWeights } from './BiomeManager';
import { EnvironmentSpawner } from './EnvironmentSpawner';
import { LandmarkSystem } from './LandmarkSystem';
import { RoadSystem } from './RoadSystem';
import { getSharedTerrainSampler, TerrainSampler } from './TerrainSampler';
import { TerrainSystem } from './TerrainSystem';

export class WorldManager {
  public readonly sampler: TerrainSampler;
  public readonly sharedAssets: SharedAssetPack;
  public readonly terrain: TerrainSystem;
  public readonly roads: RoadSystem;
  public readonly landmarks: LandmarkSystem;
  public readonly spawner: EnvironmentSpawner;

  constructor(
    scenes: SceneManager,
    assets: AssetManager,
    colliders: CollisionManager,
    anisotropy: number,
    preset: QualityPreset,
    onInitialLoadProgress?: (loaded: number, total: number) => void
  ) {
    this.sampler = getSharedTerrainSampler();
    this.sharedAssets = buildSharedAssets(assets, anisotropy);

    this.terrain = new TerrainSystem(
      scenes.terrainGroup,
      scenes.horizonGroup,
      scenes.debugGroup,
      assets,
      anisotropy,
      preset,
      {
        onChunkPhysicsReady: (cx, cz, heights, size) => {
          colliders.upsertTerrainChunk(cx, cz, heights, size);
        },
        onChunkRemoved: (cx, cz) => {
          colliders.removeTerrainChunk(cx, cz);
        },
        onInitialLoadProgress,
      }
    );

    this.roads = new RoadSystem(scenes.roadGroup, assets, anisotropy, this.sampler, colliders);
    this.landmarks = new LandmarkSystem(scenes.landmarkGroup, this.sharedAssets, this.sampler, colliders);
    this.spawner = new EnvironmentSpawner(
      scenes.propGroup,
      this.sharedAssets,
      this.sampler,
      colliders,
      preset
    );
  }

  public sampleHeight(x: number, z: number): number {
    return this.sampler.sampleHeight(x, z);
  }

  public getRegionAt(x: number, z: number): RegionId {
    return sampleBiomeWeights(x, z).region;
  }

  public update(timeSec: number, windSpeed: number): void {
    this.landmarks.handles.update(timeSec, windSpeed);
    this.spawner.update(timeSec, windSpeed);
  }

  public dispose(): void {
    this.terrain.dispose();
  }
}
