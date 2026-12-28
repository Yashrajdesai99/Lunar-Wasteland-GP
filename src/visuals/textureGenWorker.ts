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

export interface WorkerRawTexture {
  width: number;
  height: number;
  buffer: ArrayBuffer;
}

export type WorkerTextureJob =
  | { jobId: number; suite: TextureSuiteId }
  | { jobId: number; suite: 'mdx'; isLight: boolean };

export type WorkerTextureResponse =
  | { jobId: number; ok: true; images: WorkerRawTexture[] }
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

    // Transfer raw RGBA pixel buffers zero-copy instead of ImageBitmap({ imageOrientation: 'flipY' }),
    // which returns blank [0,0,0,0] bitmaps on some Chromium/ANGLE/SwiftShader configurations.
    const images: WorkerRawTexture[] = [];
    const transfers: Transferable[] = [];
    for (const c of canvases) {
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('OffscreenCanvas 2D context lost');
      const imgData = ctx.getImageData(0, 0, c.width, c.height);
      images.push({
        width: c.width,
        height: c.height,
        buffer: imgData.data.buffer,
      });
      transfers.push(imgData.data.buffer);
    }

    const reply: WorkerTextureResponse = { jobId: msg.jobId, ok: true, images };
    self.postMessage(reply, transfers);
  } catch (err) {
    const reply: WorkerTextureResponse = {
      jobId: msg.jobId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(reply);
  }
};
