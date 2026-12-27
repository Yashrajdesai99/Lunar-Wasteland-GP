import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/WorldConfig';
import { PhysicsWorld } from './PhysicsWorld';

export interface BoxColliderDesc {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  yaw?: number;
  pitch?: number;
  roll?: number;
  tag?: string;
}

export interface CylinderColliderDesc {
  x: number;
  y: number;
  z: number;
  halfHeight: number;
  radius: number;
  tag?: string;
}

/**
 * Spatial collision manager bridging Rapier static heightfields (one per active LOD0 chunk)
 * and simplified primitive obstacle colliders (buildings, tanks, rocks, barriers, wrecks).
 * Includes toggleable debug wireframe visualization synced directly to collider shapes.
 */
export class CollisionManager {
  private readonly physics: PhysicsWorld;
  private readonly debugGroup: THREE.Group;
  private readonly terrainHandles = new Map<string, number>();
  private readonly terrainBodies = new Map<string, import('@dimforge/rapier3d-compat').RigidBody>();
  private readonly debugMeshes: THREE.Object3D[] = [];
  private readonly obstacleCount = { boxes: 0, cylinders: 0 };
  private debugVisible = false;
  private debugMat: THREE.MeshBasicMaterial;
  private terrainDebugMat: THREE.LineBasicMaterial;
  private readonly terrainDebugLines = new Map<string, THREE.LineSegments>();

  constructor(physics: PhysicsWorld, debugGroup: THREE.Group) {
    this.physics = physics;
    this.debugGroup = debugGroup;
    this.debugMat = new THREE.MeshBasicMaterial({
      color: 0x35e0a1,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
      depthTest: true,
    });
    this.terrainDebugMat = new THREE.LineBasicMaterial({
      color: 0x45b6ff,
      transparent: true,
      opacity: 0.35,
    });
  }

  public setDebugVisible(visible: boolean): void {
    this.debugVisible = visible;
    for (const m of this.debugMeshes) m.visible = visible;
    for (const l of this.terrainDebugLines.values()) l.visible = visible;
  }

  public isDebugVisible(): boolean {
    return this.debugVisible;
  }

  public getStats(): { terrainChunks: number; boxes: number; cylinders: number } {
    return {
      terrainChunks: this.terrainBodies.size,
      boxes: this.obstacleCount.boxes,
      cylinders: this.obstacleCount.cylinders,
    };
  }

  /** Registers/replaces a simplified 32×32 Rapier heightfield for a 256×256 m chunk. */
  public upsertTerrainChunk(cx: number, cz: number, heights: Float32Array, segs: number): void {
    if (!this.physics.isReady()) return;
    const key = `${cx},${cz}`;
    this.removeTerrainChunk(cx, cz);

    const R = this.physics.rapier;
    const size = WORLD_CONFIG.CHUNK_SIZE;
    const centerX = -WORLD_CONFIG.HALF_PLAYABLE + (cx + 0.5) * size;
    const centerZ = -WORLD_CONFIG.HALF_PLAYABLE + (cz + 0.5) * size;

    const bodyDesc = R.RigidBodyDesc.fixed().setTranslation(centerX, 0, centerZ);
    const body = this.physics.world.createRigidBody(bodyDesc);
    const colDesc = R.ColliderDesc.heightfield(segs, segs, heights, {
      x: size,
      y: 1.0,
      z: size,
    }).setFriction(0.9);
    const col = this.physics.world.createCollider(colDesc, body);
    this.terrainBodies.set(key, body);
    this.terrainHandles.set(key, col.handle);

    // Build optional lightweight debug grid for this chunk heightfield
    const pts: number[] = [];
    const stride = segs + 1;
    const step = size / segs;
    const half = size * 0.5;
    for (let ix = 0; ix <= segs; ix += 2) {
      for (let iz = 0; iz < segs; iz += 2) {
        const y0 = heights[ix * stride + iz] + 0.2;
        const y1 = heights[ix * stride + Math.min(segs, iz + 2)] + 0.2;
        pts.push(
          centerX - half + ix * step,
          y0,
          centerZ - half + iz * step,
          centerX - half + ix * step,
          y1,
          centerZ - half + Math.min(segs, iz + 2) * step
        );
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(geo, this.terrainDebugMat);
    lines.visible = this.debugVisible;
    this.debugGroup.add(lines);
    this.terrainDebugLines.set(key, lines);
  }

  public removeTerrainChunk(cx: number, cz: number): void {
    const key = `${cx},${cz}`;
    const body = this.terrainBodies.get(key);
    if (body && this.physics.isReady()) {
      this.physics.world.removeRigidBody(body);
    }
    this.terrainBodies.delete(key);
    this.terrainHandles.delete(key);

    const line = this.terrainDebugLines.get(key);
    if (line) {
      this.debugGroup.remove(line);
      line.geometry.dispose();
      this.terrainDebugLines.delete(key);
    }
  }

  public addStaticBox(desc: BoxColliderDesc): void {
    if (!this.physics.isReady()) return;
    const R = this.physics.rapier;
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(desc.pitch ?? 0, desc.yaw ?? 0, desc.roll ?? 0, 'YXZ')
    );
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed()
        .setTranslation(desc.x, desc.y, desc.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
    );
    this.physics.world.createCollider(
      R.ColliderDesc.cuboid(
        Math.max(0.1, desc.hx),
        Math.max(0.1, desc.hy),
        Math.max(0.1, desc.hz)
      ).setFriction(0.75),
      body
    );
    this.obstacleCount.boxes++;

    if (this.obstacleCount.boxes <= 900) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(desc.hx * 2, desc.hy * 2, desc.hz * 2),
        this.debugMat
      );
      mesh.position.set(desc.x, desc.y, desc.z);
      mesh.quaternion.copy(q);
      mesh.visible = this.debugVisible;
      this.debugGroup.add(mesh);
      this.debugMeshes.push(mesh);
    }
  }

  public addStaticCylinder(desc: CylinderColliderDesc): void {
    if (!this.physics.isReady()) return;
    const R = this.physics.rapier;
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(desc.x, desc.y, desc.z)
    );
    this.physics.world.createCollider(
      R.ColliderDesc.cylinder(Math.max(0.1, desc.halfHeight), Math.max(0.1, desc.radius)).setFriction(
        0.75
      ),
      body
    );
    this.obstacleCount.cylinders++;

    if (this.obstacleCount.cylinders <= 600) {
      const mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(desc.radius, desc.radius, desc.halfHeight * 2, 10),
        this.debugMat
      );
      mesh.position.set(desc.x, desc.y, desc.z);
      mesh.visible = this.debugVisible;
      this.debugGroup.add(mesh);
      this.debugMeshes.push(mesh);
    }
  }

  public dispose(): void {
    for (const line of this.terrainDebugLines.values()) {
      this.debugGroup.remove(line);
      line.geometry.dispose();
    }
    this.terrainDebugLines.clear();
    for (const m of this.debugMeshes) {
      this.debugGroup.remove(m);
      if (m instanceof THREE.Mesh) m.geometry.dispose();
    }
    this.debugMeshes.length = 0;
    this.debugMat.dispose();
    this.terrainDebugMat.dispose();
    this.terrainBodies.clear();
    this.terrainHandles.clear();
  }
}
