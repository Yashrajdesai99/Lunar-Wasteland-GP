import * as THREE from 'three';

let installedTaps = 0;

/**
 * Replaces Three.js r188's built-in 5-tap Vogel-disk PCF shadow filter inside
 * `THREE.ShaderChunk.shadowmap_pars_fragment` with a denser Golden-Angle Vogel disk
 * rotated per pixel via Interleaved Gradient Noise (IGN).
 *
 * - 16-tap on discrete GPUs: silky cinema-grade soft penumbras with zero blocky edges.
 * - 9-tap on integrated GPUs: noticeably softer than stock 5-tap at minimal ALU cost.
 *
 * Safe to call multiple times; no-ops if already installed at the requested tap count
 * or if the upstream shader chunk structure does not match.
 */
export function installUpgradedSoftShadowChunk(taps: 9 | 16 = 16): boolean {
  if (installedTaps === taps) return true;
  if (installedTaps > 0 && installedTaps >= taps) return true;

  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  if (!chunk || !chunk.includes('vogelDiskSample( 4, 5, phi )')) {
    return false;
  }

  const startMarker = 'shadow = (';
  const endMarker = ') * 0.2;';
  const startIdx = chunk.indexOf(startMarker);
  if (startIdx < 0) return false;
  const endIdx = chunk.indexOf(endMarker, startIdx);
  if (endIdx < 0) return false;

  const lines: string[] = [];
  for (let i = 0; i < taps; i++) {
    const suffix = i < taps - 1 ? ' +' : '';
    lines.push(
      `\t\t\t\t\ttexture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( ${i}, ${taps}, phi ) * radius, shadowCoord.z ) )${suffix}`
    );
  }
  const weight = (1 / taps).toFixed(6);
  const replacement =
    `shadow = (\n${lines.join('\n')}\n\t\t\t\t) * ${weight};`;

  const updated =
    chunk.slice(0, startIdx) + replacement + chunk.slice(endIdx + endMarker.length);
  if (updated === chunk) return false;

  THREE.ShaderChunk.shadowmap_pars_fragment = updated;
  installedTaps = taps;
  return true;
}

export function getInstalledSoftShadowTaps(): number {
  return installedTaps > 0 ? installedTaps : 5;
}
