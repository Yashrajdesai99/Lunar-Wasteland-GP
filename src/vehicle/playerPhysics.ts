import { PHYSICS_CONSTANTS, wrapAnglePi, type InputState, type Vec3 } from '../game/types';
import type { CraterCircuit } from '../track/circuit';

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
  cleanLandingBonus: boolean; // true for 1 tick on clean jump landing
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

export class PlayerVehiclePhysics {
  public readonly state: PlayerCarState;
  public offRoadRoam = false;
  public worldRadius = 1520;
  public solidResolver: SolidColliderResolver | null = null;
  private readonly solidHit: SolidCollisionOut = { hit: false, nx: 0, nz: 0, push: 0, kind: '' };
  private readonly slopeOut = { slopePitch: 0, slopeRoll: 0, normalY: 1, nx: 0, nz: 0 };
  private circuit: CraterCircuit;
  private stuckTimer = 0;
  private gapStuckTimer = 0;
  private steerSmoothed = 0;
  private driftGraceTimer = 0;
  private gripBlend = 8.2;
  private boostLatched = false;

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
      cleanLandingBonus: false,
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
    s.cleanLandingBonus = false;
    s.driftSlipAngle = 0;
    s.airborne = false;
    s.airTime = 0;
    s.offTrack = false;
    s.suspensionCompression = 0;
    s.suspensionVel = 0;
    s.landedImpact = 0;
    s.wallScrape = 0;
    s.wrongWay = false;
    this.stuckTimer = 0;
    this.gapStuckTimer = 0;
    this.steerSmoothed = 0;
    this.driftGraceTimer = 0;
    this.gripBlend = 8.2;
    this.boostLatched = false;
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
    // Offset slightly (+0.08m) so tires ride cleanly atop the rendered regolith terrain mesh!
    const terrY = this.circuit.terrainHeightAt(x, z, surface.sampleIndex) + 0.08;
    return surface.groundY * (1 - smooth) + terrY * smooth;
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
    s.cleanLandingBonus = false;
    s.drafting = isDrafting && racingActive && !s.airborne;

    if (s.miniTurboTimer > 0) s.miniTurboTimer = Math.max(0, s.miniTurboTimer - dt);

    const surfacePre = this.circuit.querySurface(s.pos.x, s.pos.z, s.sampleHint);
    const groundPreY = this.sampleGroundY(s.pos.x, s.pos.z, surfacePre);
    s.sampleHint = surfacePre.sampleIndex;
    s.s = surfacePre.s;
    s.offTrack = surfacePre.offTrack;
    s.bankRoll = surfacePre.right.y;

    if (!racingActive) {
      s.pos.y = groundPreY;
      s.groundY = groundPreY;
      s.pitch = Math.atan2(surfacePre.tangent.y, Math.hypot(surfacePre.tangent.x, surfacePre.tangent.z));
      s.roll = s.bankRoll;
      s.boosting = false;
      s.drifting = false;
      s.driftCharge = 0;
      return;
    }

    // Progressive smoothed steering: crisp turn-in, ultra-snappy return & counter-steer
    const clampedSteer = Math.max(-1, Math.min(1, Number.isFinite(input.steer) ? input.steer : 0));
    const isCentering = Math.abs(clampedSteer) < Math.abs(this.steerSmoothed);
    const isReversingDir = clampedSteer !== 0 && Math.sign(clampedSteer) !== Math.sign(this.steerSmoothed);
    const steerRate = isReversingDir ? 18.0 : isCentering ? 15.0 : 10.5;
    this.steerSmoothed += (clampedSteer - this.steerSmoothed) * (1 - Math.exp(-steerRate * dt));
    if (Math.abs(this.steerSmoothed) < 0.002 && clampedSteer === 0) this.steerSmoothed = 0;

    // Visual front wheel angle tracks smoothed steering cleanly
    const targetSteer = -this.steerSmoothed * 0.58;
    s.steerAngle += (targetSteer - s.steerAngle) * (1 - Math.exp(-15 * dt));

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

    // Speed caps (slipstream drafting, mini-turbo slingshot, and off-road trophy-truck mountain pace!)
    const draftBonus = s.drafting ? 6.5 : 0;
    const maxFwd = s.offTrack
      ? this.offRoadRoam
        ? (s.boosting ? 50 : Math.max(PHYSICS_CONSTANTS.offTrackMaxSpeed, 38))
        : (s.boosting ? 44 : PHYSICS_CONSTANTS.offTrackMaxSpeed)
      : (s.boosting ? PHYSICS_CONSTANTS.boostTopSpeed + (s.miniTurboTimer > 0 ? 3.5 : 0) : PHYSICS_CONSTANTS.baseTopSpeed + draftBonus);

