import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/WorldConfig';
import { type ChunkResult } from './TerrainWorker';

export class TerrainChunk {
  public readonly cx: number;
  public readonly cz: number;
  public readonly key: string;
  public readonly centerX: number;
  public readonly centerZ: number;
  public readonly mesh: THREE.Mesh;
  public lod: number;
  public segments: number;
  public minY = 0;
  public maxY = 0;
  public boundaryLine: THREE.LineSegments | null = null;
  private disposed = false;

  constructor(
    cx: number,
    cz: number,
    data: ChunkResult,
    material: THREE.MeshStandardMaterial
  ) {
    this.cx = cx;
    this.cz = cz;
    this.key = `${cx},${cz}`;
    this.centerX = -WORLD_CONFIG.HALF_PLAYABLE + (cx + 0.5) * WORLD_CONFIG.CHUNK_SIZE;
    this.centerZ = -WORLD_CONFIG.HALF_PLAYABLE + (cz + 0.5) * WORLD_CONFIG.CHUNK_SIZE;
    this.lod = data.lod;
    this.segments = data.segments;

    const geo = TerrainChunk.buildGeometry(data);
    this.minY = data.minY;
    this.maxY = data.maxY;

    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.position.set(this.centerX, 0, this.centerZ);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = data.lod === 0 && (data.maxY - data.minY > 18);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
    this.mesh.name = `terrain_chunk_${cx}_${cz}`;
  }

  private static buildGeometry(data: ChunkResult): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
    geo.setAttribute('aBiomeA', new THREE.BufferAttribute(data.biomeA, 4));
    geo.setAttribute('aBiomeB', new THREE.BufferAttribute(data.biomeB, 4));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }

  public updateGeometry(data: ChunkResult, material: THREE.MeshStandardMaterial): void {
    if (this.disposed) return;
    const oldGeo = this.mesh.geometry;
    this.mesh.geometry = TerrainChunk.buildGeometry(data);
    this.mesh.material = material;
    this.lod = data.lod;
    this.segments = data.segments;
    this.minY = data.minY;
    this.maxY = data.maxY;
    this.mesh.castShadow = data.lod === 0 && data.maxY - data.minY > 18;
    oldGeo.dispose();
  }

  public createBoundaryHelper(): THREE.LineSegments {
    if (this.boundaryLine) return this.boundaryLine;
    const half = WORLD_CONFIG.CHUNK_SIZE * 0.5;
    const y0 = Math.max(0, this.minY) + 0.5;
    const y1 = Math.max(y0 + 28, this.maxY + 6);
    const pts = new Float32Array([
      -half, y0, -half,  half, y0, -half,
       half, y0, -half,  half, y0,  half,
       half, y0,  half, -half, y0,  half,
      -half, y0,  half, -half, y0, -half,
      -half, y1, -half,  half, y1, -half,
       half, y1, -half,  half, y1,  half,
       half, y1,  half, -half, y1,  half,
      -half, y1,  half, -half, y1, -half,
      -half, y0, -half, -half, y1, -half,
       half, y0, -half,  half, y1, -half,
       half, y0,  half,  half, y1,  half,
      -half, y0,  half, -half, y1,  half,
    ]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const mat = new THREE.LineBasicMaterial({ color: 0xd97a36, transparent: true, opacity: 0.55 });
    const lines = new THREE.LineSegments(geo, mat);
    lines.position.set(this.centerX, 0, this.centerZ);
    lines.visible = false;
    this.boundaryLine = lines;
    return lines;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.geometry.dispose();
    if (this.boundaryLine) {
      this.boundaryLine.geometry.dispose();
      (this.boundaryLine.material as THREE.Material).dispose();
      this.boundaryLine = null;
    }
  }
}
