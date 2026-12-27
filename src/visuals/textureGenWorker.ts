/// <reference lib="webworker" />
import { buildMdxCanvases } from './mdxTextureSuites';
import {
  buildDustSpriteSuite,
  buildEarthSuite,
  buildPaintWearSuite,
  buildRegolithSuite,
  buildRustPlateSuite,
  buildTrackSuite,
  buildTrimSheetSuite,
  type CanvasFactory,
  type TextureSuiteId,
} from './textureSuites';

export type WorkerTextureJob =
  | { jobId: number; suite: TextureSuiteId }
  | { jobId: number; suite: 'mdx'; isLight: boolean };

export type WorkerTextureResponse =
  | { jobId: number; ok: true; bitmaps: ImageBitmap[] }
  | { jobId: number; ok: false; error: string };

const makeOffscreen: CanvasFactory = (w: number, h: number) => {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');
  return [c, ctx];
};

self.onmessage = (ev: MessageEvent<WorkerTextureJob>) => {
  const msg = ev.data;
  try {
    let canvases: OffscreenCanvas[];
    switch (msg.suite) {
      case 'regolith':
        canvases = buildRegolithSuite(makeOffscreen);
        break;
      case 'track':
        canvases = buildTrackSuite(makeOffscreen);
        break;
      case 'earth':
        canvases = buildEarthSuite(makeOffscreen);
        break;
      case 'dust':
        canvases = buildDustSpriteSuite(makeOffscreen);
        break;
      case 'rust':
        canvases = buildRustPlateSuite(makeOffscreen);
        break;
      case 'paint':
        canvases = buildPaintWearSuite(makeOffscreen);
        break;
      case 'trim':
        canvases = buildTrimSheetSuite(makeOffscreen);
        break;
      case 'mdx':
        canvases = buildMdxCanvases(msg.isLight, makeOffscreen);
        break;
    }
    const bitmaps = canvases.map((c) => c.transferToImageBitmap());
    const reply: WorkerTextureResponse = { jobId: msg.jobId, ok: true, bitmaps };
    self.postMessage(reply, bitmaps);
  } catch (err) {
    const reply: WorkerTextureResponse = {
      jobId: msg.jobId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(reply);
  }
};