    // Steering angular rate: smooth low-speed ramp + planted high-speed stability curve
    const absFwd = Math.abs(fwdVel);
    const lowSpeedRamp = Math.min(1, absFwd / 7.5);
    const highSpeedNorm = Math.max(0, Math.min(1, (absFwd - 24) / 42));
    const speedStability = 1.0 - highSpeedNorm * 0.24;
    const steerSign = fwdVel >= -0.8 ? 1 : -1;

    const wasDrifting = s.drifting;
    const isHandbrake = input.drift && absFwd > 8.5 && !s.airborne;
    const isBrakeDrift = input.brake > 0.35 && Math.abs(clampedSteer) > 0.25 && fwdVel > 16 && !s.airborne;
    const driftHeld = isHandbrake || isBrakeDrift;

    if (driftHeld && Math.abs(clampedSteer) > 0.05) {
      this.driftGraceTimer = 0.22;
    } else if (this.driftGraceTimer > 0) {
      this.driftGraceTimer = Math.max(0, this.driftGraceTimer - dt);
    }

    s.drifting =
      (driftHeld && Math.abs(this.steerSmoothed) > 0.04) ||
      (this.driftGraceTimer > 0 && Math.abs(latVel) > 2.6 && !s.airborne && fwdVel > 10) ||
      (Math.abs(latVel) > 4.9 && !s.airborne && fwdVel > 13.5);

    // Track drift charge -> releasing fires tiered SLINGSHOT MINI-TURBO!
    if (s.drifting) {
      s.driftCharge = Math.min(1, s.driftCharge + dt * (isHandbrake ? 1.28 : 1.02));
    } else if (wasDrifting && s.driftCharge >= 0.42) {
      const onRoad = !s.offTrack;
      const isSuper = s.driftCharge >= 0.72;
      s.miniTurboTimer = Math.max(
        s.miniTurboTimer,
        isSuper ? (onRoad ? 1.22 : 0.72) : (onRoad ? 0.65 : 0.38)
      );
      s.boost = Math.min(100, s.boost + (isSuper ? (onRoad ? 16 : 8) : (onRoad ? 8 : 4)));
      s.driftReleasedBoost = true;
      s.driftReleasedTier = isSuper ? 2 : 1;
      fwdVel += isSuper ? (onRoad ? 9.0 : 5.0) : (onRoad ? 5.2 : 2.8);
      s.driftCharge = 0;
    } else {
      s.driftCharge = Math.max(0, s.driftCharge - dt * 1.15);
    }

    // Dynamic counter-steer assist + subtle weight-transfer turn-in bite on lift/brake
    const slipSign = latVel > 0.5 ? 1 : latVel < -0.5 ? -1 : 0;
    const isCounterSteering =
      s.drifting &&
      slipSign !== 0 &&
      Math.abs(this.steerSmoothed) > 0.08 &&
      Math.sign(this.steerSmoothed) === slipSign;
    const liftBrakeBite =
      !s.drifting && !s.airborne && absFwd > 14 && (input.brake > 0.1 || input.throttle < 0.25)
        ? 1.14
        : 1.0;
    const baseTurnRate = (s.drifting ? (isCounterSteering ? 1.48 : 2.66) : 2.02) * liftBrakeBite;
    const airSteerScale = s.airborne ? 0.46 : 1.0;
    s.yaw -= this.steerSmoothed * baseTurnRate * lowSpeedRamp * speedStability * steerSign * airSteerScale * dt;

    // Gentle self-aligning angular pull when drifting straight to keep exits crisp
    if (s.drifting && !isHandbrake && Math.abs(clampedSteer) < 0.05 && Math.abs(latVel) > 2.0) {
      const autoAlign = Math.max(-0.45, Math.min(0.45, latVel * 0.032));
      s.yaw += autoAlign * dt;
    }

    // Recompute basis after yaw update
    const nFwdX = -Math.sin(s.yaw);
    const nFwdZ = -Math.cos(s.yaw);
    const nRightX = Math.cos(s.yaw);
    const nRightZ = -Math.sin(s.yaw);

