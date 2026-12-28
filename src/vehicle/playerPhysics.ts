import { PHYSICS_CONSTANTS, wrapAnglePi, type InputState, type Vec3 } from '../game/types';
import type { CraterCircuit } from '../track/circuit';
import type { GroundHitOut, GroundSamplerFn, GroundSurfaceKind } from '../track/meshRaycaster';

export interface PlayerCarState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  roll: number;
  speedMs: number;
  speedKmh: number;
  steerAngle: number;
  wheelSpin: number;
  s: number;
  sampleHint: number;
  boost: number; // 0..100
  boosting: boolean;
  drifting: boolean;
  drafting: boolean;
  driftCharge: number; // 0..1 toward slingshot mini-turbo
  miniTurboTimer: number; // >0 while slingshot / boost-strip surge is active
  driftReleasedBoost: boolean; // true for 1 tick when slingshot fires
  driftReleasedTier: 0 | 1 | 2; // 1 = quick snap boost, 2 = super slingshot
  driftTierUp: 0 | 1 | 2; // 1-tick signal when drift charge arms tier 1 (amber) or tier 2 (cyan)
  cleanLandingBonus: boolean; // true for 1 tick on clean jump landing
  upshiftEvent: boolean; // true for 1 tick on forward sequential upshift
  shiftKick: number; // 0..1 decaying kick impulse on upshift for camera/feel
  engineRpm: number; // 0..1 real sequential gearbox RPM for audio & HUD
  curbRumble: number; // 0..1 apex rumble-strip intensity while straddling road edge
  airPitchOffset: number; // W/S airborne nose-trim attitude offset (rad)
  driftSlipAngle: number;
  airborne: boolean;
  airTime: number;
  offTrack: boolean;
  suspensionCompression: number;
  suspensionVel: number;
  damagePoints: number; // 0..100 -> 0..3 visual stages
  damageStage: number;
  gear: string;
  gearNum: number;
  groundY: number;
  slopePitch: number; // pure terrain-plane pitch from 4-wheel raycasts (rad)
  slopeRoll: number; // pure terrain-plane roll from 4-wheel raycasts (rad)
  wheelOffsets: [number, number, number, number]; // FL, FR, RL, RR vertical offsets relative to wheel plane
  wheelGrounded: [boolean, boolean, boolean, boolean];
  wheelSurfaces: [GroundSurfaceKind, GroundSurfaceKind, GroundSurfaceKind, GroundSurfaceKind];
  tireSinkage: number; // realistic average tire penetration into loose regolith (m)
  sandFactor: number; // 0..1 fraction of wheels resting on loose sand/regolith
  bankRoll: number;
  wrongWay: boolean;
  landedImpact: number; // >0 on frame of landing for thud/dust burst
  wallScrape: number; // >0 when scraping barrier for sparks
}

/**
 * Heavy Mad Max Arcade Driving Model on the Moon (PRD Section 09).
 * - Big torque, rear wheels break loose smoothly into long readable power slides
 * - Drifting fills boost meter 0-100; clean nitro boost hits ~230 km/h with flame kick
 * - Simulation gravity 5.5 m/s² -> ~2.0s airtime over The Jump
 * - Off-track regolith adds drag and kicks up heavy dust
 */
export interface SolidCollisionOut {
  hit: boolean;
  nx: number;
  nz: number;
  push: number;
  kind: string;
}

export type SolidColliderResolver = (
  x: number,
  y: number,
  z: number,
  radius: number,
  out: SolidCollisionOut
) => boolean;

export interface VehicleColliderDimensions {
  frontAxleZ: number;
  rearAxleZ: number;
  frontHalfTrack: number;
  rearHalfTrack: number;
  frontBumperZ: number;
  bellyZ: number;
  rearBumperZ: number;
  restChassisClearance: number; // rest belly/bumper clearance above tire bottom (m)
  minGroundClearance: number; // hard minimum underbody clearance above terrain peak (m)
}

export const DEFAULT_VEHICLE_COLLIDER: VehicleColliderDimensions = {
  frontAxleZ: -1.86,
  rearAxleZ: 1.56,
  frontHalfTrack: 1.42,
  rearHalfTrack: 1.62,
  frontBumperZ: -2.52,
  bellyZ: -0.15,
  rearBumperZ: 2.35,
  restChassisClearance: 0.34,
  minGroundClearance: 0.14,
};

export const LOOSE_SAND_PHYSICS = {
  roadSinkage: 0.008,
  frontSandSinkage: 0.048,
  rearSandSinkage: 0.038,
  maxSandSinkage: 0.075,
  sandDragClosed: 0.72,
  sandDragRoam: 0.62,
  sandLatGrip: 4.65,
  lowSpeedTorqueAssist: 11.5,
  reverseTorqueAssist: 9.5,
} as const;

export class PlayerVehiclePhysics {
  public readonly state: PlayerCarState;
  public offRoadRoam = false;
  public worldRadius = 1520;
  public solidResolver: SolidColliderResolver | null = null;
  public groundSampler: GroundSamplerFn | null = null;
  public colliderDims: VehicleColliderDimensions = { ...DEFAULT_VEHICLE_COLLIDER };
  private readonly solidHit: SolidCollisionOut = { hit: false, nx: 0, nz: 0, push: 0, kind: '' };
  private readonly slopeOut = { slopePitch: 0, slopeRoll: 0, normalY: 1, nx: 0, nz: 0 };
  private readonly wheelHits: [GroundHitOut, GroundHitOut, GroundHitOut, GroundHitOut] = [
    { hit: false, y: 0, nx: 0, ny: 1, nz: 0, looseSand: false, surface: 'road', sampleIndex: 0 },
    { hit: false, y: 0, nx: 0, ny: 1, nz: 0, looseSand: false, surface: 'road', sampleIndex: 0 },
    { hit: false, y: 0, nx: 0, ny: 1, nz: 0, looseSand: false, surface: 'road', sampleIndex: 0 },
    { hit: false, y: 0, nx: 0, ny: 1, nz: 0, looseSand: false, surface: 'road', sampleIndex: 0 },
  ];
  private readonly chassisHits: [GroundHitOut, GroundHitOut, GroundHitOut] = [
    { hit: false, y: 0, nx: 0, ny: 1, nz: 0, looseSand: false, surface: 'road', sampleIndex: 0 },
    { hit: false, y: 0, nx: 0, ny: 1, nz: 0, looseSand: false, surface: 'road', sampleIndex: 0 },
    { hit: false, y: 0, nx: 0, ny: 1, nz: 0, looseSand: false, surface: 'road', sampleIndex: 0 },
  ];
  private readonly centerHit: GroundHitOut = {
    hit: false,
    y: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    looseSand: false,
    surface: 'road',
    sampleIndex: 0,
  };
  private readonly wheelEffY = new Float32Array(4);
  private readonly wheelSink = new Float32Array(4);
  private readonly probeOut = {
    supportY: 0,
    rawGroundY: 0,
    slopePitch: 0,
    slopeRoll: 0,
    normalX: 0,
    normalY: 1,
    normalZ: 0,
    tireSinkage: 0,
    sandFactor: 0,
  };
  private circuit: CraterCircuit;
  private stuckTimer = 0;
  private gapStuckTimer = 0;
  private steerSmoothed = 0;
  private driftGraceTimer = 0;
  private gripBlend = 8.2;
  private boostLatched = false;
  private prevDriftTier: 0 | 1 | 2 = 0;
  private shiftTimer = 0;
  private airPitchTrim = 0;

