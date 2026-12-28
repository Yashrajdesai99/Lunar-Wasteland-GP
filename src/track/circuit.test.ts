import test from 'node:test';
import assert from 'node:assert/strict';
import { CraterCircuit, DEFAULT_TRACK_SAMPLES } from './circuit';
import { MAP_IDS, TRACK_MAPS } from '../game/types';

test('CraterCircuit forms a ~28.7 km closed loop (10x scale) with 8 ordered checkpoints', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  assert.ok(circuit.totalLength >= 25000 && circuit.totalLength <= 33000, `Unexpected length: ${circuit.totalLength}`);
  assert.equal(circuit.checkpoints.length, 8);
  for (let i = 1; i < circuit.checkpoints.length; i++) {
    assert.ok(circuit.checkpoints[i].s > circuit.checkpoints[i - 1].s);
  }
});

test('CraterCircuit contains all five distinct named sections', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  const sections = new Set(circuit.samples.map((s) => s.section));
  assert.ok(sections.has('scrap_colony_start'));
  assert.ok(sections.has('crater_bowl'));
  assert.ok(sections.has('bone_pass'));
  assert.ok(sections.has('the_jump'));
  assert.ok(sections.has('earthrise_straight'));
});

test('CraterCircuit has banked Crater Bowl, narrow Bone Pass, and Jump trench', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  const bowlMaxBank = Math.max(
    ...circuit.samples.filter((s) => s.section === 'crater_bowl').map((s) => Math.abs(s.bankAngle))
  );
  const startWidth = circuit.samples.find((s) => s.section === 'scrap_colony_start')!.halfWidth;
  const boneMinWidth = Math.min(
    ...circuit.samples.filter((s) => s.section === 'bone_pass').map((s) => s.halfWidth)
  );
  const gapSamples = circuit.samples.filter((s) => s.isGap);

  assert.ok(bowlMaxBank >= 0.22, `Expected significant banking, got ${bowlMaxBank}`);
  assert.ok(boneMinWidth < startWidth - 4, `Bone Pass should be tighter than start straight`);
  assert.ok(gapSamples.length >= 4, 'Expected recessed canyon trench after Jump lip');
});

test('querySurface accurately identifies on-track vs off-track positions', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  const onTrack = circuit.querySurface(0, -50);
  const offTrack = circuit.querySurface(45, -50);
  assert.equal(onTrack.offTrack, false);
  assert.equal(offTrack.offTrack, true);
  assert.ok(offTrack.groundY >= onTrack.groundY);
});

test('grid spawns are behind start line with clear spacing', () => {
  const circuit = new CraterCircuit(480);
  const slots = [0, 1, 2, 3, 4, 5].map((i) => circuit.getGridSpawn(i));
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const dist = Math.hypot(
        slots[i].position.x - slots[j].position.x,
        slots[i].position.z - slots[j].position.z
      );
      assert.ok(dist >= 8.0, `Grid slots ${i} and ${j} too close: ${dist}`);
    }
  }
});

