import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPlaygroundWorkflowState } from '../src/components/playground/playgroundWorkflow.js';
import { playgroundTranslations } from '../src/components/playground/playgroundI18n.js';
import {
  createDefaultPlaygroundConfig,
  createDefaultPolicyConfig,
  validatePlaygroundConfig
} from '../src/simulation/customPlayground/configSchema.js';

function makeRobotAnalysis(joints = ['hip_l', 'knee_l', 'hip_r', 'knee_r'], diagnostics = []) {
  return {
    robotName: 'demo_biped',
    format: 'urdf',
    joints: joints.map((name) => ({ name, type: 'hinge' })),
    diagnostics
  };
}

function makeOnnxInfo(inDim = 15, outDim = 4) {
  return {
    primaryInputName: 'obs',
    primaryOutputName: 'actions',
    expectedObsDim: inDim,
    expectedActionDim: outDim,
    inputs: [{ name: 'obs', shape: [1, inDim], featureDim: inDim, dtype: 'float32' }],
    outputs: [{ name: 'actions', shape: [1, outDim], featureDim: outDim, dtype: 'float32' }]
  };
}

function makeMatchingPolicy(joints = ['hip_l', 'knee_l', 'hip_r', 'knee_r']) {
  const pol = createDefaultPolicyConfig({
    name: 'Walk',
    robotJoints: joints.map((name) => ({ name, type: 'hinge' }))
  });
  pol.onnxFileName = 'walk.onnx';
  pol.inputTensorName = 'obs';
  pol.outputTensorName = 'actions';
  return pol;
}

test('buildPlaygroundWorkflowState guides empty workspace as 0/2 starting at Step 1', () => {
  const config = createDefaultPlaygroundConfig();
  const validation = validatePlaygroundConfig({
    config,
    robotAnalysis: null,
    onnxInfoByPolicyId: new Map(),
    uploadedSceneMeshes: new Map()
  });

  const wf = buildPlaygroundWorkflowState({
    config,
    robotAnalysis: null,
    onnxInfoByPolicyId: new Map(),
    validation,
    isRunning: false,
    isPaused: true,
    activeTab: 'model',
    t: playgroundTranslations.zh
  });

  assert.equal(wf.requiredDoneCount, 0);
  assert.equal(wf.requiredTotalCount, 2);
  assert.equal(wf.allReady, false);
  assert.equal(wf.nextRecommendedStep, 'model');
  assert.equal(wf.headerProgressText, '准备 0/2');
  assert.equal(wf.stepsById.model.status, 'todo');
  assert.equal(wf.stepsById.policy.status, 'todo');
  assert.equal(wf.stepsById.scene.status, 'optional');
  assert.equal(wf.stepsById.run.status, 'todo');
  assert.equal(wf.stepsById.config.status, 'optional');
  assert.equal(wf.stepsById.policy.items[0].jumpTab, 'model');
  assert.equal(wf.stepsById.run.items[0].jumpTab, 'model');
  assert.equal(wf.stepsById.run.items[1].jumpTab, 'policy');
});

test('buildPlaygroundWorkflowState surfaces model parsing error on Step 1', () => {
  const config = createDefaultPlaygroundConfig();
  const robotAnalysis = makeRobotAnalysis(
    ['j1'],
    [{ code: 'urdf_unsupported_mesh_format', severity: 'warning', message: '.dae unsupported' }]
  );
  const validation = validatePlaygroundConfig({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: new Map(),
    uploadedSceneMeshes: new Map()
  });

  const wf = buildPlaygroundWorkflowState({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: new Map(),
    validation,
    isRunning: false,
    isPaused: true,
    activeTab: 'model',
    t: playgroundTranslations.en
  });

  assert.equal(wf.stepsById.model.status, 'error');
  assert.equal(wf.stepsById.model.errorCount, 1);
  assert.equal(wf.stepsById.model.items[1].state, 'error');
  assert.equal(wf.requiredDoneCount, 0);
  assert.equal(wf.nextRecommendedStep, 'model');
});

