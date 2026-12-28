import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  PLAYER_PAINTS,
  PLAYER_VEHICLES,
  type WorldEnvironment,
} from '../game/types';
import {
  CAR_ENV_UNIFORMS,
  setCarEnvironmentLighting,
  setCarFinishTuning,
  setCarPaintTint,
} from '../vehicle/warCarBuilder';
import {
  VEHICLE_DISPLAY_SPECS,
  WORLD_MUD_PALETTES,
  createCarPbrDetailPack,
} from './carMaterials';

test('createCarPbrDetailPack generates valid repeating rust, mud tire, and flake textures', () => {
  const pack = createCarPbrDetailPack(128);
  try {
    assert.equal(pack.rustAlbedo.colorSpace, THREE.SRGBColorSpace);
    assert.equal(pack.tireMudAlbedo.colorSpace, THREE.SRGBColorSpace);
    assert.equal(pack.rustNormal.colorSpace, THREE.NoColorSpace);
    assert.equal(pack.rustMask.colorSpace, THREE.NoColorSpace);
    assert.equal(pack.tireMudNormal.colorSpace, THREE.NoColorSpace);
    assert.equal(pack.tireMudMask.colorSpace, THREE.NoColorSpace);
    assert.equal(pack.flakeNormal.colorSpace, THREE.NoColorSpace);

    for (const tex of [
      pack.rustAlbedo,
      pack.rustNormal,
      pack.rustMask,
      pack.tireMudAlbedo,
      pack.tireMudNormal,
      pack.tireMudMask,
      pack.flakeNormal,
    ]) {
      assert.equal(tex.wrapS, THREE.RepeatWrapping);
      assert.equal(tex.wrapT, THREE.RepeatWrapping);
      assert.ok(tex.image.width >= 64 && tex.image.height >= 64);
    }

    // Confirm rust mask carries genuine oxide + bare-steel variance (not flat solid fill)
    const rData = pack.rustMask.image.data as Uint8Array;
    let minRust = 255;
    let maxRust = 0;
    for (let i = 0; i < rData.length; i += 4) {
      if (rData[i] < minRust) minRust = rData[i];
      if (rData[i] > maxRust) maxRust = rData[i];
    }
    assert.ok(maxRust - minRust > 150, `Expected strong rust mask contrast, got ${minRust}..${maxRust}`);

    // Confirm mud mask carries genuine dry/wet contrast on tire treads
    const mData = pack.tireMudMask.image.data as Uint8Array;
    let minMud = 255;
    let maxMud = 0;
    let maxWet = 0;
    for (let i = 0; i < mData.length; i += 4) {
      if (mData[i] < minMud) minMud = mData[i];
      if (mData[i] > maxMud) maxMud = mData[i];
      if (mData[i + 1] > maxWet) maxWet = mData[i + 1];
    }
    assert.ok(maxMud - minMud > 140, `Expected strong tire mud coverage variation, got ${minMud}..${maxMud}`);
    assert.ok(maxWet > 80, `Expected damp/wet mud specular regions, got maxWet=${maxWet}`);
  } finally {
    pack.dispose();
  }
});

test('all 5 world environments define distinct mud palettes and sync into CAR_ENV_UNIFORMS', () => {
  const envs: WorldEnvironment[] = ['lunar', 'mars', 'europa', 'mdx', 'frontier'];
  for (const env of envs) {
    assert.ok(WORLD_MUD_PALETTES[env], `Missing mud palette for ${env}`);
    setCarEnvironmentLighting({ preset: env });
    const c = CAR_ENV_UNIFORMS.uCarMudColor.value;
    const expected = WORLD_MUD_PALETTES[env].dryMud;
    assert.ok(Math.abs(c.r - expected[0]) < 1e-4);
    assert.ok(Math.abs(c.g - expected[1]) < 1e-4);
    assert.ok(Math.abs(c.b - expected[2]) < 1e-4);
  }
  // Mars mud must be distinctly warmer/redder than Europa slush
  assert.ok(WORLD_MUD_PALETTES.mars.dryMud[0] > WORLD_MUD_PALETTES.mars.dryMud[2] * 3);
  assert.ok(WORLD_MUD_PALETTES.europa.dryMud[2] > WORLD_MUD_PALETTES.europa.dryMud[0]);
});

test('setCarFinishTuning clamps rust, mud, and clearcoat gloss safely', () => {
  setCarFinishTuning({ rustLevel: 1.8, mudLevel: -0.5, glossLevel: 0.92 });
  assert.equal(CAR_ENV_UNIFORMS.uCarRustLevel.value, 1);
  assert.equal(CAR_ENV_UNIFORMS.uCarMudLevel.value, 0);
  assert.ok(Math.abs(CAR_ENV_UNIFORMS.uCarGlossLevel.value - 0.92) < 1e-4);

  setCarFinishTuning({ rustLevel: Number.NaN, mudLevel: 0.78, glossLevel: 0.86 });
  assert.equal(CAR_ENV_UNIFORMS.uCarRustLevel.value, 0);
  assert.ok(Math.abs(CAR_ENV_UNIFORMS.uCarMudLevel.value - 0.78) < 1e-4);

  setCarPaintTint('#1A4678', 0.86);
  assert.ok(Math.abs(CAR_ENV_UNIFORMS.uCarPaintTintMix.value - 0.86) < 1e-4);
  setCarPaintTint(null, 0);
  assert.equal(CAR_ENV_UNIFORMS.uCarPaintTintMix.value, 0);
});

test('PLAYER_PAINTS keeps backward-compatible ids and VEHICLE_DISPLAY_SPECS covers every car', () => {
  const ids = PLAYER_PAINTS.map((p) => p.id);
  for (const legacy of ['rust', 'bone', 'obsidian'] as const) {
    assert.ok(ids.includes(legacy), `Missing legacy paint id ${legacy}`);
  }
  assert.ok(PLAYER_PAINTS.length >= 6, 'Expected expanded 6-swatch metallic paint palette');
  for (const v of PLAYER_VEHICLES) {
    assert.ok(VEHICLE_DISPLAY_SPECS[v.id], `Missing display specs for vehicle ${v.id}`);
  }
});