  constructor(circuit: CraterCircuit) {
    this.circuit = circuit;
    this.state = {
      pos: { x: 0, y: 0, z: 14 },
      vel: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      roll: 0,
      speedMs: 0,
      speedKmh: 0,
      steerAngle: 0,
      wheelSpin: 0,
      s: circuit.totalLength - 14,
      sampleHint: 0,
      boost: 35,
      boosting: false,
      drifting: false,
      drafting: false,
      driftCharge: 0,
      miniTurboTimer: 0,
      driftReleasedBoost: false,
      driftReleasedTier: 0,
      driftTierUp: 0,
      cleanLandingBonus: false,
      upshiftEvent: false,
      shiftKick: 0,
      engineRpm: 0.14,
      curbRumble: 0,
      airPitchOffset: 0,
      driftSlipAngle: 0,
      airborne: false,
      airTime: 0,
      offTrack: false,
      suspensionCompression: 0,
      suspensionVel: 0,
      damagePoints: 0,
      damageStage: 0,
      gear: '1',
      gearNum: 1,
      groundY: 0,
      slopePitch: 0,
      slopeRoll: 0,
      wheelOffsets: [0, 0, 0, 0],
      wheelGrounded: [true, true, true, true],
      wheelSurfaces: ['road', 'road', 'road', 'road'],
      tireSinkage: 0,
      sandFactor: 0,
      bankRoll: 0,
      wrongWay: false,
      landedImpact: 0,
      wallScrape: 0,
    };
  }

  public setCircuit(circuit: CraterCircuit): void {
    this.circuit = circuit;
    this.state.sampleHint = 0;
  }

  public reset(position: Vec3, yaw: number, initialS: number, keepDamage = false): void {
    const s = this.state;
    s.pos = { ...position };
    s.vel = { x: 0, y: 0, z: 0 };
    s.yaw = yaw;
    s.pitch = 0;
    s.roll = 0;
    s.speedMs = 0;
    s.speedKmh = 0;
    s.steerAngle = 0;
    s.wheelSpin = 0;
    s.s = initialS;
    s.sampleHint = this.circuit.querySurface(position.x, position.z).sampleIndex;
    s.boosting = false;
    s.drifting = false;
    s.drafting = false;
    s.driftCharge = 0;
    s.miniTurboTimer = 0;
    s.driftReleasedBoost = false;
    s.driftReleasedTier = 0;
    s.driftTierUp = 0;
    s.cleanLandingBonus = false;
    s.upshiftEvent = false;
    s.shiftKick = 0;
    s.engineRpm = 0.14;
    s.curbRumble = 0;
    s.airPitchOffset = 0;
    s.driftSlipAngle = 0;
    s.airborne = false;
    s.airTime = 0;
    s.offTrack = false;
    s.suspensionCompression = 0;
    s.suspensionVel = 0;
    s.slopePitch = 0;
    s.slopeRoll = 0;
    s.wheelOffsets[0] = 0;
    s.wheelOffsets[1] = 0;
    s.wheelOffsets[2] = 0;
    s.wheelOffsets[3] = 0;
    s.wheelGrounded[0] = true;
    s.wheelGrounded[1] = true;
    s.wheelGrounded[2] = true;
    s.wheelGrounded[3] = true;
    s.wheelSurfaces[0] = 'road';
    s.wheelSurfaces[1] = 'road';
    s.wheelSurfaces[2] = 'road';
    s.wheelSurfaces[3] = 'road';
    s.tireSinkage = 0;
    s.sandFactor = 0;
    s.landedImpact = 0;
    s.wallScrape = 0;
    s.wrongWay = false;
    this.stuckTimer = 0;
    this.gapStuckTimer = 0;
    this.steerSmoothed = 0;
    this.driftGraceTimer = 0;
    this.gripBlend = 8.2;
    this.boostLatched = false;
    this.prevDriftTier = 0;
    this.shiftTimer = 0;
    this.airPitchTrim = 0;
    if (!keepDamage) {
      s.boost = 35;
      s.damagePoints = 0;
      s.damageStage = 0;
    }
  }

  public resetToTrack(): void {
    const validPos = Number.isFinite(this.state.pos.x) && Number.isFinite(this.state.pos.z);
    const targetS = validPos
      ? this.circuit.querySurface(this.state.pos.x, this.state.pos.z, this.state.sampleHint).s
      : Number.isFinite(this.state.s)
        ? this.state.s
        : 0;
    const smp = this.circuit.getSampleAtS(Number.isFinite(targetS) ? targetS : 0);
    const yaw = Math.atan2(-smp.tangent.x, -smp.tangent.z);
    this.reset(
      { x: smp.position.x, y: smp.position.y + 0.6, z: smp.position.z },
      yaw,
      smp.s,
      true
    );
    // Small speed penalty on recovery
    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    this.state.vel.x = fwdX * 14;
    this.state.vel.z = fwdZ * 14;
    this.state.speedMs = 14;
    this.state.speedKmh = 14 * 3.6;
  }

  public grantLaunchSurge(strength: number): void {
    const fwdX = -Math.sin(this.state.yaw);
    const fwdZ = -Math.cos(this.state.yaw);
    this.state.vel.x += fwdX * strength;
    this.state.vel.z += fwdZ * strength;
    this.state.boost = Math.min(100, this.state.boost + (strength > 10 ? 15 : 0));
  }

  public triggerSpeedBurst(duration: number, bonusBoost = 0): void {
    this.state.miniTurboTimer = Math.max(this.state.miniTurboTimer, duration);
    if (bonusBoost > 0) this.addBoost(bonusBoost);
  }

  public addBoost(amount: number): void {
    this.state.boost = Math.max(0, Math.min(100, this.state.boost + amount));
  }

  public applyImpact(impulse: Vec3, damageDelta: number): void {
    this.state.vel.x += impulse.x;
    this.state.vel.y += impulse.y * 0.45;
    this.state.vel.z += impulse.z;
    this.state.damagePoints = Math.max(0, Math.min(100, this.state.damagePoints + damageDelta));
    this.state.damageStage = Math.min(3, Math.floor(this.state.damagePoints / 28));
    this.state.suspensionVel += Math.min(2.2, Math.abs(impulse.y) * 0.25 + 0.8);
  }

  private sampleGroundY(x: number, z: number, surface: ReturnType<CraterCircuit['querySurface']>): number {
    if (!this.offRoadRoam) return surface.groundY;
    const roadDist = Math.abs(surface.lateralOffset);
    if (roadDist <= surface.halfWidth + 4.0) return surface.groundY;
    const t = Math.min(1, (roadDist - (surface.halfWidth + 4.0)) / 10.0);
    const smooth = t * t * (3 - 2 * t);
    const terrY = this.circuit.terrainHeightAt(x, z, surface.sampleIndex);
    return surface.groundY * (1 - smooth) + terrY * smooth;
  }

  private samplePointGround(
    x: number,
    y: number,
    z: number,
    hint: number,
    out: GroundHitOut
  ): boolean {
    if (this.groundSampler) {
      return this.groundSampler(x, y, z, out, hint);
    }
    const q = this.circuit.querySurface(x, z, hint);
    const gy = this.sampleGroundY(x, z, q);
    out.hit = true;
    out.y = gy;
    if (this.offRoadRoam && q.offTrack) {
      const n = this.circuit.terrainNormalAt(x, z, 2.0);
      out.nx = n.x;
      out.ny = n.y;
      out.nz = n.z;
    } else {
      out.nx = q.surfaceNormal.x;
      out.ny = q.surfaceNormal.y;
      out.nz = q.surfaceNormal.z;
    }
    out.looseSand = q.offTrack;
    out.surface = q.offTrack ? 'sand' : 'road';
    out.sampleIndex = q.sampleIndex;
    return true;
  }

