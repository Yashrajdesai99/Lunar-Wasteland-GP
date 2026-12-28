import * as THREE from 'three';
import { installUpgradedSoftShadowChunk } from '../visuals/softShadows';

export interface AdaptiveRendererInstance {
  domElement: HTMLCanvasElement;
  setSize: (w: number, h: number, updateStyle?: boolean) => void;
  setPixelRatio: (r: number) => void;
  render: (s: THREE.Scene, c: THREE.Camera) => void;
  dispose: () => void;
  shadowMap?: { enabled: boolean };
  capabilities?: { getMaxAnisotropy: () => number };
}

export interface RendererHandle {
  renderer: THREE.WebGLRenderer | AdaptiveRendererInstance;
  backend: 'webgpu' | 'webgl2';
  isSoftwareGl: boolean;
  isIntegratedGpu: boolean;
  gpuName: string;
  maxAnisotropy: number;
  afterDraw: (cb: () => void) => number;
  detachContextListeners?: () => void;
}

export interface AdaptiveRendererOptions {
  resolveInitialPixelRatio?: (isSoftwareGl: boolean, isIntegratedGpu: boolean) => number;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

function readGpuInfoFromContext(gl: WebGLRenderingContext | WebGL2RenderingContext | null): {
  gpuName: string;
  isSoftwareGl: boolean;
  isIntegratedGpu: boolean;
} {
  if (!gl) {
    return { gpuName: 'Unknown', isSoftwareGl: true, isIntegratedGpu: true };
  }
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpuName = String(gl.getParameter(param) || 'Unknown');
    const isSoftwareGl = isSoftwareRendererName(gpuName);
    // Brave Shields can mask UNMASKED_RENDERER_WEBGL as "Unknown" or empty:
    // default safely to lean hardware (integrated) instead of triggering software-GL stalls!
    const isUnknown = !gpuName || gpuName === 'Unknown';
    const isIntegratedGpu = isSoftwareGl || isUnknown || isIntegratedRendererName(gpuName);
    return { gpuName, isSoftwareGl, isIntegratedGpu };
  } catch {
    return { gpuName: 'Unknown', isSoftwareGl: true, isIntegratedGpu: true };
  }
}

export function detectGpuInfo(): {
  gpuName: string;
  isSoftwareGl: boolean;
  isIntegratedGpu: boolean;
} {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = readGpuInfoFromContext(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return info;
  } catch {
    return { gpuName: 'Unknown', isSoftwareGl: true, isIntegratedGpu: true };
  }
}

export function isSoftwareRendererName(gpu: string): boolean {
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render|VMware|VirtualBox/i.test(gpu);
}

export function isIntegratedRendererName(gpu: string): boolean {
  // Known discrete GPU families stay high-performance by default
  if (/NVIDIA|GeForce|RTX\s?\d|GTX\s?\d|Quadro|Radeon\s+RX\s?\d|Intel.*Arc/i.test(gpu)) {
    return false;
  }
  return (
    /Intel.*(HD|UHD|Iris|Graphics)|Mesa\s+Intel/i.test(gpu) ||
    /AMD\s+Radeon\(TM\)|Radeon\s+Graphics|Radeon\s+Vega|Radeon\s+R[2-7]\b|780M|760M|740M|680M|660M|610M|860M|880M|890M/i.test(gpu) ||
    /Adreno|Mali|PowerVR|Apple\s+A\d+/i.test(gpu)
  );
}

export function detectSoftwareWebGL(): boolean {
  return detectGpuInfo().isSoftwareGl;
}

/**
 * Initializes Three.js WebGL 2 (WebGLRenderer) with ACES Filmic tone mapping.
 * The scene relies on custom GLSL ShaderMaterial effects (dust plumes, shockwaves,
 * heat shimmer, headlight cones/motes, Earth Fresnel atmosphere, dust devils) plus
 * onBeforeCompile hooks (triplanar terrain, car weathering, CSM shadows) and PMREM IBL,
 * which are incompatible with WebGPURenderer's THREE.NodeBuilder pipeline.
 * Software WebGL (headless Chromium / SwiftShader) enables fenceSync pacing.
 */
