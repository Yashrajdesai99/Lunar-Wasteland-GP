import * as THREE from 'three';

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

  const webgl = new THREE.WebGLRenderer({
    canvas,
    context: gl ?? undefined,
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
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
  webgl.setSize(width, height);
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
      const ctx = webgl.getContext() as WebGL2RenderingContext;
      if (ctx && typeof ctx.fenceSync === 'function') {
        const sync = ctx.fenceSync(ctx.SYNC_GPU_COMMANDS_COMPLETE, 0);
        ctx.flush();
        const poll = () => {
          const status = sync ? ctx.getSyncParameter(sync, ctx.SYNC_STATUS) : ctx.ALREADY_SIGNALED;
          if (status === ctx.UNSIGNALED) {
            window.setTimeout(poll, 2);
          } else {
            if (sync) ctx.deleteSync(sync);
            window.setTimeout(cb, 4);
          }
        };
        return window.setTimeout(poll, 2);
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
