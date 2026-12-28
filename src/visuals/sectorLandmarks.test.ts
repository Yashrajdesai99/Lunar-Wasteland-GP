import test from 'node:test';
import assert from 'node:assert/strict';
import { MAP_IDS } from '../game/types';
import { CraterCircuit, DEFAULT_TRACK_SAMPLES } from '../track/circuit';
import { planSectorLandmarks, SECTOR_SPACING_M } from './sectorLandmarks';

test('every map places a brand-new unique themed landmark every 2 km with zero consecutive repeats', () => {
  for (const mapId of MAP_IDS) {
    const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES, mapId);
    const plan = planSectorLandmarks(circuit);
    const expectedMin = Math.floor((circuit.totalLength - 1950) / SECTOR_SPACING_M);
    assert.ok(
      plan.length >= expectedMin,
      `${mapId} expected >= ${expectedMin} sectors for ${circuit.totalLength.toFixed(0)}m, got ${plan.length}`
    );

    if (mapId === 'frontier') {
      assert.ok(plan.length >= 27, `Expected >= 27 sectors on 56.6 km Frontier, got ${plan.length}`);
    } else {
      assert.ok(plan.length >= 13, `Expected >= 13 sectors on ${mapId}, got ${plan.length}`);
    }

    for (let i = 1; i < plan.length; i++) {
      const gap = plan[i].s - plan[i - 1].s;
      assert.ok(
        Math.abs(gap - SECTOR_SPACING_M) < 1e-3,
        `${mapId} sector spacing mismatch: ${gap}m`
      );
      assert.notEqual(
        plan[i].archetype,
        plan[i - 1].archetype,
        `${mapId} repeated archetype ${plan[i].archetype} at sectors ${i - 1} and ${i}`
      );
    }

    // Overhead portal clearances stay wide and strictly finite across all sectors
    for (const s of plan) {
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
      assert.ok(s.halfWidth >= 12.5, `${mapId} sector ${s.index} invalid halfWidth ${s.halfWidth}`);
    }
  }
});
