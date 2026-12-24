import test from 'node:test';
import assert from 'node:assert/strict';
import { MuJoCoDemo } from '../src/simulation/main.js';

// Exercise the production loop without WebGL. The knee, qpos and ctrl indices
// deliberately differ so a hardcoded mapping can't produce a valid trace.
function createDemo() {
  const samples = [];
  const cmd = [0.8, 0, 0];
  const runner = {
    policyJointNames: ['other', 'left_knee_joint'],
    defaultJointPos: [0, 1], actionScale: [1, 0.5],
    numObs: 15, historyLength: 4, numActions: 2,
    lastActions: [0, 0],
    async step() {
      this.isInferencing = true;
      await Promise.resolve();
      this.isInferencing = false;
      this.lastActions[1] = 2;
      return [0, 2];
    },
    reset() { this.lastActions.fill(0); },
    release() {},
    applyControl() { demo.simulation.ctrl[0] += 1; }
  };
  const demo = Object.assign(Object.create(MuJoCoDemo.prototype), {
    params: { paused: true }, alive: true, _policyGeneration: 1, _resizeFrame: null,
    model: {}, data: {}, policyRunner: runner, timestep: 0.005, decimation: 4,
    mujoco: { mj_kinematics() { demo.lastPose = demo.simulation.qpos[2]; } },
    readPolicyState: () => ({ cmd }),
    syncCachedSimState() {}, applyPolicyInitialState() {},
    qpos_adr_policy: [0, 2], ctrl_adr_policy: [1, 0],
    onLearnStep: (sample) => samples.push(sample),
    simulation: {
      qpos: [0, 0, 1], ctrl: [0, 0], qfrc_applied: [0],
      step() { this.qpos[2] += 0.125; },
      resetData() { this.qpos[2] = 1; this.ctrl[0] = 0; },
      forward() {}, free() {}
    }
  });
  return { demo, samples, cmd, runner };
}

test('Learn steps a single real control interval and keeps each substep in order', async (t) => {
  const { demo, samples, cmd } = createDemo();
  const first = demo.stepOnce();
  const loop = demo.main_loop();
  t.after(async () => { demo.alive = false; await loop; });
  cmd[0] = -0.6;
  assert.equal(demo.stepBusy, true);
  assert.equal(await demo.stepOnce(), false);
  assert.equal(await first, true);
  assert.equal(demo.stepBusy, false);
  assert.equal(demo.params.paused, true);
  assert.equal(demo.lastPose, 1.5);
  assert.deepEqual(samples, [{
    command: 0.8, action: 2, target: 2,
    angles: [1, 1.125, 1.25, 1.375, 1.5], torques: [1, 2, 3, 4],
    stepMs: 20, defaultAngle: 1, scale: 0.5,
    obsSize: 15, historyLength: 4, actionCount: 2
  }]);
  assert.equal(await demo.stepOnce(), true);
  assert.equal(samples.length, 2);
  assert.equal(samples[1].command, -0.6);
  assert.equal(samples[1].angles[0], samples[0].angles.at(-1));
});

test('pausing during inference finishes the current Learn cycle only', async () => {
  const { demo, samples } = createDemo();
  demo.params.paused = false;
  const blocked = demo.stepOnce();
  const loop = demo.main_loop();
  demo.params.paused = true;
  assert.equal(await blocked, false);
  await new Promise(resolve => setTimeout(resolve, 35));
  demo.alive = false;
  await loop;
  assert.equal(samples.length, 1);
});

test('reset during inference cannot publish or retain a stale Learn action', async () => {
  const { demo, runner, samples } = createDemo();
  const request = demo.stepOnce();
  const loop = demo.main_loop();
  demo.resetSimulation();
  assert.equal(await request, false);
  await new Promise(resolve => setTimeout(resolve, 0));
  demo.alive = false;
  await loop;
  assert.equal(demo.params.paused, true);
  assert.equal(samples.length, 0);
  assert.deepEqual(runner.lastActions, [0, 0]);
});

test('disposing during a step settles the request without publishing a sample', async () => {
  const { demo, samples } = createDemo();
  const request = demo.stepOnce();
  const loop = demo.main_loop();
  await demo.dispose();
  await loop;
  assert.equal(await request, false);
  assert.equal(samples.length, 0);
});

test('a failed Learn inference surfaces the error and releases the step control', async () => {
  const { demo, runner } = createDemo();
  runner.step = async () => { throw new Error('bad model'); };
  const request = demo.stepOnce();
  await assert.rejects(demo.main_loop(), /bad model/);
  assert.equal(await request, false);
  assert.equal(demo.stepBusy, false);
  assert.equal(await demo.stepOnce(), false);
});
