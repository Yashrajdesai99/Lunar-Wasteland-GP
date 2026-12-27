import * as THREE from 'three';
import type { ProceduralTexturePack } from './textures';

interface DustSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number; // persistent vortex curl-velocity perturbation (zero GC)
  wy: number;
  wz: number;
  baseSize: number;
  grow: number;
  baseAlpha: number;
  gravity: number;
  drag: number;
  rot: number;
  rotSpeed: number;
  swirlPhase: number;
  swirlAmp: number;
  isDarkSmoke: number; // 0 = bone regolith dust, 1 = dark oil/exhaust smoke
  heatInit: number;    // 0..1 warm ember-lit under-glow near boost flames / blasts
  heatDecay: number;   // exponential cooling rate
}

interface SparkSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  groundY: number;
  restitution: number;
  tailScale: number;
  intensity: number;
}

interface ShockwaveSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  maxScale: number;
  strength: number;
}

interface DebrisSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  rvx: number;
  rvy: number;
  rvz: number;
  scale: number;
  groundY: number;
  restitution: number;
}

export type DustKind = 'wheel' | 'rooster' | 'ejecta' | 'exhaust' | 'hoodSmoke';

// Grazing Apollo sun direction matching worldBuilder.ts & gameEngine.ts (~11.4° elevation)
const DEFAULT_SUN_DIR = new THREE.Vector3(210, 50, -145).normalize();

// Scratch output for zero-allocation analytic divergence-free 3D curl noise
let _curlX = 0;
let _curlY = 0;
let _curlZ = 0;

/**
 * Analytic divergence-free 3D curl-noise flow field: v = curl(psi).
 * Computes exact partial derivatives of a smooth dual-octave trigonometric
 * vector potential so swirling dust vortices stay incompressible (zero clumping,
 * zero heap allocations).
 */
function evalCurlNoise3D(x: number, y: number, z: number, t: number): void {
  const f = 0.13;
  const ax = x * f;
  const ay = y * f;
  const az = z * f;
  const wt = t * 0.72;

  // Dual-octave psiX(y, z)
  const py1 = ay + wt;
  const pz1 = az * 1.13 - wt * 0.7;
  const px2 = ay * 2.1 - az * 1.7 + wt * 1.3;
  const cX2 = 0.5 * Math.cos(px2);
  const dPsiX_dy = Math.cos(py1) * Math.cos(pz1) + 2.1 * cX2;
  const dPsiX_dz = -1.13 * Math.sin(py1) * Math.sin(pz1) - 1.7 * cX2;

  // Dual-octave psiY(z, x)
  const pz2 = az * 1.07 + wt * 0.9;
  const px1 = ax * 1.11 + wt * 0.6;
  const py2 = az * 2.03 - ax * 1.8 - wt * 1.1;
  const cY2 = 0.5 * Math.cos(py2);
  const dPsiY_dz = 1.07 * Math.cos(pz2) * Math.cos(px1) + 2.03 * cY2;
  const dPsiY_dx = -1.11 * Math.sin(pz2) * Math.sin(px1) - 1.8 * cY2;

  // Dual-octave psiZ(x, y)
  const px3 = ax * 1.09 - wt * 0.8;
  const py3 = ay * 1.05 + wt * 0.8;
  const pz3 = ax * 1.97 - ay * 1.9 + wt * 1.2;
  const cZ2 = 0.5 * Math.cos(pz3);
  const dPsiZ_dx = 1.09 * Math.cos(px3) * Math.cos(py3) + 1.97 * cZ2;
  const dPsiZ_dy = -1.05 * Math.sin(px3) * Math.sin(py3) - 1.9 * cZ2;

  _curlX = dPsiZ_dy - dPsiY_dz;
  _curlY = dPsiX_dz - dPsiZ_dx;
  _curlZ = dPsiY_dx - dPsiX_dy;
}

function applyRingUpdateRange(
  attr: THREE.BufferAttribute,
  startSlot: number,
  count: number,
  capacity: number,
  itemSize: number
): void {
  attr.clearUpdateRanges();
  if (count <= 0) return;
  if (count >= capacity) {
    attr.addUpdateRange(0, capacity * itemSize);
  } else if (startSlot + count <= capacity) {
    attr.addUpdateRange(startSlot * itemSize, count * itemSize);
  } else {
    const first = capacity - startSlot;
    attr.addUpdateRange(startSlot * itemSize, first * itemSize);
    attr.addUpdateRange(0, (count - first) * itemSize);
  }
  attr.needsUpdate = true;
}

function applySpanUpdateRange(
  attr: THREE.BufferAttribute,
  minSlot: number,
  maxSlot: number,
  itemSize: number
): void {
  attr.clearUpdateRanges();
  attr.addUpdateRange(minSlot * itemSize, (maxSlot - minSlot + 1) * itemSize);
  attr.needsUpdate = true;
}

/**
 * High-craft zero-GC pooled particle system:
 * - Analytic 3D curl-noise advected billowing dust & smoke plumes with aerodynamic wake
 *   impulse API (`advectWake`), true view-space Apollo sun scattering, depth-softened
 *   volumetric Mie forward scatter, and ember-lit warm boost/blast glow!
 * - GPU curl-drifting ambient regolith & sun-glint sparkle motes (zero CPU loop)
 * - HDR blackbody-ramped incandescent contact sparks with crisp velocity-stretch & lunar bounce
 * - Dual concentric crater-blast landing shockwave rings
 */
export class WastelandParticlePool {
  private readonly maxDust: number;
  private readonly dustSlots: DustSlot[];
  private readonly dustPositions: Float32Array;
  private readonly dustColors: Float32Array;
  private readonly dustSizes: Float32Array;
  private readonly dustAlphas: Float32Array;
  private readonly dustRots: Float32Array;
  private readonly dustSmokeFlags: Float32Array;
  private readonly dustAges: Float32Array;
  private readonly dustHeats: Float32Array;
  private readonly dustGeo: THREE.BufferGeometry;
  private readonly dustMat: THREE.ShaderMaterial;
  public readonly dustPoints: THREE.Points;
  private dustCursor = 0;
  private dustEmitStart = 0;
  private dustEmitCount = 0;
  private dustTintRgb: [number, number, number] = [0.96, 0.91, 0.81];
  private densityScale = 1.0;
  private elapsed = 0;

  // Zero-GC camera frustum culling scratch state
  private externalFrustum: THREE.Frustum | null = null;
  private readonly workFrustum = new THREE.Frustum();
  private readonly workProjMat = new THREE.Matrix4();
  private readonly cullSphere = new THREE.Sphere();
  private readonly camPos = new THREE.Vector3();
  private hasCamPos = false;

  private readonly maxSparks = 360;
  private readonly sparkSlots: SparkSlot[];
  private readonly sparkPositions: Float32Array;
  private readonly sparkColors: Float32Array;
  private readonly sparkGeo: THREE.BufferGeometry;
  private readonly sparkMat: THREE.LineBasicMaterial;
  public readonly sparkLines: THREE.LineSegments;
  private sparkCursor = 0;

  private readonly maxShockwaves = 6;
  private readonly shockwaves: ShockwaveSlot[];
  private readonly shockwaveGroup = new THREE.Group();
  private readonly innerWaveMeshes: THREE.Mesh[] = [];
  private readonly outerWaveMeshes: THREE.Mesh[] = [];
  private readonly innerWaveGeo: THREE.RingGeometry;
  private readonly outerWaveGeo: THREE.RingGeometry;
  private shockwaveCursor = 0;

  // Lightweight zero-CPU-per-frame GPU curl-advected ambient dust & sun-glint motes
  private readonly ambientGeo: THREE.BufferGeometry;
  private readonly ambientMat: THREE.ShaderMaterial;
  private readonly ambientPoints: THREE.Points;

  // Zero-GC pooled tumbling basalt rock-chip / shrapnel debris (1 InstancedMesh draw call)
  private readonly maxDebris: number;
  private readonly debrisSlots: DebrisSlot[];
  private readonly debrisGeo: THREE.BufferGeometry;
  private readonly debrisMat: THREE.MeshStandardMaterial;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debrisDummy = new THREE.Object3D();
  private debrisCursor = 0;

