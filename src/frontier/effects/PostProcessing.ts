import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { type QualityPreset } from '../core/WorldConfig';

/**
 * Subtle restrained cinematic film finishing pass:
 * gentle edge vignette + minimal micro-contrast grade. No fake orange filter!
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.22 },
    uContrast: { value: 1.035 },
    uSaturation: { value: 1.02 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uContrast;
    uniform float uSaturation;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;
      // Subtle contrast curve around mid-grey without clipping desert highlights
      col = max(vec3(0.0), (col - 0.18) * uContrast + 0.18);
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      // Natural optical lens vignette
      vec2 d = (vUv - vec2(0.5)) * 1.414;
      float vig = 1.0 - smoothstep(0.58, 1.32, length(d)) * uVignette;
      col *= vig;
      gl_FragColor = vec4(col, tex.a);
    }
  `,
};

export class FrontierPostProcessing {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly gradePass: ShaderPass;
  private readonly smaaPass: SMAAPass;
  private enabled = true;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    preset: QualityPreset
  ) {
    this.renderer = renderer;
    const size = new THREE.Vector2();
    renderer.getSize(size);

    const rt = new THREE.WebGLRenderTarget(
      Math.max(1, size.x),
      Math.max(1, size.y),
      {
        type: THREE.HalfFloatType,
        samples: renderer.capabilities.isWebGL2 ? 2 : 0,
      }
    );
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));

    // Restrained bloom: high threshold so bright sun & flare glow naturally while sand stays crisp
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, size.x), Math.max(1, size.y)),
      0.16,
      0.38,
      1.35
    );
    this.composer.addPass(this.bloomPass);

    this.gradePass = new ShaderPass(GradeShader);
    this.composer.addPass(this.gradePass);

    // OutputPass applies ACESFilmic tone mapping + sRGB conversion cleanly once
    this.composer.addPass(new OutputPass());

    this.smaaPass = new SMAAPass();
    this.smaaPass.enabled = preset.smaaEnabled;
    this.composer.addPass(this.smaaPass);

    this.applyQuality(preset);
  }

  public applyQuality(preset: QualityPreset): void {
    this.enabled = preset.postProcessing;
    this.bloomPass.enabled = preset.bloomEnabled;
    this.smaaPass.enabled = preset.smaaEnabled;
  }

  public resize(width: number, height: number): void {
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(Math.max(1, width), Math.max(1, height));
    this.bloomPass.resolution.set(Math.max(1, width), Math.max(1, height));
  }

  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    if (!this.enabled) {
      this.renderer.render(scene, camera);
      return;
    }
    this.composer.render();
  }

  public dispose(): void {
    this.composer.dispose();
  }
}
