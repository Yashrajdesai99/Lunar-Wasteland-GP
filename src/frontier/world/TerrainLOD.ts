import { type QualityPreset } from '../core/WorldConfig';

/** Distance-based LOD selection with hysteresis to avoid rapid boundary thrashing. */
export function selectChunkLod(
  distToCamera: number,
  currentLod: number | null,
  preset: QualityPreset
): number {
  const hysteresis = 28;
  const r0 = preset.lod0Radius;
  const r1 = preset.lod1Radius;

  if (currentLod === null) {
    if (distToCamera <= r0) return 0;
    if (distToCamera <= r1) return 1;
    return 2;
  }

  if (currentLod === 0) {
    return distToCamera > r0 + hysteresis ? (distToCamera > r1 + hysteresis ? 2 : 1) : 0;
  }
  if (currentLod === 1) {
    if (distToCamera < r0 - hysteresis) return 0;
    if (distToCamera > r1 + hysteresis) return 2;
    return 1;
  }
  // currentLod === 2
  if (distToCamera < r0 - hysteresis) return 0;
  if (distToCamera < r1 - hysteresis) return 1;
  return 2;
}

export function getSegmentsForLod(lod: number, preset: QualityPreset): number {
  if (lod === 0) return preset.lod0Segments;
  if (lod === 1) return preset.lod1Segments;
  return preset.lod2Segments;
}