export async function createAdaptiveRenderer(
  container: HTMLElement,
  options?: AdaptiveRendererOptions
): Promise<RendererHandle> {
  const width = Math.max(1, container.clientWidth || window.innerWidth);
  const height = Math.max(1, container.clientHeight || window.innerHeight);

  // Create a single WebGL2 canvas/context (avoids throwaway boot context creation + loseContext stall).
  // Disable MSAA & stencil: iGPUs gain huge memory-bandwidth savings, and discrete GPUs render 3D into
  // EffectComposer's non-MSAA HalfFloat RT anyway.
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    depth: true,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    failIfMajorPerformanceCaveat: false,
    powerPreference: 'high-performance',
  });
  const { gpuName, isSoftwareGl, isIntegratedGpu } = readGpuInfoFromContext(gl);

  // Upgrade Three.js r188's stock 5-tap Vogel-disk PCF filter to 16-tap (discrete) / 9-tap (iGPU)
  // before any scene materials compile so every shadow edge is silky smooth with zero banding.
  installUpgradedSoftShadowChunk(isSoftwareGl || isIntegratedGpu ? 9 : 16);

  const webgl = new THREE.WebGLRenderer({
    canvas,
    context: gl ?? undefined,
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  // Avoid synchronous gl.getProgramInfoLog()/getShaderInfoLog() stalls on every first draw in production
  webgl.debug.checkShaderErrors = Boolean(import.meta.env?.DEV);
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  // Balanced for obsidian lunar PMREM + harsh Apollo sun + ACES highlight roll-off (tames headlight glare)
  webgl.toneMappingExposure = 1.02;
  const resolvedInitialPr = options?.resolveInitialPixelRatio
    ? options.resolveInitialPixelRatio(isSoftwareGl, isIntegratedGpu)
    : isSoftwareGl
      ? 1
      : isIntegratedGpu
        ? 0.7
        : Math.min(window.devicePixelRatio || 1, 2);
  webgl.setPixelRatio(resolvedInitialPr);
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  webgl.setSize(width, height, false);
  webgl.shadowMap.enabled = !isSoftwareGl && !isIntegratedGpu;
  webgl.shadowMap.autoUpdate = !isSoftwareGl && !isIntegratedGpu;
  // PCFShadowMap is the active r188 shadow filter (PCFSoftShadowMap was deprecated in r186)
  webgl.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(webgl.domElement);

  const onContextLost = (e: Event) => {
    e.preventDefault();
    options?.onContextLost?.();
  };
  const onContextRestored = () => {
    options?.onContextRestored?.();
  };
  webgl.domElement.addEventListener('webglcontextlost', onContextLost, false);
  webgl.domElement.addEventListener('webglcontextrestored', onContextRestored, false);
  const detachContextListeners = () => {
    webgl.domElement.removeEventListener('webglcontextlost', onContextLost, false);
    webgl.domElement.removeEventListener('webglcontextrestored', onContextRestored, false);
  };

  const maxAnisotropy =
    isSoftwareGl ? 1 : isIntegratedGpu ? 4 : Math.min(8, webgl.capabilities.getMaxAnisotropy());

  const afterDraw = (cb: () => void): number => {
    if (!isSoftwareGl) {
      return requestAnimationFrame(cb);
    }
    try {
      const gl = webgl.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        let tries = 0;
        const poll = () => {
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.ALREADY_SIGNALED;
          if (status === gl.UNSIGNALED && tries++ < 60) {
            // Back off to rAF / 8ms instead of hammering main thread every 2ms
            window.setTimeout(poll, tries < 4 ? 8 : 16);
          } else {
            if (sync) gl.deleteSync(sync);
            requestAnimationFrame(cb);
          }
        };
        return window.setTimeout(poll, 8);
      }
    } catch {
      // Fallback pause if fenceSync unavailable
    }
    return window.setTimeout(cb, 4);
  };

  return {
    renderer: webgl,
    backend: 'webgl2',
    isSoftwareGl,
    isIntegratedGpu,
    gpuName,
    maxAnisotropy,
    afterDraw,
    detachContextListeners,
  };
}
