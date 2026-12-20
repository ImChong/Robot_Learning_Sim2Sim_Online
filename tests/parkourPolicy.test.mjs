import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { patchParkourPolicy } from '../scripts/vite-plugin-parkour-policy.mjs';

const file = new URL('../public/parkour/dist-desktop/assets/index-BLR_wER3.js', import.meta.url);
const code = patchParkourPolicy(readFileSync(file, 'utf8'));
const method = code.slice(code.indexOf('async requestAction(A,Q){'), code.indexOf('applyControl(A,Q){', code.indexOf('async requestAction(A,Q){')));

test('Parkour waits for valid features and skips stale actions across resets', async () => {
  const errors = [];
  const policy = vm.runInNewContext('({' + method + '})', {
    Mg: class Tensor { constructor(_, data) { this.data = data; } },
    console: { error: (...args) => errors.push(args) }
  });
  let features;
  let calls = 0;
  Object.assign(policy, {
    isReady: true, depthSession: {}, depthLatentQueue: [], depthLatencySteps: 7,
    _runDepthBackbone: async () => features,
    _buildObservation: () => [1, 2],
    jointNames: ['j'], inputName: 'obs', outputName: 'act',
    latestAction: new Float32Array(1), prevActions: new Float32Array(1),
    latestTarget: [0], defaultJointPos: [0], actionScale: [1],
    session: { async run({ obs }) {
      calls++;
      assert.equal(obs.data.length, 34);
      return { act: { data: [0.5] } };
    } }
  });
  await policy.requestAction();
  assert.equal(errors.length, 0);
  policy.latestDepth = { data: [1] };
  for (features of [null, new Float32Array(31), new Float32Array(32).fill(NaN)]) {
    await policy.requestAction();
  }
  assert.equal(policy.depthLatentQueue.length, 0);
  assert.equal(calls, 0);
  assert.equal(errors.length, 1);
  features = new Float32Array(32);
  const pending = policy.requestAction();
  policy.depthLatentQueue = [];
  await pending;
  assert.equal(calls, 0);
  await policy.requestAction();
  assert.equal(policy.hasInferred, true);
  assert.equal(policy.latestTarget[0], 0.5);
  assert.equal(policy.inFlight, false);
});

test('bundle drift fails the build instead of silently losing the policy guard', () => {
  assert.throws(() => patchParkourPolicy('changed controller'), /Parkour controller changed/);
});
