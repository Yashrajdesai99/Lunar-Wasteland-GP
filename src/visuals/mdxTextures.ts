import * as THREE from 'three';
import { buildMdxCanvases } from './mdxTextureSuites';
import type { CanvasFactory } from './textureSuites';
import { runTextureJobsInWorkers, supportsTextureWorkers } from './textureWorkerPool';
import { loadCachedSuiteBitmaps, saveCachedSuiteFromBitmaps } from './indexedDbTextureCache';

export interface MdxTexturePack {
  sandAlbedo: THREE.Texture;
  sandNormal: THREE.Texture;
  sandRough: THREE.Texture;
  roadAlbedo: THREE.Texture;
  roadNormal: THREE.Texture;
  roadRough: THREE.Texture;
  cliffAlbedo: THREE.Texture;
  cliffNormal: THREE.Texture;
  boulderAlbedo: THREE.Texture;
  boulderNormal: THREE.Texture;
  flagAlbedo: THREE.Texture;
  flagAlpha: THREE.Texture;
  waterNormal: THREE.Texture;
  dustWisp: THREE.Texture;
  rustedIron: THREE.Texture;
  bannerTex: THREE.Texture;
  chevronTex: THREE.Texture;
  dispose: () => void;
}

type TexSource = HTMLCanvasElement | ImageBitmap;

function makeHtmlCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function makeTex(
  source: TexSource,
  srgb: boolean,
  anisotropy: number,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  list: THREE.Texture[],
  bitmaps: ImageBitmap[]
): THREE.Texture {
  const isBitmap = typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap;
  const tex = isBitmap
    ? new THREE.Texture(source)
    : new THREE.CanvasTexture(source as HTMLCanvasElement);
  tex.flipY = !isBitmap;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.anisotropy = Math.max(1, Math.min(8, anisotropy));
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  list.push(tex);
  if (isBitmap) bitmaps.push(source);
  return tex;
}

function assembleMdxPack(sources: TexSource[], anisotropy: number): MdxTexturePack {
  const list: THREE.Texture[] = [];
  const bitmaps: ImageBitmap[] = [];
  const [
    sandC, sandNormC, roughC,
    roadC, roadNormC, roadRC,
    cliffC, cliffNormC,
    bldC, bldNormC,
    flagC, flagAC,
    waterNormC,
    dC, rC, bC, chC,
  ] = sources;

  return {
    sandAlbedo: makeTex(sandC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, bitmaps),
    sandNormal: makeTex(sandNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, bitmaps),
    sandRough: makeTex(roughC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, bitmaps),
    roadAlbedo: makeTex(roadC, true, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list, bitmaps),
    roadNormal: makeTex(roadNormC, false, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list, bitmaps),
    roadRough: makeTex(roadRC, false, anisotropy, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, list, bitmaps),
    cliffAlbedo: makeTex(cliffC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, bitmaps),
    cliffNormal: makeTex(cliffNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, bitmaps),
    boulderAlbedo: makeTex(bldC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, bitmaps),
    boulderNormal: makeTex(bldNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, bitmaps),
    flagAlbedo: makeTex(flagC, true, anisotropy, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list, bitmaps),
    flagAlpha: makeTex(flagAC, false, anisotropy, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list, bitmaps),
    waterNormal: makeTex(waterNormC, false, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, bitmaps),
    dustWisp: makeTex(dC, true, 1, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list, bitmaps),
    rustedIron: makeTex(rC, true, anisotropy, THREE.RepeatWrapping, THREE.RepeatWrapping, list, bitmaps),
    bannerTex: makeTex(bC, true, anisotropy, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list, bitmaps),
    chevronTex: makeTex(chC, true, anisotropy, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, list, bitmaps),
    dispose() {
      for (const t of list) t.dispose();
      list.length = 0;
      for (const bm of bitmaps) bm.close?.();
      bitmaps.length = 0;
    },
  };
}

// Engine-lifetime cache so switching back to MDX takes 0ms and leaks 0 textures.
const mdxPackCache = new Map<boolean, MdxTexturePack>();
const mdxInFlight = new Map<boolean, Promise<MdxTexturePack>>();
let mdxCacheEpoch = 0;

export function getCachedMdxTextures(isLight: boolean): MdxTexturePack | null {
  return mdxPackCache.get(isLight) ?? null;
}

export function createMdxTextures(anisotropy: number, isLight: boolean): MdxTexturePack {
  const cached = mdxPackCache.get(isLight);
  if (cached) return cached;
  const cf: CanvasFactory = makeHtmlCanvas;
  const pack = assembleMdxPack(buildMdxCanvases(isLight, cf), anisotropy);
  mdxPackCache.set(isLight, pack);
  return pack;
}

export async function preloadMdxTexturesAsync(
  anisotropy: number,
  isLight: boolean
): Promise<MdxTexturePack> {
  const cached = mdxPackCache.get(isLight);
  if (cached) return cached;
  const existing = mdxInFlight.get(isLight);
  if (existing) return existing;

  const epoch = mdxCacheEpoch;
  const cacheId = isLight ? 'mdx-light' : 'mdx-full';
  const p = (async () => {
    try {
      const idbHit = await loadCachedSuiteBitmaps(cacheId, 17);
      if (idbHit) {
        if (epoch !== mdxCacheEpoch) {
          for (const bm of idbHit) bm.close?.();
          throw new Error('MDX texture cache disposed');
        }
        const pack = assembleMdxPack(idbHit, anisotropy);
        mdxPackCache.set(isLight, pack);
        return pack;
      }
      if (supportsTextureWorkers()) {
        const [bitmaps] = await runTextureJobsInWorkers([{ suite: 'mdx', isLight }]);
        if (epoch !== mdxCacheEpoch) {
          for (const bm of bitmaps) bm.close?.();
          throw new Error('MDX texture cache disposed');
        }
        const pack = assembleMdxPack(bitmaps, anisotropy);
        mdxPackCache.set(isLight, pack);
        if (typeof window !== 'undefined') {
          window.setTimeout(() => {
            void saveCachedSuiteFromBitmaps(cacheId, bitmaps);
          }, 1500);
        }
        return pack;
      }
    } catch {
      if (epoch !== mdxCacheEpoch) throw new Error('MDX texture cache disposed');
    }
    return createMdxTextures(anisotropy, isLight);
  })().finally(() => {
    mdxInFlight.delete(isLight);
  });

  mdxInFlight.set(isLight, p);
  return p;
}

export function disposeCachedMdxTextures(): void {
  mdxCacheEpoch += 1;
  mdxInFlight.clear();
  for (const pack of mdxPackCache.values()) {
    pack.dispose();
  }
  mdxPackCache.clear();
}
