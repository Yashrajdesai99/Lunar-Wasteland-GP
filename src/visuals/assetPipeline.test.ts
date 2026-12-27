import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAdaptiveQualityTier,
  computeLodCrossfade,
  getCappedPixelRatio,
  getLodDistanceScale,
  isAndroidDevice,
} from './assetPipeline';

test('pixel ratio capping protects fill rate on desktop (<=2x) and Android (<=1.5x)', () => {
  assert.equal(getCappedPixelRatio('high', false, 3, false), 2.0);
  assert.equal(getCappedPixelRatio('high', true, 3, false), 1.5);
  assert.equal(getCappedPixelRatio('medium', false, 2, false), 1.4);
  assert.equal(getCappedPixelRatio('medium', true, 2, false), 1.15);
  assert.equal(getCappedPixelRatio('low', false, 2, false), 1);
  assert.equal(getCappedPixelRatio('high', false, 2, true), 1);
  assert.equal(isAndroidDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), true);
  assert.equal(isAndroidDevice('Mozilla/5.0 (X11; Linux x86_64)'), false);
});

test('LOD crossfade transitions smoothly between near and far detail without popping', () => {
  assert.deepEqual(computeLodCrossfade(50, 120, 180), { near: 1, far: 0 });
  assert.deepEqual(computeLodCrossfade(240, 120, 180), { near: 0, far: 1 });
  const mid = computeLodCrossfade(150, 120, 180);
  assert.ok(mid.near > 0.45 && mid.near < 0.55);
  assert.ok(Math.abs(mid.near + mid.far - 1) < 1e-6);
});

test('auto quality tiers target 120 FPS desktop and 60 FPS Android with cooldown hysteresis', () => {
  const desktopStart = { tier: 'high' as const, lastSwitchMs: 0 };
  // Respects cooldown
  assert.equal(computeAdaptiveQualityTier(desktopStart, 45, false, 1000).tier, 'high');
  // Steps down smoothly on desktop when below 84 FPS
  const desktopDrop = computeAdaptiveQualityTier(desktopStart, 72, false, 5000);
  assert.equal(desktopDrop.tier, 'medium');
  // Recovers back up when desktop clears 108 FPS
  assert.equal(computeAdaptiveQualityTier(desktopDrop, 118, false, 10000).tier, 'high');

  // Android holds High comfortably at 58 FPS (target is 60 FPS, NOT 120 FPS!)
  const androidStart = { tier: 'high' as const, lastSwitchMs: 0 };
  assert.equal(computeAdaptiveQualityTier(androidStart, 58, true, 5000).tier, 'high');
  // Drops only when sustained below 48 FPS
  const androidDrop = computeAdaptiveQualityTier(androidStart, 42, true, 5000);
  assert.equal(androidDrop.tier, 'medium');
  assert.ok(getLodDistanceScale('low') < getLodDistanceScale('medium'));
  assert.ok(getLodDistanceScale('medium') < getLodDistanceScale('high'));
});
