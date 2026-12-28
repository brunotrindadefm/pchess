import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createServer, defineConfig, type Plugin, type ViteDevServer } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const apiEntryPath = resolve(rootDir, 'api/index.ts');

// Resolve workbox-window through vite-plugin-pwa so pnpm strict mode works cleanly with Rolldown.
const requireFromRoot = createRequire(import.meta.url);
const requireFromPwa = createRequire(requireFromRoot.resolve('vite-plugin-pwa/package.json'));
const workboxWindowDir = dirname(requireFromPwa.resolve('workbox-window/package.json'));

async function readNodeRequestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function nodeToWebRequest(req: IncomingMessage): Promise<Request> {
  const host = req.headers.host ?? 'localhost:5173';
  const url = new URL(req.url ?? '/', `http://${host}`);
  const method = (req.method ?? 'GET').toUpperCase();

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }

  const init: RequestInit = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') {
    const bodyBuf = await readNodeRequestBody(req);
    if (bodyBuf.byteLength > 0) {
      init.body = new Uint8Array(bodyBuf);
    }
  }

  return new Request(url.toString(), init);
}

async function sendWebResponse(webRes: Response, res: ServerResponse): Promise<void> {
  res.statusCode = webRes.status;

  const setCookies =
    typeof webRes.headers.getSetCookie === 'function' ? webRes.headers.getSetCookie() : [];

  webRes.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    res.setHeader(key, value);
  });

  if (setCookies.length > 0) {
    res.setHeader('set-cookie', setCookies);
  }

  const body = Buffer.from(await webRes.arrayBuffer());
  res.end(body);
}

type ApiModule = {
  handleApiRequest?: (req: Request) => Promise<Response> | Response;
  default?:
    | ((req: Request) => Promise<Response> | Response)
    | { fetch?: (req: Request) => Promise<Response> | Response };
  [method: string]: unknown;
};

async function invokeApiHandler(
  req: IncomingMessage,
  res: ServerResponse,
  loadModule: (id: string) => Promise<Record<string, unknown>>,
  onError?: (error: Error) => void,
): Promise<void> {
  if (!existsSync(apiEntryPath)) {
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(
      JSON.stringify({
        error: 'API route handler (api/index.ts) is not implemented yet.',
      }),
    );
    return;
  }

  try {
    const mod = (await loadModule('/api/index.ts')) as ApiModule;
    const webReq = await nodeToWebRequest(req);
    const method = webReq.method.toUpperCase();

    let webRes: Response;
    if (typeof mod.handleApiRequest === 'function') {
      webRes = await mod.handleApiRequest(webReq);
    } else if (typeof mod.default === 'function') {
      webRes = await mod.default(webReq);
    } else if (mod.default && typeof mod.default.fetch === 'function') {
      webRes = await mod.default.fetch(webReq);
    } else if (typeof mod[method] === 'function') {
      webRes = await (mod[method] as (r: Request) => Promise<Response> | Response)(webReq);
    } else {
      res.statusCode = 503;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'api/index.ts does not export handleApiRequest' }));
      return;
    }

    await sendWebResponse(webRes, res);
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    onError?.(error);
    console.error('[pchess-api-dev]', error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Internal dev API error', detail: error.message }));
    }
  }
}

function pchessApiDevPlugin(): Plugin {
  return {
    name: 'pchess-api-dev',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        if (!url.startsWith('/api/') && url !== '/api') {
          next();
          return;
        }
        void invokeApiHandler(
          req,
          res,
          (id) => server.ssrLoadModule(id),
          (error) => server.ssrFixStacktrace(error),
        );
      });
    },
    configurePreviewServer(server) {
      let ssrServerPromise: Promise<ViteDevServer> | null = null;
      const getSsrServer = () => {
        if (!ssrServerPromise) {
          ssrServerPromise = createServer({
            root: rootDir,
            server: { middlewareMode: true },
            appType: 'custom',
            configFile: false,
            optimizeDeps: { noDiscovery: true },
            resolve: {
              alias: {
                '@': fileURLToPath(new URL('./src', import.meta.url)),
              },
            },
          });
        }
        return ssrServerPromise;
      };

      server.httpServer?.once('close', () => {
        if (ssrServerPromise) {
          void ssrServerPromise.then((s) => s.close());
        }
      });

      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        if (!url.startsWith('/api/') && url !== '/api') {
          next();
          return;
        }
        void (async () => {
          const ssrServer = await getSsrServer();
          await invokeApiHandler(
            req,
            res,
            (id) => ssrServer.ssrLoadModule(id),
            (error) => ssrServer.ssrFixStacktrace(error),
          );
        })();
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    pchessApiDevPlugin(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2,webmanifest}'],
        globIgnores: ['data/**', 'engine/**', '**/data/**', '**/engine/**'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/data\//, /^\/engine\//],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ url }) => /^\/data\/(manifest|daily)\.json$/.test(url.pathname),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'pchess-data-meta',
              expiration: {
                maxEntries: 4,
                maxAgeSeconds: 7 * 24 * 60 * 60,
              },
            },
          },
          {
            urlPattern: ({ url }) => /^\/data\/(buckets|themes)\/.*\.json$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'pchess-data-shards',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 30 * 24 * 60 * 60,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/engine/'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'pchess-engine',
              expiration: {
                maxEntries: 6,
                maxAgeSeconds: 30 * 24 * 60 * 60,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'workbox-window': workboxWindowDir,
    },
  },
});
