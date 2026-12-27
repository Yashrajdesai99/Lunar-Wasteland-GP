import * as THREE from 'three';
import { type QualityPreset } from '../core/WorldConfig';

export class LightingSystem {
  public readonly sun: THREE.DirectionalLight;
  public readonly hemi: THREE.HemisphereLight;
  public readonly ambient: THREE.AmbientLight;
  private shadowDistance: number;

  constructor(scene: THREE.Scene, preset: QualityPreset) {
    this.shadowDistance = preset.shadowDistance;

    // Primary desert sunlight with texel-snapped directional shadow camera
    this.sun = new THREE.DirectionalLight(0xfff1d6, 3.1);
    this.sun.castShadow = preset.shadowsEnabled;
    this.sun.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    this.sun.shadow.camera.near = 20;
    this.sun.shadow.camera.far = 900;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 2.0;
    this.updateShadowFrustum(preset.shadowDistance);

    // Sky-to-sand hemisphere bounce so shaded industrial steel retains rich readable detail!
    this.hemi = new THREE.HemisphereLight(0x9ab8d8, 0x9c7852, 0.92);
    // Subtle baseline ambient floor (never crushes dark scrap structures into pure black)
    this.ambient = new THREE.AmbientLight(0xd9c7ad, 0.16);

    scene.add(this.sun, this.sun.target, this.hemi, this.ambient);
  }

  private updateShadowFrustum(dist: number): void {
    this.shadowDistance = dist;
    const cam = this.sun.shadow.camera;
    cam.left = -dist;
    cam.right = dist;
    cam.top = dist;
    cam.bottom = -dist;
    cam.updateProjectionMatrix();
  }

  public applyQuality(preset: QualityPreset): void {
    this.sun.castShadow = preset.shadowsEnabled;
    if (this.sun.shadow.mapSize.x !== preset.shadowMapSize) {
      this.sun.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.updateShadowFrustum(preset.shadowDistance);
  }

  public update(
    focusPos: THREE.Vector3,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    sunScale: number,
    ambientScale: number
  ): void {
    // Snap shadow target to texel grid to prevent shimmering shadows while moving!
    const snap = Math.max(1, (this.shadowDistance * 2) / 1024);
    const tx = Math.floor(focusPos.x / snap) * snap;
    const tz = Math.floor(focusPos.z / snap) * snap;
    const ty = focusPos.y;
    this.sun.target.position.set(tx, ty, tz);
    this.sun.position.set(
      tx + sunDir.x * 380,
      ty + sunDir.y * 380,
      tz + sunDir.z * 380
    );
    this.sun.color.copy(sunColor);
    this.sun.intensity = 3.05 * sunScale;
    this.hemi.intensity = 0.94 * ambientScale;
    this.ambient.intensity = 0.16 * ambientScale;
  }
}
