import * as THREE from 'three';

export type TransitionKind = 'boot' | 'map' | 'vehicle' | 'quality';

export interface TransitionStatus {
  active: boolean;
  kind: TransitionKind;
  label: string;
  pct: number; // 0..100
  error: string | null;
}

/** Yield back to the event loop/compositor so UI & active scene stay responsive. */
export function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel !== 'undefined') {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => resolve();
      ch.port2.postMessage(null);
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/** Throw AbortError when a transition has been superseded or cancelled. */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Transition cancelled', 'AbortError');
  }
}

/**
 * Budgeted slice helper: runs `fn` over `items`, yielding to the main thread
 * whenever elapsed time in the current slice exceeds `budgetMs` (~8 ms default).
 */
export async function runInTimeSlices<T>(
  items: readonly T[],
  fn: (item: T, index: number) => void,
  opts: {
    budgetMs?: number;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
  } = {}
): Promise<void> {
  const budgetMs = opts.budgetMs ?? 8;
  let sliceStart = performance.now();
  for (let i = 0; i < items.length; i++) {
    throwIfAborted(opts.signal);
    fn(items[i], i);
    if (i + 1 === items.length || performance.now() - sliceStart >= budgetMs) {
      opts.onProgress?.(i + 1, items.length);
      if (i + 1 < items.length) {
        await yieldToMainThread();
        sliceStart = performance.now();
      }
    }
  }
}

/** Collect every unique Texture attached to materials inside `root`. */
export function collectUniqueTextures(root: THREE.Object3D): THREE.Texture[] {
  const seen = new Set<THREE.Texture>();
  const out: THREE.Texture[] = [];
  const texProps = [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'bumpMap',
    'aoMap',
    'emissiveMap',
    'alphaMap',
    'clearcoatMap',
    'clearcoatNormalMap',
    'clearcoatRoughnessMap',
    'sheenColorMap',
    'sheenRoughnessMap',
    'specularIntensityMap',
    'specularColorMap',
    'transmissionMap',
    'thicknessMap',
  ];
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.material) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const rec = mat as unknown as Record<string, unknown>;
      for (const prop of texProps) {
        const val = rec[prop];
        if (val instanceof THREE.Texture && !seen.has(val)) {
          seen.add(val);
          out.push(val);
        }
      }
      const uniforms = (mat as THREE.ShaderMaterial).uniforms;
      if (uniforms) {
        for (const k in uniforms) {
          const v = uniforms[k]?.value;
          if (v instanceof THREE.Texture && !seen.has(v)) {
            seen.add(v);
            out.push(v);
          }
        }
      }
    }
  });
  return out;
}

/** Gradually uploads unique textures via `renderer.initTexture()` in ~8 ms slices. */
export async function initTexturesGradually(
  renderer: THREE.WebGLRenderer,
  root: THREE.Object3D,
  opts: {
    budgetMs?: number;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
  } = {}
): Promise<number> {
  const textures = collectUniqueTextures(root);
  if (textures.length === 0) return 0;
  await runInTimeSlices(
    textures,
    (tex) => {
      try {
        renderer.initTexture(tex);
      } catch {
        // Ignore individual driver upload errors; Three.js will retry on draw
      }
    },
    { budgetMs: opts.budgetMs ?? 6, signal: opts.signal, onProgress: opts.onProgress }
  );
  return textures.length;
}

/** Collect unique meshes inside `root` for chunked compileAsync warmup. */
export function collectRenderableMeshes(root: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  root.traverse((obj) => {
    const anyObj = obj as THREE.Mesh;
    if (
      anyObj.isMesh ||
      (obj as THREE.Points).isPoints ||
      (obj as THREE.LineSegments).isLineSegments
    ) {
      out.push(obj);
    }
  });
  return out;
}

/**
 * Compiles staged meshes against `targetScene`'s final lights, fog, shadows & env map
 * using `renderer.compileAsync()`, chunking meshes so submission stays responsive and
 * yielding between chunks. Never forces synchronous `program.getUniforms` link waits
 * on the main thread when KHR_parallel_shader_compile is available.
 */
