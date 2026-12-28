import * as THREE from 'three';
import { type QualityPreset } from './WorldConfig';
import { installUpgradedSoftShadowChunk } from '../../visuals/softShadows';

export interface GpuInfo {
  readonly rendererName: string;
  readonly isSoftware: boolean;
  readonly isIntegrated: boolean;
}

export function detectGpu(): GpuInfo {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) {
      return { rendererName: 'Unavailable', isSoftware: true, isIntegrated: true };
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const rendererName = String(raw || 'Unknown');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const isSoftware = /SwiftShader|llvmpipe|softpipe|Software|Basic Render|VMware|VirtualBox/i.test(
      rendererName
    );
    const isDiscrete = /NVIDIA|GeForce|RTX\s?\d|GTX\s?\d|Quadro|Radeon\s+RX\s?\d|Intel.*Arc/i.test(
      rendererName
    );
    const isIntegrated =
      isSoftware ||
      !isDiscrete ||
      /Intel.*(HD|UHD|Iris|Graphics)|Radeon\(TM\)|Radeon\s+Graphics|Vega|Adreno|Mali|PowerVR/i.test(
        rendererName
      );
    return { rendererName, isSoftware, isIntegrated };
  } catch {
    return { rendererName: 'Unknown', isSoftware: true, isIntegrated: true };
  }
}

export class FrontierRenderer {
  public readonly webgl: THREE.WebGLRenderer;
  public readonly gpu: GpuInfo;
  private maxAnisotropy: number;
  private container: HTMLElement;

  constructor(container: HTMLElement, initialPreset: QualityPreset) {
    this.container = container;
    this.gpu = detectGpu();
    installUpgradedSoftShadowChunk(this.gpu.isSoftware || this.gpu.isIntegrated ? 9 : 16);

    this.webgl = new THREE.WebGLRenderer({
      antialias: !this.gpu.isSoftware,
      powerPreference: 'high-performance',
      stencil: false,
    });

    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.02;
    this.webgl.shadowMap.type = THREE.PCFShadowMap;
    this.webgl.sortObjects = true;
    this.webgl.info.autoReset = false;

    this.maxAnisotropy = Math.min(
      initialPreset.anisotropy,
      this.webgl.capabilities.getMaxAnisotropy()
    );

    this.applyQuality(initialPreset);
    this.resize();
    container.appendChild(this.webgl.domElement);
  }

  public getMaxAnisotropy(): number {
    return this.maxAnisotropy;
  }

  public get domElement(): HTMLCanvasElement {
    return this.webgl.domElement;
  }

  public applyQuality(preset: QualityPreset): void {
    const cap = this.gpu.isSoftware ? 1.0 : preset.pixelRatioCap;
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    this.webgl.setPixelRatio(dpr);
    this.webgl.shadowMap.enabled = preset.shadowsEnabled && !this.gpu.isSoftware;
    this.maxAnisotropy = Math.min(preset.anisotropy, this.webgl.capabilities.getMaxAnisotropy());
  }

  public resize(): { width: number; height: number } {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.webgl.setSize(width, height, false);
    return { width, height };
  }

  public setExposure(exposure: number): void {
    this.webgl.toneMappingExposure = exposure;
  }

  public dispose(): void {
    this.webgl.dispose();
    if (this.webgl.domElement.parentElement === this.container) {
      this.container.removeChild(this.webgl.domElement);
    }
  }
}