  /**
   * 4-wheel suspension raycast + 3-point chassis underbody clearance collider.
   * Fits a stable wheel-support plane on top of the actual rendered terrain/road mesh,
   * computes realistic loose-sand tire sinkage (capped <= 0.075m), and lifts supportY whenever
   * a hump, berm, or dune crest threatens chassis/bumper clearance.
   */
  private probeVehicleGround(
    x: number,
    y: number,
    z: number,
    yaw: number,
    hint: number,
    fwdVel: number,
    throttle: number,
    brake: number,
    compression: number
  ): typeof this.probeOut {
    const dims = this.colliderDims;
    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    // Note: car local forward is -Z, so point (lx, lz) maps to world:
    //   worldX = x + rightX * lx - fwdX * lz
    //   worldZ = z + rightZ * lx - fwdZ * lz
    const wheelLx: readonly [number, number, number, number] = [
      -dims.frontHalfTrack,
      dims.frontHalfTrack,
      -dims.rearHalfTrack,
      dims.rearHalfTrack,
    ];
    const wheelLz: readonly [number, number, number, number] = [
      dims.frontAxleZ,
      dims.frontAxleZ,
      dims.rearAxleZ,
      dims.rearAxleZ,
    ];

    const dynLoad = Math.max(0, compression) * 0.024;
    const spinDig =
      (throttle > 0.45 && Math.abs(fwdVel) < 8.5) || (brake > 0.45 && fwdVel < -0.5 && Math.abs(fwdVel) < 5)
        ? 0.012
        : 0;

    let sandCount = 0;
    let totalSink = 0;
    let avgNx = 0;
    let avgNy = 0;
    let avgNz = 0;

    // 1. Cast 4 wheel rays (FL, FR, RL, RR)
    for (let i = 0; i < 4; i++) {
      const lx = wheelLx[i];
      const lz = wheelLz[i];
      const wx = x + rightX * lx - fwdX * lz;
      const wz = z + rightZ * lx - fwdZ * lz;
      const hit = this.wheelHits[i];
      this.samplePointGround(wx, y, wz, hint, hit);

      let sink: number = LOOSE_SAND_PHYSICS.roadSinkage;
      if (hit.looseSand) {
        sandCount += 1;
        const baseSink = i < 2 ? LOOSE_SAND_PHYSICS.frontSandSinkage : LOOSE_SAND_PHYSICS.rearSandSinkage;
        sink = Math.min(LOOSE_SAND_PHYSICS.maxSandSinkage, baseSink + dynLoad + spinDig);
      } else {
        sink = Math.min(0.014, LOOSE_SAND_PHYSICS.roadSinkage + dynLoad * 0.25);
      }
      this.wheelSink[i] = sink;
      this.wheelEffY[i] = hit.y - sink;
      this.state.wheelSurfaces[i] = hit.surface;
      totalSink += sink;
      avgNx += hit.nx;
      avgNy += hit.ny;
      avgNz += hit.nz;
    }

    // 2. Center ray + 3 chassis underbody clearance collider rays (front bumper, center belly, rear diff)
    this.samplePointGround(x, y, z, hint, this.centerHit);
    const chassisLz: readonly [number, number, number] = [
      dims.frontBumperZ,
      dims.bellyZ,
      dims.rearBumperZ,
    ];
    for (let j = 0; j < 3; j++) {
      const lz = chassisLz[j];
      const cx = x - fwdX * lz;
      const cz = z - fwdZ * lz;
      this.samplePointGround(cx, y, cz, hint, this.chassisHits[j]);
    }

    const effFL = this.wheelEffY[0];
    const effFR = this.wheelEffY[1];
    const effRL = this.wheelEffY[2];
    const effRR = this.wheelEffY[3];

    const frontY = 0.5 * (effFL + effFR);
    const rearY = 0.5 * (effRL + effRR);
    const leftY = 0.5 * (effFL + effRL);
    const rightY = 0.5 * (effFR + effRR);
    const planeCenterY = 0.25 * (effFL + effFR + effRL + effRR);
    const rawWheelAvgY =
      0.25 * (this.wheelHits[0].y + this.wheelHits[1].y + this.wheelHits[2].y + this.wheelHits[3].y);

    const wheelSpanZ = Math.max(0.5, dims.rearAxleZ - dims.frontAxleZ);
    const avgTrackW = Math.max(0.5, dims.frontHalfTrack + dims.rearHalfTrack);

    // Three.js YXZ sign check: forward is -Z -> climbing uphill (frontY > rearY) gives positive pitch;
    // right side higher (rightY > leftY) gives positive roll around +Z!
    const slopePitch = Math.max(-0.62, Math.min(0.62, Math.atan2(frontY - rearY, wheelSpanZ)));
    const slopeRoll = Math.max(-0.56, Math.min(0.56, Math.atan2(rightY - leftY, avgTrackW)));

    let supportY = planeCenterY;

    // Enforce chassis underbody clearance collider: never let front bumper, belly, or rear diff clip ground!
    for (let j = 0; j < 3; j++) {
      const tF = (dims.rearAxleZ - chassisLz[j]) / wheelSpanZ;
      const planeAtProbe = rearY + tF * (frontY - rearY);
      const requiredClearY = this.chassisHits[j].y + dims.minGroundClearance - dims.restChassisClearance;
      if (requiredClearY > planeAtProbe) {
        supportY = Math.max(supportY, planeCenterY + (requiredClearY - planeAtProbe));
      }
    }

    // Prevent any single wheel hitting a sharp berm/rock lip from burying past its fender arch
    let maxWheelExcess = 0;
    for (let i = 0; i < 4; i++) {
      const tF = (dims.rearAxleZ - wheelLz[i]) / wheelSpanZ;
      const sideSign = i % 2 === 0 ? -1 : 1;
      const expectedY =
        supportY + (tF - 0.5) * (frontY - rearY) + sideSign * 0.5 * (rightY - leftY);
      const excess = this.wheelEffY[i] - expectedY;
      if (excess > maxWheelExcess) maxWheelExcess = excess;
    }
    if (maxWheelExcess > 0.14) {
      supportY += maxWheelExcess - 0.14;
    }

    // Compute final per-wheel vertical offset relative to the fitted root slope plane
    for (let i = 0; i < 4; i++) {
      const tF = (dims.rearAxleZ - wheelLz[i]) / wheelSpanZ;
      const sideSign = i % 2 === 0 ? -1 : 1;
      const expectedY =
        supportY + (tF - 0.5) * (frontY - rearY) + sideSign * 0.5 * (rightY - leftY);
      this.state.wheelOffsets[i] = Math.max(-0.16, Math.min(0.20, this.wheelEffY[i] - expectedY));
      this.state.wheelGrounded[i] = y <= this.wheelEffY[i] + 0.18;
    }

    const nLen = Math.hypot(avgNx, avgNy, avgNz) || 1;
    const out = this.probeOut;
    out.supportY = supportY;
    out.rawGroundY = Math.max(this.centerHit.y, rawWheelAvgY);
    out.slopePitch = slopePitch;
    out.slopeRoll = slopeRoll;
    out.normalX = avgNx / nLen;
    out.normalY = avgNy / nLen;
    out.normalZ = avgNz / nLen;
    out.tireSinkage = totalSink * 0.25;
    out.sandFactor = sandCount * 0.25;
    return out;
  }

