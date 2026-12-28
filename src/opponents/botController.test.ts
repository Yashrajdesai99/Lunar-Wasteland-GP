import test from 'node:test';
import assert from 'node:assert/strict';
import { BOT_PROFILES, DIFFICULTIES } from '../game/types';
import { CraterCircuit, DEFAULT_TRACK_SAMPLES } from '../track/circuit';
import { BotController } from './BotController';
import { NetworkController } from './NetworkController';
import type { OpponentController } from './OpponentController';

test('all 5 bots implement OpponentController and advance smoothly around CraterCircuit', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  const controllers: OpponentController[] = BOT_PROFILES.map(
    (p) => new BotController(p, circuit, DIFFICULTIES.pro)
  );

  assert.equal(controllers.length, 5);
  controllers.forEach((c, idx) => {
    const sp = circuit.getGridSpawn(idx + 1);
    c.reset(sp.position, sp.yaw, sp.s);
  });

  // Simulate 120 steps (2 seconds)
  for (let step = 0; step < 120; step++) {
    const ctx = {
      raceTime: step / 60,
      racingActive: true,
      playerProgress: 0,
      playerPosition: { x: 0, y: 0, z: 14 },
      playerId: 'player',
      rivals: controllers.map((c) => {
        const st = c.getState();
        return { id: c.id, position: st.position, speed: st.speedMs, progress: st.progress, isPlayer: false };
      }),
    };
    controllers.forEach((c) => c.update(1 / 60, ctx));
  }

  for (const c of controllers) {
    const st = c.getState();
    assert.ok(st.speed > 40, `Expected ${c.name} to accelerate, got ${st.speed} km/h`);
    assert.ok(Number.isFinite(st.position.x) && Number.isFinite(st.position.y) && Number.isFinite(st.position.z));
  }
});

test('NetworkController satisfies OpponentController and interpolates incoming Colyseus snapshots (NFR-05)', () => {
  const net: OpponentController = new NetworkController({
    id: 'remote_1',
    name: 'HUMAN RIVAL',
    number: '99',
    color: '#F2C200',
  });
  net.reset({ x: 0, y: 0, z: 0 }, 0, 0);

  (net as NetworkController).ingestSnapshot({
    serverTime: 1,
    position: { x: 10, y: 2, z: -20 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    yaw: 0.2,
    pitch: 0,
    roll: 0,
    speed: 140,
    s: 20,
    lap: 1,
    checkpoint: 1,
    progress: 1050,
    boosting: true,
    drifting: false,
    damageStage: 1,
  });

  net.update(0.1, {
    raceTime: 1,
    racingActive: true,
    playerProgress: 0,
    playerPosition: { x: 0, y: 0, z: 0 },
    playerId: 'player',
    rivals: [],
  });

  const st = net.getState();
  assert.ok(st.position.x > 4 && st.position.x < 10);
  assert.equal(st.boosting, true);
  assert.equal(st.damageStage, 1);
});

test('difficulty scaling visibly separates Rookie vs Warlord bot speed', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  const profile = BOT_PROFILES[3]; // Clean Killer
  const rookie = new BotController(profile, circuit, DIFFICULTIES.rookie);
  const warlord = new BotController(profile, circuit, DIFFICULTIES.warlord);
  const sp = circuit.getGridSpawn(1);
  rookie.reset(sp.position, sp.yaw, sp.s);
  warlord.reset(sp.position, sp.yaw, sp.s);

  let rookieMax = 0;
  let warlordMax = 0;
  for (let i = 0; i < 420; i++) {
    const ctx = {
      raceTime: i / 60,
      racingActive: true,
      playerProgress: 0,
      playerPosition: { x: 0, y: 0, z: 0 },
      playerId: 'player',
      rivals: [],
    };
    rookie.update(1 / 60, ctx);
    warlord.update(1 / 60, ctx);
    rookieMax = Math.max(rookieMax, rookie.getState().speed);
    warlordMax = Math.max(warlordMax, warlord.getState().speed);
  }

  assert.ok(warlordMax > rookieMax + 15, `Expected warlordMax (${warlordMax.toFixed(1)}) > rookieMax (${rookieMax.toFixed(1)}) + 15`);
});

test('rammer triggers revengeActive on impact and steers to intercept attacker', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  const rammerProfile = BOT_PROFILES.find((p) => p.archetype === 'rammer')!;
  const rammer = new BotController(rammerProfile, circuit, DIFFICULTIES.pro);
  const sp = circuit.getGridSpawn(1);
  rammer.reset(sp.position, sp.yaw, sp.s);

  rammer.applyImpact({ x: -2, y: 0, z: 0 }, 8, 'player');
  assert.equal(rammer.getState().revengeActive, true);

  // Player sits slightly to the right and ahead: rammer must steer right (negative steerAngle) to intercept
  let sawRightSteer = false;
  for (let i = 0; i < 45; i++) {
    const st = rammer.getState();
    rammer.update(1 / 60, {
      raceTime: i / 60,
      racingActive: true,
      playerProgress: st.progress + 12,
      playerPosition: { x: st.position.x + 5.5, y: st.position.y, z: st.position.z - 12 },
      playerId: 'player',
      rivals: [
        {
          id: 'player',
          position: { x: st.position.x + 5.5, y: st.position.y, z: st.position.z - 12 },
          speed: 35,
          progress: st.progress + 12,
          isPlayer: true,
        },
      ],
    });
    if (rammer.getState().steerAngle < -0.05) sawRightSteer = true;
  }
  assert.equal(sawRightSteer, true, 'Expected rammer to steer right toward revenge target');
  assert.ok(rammer.getState().position.x > sp.position.x + 0.5, `Expected rammer to cut right toward revenge target, got dx=${(rammer.getState().position.x - sp.position.x).toFixed(2)}`);
});

