import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  CustomObsAssembler,
  UNUSED_JOINT_VALUE,
  buildInputSignalCatalog,
  computeOutputTotalDim,
  computeTotalObsDim,
  createInputIndexSlot,
  expandObsTermsToInputSlots
} from '../src/simulation/customPlayground/customObsEngine.js';
import {
  createDefaultPolicyConfig,
  exportPlaygroundConfig,
  importPlaygroundConfig,
  validatePolicyConfig
} from '../src/simulation/customPlayground/configSchema.js';
import { CustomPolicyRunner } from '../src/simulation/customPlayground/customPolicyRunner.js';

function makeDummyState(n, step = 0) {
  const s = step + 1;
  return {
    rootPos: new Float32Array([0.1 * s, -0.05 * s, 0.78]),
    rootQuat: new Float32Array([0.999, 0.01 * s, -0.005 * s, 0.02 * s]),
    rootLinVel: new Float32Array([0.4 + 0.05 * s, -0.1, 0.02]),
    rootAngVel: new Float32Array([0.1 * s, -0.2, 0.3]),
    cmd: new Float32Array([0.6, -0.1, 0.25]),
    jointPos: new Float32Array(n).map((_, i) => 0.02 * (i + 1) + 0.01 * s),
    jointVel: new Float32Array(n).map((_, i) => -0.03 * (i + 1) + 0.005 * s)
  };
}

function makeActionVector(n, step = 0) {
  return new Float32Array(n).map((_, i) => Math.sin((i + 1) * (step + 1) * 0.2) * 0.4);
}

test('buildInputSignalCatalog includes kinematics, commands, robot joints, prev actions, phase, and constant', () => {
  const joints = [
    { index: 0, name: 'hip_a', type: 'hinge', effort: 40 },
    { index: 1, name: 'knee_a', type: 'hinge', effort: 40 }
  ];
  const pol = createDefaultPolicyConfig({ robotJoints: joints });
  pol.jointMappings[1].robotJointName = UNUSED_JOINT_VALUE;

  const catalog = buildInputSignalCatalog(pol, { joints });
  const values = new Set(catalog.map((c) => c.value));
  assert.ok(values.has('projected_gravity:2'));
  assert.ok(values.has('base_ang_vel:0'));
  assert.ok(values.has('velocity_command:2'));
  assert.ok(values.has('joint_pos_rel:hip_a'));
  assert.ok(values.has('joint_pos_abs:knee_a'));
  assert.ok(values.has('joint_vel:knee_a'));
  assert.ok(values.has('last_action:0'));
  assert.ok(values.has('last_action:1'));
  assert.ok(values.has('phase_sin:1'));
  assert.ok(values.has('phase_cos:1'));
  assert.ok(values.has('constant'));
});

test('per_index mode matches obs_terms bit-for-bit across all 4 preset observation architectures', async () => {
  const presets = [
    'berkeley_humanoid_lite_biped.playground.json',
    'g1_amp_urdf.playground.json',
    'unitree_g1_isaaclab_velocity.playground.json',
    'unitree_go2_backflip.playground.json'
  ];

  for (const fname of presets) {
    const raw = await fs.readFile(path.resolve('public/examples/playground', fname), 'utf8');
    const cfg = importPlaygroundConfig(raw);
    const blockPol = cfg.policies[0];
    const indexPol = {
      ...structuredClone(blockPol),
      inputMode: 'per_index',
      inputIndexMappings: expandObsTermsToInputSlots(blockPol)
    };

    assert.equal(computeTotalObsDim(indexPol), computeTotalObsDim(blockPol), `${fname} dim mismatch`);

    const nAct = blockPol.jointMappings.length;
    const asmBlock = new CustomObsAssembler(blockPol);
    const asmIndex = new CustomObsAssembler(indexPol);
    const s0 = makeDummyState(nAct, 0);
    asmBlock.reset(s0);
    asmIndex.reset(s0);

    // Verify phase detection parity & one-shot triggering (Go2 Backflip)
    assert.equal(asmIndex.hasOneShotPhase(), asmBlock.hasOneShotPhase(), `${fname} oneShot parity`);
    if (asmBlock.hasOneShotPhase()) {
      asmBlock.triggerPhase();
      asmIndex.triggerPhase();
    }

    for (let step = 0; step < 8; step++) {
      const state = makeDummyState(nAct, step);
      const outA = asmBlock.compute(state);
      const outB = asmIndex.compute(state);
      assert.equal(outB.length, outA.length);
      for (let i = 0; i < outA.length; i++) {
        assert.ok(
          Math.abs(outA[i] - outB[i]) < 1e-6,
          `${fname} step=${step} idx=${i} diff: block=${outA[i]} index=${outB[i]}`
        );
      }
      const act = makeActionVector(nAct, step);
      asmBlock.recordAction(act);
      asmIndex.recordAction(act);
      asmBlock.advancePhase(0.02);
      asmIndex.advancePhase(0.02);
    }
  }
});

