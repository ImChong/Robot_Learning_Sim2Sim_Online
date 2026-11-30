import assert from 'node:assert/strict';
import test from 'node:test';
import { PolicyRunner } from '../src/simulation/policyRunner.js';
import {
  MICRODUCK_CTRL_DT,
  MICRODUCK_GROUND_PICK_END_PHASE,
  MICRODUCK_GROUND_PICK_PERIOD_S,
  MICRODUCK_KICK_STEPS,
  MICRODUCK_POST_KICK_LOCK_STEPS,
  MICRODUCK_ROULADE_MAX_STEPS,
  MICRODUCK_ROULADE_MIN_STEPS,
  MICRODUCK_SIT_SETTLE_STEPS,
  MICRODUCK_STAND_UP_STEPS,
  buildMicroduckCommand13,
  canTransitionMicroduckState,
  computePhaseCommand,
  createMicroduckRuntime,
  resetMicroduckRuntime,
  stepMicroduckTransient
} from '../src/utils/microduckStateMachine.js';

test('buildMicroduckCommand13 encodes walk, post-kick lock, sitstand, ground_pick phase, and zeros', () => {
  const walkCmd = buildMicroduckCommand13({
    stateValue: 'walk',
    velocityCmd: [0.2, -0.1, 0.8],
    postKickLockSteps: 0
  });
  assert.equal(walkCmd.length, 13);
  assert.ok(Math.abs(walkCmd[0] - 0.2) < 1e-6);
  assert.ok(Math.abs(walkCmd[1] + 0.1) < 1e-6);
  assert.ok(Math.abs(walkCmd[2] - 0.8) < 1e-6);

  const lockedWalk = buildMicroduckCommand13({
    stateValue: 'walk',
    velocityCmd: [0.2, 0.1, 0.8],
    postKickLockSteps: 5
  });
  assert.deepEqual(Array.from(lockedWalk), new Array(13).fill(0));

  const sitCmd = buildMicroduckCommand13({ stateValue: 'sitstand', sitMode: true });
  assert.equal(sitCmd[0], 1);
  assert.equal(sitCmd[1], 0);

  const standCmd = buildMicroduckCommand13({ stateValue: 'sitstand', sitMode: false });
  assert.deepEqual(Array.from(standCmd), new Array(13).fill(0));

  const pickCmd = buildMicroduckCommand13({ stateValue: 'ground_pick', phase: 0.25 });
  const [px, py, pz] = computePhaseCommand(0.25);
  assert.ok(Math.abs(pickCmd[0] - px) < 1e-6 && Math.abs(px) < 1e-6);
  assert.ok(Math.abs(pickCmd[1] - py) < 1e-6 && Math.abs(py - 1) < 1e-6);
  assert.equal(pz, 0);

  for (const zeroMode of ['stand', 'roulade', 'kick_left', 'kick_right']) {
    const z = buildMicroduckCommand13({ stateValue: zeroMode, velocityCmd: [0.3, 0.1, 1.0], sitMode: true });
    assert.deepEqual(Array.from(z), new Array(13).fill(0));
  }
});

test('canTransitionMicroduckState blocks transient interruption and enforces sitstand stand-up hand-back', () => {
  assert.equal(
    canTransitionMicroduckState('kick_left', 'walk', { isTransientActive: true }).allowed,
    false
  );
  assert.equal(
    canTransitionMicroduckState('kick_left', 'walk', { isTransientActive: true, force: true }).allowed,
    true
  );
  assert.equal(
    canTransitionMicroduckState('sitstand', 'walk', { isStandingUp: true }).allowed,
    false
  );
  const sitExit = canTransitionMicroduckState('sitstand', 'walk', { sitMode: true });
  assert.equal(sitExit.allowed, true);
  assert.equal(sitExit.requiresStandUp, true);

  const standingExit = canTransitionMicroduckState('sitstand', 'walk', { sitMode: false });
  assert.equal(standingExit.allowed, true);
  assert.equal(standingExit.requiresStandUp, false);
});

test('stepMicroduckTransient completes kick after 0.5 s and locks walk twist for 0.4 s grace', () => {
  const rt = createMicroduckRuntime();
  rt.state = 'kick_left';

  for (let i = 0; i < MICRODUCK_KICK_STEPS - 1; i++) {
    const res = stepMicroduckTransient(rt, { dt: MICRODUCK_CTRL_DT });
    assert.equal(res.switchTo, null);
  }
  const done = stepMicroduckTransient(rt, { dt: MICRODUCK_CTRL_DT });
  assert.equal(done.switchTo, 'walk');
  assert.equal(done.preserveLastActions, true);
  assert.equal(done.completedState, 'kick_left');
  assert.equal(rt.postKickLockSteps, MICRODUCK_POST_KICK_LOCK_STEPS);

  rt.state = 'walk';
  for (let i = 0; i < MICRODUCK_POST_KICK_LOCK_STEPS; i++) {
    assert.ok(rt.postKickLockSteps > 0);
    stepMicroduckTransient(rt, { dt: MICRODUCK_CTRL_DT });
  }
  assert.equal(rt.postKickLockSteps, 0);
});

test('stepMicroduckTransient advances ground_pick phase from 0 to 0.7 and returns to walk', () => {
  const rt = createMicroduckRuntime();
  rt.state = 'ground_pick';
  const expectedSteps = Math.ceil((MICRODUCK_GROUND_PICK_END_PHASE * MICRODUCK_GROUND_PICK_PERIOD_S) / MICRODUCK_CTRL_DT);

  let switched = null;
  for (let i = 0; i < expectedSteps + 2; i++) {
    const res = stepMicroduckTransient(rt, { dt: MICRODUCK_CTRL_DT });
    if (res.switchTo) {
      switched = res;
      break;
    }
  }
  assert.ok(switched);
  assert.equal(switched.switchTo, 'walk');
  assert.equal(switched.preserveLastActions, true);
  assert.equal(switched.completedState, 'ground_pick');
});

