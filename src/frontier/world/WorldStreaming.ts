import * as THREE from 'three';
import { type QualityPreset, WORLD_CONFIG } from '../core/WorldConfig';
import { TerrainChunk } from './TerrainChunk';
import { getSegmentsForLod, selectChunkLod } from './TerrainLOD';
import { TerrainMaterials } from './TerrainMaterials';
import { type ChunkRequest, type ChunkResult } from './TerrainWorker';

export interface StreamingCallbacks {
  onChunkPhysicsReady?: (cx: number, cz: number, heights: Float32Array, size: number) => void;
  onChunkRemoved?: (cx: number, cz: number) => void;
  onInitialLoadProgress?: (loaded: number, total: number) => void;
}

interface PendingJob {
  key: string;
  id: number;
  cx: number;
  cz: number;
  lod: number;
  segments: number;
  priority: number;
}

export class WorldStreaming {
  private readonly terrainGroup: THREE.Group;
  private readonly debugGroup: THREE.Group;
  private readonly materials: TerrainMaterials;
  private readonly callbacks: StreamingCallbacks;
  private readonly chunks = new Map<string, TerrainChunk>();
  private readonly pendingKeys = new Set<string>();
  private readonly inFlightKeys = new Map<number, PendingJob>();
  private readonly queue: PendingJob[] = [];
  private readonly workers: Worker[] = [];
  private readonly workerBusy: boolean[] = [];
  private preset: QualityPreset;
  private nextReqId = 1;
  private showBounds = false;
  private initialTotal = 0;
  private initialLoaded = 0;
  private initialDone = false;
  private disposed = false;