test('per_index stacking, channel_major layout, constant value, and allRobotJointPos lookup', () => {
  const pol = createDefaultPolicyConfig({
    robotJoints: [
      { index: 0, name: 'j_zero', type: 'hinge', effort: 50 },
      { index: 1, name: 'j_one', type: 'hinge', effort: 50 }
    ]
  });
  pol.jointMappings[0].defaultPos = 0.5;
  pol.jointMappings[1].robotJointName = UNUSED_JOINT_VALUE;

  pol.inputMode = 'per_index';
  pol.globalHistoryLength = 2;
  pol.globalHistoryOrder = 'oldest_first';
  pol.globalStackLayout = 'channel_major';
  pol.inputIndexMappings = [
    createInputIndexSlot('joint_pos_rel:j_zero', { stackLength: 2, stackOrder: 'newest_first', scale: 2 }),
    createInputIndexSlot('joint_vel:j_uncontrolled', { stackLength: 1, scale: 1 }),
    createInputIndexSlot('constant', { constValue: 3.5, stackLength: 1 })
  ];

  // Frame dim = 2 + 1 + 1 = 4; Global = 2 -> total 8
  assert.equal(computeTotalObsDim(pol), 8);

  const robotJointIndexByName = new Map([
    ['j_uncontrolled', 0],
    ['j_zero', 1]
  ]);

  const asm = new CustomObsAssembler(pol);
  asm.reset({
    rootQuat: [1, 0, 0, 0],
    rootAngVel: [0, 0, 0],
    rootLinVel: [0, 0, 0],
    cmd: [0, 0, 0],
    jointPos: new Float32Array([0.6, 0]),
    jointVel: new Float32Array([0, 0]),
    allRobotJointPos: new Float32Array([0.1, 0.6]),
    allRobotJointVel: new Float32Array([9.0, 1.0]),
    robotJointIndexByName
  });

  // Step 1: j_zero moves from 0.6 -> 0.8 (rel: 0.3 * 2 = 0.6), j_uncontrolled vel = 7.0
  const out = asm.compute({
    rootQuat: [1, 0, 0, 0],
    rootAngVel: [0, 0, 0],
    rootLinVel: [0, 0, 0],
    cmd: [0, 0, 0],
    jointPos: new Float32Array([0.8, 0]),
    jointVel: new Float32Array([0, 0]),
    allRobotJointPos: new Float32Array([0.1, 0.8]),
    allRobotJointVel: new Float32Array([7.0, 1.0]),
    robotJointIndexByName
  });

  // Step 0 frame = [0.2, 0.2, 9.0, 3.5]; Step 1 frame = [0.6, 0.2, 7.0, 3.5]
  // channel_major (F=4, H=2): [ch0(t0), ch0(t1), ch1(t0), ch1(t1), ch2(t0), ch2(t1), ch3(t0), ch3(t1)]
  const expected = [0.2, 0.6, 0.2, 0.2, 9.0, 7.0, 3.5, 3.5];
  for (let i = 0; i < expected.length; i++) {
    assert.ok(Math.abs(out[i] - expected[i]) < 1e-5, `idx ${i}: expected ${expected[i]}, got ${out[i]}`);
  }
});

