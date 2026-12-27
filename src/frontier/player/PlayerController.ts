import * as THREE from 'three';
import { type CameraMode, WORLD_CONFIG } from '../core/WorldConfig';
import { CameraController } from './CameraController';
import { PlayerPhysics } from './PlayerPhysics';

export class PlayerController {
  public readonly physics: PlayerPhysics;
  public readonly cameras: CameraController;

  private readonly keys = new Set<string>();
  private readonly dom: HTMLElement;
  private pointerLocked = false;
  private dragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private onPointerLockChange?: (locked: boolean) => void;
  private onToggleDebug?: () => void;
  private onModeChange?: (mode: CameraMode) => void;

  private readonly tmpFeet = new THREE.Vector3();

  constructor(
    dom: HTMLElement,
    physics: PlayerPhysics,
    cameras: CameraController,
    hooks?: {
      onPointerLockChange?: (locked: boolean) => void;
      onToggleDebug?: () => void;
      onModeChange?: (mode: CameraMode) => void;
    }
  ) {
    this.dom = dom;
    this.physics = physics;
    this.cameras = cameras;
    this.onPointerLockChange = hooks?.onPointerLockChange;
    this.onToggleDebug = hooks?.onToggleDebug;
    this.onModeChange = hooks?.onModeChange;
    this.bindEvents();
  }

  private readonly handleKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    const code = e.code;
    this.keys.add(code);

    if (code === 'Backquote' || code === 'Tab') {
      e.preventDefault();
      this.onToggleDebug?.();
    } else if (code === 'Digit1') {
      this.setMode('first_person');
    } else if (code === 'Digit2') {
      this.setMode('third_person');
    } else if (code === 'Digit3') {
      this.setMode('aerial');
    } else if (code === 'KeyC') {
      const curr = this.cameras.getMode();
      const next: CameraMode =
        curr === 'first_person' ? 'third_person' : curr === 'third_person' ? 'aerial' : 'first_person';
      this.setMode(next);
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly handleMouseDown = (e: MouseEvent) => {
    if (e.target !== this.dom) return;
    this.dragging = true;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    // Pointer lock on left-click for native FPS feel (silently falls back to drag-look if blocked)
    if (e.button === 0 && !this.pointerLocked && this.dom.requestPointerLock) {
      try {
        const res = this.dom.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Drag-look fallback works seamlessly
      }
    }
  };

  private readonly handleMouseUp = () => {
    this.dragging = false;
  };

  private readonly handleMouseMove = (e: MouseEvent) => {
    if (this.pointerLocked) {
      this.cameras.applyLook(e.movementX, e.movementY);
    } else if (this.dragging) {
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.cameras.applyLook(dx, dy);
    }
  };

  private readonly handleLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.dom;
    this.onPointerLockChange?.(this.pointerLocked);
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.dom.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    document.addEventListener('pointerlockchange', this.handleLockChange);
  }

  public isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  public setMode(mode: CameraMode): void {
    if (mode === 'aerial' && this.cameras.getMode() !== 'aerial') {
      this.cameras.syncAerialAbove(
        this.physics.position.x,
        this.physics.position.z,
        this.cameras.yaw
      );
    }
    this.cameras.setMode(mode);
    this.onModeChange?.(mode);
  }

  public teleport(x: number, z: number, yaw?: number): void {
    this.physics.teleport(x, z);
    if (yaw !== undefined) this.cameras.yaw = yaw;
    if (this.cameras.getMode() === 'aerial') {
      this.cameras.syncAerialAbove(x, z, yaw ?? this.cameras.yaw);
    }
  }

  public update(deltaSec: number): void {
    const dt = Math.min(deltaSec, 0.05);
    const mode = this.cameras.getMode();

    const fwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
                (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const strafe = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
                   (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const jump = this.keys.has('Space');

    if (mode === 'aerial') {
      const speed = sprint ? 160 : 68;
      const sinY = Math.sin(this.cameras.aerialYaw);
      const cosY = Math.cos(this.cameras.aerialYaw);
      const vx = (-sinY * fwd + cosY * strafe) * speed;
      const vz = (-cosY * fwd - sinY * strafe) * speed;
      const vy =
        ((this.keys.has('KeyE') || jump ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0)) * speed * 0.72;
      this.cameras.aerialPos.x = THREE.MathUtils.clamp(
        this.cameras.aerialPos.x + vx * dt,
        -1250,
        1250
      );
      this.cameras.aerialPos.z = THREE.MathUtils.clamp(
        this.cameras.aerialPos.z + vz * dt,
        -1250,
        1250
      );
      this.cameras.aerialPos.y = THREE.MathUtils.clamp(
        this.cameras.aerialPos.y + vy * dt,
        10,
        620
      );
      this.tmpFeet.set(
        this.physics.position.x,
        this.physics.getFeetY(),
        this.physics.position.z
      );
      this.cameras.update(this.tmpFeet, 0, true, dt);
      return;
    }

    // Ground-level player movement relative to look yaw
    let dx = 0;
    let dz = 0;
    const len = Math.hypot(fwd, strafe);
    const speed = sprint ? WORLD_CONFIG.PLAYER_SPRINT_SPEED : WORLD_CONFIG.PLAYER_WALK_SPEED;
    if (len > 0) {
      const nf = fwd / len;
      const ns = strafe / len;
      const sinY = Math.sin(this.cameras.yaw);
      const cosY = Math.cos(this.cameras.yaw);
      dx = (-sinY * nf + cosY * ns) * speed * dt;
      dz = (-cosY * nf - sinY * ns) * speed * dt;
    }

    this.physics.move(dx, dz, jump, dt);
    const horizSpeed = len > 0 ? speed : 0;
    this.tmpFeet.set(
      this.physics.position.x,
      this.physics.getFeetY(),
      this.physics.position.z
    );
    this.cameras.update(this.tmpFeet, horizSpeed, this.physics.grounded, dt);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.dom.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('pointerlockchange', this.handleLockChange);
  }
}
