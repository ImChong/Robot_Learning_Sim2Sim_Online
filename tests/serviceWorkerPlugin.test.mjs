import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { createServiceWorkerSource } from '../scripts/vite-plugin-service-worker.mjs';

const base = 'https://example.test/app/';

function install(scope = base, version = 'v1', stores = new Map()) {
  const listeners = {};
  const server = { value: 'v1', date: new Date(), requests: [] };
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (key) => stores.delete(key),
    async open(key) {
      if (!stores.has(key)) stores.set(key, new Map());
      const store = stores.get(key);
      return {
        keys: async () => [...store.keys()],
        put: async (req, res) => store.set(req.url, res),
        match: async (req) => store.get(req.url)?.clone(),
        delete: async (req) => store.delete(req.url ?? req)
      };
    }
  };
  vm.runInNewContext(createServiceWorkerSource(version, { maxEntries: 2 }), {
    self: {
      location: new URL('sw.js', scope), registration: { scope },
      addEventListener(name, handler) { listeners[name] = handler; },
      clients: { claim() {} }
    },
    URL, caches, Response,
    async fetch(request, options) {
      server.requests.push(options);
      if (!server.value) throw new Error('offline');
      const res = new Response(server.value, { headers: { Date: server.date.toUTCString() } });
      return Object.defineProperty(res, 'type', { value: 'basic' });
    }
  });
  return {
    server, stores,
    activate() {
      let promise;
      listeners.activate({ waitUntil(p) { promise = p; } });
      return promise;
    },
    load(path, options) {
      let promise;
      listeners.fetch({
        request: new Request(new URL(path, scope), options),
        respondWith(p) { promise = p; }
      });
      return promise;
    }
  };
}

test('revalidates a changed model at the same URL and keeps an offline copy', async () => {
  const { load, server } = install();
  for (const path of ['examples/a.onnx', 'scene.xml', 'mesh.stl.gz']) {
    server.value = 'v1';
    assert.equal(await (await load(path)).text(), 'v1');
    server.value = 'v2';
    assert.equal(await (await load(path)).text(), 'v2');
    assert.equal(server.requests.at(-1).cache, 'no-cache');
    server.value = null;
    assert.equal(await (await load(path)).text(), 'v2');
  }
  assert.equal((await load('examples/a.onnx')).type, 'error');
});

test('fingerprinted files use cache first and expired fallback entries are discarded', async () => {
  const { load, server } = install();
  const path = 'assets/main-aBC_D123.js';
  await load(path);
  server.value = 'different';
  assert.equal(await (await load(path)).text(), 'v1');
  assert.equal(server.requests.length, 1);
  server.date = new Date(0);
  await load('old.xml');
  server.value = null;
  assert.equal((await load('old.xml')).type, 'error');
});

test('version cleanup is scoped and unrelated requests bypass the worker', async () => {
  const { stores, load } = install();
  const other = install('https://example.test/other/', 'v1', stores);
  await other.load('model.onnx');
  await load('model.onnx');
  assert.equal(stores.size, 2);
  await install(base, 'v2', stores).activate();
  assert.equal(stores.size, 1);
  other.server.value = null;
  assert.equal(await (await other.load('model.onnx')).text(), 'v1');
  for (const path of ['https://cdn.test/model.onnx', '/other/model.onnx', 'sw.js']) {
    assert.equal(load(path), undefined);
  }
  assert.equal(load('a.bin', { headers: { Range: 'bytes=0-1' } }), undefined);
  assert.equal(load('a.bin', { method: 'POST' }), undefined);
});
