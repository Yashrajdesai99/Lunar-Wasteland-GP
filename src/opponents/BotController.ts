import type { BotProfile, DifficultyConfig, Quat, Vec3 } from '../game/types';
import { PHYSICS_CONSTANTS, wrapAnglePi } from '../game/types';
import { TRACK_SCALE, type CraterCircuit } from '../track/circuit';
import type { GroundHitOut, GroundSamplerFn } from '../track/meshRaycaster';
import type { OpponentController, OpponentState, OpponentUpdateContext } from './OpponentController';

function yawPitchRollToQuat(yaw: number, pitch: number, roll: number): Quat {
  // YXZ Euler -> quaternion matching Three.js vehicle heading (forward = -Z)
  const cy = Math.cos(yaw * 0.5);
  const sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5);
  const sp = Math.sin(pitch * 0.5);
  const cr = Math.cos(roll * 0.5);
  const sr = Math.sin(roll * 0.5);

  return {
    x: cy * sp * cr + sy * cp * sr,
    y: sy * cp * cr - cy * sp * sr,
    z: cy * cp * sr - sy * sp * cr,
    w: cy * cp * cr + sy * sp * sr,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function wrapAngle(a: number): number {
  return wrapAnglePi(a);
}

// Deterministic fast pseudo-random for reproducible bot quirks
function hashNoise(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export class BotController implements OpponentController {
  public readonly id: string;
  public readonly name: string;
  public readonly number: string;
  public readonly archetype;
  public readonly archetypeLabel: string;
  public readonly color: string;
  public readonly accent: string;

  private readonly profile: BotProfile;
  private readonly circuit: CraterCircuit;
  private difficulty: DifficultyConfig;
  public groundSampler: GroundSamplerFn | null = null;
  private readonly gHit: GroundHitOut = {
    hit: false,
    y: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    looseSand: false,
    surface: 'road',
    sampleIndex: 0,
  };

  private pos: Vec3 = { x: 0, y: 0, z: 0 };
  private vel: Vec3 = { x: 0, y: 0, z: 0 };
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private speedMs = 0;
  private s = 0;
  private sampleHint = 0;
  private targetLane = 0; // meters from center
  private smoothedLane = 0; // smoothly damped lane eliminates robotic side-snapping
  private laneTimer = 0;
  private revengeTimer = 0;
  private revengeTargetId: string | null = null;
  private nitroCharge = 60;
  private boosting = false;
  private braking = false;
  private drifting = false;
  private drafting = false;
  private draftTimer = 0;
  private draftPassTimer = 0;
  private draftPassSide = 1;
  private driftCharge = 0;
  private miniTurboTimer = 0;
  private blockCooldown = 0;
  private lastBlockSign = 0;
  private isAce = false;
  private aiIntent: 'race' | 'draft' | 'overtake' | 'block' | 'ram' | 'revenge' | 'overdrive' = 'race';
  private airborne = false;
  private steerAngle = 0;
  private wheelSpin = 0;
  private damagePoints = 0;
  private mistakeTimer = 0;
  private mistakeBias = 0;
  private stuckTimer = 0;
  private gapStuckTimer = 0;
  private seedOffset: number;

  // Synced back from raceState so HUD/debug can inspect through OpponentController
  public lap = 1;
  public checkpoint = 0;
  public progress = 0;

  constructor(profile: BotProfile, circuit: CraterCircuit, difficulty: DifficultyConfig) {
    this.id = profile.id;
    this.name = profile.name;
    this.number = profile.number;
    this.archetype = profile.archetype;
    this.archetypeLabel = profile.carLabel;
    this.color = profile.color;
    this.accent = profile.accent;
    this.profile = profile;
    this.circuit = circuit;
    this.difficulty = difficulty;
    this.seedOffset = profile.gridSlot * 17.3;
  }

  public setDifficulty(diff: DifficultyConfig): void {
    this.difficulty = diff;
  }

  public setAce(ace: boolean): void {
    this.isAce = ace;
  }

  public reset(position: Vec3, yaw: number, initialS: number): void {
    this.pos = { ...position };
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = yaw;
    this.pitch = 0;
    this.roll = 0;
    this.speedMs = 0;
    this.s = initialS;
    this.sampleHint = this.circuit.querySurface(position.x, position.z).sampleIndex;
    this.targetLane = this.profile.preferredLane * 7;
    this.smoothedLane = this.targetLane;
    this.laneTimer = 0;
    this.revengeTimer = 0;
    this.revengeTargetId = null;
    this.nitroCharge = this.archetype === 'nitro_addict' ? 100 : 50;
    this.boosting = false;
    this.braking = false;
    this.drifting = false;
    this.drafting = false;
    this.draftTimer = 0;
    this.draftPassTimer = 0;
    this.draftPassSide = this.profile.preferredLane >= 0 ? -1 : 1;
    this.driftCharge = 0;
    this.miniTurboTimer = 0;
    this.blockCooldown = 0;
    this.lastBlockSign = 0;
    this.aiIntent = 'race';
    this.airborne = false;
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.damagePoints = 0;
    this.mistakeTimer = 0;
    this.mistakeBias = 0;
    this.stuckTimer = 0;
    this.gapStuckTimer = 0;
    this.lap = 1;
    this.checkpoint = 0;
    this.progress = 0;
  }

  public nudgePosition(dx: number, dz: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dz)) return;
    this.pos.x += dx;
    this.pos.z += dz;
  }

  private sampleBotGroundY(x: number, y: number, z: number, fallbackY: number): number {
    if (!this.groundSampler) return fallbackY;
    const ok = this.groundSampler(x, y, z, this.gHit, this.sampleHint);
    if (!ok) return fallbackY;
    return this.gHit.y - (this.gHit.looseSand ? 0.04 : 0.008);
  }

  public clampToTrack(): void {
    const surface = this.circuit.querySurface(this.pos.x, this.pos.z, this.sampleHint);
    this.sampleHint = surface.sampleIndex;
    const safeWallLimit = Math.max(2, surface.hardWallClamp - 0.25);
    if (Math.abs(surface.lateralOffset) > safeWallLimit) {
      const sign = surface.lateralOffset > 0 ? 1 : -1;
      const overshoot = Math.abs(surface.lateralOffset) - safeWallLimit;
      this.pos.x -= surface.right.x * sign * overshoot;
      this.pos.z -= surface.right.z * sign * overshoot;
    }
    const gY = this.sampleBotGroundY(this.pos.x, this.pos.y, this.pos.z, surface.groundY);
    if (this.pos.y < gY) {
      this.pos.y = gY;
    }
  }

  public applyImpact(impulse: Vec3, damageDelta: number, attackerId?: string): void {
    this.vel.x += impulse.x;
    this.vel.y += impulse.y * 0.4;
    this.vel.z += impulse.z;
    this.damagePoints = clamp(this.damagePoints + damageDelta, 0, 100);

    // Revenge vendetta tuned by personality: Rammer snaps fast & stays angry longest!
    if (attackerId) {
      if (this.archetype === 'rammer') {
        this.revengeTargetId = attackerId;
        this.revengeTimer = 9.5;
      } else if (
        this.archetype === 'wildcard' ||
        this.archetype === 'blocker' ||
        this.profile.aggression > 0.55 ||
        damageDelta > 6.5
      ) {
        this.revengeTargetId = attackerId;
        this.revengeTimer = 5.8;
      } else if (damageDelta > 10.5) {
        this.revengeTargetId = attackerId;
        this.revengeTimer = 4.0;
      }
    }
  }

  public update(rawDt: number, ctx: OpponentUpdateContext): void {
    const dt = Math.min(0.05, Math.max(0.001, Number.isFinite(rawDt) ? rawDt : PHYSICS_CONSTANTS.fixedDt));
    if (
      !Number.isFinite(this.pos.x) ||
      !Number.isFinite(this.pos.y) ||
      !Number.isFinite(this.pos.z) ||
      !Number.isFinite(this.vel.x) ||
      !Number.isFinite(this.vel.y) ||
      !Number.isFinite(this.vel.z)
    ) {
      const safe = this.circuit.getSampleAtS(Number.isFinite(this.s) ? this.s : 0);
      const yaw = Math.atan2(-safe.tangent.x, -safe.tangent.z);
      this.reset({ x: safe.position.x, y: safe.position.y + 0.55, z: safe.position.z }, yaw, safe.s);
      return;
    }

    const surface = this.circuit.querySurface(this.pos.x, this.pos.z, this.sampleHint);
    this.sampleHint = surface.sampleIndex;
    this.s = surface.s;

    if (!ctx.racingActive) {
      // Idle rumble at start line flush on top of rendered road mesh
      this.pos.y = this.sampleBotGroundY(this.pos.x, this.pos.y, this.pos.z, surface.groundY);
      this.pitch = Math.atan2(surface.tangent.y, Math.hypot(surface.tangent.x, surface.tangent.z));
      this.roll = surface.right.y;
      this.speedMs = 0;
      return;
    }

    if (this.revengeTimer > 0) {
      this.revengeTimer = Math.max(0, this.revengeTimer - dt);
      if (this.revengeTimer === 0) this.revengeTargetId = null;
    }
    if (this.miniTurboTimer > 0) this.miniTurboTimer = Math.max(0, this.miniTurboTimer - dt);
    if (this.draftPassTimer > 0) this.draftPassTimer = Math.max(0, this.draftPassTimer - dt);
    if (this.blockCooldown > 0) this.blockCooldown = Math.max(0, this.blockCooldown - dt);

    // Periodic lane personality decisions & mistakes
    this.laneTimer -= dt;
    if (this.laneTimer <= 0) {
      const rnd = hashNoise(ctx.raceTime * 1.7 + this.seedOffset);
      if (this.archetype === 'wildcard') {
        this.targetLane = rnd * (surface.halfWidth * 0.75);
        this.laneTimer = 0.7 + Math.abs(rnd) * 1.1;
      } else if (this.archetype === 'clean_killer') {
        // Late-apex racing line: wide entry, clip inside apex, unwind wide!
        const entryAhead = this.circuit.getSampleAtS(this.s + 38 + this.speedMs * 0.45);
        const apexAhead = this.circuit.getSampleAtS(this.s + 78 + this.speedMs * 0.7);
        const curveBlend = apexAhead.curvature * 0.72 + entryAhead.curvature * 0.28;
        this.targetLane = clamp(-curveBlend * 165 * TRACK_SCALE, -surface.halfWidth * 0.72, surface.halfWidth * 0.72);
        this.laneTimer = 0.18;
      } else {
        this.targetLane = this.profile.preferredLane * surface.halfWidth * 0.55 + rnd * 2.2;
        this.laneTimer = 1.6 + Math.abs(rnd) * 1.4;
      }
    }

    // Random mistake window scaled by difficulty & archetype
    if (this.mistakeTimer > 0) {
      this.mistakeTimer -= dt;
    } else if (
      Math.abs(surface.curvature) > 0.004 / TRACK_SCALE &&
      hashNoise(ctx.raceTime * 3.1 + this.seedOffset * 2.3) > 1 - this.difficulty.botMistakeRate * (0.4 + this.profile.erraticness)
    ) {
      this.mistakeTimer = 0.6 + this.profile.erraticness * 0.6;
      this.mistakeBias = hashNoise(ctx.raceTime * 9.3 + this.seedOffset) * 5.0;
    }

    // Tactical rival awareness: revenge hunt, ram lunge, defensive chop, slipstream draft, & slingshot overtake!
    let desiredLane = this.targetLane + (this.mistakeTimer > 0 ? this.mistakeBias : 0);
    let ramLunge = false;
    let tacticalIntercept = false;
    let isDraftingNow = false;
    this.aiIntent = 'race';

    for (const r of ctx.rivals) {
      if (r.id === this.id) continue;
      const dx = r.position.x - this.pos.x;
      const dz = r.position.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 64 || dist < 0.2) continue;

      const along = dx * surface.tangent.x + dz * surface.tangent.z;
      const side = dx * surface.right.x + dz * surface.right.z;
      const rivalLat = surface.lateralOffset + side;

      // 1. Revenge / Aggressive Rammer door-slam & bumper-ram intercept!
      const isRevengeTarget = this.revengeTargetId === r.id;
      if (
        (isRevengeTarget || (this.archetype === 'rammer' && (r.isPlayer || dist < 24))) &&
        along > -5.5 &&
        along < (isRevengeTarget ? 38 : 30) &&
        Math.abs(side) < 13.5
      ) {
        const slamLead = along > -3.5 && along < 7.5 ? Math.sign(side || 1) * 1.45 : 0;
        desiredLane = rivalLat + slamLead;
        ramLunge = along > 1.0 && along < 22 && Math.abs(side) < 5.5;
        tacticalIntercept = true;
        this.aiIntent = isRevengeTarget ? 'revenge' : 'ram';
        break;
      }

      // 2. Blocker proactively chops & mirrors faster chasing rival (with fair fake-out cooldown!)
      if (
        this.archetype === 'blocker' &&
        along < -1.5 &&
        along > -52 &&
        r.speed >= this.speedMs - 3.5 &&
        Math.abs(surface.curvature) < 0.0085
      ) {
        const blockSign = side >= 0 ? 1 : -1;
        if (this.blockCooldown <= 0 || blockSign === this.lastBlockSign) {
          if (this.lastBlockSign !== 0 && blockSign !== this.lastBlockSign) {
            this.blockCooldown = 1.65; // fair counterplay window for fake-left, cut-right!
          }
          this.lastBlockSign = blockSign;
          desiredLane = clamp(
            surface.lateralOffset + side * 0.9,
            -surface.halfWidth * 0.72,
            surface.halfWidth * 0.72
          );
          tacticalIntercept = true;
          this.aiIntent = 'block';
          break;
        }
      }

      // 3. Tactical Slipstream Drafting -> Slingshot Overtake pass!
      if (
        along > 7.5 &&
        along < 60 &&
        Math.abs(side) < 5.4 &&
        this.speedMs > 28 &&
        !this.airborne
      ) {
        if (this.draftPassTimer > 0 || along < 18.5) {
          if (this.draftPassTimer <= 0) {
            this.draftPassTimer = 1.45;
            this.draftPassSide = rivalLat > 0 ? -1 : 1;
          }
          desiredLane = clamp(
            rivalLat + this.draftPassSide * 6.8,
            -surface.halfWidth * 0.76,
            surface.halfWidth * 0.76
          );
          this.aiIntent = 'overtake';
        } else {
          desiredLane = rivalLat;
          isDraftingNow = true;
          this.aiIntent = 'draft';
        }
        break;
      }

      // 4. Clean overtake if blocked directly ahead
      if (along > 3 && along < 24 && Math.abs(side) < 4.2) {
        desiredLane = clamp(
          surface.lateralOffset + (side >= 0 ? -6.2 : 6.2),
          -surface.halfWidth * 0.74,
          surface.halfWidth * 0.74
        );
        this.aiIntent = 'overtake';
      }
    }

    this.drafting = isDraftingNow;
    if (isDraftingNow) {
      this.draftTimer = Math.min(2.5, this.draftTimer + dt);
      if (this.draftTimer >= 0.75) {
        this.draftPassTimer = 1.4;
        this.draftPassSide = surface.lateralOffset > 0 ? -1 : 1;
        this.draftTimer = 0;
        this.aiIntent = 'overtake';
      }
    } else {
      this.draftTimer = Math.max(0, this.draftTimer - dt * 1.4);
    }

    desiredLane = clamp(desiredLane, -surface.halfWidth * 0.78, surface.halfWidth * 0.78);
    // Smooth lane transitions during cruising; crisp immediate response during tactical blocks, drafts & revenge!
    if (tacticalIntercept || ramLunge || this.revengeTimer > 0 || this.aiIntent === 'overtake') {
      this.smoothedLane += (desiredLane - this.smoothedLane) * (1 - Math.exp(-16.0 * dt));
    } else {
      this.smoothedLane += (desiredLane - this.smoothedLane) * (1 - Math.exp(-6.0 * dt));
    }

    // Speed-scaled look-ahead spline target so supersonic bots read hairpins cleanly
    const lookDist = 26 + this.speedMs * 0.62;
    const ahead = this.circuit.getSampleAtS(this.s + lookDist);
    const farAhead = this.circuit.getSampleAtS(this.s + lookDist + 65 + this.speedMs * 0.42);
    const tx = ahead.position.x + ahead.right.x * this.smoothedLane;
    const tz = ahead.position.z + ahead.right.z * this.smoothedLane;

    const desiredYaw = Math.atan2(-(tx - this.pos.x), -(tz - this.pos.z));
    const yawDiff = wrapAngle(desiredYaw - this.yaw);

    // Steer responsiveness depends on cornerSkill
    const maxSteerRate = 2.6 + this.profile.cornerSkill * 1.4;
    const turn = clamp(yawDiff * 3.1, -maxSteerRate, maxSteerRate);
    const targetSteerVis = clamp(yawDiff * 1.5, -0.55, 0.55);
    this.steerAngle += (targetSteerVis - this.steerAngle) * (1 - Math.exp(-10.5 * dt));

    if (!this.airborne) {
      this.yaw = wrapAngle(this.yaw + turn * dt);
    } else {
      // Subtle mid-air yaw stability
      this.yaw = wrapAngle(this.yaw + turn * 0.25 * dt);
    }

    // Adaptive Pursuit Overdrive + fair progressive rubber-banding (exciting close duels!)
    const progDelta = this.progress - ctx.playerProgress; // positive = bot ahead of player
    const rubberBand = clamp(
      -progDelta * 0.00014 * this.difficulty.rubberBandStrength * 12,
      -0.085,
      this.difficulty.id === 'warlord' ? 0.16 : this.difficulty.id === 'pro' ? 0.12 : 0.06
    );
    const inOverdrive = progDelta < -180 && this.difficulty.id !== 'rookie' && !this.airborne;
    if (inOverdrive && this.aiIntent === 'race') {
      this.aiIntent = 'overdrive';
    }

    // Personality-tuned late braking into corners!
    const lateBrakeFactor =
      this.archetype === 'nitro_addict' || this.archetype === 'wildcard'
        ? 0.56
        : this.archetype === 'rammer'
          ? 0.66
          : this.archetype === 'blocker'
            ? 1.05
            : 0.92;
    const nearCurve = Math.abs(ahead.curvature);
    const farCurve = Math.abs(farAhead.curvature) * lateBrakeFactor;
    const cornerSeverity = Math.max(nearCurve, farCurve);
    const cornerLimit = clamp(1.0 - cornerSeverity * TRACK_SCALE * (126 - this.profile.cornerSkill * 42), 0.56, 1.0);
    const mistakeSlow = this.mistakeTimer > 0 ? 0.87 : 1.0;

    // Slight top-speed drag if heavily wrecked (damageStage 3)
    const dmgWear = this.damagePoints >= 84 ? 0.94 : 1.0;

    // Nitro personality logic + slingshot overtake + overdrive pursuit + revenge / ram lunge charge!
    const isStraight = nearCurve < 0.0038 / TRACK_SCALE && Math.abs(yawDiff) < 0.24;
    const wantBoost =
      (this.archetype === 'nitro_addict' && isStraight && this.nitroCharge > 16) ||
      (this.archetype === 'clean_killer' && ahead.section === 'earthrise_straight' && this.nitroCharge > 24) ||
      (this.nitroCharge > 60 && isStraight && !this.airborne) ||
      (this.draftPassTimer > 0 && this.nitroCharge > 18 && isStraight) ||
      (inOverdrive && isStraight && this.nitroCharge > 22) ||
      (ramLunge && this.nitroCharge > 14 && !this.airborne) ||
      (this.revengeTargetId !== null && this.nitroCharge > 18 && nearCurve < 0.006 / TRACK_SCALE);

    this.boosting = (wantBoost && this.nitroCharge > 2 && !this.airborne) || this.miniTurboTimer > 0;
    if (wantBoost && this.nitroCharge > 2 && !this.airborne) {
      this.nitroCharge = Math.max(0, this.nitroCharge - 24 * dt);
    } else {
      const regen =
        (this.drifting ? 26 : 8.5) + (this.drafting ? 18 : 0) + (inOverdrive ? 7 : 0);
      this.nitroCharge = Math.min(100, this.nitroCharge + regen * dt);
    }

    const draftBonus = this.drafting ? 11.5 : 0;
    const baseTarget =
      PHYSICS_CONSTANTS.baseTopSpeed *
      this.profile.baseSpeedFactor *
      this.difficulty.botSpeedScale *
      (1 + rubberBand) *
      cornerLimit *
      mistakeSlow *
      dmgWear +
      draftBonus;
    const targetSpeed = this.boosting
      ? Math.max(
          baseTarget * 1.24,
          PHYSICS_CONSTANTS.boostTopSpeed *
            this.difficulty.botSpeedScale *
            (this.miniTurboTimer > 0 ? 1.03 : 0.96)
        )
      : baseTarget;

    // Blend current forward velocity with supersonic arcade traction & corner-exit drift slingshot!
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);

    if (!this.airborne) {
      const accel = (this.boosting ? 48 : 34) + (this.drafting ? 14 : 0) + (inOverdrive ? 6 : 0);
      const brakeDecel = this.archetype === 'nitro_addict' || this.archetype === 'wildcard' ? 58 : 44;
      const currentForward = this.vel.x * fwdX + this.vel.z * fwdZ;
      this.braking = currentForward > targetSpeed + 4.5;
      let nextForward =
        currentForward < targetSpeed
          ? Math.min(targetSpeed, currentForward + accel * dt)
          : Math.max(targetSpeed, currentForward - brakeDecel * dt);

      const wasDrifting = this.drifting;
      // Drift detection during aggressive cornering & late-braking dives
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      const latVel = this.vel.x * rightX + this.vel.z * rightZ;
      this.drifting =
        (Math.abs(yawDiff) > 0.22 || (this.braking && nearCurve > 0.0042 / TRACK_SCALE)) &&
        nextForward > 36;
      if (this.drifting) {
        this.driftCharge = Math.min(1, this.driftCharge + dt * 1.15);
      } else if (wasDrifting && this.driftCharge >= 0.55) {
        // Real bot drift-exit mini-turbo burst!
        this.miniTurboTimer = Math.max(this.miniTurboTimer, 0.95);
        nextForward += 11.5;
        this.driftCharge = 0;
      } else {
        this.driftCharge = Math.max(0, this.driftCharge - dt * 1.4);
      }
      const grip = this.drifting ? 3.5 : 7.8;
      const newLat = latVel * Math.exp(-grip * dt);

      this.vel.x = fwdX * nextForward + rightX * newLat;
      this.vel.z = fwdZ * nextForward + rightZ * newLat;
      this.speedMs = Math.hypot(this.vel.x, this.vel.z);
    } else {
      this.braking = false;
    }

    // Clamp extreme velocities so multi-car pinches never tunnel through barriers
    const hSpd = Math.hypot(this.vel.x, this.vel.z);
    if (hSpd > 164) {
      const k = 164 / hSpd;
      this.vel.x *= k;
      this.vel.z *= k;
    }
    this.vel.y = clamp(this.vel.y, -36, 12.2);

    // Integrate motion + lunar gravity (planted downforce off-jump)
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.vel.y -= PHYSICS_CONSTANTS.gravity * (this.airborne && this.vel.y < 0 ? 1.45 : 1.15) * dt;
    this.pos.y += this.vel.y * dt;

    // Re-query surface after moving
    let post = this.circuit.querySurface(this.pos.x, this.pos.z, this.sampleHint);
    this.sampleHint = post.sampleIndex;

    // Zero-loophole canyon wall containment with smooth tangential slide deflection
    const safeWallLimit = Math.max(2, post.hardWallClamp - 0.25);
    if (Math.abs(post.lateralOffset) > safeWallLimit) {
      const sign = post.lateralOffset > 0 ? 1 : -1;
      const overshoot = Math.abs(post.lateralOffset) - safeWallLimit;
      this.pos.x -= post.right.x * sign * overshoot;
      this.pos.z -= post.right.z * sign * overshoot;
      const intoWall = (this.vel.x * post.right.x + this.vel.z * post.right.z) * sign;
      if (intoWall > 0) {
        this.vel.x -= post.right.x * sign * intoWall * 1.15;
        this.vel.z -= post.right.z * sign * intoWall * 1.15;
      }
      const flatTanLen = Math.max(0.01, Math.hypot(post.tangent.x, post.tangent.z));
      const tx = post.tangent.x / flatTanLen;
      const tz = post.tangent.z / flatTanLen;
      const tanSpeed = Math.max(8, this.vel.x * tx + this.vel.z * tz);
      this.vel.x = this.vel.x * 0.8 + tx * tanSpeed * 0.2;
      this.vel.z = this.vel.z * 0.8 + tz * tanSpeed * 0.2;
    }

    // Zero-hole trench trap escape: never trap bots inside The Jump gap
    if (post.isGap && this.pos.y <= post.groundY + 1.2) {
      this.gapStuckTimer += dt;
      if (this.gapStuckTimer > 0.32 || Math.hypot(this.vel.x, this.vel.z) < 12) {
        const flatTanLen = Math.max(0.01, Math.hypot(post.tangent.x, post.tangent.z));
        const tx = post.tangent.x / flatTanLen;
        const tz = post.tangent.z / flatTanLen;
        this.pos.x += tx * 16;
        this.pos.z += tz * 16;
        post = this.circuit.querySurface(this.pos.x, this.pos.z, this.sampleHint);
        this.sampleHint = post.sampleIndex;
        this.s = post.s;
        this.pos.y = post.groundY + 0.55;
        this.vel.y = 3.2;
        const escapeSpd = Math.max(18, Math.hypot(this.vel.x, this.vel.z));
        this.vel.x = tx * escapeSpd;
        this.vel.z = tz * escapeSpd;
        this.airborne = true;
        this.gapStuckTimer = 0;
      }
    } else {
      this.gapStuckTimer = 0;
    }

    // Ground & Jump contact locked directly to rendered road/sand mesh surface (no over-jumping!)
    const botGroundY = this.sampleBotGroundY(this.pos.x, this.pos.y, this.pos.z, post.groundY);
    const botSample = this.circuit.samples[post.sampleIndex];
    const onBotRamp = Boolean(botSample?.isRamp || post.isGap);
    const wasAirborne = this.airborne;
    if (this.pos.y <= botGroundY + (wasAirborne ? 0.06 : 0.2)) {
      this.pos.y = botGroundY;
      const rawSlopeVy = (this.vel.x * post.tangent.x + this.vel.z * post.tangent.z) * (post.tangent.y / Math.max(0.2, Math.hypot(post.tangent.x, post.tangent.z)));
      if (wasAirborne && this.vel.y < -3.5) {
        // Hard landing slight scrub
        this.vel.x *= 0.96;
        this.vel.z *= 0.96;
      }
      this.vel.y = onBotRamp ? Math.min(7.2, Math.max(0, rawSlopeVy)) : Math.min(1.6, Math.max(0, rawSlopeVy * 0.55));
      this.airborne = false;
    } else if (this.pos.y > botGroundY + 0.45) {
      this.airborne = true;
    }

    // Automatic bot anti-stuck watchdog if pinned dead against barrier or terrain
    this.speedMs = Math.hypot(this.vel.x, this.vel.z);
    if (this.speedMs < 2.2) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 0.75) {
        const pullSign = post.lateralOffset >= 0 ? -1 : 1;
        const flatTanLen = Math.max(0.01, Math.hypot(post.tangent.x, post.tangent.z));
        const tx = post.tangent.x / flatTanLen;
        const tz = post.tangent.z / flatTanLen;
        this.pos.x += post.right.x * pullSign * 3.8;
        this.pos.z += post.right.z * pullSign * 3.8;
        this.pos.y = Math.max(this.pos.y, post.groundY + 0.35);
        this.yaw = Math.atan2(-tx, -tz);
        this.vel.x = tx * 14;
        this.vel.z = tz * 14;
        this.vel.y = 0;
        this.speedMs = 14;
        this.stuckTimer = 0;
        this.clampToTrack();
      }
    } else {
      this.stuckTimer = 0;
    }

    // Smooth visual chassis orientation
    const targetPitch = this.airborne
      ? clamp(this.vel.y * 0.025, -0.22, 0.25)
      : Math.atan2(post.tangent.y, Math.hypot(post.tangent.x, post.tangent.z));
    const bankRoll = post.right.y;
    const cornerRoll = clamp(-turn * 0.045 * (this.speedMs / 40), -0.14, 0.14);
    const targetRoll = this.airborne ? 0 : bankRoll + cornerRoll;

    const damp = 1 - Math.exp(-9 * dt);
    this.pitch += (targetPitch - this.pitch) * damp;
    this.roll += (targetRoll - this.roll) * damp;
    this.wheelSpin += (this.speedMs / 0.52) * dt;
  }

  public getState(): OpponentState {
    return {
      position: { ...this.pos },
      rotation: yawPitchRollToQuat(this.yaw, this.pitch, this.roll),
      yaw: this.yaw,
      pitch: this.pitch,
      roll: this.roll,
      speed: this.speedMs * 3.6,
      speedMs: this.speedMs,
      s: this.s,
      lap: this.lap,
      checkpoint: this.checkpoint,
      progress: this.progress,
      boosting: this.boosting,
      drifting: this.drifting,
      airborne: this.airborne,
      steerAngle: this.steerAngle,
      wheelSpin: this.wheelSpin,
      damageStage: Math.min(3, Math.floor(this.damagePoints / 28)),
      braking: this.braking,
      revengeActive: this.revengeTargetId !== null && this.revengeTimer > 0,
      drafting: this.drafting,
      supersonic: this.speedMs * 3.6 >= PHYSICS_CONSTANTS.supersonicSpeedKmh,
      isAce: this.isAce,
      aiIntent: this.aiIntent,
    };
  }
}
