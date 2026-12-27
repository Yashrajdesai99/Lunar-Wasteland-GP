import { fileURLToPath } from 'url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import zlib from 'zlib';

const ROOT_DIR = import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url));

interface CompressedCacheEntry {
  mtimeMs: number;
  size: number;
  gz?: Buffer;
  br?: Buffer;
}

const MIME_BY_EXT: Record<string, string> = {
  '.glb': 'model/gltf-binary',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function negotiateEncoding(req: IncomingMessage): 'br' | 'gzip' | null {
  const accept = String(req.headers['accept-encoding'] ?? '');
  if (/\bbr\b/i.test(accept)) return 'br';
  if (/\bgzip\b/i.test(accept)) return 'gzip';
  return null;
}

function createServe3dModelsPlugin(): Plugin {
  const publicModelsDir = path.resolve(ROOT_DIR, 'public', 'models');
  const rawModelsDir = path.resolve(ROOT_DIR, '3d models');
  const distDir = path.resolve(ROOT_DIR, 'dist');
  const compressedCache = new Map<string, CompressedCacheEntry>();

  const getCompressedBuffer = (filePath: string, stat: fs.Stats, enc: 'br' | 'gzip'): Buffer => {
    let entry = compressedCache.get(filePath);
    if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) {
      entry = { mtimeMs: stat.mtimeMs, size: stat.size };
      if (compressedCache.size > 16) compressedCache.clear();
      compressedCache.set(filePath, entry);
    }
    if (enc === 'br') {
      if (!entry.br) {
        const sidecar = `${filePath}.br`;
        entry.br = fs.existsSync(sidecar)
          ? fs.readFileSync(sidecar)
          : zlib.brotliCompressSync(fs.readFileSync(filePath), {
              params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
            });
      }
      return entry.br;
    }
    if (!entry.gz) {
      const sidecar = `${filePath}.gz`;
      entry.gz = fs.existsSync(sidecar)
        ? fs.readFileSync(sidecar)
        : zlib.gzipSync(fs.readFileSync(filePath), { level: 6 });
    }
    return entry.gz;
  };

  const sendFileWithCompression = (
    req: IncomingMessage,
    res: ServerResponse,
    filePath: string,
    stat: fs.Stats,
    contentType: string,
    cacheControl: string
  ): void => {
    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', cacheControl);
    res.setHeader('Vary', 'Accept-Encoding');

    const alreadyEncoded = Boolean(res.getHeader('Content-Encoding'));
    const enc = !alreadyEncoded && stat.size >= 1024 ? negotiateEncoding(req) : null;
    if (enc) {
      const buf = getCompressedBuffer(filePath, stat, enc);
      res.setHeader('Content-Encoding', enc);
      res.setHeader('Content-Length', String(buf.length));
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(buf);
      return;
    }

    res.setHeader('Content-Length', String(stat.size));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.statusCode = 500;
      res.end('Error reading file');
    });
    stream.pipe(res);
  };

  const handleModelRequest = (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void
  ): void => {
    const rawUrl = (req.url ?? '').split('?')[0];
    if (!rawUrl.startsWith('/models/')) {
      next();
      return;
    }
    let relName: string;
    try {
      relName = decodeURIComponent(rawUrl.slice('/models/'.length));
    } catch {
      res.statusCode = 400;
      res.end('Bad model URL');
      return;
    }
    if (
      !relName ||
      relName.includes('..') ||
      relName.includes('/') ||
      relName.includes('\\') ||
      relName !== path.basename(relName) ||
      !relName.toLowerCase().endsWith('.glb')
    ) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }

    // Prefer compressed public/models/<file>.glb; fall back to raw 3d models/<file>.glb
    const candidates: Array<{ base: string; file: string }> = [
      { base: publicModelsDir, file: path.resolve(publicModelsDir, relName) },
      { base: rawModelsDir, file: path.resolve(rawModelsDir, relName) },
    ];
    for (const c of candidates) {
      if (!c.file.startsWith(c.base + path.sep) || !fs.existsSync(c.file)) continue;
      const stat = fs.statSync(c.file);
      if (!stat.isFile()) continue;
      sendFileWithCompression(
        req,
        res,
        c.file,
        stat,
        'model/gltf-binary',
        'public, max-age=3600'
      );
      return;
    }

    res.statusCode = 404;
    res.end('Model not found');
  };

  const handlePreviewSidecars = (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void
  ): void => {
    const rawUrl = (req.url ?? '').split('?')[0];
    const enc = negotiateEncoding(req);
    if (rawUrl.startsWith('/models/')) {
      if (enc && (req.method === 'GET' || req.method === 'HEAD')) {
        let relName = '';
        try {
          relName = decodeURIComponent(rawUrl.slice('/models/'.length));
        } catch {
          relName = '';
        }
        const distModelsDir = path.resolve(distDir, 'models');
        const distModel = path.resolve(distModelsDir, relName);
        const sidecar = `${distModel}.${enc === 'br' ? 'br' : 'gz'}`;
        if (
          relName &&
          relName === path.basename(relName) &&
          !relName.includes('..') &&
          relName.toLowerCase().endsWith('.glb') &&
          distModel.startsWith(distModelsDir + path.sep) &&
          fs.existsSync(sidecar)
        ) {
          const stat = fs.statSync(sidecar);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'model/gltf-binary');
          res.setHeader('Content-Encoding', enc);
          res.setHeader('Content-Length', String(stat.size));
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Cache-Control', 'public, max-age=3600');
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          fs.createReadStream(sidecar).pipe(res);
          return;
        }
      }
      handleModelRequest(req, res, next);
      return;
    }
    if (!enc || (req.method !== 'GET' && req.method !== 'HEAD')) {
      next();
      return;
    }
    const rel = rawUrl === '/' ? 'index.html' : rawUrl.replace(/^\/+/, '');
    if (rel.includes('..') || rel.includes('\\')) {
      next();
      return;
    }
    const ext = path.extname(rel).toLowerCase();
    const contentType = MIME_BY_EXT[ext];
    if (!contentType) {
      next();
      return;
    }
    const targetPath = path.resolve(distDir, rel);
    const sidecarPath = `${targetPath}.${enc === 'br' ? 'br' : 'gz'}`;
    if (!targetPath.startsWith(distDir + path.sep) || !fs.existsSync(sidecarPath)) {
      next();
      return;
    }
    const stat = fs.statSync(sidecarPath);
    if (!stat.isFile()) {
      next();
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Encoding', enc);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader(
      'Cache-Control',
      rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300'
    );
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(sidecarPath).pipe(res);
  };

  const emitSidecars = (dir: string, exts: ReadonlySet<string>): void => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const ext = path.extname(entry).toLowerCase();
      if (!exts.has(ext)) continue;
      const fullPath = path.join(dir, entry);
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size < 1024) continue;
      const raw = fs.readFileSync(fullPath);
      fs.writeFileSync(`${fullPath}.gz`, zlib.gzipSync(raw, { level: 9 }));
      fs.writeFileSync(
        `${fullPath}.br`,
        zlib.brotliCompressSync(raw, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 },
        })
      );
    }
  };

  return {
    name: 'serve-3d-models',
    configureServer(server) {
      server.middlewares.use(handleModelRequest);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handlePreviewSidecars);
    },
    closeBundle(error?: Error): void {
      if (error) return;
      const distModelsDir = path.resolve(distDir, 'models');
      fs.mkdirSync(distModelsDir, { recursive: true });

      // Prefer compressed public/models/*.glb (Vite copies public/ already; ensure present, fill gaps from raw)
      if (fs.existsSync(publicModelsDir)) {
        for (const name of fs.readdirSync(publicModelsDir)) {
          if (!name.toLowerCase().endsWith('.glb')) continue;
          const dest = path.join(distModelsDir, name);
          if (!fs.existsSync(dest)) {
            fs.copyFileSync(path.join(publicModelsDir, name), dest);
          }
        }
      }
      if (fs.existsSync(rawModelsDir)) {
        for (const name of fs.readdirSync(rawModelsDir)) {
          if (!name.toLowerCase().endsWith('.glb')) continue;
          const dest = path.join(distModelsDir, name);
          if (!fs.existsSync(dest)) {
            fs.copyFileSync(path.join(rawModelsDir, name), dest);
          }
        }
      }

      // Emit .gz and .br sidecars for assets (.js/.css) and models (.glb)
      emitSidecars(path.resolve(distDir, 'assets'), new Set(['.js', '.css']));
      emitSidecars(distModelsDir, new Set(['.glb']));
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      createServe3dModelsPlugin(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 900,
      rolldownOptions: {
        input: {
          main: path.resolve(ROOT_DIR, 'index.html'),
          frontier: path.resolve(ROOT_DIR, 'frontier.html'),
        },
        treeshake: true,
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'three',
                test: /[\\/]node_modules[\\/]three[\\/]/,
                priority: 30,
              },
              {
                name: 'rapier',
                test: /[\\/]node_modules[\\/]@dimforge[\\/]rapier3d-compat[\\/]/,
                priority: 25,
              },
              {
                name: 'react',
                test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
