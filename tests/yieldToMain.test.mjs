import assert from 'node:assert/strict';
import test from 'node:test';
import { createTaskYielder, yieldToMain } from '../src/utils/yieldToMain.js';

test('yieldToMain prefers scheduler.yield when available', async () => {
  const previous = globalThis.scheduler;
  let called = 0;
  globalThis.scheduler = {
    yield() {
      called += 1;
      return Promise.resolve('yielded');
    }
  };
  try {
    await yieldToMain();
    assert.equal(called, 1);
  } finally {
    globalThis.scheduler = previous;
  }
});

test('yieldToMain falls back to setTimeout when scheduler.yield is absent', async () => {
  const previous = globalThis.scheduler;
  globalThis.scheduler = undefined;
  try {
    await assert.doesNotReject(() => yieldToMain());
  } finally {
    globalThis.scheduler = previous;
  }
});

test('createTaskYielder only yields after exceeding its time budget', async () => {
  const previous = globalThis.scheduler;
  let yields = 0;
  let clock = 0;
  globalThis.scheduler = {
    yield() {
      yields += 1;
      clock += 2;
      return Promise.resolve();
    }
  };
  try {
    const maybeYield = createTaskYielder(50, () => clock);
    clock = 10;
    assert.equal(await maybeYield(), false);
    clock = 49;
    assert.equal(await maybeYield(), false);
    assert.equal(yields, 0);

    clock = 50;
    assert.equal(await maybeYield(), true);
    assert.equal(yields, 1);

    clock = 70;
    assert.equal(await maybeYield(), false);
    clock = 110;
    assert.equal(await maybeYield(), true);
    assert.equal(yields, 2);
  } finally {
    globalThis.scheduler = previous;
  }
});
