import test from 'node:test';
import assert from 'node:assert/strict';
import { computeHelmetAudioTargets } from './helmetAudio';

const BASE_RACE = {
  dt: 1 / 60,
  active: true,
  racing: true,
  paused: false,
  speedKmh: 145,
  throttle: 1.0,
  boosting: false,
  airborne: false,
  offTrack: false,
  closestRivalDist: 40,
  revengeNearby: false,
  damageStage: 0,
  gearNum: 3,
  finalLap: false,
};

test('airborne lunar vacuum drops engine, supercharger, rattle, drums, and static near silence', () => {
  const ground = computeHelmetAudioTargets(BASE_RACE);
  const air = computeHelmetAudioTargets({ ...BASE_RACE, airborne: true });
  assert.ok(air.engineGain < ground.engineGain * 0.12);
  assert.ok(air.engineCutoffHz < 120);
  assert.ok(air.superchargerGain < ground.superchargerGain * 0.1);
  assert.equal(air.rattleRateHz, 0);
  assert.ok(air.drumGainScale < 0.15);
});

test('metal rattling escalates sharply with damage stage and off-track roughness', () => {
  const clean = computeHelmetAudioTargets({ ...BASE_RACE, damageStage: 0, offTrack: false });
  const wrecked = computeHelmetAudioTargets({ ...BASE_RACE, damageStage: 3, offTrack: true });
  assert.ok(wrecked.rattleRateHz > clean.rattleRateHz * 3);
  assert.ok(wrecked.rattleGain > clean.rattleGain * 3);
});

test('supercharger whine rises on boost and radio static rises near revenge rival', () => {
  const cruise = computeHelmetAudioTargets(BASE_RACE);
  const boost = computeHelmetAudioTargets({ ...BASE_RACE, boosting: true });
  assert.ok(boost.superchargerFreqHz > cruise.superchargerFreqHz + 200);
  assert.ok(boost.superchargerGain > cruise.superchargerGain);

  const close = computeHelmetAudioTargets({ ...BASE_RACE, closestRivalDist: 10, revengeNearby: true });
  assert.ok(close.staticGain > cruise.staticGain + 0.06);
});

test('final lap drives faster, louder war drums than standard racing', () => {
  const normal = computeHelmetAudioTargets(BASE_RACE);
  const finalLap = computeHelmetAudioTargets({ ...BASE_RACE, finalLap: true });
  assert.ok(finalLap.drumBpm > normal.drumBpm);
  assert.ok(finalLap.drumGainScale > normal.drumGainScale);
});

test('supersonic speed raises engine cutoff and supercharger pitch above cruise', () => {
  const cruise = computeHelmetAudioTargets({ ...BASE_RACE, speedKmh: 220, engineRpm: 0.72 });
  const sonic = computeHelmetAudioTargets({ ...BASE_RACE, speedKmh: 420, engineRpm: 0.88, gearNum: 7 });
  assert.ok(sonic.engineCutoffHz > cruise.engineCutoffHz);
  assert.ok(sonic.superchargerFreqHz > cruise.superchargerFreqHz + 150);
  assert.ok(sonic.superchargerGain > cruise.superchargerGain);
});
