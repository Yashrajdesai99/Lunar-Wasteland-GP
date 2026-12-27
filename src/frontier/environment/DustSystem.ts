import * as THREE from 'three';
import { DUST_FRAGMENT_SHADER, DUST_VERTEX_SHADER } from '../shaders/particles/dustShader';
import { mulberry32 } from '../world/TerrainNoise';

/**
 * GPU-driven atmospheric dust & drifting sand particle field (zero per-particle CPU updates!).
 * Wraps smoothly around the player in a 240×42×240 m spatial volume.
 */
export class DustSystem {
  public readonly points: THREE.Points;
  public readonly material: THREE.ShaderMaterial;
  private readonly maxCount: number;

  constructor(weatherGroup: THREE.Group, count: number, pixelRatio: number) {
    this.maxCount = count;
    const geo = new THREE.BufferGeometry();
    const offsets = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const rng = mulberry32(99001);

    for (let i = 0; i < count; i++) {
      offsets[i * 3] = (rng() - 0.5) * 240;
      offsets[i * 3 + 1] = rng() * 38;
      offsets[i * 3 + 2] = (rng() - 0.5) * 240;
      // Mix crisp sand specks with broader drifting dust puffs
      sizes[i] = rng() < 0.22 ? 6.5 + rng() * 9.0 : 0.9 + rng() * 2.2;
      phases[i] = rng();
    }

    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geo.setAttribute('aOffset', new THREE.BufferAttribute(offsets, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 9999);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: new THREE.Vector3() },
        uBoxSize: { value: new THREE.Vector3(240, 38, 240) },
        uWindDir: { value: new THREE.Vector3(1, 0, 0) },
        uWindSpeed: { value: 6.0 },
        uPixelRatio: { value: pixelRatio },
        uScale: { value: 1.0 },
        uColor: { value: new THREE.Color(0xcab08f) },
        uOpacity: { value: 0.16 },
      },
      vertexShader: DUST_VERTEX_SHADER,
      fragmentShader: DUST_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.name = 'gpu_desert_dust';
    this.points.frustumCulled = false;
    weatherGroup.add(this.points);
  }

  public setCount(target: number): void {
    this.points.geometry.setDrawRange(0, Math.min(this.maxCount, Math.max(0, target)));
  }

  public update(
    timeSec: number,
    center: THREE.Vector3,
    windDir: THREE.Vector3,
    windSpeed: number,
    opacity: number,
    scale: number,
    colorHex: number
  ): void {
    this.material.uniforms.uTime.value = timeSec;
    this.material.uniforms.uCenter.value.set(center.x, center.y + 8, center.z);
    this.material.uniforms.uWindDir.value.copy(windDir);
    this.material.uniforms.uWindSpeed.value = windSpeed;
    this.material.uniforms.uOpacity.value = opacity;
    this.material.uniforms.uScale.value = scale;
    this.material.uniforms.uColor.value.setHex(colorHex);
  }

  public dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