  constructor(
    terrainGroup: THREE.Group,
    debugGroup: THREE.Group,
    materials: TerrainMaterials,
    preset: QualityPreset,
    callbacks: StreamingCallbacks = {}
  ) {
    this.terrainGroup = terrainGroup;
    this.debugGroup = debugGroup;
    this.materials = materials;
    this.preset = preset;
    this.callbacks = callbacks;

    const workerCount = Math.min(4, Math.max(2, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < workerCount; i++) {
      const worker = new Worker(new URL('./TerrainWorker.ts', import.meta.url), {
        type: 'module',
      });
      const idx = i;
      worker.onmessage = (ev: MessageEvent<ChunkResult>) => this.handleWorkerResult(idx, ev.data);
      worker.onerror = () => {
        this.workerBusy[idx] = false;
        this.pumpQueue();
      };
      this.workers.push(worker);
      this.workerBusy.push(false);
    }
  }

  public setQuality(preset: QualityPreset): void {
    this.preset = preset;
    // Clear active desired LOD mismatch so chunks regenerate cleanly at new resolution
    for (const chunk of this.chunks.values()) {
      const desiredSeg = getSegmentsForLod(chunk.lod, preset);
      if (chunk.segments !== desiredSeg) {
        chunk.segments = -1; // flag refresh
      }
    }
  }

  public setShowBoundaries(show: boolean): void {
    this.showBounds = show;
    for (const chunk of this.chunks.values()) {
      const line = chunk.createBoundaryHelper();
      if (!line.parent) this.debugGroup.add(line);
      line.visible = show;
    }
  }

  public getActiveChunkCount(): number {
    return this.chunks.size;
  }

  public getInFlightCount(): number {
    return this.inFlightKeys.size + this.queue.length;
  }

  public warmInitialWorld(camX: number, camZ: number, lookX: number, lookZ: number): Promise<void> {
    return new Promise((resolve) => {
      const origCb = this.callbacks.onInitialLoadProgress;
      this.callbacks.onInitialLoadProgress = (loaded, total) => {
        origCb?.(loaded, total);
        if (loaded >= total && !this.initialDone) {
          this.initialDone = true;
          resolve();
        }
      };
      this.update(camX, camZ, lookX, lookZ, true);
      if (this.initialTotal === 0) {
        this.initialDone = true;
        resolve();
      }
    });
  }

  public update(camX: number, camZ: number, lookX: number, lookZ: number, isInitial = false): void {
    if (this.disposed) return;

    const half = WORLD_CONFIG.HALF_PLAYABLE;
    const size = WORLD_CONFIG.CHUNK_SIZE;
    const grid = WORLD_CONFIG.GRID_COUNT;
    const maxView = Math.max(this.preset.chunkViewRadius, 1450);

    const aliveKeys = new Set<string>();
    const newJobs: PendingJob[] = [];

    for (let cz = 0; cz < grid; cz++) {
      for (let cx = 0; cx < grid; cx++) {
        const centerX = -half + (cx + 0.5) * size;
        const centerZ = -half + (cz + 0.5) * size;
        const dx = centerX - camX;
        const dz = centerZ - camZ;
        const dist = Math.hypot(dx, dz);

        if (dist > maxView && !isInitial) continue;

        const key = `${cx},${cz}`;
        aliveKeys.add(key);

        const existing = this.chunks.get(key);
        const desiredLod = selectChunkLod(dist, existing ? existing.lod : null, this.preset);
        const desiredSeg = getSegmentsForLod(desiredLod, this.preset);

        const needsBuild =
          !existing || existing.lod !== desiredLod || existing.segments !== desiredSeg;

        if (needsBuild && !this.pendingKeys.has(key)) {
          // Prioritize chunks close to player and in camera forward cone
          const dot = dist > 1 ? (dx * lookX + dz * lookZ) / dist : 1;
          const priority = dist - dot * 180 + desiredLod * 40;
          newJobs.push({
            key,
            id: this.nextReqId++,
            cx,
            cz,
            lod: desiredLod,
            segments: desiredSeg,
            priority,
          });
        }
      }
    }

    // Unload distant chunks beyond view radius and free GPU memory immediately
    for (const [key, chunk] of this.chunks.entries()) {
      if (!aliveKeys.has(key)) {
        this.terrainGroup.remove(chunk.mesh);
        if (chunk.boundaryLine) this.debugGroup.remove(chunk.boundaryLine);
        this.callbacks.onChunkRemoved?.(chunk.cx, chunk.cz);
        chunk.dispose();
        this.chunks.delete(key);
      }
    }

    if (isInitial) {
      this.initialTotal = newJobs.length;
      this.initialLoaded = 0;
    }

    for (const job of newJobs) {
      this.pendingKeys.add(job.key);
      this.queue.push(job);
    }

    if (newJobs.length > 0) {
      this.queue.sort((a, b) => a.priority - b.priority);
    }

    this.pumpQueue();
  }

  private pumpQueue(): void {
    if (this.disposed) return;
    for (let i = 0; i < this.workers.length; i++) {
      if (this.workerBusy[i]) continue;
      const job = this.queue.shift();
      if (!job) break;
      this.workerBusy[i] = true;
      this.inFlightKeys.set(job.id, job);
      const req: ChunkRequest = {
        id: job.id,
        cx: job.cx,
        cz: job.cz,
        lod: job.lod,
        segments: job.segments,
      };
      this.workers[i].postMessage(req);
    }
  }

  private handleWorkerResult(workerIdx: number, data: ChunkResult): void {
    this.workerBusy[workerIdx] = false;
    const job = this.inFlightKeys.get(data.id);
    this.inFlightKeys.delete(data.id);

    if (!this.disposed && job) {
      this.pendingKeys.delete(job.key);
      const mat = this.materials.lodMaterials[data.lod] ?? this.materials.lodMaterials[2];
      const existing = this.chunks.get(job.key);
      if (existing) {
        existing.updateGeometry(data, mat);
        if (existing.boundaryLine) existing.boundaryLine.visible = this.showBounds;
      } else {
        const chunk = new TerrainChunk(data.cx, data.cz, data, mat);
        this.chunks.set(job.key, chunk);
        this.terrainGroup.add(chunk.mesh);
        if (this.showBounds) {
          const line = chunk.createBoundaryHelper();
          this.debugGroup.add(line);
          line.visible = true;
        }
      }

      if (data.physicsHeights && data.physicsSize !== undefined) {
        this.callbacks.onChunkPhysicsReady?.(
          data.cx,
          data.cz,
          data.physicsHeights,
          data.physicsSize
        );
      }

      if (!this.initialDone && this.initialTotal > 0) {
        this.initialLoaded++;
        this.callbacks.onInitialLoadProgress?.(this.initialLoaded, this.initialTotal);
      }
    }

    this.pumpQueue();
  }

  public dispose(): void {
    this.disposed = true;
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    this.queue.length = 0;
    this.inFlightKeys.clear();
    this.pendingKeys.clear();
    for (const chunk of this.chunks.values()) {
      this.terrainGroup.remove(chunk.mesh);
      if (chunk.boundaryLine) this.debugGroup.remove(chunk.boundaryLine);
      chunk.dispose();
    }
    this.chunks.clear();
  }
}
