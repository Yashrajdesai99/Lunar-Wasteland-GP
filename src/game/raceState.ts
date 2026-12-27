import type { DifficultyId, MapId, RaceRacerResult, RaceResultsSnapshot, Vec3 } from './types';
import { PHYSICS_CONSTANTS } from './types';

export interface RacerProgress {
  id: string;
  name: string;
  number: string;
  isPlayer: boolean;
  archetypeLabel: string;
  color: string;
  lap: number; // 1-indexed active lap (reaches totalLaps + 1 or finished=true when done)
  nextCheckpoint: number; // 0..7 expected next checkpoint in strict order
  checkpointsPassed: number; // total sequential checkpoints cleared across race
  lapStartTime: number;
  currentLapTime: number;
  bestLap: number | null;
  totalTime: number;
  finished: boolean;
  progress: number; // continuous scalar for sorting: checkpointsPassed * 1000 + sNorm
  lastS: number;
  damageStage: number;
}

export interface CheckpointPassInput {
  id: string;
  s: number;
  trackLength: number;
  checkpointCount: number;
  raceTime: number;
  damageStage?: number;
}

export function createInitialRacerProgress(params: {
  id: string;
  name: string;
  number: string;
  isPlayer: boolean;
  archetypeLabel: string;
  color: string;
  initialS: number;
}): RacerProgress {
  return {
    id: params.id,
    name: params.name,
    number: params.number,
    isPlayer: params.isPlayer,
    archetypeLabel: params.archetypeLabel,
    color: params.color,
    lap: 1,
    nextCheckpoint: 1, // starts right behind CP0 (start line), so first target is CP1
    checkpointsPassed: 0,
    lapStartTime: 0,
    currentLapTime: 0,
    bestLap: null,
    totalTime: 0,
    finished: false,
    progress: 0,
    lastS: params.initialS,
    damageStage: 0,
  };
}

/**
 * Computes distance-gated sequential checkpoint progression (FR-03).
 * Skipping a checkpoint NEVER advances the lap counter!
 */
export function updateRacerProgress(
  racer: RacerProgress,
  input: CheckpointPassInput,
  totalLaps: number = PHYSICS_CONSTANTS.totalLaps
): { crossedCheckpoint: boolean; completedLap: boolean; finishedRace: boolean } {
  if (racer.finished) {
    return { crossedCheckpoint: false, completedLap: false, finishedRace: false };
  }

  const { s, trackLength, checkpointCount, raceTime } = input;
  const wrappedS = ((s % trackLength) + trackLength) % trackLength;
  const sectorLen = trackLength / checkpointCount;
  const targetS = (racer.nextCheckpoint % checkpointCount) * sectorLen;

  // Shortest forward circular check: did racer enter target checkpoint window?
  let deltaToTarget = wrappedS - targetS;
  if (deltaToTarget < -trackLength / 2) deltaToTarget += trackLength;
  if (deltaToTarget > trackLength / 2) deltaToTarget -= trackLength;

  let crossedCheckpoint = false;
  let completedLap = false;
  let finishedRace = false;

  // Trigger window: 0 .. +sectorLen * 0.72 past target checkpoint
  if (deltaToTarget >= 0 && deltaToTarget < sectorLen * 0.72) {
    crossedCheckpoint = true;
    racer.checkpointsPassed += 1;

    // Crossing CP0 completes the lap (only possible after clearing CP1..CP7 in strict order)
    if (racer.nextCheckpoint === 0 && racer.checkpointsPassed >= checkpointCount) {
      const lapDuration = Math.max(0.01, raceTime - racer.lapStartTime);
      racer.bestLap = racer.bestLap === null ? lapDuration : Math.min(racer.bestLap, lapDuration);
      racer.lapStartTime = raceTime;
      completedLap = true;

      if (racer.lap >= totalLaps) {
        racer.finished = true;
        racer.totalTime = raceTime;
        finishedRace = true;
      } else {
        racer.lap += 1;
      }
    }

    racer.nextCheckpoint = (racer.nextCheckpoint + 1) % checkpointCount;
  }

  racer.currentLapTime = Math.max(0, raceTime - racer.lapStartTime);
  if (input.damageStage !== undefined) {
    racer.damageStage = input.damageStage;
  }

  // Continuous progress score for exact position sorting
  const cpS = ((racer.checkpointsPassed % checkpointCount) * sectorLen);
  let intraSector = wrappedS - cpS;
  if (intraSector < -trackLength / 2) intraSector += trackLength;
  if (intraSector > trackLength / 2) intraSector -= trackLength;
  // Clamp behind start line before CP0 on lap 1 so launch order stays crisp
  if (racer.checkpointsPassed === 0 && wrappedS > trackLength * 0.75) {
    intraSector = wrappedS - trackLength;
  } else {
    intraSector = Math.max(-sectorLen * 0.3, Math.min(sectorLen * 1.15, intraSector));
  }

  racer.progress = racer.finished
    ? totalLaps * checkpointCount * 1000 + (10000 - racer.totalTime * 10)
    : racer.checkpointsPassed * 1000 + (intraSector / sectorLen) * 900;

  racer.lastS = wrappedS;
  return { crossedCheckpoint, completedLap, finishedRace };
}

export function sortStandings(racers: RacerProgress[]): RacerProgress[] {
  return [...racers].sort((a, b) => {
    if (a.finished && b.finished) return a.totalTime - b.totalTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
}

export function getRacerPosition(racers: RacerProgress[], id: string): number {
  const sorted = sortStandings(racers);
  const idx = sorted.findIndex((r) => r.id === id);
  return idx === -1 ? racers.length : idx + 1;
}

export function isWrongWay(forward: Vec3, trackTangent: Vec3, speedMs: number): boolean {
  if (speedMs < 2.5) return false;
  const dot = forward.x * trackTangent.x + forward.z * trackTangent.z;
  return dot < -0.35;
}

export function buildResultsSnapshot(
  racers: RacerProgress[],
  playerId: string,
  difficulty: DifficultyId,
  raceTime: number,
  mapId: MapId = 'crater_circuit',
  mapName = 'CRATER CIRCUIT'
): RaceResultsSnapshot {
  const sorted = sortStandings(racers);
  const standings: RaceRacerResult[] = sorted.map((r, i) => ({
    id: r.id,
    name: r.name,
    number: r.number,
    isPlayer: r.id === playerId,
    archetypeLabel: r.archetypeLabel,
    color: r.color,
    position: i + 1,
    finished: r.finished,
    totalTime: r.finished ? r.totalTime : raceTime + (i + 1) * 0.45,
    bestLap: r.bestLap,
    lapsCompleted: r.finished ? PHYSICS_CONSTANTS.totalLaps : r.lap - 1,
    damageStage: r.damageStage,
  }));

  const playerEntry = standings.find((s) => s.id === playerId);
  return {
    mapId,
    mapName,
    playerPosition: playerEntry ? playerEntry.position : standings.length,
    totalTime: playerEntry ? playerEntry.totalTime : raceTime,
    bestLap: playerEntry ? playerEntry.bestLap : null,
    difficulty,
    standings,
  };
}

export function formatRaceTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '--:--.--';
  const totalCs = Math.floor(seconds * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