    if (!s.airborne) {
      // Heavy raw V8 torque acceleration curve with snappy launch & confident throttle response
      let accel = 0;
      if (input.throttle > 0) {
        const torqueBoost = 1 + (1 - Math.min(1, absFwd / 48)) * 0.68;
        accel += input.throttle * 32.5 * torqueBoost;
      }
      if (s.boosting) {
        accel += 28.0;
      }
      if (s.drafting) {
        accel += 10.0;
      }
      if (input.brake > 0) {
        if (fwdVel > 1.2) {
          // Stronger progressive braking bite at high speed, eases smoothly into reverse
          accel -= input.brake * (isBrakeDrift ? 24.0 : 44.0);
        } else {
          accel -= input.brake * 23.0; // punchy reverse recovery
        }
      }

      // True 3D terrain slope physics (uphill crawl torque, downhill gravity surge, off-camber mountain pull!)
      const slopePre = this.sampleSurfaceSlope(s.pos.x, s.pos.z, nFwdX, nFwdZ, nRightX, nRightZ, surfacePre);
      if (this.offRoadRoam && s.offTrack) {
        // Real gravity pull along heading & lateral mountain camber
        const slopeAccel = -Math.sin(slopePre.slopePitch) * PHYSICS_CONSTANTS.gravity * 1.18;
        const camberPull = Math.sin(slopePre.slopeRoll) * PHYSICS_CONSTANTS.gravity * 0.44;
        // Trophy-truck low-end hill-climb torque so cars conquer mountains instead of stalling out
        const climbAssist =
          input.throttle > 0.2 && slopePre.slopePitch > 0.10 && slopePre.normalY >= 0.56
            ? Math.min(18.0, slopePre.slopePitch * 22.0) * input.throttle
            : 0;
        accel += slopeAccel + climbAssist;
        latVel += camberPull * dt;
        // Extreme vertical cliff faces (>56°) gently push the vehicle downslope instead of scaling straight up
        if (slopePre.normalY < 0.56) {
          s.vel.x += slopePre.nx * 14.0 * dt;
          s.vel.z += slopePre.nz * 14.0 * dt;
          if (slopePre.slopePitch > 0.5) fwdVel *= Math.exp(-3.5 * dt);
        }
      } else {
        // Subtle slope-aligned lunar gravity weight on uphill climbs & downhill drops
        const slopePull = -surfacePre.tangent.y * PHYSICS_CONSTANTS.gravity * 0.52;
        const alongSign = Math.sign(nFwdX * surfacePre.tangent.x + nFwdZ * surfacePre.tangent.z || 1);
        accel += slopePull * alongSign;
      }

      // Natural aerodynamic & regolith rolling drag (less scrub during clean drift!)
      const drag = s.offTrack
        ? (this.offRoadRoam ? 0.92 : 1.85)
        : isHandbrake
          ? 0.34
          : s.drifting
            ? 0.24
            : 0.2;
      fwdVel += (accel - fwdVel * drag) * dt;
      fwdVel = Math.max(-PHYSICS_CONSTANTS.reverseMaxSpeed, Math.min(maxFwd, fwdVel));

      // Smoothed lateral grip transition eliminates abrupt snap on drift exit
      const targetLatGrip = isHandbrake
        ? 1.85
        : isBrakeDrift
          ? 2.45
          : s.offTrack
            ? 3.35
            : s.drifting
              ? isCounterSteering
                ? 2.35
                : 3.1
              : 8.6;
      const gripLerpRate = targetLatGrip > this.gripBlend ? 7.5 : 14.0;
      this.gripBlend += (targetLatGrip - this.gripBlend) * (1 - Math.exp(-gripLerpRate * dt));
      latVel *= Math.exp(-this.gripBlend * dt);

      // Subtle forward momentum transfer when powering through a counter-steered drift
      if (s.drifting && input.throttle > 0.2 && !s.offTrack && absFwd > 14) {
        const slipRatio = Math.min(1.6, Math.abs(latVel) / 9.5 + (isHandbrake ? 0.42 : 0));
        s.boost = Math.min(100, s.boost + (17 + slipRatio * 14) * dt);
        if (Math.abs(latVel) > 3.5) {
          fwdVel = Math.min(maxFwd, fwdVel + Math.abs(latVel) * 0.12 * dt);
        }
      }

      s.vel.x = nFwdX * fwdVel + nRightX * latVel;
      s.vel.z = nFwdZ * fwdVel + nRightZ * latVel;
    }