export async function compileObjectsAsyncChunked(
  renderer: THREE.WebGLRenderer,
  objects: readonly THREE.Object3D[],
  camera: THREE.Camera,
  targetScene: THREE.Scene,
  opts: {
    chunkSize?: number;
    signal?: AbortSignal;
    targetRenderTarget?: THREE.WebGLRenderTarget | null;
    skipMaterials?: WeakSet<THREE.Material>;
    onProgress?: (done: number, total: number) => void;
  } = {}
): Promise<void> {
  const r = renderer as THREE.WebGLRenderer & {
    compileAsync?: (
      scene: THREE.Object3D,
      camera: THREE.Camera,
      targetScene?: THREE.Scene | null
    ) => Promise<unknown>;
  };
  if (typeof r.compileAsync !== 'function' || objects.length === 0) return;

  // Group by unique material first so we don't compile the same material 100×
  const seenMats = new Set<THREE.Material>();
  const representatives: THREE.Object3D[] = [];
  for (const obj of objects) {
    const m = obj as THREE.Mesh;
    if (!m.material) continue;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    let hasNew = false;
    for (const mat of mats) {
      if (!seenMats.has(mat) && !(opts.skipMaterials?.has(mat))) {
        seenMats.add(mat);
        hasNew = true;
      }
    }
    if (hasNew) representatives.push(obj);
  }
  if (representatives.length === 0) {
    await warmProgramUniformsInSlices(renderer, { signal: opts.signal });
    return;
  }

  const chunkSize = Math.max(1, opts.chunkSize ?? 6);
  const allPromises: Array<Promise<unknown>> = [];
  let finished = 0;
  let sliceStart = performance.now();
  for (let i = 0; i < representatives.length; i += chunkSize) {
    throwIfAborted(opts.signal);
    const slice = representatives.slice(i, i + chunkSize);
    const prevRT = renderer.getRenderTarget();
    const useTargetRT = opts.targetRenderTarget !== undefined;
    if (useTargetRT) renderer.setRenderTarget(opts.targetRenderTarget ?? null);
    try {
      for (const obj of slice) {
        const prevVis = obj.visible;
        obj.visible = true;
        // Compile against final RenderTarget so toneMapping (NoToneMapping vs ACES) &
        // outputColorSpace (linear working space vs sRGB) match EffectComposer's RenderPass!
        const p = r
          .compileAsync!(obj, camera, targetScene)
          .then(() => {
            if (opts.skipMaterials) {
              const mm = (obj as THREE.Mesh).material;
              if (Array.isArray(mm)) {
                for (const mat of mm) opts.skipMaterials.add(mat);
              } else if (mm) {
                opts.skipMaterials.add(mm);
              }
            }
          })
          .catch(() => {})
          .finally(() => {
            finished++;
            opts.onProgress?.(finished, representatives.length);
          });
        obj.visible = prevVis;
        allPromises.push(p);
      }
    } finally {
      if (useTargetRT) renderer.setRenderTarget(prevRT);
    }
    if (i + chunkSize < representatives.length && performance.now() - sliceStart >= 5) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      sliceStart = performance.now();
    }
  }
  await Promise.all(allPromises);
  throwIfAborted(opts.signal);
  await warmProgramUniformsInSlices(renderer, { signal: opts.signal });
}

interface WarmableProgram {
  id?: number;
  isReady?: () => boolean;
  getUniforms?: () => unknown;
}

const warmedPrograms = new WeakSet<object>();

/**
 * Triggers Three.js `program.getUniforms()` (which calls `gl.getProgramParameter(ACTIVE_UNIFORMS)`
 * and `fetchAttributeLocations()`) one program per ~6 ms slice while the transition UI stays live.
 * On ANGLE/Metal, ACTIVE_UNIFORMS takes ~10-35 ms per newly-linked PBR program; running it here
 * prevents 150-350 ms first-draw frame spikes after swapping maps, cars, or VFX.
 */
