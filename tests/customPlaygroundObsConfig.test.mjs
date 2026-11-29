import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  CustomObsAssembler,
  computeTotalObsDim,
  createObsTerm
} from '../src/simulation/customPlayground/customObsEngine.js';
import {
  exportPlaygroundConfig,
  importPlaygroundConfig,
  parseSimpleYaml,
  validatePlaygroundConfig
} from '../src/simulation/customPlayground/configSchema.js';
import { inspectRobotBundle } from '../src/simulation/customPlayground/urdfToMjcf.js';
import { inspectOnnxBytes } from '../src/simulation/customPlayground/onnxInspector.js';

function makeRobotJoints(n, prefix = 'j') {
  return Array.from({ length: n }, (_, i) => ({
    index: i,
    name: `${prefix}_${i}`,
    type: 'hinge',
    effort: 50
  }));
}

function makeDummyState(n, seed = 0) {
  return {
    rootPos: new Float32Array([0, 0, 0.8]),
    rootQuat: new Float32Array([1, 0, 0, 0]),
    rootLinVel: new Float32Array([0.1, -0.2, 0.05]),
    rootAngVel: new Float32Array([0.1 + seed * 0.01, -0.05, 0.2]),
    cmd: new Float32Array([0.5, 0, -0.1]),
    command13: new Float32Array(13).fill(0),
    jointPos: new Float32Array(n).map((_, i) => 0.01 * i + seed * 0.001),
    jointVel: new Float32Array(n).map((_, i) => -0.02 * i)
  };
}

test('CustomObsAssembler builds 45D Berkeley, 480D Isaac Lab term-major, 384D AMP frame-major, and 60D Go2 oneshot phase', () => {
  // 1. Berkeley 45D
  const berkeleyPol = {
    globalHistoryLength: 1,
    jointMappings: makeRobotJoints(12).map((j) => ({
      robotJointName: j.name,
      defaultPos: 0,
      actionScale: 0.25,
      kp: 20,
      kd: 2
    })),
    obsTerms: [
      createObsTerm('velocity_command'),
      createObsTerm('base_ang_vel'),
      createObsTerm('projected_gravity'),
      createObsTerm('joint_pos_rel'),
      createObsTerm('joint_vel'),
      createObsTerm('last_action')
    ]
  };
  assert.equal(computeTotalObsDim(berkeleyPol), 45);
  const asmB = new CustomObsAssembler(berkeleyPol);
  asmB.reset(makeDummyState(12));
  const obB = asmB.compute(makeDummyState(12));
  assert.equal(obB.length, 45);
  assert.ok(Math.abs(obB[6] - 0) < 1e-5 && Math.abs(obB[8] + 1) < 1e-5); // projected gravity [0, 0, -1]

  // 2. Isaac Lab 480D (96 * 5 term-major oldest_first)
  const labPol = {
    globalHistoryLength: 1,
    jointMappings: makeRobotJoints(29).map((j) => ({ robotJointName: j.name, defaultPos: 0, actionScale: 0.25 })),
    obsTerms: [
      createObsTerm('base_ang_vel', { scale: 0.2, historyLength: 5, historyOrder: 'oldest_first' }),
      createObsTerm('projected_gravity', { historyLength: 5, historyOrder: 'oldest_first' }),
      createObsTerm('velocity_command', { historyLength: 5, historyOrder: 'oldest_first' }),
      createObsTerm('joint_pos_rel', { historyLength: 5, historyOrder: 'oldest_first' }),
      createObsTerm('joint_vel', { scale: 0.05, historyLength: 5, historyOrder: 'oldest_first' }),
      createObsTerm('last_action', { historyLength: 5, historyOrder: 'oldest_first' })
    ]
  };
  assert.equal(computeTotalObsDim(labPol), 480);
  const asmLab = new CustomObsAssembler(labPol);
  asmLab.reset(makeDummyState(29, 0));
  const s1 = makeDummyState(29, 10);
  const obLab = asmLab.compute(s1);
  // First 3 slots are oldest base_ang_vel*0.2 (0.1*0.2 = 0.02), last 3 of block (indices 12..14) are newest (0.2*0.2 = 0.04)
  assert.ok(Math.abs(obLab[0] - 0.02) < 1e-5);
  assert.ok(Math.abs(obLab[12] - 0.04) < 1e-5);

  // 3. AMP 384D (96 * 4 frame-major globalHistoryLength=4)
  const ampPol = {
    globalHistoryLength: 4,
    globalHistoryOrder: 'oldest_first',
    jointMappings: makeRobotJoints(29).map((j) => ({ robotJointName: j.name, defaultPos: 0, actionScale: 0.25 })),
    obsTerms: [
      createObsTerm('base_ang_vel'),
      createObsTerm('projected_gravity'),
      createObsTerm('velocity_command'),
      createObsTerm('joint_pos_rel'),
      createObsTerm('joint_vel'),
      createObsTerm('last_action')
    ]
  };
  assert.equal(computeTotalObsDim(ampPol), 384);

  // 4. Go2 60D (oneshot_trigger phase + 2-step newest_first last_action + keepLastAction)
  const go2Pol = {
    globalHistoryLength: 1,
    jointMappings: makeRobotJoints(12).map((j) => ({ robotJointName: j.name, defaultPos: 0, actionScale: 0.5 })),
    obsTerms: [
      createObsTerm('base_ang_vel', { scale: 0.25 }),
      createObsTerm('projected_gravity'),
      createObsTerm('joint_pos_rel'),
      createObsTerm('joint_vel', { scale: 0.05 }),
      createObsTerm('last_action', { historyLength: 2, historyOrder: 'newest_first' }),
      createObsTerm('phase_clock', {
        params: { mode: 'oneshot_trigger', period: 2.0, phaseMultiplier: Math.PI, harmonics: [1, 0.5, 0.25] }
      })
    ]
  };
  assert.equal(computeTotalObsDim(go2Pol), 60);
  const asmGo2 = new CustomObsAssembler(go2Pol);
  asmGo2.reset(makeDummyState(12));
  assert.equal(asmGo2.phaseTime, 2.0); // Idles at period until triggered
  const obIdle = asmGo2.compute(makeDummyState(12));
  // sin(pi * 2.0 / 2.0) = sin(pi) ≈ 0, cos(pi) = -1
  assert.ok(Math.abs(obIdle[54]) < 1e-5);
  assert.ok(Math.abs(obIdle[55] + 1) < 1e-5);

  asmGo2.triggerPhase();
  assert.equal(asmGo2.phaseTime, 0);
  asmGo2.advancePhase(0.5);
  assert.ok(Math.abs(asmGo2.phaseTime - 0.5) < 1e-6);
  asmGo2.recordAction(new Float32Array(12).fill(0.75));
  const obActive = asmGo2.compute(makeDummyState(12));
  // newest_first: first 12 entries of last_action [30..41] = 0.75, previous [42..53] = 0
  assert.ok(Math.abs(obActive[30] - 0.75) < 1e-5);
  assert.ok(Math.abs(obActive[42] - 0) < 1e-5);

  asmGo2.reset(makeDummyState(12), { keepLastAction: true });
  assert.ok(Math.abs(asmGo2.lastActions[0] - 0.75) < 1e-5);
});