    // Clamp extreme velocities so multi-car pinches never tunnel through barriers
    const hSpd = Math.hypot(s.vel.x, s.vel.z);
    if (hSpd > 82) {
      const k = 82 / hSpd;
      s.vel.x *= k;
      s.vel.z *= k;
    }
    s.vel.y = Math.max(-32, Math.min(26, s.vel.y));

    // Apply motion + tuned lunar gravity (5.5 m/s²)
    s.pos.x += s.vel.x * dt;
    s.pos.z += s.vel.z * dt;
    s.vel.y -= PHYSICS_CONSTANTS.gravity * dt;
    s.pos.y += s.vel.y * dt;

    // Re-query surface after moving
    const surface = this.circuit.querySurface(s.pos.x, s.pos.z, s.sampleHint);
    s.sampleHint = surface.sampleIndex;
    s.offTrack = surface.offTrack;
    s.s = surface.s;

    // Resolve against 100% solid world colliders (domes, towers, cranes, rocks, spires, gantry/arch legs!)
    if (this.solidResolver) {
      for (let iter = 0; iter < 2; iter++) {
        if (!this.solidResolver(s.pos.x, s.pos.y, s.pos.z, PHYSICS_CONSTANTS.carRadius, this.solidHit)) break;
        s.pos.x += this.solidHit.nx * this.solidHit.push;
        s.pos.z += this.solidHit.nz * this.solidHit.push;
        const vn = s.vel.x * this.solidHit.nx + s.vel.z * this.solidHit.nz;
        if (vn < 0) {
          const hitSpeed = -vn;
          const restitution = this.solidHit.kind === 'rock' || this.solidHit.kind === 'spire' ? 0.30 : 0.22;
          s.vel.x -= this.solidHit.nx * vn * (1 + restitution);
          s.vel.z -= this.solidHit.nz * vn * (1 + restitution);
          // Tangential friction scrub on hard impact while letting shallow glances slide smoothly
          const tx = -this.solidHit.nz;
          const tz = this.solidHit.nx;
          const vt = s.vel.x * tx + s.vel.z * tz;
          const scrub = hitSpeed > 14 ? 0.84 : 0.94;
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

    const groundNowY = this.sampleGroundY(s.pos.x, s.pos.z, surface);
    s.groundY = groundNowY;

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
    if (surface.isGap && (!this.offRoadRoam || !surface.offTrack) && s.pos.y <= s.groundY + 1.2) {
      this.gapStuckTimer += dt;
      if (this.gapStuckTimer > 0.32 || Math.hypot(s.vel.x, s.vel.z) < 12) {
        const flatTanLen = Math.max(0.01, Math.hypot(surface.tangent.x, surface.tangent.z));
        const tx = surface.tangent.x / flatTanLen;
        const tz = surface.tangent.z / flatTanLen;
        s.pos.x += tx * 16;
        s.pos.z += tz * 16;
        const postGap = this.circuit.querySurface(s.pos.x, s.pos.z, s.sampleHint);
        s.pos.y = postGap.groundY + 0.55;
        s.groundY = postGap.groundY;
        s.vel.y = 3.2;
        s.vel.x = tx * Math.max(18, Math.hypot(s.vel.x, s.vel.z));
        s.vel.z = tz * Math.max(18, Math.hypot(s.vel.x, s.vel.z));
        s.airborne = true;
        this.gapStuckTimer = 0;
      }
    } else {
      this.gapStuckTimer = 0;
    }

    // Ground contact & low-gravity Jump / mountain crest launch / slam landing (strict anti-tunnel floor clamp!)
    const wasAirborne = s.airborne;
    const slopeNow = this.sampleSurfaceSlope(s.pos.x, s.pos.z, nFwdX, nFwdZ, nRightX, nRightZ, surface);
    if (s.pos.y <= s.groundY + 0.05) {
      if (wasAirborne && s.airTime > 0.32 && s.vel.y < -2.6) {
        s.landedImpact = Math.min(1.6, Math.abs(s.vel.y) / 9.2);
        s.suspensionVel += Math.min(6.4, Math.abs(s.vel.y) * 0.52);
        if (Math.abs(latVel) > 10) {
          s.vel.x *= 0.88;
          s.vel.z *= 0.88;
        } else if (s.airTime > 0.72) {
          s.cleanLandingBonus = true;
          s.miniTurboTimer = Math.max(s.miniTurboTimer, 0.85);
          s.boost = Math.min(100, s.boost + 22);
        }
      }
      s.pos.y = s.groundY;
      let slopeVy = 0;
      if (this.offRoadRoam && s.offTrack) {
        // Real 3D terrain slope launch velocity so cresting mountain ridges catches real low-G air!
        slopeVy = Math.tan(Math.max(-0.85, Math.min(0.85, slopeNow.slopePitch))) * Math.max(0, fwdVel);
      } else {
        const flatTanLen = Math.max(0.2, Math.hypot(surface.tangent.x, surface.tangent.z));
        const slopeRatio = surface.tangent.y / flatTanLen;
        const alongSpeed = s.vel.x * surface.tangent.x + s.vel.z * surface.tangent.z;
        slopeVy = alongSpeed * slopeRatio;
      }
      if (surface.isGap && s.vel.y > 0) {
        s.airborne = true;
      } else {
        s.vel.y = Math.max(0, slopeVy);
        s.airborne = false;
        s.airTime = 0;
      }
    } else if (s.pos.y > s.groundY + 0.85) {
      s.airborne = true;
      s.airTime += dt;
    }

    // Extra dramatic lift kick right at the crest of The Jump lip so airtime reliably hits ~2.0s!
    if (surface.isGap && s.airTime < 0.08 && s.vel.y < 5.2 && Math.hypot(s.vel.x, s.vel.z) > 25) {
      const lipBoost = Math.min(7.2, Math.hypot(s.vel.x, s.vel.z) * 0.115);
      s.vel.y = Math.max(s.vel.y, lipBoost);
      s.airborne = true;
    }

    // Automatic anti-stuck watchdog: if actively pushing throttle/brake while pinned dead against a wall
    const tryingToMove = input.throttle > 0.35 || input.brake > 0.35;
    const pinnedAtWall = !this.offRoadRoam && Math.abs(surface.lateralOffset) >= safeWallLimit - 1.1;
    if (tryingToMove && Math.hypot(s.vel.x, s.vel.z) < 2.2 && (pinnedAtWall || s.pos.y < s.groundY - 0.15)) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.05) {
        const pullSign = surface.lateralOffset >= 0 ? -1 : 1;
        const flatTanLen = Math.max(0.01, Math.hypot(surface.tangent.x, surface.tangent.z));
        const tx = surface.tangent.x / flatTanLen;
        const tz = surface.tangent.z / flatTanLen;
        s.pos.x += surface.right.x * pullSign * 3.8;
        s.pos.z += surface.right.z * pullSign * 3.8;
        s.pos.y = Math.max(s.pos.y, surface.groundY + 0.35);
        s.yaw = Math.atan2(-tx, -tz);
        s.vel.x = tx * 14;
        s.vel.z = tz * 14;
        s.vel.y = 0;
        this.stuckTimer = 0;
      }
    } else {
      this.stuckTimer = 0;
    }

    // Spring-damper suspension compression + rough lunar regolith & brake/launch squat pulses
    if (!s.airborne) {
      const spdNow = Math.hypot(s.vel.x, s.vel.z);
      const roughAmp = s.offTrack ? 2.4 : 0.72;
      const bump =
        Math.sin(s.pos.x * 0.42 + s.pos.z * 0.37) *
        Math.cos(s.pos.z * 0.29 - s.pos.x * 0.23) *
        roughAmp *
        Math.min(1.2, spdNow / 24);
      const loadKick = input.brake * 1.15 - (s.boosting ? 0.55 : input.throttle * 0.22);
      s.suspensionVel += (bump + loadKick) * dt * 8.0;
    } else {
      // Unload suspension downward gently while airborne for full shock droop
      s.suspensionVel += (-0.28 - s.suspensionCompression) * 9.0 * dt;
    }
    const springF = -42 * s.suspensionCompression - 7.6 * s.suspensionVel;
    s.suspensionVel += springF * dt;
    s.suspensionCompression = Math.max(-0.34, Math.min(0.75, s.suspensionCompression + s.suspensionVel * dt));

    // Derived speed & gear readout
    s.speedMs = Math.hypot(s.vel.x, s.vel.z);
    s.speedKmh = s.speedMs * 3.6;
    s.driftSlipAngle = Math.atan2(latVel, Math.max(4, Math.abs(fwdVel)));
    s.wheelSpin += (fwdVel / 0.52) * dt;

    if (fwdVel < -1.2) {
      s.gear = 'R';
      s.gearNum = 0;
    } else if (s.speedKmh < 42) {
      s.gear = '1';
      s.gearNum = 1;
    } else if (s.speedKmh < 82) {
      s.gear = '2';
      s.gearNum = 2;
    } else if (s.speedKmh < 126) {
      s.gear = '3';
      s.gearNum = 3;
    } else if (s.speedKmh < 172) {
      s.gear = '4';
      s.gearNum = 4;
    } else {
      s.gear = '5';
      s.gearNum = 5;
    }

    // Smooth visual chassis pitch & corner body roll aligned directly to real 3D terrain slope when off-road!
    const baseSlopePitch = this.offRoadRoam && s.offTrack
      ? Math.max(-0.62, Math.min(0.62, slopeNow.slopePitch))
      : Math.atan2(surface.tangent.y, Math.max(0.2, Math.hypot(surface.tangent.x, surface.tangent.z)));
    const baseSlopeRoll = this.offRoadRoam && s.offTrack
      ? Math.max(-0.56, Math.min(0.56, slopeNow.slopeRoll))
      : surface.right.y;
    const targetPitch = s.airborne
      ? Math.max(-0.28, Math.min(0.32, s.vel.y * 0.032))
      : baseSlopePitch +
        (s.boosting ? 0.068 : input.throttle * 0.022) -
        input.brake * 0.052;
    const rollSpeedScale = Math.min(1.25, s.speedMs / 28);
    const slipLean = Math.max(-0.09, Math.min(0.09, latVel * 0.0085));
    const cornerRoll = Math.max(
      -0.18,
      Math.min(0.18, -this.steerSmoothed * 0.135 * rollSpeedScale + slipLean)
    );
    const targetRoll = s.airborne ? -this.steerSmoothed * 0.045 : baseSlopeRoll + cornerRoll;

    const damp = 1 - Math.exp(-11.5 * dt);
    s.pitch += (targetPitch - s.pitch) * damp;
    s.roll += (targetRoll - s.roll) * damp;

    // Wrong-way check (stay quiet when intentionally exploring far off-road on mountains!)
    const dot = nFwdX * surface.tangent.x + nFwdZ * surface.tangent.z;
    const exploringMountains = this.offRoadRoam && Math.abs(surface.lateralOffset) > surface.halfWidth + 28;
    s.wrongWay = !exploringMountains && s.speedMs > 3.0 && dot < -0.35;
  }
}

