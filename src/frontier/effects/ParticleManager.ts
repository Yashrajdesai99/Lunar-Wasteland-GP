import * as THREE from 'three';
import { mulberry32 } from '../world/TerrainNoise';

/**
 * GPU-friendly billowing smoke plume & roaring flare flame atop Burning Refinery's 74m stack.
 */
export class ParticleManager {
  private readonly flamePoints: THREE.Points;
  private readonly smokePoints: THREE.Points;
  private readonly flameMat: THREE.ShaderMaterial;
  private readonly smokeMat: THREE.ShaderMaterial;

  constructor(effectsGroup: THREE.Group, flareOrigin: THREE.Vector3) {
    const rng = mulberry32(41414);

    // Roaring flare flame cone particles
    const fCount = 65;
    const fSeeds = new Float32Array(fCount);
    const fAngs = new Float32Array(fCount);
    for (let i = 0; i < fCount; i++) {
      fSeeds[i] = rng();
      fAngs[i] = rng() * Math.PI * 2;
    }
    const fGeo = new THREE.BufferGeometry();
    fGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fCount * 3), 3));
    fGeo.setAttribute('aSeed', new THREE.BufferAttribute(fSeeds, 1));
    fGeo.setAttribute('aAng', new THREE.BufferAttribute(fAngs, 1));

    this.flameMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOrigin: { value: flareOrigin.clone() },
        uWind: { value: new THREE.Vector3(1, 0, 0) },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute float aAng;
        uniform float uTime;
        uniform vec3 uOrigin;
        uniform vec3 uWind;
        varying float vLife;
        void main() {
          float life = fract(aSeed + uTime * 1.15);
          vLife = life;
          float r = (1.0 - life * 0.45) * 1.8 * (0.4 + 0.6 * sin(aAng));
          vec3 p = uOrigin;
          p.x += cos(aAng + uTime * 2.0) * r;
          p.z += sin(aAng + uTime * 2.0) * r;
          p.y += life * 12.5;
          p += uWind * (life * life * 6.5);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((195.0 * (1.0 - life * 0.35)) / max(-mv.z, 1.0), 4.0, 96.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vLife;
        void main() {
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c);
          if (d > 0.5) discard;
          float soft = pow(1.0 - d * 2.0, 1.5);
          vec3 col = mix(vec3(2.8, 1.9, 0.55), vec3(1.6, 0.38, 0.06), smoothstep(0.0, 0.72, vLife));
          float alpha = soft * (1.0 - smoothstep(0.55, 1.0, vLife)) * 0.85;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.flamePoints = new THREE.Points(fGeo, this.flameMat);
    this.flamePoints.frustumCulled = false;

    // Soft procedural radial noise-puff sprite texture eliminates grainy stipple dots on smoke column
    const psz = 128;
    const pCanvas = document.createElement('canvas');
    pCanvas.width = psz;
    pCanvas.height = psz;
    const pCtx = pCanvas.getContext('2d')!;
    const pGrad = pCtx.createRadialGradient(psz / 2, psz / 2, 4, psz / 2, psz / 2, psz / 2);
    pGrad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    pGrad.addColorStop(0.35, 'rgba(255,255,255,0.68)');
    pGrad.addColorStop(0.7, 'rgba(255,255,255,0.22)');
    pGrad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    pCtx.fillStyle = pGrad;
    pCtx.fillRect(0, 0, psz, psz);
    const puffTex = new THREE.CanvasTexture(pCanvas);

    // Rising heavy black industrial smoke column drifting downwind (soft billowing puffs visible 2 km away!)
    const sCount = 220;
    const sSeeds = new Float32Array(sCount);
    const sSpreads = new Float32Array(sCount * 2);
    for (let i = 0; i < sCount; i++) {
      sSeeds[i] = i / sCount;
      sSpreads[i * 2] = (rng() - 0.5) * 2.0;
      sSpreads[i * 2 + 1] = (rng() - 0.5) * 2.0;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sCount * 3), 3));
    sGeo.setAttribute('aSeed', new THREE.BufferAttribute(sSeeds, 1));
    sGeo.setAttribute('aSpread', new THREE.BufferAttribute(sSpreads, 2));

    this.smokeMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOrigin: { value: flareOrigin.clone().add(new THREE.Vector3(0, 7.5, 0)) },
        uWind: { value: new THREE.Vector3(1, 0, 0) },
        uPuffMap: { value: puffTex },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute vec2 aSpread;
        uniform float uTime;
        uniform vec3 uOrigin;
        uniform vec3 uWind;
        varying float vLife;
        void main() {
          float life = fract(aSeed + uTime * 0.045);
          vLife = life;
          vec3 p = uOrigin;
          p.y += life * 105.0 + sin(life * 8.0 + uTime * 0.4) * 4.0;
          p += uWind * (life * life * 165.0 + life * 24.0);
          p.x += aSpread.x * (4.0 + life * 26.0);
          p.z += aSpread.y * (4.0 + life * 26.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((540.0 * (0.6 + life * 2.1)) / max(-mv.z, 1.0), 18.0, 260.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uPuffMap;
        varying float vLife;
        void main() {
          float mask = texture2D(uPuffMap, gl_PointCoord).a;
          if (mask < 0.01) discard;
          float alpha = mask * smoothstep(0.0, 0.08, vLife) * (1.0 - smoothstep(0.55, 1.0, vLife)) * 0.34;
          vec3 col = mix(vec3(0.09, 0.07, 0.06), vec3(0.30, 0.25, 0.21), vLife);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    this.smokePoints = new THREE.Points(sGeo, this.smokeMat);
    this.smokePoints.frustumCulled = false;

    effectsGroup.add(this.smokePoints, this.flamePoints);
  }

  public update(timeSec: number, windDir: THREE.Vector3, windSpeed: number): void {
    this.flameMat.uniforms.uTime.value = timeSec;
    this.flameMat.uniforms.uWind.value.copy(windDir).multiplyScalar(0.35 + windSpeed * 0.06);
    this.smokeMat.uniforms.uTime.value = timeSec;
    this.smokeMat.uniforms.uWind.value.copy(windDir).multiplyScalar(0.65 + windSpeed * 0.09);
  }

  public dispose(): void {
    this.flamePoints.geometry.dispose();
    this.smokePoints.geometry.dispose();
    this.flameMat.dispose();
    this.smokeMat.dispose();
  }
}
