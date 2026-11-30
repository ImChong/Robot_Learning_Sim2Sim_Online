import {
  UNUSED_JOINT_VALUE,
  computeObsTermDim,
  computeOutputTotalDim,
  computeTotalObsDim,
  createObsTerm,
  parseInputSignalSource
} from './customObsEngine.js';

export const PLAYGROUND_CONFIG_FORMAT = 'sim2sim-playground-config-v1';

export function createDefaultSimConfig() {
  return {
    timestep: 0.005,
    decimation: 4,
    integrator: 'implicitfast',
    cameraFollow: true,
    renderScale: 1.5,
    reflectionQuality: 2,
    autoRepeatPhase: false
  };
}

export function createDefaultRobotOptions(suggestedRootPos = [0, 0, 0]) {
  return {
    entryPath: null,
    floatingBase: true,
    rootPos: [...suggestedRootPos],
    enableSelfCollision: false,
    skipUnsupportedMeshes: false,
    autoInjectActuators: true,
    defaultArmature: 0.01,
    defaultDamping: 0.05,
    defaultFrictionLoss: 0.0
  };
}

export function createJointMappingsFromRobot(robotJoints = []) {
  return robotJoints.map((j, idx) => ({
    policyIndex: idx,
    policyJointName: j.name,
    robotJointName: j.name,
    defaultPos: 0.0,
    actionScale: 0.25,
    actionOffset: 0.0,
    kp: 40.0,
    kd: 2.0,
    effortLimit: Number.isFinite(j.effort) && j.effort > 0 ? j.effort : 100.0
  }));
}