test('blocker mirrors faster rival behind it on straightaways', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  const blockerProfile = BOT_PROFILES.find((p) => p.archetype === 'blocker')!;
  const blocker = new BotController(blockerProfile, circuit, DIFFICULTIES.pro);
  const sp = circuit.getGridSpawn(0);
  blocker.reset({ x: 0, y: sp.position.y, z: -20 }, 0, 20);

  for (let i = 0; i < 30; i++) {
    const st = blocker.getState();
    blocker.update(1 / 60, {
      raceTime: i / 60,
      racingActive: true,
      playerProgress: 10,
      playerPosition: { x: 6, y: 0, z: st.position.z + 12 },
      playerId: 'player',
      rivals: [
        {
          id: 'player',
          position: { x: 6, y: 0, z: st.position.z + 12 },
          speed: 45,
          progress: 10,
          isPlayer: true,
        },
      ],
    });
  }
  assert.ok(blocker.getState().position.x > 0.2, `Expected blocker to slide right to mirror rival, got x=${blocker.getState().position.x.toFixed(2)}`);
});

test('subtle rubber-banding speeds up a trailing bot relative to a leading bot', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  const profile = BOT_PROFILES[3];
  const trailing = new BotController(profile, circuit, DIFFICULTIES.pro);
  const leading = new BotController(profile, circuit, DIFFICULTIES.pro);
  const sp = circuit.getGridSpawn(1);
  trailing.reset(sp.position, sp.yaw, sp.s);
  leading.reset(sp.position, sp.yaw, sp.s);
  trailing.progress = 100;
  leading.progress = 1600;

  for (let i = 0; i < 220; i++) {
    trailing.update(1 / 60, {
      raceTime: i / 60,
      racingActive: true,
      playerProgress: 850,
      playerPosition: { x: 0, y: 0, z: 0 },
      playerId: 'player',
      rivals: [],
    });
    leading.update(1 / 60, {
      raceTime: i / 60,
      racingActive: true,
      playerProgress: 850,
      playerPosition: { x: 0, y: 0, z: 0 },
      playerId: 'player',
      rivals: [],
    });
  }
  assert.ok(
    trailing.getState().speed > leading.getState().speed + 4,
    `Expected trailing (${trailing.getState().speed.toFixed(1)}) > leading (${leading.getState().speed.toFixed(1)}) + 4`
  );
});

test('bots slipstream draft behind rivals, trigger overdrive pursuit, and expose ACE status', () => {
  const circuit = new CraterCircuit(DEFAULT_TRACK_SAMPLES);
  const profile = BOT_PROFILES[3]; // Clean Killer
  const chaser = new BotController(profile, circuit, DIFFICULTIES.warlord);
  const sp = circuit.getGridSpawn(0);
  chaser.reset({ x: 0, y: sp.position.y, z: 0 }, 0, 0);
  chaser.setAce(true);
  assert.equal(chaser.getState().isAce, true);

  // Build speed first, then tuck 34m behind a rival ahead
  let sawDraft = false;
  let sawOverdrive = false;
  for (let i = 0; i < 120; i++) {
    const st = chaser.getState();
    chaser.progress = 0;
    chaser.update(1 / 60, {
      raceTime: i / 60,
      racingActive: true,
      playerProgress: 360,
      playerPosition: { x: st.position.x, y: st.position.y, z: st.position.z - 34 },
      playerId: 'player',
      rivals: [
        {
          id: 'player',
          position: { x: st.position.x, y: st.position.y, z: st.position.z - 34 },
          speed: 75,
          progress: 360,
          isPlayer: true,
        },
      ],
    });
    if (chaser.getState().drafting) sawDraft = true;
    if (chaser.getState().aiIntent === 'overdrive') sawOverdrive = true;
  }
  assert.equal(sawDraft, true, 'Expected chasing bot to enter slipstream draft behind rival ahead');
  assert.ok(sawOverdrive || chaser.getState().speed > 180, `Expected high-speed chase, got ${chaser.getState().speed.toFixed(1)} km/h`);

  // Also test pure overdrive intent when trailing far behind with no nearby rival
  const loneBot = new BotController(profile, circuit, DIFFICULTIES.warlord);
  loneBot.reset(sp.position, sp.yaw, sp.s);
  loneBot.progress = 10;
  loneBot.update(1 / 60, {
    raceTime: 2,
    racingActive: true,
    playerProgress: 420,
    playerPosition: { x: 500, y: 0, z: -500 },
    playerId: 'player',
    rivals: [],
  });
  assert.equal(loneBot.getState().aiIntent, 'overdrive');
});