test('all 6 selectable maps form valid closed loops with unique sections, distinct worlds, clearance, and safe spawns', () => {
  assert.equal(MAP_IDS.length, 7);
  const envs = new Set(TRACK_MAPS.map((m) => m.environment));
  assert.ok(
    envs.has('lunar') &&
      envs.has('mars') &&
      envs.has('europa') &&
      envs.has('mdx') &&
      envs.has('frontier')
  );
  const seenLabels = new Set<string>();

  for (const mapId of MAP_IDS) {
    const meta = TRACK_MAPS.find((m) => m.id === mapId)!;
    const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES, mapId);

    assert.equal(circuit.mapId, mapId);
    const maxLen = mapId === 'frontier' ? 68000 : 38000;
    const minLen = mapId === 'frontier' ? 48000 : 25000;
    assert.ok(
      circuit.totalLength >= minLen && circuit.totalLength <= maxLen,
      `${mapId} unexpected length: ${circuit.totalLength}`
    );
    assert.equal(circuit.checkpoints.length, 8);
    for (let i = 1; i < circuit.checkpoints.length; i++) {
      assert.ok(circuit.checkpoints[i].s > circuit.checkpoints[i - 1].s);
    }

    const sections = new Set(circuit.samples.map((s) => s.section));
    assert.ok(sections.has('scrap_colony_start'));
    assert.ok(sections.has('crater_bowl'));
    assert.ok(sections.has('bone_pass'));
    assert.ok(sections.has('the_jump'));
    assert.ok(sections.has('earthrise_straight'));

    // Every map has distinct start section label
    const startLabel = circuit.getSectionLabel('scrap_colony_start');
    assert.ok(!seenLabels.has(startLabel), `Duplicate start label: ${startLabel}`);
    seenLabels.add(startLabel);

    // Every map has banked bowl, canyon pinch, and jump trench
    const bowlMaxBank = Math.max(
      ...circuit.samples.filter((s) => s.section === 'crater_bowl').map((s) => Math.abs(s.bankAngle))
    );
    const startWidth = circuit.samples.find((s) => s.section === 'scrap_colony_start')!.halfWidth;
    const boneMinWidth = Math.min(
      ...circuit.samples.filter((s) => s.section === 'bone_pass').map((s) => s.halfWidth)
    );
    const gapSamples = circuit.samples.filter((s) => s.isGap);

    assert.ok(bowlMaxBank >= 0.22, `${mapId} banking too shallow: ${bowlMaxBank}`);
    assert.ok(boneMinWidth < startWidth - 4, `${mapId} Bone Pass should be tighter than start straight`);
    assert.ok(gapSamples.length >= 4, `${mapId} missing Jump trench gap`);

    // Ensure non-start/non-return segments never clip through Scrap Colony flanking structures
    for (const s of circuit.samples) {
      if (s.section === 'crater_bowl' || s.section === 'bone_pass' || s.section === 'the_jump') {
        const insideColony = Math.abs(s.position.x) < 110 && s.position.z > -275 && s.position.z < 160;
        assert.equal(
          insideColony,
          false,
          `${mapId} ${s.section} sample clips Scrap Colony at (${s.position.x.toFixed(1)}, ${s.position.z.toFixed(1)})`
        );
      }
      assert.ok(s.halfWidth >= 12.5, `${mapId} track too narrow at s=${s.s.toFixed(1)}: ${s.halfWidth}`);
    }

    // Verify grid spawn spacing on every map
    const slots = [0, 1, 2, 3, 4, 5].map((i) => circuit.getGridSpawn(i));
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        const dist = Math.hypot(
          slots[i].position.x - slots[j].position.x,
          slots[i].position.z - slots[j].position.z
        );
        assert.ok(dist >= 8.0, `${mapId} grid slots ${i} and ${j} too close: ${dist}`);
      }
    }

    // Sanity check boost spots & craters
    assert.ok(circuit.config.boostSpots.length >= 5, `${mapId} needs at least 5 boost spots`);
    assert.ok(circuit.craters.length >= 8, `${mapId} needs at least 8 craters`);
    assert.ok(circuit.elevationStats.rangeY >= 10, `${mapId} elevation too flat`);
    assert.ok(meta.name.length > 0 && meta.lengthLabel.endsWith('KM'));
  }
});

