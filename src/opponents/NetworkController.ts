import { wrapAnglePi, type BotArchetype, type Quat, type Vec3 } from '../game/types';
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
 * Low-latency multiplayer opponent controller with:
 * - Shortest-arc yaw interpolation via wrapAnglePi (no +/-PI 360-deg spin glitches)
 * - Clamped velocity dead-reckoning (up to 120 ms) to glide smoothly across packet jitter
 * - Zero per-frame object allocations inside update()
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
  private velX = 0;
  private velZ = 0;
  private lastPacketServerTime = 0;
  private timeSincePacket = 0;
  private readonly interpRate = 16;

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
    const prev = this.target;
    if (prev && packet.serverTime > prev.serverTime) {
      const dt = Math.min(0.25, Math.max(0.016, packet.serverTime - prev.serverTime));
      const rawVx = (packet.position.x - prev.position.x) / dt;
      const rawVz = (packet.position.z - prev.position.z) / dt;
      // Reject teleport spikes (>100 m/s) while tracking smooth racing velocity
      if (Math.hypot(rawVx, rawVz) < 100) {
        this.velX = rawVx;
        this.velZ = rawVz;
      } else {
        this.velX = 0;
        this.velZ = 0;
      }
      this.lastPacketServerTime = packet.serverTime;
    } else if (!prev) {
      this.lastPacketServerTime = packet.serverTime;
      // Snap only if the remote car spawned/teleported far (>40m) away; otherwise glide smoothly
      const d = Math.hypot(
        packet.position.x - this.current.position.x,
        packet.position.z - this.current.position.z
      );
      if (d > 40) {
        this.current.position.x = packet.position.x;
        this.current.position.y = packet.position.y;
        this.current.position.z = packet.position.z;
        this.current.yaw = packet.yaw;
        this.current.pitch = packet.pitch;
        this.current.roll = packet.roll;
      }
      this.velX = 0;
      this.velZ = 0;
    }
    this.timeSincePacket = 0;
    this.target = packet;
  }

  public update(dt: number, _ctx: OpponentUpdateContext): void {
    const t = this.target;
    if (!t) return;
    this.timeSincePacket = Math.min(0.5, this.timeSincePacket + Math.max(0, dt));
    const leadSec = Math.min(0.12, this.timeSincePacket);
    const goalX = t.position.x + this.velX * leadSec;
    const goalZ = t.position.z + this.velZ * leadSec;

    const alpha = 1 - Math.exp(-this.interpRate * Math.max(0, dt));
    this.current.position.x += (goalX - this.current.position.x) * alpha;
    this.current.position.y += (t.position.y - this.current.position.y) * alpha;
    this.current.position.z += (goalZ - this.current.position.z) * alpha;

    // Shortest-arc wrap avoids 360-degree reverse spins when crossing +/-PI
    const yawDiff = wrapAnglePi(t.yaw - this.current.yaw);
    this.current.yaw = wrapAnglePi(this.current.yaw + yawDiff * alpha);
    this.current.pitch += (t.pitch - this.current.pitch) * alpha;
    this.current.roll += (t.roll - this.current.roll) * alpha;

    const r = this.current.rotation;
    r.x = t.rotation.x;
    r.y = t.rotation.y;
    r.z = t.rotation.z;
    r.w = t.rotation.w;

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
    void this.lastPacketServerTime;
  }

  public getState(): OpponentState {
    return this.current;
  }

  public applyImpact(_impulse: Vec3, _damageDelta: number, _attackerId?: string): void {
    // Peer-authoritative collision — local client predicts sparks only
  }

  public reset(position: Vec3, yaw: number, initialS: number): void {
    this.current.position.x = position.x;
    this.current.position.y = position.y;
    this.current.position.z = position.z;
    this.current.yaw = yaw;
    this.current.pitch = 0;
    this.current.roll = 0;
    this.current.s = initialS;
    this.current.speed = 0;
    this.current.speedMs = 0;
    this.current.lap = 1;
    this.current.checkpoint = 0;
    this.current.progress = 0;
    this.current.boosting = false;
    this.current.drifting = false;
    this.velX = 0;
    this.velZ = 0;
    this.timeSincePacket = 0;
    this.target = null;
  }
}
