import * as THREE from 'three';
import { SKY_FRAGMENT_SHADER, SKY_VERTEX_SHADER } from '../shaders/atmosphere/skyShader';
import { createHdriSkyTexture } from '../../visuals/hdriSky';

export class SkySystem {
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.ShaderMaterial;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private readonly envScene = new THREE.Scene();
  private readonly envMesh: THREE.Mesh;
  private lastBakeElev = -99;
  private lastBakeCloud = -99;

  public readonly sunDir = new THREE.Vector3(0.55, 0.38, -0.74).normalize();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: this.sunDir.clone() },
        uZenithColor: { value: new THREE.Color(0x3a6a9c) },
        uHorizonColor: { value: new THREE.Color(0xd2bc9f) },
        uGroundColor: { value: new THREE.Color(0x6e5339) },
        uSunColor: { value: new THREE.Color(0xfff1d6) },
        uCloudColor: { value: new THREE.Color(0xece2d4) },
        uCloudCover: { value: 0.22 },
        uCloudDarkness: { value: 0.08 },
        uHazeStrength: { value: 0.25 },
        uTime: { value: 0 },
      },
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    const geo = new THREE.SphereGeometry(9500, 32, 20);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'atmospheric_sky_dome';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    scene.add(this.mesh);

    // Clone sky dome into isolated scene for fast PMREM IBL environment baking
    this.envMesh = new THREE.Mesh(new THREE.SphereGeometry(20, 24, 14), this.material);
    this.envScene.add(this.envMesh);
  }

  /**
   * Computes realistic desert solar elevation, azimuth & Rayleigh palette for timeOfDay in [0, 24] hours.
   */
  public setTimeOfDay(
    hour: number,
    cloudCover: number,
    cloudDarkness: number,
    hazeStrength: number
  ): { sunElev: number; sunColor: THREE.Color; fogBase: THREE.Color } {
    // Map 6:00 sunrise -> 12:30 noon -> 18:30 golden sunset -> night twilight
    const angle = ((hour - 6.0) / 12.5) * Math.PI;
    const elev = Math.sin(angle);
    const az = ((hour - 6.0) / 24.0) * Math.PI * 2 + 0.55;
    const y = Math.max(0.06, elev);
    const r = Math.sqrt(Math.max(0.001, 1 - y * y));
    this.sunDir.set(Math.cos(az) * r, y, Math.sin(az) * r).normalize();

    // Photographic desert colors (restrained warm low-sun, crisp clear blue-steel high zenith!)
    const dayT = THREE.MathUtils.clamp((elev - 0.04) / 0.58, 0, 1);
    const duskT = 1 - THREE.MathUtils.clamp(Math.abs(elev - 0.14) / 0.24, 0, 1);
    const overcast = cloudDarkness;

    const zenithDay = new THREE.Color(0x2f5e8f);
    const zenithLow = new THREE.Color(0x4a4d62);
    const horizonDay = new THREE.Color(0xcab69c);
    const horizonLow = new THREE.Color(0xcf9b72);

    const zenith = zenithLow.clone().lerp(zenithDay, dayT).lerp(new THREE.Color(0x5a6168), overcast * 0.65);
    const horizon = horizonLow.clone().lerp(horizonDay, dayT).lerp(new THREE.Color(0x8e9194), overcast * 0.45);
    const sunCol = new THREE.Color(0xffdfa8).lerp(new THREE.Color(0xfff6e8), dayT).lerp(new THREE.Color(0xffb878), duskT * 0.55);

    this.material.uniforms.uSunDir.value.copy(this.sunDir);
    this.material.uniforms.uZenithColor.value.copy(zenith);
    this.material.uniforms.uHorizonColor.value.copy(horizon);
    this.material.uniforms.uSunColor.value.copy(sunCol);
    this.material.uniforms.uCloudCover.value = cloudCover;
    this.material.uniforms.uCloudDarkness.value = cloudDarkness;
    this.material.uniforms.uHazeStrength.value = hazeStrength;

    return { sunElev: elev, sunColor: sunCol, fogBase: horizon };
  }

  public bakeEnvironmentIfNeeded(scene: THREE.Scene, force = false): void {
    const elev = this.sunDir.y;
    const cloud = this.material.uniforms.uCloudCover.value as number;
    if (!force && Math.abs(elev - this.lastBakeElev) < 0.04 && Math.abs(cloud - this.lastBakeCloud) < 0.08) {
      return;
    }
    this.lastBakeElev = elev;
    this.lastBakeCloud = cloud;
    const prev = this.envRT;
    const hdriTex = createHdriSkyTexture({
      environment: 'frontier',
      sunDir: this.sunDir,
      mode: 'environment',
      cloudCover: cloud,
      cloudDarkness: this.material.uniforms.uCloudDarkness.value as number,
      hazeStrength: this.material.uniforms.uHazeStrength.value as number,
      width: 512,
      height: 256,
    });
    this.envRT = this.pmrem.fromEquirectangular(hdriTex);
    hdriTex.dispose();
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = 1.0;
    if (prev) prev.dispose();
  }

  public update(timeSec: number, cameraPos: THREE.Vector3): void {
    this.material.uniforms.uTime.value = timeSec;
    this.mesh.position.set(cameraPos.x, 0, cameraPos.z);
  }

  public dispose(): void {
    if (this.envRT) this.envRT.dispose();
    this.pmrem.dispose();
    this.mesh.geometry.dispose();
    this.envMesh.geometry.dispose();
    this.material.dispose();
  }
}