test('MDX canyon map includes one shallow water crossing dipped below waterY with steep flanking canyon walls', () => {
  const mdx = new CraterCircuit(DEFAULT_TRACK_SAMPLES, 'mdx');
  const crossing = mdx.config.streamCrossing;
  assert.ok(crossing, 'Expected MDX streamCrossing definition');
  const bedAtCenter = mdx.querySurface(crossing.x, crossing.z);
  assert.ok(bedAtCenter.groundY < crossing.waterY - 0.15, `Expected shallow submerged bed below ${crossing.waterY}, got ${bedAtCenter.groundY}`);
  const dryBefore = mdx.querySurface(crossing.x, crossing.z + crossing.halfLength + 25);
  assert.ok(dryBefore.groundY > crossing.waterY, `Expected dry canyon road approaching crossing, got ${dryBefore.groundY} vs waterY=${crossing.waterY}`);
  const cliffLeft = mdx.terrainHeightAt(crossing.x - 150, crossing.z);
  const cliffRight = mdx.terrainHeightAt(crossing.x + 150, crossing.z);
  assert.ok(cliffLeft > bedAtCenter.groundY + 35, `Expected tall left canyon wall, got ${cliffLeft}`);
  assert.ok(cliffRight > bedAtCenter.groundY + 35, `Expected tall right canyon wall, got ${cliffRight}`);
});

test('spatial grid findNearestSampleIndex matches brute-force scan across all maps and terrainHeightAt matches sampleTerrainBiome', () => {
  for (const mapId of MAP_IDS) {
    const c = new CraterCircuit(DEFAULT_TRACK_SAMPLES, mapId);
    const { minX, maxX, minZ, maxZ } = c.bounds;
    const spanX = maxX - minX + 1200;
    const spanZ = maxZ - minZ + 1200;
    for (let i = 0; i < 60; i++) {
      const fx = ((i * 37) % 100) / 100;
      const fz = ((i * 73 + 17) % 100) / 100;
      const x = minX - 600 + fx * spanX;
      const z = minZ - 600 + fz * spanZ;
      const gridIdx = c.findNearestSampleIndex(x, z);
      let bestDistSq = Infinity;
      let bruteIdx = 0;
      for (let s = 0; s < c.samples.length; s++) {
        const p = c.samples[s].position;
        const dSq = (x - p.x) ** 2 + (z - p.z) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bruteIdx = s;
        }
      }
      assert.equal(gridIdx, bruteIdx, `${mapId} mismatch at (${x.toFixed(1)}, ${z.toFixed(1)})`);
      const hFast = c.terrainHeightAt(x, z, gridIdx);
      const hFull = c.sampleTerrainBiome(x, z, gridIdx, false).height;
      assert.ok(Math.abs(hFast - hFull) < 1e-9, `${mapId} height mismatch ${hFast} vs ${hFull}`);
    }
  }
});

test('FRONTIER expanded grand circuit includes interior bunker tunnel, oasis stream, and wide open playable radius', () => {
  const frontier = new CraterCircuit(DEFAULT_TRACK_SAMPLES, 'frontier');
  assert.ok(frontier.totalLength >= 48000, `Expected extended frontier track >= 48000m, got ${frontier.totalLength}`);
  assert.ok(frontier.worldPlayableRadius >= 15200, `Expected wide playable radius >= 15200m, got ${frontier.worldPlayableRadius}`);
  assert.ok(frontier.config.tunnelRanges && frontier.config.tunnelRanges.length >= 1, 'Expected interior bunker tunnel range');
  const crossing = frontier.config.streamCrossing;
  assert.ok(crossing, 'Expected Alkali Oasis streamCrossing');
  const bed = frontier.querySurface(crossing.x, crossing.z);
  assert.ok(bed.groundY < crossing.waterY - 0.15, `Expected submerged stream bed below ${crossing.waterY}, got ${bed.groundY}`);
  // Ensure no non-adjacent self-overlap anywhere on extended loop
  let minSep = Infinity;
  for (let i = 0; i < frontier.samples.length; i += 2) {
    for (let j = i + 28; j < frontier.samples.length - 28; j += 2) {
      const a = frontier.samples[i].position;
      const b = frontier.samples[j].position;
      minSep = Math.min(minSep, Math.hypot(a.x - b.x, a.z - b.z));
    }
  }
  assert.ok(minSep > 45, `Expected clean track separation > 45m, got ${minSep.toFixed(1)}m`);
});