export async function warmProgramUniformsInSlices(
  renderer: THREE.WebGLRenderer,
  opts: { budgetMs?: number; signal?: AbortSignal } = {}
): Promise<void> {
  const progs = renderer.info.programs as unknown as WarmableProgram[] | null | undefined;
  if (!progs || progs.length === 0) return;
  const budgetMs = opts.budgetMs ?? 6;
  const pending: WarmableProgram[] = [];
  for (let i = 0; i < progs.length; i++) {
    const p = progs[i];
    if (p && typeof p.getUniforms === 'function' && !warmedPrograms.has(p)) {
      pending.push(p);
    }
  }
  if (pending.length === 0) return;
  const deadline = performance.now() + 5000;
  let remaining = pending.slice();
  const yieldTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  while (remaining.length > 0) {
    throwIfAborted(opts.signal);
    const nextRound: WarmableProgram[] = [];
    let warmedInRound = 0;
    // Yield via macrotask (setTimeout 0) after every single getUniforms() call so Chromium
    // never merges two 10–35 ms ANGLE/Metal ACTIVE_UNIFORMS queries into one >50 ms long task!
    await yieldTask();
    for (let i = 0; i < remaining.length; i++) {
      throwIfAborted(opts.signal);
      const p = remaining[i];
      if (typeof p.isReady === 'function' && !p.isReady() && performance.now() < deadline) {
        nextRound.push(p);
        continue;
      }
      try {
        p.getUniforms!();
        warmedPrograms.add(p);
        warmedInRound++;
      } catch {
        // Ignore disposed/invalid program
      }
      if (i + 1 < remaining.length) {
        await yieldTask();
      }
    }
    remaining = nextRound;
    if (remaining.length > 0 && warmedInRound === 0) {
      await new Promise<void>((resolve) =>
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => resolve())
          : setTimeout(resolve, 4)
      );
    }
  }
  void budgetMs;
}

/**
 * Dispose a list of `dispose()` callbacks in ~8 ms slices so tearing down old maps
 * never stalls a frame after swapping.
 */
export async function disposeInSlices(
  disposables: ReadonlyArray<{ dispose: () => void }>,
  budgetMs = 6
): Promise<void> {
  if (!disposables.length) return;
  let sliceStart = performance.now();
  for (let i = 0; i < disposables.length; i++) {
    try {
      disposables[i].dispose();
    } catch {
      // Ignore already-disposed resources
    }
    if (i + 1 < disposables.length && performance.now() - sliceStart >= budgetMs) {
      await yieldToMainThread();
      sliceStart = performance.now();
    }
  }
}

/**
 * Offscreen transition coordinator: tracks monotonic sequence + AbortController
 * so rapid user clicks cleanly cancel stale work and keep the old scene intact.
 */
export class TransitionController {
  private seq = 0;
  private currentAbort: AbortController | null = null;
  private readonly onStatus: (status: TransitionStatus) => void;

  constructor(onStatus: (status: TransitionStatus) => void) {
    this.onStatus = onStatus;
  }

  public begin(kind: TransitionKind, label: string): { seq: number; signal: AbortSignal } {
    this.currentAbort?.abort();
    const abort = new AbortController();
    this.currentAbort = abort;
    const seq = ++this.seq;
    this.onStatus({ active: true, kind, label, pct: 0, error: null });
    return { seq, signal: abort.signal };
  }

  public isCurrent(seq: number): boolean {
    return seq === this.seq && !(this.currentAbort?.signal.aborted);
  }

  public progress(seq: number, kind: TransitionKind, label: string, pct: number): void {
    if (seq !== this.seq) return;
    this.onStatus({
      active: true,
      kind,
      label,
      pct: Math.max(0, Math.min(100, Math.round(pct))),
      error: null,
    });
  }

  public complete(seq: number, kind: TransitionKind, label: string): void {
    if (seq !== this.seq) return;
    this.currentAbort = null;
    this.onStatus({ active: false, kind, label, pct: 100, error: null });
  }

  public fail(seq: number, kind: TransitionKind, label: string, error: string): void {
    if (seq !== this.seq) return;
    this.currentAbort = null;
    this.onStatus({ active: false, kind, label, pct: 0, error });
  }

  public cancel(): void {
    this.seq++;
    this.currentAbort?.abort();
    this.currentAbort = null;
  }

  public get isActive(): boolean {
    return this.currentAbort !== null;
  }
}
