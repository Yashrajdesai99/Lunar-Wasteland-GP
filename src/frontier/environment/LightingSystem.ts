import * as THREE from 'three';
import { type QualityPreset } from '../core/WorldConfig';

export class LightingSystem {
  public readonly sun: THREE.DirectionalLight;
  public readonly hemi: THREE.HemisphereLight;
  public readonly ambient: THREE.AmbientLight;
  private shadowDistance: number;
  private shadowMapSize: number;

  constructor(scene: THREE.Scene, preset: QualityPreset) {
    this.shadowDistance = preset.shadowDistance;
    this.shadowMapSize = preset.shadowMapSize;

    // Primary desert sunlight with texel-snapped soft PCF directional shadow camera
    this.sun = new THREE.DirectionalLight(0xfff1d6, 3.1);
    this.sun.castShadow = preset.shadowsEnabled;
    this.sun.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    this.sun.shadow.camera.near = 20;
    this.sun.shadow.camera.far = 900;
    this.sun.shadow.bias = -0.00045;
    this.sun.shadow.normalBias = 0.055;
    this.sun.shadow.radius = 3.8;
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
    this.shadowMapSize = preset.shadowMapSize;
    if (this.sun.shadow.mapSize.x !== preset.shadowMapSize) {
      this.sun.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.sun.shadow.radius = preset.shadowMapSize >= 2048 ? 3.8 : 3.2;
    this.updateShadowFrustum(preset.shadowDistance);
  }

  public update(
    focusPos: THREE.Vector3,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    sunScale: number,
    ambientScale: number
  ): void {
    // Snap shadow target to exact shadow-map texel grid to prevent shimmering soft penumbras!
    const snap = Math.max(0.25, (this.shadowDistance * 2) / Math.max(256, this.shadowMapSize));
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
