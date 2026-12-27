import * as THREE from 'three';
import { getRegionDef, type RegionId } from '../core/WorldConfig';

export interface WorldInspectorData {
  activeChunks: number;
  pendingChunks: number;
  loadedInstances: number;
  colliderSummary: string;
  camPos: string;
  playerPos: string;
  regionName: string;
  regionId: RegionId;
  weatherLabel: string;
  gpuName: string;
}

export class WorldInspector {
  public formatVec(v: THREE.Vector3): string {
    return `${v.x.toFixed(0)}, ${v.y.toFixed(1)}, ${v.z.toFixed(0)}`;
  }

  public getRegionName(id: RegionId): string {
    return getRegionDef(id).name;
  }
}