  private sampleSurfaceSlope(
    x: number,
    z: number,
    fwdX: number,
    fwdZ: number,
    rightX: number,
    rightZ: number,
    surface: ReturnType<CraterCircuit['querySurface']>
  ): { slopePitch: number; slopeRoll: number; normalY: number; nx: number; nz: number } {
    const out = this.slopeOut;
    if (!this.offRoadRoam || !surface.offTrack) {
      out.slopePitch = Math.atan2(surface.tangent.y, Math.max(0.2, Math.hypot(surface.tangent.x, surface.tangent.z)));
      out.slopeRoll = surface.right.y;
      out.normalY = surface.surfaceNormal.y;
      out.nx = surface.surfaceNormal.x;
      out.nz = surface.surfaceNormal.z;
      return out;
    }
    const n = this.circuit.terrainNormalAt(x, z, 2.2, surface.sampleIndex);
    // Upward tilt along car forward axis: climbing uphill -> positive slopePitch
    const fwdClimb = -(fwdX * n.x + fwdZ * n.z);
    // Roll tilt along car right axis: ground tilted up on left -> positive roll
    const rightTilt = -(rightX * n.x + rightZ * n.z);
    out.slopePitch = Math.atan2(fwdClimb, Math.max(0.22, n.y));
    out.slopeRoll = Math.atan2(rightTilt, Math.max(0.22, n.y));
    out.normalY = n.y;
    out.nx = n.x;
    out.nz = n.z;
    return out;
  }