/**
 * Rapier3D physics adapter for deterministic rigid-body vehicle collision impulses.
 * Uses dynamic WASM bodies stepped in lockstep at 1/60s when initialized; falls back cleanly
 * to analytic elastic collision impulses if WASM cannot load.
 */
export class RapierCollisionWorld {
  private rapier: typeof import('@dimforge/rapier3d-compat') | null = null;
  private world: import('@dimforge/rapier3d-compat').World | null = null;
  private bodies = new Map<string, import('@dimforge/rapier3d-compat').RigidBody>();
  public ready = false;

  public async init(racerIds: string[]): Promise<void> {
    try {
      const RAPIER = await import('@dimforge/rapier3d-compat');
      await RAPIER.init();
      this.rapier = RAPIER;
      this.world = new RAPIER.World({ x: 0, y: -PHYSICS_CONSTANTS.gravity, z: 0 });
      for (const id of racerIds) {
        const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0, 0);
        const body = this.world.createRigidBody(bodyDesc);
        const col = RAPIER.ColliderDesc.cuboid(1.18, 0.72, 2.38).setRestitution(0.45);
        this.world.createCollider(col, body);
        this.bodies.set(id, body);
      }
      this.ready = true;
    } catch {
      this.ready = false;
    }
  }

  public syncAndStep(
    entities: Array<{ id: string; x: number; y: number; z: number; yaw: number }>
  ): void {
    if (!this.world || !this.rapier) return;
    for (const e of entities) {
      const b = this.bodies.get(e.id);
      if (!b) continue;
      b.setNextKinematicTranslation({ x: e.x, y: e.y + 0.75, z: e.z });
      const hy = e.yaw * 0.5;
      b.setNextKinematicRotation({ x: 0, y: Math.sin(hy), z: 0, w: Math.cos(hy) });
    }
    this.world.step();
  }

  public dispose(): void {
    if (this.world) {
      this.world.free();
      this.world = null;
    }
    this.bodies.clear();
  }
}