export function createDefaultPolicyConfig(options = {}) {
  const id = options.id || `pol_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const onnxInfo = options.onnxInfo ?? null;
  const robotJoints = options.robotJoints ?? [];
  const jointMappings = createJointMappingsFromRobot(robotJoints);

  return {
    id,
    name: options.name || 'Policy 1',
    onnxFileName: options.onnxFileName || '',
    inputTensorName: onnxInfo?.primaryInputName ?? 'obs',
    outputTensorName: onnxInfo?.primaryOutputName ?? 'actions',
    extraInputBindings: {}, // optional bindings for non-primary inputs
    controlMode: 'target_position_pd', // v1 strictly enforces target joint position + PD
    useMujocoPositionActuator: false,
    actionClip: 10.0,
    inputMode: 'obs_terms', // 'obs_terms' | 'per_index'
    globalHistoryLength: 1,
    globalHistoryOrder: 'oldest_first',
    globalStackLayout: 'frame_major', // 'frame_major' | 'channel_major'
    globalObsClip: null,
    switchResetRule: 'reset_all', // 'reset_all' | 'keep_last_action'
    obsTerms: options.obsTerms ?? [
      createObsTerm('base_ang_vel'),
      createObsTerm('projected_gravity'),
      createObsTerm('velocity_command'),
      createObsTerm('joint_pos_rel'),
      createObsTerm('joint_vel'),
      createObsTerm('last_action')
    ],
    inputIndexMappings: Array.isArray(options.inputIndexMappings) ? options.inputIndexMappings : [],
    outputStackLength: 1,
    outputStackLayout: 'frame_major', // 'frame_major' | 'channel_major'
    outputChunkMode: 'use_first', // 'use_first' | 'use_last' | 'execute_chunk'
    jointMappings
  };
}

export function normalizePolicyConfig(pol) {
  const base = createDefaultPolicyConfig();
  return {
    ...base,
    ...(pol ?? {}),
    inputMode: pol?.inputMode === 'per_index' ? 'per_index' : 'obs_terms',
    globalHistoryLength: Math.max(1, Math.floor(Number(pol?.globalHistoryLength) || 1)),
    globalHistoryOrder: pol?.globalHistoryOrder === 'newest_first' ? 'newest_first' : 'oldest_first',
    globalStackLayout: pol?.globalStackLayout === 'channel_major' ? 'channel_major' : 'frame_major',
    obsTerms: Array.isArray(pol?.obsTerms) ? pol.obsTerms : base.obsTerms,
    inputIndexMappings: Array.isArray(pol?.inputIndexMappings) ? pol.inputIndexMappings : [],
    outputStackLength: Math.max(1, Math.floor(Number(pol?.outputStackLength) || 1)),
    outputStackLayout: pol?.outputStackLayout === 'channel_major' ? 'channel_major' : 'frame_major',
    outputChunkMode: ['use_first', 'use_last', 'execute_chunk'].includes(pol?.outputChunkMode)
      ? pol.outputChunkMode
      : 'use_first',
    jointMappings: Array.isArray(pol?.jointMappings) ? pol.jointMappings : []
  };
}

export function createDefaultPlaygroundConfig() {
  return {
    format: PLAYGROUND_CONFIG_FORMAT,
    version: 1,
    metadata: {
      name: 'Custom Sim2Sim Workspace',
      updatedAt: new Date().toISOString()
    },
    robot: createDefaultRobotOptions(),
    sim: createDefaultSimConfig(),
    commands: {
      vx: 0.0,
      vy: 0.0,
      yawRate: 0.0,
      vxLimits: [-1.5, 2.0],
      vyLimits: [-1.0, 1.0],
      yawLimits: [-2.0, 2.0]
    },
    activePolicyId: null,
    policies: [],
    obstacles: []
  };
}

/**
 * Strip binary data and produce portable JSON configuration.
 */
export function exportPlaygroundConfig(config, fileManifest = {}) {
  const payload = {
    format: PLAYGROUND_CONFIG_FORMAT,
    version: 1,
    metadata: {
      ...(config.metadata ?? {}),
      exportedAt: new Date().toISOString()
    },
    fileManifest: {
      robotEntry: fileManifest.robotEntry ?? config.robot?.entryPath ?? null,
      robotFiles: fileManifest.robotFiles ?? [],
      policyOnnxFiles: (config.policies ?? []).map((p) => ({
        policyId: p.id,
        name: p.name,
        onnxFileName: p.onnxFileName || ''
      })),
      sceneMeshFiles: fileManifest.sceneMeshFiles ?? []
    },
    robot: JSON.parse(JSON.stringify(config.robot)),
    sim: JSON.parse(JSON.stringify(config.sim)),
    commands: JSON.parse(JSON.stringify(config.commands)),
    activePolicyId: config.activePolicyId,
    policies: JSON.parse(JSON.stringify(config.policies)),
    obstacles: JSON.parse(JSON.stringify(config.obstacles ?? []))
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Minimal YAML subset parser supporting nested mappings, inline flow arrays `[a, b]`,
 * dash list items `- item`, comments `# ...`, booleans, null, and numbers.
 * Covers Isaac Lab `deploy.yaml` and Berkeley Humanoid Lite `*.yaml`.
 */
export function parseSimpleYaml(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const tokens = [];

  const stripComment = (line) => {
    let inQuote = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
        return line.slice(0, i);
      }
    }
    return line;
  };

  for (let i = 0; i < lines.length; i++) {
    const cleaned = stripComment(lines[i]);
    if (!cleaned.trim()) continue;
    const indent = cleaned.match(/^ */)[0].length;
    tokens.push({ indent, text: cleaned.trim() });
  }

  // Merge multi-line flow arrays `[ ... ]` or `{ ... }`
  const merged = [];
  for (let i = 0; i < tokens.length; i++) {
    let cur = { ...tokens[i] };
    const countBrackets = (s) => {
      let sq = 0;
      let br = 0;
      let q = null;
      for (let k = 0; k < s.length; k++) {
        const c = s[k];
        if (q) {
          if (c === q) q = null;
          continue;
        }
        if (c === '"' || c === "'") { q = c; continue; }
        if (c === '[') sq++;
        else if (c === ']') sq--;
        else if (c === '{') br++;
        else if (c === '}') br--;
      }
      return { sq, br };
    };
    while (i + 1 < tokens.length) {
      const bal = countBrackets(cur.text);
      if (bal.sq <= 0 && bal.br <= 0) break;
      i += 1;
      cur.text = `${cur.text} ${tokens[i].text}`;
    }
    merged.push(cur);
  }

  const parseScalar = (raw) => {
    const s = raw.trim();
    if (!s || s === 'null' || s === '~') return null;
    if (s === 'true' || s === 'True') return true;
    if (s === 'false' || s === 'False') return false;
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1);
    }
    if (s.startsWith('[') && s.endsWith(']')) {
      const inner = s.slice(1, -1).trim();
      if (!inner) return [];
      return splitFlowItems(inner).map(parseScalar);
    }
    if (s.startsWith('{') && s.endsWith('}')) {
      const inner = s.slice(1, -1).trim();
      if (!inner) return {};
      const obj = {};
      for (const part of splitFlowItems(inner)) {
        const cIdx = part.indexOf(':');
        if (cIdx >= 0) {
          obj[part.slice(0, cIdx).trim()] = parseScalar(part.slice(cIdx + 1));
        }
      }
      return obj;
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) {
      return Number(s);
    }
    return s;
  };

  function splitFlowItems(inner) {
    const out = [];
    let cur = '';
    let depth = 0;
    let q = null;
    for (let i = 0; i < inner.length; i++) {
      const c = inner[i];
      if (q) {
        cur += c;
        if (c === q) q = null;
        continue;
      }
      if (c === '"' || c === "'") { q = c; cur += c; continue; }
      if (c === '[' || c === '{') depth++;
      else if (c === ']' || c === '}') depth--;
      else if (c === ',' && depth === 0) {
        out.push(cur.trim());
        cur = '';
        continue;
      }
      cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  let idx = 0;
  const parseBlock = (minIndent, forceList = false) => {
    if (idx >= merged.length) return forceList ? [] : {};
    const isList = forceList || merged[idx].text.startsWith('-');
    if (isList) {
      const listIndent = merged[idx].indent;
      const arr = [];
      while (idx < merged.length && merged[idx].indent === listIndent && merged[idx].text.startsWith('-')) {
        const line = merged[idx];
        const rest = line.text.slice(1).trim();
        idx++;
        if (!rest) {
          if (idx < merged.length && merged[idx].indent > line.indent) {
            arr.push(parseBlock(merged[idx].indent));
          } else {
            arr.push(null);
          }
        } else {
          arr.push(parseScalar(rest));
        }
      }
      return arr;
    }

    const obj = {};
    while (idx < merged.length && merged[idx].indent >= minIndent) {
      const line = merged[idx];
      if (line.text.startsWith('-')) break;
      const colonIdx = line.text.indexOf(':');
      if (colonIdx < 0) {
        idx++;
        continue;
      }
      const key = line.text.slice(0, colonIdx).trim();
      const rest = line.text.slice(colonIdx + 1).trim();
      idx++;
      if (!rest) {
        if (idx < merged.length && merged[idx].indent > line.indent) {
          obj[key] = parseBlock(merged[idx].indent);
        } else if (
          idx < merged.length
          && merged[idx].indent === line.indent
          && merged[idx].text.startsWith('-')
        ) {
          obj[key] = parseBlock(merged[idx].indent, true);
        } else {
          obj[key] = {};
        }
      } else {
        obj[key] = parseScalar(rest);
      }
    }
    return obj;
  };

  return parseBlock(0);
}

function mapLegacyObsEntry(entry) {
  const name = entry?.name;
  if (name === 'RootAngVelB') return createObsTerm('base_ang_vel');
  if (name === 'ProjectedGravityB') return createObsTerm('projected_gravity');
  if (name === 'Command') return createObsTerm('velocity_command');
  if (name === 'Command13') return createObsTerm('command_13');
  if (name === 'JointPos') {
    const steps = Array.isArray(entry.pos_steps) ? entry.pos_steps : [0];
    return createObsTerm('joint_pos_rel', { historyLength: Math.max(1, steps.length) });
  }
  if (name === 'JointVel') {
    const steps = Array.isArray(entry.vel_steps) ? entry.vel_steps : [0];
    return createObsTerm('joint_vel', { historyLength: Math.max(1, steps.length) });
  }
  if (name === 'PrevActions') {
    return createObsTerm('last_action', {
      historyLength: Math.max(1, Number(entry.history_steps) || 1),
      historyOrder: 'newest_first'
    });
  }
  if (name === 'BootIndicator') return createObsTerm('constant', { params: { values: [0] } });
  if (name === 'ComplianceFlagObs') return createObsTerm('constant', { params: { values: [0, 0, 0] } });
  return null;
}

function convertLegacyPolicyJson(raw, robotJoints = []) {
  const jointNames = Array.isArray(raw.policy_joint_names) ? raw.policy_joint_names : [];
  const defaultPosArr = Array.isArray(raw.default_joint_pos) ? raw.default_joint_pos : [];
  const scaleArr = Array.isArray(raw.action_scale) ? raw.action_scale : null;
  const scalarScale = typeof raw.action_scale === 'number' ? raw.action_scale : 1.0;
  const kpArr = Array.isArray(raw.stiffness) ? raw.stiffness : null;
  const kdArr = Array.isArray(raw.damping) ? raw.damping : null;
  const effortArr = Array.isArray(raw.effort_limit) ? raw.effort_limit : null;

  const jointMappings = jointNames.map((name, i) => ({
    policyIndex: i,
    policyJointName: name,
    robotJointName: name,
    defaultPos: Number(defaultPosArr[i]) || 0,
    actionScale: scaleArr ? (Number(scaleArr[i]) ?? scalarScale) : scalarScale,
    actionOffset: 0.0,
    kp: kpArr ? (Number(kpArr[i]) ?? 40.0) : 40.0,
    kd: kdArr ? (Number(kdArr[i]) ?? 2.0) : 2.0,
    effortLimit: effortArr ? (Number(effortArr[i]) ?? 100.0) : 100.0
  }));

  const obsTerms = (raw.obs_config?.policy ?? [])
    .map(mapLegacyObsEntry)
    .filter(Boolean);

  if (raw.obs_joint_pos_relative === false) {
    for (const term of obsTerms) {
      if (term.type === 'joint_pos_rel') term.type = 'joint_pos_abs';
    }
  }

  const policy = createDefaultPolicyConfig({
    name: raw.onnx?.source?.note || raw.onnx?.path?.split('/').pop()?.replace(/\.onnx$/i, '') || 'Imported Policy',
    onnxFileName: raw.onnx?.path?.split('/').pop() || '',
    robotJoints,
    obsTerms
  });
  policy.inputTensorName = raw.onnx?.meta?.in_keys?.[0] ?? 'policy';
  policy.outputTensorName = raw.onnx?.meta?.out_keys?.[0] ?? 'action';
  policy.actionClip = typeof raw.action_clip === 'number' ? raw.action_clip : 10.0;
  policy.globalHistoryLength = Math.max(1, Number(raw.obs_config?.history_length) || 1);
  policy.globalHistoryOrder = 'oldest_first';
  policy.useMujocoPositionActuator = raw.control_type === 'mujoco_position';
  policy.jointMappings = jointMappings;

  const cfg = createDefaultPlaygroundConfig();
  cfg.sim.timestep = Number(raw.sim?.timestep) || 0.005;
  cfg.sim.decimation = Number(raw.sim?.decimation) || 4;
  if (Array.isArray(raw.initial_state?.root_pos)) {
    cfg.robot.rootPos = raw.initial_state.root_pos.slice(0, 3).map(Number);
  }
  cfg.policies = [policy];
  cfg.activePolicyId = policy.id;
  return cfg;
}

function convertIsaacLabDeployYaml(yaml, robotJoints = []) {
  const idsMap = Array.isArray(yaml.joint_ids_map)
    ? yaml.joint_ids_map.map(Number)
    : robotJoints.map((_, i) => i);
  const stiffness = Array.isArray(yaml.stiffness) ? yaml.stiffness : [];
  const damping = Array.isArray(yaml.damping) ? yaml.damping : [];
  const defaultJointPos = Array.isArray(yaml.default_joint_pos) ? yaml.default_joint_pos : [];
  const jpa = yaml.actions?.JointPositionAction ?? {};
  const scaleArr = Array.isArray(jpa.scale) ? jpa.scale : null;
  const offsetArr = Array.isArray(jpa.offset) ? jpa.offset : defaultJointPos;

  const jointMappings = idsMap.map((robotIdx, policyIdx) => {
    const robotJoint = robotJoints[robotIdx];
    const jointName = robotJoint?.name ?? `joint_${robotIdx}`;
    return {
      policyIndex: policyIdx,
      policyJointName: `policy_${policyIdx}_${jointName}`,
      robotJointName: jointName,
      defaultPos: Number(offsetArr[policyIdx] ?? defaultJointPos[policyIdx] ?? 0),
      actionScale: scaleArr ? (Number(scaleArr[policyIdx]) ?? 0.25) : 0.25,
      actionOffset: 0.0,
      kp: Number(stiffness[robotIdx] ?? 50.0),
      kd: Number(damping[robotIdx] ?? 2.0),
      effortLimit: robotJoint?.effort ?? 100.0
    };
  });

  const obsMap = yaml.observations ?? {};
  const obsTerms = [];
  const termNameMapping = {
    base_ang_vel: 'base_ang_vel',
    base_lin_vel: 'base_lin_vel',
    projected_gravity: 'projected_gravity',
    velocity_commands: 'velocity_command',
    keyboard_velocity_commands: 'velocity_command',
    joint_pos_rel: 'joint_pos_rel',
    joint_pos: 'joint_pos_abs',
    joint_vel_rel: 'joint_vel',
    joint_vel: 'joint_vel',
    last_action: 'last_action'
  };

  for (const [key, termCfg] of Object.entries(obsMap)) {
    const mappedType = termNameMapping[key];
    if (!mappedType) continue;
    obsTerms.push(createObsTerm(mappedType, {
      scale: termCfg?.scale ?? 1.0,
      clip: termCfg?.clip ?? null,
      clipBeforeScale: true,
      historyLength: Math.max(1, Number(termCfg?.history_length) || 1),
      historyOrder: 'oldest_first'
    }));
  }

  const policy = createDefaultPolicyConfig({
    name: 'Isaac Lab Policy',
    onnxFileName: 'policy.onnx',
    robotJoints,
    obsTerms
  });
  policy.inputTensorName = 'obs';
  policy.outputTensorName = 'actions';
  policy.jointMappings = jointMappings;

  const cfg = createDefaultPlaygroundConfig();
  const stepDt = Number(yaml.step_dt) || 0.02;
  cfg.sim.timestep = 0.005;
  cfg.sim.decimation = Math.max(1, Math.round(stepDt / cfg.sim.timestep));
  cfg.policies = [policy];
  cfg.activePolicyId = policy.id;
  return cfg;
}

function convertBerkeleyYaml(yaml) {
  const joints = Array.isArray(yaml.joints) ? yaml.joints : [];
  const kp = Array.isArray(yaml.joint_kp) ? yaml.joint_kp : [];
  const kd = Array.isArray(yaml.joint_kd) ? yaml.joint_kd : [];
  const effort = Array.isArray(yaml.effort_limits) ? yaml.effort_limits : [];
  const defPos = Array.isArray(yaml.default_joint_positions) ? yaml.default_joint_positions : [];
  const scale = typeof yaml.action_scale === 'number' ? yaml.action_scale : 0.25;

  const jointMappings = joints.map((name, idx) => ({
    policyIndex: idx,
    policyJointName: name,
    robotJointName: name,
    defaultPos: Number(defPos[idx]) || 0,
    actionScale: scale,
    actionOffset: 0.0,
    kp: Number(kp[idx] ?? 20.0),
    kd: Number(kd[idx] ?? 2.0),
    effortLimit: Number(effort[idx] ?? 20.0)
  }));

  const histLen = Math.max(1, (Number(yaml.history_length) || 0) + 1);
  // Berkeley rl_controller.py observation order: [cmd(3), base_ang_vel(3), projected_gravity(3), joint_pos(N), joint_vel(N), prev_actions(N)]
  const obsTerms = [
    createObsTerm('velocity_command'),
    createObsTerm('base_ang_vel'),
    createObsTerm('projected_gravity'),
    createObsTerm('joint_pos_rel'),
    createObsTerm('joint_vel'),
    createObsTerm('last_action')
  ];

  const policy = createDefaultPolicyConfig({
    name: yaml.policy_checkpoint_path?.split('/').pop()?.replace(/\.onnx$/i, '') || 'Berkeley Policy',
    onnxFileName: yaml.policy_checkpoint_path?.split('/').pop() || '',
    obsTerms
  });
  policy.inputTensorName = 'obs';
  policy.outputTensorName = 'actions';
  policy.globalHistoryLength = histLen;
  policy.globalHistoryOrder = 'oldest_first';
  policy.jointMappings = jointMappings;

  const cfg = createDefaultPlaygroundConfig();
  if (Array.isArray(yaml.default_base_position) && yaml.default_base_position.length >= 3) {
    cfg.robot.rootPos = yaml.default_base_position.slice(0, 3).map((v) => Number(v) || 0);
  }
  const physicsDt = Number(yaml.physics_dt) || 0.0005;
  const policyDt = Number(yaml.policy_dt) || 0.02;
  // Clamp web sim timestep to >= 0.002 for smooth browser CPU budget unless user lowers it
  cfg.sim.timestep = physicsDt >= 0.002 ? physicsDt : 0.0025;
  cfg.sim.decimation = Math.max(1, Math.round(policyDt / cfg.sim.timestep));
  cfg.policies = [policy];
  cfg.activePolicyId = policy.id;
  return cfg;
}

/**
 * Import config from Playground Config JSON, existing repo Policy JSON, Isaac Lab YAML, or Berkeley YAML.
 */
export function importPlaygroundConfig(rawText, context = {}) {
  const robotJoints = context.robotJoints ?? [];
  const trimmed = String(rawText ?? '').trim();
  if (!trimmed) {
    throw new Error('Configuration file is empty');
  }

  let parsed = null;
  let isJson = false;
  if (trimmed.startsWith('{')) {
    parsed = JSON.parse(trimmed);
    isJson = true;
  } else {
    parsed = parseSimpleYaml(trimmed);
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Unrecognized configuration format');
  }

  if (isJson && parsed.format === PLAYGROUND_CONFIG_FORMAT) {
    const base = createDefaultPlaygroundConfig();
    return {
      ...base,
      ...parsed,
      robot: { ...base.robot, ...(parsed.robot ?? {}) },
      sim: { ...base.sim, ...(parsed.sim ?? {}) },
      commands: { ...base.commands, ...(parsed.commands ?? {}) },
      policies: Array.isArray(parsed.policies) ? parsed.policies.map(normalizePolicyConfig) : [],
      obstacles: Array.isArray(parsed.obstacles) ? parsed.obstacles : []
    };
  }

  if (isJson && Array.isArray(parsed.policy_joint_names)) {
    return convertLegacyPolicyJson(parsed, robotJoints);
  }

  if (!isJson && Array.isArray(parsed.joint_ids_map) && parsed.observations) {
    return convertIsaacLabDeployYaml(parsed, robotJoints);
  }

  if (!isJson && Array.isArray(parsed.joints) && Array.isArray(parsed.joint_kp)) {
    return convertBerkeleyYaml(parsed);
  }

  throw new Error('Unsupported config schema. Expected Playground JSON, Repo Policy JSON, Isaac Lab deploy.yaml, or Berkeley YAML.');
}

/**
 * Validate a single policy against ONNX metadata and robot joints.
 */
export function validatePolicyConfig(policy, onnxInfo, robotJointNamesSet) {
  const errors = [];
  const warnings = [];

  if (!policy) {
    errors.push({ tab: 'policy', code: 'no_policy', message: 'No active policy selected.' });
    return { valid: false, errors, warnings };
  }

  if (!onnxInfo) {
    errors.push({
      tab: 'policy',
      policyId: policy.id,
      code: 'missing_onnx',
      message: `Policy "${policy.name}": upload an .onnx model file before starting.`
    });
    return { valid: false, errors, warnings };
  }

  if (policy.controlMode && policy.controlMode !== 'target_position_pd') {
    errors.push({
      tab: 'policy',
      policyId: policy.id,
      code: 'unsupported_control_mode',
      message: `Policy "${policy.name}": v1 only supports Target Joint Position + PD control.`
    });
  }

  const inputTensor = onnxInfo.inputs.find((i) => i.name === policy.inputTensorName);
  const outputTensor = onnxInfo.outputs.find((o) => o.name === policy.outputTensorName);

  if (!inputTensor) {
    errors.push({
      tab: 'policy',
      policyId: policy.id,
      code: 'invalid_input_tensor',
      message: `Policy "${policy.name}": selected input tensor "${policy.inputTensorName}" not found in ONNX graph.`
    });
  }
  if (!outputTensor) {
    errors.push({
      tab: 'policy',
      policyId: policy.id,
      code: 'invalid_output_tensor',
      message: `Policy "${policy.name}": selected output tensor "${policy.outputTensorName}" not found in ONNX graph.`
    });
  }

  // Block unbound extra required ONNX inputs
  const extraInputs = onnxInfo.inputs.filter((i) => i.name !== policy.inputTensorName);
  for (const extra of extraInputs) {
    const binding = policy.extraInputBindings?.[extra.name];
    if (!binding) {
      errors.push({
        tab: 'policy',
        policyId: policy.id,
        code: 'unbound_extra_onnx_input',
        message: `Policy "${policy.name}": ONNX requires additional input "${extra.name}" (${extra.dtype} ${JSON.stringify(extra.shape)}) which is not configured.`
      });
    }
  }

  const numActions = policy.jointMappings?.length ?? 0;
  const outputStackLength = Math.max(1, Math.floor(Number(policy.outputStackLength) || 1));
  const mappedOutDim = computeOutputTotalDim(policy);
  if (numActions === 0) {
    errors.push({
      tab: 'policy',
      policyId: policy.id,
      code: 'no_joint_mappings',
      message: `Policy "${policy.name}": joint mapping list is empty.`
    });
  }

  const expectedOutDim = outputTensor?.featureDim ?? onnxInfo.expectedActionDim;
  if (expectedOutDim && mappedOutDim !== expectedOutDim) {
    errors.push({
      tab: 'policy',
      policyId: policy.id,
      code: 'action_dim_mismatch',
      message: `Policy "${policy.name}": mapped output dim (${numActions} joints × ${outputStackLength} stack = ${mappedOutDim}D) does not match ONNX output "${outputTensor?.name ?? policy.outputTensorName}" dimension (${expectedOutDim}D).`
    });
  }

  const obsDim = computeTotalObsDim(policy);
  const expectedInDim = inputTensor?.featureDim ?? onnxInfo.expectedObsDim;
  if (expectedInDim && obsDim !== expectedInDim) {
    errors.push({
      tab: 'policy',
      policyId: policy.id,
      code: 'obs_dim_mismatch',
      message: `Policy "${policy.name}": configured observation dimension (${obsDim}D) does not match ONNX input "${inputTensor?.name ?? policy.inputTensorName}" dimension (${expectedInDim}D).`
    });
  }

  if (policy.inputMode === 'per_index') {
    const slots = policy.inputIndexMappings ?? [];
    if (slots.length === 0) {
      errors.push({
        tab: 'policy',
        policyId: policy.id,
        code: 'empty_obs_terms',
        message: `Policy "${policy.name}": add at least one input index mapping.`
      });
    }
    for (let idx = 0; idx < slots.length; idx++) {
      const slot = slots[idx];
      const parsed = parseInputSignalSource(slot?.source);
      if (parsed.sourceType === 'phase_sin' || parsed.sourceType === 'phase_cos') {
        const period = Number(slot?.phasePeriod ?? 1.0);
        if (!Number.isFinite(period) || period <= 0) {
          errors.push({
            tab: 'policy',
            policyId: policy.id,
            code: 'invalid_phase_period',
            message: `Policy "${policy.name}": input index #${idx} phase period must be > 0.`
          });
        }
      } else if (
        parsed.sourceType === 'joint_pos_rel'
        || parsed.sourceType === 'joint_pos_abs'
        || parsed.sourceType === 'joint_vel'
      ) {
        if (
          robotJointNamesSet
          && robotJointNamesSet.size > 0
          && (!parsed.jointName || !robotJointNamesSet.has(parsed.jointName))
        ) {
          errors.push({
            tab: 'policy',
            policyId: policy.id,
            code: 'unmapped_input_joint',
            message: `Policy "${policy.name}": input index #${idx} references unknown joint "${parsed.jointName || '(empty)'}".`
          });
        }
      } else if (parsed.sourceType === 'last_action') {
        if (parsed.componentIndex < 0 || parsed.componentIndex >= numActions) {
          errors.push({
            tab: 'policy',
            policyId: policy.id,
            code: 'invalid_last_action_index',
            message: `Policy "${policy.name}": input index #${idx} references out-of-range last_action[${parsed.componentIndex}].`
          });
        }
      }
    }
  } else {
    if ((policy.obsTerms?.length ?? 0) === 0) {
      errors.push({
        tab: 'policy',
        policyId: policy.id,
        code: 'empty_obs_terms',
        message: `Policy "${policy.name}": add at least one observation term.`
      });
    }

    // Check phase clock parameters
    for (const term of policy.obsTerms ?? []) {
      if (term.type === 'phase_clock') {
        const period = Number(term.params?.period);
        if (!Number.isFinite(period) || period <= 0) {
          errors.push({
            tab: 'policy',
            policyId: policy.id,
            code: 'invalid_phase_period',
            message: `Policy "${policy.name}": phase_clock period must be > 0.`
          });
        }
      }
      if (computeObsTermDim(term, numActions) <= 0) {
        errors.push({
          tab: 'policy',
          policyId: policy.id,
          code: 'zero_obs_term_dim',
          message: `Policy "${policy.name}": observation term "${term.type}" has 0 dimension.`
        });
      }
    }
  }

  // Check robot joint mapping validity & duplicates (allowing explicit UNUSED_JOINT_VALUE slots)
  if (robotJointNamesSet && robotJointNamesSet.size > 0) {
    const seenRobotJoints = new Set();
    let activeJointCount = 0;
    for (const m of policy.jointMappings ?? []) {
      if (m.robotJointName === UNUSED_JOINT_VALUE) {
        continue;
      }
      if (!m.robotJointName || !robotJointNamesSet.has(m.robotJointName)) {
        errors.push({
          tab: 'policy',
          policyId: policy.id,
          code: 'unmapped_robot_joint',
          message: `Policy "${policy.name}": mapped robot joint "${m.robotJointName || '(empty)'}" does not exist in loaded robot model.`
        });
      } else if (seenRobotJoints.has(m.robotJointName)) {
        errors.push({
          tab: 'policy',
          policyId: policy.id,
          code: 'duplicate_robot_joint',
          message: `Policy "${policy.name}": robot joint "${m.robotJointName}" is mapped more than once.`
        });
      } else {
        seenRobotJoints.add(m.robotJointName);
        activeJointCount += 1;
      }
    }
    if (numActions > 0 && activeJointCount === 0) {
      warnings.push({
        tab: 'policy',
        policyId: policy.id,
        code: 'all_outputs_unused',
        message: `Policy "${policy.name}": all ONNX output indices are marked unused.`
      });
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Full pre-flight validation across robot model, active policy, inactive policies, sim params, and scene obstacles.
 */
export function validatePlaygroundConfig({
  config,
  robotAnalysis,
  onnxInfoByPolicyId = new Map(),
  uploadedSceneMeshes = new Map()
}) {
  const errors = [];
  const warnings = [];

  if (!robotAnalysis) {
    errors.push({
      tab: 'model',
      code: 'missing_robot',
      message: 'Upload a URDF or MJCF robot model (plus its mesh/texture assets) before starting.'
    });
  } else {
    for (const d of robotAnalysis.diagnostics ?? []) {
      if (d.severity === 'error') {
        errors.push({ tab: 'model', code: d.code, message: d.message });
      } else if (d.severity === 'warning') {
        if (d.code === 'urdf_unsupported_mesh_format' && !config.robot?.skipUnsupportedMeshes) {
          errors.push({ tab: 'model', code: d.code, message: d.message });
        } else {
          warnings.push({ tab: 'model', code: d.code, message: d.message });
        }
      }
    }
    if ((robotAnalysis.joints?.length ?? 0) === 0) {
      errors.push({
        tab: 'model',
        code: 'no_movable_joints',
        message: 'Loaded robot model has 0 movable joints.'
      });
    }
  }

  const sim = config.sim ?? {};
  if (!(Number(sim.timestep) > 0 && Number(sim.timestep) <= 0.05)) {
    errors.push({ tab: 'run', code: 'invalid_timestep', message: 'Simulation timestep must be between 0 and 0.05s.' });
  }
  if (!(Number.isInteger(Number(sim.decimation)) && Number(sim.decimation) >= 1)) {
    errors.push({ tab: 'run', code: 'invalid_decimation', message: 'Policy decimation must be an integer >= 1.' });
  }

  const robotJointNamesSet = new Set((robotAnalysis?.joints ?? []).map((j) => j.name));
  const policies = config.policies ?? [];
  if (policies.length === 0) {
    errors.push({
      tab: 'policy',
      code: 'no_policies',
      message: 'Add at least one ONNX policy and configure its I/O before starting.'
    });
  } else {
    const active = policies.find((p) => p.id === config.activePolicyId) ?? policies[0];
    const activeRes = validatePolicyConfig(active, onnxInfoByPolicyId.get(active.id), robotJointNamesSet);
    errors.push(...activeRes.errors);
    warnings.push(...activeRes.warnings);

    // Check secondary policies as warnings so multi-policy switching readiness is transparent
    for (const p of policies) {
      if (p.id === active.id) continue;
      const res = validatePolicyConfig(p, onnxInfoByPolicyId.get(p.id), robotJointNamesSet);
      for (const err of res.errors) {
        warnings.push({
          ...err,
          message: `[Standby policy "${p.name}"] ${err.message}`
        });
      }
    }
  }

  for (const obs of config.obstacles ?? []) {
    if (obs.kind === 'mesh') {
      if (!obs.meshFile || !uploadedSceneMeshes.has(obs.meshFile)) {
        errors.push({
          tab: 'scene',
          code: 'missing_scene_mesh',
          message: `Obstacle "${obs.name}": custom mesh "${obs.meshFile || '(none)'}" is missing; re-upload the mesh or remove this obstacle.`
        });
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}