test('stepMicroduckTransient tracks roulade upright recovery and resets on inverted timeout', () => {
  const rtOk = createMicroduckRuntime();
  rtOk.state = 'roulade';
  for (let i = 0; i < 20; i++) {
    assert.equal(stepMicroduckTransient(rtOk, { dt: MICRODUCK_CTRL_DT, projGravZ: -0.95 }).switchTo, null);
  }
  for (let i = 20; i < MICRODUCK_ROULADE_MIN_STEPS; i++) {
    stepMicroduckTransient(rtOk, { dt: MICRODUCK_CTRL_DT, projGravZ: 0.4 });
  }
  assert.equal(rtOk.rouladeTipped, true);
  const doneOk = stepMicroduckTransient(rtOk, { dt: MICRODUCK_CTRL_DT, projGravZ: -0.92 });
  assert.equal(doneOk.switchTo, 'walk');
  assert.equal(doneOk.needsReset, false);
  assert.equal(doneOk.preserveLastActions, true);

  const rtFail = createMicroduckRuntime();
  rtFail.state = 'roulade';
  let doneFail = null;
  for (let i = 0; i < MICRODUCK_ROULADE_MAX_STEPS; i++) {
    doneFail = stepMicroduckTransient(rtFail, { dt: MICRODUCK_CTRL_DT, projGravZ: 0.2 });
  }
  assert.equal(doneFail.switchTo, 'walk');
  assert.equal(doneFail.needsReset, true);
  assert.equal(doneFail.preserveLastActions, false);
});

test('stepMicroduckTransient handles sit settle and 2.0 s stand-up hand-back, and reset cleans runtime', () => {
  const rt = createMicroduckRuntime();
  rt.state = 'sitstand';
  rt.pendingSitSteps = MICRODUCK_SIT_SETTLE_STEPS;

  for (let i = 0; i < MICRODUCK_SIT_SETTLE_STEPS - 1; i++) {
    assert.equal(stepMicroduckTransient(rt).setSitMode, null);
  }
  assert.equal(stepMicroduckTransient(rt).setSitMode, true);
  assert.equal(rt.sitMode, true);

  rt.sitMode = false;
  rt.standUpSteps = MICRODUCK_STAND_UP_STEPS;
  rt.pendingNextState = 'kick_left';
  for (let i = 0; i < MICRODUCK_STAND_UP_STEPS - 1; i++) {
    assert.equal(stepMicroduckTransient(rt).switchTo, null);
  }
  const res = stepMicroduckTransient(rt);
  assert.equal(res.switchTo, 'kick_left');
  assert.equal(res.preserveLastActions, false);

  rt.postKickLockSteps = 10;
  rt.rouladeTipped = true;
  resetMicroduckRuntime(rt);
  assert.equal(rt.state, 'walk');
  assert.equal(rt.sitMode, false);
  assert.equal(rt.postKickLockSteps, 0);
  assert.equal(rt.rouladeTipped, false);
});

test('PolicyRunner guards against non-finite ONNX actions and preserves lastActions when requested', async () => {
  const runner = new PolicyRunner({
    onnx: { meta: { in_keys: ['policy'], out_keys: ['action'] }, path: './fake.onnx' },
    obs_config: {
      history_length: 1,
      policy: [{ name: 'PrevActions', history_steps: 1 }]
    },
    policy_joint_names: ['j0', 'j1'],
    action_scale: 1.0,
    action_clip: 10
  });

  let nextAction = new Float32Array([0.4, -0.3]);
  runner.module = {
    inKeys: ['policy'],
    outKeys: ['action'],
    isRecurrent: false,
    initInput: () => ({}),
    runInference: async () => [{ action: { data: nextAction, dims: [1, 2] } }, null]
  };
  runner.reset();

  const okTarget = await runner.step({
    jointPos: new Float32Array([0, 0]),
    jointVel: new Float32Array([0, 0]),
    rootPos: new Float32Array([0, 0, 0.12]),
    rootQuat: new Float32Array([1, 0, 0, 0]),
    rootAngVel: new Float32Array([0, 0, 0]),
    cmd: [0, 0, 0]
  });
  assert.ok(Math.abs(okTarget[0] - 0.4) < 1e-6);
  assert.ok(Math.abs(okTarget[1] + 0.3) < 1e-6);

  // Non-finite action must return null and keep previous safe lastActions/target intact.
  nextAction = new Float32Array([Number.NaN, 0.5]);
  const badTarget = await runner.step({
    jointPos: new Float32Array([0, 0]),
    jointVel: new Float32Array([0, 0]),
    rootPos: new Float32Array([0, 0, 0.12]),
    rootQuat: new Float32Array([1, 0, 0, 0]),
    rootAngVel: new Float32Array([0, 0, 0]),
    cmd: [0, 0, 0]
  });
  assert.equal(badTarget, null);
  assert.ok(Math.abs(runner.lastActions[0] - 0.4) < 1e-6);

  // preserveLastActions seeds PrevActions on hot switch.
  runner.reset(null, {
    preserveLastActions: true,
    initialLastActions: new Float32Array([0.25, -0.75])
  });
  assert.ok(Math.abs(runner.obsModules[0].compute()[0] - 0.25) < 1e-6);
  assert.ok(Math.abs(runner.obsModules[0].compute()[1] + 0.75) < 1e-6);
});
