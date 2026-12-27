import * as THREE from 'three';
import { CameraManager } from '../core/CameraManager';
import { type CameraMode, WORLD_CONFIG } from '../core/WorldConfig';

/**
 * Manages smooth camera positioning across all 3 required inspection modes:
 *  1. First-person ground-level exploration (default)
 *  2. Third-person inspection orbiting an articulated wasteland explorer silhouette
 *  3. Developer aerial overview free-camera for verifying world continuity
 */
export class CameraController {
  private readonly camManager: CameraManager;
  private readonly sampleHeight: (x: number, z: number) => number;
  public readonly avatar: THREE.Group;

  public yaw: number = WORLD_CONFIG.SPAWN_YAW;
  public pitch: number = -0.04;
  private bobPhase = 0;

  // Aerial overview free-cam state
  public readonly aerialPos = new THREE.Vector3(-420, 185, 620);
  public aerialYaw = -0.68;
  public aerialPitch = -0.38;

  private readonly tmpTarget = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    camManager: CameraManager,
    sampleHeight: (x: number, z: number) => number
  ) {
    this.camManager = camManager;
    this.sampleHeight = sampleHeight;
    this.avatar = CameraController.buildExplorerRig();
    this.avatar.visible = false;
    scene.add(this.avatar);
  }

  private static buildExplorerRig(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'player_explorer_rig';
    const coatMat = new THREE.MeshStandardMaterial({ color: 0x3b2d22, roughness: 0.92 });
    const leatherMat = new THREE.MeshStandardMaterial({ color: 0x1e1713, roughness: 0.85 });
    const gogglesMat = new THREE.MeshStandardMaterial({ color: 0xd99b4e, roughness: 0.3, metalness: 0.6 });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.62, 6, 10), coatMat);
    torso.position.y = 1.08;
    torso.castShadow = true;
    g.add(torso);

    // Grounded legs & boots seated flush at y = 0 so avatar never hovers above cast shadow
    for (const lx of [-0.14, 0.14]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.085, 0.72, 8), leatherMat);
      leg.position.set(lx, 0.36, 0);
      leg.castShadow = true;
      g.add(leg);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.28), leatherMat);
      boot.position.set(lx, 0.06, -0.05);
      boot.castShadow = true;
      g.add(boot);
    }

    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.52, 0.24), leatherMat);
    pack.position.set(0, 1.15, 0.26);
    pack.castShadow = true;
    g.add(pack);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), leatherMat);
    head.position.y = 1.66;
    head.castShadow = true;
    g.add(head);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.08), gogglesMat);
    visor.position.set(0, 1.68, -0.17);
    g.add(visor);
    return g;
  }

  public setMode(mode: CameraMode): void {
    this.camManager.setMode(mode);
    this.avatar.visible = mode === 'third_person';
    if (mode === 'aerial') {
      // Position aerial camera high behind current player spot if entering fresh
      this.aerialYaw = this.yaw;
      this.aerialPitch = -0.45;
    }
  }

  public getMode(): CameraMode {
    return this.camManager.getMode();
  }

  public applyLook(dx: number, dy: number): void {
    const sens = 0.0022;
    if (this.camManager.getMode() === 'aerial') {
      this.aerialYaw -= dx * sens;
      this.aerialPitch = THREE.MathUtils.clamp(this.aerialPitch - dy * sens, -1.42, 0.35);
    } else {
      this.yaw -= dx * sens;
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens, -1.32, 1.32);
    }
  }

  public syncAerialAbove(x: number, z: number, yaw: number): void {
    const gy = this.sampleHeight(x, z);
    this.aerialPos.set(x + Math.sin(yaw) * 140, Math.max(gy + 125, 165), z + Math.cos(yaw) * 140);
    this.aerialYaw = yaw;
    this.aerialPitch = -0.48;
  }

  public update(
    playerFeetPos: THREE.Vector3,
    horizSpeed: number,
    grounded: boolean,
    deltaSec: number
  ): void {
    const cam = this.camManager.camera;
    const mode = this.camManager.getMode();

    this.avatar.position.set(playerFeetPos.x, playerFeetPos.y, playerFeetPos.z);
    this.avatar.rotation.y = this.yaw;

    if (mode === 'first_person') {
      if (grounded && horizSpeed > 0.6) {
        this.bobPhase += deltaSec * (6.2 + Math.min(horizSpeed, 22) * 0.25);
      }
      const bobY = grounded && horizSpeed > 0.6 ? Math.sin(this.bobPhase) * 0.045 : 0;
      const eyeY = playerFeetPos.y + WORLD_CONFIG.PLAYER_EYE_HEIGHT + bobY;
      const terrainFloor = this.sampleHeight(playerFeetPos.x, playerFeetPos.z) + 0.5;
      cam.position.set(playerFeetPos.x, Math.max(eyeY, terrainFloor), playerFeetPos.z);
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    } else if (mode === 'third_person') {
      const dist = 5.6;
      const fwdX = -Math.sin(this.yaw) * Math.cos(this.pitch);
      const fwdY = Math.sin(this.pitch);
      const fwdZ = -Math.cos(this.yaw) * Math.cos(this.pitch);

      const pivotY = playerFeetPos.y + 1.55;
      let cx = playerFeetPos.x - fwdX * dist;
      let cy = pivotY - fwdY * dist + 0.85;
      let cz = playerFeetPos.z - fwdZ * dist;
      // Prevent camera from dipping below terrain surface
      const gY = this.sampleHeight(cx, cz) + 0.85;
      if (cy < gY) cy = gY;

      this.tmpTarget.set(cx, cy, cz);
      cam.position.lerp(this.tmpTarget, 1 - Math.exp(-deltaSec * 14));
      cam.lookAt(playerFeetPos.x, pivotY + 0.2, playerFeetPos.z);
    } else {
      // Aerial free-cam never dips underneath terrain
      const gY = this.sampleHeight(this.aerialPos.x, this.aerialPos.z) + 3.0;
      if (this.aerialPos.y < gY) this.aerialPos.y = gY;
      cam.position.copy(this.aerialPos);
      cam.rotation.set(this.aerialPitch, this.aerialYaw, 0, 'YXZ');
    }
  }
}
