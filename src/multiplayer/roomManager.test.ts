import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compactCarState,
  computeClockOffsetMs,
  generateRoomCode,
  getMaxPlayersForMode,
  normalizeRoomCode,
} from './roomManager';
import { NetworkController } from '../opponents/NetworkController';

test('generateRoomCode returns unambiguous 6-char uppercase room codes', () => {
  for (let i = 0; i < 20; i++) {
    const code = generateRoomCode(6);
    assert.equal(code.length, 6);
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  }
});

test('normalizeRoomCode strips spaces/symbols, uppercases, and clamps to 6 chars', () => {
  assert.equal(normalizeRoomCode(' ab-7k 9p2! '), 'AB7K9P');
  assert.equal(normalizeRoomCode('x9'), 'X9');
});

test('getMaxPlayersForMode returns 2 for 1v1 and 7 for 1v6', () => {
  assert.equal(getMaxPlayersForMode('1v1'), 2);
  assert.equal(getMaxPlayersForMode('1v6'), 7);
});

test('computeClockOffsetMs aligns host & guest clocks accurately and rejects outliers', () => {
  // Guest sent at 1000, received at 1080 (RTT 80ms -> midpoint 1040); host reported 1540 => offset +500ms
  const res = computeClockOffsetMs(1000, 1080, 1540);
  assert.ok(res !== null);
  assert.equal(res.rttMs, 80);
  assert.equal(res.offsetMs, 500);
  assert.equal(computeClockOffsetMs(1000, 950, 1000), null); // negative RTT rejected
  assert.equal(computeClockOffsetMs(1000, 6000, 1000), null); // >4s outlier rejected
});

test('compactCarState rounds high-precision floats while preserving gameplay fidelity', () => {
  const packed = compactCarState({
    id: 'p1',
    x: 12.34567,
    y: 1.23456,
    z: -45.6789,
    yaw: 1.570796,
    pitch: -0.041234,
    roll: 0.08888,
    speedKmh: 184.996,
    s: 342.129,
    lap: 2,
    checkpoint: 5,
    progress: 1123.4567,
    boosting: true,
    drifting: false,
    damageStage: 1,
    t: 22.3339,
  });
  assert.equal(packed.x, 12.35);
  assert.equal(packed.y, 1.23);
  assert.equal(packed.z, -45.68);
  assert.equal(packed.yaw, 1.571);
  assert.equal(packed.speedKmh, 185);
  assert.equal(packed.lap, 2);
  assert.equal(packed.boosting, true);
});

test('NetworkController wraps yaw across +/-PI smoothly and interpolates initial packet', () => {
  const net = new NetworkController({ id: 'remote1', name: 'RIVAL', number: '09', color: '#38BDF8' });
  net.reset({ x: 10, y: 0, z: 20 }, 3.1, 20);
  const ctx = {
    raceTime: 1,
    racingActive: true,
    playerProgress: 0,
    playerPosition: { x: 0, y: 0, z: 0 },
    playerId: 'player',
    rivals: [],
  };
  net.ingestSnapshot({
    serverTime: 1.0,
    position: { x: 10, y: 0, z: 20 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    yaw: 3.1,
    pitch: 0,
    roll: 0,
    speed: 100,
    s: 20,
    lap: 1,
    checkpoint: 0,
    progress: 20,
    boosting: false,
    drifting: false,
    damageStage: 0,
  });
  assert.equal(net.getState().position.x, 10);
  // Cross +PI -> -PI boundary (shortest delta is +0.13 rad, NOT -6.15 rad!)
  net.ingestSnapshot({
    serverTime: 1.05,
    position: { x: 10, y: 0, z: 22 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    yaw: -3.05,
    pitch: 0,
    roll: 0,
    speed: 100,
    s: 22,
    lap: 1,
    checkpoint: 0,
    progress: 22,
    boosting: false,
    drifting: false,
    damageStage: 0,
  });
  net.update(0.016, ctx);
  const yawAfter = net.getState().yaw;
  assert.ok(Math.abs(yawAfter) > 3.0, `Expected shortest-arc wrap near +/-PI, got ${yawAfter}`);
});
