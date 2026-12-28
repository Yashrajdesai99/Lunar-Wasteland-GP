import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { warmProgramUniformsInSlices } from '../engine/transitionPipeline';

export interface RgbTuple {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** Normalized sRGB palette anchors matching the wasteland visual identity. */
export const WASTELAND_PALETTE_RGB = {
  obsidian: { r: 0x0d / 255, g: 0x0a / 255, b: 0x08 / 255 } as RgbTuple, // #0D0A08
  bone: { r: 0xef / 255, g: 0xe6 / 255, b: 0xd4 / 255 } as RgbTuple,     // #EFE6D4
  rust: { r: 0xc7 / 255, g: 0x5b / 255, b: 0x21 / 255 } as RgbTuple,     // #C75B21
  cadmium: { r: 0xf2 / 255, g: 0xc2 / 255, b: 0x00 / 255 } as RgbTuple,  // #F2C200
} as const;

export const POST_PROCESS_DEFAULTS = {
  /** High HDR threshold so car paint, headlights, explosions & terrain stay razor sharp while sun/plasma accent cleanly. */
  bloomThreshold: 1.95,
  bloomStrength: 0.11,
  bloomRadius: 0.22,
  /** Luminance-strict Panavision horizontal anamorphic streak flare threshold & restrained gain. */
  anamorphicThreshold: 3.4,
  anamorphicStrength: 0.022,
  /** Half-res single-pass depth-aware micro-contact AO strength (hardware WebGL2 only). */
  aoStrength: 0.68,
  /** Optical edge vignette anchored in obsidian (#0D0A08). */
  vignetteStrength: 0.28,
  /** Subtle silver-halide monochrome film grain (attenuated in pure black sky). */
  grainStrength: 0.014,
  /** Slight quadratic radial chromatic aberration (razor-sharp center, car & gantry optics). */
  chromaticAberration: 0.00038,
  chromaticBoostBonus: 0.00065,
  /** Filmic mid-contrast S-curve strength. */
  contrast: 1.08,
  /** Zero-overhead 5-tap Contrast-Adaptive Sharpening strength (Forza-grade surface crispness). */
  sharpness: 0.42,
} as const;

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Pure CPU reference mirror of the GLSL obsidian/bone/rust/cadmium color grade.
 * Used by unit tests to verify shadow preservation, warm rust midtones, bone
 * highlights (with Earth-blue protection), and cadmium yellow accent lift.
 */
export function applyWastelandGradeRgb(src: RgbTuple): RgbTuple {
  let r = clamp01(src.r);
  let g = clamp01(src.g);
  let b = clamp01(src.b);

  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const chroma = maxC - minC;

  // Protect deep blue pixels (Earth oceans & Rayleigh atmosphere) from warm yellowing
  const blueProtect = smoothstep(0.05, 0.22, b - Math.max(r, g * 0.92));

  // Protect pure pitch-black starfield sky from lifting into muddy brown
  const nonBlack = smoothstep(0.01, 0.14, luma);

  // 1. Obsidian shadow anchor (#0D0A08)
  const shadowMask = (1.0 - smoothstep(0.08, 0.34, luma)) * nonBlack;
  r = mix(r, r * 0.86 + WASTELAND_PALETTE_RGB.obsidian.r * 0.24, shadowMask * 0.38);
  g = mix(g, g * 0.84 + WASTELAND_PALETTE_RGB.obsidian.g * 0.24, shadowMask * 0.38);
  b = mix(b, b * 0.82 + WASTELAND_PALETTE_RGB.obsidian.b * 0.24, shadowMask * (0.38 * (1 - blueProtect * 0.82)));

  // 2. Sculpted Rust midtone warmth (#C75B21)
  const midMask = smoothstep(0.12, 0.42, luma) * (1.0 - smoothstep(0.55, 0.88, luma)) * (1 - blueProtect * 0.85);
  r = mix(r, r * 1.11 + WASTELAND_PALETTE_RGB.rust.r * 0.036, midMask * 0.68);
  g = mix(g, g * 0.992 + WASTELAND_PALETTE_RGB.rust.g * 0.018, midMask * 0.68);
  b = mix(b, b * 0.905 + WASTELAND_PALETTE_RGB.rust.b * 0.008, midMask * 0.68);

  // 3. Bone Dust highlight roll-off (#EFE6D4)
  const hiMask = smoothstep(0.58, 0.96, luma) * (1 - blueProtect * 0.92);
  r = mix(r, mix(r, WASTELAND_PALETTE_RGB.bone.r, 0.18), hiMask * 0.7);
  g = mix(g, mix(g, WASTELAND_PALETTE_RGB.bone.g, 0.18), hiMask * 0.7);
  b = mix(b, mix(b, WASTELAND_PALETTE_RGB.bone.b, 0.14), hiMask * 0.7);

  // 4. Vivid Sapphire Earth clarity lift (subtle cool brilliance on oceans & limb scatter)
  if (blueProtect > 0.001) {
    const bp = blueProtect * 0.12;
    r = mix(r, r * 0.88, bp);
    g = mix(g, g * 0.99, bp);
    b = mix(b, Math.min(1.0, b * 1.07), bp);
  }

  // 5. Selective Cadmium Yellow accent lift (#F2C200)
  const yellowSelect =
    smoothstep(0.18, 0.55, chroma) *
    smoothstep(0.05, 0.35, r - b) *
    smoothstep(0.04, 0.28, g - b) *
    smoothstep(-0.08, 0.22, r - g * 0.82);
  if (yellowSelect > 0.001) {
    const push = yellowSelect * 0.3;
    r = mix(r, Math.max(r, WASTELAND_PALETTE_RGB.cadmium.r * Math.min(1.06, luma + 0.24)), push);
    g = mix(g, Math.max(g, WASTELAND_PALETTE_RGB.cadmium.g * Math.min(1.05, luma + 0.21)), push);
    b = mix(b, b * 0.78, push);
  }

  // 6. Gentle filmic contrast S-curve around mid-grey (skip pure black)
  const cAmt = 1.0 + (POST_PROCESS_DEFAULTS.contrast - 1.0) * nonBlack;
  r = (r - 0.5) * cAmt + 0.5;
  g = (g - 0.5) * cAmt + 0.5;
  b = (b - 0.5) * cAmt + 0.5;

  return { r: clamp01(r), g: clamp01(g), b: clamp01(b) };
}

/**
 * Single-pass half-resolution depth-aware Micro-Contact Ambient Occlusion.
 * Reuses the DepthTexture already attached to EffectComposer's readBuffer (zero extra
 * geometry renders!). Reconstructs min-delta view-space normals to avoid silhouette edge
 * halos, skips pitch-black sky cleanly, applies bilateral cross-blur, and composites
 * grounded crevice darkening under tires, bumpers, roll cages, boulders, and barriers.
 */
class MicroContactAOPass extends Pass {
  private readonly camera: THREE.Camera;
  private readonly aoRT: THREE.WebGLRenderTarget;
  private readonly aoBlurRT: THREE.WebGLRenderTarget;
  private readonly aoMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  public strength = 0;

