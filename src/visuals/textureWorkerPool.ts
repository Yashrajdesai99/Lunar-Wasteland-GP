import type {
  WorkerRawTexture,
  WorkerTextureJob,
  WorkerTextureResponse,
} from './textureGenWorker';
import type { TextureSuiteId } from './textureSuites';

interface PendingJob {
  resolve: (images: WorkerRawTexture[]) => void;
  reject: (err: Error) => void;
}

type JobPayload =
  | { suite: TextureSuiteId }
  | { suite: 'mdx'; isLight: boolean };

let poolSupported: boolean | null = null;

export function supportsTextureWorkers(): boolean {
  if (poolSupported !== null) return poolSupported;
  poolSupported =
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof ImageData !== 'undefined';
  return poolSupported;
}

/** Converts transferred raw RGBA buffers into standard HTMLCanvasElements (guaranteed flipY-safe in WebGL2). */
export function rawImagesToCanvases(images: WorkerRawTexture[]): HTMLCanvasElement[] {
  const canvases: HTMLCanvasElement[] = [];
  for (const img of images) {
    const bytes = new Uint8ClampedArray(img.buffer);
    // Guard against browsers whose OffscreenCanvas 2D context silently returns zeroed pixels
    const sampleLen = bytes.length;
    if (sampleLen >= 16) {
      let anyNonZero = false;
      const step = Math.max(4, Math.floor(sampleLen / 64) & ~3);
      for (let i = 0; i < sampleLen; i += step) {
        if (bytes[i] | bytes[i + 1] | bytes[i + 2] | bytes[i + 3]) {
          anyNonZero = true;
          break;
        }
      }
      if (!anyNonZero) {
        throw new Error('Worker returned blank RGBA texture buffer');
      }
    }
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('HTMLCanvasElement 2D context unavailable');
    ctx.putImageData(new ImageData(bytes, img.width, img.height), 0, 0);
    canvases.push(c);
  }
  return canvases;
}

/**
 * Runs a batch of procedural texture jobs across a temporary parallel Web Worker pool
 * (terminated immediately after the batch completes so zero worker memory lingers).
 */
export async function runTextureJobsInWorkers(
  jobs: JobPayload[],
  onJobDone?: (completed: number, total: number) => void
): Promise<WorkerRawTexture[][]> {
  if (!supportsTextureWorkers()) {
    throw new Error('Texture workers unsupported');
  }
  const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
  const workerCount = Math.max(1, Math.min(jobs.length, 4, hw));
  const workers: Worker[] = [];
  const results: WorkerRawTexture[][] = new Array(jobs.length);
  const pending = new Map<number, PendingJob>();
  let nextIdx = 0;
  let completed = 0;
  let aborted = false;

  const cleanup = () => {
    for (const w of workers) {
      try {
        w.terminate();
      } catch {
        // Ignore termination errors
      }
    }
    workers.length = 0;
  };

  try {
    await new Promise<void>((resolveAll, rejectAll) => {
      const dispatch = (w: Worker) => {
        if (aborted) return;
        const jobIdx = nextIdx++;
        if (jobIdx >= jobs.length) return;
        const job = jobs[jobIdx];
        const msg: WorkerTextureJob =
          job.suite === 'mdx'
            ? { jobId: jobIdx, suite: 'mdx', isLight: job.isLight }
            : { jobId: jobIdx, suite: job.suite };
        pending.set(jobIdx, {
          resolve: (images) => {
            results[jobIdx] = images;
            completed++;
            onJobDone?.(completed, jobs.length);
            if (completed >= jobs.length) {
              resolveAll();
            } else {
              dispatch(w);
            }
          },
          reject: (err) => {
            if (!aborted) {
              aborted = true;
              rejectAll(err);
            }
          },
        });
        w.postMessage(msg);
      };

      for (let i = 0; i < workerCount; i++) {
        let w: Worker;
        try {
          w = new Worker(new URL('./textureGenWorker.ts', import.meta.url), {
            type: 'module',
          });
        } catch (err) {
          aborted = true;
          rejectAll(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        workers.push(w);
        w.onmessage = (ev: MessageEvent<WorkerTextureResponse>) => {
          const data = ev.data;
          const p = pending.get(data.jobId);
          if (!p) return;
          pending.delete(data.jobId);
          if (data.ok) {
            p.resolve(data.images);
          } else {
            p.reject(new Error(data.error));
          }
        };
        w.onerror = (ev) => {
          if (!aborted) {
            aborted = true;
            rejectAll(new Error(ev.message || 'Texture worker failed'));
          }
        };
        dispatch(w);
      }
    });
    return results;
  } finally {
    cleanup();
  }
}
