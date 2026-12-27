import type { MapId } from '../game/types';
import {
  buildLunarTerrainBuffers,
  buildMdxFloorBuffers,
  type LunarTerrainBufferJob,
  type LunarTerrainBuffers,
  type MdxFloorBufferJob,
  type MdxFloorBuffers,
} from './terrainBuffers';
import type { WorkerGeometryResponse } from './geometryGenWorker';

let geoWorkerSupported: boolean | null = null;
function supportsGeoWorker(): boolean {
  if (geoWorkerSupported !== null) return geoWorkerSupported;
  geoWorkerSupported = typeof Worker !== 'undefined';
  return geoWorkerSupported;
}

// Budgeted LRU cache of precomputed terrain buffers (~3-4 MB per lunar map)
const lunarCache = new Map<string, LunarTerrainBuffers>();
const mdxCache = new Map<string, MdxFloorBuffers>();
const MAX_CACHED_MAPS = 3;

function touchCache<T>(map: Map<string, T>, key: string, value: T): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > MAX_CACHED_MAPS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export function getCachedLunarTerrainBuffers(
  mapId: MapId,
  isSoftwareGl: boolean
): LunarTerrainBuffers | null {
  return lunarCache.get(`${mapId}|${isSoftwareGl ? 1 : 0}`) ?? null;
}

export function clearGeometryBufferCache(): void {
  lunarCache.clear();
  mdxCache.clear();
}

function runWorkerJob(
  job: LunarTerrainBufferJob | MdxFloorBufferJob,
  signal?: AbortSignal
): Promise<WorkerGeometryResponse> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Geometry worker cancelled', 'AbortError'));
      return;
    }
    let w: Worker;
    try {
      w = new Worker(new URL('./geometryGenWorker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      try { w.terminate(); } catch {}
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Geometry worker cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    w.onmessage = (ev: MessageEvent<WorkerGeometryResponse>) => {
      cleanup();
      resolve(ev.data);
    };
    w.onerror = (ev) => {
      cleanup();
      reject(new Error(ev.message || 'Geometry worker failed'));
    };
    w.postMessage({ ...job, jobId: 1 });
  });
}

export async function generateLunarTerrainBuffersAsync(
  mapId: MapId,
  isSoftwareGl: boolean,
  signal?: AbortSignal
): Promise<LunarTerrainBuffers> {
  const key = `${mapId}|${isSoftwareGl ? 1 : 0}`;
  const cached = lunarCache.get(key);
  if (cached) return cached;

  if (supportsGeoWorker()) {
    try {
      const res = await runWorkerJob({ kind: 'lunarTerrain', mapId, isSoftwareGl }, signal);
      if (res.ok && res.kind === 'lunarTerrain') {
        touchCache(lunarCache, key, res.data);
        return res.data;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }
  }
  const fallback = buildLunarTerrainBuffers(mapId, isSoftwareGl);
  touchCache(lunarCache, key, fallback);
  return fallback;
}

export async function generateMdxFloorBuffersAsync(
  mapId: MapId,
  isLight: boolean,
  signal?: AbortSignal
): Promise<MdxFloorBuffers> {
  const key = `${mapId}|${isLight ? 1 : 0}`;
  const cached = mdxCache.get(key);
  if (cached) return cached;

  if (supportsGeoWorker()) {
    try {
      const res = await runWorkerJob({ kind: 'mdxFloor', mapId, isLight }, signal);
      if (res.ok && res.kind === 'mdxFloor') {
        touchCache(mdxCache, key, res.data);
        return res.data;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }
  }
  const fallback = buildMdxFloorBuffers(mapId, isLight);
  touchCache(mdxCache, key, fallback);
  return fallback;
}