  constructor(textures: ProceduralTexturePack, maxDust = 960) {
    this.maxDust = maxDust;
    this.dustSlots = Array.from({ length: maxDust }, () => ({
      active: false,
      age: 0,
      life: 1,
      x: 0,
      y: -9999,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      wx: 0,
      wy: 0,
      wz: 0,
      baseSize: 2.2,
      grow: 4.0,
      baseAlpha: 0.28,
      gravity: 1.8,
      drag: 1.4,
      rot: 0,
      rotSpeed: 0,
      swirlPhase: 0,
      swirlAmp: 0,
      isDarkSmoke: 0,
      heatInit: 0,
      heatDecay: 3.5,
    }));

    this.dustPositions = new Float32Array(maxDust * 3);
    this.dustColors = new Float32Array(maxDust * 3);
    this.dustSizes = new Float32Array(maxDust);
    this.dustAlphas = new Float32Array(maxDust);
    this.dustRots = new Float32Array(maxDust);
    this.dustSmokeFlags = new Float32Array(maxDust);
    this.dustAges = new Float32Array(maxDust);
    this.dustHeats = new Float32Array(maxDust);
    for (let i = 0; i < maxDust; i++) {
      this.dustPositions[i * 3 + 1] = -9999;
      this.dustColors[i * 3] = 0.88;
      this.dustColors[i * 3 + 1] = 0.83;
      this.dustColors[i * 3 + 2] = 0.74;
    }

    this.dustGeo = new THREE.BufferGeometry();
    this.dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.dustGeo.setAttribute('aColor', new THREE.BufferAttribute(this.dustColors, 3).setUsage(THREE.DynamicDrawUsage));
    this.dustGeo.setAttribute('aSize', new THREE.BufferAttribute(this.dustSizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.dustGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.dustAlphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.dustGeo.setAttribute('aRot', new THREE.BufferAttribute(this.dustRots, 1).setUsage(THREE.DynamicDrawUsage));
    this.dustGeo.setAttribute('aSmoke', new THREE.BufferAttribute(this.dustSmokeFlags, 1).setUsage(THREE.DynamicDrawUsage));
    this.dustGeo.setAttribute('aAge', new THREE.BufferAttribute(this.dustAges, 1).setUsage(THREE.DynamicDrawUsage));
    this.dustGeo.setAttribute('aHeat', new THREE.BufferAttribute(this.dustHeats, 1).setUsage(THREE.DynamicDrawUsage));

    this.dustMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: textures.dustSprite },
        uDensity: { value: 1.0 },
        uScale: { value: 620.0 },
        uSunDir: { value: DEFAULT_SUN_DIR.clone() },
        uCarPos: { value: new THREE.Vector3(0, -9999, 0) },
        uCamPos: { value: new THREE.Vector3(0, 4, 16) },
      },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute float aRot;
        attribute float aSmoke;
        attribute float aAge;
        attribute float aHeat;
        uniform float uScale;
        uniform vec3 uSunDir;
        uniform vec3 uCarPos;
        uniform vec3 uCamPos;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vRot;
        varying float vSmoke;
        varying float vAge;
        varying float vHeat;
        varying vec2 vSun2d;
        varying float vMie;
        varying float vNearFade;
        void main() {
          if (aAlpha <= 0.004) {
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vColor = aColor;
          vAlpha = aAlpha;
          vRot = aRot;
          vSmoke = aSmoke;
          vAge = aAge;
          vHeat = aHeat;

          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          // Early-clip particles behind the camera before computing Mie/sun vectors
          if (mvPosition.z > -0.6) {
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float dist = max(0.5, -mvPosition.z);
          float ptSize = clamp(aSize * (uScale / dist), 1.5, 256.0);
          vec4 clipPos = projectionMatrix * mvPosition;
          float invW = 1.0 / max(0.001, clipPos.w);
          vec2 ndc = clipPos.xy * invW;
          // Generous NDC margin proportional to sprite radius prevents edge pop-out
          float margin = 0.16 + ptSize / 400.0;
          if (abs(ndc.x) > 1.0 + margin || abs(ndc.y) > 1.0 + margin) {
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          // Camera-to-car sightline corridor: smoke billows thickly AROUND & BEYOND the car
          // while softly parting right in front of paint/tail-lights so the car stays 100% razor-sharp!
          float carClear = 1.0;
          vec3 seg = uCarPos - uCamPos;
          float segLen = length(seg);
          if (segLen > 1.5) {
            vec3 segDir = seg / segLen;
            vec3 toP = position - uCamPos;
            float proj = dot(toP, segDir);
            if (proj > 0.0 && proj < segLen + 1.0) {
              float latDist = length(toP - segDir * proj);
              float coreMask = smoothstep(1.85, 4.2, latDist);
              float depthMask = smoothstep(segLen + 1.0, segLen - 0.55, proj);
              carClear = mix(1.0, 0.16 + 0.84 * coreMask, depthMask);
            }
          }

          vNearFade = smoothstep(1.6, 5.2, dist) * carClear;

          // Henyey-Greenstein Mie forward-scattering phase toward grazing Apollo sun
          vec3 sunView = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
          vec3 viewRay = normalize(mvPosition.xyz);
          float cosTheta = dot(viewRay, sunView);
          float g = 0.56;
          float g2 = g * g;
          float denom = max(0.18, 1.0 + g2 - 2.0 * g * cosTheta);
          vMie = clamp(((1.0 - g2) / (denom * sqrt(denom))) * 0.24, 0.0, 1.0);

          // gl_PointCoord Y points down, so invert Y to match sprite screen coordinates
          vec2 s2 = vec2(sunView.x, -sunView.y);
          float sLen = length(s2);
          vSun2d = sLen > 0.001 ? s2 / sLen : vec2(0.75, -0.65);

          gl_PointSize = ptSize;
          gl_Position = clipPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uDensity;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vRot;
        varying float vSmoke;
        varying float vAge;
        varying float vHeat;
        varying vec2 vSun2d;
        varying float vMie;
        varying float vNearFade;
        void main() {
          float effAlpha = vAlpha * vNearFade;
          if (effAlpha <= 0.004) discard;
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c);
          if (r > 0.5) discard;

          float cs = cos(vRot);
          float sn = sin(vRot);
          vec2 uv = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) + 0.5;
          vec4 tex = texture2D(uMap, uv);

          // Spherical thickness estimate for rounded volumetric self-shadowing
          float sphereZ = sqrt(max(0.0, 1.0 - r * r * 4.0));
          vec2 sunUvDir = vec2(vSun2d.x * cs - vSun2d.y * sn, vSun2d.x * sn + vSun2d.y * cs);
          float litNear = texture2D(uMap, clamp(uv + sunUvDir * 0.055, 0.0, 1.0)).a;
          float litFar  = texture2D(uMap, clamp(uv + sunUvDir * 0.14, 0.0, 1.0)).a;

          float slope = (tex.a - litNear) * 1.85 + (tex.a - litFar) * 1.05;
          float sunDot = dot(c, vSun2d);
          float crest = clamp(0.36 + slope + sunDot * 1.48 + sphereZ * 0.28, 0.0, 1.35);

          // Depth-softened billowing volumetric feather + turbulent erosion dissolve
          float edgeSoft = smoothstep(0.5, 0.06, r);
          edgeSoft *= edgeSoft * 0.45 + 0.55;
          float bottomSoft = smoothstep(0.54, 0.0, c.y);
          float erodeMin = mix(0.03, 0.24, smoothstep(0.52, 1.0, vAge));
          float eroded = smoothstep(erodeMin, erodeMin + 0.44, tex.a);
          float maxAlpha = mix(0.46, 0.66, vSmoke);
          float alpha = min(maxAlpha, mix(tex.a, eroded, 0.46) * edgeSoft * (0.48 + 0.52 * bottomSoft) * effAlpha * uDensity);
          if (alpha <= 0.006) discard;

          // Rich sculpted volumetric contrast: deep obsidian-umber belly vs sunlit bone-gold billow crests
          vec3 dustShadow = vColor * vec3(0.16, 0.13, 0.12);
          vec3 dustLit    = vColor * vec3(1.02, 0.94, 0.82);
          vec3 sootShadow = vColor * vec3(0.10, 0.09, 0.10);
          vec3 sootLit    = vColor * vec3(0.96, 0.80, 0.66);

          vec3 shadowTint = mix(dustShadow, sootShadow, vSmoke);
          vec3 litTint    = mix(dustLit, sootLit, vSmoke);
          vec3 col = mix(shadowTint, litTint, clamp(crest, 0.0, 1.0));

          // Crisp cinema silver-lining backlit rim & grazing Apollo Mie forward scatter
          float rimMask = smoothstep(0.18, 0.45, r) * (1.0 - smoothstep(0.45, 0.5, r));
          float backlit = clamp(0.32 + sunDot * 1.25, 0.0, 1.0);
          vec3 rimHue = mix(vec3(0.24, 0.19, 0.13), vec3(0.11, 0.075, 0.055), vSmoke);
          col += rimHue * rimMask * (backlit * 0.82 + vMie * 1.05);
          col += mix(vec3(0.16, 0.12, 0.07), vec3(0.06, 0.038, 0.022), vSmoke) * vMie * (0.45 + 0.55 * (1.0 - sphereZ * 0.55));

          // Stronger warm ember under-glow when exhaust soot or ejecta sweeps past boost flames
          if (vHeat > 0.004) {
            float bellyMask = clamp(0.48 - c.y * 0.95 + (0.5 - r) * 0.85, 0.18, 1.0);
            vec3 emberCol = mix(vec3(0.95, 0.30, 0.05), vec3(1.25, 0.78, 0.18), clamp(vHeat * 0.95, 0.0, 1.0));
            col += emberCol * (vHeat * bellyMask * (0.42 + 0.72 * vSmoke) * (0.55 + 0.45 * tex.a));
          }

          gl_FragColor = vec4(col * (0.76 + 0.24 * tex.rgb), alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    });

    this.dustPoints = new THREE.Points(this.dustGeo, this.dustMat);
    this.dustPoints.frustumCulled = false;

    // Velocity-stretched HDR incandescent contact sparks (2 vertices per spark)
    this.sparkSlots = Array.from({ length: this.maxSparks }, () => ({
      active: false,
      age: 0,
      life: 0.35,
      x: 0,
      y: -9999,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      groundY: 0,
      restitution: 0.52,
      tailScale: 0.072,
      intensity: 1.0,
    }));
    this.sparkPositions = new Float32Array(this.maxSparks * 6);
    this.sparkColors = new Float32Array(this.maxSparks * 6);
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkPositions[i * 6 + 1] = -9999;
      this.sparkPositions[i * 6 + 4] = -9999;
    }
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(this.sparkColors, 3).setUsage(THREE.DynamicDrawUsage));
    this.sparkGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    this.sparkGeo.setDrawRange(0, 0);
    this.sparkMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkLines = new THREE.LineSegments(this.sparkGeo, this.sparkMat);
    this.sparkLines.frustumCulled = true;
    this.sparkLines.visible = false;

    // Dual concentric crater-blast landing shockwave rings (hot inner pressure ring + outer ejecta skirt)
    this.shockwaves = Array.from({ length: this.maxShockwaves }, () => ({
      active: false,
      age: 0,
      life: 0.85,
      x: 0,
      y: -9999,
      z: 0,
      maxScale: 14,
      strength: 1.0,
    }));

    this.innerWaveGeo = new THREE.RingGeometry(0.45, 1.0, 48);
    this.innerWaveGeo.rotateX(-Math.PI / 2);
    this.outerWaveGeo = new THREE.RingGeometry(0.26, 1.0, 48);
    this.outerWaveGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < this.maxShockwaves; i++) {
      const innerMat = new THREE.ShaderMaterial({
        uniforms: {
          uAlpha: { value: 0.0 },
          uProgress: { value: 0.0 },
          uSeed: { value: i * 1.73 },
          uCoreColor: { value: new THREE.Color(0xf4ead6) },
          uWarmColor: { value: new THREE.Color(0xf2a826) },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uAlpha;
          uniform float uProgress;
          uniform float uSeed;
          uniform vec3 uCoreColor;
          uniform vec3 uWarmColor;
          varying vec2 vUv;
          void main() {
            vec2 p = (vUv - 0.5) * 2.0;
            float r = length(p);
            float ang = atan(p.y, p.x);
            float wave = 0.025 * sin(ang * 9.0 + uSeed) + 0.015 * cos(ang * 17.0 - uSeed * 1.7);
            float rw = r + wave;
            float cd = (rw - 0.84) / 0.095;
            float corePeak = exp(-cd * cd);
            float ld = (rw - 0.72) / 0.14;
            float innerLip = exp(-ld * ld) * (1.0 - uProgress);
            float a = (corePeak * 0.92 + innerLip * 0.35) * uAlpha;
            if (a < 0.008) discard;
            vec3 col = mix(uCoreColor * 1.15, uWarmColor * 1.25, innerLip * 0.65);
            gl_FragColor = vec4(col, a);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const innerMesh = new THREE.Mesh(this.innerWaveGeo, innerMat);
      innerMesh.visible = false;
      innerMesh.renderOrder = 4;
      this.shockwaveGroup.add(innerMesh);
      this.innerWaveMeshes.push(innerMesh);

      const outerMat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: textures.dustSprite },
          uAlpha: { value: 0.0 },
          uProgress: { value: 0.0 },
          uSeed: { value: i * 2.41 + 0.6 },
          uSunDir: { value: DEFAULT_SUN_DIR.clone() },
          uLitColor: { value: new THREE.Color(0xeae0cc) },
          uShadowColor: { value: new THREE.Color(0x4a3e33) },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          uniform float uAlpha;
          uniform float uProgress;
          uniform float uSeed;
          uniform vec3 uSunDir;
          uniform vec3 uLitColor;
          uniform vec3 uShadowColor;
          varying vec2 vUv;
          void main() {
            vec2 p = (vUv - 0.5) * 2.0;
            float r = length(p);
            float ang = atan(p.y, p.x);

            float lobe =
              sin(ang * 7.0 + uSeed) * 0.055 +
              sin(ang * 13.0 - uSeed * 1.9 + uProgress * 2.6) * 0.036 +
              cos(ang * 23.0 + uSeed * 0.7) * 0.018;
            float band = smoothstep(0.30, 0.62 + lobe, r) * (1.0 - smoothstep(0.72 + lobe, 0.99, r));

            vec2 tileUv = vec2(fract(ang / 6.283185 + uSeed * 0.13), clamp((r - 0.28) / 0.7, 0.0, 1.0));
            float dustTex = texture2D(uMap, tileUv).a;
            float a = band * (0.45 + 0.75 * dustTex) * uAlpha;
            if (a < 0.008) discard;

            vec2 dir2 = normalize(p + vec2(0.0001));
            float sunFacing = clamp(dot(dir2, normalize(uSunDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
            vec3 col = mix(uShadowColor, uLitColor, 0.28 + sunFacing * 0.72);
            gl_FragColor = vec4(col, min(0.46, a));
          }
        `,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const outerMesh = new THREE.Mesh(this.outerWaveGeo, outerMat);
      outerMesh.visible = false;
      outerMesh.renderOrder = 3;
      this.shockwaveGroup.add(outerMesh);
      this.outerWaveMeshes.push(outerMesh);
    }

    // Subtle GPU curl-advected floating regolith dust & grazing sun-glint sparkles (1 draw call, zero CPU loop!)
    const ambientCount = maxDust <= 520 ? 120 : 280;
    const ambPos = new Float32Array(ambientCount * 3);
    const ambSize = new Float32Array(ambientCount);
    const ambSeed = new Float32Array(ambientCount);
    const ambGlint = new Float32Array(ambientCount);
    let rng = 918273;
    const rand = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 4294967296;
    };
    for (let i = 0; i < ambientCount; i++) {
      ambPos[i * 3] = (rand() - 0.5) * 76;
      ambPos[i * 3 + 1] = rand() * 20;
      ambPos[i * 3 + 2] = (rand() - 0.5) * 76;
      const isSparkle = rand() > 0.84;
      ambGlint[i] = isSparkle ? 1.0 : 0.0;
      ambSize[i] = isSparkle ? 1.15 + rand() * 1.1 : 1.7 + rand() * 2.2;
      ambSeed[i] = rand();
    }
    this.ambientGeo = new THREE.BufferGeometry();
    this.ambientGeo.setAttribute('position', new THREE.BufferAttribute(ambPos, 3));
    this.ambientGeo.setAttribute('aSize', new THREE.BufferAttribute(ambSize, 1));
    this.ambientGeo.setAttribute('aSeed', new THREE.BufferAttribute(ambSeed, 1));
    this.ambientGeo.setAttribute('aGlint', new THREE.BufferAttribute(ambGlint, 1));

    this.ambientMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0.0 },
        uDensity: { value: 1.0 },
        uSunDir: { value: DEFAULT_SUN_DIR.clone() },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aSeed;
        attribute float aGlint;
        uniform float uTime;
        uniform vec3 uSunDir;
        varying float vAlpha;
        varying float vGlint;
        varying float vTwinkle;
        void main() {
          vec3 box = vec3(76.0, 20.0, 76.0);
          float ph = aSeed * 6.28318;
          // Lightweight GPU divergence-free curl drift layered onto steady solar-wind sweep
          vec3 p0 = position + vec3(uTime * (0.9 + aSeed * 0.65), 0.0, uTime * (0.3 + aSeed * 0.45));
          vec3 curlDrift = vec3(
            sin(p0.y * 0.31 + uTime * 0.65 + ph) - cos(p0.z * 0.24 - uTime * 0.52 + ph),
            sin(p0.z * 0.27 + uTime * 0.48 - ph) - cos(p0.x * 0.21 + uTime * 0.41 + ph),
            sin(p0.x * 0.25 - uTime * 0.58 + ph) - cos(p0.y * 0.29 + uTime * 0.46 - ph)
          ) * 1.15;
          vec3 rel = mod(p0 + curlDrift - cameraPosition + box * 0.5, box) - box * 0.5;
          vec3 wp = cameraPosition + rel;

          vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
          // Early-clip off-screen ambient dust motes to skip fragment shading
          if (mvPosition.z > -0.6) {
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vec4 clipPos = projectionMatrix * mvPosition;
          vec2 ndc = clipPos.xy / max(0.001, clipPos.w);
          if (abs(ndc.x) > 1.08 || abs(ndc.y) > 1.08) {
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float dist = max(0.5, -mvPosition.z);

          vec3 edgeFrac = abs(rel) / (box * 0.5);
          float boxFade = 1.0 - smoothstep(0.72, 1.0, max(edgeFrac.x, max(edgeFrac.y, edgeFrac.z)));
          float nearFade = smoothstep(3.4, 8.8, dist);

          vec3 sunView = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
          vec3 ray = normalize(mvPosition.xyz);
          float forward = pow(clamp(dot(ray, sunView), 0.0, 1.0), 3.0);

          vTwinkle = 0.52 + 0.48 * sin(uTime * (2.6 + aSeed * 3.8) + aSeed * 37.0);
          vGlint = aGlint;
          vAlpha = boxFade * nearFade * (0.26 + forward * 0.55);

          gl_PointSize = clamp(aSize * (160.0 / dist), 1.0, 14.0);
          gl_Position = clipPos;
        }
      `,
      fragmentShader: `
        uniform float uDensity;
        varying float vAlpha;
        varying float vGlint;
        varying float vTwinkle;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c);
          if (r > 0.5) discard;
          float soft = pow(clamp(1.0 - r * 2.0, 0.0, 1.0), mix(1.6, 2.8, vGlint));
          float a = soft * vAlpha * uDensity * mix(0.22, 0.52 * vTwinkle, vGlint);
          if (a < 0.008) discard;
          vec3 col = mix(vec3(0.82, 0.76, 0.65), vec3(1.58, 1.38, 1.02), vGlint);
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ambientPoints = new THREE.Points(this.ambientGeo, this.ambientMat);
    this.ambientPoints.frustumCulled = false;
    this.ambientPoints.renderOrder = 2;
    this.shockwaveGroup.add(this.ambientPoints);

    // Compact zero-GC pooled basalt rock-chip / armor shrapnel InstancedMesh (1 draw call)
    this.maxDebris = maxDust <= 520 ? 48 : 96;
    this.debrisSlots = Array.from({ length: this.maxDebris }, () => ({
      active: false,
      age: 0,
      life: 1.0,
      x: 0,
      y: -9999,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      rvx: 0,
      rvy: 0,
      rvz: 0,
      scale: 1.0,
      groundY: 0,
      restitution: 0.45,
    }));

    const dGeo = new THREE.DodecahedronGeometry(0.16, 0);
    const dPos = dGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < dPos.count; i++) {
      // Hash by quantized vertex position so coincident triangle corners stay watertight
      const vx = dPos.getX(i);
      const vy = dPos.getY(i);
      const vz = dPos.getZ(i);
      const qx = Math.round(vx * 1000);
      const qy = Math.round(vy * 1000);
      const qz = Math.round(vz * 1000);
      const h = Math.sin(qx * 0.0731 + qy * 0.1297 + qz * 0.1973) * 43758.5453;
      const frac = h - Math.floor(h);
      const jitter = 0.72 + frac * 0.56;
      dPos.setXYZ(i, vx * jitter * 1.18, vy * jitter * 0.68, vz * jitter);
    }
    dGeo.computeVertexNormals();
    dGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    this.debrisGeo = dGeo;

    this.debrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.14,
      flatShading: true,
    });
    this.debrisMesh = new THREE.InstancedMesh(this.debrisGeo, this.debrisMat, this.maxDebris);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.castShadow = false;
    this.debrisMesh.receiveShadow = false;
    this.debrisMesh.frustumCulled = true;
    this.debrisMesh.visible = false;
    this.debrisMesh.count = 0;

    const chipCol = new THREE.Color();
    for (let i = 0; i < this.maxDebris; i++) {
      this.debrisDummy.position.set(0, -9999, 0);
      this.debrisDummy.scale.setScalar(0);
      this.debrisDummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.debrisDummy.matrix);
      const tone = 0.14 + (i % 5) * 0.045;
      if (i % 7 === 0) {
        chipCol.setRGB(tone * 1.6, tone * 0.92, tone * 0.55); // rusted armor shard
      } else {
        chipCol.setRGB(tone * 1.05, tone * 0.98, tone * 0.9); // dark lunar basalt chip
      }
      this.debrisMesh.setColorAt(i, chipCol);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    this.shockwaveGroup.add(this.debrisMesh);
  }

  public get shockwaveObject(): THREE.Group {
    return this.shockwaveGroup;
  }

  /** Optional externally-computed camera frustum for zero-GC CPU particle culling. */
  public setCameraFrustum(frustum: THREE.Frustum | null): void {
    this.externalFrustum = frustum;
  }

  /**
   * Optional aerodynamic wake impulse: speeding cars carve swirling slipstream vortices
   * and radial sidewash through nearby dust clouds and airborne sparks (zero GC).
   */
  public advectWake(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    radius = 7.5,
    strength = 1.0,
    dt = 0.016
  ): void {
    const r2 = radius * radius;
    const invR = 1 / Math.max(0.001, radius);
    const kBase = strength * dt;

    for (let i = 0; i < this.maxDust; i++) {
      const s = this.dustSlots[i];
      if (!s.active) continue;
      const dx = s.x - x;
      const dy = s.y - y;
      const dz = s.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2 || d2 < 0.0001) continue;

      const d = Math.sqrt(d2);
      const t = 1 - d * invR;
      const fall = t * t * kBase;
      const invD = 1 / d;

      // Trailing slipstream pull + radial outward wingtip vortex swirl
      const sideX = dx * invD;
      const sideZ = dz * invD;
      s.wx += (vx * 0.24 + sideX * 6.5 - vz * sideZ * 0.08) * fall;
      s.wy += (vy * 0.16 + 2.6 + Math.max(0, dy * invD) * 2.2) * fall;
      s.wz += (vz * 0.24 + sideZ * 6.5 + vx * sideX * 0.08) * fall;
      s.rotSpeed += (sideX * vz - sideZ * vx) * 0.025 * fall;
    }

    const sr2 = r2 * 0.42;
    const invSR = 1 / Math.max(0.001, radius * 0.65);
    for (let i = 0; i < this.maxSparks; i++) {
      const sp = this.sparkSlots[i];
      if (!sp.active) continue;
      const dx = sp.x - x;
      const dy = sp.y - y;
      const dz = sp.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= sr2 || d2 < 0.0001) continue;
      const d = Math.sqrt(d2);
      const t = 1 - d * invSR;
      const fall = t * t * kBase * 0.45;
      sp.vx += vx * 0.18 * fall;
      sp.vy += (vy * 0.1 + 1.4) * fall;
      sp.vz += vz * 0.18 * fall;
    }
  }

  public emitDust(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life = 1.0,
    isSmoke = false,
    kind: DustKind = isSmoke ? 'hoodSmoke' : 'wheel'
  ): void {
    if (this.densityScale <= 0.01) return;
    const slot = this.dustSlots[this.dustCursor];
    const idx = this.dustCursor;
    this.dustCursor = (this.dustCursor + 1) % this.maxDust;
    slot.active = true;
    slot.age = 0;
    slot.life = life;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.wx = 0;
    slot.wy = 0;
    slot.wz = 0;
    slot.rot = Math.random() * Math.PI * 2;
    slot.rotSpeed = (Math.random() - 0.5) * (kind === 'rooster' ? 3.2 : kind === 'hoodSmoke' ? 2.0 : 1.7);
    slot.swirlPhase = Math.random() * Math.PI * 2;

    if (kind === 'hoodSmoke') {
      slot.baseSize = 2.8 + Math.random() * 1.25;
      slot.grow = 10.6;
      slot.baseAlpha = 0.56;
      slot.gravity = -2.6;
      slot.drag = 0.78;
      slot.swirlAmp = 3.2;
      slot.isDarkSmoke = 1.0;
      slot.heatInit = Math.random() > 0.52 ? 0.58 : 0.16;
      slot.heatDecay = 3.2;
      const tone = 0.11 + Math.random() * 0.07;
      this.dustColors[idx * 3] = tone * 1.08;
      this.dustColors[idx * 3 + 1] = tone * 0.98;
      this.dustColors[idx * 3 + 2] = tone * 0.9;
    } else if (kind === 'exhaust') {
      const fastBoost = Math.hypot(vx, vz) > 6.5;
      slot.baseSize = 2.15 + Math.random() * 1.05;
      slot.grow = 7.4;
      slot.baseAlpha = 0.46;
      slot.gravity = -1.6;
      slot.drag = 1.38;
      slot.swirlAmp = 2.8;
      slot.isDarkSmoke = 0.92;
      slot.heatInit = fastBoost ? 0.92 : 0.42;
      slot.heatDecay = fastBoost ? 3.2 : 4.0;
      const tone = 0.15 + Math.random() * 0.12;
      this.dustColors[idx * 3] = tone * 1.12;
      this.dustColors[idx * 3 + 1] = tone * 0.96;
      this.dustColors[idx * 3 + 2] = tone * 0.85;
    } else if (kind === 'rooster') {
      slot.baseSize = 4.2 + Math.random() * 1.95;
      slot.grow = 13.4;
      slot.baseAlpha = 0.42;
      slot.gravity = 2.15;
      slot.drag = 0.92;
      slot.swirlAmp = 3.4;
      slot.isDarkSmoke = 0.0;
      slot.heatInit = Math.hypot(vx, vz) > 15 ? 0.28 : 0.0;
      slot.heatDecay = 4.2;
      const bright = 0.84 + Math.random() * 0.14;
      this.dustColors[idx * 3] = bright * this.dustTintRgb[0];
      this.dustColors[idx * 3 + 1] = bright * this.dustTintRgb[1];
      this.dustColors[idx * 3 + 2] = bright * this.dustTintRgb[2];
    } else if (kind === 'ejecta') {
      slot.baseSize = 4.6 + Math.random() * 2.2;
      slot.grow = 13.8;
      slot.baseAlpha = 0.44;
      slot.gravity = 2.75;
      slot.drag = 0.86;
      slot.swirlAmp = 3.5;
      slot.isDarkSmoke = 0.0;
      slot.heatInit = 0.0;
      slot.heatDecay = 4.0;
      const bright = 0.8 + Math.random() * 0.16;
      this.dustColors[idx * 3] = bright * this.dustTintRgb[0] * 0.98;
      this.dustColors[idx * 3 + 1] = bright * this.dustTintRgb[1] * 0.96;
      this.dustColors[idx * 3 + 2] = bright * this.dustTintRgb[2] * 0.94;
    } else {
      slot.baseSize = 3.15 + Math.random() * 1.4;
      slot.grow = 9.4;
      slot.baseAlpha = 0.34;
      slot.gravity = 1.65;
      slot.drag = 1.15;
      slot.swirlAmp = 2.2;
      slot.isDarkSmoke = 0.0;
      slot.heatInit = 0.0;
      slot.heatDecay = 4.0;
      const bright = 0.86 + Math.random() * 0.14;
      this.dustColors[idx * 3] = bright * this.dustTintRgb[0];
      this.dustColors[idx * 3 + 1] = bright * this.dustTintRgb[1];
      this.dustColors[idx * 3 + 2] = bright * this.dustTintRgb[2];
    }
    this.dustSizes[idx] = slot.baseSize;
    this.dustAlphas[idx] = 0.0;
    this.dustRots[idx] = slot.rot;
    this.dustSmokeFlags[idx] = slot.isDarkSmoke;
    this.dustAges[idx] = 0.0;
    this.dustHeats[idx] = slot.heatInit;
    if (this.dustEmitCount === 0) {
      this.dustEmitStart = idx;
      this.dustEmitCount = 1;
    } else if (this.dustEmitCount < this.maxDust) {
      this.dustEmitCount++;
    }
  }

  public emitLandingExplosion(x: number, y: number, z: number, count = 34, impactStrength = 1.0): void {
    if (this.densityScale <= 0.01) return;
    const scale = Math.max(0.6, Math.min(1.75, impactStrength));
    const sw = this.shockwaves[this.shockwaveCursor];
    const swIdx = this.shockwaveCursor;
    this.shockwaveCursor = (this.shockwaveCursor + 1) % this.maxShockwaves;
    sw.active = true;
    sw.age = 0;
    sw.life = 0.72 + scale * 0.36;
    sw.x = x;
    sw.y = y + 0.12;
    sw.z = z;
    sw.maxScale = 12.5 + scale * 11.8;
    sw.strength = scale;

    const innerMat = this.innerWaveMeshes[swIdx].material as THREE.ShaderMaterial;
    const outerMat = this.outerWaveMeshes[swIdx].material as THREE.ShaderMaterial;
    innerMat.uniforms.uSeed.value = Math.random() * 20;
    outerMat.uniforms.uSeed.value = Math.random() * 20;

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.35;
      const spd = (11 + Math.random() * 19) * scale;
      this.emitDust(
        x + Math.cos(a) * 2.0,
        y + 0.44,
        z + Math.sin(a) * 2.0,
        Math.cos(a) * spd,
        (3.4 + Math.random() * 6.8) * scale,
        Math.sin(a) * spd,
        1.15 + Math.random() * 0.9,
        false,
        'ejecta'
      );
      if (scale > 0.78 && i % 4 === 0) {
        const lastIdx = (this.dustCursor + this.maxDust - 1) % this.maxDust;
        this.dustSlots[lastIdx].heatInit = Math.min(0.75, (scale - 0.6) * 0.72);
        this.dustSlots[lastIdx].heatDecay = 3.6;
        this.dustHeats[lastIdx] = this.dustSlots[lastIdx].heatInit;
      }
    }

    const inner = Math.max(9, Math.round(count * 0.45));
    for (let i = 0; i < inner; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.4 + Math.random() * 6.2;
      this.emitDust(
        x + Math.cos(a) * 1.45,
        y + 0.72,
        z + Math.sin(a) * 1.45,
        Math.cos(a) * spd,
        5.2 + Math.random() * 5.6,
        Math.sin(a) * spd,
        1.5 + Math.random() * 0.8,
        false,
        'rooster'
      );
    }

    // Automatically fling tumbling dark basalt rock chips outward from landing crater
    this.emitDebris(x, y + 0.32, z, 0, 6.2 * scale, 0, Math.min(12, Math.max(4, Math.round(5 + scale * 4))), y);
  }

  /** Pooled tumbling lunar basalt rock-chips & armor shrapnel (zero GC, 1 InstancedMesh). */
  public emitDebris(
    x: number,
    y: number,
    z: number,
    vx = 0,
    vy = 5,
    vz = 0,
    count = 8,
    groundY = y - 0.55
  ): void {
    if (this.densityScale <= 0.01) return;
    const n = Math.min(count, this.maxDebris);
    for (let i = 0; i < n; i++) {
      const s = this.debrisSlots[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % this.maxDebris;
      s.active = true;
      s.age = 0;
      s.life = 0.75 + Math.random() * 0.95;
      const a = Math.random() * Math.PI * 2;
      const radial = 3.5 + Math.random() * 11.5;
      s.x = x + Math.cos(a) * 0.45;
      s.y = y + Math.random() * 0.28;
      s.z = z + Math.sin(a) * 0.45;
      s.vx = vx * 0.45 + Math.cos(a) * radial;
      s.vy = vy * (0.55 + Math.random() * 0.7) + 2.2 + Math.random() * 4.5;
      s.vz = vz * 0.45 + Math.sin(a) * radial;
      s.rx = Math.random() * Math.PI * 2;
      s.ry = Math.random() * Math.PI * 2;
      s.rz = Math.random() * Math.PI * 2;
      s.rvx = (Math.random() - 0.5) * 16;
      s.rvy = (Math.random() - 0.5) * 16;
      s.rvz = (Math.random() - 0.5) * 16;
      s.scale = 0.55 + Math.random() * 1.1;
      s.groundY = groundY;
      s.restitution = 0.36 + Math.random() * 0.22;
    }
  }

  public emitSparks(
    x: number,
    y: number,
    z: number,
    count = 16,
    dirX = 0,
    dirZ = 0,
    groundY = y - 0.8
  ): void {
    if (this.densityScale <= 0.01) return;
    for (let i = 0; i < count; i++) {
      const slot = this.sparkSlots[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.maxSparks;
      slot.active = true;
      slot.age = 0;
      slot.life = 0.28 + Math.random() * 0.46;
      slot.x = x;
      slot.y = y;
      slot.z = z;
      const cone = 6 + Math.random() * 14;
      slot.vx = dirX * cone + (Math.random() - 0.5) * 28;
      slot.vy = 4.0 + Math.random() * 14.5;
      slot.vz = dirZ * cone + (Math.random() - 0.5) * 28;
      slot.groundY = groundY;
      slot.restitution = 0.42 + Math.random() * 0.24;
      slot.tailScale = 0.062 + Math.random() * 0.048;
      slot.intensity = 0.92 + Math.random() * 0.36;
    }
    if (count >= 14) {
      this.emitDebris(x, y, z, dirX * 5.5, 4.8, dirZ * 5.5, Math.min(6, Math.floor(count / 5)), groundY);
    }
  }

  public update(dt: number, camera?: THREE.Camera): void {
    this.elapsed += dt;
    if (this.densityScale <= 0.01) {
      this.dustPoints.visible = false;
      this.sparkLines.visible = false;
      this.ambientPoints.visible = false;
      this.debrisMesh.visible = false;
      for (let i = 0; i < this.maxShockwaves; i++) {
        this.innerWaveMeshes[i].visible = false;
        this.outerWaveMeshes[i].visible = false;
      }
      return;
    }
    this.ambientMat.uniforms.uTime.value = this.elapsed;

    let activeFrustum: THREE.Frustum | null = this.externalFrustum;
    this.hasCamPos = false;
    if (camera) {
      this.workProjMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.workFrustum.setFromProjectionMatrix(this.workProjMat);
      activeFrustum = this.workFrustum;
      camera.getWorldPosition(this.camPos);
      this.hasCamPos = true;
    }

    const wakeDamp = Math.exp(-2.6 * dt);
    let activeDustCount = 0;
    let maxActiveDustIdx = -1;
    let dustDirtyMin = this.maxDust;
    let dustDirtyMax = -1;
    for (let i = 0; i < this.maxDust; i++) {
      const s = this.dustSlots[i];
      if (!s.active) {
        if (this.dustAlphas[i] !== 0) {
          this.dustAlphas[i] = 0;
          if (i < dustDirtyMin) dustDirtyMin = i;
          if (i > dustDirtyMax) dustDirtyMax = i;
        }
        continue;
      }
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        this.dustPositions[i * 3 + 1] = -9999;
        this.dustAlphas[i] = 0;
        this.dustHeats[i] = 0;
        if (i < dustDirtyMin) dustDirtyMin = i;
        if (i > dustDirtyMax) dustDirtyMax = i;
        continue;
      }

      const t = s.age / s.life;
      s.vy -= s.gravity * dt;
      const damp = Math.exp(-s.drag * dt);
      s.vx *= damp;
      s.vz *= damp;
      s.wx *= wakeDamp;
      s.wy *= wakeDamp;
      s.wz *= wakeDamp;

      // Skip expensive 3D curl-noise evaluation when particle is both far (>220m) & outside frustum
      let skipCurl = false;
      if (activeFrustum && this.hasCamPos) {
        const dxC = s.x - this.camPos.x;
        const dyC = s.y - this.camPos.y;
        const dzC = s.z - this.camPos.z;
        if (dxC * dxC + dyC * dyC + dzC * dzC > 220 * 220) {
          this.cullSphere.center.set(s.x, s.y, s.z);
          this.cullSphere.radius = s.baseSize + s.grow * 0.6;
          if (!activeFrustum.intersectsSphere(this.cullSphere)) {
            skipCurl = true;
          }
        }
      }

      if (skipCurl) {
        s.x += (s.vx + s.wx) * dt;
        s.y += (s.vy + s.wy) * dt;
        s.z += (s.vz + s.wz) * dt;
        if (this.dustAlphas[i] !== 0) {
          this.dustAlphas[i] = 0;
          if (i < dustDirtyMin) dustDirtyMin = i;
          if (i > dustDirtyMax) dustDirtyMax = i;
        }
        continue;
      }

      const fInRaw = Math.min(1, t / 0.12);
      const fadeIn = fInRaw * fInRaw * (3 - 2 * fInRaw);
      const fadeOut = Math.pow(1 - t, 1.38);
      const nextAlpha = s.baseAlpha * fadeIn * fadeOut;

      // Skip analytic 3D curl-noise evaluation when swirl is zero or particle is imperceptible
      if (s.swirlAmp > 0.001 && s.baseAlpha >= 0.01 && (t <= 0.15 || nextAlpha > 0.004)) {
        evalCurlNoise3D(s.x + s.swirlPhase * 4.0, s.y, s.z - s.swirlPhase * 3.0, this.elapsed);
        const swirlEnv = Math.min(1, t * 2.1) * (1 - t * 0.28) * s.swirlAmp * 0.62;
        s.x += (s.vx + s.wx + _curlX * swirlEnv) * dt;
        s.y += (s.vy + s.wy + _curlY * swirlEnv * 0.55) * dt;
        s.z += (s.vz + s.wz + _curlZ * swirlEnv) * dt;
      } else {
        s.x += (s.vx + s.wx) * dt;
        s.y += (s.vy + s.wy) * dt;
        s.z += (s.vz + s.wz) * dt;
      }
      s.rot += s.rotSpeed * dt;

      this.dustPositions[i * 3] = s.x;
      this.dustPositions[i * 3 + 1] = s.y;
      this.dustPositions[i * 3 + 2] = s.z;
      this.dustSizes[i] = s.baseSize + s.grow * Math.pow(t, 0.54);
      this.dustAlphas[i] = nextAlpha;
      this.dustRots[i] = s.rot;
      this.dustAges[i] = t;
      this.dustHeats[i] = s.heatInit > 0 ? s.heatInit * Math.exp(-s.heatDecay * s.age) : 0;
      activeDustCount++;
      maxActiveDustIdx = i;
      if (i < dustDirtyMin) dustDirtyMin = i;
      if (i > dustDirtyMax) dustDirtyMax = i;
    }

    this.dustPoints.visible = activeDustCount > 0;
    this.dustGeo.setDrawRange(0, maxActiveDustIdx + 1);
    if (this.dustEmitCount > 0) {
      applyRingUpdateRange(
        this.dustGeo.attributes.aColor as THREE.BufferAttribute,
        this.dustEmitStart,
        this.dustEmitCount,
        this.maxDust,
        3
      );
      applyRingUpdateRange(
        this.dustGeo.attributes.aSmoke as THREE.BufferAttribute,
        this.dustEmitStart,
        this.dustEmitCount,
        this.maxDust,
        1
      );
      this.dustEmitCount = 0;
    }
    if (dustDirtyMax >= dustDirtyMin) {
      applySpanUpdateRange(this.dustGeo.attributes.position as THREE.BufferAttribute, dustDirtyMin, dustDirtyMax, 3);
      applySpanUpdateRange(this.dustGeo.attributes.aSize as THREE.BufferAttribute, dustDirtyMin, dustDirtyMax, 1);
      applySpanUpdateRange(this.dustGeo.attributes.aAlpha as THREE.BufferAttribute, dustDirtyMin, dustDirtyMax, 1);
      applySpanUpdateRange(this.dustGeo.attributes.aRot as THREE.BufferAttribute, dustDirtyMin, dustDirtyMax, 1);
      applySpanUpdateRange(this.dustGeo.attributes.aAge as THREE.BufferAttribute, dustDirtyMin, dustDirtyMax, 1);
      applySpanUpdateRange(this.dustGeo.attributes.aHeat as THREE.BufferAttribute, dustDirtyMin, dustDirtyMax, 1);
    }

    // HDR blackbody-cooled velocity-stretched sparks with dynamic tight bounding sphere & drawRange
    let maxActiveSparkIdx = -1;
    let sMinX = 1e9, sMinY = 1e9, sMinZ = 1e9;
    let sMaxX = -1e9, sMaxY = -1e9, sMaxZ = -1e9;
    let sparkDirtyMin = this.maxSparks;
    let sparkDirtyMax = -1;
    for (let i = 0; i < this.maxSparks; i++) {
      const s = this.sparkSlots[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        this.sparkPositions[i * 6 + 1] = -9999;
        this.sparkPositions[i * 6 + 4] = -9999;
        if (i < sparkDirtyMin) sparkDirtyMin = i;
        if (i > sparkDirtyMax) sparkDirtyMax = i;
        continue;
      }
      s.vy -= 12.6 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.y < s.groundY + 0.05 && s.vy < 0) {
        s.y = s.groundY + 0.05;
        s.vy *= -s.restitution;
        const jitter = (Math.random() - 0.5) * 4.6;
        s.vx = s.vx * 0.78 + jitter;
        s.vz = s.vz * 0.78 - jitter * 0.7;
        s.intensity = Math.min(1.4, s.intensity * 1.12);
      }
      const t = s.age / s.life;
      const fade = 1 - t;
      const tailLen = s.tailScale * (0.72 + fade * 0.68);
      const tx = s.x - s.vx * tailLen;
      const ty = s.y - s.vy * tailLen;
      const tz = s.z - s.vz * tailLen;
      const base = i * 6;
      this.sparkPositions[base] = s.x;
      this.sparkPositions[base + 1] = s.y;
      this.sparkPositions[base + 2] = s.z;
      this.sparkPositions[base + 3] = tx;
      this.sparkPositions[base + 4] = ty;
      this.sparkPositions[base + 5] = tz;

      if (s.x < sMinX) sMinX = s.x;
      if (tx < sMinX) sMinX = tx;
      if (s.y < sMinY) sMinY = s.y;
      if (ty < sMinY) sMinY = ty;
      if (s.z < sMinZ) sMinZ = s.z;
      if (tz < sMinZ) sMinZ = tz;
      if (s.x > sMaxX) sMaxX = s.x;
      if (tx > sMaxX) sMaxX = tx;
      if (s.y > sMaxY) sMaxY = s.y;
      if (ty > sMaxY) sMaxY = ty;
      if (s.z > sMaxZ) sMaxZ = s.z;
      if (tz > sMaxZ) sMaxZ = tz;

      const k = s.intensity * Math.pow(fade, 0.7);
      const whitePhase = Math.max(0, 1 - t * 2.5);
      const amberPhase = Math.max(0, 1 - t * 1.18);
      this.sparkColors[base] = (1.35 + 1.45 * amberPhase + 0.8 * whitePhase) * k;
      this.sparkColors[base + 1] = (0.24 + 1.38 * amberPhase + 1.25 * whitePhase) * k;
      this.sparkColors[base + 2] = (0.02 + 0.18 * amberPhase + 1.72 * whitePhase * whitePhase) * k;

      const tk = k * 0.64;
      this.sparkColors[base + 3] = (1.05 + 1.05 * amberPhase) * tk;
      this.sparkColors[base + 4] = (0.14 + 0.85 * amberPhase) * tk;
      this.sparkColors[base + 5] = (0.015 + 0.18 * whitePhase) * tk;

      maxActiveSparkIdx = i;
      if (i < sparkDirtyMin) sparkDirtyMin = i;
      if (i > sparkDirtyMax) sparkDirtyMax = i;
    }

    if (maxActiveSparkIdx >= 0) {
      this.sparkLines.visible = true;
      this.sparkGeo.setDrawRange(0, (maxActiveSparkIdx + 1) * 2);
      const bs = this.sparkGeo.boundingSphere!;
      bs.center.set((sMinX + sMaxX) * 0.5, (sMinY + sMaxY) * 0.5, (sMinZ + sMaxZ) * 0.5);
      const rx = (sMaxX - sMinX) * 0.5;
      const ry = (sMaxY - sMinY) * 0.5;
      const rz = (sMaxZ - sMinZ) * 0.5;
      bs.radius = Math.sqrt(rx * rx + ry * ry + rz * rz) + 1.5;
    } else {
      this.sparkLines.visible = false;
      this.sparkGeo.setDrawRange(0, 0);
    }
    if (sparkDirtyMax >= sparkDirtyMin) {
      applySpanUpdateRange(this.sparkGeo.attributes.position as THREE.BufferAttribute, sparkDirtyMin, sparkDirtyMax, 6);
      applySpanUpdateRange(this.sparkGeo.attributes.color as THREE.BufferAttribute, sparkDirtyMin, sparkDirtyMax, 6);
    }

    // Dual concentric ground-hugging crater-blast shockwave rings with frustum & distance culling
    for (let i = 0; i < this.maxShockwaves; i++) {
      const sw = this.shockwaves[i];
      const innerMesh = this.innerWaveMeshes[i];
      const outerMesh = this.outerWaveMeshes[i];
      if (!sw.active) {
        innerMesh.visible = false;
        outerMesh.visible = false;
        continue;
      }
      sw.age += dt;
      if (sw.age >= sw.life) {
        sw.active = false;
        innerMesh.visible = false;
        outerMesh.visible = false;
        continue;
      }
      const t = sw.age / sw.life;
      const innerT = Math.min(1, t * 1.38);
      const outerEase = 1 - Math.pow(1 - t, 2.15);
      const outerScale = 1.5 + sw.maxScale * 1.18 * outerEase;

      let culled = false;
      if (this.hasCamPos) {
        const dxC = sw.x - this.camPos.x;
        const dyC = sw.y - this.camPos.y;
        const dzC = sw.z - this.camPos.z;
        if (dxC * dxC + dyC * dyC + dzC * dzC > 280 * 280) {
          culled = true;
        }
      }
      if (!culled && activeFrustum) {
        this.cullSphere.center.set(sw.x, sw.y, sw.z);
        this.cullSphere.radius = outerScale + 2.0;
        if (!activeFrustum.intersectsSphere(this.cullSphere)) {
          culled = true;
        }
      }
      if (culled) {
        innerMesh.visible = false;
        outerMesh.visible = false;
        continue;
      }

      const innerEase = 1 - Math.pow(1 - innerT, 2.7);
      if (innerT < 1) {
        innerMesh.visible = true;
        innerMesh.position.set(sw.x, sw.y + 0.05, sw.z);
        innerMesh.scale.setScalar(1.2 + sw.maxScale * 1.08 * innerEase);
        const im = innerMesh.material as THREE.ShaderMaterial;
        im.uniforms.uProgress.value = innerT;
        im.uniforms.uAlpha.value = 0.48 * Math.pow(1 - innerT, 1.55) * Math.min(1.2, sw.strength) * this.densityScale;
      } else {
        innerMesh.visible = false;
      }

      outerMesh.visible = true;
      outerMesh.position.set(sw.x, sw.y + 0.02, sw.z);
      outerMesh.scale.setScalar(outerScale);
      const om = outerMesh.material as THREE.ShaderMaterial;
      om.uniforms.uProgress.value = t;
      om.uniforms.uAlpha.value = 0.42 * Math.min(1, t / 0.1) * Math.pow(1 - t, 1.35) * this.densityScale;
    }

    // Update zero-GC tumbling basalt rock-chip debris InstancedMesh pool
    let maxActiveDebrisIdx = -1;
    let debrisDirtyMin = this.maxDebris;
    let debrisDirtyMax = -1;
    let dMinX = 1e9, dMinY = 1e9, dMinZ = 1e9;
    let dMaxX = -1e9, dMaxY = -1e9, dMaxZ = -1e9;
    for (let i = 0; i < this.maxDebris; i++) {
      const d = this.debrisSlots[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        this.debrisDummy.position.set(0, -9999, 0);
        this.debrisDummy.scale.setScalar(0);
        this.debrisDummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, this.debrisDummy.matrix);
        if (i < debrisDirtyMin) debrisDirtyMin = i;
        if (i > debrisDirtyMax) debrisDirtyMax = i;
        continue;
      }
      d.vy -= 13.8 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      d.rx += d.rvx * dt;
      d.ry += d.rvy * dt;
      d.rz += d.rvz * dt;
      if (d.y < d.groundY + 0.08 && d.vy < 0) {
        d.y = d.groundY + 0.08;
        d.vy *= -d.restitution;
        d.vx *= 0.72;
        d.vz *= 0.72;
        d.rvx *= 0.65;
        d.rvy *= 0.65;
        d.rvz *= 0.65;
      }
      const t = d.age / d.life;
      const shrink = t > 0.72 ? Math.max(0.01, (1 - t) / 0.28) : 1.0;
      this.debrisDummy.position.set(d.x, d.y, d.z);
      this.debrisDummy.rotation.set(d.rx, d.ry, d.rz);
      this.debrisDummy.scale.setScalar(d.scale * shrink);
      this.debrisDummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.debrisDummy.matrix);

      if (d.x < dMinX) dMinX = d.x;
      if (d.y < dMinY) dMinY = d.y;
      if (d.z < dMinZ) dMinZ = d.z;
      if (d.x > dMaxX) dMaxX = d.x;
      if (d.y > dMaxY) dMaxY = d.y;
      if (d.z > dMaxZ) dMaxZ = d.z;
      maxActiveDebrisIdx = i;
      if (i < debrisDirtyMin) debrisDirtyMin = i;
      if (i > debrisDirtyMax) debrisDirtyMax = i;
    }
    if (maxActiveDebrisIdx >= 0) {
      this.debrisMesh.visible = true;
      this.debrisMesh.count = maxActiveDebrisIdx + 1;
      const bs = this.debrisGeo.boundingSphere!;
      bs.center.set((dMinX + dMaxX) * 0.5, (dMinY + dMaxY) * 0.5, (dMinZ + dMaxZ) * 0.5);
      const rx = (dMaxX - dMinX) * 0.5;
      const ry = (dMaxY - dMinY) * 0.5;
      const rz = (dMaxZ - dMinZ) * 0.5;
      bs.radius = Math.sqrt(rx * rx + ry * ry + rz * rz) + 1.5;
    } else {
      this.debrisMesh.visible = false;
      this.debrisMesh.count = 0;
    }
    if (debrisDirtyMax >= debrisDirtyMin) {
      applySpanUpdateRange(this.debrisMesh.instanceMatrix, debrisDirtyMin, debrisDirtyMax, 16);
    }
  }

  /**
   * Updates camera-to-car sightline corridor uniforms so billowing volumetric smoke
   * frames both sides of the car without burying paint, wheels, or tail lights.
   */
  public setPlayerSightline(carX: number, carY: number, carZ: number, camPos: THREE.Vector3): void {
    (this.dustMat.uniforms.uCarPos.value as THREE.Vector3).set(carX, carY + 0.95, carZ);
    (this.dustMat.uniforms.uCamPos.value as THREE.Vector3).copy(camPos);
  }

  public setTheme(opts: { dustLitHex: number; dustShadowHex: number; sunDir?: THREE.Vector3 }): void {
    const lit = new THREE.Color(opts.dustLitHex);
    this.dustTintRgb = [
      Math.max(0.25, Math.min(1.15, lit.r * 1.12)),
      Math.max(0.22, Math.min(1.15, lit.g * 1.06)),
      Math.max(0.18, Math.min(1.15, lit.b * 1.02)),
    ];
    for (let i = 0; i < this.outerWaveMeshes.length; i++) {
      const mat = this.outerWaveMeshes[i].material as THREE.ShaderMaterial;
      (mat.uniforms.uLitColor.value as THREE.Color).setHex(opts.dustLitHex);
      (mat.uniforms.uShadowColor.value as THREE.Color).setHex(opts.dustShadowHex);
      if (opts.sunDir) {
        (mat.uniforms.uSunDir.value as THREE.Vector3).copy(opts.sunDir).normalize();
      }
    }
    if (opts.sunDir) {
      (this.dustMat.uniforms.uSunDir.value as THREE.Vector3).copy(opts.sunDir).normalize();
      (this.ambientMat.uniforms.uSunDir.value as THREE.Vector3).copy(opts.sunDir).normalize();
    }
  }

  public setDensityScale(scale: number): void {
    const clamped = Math.max(0, Math.min(1.4, Number.isFinite(scale) ? scale : 1));
    this.densityScale = clamped;
    const enabled = clamped > 0.01;
    this.dustMat.uniforms.uDensity.value = Math.min(1.25, clamped);
    this.ambientMat.uniforms.uDensity.value = Math.min(1.25, clamped);
    this.ambientPoints.visible = enabled;
    if (!enabled) {
      this.dustPoints.visible = false;
      this.sparkLines.visible = false;
      this.debrisMesh.visible = false;
      for (let i = 0; i < this.maxShockwaves; i++) {
        this.innerWaveMeshes[i].visible = false;
        this.outerWaveMeshes[i].visible = false;
      }
    }
  }

  public clear(): void {
    for (let i = 0; i < this.maxDust; i++) {
      this.dustSlots[i].active = false;
      this.dustSlots[i].wx = 0;
      this.dustSlots[i].wy = 0;
      this.dustSlots[i].wz = 0;
      this.dustPositions[i * 3 + 1] = -9999;
      this.dustAlphas[i] = 0;
      this.dustHeats[i] = 0;
    }
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkSlots[i].active = false;
      this.sparkPositions[i * 6 + 1] = -9999;
      this.sparkPositions[i * 6 + 4] = -9999;
    }
    for (let i = 0; i < this.maxShockwaves; i++) {
      this.shockwaves[i].active = false;
      this.innerWaveMeshes[i].visible = false;
      this.outerWaveMeshes[i].visible = false;
    }
    for (let i = 0; i < this.maxDebris; i++) {
      this.debrisSlots[i].active = false;
      this.debrisDummy.position.set(0, -9999, 0);
      this.debrisDummy.scale.setScalar(0);
      this.debrisDummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.debrisDummy.matrix);
    }
    this.dustEmitCount = 0;
    this.debrisMesh.instanceMatrix.clearUpdateRanges();
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.debrisMesh.visible = false;
    this.debrisMesh.count = 0;
    this.dustPoints.visible = false;
    this.dustGeo.setDrawRange(0, 0);
    this.sparkLines.visible = false;
    this.sparkGeo.setDrawRange(0, 0);
    const dPosAttr = this.dustGeo.attributes.position as THREE.BufferAttribute;
    const dAlphaAttr = this.dustGeo.attributes.aAlpha as THREE.BufferAttribute;
    const dHeatAttr = this.dustGeo.attributes.aHeat as THREE.BufferAttribute;
    const sPosAttr = this.sparkGeo.attributes.position as THREE.BufferAttribute;
    dPosAttr.clearUpdateRanges();
    dAlphaAttr.clearUpdateRanges();
    dHeatAttr.clearUpdateRanges();
    sPosAttr.clearUpdateRanges();
    dPosAttr.needsUpdate = true;
    dAlphaAttr.needsUpdate = true;
    dHeatAttr.needsUpdate = true;
    sPosAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.dustGeo.dispose();
    this.dustMat.dispose();
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    this.innerWaveGeo.dispose();
    this.outerWaveGeo.dispose();
    for (const m of this.innerWaveMeshes) (m.material as THREE.Material).dispose();
    for (const m of this.outerWaveMeshes) (m.material as THREE.Material).dispose();
    this.ambientGeo.dispose();
    this.ambientMat.dispose();
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
  }
}

/**
 * Persistent lunar chevron tread tire tracks carved into compacted basalt with subtle berm relief
 * and cooling hot drift-rubber / scorch glow cues (4-wheel sets, slope-aligned, zero GC).
 */
export class TireTrackPool {
  private static readonly WHEEL_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
    [-1.44, -1.85, 0.54],
    [1.44, -1.85, 0.54],
    [-1.68, 1.56, 1.0],
    [1.68, 1.56, 1.0],
  ];

  private readonly maxMarks = 640;
  private readonly mesh: THREE.InstancedMesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly birthAttr: THREE.InstancedBufferAttribute;
  private readonly heatAttr: THREE.InstancedBufferAttribute;
  private readonly birthData: Float32Array;
  private readonly heatData: Float32Array;
  private readonly dummy = new THREE.Object3D();
  private readonly startTimeMs = typeof performance !== 'undefined' ? performance.now() : 0;
  private cursor = 0;
  private activeCount = 0;
  private lastPos = new THREE.Vector3(0, -999, 0);

  constructor(tireTrackMap: THREE.Texture) {
    const geo = new THREE.PlaneGeometry(0.98, 2.48);
    geo.rotateX(-Math.PI / 2);

    this.birthData = new Float32Array(this.maxMarks);
    this.heatData = new Float32Array(this.maxMarks);
    this.birthData.fill(-999);

    this.birthAttr = new THREE.InstancedBufferAttribute(this.birthData, 1);
    this.birthAttr.setUsage(THREE.DynamicDrawUsage);
    this.heatAttr = new THREE.InstancedBufferAttribute(this.heatData, 1);
    this.heatAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aBirth', this.birthAttr);
    geo.setAttribute('aHeat', this.heatAttr);

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: tireTrackMap },
        uTime: { value: 0.0 },
      },
      vertexShader: `
        attribute float aBirth;
        attribute float aHeat;
        uniform float uTime;
        varying vec2 vUv;
        varying float vBirth;
        varying float vHeat;
        varying float vDist;
        void main() {
          float age = max(0.0, uTime - aBirth);
          #ifdef USE_INSTANCING
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          #else
            vec4 wp = modelMatrix * vec4(position, 1.0);
          #endif
          // Early-clip hidden, expired (>52s), behind-camera, or far (>195m) tire marks in vertex stage
          if (wp.y < -100.0 || age > 52.0) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vec4 mvPosition = viewMatrix * wp;
          if (mvPosition.z > 2.5 || mvPosition.z < -195.0) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vUv = uv;
          vBirth = aBirth;
          vHeat = aHeat;
          vDist = -mvPosition.z;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uTime;
        varying vec2 vUv;
        varying float vBirth;
        varying float vHeat;
        varying float vDist;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          if (tex.a < 0.02) discard;

          float age = max(0.0, uTime - vBirth);
          float distFade = 1.0 - smoothstep(130.0, 190.0, vDist);
          float edgeFade =
            smoothstep(0.0, 0.22, vUv.x) *
            smoothstep(1.0, 0.78, vUv.x) *
            smoothstep(0.0, 0.24, vUv.y) *
            smoothstep(1.0, 0.76, vUv.y);
          float edgeDist = abs(vUv.x - 0.5) * 2.0;
          float trench = 1.0 - smoothstep(0.18, 0.74, edgeDist);
          float berm = smoothstep(0.64, 0.84, edgeDist) * (1.0 - smoothstep(0.84, 1.0, edgeDist));

          vec3 baseCol = mix(tex.rgb * vec3(0.32, 0.27, 0.23), vec3(0.045, 0.035, 0.028), trench * 0.58);
          baseCol += vec3(0.045, 0.038, 0.03) * berm * 0.55;

          float cool = exp(-age * 1.18) * vHeat;
          float scorch = vHeat * smoothstep(0.0, 0.4, 1.0 - trench * 0.2);
          baseCol = mix(baseCol, vec3(0.03, 0.022, 0.018), scorch * 0.42);

          vec3 hotGlow = mix(vec3(0.68, 0.22, 0.04), vec3(0.98, 0.52, 0.09), cool);
          baseCol += hotGlow * cool * trench * (0.42 + 0.58 * (1.0 - tex.r));

          float lifeFade = 1.0 - smoothstep(26.0, 50.0, age);
          float alpha = tex.a * edgeFade * (0.28 + trench * 0.08 + vHeat * 0.14) * lifeFade * distFade;
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(baseCol, min(0.44, alpha));
        }
      `,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });

    this.mesh = new THREE.InstancedMesh(geo, this.mat, this.maxMarks);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.count = 0;
    this.mesh.onBeforeRender = () => {
      this.mat.uniforms.uTime.value = this.nowSeconds();
    };

    for (let i = 0; i < this.maxMarks; i++) {
      this.dummy.position.set(0, -9999, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  private nowSeconds(): number {
    return ((typeof performance !== 'undefined' ? performance.now() : this.startTimeMs) - this.startTimeMs) * 0.001;
  }

  public get object(): THREE.InstancedMesh {
    return this.mesh;
  }

  public stamp(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    bankRoll: number,
    drifting: boolean,
    offTrack = false
  ): void {
    const dx = x - this.lastPos.x;
    const dz = z - this.lastPos.z;
    const minDistSq = drifting ? 0.96 : 1.5;
    if (dx * dx + dz * dz < minDistSq) return;
    this.lastPos.set(x, y, z);

    const now = this.nowSeconds();
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const backX = Math.sin(yaw);
    const backZ = Math.cos(yaw);

    this.dummy.rotation.order = 'YXZ';
    const heat = drifting ? 1.0 : offTrack ? 0.16 : 0.0;
    const startSlot = this.cursor;

    for (let i = 0; i < TireTrackPool.WHEEL_OFFSETS.length; i++) {
      const [sideX, axleZ, widthScale] = TireTrackPool.WHEEL_OFFSETS[i];
      const wx = x + rightX * sideX + backX * axleZ;
      const wz = z + rightZ * sideX + backZ * axleZ;
      this.dummy.position.set(wx, y + 0.115, wz);
      this.dummy.rotation.set(pitch, yaw, bankRoll);
      const slideBoost = drifting || offTrack ? 1.32 : 1.08;
      this.dummy.scale.set(widthScale * slideBoost, 1, drifting ? 1.22 : 0.98);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(this.cursor, this.dummy.matrix);
      this.birthData[this.cursor] = now;
      this.heatData[this.cursor] = i >= 2 ? heat : heat * 0.45;
      this.cursor = (this.cursor + 1) % this.maxMarks;
      if (this.activeCount < this.maxMarks) this.activeCount++;
    }
    this.mesh.count = this.activeCount;
    applyRingUpdateRange(this.mesh.instanceMatrix, startSlot, TireTrackPool.WHEEL_OFFSETS.length, this.maxMarks, 16);
    applyRingUpdateRange(this.birthAttr, startSlot, TireTrackPool.WHEEL_OFFSETS.length, this.maxMarks, 1);
    applyRingUpdateRange(this.heatAttr, startSlot, TireTrackPool.WHEEL_OFFSETS.length, this.maxMarks, 1);
  }

  public clear(): void {
    for (let i = 0; i < this.maxMarks; i++) {
      this.dummy.position.set(0, -9999, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.birthData[i] = -999;
      this.heatData[i] = 0;
    }
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.birthAttr.clearUpdateRanges();
    this.heatAttr.clearUpdateRanges();
    this.mesh.instanceMatrix.needsUpdate = true;
    this.birthAttr.needsUpdate = true;
    this.heatAttr.needsUpdate = true;
    this.cursor = 0;
    this.activeCount = 0;
    this.mesh.count = 0;
    this.lastPos.set(0, -999, 0);
  }

  public dispose(): void {
    this.mesh.onBeforeRender = () => {};
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
