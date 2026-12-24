import test from 'node:test';
import assert from 'node:assert/strict';
import loadMujoco from 'mujoco-js';
import {
  createGraspExperiment, DURATION, GOAL_HEIGHT, GOAL_SECONDS, STEP_SECONDS
} from '../src/simulation/graspPhysics.js';

const mj = await loadMujoco();

test('identical motion closes on both cubes, but only the higher friction pair holds', t => {
  const a = createGraspExperiment(mj, 0.30);
  const b = createGraspExperiment(mj, 0.60);
  t.after(() => { a.dispose(); b.dispose(); });

  const start = a.reset();
  assert.deepEqual(start, b.reset());
  assert(Math.abs(start.gap - 0.086) < 1e-9);
  assert.deepEqual(start.blockPos, [0, 0, 0.022]);
  assert.deepEqual(start.blockQuat, [1, 0, 0, 0]);

  let low, high, firstAbove, passedAt;
  let peak = 0;
  for (let i = 1; i <= DURATION / STEP_SECONDS; i++) {
    low = a.step();
    high = b.step();
    assert(Math.abs(low.time - i * STEP_SECONDS) < 1e-9);
    assert.equal(low.time, high.time);
    if (i === 40) {
      for (const f of [low, high]) {
        assert(f.left && f.right && f.table);
        assert(Math.abs(f.gap - 0.044) < 0.001);
        assert.equal(f.held, 0);
      }
    }
    peak = Math.max(peak, low.height);
    assert(!low.success && low.held === 0);
    if (high.height >= GOAL_HEIGHT) firstAbove ??= high.time;
    if (firstAbove !== undefined) {
      assert(high.left && high.right && !high.table && high.height >= GOAL_HEIGHT);
      assert(Math.abs(high.time - firstAbove - high.held) < STEP_SECONDS);
    }
    assert.equal(high.success, high.held >= GOAL_SECONDS);
    if (high.success) passedAt ??= high.time;
  }

  assert(peak > 0.015 && peak < GOAL_HEIGHT);
  assert(low.table && !low.left && !low.right && low.height === 0);
  assert(high.height > 0.10 && high.height < 0.11);
  assert(Math.abs(passedAt - firstAbove - GOAL_SECONDS) < STEP_SECONDS);
  assert.deepEqual(b.step(), high);
  assert.deepEqual(a.reset(), start);
});

test('reusing a model updates both contact pairs and clears all previous progress', t => {
  const run = createGraspExperiment(mj, 0.8);
  t.after(() => run.dispose());
  const play = mu => {
    let f = run.reset(mu);
    assert(!f.success && f.held === 0 && f.time === 0);
    for (let i = 0; i < DURATION / STEP_SECONDS; i++) f = run.step();
    return f;
  };
  const held = play();
  assert(held.success);
  assert(play(0.2).table);
  assert.deepEqual(play(0.8), held);
  assert.throws(() => run.reset(NaN), RangeError);
  run.dispose();
  assert.throws(() => run.step(), /disposed/);
  assert.throws(() => run.reset(), /disposed/);
});
