import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CraterCircuit } from '../track/circuit';
import {
  createHeightGridGroundQuery,
  createRoadRibbonGroundQuery,
  createWorldGroundSampler,
  type GroundHitOut,
} from '../track/meshRaycaster';
import {
  DEFAULT_VEHICLE_COLLIDER,
  LOOSE_SAND_PHYSICS,
  PlayerVehiclePhysics,
} from './playerPhysics';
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

function makeEmptyHit(): GroundHitOut {
  return {
    hit: false,
    y: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    looseSand: false,
    surface: 'road',
    sampleIndex: 0,
  };
}

describe('meshRaycaster & 4-wheel loose-sand suspension physics', () => {
  it('height grid raycaster matches THREE.Raycaster on exact rendered PlaneGeometry triangles', () => {
    const span = 120;
    const segs = 12;
    const geo = new THREE.PlaneGeometry(span, span, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const heights = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = Math.sin(x * 0.09) * 3.5 + Math.cos(z * 0.07) * 2.8 + (x + z) * 0.04;
      pos.setY(i, h);
      heights[i] = h;
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    mesh.updateMatrixWorld(true);

    const gridQuery = createHeightGridGroundQuery({
      minX: -span * 0.5,
      minZ: -span * 0.5,
      span,
      segs,
      heights,
      steepRockNy: 0.72,
    });
    const threeRay = new THREE.Raycaster();
    const out = makeEmptyHit();

    for (const [x, z] of [
      [-41.2, -18.7],
      [-5.3, 12.1],
      [0.1, 0.2],
      [23.8, -33.4],
      [49.5, 44.2],
    ]) {
      assert.equal(gridQuery(x, 50, z, out), true);
      threeRay.set(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0));
      const hits = threeRay.intersectObject(mesh);
      assert.ok(hits.length > 0, `THREE.Raycaster missed at (${x},${z})`);
      assert.ok(
        Math.abs(out.y - hits[0].point.y) < 1e-3,
        `Height mismatch at (${x},${z}): grid=${out.y}, three=${hits[0].point.y}`
      );
      if (hits[0].face) {
        const fn = hits[0].face.normal;
        const sign = fn.y < 0 ? -1 : 1;
        assert.ok(Math.abs(out.nx - fn.x * sign) < 1e-2);
        assert.ok(Math.abs(out.ny - fn.y * sign) < 1e-2);
        assert.ok(Math.abs(out.nz - fn.z * sign) < 1e-2);
      }
    }
  });

  it('road ribbon raycaster rides cleanly atop road crown and raised loose-sand berms', () => {
    const circuit = new CraterCircuit(480, 'crater_circuit');
    const n = circuit.samples.length;
    const cols = 9;
    const roadVerts = new Float32Array((n + 1) * cols * 3);
    for (let i = 0; i <= n; i++) {
      const idx = i % n;
      const smp = circuit.samples[idx];
      const hw = smp.halfWidth;
      const sinB = Math.sin(smp.bankAngle);
      const profile: Array<[number, number]> = [
        [-(hw + 5.8), -2.2],
        [-(hw + 2.35), 0.78],
        [-(hw * 0.88), 0.08],
        [-(hw * 0.46), -0.02],
        [0, 0.09],
        [hw * 0.46, -0.02],
        [hw * 0.88, 0.08],
        [hw + 2.35, 0.78],
        [hw + 5.8, -2.2],
      ];
      for (let c = 0; c < cols; c++) {
        const [lat, dy] = profile[c];
        const v3 = (i * cols + c) * 3;
        roadVerts[v3] = smp.position.x + smp.right.x * lat;
        roadVerts[v3 + 1] = smp.position.y + sinB * Math.max(-hw, Math.min(hw, lat)) + 0.05 + dy;
        roadVerts[v3 + 2] = smp.position.z + smp.right.z * lat;
      }
    }

    const roadQuery = createRoadRibbonGroundQuery({
      circuit,
      positions: roadVerts,
      ringCount: n,
      cols,
      closedSeamRepeated: true,
      drivableColStart: 2,
      drivableColEnd: 6,
      skipGapRings: true,
    });
    const combined = createWorldGroundSampler({ circuit, roadSampler: roadQuery });

    const physics = new PlayerVehiclePhysics(circuit);
    physics.groundSampler = combined;

    // Place on straightaway centerline -> must ride on top of +0.14m crown with tiny road sinkage
    const smp = circuit.getSampleAtS(60);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    physics.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, yaw, smp.s);
    physics.step(1 / 60, FULL_THROTTLE, false);

    assert.ok(
      physics.state.groundY > smp.position.y + 0.11,
      `Expected crown groundY > ${smp.position.y + 0.11}, got ${physics.state.groundY}`
    );
    assert.ok(
      physics.state.tireSinkage <= 0.015,
      `Expected minimal sinkage on packed road, got ${physics.state.tireSinkage}`
    );
    // At lat=0 the center crown rises ~0.022m above the wheel tracks (±1.5m), so wheel plane stays within ~0.035m
    assert.ok(
      physics.state.pos.y >= physics.state.groundY - 0.04,
      `Car sank below road crown: posY=${physics.state.pos.y}, groundY=${physics.state.groundY}`
    );

    // Move onto loose sand berm edge -> must ride on top of raised berm with realistic sinkage & zero clipping!
    const edgeLat = smp.halfWidth + 1.1;
    physics.reset(
      {
        x: smp.position.x + smp.right.x * edgeLat,
        y: smp.position.y + 0.5,
        z: smp.position.z + smp.right.z * edgeLat,
      },
      yaw,
      smp.s
    );
    physics.step(1 / 60, FULL_THROTTLE, true);
    assert.ok(
      physics.state.sandFactor >= 0.5,
      `Expected loose sand contact on berm, got sandFactor=${physics.state.sandFactor}`
    );
    assert.ok(
      physics.state.tireSinkage >= 0.025 &&
        physics.state.tireSinkage <= LOOSE_SAND_PHYSICS.maxSandSinkage + 1e-4,
      `Expected realistic sand sinkage in [0.025..${LOOSE_SAND_PHYSICS.maxSandSinkage}], got ${physics.state.tireSinkage}`
    );
    assert.ok(
      physics.state.pos.y + DEFAULT_VEHICLE_COLLIDER.restChassisClearance >
        physics.state.groundY + DEFAULT_VEHICLE_COLLIDER.minGroundClearance * 0.5,
      'Chassis belly must retain clear ground clearance above loose sand berm'
    );
  });

  it('chassis clearance collider lifts car cleanly over sharp sand humps without belly clipping', () => {
    const circuit = new CraterCircuit(480, 'crater_circuit');
    const smp = circuit.getSampleAtS(80);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    const baseY = smp.position.y;
    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    // Place sharp 0.48m sand hump directly beneath the center belly collider probe (bellyZ = -0.15)
    const humpX = smp.position.x - fwdX * DEFAULT_VEHICLE_COLLIDER.bellyZ;
    const humpZ = smp.position.z - fwdZ * DEFAULT_VEHICLE_COLLIDER.bellyZ;

    const physics = new PlayerVehiclePhysics(circuit);
    const sampleHump = (x: number, z: number): number => {
      const dist = Math.hypot(x - humpX, z - humpZ);
      return baseY + (dist < 1.1 ? 0.48 * (1 - dist / 1.1) : 0);
    };
    physics.groundSampler = (x, _y, z, out) => {
      out.hit = true;
      out.y = sampleHump(x, z);
      out.nx = 0;
      out.ny = 1;
      out.nz = 0;
      out.looseSand = true;
      out.surface = 'sand';
      out.sampleIndex = 0;
      return true;
    };

    physics.reset({ x: smp.position.x, y: baseY, z: smp.position.z }, yaw, smp.s);
    physics.step(1 / 60, { ...FULL_THROTTLE, throttle: 0 }, false);

    const bellyBottomY = physics.state.pos.y + DEFAULT_VEHICLE_COLLIDER.restChassisClearance;
    const humpAtBelly = sampleHump(
      physics.state.pos.x - fwdX * DEFAULT_VEHICLE_COLLIDER.bellyZ,
      physics.state.pos.z - fwdZ * DEFAULT_VEHICLE_COLLIDER.bellyZ
    );
    assert.ok(
      bellyBottomY >= humpAtBelly + DEFAULT_VEHICLE_COLLIDER.minGroundClearance - 0.005,
      `Chassis belly clipped sand hump! bellyY=${bellyBottomY}, humpY=${humpAtBelly}`
    );

    // Verify front bumper skid collider also lifts the nose clear of a sharp dune lip at frontBumperZ
    const bumpX = smp.position.x - fwdX * DEFAULT_VEHICLE_COLLIDER.frontBumperZ;
    const bumpZ = smp.position.z - fwdZ * DEFAULT_VEHICLE_COLLIDER.frontBumperZ;
    const sampleNose = (x: number, z: number): number => {
      const dist = Math.hypot(x - bumpX, z - bumpZ);
      return baseY + (dist < 0.8 ? 0.55 * (1 - dist / 0.8) : 0);
    };
    physics.groundSampler = (x, _y, z, out) => {
      out.hit = true;
      out.y = sampleNose(x, z);
      out.nx = 0;
      out.ny = 1;
      out.nz = 0;
      out.looseSand = true;
      out.surface = 'sand';
      out.sampleIndex = 0;
      return true;
    };
    physics.reset({ x: smp.position.x, y: baseY, z: smp.position.z }, yaw, smp.s);
    physics.step(1 / 60, { ...FULL_THROTTLE, throttle: 0 }, false);
    const noseClearY =
      physics.state.pos.y +
      DEFAULT_VEHICLE_COLLIDER.restChassisClearance;
    assert.ok(
      noseClearY >= baseY + 0.55 + DEFAULT_VEHICLE_COLLIDER.minGroundClearance - 0.005,
      `Front bumper clipped sand crest! noseClearY=${noseClearY}, peak=${baseY + 0.55}`
    );
  });

  it('aligns 4-wheel slopePitch and slopeRoll with exact sign on ramps and banked curves', () => {
    const circuit = new CraterCircuit(480, 'crater_circuit');
    const smp = circuit.getSampleAtS(80);
    const yaw = 0; // heading -Z, right = +X

    const physics = new PlayerVehiclePhysics(circuit);
    // Tilted plane: climbs +0.20m per meter forward (-Z) AND rises +0.18m per meter right (+X)
    physics.groundSampler = (x, _y, z, out) => {
      out.hit = true;
      out.y = -(z - smp.position.z) * 0.2 + (x - smp.position.x) * 0.18;
      out.nx = -0.18;
      out.ny = 0.96;
      out.nz = 0.2;
      out.looseSand = false;
      out.surface = 'road';
      out.sampleIndex = 0;
      return true;
    };

    physics.reset({ x: smp.position.x, y: 0, z: smp.position.z }, yaw, smp.s);
    physics.step(1 / 60, FULL_THROTTLE, false);

    assert.ok(
      physics.state.slopePitch > 0.17 && physics.state.slopePitch < 0.23,
      `Expected positive uphill pitch ~0.197, got ${physics.state.slopePitch}`
    );
    assert.ok(
      physics.state.slopeRoll > 0.15 && physics.state.slopeRoll < 0.21,
      `Expected positive right-up roll ~0.178, got ${physics.state.slopeRoll}`
    );
  });

  it('provides enough traction on loose sand to launch from standstill and drive out smoothly', () => {
    const circuit = new CraterCircuit(480, 'crater_circuit');
    const physics = new PlayerVehiclePhysics(circuit);
    physics.offRoadRoam = true;

    const tx = circuit.terrainCenterX + 820;
    const tz = circuit.terrainCenterZ + 100;
    const ty = circuit.terrainHeightAt(tx, tz);

    physics.reset({ x: tx, y: ty, z: tz }, 0, 0);
    physics.groundSampler = (x, _y, z, out) => {
      const h = circuit.terrainHeightAt(x, z);
      const n = circuit.terrainNormalAt(x, z);
      out.hit = true;
      out.y = h;
      out.nx = n.x;
      out.ny = n.y;
      out.nz = n.z;
      out.looseSand = true;
      out.surface = 'sand';
      out.sampleIndex = 0;
      return true;
    };

    for (let i = 0; i < 90; i++) {
      physics.step(1 / 60, FULL_THROTTLE, true);
    }

    assert.ok(
      physics.state.speedMs > 12,
      `Expected car to accelerate smoothly out of loose sand (>12 m/s in 1.5s), got ${physics.state.speedMs}`
    );
    assert.ok(
      physics.state.pos.y >= physics.state.groundY - LOOSE_SAND_PHYSICS.maxSandSinkage - 0.01,
      'Car must never sink past max realistic tire sinkage while driving on loose sand'
    );
  });

  it('supports BotController cleanly on raised rendered mesh ground', () => {
    const circuit = new CraterCircuit(480, 'crater_circuit');
    const bot = new BotController(BOT_PROFILES[0], circuit, DIFFICULTIES.pro);
    const smp = circuit.getSampleAtS(100);
    bot.groundSampler = (_x, _y, _z, out) => {
      out.hit = true;
      out.y = smp.position.y + 0.14;
      out.nx = 0;
      out.ny = 1;
      out.nz = 0;
      out.looseSand = false;
      out.surface = 'road';
      out.sampleIndex = 0;
      return true;
    };
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    bot.reset({ x: smp.position.x, y: smp.position.y, z: smp.position.z }, yaw, smp.s);
    bot.update(1 / 60, {
      raceTime: 0,
      racingActive: false,
      playerProgress: 0,
      playerPosition: smp.position,
      playerId: 'player',
      rivals: [],
    });
    const st = bot.getState();
    assert.ok(
      st.position.y > smp.position.y + 0.11,
      `Expected bot supported on rendered +0.14m road crown, got ${st.position.y} vs ${smp.position.y}`
    );
  });
});