test('buildPlaygroundWorkflowState advances 1/2 -> ONNX dim mismatch -> 2/2 Ready -> Running', () => {
  const joints = ['hip_l', 'knee_l', 'hip_r', 'knee_r'];
  const robotAnalysis = makeRobotAnalysis(joints);
  const config = createDefaultPlaygroundConfig();
  const pol = makeMatchingPolicy(joints);
  pol.onnxFileName = '';
  config.policies = [pol];
  config.activePolicyId = pol.id;

  // 1/2: Robot ready, ONNX not uploaded yet
  let validation = validatePlaygroundConfig({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: new Map(),
    uploadedSceneMeshes: new Map()
  });
  let wf = buildPlaygroundWorkflowState({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: new Map(),
    validation,
    activeTab: 'model',
    t: playgroundTranslations.en
  });
  assert.equal(wf.requiredDoneCount, 1);
  assert.equal(wf.stepsById.model.status, 'done');
  assert.equal(wf.stepsById.policy.status, 'todo');
  assert.equal(wf.nextRecommendedStep, 'policy');
  assert.equal(wf.headerProgressText, 'Setup 1/2');
  assert.equal(wf.stepsById.model.nextAction.tab, 'policy');

  // Upload ONNX with 99D expected input -> 2.1 done, 2.2 error
  pol.onnxFileName = 'walk.onnx';
  const badOnnxMap = new Map([[pol.id, makeOnnxInfo(99, 4)]]);
  validation = validatePlaygroundConfig({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: badOnnxMap,
    uploadedSceneMeshes: new Map()
  });
  wf = buildPlaygroundWorkflowState({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: badOnnxMap,
    validation,
    activeTab: 'policy',
    t: playgroundTranslations.zh
  });
  assert.equal(wf.stepsById.policy.status, 'error');
  assert.equal(wf.stepsById.policy.items.find((i) => i.id === '2.1').state, 'done');
  assert.equal(wf.stepsById.policy.items.find((i) => i.id === '2.2').state, 'error');
  assert.match(wf.stepsById.policy.items.find((i) => i.id === '2.2').text, /99D/);
  assert.equal(wf.stepsById.policy.items.find((i) => i.id === '2.3').state, 'done');

  // Fix ONNX expected input dim to 21D -> 2/2 Ready
  const goodOnnxMap = new Map([[pol.id, makeOnnxInfo(21, 4)]]);
  validation = validatePlaygroundConfig({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: goodOnnxMap,
    uploadedSceneMeshes: new Map()
  });
  wf = buildPlaygroundWorkflowState({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: goodOnnxMap,
    validation,
    isRunning: false,
    activeTab: 'policy',
    t: playgroundTranslations.en
  });
  assert.equal(wf.requiredDoneCount, 2);
  assert.equal(wf.allReady, true);
  assert.equal(wf.stepsById.policy.status, 'done');
  assert.equal(wf.stepsById.run.status, 'ready');
  assert.equal(wf.nextRecommendedStep, 'run');
  assert.equal(wf.headerProgressText, 'Ready 2/2');
  assert.equal(wf.stepsById.policy.nextAction.tab, 'run');
  assert.equal(wf.stepsById.policy.nextAction.secondaryTab, 'scene');

  // Optional Step 3 with obstacle
  config.obstacles.push({ id: 'obs_1', name: 'Box', kind: 'box' });
  validation = validatePlaygroundConfig({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: goodOnnxMap,
    uploadedSceneMeshes: new Map()
  });
  wf = buildPlaygroundWorkflowState({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: goodOnnxMap,
    validation,
    isRunning: true,
    isPaused: false,
    activeTab: 'run',
    t: playgroundTranslations.zh
  });
  assert.equal(wf.stepsById.scene.status, 'done');
  assert.equal(wf.stepsById.run.status, 'running');
  assert.equal(wf.nextRecommendedStep, null);
  assert.equal(wf.headerProgressText, '运行中');
  assert.equal(wf.stepsById.run.nextAction.tab, 'scene');
});

