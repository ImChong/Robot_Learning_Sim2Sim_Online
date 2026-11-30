import {
  computeOutputTotalDim,
  computeTotalObsDim
} from '../../simulation/customPlayground/customObsEngine.js';

const INPUT_ERROR_CODES = new Set([
  'obs_dim_mismatch',
  'empty_obs_terms',
  'invalid_input_tensor',
  'unbound_extra_onnx_input',
  'invalid_phase_period',
  'zero_obs_term_dim',
  'unmapped_input_joint',
  'invalid_last_action_index'
]);

const OUTPUT_ERROR_CODES = new Set([
  'action_dim_mismatch',
  'invalid_output_tensor',
  'no_joint_mappings',
  'unmapped_robot_joint',
  'duplicate_robot_joint',
  'unsupported_control_mode'
]);

function formatTemplate(template, vars = {}) {
  let out = String(template ?? '');
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, String(v));
  }
  return out;
}

/**
 * Derive numbered 5-step setup/runtime workflow state for Custom Playground.
 * Tells first-time users which steps are required vs optional, what is done,
 * what still needs attention, and the exact next step to take.
 */
export function buildPlaygroundWorkflowState({
  config = {},
  robotAnalysis = null,
  onnxInfoByPolicyId = new Map(),
  validation = null,
  isRunning = false,
  isPaused = true,
  activeTab = 'model',
  t = {}
} = {}) {
  const errors = Array.isArray(validation?.errors) ? validation.errors : [];
  const modelErrors = errors.filter((e) => e.tab === 'model');
  const policyErrors = errors.filter((e) => e.tab === 'policy');
  const sceneErrors = errors.filter((e) => e.tab === 'scene');
  const runErrors = errors.filter((e) => e.tab === 'run');

  const policies = Array.isArray(config?.policies) ? config.policies : [];
  const activePolicy = policies.find((p) => p.id === config?.activePolicyId) ?? policies[0] ?? null;
  const activeOnnxInfo = activePolicy ? (onnxInfoByPolicyId?.get?.(activePolicy.id) ?? null) : null;

  // --- Step 1: Robot Model (Required) ---
  const modelUploaded = Boolean(robotAnalysis);
  const jointCount = robotAnalysis?.joints?.length ?? 0;
  const modelReady = modelUploaded && jointCount > 0 && modelErrors.length === 0;
  const modelHasError = modelUploaded && modelErrors.length > 0;
  const step1Status = modelReady ? 'done' : (modelHasError ? 'error' : 'todo');

  const step1Items = [
    {
      id: '1.1',
      state: modelUploaded ? 'done' : 'todo',
      text: modelUploaded
        ? formatTemplate(t.wfModelUploadedDone || 'Robot loaded: {name}', {
          name: robotAnalysis.robotName || config?.robot?.entryPath || 'model'
        })
        : (t.wfModelUploadTodo || 'Upload URDF / MJCF (or pick a 1-click example below)')
    },
    {
      id: '1.2',
      state: modelReady ? 'done' : (modelHasError ? 'error' : 'todo'),
      text: modelReady
        ? formatTemplate(t.wfModelJointsDone || 'Parsed {joints} movable joint(s), 0 blocking errors', {
          joints: jointCount
        })
        : (modelHasError
          ? (modelErrors[0]?.message || (t.wfModelParseError || 'Fix model parsing diagnostics below'))
          : (t.wfModelJointsTodo || 'Waiting for robot joints & mesh verification'))
    }
  ];

  // --- Step 2: Policy & I/O (Required) ---
  const activePolicyErrors = activePolicy
    ? policyErrors.filter((e) => !e.policyId || e.policyId === activePolicy.id)
    : policyErrors;
  const onnxMissing = !activePolicy || !activeOnnxInfo;
  const inputErrors = activePolicyErrors.filter((e) => INPUT_ERROR_CODES.has(e.code));
  const outputErrors = activePolicyErrors.filter((e) => OUTPUT_ERROR_CODES.has(e.code));
  const policyReady = Boolean(activePolicy && activeOnnxInfo) && policyErrors.length === 0;
  const policyHasError = !onnxMissing && (inputErrors.length > 0 || outputErrors.length > 0 || policyErrors.length > 0);
  const step2Status = policyReady ? 'done' : (policyHasError ? 'error' : 'todo');

  const obsDim = activePolicy ? computeTotalObsDim(activePolicy) : 0;
  const inputTensor = activeOnnxInfo?.inputs?.find((i) => i.name === activePolicy?.inputTensorName);
  const expectedInDim = inputTensor?.featureDim ?? activeOnnxInfo?.expectedObsDim ?? 0;

  const mappedOutDim = activePolicy ? computeOutputTotalDim(activePolicy) : 0;
  const outputTensor = activeOnnxInfo?.outputs?.find((o) => o.name === activePolicy?.outputTensorName);
  const expectedOutDim = outputTensor?.featureDim ?? activeOnnxInfo?.expectedActionDim ?? 0;

  const step2Items = [];
  if (!modelReady) {
    step2Items.push({
      id: '2.0',
      state: 'todo',
      text: t.wfNeedModelFirst || 'Complete Step 1 (Robot Model) first so joints auto-populate',
      jumpTab: 'model',
      jumpLabel: t.wfGoStep1 || 'Go to Step 1 →'
    });
  }
  step2Items.push({
    id: '2.1',
    state: !onnxMissing ? 'done' : 'todo',
    text: !onnxMissing
      ? formatTemplate(t.wfOnnxUploadedDone || '2.1 ONNX loaded: {file}', {
        file: activePolicy.onnxFileName || 'policy.onnx'
      })
      : (t.wfOnnxUploadTodo || '2.1 Upload an .onnx policy file (and optionally auto-fill JSON / YAML)')
  });
  step2Items.push({
    id: '2.2',
    state: onnxMissing ? 'todo' : (inputErrors.length === 0 ? 'done' : 'error'),
    text: onnxMissing
      ? (t.wfInputMatchWaiting || '2.2 Match Observation inputs to ONNX input tensor')
      : (inputErrors.length === 0
        ? formatTemplate(t.wfInputMatchDone || '2.2 Observation matched ({obs}D / {onnx}D)', {
          obs: obsDim,
          onnx: expectedInDim || obsDim
        })
        : formatTemplate(t.wfInputMatchError || '2.2 Observation mismatch ({obs}D vs ONNX {onnx}D)', {
          obs: obsDim,
          onnx: expectedInDim || '?'
        }))
  });
  step2Items.push({
    id: '2.3',
    state: onnxMissing ? 'todo' : (outputErrors.length === 0 ? 'done' : 'error'),
    text: onnxMissing
      ? (t.wfOutputMapWaiting || '2.3 Map ONNX actions to robot joints & PD gains')
      : (outputErrors.length === 0
        ? formatTemplate(t.wfOutputMapDone || '2.3 Action mapping ready ({mapped}D / {onnx}D)', {
          mapped: mappedOutDim,
          onnx: expectedOutDim || mappedOutDim
        })
        : (outputErrors[0]?.message || formatTemplate(t.wfOutputMapError || '2.3 Output mismatch ({mapped}D vs ONNX {onnx}D)', {
          mapped: mappedOutDim,
          onnx: expectedOutDim || '?'
        })))
  });

  // --- Step 3: Scene Obstacles (Optional) ---
  const obstacleCount = Array.isArray(config?.obstacles) ? config.obstacles.length : 0;
  const sceneHasError = sceneErrors.length > 0;
  const step3Status = sceneHasError ? 'error' : (obstacleCount > 0 ? 'done' : 'optional');
  const step3Items = [
    {
      id: '3.1',
      state: sceneHasError ? 'error' : (obstacleCount > 0 ? 'done' : 'optional'),
      text: sceneHasError
        ? (sceneErrors[0]?.message || (t.wfSceneError || 'Fix missing scene mesh asset'))
        : (obstacleCount > 0
          ? formatTemplate(t.wfSceneHasObjects || '{count} obstacle(s) added in physics scene', { count: obstacleCount })
          : (t.wfSceneOptionalTodo || 'Optional: currently flat ground — add obstacles or skip straight to Step 4'))
    }
  ];

  // --- Global Readiness & Next Recommended Step ---
  const allReady = Boolean(validation?.valid ?? (modelReady && policyReady && !sceneHasError && runErrors.length === 0));
  const nextRecommendedStep = !modelReady
    ? 'model'
    : (!policyReady
      ? 'policy'
      : (sceneHasError
        ? 'scene'
        : (!isRunning ? 'run' : null)));

  // --- Step 4: Run Simulation (Required) ---
  const step4Status = isRunning ? 'running' : (allReady ? 'ready' : 'todo');
  const step4Items = [
    {
      id: '4.1',
      state: modelReady ? 'done' : (modelHasError ? 'error' : 'todo'),
      text: modelReady
        ? (t.wfCheckStep1Done || 'Step 1: Robot model ready')
        : (t.wfCheckStep1Todo || 'Step 1: Upload robot model first'),
      jumpTab: modelReady ? null : 'model',
      jumpLabel: modelReady ? null : (t.wfFixStep1 || 'Go to Step 1 →')
    },
    {
      id: '4.2',
      state: policyReady ? 'done' : (policyHasError ? 'error' : 'todo'),
      text: policyReady
        ? (t.wfCheckStep2Done || 'Step 2: Policy & I/O validated')
        : (t.wfCheckStep2Todo || 'Step 2: Upload ONNX & match I/O dimensions'),
      jumpTab: policyReady ? null : 'policy',
      jumpLabel: policyReady ? null : (t.wfFixStep2 || 'Go to Step 2 →')
    },
    {
      id: '4.3',
      state: sceneHasError ? 'error' : (obstacleCount > 0 ? 'done' : 'optional'),
      text: sceneHasError
        ? (t.wfCheckStep3Error || 'Step 3: Missing custom obstacle mesh')
        : (obstacleCount > 0
          ? formatTemplate(t.wfCheckStep3Done || 'Step 3: {count} obstacle(s) configured', { count: obstacleCount })
          : (t.wfCheckStep3Optional || 'Step 3 (Optional): Flat ground')),
      jumpTab: sceneHasError ? 'scene' : null,
      jumpLabel: sceneHasError ? (t.wfFixStep3 || 'Go to Step 3 →') : null
    },
    {
      id: '4.4',
      state: isRunning ? 'done' : (allReady ? 'ready' : 'todo'),
      text: isRunning
        ? (isPaused
          ? (t.wfSimPaused || 'Simulation paused — click Resume or adjust commands')
          : (t.wfSimRunning || 'Simulation running — drive with sliders or WASD / QE'))
        : (allReady
          ? (t.wfSimReadyStart || 'All checks passed — click Start Simulation below')
          : (t.wfSimBlocked || 'Complete Step 1 & Step 2 above to unlock Start Simulation'))
    }
  ];

  // --- Step 5: Config Export / Cache (Optional) ---
  const step5Items = [
    {
      id: '5.1',
      state: 'optional',
      text: t.wfConfigOptionalDesc || 'Optional: export a shareable .playground.json, import YAML/JSON, or clear IndexedDB cache'
    }
  ];

  const requiredDoneCount = (modelReady ? 1 : 0) + (policyReady ? 1 : 0);
  const requiredTotalCount = 2;

  const badgeLabel = (status, required, runningState) => {
    if (runningState === 'running') {
      return t.wfBadgeRunning || 'Running';
    }
    if (runningState === 'ready') {
      return t.wfBadgeReady || 'Ready to Start';
    }
    if (!required) {
      if (status === 'error') return t.wfBadgeError || 'Needs Fix';
      if (status === 'done') return t.wfBadgeOptionalDone || 'Optional · Configured';
      return t.wfBadgeOptional || 'Optional';
    }
    if (status === 'done') return t.wfBadgeRequiredDone || 'Required · Done';
    if (status === 'error') return t.wfBadgeRequiredError || 'Required · Needs Fix';
    return t.wfBadgeRequiredTodo || 'Required · To Do';
  };

  // Next-step actions per tab
  const step1NextAction = modelReady
    ? (!policyReady
      ? {
        tab: 'policy',
        kind: 'next',
        label: t.wfNextStep2Btn || 'Next: 2. Policy & I/O →',
        hint: t.wfNextStep2Hint || 'Model parsed. Next, upload an ONNX policy and align I/O.'
      }
      : {
        tab: 'run',
        kind: 'next',
        label: t.wfNextStep4Btn || 'Next: 4. Run Simulation →',
        hint: t.wfNextStep4Hint || 'Model and policy are both ready. Jump to Run to start!'
      })
    : {
      tab: 'policy',
      kind: 'preview',
      label: t.wfNextStep2Btn || 'Next: 2. Policy & I/O →',
      hint: t.wfStep1TodoHint || 'Finish uploading a URDF/MJCF or pick a 1-click example first.'
    };

  const step2RemainingCount = step2Items.filter((it) => it.state === 'todo' || it.state === 'error').length;
  const step2NextAction = policyReady
    ? {
      tab: 'run',
      kind: 'next',
      label: t.wfNextStep4Btn || 'Next: 4. Run Simulation →',
      hint: t.wfStep2DoneHint || 'Policy I/O validated! Proceed to Step 4 to run (or add obstacles in Step 3).',
      secondaryTab: 'scene',
      secondaryLabel: t.wfOptionalStep3Btn || '3. Scene (Optional)'
    }
    : (!modelReady
      ? {
        tab: 'model',
        kind: 'fix',
        label: t.wfBackToStep1Btn || 'Go to 1. Model →',
        hint: t.wfNeedModelFirst || 'Upload a robot model in Step 1 before finalizing joint mappings.'
      }
      : {
        tab: 'run',
        kind: 'preview',
        label: t.wfNextStep4Btn || 'Next: 4. Run Simulation →',
        hint: formatTemplate(t.wfStep2RemainingHint || '{count} remaining item(s) in Step 2 before starting simulation.', {
          count: step2RemainingCount
        })
      });

  const step3NextAction = !modelReady
    ? {
      tab: 'model',
      kind: 'fix',
      label: t.wfBackToStep1Btn || 'Go to 1. Model →',
      hint: t.wfNeedModelFirst || 'Complete Step 1 (Robot Model) before running.'
    }
    : (!policyReady
      ? {
        tab: 'policy',
        kind: 'fix',
        label: t.wfGoStep2Btn || 'Go to 2. Policy & I/O →',
        hint: t.wfStep3NeedStep2Hint || 'Complete Step 2 (Policy & I/O) before running simulation.'
      }
      : {
        tab: 'run',
        kind: 'next',
        label: t.wfNextStep4Btn || 'Next: 4. Run Simulation →',
        hint: t.wfStep3ReadyHint || 'Ready! Continue to Step 4 to launch simulation.'
      });

  const firstBlockedTab = !modelReady ? 'model' : (!policyReady ? 'policy' : (sceneHasError ? 'scene' : null));
  const step4NextAction = isRunning
    ? {
      tab: 'scene',
      kind: 'optional',
      label: t.wfEditSceneLiveBtn || '3. Edit Scene Live',
      hint: t.wfStep4LiveHint || 'Simulation is active! Edit 3D obstacles in Step 3 or export config in Step 5.',
      secondaryTab: 'config',
      secondaryLabel: t.wfOptionalStep5Btn || '5. Export Config'
    }
    : (allReady
      ? {
        action: 'start',
        kind: 'start',
        label: t.startSim || 'Start Simulation',
        hint: t.wfStep4ReadyHint || 'Everything is checked. Click Start Simulation now!'
      }
      : {
        tab: firstBlockedTab,
        kind: 'fix',
        label: firstBlockedTab === 'model'
          ? (t.wfBackToStep1Btn || 'Go to 1. Model →')
          : (firstBlockedTab === 'policy'
            ? (t.wfGoStep2Btn || 'Go to 2. Policy & I/O →')
            : (t.wfGoStep3Btn || 'Go to 3. Scene →')),
        hint: t.wfStep4BlockedHint || 'Fix the incomplete required step(s) above before starting.'
      });

  const step5NextAction = nextRecommendedStep
    ? {
      tab: nextRecommendedStep,
      kind: 'next',
      label: nextRecommendedStep === 'model'
        ? (t.wfBackToStep1Btn || 'Go to 1. Model →')
        : (nextRecommendedStep === 'policy'
          ? (t.wfGoStep2Btn || 'Go to 2. Policy & I/O →')
          : (nextRecommendedStep === 'scene'
            ? (t.wfGoStep3Btn || 'Go to 3. Scene →')
            : (t.wfNextStep4Btn || 'Next: 4. Run Simulation →'))),
      hint: t.wfStep5JumpHint || 'Return to your setup workflow when ready.'
    }
    : {
      tab: 'run',
      kind: 'optional',
      label: t.wfGoStep4Btn || 'Go to 4. Run →',
      hint: t.wfStep5RunningHint || 'Simulation is active. Jump back to Step 4 to drive or switch policies.'
    };

  const steps = [
    {
      stepNumber: 1,
      id: 'model',
      tab: 'model',
      label: t.tabModel || 'Model',
      title: t.wfStep1Title || 'Upload or Load Robot Model',
      shortDesc: t.wfStep1Short || 'URDF / MJCF + meshes or 1-click case',
      required: true,
      status: step1Status,
      statusBadgeText: badgeLabel(step1Status, true),
      errorCount: modelErrors.length,
      remainingCount: step1Items.filter((i) => i.state === 'todo' || i.state === 'error').length,
      items: step1Items,
      nextAction: step1NextAction
    },
    {
      stepNumber: 2,
      id: 'policy',
      tab: 'policy',
      label: t.tabPolicy || 'Policy',
      title: t.wfStep2Title || 'Upload ONNX Policy & Match I/O',
      shortDesc: t.wfStep2Short || 'ONNX tensors, Obs dimensions & PD joints',
      required: true,
      status: step2Status,
      statusBadgeText: badgeLabel(step2Status, true),
      errorCount: policyErrors.length,
      remainingCount: step2RemainingCount,
      items: step2Items,
      nextAction: step2NextAction
    },
    {
      stepNumber: 3,
      id: 'scene',
      tab: 'scene',
      label: t.tabScene || 'Scene',
      title: t.wfStep3Title || 'Add 3D Obstacles & Terrain',
      shortDesc: t.wfStep3Short || 'Optional: boxes, ramps, dynamic balls',
      required: false,
      status: step3Status,
      statusBadgeText: badgeLabel(step3Status, false),
      errorCount: sceneErrors.length,
      remainingCount: sceneHasError ? 1 : 0,
      items: step3Items,
      nextAction: step3NextAction
    },
    {
      stepNumber: 4,
      id: 'run',
      tab: 'run',
      label: t.tabRun || 'Run',
      title: t.wfStep4Title || 'Pre-flight Check & Run Simulation',
      shortDesc: t.wfStep4Short || 'Verify checks, launch & drive robot',
      required: true,
      status: step4Status,
      statusBadgeText: badgeLabel(step4Status, true, step4Status),
      errorCount: runErrors.length + modelErrors.length + policyErrors.length + sceneErrors.length,
      remainingCount: isRunning ? 0 : (allReady ? 1 : step4Items.filter((i) => i.state === 'todo' || i.state === 'error').length),
      items: step4Items,
      nextAction: step4NextAction
    },
    {
      stepNumber: 5,
      id: 'config',
      tab: 'config',
      label: t.tabConfig || 'Config',
      title: t.wfStep5Title || 'Export / Import & Local Cache',
      shortDesc: t.wfStep5Short || 'Optional: save or reset workspace',
      required: false,
      status: 'optional',
      statusBadgeText: badgeLabel('optional', false),
      errorCount: 0,
      remainingCount: 0,
      items: step5Items,
      nextAction: step5NextAction
    }
  ];

  const stepsById = Object.fromEntries(steps.map((s) => [s.id, s]));
  const currentStep = stepsById[activeTab] ?? steps[0];

  const headerProgressText = isRunning
    ? (isPaused ? (t.wfHeaderPaused || 'Paused') : (t.wfHeaderRunning || 'Running'))
    : (allReady
      ? formatTemplate(t.wfHeaderReady || 'Ready {done}/{total}', {
        done: requiredDoneCount,
        total: requiredTotalCount
      })
      : formatTemplate(t.wfHeaderProgress || 'Setup {done}/{total}', {
        done: requiredDoneCount,
        total: requiredTotalCount
      }));

  let hudNextLabel = '';
  let hudNextTab = nextRecommendedStep;
  if (!isRunning) {
    if (nextRecommendedStep === 'model') {
      hudNextLabel = formatTemplate(t.wfHudNextStep1 || 'Next: 1. Upload Robot ({done}/{total})', {
        done: requiredDoneCount,
        total: requiredTotalCount
      });
    } else if (nextRecommendedStep === 'policy') {
      hudNextLabel = formatTemplate(t.wfHudNextStep2 || 'Next: 2. Configure Policy ({done}/{total})', {
        done: requiredDoneCount,
        total: requiredTotalCount
      });
    } else if (nextRecommendedStep === 'scene') {
      hudNextLabel = t.wfHudNextStep3 || 'Next: 3. Fix Scene Mesh';
    } else {
      hudNextLabel = t.wfHudNextStep4 || 'Ready · Next: 4. Start Simulation →';
      hudNextTab = 'run';
    }
  }

  return {
    steps,
    stepsById,
    currentStep,
    requiredDoneCount,
    requiredTotalCount,
    allReady,
    nextRecommendedStep,
    headerProgressText,
    hudNextLabel,
    hudNextTab
  };
}
