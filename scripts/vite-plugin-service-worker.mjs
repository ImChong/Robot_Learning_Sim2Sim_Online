/**
 * Vite plugin (build only): emit a production-only Service Worker (`sw.js`) with
 * Revalidate mutable assets, keep Vite's fingerprinted files cache-first and
 * retain a bounded offline fallback for each deployment scope.
 */
import { createHash } from 'node:crypto';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const SW_CACHE_PREFIX = 'sim2sim-runtime-';
export const DEFAULT_MAX_CACHE_ENTRIES = 160;

const STATIC_OR_SIM_ASSET_RE = '\\.(?:js|mjs|css|woff2?|svg|png|wasm|onnx|xml|stl|obj|gz|json|bin)$';

export function createServiceWorkerSource(version, { maxEntries = DEFAULT_MAX_CACHE_ENTRIES } = {}) {
  const safeVersion = String(version || 'v1').replace(/[^A-Za-z0-9._-]/g, '');
  return `/* Generated at build time by vite-plugin-service-worker.mjs */
const SCOPE = self.registration.scope;
const CACHE_PREFIX = ${JSON.stringify(SW_CACHE_PREFIX)} + encodeURIComponent(SCOPE) + ':';
const CACHE_NAME = CACHE_PREFIX + ${JSON.stringify(safeVersion)};
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const HASHED_ASSET = /^assets\\/[^/]+-[\\w-]{8,}\\.[a-z0-9]+$/i;
const MAX_CACHE_ENTRIES = ${Number(maxEntries) || DEFAULT_MAX_CACHE_ENTRIES};
const CACHEABLE_ASSET_RE = new RegExp(${JSON.stringify(STATIC_OR_SIM_ASSET_RE)}, 'i');

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

async function putBounded(cache, request, response) {
  await cache.put(request, response);
  const keys = await cache.keys();
  while (keys.length > MAX_CACHE_ENTRIES) {
    const oldest = keys.shift();
    if (!oldest) break;
    await cache.delete(oldest);
  }
}

async function readFresh(cache, request) {
  const response = await cache.match(request);
  if (!response) return;
  const date = Date.parse(response.headers.get('Date'));
  if (Date.now() - date <= MAX_AGE_MS) return response;
  await cache.delete(request);
}

async function handleRequest(request, immutable) {
  const cache = await caches.open(CACHE_NAME).catch(() => null);
  if (immutable && cache) {
    const cached = await readFresh(cache, request).catch(() => null);
    if (cached) return cached;
  }
  try {
    // A fixed URL may change without changing the JS bundle (including ONNX).
    // Let HTTP validators avoid downloading unchanged models.
    const response = await fetch(request, immutable ? {} : { cache: 'no-cache' });
    if (cache && response.ok && response.type === 'basic' && !/no-store/i.test(response.headers.get('Cache-Control'))) {
      await putBounded(cache, request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = cache && await readFresh(cache, request).catch(() => null);
    return cached || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) {
    return;
  }
  const url = new URL(request.url);
  if (!url.href.startsWith(SCOPE) || url.pathname === self.location.pathname) {
    return;
  }
  if (request.mode === 'navigate' || CACHEABLE_ASSET_RE.test(url.pathname)) {
    const relativePath = url.href.slice(SCOPE.length).split(/[?#]/)[0];
    event.respondWith(handleRequest(request, HASHED_ASSET.test(relativePath)));
  }
});
`;
}

async function computeBuildVersion(outDir) {
  const hash = createHash('sha256');
  try {
    const assetsDir = join(outDir, 'assets');
    const files = (await readdir(assetsDir)).toSorted();
    hash.update(files.join('\n'));
  } catch {
    hash.update(String(Date.now()));
  }
  return hash.digest('hex').slice(0, 12);
}

export default function serviceWorkerPlugin(options = {}) {
  return {
    name: 'sim2sim-service-worker',
    apply: 'build',
    async writeBundle(outputOptions) {
      const outDir = outputOptions?.dir;
      if (!outDir) {
        return;
      }
      const version = await computeBuildVersion(outDir);
      const source = createServiceWorkerSource(version, options);
      await writeFile(join(outDir, 'sw.js'), source, 'utf8');
      this.info?.(`generated sw.js (cache: ${SW_CACHE_PREFIX}${version})`);
    }
  };
}
