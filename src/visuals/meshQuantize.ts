import * as THREE from 'three';

/**
 * Quantizes static BufferGeometry attributes in-place to slash GPU memory bandwidth:
 *  - `normal` Float32Array (12 B/vert) -> normalized Int8Array (3 B/vert, 4x smaller)
 *  - `uv` Float32Array (8 B/vert) -> normalized Uint16Array (4 B/vert, 2x smaller) when all UVs lie in [0, 1]
 * Safely skips InterleavedBufferAttributes, tiled UVs outside [0, 1], and already-quantized arrays.
 * Returns the exact number of bytes saved.
 */
export function quantizeGeometryAttributes(geo: THREE.BufferGeometry): number {
  let bytesSaved = 0;

  const normAttr = geo.attributes.normal;
  if (
    normAttr instanceof THREE.BufferAttribute &&
    normAttr.itemSize === 3 &&
    normAttr.array instanceof Float32Array
  ) {
    const src = normAttr.array;
    const dst = new Int8Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      const clamped = v < -1 ? -1 : v > 1 ? 1 : v;
      dst[i] = Math.round(clamped * 127);
    }
    const oldBytes = src.byteLength;
    geo.setAttribute('normal', new THREE.BufferAttribute(dst, 3, true));
    bytesSaved += oldBytes - dst.byteLength;
  }

  const uvAttr = geo.attributes.uv;
  if (
    uvAttr instanceof THREE.BufferAttribute &&
    uvAttr.itemSize === 2 &&
    uvAttr.array instanceof Float32Array
  ) {
    const src = uvAttr.array;
    let safeUnitRange = true;
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (!Number.isFinite(v) || v < 0 || v > 1) {
        safeUnitRange = false;
        break;
      }
    }
    if (safeUnitRange) {
      const dst = new Uint16Array(src.length);
      for (let i = 0; i < src.length; i++) {
        dst[i] = Math.round(src[i] * 65535);
      }
      const oldBytes = src.byteLength;
      geo.setAttribute('uv', new THREE.BufferAttribute(dst, 2, true));
      bytesSaved += oldBytes - dst.byteLength;
    }
  }

  return bytesSaved;
}
