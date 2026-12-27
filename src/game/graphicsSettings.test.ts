import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GRAPHICS_PRESETS,
  QUALITY_TIERS,
  getPresetGraphics,
  matchGraphicsPreset,
} from './types';
import {
  getCappedPixelRatio,
  getDrawDistanceScale,
  getDustEmitInterval,
  getLodDistanceScale,
  getParticleDensityScale,
} from '../visuals/assetPipeline';
import {
  isIntegratedRendererName,
  isSoftwareRendererName,
} from '../engine/rendererFactory';

test('all 6 AAA quality presets exist and scale monotonically', () => {
  assert.deepEqual([...QUALITY_TIERS], ['smooth', 'low', 'medium', 'high', 'ultra', 'extreme']);

  for (let i = 1; i < QUALITY_TIERS.length; i++) {
    const prev = GRAPHICS_PRESETS[QUALITY_TIERS[i - 1]];
    const curr = GRAPHICS_PRESETS[QUALITY_TIERS[i]];
    assert.ok(
      curr.resolutionScale >= prev.resolutionScale,
      `Expected ${QUALITY_TIERS[i]} resolutionScale >= ${QUALITY_TIERS[i - 1]}`
    );
    assert.ok(
      getDrawDistanceScale(curr.drawDistance) >= getDrawDistanceScale(prev.drawDistance),
      `Expected ${QUALITY_TIERS[i]} drawDistance >= ${QUALITY_TIERS[i - 1]}`
    );
    assert.ok(
      getParticleDensityScale(curr.particleQuality) >= getParticleDensityScale(prev.particleQuality),
      `Expected ${QUALITY_TIERS[i]} particleDensity >= ${QUALITY_TIERS[i - 1]}`
    );
    assert.ok(
      getLodDistanceScale(QUALITY_TIERS[i]) > getLodDistanceScale(QUALITY_TIERS[i - 1]),
      `Expected ${QUALITY_TIERS[i]} LOD scale > ${QUALITY_TIERS[i - 1]}`
    );
  }
});

test('matchGraphicsPreset matches every preset and switches to custom on overrides', () => {
  for (const tier of QUALITY_TIERS) {
    const preset = getPresetGraphics(tier);
    assert.equal(matchGraphicsPreset(preset), tier);

    // Changing FPS cap, FPS counter, or Frame Boost keeps the matched preset label
    assert.equal(
      matchGraphicsPreset({ ...preset, showFps: !preset.showFps, fpsCap: 60, frameBoost: 'turbo' }),
      tier
    );

    // Toggling a rendering feature flips preset to custom
    assert.equal(
      matchGraphicsPreset({ ...preset, ambientOcclusion: !preset.ambientOcclusion }),
      'custom'
    );
  }
});

test('smooth/low/ultra/extreme pixel ratio and particle helpers behave accurately', () => {
  assert.equal(getCappedPixelRatio('smooth', false, 2, false), 0.75);
  assert.equal(getCappedPixelRatio('smooth', false, 1.5, false, 0.7), 0.7);
  assert.equal(getCappedPixelRatio('smooth', false, 2, false, 0.7), 0.7);
  assert.equal(getCappedPixelRatio('low', false, 2, false, 0.85), 0.85);
  assert.equal(getCappedPixelRatio('ultra', false, 3, false), 2.25);
  assert.equal(getCappedPixelRatio('extreme', false, 3, false), 2.5);
  assert.equal(getCappedPixelRatio('high', false, 2, false, 0.5), 1.0);
  assert.equal(getCappedPixelRatio('high', false, 2, false, 1.5), 2.5);
  assert.equal(getParticleDensityScale('off'), 0);
  assert.equal(getDustEmitInterval('off'), Infinity);
  assert.ok(getDustEmitInterval('extreme') < getDustEmitInterval('high'));
});

test('integrated and software GPU detection routes AUTO safely to SMOOTH', () => {
  assert.equal(isIntegratedRendererName('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0)'), true);
  assert.equal(isIntegratedRendererName('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)'), true);
  assert.equal(isIntegratedRendererName('ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)'), true);
  assert.equal(isIntegratedRendererName('AMD Radeon Vega 8 Graphics'), true);
  assert.equal(isIntegratedRendererName('Adreno (TM) 740'), true);
  assert.equal(isIntegratedRendererName('Mali-G715'), true);
  assert.equal(isIntegratedRendererName('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)'), false);
  assert.equal(isIntegratedRendererName('AMD Radeon RX 7800 XT'), false);
  assert.equal(isIntegratedRendererName('ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11)'), false);
  assert.equal(isSoftwareRendererName('Google SwiftShader'), true);
  assert.equal(isSoftwareRendererName('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)'), false);
});
