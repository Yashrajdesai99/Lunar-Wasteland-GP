/**
 * Versioned IndexedDB cache for procedurally baked HTMLCanvasElement textures.
 * Stores lossless PNG Blobs generated on main-thread canvases via canvas.toBlob()
 * and restores them cleanly into HTMLCanvasElements (avoiding Chromium's buggy
 * createImageBitmap(..., { imageOrientation: 'flipY' }) blank-texture issue).
 * Gracefully degrades to no-op in incognito/quota-limited/non-browser environments.
 */

const DB_NAME = 'lunar-wasteland-tex-cache';
const STORE_NAME = 'suites';
const DB_VERSION = 1;

/** Bump whenever textureSuites.ts, mdxTextureSuites.ts, or encoding format changes. */
export const TEX_CACHE_VERSION = 'v3-polish-2026-12-28';

interface StoredSuiteEntry {
  key: string;
  version: string;
  blobs: Blob[];
  savedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (!settled) {
        settled = true;
        resolve(db);
      }
    };
    const timer = setTimeout(() => finish(null), 1500);
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => {
          try { db.close(); } catch {}
          dbPromise = null;
        };
        finish(db);
        // Opportunistically prune stale versions in the background
        pruneStaleEntries(db);
      };
      req.onerror = () => {
        clearTimeout(timer);
        finish(null);
      };
      req.onblocked = () => {
        clearTimeout(timer);
        finish(null);
      };
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
  return dbPromise;
}

function pruneStaleEntries(db: IDBDatabase): void {
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const val = cursor.value as Partial<StoredSuiteEntry>;
      if (val.version !== TEX_CACHE_VERSION) {
        cursor.delete();
      }
      cursor.continue();
    };
  } catch {
    // Non-fatal cleanup error
  }
}

export function makeSuiteCacheKey(suiteId: string): string {
  return `${TEX_CACHE_VERSION}:${suiteId}`;
}

function decodeBlobToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || img.width;
        c.height = img.naturalHeight || img.height;
        const ctx = c.getContext('2d');
        if (!ctx || c.width === 0 || c.height === 0) {
          reject(new Error('Decoded image invalid'));
          return;
        }
        ctx.drawImage(img, 0, 0);
        // Sanity check center pixel so poisoned blank entries can never re-enter
        const px = ctx.getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
        if ((px[0] | px[1] | px[2] | px[3]) === 0) {
          const px2 = ctx.getImageData(c.width >> 2, c.height >> 2, 1, 1).data;
          if ((px2[0] | px2[1] | px2[2] | px2[3]) === 0) {
            reject(new Error('Cached texture decoded blank'));
            return;
          }
        }
        resolve(c);
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode cached PNG blob'));
    };
    img.src = url;
  });
}

export async function loadCachedSuiteCanvases(
  suiteId: string,
  expectedCount: number
): Promise<HTMLCanvasElement[] | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const db = await openCacheDb();
  if (!db) return null;
  const key = makeSuiteCacheKey(suiteId);
  try {
    const entry = await new Promise<StoredSuiteEntry | undefined>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as StoredSuiteEntry | undefined);
      req.onerror = () => resolve(undefined);
    });
    if (
      !entry ||
      entry.version !== TEX_CACHE_VERSION ||
      !Array.isArray(entry.blobs) ||
      entry.blobs.length !== expectedCount
    ) {
      return null;
    }
    return await Promise.all(entry.blobs.map(decodeBlobToCanvas));
  } catch {
    return null;
  }
}

export async function saveCachedSuiteBlobs(suiteId: string, blobs: Blob[]): Promise<void> {
  if (!blobs.length) return;
  const db = await openCacheDb();
  if (!db) return;
  const key = makeSuiteCacheKey(suiteId);
  const entry: StoredSuiteEntry = {
    key,
    version: TEX_CACHE_VERSION,
    blobs,
    savedAt: Date.now(),
  };
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Ignore quota / incognito write failures
  }
}

/** Encodes HTMLCanvasElements into lossless PNG Blobs in idle slices for IndexedDB persistence. */
export async function saveCachedSuiteFromCanvases(
  suiteId: string,
  canvases: HTMLCanvasElement[]
): Promise<void> {
  if (typeof document === 'undefined' || !canvases.length) return;
  try {
    const blobs: Blob[] = [];
    for (const canvas of canvases) {
      await new Promise<void>((resolve) => {
        const ric = (
          typeof window !== 'undefined'
            ? (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
            : undefined
        );
        if (typeof ric === 'function') ric(() => resolve(), { timeout: 2000 });
        else setTimeout(resolve, 40);
      });
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) return;
      blobs.push(blob);
    }
    await saveCachedSuiteBlobs(suiteId, blobs);
  } catch {
    // Ignore background cache failures
  }
}
