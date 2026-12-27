/// <reference lib="webworker" />
import {
  buildLunarTerrainBuffers,
  buildMdxFloorBuffers,
  type LunarTerrainBufferJob,
  type LunarTerrainBuffers,
  type MdxFloorBufferJob,
  type MdxFloorBuffers,
} from './terrainBuffers';

export type WorkerGeometryJob = (LunarTerrainBufferJob | MdxFloorBufferJob) & { jobId: number };

export type WorkerGeometryResponse =
  | { jobId: number; ok: true; kind: 'lunarTerrain'; data: LunarTerrainBuffers }
  | { jobId: number; ok: true; kind: 'mdxFloor'; data: MdxFloorBuffers }
  | { jobId: number; ok: false; error: string };

self.onmessage = (ev: MessageEvent<WorkerGeometryJob>) => {
  const msg = ev.data;
  try {
    if (msg.kind === 'lunarTerrain') {
      const data = buildLunarTerrainBuffers(msg.mapId, msg.isSoftwareGl);
      const transfer: Transferable[] = [
        data.positions.buffer,
        data.normals.buffer,
        data.uvs.buffer,
        data.indices.buffer,
        data.rawHeights.buffer,
        data.colors.buffer,
        data.terrainData.buffer,
      ];
      self.postMessage(
        { jobId: msg.jobId, ok: true, kind: 'lunarTerrain', data } satisfies WorkerGeometryResponse,
        transfer
      );
    } else {
      const data = buildMdxFloorBuffers(msg.mapId, msg.isLight);
      const transfer: Transferable[] = [
        data.positions.buffer,
        data.normals.buffer,
        data.uvs.buffer,
        data.indices.buffer,
      ];
      self.postMessage(
        { jobId: msg.jobId, ok: true, kind: 'mdxFloor', data } satisfies WorkerGeometryResponse,
        transfer
      );
    }
  } catch (err) {
    self.postMessage({
      jobId: msg.jobId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies WorkerGeometryResponse);
  }
};