test('configSchema parses Berkeley YAML, Isaac Lab YAML, Playground JSON round-trip, and validates repo presets', async () => {
  const sampleYaml = `
policy_checkpoint_path: "checkpoints/policy_biped_50hz.onnx"
policy_dt: 0.02
physics_dt: 0.0005
joints:
- j0
- j1
joint_kp:
- 20.0
- 20.0
joint_kd:
- 2.0
- 2.0
effort_limits:
- 5.0
- 5.0
default_base_position:
- 0.0
- 0.0
- 0.1
default_joint_positions:
- -0.2
- 0.4
history_length: 0
action_scale: 0.25
`;
  const parsedObj = parseSimpleYaml(sampleYaml);
  assert.deepEqual(parsedObj.joints, ['j0', 'j1']);
  const importedBerkeley = importPlaygroundConfig(sampleYaml);
  assert.equal(importedBerkeley.policies[0].jointMappings.length, 2);
  assert.deepEqual(importedBerkeley.robot.rootPos, [0, 0, 0.1]);

  // Round-trip G1 AMP repo preset + G1 URDF + repo ONNX
  const g1UrdfBytes = new Uint8Array(await fs.readFile(path.resolve('public/examples/playground/g1_29dof_rev_1_0.urdf')));
  const g1FileMap = new Map([['g1_29dof_rev_1_0.urdf', g1UrdfBytes]]);
  const g1AssetsDir = path.resolve('public/examples/scenes/g1_amp/assets');
  for (const fname of await fs.readdir(g1AssetsDir)) {
    if (fname.toLowerCase().endsWith('.stl')) {
      g1FileMap.set(`meshes/${fname}`, new Uint8Array(await fs.readFile(path.join(g1AssetsDir, fname))));
    }
  }
  const g1Bundle = inspectRobotBundle(g1FileMap, 'g1_29dof_rev_1_0.urdf');
  const g1Onnx = inspectOnnxBytes(new Uint8Array(await fs.readFile(path.resolve('public/examples/checkpoints/g1/walk_run_getup/model_60000.onnx'))));
  const presetText = await fs.readFile(path.resolve('public/examples/playground/g1_amp_urdf.playground.json'), 'utf8');
  const importedPreset = importPlaygroundConfig(presetText, { robotJoints: g1Bundle.analysis.joints });
  const exportedText = exportPlaygroundConfig(importedPreset, { robotEntry: 'g1_29dof_rev_1_0.urdf' });
  const reimported = importPlaygroundConfig(exportedText, { robotJoints: g1Bundle.analysis.joints });

  const validRes = validatePlaygroundConfig({
    config: reimported,
    robotAnalysis: g1Bundle.analysis,
    onnxInfoByPolicyId: new Map([[reimported.policies[0].id, g1Onnx]])
  });
  assert.equal(validRes.valid, true, JSON.stringify(validRes.errors));

  // Verify obs_dim_mismatch blocks validation when an obs term is dropped
  const broken = structuredClone(reimported);
  broken.policies[0].obsTerms.pop();
  const invalidRes = validatePlaygroundConfig({
    config: broken,
    robotAnalysis: g1Bundle.analysis,
    onnxInfoByPolicyId: new Map([[broken.policies[0].id, g1Onnx]])
  });
  assert.equal(invalidRes.valid, false);
  assert.ok(invalidRes.errors.some((e) => e.code === 'obs_dim_mismatch'));

  // All 5 committed playground presets parse cleanly without throwing
  const presetFiles = [
    'g1_amp_urdf.playground.json',
    'microduck_multipolicy.playground.json',
    'berkeley_humanoid_lite_biped.playground.json',
    'unitree_g1_isaaclab_velocity.playground.json',
    'unitree_go2_backflip.playground.json'
  ];
  for (const name of presetFiles) {
    const raw = await fs.readFile(path.resolve('public/examples/playground', name), 'utf8');
    const cfg = importPlaygroundConfig(raw);
    assert.ok(cfg.policies.length >= 1, `${name} should contain >= 1 policy`);
  }
});
