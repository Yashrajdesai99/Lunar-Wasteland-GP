import type { BotArchetype, Quat, Vec3 } from '../game/types';
import type { OpponentController, OpponentState, OpponentUpdateContext } from './OpponentController';

export interface NetworkSnapshotPacket {
  serverTime: number;
  position: Vec3;
  rotation: Quat;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  s: number;
  lap: number;
  checkpoint: number;
  progress: number;
  boosting: boolean;
  drifting: boolean;
  damageStage: number;
}

/**
 * Phase 5 Multiplayer-Ready Stub (Colyseus drop-in).
 * Implements the exact same OpponentController interface as BotController.
 * When Colyseus rooms are connected, push incoming state patches via ingestSnapshot();
 * update() smoothly interpolates position/rotation with zero changes to race logic or HUD.
 */
export class NetworkController implements OpponentController {
  public readonly id: string;
  public readonly name: string;
  public readonly number: string;
  public readonly archetype: BotArchetype;
  public readonly archetypeLabel: string;
  public readonly color: string;
  public readonly accent: string;

  private current: OpponentState;
  private target: NetworkSnapshotPacket | null = null;
  private readonly interpRate = 12;

  constructor(params: {
    id: string;
    name: string;
    number: string;
    archetype?: BotArchetype;
    color: string;
    accent?: string;
  }) {
    this.id = params.id;
    this.name = params.name;
    this.number = params.number;
    this.archetype = params.archetype ?? 'clean_killer';
    this.archetypeLabel = 'REMOTE DRIVER';
    this.color = params.color;
    this.accent = params.accent ?? '#F2C200';
    this.current = {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      yaw: 0,
      pitch: 0,
      roll: 0,
      speed: 0,
      speedMs: 0,
      s: 0,
      lap: 1,
      checkpoint: 0,
      progress: 0,
      boosting: false,
      drifting: false,
      airborne: false,
      steerAngle: 0,
      wheelSpin: 0,
      damageStage: 0,
      braking: false,
      revengeActive: false,
    };
  }

  public ingestSnapshot(packet: NetworkSnapshotPacket): void {
    this.target = packet;
  }

  public update(dt: number, _ctx: OpponentUpdateContext): void {
    if (!this.target) return;
    const alpha = 1 - Math.exp(-this.interpRate * dt);
    const t = this.target;
    this.current.position.x += (t.position.x - this.current.position.x) * alpha;
    this.current.position.y += (t.position.y - this.current.position.y) * alpha;
    this.current.position.z += (t.position.z - this.current.position.z) * alpha;
    this.current.yaw += (t.yaw - this.current.yaw) * alpha;
    this.current.pitch += (t.pitch - this.current.pitch) * alpha;
    this.current.roll += (t.roll - this.current.roll) * alpha;
    this.current.rotation = { ...t.rotation };
    this.current.speed = t.speed;
    this.current.speedMs = t.speed / 3.6;
    this.current.s = t.s;
    this.current.lap = t.lap;
    this.current.checkpoint = t.checkpoint;
    this.current.progress = t.progress;
    this.current.boosting = t.boosting;
    this.current.drifting = t.drifting;
    this.current.damageStage = t.damageStage;
    this.current.wheelSpin += (this.current.speedMs / 0.52) * dt;
  }

  public getState(): OpponentState {
    return {
      ...this.current,
      position: { ...this.current.position },
      rotation: { ...this.current.rotation },
    };
  }

  public applyImpact(_impulse: Vec3, _damageDelta: number, _attackerId?: string): void {
    // Server-authoritative collision in Colyseus Phase 5 — local client predicts sparks only
  }

  public reset(position: Vec3, yaw: number, initialS: number): void {
    this.current.position = { ...position };
    this.current.yaw = yaw;
    this.current.s = initialS;
    this.current.speed = 0;
    this.current.speedMs = 0;
    this.current.lap = 1;
    this.current.checkpoint = 0;
    this.current.progress = 0;
    this.target = null;
  }
}
