/**
 * Vite plugin (build only): emit a production-only Service Worker (`sw.js`) with
 * NetworkFirst for navigations and bounded CacheFirst for same-origin static and
 * MuJoCo/ONNX simulation assets. Skips cross-origin analytics, Range requests,
 * and cleans up obsolete cache versions on activation.
 */
import { createHash } from 'node:crypto';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const SW_CACHE_PREFIX = 'sim2sim-runtime-';
export const DEFAULT_MAX_CACHE_ENTRIES = 160;

const STATIC_OR_SIM_ASSET_RE = '\\.(?:js|mjs|css|woff2?|svg|png|wasm|onnx|xml|stl|gz|json|bin)$';

export function createServiceWorkerSource(version, { maxEntries = DEFAULT_MAX_CACHE_ENTRIES } = {}) {
  const safeVersion = String(version || 'v1').replace(/[^A-Za-z0-9._-]/g, '');
  const cacheName = `${SW_CACHE_PREFIX}${safeVersion}`;
  return `/* Generated at build time by vite-plugin-service-worker.mjs */
const CACHE_PREFIX = ${JSON.stringify(SW_CACHE_PREFIX)};
const CACHE_NAME = ${JSON.stringify(cacheName)};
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

async function handleNavigate(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      await putBounded(cache, request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    return cached || Response.error();
  }
}

async function handleCacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (response && response.ok && response.type === 'basic') {
    await putBounded(cache, request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname === self.location.pathname) {
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(request));
    return;
  }
  if (CACHEABLE_ASSET_RE.test(url.pathname)) {
    event.respondWith(handleCacheFirst(request));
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
