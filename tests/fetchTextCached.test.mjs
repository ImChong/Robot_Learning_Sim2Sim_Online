import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchTextCached } from '../src/simulation/fetchWithProgress.js';

function mockFetch(responses) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next instanceof Error) {
      throw next;
    }
    return new Response(next);
  };
  return calls;
}

test('fetchTextCached fetches a URL once and reuses the text', async () => {
  const calls = mockFetch(['{"a":1}']);
  assert.equal(await fetchTextCached('/cached-once.json'), '{"a":1}');
  let progress = 0;
  assert.equal(await fetchTextCached('/cached-once.json', (r) => { progress = r; }), '{"a":1}');
  await Promise.resolve();
  assert.equal(progress, 1);
  assert.deepEqual(calls.map((c) => c.url), ['/cached-once.json']);
  assert.equal(calls[0].init?.priority, undefined);
});

test('fetchTextCached retries after a failed request', async () => {
  const calls = mockFetch([new Error('offline'), 'ok']);
  await assert.rejects(() => fetchTextCached('/retry.json'), /offline/);
  assert.equal(await fetchTextCached('/retry.json'), 'ok');
  assert.equal(calls.length, 2);
});

test('fetchTextCached forwards low priority for background prefetches', async () => {
  const calls = mockFetch(['{"prefetch":true}']);
  assert.equal(
    await fetchTextCached('/prefetch-policy.json', undefined, { priority: 'low' }),
    '{"prefetch":true}'
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init?.priority, 'low');
});
