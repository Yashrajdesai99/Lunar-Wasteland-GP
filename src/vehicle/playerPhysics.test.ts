import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CraterCircuit } from '../track/circuit';
import { PlayerVehiclePhysics } from './playerPhysics';
import { BOT_PROFILES, DIFFICULTIES, type InputState } from '../game/types';
import { BotController } from '../opponents/BotController';

const FULL_THROTTLE: InputState = {
  throttle: 1,
  brake: 0,
  steer: 0,
  drift: false,
  boost: false,
  resetPressed: false,
};

describe('PlayerVehiclePhysics & BotController anti-stuck hardening', () => {
  it('clamps high-angle wall slam inside hardWallClamp and slides along track', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(120);
    // Point car sharply toward the right canyon wall at high speed
    const yawIntoWall = Math.atan2(-smp.right.x, -smp.right.z);
    physics.reset(
      {
        x: smp.position.x + smp.right.x * (smp.halfWidth + 5),
        y: smp.position.y,
        z: smp.position.z + smp.right.z * (smp.halfWidth + 5),
      },
      yawIntoWall,
      smp.s
    );
    physics.state.vel.x = smp.right.x * 45 + smp.tangent.x * 20;
    physics.state.vel.z = smp.right.z * 45 + smp.tangent.z * 20;

    for (let i = 0; i < 40; i++) {
      physics.step(1 / 60, FULL_THROTTLE, true);
    }

    const q = circuit.querySurface(physics.state.pos.x, physics.state.pos.z);
    assert.ok(
      Math.abs(q.lateralOffset) <= q.hardWallClamp + 0.05,
      `Expected player inside wall clamp (${q.hardWallClamp}), got lateralOffset=${q.lateralOffset}`
    );
    assert.ok(
      Number.isFinite(physics.state.pos.x) && Number.isFinite(physics.state.pos.z),
      'Position must stay finite'
    );
    assert.ok(physics.state.speedMs > 1, 'Player should deflect/slide instead of freezing dead');
  });

  it('escapes recessed Jump trench gap cleanly instead of trapping car underneath', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const gapSample = circuit.samples.find((s) => s.isGap);
    assert.ok(gapSample, 'Circuit should contain at least one Jump gap sample');

    const yaw = Math.atan2(-gapSample.tangent.x, -gapSample.tangent.z);
    const qStart = circuit.querySurface(gapSample.position.x, gapSample.position.z);
    physics.reset(
      {
        x: gapSample.position.x,
        y: qStart.groundY + 0.2,
        z: gapSample.position.z,
      },
      yaw,
      gapSample.s
    );
    // Drop short with low forward velocity right inside the gap pit
    physics.state.vel.x = gapSample.tangent.x * 4;
    physics.state.vel.z = gapSample.tangent.z * 4;
    physics.state.vel.y = -2;

    for (let i = 0; i < 30; i++) {
      physics.step(1 / 60, FULL_THROTTLE, true);
    }

    const qAfter = circuit.querySurface(physics.state.pos.x, physics.state.pos.z);
    assert.ok(physics.state.pos.y >= qAfter.groundY - 0.05, 'Car must never sink below ground surface');
    assert.ok(
      physics.state.speedMs >= 12,
      `Car should escape Jump gap with forward momentum, got speedMs=${physics.state.speedMs}`
    );
  });

  it('triggers automatic anti-stuck watchdog when pinned near barrier under throttle', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(260);
    const yawIntoWall = Math.atan2(-smp.right.x, -smp.right.z);
    const qBase = circuit.querySurface(
      smp.position.x + smp.right.x * 5,
      smp.position.z + smp.right.z * 5
    );
    const edgeLat = qBase.hardWallClamp - 0.35;
    physics.reset(
      {
        x: smp.position.x + smp.right.x * edgeLat,
        y: smp.position.y,
        z: smp.position.z + smp.right.z * edgeLat,
      },
      yawIntoWall,
      smp.s
    );

    // Simulate being pinned stationary against the wall while holding throttle for >1.1s
    for (let i = 0; i < 80; i++) {
      if (physics.state.speedMs < 5) {
        physics.state.vel.x = 0;
        physics.state.vel.z = 0;
      }
      physics.step(1 / 60, FULL_THROTTLE, true);
    }

    const qAfter = circuit.querySurface(physics.state.pos.x, physics.state.pos.z);
    assert.ok(
      physics.state.speedMs >= 8,
      `Expected anti-stuck escape launch speed >= 8 m/s, got ${physics.state.speedMs}`
    );
    assert.ok(
      Math.abs(qAfter.lateralOffset) < qAfter.hardWallClamp - 1.5,
      `Expected car pulled inward away from wall, got lateralOffset=${qAfter.lateralOffset}`
    );
  });

  it('recovers safely from NaN or corrupted velocity spikes', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(100);
    physics.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, 0, smp.s);

    physics.state.pos.x = Number.NaN;
    physics.state.vel.z = Number.POSITIVE_INFINITY;
    physics.step(1 / 60, FULL_THROTTLE, true);

    assert.ok(Number.isFinite(physics.state.pos.x));
    assert.ok(Number.isFinite(physics.state.pos.y));
    assert.ok(Number.isFinite(physics.state.pos.z));
    assert.ok(Number.isFinite(physics.state.vel.x));
    assert.ok(Number.isFinite(physics.state.vel.y));
    assert.ok(Number.isFinite(physics.state.vel.z));
  });

  it('keeps bots clamped, separated via nudgePosition, and recovers bots from NaN', () => {
    const circuit = new CraterCircuit();
    const bot = new BotController(BOT_PROFILES[0], circuit, DIFFICULTIES.pro);
    const smp = circuit.getSampleAtS(180);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    bot.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, yaw, smp.s);

    bot.nudgePosition(smp.right.x * 60, smp.right.z * 60);
    bot.clampToTrack();
    const st = bot.getState();
    const q = circuit.querySurface(st.position.x, st.position.z);
    assert.ok(
      Math.abs(q.lateralOffset) <= q.hardWallClamp + 0.05,
      `Bot must stay clamped inside wall, got lateralOffset=${q.lateralOffset}`
    );

    bot.applyImpact({ x: Number.NaN, y: 0, z: 0 }, 0);
    bot.update(1 / 60, {
      raceTime: 5,
      racingActive: true,
      playerProgress: 0,
      playerPosition: smp.position,
      playerId: 'player',
      rivals: [],
    });
    const st2 = bot.getState();
    assert.ok(Number.isFinite(st2.position.x) && Number.isFinite(st2.position.z));
    assert.ok(Number.isFinite(st2.speedMs));
  });

  it('smooths steering turn-in and grants slingshot mini-turbo on drift release', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(100);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    physics.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, yaw, smp.s);
    physics.state.vel.x = -Math.sin(yaw) * 32;
    physics.state.vel.z = -Math.cos(yaw) * 32;

    // First frame of hard right steer should ramp smoothly, not snap to full lock immediately
    physics.step(1 / 60, { ...FULL_THROTTLE, steer: 1 }, true);
    const firstYawDelta = Math.abs(physics.state.yaw - yaw);
    assert.ok(firstYawDelta > 0 && firstYawDelta < 0.02, `Expected smooth initial turn-in, got ${firstYawDelta}`);

    // Hold handbrake drift to charge drift meter (before hitting outer straightaway barrier)
    const boostBefore = physics.state.boost;
    for (let i = 0; i < 38; i++) {
      physics.step(1 / 60, { ...FULL_THROTTLE, steer: 1, drift: true }, true);
    }
    assert.ok(physics.state.drifting, 'Expected car to be drifting');
    assert.ok(physics.state.boost > boostBefore, 'Expected drift to charge nitro boost');
    assert.ok(physics.state.driftCharge >= 0.65, `Expected driftCharge >= 0.65, got ${physics.state.driftCharge}`);

    // Release drift -> triggers slingshot mini-turbo within the coyote grace window
    let released = false;
    for (let i = 0; i < 30; i++) {
      physics.step(1 / 60, { ...FULL_THROTTLE, steer: 0, drift: false }, true);
      if (physics.state.driftReleasedBoost || physics.state.miniTurboTimer > 0) {
        released = true;
        break;
      }
    }
    assert.ok(released, 'Expected slingshot mini-turbo boost on drift exit');
  });

  it('supports natural brake-to-drift initiation at racing speed', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(140);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    physics.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, yaw, smp.s);
    physics.state.vel.x = -Math.sin(yaw) * 34;
    physics.state.vel.z = -Math.cos(yaw) * 34;

    for (let i = 0; i < 12; i++) {
      physics.step(1 / 60, { throttle: 0.6, brake: 0.8, steer: 1, drift: false, boost: false, resetPressed: false }, true);
    }
    assert.ok(physics.state.drifting, 'Expected brake + steer at speed to initiate drift');
  });

  it('recovers safely without hanging when yaw or tilt is non-finite', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(80);
    physics.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, 0, smp.s);
    physics.state.yaw = Infinity;
    physics.step(1 / 60, FULL_THROTTLE, true);
    assert.ok(Number.isFinite(physics.state.yaw), 'Expected yaw reset to finite');
    physics.state.yaw = -Infinity;
    physics.step(1 / 60, FULL_THROTTLE, true);
    assert.ok(Number.isFinite(physics.state.yaw), 'Expected -Infinity yaw reset to finite');
    physics.state.pitch = Number.NaN;
    physics.step(1 / 60, FULL_THROTTLE, true);
    assert.ok(Number.isFinite(physics.state.pitch), 'Expected NaN pitch reset to finite');
  });

  it('prevents excessive over-jumping on loose-sand berms and steep off-road crests at high speed', () => {
    const circuit = new CraterCircuit(600, 'frontier');
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(220);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    physics.offRoadRoam = false;
    // Simulate hitting a steep raised sand berm/crest at 52 m/s (187 km/h)
    physics.groundSampler = (x, _y, z, out) => {
      out.hit = true;
      out.y = smp.position.y + Math.sin((x + z) * 0.25) * 0.45;
      out.nx = 0;
      out.ny = 0.92;
      out.nz = 0.39;
      out.looseSand = true;
      out.surface = 'sand';
      out.sampleIndex = smp.s > 0 ? 10 : 0;
      return true;
    };
    physics.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, yaw, smp.s);
    physics.state.vel.x = -Math.sin(yaw) * 52;
    physics.state.vel.z = -Math.cos(yaw) * 52;

    let maxVelY = 0;
    for (let i = 0; i < 90; i++) {
      physics.step(1 / 60, FULL_THROTTLE, true);
      if (physics.state.vel.y > maxVelY) maxVelY = physics.state.vel.y;
    }
    assert.ok(
      maxVelY <= 2.5,
      `Expected planted crest vertical velocity <= 2.5 m/s on normal terrain, got ${maxVelY.toFixed(2)}`
    );
    assert.ok(
      physics.state.vel.y <= 10.5,
      `Vertical velocity must stay clamped below extreme launch cap, got ${physics.state.vel.y}`
    );
  });

  it('uses 7-speed gearbox hysteresis to prevent hunting and emits upshiftEvent with bounded engineRpm', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(80);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    physics.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, yaw, smp.s);

    // Accelerate across 68 km/h threshold from standstill
    let sawUpshift = false;
    for (let i = 0; i < 65; i++) {
      physics.step(1 / 60, FULL_THROTTLE, true);
      if (physics.state.upshiftEvent) sawUpshift = true;
      assert.ok(
        physics.state.engineRpm >= 0 && physics.state.engineRpm <= 1,
        `engineRpm out of [0..1]: ${physics.state.engineRpm}`
      );
      if (physics.state.gearNum >= 2 && sawUpshift) break;
    }
    assert.ok(sawUpshift, 'Expected upshiftEvent when accelerating from gear 1 to gear 2');
    assert.equal(physics.state.gearNum, 2);

    // Drop speed to 63 km/h (inside 58..68 hysteresis band) -> must HOLD gear 2, not hunt back to 1
    const spd63 = 63 / 3.6;
    physics.state.vel.x = -Math.sin(yaw) * spd63;
    physics.state.vel.z = -Math.cos(yaw) * spd63;
    physics.step(1 / 60, { ...FULL_THROTTLE, throttle: 0 }, true);
    assert.equal(physics.state.gearNum, 2, 'Expected hysteresis to hold gear 2 at 63 km/h');

    // Drop speed to 53 km/h (below 58 km/h downshift threshold) -> downshifts cleanly to gear 1
    const spd53 = 53 / 3.6;
    physics.state.vel.x = -Math.sin(yaw) * spd53;
    physics.state.vel.z = -Math.cos(yaw) * spd53;
    physics.step(1 / 60, { ...FULL_THROTTLE, throttle: 0 }, true);
    assert.equal(physics.state.gearNum, 1, 'Expected downshift to gear 1 below 58 km/h');
    assert.equal(physics.state.downshiftEvent, true, 'Expected downshiftEvent on 2->1 transition');

    // Verify 7th gear & supersonic sonicBoomEvent at high speed
    const spd415 = 415 / 3.6;
    physics.state.vel.x = -Math.sin(yaw) * spd415;
    physics.state.vel.z = -Math.cos(yaw) * spd415;
    physics.state.boost = 100;
    physics.step(1 / 60, { ...FULL_THROTTLE, boost: true }, true);
    assert.equal(physics.state.gearNum, 7, 'Expected 7th gear above 404 km/h');
    assert.equal(physics.state.supersonic, true, 'Expected supersonic flag >= 380 km/h');
    assert.equal(physics.state.sonicBoomEvent, true, 'Expected sonicBoomEvent on sound-barrier break');
    assert.ok(physics.state.machLevel >= 1.0, `Expected machLevel >= 1.0, got ${physics.state.machLevel}`);
  });

  it('supports manual Q/E shifting with PERFECT SHIFT surge bonus', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(80);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    physics.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, yaw, smp.s);
    physics.setAutoGear(false);
    physics.state.gearNum = 2;
    physics.state.gear = '2';
    physics.state.engineRpm = 0.88;
    const spd115 = 115 / 3.6;
    physics.state.vel.x = -Math.sin(yaw) * spd115;
    physics.state.vel.z = -Math.cos(yaw) * spd115;
    const boostBefore = physics.state.boost;

    physics.requestShiftUp();
    physics.step(1 / 60, FULL_THROTTLE, true);
    assert.equal(physics.state.gearNum, 3);
    assert.equal(physics.state.perfectShiftEvent, true);
    assert.ok(physics.state.boost > boostBefore, 'Expected PERFECT SHIFT to award nitro boost');

    physics.requestShiftDown();
    physics.step(1 / 60, { ...FULL_THROTTLE, throttle: 0 }, true);
    assert.equal(physics.state.gearNum, 2);
    assert.equal(physics.state.downshiftEvent, true);
  });

  it('emits sequential driftTierUp signals once per tier while power sliding', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(100);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    physics.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, yaw, smp.s);
    physics.state.vel.x = -Math.sin(yaw) * 32;
    physics.state.vel.z = -Math.cos(yaw) * 32;

    const tiers: number[] = [];
    for (let i = 0; i < 65; i++) {
      physics.step(1 / 60, { ...FULL_THROTTLE, steer: 1, drift: true }, true);
      if (physics.state.driftTierUp > 0) tiers.push(physics.state.driftTierUp);
    }
    assert.deepEqual(tiers, [1, 2], `Expected driftTierUp [1, 2] once each, got ${JSON.stringify(tiers)}`);
  });

  it('trims airborne pitch attitude with throttle/brake and triggers curb rumble on track edges', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    const smp = circuit.getSampleAtS(120);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);

    // Mid-air W vs S pitch trim check (lift car well above track surface)
    physics.reset({ x: smp.position.x, y: smp.position.y + 8, z: smp.position.z }, yaw, smp.s);
    physics.state.airborne = true;
    physics.state.airTime = 0.2;
    physics.state.vel.x = -Math.sin(yaw) * 28;
    physics.state.vel.z = -Math.cos(yaw) * 28;
    physics.state.vel.y = 2;
    for (let i = 0; i < 20; i++) {
      physics.step(1 / 60, { ...FULL_THROTTLE, throttle: 1, brake: 0 }, true);
    }
    const noseDownOffset = physics.state.airPitchOffset;
    assert.ok(noseDownOffset < -0.05, `Expected W to trim nose down (< -0.05), got ${noseDownOffset}`);

    physics.reset({ x: smp.position.x, y: smp.position.y + 8, z: smp.position.z }, yaw, smp.s);
    physics.state.airborne = true;
    physics.state.airTime = 0.2;
    physics.state.vel.x = -Math.sin(yaw) * 28;
    physics.state.vel.z = -Math.cos(yaw) * 28;
    physics.state.vel.y = 2;
    for (let i = 0; i < 20; i++) {
      physics.step(1 / 60, { ...FULL_THROTTLE, throttle: 0, brake: 1 }, true);
    }
    const noseUpOffset = physics.state.airPitchOffset;
    assert.ok(noseUpOffset > 0.05, `Expected S to trim nose up (> 0.05), got ${noseUpOffset}`);

    // Curb rumble strip check right along road edge at speed
    const qEdge = circuit.querySurface(smp.position.x, smp.position.z);
    const edgeLat = qEdge.halfWidth - 0.5;
    physics.reset(
      {
        x: smp.position.x + smp.right.x * edgeLat,
        y: smp.position.y,
        z: smp.position.z + smp.right.z * edgeLat,
      },
      yaw,
      smp.s
    );
    physics.state.vel.x = -Math.sin(yaw) * 28;
    physics.state.vel.z = -Math.cos(yaw) * 28;
    physics.step(1 / 60, FULL_THROTTLE, true);
    assert.ok(physics.state.curbRumble > 0.5, `Expected curbRumble > 0.5 on edge, got ${physics.state.curbRumble}`);
  });
});
