import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorldEnvironment } from '../game/types';
import { sampleHdriSkyRadiance } from './hdriSky';
import {
  evaluateSubsurfaceScalar,
  getSoftShadowParams,
  getWorldSssProfile,
} from './subsurfaceScattering';
import { getInstalledSoftShadowTaps, installUpgradedSoftShadowChunk } from './softShadows';
import * as THREE from 'three';

function dirToEquirectUv(x: number, y: number, z: number): [number, number] {
  const len = Math.hypot(x, y, z);
  const nx = x / len;
  const ny = y / len;
  const nz = z / len;
  const u = Math.atan2(nz, nx) / (Math.PI * 2) + 0.5;
  const v = Math.asin(Math.max(-1, Math.min(1, ny))) / Math.PI + 0.5;
  return [u, v];
}

test('all 5 world HDRI skies produce finite non-negative linear HDR radiance', () => {
  const envs: WorldEnvironment[] = ['lunar', 'mars', 'europa', 'mdx', 'frontier'];
  const sun = { x: 210, y: 50, z: -145 };
  const rgb: [number, number, number] = [0, 0, 0];

  for (const environment of envs) {
    for (const mode of ['environment', 'background'] as const) {
      let maxVal = 0;
      for (let yi = 0; yi < 12; yi++) {
        const v = (yi + 0.5) / 12;
        for (let xi = 0; xi < 24; xi++) {
          const u = (xi + 0.5) / 24;
          sampleHdriSkyRadiance(u, v, { environment, sunDir: sun, mode }, rgb);
          for (let c = 0; c < 3; c++) {
            assert.ok(Number.isFinite(rgb[c]), `NaN/Inf in ${environment}/${mode}`);
            assert.ok(rgb[c] >= 0, `Negative radiance in ${environment}/${mode}`);
            if (rgb[c] > maxVal) maxVal = rgb[c];
          }
        }
      }
      assert.ok(maxVal > 0, `Expected non-zero sky radiance for ${environment}/${mode}`);
    }
  }
});

test('lunar HDRI keeps zenith obsidian black while packing blazing sun & sapphire Earthshine in env', () => {
  const sun = { x: 210, y: 50, z: -145 };
  const earth = { x: -0.678, y: 0.332, z: 0.656 };
  const rgb: [number, number, number] = [0, 0, 0];

  // Zenith background must remain obsidian black
  sampleHdriSkyRadiance(0.5, 0.99, { environment: 'lunar', sunDir: sun, earthDir: earth, mode: 'background' }, rgb);
  assert.ok(rgb[0] < 0.01 && rgb[1] < 0.01 && rgb[2] < 0.01, `Lunar zenith too bright: ${rgb}`);

  // Environment map sun disc must reach HDR peak > 15
  const [su, sv] = dirToEquirectUv(sun.x, sun.y, sun.z);
  sampleHdriSkyRadiance(su, sv, { environment: 'lunar', sunDir: sun, earthDir: earth, mode: 'environment' }, rgb);
  assert.ok(rgb[0] > 15 && rgb[1] > 12, `Expected HDR lunar sun peak, got ${rgb}`);

  // Environment map Earthshine lobe must be strongly sapphire blue
  const [eu, ev] = dirToEquirectUv(earth.x, earth.y, earth.z);
  sampleHdriSkyRadiance(eu, ev, { environment: 'lunar', sunDir: sun, earthDir: earth, mode: 'environment' }, rgb);
  assert.ok(rgb[2] > rgb[0] * 3 && rgb[2] > 1.5, `Expected sapphire Earthshine IBL, got ${rgb}`);
});

