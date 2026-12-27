import type * as THREE from 'three';

const RAY_TAPS = [0.16, 0.30, 0.44, 0.58, 0.72, 0.86] as const;

/**
 * Zero-GC deterministic terrain/crater-ridge horizon occlusion culler.
 * Performs a 6-tap line-of-sight march from camera to target bounding-sphere top
 * using a fast height sampler (ideally a pre-baked O(1) bilinear terrain grid).
 * Conservative bias prevents premature pops along crater crests or tall shadows.
 */
export class TerrainOcclusionCuller {
  private readonly sampleHeight: (x: number, z: number) => number;
  private readonly bias: number;
  private readonly minDistSq: number;

  constructor(
    sampleHeight: (x: number, z: number) => number,
    bias = 2.0,
    minDist = 42.0
  ) {
    this.sampleHeight = sampleHeight;
    this.bias = bias;
    this.minDistSq = minDist * minDist;
  }

  public isOccluded(
    cx: number,
    cy: number,
    cz: number,
    tx: number,
    ty: number,
    tz: number,
    radius: number
  ): boolean {
    const dx = tx - cx;
    const dy = ty - cy;
    const dz = tz - cz;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq < this.minDistSq) return false;

    const targetTopY = ty + radius;
    const dyTop = targetTopY - cy;
    const bias = this.bias;
    const sampleH = this.sampleHeight;

    for (let i = 0; i < RAY_TAPS.length; i++) {
      const t = RAY_TAPS[i];
      const rx = cx + dx * t;
      const rz = cz + dz * t;
      const rayY = cy + dyTop * t;
      if (sampleH(rx, rz) > rayY + bias) {
        return true;
      }
    }
    return false;
  }

  public isPointOccluded(
    camPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    radius: number
  ): boolean {
    return this.isOccluded(
      camPos.x,
      camPos.y,
      camPos.z,
      targetPos.x,
      targetPos.y,
      targetPos.z,
      radius
    );
  }
}