  constructor(camera: THREE.Camera, width: number, height: number) {
    super();
    this.camera = camera;
    this.needsSwap = true;
    const hw = Math.max(1, Math.floor(width * 0.5));
    const hh = Math.max(1, Math.floor(height * 0.5));
    const rtOpts: THREE.RenderTargetOptions = {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.aoRT = new THREE.WebGLRenderTarget(hw, hh, rtOpts);
    this.aoBlurRT = new THREE.WebGLRenderTarget(hw, hh, rtOpts);

    const vtx = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    this.aoMat = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: null },
        uTexel: { value: new THREE.Vector2(1 / hw, 1 / hh) },
        uNear: { value: 0.35 },
        uFar: { value: 3800.0 },
        uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(32)) },
        uAspect: { value: width / Math.max(1, height) },
      },
      vertexShader: vtx,
      fragmentShader: `
        uniform sampler2D tDepth;
        uniform vec2 uTexel;
        uniform float uNear;
        uniform float uFar;
        uniform float uTanHalfFov;
        uniform float uAspect;
        varying vec2 vUv;

        float readLinearDepth(vec2 uv) {
          float z = texture2D(tDepth, clamp(uv, 0.001, 0.999)).r;
          float zNdc = z * 2.0 - 1.0;
          return (2.0 * uNear * uFar) / max(0.0001, uFar + uNear - zNdc * (uFar - uNear));
        }

        vec3 viewPosFromDepth(vec2 uv, float d) {
          vec2 ndc = uv * 2.0 - 1.0;
          return vec3(ndc.x * uTanHalfFov * uAspect * d, ndc.y * uTanHalfFov * d, -d);
        }

        void main() {
          float rawZ = texture2D(tDepth, vUv).r;
          float centerZ = readLinearDepth(vUv);
          if (rawZ >= 0.9994 || centerZ > 240.0) {
            gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
            return;
          }

          vec3 P = viewPosFromDepth(vUv, centerZ);

          // Min-delta view-space normal reconstruction eliminates dark silhouette halo rings
          float zL = readLinearDepth(vUv - vec2(uTexel.x, 0.0));
          float zR = readLinearDepth(vUv + vec2(uTexel.x, 0.0));
          float zD = readLinearDepth(vUv - vec2(0.0, uTexel.y));
          float zU = readLinearDepth(vUv + vec2(0.0, uTexel.y));

          vec3 dPdx = (abs(zR - centerZ) < abs(centerZ - zL))
            ? (viewPosFromDepth(vUv + vec2(uTexel.x, 0.0), zR) - P)
            : (P - viewPosFromDepth(vUv - vec2(uTexel.x, 0.0), zL));
          vec3 dPdy = (abs(zU - centerZ) < abs(centerZ - zD))
            ? (viewPosFromDepth(vUv + vec2(0.0, uTexel.y), zU) - P)
            : (P - viewPosFromDepth(vUv - vec2(0.0, uTexel.y), zD));
          vec3 N = normalize(cross(dPdx, dPdy) + vec3(0.0, 0.0, 0.0001));

          // Interleaved gradient noise rotation per pixel for smooth noise-free bilateral blur
          float rot = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.283185;
          float cs = cos(rot);
          float sn = sin(rot);
          mat2 R = mat2(cs, -sn, sn, cs);

          float radiusM = clamp(0.65 + centerZ * 0.025, 0.65, 3.0);
          float projScale = radiusM / max(0.25, centerZ * uTanHalfFov);
          vec2 uvScale = vec2(clamp(projScale / max(0.5, uAspect), uTexel.x * 1.5, uTexel.x * 22.0), clamp(projScale, uTexel.y * 1.5, uTexel.y * 22.0));
          float bias = 0.045 + centerZ * 0.0045;

          // 8-tap Poisson disk kernel
          vec2 disk[8];
          disk[0] = vec2( 0.24,  0.18);
          disk[1] = vec2(-0.34,  0.28);
          disk[2] = vec2( 0.12, -0.44);
          disk[3] = vec2(-0.22, -0.18);
          disk[4] = vec2( 0.68,  0.14);
          disk[5] = vec2(-0.74, -0.12);
          disk[6] = vec2( 0.28,  0.76);
          disk[7] = vec2(-0.26, -0.78);

          float occ = 0.0;
          for (int i = 0; i < 8; i++) {
            vec2 off = (R * disk[i]) * uvScale;
            vec2 sUv = clamp(vUv + off, 0.001, 0.999);
            float sz = readLinearDepth(sUv);
            vec3 V = viewPosFromDepth(sUv, sz) - P;
            float dist = length(V);
            float vn = dot(N, V / max(0.0001, dist));
            float horizon = smoothstep(bias, bias + 0.36, vn);
            float rangeCheck = smoothstep(radiusM * 1.9, radiusM * 0.25, dist);
            occ += horizon * rangeCheck;
          }

          float distFade = 1.0 - smoothstep(75.0, 235.0, centerZ);
          float ao = clamp(1.0 - (occ / 8.0) * 1.25 * distFade, 0.25, 1.0);
          gl_FragColor = vec4(ao, centerZ / 255.0, 1.0, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tAo: { value: this.aoRT.texture },
        uTexel: { value: new THREE.Vector2(1 / hw, 1 / hh) },
      },
      vertexShader: vtx,
      fragmentShader: `
        uniform sampler2D tAo;
        uniform vec2 uTexel;
        varying vec2 vUv;
        void main() {
          vec2 c = texture2D(tAo, vUv).rg;
          float sum = c.r * 0.32;
          float wSum = 0.32;

          vec2 offs[4];
          offs[0] = vec2( uTexel.x * 1.35, 0.0);
          offs[1] = vec2(-uTexel.x * 1.35, 0.0);
          offs[2] = vec2(0.0,  uTexel.y * 1.35);
          offs[3] = vec2(0.0, -uTexel.y * 1.35);

          for (int i = 0; i < 4; i++) {
            vec2 s = texture2D(tAo, clamp(vUv + offs[i], 0.001, 0.999)).rg;
            float dz = abs(s.g - c.g) * 255.0;
            float w = exp(-dz * 0.55) * 0.17;
            sum += s.r * w;
            wSum += w;
          }
          gl_FragColor = vec4(vec3(sum / wSum), 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tAo: { value: this.aoBlurRT.texture },
        tDepth: { value: null },
        uStrength: { value: 0.0 },
      },
      vertexShader: vtx,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tAo;
        uniform sampler2D tDepth;
        uniform float uStrength;
        varying vec2 vUv;
        void main() {
          vec3 base = texture2D(tDiffuse, vUv).rgb;
          float rawZ = texture2D(tDepth, vUv).r;
          if (rawZ >= 0.9994) {
            gl_FragColor = vec4(base, 1.0);
            return;
          }
          float ao = texture2D(tAo, vUv).r;
          float occ = mix(1.0, ao, clamp(uStrength * 0.72, 0.0, 0.85));
          // Subtle warm-obsidian tint in deepest crevices
          vec3 aoTint = mix(vec3(0.92, 0.88, 0.84), vec3(1.0), occ);
          gl_FragColor = vec4(base * occ * aoTint, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.quad = new FullScreenQuad(this.aoMat);
  }

  public override setSize(width: number, height: number): void {
    const hw = Math.max(1, Math.floor(width * 0.5));
    const hh = Math.max(1, Math.floor(height * 0.5));
    this.aoRT.setSize(hw, hh);
    this.aoBlurRT.setSize(hw, hh);
    this.aoMat.uniforms.uTexel.value.set(1 / hw, 1 / hh);
    this.blurMat.uniforms.uTexel.value.set(1 / hw, 1 / hh);
    this.aoMat.uniforms.uAspect.value = width / Math.max(1, height);
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const depthTex = readBuffer.depthTexture;
    if (!depthTex || this.strength <= 0.01) {
      // Safe passthrough fallback if depth attachment is absent
      this.compositeMat.uniforms.tDiffuse.value = readBuffer.texture;
      this.compositeMat.uniforms.uStrength.value = 0.0;
      this.quad.material = this.compositeMat;
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      this.quad.render(renderer);
      return;
    }

    const persp = this.camera as THREE.PerspectiveCamera;
    this.aoMat.uniforms.tDepth.value = depthTex;
    this.aoMat.uniforms.uNear.value = persp.near || 0.35;
    this.aoMat.uniforms.uFar.value = persp.far || 3800.0;
    this.aoMat.uniforms.uTanHalfFov.value = Math.tan(THREE.MathUtils.degToRad((persp.fov || 64) * 0.5));
    if (persp.aspect) this.aoMat.uniforms.uAspect.value = persp.aspect;

    // 1. Half-res horizon-based micro-contact AO -> aoRT
    this.quad.material = this.aoMat;
    renderer.setRenderTarget(this.aoRT);
    this.quad.render(renderer);

    // 2. Bilateral depth-preserving cross blur -> aoBlurRT
    this.quad.material = this.blurMat;
    renderer.setRenderTarget(this.aoBlurRT);
    this.quad.render(renderer);

    // 3. Multiply grounded crevice AO onto linear HDR color -> writeBuffer
    this.compositeMat.uniforms.tDiffuse.value = readBuffer.texture;
    this.compositeMat.uniforms.tDepth.value = depthTex;
    this.compositeMat.uniforms.uStrength.value = this.strength;
    this.quad.material = this.compositeMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  public getWarmupMaterials(): THREE.Material[] {
    return [this.aoMat, this.blurMat, this.compositeMat];
  }

  public override dispose(): void {
    this.aoRT.dispose();
    this.aoBlurRT.dispose();
    this.aoMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
  }
}

/**
 * Quarter-resolution two-stage separable Gaussian horizontal anamorphic streak pass.
 * Filters strictly by HDR luminance so narrow saturated red beacons never spawn streaks,
 * while blinding sun core, Mach diamonds & white-gold sparks smear into a continuous
 * satin Panavision flare with zero discrete ghost dots.
 */
class AnamorphicStreakPass extends Pass {
  private readonly rtA: THREE.WebGLRenderTarget;
  private readonly rtB: THREE.WebGLRenderTarget;
  private readonly extractMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  public boost = 0;

  constructor(width: number, height: number, threshold: number, strength: number) {
    super();
    this.needsSwap = true;
    const rw = Math.max(1, Math.floor(width * 0.25));
    const rh = Math.max(1, Math.floor(height * 0.25));
    const rtOpts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.rtA = new THREE.WebGLRenderTarget(rw, rh, rtOpts);
    this.rtB = new THREE.WebGLRenderTarget(rw, rh, rtOpts);

    const vtx = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    this.extractMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uTexel: { value: new THREE.Vector2(1 / Math.max(1, width), 1 / Math.max(1, height)) },
        uThreshold: { value: threshold },
      },
      vertexShader: vtx,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        uniform float uThreshold;
        varying vec2 vUv;

        vec3 sampleSoft(vec2 uv) {
          vec3 s = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
          float luma = dot(s, vec3(0.2126, 0.7152, 0.0722));
          float m = smoothstep(uThreshold, uThreshold + 1.4, luma);
          float cap = min(luma, 4.0) / max(luma, 0.001);
          return s * (cap * m);
        }

        void main() {
          vec2 d = uTexel * 1.25;
          vec3 acc = sampleSoft(vUv + vec2(-d.x, -d.y));
          acc += sampleSoft(vUv + vec2( d.x, -d.y));
          acc += sampleSoft(vUv + vec2(-d.x,  d.y));
          acc += sampleSoft(vUv + vec2( d.x,  d.y));
          gl_FragColor = vec4(acc * 0.25, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uStepX: { value: 1.0 / rw },
      },
      vertexShader: vtx,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float uStepX;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tDiffuse, vUv).rgb * 0.227027;
          c += texture2D(tDiffuse, clamp(vUv + vec2(uStepX * 1.3846, 0.0), 0.001, 0.999)).rgb * 0.316216;
          c += texture2D(tDiffuse, clamp(vUv - vec2(uStepX * 1.3846, 0.0), 0.001, 0.999)).rgb * 0.316216;
          c += texture2D(tDiffuse, clamp(vUv + vec2(uStepX * 3.2308, 0.0), 0.001, 0.999)).rgb * 0.070270;
          c += texture2D(tDiffuse, clamp(vUv - vec2(uStepX * 3.2308, 0.0), 0.001, 0.999)).rgb * 0.070270;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tStreak: { value: this.rtA.texture },
        uStrength: { value: strength },
        uBoost: { value: 0.0 },
      },
      vertexShader: vtx,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tStreak;
        uniform float uStrength;
        uniform float uBoost;
        varying vec2 vUv;
        void main() {
          vec3 base = texture2D(tDiffuse, vUv).rgb;
          vec3 streak = texture2D(tStreak, vUv).rgb;
          // Shift cinema Panavision flare from warm Apollo amber-gold -> electric plasma cyan during overdrive nitro!
          vec3 warmTint = vec3(1.12, 0.94, 0.72);
          vec3 plasmaTint = vec3(0.55, 1.18, 1.55);
          vec3 tint = mix(warmTint, plasmaTint, clamp(uBoost * 0.85, 0.0, 1.0));
          float gain = uStrength * (1.28 + uBoost * 1.15);
          gl_FragColor = vec4(base + streak * tint * gain, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.quad = new FullScreenQuad(this.extractMat);
  }

  public override setSize(width: number, height: number): void {
    const rw = Math.max(1, Math.floor(width * 0.25));
    const rh = Math.max(1, Math.floor(height * 0.25));
    this.rtA.setSize(rw, rh);
    this.rtB.setSize(rw, rh);
    this.extractMat.uniforms.uTexel.value.set(1 / Math.max(1, width), 1 / Math.max(1, height));
    this.blurMat.uniforms.uStepX.value = 1 / rw;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const rw = Math.max(1, this.rtA.width);

    this.extractMat.uniforms.tDiffuse.value = readBuffer.texture;
    this.quad.material = this.extractMat;
    renderer.setRenderTarget(this.rtA);
    this.quad.render(renderer);

    this.blurMat.uniforms.tDiffuse.value = this.rtA.texture;
    this.blurMat.uniforms.uStepX.value = 1.75 / rw;
    this.quad.material = this.blurMat;
    renderer.setRenderTarget(this.rtB);
    this.quad.render(renderer);

    // Wide horizon-spanning Panavision flare pass in just 2 separable blurs (33% fewer passes!)
    this.blurMat.uniforms.tDiffuse.value = this.rtB.texture;
    this.blurMat.uniforms.uStepX.value = 4.6 / rw;
    renderer.setRenderTarget(this.rtA);
    this.quad.render(renderer);

    this.compositeMat.uniforms.tDiffuse.value = readBuffer.texture;
    this.compositeMat.uniforms.tStreak.value = this.rtA.texture;
    this.compositeMat.uniforms.uBoost.value = this.boost;
    this.quad.material = this.compositeMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  public getWarmupMaterials(): THREE.Material[] {
    return [this.extractMat, this.blurMat, this.compositeMat];
  }

  public override dispose(): void {
    this.rtA.dispose();
    this.rtB.dispose();
    this.extractMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
  }
}

const HALTON_2_3: ReadonlyArray<readonly [number, number]> = [
  [0.5 - 0.5, 0.333333 - 0.5],
  [0.25 - 0.5, 0.666667 - 0.5],
  [0.75 - 0.5, 0.111111 - 0.5],
  [0.125 - 0.5, 0.444444 - 0.5],
  [0.625 - 0.5, 0.777778 - 0.5],
  [0.375 - 0.5, 0.222222 - 0.5],
  [0.875 - 0.5, 0.555556 - 0.5],
  [0.0625 - 0.5, 0.888889 - 0.5],
];

/**
 * Lightweight zero-velocity-buffer Temporal Anti-Aliasing (TAA) pass operating in linear HDR
 * right before OutputPass. Uses YCoCg 3x3 neighborhood color clamping + camera-cut / resize
 * history invalidation so moving edges stabilize crisply without ghosting smears.
 * Allocates its HalfFloat history target lazily so `smooth` / disabled presets pay zero VRAM.
 */
class TemporalAAPass extends Pass {
  private historyRT: THREE.WebGLRenderTarget | null = null;
  private width: number;
  private height: number;
  private readonly resolveMat: THREE.ShaderMaterial;
  private readonly copyMat: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private historyValid = false;
  private haltonIdx = 0;
  private savedProj0 = 0;
  private savedProj5 = 0;
  private savedProj8 = 0;
  private savedProj9 = 0;
  private jitterApplied = false;
  public feedback = 0.82;

  constructor(width: number, height: number) {
    super();
    this.needsSwap = true;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);

    const vtx = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    this.resolveMat = new THREE.ShaderMaterial({
      uniforms: {
        tCurrent: { value: null },
        tHistory: { value: null },
        uTexel: { value: new THREE.Vector2(1 / this.width, 1 / this.height) },
        uFeedback: { value: 0.82 },
        uHistoryValid: { value: 0.0 },
      },
      vertexShader: vtx,
      fragmentShader: `
        uniform sampler2D tCurrent;
        uniform sampler2D tHistory;
        uniform vec2 uTexel;
        uniform float uFeedback;
        uniform float uHistoryValid;
        varying vec2 vUv;

        vec3 rgbToYCoCg(vec3 c) {
          float y = dot(c, vec3(0.25, 0.5, 0.25));
          float co = dot(c, vec3(0.5, 0.0, -0.5));
          float cg = dot(c, vec3(-0.25, 0.5, -0.25));
          return vec3(y, co, cg);
        }

        vec3 yCoCgToRgb(vec3 c) {
          float t = c.x - c.z;
          return max(vec3(0.0), vec3(t + c.y, c.x + c.z, t - c.y));
        }

        void main() {
          vec3 curr = texture2D(tCurrent, vUv).rgb;
          if (uHistoryValid < 0.5) {
            gl_FragColor = vec4(curr, 1.0);
            return;
          }
          vec3 hist = texture2D(tHistory, vUv).rgb;

          // 3x3 cross+corner YCoCg neighborhood min/max clamp eliminates ghosting trails!
          vec3 c0 = rgbToYCoCg(curr);
          vec3 nMin = c0;
          vec3 nMax = c0;
          vec2 offs[4];
          offs[0] = vec2( uTexel.x, 0.0);
          offs[1] = vec2(-uTexel.x, 0.0);
          offs[2] = vec2(0.0,  uTexel.y);
          offs[3] = vec2(0.0, -uTexel.y);
          for (int i = 0; i < 4; i++) {
            vec3 s = rgbToYCoCg(texture2D(tCurrent, clamp(vUv + offs[i], 0.001, 0.999)).rgb);
            nMin = min(nMin, s);
            nMax = max(nMax, s);
          }
          vec3 hY = clamp(rgbToYCoCg(hist), nMin, nMax);
          vec3 clampedHist = yCoCgToRgb(hY);

          // Automatically dial back history weight when luminance changes rapidly (motion edges / flashes)
          float currL = c0.x;
          float histL = rgbToYCoCg(hist).x;
          float diff = abs(currL - histL) / max(0.05, max(currL, histL));
          float adaptiveFb = uFeedback * (1.0 - smoothstep(0.08, 0.45, diff) * 0.72);
          gl_FragColor = vec4(mix(curr, clampedHist, adaptiveFb), 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.copyMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
      },
      vertexShader: vtx,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        varying vec2 vUv;
        void main() {
          gl_FragColor = texture2D(tDiffuse, vUv);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.quad = new FullScreenQuad(this.resolveMat);
  }

  public applyJitter(camera: THREE.Camera): void {
    if (!this.enabled || !(camera instanceof THREE.PerspectiveCamera)) return;
    const e = camera.projectionMatrix.elements;
    this.savedProj0 = e[0];
    this.savedProj5 = e[5];
    this.savedProj8 = e[8];
    this.savedProj9 = e[9];
    const [jx, jy] = HALTON_2_3[this.haltonIdx];
    this.haltonIdx = (this.haltonIdx + 1) & 7;
    e[8] += (jx * 2.0) / Math.max(1, this.width);
    e[9] += (jy * 2.0) / Math.max(1, this.height);
    this.jitterApplied = true;
  }

  public restoreJitter(camera: THREE.Camera): void {
    if (!this.jitterApplied || !(camera instanceof THREE.PerspectiveCamera)) return;
    const e = camera.projectionMatrix.elements;
    e[0] = this.savedProj0;
    e[5] = this.savedProj5;
    e[8] = this.savedProj8;
    e[9] = this.savedProj9;
    this.jitterApplied = false;
  }

  public resetHistory(): void {
    this.historyValid = false;
  }

  private ensureHistory(): THREE.WebGLRenderTarget {
    if (!this.historyRT) {
      this.historyRT = new THREE.WebGLRenderTarget(this.width, this.height, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
      });
      this.historyValid = false;
    }
    return this.historyRT;
  }

  public override setSize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.resolveMat.uniforms.uTexel.value.set(1 / w, 1 / h);
    if (this.historyRT) {
      this.historyRT.setSize(w, h);
    }
    this.historyValid = false;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const histRT = this.ensureHistory();
    this.resolveMat.uniforms.tCurrent.value = readBuffer.texture;
    this.resolveMat.uniforms.tHistory.value = histRT.texture;
    this.resolveMat.uniforms.uFeedback.value = this.feedback;
    this.resolveMat.uniforms.uHistoryValid.value = this.historyValid ? 1.0 : 0.0;

    this.quad.material = this.resolveMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);

    if (!this.renderToScreen) {
      this.copyMat.uniforms.tDiffuse.value = writeBuffer.texture;
      this.quad.material = this.copyMat;
      renderer.setRenderTarget(histRT);
      this.quad.render(renderer);
      this.historyValid = true;
    }
  }

  public override dispose(): void {
    this.historyRT?.dispose();
    this.historyRT = null;
    this.resolveMat.dispose();
    this.copyMat.dispose();
  }
}

export interface CinematicPostPipeline {
  composer: EffectComposer;
  update: (params: {
    time: number;
    blurStrength: number;
    boostFactor: number;
    impactFlash: number;
    aoStrength?: number;
    heatStrength?: number;
    heatSources?: Float32Array;
    heatSourceCount?: number;
    horizonY?: number;
    bloomEnabled?: boolean;
    bloomStrength?: number;
    anamorphicEnabled?: boolean;
    chromaticAberrationEnabled?: boolean;
    filmGrainEnabled?: boolean;
    vignetteEnabled?: boolean;
    colorGradingEnabled?: boolean;
    contrast?: number;
    gradeProfile?: 'wasteland' | 'mdx' | 'frontier';
    energyPulse?: number;
    taaEnabled?: boolean;
    taaReset?: boolean;
  }) => void;
  renderFrame: (camera?: THREE.Camera) => void;
  setSize: (width: number, height: number) => void;
  setPixelRatio: (ratio: number) => void;
  warmupAsync: (renderer: THREE.WebGLRenderer, signal?: AbortSignal) => Promise<void>;
  dispose: () => void;
}

export function createCinematicPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  width: number,
  height: number,
  isSoftwareGl: boolean,
  isIntegratedGpu = false
): CinematicPostPipeline {
  const skipAo = isSoftwareGl || isIntegratedGpu;
  const initialPr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  let currentRatio = initialPr;
  let cssW = Math.max(1, width);
  let cssH = Math.max(1, height);
  const initPW = Math.max(1, Math.floor(width * initialPr));
  const initPH = Math.max(1, Math.floor(height * initialPr));

  const baseRT = new THREE.WebGLRenderTarget(initPW, initPH, {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    stencilBuffer: false,
  });
  const composer = new EffectComposer(renderer, baseRT);
  composer.setPixelRatio(initialPr);
  composer.setSize(width, height);

  const ensureDepthTextures = (pw: number, ph: number) => {
    if (skipAo) return;
    const dw = Math.max(1, pw);
    const dh = Math.max(1, ph);
    const dt1 = composer.renderTarget1.depthTexture;
    if (dt1 && dt1.image.width === dw && dt1.image.height === dh) return;
    dt1?.dispose();
    composer.renderTarget2.depthTexture?.dispose();
    const makeDt = () => {
      const dt = new THREE.DepthTexture(dw, dh, THREE.UnsignedIntType);
      dt.minFilter = THREE.NearestFilter;
      dt.magFilter = THREE.NearestFilter;
      return dt;
    };
    composer.renderTarget1.depthTexture = makeDt();
    composer.renderTarget2.depthTexture = makeDt();
  };
  ensureDepthTextures(composer.readBuffer.width, composer.readBuffer.height);

  // 1. Base linear HDR render pass (writes scene color + hardware DepthTexture in one pass)
  composer.addPass(new RenderPass(scene, camera));

  // 2. Single-pass half-res depth-aware Micro-Contact AO (discrete WebGL2 only; skipped on integrated/software GPUs)
  const microAoPass = new MicroContactAOPass(camera, composer.readBuffer.width, composer.readBuffer.height);
  microAoPass.enabled = !skipAo;
  microAoPass.strength = skipAo ? 0 : POST_PROCESS_DEFAULTS.aoStrength;
  composer.addPass(microAoPass);

  // 3. Crisp quarter-res high-threshold HDR bloom
  const bloomScale = 0.25;
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(
      Math.max(1, Math.floor(width * bloomScale)),
      Math.max(1, Math.floor(height * bloomScale))
    ),
    POST_PROCESS_DEFAULTS.bloomStrength,
    POST_PROCESS_DEFAULTS.bloomRadius,
    POST_PROCESS_DEFAULTS.bloomThreshold
  );
  composer.addPass(bloomPass);

  // 4. Quarter-res horizontal Panavision anamorphic streak flare (enabled whenever user requests it!)
  const anamorphicPass = new AnamorphicStreakPass(
    composer.readBuffer.width,
    composer.readBuffer.height,
    POST_PROCESS_DEFAULTS.anamorphicThreshold,
    isSoftwareGl
      ? POST_PROCESS_DEFAULTS.anamorphicStrength * 0.68
      : POST_PROCESS_DEFAULTS.anamorphicStrength
  );
  composer.addPass(anamorphicPass);

  // 5. Linear-space radial boost speed blur + micro-lens impact shockwave + localized heat-haze refraction
  const heatVecs = [
    new THREE.Vector4(0.5, 0.5, 0.0, 0.0),
    new THREE.Vector4(0.5, 0.5, 0.0, 0.0),
    new THREE.Vector4(0.5, 0.5, 0.0, 0.0),
    new THREE.Vector4(0.5, 0.5, 0.0, 0.0),
  ];
  const motionHeatShockShader = {
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0.0 },
      uStrength: { value: 0.0 },
      uImpact: { value: 0.0 },
      uHeat: { value: 0.0 },
      uHeatCount: { value: 0 },
      uHeatSources: { value: heatVecs },
      uHorizonY: { value: 0.48 },
      uResolution: { value: new THREE.Vector2(width, height) },
      uCenter: { value: new THREE.Vector2(0.5, 0.54) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform float uStrength;
      uniform float uImpact;
      uniform float uHeat;
      uniform int uHeatCount;
      uniform vec4 uHeatSources[4];
      uniform float uHorizonY;
      uniform vec2 uResolution;
      uniform vec2 uCenter;
      varying vec2 vUv;
      void main() {
        if (uStrength < 0.006 && uImpact < 0.015 && uHeat < 0.005) {
          gl_FragColor = texture2D(tDiffuse, vUv);
          return;
        }

        vec2 uv = vUv;
        float aspect = uResolution.x / max(1.0, uResolution.y);

        // Localized exhaust/afterburner heat-haze plumes + subtle distant horizon solar mirage
        if (uHeat >= 0.005) {
          vec2 heatOff = vec2(0.0);

          // Restrained horizon mirage band (keeps crater peaks razor crisp)
          float hd = (vUv.y - uHorizonY) / 0.046;
          float hBand = exp(-hd * hd);
          if (hBand > 0.02) {
            float mWave = sin(vUv.x * 78.0 + uTime * 5.8) * cos(vUv.y * 120.0 - uTime * 4.2);
            heatOff.x += mWave * hBand * 0.00095 * uHeat;
            heatOff.y += sin(vUv.x * 54.0 - uTime * 4.6) * hBand * 0.00055 * uHeat;
          }

          // Up to 4 live screen-space heat plumes (afterburners & hot zoomie pipes)
          for (int i = 0; i < 4; i++) {
            if (i >= uHeatCount) break;
            vec4 src = uHeatSources[i];
            if (src.z <= 0.002 || src.w <= 0.005) continue;
            vec2 rel = (vUv - src.xy) * vec2(aspect, 1.0);
            float rise = clamp((rel.y + src.z * 0.25) / max(0.02, src.z * 1.45), 0.0, 1.0);
            float wScale = mix(0.62, 1.28, rise);
            vec2 q = vec2(
              rel.x / max(0.001, src.z * 0.68 * wScale),
              (rel.y - src.z * 0.26) / max(0.001, src.z * 0.94)
            );
            float env = exp(-dot(q, q) * 1.85);
            if (env > 0.02) {
              float t = uTime * 19.0 + float(i) * 2.1;
              float rx = sin(vUv.y * 92.0 - t + sin(vUv.x * 46.0 + uTime * 6.5) * 1.4);
              float ry = cos(vUv.x * 84.0 + uTime * 9.0 - vUv.y * 62.0);
              float amp = env * src.w * uHeat * 0.0014;
              heatOff += vec2(rx / aspect, ry * 0.45) * amp;
            }
          }
          uv = clamp(uv + heatOff, 0.001, 0.999);
        }

        // Micro-lens radial shockwave distortion pulsing outward on hard landings & metal shunts
        if (uImpact >= 0.015) {
          vec2 dA = (uv - uCenter) * vec2(aspect, 1.0);
          float distA = length(dA);
          float progress = clamp(1.0 - uImpact, 0.0, 1.0);
          float ringRadius = mix(0.06, 0.94, progress);
          float rd = (distA - ringRadius) / 0.105;
          float env = exp(-rd * rd);
          float wave = sin((distA - ringRadius) * 42.0);
          float amp = wave * env * 0.0042 * smoothstep(0.08, 0.55, uImpact) * uImpact;
          vec2 dirA = dA / max(distA, 0.0001);
          uv = clamp(uv + vec2(dirA.x / aspect, dirA.y) * amp, 0.001, 0.999);
        }

        if (uStrength < 0.006) {
          gl_FragColor = texture2D(tDiffuse, uv);
          return;
        }

        vec2 dir = uv - uCenter;
        float dist = length(dir);
        float edgeMask = smoothstep(0.50, 0.96, dist);
        vec2 stepVec = dir * (uStrength * edgeMask * 0.0068);
        vec4 acc = texture2D(tDiffuse, uv) * 0.20;
        acc += texture2D(tDiffuse, clamp(uv - stepVec * 0.24, 0.001, 0.999)) * 0.17;
        acc += texture2D(tDiffuse, clamp(uv - stepVec * 0.52, 0.001, 0.999)) * 0.15;
        acc += texture2D(tDiffuse, clamp(uv - stepVec * 0.84, 0.001, 0.999)) * 0.13;
        acc += texture2D(tDiffuse, clamp(uv - stepVec * 1.20, 0.001, 0.999)) * 0.11;
        acc += texture2D(tDiffuse, clamp(uv - stepVec * 1.60, 0.001, 0.999)) * 0.09;
        acc += texture2D(tDiffuse, clamp(uv - stepVec * 2.02, 0.001, 0.999)) * 0.08;
        acc += texture2D(tDiffuse, clamp(uv - stepVec * 2.48, 0.001, 0.999)) * 0.07;
        gl_FragColor = acc;
      }
    `,
  };
  const motionHeatShockPass = new ShaderPass(motionHeatShockShader);
  composer.addPass(motionHeatShockPass);

  // 5b. Lightweight linear-HDR Temporal Anti-Aliasing (lazy HalfFloat history RT, disabled on smooth/iGPU!)
  const taaPass = new TemporalAAPass(composer.readBuffer.width, composer.readBuffer.height);
  taaPass.enabled = false;
  composer.addPass(taaPass);

  // 6. Single ACES Filmic tone mapping + linear -> sRGB display space (zero double-tonemapping)
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // 7. Final display-space film optics & synced Obsidian / Bone / Rust / Cadmium grade
  const gradeShader = {
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0.0 },
      uResolution: { value: new THREE.Vector2(width, height) },
      uChroma: { value: POST_PROCESS_DEFAULTS.chromaticAberration },
      uBoost: { value: 0.0 },
      uVignette: { value: POST_PROCESS_DEFAULTS.vignetteStrength },
      uGrain: { value: POST_PROCESS_DEFAULTS.grainStrength },
      uContrast: { value: POST_PROCESS_DEFAULTS.contrast },
      uSharpness: { value: POST_PROCESS_DEFAULTS.sharpness },
      uGradeMix: { value: 1.0 },
      uMdxMix: { value: 0.0 },
      uImpact: { value: 0.0 },
      uEnergyPulse: { value: 0.0 },
      uObsidian: {
        value: new THREE.Color(
          WASTELAND_PALETTE_RGB.obsidian.r,
          WASTELAND_PALETTE_RGB.obsidian.g,
          WASTELAND_PALETTE_RGB.obsidian.b
        ),
      },
      uBone: {
        value: new THREE.Color(
          WASTELAND_PALETTE_RGB.bone.r,
          WASTELAND_PALETTE_RGB.bone.g,
          WASTELAND_PALETTE_RGB.bone.b
        ),
      },
      uRust: {
        value: new THREE.Color(
          WASTELAND_PALETTE_RGB.rust.r,
          WASTELAND_PALETTE_RGB.rust.g,
          WASTELAND_PALETTE_RGB.rust.b
        ),
      },
      uCadmium: {
        value: new THREE.Color(
          WASTELAND_PALETTE_RGB.cadmium.r,
          WASTELAND_PALETTE_RGB.cadmium.g,
          WASTELAND_PALETTE_RGB.cadmium.b
        ),
      },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform vec2 uResolution;
      uniform float uChroma;
      uniform float uBoost;
      uniform float uVignette;
      uniform float uGrain;
      uniform float uContrast;
      uniform float uSharpness;
      uniform float uGradeMix;
      uniform float uMdxMix;
      uniform float uImpact;
      uniform float uEnergyPulse;
      uniform vec3 uObsidian;
      uniform vec3 uBone;
      uniform vec3 uRust;
      uniform vec3 uCadmium;
      varying vec2 vUv;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        vec2 centered = vUv - 0.5;
        float aspect = uResolution.x / max(1.0, uResolution.y);
        vec2 vigCoord = vec2(centered.x * aspect * 0.78, centered.y * 1.02);
        float r2 = dot(centered, centered);

        float breathe = 1.0 + uBoost * 0.14 * sin(uTime * 12.5);
        vec2 caOffset = centered * (uChroma * breathe * (0.30 + 3.6 * r2) * (1.0 + uImpact * 0.55 + uEnergyPulse * 0.85));
        float rCh = texture2D(tDiffuse, clamp(vUv + caOffset, 0.001, 0.999)).r;
        float gCh = texture2D(tDiffuse, vUv).g;
        float bCh = texture2D(tDiffuse, clamp(vUv - caOffset, 0.001, 0.999)).b;
        vec3 rawCol = clamp(vec3(rCh, gCh, bCh), 0.0, 1.0);
        // Zero-cost 5-tap FidelityFX-style Contrast-Adaptive Sharpening (zero star ringing)
        if (uSharpness > 0.01) {
          vec2 px = 1.0 / max(uResolution, vec2(1.0));
          vec3 cN = texture2D(tDiffuse, clamp(vUv + vec2(0.0, px.y), 0.001, 0.999)).rgb;
          vec3 cS = texture2D(tDiffuse, clamp(vUv - vec2(0.0, px.y), 0.001, 0.999)).rgb;
          vec3 cE = texture2D(tDiffuse, clamp(vUv + vec2(px.x, 0.0), 0.001, 0.999)).rgb;
          vec3 cW = texture2D(tDiffuse, clamp(vUv - vec2(px.x, 0.0), 0.001, 0.999)).rgb;
          vec3 mn = min(rawCol, min(min(cN, cS), min(cE, cW)));
          vec3 mx = max(rawCol, max(max(cN, cS), max(cE, cW)));
          vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.001)), 0.0, 1.0));
          float kPeak = mix(-0.125, -0.19, clamp(uSharpness, 0.0, 1.0));
          vec3 w = amp * kPeak * uSharpness;
          rawCol = clamp((rawCol + (cN + cS + cE + cW) * w) / (1.0 + 4.0 * w), 0.0, 1.0);
        }
        vec3 col = rawCol;

        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float maxC = max(col.r, max(col.g, col.b));
        float minC = min(col.r, min(col.g, col.b));
        float chroma = maxC - minC;

        float blueProtect = smoothstep(0.05, 0.22, col.b - max(col.r, col.g * 0.92));
        float nonBlack = smoothstep(0.01, 0.14, luma);

        if (uGradeMix > 0.005) {
          // 1. Obsidian shadow anchor (#0D0A08)
          float shadowMask = (1.0 - smoothstep(0.08, 0.34, luma)) * nonBlack;
          col.r = mix(col.r, col.r * 0.86 + uObsidian.r * 0.24, shadowMask * 0.38);
          col.g = mix(col.g, col.g * 0.84 + uObsidian.g * 0.24, shadowMask * 0.38);
          col.b = mix(col.b, col.b * 0.82 + uObsidian.b * 0.24, shadowMask * (0.38 * (1.0 - blueProtect * 0.82)));

          // 2. Sculpted Rust midtone warmth (#C75B21)
          float midMask = smoothstep(0.12, 0.42, luma) * (1.0 - smoothstep(0.55, 0.88, luma)) * (1.0 - blueProtect * 0.85);
          col.r = mix(col.r, col.r * 1.11 + uRust.r * 0.036, midMask * 0.68);
          col.g = mix(col.g, col.g * 0.992 + uRust.g * 0.018, midMask * 0.68);
          col.b = mix(col.b, col.b * 0.905 + uRust.b * 0.008, midMask * 0.68);

          // 3. Bone Dust highlight roll-off (#EFE6D4)
          float hiMask = smoothstep(0.58, 0.96, luma) * (1.0 - blueProtect * 0.92);
          col.r = mix(col.r, mix(col.r, uBone.r, 0.18), hiMask * 0.7);
          col.g = mix(col.g, mix(col.g, uBone.g, 0.18), hiMask * 0.7);
          col.b = mix(col.b, mix(col.b, uBone.b, 0.14), hiMask * 0.7);

          // 4. Vivid Sapphire Earth clarity lift
          if (blueProtect > 0.001) {
            float bp = blueProtect * 0.12;
            col.r = mix(col.r, col.r * 0.88, bp);
            col.g = mix(col.g, col.g * 0.99, bp);
            col.b = mix(col.b, min(1.0, col.b * 1.07), bp);
          }

          // 5. Selective Cadmium Yellow accent lift (#F2C200)
          float yellowSelect =
            smoothstep(0.18, 0.55, chroma) *
            smoothstep(0.05, 0.35, col.r - col.b) *
            smoothstep(0.04, 0.28, col.g - col.b) *
            smoothstep(-0.08, 0.22, col.r - col.g * 0.82);
          if (yellowSelect > 0.001) {
            float push = yellowSelect * 0.3;
            col.r = mix(col.r, max(col.r, uCadmium.r * min(1.06, luma + 0.24)), push);
            col.g = mix(col.g, max(col.g, uCadmium.g * min(1.05, luma + 0.21)), push);
            col.b = mix(col.b, col.b * 0.78, push);
          }

          col = mix(rawCol, col, uGradeMix);
        }

        // Dedicated MDX warm desert film balance: soft highlight cream roll-off,
        // rich rust-umber shadows, red-flag pop, zero neon/purple, cool water protected!
        if (uMdxMix > 0.005) {
          vec3 mCol = rawCol;
          float mLuma = dot(mCol, vec3(0.2126, 0.7152, 0.0722));
          // Protect cool blue-green water crossing reflection & pale muted zenith sky
          float coolProtect = smoothstep(0.03, 0.16, max(mCol.b, mCol.g * 0.94) - mCol.r);
          // Protect incandescent flag red so backlit lanterns stay crisp vermilion-red
          float redProtect = smoothstep(0.18, 0.45, mCol.r - max(mCol.g * 1.15, mCol.b * 1.25));

          // Ground deep shadows toward rich burnt umber (never purple or muddy grey)
          float sMask = 1.0 - smoothstep(0.06, 0.34, mLuma);
          mCol = mix(mCol, mCol * vec3(0.95, 0.84, 0.72), sMask * 0.42 * (1.0 - coolProtect));

          // Warm golden-sand midtone cohesion
          float mMask = smoothstep(0.14, 0.44, mLuma) * (1.0 - smoothstep(0.58, 0.88, mLuma)) * (1.0 - coolProtect * 0.92) * (1.0 - redProtect * 0.72);
          mCol = mix(mCol, mCol * vec3(1.06, 0.97, 0.85), mMask * 0.58);

          // Film-like highlight shoulder roll-off into warm cream (prevents harsh blown-out white!)
          float hiKnee = smoothstep(0.62, 1.0, mLuma);
          vec3 creamRoll = mix(mCol, vec3(0.96, 0.88, 0.74), 0.24 * (1.0 - coolProtect * 0.75));
          mCol = mix(mCol, min(mCol, vec3(0.97, 0.93, 0.86)) * 0.72 + creamRoll * 0.28, hiKnee * 0.76);

          // Subtle cinematic punch on cool teal water reflection so it pulls the eye immediately
          mCol = mix(mCol, vec3(mCol.r * 0.90, mCol.g * 1.04, min(1.0, mCol.b * 1.08)), coolProtect * 0.28);

          col = mix(col, mCol, uMdxMix);
        }

        // 6. Gentle filmic contrast S-curve
        float cAmt = 1.0 + (uContrast - 1.0) * nonBlack;
        col = clamp((col - 0.5) * cAmt + 0.5, 0.0, 1.0);

        // 7. Optical elliptical vignette anchored in Obsidian (#0D0A08) + subtle electric overdrive edge pulse
        if (uVignette > 0.001) {
          float vigDist = length(vigCoord);
          float vig = smoothstep(0.46, 1.18, vigDist) * uVignette;
          col = mix(col, uObsidian * 0.42, vig);
          float edgeEnergy = smoothstep(0.56, 1.16, vigDist) * clamp(uBoost * 0.22 + uEnergyPulse * 0.34, 0.0, 0.42);
          if (edgeEnergy > 0.002) {
            vec3 energyCol = mix(vec3(0.08, 0.56, 1.0), vec3(1.0, 0.72, 0.18), uEnergyPulse * 0.45);
            col += energyCol * edgeEnergy * 0.34;
          }
        }

        // 8. Animated dual-scale silver-halide film grain
        if (uGrain > 0.001) {
          float grainSeed = fract(uTime * 19.7);
          float fineN = hash12(gl_FragCoord.xy + vec2(grainSeed * 437.0, grainSeed * 919.0)) - 0.5;
          float clumpN = hash12(floor(gl_FragCoord.xy * 0.5) + vec2(grainSeed * 723.0, grainSeed * 251.0)) - 0.5;
          float silver = fineN * 0.72 + clumpN * 0.28;
          float grainMask = smoothstep(0.02, 0.18, luma) * (1.0 - smoothstep(0.84, 1.0, luma) * 0.72);
          col += silver * (uGrain * (0.3 + 0.7 * grainMask));
        }

        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }
    `,
  };
  const gradePass = new ShaderPass(gradeShader);
  composer.addPass(gradePass);

  return {
    composer,
    update({
      time,
      blurStrength,
      boostFactor,
      impactFlash,
      aoStrength,
      heatStrength = 0,
      heatSources,
      heatSourceCount = 0,
      horizonY = 0.48,
      bloomEnabled = true,
      bloomStrength = POST_PROCESS_DEFAULTS.bloomStrength,
      anamorphicEnabled = true,
      chromaticAberrationEnabled = true,
      filmGrainEnabled = true,
      vignetteEnabled = true,
      colorGradingEnabled = true,
      contrast = POST_PROCESS_DEFAULTS.contrast,
      gradeProfile = 'wasteland',
      energyPulse = 0,
      taaEnabled = false,
      taaReset = false,
    }) {
      const allowTaa = !skipAo && taaEnabled;
      taaPass.enabled = allowTaa;
      if (taaReset || !allowTaa) {
        taaPass.resetHistory();
      }
      const targetAo = skipAo ? 0 : (aoStrength ?? POST_PROCESS_DEFAULTS.aoStrength);
      microAoPass.strength = targetAo;
      microAoPass.enabled = !skipAo && targetAo > 0.01;

      bloomPass.enabled = bloomEnabled && bloomStrength > 0.005;
      bloomPass.strength = bloomEnabled ? Math.max(0, bloomStrength) : 0;

      anamorphicPass.enabled = anamorphicEnabled;
      anamorphicPass.boost = boostFactor;

      const needsMotionHeat =
        blurStrength >= 0.006 || impactFlash >= 0.015 || heatStrength >= 0.005;
      motionHeatShockPass.enabled = needsMotionHeat;
      motionHeatShockPass.uniforms.uTime.value = time;
      motionHeatShockPass.uniforms.uStrength.value = blurStrength;
      motionHeatShockPass.uniforms.uImpact.value = impactFlash;
      motionHeatShockPass.uniforms.uHeat.value = heatStrength;
      motionHeatShockPass.uniforms.uHorizonY.value = Math.max(0.15, Math.min(0.85, horizonY));
      const count = heatSources ? Math.min(4, Math.max(0, heatSourceCount)) : 0;
      motionHeatShockPass.uniforms.uHeatCount.value = count;
      if (heatSources) {
        for (let i = 0; i < count; i++) {
          const base = i * 4;
          heatVecs[i].set(
            heatSources[base] ?? 0.5,
            heatSources[base + 1] ?? 0.5,
            heatSources[base + 2] ?? 0,
            heatSources[base + 3] ?? 0
          );
        }
      }

      gradePass.uniforms.uTime.value = time;
      gradePass.uniforms.uBoost.value = boostFactor;
      gradePass.uniforms.uChroma.value = chromaticAberrationEnabled
        ? POST_PROCESS_DEFAULTS.chromaticAberration +
          boostFactor * POST_PROCESS_DEFAULTS.chromaticBoostBonus
        : 0;
      gradePass.uniforms.uGrain.value = filmGrainEnabled ? POST_PROCESS_DEFAULTS.grainStrength : 0;
      gradePass.uniforms.uVignette.value = vignetteEnabled ? POST_PROCESS_DEFAULTS.vignetteStrength : 0;
      const isMdx = gradeProfile === 'mdx' || gradeProfile === 'frontier';
      gradePass.uniforms.uGradeMix.value = colorGradingEnabled && !isMdx ? 1.0 : 0.0;
      gradePass.uniforms.uMdxMix.value = colorGradingEnabled && isMdx ? 1.0 : 0.0;
      gradePass.uniforms.uContrast.value = contrast;
      gradePass.uniforms.uImpact.value = impactFlash;
      gradePass.uniforms.uEnergyPulse.value = energyPulse;
    },
    renderFrame(cam) {
      if (cam && taaPass.enabled) {
        taaPass.applyJitter(cam);
        try {
          composer.render();
        } finally {
          taaPass.restoreJitter(cam);
        }
      } else {
        composer.render();
      }
    },
    setSize(w, h) {
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      composer.setSize(cssW, cssH);
      const pw = Math.max(1, composer.readBuffer.width);
      const ph = Math.max(1, composer.readBuffer.height);
      ensureDepthTextures(pw, ph);
      microAoPass.setSize(pw, ph);
      anamorphicPass.setSize(pw, ph);
      taaPass.setSize(pw, ph);
      bloomPass.setSize(
        Math.max(1, Math.floor(cssW * bloomScale)),
        Math.max(1, Math.floor(cssH * bloomScale))
      );
      motionHeatShockPass.uniforms.uResolution.value.set(cssW, cssH);
      gradePass.uniforms.uResolution.value.set(cssW, cssH);
    },
    setPixelRatio(ratio: number) {
      if (Math.abs(currentRatio - ratio) < 0.001) return;
      currentRatio = ratio;
      composer.setPixelRatio(ratio);
      const pw = Math.max(1, composer.readBuffer.width);
      const ph = Math.max(1, composer.readBuffer.height);
      ensureDepthTextures(pw, ph);
      microAoPass.setSize(pw, ph);
      anamorphicPass.setSize(pw, ph);
      taaPass.setSize(pw, ph);
      bloomPass.setSize(
        Math.max(1, Math.floor(cssW * bloomScale)),
        Math.max(1, Math.floor(cssH * bloomScale))
      );
      motionHeatShockPass.uniforms.uResolution.value.set(cssW, cssH);
      gradePass.uniforms.uResolution.value.set(cssW, cssH);
    },
    async warmupAsync(renderer: THREE.WebGLRenderer, signal?: AbortSignal) {
      const r = renderer as THREE.WebGLRenderer & {
        compileAsync?: (obj: THREE.Object3D, cam: THREE.Camera) => Promise<unknown>;
      };
      if (typeof r.compileAsync !== 'function') return;
      const mats: THREE.Material[] = [
        ...microAoPass.getWarmupMaterials(),
        ...anamorphicPass.getWarmupMaterials(),
        bloomPass.materialHighPassFilter,
        ...bloomPass.separableBlurMaterials,
        bloomPass.compositeMaterial,
        motionHeatShockPass.material,
        outputPass.material,
        gradePass.material,
      ];
      const tri = new THREE.PlaneGeometry(2, 2);
      const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const mesh = new THREE.Mesh(tri, mats[0]);
      try {
        for (let i = 0; i < mats.length; i++) {
          if (signal?.aborted) return;
          mesh.material = mats[i];
          await r.compileAsync(mesh, orthoCam).catch(() => {});
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        // Share the warmedPrograms WeakSet & yield per program via macrotask
        await warmProgramUniformsInSlices(renderer, { signal });
      } finally {
        tri.dispose();
      }
    },
    dispose() {
      composer.renderTarget1.depthTexture?.dispose();
      composer.renderTarget2.depthTexture?.dispose();
      microAoPass.dispose();
      bloomPass.dispose();
      anamorphicPass.dispose();
      taaPass.dispose();
      motionHeatShockPass.material.dispose();
      outputPass.dispose();
      gradePass.material.dispose();
      composer.dispose();
    },
  };
}