test('CustomPolicyRunner handles output stacking (frame_major, channel_major, execute_chunk) and unused slots', async () => {
  const pol = createDefaultPolicyConfig({
    robotJoints: [
      { index: 0, name: 'j0', type: 'hinge', effort: 50 },
      { index: 1, name: 'j1', type: 'hinge', effort: 50 }
    ]
  });
  pol.jointMappings[0].defaultPos = 1.0;
  pol.jointMappings[0].actionScale = 1.0;
  pol.jointMappings[1].robotJointName = UNUSED_JOINT_VALUE;
  pol.outputStackLength = 3;
  pol.outputStackLayout = 'channel_major';
  pol.outputChunkMode = 'execute_chunk';

  assert.equal(computeOutputTotalDim(pol), 6);

  pol.inputMode = 'per_index';
  pol.inputIndexMappings = Array.from({ length: 12 }, () => createInputIndexSlot('constant'));

  // Validation allows UNUSED_JOINT_VALUE when output dimension matches 2*3 = 6
  const onnxInfo = {
    inputs: [{ name: 'obs', dtype: 'float32', shape: [1, 12], featureDim: 12 }],
    outputs: [{ name: 'actions', dtype: 'float32', shape: [1, 6], featureDim: 6 }],
    primaryInputName: 'obs',
    primaryOutputName: 'actions'
  };
  const valid = validatePolicyConfig(pol, onnxInfo, new Set(['j0', 'j1']));
  assert.equal(valid.valid, true, JSON.stringify(valid.errors));

  let inferCalls = 0;
  const mockSession = {
    inputNames: ['obs'],
    outputNames: ['actions'],
    async run() {
      inferCalls += 1;
      // channel_major (2 joints x 3 steps): [j0_s0, j0_s1, j0_s2, j1_s0, j1_s1, j1_s2]
      const base = inferCalls * 10;
      return {
        actions: {
          data: new Float32Array([base + 0.1, base + 0.2, base + 0.3, 0.5, 0.6, 0.7])
        }
      };
    }
  };

  const state = makeDummyState(2, 0);

  // Step 0 -> infer #1, picks step0 = 10.1 (clipped to 10.0), target = 1.0 + 10.0 = 11.0
  pol.actionClip = 100;
  const runner2 = new CustomPolicyRunner(pol, onnxInfo, { session: mockSession });
  runner2.reset(state);

  const t0 = await runner2.step(state, 0.02);
  assert.equal(inferCalls, 1);
  assert.ok(Math.abs(t0[0] - 11.1) < 1e-4);

  // Steps 1 and 2 reuse cached chunk without calling session.run()
  const t1 = await runner2.step(state, 0.02);
  assert.equal(inferCalls, 1);
  assert.ok(Math.abs(t1[0] - 11.2) < 1e-4);

  const t2 = await runner2.step(state, 0.02);
  assert.equal(inferCalls, 1);
  assert.ok(Math.abs(t2[0] - 11.3) < 1e-4);

  // Step 3 triggers new ONNX inference (#2)
  const t3 = await runner2.step(state, 0.02);
  assert.equal(inferCalls, 2);
  assert.ok(Math.abs(t3[0] - 21.1) < 1e-4);

  // Check frame_major + use_last
  pol.outputStackLayout = 'frame_major';
  pol.outputChunkMode = 'use_last';
  const runner3 = new CustomPolicyRunner(pol, onnxInfo, { session: mockSession });
  runner3.reset(state);
  const tl = await runner3.step(state, 0.02);
  // infer #3 -> [30.1, 30.2, | 30.3, 0.5, | 0.6, 0.7] -> last frame idx=2 -> j0 is 0.6!
  assert.equal(inferCalls, 3);
  assert.ok(Math.abs(tl[0] - (1.0 + 0.6)) < 1e-4);
});

test('exportPlaygroundConfig and importPlaygroundConfig round-trip per-index and stacking settings', () => {
  const pol = createDefaultPolicyConfig({
    robotJoints: [{ index: 0, name: 'hip', type: 'hinge', effort: 40 }]
  });
  pol.inputMode = 'per_index';
  pol.globalHistoryLength = 3;
  pol.globalStackLayout = 'channel_major';
  pol.inputIndexMappings = [
    createInputIndexSlot('joint_pos_rel:hip', { stackLength: 4, stackOrder: 'newest_first' }),
    createInputIndexSlot('constant', { constValue: -1.25 })
  ];
  pol.outputStackLength = 2;
  pol.outputStackLayout = 'channel_major';
  pol.outputChunkMode = 'execute_chunk';

  const cfg = {
    robot: { entryPath: 'r.urdf', floatingBase: true, rootPos: [0, 0, 0.5] },
    sim: { timestep: 0.005, decimation: 4 },
    commands: { vx: 0, vy: 0, yawRate: 0 },
    activePolicyId: pol.id,
    policies: [pol],
    obstacles: []
  };

  const json = exportPlaygroundConfig(cfg);
  const imported = importPlaygroundConfig(json);
  const rp = imported.policies[0];
  assert.equal(rp.inputMode, 'per_index');
  assert.equal(rp.globalHistoryLength, 3);
  assert.equal(rp.globalStackLayout, 'channel_major');
  assert.equal(rp.inputIndexMappings.length, 2);
  assert.equal(rp.inputIndexMappings[0].stackLength, 4);
  assert.equal(rp.inputIndexMappings[1].constValue, -1.25);
  assert.equal(rp.outputStackLength, 2);
  assert.equal(rp.outputStackLayout, 'channel_major');
  assert.equal(rp.outputChunkMode, 'execute_chunk');
});