test('atmospheric HDRI skies (mars, europa, mdx, frontier) produce physically distinct peaks', () => {
  const sun = { x: 180, y: 70, z: -120 };
  const [su, sv] = dirToEquirectUv(sun.x, sun.y, sun.z);
  const rgb: [number, number, number] = [0, 0, 0];

  for (const environment of ['mars', 'europa', 'mdx', 'frontier'] as const) {
    sampleHdriSkyRadiance(su, sv, { environment, sunDir: sun, mode: 'environment' }, rgb);
    assert.ok(Math.max(rgb[0], rgb[1], rgb[2]) > 12, `Expected HDR solar peak on ${environment}, got ${rgb}`);
  }

  // MDX & Frontier zenith should be visibly cerulean blue (B > R)
  for (const environment of ['mdx', 'frontier'] as const) {
    sampleHdriSkyRadiance(0.5, 0.96, { environment, sunDir: sun, mode: 'background' }, rgb);
    assert.ok(rgb[2] > rgb[0] * 1.5, `Expected blue zenith on ${environment}, got ${rgb}`);
  }
});

test('subsurface scattering profiles favor backlit translucency and strongest scatter on Europa ice', () => {
  const europa = getWorldSssProfile('europa');
  const lunar = getWorldSssProfile('lunar');
  assert.ok(europa.intensity > lunar.intensity, 'Europa glacier ice should scatter more than lunar regolith');
  assert.ok(europa.tintRgb[2] > europa.tintRgb[0], 'Europa SSS tint should be cool cyan-blue');

  const backlit = evaluateSubsurfaceScalar(-0.2, 0.95, 0.85, europa);
  const frontlit = evaluateSubsurfaceScalar(0.85, 0.0, 0.85, europa);
  const zeroThick = evaluateSubsurfaceScalar(-0.2, 0.95, 0.0, europa);
  assert.ok(backlit > frontlit * 4, `Expected strong backlit SSS lobe, got back=${backlit} front=${frontlit}`);
  assert.equal(zeroThick, 0);
});

test('soft shadow params soften penumbras above legacy hard shadows and keep lunar tighter than desert', () => {
  const lunarHigh = getSoftShadowParams('lunar', 'high', false, false);
  const mdxHigh = getSoftShadowParams('mdx', 'high', false, false);
  const mdxIgpu = getSoftShadowParams('mdx', 'medium', true, false);

  assert.ok(lunarHigh.singleRadius >= 2.0, `Expected soft lunar radius, got ${lunarHigh.singleRadius}`);
  assert.ok(mdxHigh.singleRadius > lunarHigh.singleRadius, 'Atmospheric MDX shadows should be softer than vacuum lunar shadows');
  assert.ok(lunarHigh.cascadeRadii[3] > lunarHigh.cascadeRadii[0], 'Far CSM cascades should be softer than near cascade');
  assert.equal(mdxHigh.cascadeMapSize, 2048);
  assert.equal(mdxIgpu.singleMapSize, 768);
});

test('upgraded 16-tap Vogel-disk soft shadow shader patch installs cleanly into Three.js r188', () => {
  const ok = installUpgradedSoftShadowChunk(16);
  assert.equal(ok, true, 'Expected shadowmap_pars_fragment patch to succeed');
  assert.equal(getInstalledSoftShadowTaps(), 16);
  assert.ok(THREE.ShaderChunk.shadowmap_pars_fragment.includes('vogelDiskSample( 15, 16, phi )'));
  assert.ok(THREE.ShaderChunk.shadowmap_pars_fragment.includes('* 0.062500;'));
  // Calling again is idempotent
  assert.equal(installUpgradedSoftShadowChunk(16), true);
});

test('dual-lobe chromatic SSS profiles differentiate thin rim vs deep absorption tints', () => {
  const europa = getWorldSssProfile('europa');
  const mars = getWorldSssProfile('mars');
  assert.ok(europa.glintStrength > mars.glintStrength, 'Europa ice should sparkle more than Martian regolith');
  assert.ok(europa.deepTintRgb[2] > europa.deepTintRgb[0], 'Europa deep Beer-Lambert tint should absorb toward blue');
  assert.ok(mars.deepTintRgb[0] > mars.deepTintRgb[2], 'Mars deep Beer-Lambert tint should absorb toward red-oxide');
});
