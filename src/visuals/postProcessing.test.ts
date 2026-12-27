import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyWastelandGradeRgb,
  POST_PROCESS_DEFAULTS,
  WASTELAND_PALETTE_RGB,
} from './postProcessing';

test('bloom stays subtle with a high HDR threshold so terrain stays sharp', () => {
  assert.ok(POST_PROCESS_DEFAULTS.bloomThreshold >= 1.2, 'Expected bloom threshold >= 1.2');
  assert.ok(POST_PROCESS_DEFAULTS.bloomStrength > 0.1 && POST_PROCESS_DEFAULTS.bloomStrength <= 0.35);
  assert.ok(POST_PROCESS_DEFAULTS.chromaticAberration > 0 && POST_PROCESS_DEFAULTS.chromaticAberration < 0.004);
  assert.ok(POST_PROCESS_DEFAULTS.grainStrength > 0 && POST_PROCESS_DEFAULTS.grainStrength <= 0.05);
  assert.ok(POST_PROCESS_DEFAULTS.vignetteStrength > 0.15 && POST_PROCESS_DEFAULTS.vignetteStrength <= 0.5);
});

test('pitch-black starfield stays obsidian black without lifting into muddy brown', () => {
  const out = applyWastelandGradeRgb({ r: 0, g: 0, b: 0 });
  assert.equal(out.r, 0);
  assert.equal(out.g, 0);
  assert.equal(out.b, 0);
});

test('neutral midtones shift subtly warm toward rust while deep shadows stay grounded', () => {
  const mid = applyWastelandGradeRgb({ r: 0.42, g: 0.42, b: 0.42 });
  assert.ok(mid.r > mid.g && mid.g > mid.b, `Expected warm rust split-tone on mid-grey, got ${JSON.stringify(mid)}`);

  const deep = applyWastelandGradeRgb({ r: 0.12, g: 0.12, b: 0.12 });
  assert.ok(deep.r < 0.15 && deep.g < 0.14 && deep.b < 0.13, `Expected obsidian-anchored shadow, got ${JSON.stringify(deep)}`);
});

test('bright highlights warm toward bone while strong blue Earth pixels stay cool', () => {
  const hi = applyWastelandGradeRgb({ r: 0.86, g: 0.86, b: 0.86 });
  assert.ok(hi.r >= hi.g && hi.g > hi.b, `Expected bone-tinted highlight, got ${JSON.stringify(hi)}`);

  const earthBlue = applyWastelandGradeRgb({ r: 0.14, g: 0.44, b: 0.92 });
  assert.ok(earthBlue.b > earthBlue.g * 1.8 && earthBlue.b > earthBlue.r * 4, `Expected blue Earth preserved, got ${JSON.stringify(earthBlue)}`);
});

test('cadmium yellow accents intensify cleanly', () => {
  const yellow = applyWastelandGradeRgb({ r: 0.78, g: 0.62, b: 0.08 });
  assert.ok(yellow.r > 0.78 && yellow.g > 0.62 && yellow.b <= 0.08);
  assert.ok(WASTELAND_PALETTE_RGB.cadmium.r > WASTELAND_PALETTE_RGB.cadmium.g);
});
