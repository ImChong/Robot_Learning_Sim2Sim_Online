import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {
  SW_CACHE_PREFIX,
  createServiceWorkerSource
} from '../scripts/vite-plugin-service-worker.mjs';

test('generated service worker has valid syntax, versioned cache, and expected policies', () => {
  const source = createServiceWorkerSource('abc123def456', { maxEntries: 50 });
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'sw.js' }));
  assert.match(source, new RegExp(`${SW_CACHE_PREFIX}abc123def456`));
  assert.match(source, /MAX_CACHE_ENTRIES\s*=\s*50/);
  assert.match(source, /request\.mode\s*===\s*'navigate'/);
  assert.match(source, /handleNavigate/);
  assert.match(source, /handleCacheFirst/);
  assert.match(source, /request\.headers\.has\('range'\)/);
  assert.match(source, /url\.origin\s*!==\s*self\.location\.origin/);
  assert.match(source, /caches\.delete/);
});