test('buildPlaygroundWorkflowState catches missing scene mesh in Step 3', () => {
  const joints = ['hip_l', 'knee_l', 'hip_r', 'knee_r'];
  const robotAnalysis = makeRobotAnalysis(joints);
  const config = createDefaultPlaygroundConfig();
  const pol = makeMatchingPolicy(joints);
  config.policies = [pol];
  config.activePolicyId = pol.id;
  config.obstacles.push({ id: 'obs_mesh', name: 'RampMesh', kind: 'mesh', meshFile: 'missing.stl' });
  const goodOnnxMap = new Map([[pol.id, makeOnnxInfo(21, 4)]]);

  const validation = validatePlaygroundConfig({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: goodOnnxMap,
    uploadedSceneMeshes: new Map()
  });
  const wf = buildPlaygroundWorkflowState({
    config,
    robotAnalysis,
    onnxInfoByPolicyId: goodOnnxMap,
    validation,
    activeTab: 'run',
    t: playgroundTranslations.en
  });

  assert.equal(wf.stepsById.scene.status, 'error');
  assert.equal(wf.nextRecommendedStep, 'scene');
  assert.equal(wf.stepsById.run.items[2].jumpTab, 'scene');
});

test('workflow i18n keys exist and are non-empty in both EN and ZH', () => {
  const wfKeys = [
    'wfHeaderProgress', 'wfHeaderReady', 'wfHeaderRunning', 'wfHeaderPaused',
    'wfBadgeRequiredTodo', 'wfBadgeRequiredDone', 'wfBadgeRequiredError',
    'wfBadgeOptional', 'wfBadgeOptionalDone', 'wfBadgeError', 'wfBadgeReady', 'wfBadgeRunning',
    'wfNextLabel', 'wfChecklistAria', 'wfStepPrefix',
    'wfStepStatusSrDone', 'wfStepStatusSrError', 'wfStepStatusSrTodo',
    'wfStepStatusSrOptional', 'wfStepStatusSrReady', 'wfStepStatusSrRunning',
    'wfStep1Title', 'wfStep1Short', 'wfStep2Title', 'wfStep2Short',
    'wfStep3Title', 'wfStep3Short', 'wfStep4Title', 'wfStep4Short', 'wfStep5Title', 'wfStep5Short',
    'wfModelUploadedDone', 'wfModelUploadTodo', 'wfModelJointsDone', 'wfModelJointsTodo',
    'wfModelParseError', 'wfNeedModelFirst', 'wfGoStep1',
    'wfOnnxUploadedDone', 'wfOnnxUploadTodo', 'wfInputMatchWaiting', 'wfInputMatchDone', 'wfInputMatchError',
    'wfOutputMapWaiting', 'wfOutputMapDone', 'wfOutputMapError',
    'wfSceneOptionalTodo', 'wfSceneHasObjects', 'wfSceneError',
    'wfCheckStep1Done', 'wfCheckStep1Todo', 'wfCheckStep2Done', 'wfCheckStep2Todo',
    'wfCheckStep3Optional', 'wfCheckStep3Done', 'wfCheckStep3Error',
    'wfSimPaused', 'wfSimRunning', 'wfSimReadyStart', 'wfSimBlocked',
    'wfFixStep1', 'wfFixStep2', 'wfFixStep3', 'wfConfigOptionalDesc',
    'wfNextStep2Btn', 'wfNextStep2Hint', 'wfNextStep4Btn', 'wfNextStep4Hint',
    'wfStep1TodoHint', 'wfStep2DoneHint', 'wfOptionalStep3Btn', 'wfBackToStep1Btn',
    'wfGoStep2Btn', 'wfGoStep3Btn', 'wfGoStep4Btn', 'wfStep2RemainingHint',
    'wfStep3NeedStep2Hint', 'wfStep3ReadyHint', 'wfEditSceneLiveBtn', 'wfOptionalStep5Btn',
    'wfStep4LiveHint', 'wfStep4ReadyHint', 'wfStep4BlockedHint', 'wfStep5JumpHint', 'wfStep5RunningHint',
    'wfHudNextStep1', 'wfHudNextStep2', 'wfHudNextStep3', 'wfHudNextStep4',
    'roadmapTitle', 'roadmapSubtitle', 'roadmapStartBtn', 'roadmapExamplesBtn'
  ];

  for (const lang of ['en', 'zh']) {
    const dict = playgroundTranslations[lang];
    for (const k of wfKeys) {
      assert.equal(typeof dict[k], 'string', `Missing ${lang}.${k}`);
      assert.ok(dict[k].trim().length > 0, `Empty ${lang}.${k}`);
    }
  }
});
