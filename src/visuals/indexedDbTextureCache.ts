/**
 * Versioned IndexedDB cache for procedurally baked ImageBitmap textures.
 * Stores lossless PNG Blobs generated in Web Workers via OffscreenCanvas.convertToBlob()
 * so subsequent boots load in a few ms with zero CPU pixel synthesis.
 * Gracefully degrades to no-op in incognito/quota-limited/non-browser environments.
 */

const DB_NAME = 'lunar-wasteland-tex-cache';
const STORE_NAME = 'suites';
const DB_VERSION = 1;

/** Bump whenever textureSuites.ts or mdxTextureSuites.ts pixel output changes. */
export const TEX_CACHE_VERSION = 'v1-flipY-2026-12-27';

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

export async function loadCachedSuiteBitmaps(
  suiteId: string,
  expectedCount: number
): Promise<ImageBitmap[] | null> {
  if (typeof createImageBitmap === 'undefined') return null;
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
    const bitmaps = await Promise.all(
      entry.blobs.map((blob) => createImageBitmap(blob, { imageOrientation: 'flipY' }))
    );
    return bitmaps;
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

/** Convenience helper for converting worker-generated ImageBitmaps into storable PNG Blobs in background. */
export async function saveCachedSuiteFromBitmaps(suiteId: string, bitmaps: ImageBitmap[]): Promise<void> {
  if (typeof OffscreenCanvas === 'undefined' || !bitmaps.length) return;
  try {
    const blobs: Blob[] = [];
    for (const bm of bitmaps) {
      // Wait for an idle task slice between bitmaps so PNG encoding never competes with transitions
      await new Promise<void>((resolve) => {
        const ric = (
          typeof window !== 'undefined'
            ? (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
            : undefined
        );
        if (typeof ric === 'function') ric(() => resolve(), { timeout: 2000 });
        else setTimeout(resolve, 40);
      });
      const c = new OffscreenCanvas(bm.width, bm.height);
      const ctx = c.getContext('2d');
      if (!ctx) return;
      // Undo baked flipY before PNG encoding so loadCachedSuiteBitmaps re-applies flipY identically
      ctx.save();
      ctx.translate(0, bm.height);
      ctx.scale(1, -1);
      ctx.drawImage(bm, 0, 0);
      ctx.restore();
      blobs.push(await c.convertToBlob({ type: 'image/png' }));
    }
    await saveCachedSuiteBlobs(suiteId, blobs);
  } catch {
    // Ignore background cache failures
  }
}
