import * as THREE from 'three';
import { type CameraMode } from './WorldConfig';

export class CameraManager {
  public readonly camera: THREE.PerspectiveCamera;
  private mode: CameraMode = 'first_person';

  constructor(width: number, height: number) {
    this.camera = new THREE.PerspectiveCamera(68, Math.max(1, width) / Math.max(1, height), 0.2, 12000);
    this.camera.rotation.order = 'YXZ';
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
    const targetFov = mode === 'aerial' ? 60 : mode === 'third_person' ? 64 : 68;
    this.camera.fov = targetFov;
    this.camera.near = mode === 'aerial' ? 0.6 : 0.2;
    this.camera.far = mode === 'aerial' ? 14000 : 12000;
    this.camera.updateProjectionMatrix();
  }

  public resize(width: number, height: number): void {
    this.camera.aspect = Math.max(1, width) / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }
}