  public step(rawDt: number, input: InputState, racingActive: boolean, isDrafting = false): void {
    const dt = Math.min(0.05, Math.max(0.001, Number.isFinite(rawDt) ? rawDt : PHYSICS_CONSTANTS.fixedDt));
    const s = this.state;
    // NaN / Infinity safety guard so physics can never corrupt state or hang angle wraps
    if (
      !Number.isFinite(s.pos.x) ||
      !Number.isFinite(s.pos.y) ||
      !Number.isFinite(s.pos.z) ||
      !Number.isFinite(s.vel.x) ||
      !Number.isFinite(s.vel.y) ||
      !Number.isFinite(s.vel.z) ||
      !Number.isFinite(s.yaw) ||
      !Number.isFinite(s.pitch) ||
      !Number.isFinite(s.roll) ||
      !Number.isFinite(s.steerAngle) ||
      !Number.isFinite(s.suspensionCompression) ||
      !Number.isFinite(s.suspensionVel)
    ) {
      this.resetToTrack();
      return;
    }
    s.landedImpact = 0;
    s.wallScrape = 0;
    s.driftReleasedBoost = false;
    s.driftReleasedTier = 0;
    s.driftTierUp = 0;
    s.cleanLandingBonus = false;
    s.upshiftEvent = false;
    s.curbRumble = 0;
    s.shiftKick *= Math.exp(-9.0 * dt);
    if (this.shiftTimer > 0) this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    s.drafting = isDrafting && racingActive && !s.airborne;

    if (s.miniTurboTimer > 0) s.miniTurboTimer = Math.max(0, s.miniTurboTimer - dt);

    const surfacePre = this.circuit.querySurface(s.pos.x, s.pos.z, s.sampleHint);
    const probePre = this.probeVehicleGround(
      s.pos.x,
      s.pos.y,
      s.pos.z,
      s.yaw,
      surfacePre.sampleIndex,
      0,
      0,
      0,
      s.suspensionCompression
    );
    s.sampleHint = surfacePre.sampleIndex;
    s.s = surfacePre.s;
    s.offTrack = surfacePre.offTrack;
    s.bankRoll = surfacePre.right.y;

    if (!racingActive) {
      s.pos.y = probePre.supportY;
      s.groundY = probePre.rawGroundY;
      s.slopePitch = probePre.slopePitch;
      s.slopeRoll = probePre.slopeRoll;
      s.pitch = probePre.slopePitch;
      s.roll = probePre.slopeRoll;
      s.tireSinkage = probePre.tireSinkage;
      s.sandFactor = probePre.sandFactor;
      s.boosting = false;
      s.drifting = false;
      s.driftCharge = 0;
      this.prevDriftTier = 0;
      s.airPitchOffset = 0;
      this.airPitchTrim = 0;
      const idleRev = 0.14 + Math.max(0, Math.min(1, input.throttle)) * 0.72;
      s.engineRpm += (idleRev - s.engineRpm) * (1 - Math.exp(-9.5 * dt));
      return;
    }

    // Progressive speed-sensitive steering: ultra-steady center on straights, snappy full-lock & counter-steer catch
    const rawSteer = Math.max(-1, Math.min(1, Number.isFinite(input.steer) ? input.steer : 0));
    const clampedSteer = Math.sign(rawSteer) * Math.pow(Math.abs(rawSteer), 1.28);
    const isCentering = Math.abs(clampedSteer) < Math.abs(this.steerSmoothed);
    const isReversingDir = clampedSteer !== 0 && Math.sign(clampedSteer) !== Math.sign(this.steerSmoothed);
    const preAbsSpd = Math.hypot(s.vel.x, s.vel.z);
    const turnInRate = 13.6 - Math.min(2.8, (preAbsSpd / 60) * 2.8);
    const steerRate = isReversingDir ? 21.5 : isCentering ? 17.8 : turnInRate;
    this.steerSmoothed += (clampedSteer - this.steerSmoothed) * (1 - Math.exp(-steerRate * dt));
    if (Math.abs(this.steerSmoothed) < 0.002 && clampedSteer === 0) this.steerSmoothed = 0;

    // Visual front wheel angle tracks smoothed steering cleanly
    const targetSteer = -this.steerSmoothed * 0.62;
    s.steerAngle += (targetSteer - s.steerAngle) * (1 - Math.exp(-17 * dt));

    const fwdX = -Math.sin(s.yaw);
    const fwdZ = -Math.cos(s.yaw);
    const rightX = Math.cos(s.yaw);
    const rightZ = -Math.sin(s.yaw);

    let fwdVel = s.vel.x * fwdX + s.vel.z * fwdZ;
    let latVel = s.vel.x * rightX + s.vel.z * rightZ;

    // Nitro Boost with latch hysteresis (eliminates flickering sputter when boost nears 0%)
    if (input.boost && s.boost > (this.boostLatched ? 0.35 : 3.0)) {
      this.boostLatched = true;
    } else {
      this.boostLatched = false;
    }
    const canBoost = this.boostLatched;
    s.boosting = canBoost || s.miniTurboTimer > 0;
    if (canBoost) {
      s.boost = Math.max(0, s.boost - 30 * dt);
    }
    if (s.drafting) {
      s.boost = Math.min(100, s.boost + 12 * dt);
    }

    // Speed caps (smooth blend across packed road vs loose sand so clipping a shoulder never jerks!)
    const sandMix = Math.max(s.offTrack ? 1 : 0, probePre.sandFactor);
    const draftBonus = s.drafting ? 6.5 : 0;
    const roadMax = s.boosting
      ? PHYSICS_CONSTANTS.boostTopSpeed + (s.miniTurboTimer > 0 ? 3.5 : 0)
      : PHYSICS_CONSTANTS.baseTopSpeed + draftBonus;
    const sandMax = this.offRoadRoam
      ? (s.boosting ? 50 : Math.max(PHYSICS_CONSTANTS.offTrackMaxSpeed, 38))
      : (s.boosting ? 46 : PHYSICS_CONSTANTS.offTrackMaxSpeed);
    const maxFwd = roadMax + (sandMax - roadMax) * sandMix;

    // Steering angular rate: responsive low-speed U-turns + planted high-speed stability curve
    const absFwd = Math.abs(fwdVel);
    const lowSpeedRamp = Math.min(1, absFwd / 5.4);
    const highSpeedNorm = Math.max(0, Math.min(1, (absFwd - 24) / 42));
    const speedStability = 1.0 - highSpeedNorm * 0.24;
    const steerSign = fwdVel >= -0.8 ? 1 : -1;

    const wasDrifting = s.drifting;
    const isHandbrake = input.drift && absFwd > 8.0 && !s.airborne;
    const isBrakeDrift = input.brake > 0.32 && Math.abs(clampedSteer) > 0.22 && fwdVel > 15 && !s.airborne;
    const driftHeld = isHandbrake || isBrakeDrift;

    if (driftHeld && Math.abs(clampedSteer) > 0.05) {
      this.driftGraceTimer = 0.26;
    } else if (this.driftGraceTimer > 0) {
      this.driftGraceTimer = Math.max(0, this.driftGraceTimer - dt);
    }

    s.drifting =
      (driftHeld && Math.abs(this.steerSmoothed) > 0.04) ||
      (this.driftGraceTimer > 0 && Math.abs(latVel) > 2.3 && !s.airborne && fwdVel > 9.5) ||
      (Math.abs(latVel) > 4.6 && !s.airborne && fwdVel > 13.0);

    // Track drift charge with CarX/Forza slip-angle sweet spot bonus -> tiered SLINGSHOT MINI-TURBO!
    const slipAbs = Math.abs(Math.atan2(latVel, Math.max(4, absFwd)));
    const sweetSpotBonus = slipAbs >= 0.22 && slipAbs <= 0.72 ? 1.28 : 1.0;
    if (s.drifting) {
      const chargeRate = (isHandbrake ? 1.32 : 1.08) * sweetSpotBonus;
      s.driftCharge = Math.min(1, s.driftCharge + dt * chargeRate);
      const curTier: 0 | 1 | 2 = s.driftCharge >= 0.72 ? 2 : s.driftCharge >= 0.42 ? 1 : 0;
      if (curTier > this.prevDriftTier) {
        s.driftTierUp = curTier;
        this.prevDriftTier = curTier;
      }
    } else if (wasDrifting && s.driftCharge >= 0.42) {
      const onRoad = !s.offTrack;
      const isSuper = s.driftCharge >= 0.72;
      s.miniTurboTimer = Math.max(
        s.miniTurboTimer,
        isSuper ? (onRoad ? 1.28 : 0.75) : (onRoad ? 0.68 : 0.40)
      );
      s.boost = Math.min(100, s.boost + (isSuper ? (onRoad ? 16 : 8) : (onRoad ? 8 : 4)));
      s.driftReleasedBoost = true;
      s.driftReleasedTier = isSuper ? 2 : 1;
      fwdVel += isSuper ? (onRoad ? 9.6 : 5.2) : (onRoad ? 5.6 : 3.0);
      s.driftCharge = 0;
      this.prevDriftTier = 0;
    } else {
      s.driftCharge = Math.max(0, s.driftCharge - dt * 1.2);
      if (s.driftCharge < 0.36) this.prevDriftTier = 0;
    }

    // Dynamic counter-steer stabilization + trail-braking/lift-off turn-in bite
    const slipSign = latVel > 0.5 ? 1 : latVel < -0.5 ? -1 : 0;
    const isCounterSteering =
      s.drifting &&
      slipSign !== 0 &&
      Math.abs(this.steerSmoothed) > 0.08 &&
      Math.sign(this.steerSmoothed) === slipSign;
    const liftBrakeBite =
      !s.drifting && !s.airborne && absFwd > 13 && (input.brake > 0.08 || input.throttle < 0.25)
        ? 1.18
        : 1.0;
    const baseTurnRate = (s.drifting ? (isCounterSteering ? 1.38 : 2.72) : 2.08) * liftBrakeBite;
    const airSteerScale = s.airborne ? 0.5 : 1.0;
    s.yaw -= this.steerSmoothed * baseTurnRate * lowSpeedRamp * speedStability * steerSign * airSteerScale * dt;

    // Gentle self-aligning pull during drift release & spin-out catch so big slides feel effortless
    if (s.drifting && !isHandbrake && Math.abs(rawSteer) < 0.06 && Math.abs(latVel) > 1.6) {
      const autoAlign = Math.max(-0.66, Math.min(0.66, latVel * 0.056));
      s.yaw += autoAlign * dt;
    } else if (isCounterSteering && slipAbs > 0.55) {
      const catchPull = Math.max(-0.72, Math.min(0.72, latVel * 0.062));
      s.yaw += catchPull * dt;
    }

    // Recompute basis after yaw update
    const nFwdX = -Math.sin(s.yaw);
    const nFwdZ = -Math.cos(s.yaw);
    const nRightX = Math.cos(s.yaw);
    const nRightZ = -Math.sin(s.yaw);

    if (!s.airborne) {
      // Heavy raw V8 torque acceleration curve with crisp launch & sequential upshift cadence
      let accel = 0;
      if (input.throttle > 0) {
        const torqueBoost = 1 + (1 - Math.min(1, absFwd / 48)) * 0.72;
        const shiftCadence =
          this.shiftTimer > 0.045 ? 0.78 : this.shiftTimer > 0 ? 1.14 : 1.0;
        accel += input.throttle * 33.2 * torqueBoost * shiftCadence;
      }
      if (s.boosting) {
        accel += 28.5;
      }
      if (s.drafting) {
        accel += 10.5;
      }
      if (input.brake > 0) {
        if (fwdVel > 1.2) {
          // Stronger progressive braking bite at high speed, eases smoothly into reverse
          accel -= input.brake * (isBrakeDrift ? 23.0 : 46.0);
        } else {
          accel -= input.brake * 24.0; // punchy reverse recovery
        }
      }

      // True 3D terrain slope physics (uphill crawl torque, downhill gravity surge, off-camber pull!)
      const slopePre = this.sampleSurfaceSlope(s.pos.x, s.pos.z, nFwdX, nFwdZ, nRightX, nRightZ, surfacePre);
      const useRealSlope = (this.offRoadRoam && s.offTrack) || probePre.sandFactor > 0.25;
      if (useRealSlope) {
        const activePitch = this.offRoadRoam && s.offTrack ? slopePre.slopePitch : probePre.slopePitch;
        const activeRoll = this.offRoadRoam && s.offTrack ? slopePre.slopeRoll : probePre.slopeRoll;
        const activeNy = this.offRoadRoam && s.offTrack ? slopePre.normalY : probePre.normalY;
        const activeNx = this.offRoadRoam && s.offTrack ? slopePre.nx : probePre.normalX;
        const activeNz = this.offRoadRoam && s.offTrack ? slopePre.nz : probePre.normalZ;
        // Real gravity pull along heading & lateral camber
        const slopeAccel = -Math.sin(activePitch) * PHYSICS_CONSTANTS.gravity * 1.12;
        const camberPull = Math.sin(activeRoll) * PHYSICS_CONSTANTS.gravity * 0.36;
        // Deep-lug hill-climb torque so cars conquer sand berms & dunes smoothly instead of stalling
        const climbAssist =
          input.throttle > 0.15 && activePitch > 0.08 && activeNy >= 0.52
            ? Math.min(18.0, activePitch * 22.0) * input.throttle
            : 0;
        accel += slopeAccel + climbAssist;
        latVel += camberPull * dt;
        // Extreme vertical cliff faces (>59°) gently deflect downslope instead of scaling straight up
        if (activeNy < 0.52) {
          s.vel.x += activeNx * 12.0 * dt;
          s.vel.z += activeNz * 12.0 * dt;
          if (activePitch > 0.5) fwdVel *= Math.exp(-3.0 * dt);
        }
      } else {
        // Subtle slope-aligned lunar gravity weight on uphill climbs & downhill drops
        const slopePull = -surfacePre.tangent.y * PHYSICS_CONSTANTS.gravity * 0.52;
        const alongSign = Math.sign(nFwdX * surfacePre.tangent.x + nFwdZ * surfacePre.tangent.z || 1);
        accel += slopePull * alongSign;
      }

      // Low-speed deep-tread regolith traction torque so tires always pull cleanly out of loose sand!
      if (sandMix > 0.15 && absFwd < 14.0) {
        if (input.throttle > 0.1) {
          accel += input.throttle * LOOSE_SAND_PHYSICS.lowSpeedTorqueAssist * sandMix;
        } else if (input.brake > 0.1 && fwdVel <= 1.2) {
          accel -= input.brake * LOOSE_SAND_PHYSICS.reverseTorqueAssist * sandMix;
        }
      }

      // Smooth blended aerodynamic & loose-regolith rolling drag (heavy feel without stalling!)
      const packedDrag = isHandbrake ? 0.34 : s.drifting ? 0.24 : 0.2;
      const sandDrag = this.offRoadRoam ? LOOSE_SAND_PHYSICS.sandDragRoam : LOOSE_SAND_PHYSICS.sandDragClosed;
      const drag = packedDrag + (sandDrag - packedDrag) * sandMix;
      fwdVel += (accel - fwdVel * drag) * dt;
      fwdVel = Math.max(-PHYSICS_CONSTANTS.reverseMaxSpeed, Math.min(maxFwd, fwdVel));

      // Smoothed lateral grip transition with confident bite on tarmac & loose regolith
      const baseNormalGrip = 9.4 + (LOOSE_SAND_PHYSICS.sandLatGrip - 9.4) * sandMix;
      const targetLatGrip = isHandbrake
        ? 1.85
        : isBrakeDrift
          ? 2.45
          : s.drifting
            ? isCounterSteering
              ? 2.35
              : 3.1
            : baseNormalGrip;
      const gripLerpRate = targetLatGrip > this.gripBlend ? 7.5 : 14.0;
      this.gripBlend += (targetLatGrip - this.gripBlend) * (1 - Math.exp(-gripLerpRate * dt));
      latVel *= Math.exp(-this.gripBlend * dt);

      // Subtle forward momentum transfer when powering through a sweeping drift
      if (s.drifting && input.throttle > 0.2 && !s.offTrack && absFwd > 13.5) {
        const slipRatio = Math.min(1.65, Math.abs(latVel) / 9.0 + (isHandbrake ? 0.42 : 0));
        s.boost = Math.min(100, s.boost + (18 + slipRatio * 15) * dt);
        if (Math.abs(latVel) > 2.8) {
          const driftDrive = isCounterSteering ? 0.22 : 0.16;
          fwdVel = Math.min(maxFwd, fwdVel + Math.abs(latVel) * driftDrive * dt);
        }
      }

      s.vel.x = nFwdX * fwdVel + nRightX * latVel;
      s.vel.z = nFwdZ * fwdVel + nRightZ * latVel;
    }

    // Clamp extreme velocities so multi-car pinches never tunnel or over-jump into orbit
    const hSpd = Math.hypot(s.vel.x, s.vel.z);
    if (hSpd > 82) {
      const k = 82 / hSpd;
      s.vel.x *= k;
      s.vel.z *= k;
    }
    s.vel.y = Math.max(-32, Math.min(10.5, s.vel.y));

    // Apply motion + tuned lunar gravity (extra planted downforce on accidental hops & descents!)
    s.pos.x += s.vel.x * dt;
    s.pos.z += s.vel.z * dt;
    const postCheckPre = this.circuit.querySurface(s.pos.x, s.pos.z, s.sampleHint);
    const inRealJumpZone = postCheckPre.isGap;
    const gravMult = inRealJumpZone
      ? s.vel.y < 0
        ? 1.18
        : 1.0
      : s.airborne
        ? s.vel.y < 0
          ? 1.65
          : 1.45
        : 1.35;
    s.vel.y -= PHYSICS_CONSTANTS.gravity * gravMult * dt;
    s.pos.y += s.vel.y * dt;

    // Re-query surface after moving
    const surface = this.circuit.querySurface(s.pos.x, s.pos.z, s.sampleHint);
    s.sampleHint = surface.sampleIndex;
    s.offTrack = surface.offTrack;
    s.s = surface.s;

    // Resolve against 100% solid world colliders (domes, towers, cranes, rocks, spires, gantry/arch legs!)
    if (this.solidResolver) {
      for (let iter = 0; iter < 3; iter++) {
        if (!this.solidResolver(s.pos.x, s.pos.y, s.pos.z, PHYSICS_CONSTANTS.carRadius, this.solidHit)) break;
        const safePush = Math.min(4.5, Math.max(0, this.solidHit.push));
        s.pos.x += this.solidHit.nx * safePush;
        s.pos.z += this.solidHit.nz * safePush;
        const vn = s.vel.x * this.solidHit.nx + s.vel.z * this.solidHit.nz;
        if (vn < 0) {
          const hitSpeed = -vn;
          const restitution = this.solidHit.kind === 'rock' || this.solidHit.kind === 'spire' ? 0.22 : 0.16;
          s.vel.x -= this.solidHit.nx * vn * (1 + restitution);
          s.vel.z -= this.solidHit.nz * vn * (1 + restitution);
          // Tangential friction scrub on hard impact while letting shallow glances slide smoothly
          const tx = -this.solidHit.nz;
          const tz = this.solidHit.nx;
          const vt = s.vel.x * tx + s.vel.z * tz;
          const scrub = hitSpeed > 14 ? 0.88 : 0.96;
          s.vel.x = (s.vel.x - tx * vt) + tx * vt * scrub;
          s.vel.z = (s.vel.z - tz * vt) + tz * vt * scrub;
          s.wallScrape = Math.max(s.wallScrape, Math.min(1, hitSpeed / 10));
          if (hitSpeed > 5.5) {
            s.damagePoints = Math.min(100, s.damagePoints + hitSpeed * 0.55);
            s.damageStage = Math.min(3, Math.floor(s.damagePoints / 28));
          }
        }
      }
    }

    // Track barrier clamp (test / classic track mode) OR vast outer alpine amphitheater containment (free-roam mode!)
    const safeWallLimit = Math.max(2, surface.hardWallClamp - 0.25);
    if (!this.offRoadRoam) {
      if (Math.abs(surface.lateralOffset) > safeWallLimit) {
        const sign = surface.lateralOffset > 0 ? 1 : -1;
        const overshoot = Math.abs(surface.lateralOffset) - safeWallLimit;
        s.pos.x -= surface.right.x * sign * overshoot;
        s.pos.z -= surface.right.z * sign * overshoot;
        const intoWall = (s.vel.x * surface.right.x + s.vel.z * surface.right.z) * sign;
        if (intoWall > 0) {
          const isGlance = intoWall < 5.5;
          const speedBefore = Math.hypot(s.vel.x, s.vel.z);
          s.vel.x -= surface.right.x * sign * intoWall * (isGlance ? 1.05 : 1.16);
          s.vel.z -= surface.right.z * sign * intoWall * (isGlance ? 1.05 : 1.16);
          // Energy-conserving tangential barrier slide (never accelerates car past pre-impact speed!)
          const flatTanLen = Math.max(0.01, Math.hypot(surface.tangent.x, surface.tangent.z));
          const tx = surface.tangent.x / flatTanLen;
          const tz = surface.tangent.z / flatTanLen;
          const retain = isGlance ? 0.94 : 0.88;
          const maxSlide = Math.min(46, Math.max(8, speedBefore * retain));
          const curTan = s.vel.x * tx + s.vel.z * tz;
          if (curTan < -1.0) {
            // Preserve reverse if reversing intentionally
            s.vel.x *= retain;
            s.vel.z *= retain;
          } else {
            const minGlide = intoWall >= 4.0 ? Math.min(8.5, Math.max(4.5, intoWall * 0.45)) : 0;
            const clampedTan = Math.min(maxSlide, Math.max(curTan * retain, minGlide));
            const outNorm = s.vel.x * surface.right.x + s.vel.z * surface.right.z;
            s.vel.x = tx * clampedTan + surface.right.x * outNorm * 0.82;
            s.vel.z = tz * clampedTan + surface.right.z * outNorm * 0.82;
            // Subtle glance deflection steers nose slightly away from the barrier wall so car never wedges
            const tanYaw = Math.atan2(-tx, -tz);
            const dyaw = wrapAnglePi(tanYaw - s.yaw);
            s.yaw = wrapAnglePi(s.yaw + dyaw * Math.min(0.24, intoWall * 0.012));
          }
          s.wallScrape = Math.min(1, intoWall / 12);
          if (intoWall > 6) {
            s.damagePoints = Math.min(100, s.damagePoints + intoWall * 0.45);
            s.damageStage = Math.min(3, Math.floor(s.damagePoints / 28));
          }
        }
      }
    } else {
      // Natural outer mountain ring world boundary so cars never leave the sculpted terrain!
      const rx = s.pos.x - this.circuit.terrainCenterX;
      const rz = s.pos.z - this.circuit.terrainCenterZ;
      const rDist = Math.hypot(rx, rz);
      if (rDist > this.worldRadius) {
        const nx = -rx / rDist;
        const nz = -rz / rDist;
        s.pos.x = this.circuit.terrainCenterX - nx * this.worldRadius;
        s.pos.z = this.circuit.terrainCenterZ - nz * this.worldRadius;
        const vn = s.vel.x * nx + s.vel.z * nz;
        if (vn < 0) {
          s.vel.x -= nx * vn * 1.18;
          s.vel.z -= nz * vn * 1.18;
          s.wallScrape = Math.max(s.wallScrape, Math.min(1, -vn / 12));
        }
      }
    }

    // Zero-hole trench trap escape: never trap or swallow a car dropped short inside The Jump gap!
    if (surface.isGap && (!this.offRoadRoam || !surface.offTrack) && s.pos.y <= surface.groundY + 1.2) {
      this.gapStuckTimer += dt;
      if (this.gapStuckTimer > 0.24 || Math.hypot(s.vel.x, s.vel.z) < 13) {
        const flatTanLen = Math.max(0.01, Math.hypot(surface.tangent.x, surface.tangent.z));
        const tx = surface.tangent.x / flatTanLen;
        const tz = surface.tangent.z / flatTanLen;
        s.pos.x += tx * 16;
        s.pos.z += tz * 16;
        const postGap = this.circuit.querySurface(s.pos.x, s.pos.z, s.sampleHint);
        s.pos.y = postGap.groundY + 0.55;
        s.groundY = postGap.groundY;
        s.vel.y = 3.0;
        s.vel.x = tx * Math.max(18, Math.hypot(s.vel.x, s.vel.z));
        s.vel.z = tz * Math.max(18, Math.hypot(s.vel.x, s.vel.z));
        s.airborne = true;
        this.gapStuckTimer = 0;
      }
    } else {
      this.gapStuckTimer = 0;
    }

    // Single post-clamp 4-wheel + chassis clearance probe (cuts raycast work by 33% every tick!)
    const probeNow = this.probeVehicleGround(
      s.pos.x,
      s.pos.y,
      s.pos.z,
      s.yaw,
      surface.sampleIndex,
      fwdVel,
      input.throttle,
      input.brake,
      s.suspensionCompression
    );
    s.groundY = probeNow.rawGroundY;
    s.tireSinkage = probeNow.tireSinkage;
    s.sandFactor = probeNow.sandFactor;
    const supportY = probeNow.supportY;

    // Ground contact & planted jump physics (prevents wild over-jumping on bumps, berms & hills!)
    const wasAirborne = s.airborne;
    const sampleHere = this.circuit.samples[surface.sampleIndex];
    const onJumpRamp = Boolean(sampleHere?.isRamp || surface.isGap);
    if (s.pos.y <= supportY + (wasAirborne ? 0.08 : 0.24)) {
      if (wasAirborne && s.airTime > 0.28 && s.vel.y < -2.4) {
        s.landedImpact = Math.min(1.35, Math.abs(s.vel.y) / 9.5);
        s.suspensionVel += Math.min(4.0, Math.abs(s.vel.y) * 0.34);
        if (Math.abs(latVel) > 10) {
          s.vel.x *= 0.89;
          s.vel.z *= 0.89;
        } else if (s.airTime > 0.72) {
          s.cleanLandingBonus = true;
          s.miniTurboTimer = Math.max(s.miniTurboTimer, 0.85);
          s.boost = Math.min(100, s.boost + 22);
        }
      }
      s.pos.y = supportY;
      let slopeVy = 0;
      if (onJumpRamp) {
        const flatTanLen = Math.max(0.2, Math.hypot(surface.tangent.x, surface.tangent.z));
        const slopeRatio = surface.tangent.y / flatTanLen;
        const alongSpeed = s.vel.x * surface.tangent.x + s.vel.z * surface.tangent.z;
        slopeVy = Math.min(7.4, Math.max(0, alongSpeed * slopeRatio));
      } else if (this.offRoadRoam && s.offTrack) {
        // Gentle controlled rally hops on steep desert dunes (never launches 20m into space!)
        const rawSlopeVy = Math.tan(Math.max(-0.42, Math.min(0.42, probeNow.slopePitch))) * Math.max(0, fwdVel);
        slopeVy = Math.min(3.8, Math.max(0, rawSlopeVy * 0.42));
      } else {
        // Planted tarmac/shoulder tracking: follow hill crests smoothly without unwanted launch!
        const flatTanLen = Math.max(0.2, Math.hypot(surface.tangent.x, surface.tangent.z));
        const slopeRatio = surface.tangent.y / flatTanLen;
        const alongSpeed = s.vel.x * surface.tangent.x + s.vel.z * surface.tangent.z;
        slopeVy = Math.min(1.6, Math.max(0, alongSpeed * slopeRatio * 0.55));
      }
      if (surface.isGap && s.vel.y > 0) {
        s.airborne = true;
      } else {
        s.vel.y = Math.max(0, slopeVy);
        s.airborne = false;
        s.airTime = 0;
      }
    } else if (s.pos.y > supportY + 0.36) {
      s.airborne = true;
      s.airTime += dt;
    }

    // Controlled lift kick strictly at the crest of The Jump lip (~2.0s airtime, crisp height!)
    if (surface.isGap && s.airTime < 0.08 && s.vel.y < 5.0 && Math.hypot(s.vel.x, s.vel.z) > 25) {
      const lipBoost = Math.min(6.4, Math.hypot(s.vel.x, s.vel.z) * 0.105);
      s.vel.y = Math.max(s.vel.y, lipBoost);
      s.airborne = true;
    }

    // Automatic anti-stuck watchdog: escape wall pins, obstacle wedges, sunken mesh traps, or sand bogs fast!
    const tryingToMove = input.throttle > 0.35 || input.brake > 0.35;
    if (tryingToMove && !surface.isGap && Math.hypot(s.vel.x, s.vel.z) < 2.2) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 0.65) {
        const pullSign = surface.lateralOffset >= 0 ? -1 : 1;
        const flatTanLen = Math.max(0.01, Math.hypot(surface.tangent.x, surface.tangent.z));
        const tx = surface.tangent.x / flatTanLen;
        const tz = surface.tangent.z / flatTanLen;
        if (!this.offRoadRoam) {
          s.pos.x += surface.right.x * pullSign * 3.8;
          s.pos.z += surface.right.z * pullSign * 3.8;
          s.yaw = Math.atan2(-tx, -tz);
          s.vel.x = tx * 14;
          s.vel.z = tz * 14;
        } else {
          // In free-roam gently clear obstacle & push forward along heading
          s.pos.x += nFwdX * 2.2;
          s.pos.z += nFwdZ * 2.2;
          s.vel.x = nFwdX * 12;
          s.vel.z = nFwdZ * 12;
        }
        const escProbe = this.probeVehicleGround(
          s.pos.x,
          s.pos.y + 1.0,
          s.pos.z,
          s.yaw,
          surface.sampleIndex,
          12,
          1,
          0,
          0
        );
        s.pos.y = Math.max(s.pos.y, escProbe.supportY + 0.2);
        s.groundY = escProbe.rawGroundY;
        s.vel.y = 0;
        this.stuckTimer = 0;
      }
    } else {
      this.stuckTimer = 0;
    }

    // Spring-damper suspension compression + curb rumble strips + rough lunar regolith & brake/launch squat pulses
    if (!s.airborne) {
      const spdNow = Math.hypot(s.vel.x, s.vel.z);
      const latAbs = Math.abs(surface.lateralOffset);
      const onCurbEdge =
        spdNow > 6.0 &&
        latAbs > surface.halfWidth - 1.35 &&
        latAbs < surface.halfWidth + 1.45;
      s.curbRumble = onCurbEdge ? Math.min(1, spdNow / 36) : 0;
      const curbOsc =
        s.curbRumble > 0.01
          ? Math.sin(s.s * 3.6) * s.curbRumble * 2.25
          : 0;
      const roughAmp = s.offTrack || probeNow.sandFactor > 0.25 ? 1.85 : 0.65;
      const bump =
        Math.sin(s.pos.x * 0.42 + s.pos.z * 0.37) *
        Math.cos(s.pos.z * 0.29 - s.pos.x * 0.23) *
        roughAmp *
        Math.min(1.2, spdNow / 24);
      const loadKick = input.brake * 1.05 - (s.boosting ? 0.56 : input.throttle * 0.22);
      s.suspensionVel += (bump + curbOsc + loadKick) * dt * 6.5;
      this.airPitchTrim *= Math.exp(-10.0 * dt);
    } else {
      // Unload suspension downward gently while airborne for full shock droop
      s.suspensionVel += (-0.22 - s.suspensionCompression) * 9.0 * dt;
      // Subtle W/S mid-air nose pitch trim so players can nail flat lunar landings!
      if (s.airTime > 0.06) {
        const pitchCmd = input.brake - input.throttle; // S lifts nose (+), W dips nose (-) to match landing slope
        const targetTrim = pitchCmd * 0.32;
        this.airPitchTrim += (targetTrim - this.airPitchTrim) * (1 - Math.exp(-4.8 * dt));
      }
    }
    s.airPitchOffset = this.airPitchTrim;
    const springF = -48 * s.suspensionCompression - 8.8 * s.suspensionVel;
    s.suspensionVel += springF * dt;
    s.suspensionCompression = Math.max(-0.26, Math.min(0.52, s.suspensionCompression + s.suspensionVel * dt));

    // Derived speed & 5-speed sequential gearbox with hysteresis (prevents gear hunting!)
    s.speedMs = Math.hypot(s.vel.x, s.vel.z);
    s.speedKmh = s.speedMs * 3.6;
    s.driftSlipAngle = Math.atan2(latVel, Math.max(4, Math.abs(fwdVel)));
    s.wheelSpin += (fwdVel / 0.52) * dt;

    const prevGear = s.gearNum;
    if (fwdVel < -1.2) {
      s.gear = 'R';
      s.gearNum = 0;
    } else {
      const upSpeeds = [0, 42, 82, 126, 172];
      const downSpeeds = [0, 36, 76, 120, 166];
      let nextGear = Math.max(1, prevGear);
      while (nextGear < 5 && s.speedKmh >= upSpeeds[nextGear]) nextGear++;
      while (nextGear > 1 && s.speedKmh < downSpeeds[nextGear - 1]) nextGear--;
      s.gearNum = nextGear;
      s.gear = String(nextGear);
      if (nextGear > prevGear && prevGear >= 1 && s.speedKmh > 30 && !s.airborne && input.throttle > 0.15) {
        s.upshiftEvent = true;
        s.shiftKick = 1.0;
        this.shiftTimer = 0.085;
      }
    }

    // Authentic sequential RPM curve (0.14..0.98) across active gear band
    if (s.gearNum === 0) {
      s.engineRpm = Math.min(0.92, 0.2 + (Math.abs(fwdVel) / PHYSICS_CONSTANTS.reverseMaxSpeed) * 0.65);
    } else {
      const bandLow = s.gearNum === 1 ? 0 : s.gearNum === 2 ? 36 : s.gearNum === 3 ? 76 : s.gearNum === 4 ? 120 : 166;
      const bandHigh = s.gearNum === 1 ? 42 : s.gearNum === 2 ? 82 : s.gearNum === 3 ? 126 : s.gearNum === 4 ? 172 : 242;
      const rawBand = Math.max(0, Math.min(1, (s.speedKmh - bandLow) / Math.max(10, bandHigh - bandLow)));
      const shiftDip = this.shiftTimer > 0.045 ? 0.18 : 0;
      const targetRpm = Math.max(0.14, Math.min(0.98, 0.22 + rawBand * 0.72 + (s.boosting ? 0.06 : 0) - shiftDip));
      s.engineRpm += (targetRpm - s.engineRpm) * (1 - Math.exp(-16.0 * dt));
    }

    // Separate terrain-plane alignment (for wheels/root) from dynamic chassis pitch/roll (squat/dive/lean)!
    const slopeDamp = 1 - Math.exp(-(s.airborne ? 6.5 : 16.0) * dt);
    const targetSlopePitch = s.airborne
      ? Math.max(-0.34, Math.min(0.36, s.vel.y * 0.032 + this.airPitchTrim))
      : probeNow.slopePitch;
    const targetSlopeRoll = s.airborne ? 0 : probeNow.slopeRoll;
    s.slopePitch += (targetSlopePitch - s.slopePitch) * slopeDamp;
    s.slopeRoll += (targetSlopeRoll - s.slopeRoll) * slopeDamp;

    const launchFactor = 1 - Math.min(1, s.speedMs / 36);
    const targetPitch = s.airborne
      ? targetSlopePitch
      : probeNow.slopePitch +
        (s.boosting ? 0.056 : input.throttle * (0.018 + launchFactor * 0.014)) +
        s.shiftKick * 0.022 -
        input.brake * (0.036 + Math.min(0.018, s.speedMs / 180));
    const rollSpeedScale = Math.min(1.28, s.speedMs / 26);
    const slipLean = Math.max(-0.088, Math.min(0.088, latVel * 0.0085));
    const cornerRoll = Math.max(
      -0.165,
      Math.min(0.165, -this.steerSmoothed * 0.125 * rollSpeedScale + slipLean)
    );
    const targetRoll = s.airborne ? -this.steerSmoothed * 0.065 : probeNow.slopeRoll + cornerRoll;

    const damp = 1 - Math.exp(-12.2 * dt);
    s.pitch += (targetPitch - s.pitch) * damp;
    s.roll += (targetRoll - s.roll) * damp;

    // Wrong-way check (stay quiet when intentionally exploring far off-road on mountains!)
    const dot = nFwdX * surface.tangent.x + nFwdZ * surface.tangent.z;
    const exploringMountains = this.offRoadRoam && Math.abs(surface.lateralOffset) > surface.halfWidth + 28;
    s.wrongWay = !exploringMountains && s.speedMs > 3.0 && dot < -0.35;
  }
}
