import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildResultsSnapshot,
  createInitialRacerProgress,
  formatRaceTime,
  getRacerPosition,
  isWrongWay,
  updateRacerProgress,
} from './raceState';

const L = 2800;
const CP = 8;

function makeRacer(id: string, isPlayer = false) {
  return createInitialRacerProgress({
    id,
    name: id,
    number: '07',
    isPlayer,
    archetypeLabel: 'War Car',
    color: '#C75B21',
    initialS: L - 14,
  });
}

test('skipping a checkpoint does NOT advance the lap counter (FR-03)', () => {
  const r = makeRacer('player', true);
  // Jump directly to start/finish line without hitting checkpoints 1..7
  const res = updateRacerProgress(r, { id: 'player', s: 5, trackLength: L, checkpointCount: CP, raceTime: 10 });
  assert.equal(res.crossedCheckpoint, false);
  assert.equal(res.completedLap, false);
  assert.equal(r.lap, 1);
  assert.equal(r.nextCheckpoint, 1);
});

test('clearing all 8 checkpoints in order completes 1-lap default race and custom 3-lap races', () => {
  const r1 = makeRacer('solo', true);
  let t1 = 0;
  for (let cp = 1; cp <= CP; cp++) {
    t1 += 8;
    const targetS = ((cp % CP) * (L / CP)) + 5;
    const res = updateRacerProgress(r1, { id: 'solo', s: targetS, trackLength: L, checkpointCount: CP, raceTime: t1 });
    assert.equal(res.crossedCheckpoint, true);
    if (cp === CP) {
      assert.equal(res.completedLap, true);
      assert.equal(res.finishedRace, true);
      assert.equal(r1.finished, true);
    }
  }

  const r = makeRacer('player', true);
  let t = 0;
  for (let lap = 1; lap <= 3; lap++) {
    for (let cp = 1; cp <= CP; cp++) {
      t += 8;
      const targetS = ((cp % CP) * (L / CP)) + 5;
      const res = updateRacerProgress(r, { id: 'player', s: targetS, trackLength: L, checkpointCount: CP, raceTime: t }, 3);
      assert.equal(res.crossedCheckpoint, true, `Expected checkpoint ${cp} on lap ${lap}`);
      if (cp === CP) {
        assert.equal(res.completedLap, true);
        if (lap < 3) {
          assert.equal(r.lap, lap + 1);
          assert.equal(res.finishedRace, false);
        } else {
          assert.equal(res.finishedRace, true);
          assert.equal(r.finished, true);
        }
      }
    }
  }
  assert.equal(r.bestLap, 64);
});

test('position sorting orders finished racers before racing ones and by progress', () => {
  const a = makeRacer('a', true);
  const b = makeRacer('b');
  const c = makeRacer('c');

  updateRacerProgress(a, { id: 'a', s: 360, trackLength: L, checkpointCount: CP, raceTime: 12 });
  updateRacerProgress(b, { id: 'b', s: 720, trackLength: L, checkpointCount: CP, raceTime: 12 });
  updateRacerProgress(b, { id: 'b', s: 720, trackLength: L, checkpointCount: CP, raceTime: 12 });
  updateRacerProgress(c, { id: 'c', s: 120, trackLength: L, checkpointCount: CP, raceTime: 12 });

  assert.equal(getRacerPosition([a, b, c], 'b'), 1);
  assert.equal(getRacerPosition([a, b, c], 'a'), 2);
  assert.equal(getRacerPosition([a, b, c], 'c'), 3);

  const snap = buildResultsSnapshot([a, b, c], 'a', 'pro', 120);
  assert.equal(snap.playerPosition, 2);
  assert.equal(snap.standings.length, 3);
});

test('wrong-way detection triggers when driving opposite track tangent', () => {
  assert.equal(isWrongWay({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, 10), true);
  assert.equal(isWrongWay({ x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: -1 }, 10), false);
  assert.equal(isWrongWay({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, 1.0), false);
});

test('formatRaceTime renders mm:ss.cc tabular strings', () => {
  assert.equal(formatRaceTime(null), '--:--.--');
  assert.equal(formatRaceTime(65.42), '01:05.42');
  assert.equal(formatRaceTime(0), '00:00.00');
});
