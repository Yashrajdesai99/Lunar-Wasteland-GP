import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CraterCircuit } from './circuit';
import { PlayerVehiclePhysics, type SolidCollisionOut } from '../vehicle/playerPhysics';
import { PHYSICS_CONSTANTS, type InputState } from '../game/types';

const FULL_THROTTLE: InputState = {
  throttle: 1,
  brake: 0,
  steer: 0,
  drift: false,
  boost: false,
  resetPressed: false,
};

describe('Expanded world terrain, mountain off-roading, and solid colliders', () => {
  it('exposes expanded playable radius and valid unit upward terrainNormalAt everywhere', () => {
    const circuit = new CraterCircuit();
    assert.ok(circuit.worldPlayableRadius >= 15200, `Expected expanded radius >= 15200, got ${circuit.worldPlayableRadius}`);

    for (const [x, z] of [
      [0, -50],
      [3000, -2000],
      [9000, 4000],
      [-10500, -6000],
      [13500, 1000],
    ]) {
      const n = circuit.terrainNormalAt(x, z);
      const len = Math.hypot(n.x, n.y, n.z);
      assert.ok(Math.abs(len - 1) < 1e-3, `Expected unit normal at (${x},${z}), got len=${len}`);
      assert.ok(n.y > 0, `Expected upward normal y > 0 at (${x},${z}), got y=${n.y}`);
    }

    // Outer mountain foothills rise significantly above flat roadbed
    const flatH = circuit.terrainHeightAt(0, -50);
    const foothillH = circuit.terrainHeightAt(circuit.terrainCenterX + 12500, circuit.terrainCenterZ);
    assert.ok(foothillH > flatH + 25, `Expected outer mountains higher than roadbed (${flatH}), got ${foothillH}`);
  });

  it('allows free-roam mountain driving beyond old hardWallClamp while containing at worldRadius', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    physics.offRoadRoam = true;
    physics.worldRadius = 15200;

    // Place car far outside the road shoulder onto open outer terrain slope
    const tx = circuit.terrainCenterX + 9500;
    const tz = circuit.terrainCenterZ;
    const ty = circuit.terrainHeightAt(tx, tz);
    physics.reset({ x: tx, y: ty + 0.1, z: tz }, Math.PI / 2, 0); // heading -X downhill / toward center

    for (let i = 0; i < 40; i++) {
      physics.step(1 / 60, FULL_THROTTLE, true);
    }

    assert.ok(physics.state.offTrack, 'Car outside road corridor must register offTrack');
    const actualGround = circuit.terrainHeightAt(physics.state.pos.x, physics.state.pos.z);
    assert.ok(physics.state.pos.y >= actualGround - 0.15, 'Car must ride on mountain surface without sinking under terrain');

    // Outer worldRadius containment prevents escaping sculpted terrain
    const farX = circuit.terrainCenterX + 16500;
    physics.reset({ x: farX, y: circuit.terrainHeightAt(farX, tz), z: tz }, -Math.PI / 2, 0);
    physics.state.vel.x = 30;
    physics.step(1 / 60, FULL_THROTTLE, true);
    const distAfter = Math.hypot(
      physics.state.pos.x - circuit.terrainCenterX,
      physics.state.pos.z - circuit.terrainCenterZ
    );
    assert.ok(distAfter <= physics.worldRadius + 0.5, `Expected worldRadius clamp <= ${physics.worldRadius}, got ${distAfter}`);
  });

  it('blocks player from entering solid world structures & slides cleanly', () => {
    const circuit = new CraterCircuit();
    const physics = new PlayerVehiclePhysics(circuit);
    physics.offRoadRoam = true;
    const dome = { x: 4200, z: -2000, r: 16 };
    physics.solidResolver = (x, _y, z, radius, out: SolidCollisionOut) => {
      const dx = x - dome.x;
      const dz = z - dome.z;
      const minD = radius + dome.r;
      const d = Math.hypot(dx, dz);
      if (d < minD) {
        out.hit = true;
        out.nx = d > 1e-4 ? dx / d : 1;
        out.nz = d > 1e-4 ? dz / d : 0;
        out.push = minD - d;
        out.kind = 'structure';
        return true;
      }
      out.hit = false;
      return false;
    };

    const startX = dome.x - dome.r - 6;
    const startZ = dome.z;
    physics.reset({ x: startX, y: circuit.terrainHeightAt(startX, startZ), z: startZ }, -Math.PI / 2, 0); // heading +X straight into dome!
    physics.state.vel.x = 38;
    for (let i = 0; i < 60; i++) {
      physics.step(1 / 60, FULL_THROTTLE, true);
    }

    const dAfter = Math.hypot(physics.state.pos.x - dome.x, physics.state.pos.z - dome.z);
    assert.ok(
      dAfter >= dome.r + PHYSICS_CONSTANTS.carRadius - 0.05,
      `Expected car blocked outside solid dome (r=${dome.r}, carR=${PHYSICS_CONSTANTS.carRadius}), got dist=${dAfter}`
    );
  });
});
