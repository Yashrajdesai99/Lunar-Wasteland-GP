import * as THREE from 'three';
import { AssetManager } from '../core/AssetManager';
import { type QualityPreset, WORLD_CONFIG } from '../core/WorldConfig';
import { sampleBiomeWeights } from './BiomeManager';
import { TerrainMaterials } from './TerrainMaterials';
import { getSharedTerrainSampler, sampleRawElevation } from './TerrainSampler';
import { WorldStreaming, type StreamingCallbacks } from './WorldStreaming';

/**
 * Coordinates the continuous 2×2 km streamed terrain chunks AND the seamless
 * 16×16 km outer horizon mountain range ring so the world extends far into
 * atmospheric haze with zero floating edges or island silhouettes.
 */
export class TerrainSystem {
  public readonly materials: TerrainMaterials;
  public readonly streaming: WorldStreaming;
  private readonly horizonMesh: THREE.Mesh;

  constructor(
    terrainGroup: THREE.Group,
    horizonGroup: THREE.Group,
    debugGroup: THREE.Group,
    assets: AssetManager,
    anisotropy: number,
    preset: QualityPreset,
    callbacks: StreamingCallbacks
  ) {
    this.materials = new TerrainMaterials(assets, anisotropy);
    this.streaming = new WorldStreaming(
      terrainGroup,
      debugGroup,
      this.materials,
      preset,
      callbacks
    );

    this.horizonMesh = this.buildHorizonRing();
    horizonGroup.add(this.horizonMesh);
  }

  /**
   * Builds a seamless square-annulus skirt from ±1024 m out to ±7800 m representing
   * the surrounding mountain ranges & dune seas of the planned 16×16 km world.
   */
  private buildHorizonRing(): THREE.Mesh {
    const innerHalf = WORLD_CONFIG.HALF_PLAYABLE - 14; // overlap slightly under outer chunks to banish any seam
    const outerHalf = WORLD_CONFIG.HORIZON_RADIUS;
    const rings = 18;
    const perSide = 36;
    const ringCount = perSide * 4;
    const verts: number[] = [];
    const norms: number[] = [];
    const uvs: number[] = [];
    const biomeA: number[] = [];
    const biomeB: number[] = [];
    const indices: number[] = [];

    const sampler = getSharedTerrainSampler();
    const ringPoint = (sIdx: number, rFrac: number): [number, number] => {
      const side = Math.floor(sIdx / perSide);
      const t = (sIdx % perSide) / perSide;
      const dist = innerHalf * Math.pow(outerHalf / innerHalf, rFrac);
      const span = t * 2 - 1;
      if (side === 0) return [span * dist, -dist];
      if (side === 1) return [dist, span * dist];
      if (side === 2) return [-span * dist, dist];
      return [-dist, -span * dist];
    };

    for (let r = 0; r <= rings; r++) {
      const rFrac = r / rings;
      for (let s = 0; s < ringCount; s++) {
        const [x, z] = ringPoint(s, rFrac);
        // Inner edge matches exact graded heightfield; outer rings use fast raw mountain elevation
        const y = r === 0 ? sampler.sampleHeight(x, z) - 0.65 : sampleRawElevation(x, z);
        const e = r === 0 ? 1.5 : 18.0;
        const hL = sampleRawElevation(x - e, z);
        const hR = sampleRawElevation(x + e, z);
        const hD = sampleRawElevation(x, z - e);
        const hU = sampleRawElevation(x, z + e);
        const dx = hL - hR;
        const dz = hD - hU;
        const dy = 2 * e;
        const inv = 1 / Math.hypot(dx, dy, dz);

        const b = sampleBiomeWeights(x, z, WORLD_CONFIG.SEED);
        verts.push(x, y, z);
        norms.push(dx * inv, dy * inv, dz * inv);
        uvs.push(s / ringCount, rFrac);
        biomeA.push(b.dunes, b.graveyard, b.canyon, b.refinery);
        biomeB.push(b.salt, 0, 0, 0);
      }
    }

    for (let r = 0; r < rings; r++) {
      const r0 = r * ringCount;
      const r1 = (r + 1) * ringCount;
      for (let s = 0; s < ringCount; s++) {
        const sn = (s + 1) % ringCount;
        const a = r0 + s;
        const b = r0 + sn;
        const c = r1 + s;
        const d = r1 + sn;
        // Upward (+Y) winding for outward-expanding skirt quads
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('aBiomeA', new THREE.Float32BufferAttribute(biomeA, 4));
    geo.setAttribute('aBiomeB', new THREE.Float32BufferAttribute(biomeB, 4));
    geo.setIndex(indices);
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, this.materials.horizonMaterial);
    mesh.name = 'horizon_world_skirt_16km';
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  public dispose(): void {
    this.streaming.dispose();
    this.horizonMesh.geometry.dispose();
  }
}
