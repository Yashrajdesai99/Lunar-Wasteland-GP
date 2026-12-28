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

interface GlowSparkSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  baseSize: number;
  gravity: number;
  drag: number;
  groundY: number;
  restitution: number;
  mode: number; // 0 = incandescent fire/metal, 1 = electric cyan plasma, 2 = water spray droplet
}

interface SonicBurstSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirY: number;
  dirZ: number;
  maxScale: number;
  colorA: THREE.Color;
  colorB: THREE.Color;
  strength: number;
}

export type DustKind = 'wheel' | 'rooster' | 'ejecta' | 'exhaust' | 'hoodSmoke' | 'water';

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

function setUploadRange(
  attr: THREE.BufferAttribute | THREE.InstancedBufferAttribute,
  start: number,
  count: number
): void {
  attr.clearUpdateRanges();
  if (count > 0) {
    attr.addUpdateRange(start, count);
    attr.needsUpdate = true;
  }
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
  private dustEmitDirty = false;
  private dustEmitMin = Infinity;
  private dustEmitMax = -1;
  private dustLive = false;
  private sparkLive = false;
  private glowEmitDirty = false;
  private glowEmitMin = Infinity;
  private glowEmitMax = -1;
  private glowLive = false;
  private debrisLive = false;
  private sonicLive = false;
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

  // HDR additive glowing spark heads, plasma embers, fireballs & sunlit water droplets (1 draw call!)
  // Desktop ANGLE clamps LineSegments to 1px; this layer makes sparks & explosions blindingly lush!
  private readonly maxGlowSparks: number;
  private readonly glowSlots: GlowSparkSlot[];
  private readonly glowPositions: Float32Array;
  private readonly glowColors: Float32Array;
  private readonly glowSizes: Float32Array;
  private readonly glowAlphas: Float32Array;
  private readonly glowModes: Float32Array;
  private readonly glowGeo: THREE.BufferGeometry;
  private readonly glowMat: THREE.ShaderMaterial;
  private readonly glowPoints: THREE.Points;
  private glowCursor = 0;

  // Directional/vertical Mach sonic-boom shock rings (nitro ignition, slingshot, shunt, fuel canister!)
  private readonly maxSonicBursts = 8;
  private readonly sonicBursts: SonicBurstSlot[];
  private readonly sonicGeo: THREE.RingGeometry;
  private readonly sonicMeshes: THREE.Mesh[] = [];
  private readonly sonicUpVec = new THREE.Vector3(0, 0, 1);
  private readonly sonicDirTmp = new THREE.Vector3();
  private sonicCursor = 0;

  // Twin world-space tapered exhaust/plasma ribbon trails (1 draw call, zero-GC ring buffer!)
  private readonly ribbonSegs = 28;
  private readonly ribbonLeftX: Float32Array;
  private readonly ribbonLeftY: Float32Array;
  private readonly ribbonLeftZ: Float32Array;
  private readonly ribbonRightX: Float32Array;
  private readonly ribbonRightY: Float32Array;
  private readonly ribbonRightZ: Float32Array;
  private readonly ribbonAlphaHist: Float32Array;
  private readonly ribbonPositions: Float32Array;
  private readonly ribbonColors: Float32Array;
  private readonly ribbonGeo: THREE.BufferGeometry;
  private readonly ribbonMat: THREE.MeshBasicMaterial;
  private readonly ribbonMesh: THREE.Mesh;
  private ribbonHead = 0;
  private ribbonFilled = 0;
  private ribbonSampleTimer = 0;
  private readonly ribbonTmpColor = new THREE.Color();

  // 3D velocity-aligned aerodynamic wind & overdrive plasma warp streaks (1 GPU-wrapped draw call!)
  private readonly streakGeo: THREE.BufferGeometry;
  private readonly streakMat: THREE.ShaderMaterial;
  private readonly streakMesh: THREE.Mesh;
  private readonly streakFwdTmp = new THREE.Vector3(0, 0, -1);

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
          float ptSize = clamp(aSize * (uScale / dist), 1.5, 98.0);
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

          // Wide camera-to-car sightline corridor: dust/smoke billows cleanly AROUND & BEYOND
          // the car while parting completely in front of paint & taillights so the car stays 100% visible!
          float carClear = 1.0;
          vec3 seg = uCarPos - uCamPos;
          float segLen = length(seg);
          if (segLen > 1.5) {
            vec3 segDir = seg / segLen;
            vec3 toP = position - uCamPos;
            float proj = dot(toP, segDir);
            if (proj > 0.0 && proj < segLen + 2.2) {
              float latDist = length(toP - segDir * proj);
              float coreMask = smoothstep(2.6, 5.4, latDist);
              float depthMask = smoothstep(segLen + 2.2, segLen - 0.8, proj);
              carClear = mix(1.0, 0.03 + 0.97 * coreMask, depthMask);
            }
          }

          vNearFade = smoothstep(2.2, 6.2, dist) * carClear;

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
          float maxAlpha = mix(0.28, 0.40, vSmoke);
          float alpha = min(maxAlpha, mix(tex.a, eroded, 0.46) * edgeSoft * (0.48 + 0.52 * bottomSoft) * effAlpha * uDensity);
          if (alpha <= 0.006) discard;

          // Rich sculpted volumetric contrast: deep obsidian-umber belly vs sunlit bone-gold billow crests
          // Dynamic internal churning turbulence so puffs feel alive instead of static spinning decals
          float churn = sin(uv.x * 13.0 + vAge * 7.5 + vRot) * cos(uv.y * 13.0 - vAge * 6.2 - vRot) * 0.14;
          crest = clamp(crest + churn, 0.0, 1.35);

          vec3 dustShadow = vColor * vec3(0.14, 0.11, 0.10);
          vec3 dustLit    = vColor * vec3(1.08, 0.98, 0.85);
          vec3 sootShadow = vColor * vec3(0.08, 0.07, 0.08);
          vec3 sootLit    = vColor * vec3(0.98, 0.82, 0.66);

          vec3 shadowTint = mix(dustShadow, sootShadow, vSmoke);
          vec3 litTint    = mix(dustLit, sootLit, vSmoke);
          vec3 col = mix(shadowTint, litTint, clamp(crest, 0.0, 1.0));

          // Cinema dual-tone volumetric SSS / Mie forward scatter through billowing dust plumes!
          float rimMask = smoothstep(0.14, 0.44, r) * (1.0 - smoothstep(0.44, 0.5, r));
          float backlit = clamp(0.34 + sunDot * 1.48, 0.0, 1.2);
          float thinScatter = clamp(1.0 - tex.a * 0.72, 0.15, 1.0);
          vec3 rimBright = mix(vec3(0.48, 0.36, 0.22), vec3(0.22, 0.12, 0.06), vSmoke);
          vec3 sssDeep = mix(vec3(0.32, 0.14, 0.05), vec3(0.12, 0.045, 0.02), vSmoke);
          col += rimBright * rimMask * (backlit * 1.15 + vMie * 1.65) * thinScatter;
          col += mix(sssDeep, rimBright * 0.62, vMie) * vMie * (0.55 + 0.55 * (1.0 - sphereZ * 0.52));

          // Physically restrained combustion fire-lit smoke glow (never washes out the car silhouette!)
          if (vHeat > 0.004) {
            float bellyMask = clamp(0.48 - c.y * 0.90 + (0.5 - r) * 0.72, 0.14, 0.92);
            vec3 emberCol = mix(vec3(0.72, 0.16, 0.025), vec3(1.18, 0.44, 0.08), clamp(vHeat * 0.85, 0.0, 1.0));
            col += emberCol * (vHeat * bellyMask * (0.42 + 0.52 * vSmoke) * (0.45 + 0.55 * tex.a));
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
            float a = (corePeak * 0.72 + innerLip * 0.26) * uAlpha;
            if (a < 0.008) discard;
            vec3 col = mix(uCoreColor * 0.78, uWarmColor * 0.88, innerLip * 0.72);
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
            vec3 col = mix(uShadowColor, uLitColor, 0.26 + sunFacing * 0.74);
            gl_FragColor = vec4(col, min(0.36, a));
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

    // ── HDR Glowing Spark Heads, Plasma Embers & Water Spray Droplets (1 Additive Draw Call!) ──
    this.maxGlowSparks = maxDust <= 520 ? 180 : 420;
    this.glowSlots = Array.from({ length: this.maxGlowSparks }, () => ({
      active: false,
      age: 0,
      life: 0.5,
      x: 0,
      y: -9999,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      baseSize: 1.0,
      gravity: 11.5,
      drag: 1.1,
      groundY: 0,
      restitution: 0.48,
      mode: 0,
    }));
    this.glowPositions = new Float32Array(this.maxGlowSparks * 3);
    this.glowColors = new Float32Array(this.maxGlowSparks * 3);
    this.glowSizes = new Float32Array(this.maxGlowSparks);
    this.glowAlphas = new Float32Array(this.maxGlowSparks);
    this.glowModes = new Float32Array(this.maxGlowSparks);
    for (let i = 0; i < this.maxGlowSparks; i++) {
      this.glowPositions[i * 3 + 1] = -9999;
    }
    this.glowGeo = new THREE.BufferGeometry();
    this.glowGeo.setAttribute('position', new THREE.BufferAttribute(this.glowPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.glowGeo.setAttribute('aColor', new THREE.BufferAttribute(this.glowColors, 3).setUsage(THREE.DynamicDrawUsage));
    this.glowGeo.setAttribute('aSize', new THREE.BufferAttribute(this.glowSizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.glowGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.glowAlphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.glowGeo.setAttribute('aMode', new THREE.BufferAttribute(this.glowModes, 1).setUsage(THREE.DynamicDrawUsage));
    this.glowGeo.setDrawRange(0, 0);
    this.glowMat = new THREE.ShaderMaterial({
      uniforms: {
        uScale: { value: 580.0 },
        uDensity: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute float aMode;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vMode;
        void main() {
          if (aAlpha <= 0.005) {
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          if (mv.z > -0.45) {
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vColor = aColor;
          vAlpha = aAlpha;
          vMode = aMode;
          float maxPt = aMode < 0.5 ? 18.0 : aMode < 1.5 ? 9.5 : 28.0;
          gl_PointSize = clamp(aSize * (uScale / max(0.8, -mv.z)), 1.2, maxPt);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uDensity;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vMode;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float r = length(p);
          if (r > 0.5) discard;
          // Smooth physical bokeh spark/ember glow (mode 0) — ZERO repeating starfish petals!
          float isWater = step(1.5, vMode);
          float isPlasma = step(0.5, vMode) * (1.0 - isWater);
          float isFire = 1.0 - step(0.5, vMode);
          float core = exp(-r * r * mix(64.0, 26.0, isWater));
          float halo = exp(-r * r * mix(16.0, 9.0, isWater)) * pow(clamp(1.0 - r * 2.0, 0.0, 1.0), 1.35);
          float ringDist = (r - 0.24) / 0.055;
          float shockRing = isPlasma * exp(-ringDist * ringDist) * 0.16;
          // Restrict subtle cross-flare strictly to electric plasma sparks
          float crossGlint = isPlasma * (
            exp(-abs(p.x) * 32.0) * exp(-abs(p.y) * 8.0) * 0.36
            + exp(-abs(p.y) * 40.0) * exp(-abs(p.x) * 3.8) * 0.48
          );
          float energy = core * mix(0.88, 0.96, isPlasma) + halo * mix(0.28, 0.34, isWater) + crossGlint * 0.18 + shockRing * 0.30;
          float maxAlpha = mix(0.52, 0.60, max(isPlasma, isWater));
          float a = clamp(energy * vAlpha * uDensity, 0.0, maxAlpha);
          if (a < 0.008) discard;
          // Natural blackbody fire ember: pinpoint pale-gold heart fading cleanly to rich amber-crimson
          vec3 fireCol = mix(vColor * vec3(0.75, 0.30, 0.10), vColor * vec3(1.18, 0.94, 0.68), clamp(core * 1.35, 0.0, 1.0));
          vec3 col = mix(vColor * (0.72 + core * 0.68), fireCol, isFire);
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.glowPoints = new THREE.Points(this.glowGeo, this.glowMat);
    this.glowPoints.frustumCulled = false;
    this.glowPoints.renderOrder = 5;
    this.shockwaveGroup.add(this.glowPoints);

    // ── Directional / Vertical Mach Sonic-Boom Shockwave Rings ──
    this.sonicGeo = new THREE.RingGeometry(0.42, 1.0, 40);
    this.sonicBursts = Array.from({ length: this.maxSonicBursts }, () => ({
      active: false,
      age: 0,
      life: 0.45,
      x: 0,
      y: -9999,
      z: 0,
      dirX: 0,
      dirY: 0,
      dirZ: -1,
      maxScale: 7.5,
      colorA: new THREE.Color(0x52d6ff),
      colorB: new THREE.Color(0xffffff),
      strength: 1.0,
    }));
    for (let i = 0; i < this.maxSonicBursts; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uAlpha: { value: 0 },
          uProgress: { value: 0 },
          uSeed: { value: i * 1.37 },
          uColorA: { value: new THREE.Color(0x52d6ff) },
          uColorB: { value: new THREE.Color(0xffffff) },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uAlpha;
          uniform float uProgress;
          uniform float uSeed;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          varying vec2 vUv;
          void main() {
            vec2 p = (vUv - 0.5) * 2.0;
            float r = length(p);
            float ang = atan(p.y, p.x);
            float rip = 0.032 * sin(ang * 14.0 + uSeed - uProgress * 15.0) + 0.018 * cos(ang * 23.0 - uSeed * 1.4);
            float rw = r + rip;
            float mr = (rw - 0.84) / 0.088;
            float mainRing = exp(-mr * mr);
            float er = (rw - 0.62) / 0.062;
            float innerEcho = exp(-er * er) * (1.0 - uProgress);
            // Chromatic plasma fringe splitting cyan-outer / white-core / warm-inner!
            float fr = (rw - 0.91) / 0.045;
            float outerFringe = exp(-fr * fr) * 0.72;
            float spike = pow(max(0.0, sin(ang * 18.0 + uSeed * 2.1)), 6.0) * mainRing * 0.45;
            float a = (mainRing * 0.68 + innerEcho * 0.28 + outerFringe * 0.24 + spike * 0.42) * uAlpha;
            if (a < 0.008) discard;
            vec3 col = mix(uColorA, uColorB, clamp(mainRing * 0.78 + (1.0 - uProgress) * 0.32, 0.0, 1.0)) * 0.86;
            col += vec3(0.18, 0.62, 1.05) * outerFringe * 0.24;
            gl_FragColor = vec4(col, a);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.sonicGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 6;
      this.shockwaveGroup.add(mesh);
      this.sonicMeshes.push(mesh);
    }

    // ── Twin World-Space Exhaust / Plasma / Drift Ribbon Trails (1 draw call!) ──
    const segs = this.ribbonSegs;
    this.ribbonLeftX = new Float32Array(segs);
    this.ribbonLeftY = new Float32Array(segs);
    this.ribbonLeftZ = new Float32Array(segs);
    this.ribbonRightX = new Float32Array(segs);
    this.ribbonRightY = new Float32Array(segs);
    this.ribbonRightZ = new Float32Array(segs);
    this.ribbonAlphaHist = new Float32Array(segs);

    // 2 ribbons * (segs - 1) quads * 2 layers (outer aura + inner white-hot core) * 6 verts
    const ribVertCount = 2 * 2 * (segs - 1) * 6;
    this.ribbonPositions = new Float32Array(ribVertCount * 3);
    this.ribbonColors = new Float32Array(ribVertCount * 3);
    this.ribbonGeo = new THREE.BufferGeometry();
    this.ribbonGeo.setAttribute('position', new THREE.BufferAttribute(this.ribbonPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.ribbonGeo.setAttribute('color', new THREE.BufferAttribute(this.ribbonColors, 3).setUsage(THREE.DynamicDrawUsage));
    this.ribbonGeo.setDrawRange(0, 0);
    this.ribbonMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ribbonMesh = new THREE.Mesh(this.ribbonGeo, this.ribbonMat);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.renderOrder = 5;
    this.shockwaveGroup.add(this.ribbonMesh);

    // ── 3D GPU-Wrapped High-Speed Wind & Overdrive Plasma Warp Streaks (1 draw call!) ──
    const streakCount = maxDust <= 520 ? 36 : 72;
    const baseQuadPos = new Float32Array(streakCount * 6 * 3);
    const baseQuadUv = new Float32Array(streakCount * 6 * 2);
    const baseQuadSeed = new Float32Array(streakCount * 6);
    const baseQuadAngle = new Float32Array(streakCount * 6);
    const baseQuadRadius = new Float32Array(streakCount * 6);
    for (let i = 0; i < streakCount; i++) {
      const ang = rand() * Math.PI * 2;
      const rad = 11.5 + rand() * 13.0;
      const sd = rand();
      // Local unit quad centered on streak: x in [-0.5, 0.5] (width), y in [0, 1] (length along travel)
      const qv = [
        [-0.5, 0, 0, 0],
        [0.5, 0, 1, 0],
        [0.5, 1, 1, 1],
        [-0.5, 0, 0, 0],
        [0.5, 1, 1, 1],
        [-0.5, 1, 0, 1],
      ];
      for (let v = 0; v < 6; v++) {
        const vi = i * 6 + v;
        baseQuadPos[vi * 3] = qv[v][0];
        baseQuadPos[vi * 3 + 1] = qv[v][1];
        baseQuadPos[vi * 3 + 2] = 0;
        baseQuadUv[vi * 2] = qv[v][2];
        baseQuadUv[vi * 2 + 1] = qv[v][3];
        baseQuadSeed[vi] = sd;
        baseQuadAngle[vi] = ang;
        baseQuadRadius[vi] = rad;
      }
    }
    this.streakGeo = new THREE.BufferGeometry();
    this.streakGeo.setAttribute('position', new THREE.BufferAttribute(baseQuadPos, 3));
    this.streakGeo.setAttribute('uv', new THREE.BufferAttribute(baseQuadUv, 2));
    this.streakGeo.setAttribute('aSeed', new THREE.BufferAttribute(baseQuadSeed, 1));
    this.streakGeo.setAttribute('aAngle', new THREE.BufferAttribute(baseQuadAngle, 1));
    this.streakGeo.setAttribute('aRadius', new THREE.BufferAttribute(baseQuadRadius, 1));

    this.streakMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uBoost: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute float aAngle;
        attribute float aRadius;
        uniform float uTime;
        uniform float uIntensity;
        uniform float uBoost;
        uniform vec3 uCamPos;
        uniform vec3 uCamFwd;
        varying vec2 vUv;
        varying float vFade;
        varying float vSeed;
        void main() {
          vUv = uv;
          vSeed = aSeed;
          if (uIntensity < 0.02) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vFade = 0.0;
            return;
          }
          vec3 fwd = normalize(uCamFwd);
          vec3 upRef = abs(fwd.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
          vec3 right = normalize(cross(fwd, upRef));
          vec3 up = normalize(cross(right, fwd));

          float zCycle = fract(aSeed * 7.31 + uTime * (1.85 + aSeed * 1.45 + uBoost * 1.75));
          float zDist = mix(34.0, -4.0, zCycle);
          float rad = aRadius * mix(1.05, 0.72, zCycle * 0.25);
          vec3 ringDir = right * cos(aAngle) + up * sin(aAngle);
          vec3 tanDir = -right * sin(aAngle) + up * cos(aAngle);

          float len = (1.8 + aSeed * 2.6) * (0.45 + uIntensity * 0.75 + uBoost * 0.75);
          float width = (0.012 + aSeed * 0.010) * (1.0 + uBoost * 0.35);

          vec3 wp = uCamPos + fwd * zDist + ringDir * rad + tanDir * (position.x * width) - fwd * (position.y * len);
          vFade = smoothstep(0.0, 0.16, zCycle) * (1.0 - smoothstep(0.72, 1.0, zCycle));
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uIntensity;
        uniform float uBoost;
        varying vec2 vUv;
        varying float vFade;
        varying float vSeed;
        void main() {
          float tip = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.22, vUv.y);
          float sd = (vUv.x - 0.5) * 3.4;
          float core = exp(-sd * sd * 1.4);
          float hotCore = exp(-sd * sd * 8.0);
          float a = tip * core * vFade * uIntensity * (0.14 + uBoost * 0.18);
          if (a < 0.006) discard;
          vec3 windCol = vec3(0.95, 0.92, 0.88);
          vec3 plasmaCol = mix(vec3(0.32, 0.88, 1.38), vec3(1.15, 0.98, 0.78), step(0.68, vSeed));
          vec3 col = mix(windCol, plasmaCol, clamp(uBoost * 0.65, 0.0, 1.0));
          col += vec3(0.85, 0.92, 1.1) * hotCore * (0.22 + uBoost * 0.35);
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.streakMesh = new THREE.Mesh(this.streakGeo, this.streakMat);
    this.streakMesh.frustumCulled = false;
    this.streakMesh.visible = false;
    this.streakMesh.renderOrder = 6;
    this.shockwaveGroup.add(this.streakMesh);
  }

  public get shockwaveObject(): THREE.Group {
    return this.shockwaveGroup;
  }

  /**
   * Temporarily exposes one prototype mesh per pooled VFX shader so WebGL2
   * `compileAsync` can precompile them off-thread without stalling on first
   * boost, launch, shunt, or water splash. All exposed meshes have count=0,
   * drawRange=0, uAlpha=0, or uIntensity=0 so nothing renders visibly.
   */
  public beginShaderPrewarm(): () => void {
    const toggled: Array<{ obj: THREE.Object3D; prev: boolean }> = [];
    const ensure = (obj: THREE.Object3D | undefined) => {
      if (!obj || obj.visible) return;
      toggled.push({ obj, prev: obj.visible });
      obj.visible = true;
    };
    ensure(this.sparkLines);
    ensure(this.innerWaveMeshes[0]);
    ensure(this.outerWaveMeshes[0]);
    ensure(this.sonicMeshes[0]);
    ensure(this.glowPoints);
    ensure(this.ribbonMesh);
    ensure(this.streakMesh);
    ensure(this.debrisMesh);
    return () => {
      for (let i = 0; i < toggled.length; i++) {
        toggled[i].obj.visible = toggled[i].prev;
      }
    };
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
      slot.baseSize = 2.6 + Math.random() * 1.15;
      slot.grow = 9.2;
      slot.baseAlpha = 0.54;
      slot.gravity = -2.2;
      slot.drag = 0.92;
      slot.swirlAmp = 2.8;
      slot.isDarkSmoke = 1.0;
      slot.heatInit = Math.random() > 0.68 ? 0.38 : 0.08;
      slot.heatDecay = 3.4;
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
    } else if (kind === 'water') {
      slot.baseSize = 2.6 + Math.random() * 1.4;
      slot.grow = 9.2;
      slot.baseAlpha = 0.44;
      slot.gravity = 5.4;
      slot.drag = 1.05;
      slot.swirlAmp = 1.8;
      slot.isDarkSmoke = 0.0;
      slot.heatInit = 0.0;
      slot.heatDecay = 4.0;
      const bright = 0.85 + Math.random() * 0.25;
      this.dustColors[idx * 3] = bright * 0.72;
      this.dustColors[idx * 3 + 1] = bright * 0.95;
      this.dustColors[idx * 3 + 2] = bright * 1.08;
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
    if (idx < this.dustEmitMin) this.dustEmitMin = idx;
    if (idx > this.dustEmitMax) this.dustEmitMax = idx;
    this.dustEmitDirty = true;
    this.dustLive = true;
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
      const spd = (12 + Math.random() * 20) * scale;
      // Push ejecta clear of the chassis silhouette (2.8m ring) so the car stays sharp & visible!
      this.emitDust(
        x + Math.cos(a) * 2.8,
        y + 0.36,
        z + Math.sin(a) * 2.8,
        Math.cos(a) * spd,
        (2.8 + Math.random() * 5.6) * scale,
        Math.sin(a) * spd,
        1.0 + Math.random() * 0.75,
        false,
        'ejecta'
      );
      if (scale > 0.78 && i % 5 === 0) {
        const lastIdx = (this.dustCursor + this.maxDust - 1) % this.maxDust;
        this.dustSlots[lastIdx].heatInit = Math.min(0.45, (scale - 0.65) * 0.46);
        this.dustSlots[lastIdx].heatDecay = 4.2;
        this.dustHeats[lastIdx] = this.dustSlots[lastIdx].heatInit;
      }
    }

    // Low outer rooster plumes (kept off center chassis sightline!)
    const inner = Math.max(5, Math.round(count * 0.22));
    for (let i = 0; i < inner; i++) {
      const a = (i / inner) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 4.2 + Math.random() * 6.4;
      this.emitDust(
        x + Math.cos(a) * 2.25,
        y + 0.48,
        z + Math.sin(a) * 2.25,
        Math.cos(a) * spd,
        3.4 + Math.random() * 3.8,
        Math.sin(a) * spd,
        1.05 + Math.random() * 0.55,
        true,
        'exhaust'
      );
    }

    // Tumbling dark basalt rock chips outward from landing crater
    this.emitDebris(x, y + 0.32, z, 0, 6.2 * scale, 0, Math.min(12, Math.max(4, Math.round(5 + scale * 4))), y);
    // Controlled realistic combustion embers (never a white-out sphere over the car!)
    this.emitGlowBurst(x, y + 0.28, z, Math.round(9 + scale * 7), 0, 0, 15 * scale, 0, y);
  }

  /** Emits an HDR additive glowing spark/plasma/water-droplet burst (far thicker than 1px lines!). */
  public emitGlowBurst(
    x: number,
    y: number,
    z: number,
    count = 16,
    dirX = 0,
    dirZ = 0,
    spread = 18,
    mode = 0, // 0 = fire/metal, 1 = electric cyan plasma, 2 = water spray droplet
    groundY = y - 0.8
  ): void {
    const n = Math.min(count, this.maxGlowSparks);
    for (let i = 0; i < n; i++) {
      const gi = this.glowCursor;
      const s = this.glowSlots[gi];
      this.glowCursor = (gi + 1) % this.maxGlowSparks;
      s.active = true;
      s.age = 0;
      s.life = mode === 2 ? 0.42 + Math.random() * 0.38 : mode === 1 ? 0.16 + Math.random() * 0.24 : 0.24 + Math.random() * 0.46;
      s.x = x + (Math.random() - 0.5) * (mode === 1 ? 0.28 : 0.45);
      s.y = y + (Math.random() - 0.5) * (mode === 1 ? 0.18 : 0.3);
      s.z = z + (Math.random() - 0.5) * (mode === 1 ? 0.28 : 0.45);
      const cone = mode === 1 ? 14 + Math.random() * 14 : 2.5 + Math.random() * 5.8;
      const effSpread = mode === 1 ? Math.min(spread, 4.2) : mode === 0 ? Math.min(spread, 10.5) : spread;
      s.vx = dirX * cone + (Math.random() - 0.5) * effSpread;
      s.vy = (mode === 2 ? 4.2 : mode === 0 ? 1.8 : 0.45) + Math.random() * (effSpread * (mode === 1 ? 0.32 : mode === 0 ? 0.42 : 0.55));
      s.vz = dirZ * cone + (Math.random() - 0.5) * effSpread;
      s.baseSize = mode === 2 ? 0.72 + Math.random() * 0.65 : mode === 1 ? 0.07 + Math.random() * 0.07 : 0.14 + Math.random() * 0.18;
      s.gravity = mode === 2 ? 12.2 : mode === 1 ? 2.8 : 16.0;
      s.drag = mode === 1 ? 2.8 : mode === 0 ? 1.95 : 1.05;
      s.groundY = groundY;
      s.restitution = mode === 2 ? 0.15 : 0.46;
      s.mode = mode;
      this.glowModes[gi] = mode;
      if (gi < this.glowEmitMin) this.glowEmitMin = gi;
      if (gi > this.glowEmitMax) this.glowEmitMax = gi;
    }
    this.glowEmitDirty = true;
    this.glowLive = true;
  }

  /**
   * Emits an expanding directional/vertical Mach sonic-boom shockwave ring
   * (nitro boost ignition, slingshot mini-turbo, fuel canister, or vehicle shunt impact!).
   */
  public emitSonicBurst(
    x: number,
    y: number,
    z: number,
    dirX = 0,
    dirY = 0,
    dirZ = -1,
    opts?: {
      colorHexA?: number;
      colorHexB?: number;
      maxScale?: number;
      life?: number;
      strength?: number;
    }
  ): void {
    const sb = this.sonicBursts[this.sonicCursor];
    const idx = this.sonicCursor;
    this.sonicCursor = (this.sonicCursor + 1) % this.maxSonicBursts;
    sb.active = true;
    this.sonicLive = true;
    sb.age = 0;
    sb.life = opts?.life ?? 0.42;
    sb.x = x;
    sb.y = y;
    sb.z = z;
    const dLen = Math.hypot(dirX, dirY, dirZ) || 1;
    sb.dirX = dirX / dLen;
    sb.dirY = dirY / dLen;
    sb.dirZ = dirZ / dLen;
    sb.maxScale = opts?.maxScale ?? 8.2;
    sb.strength = opts?.strength ?? 1.0;
    sb.colorA.setHex(opts?.colorHexA ?? 0x35c9ff);
    sb.colorB.setHex(opts?.colorHexB ?? 0xffffff);

    const mesh = this.sonicMeshes[idx];
    const mat = mesh.material as THREE.ShaderMaterial;
    (mat.uniforms.uColorA.value as THREE.Color).copy(sb.colorA);
    (mat.uniforms.uColorB.value as THREE.Color).copy(sb.colorB);
    mat.uniforms.uSeed.value = Math.random() * 20;
    this.sonicDirTmp.set(sb.dirX, sb.dirY, sb.dirZ);
    mesh.quaternion.setFromUnitVectors(this.sonicUpVec, this.sonicDirTmp);
    mesh.position.set(sb.x, sb.y, sb.z);
    mesh.visible = true;
  }

  /** Directed cinematic metal shunt / ram explosion — keeps racing car crisp & clearly visible! */
  public emitShuntExplosion(
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
    groundY: number,
    isShunt: boolean
  ): void {
    // Offset burst outward along impact normal so fire & smoke frame the car rather than blinding it
    const ox = x + nx * (isShunt ? 1.4 : 0.7);
    const oz = z + nz * (isShunt ? 1.4 : 0.7);
    this.emitSparks(ox, y, oz, isShunt ? 28 : 16, nx, nz, groundY);
    this.emitGlowBurst(
      ox,
      y + 0.15,
      oz,
      isShunt ? 10 : 6,
      nx * 0.65,
      nz * 0.65,
      isShunt ? 11 : 8,
      0,
      groundY
    );
    this.emitSonicBurst(ox, y, oz, nx, 0.12, nz, {
      colorHexA: isShunt ? 0xe84812 : 0xf29f24,
      colorHexB: 0xffddb0,
      maxScale: isShunt ? 7.4 : 4.6,
      life: isShunt ? 0.36 : 0.26,
      strength: isShunt ? 0.72 : 0.48,
    });
    // Realistic billowing dark charcoal smoke + warm base glow (no milky white-out dome over chassis!)
    const puffs = isShunt ? 5 : 2;
    for (let i = 0; i < puffs; i++) {
      this.emitDust(
        ox + (Math.random() - 0.5) * 1.4,
        y + 0.15 + Math.random() * 0.4,
        oz + (Math.random() - 0.5) * 1.4,
        nx * (5.2 + Math.random() * 6.5) + (Math.random() - 0.5) * 5.5,
        2.6 + Math.random() * 3.8,
        nz * (5.2 + Math.random() * 6.5) + (Math.random() - 0.5) * 5.5,
        isShunt ? 0.92 + Math.random() * 0.38 : 0.62,
        true,
        'exhaust'
      );
      const lastIdx = (this.dustCursor + this.maxDust - 1) % this.maxDust;
      this.dustSlots[lastIdx].heatInit = isShunt ? 0.52 : 0.36;
      this.dustSlots[lastIdx].heatDecay = 3.8;
      this.dustHeats[lastIdx] = this.dustSlots[lastIdx].heatInit;
    }
    this.emitDust(ox, y - 0.25, oz, nx * 5.0, 2.0, nz * 5.0, isShunt ? 1.15 : 0.85, false, 'ejecta');
    if (isShunt) {
      this.emitDebris(ox, y + 0.25, oz, nx * 3.0, 5.4, nz * 3.0, 7, groundY);
    }
  }

  /** Glistening aqua-white shallow stream water splash spray! */
  public emitWaterSplash(
    x: number,
    y: number,
    z: number,
    vx: number,
    vz: number,
    speedMs: number
  ): void {
    const k = Math.min(1.5, speedMs / 28);
    this.emitDust(
      x,
      y + 0.18,
      z,
      vx + (Math.random() - 0.5) * 4.2,
      2.6 + Math.random() * 3.8 * k,
      vz + (Math.random() - 0.5) * 4.2,
      0.72 + Math.random() * 0.45,
      false,
      'water'
    );
    this.emitGlowBurst(x, y + 0.2, z, Math.max(2, Math.round(3 * k)), vx * 0.08, vz * 0.08, 7.5 + 5 * k, 2, y);
  }

  /** Monumental Start/Lap-Crossing celebration: twin Mach rings + plasma spark fountain + shockwave! */
  public emitLapCelebration(
    x: number,
    y: number,
    z: number,
    yaw: number,
    isFinalLap = false
  ): void {
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    this.emitSonicBurst(x - fx * 1.4, y + 1.15, z - fz * 1.4, fx, 0.04, fz, {
      colorHexA: isFinalLap ? 0xff451a : 0xf2c200,
      colorHexB: 0xffffff,
      maxScale: isFinalLap ? 16.5 : 12.8,
      life: 0.52,
      strength: 1.4,
    });
    this.emitSonicBurst(x - fx * 2.8, y + 1.15, z - fz * 2.8, fx, 0.04, fz, {
      colorHexA: 0x2bd6ff,
      colorHexB: 0xffffff,
      maxScale: isFinalLap ? 13.5 : 10.2,
      life: 0.44,
      strength: 1.25,
    });
    this.emitGlowBurst(x, y + 1.05, z, isFinalLap ? 40 : 28, fx * 0.5, fz * 0.5, 22, isFinalLap ? 0 : 1, y);
    this.emitSparks(x, y + 0.85, z, isFinalLap ? 36 : 22, fx * 0.7, fz * 0.7, y);
    this.emitLandingExplosion(x, y, z, 20, isFinalLap ? 1.25 : 0.95);
  }

  /**
   * Updates twin world-space exhaust/plasma/drift ribbons AND 3D wind/warp speed streaks.
   * Call once per rendered frame from gameEngine.
   */
  public updateVfxOverlays(
    dt: number,
    carX: number,
    carY: number,
    carZ: number,
    yaw: number,
    speedMs: number,
    boosting: boolean,
    drifting: boolean,
    driftCharge: number,
    camera: THREE.Camera,
    enabled: boolean,
    speedLinesEnabled: boolean
  ): void {
    // 1. 3D velocity-aligned wind & supersonic plasma warp streaks
    const isSupersonic = speedMs >= 105.5;
    const spdNorm = Math.max(0, Math.min(1, (speedMs - 40) / 88));
    const streakInt =
      speedLinesEnabled && enabled
        ? Math.max(spdNorm * 0.58, isSupersonic ? 0.78 : 0, boosting ? 0.85 : 0)
        : 0;
    this.streakMesh.visible = streakInt > 0.02;
    if (this.streakMesh.visible) {
      this.streakMat.uniforms.uTime.value = this.elapsed;
      this.streakMat.uniforms.uIntensity.value = streakInt;
      this.streakMat.uniforms.uBoost.value = boosting
        ? 1.0
        : isSupersonic
          ? 0.92
          : Math.min(0.6, driftCharge * 0.5 + spdNorm * 0.25);
      (this.streakMat.uniforms.uCamPos.value as THREE.Vector3).copy(camera.position);
      camera.getWorldDirection(this.streakFwdTmp);
      (this.streakMat.uniforms.uCamFwd.value as THREE.Vector3).copy(this.streakFwdTmp);
    }

    // 2. Twin tapered world-space plasma / drift / supersonic Mach vapor condensation ribbons
    const emitLevel = !enabled
      ? 0
      : boosting
        ? 1.0
        : isSupersonic
          ? 0.92
          : drifting && driftCharge > 0.15
            ? 0.42 + driftCharge * 0.52
            : speedMs > 46
              ? Math.min(0.45, ((speedMs - 46) / 60) * 0.45)
              : 0;

    // Fade existing samples smoothly
    const fadeMul = Math.exp(-3.4 * dt);
    for (let i = 0; i < this.ribbonSegs; i++) {
      this.ribbonAlphaHist[i] *= fadeMul;
    }

    this.ribbonSampleTimer += dt;
    if (this.ribbonSampleTimer >= 0.016) {
      this.ribbonSampleTimer = 0;
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const backX = Math.sin(yaw);
      const backZ = Math.cos(yaw);
      const halfSpan = 0.90;
      const yOff = 0.58;
      const zBack = 3.02;
      const h = this.ribbonHead;
      this.ribbonLeftX[h] = carX - rightX * halfSpan + backX * zBack;
      this.ribbonLeftY[h] = carY + yOff;
      this.ribbonLeftZ[h] = carZ - rightZ * halfSpan + backZ * zBack;
      this.ribbonRightX[h] = carX + rightX * halfSpan + backX * zBack;
      this.ribbonRightY[h] = carY + yOff;
      this.ribbonRightZ[h] = carZ + rightZ * halfSpan + backZ * zBack;
      this.ribbonAlphaHist[h] = emitLevel;
      this.ribbonHead = (h + 1) % this.ribbonSegs;
      if (this.ribbonFilled < this.ribbonSegs) this.ribbonFilled++;
    }

    if (this.ribbonFilled < 2 || !enabled) {
      this.ribbonMesh.visible = false;
      this.ribbonGeo.setDrawRange(0, 0);
      return;
    }

    // Color switches crisply: electric cyan plasma (boost), incandescent silver-cyan Mach contrail (supersonic), amber->gold (drift)
    if (boosting) {
      this.ribbonTmpColor.setRGB(0.28, 1.56, 2.75);
    } else if (isSupersonic) {
      this.ribbonTmpColor.setRGB(1.18, 1.72, 2.35);
    } else if (drifting && driftCharge > 0.15) {
      if (driftCharge >= 0.72) {
        this.ribbonTmpColor.setRGB(1.85, 1.45, 0.25);
      } else {
        this.ribbonTmpColor.setRGB(1.65, 0.62, 0.12);
      }
    } else {
      this.ribbonTmpColor.setRGB(0.88, 0.84, 0.74);
    }

    const r = this.ribbonTmpColor.r;
    const g = this.ribbonTmpColor.g;
    const b = this.ribbonTmpColor.b;
    const segs = this.ribbonSegs;
    let outIdx = 0;
    let anyVis = false;
    const maxW = boosting ? 0.068 : isSupersonic ? 0.058 : drifting ? 0.044 : 0.030;

    for (let side = 0; side < 2; side++) {
      const xs = side === 0 ? this.ribbonLeftX : this.ribbonRightX;
      const ys = side === 0 ? this.ribbonLeftY : this.ribbonRightY;
      const zs = side === 0 ? this.ribbonLeftZ : this.ribbonRightZ;

      for (let k = 0; k < this.ribbonFilled - 1; k++) {
        const i0 = (this.ribbonHead - 1 - k + segs) % segs;
        const i1 = (this.ribbonHead - 2 - k + segs) % segs;
        const a0 = this.ribbonAlphaHist[i0] * (1 - k / (segs - 1));
        const a1 = this.ribbonAlphaHist[i1] * (1 - (k + 1) / (segs - 1));
        if (a0 < 0.01 && a1 < 0.01) continue;

        const w0 = maxW * (1 - k / segs);
        const w1 = maxW * (1 - (k + 1) / segs);
        const x0 = xs[i0];
        const y0 = ys[i0];
        const z0 = zs[i0];
        const x1 = xs[i1];
        const y1 = ys[i1];
        const z1 = zs[i1];
        // Break ribbon cleanly across teleports/resets
        const jumpSq = (x0 - x1) * (x0 - x1) + (z0 - z1) * (z0 - z1);
        if (jumpSq > 144) continue;

        // Layer 0: Wide soft colored plasma aura; Layer 1: Razor white-hot incandescent core filament!
        for (let layer = 0; layer < 2; layer++) {
          const isCore = layer === 1;
          const lw0 = isCore ? w0 * 0.32 : w0;
          const lw1 = isCore ? w1 * 0.32 : w1;
          const cr = isCore ? r * 0.42 + 0.82 : r * 0.72;
          const cg = isCore ? g * 0.42 + 0.82 : g * 0.72;
          const cb = isCore ? b * 0.42 + 0.88 : b * 0.72;
          const cMul = isCore ? 0.34 : 0.18;
          const c0r = cr * a0 * cMul;
          const c0g = cg * a0 * cMul;
          const c0b = cb * a0 * cMul;
          const c1r = cr * a1 * cMul;
          const c1g = cg * a1 * cMul;
          const c1b = cb * a1 * cMul;

          const vBase = outIdx * 3;
          // tri 1
          this.ribbonPositions[vBase] = x0;
          this.ribbonPositions[vBase + 1] = y0 - lw0;
          this.ribbonPositions[vBase + 2] = z0;
          this.ribbonColors[vBase] = c0r;
          this.ribbonColors[vBase + 1] = c0g;
          this.ribbonColors[vBase + 2] = c0b;

          this.ribbonPositions[vBase + 3] = x0;
          this.ribbonPositions[vBase + 4] = y0 + lw0;
          this.ribbonPositions[vBase + 5] = z0;
          this.ribbonColors[vBase + 3] = c0r;
          this.ribbonColors[vBase + 4] = c0g;
          this.ribbonColors[vBase + 5] = c0b;

          this.ribbonPositions[vBase + 6] = x1;
          this.ribbonPositions[vBase + 7] = y1 + lw1;
          this.ribbonPositions[vBase + 8] = z1;
          this.ribbonColors[vBase + 6] = c1r;
          this.ribbonColors[vBase + 7] = c1g;
          this.ribbonColors[vBase + 8] = c1b;

          // tri 2
          this.ribbonPositions[vBase + 9] = x0;
          this.ribbonPositions[vBase + 10] = y0 - lw0;
          this.ribbonPositions[vBase + 11] = z0;
          this.ribbonColors[vBase + 9] = c0r;
          this.ribbonColors[vBase + 10] = c0g;
          this.ribbonColors[vBase + 11] = c0b;

          this.ribbonPositions[vBase + 12] = x1;
          this.ribbonPositions[vBase + 13] = y1 + lw1;
          this.ribbonPositions[vBase + 14] = z1;
          this.ribbonColors[vBase + 12] = c1r;
          this.ribbonColors[vBase + 13] = c1g;
          this.ribbonColors[vBase + 14] = c1b;

          this.ribbonPositions[vBase + 15] = x1;
          this.ribbonPositions[vBase + 16] = y1 - lw1;
          this.ribbonPositions[vBase + 17] = z1;
          this.ribbonColors[vBase + 15] = c1r;
          this.ribbonColors[vBase + 16] = c1g;
          this.ribbonColors[vBase + 17] = c1b;

          outIdx += 6;
          anyVis = true;
        }
      }
    }

    this.ribbonMesh.visible = anyVis;
    this.ribbonGeo.setDrawRange(0, outIdx);
    if (anyVis) {
      setUploadRange(this.ribbonGeo.attributes.position as THREE.BufferAttribute, 0, outIdx * 3);
      setUploadRange(this.ribbonGeo.attributes.color as THREE.BufferAttribute, 0, outIdx * 3);
    }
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
    this.debrisLive = true;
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
      slot.life = 0.24 + Math.random() * 0.38;
      slot.x = x;
      slot.y = y;
      slot.z = z;
      const cone = 2.8 + Math.random() * 6.4;
      slot.vx = dirX * cone + (Math.random() - 0.5) * 13;
      slot.vy = 1.6 + Math.random() * 5.2;
      slot.vz = dirZ * cone + (Math.random() - 0.5) * 13;
      slot.groundY = groundY;
      slot.restitution = 0.38 + Math.random() * 0.24;
      slot.tailScale = 0.015 + Math.random() * 0.012;
      slot.intensity = 0.90 + Math.random() * 0.34;
    }
    if (count > 0) this.sparkLive = true;
    if (count >= 18) {
      this.emitDebris(x, y, z, dirX * 5.0, 4.4, dirZ * 5.0, Math.min(6, Math.floor(count / 5)), groundY);
      this.emitGlowBurst(x, y, z, Math.min(8, Math.floor(count * 0.3)), dirX * 0.35, dirZ * 0.35, 10, 0, groundY);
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
      if (!activeFrustum) {
        this.workProjMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        this.workFrustum.setFromProjectionMatrix(this.workProjMat);
        activeFrustum = this.workFrustum;
      }
      this.camPos.copy(camera.position);
      this.hasCamPos = true;
    }

    const wakeDamp = Math.exp(-2.6 * dt);
    let activeDustCount = 0;
    let maxActiveDustIdx = -1;
    let dustDirtyEnd = -1;
    let anyDustDirty = false;
    if (this.dustLive) {
      for (let i = 0; i < this.maxDust; i++) {
        const s = this.dustSlots[i];
        if (!s.active) {
          if (this.dustAlphas[i] !== 0) {
            this.dustAlphas[i] = 0;
            if (i > dustDirtyEnd) dustDirtyEnd = i;
            anyDustDirty = true;
          }
          continue;
        }
        s.age += dt;
        if (s.age >= s.life) {
          s.active = false;
          this.dustPositions[i * 3 + 1] = -9999;
          this.dustAlphas[i] = 0;
          this.dustHeats[i] = 0;
          if (i > dustDirtyEnd) dustDirtyEnd = i;
          anyDustDirty = true;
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

        // Skip expensive 3D curl-noise evaluation when particle is far (>145m) & outside frustum
        let skipCurl = false;
        if (activeFrustum && this.hasCamPos) {
          const dxC = s.x - this.camPos.x;
          const dyC = s.y - this.camPos.y;
          const dzC = s.z - this.camPos.z;
          if (dxC * dxC + dyC * dyC + dzC * dzC > 145 * 145) {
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
            if (i > dustDirtyEnd) dustDirtyEnd = i;
            anyDustDirty = true;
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
        if (i > dustDirtyEnd) dustDirtyEnd = i;
        anyDustDirty = true;
      }
      if (activeDustCount === 0) this.dustLive = false;
    }

    this.dustPoints.visible = activeDustCount > 0;
    this.dustGeo.setDrawRange(0, maxActiveDustIdx + 1);
    if (anyDustDirty && dustDirtyEnd >= 0) {
      const dustVertCount = dustDirtyEnd + 1;
      setUploadRange(this.dustGeo.attributes.position as THREE.BufferAttribute, 0, dustVertCount * 3);
      setUploadRange(this.dustGeo.attributes.aSize as THREE.BufferAttribute, 0, dustVertCount);
      setUploadRange(this.dustGeo.attributes.aAlpha as THREE.BufferAttribute, 0, dustVertCount);
      setUploadRange(this.dustGeo.attributes.aRot as THREE.BufferAttribute, 0, dustVertCount);
      setUploadRange(this.dustGeo.attributes.aAge as THREE.BufferAttribute, 0, dustVertCount);
      setUploadRange(this.dustGeo.attributes.aHeat as THREE.BufferAttribute, 0, dustVertCount);
      // Only upload immutable per-emit attributes for indices that actually spawned!
      if (this.dustEmitDirty && this.dustEmitMax >= this.dustEmitMin) {
        const emitStart = this.dustEmitMin;
        const emitCount = this.dustEmitMax - emitStart + 1;
        setUploadRange(this.dustGeo.attributes.aColor as THREE.BufferAttribute, emitStart * 3, emitCount * 3);
        setUploadRange(this.dustGeo.attributes.aSmoke as THREE.BufferAttribute, emitStart, emitCount);
        this.dustEmitMin = Infinity;
        this.dustEmitMax = -1;
        this.dustEmitDirty = false;
        this.dustEmitCount = 0;
      }
    }

    // HDR blackbody-cooled velocity-stretched sparks with idle skip, dynamic tight bounding sphere & partial upload
    let maxActiveSparkIdx = -1;
    if (this.sparkLive) {
      let sMinX = 1e9, sMinY = 1e9, sMinZ = 1e9;
      let sMaxX = -1e9, sMaxY = -1e9, sMaxZ = -1e9;
      let anySparkDirty = false;
      for (let i = 0; i < this.maxSparks; i++) {
        const s = this.sparkSlots[i];
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.life) {
          s.active = false;
          this.sparkPositions[i * 6 + 1] = -9999;
          this.sparkPositions[i * 6 + 4] = -9999;
          anySparkDirty = true;
          continue;
        }
        s.vy -= 18.5 * dt;
        const dragF = Math.exp(-2.6 * dt);
        s.vx *= dragF;
        s.vz *= dragF;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        if (s.y < s.groundY + 0.05 && s.vy < 0) {
          s.y = s.groundY + 0.05;
          s.vy *= -s.restitution;
          const jitter = (Math.random() - 0.5) * 2.4;
          s.vx = s.vx * 0.72 + jitter;
          s.vz = s.vz * 0.72 - jitter * 0.7;
          s.intensity = Math.min(1.28, s.intensity * 1.08);
        }
        const t = s.age / s.life;
        const fade = 1 - t;
        const rawTail = s.tailScale * (0.65 + fade * 0.55);
        let dx = s.vx * rawTail;
        let dy = s.vy * rawTail;
        let dz = s.vz * rawTail;
        // Hard-cap spark streak length in world space so close-up sparks stay crisp arcs, never screen laser lines!
        const streakLen = Math.hypot(dx, dy, dz);
        if (streakLen > 0.65) {
          const clampK = 0.65 / streakLen;
          dx *= clampK;
          dy *= clampK;
          dz *= clampK;
        }
        const tx = s.x - dx;
        const ty = s.y - dy;
        const tz = s.z - dz;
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

        // Crisp molten-gold -> bright amber -> deep crimson metal sparks (never blinding white smears!)
        const k = s.intensity * Math.pow(fade, 0.78);
        const whitePhase = Math.max(0, 1 - t * 3.2);
        const amberPhase = Math.max(0, 1 - t * 1.25);
        this.sparkColors[base] = (1.10 + 0.72 * amberPhase + 0.25 * whitePhase) * k;
        this.sparkColors[base + 1] = (0.18 + 0.68 * amberPhase + 0.48 * whitePhase) * k;
        this.sparkColors[base + 2] = (0.015 + 0.08 * amberPhase + 0.45 * whitePhase * whitePhase) * k;

        const tk = k * 0.58;
        this.sparkColors[base + 3] = (0.85 + 0.62 * amberPhase) * tk;
        this.sparkColors[base + 4] = (0.10 + 0.46 * amberPhase) * tk;
        this.sparkColors[base + 5] = (0.01 + 0.05 * whitePhase) * tk;

        maxActiveSparkIdx = i;
        anySparkDirty = true;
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
        if (anySparkDirty) {
          const uploadFloats = (maxActiveSparkIdx + 1) * 6;
          setUploadRange(this.sparkGeo.attributes.position as THREE.BufferAttribute, 0, uploadFloats);
          setUploadRange(this.sparkGeo.attributes.color as THREE.BufferAttribute, 0, uploadFloats);
        }
      } else {
        this.sparkLive = false;
        this.sparkLines.visible = false;
        this.sparkGeo.setDrawRange(0, 0);
      }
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

    // Update zero-GC tumbling basalt rock-chip debris InstancedMesh pool (O(1) idle skip + partial upload!)
    if (this.debrisLive) {
      let maxActiveDebrisIdx = -1;
      let anyDebrisDirty = false;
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
          anyDebrisDirty = true;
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
        anyDebrisDirty = true;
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
        if (anyDebrisDirty) {
          setUploadRange(this.debrisMesh.instanceMatrix, 0, (maxActiveDebrisIdx + 1) * 16);
        }
      } else {
        this.debrisLive = false;
        this.debrisMesh.visible = false;
        this.debrisMesh.count = 0;
      }
    }

    // Update HDR additive glowing spark-heads, plasma embers & water droplets (O(1) idle skip + partial upload!)
    let maxGlowIdx = -1;
    let glowDirtyEnd = -1;
    let anyGlowDirty = false;
    if (this.glowLive) {
      for (let i = 0; i < this.maxGlowSparks; i++) {
        const gs = this.glowSlots[i];
        if (!gs.active) {
          if (this.glowAlphas[i] !== 0) {
            this.glowAlphas[i] = 0;
            if (i > glowDirtyEnd) glowDirtyEnd = i;
            anyGlowDirty = true;
          }
          continue;
        }
        gs.age += dt;
        if (gs.age >= gs.life) {
          gs.active = false;
          this.glowPositions[i * 3 + 1] = -9999;
          this.glowAlphas[i] = 0;
          if (i > glowDirtyEnd) glowDirtyEnd = i;
          anyGlowDirty = true;
          continue;
        }
        gs.vy -= gs.gravity * dt;
        const d = Math.exp(-gs.drag * dt);
        gs.vx *= d;
        gs.vz *= d;
        gs.x += gs.vx * dt;
        gs.y += gs.vy * dt;
        gs.z += gs.vz * dt;
        if (gs.y < gs.groundY + 0.06 && gs.vy < 0) {
          gs.y = gs.groundY + 0.06;
          gs.vy *= -gs.restitution;
          gs.vx *= 0.72;
          gs.vz *= 0.72;
        }
        const t = gs.age / gs.life;
        const fade = Math.pow(1 - t, 1.15);
        this.glowPositions[i * 3] = gs.x;
        this.glowPositions[i * 3 + 1] = gs.y;
        this.glowPositions[i * 3 + 2] = gs.z;
        this.glowSizes[i] = gs.baseSize * (gs.mode === 2 ? 1.0 + t * 0.9 : 1.0 - t * 0.45);
        this.glowAlphas[i] = fade * (gs.mode === 2 ? 0.58 : 0.95);
        this.glowModes[i] = gs.mode;

        if (gs.mode === 1) {
          const w = Math.max(0, 1 - t * 2.4);
          this.glowColors[i * 3] = 0.18 + w * 1.05;
          this.glowColors[i * 3 + 1] = 0.88 + w * 0.85;
          this.glowColors[i * 3 + 2] = 1.65 + w * 0.55;
        } else if (gs.mode === 2) {
          this.glowColors[i * 3] = 0.72;
          this.glowColors[i * 3 + 1] = 1.06;
          this.glowColors[i * 3 + 2] = 1.24;
        } else {
          // Photographic blackbody combustion: brief golden core -> vivid orange flame -> dark crimson ember
          const hot = Math.max(0, 1 - t * 3.6);
          const amber = Math.max(0, 1 - t * 1.35);
          this.glowColors[i * 3] = 0.55 + amber * 0.92 + hot * 0.48;
          this.glowColors[i * 3 + 1] = 0.08 + amber * 0.42 + hot * 0.56;
          this.glowColors[i * 3 + 2] = 0.01 + hot * 0.22;
        }
        maxGlowIdx = i;
        if (i > glowDirtyEnd) glowDirtyEnd = i;
        anyGlowDirty = true;
      }
      if (maxGlowIdx < 0) this.glowLive = false;
    }
    this.glowPoints.visible = maxGlowIdx >= 0;
    this.glowGeo.setDrawRange(0, maxGlowIdx + 1);
    if (anyGlowDirty && glowDirtyEnd >= 0) {
      const glowVertCount = glowDirtyEnd + 1;
      setUploadRange(this.glowGeo.attributes.position as THREE.BufferAttribute, 0, glowVertCount * 3);
      setUploadRange(this.glowGeo.attributes.aColor as THREE.BufferAttribute, 0, glowVertCount * 3);
      setUploadRange(this.glowGeo.attributes.aSize as THREE.BufferAttribute, 0, glowVertCount);
      setUploadRange(this.glowGeo.attributes.aAlpha as THREE.BufferAttribute, 0, glowVertCount);
      if (this.glowEmitDirty && this.glowEmitMax >= this.glowEmitMin) {
        const gStart = this.glowEmitMin;
        setUploadRange(this.glowGeo.attributes.aMode as THREE.BufferAttribute, gStart, this.glowEmitMax - gStart + 1);
        this.glowEmitMin = Infinity;
        this.glowEmitMax = -1;
        this.glowEmitDirty = false;
      }
    }

    // Update expanding vertical Mach sonic-boom rings (O(1) idle skip!)
    if (this.sonicLive) {
      let anySonic = false;
      for (let i = 0; i < this.maxSonicBursts; i++) {
        const sb = this.sonicBursts[i];
        const mesh = this.sonicMeshes[i];
        if (!sb.active) {
          mesh.visible = false;
          continue;
        }
        sb.age += dt;
        if (sb.age >= sb.life) {
          sb.active = false;
          mesh.visible = false;
          continue;
        }
        anySonic = true;
        const t = sb.age / sb.life;
        const ease = 1 - Math.pow(1 - t, 2.5);
        mesh.visible = true;
        mesh.scale.setScalar(0.8 + sb.maxScale * ease);
        const mat = mesh.material as THREE.ShaderMaterial;
        mat.uniforms.uProgress.value = t;
        mat.uniforms.uAlpha.value = Math.pow(1 - t, 1.45) * 0.85 * sb.strength * this.densityScale;
      }
      if (!anySonic) this.sonicLive = false;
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
    this.glowMat.uniforms.uDensity.value = Math.min(1.25, clamped);
    this.ambientPoints.visible = enabled;
    if (!enabled) {
      this.dustPoints.visible = false;
      this.sparkLines.visible = false;
      this.debrisMesh.visible = false;
      for (let i = 0; i < this.maxShockwaves; i++) {
        this.innerWaveMeshes[i].visible = false;
        this.outerWaveMeshes[i].visible = false;
      }
      for (let i = 0; i < this.maxSonicBursts; i++) {
        this.sonicMeshes[i].visible = false;
      }
      this.ribbonMesh.visible = false;
      this.streakMesh.visible = false;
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
    for (let i = 0; i < this.maxGlowSparks; i++) {
      this.glowSlots[i].active = false;
      this.glowPositions[i * 3 + 1] = -9999;
      this.glowAlphas[i] = 0;
    }
    this.glowPoints.visible = false;
    this.glowGeo.setDrawRange(0, 0);
    (this.glowGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.glowGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    for (let i = 0; i < this.maxSonicBursts; i++) {
      this.sonicBursts[i].active = false;
      this.sonicMeshes[i].visible = false;
    }
    this.ribbonHead = 0;
    this.ribbonFilled = 0;
    this.ribbonAlphaHist.fill(0);
    this.ribbonMesh.visible = false;
    this.ribbonGeo.setDrawRange(0, 0);
    this.streakMesh.visible = false;
    this.dustLive = false;
    this.sparkLive = false;
    this.glowLive = false;
    this.debrisLive = false;
    this.sonicLive = false;
    this.dustEmitDirty = false;
    this.dustEmitMin = Infinity;
    this.dustEmitMax = -1;
    this.glowEmitDirty = false;
    this.glowEmitMin = Infinity;
    this.glowEmitMax = -1;
    const dPosAttr = this.dustGeo.attributes.position as THREE.BufferAttribute;
    const dAlphaAttr = this.dustGeo.attributes.aAlpha as THREE.BufferAttribute;
    const dHeatAttr = this.dustGeo.attributes.aHeat as THREE.BufferAttribute;
    const sPosAttr = this.sparkGeo.attributes.position as THREE.BufferAttribute;
    const gPosAttr = this.glowGeo.attributes.position as THREE.BufferAttribute;
    const gAlphaAttr = this.glowGeo.attributes.aAlpha as THREE.BufferAttribute;
    dPosAttr.clearUpdateRanges();
    dAlphaAttr.clearUpdateRanges();
    dHeatAttr.clearUpdateRanges();
    sPosAttr.clearUpdateRanges();
    gPosAttr.clearUpdateRanges();
    gAlphaAttr.clearUpdateRanges();
    this.debrisMesh.instanceMatrix.clearUpdateRanges();
    dPosAttr.needsUpdate = true;
    dAlphaAttr.needsUpdate = true;
    dHeatAttr.needsUpdate = true;
    sPosAttr.needsUpdate = true;
    gPosAttr.needsUpdate = true;
    gAlphaAttr.needsUpdate = true;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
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
    this.glowGeo.dispose();
    this.glowMat.dispose();
    this.sonicGeo.dispose();
    for (const m of this.sonicMeshes) (m.material as THREE.Material).dispose();
    this.ribbonGeo.dispose();
    this.ribbonMat.dispose();
    this.streakGeo.dispose();
    this.streakMat.dispose();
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

    const sinP = Math.sin(pitch);
    const sinR = Math.sin(bankRoll);
    const startCursor = this.cursor;
    const wheelCount = TireTrackPool.WHEEL_OFFSETS.length;
    for (let i = 0; i < wheelCount; i++) {
      const [sideX, axleZ, widthScale] = TireTrackPool.WHEEL_OFFSETS[i];
      const wx = x + rightX * sideX + backX * axleZ;
      const wy = y + sinR * sideX - sinP * axleZ + 0.085;
      const wz = z + rightZ * sideX + backZ * axleZ;
      this.dummy.position.set(wx, wy, wz);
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
