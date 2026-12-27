import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/WorldConfig';
import { PhysicsWorld } from '../physics/PhysicsWorld';

/**
 * Rapier-backed ground-level exploration character physics using KinematicCharacterController
 * with slope clamping, auto-stepping, solid obstacle collision, and an infallible
 * analytical heightfield floor guard so the player can NEVER fall through the world.
 */
export class PlayerPhysics {
  private readonly physics: PhysicsWorld;
  private readonly sampleHeight: (x: number, z: number) => number;
  private body: import('@dimforge/rapier3d-compat').RigidBody | null = null;
  private collider: import('@dimforge/rapier3d-compat').Collider | null = null;
  private controller: import('@dimforge/rapier3d-compat').KinematicCharacterController | null = null;

  public readonly position = new THREE.Vector3(WORLD_CONFIG.SPAWN_X, 20, WORLD_CONFIG.SPAWN_Z);
  public velocityY = 0;
  public grounded = false;

  constructor(physics: PhysicsWorld, sampleHeight: (x: number, z: number) => number) {
    this.physics = physics;
    this.sampleHeight = sampleHeight;
  }

  public initAt(x: number, z: number): void {
    const groundY = this.sampleHeight(x, z);
    const centerY =
      groundY + WORLD_CONFIG.PLAYER_CAPSULE_HALF_HEIGHT + WORLD_CONFIG.PLAYER_CAPSULE_RADIUS + 0.15;
    this.position.set(x, centerY, z);

    if (!this.physics.isReady()) return;
    const R = this.physics.rapier;
    this.controller = this.physics.world.createCharacterController(0.08);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((58 * Math.PI) / 180);
    this.controller.enableAutostep(0.65, 0.35, true);
    this.controller.enableSnapToGround(0.5);
    this.controller.setApplyImpulsesToDynamicBodies(false);

    this.body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, centerY, z)
    );
    this.collider = this.physics.world.createCollider(
      R.ColliderDesc.capsule(
        WORLD_CONFIG.PLAYER_CAPSULE_HALF_HEIGHT,
        WORLD_CONFIG.PLAYER_CAPSULE_RADIUS
      ),
      this.body
    );
  }

  public teleport(x: number, z: number): void {
    const clampedX = THREE.MathUtils.clamp(
      x,
      -WORLD_CONFIG.HALF_PLAYABLE + 24,
      WORLD_CONFIG.HALF_PLAYABLE - 24
    );
    const clampedZ = THREE.MathUtils.clamp(
      z,
      -WORLD_CONFIG.HALF_PLAYABLE + 24,
      WORLD_CONFIG.HALF_PLAYABLE - 24
    );
    const groundY = this.sampleHeight(clampedX, clampedZ);
    const centerY =
      groundY + WORLD_CONFIG.PLAYER_CAPSULE_HALF_HEIGHT + WORLD_CONFIG.PLAYER_CAPSULE_RADIUS + 0.25;
    this.position.set(clampedX, centerY, clampedZ);
    this.velocityY = 0;
    this.body?.setNextKinematicTranslation({ x: clampedX, y: centerY, z: clampedZ });
    this.body?.setTranslation({ x: clampedX, y: centerY, z: clampedZ }, true);
  }

  public getFeetY(): number {
    return (
      this.position.y -
      WORLD_CONFIG.PLAYER_CAPSULE_HALF_HEIGHT -
      WORLD_CONFIG.PLAYER_CAPSULE_RADIUS
    );
  }

  public move(dx: number, dz: number, wantsJump: boolean, deltaSec: number): void {
    const dt = Math.min(deltaSec, 0.05);
    if (this.grounded && wantsJump) {
      this.velocityY = WORLD_CONFIG.PLAYER_JUMP_SPEED;
      this.grounded = false;
    }

    this.velocityY -= 19.62 * dt;
    this.velocityY = Math.max(this.velocityY, -45);
    const dy = this.velocityY * dt;

    if (this.controller && this.collider && this.body) {
      this.controller.computeColliderMovement(this.collider, { x: dx, y: dy, z: dz });
      const corrected = this.controller.computedMovement();
      this.grounded = this.controller.computedGrounded();
      if (this.grounded && this.velocityY < 0) this.velocityY = -0.5;

      this.position.x += corrected.x;
      this.position.y += corrected.y;
      this.position.z += corrected.z;
    } else {
      this.position.x += dx;
      this.position.y += dy;
      this.position.z += dz;
    }

    // Clamp to playable 2x2 km perimeter walls cleanly
    const lim = WORLD_CONFIG.HALF_PLAYABLE - 18;
    this.position.x = THREE.MathUtils.clamp(this.position.x, -lim, lim);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -lim, lim);

    // Deterministic terrain heightfield floor safety guarantee (can never fall through world!)
    const floorY = this.sampleHeight(this.position.x, this.position.z);
    const minCenterY =
      floorY + WORLD_CONFIG.PLAYER_CAPSULE_HALF_HEIGHT + WORLD_CONFIG.PLAYER_CAPSULE_RADIUS;
    if (this.position.y < minCenterY) {
      this.position.y = minCenterY;
      this.velocityY = 0;
      this.grounded = true;
    }

    this.body?.setNextKinematicTranslation({
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
    });
  }

  public dispose(): void {
    if (this.controller && this.physics.isReady()) {
      this.physics.world.removeCharacterController(this.controller);
      this.controller = null;
    }
    if (this.body && this.physics.isReady()) {
      this.physics.world.removeRigidBody(this.body);
      this.body = null;
      this.collider = null;
    }
  }
}
