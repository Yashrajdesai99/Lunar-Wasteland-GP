import type { BotArchetype, Quat, Vec3 } from '../game/types';

export interface OpponentRacerSnapshot {
  id: string;
  position: Vec3;
  speed: number;
  progress: number;
  isPlayer: boolean;
}

export interface OpponentUpdateContext {
  raceTime: number;
  racingActive: boolean;
  playerProgress: number;
  playerPosition: Vec3;
  playerId: string;
  rivals: readonly OpponentRacerSnapshot[];
}

export interface OpponentState {
  position: Vec3; // world position
  rotation: Quat; // heading and tilt quaternion
  yaw: number; // world yaw radians (forward = -sin(yaw), -cos(yaw))
  pitch: number;
  roll: number;
  speed: number; // km/h for HUD and audio
  speedMs: number; // m/s
  s: number; // arc length along track
  lap: number; // current lap
  checkpoint: number; // last checkpoint passed
  progress: number;
  boosting: boolean;
  drifting: boolean;
  airborne: boolean;
  steerAngle: number;
  wheelSpin: number;
  damageStage: number;
  braking: boolean;
  revengeActive: boolean;
  drafting?: boolean;
  supersonic?: boolean;
  isAce?: boolean;
  aiIntent?: 'race' | 'draft' | 'overtake' | 'block' | 'ram' | 'revenge' | 'overdrive';
}

/**
 * NFR-05: Every opponent — bot now, real multiplayer player via Colyseus later —
 * sits strictly behind this single interface. Race logic, HUD, minimap, and results
 * never care where opponent state comes from.
 */
export interface OpponentController {
  readonly id: string;
  readonly name: string;
  readonly number: string;
  readonly archetype: BotArchetype;
  readonly archetypeLabel: string;
  readonly color: string;
  readonly accent: string;
  update(dt: number, ctx: OpponentUpdateContext): void;
  getState(): OpponentState;
  applyImpact(impulse: Vec3, damageDelta: number, attackerId?: string): void;
  reset(position: Vec3, yaw: number, initialS: number): void;
}
