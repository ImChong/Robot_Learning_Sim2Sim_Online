import { quatRotateInvVec, quatToRpy } from './mathUtils.js';

export const OBS_TERM_CATALOG = [
  {
    id: 'base_ang_vel',
    labelEn: 'Base Angular Velocity (body)',
    labelZh: '机体角速度 (3D)',
    dimFn: () => 3,
    defaultParams: {}
  },
  {
    id: 'base_lin_vel',
    labelEn: 'Base Linear Velocity (body)',
    labelZh: '机体线速度 (3D)',
    dimFn: () => 3,
    defaultParams: {}
  },
  {
    id: 'projected_gravity',
    labelEn: 'Projected Gravity (body)',
    labelZh: '机体重力投影 (3D)',
    dimFn: () => 3,
    defaultParams: {}
  },
  {
    id: 'base_quat',
    labelEn: 'Base Orientation Quaternion',
    labelZh: '机体四元数 (4D)',
    dimFn: () => 4,
    defaultParams: { order: 'wxyz' }
  },
  {
    id: 'base_euler_rpy',
    labelEn: 'Base Euler RPY',
    labelZh: '机体欧拉角 RPY (3D)',
    dimFn: () => 3,
    defaultParams: {}
  },
  {
    id: 'velocity_command',
    labelEn: 'Velocity Command [vx, vy, yaw]',
    labelZh: '速度指令 [vx, vy, yaw] (3D)',
    dimFn: () => 3,
    defaultParams: {}
  },
  {
    id: 'command_13',
    labelEn: 'Unified 13D Command [twist+head+body]',
    labelZh: '13 维统一指令 (Microduck)',
    dimFn: () => 13,
    defaultParams: {}
  },
  {
    id: 'joint_pos_rel',
    labelEn: 'Joint Position (relative q - q0)',
    labelZh: '关节相对位置 (q - q0)',
    dimFn: (n) => n,
    defaultParams: {}
  },
  {
    id: 'joint_pos_abs',
    labelEn: 'Joint Position (absolute q)',
    labelZh: '关节绝对位置 (q)',
    dimFn: (n) => n,
    defaultParams: {}
  },
  {
    id: 'joint_vel',
    labelEn: 'Joint Velocity (dq)',
    labelZh: '关节角速度 (dq)',
    dimFn: (n) => n,
    defaultParams: {}
  },
  {
    id: 'last_action',
    labelEn: 'Previous Action',
    labelZh: '上一时刻动作 (a_{t-1})',
    dimFn: (n) => n,
    defaultParams: {}
  },
  {
    id: 'phase_clock',
    labelEn: 'Phase Clock (sin/cos harmonics)',
    labelZh: '相位时钟 (sin/cos)',
    dimFn: (_n, params) => {
      const harmonics = Array.isArray(params?.harmonics) && params.harmonics.length > 0
        ? params.harmonics
        : [1];
      return harmonics.length * 2;
    },
    defaultParams: {
      mode: 'cyclic', // 'cyclic' | 'oneshot_trigger'
      period: 1.0,
      phaseMultiplier: 2 * Math.PI,
      harmonics: [1]
    }
  },
  {
    id: 'constant',
    labelEn: 'Constant Vector',
    labelZh: '固定常量向量',
    dimFn: (_n, params) => {
      return Array.isArray(params?.values) && params.values.length > 0 ? params.values.length : 1;
    },
    defaultParams: { values: [0] }
  }
];

export const OBS_TERM_BY_ID = Object.fromEntries(OBS_TERM_CATALOG.map((t) => [t.id, t]));
export const UNUSED_JOINT_VALUE = '__unused__';

let inputSlotCounter = 0;

export function createInputIndexSlot(source = 'constant', overrides = {}) {
  inputSlotCounter += 1;
  return {
    id: `in_${Date.now().toString(36)}_${inputSlotCounter.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    source,
    scale: 1.0,
    offset: 0.0,
    clip: null,
    clipBeforeScale: true,
    constValue: 0.0,
    stackLength: 1,
    stackOrder: 'oldest_first',
    historyLag: 0,
    phaseMode: 'cyclic',
    phasePeriod: 1.0,
    phaseMultiplier: 2 * Math.PI,
    ...overrides
  };
}

export function computeInputSlotDim(slot) {
  return Math.max(1, Math.floor(Number(slot?.stackLength) || 1));
}

export function computeInputIndexFrameDim(slots) {
  if (!Array.isArray(slots)) return 0;
  return slots.reduce((sum, slot) => sum + computeInputSlotDim(slot), 0);
}

export function computeInputSlotOnnxRanges(policyConfig) {
  const slots = Array.isArray(policyConfig?.inputIndexMappings) ? policyConfig.inputIndexMappings : [];
  const frameDim = computeInputIndexFrameDim(slots);
  const globalHist = Math.max(1, Math.floor(Number(policyConfig?.globalHistoryLength) || 1));
  const channelMajor = policyConfig?.globalStackLayout === 'channel_major';
  const out = [];
  let cursor = 0;
  for (const slot of slots) {
    const dim = computeInputSlotDim(slot);
    if (globalHist <= 1) {
      const start = cursor;
      const end = cursor + dim - 1;
      out.push({
        start,
        end,
        spanText: dim === 1 ? `#${start}` : `#${start}..${end}`
      });
    } else if (channelMajor) {
      const start = cursor * globalHist;
      const end = (cursor + dim) * globalHist - 1;
      out.push({
        start,
        end,
        spanText: `#${start}..${end}`
      });
    } else {
      const start = cursor;
      const end = cursor + dim - 1;
      const base = dim === 1 ? `#${start}` : `#${start}..${end}`;
      out.push({
        start,
        end,
        spanText: `${base} (+${frameDim}×${globalHist})`
      });
    }
    cursor += dim;
  }
  return out;
}

export function computeOutputTotalDim(policyConfig) {
  const numActions = Array.isArray(policyConfig?.jointMappings) ? policyConfig.jointMappings.length : 0;
  const outStack = Math.max(1, Math.floor(Number(policyConfig?.outputStackLength) || 1));
  return numActions * outStack;
}

export function buildInputSignalCatalog(policyConfig, robotAnalysis = null) {
  const options = [];
  const pushVec = (prefix, count, axes, groupEn, groupZh, labelPrefixEn, labelPrefixZh) => {
    for (let i = 0; i < count; i++) {
      const ax = axes[i] ?? String(i);
      const value = `${prefix}:${i}`;
      const labelEn = `${labelPrefixEn}[${ax}]`;
      const labelZh = `${labelPrefixZh}[${ax}]`;
      options.push({
        value,
        labelEn,
        labelZh,
        groupEn,
        groupZh,
        sourceType: prefix,
        componentIndex: i,
        jointName: null,
        outputIndex: null,
        searchText: `${value} ${labelEn} ${labelZh} ${groupEn} ${groupZh}`.toLowerCase()
      });
    }
  };

  pushVec('base_ang_vel', 3, ['wx', 'wy', 'wz'], 'Base Kinematics', '机体运动学', 'Base Ang Vel', '机体角速度');
  pushVec('base_lin_vel', 3, ['vx', 'vy', 'vz'], 'Base Kinematics', '机体运动学', 'Base Lin Vel', '机体线速度');
  pushVec('projected_gravity', 3, ['gx', 'gy', 'gz'], 'Base Kinematics', '机体运动学', 'Projected Gravity', '重力投影');
  pushVec('base_quat', 4, ['w', 'x', 'y', 'z'], 'Base Kinematics', '机体运动学', 'Base Quat', '机体四元数');
  pushVec('base_euler_rpy', 3, ['roll', 'pitch', 'yaw'], 'Base Kinematics', '机体运动学', 'Base Euler', '机体欧拉角');

  pushVec('velocity_command', 3, ['vx', 'vy', 'yaw'], 'Commands', '控制指令', 'Velocity Cmd', '速度指令');
  pushVec('command_13', 13, Array.from({ length: 13 }, (_, i) => String(i)), 'Commands', '控制指令', 'Command13', '13维指令');

  // Collect ordered unique robot joint names from loaded robot and existing policy mappings
  const jointNames = [];
  const seenJoints = new Set();
  for (const j of robotAnalysis?.joints ?? []) {
    if (j?.name && j.name !== UNUSED_JOINT_VALUE && !seenJoints.has(j.name)) {
      seenJoints.add(j.name);
      jointNames.push(j.name);
    }
  }
  for (const m of policyConfig?.jointMappings ?? []) {
    if (m?.robotJointName && m.robotJointName !== UNUSED_JOINT_VALUE && !seenJoints.has(m.robotJointName)) {
      seenJoints.add(m.robotJointName);
      jointNames.push(m.robotJointName);
    }
  }
  for (const slot of policyConfig?.inputIndexMappings ?? []) {
    const parsed = parseInputSignalSource(slot?.source);
    if (parsed.jointName && !seenJoints.has(parsed.jointName)) {
      seenJoints.add(parsed.jointName);
      jointNames.push(parsed.jointName);
    }
  }

  for (const jn of jointNames) {
    options.push({
      value: `joint_pos_rel:${jn}`,
      labelEn: `q_rel · ${jn}`,
      labelZh: `相对角度 · ${jn}`,
      groupEn: 'Joint Pos (q - q0)',
      groupZh: '关节相对角度 (q - q0)',
      sourceType: 'joint_pos_rel',
      componentIndex: 0,
      jointName: jn,
      outputIndex: null,
      searchText: `joint_pos_rel ${jn} q_rel 相对角度`.toLowerCase()
    });
  }
  for (const jn of jointNames) {
    options.push({
      value: `joint_pos_abs:${jn}`,
      labelEn: `q_abs · ${jn}`,
      labelZh: `绝对角度 · ${jn}`,
      groupEn: 'Joint Pos (q)',
      groupZh: '关节绝对角度 (q)',
      sourceType: 'joint_pos_abs',
      componentIndex: 0,
      jointName: jn,
      outputIndex: null,
      searchText: `joint_pos_abs ${jn} q_abs 绝对角度`.toLowerCase()
    });
  }
  for (const jn of jointNames) {
    options.push({
      value: `joint_vel:${jn}`,
      labelEn: `dq · ${jn}`,
      labelZh: `关节速度 · ${jn}`,
      groupEn: 'Joint Vel (dq)',
      groupZh: '关节角速度 (dq)',
      sourceType: 'joint_vel',
      componentIndex: 0,
      jointName: jn,
      outputIndex: null,
      searchText: `joint_vel ${jn} dq vel 关节速度`.toLowerCase()
    });
  }

  const mappings = policyConfig?.jointMappings ?? [];
  for (let i = 0; i < mappings.length; i++) {
    const m = mappings[i];
    const jn = m?.robotJointName && m.robotJointName !== UNUSED_JOINT_VALUE ? m.robotJointName : 'unused';
    options.push({
      value: `last_action:${i}`,
      labelEn: `prev_act[${i}] (${jn})`,
      labelZh: `上一步动作[${i}] (${jn})`,
      groupEn: 'Previous Actions',
      groupZh: '上一时刻动作',
      sourceType: 'last_action',
      componentIndex: i,
      jointName: jn,
      outputIndex: i,
      searchText: `last_action ${i} prev_act action ${jn} 动作`.toLowerCase()
    });
  }

  const harmonicSet = new Set([1, 2]);
  for (const term of policyConfig?.obsTerms ?? []) {
    if (term?.type === 'phase_clock' && Array.isArray(term.params?.harmonics)) {
      for (const h of term.params.harmonics) {
        const val = Number(h);
        if (Number.isFinite(val) && val !== 0) harmonicSet.add(val);
      }
    }
  }
  for (const slot of policyConfig?.inputIndexMappings ?? []) {
    const parsed = parseInputSignalSource(slot?.source);
    if ((parsed.sourceType === 'phase_sin' || parsed.sourceType === 'phase_cos') && Number.isFinite(parsed.harmonic)) {
      harmonicSet.add(parsed.harmonic);
    }
  }
  for (const h of Array.from(harmonicSet).sort((a, b) => a - b)) {
    options.push({
      value: `phase_sin:${h}`,
      labelEn: `Phase sin(${h}φ)`,
      labelZh: `相位 sin(${h}φ)`,
      groupEn: 'Phase & Constant',
      groupZh: '相位与常量',
      sourceType: 'phase_sin',
      componentIndex: h,
      jointName: null,
      outputIndex: null,
      searchText: `phase_sin:${h} phase sin ${h} 相位`.toLowerCase()
    });
    options.push({
      value: `phase_cos:${h}`,
      labelEn: `Phase cos(${h}φ)`,
      labelZh: `相位 cos(${h}φ)`,
      groupEn: 'Phase & Constant',
      groupZh: '相位与常量',
      sourceType: 'phase_cos',
      componentIndex: h,
      jointName: null,
      outputIndex: null,
      searchText: `phase_cos:${h} phase cos ${h} 相位`.toLowerCase()
    });
  }

  options.push({
    value: 'constant',
    labelEn: 'Constant Scalar',
    labelZh: '固定常量值',
    groupEn: 'Phase & Constant',
    groupZh: '相位与常量',
    sourceType: 'constant',
    componentIndex: 0,
    jointName: null,
    outputIndex: null,
    searchText: 'constant const scalar 常量 常数 固定值'.toLowerCase()
  });

  return options;
}

export function parseInputSignalSource(source) {
  const raw = String(source ?? 'constant');
  const colonIdx = raw.indexOf(':');
  if (colonIdx < 0) {
    return { sourceType: raw, arg: '', componentIndex: 0, jointName: null, harmonic: 1 };
  }
  const sourceType = raw.slice(0, colonIdx);
  const arg = raw.slice(colonIdx + 1);
  if (sourceType === 'joint_pos_rel' || sourceType === 'joint_pos_abs' || sourceType === 'joint_vel') {
    return { sourceType, arg, componentIndex: 0, jointName: arg, harmonic: 1 };
  }
  const num = Number(arg);
  if (sourceType === 'phase_sin' || sourceType === 'phase_cos') {
    return {
      sourceType,
      arg,
      componentIndex: 0,
      jointName: null,
      harmonic: Number.isFinite(num) && num !== 0 ? num : 1
    };
  }
  return {
    sourceType,
    arg,
    componentIndex: Number.isFinite(num) ? Math.max(0, Math.floor(num)) : 0,
    jointName: null,
    harmonic: 1
  };
}

export function expandObsTermsToInputSlots(policyConfig) {
  const mappings = Array.isArray(policyConfig?.jointMappings) ? policyConfig.jointMappings : [];
  const numActions = mappings.length;
  const slots = [];

  for (const term of policyConfig?.obsTerms ?? []) {
    const baseDim = computeObsTermBaseDim(term, numActions);
    const histLen = Math.max(1, Math.floor(Number(term?.historyLength) || 1));
    const histOrder = term?.historyOrder === 'newest_first' ? 'newest_first' : 'oldest_first';
    const lags = histOrder === 'newest_first'
      ? Array.from({ length: histLen }, (_, idx) => idx)
      : Array.from({ length: histLen }, (_, idx) => histLen - 1 - idx);
    const clipBeforeScale = term?.clipBeforeScale !== false;

    for (const lag of lags) {
      for (let c = 0; c < baseDim; c++) {
        let source = 'constant';
        let constValue = 0.0;
        let phaseMode = 'cyclic';
        let phasePeriod = 1.0;
        let phaseMultiplier = 2 * Math.PI;

        const type = term?.type;
        if (
          type === 'base_ang_vel'
          || type === 'base_lin_vel'
          || type === 'projected_gravity'
          || type === 'base_euler_rpy'
          || type === 'velocity_command'
          || type === 'command_13'
        ) {
          source = `${type}:${c}`;
        } else if (type === 'base_quat') {
          const comp = term.params?.order === 'xyzw' ? ([1, 2, 3, 0][c] ?? c) : c;
          source = `base_quat:${comp}`;
        } else if (type === 'joint_pos_rel' || type === 'joint_pos_abs' || type === 'joint_vel') {
          const jn = mappings[c]?.robotJointName;
          source = jn && jn !== UNUSED_JOINT_VALUE ? `${type}:${jn}` : 'constant';
        } else if (type === 'last_action') {
          source = `last_action:${c}`;
        } else if (type === 'phase_clock') {
          const harmonics = Array.isArray(term.params?.harmonics) && term.params.harmonics.length > 0
            ? term.params.harmonics
            : [1];
          const hIdx = Math.floor(c / 2);
          const hVal = Number(harmonics[hIdx]) || 1;
          source = c % 2 === 0 ? `phase_sin:${hVal}` : `phase_cos:${hVal}`;
          phaseMode = term.params?.mode === 'oneshot_trigger' ? 'oneshot_trigger' : 'cyclic';
          phasePeriod = Math.max(1e-4, Number(term.params?.period) || 1.0);
          phaseMultiplier = Number.isFinite(Number(term.params?.phaseMultiplier))
            ? Number(term.params.phaseMultiplier)
            : 2 * Math.PI;
        } else if (type === 'constant') {
          source = 'constant';
          const vals = Array.isArray(term.params?.values) ? term.params.values : [0];
          constValue = Number(vals[c]) || 0;
        }

        slots.push(createInputIndexSlot(source, {
          scale: getScaleAt(term?.scale ?? 1.0, c),
          offset: getOffsetAt(term?.offset ?? 0.0, c),
          clip: term?.clip ?? null,
          clipBeforeScale,
          constValue,
          stackLength: 1,
          stackOrder: 'oldest_first',
          historyLag: lag,
          phaseMode,
          phasePeriod,
          phaseMultiplier
        }));
      }
    }
  }
  return slots;
}

export function createObsTerm(type, overrides = {}) {
  const spec = OBS_TERM_BY_ID[type] ?? OBS_TERM_BY_ID.base_ang_vel;
  return {
    id: `term_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    type: spec.id,
    scale: 1.0,
    offset: 0.0,
    clip: null,
    clipBeforeScale: true,
    historyLength: 1,
    historyOrder: 'oldest_first',
    params: structuredClone(spec.defaultParams),
    ...overrides
  };
}

export function computeObsTermBaseDim(term, numActions) {
  const spec = OBS_TERM_BY_ID[term?.type];
  if (!spec) {
    return 0;
  }
  return spec.dimFn(Math.max(0, Number(numActions) || 0), term?.params ?? {});
}

export function computeObsTermDim(term, numActions) {
  const base = computeObsTermBaseDim(term, numActions);
  const hist = Math.max(1, Math.floor(Number(term?.historyLength) || 1));
  return base * hist;
}

export function computeFrameObsDim(obsTerms, numActions) {
  if (!Array.isArray(obsTerms)) return 0;
  return obsTerms.reduce((sum, term) => sum + computeObsTermDim(term, numActions), 0);
}

export function computeTotalObsDim(policyConfig) {
  const globalHist = Math.max(1, Math.floor(Number(policyConfig?.globalHistoryLength) || 1));
  if (policyConfig?.inputMode === 'per_index') {
    const frameDim = computeInputIndexFrameDim(policyConfig?.inputIndexMappings ?? []);
    return frameDim * globalHist;
  }
  const numActions = Array.isArray(policyConfig?.jointMappings) ? policyConfig.jointMappings.length : 0;
  const frameDim = computeFrameObsDim(policyConfig?.obsTerms ?? [], numActions);
  return frameDim * globalHist;
}

function clampVal(v, clip) {
  if (typeof clip === 'number' && Number.isFinite(clip) && clip > 0) {
    return Math.max(-clip, Math.min(clip, v));
  }
  if (Array.isArray(clip) && clip.length >= 2) {
    return Math.max(Number(clip[0]), Math.min(Number(clip[1]), v));
  }
  return v;
}

function getScaleAt(scale, index) {
  if (Array.isArray(scale)) {
    const val = Number(scale[index] ?? scale[scale.length - 1] ?? 1.0);
    return Number.isFinite(val) ? val : 1.0;
  }
  const val = Number(scale);
  return Number.isFinite(val) ? val : 1.0;
}

function getOffsetAt(offset, index) {
  if (Array.isArray(offset)) {
    const val = Number(offset[index] ?? 0.0);
    return Number.isFinite(val) ? val : 0.0;
  }
  const val = Number(offset);
  return Number.isFinite(val) ? val : 0.0;
}

/**
 * Pure JS observation assembler supporting obs-block mode (`obs_terms`) and per-index
 * filterable/stackable mode (`per_index`), both with frame-major or channel-major global stacking,
 * phase clock triggers, and clean policy hot-switch resets.
 */
export class CustomObsAssembler {
  constructor(policyConfig) {
    this.policyConfig = policyConfig;
    this.inputMode = policyConfig.inputMode === 'per_index' ? 'per_index' : 'obs_terms';
    this.numActions = policyConfig.jointMappings.length;

    this.policyJointIndexByName = new Map();
    this.defaultJointPosByName = new Map();
    for (let i = 0; i < policyConfig.jointMappings.length; i++) {
      const m = policyConfig.jointMappings[i];
      if (m?.robotJointName && m.robotJointName !== UNUSED_JOINT_VALUE) {
        if (!this.policyJointIndexByName.has(m.robotJointName)) {
          this.policyJointIndexByName.set(m.robotJointName, i);
          this.defaultJointPosByName.set(m.robotJointName, Number(m.defaultPos) || 0);
        }
      }
    }

    this.terms = (policyConfig.obsTerms ?? []).map((term) => {
      const baseDim = computeObsTermBaseDim(term, this.numActions);
      const historyLength = Math.max(1, Math.floor(Number(term.historyLength) || 1));
      const historyOrder = term.historyOrder === 'newest_first' ? 'newest_first' : 'oldest_first';
      return {
        cfg: term,
        baseDim,
        historyLength,
        historyOrder,
        totalDim: baseDim * historyLength,
        raw: new Float32Array(baseDim),
        scaled: new Float32Array(baseDim),
        buffer: new Float32Array(baseDim * historyLength),
        filled: false
      };
    });

    this.inputSlots = (policyConfig.inputIndexMappings ?? []).map((slot) => {
      const stackLength = computeInputSlotDim(slot);
      const historyLag = Math.max(0, Math.floor(Number(slot?.historyLag) || 0));
      const bufferLen = stackLength + historyLag;
      return {
        cfg: slot,
        parsed: parseInputSignalSource(slot?.source),
        stackLength,
        stackOrder: slot?.stackOrder === 'newest_first' ? 'newest_first' : 'oldest_first',
        historyLag,
        bufferLen,
        buffer: new Float32Array(bufferLen),
        filled: false
      };
    });

    this.frameDim = this.inputMode === 'per_index'
      ? this.inputSlots.reduce((sum, s) => sum + s.stackLength, 0)
      : this.terms.reduce((sum, t) => sum + t.totalDim, 0);
    this.globalHistoryLength = Math.max(1, Math.floor(Number(policyConfig.globalHistoryLength) || 1));
    this.globalHistoryOrder = policyConfig.globalHistoryOrder === 'newest_first' ? 'newest_first' : 'oldest_first';
    this.globalStackLayout = policyConfig.globalStackLayout === 'channel_major' ? 'channel_major' : 'frame_major';
    this.globalObsClip = typeof policyConfig.globalObsClip === 'number' ? policyConfig.globalObsClip : null;
    this.totalDim = this.frameDim * this.globalHistoryLength;

    this.frameBuffer = new Float32Array(this.frameDim);
    this.globalHistoryBuffer = new Float32Array(this.frameDim * this.globalHistoryLength);
    this.outputBuffer = new Float32Array(this.totalDim);
    this.globalFilled = false;

    this.lastActions = new Float32Array(this.numActions);
    this.defaultJointPos = new Float32Array(
      policyConfig.jointMappings.map((j) => Number(j.defaultPos) || 0)
    );

    this.phaseTime = 0;
    this.phaseActive = false;
    this._gravOut = new Float32Array(3);
    this._linVelOut = new Float32Array(3);
    this._eulerOut = [0, 0, 0];
  }

  _findPhaseConfig() {
    if (this.inputMode === 'per_index') {
      const slot = this.inputSlots.find((s) => (
        s.parsed.sourceType === 'phase_sin' || s.parsed.sourceType === 'phase_cos'
      ));
      if (!slot) return null;
      return {
        mode: slot.cfg.phaseMode === 'oneshot_trigger' ? 'oneshot_trigger' : 'cyclic',
        period: Math.max(1e-4, Number(slot.cfg.phasePeriod) || 1.0)
      };
    }
    const term = this.terms.find((t) => t.cfg.type === 'phase_clock');
    if (!term) return null;
    return {
      mode: term.cfg.params?.mode || 'cyclic',
      period: Math.max(1e-4, Number(term.cfg.params?.period) || 1.0)
    };
  }

  hasOneShotPhase() {
    if (this.inputMode === 'per_index') {
      return this.inputSlots.some((s) => (
        (s.parsed.sourceType === 'phase_sin' || s.parsed.sourceType === 'phase_cos')
        && s.cfg.phaseMode === 'oneshot_trigger'
      ));
    }
    return this.terms.some((t) => t.cfg.type === 'phase_clock' && t.cfg.params?.mode === 'oneshot_trigger');
  }

  hasAnyPhase() {
    if (this.inputMode === 'per_index') {
      return this.inputSlots.some((s) => (
        s.parsed.sourceType === 'phase_sin' || s.parsed.sourceType === 'phase_cos'
      ));
    }
    return this.terms.some((t) => t.cfg.type === 'phase_clock');
  }

  triggerPhase() {
    this.phaseTime = 0;
    this.phaseActive = true;
  }

  advancePhase(dt) {
    const stepDt = Math.max(0, Number(dt) || 0);
    const phaseCfg = this._findPhaseConfig();
    if (!phaseCfg) return;
    const { period, mode } = phaseCfg;
    if (mode === 'oneshot_trigger') {
      if (this.phaseActive) {
        this.phaseTime = Math.min(this.phaseTime + stepDt, period);
        if (this.phaseTime >= period) {
          this.phaseActive = false;
        }
      }
    } else {
      this.phaseTime = (this.phaseTime + stepDt) % period;
    }
  }

  reset(state = null, options = {}) {
    if (!options.keepLastAction) {
      this.lastActions.fill(0);
    }
    const phaseCfg = this._findPhaseConfig();
    this.phaseTime = phaseCfg?.mode === 'oneshot_trigger' ? phaseCfg.period : 0;
    this.phaseActive = false;
    this.globalFilled = false;
    this.globalHistoryBuffer.fill(0);
    for (const term of this.terms) {
      term.filled = false;
      term.buffer.fill(0);
    }
    for (const slot of this.inputSlots) {
      slot.filled = false;
      slot.buffer.fill(0);
    }
    this.outputBuffer.fill(0);
    if (state) {
      // Prime history with initial state without advancing phase
      this.compute(state);
    }
  }

  _readJointScalar(state, jointName, isVel) {
    const robotIdx = state.robotJointIndexByName?.get(jointName);
    if (robotIdx !== undefined) {
      const arr = isVel ? state.allRobotJointVel : state.allRobotJointPos;
      return arr?.[robotIdx] ?? 0;
    }
    const polIdx = this.policyJointIndexByName.get(jointName);
    if (polIdx !== undefined) {
      const arr = isVel ? state.jointVel : state.jointPos;
      return arr?.[polIdx] ?? 0;
    }
    return 0;
  }

  _readSlotRaw(slot, state) {
    const { parsed, cfg } = slot;
    const type = parsed.sourceType;
    const c = parsed.componentIndex;
    if (type === 'base_ang_vel') {
      return state.rootAngVel?.[c] ?? 0;
    }
    if (type === 'base_lin_vel') {
      return this._linVelOut[c] ?? 0;
    }
    if (type === 'projected_gravity') {
      return this._gravOut[c] ?? 0;
    }
    if (type === 'base_quat') {
      return (state.rootQuat ?? [1, 0, 0, 0])[c] ?? 0;
    }
    if (type === 'base_euler_rpy') {
      return this._eulerOut[c] ?? 0;
    }
    if (type === 'velocity_command') {
      return state.cmd?.[c] ?? 0;
    }
    if (type === 'command_13') {
      return c < 3 ? (state.cmd?.[c] ?? 0) : 0;
    }
    if (type === 'joint_pos_rel') {
      const q = this._readJointScalar(state, parsed.jointName, false);
      const q0 = this.defaultJointPosByName.get(parsed.jointName) ?? 0;
      return q - q0;
    }
    if (type === 'joint_pos_abs') {
      return this._readJointScalar(state, parsed.jointName, false);
    }
    if (type === 'joint_vel') {
      return this._readJointScalar(state, parsed.jointName, true);
    }
    if (type === 'last_action') {
      return c < this.lastActions.length ? this.lastActions[c] : 0;
    }
    if (type === 'phase_sin' || type === 'phase_cos') {
      const period = Math.max(1e-4, Number(cfg.phasePeriod) || 1.0);
      const mult = Number.isFinite(Number(cfg.phaseMultiplier))
        ? Number(cfg.phaseMultiplier)
        : 2 * Math.PI;
      const phi = (this.phaseTime / period) * mult * parsed.harmonic;
      return type === 'phase_sin' ? Math.sin(phi) : Math.cos(phi);
    }
    return Number(cfg.constValue) || 0;
  }

  _computeInputSlot(slot, state, outOffset) {
    const raw = this._readSlotRaw(slot, state);
    const { cfg, stackLength, stackOrder, historyLag, bufferLen, buffer } = slot;
    const sVal = Number(cfg.scale);
    const s = Number.isFinite(sVal) ? sVal : 1.0;
    const oVal = Number(cfg.offset);
    const o = Number.isFinite(oVal) ? oVal : 0.0;
    const scaled = cfg.clipBeforeScale !== false
      ? clampVal(raw, cfg.clip) * s + o
      : clampVal(raw * s + o, cfg.clip);

    if (bufferLen === 1) {
      buffer[0] = scaled;
      slot.filled = true;
    } else if (!slot.filled) {
      buffer.fill(scaled);
      slot.filled = true;
    } else {
      buffer.copyWithin(0, 1);
      buffer[bufferLen - 1] = scaled;
    }

    if (stackLength === 1) {
      this.frameBuffer[outOffset] = buffer[bufferLen - 1 - historyLag];
    } else if (stackOrder === 'newest_first') {
      for (let k = 0; k < stackLength; k++) {
        this.frameBuffer[outOffset + k] = buffer[bufferLen - 1 - historyLag - k];
      }
    } else {
      const start = bufferLen - historyLag - stackLength;
      for (let k = 0; k < stackLength; k++) {
        this.frameBuffer[outOffset + k] = buffer[start + k];
      }
    }
  }

  _computeRawTerm(term, state) {
    const { cfg, baseDim, raw } = term;
    const type = cfg.type;
    if (type === 'base_ang_vel') {
      raw[0] = state.rootAngVel?.[0] ?? 0;
      raw[1] = state.rootAngVel?.[1] ?? 0;
      raw[2] = state.rootAngVel?.[2] ?? 0;
    } else if (type === 'base_lin_vel') {
      quatRotateInvVec(state.rootQuat ?? [1, 0, 0, 0], state.rootLinVel ?? [0, 0, 0], this._linVelOut);
      raw[0] = this._linVelOut[0];
      raw[1] = this._linVelOut[1];
      raw[2] = this._linVelOut[2];
    } else if (type === 'projected_gravity') {
      quatRotateInvVec(state.rootQuat ?? [1, 0, 0, 0], [0, 0, -1], this._gravOut);
      raw[0] = this._gravOut[0];
      raw[1] = this._gravOut[1];
      raw[2] = this._gravOut[2];
    } else if (type === 'base_quat') {
      const q = state.rootQuat ?? [1, 0, 0, 0];
      if (cfg.params?.order === 'xyzw') {
        raw[0] = q[1]; raw[1] = q[2]; raw[2] = q[3]; raw[3] = q[0];
      } else {
        raw[0] = q[0]; raw[1] = q[1]; raw[2] = q[2]; raw[3] = q[3];
      }
    } else if (type === 'base_euler_rpy') {
      const [r, p, y] = quatToRpy(state.rootQuat ?? [1, 0, 0, 0]);
      raw[0] = r; raw[1] = p; raw[2] = y;
    } else if (type === 'velocity_command') {
      raw[0] = state.cmd?.[0] ?? 0;
      raw[1] = state.cmd?.[1] ?? 0;
      raw[2] = state.cmd?.[2] ?? 0;
    } else if (type === 'command_13') {
      raw.fill(0);
      raw[0] = state.cmd?.[0] ?? 0;
      raw[1] = state.cmd?.[1] ?? 0;
      raw[2] = state.cmd?.[2] ?? 0;
    } else if (type === 'joint_pos_rel') {
      const q = state.jointPos;
      for (let i = 0; i < baseDim; i++) {
        raw[i] = (q?.[i] ?? 0) - this.defaultJointPos[i];
      }
    } else if (type === 'joint_pos_abs') {
      const q = state.jointPos;
      for (let i = 0; i < baseDim; i++) {
        raw[i] = q?.[i] ?? 0;
      }
    } else if (type === 'joint_vel') {
      const dq = state.jointVel;
      for (let i = 0; i < baseDim; i++) {
        raw[i] = dq?.[i] ?? 0;
      }
    } else if (type === 'last_action') {
      raw.set(this.lastActions.subarray(0, baseDim));
    } else if (type === 'phase_clock') {
      const period = Math.max(1e-4, Number(cfg.params?.period) || 1.0);
      const mult = Number.isFinite(Number(cfg.params?.phaseMultiplier))
        ? Number(cfg.params.phaseMultiplier)
        : 2 * Math.PI;
      const harmonics = Array.isArray(cfg.params?.harmonics) && cfg.params.harmonics.length > 0
        ? cfg.params.harmonics
        : [1];
      const phi = (this.phaseTime / period) * mult;
      let idx = 0;
      for (let h = 0; h < harmonics.length; h++) {
        const factor = Number(harmonics[h]) || 1;
        raw[idx++] = Math.sin(phi * factor);
        raw[idx++] = Math.cos(phi * factor);
      }
    } else if (type === 'constant') {
      const vals = Array.isArray(cfg.params?.values) ? cfg.params.values : [0];
      for (let i = 0; i < baseDim; i++) {
        raw[i] = Number(vals[i]) || 0;
      }
    }

    // Apply clip / scale / offset
    const clipBefore = cfg.clipBeforeScale !== false;
    for (let i = 0; i < baseDim; i++) {
      let v = raw[i];
      const s = getScaleAt(cfg.scale, i);
      const o = getOffsetAt(cfg.offset, i);
      if (clipBefore) {
        v = clampVal(v, cfg.clip) * s + o;
      } else {
        v = clampVal(v * s + o, cfg.clip);
      }
      term.scaled[i] = v;
    }

    // Push into term history buffer
    if (term.historyLength === 1) {
      term.buffer.set(term.scaled, 0);
      term.filled = true;
    } else if (!term.filled) {
      for (let h = 0; h < term.historyLength; h++) {
        term.buffer.set(term.scaled, h * baseDim);
      }
      term.filled = true;
    } else if (term.historyOrder === 'newest_first') {
      term.buffer.copyWithin(baseDim, 0, (term.historyLength - 1) * baseDim);
      term.buffer.set(term.scaled, 0);
    } else {
      term.buffer.copyWithin(0, baseDim);
      term.buffer.set(term.scaled, (term.historyLength - 1) * baseDim);
    }
  }

  compute(state) {
    if (this.inputMode === 'per_index') {
      const q = state.rootQuat ?? [1, 0, 0, 0];
      quatRotateInvVec(q, state.rootLinVel ?? [0, 0, 0], this._linVelOut);
      quatRotateInvVec(q, [0, 0, -1], this._gravOut);
      this._eulerOut = quatToRpy(q);

      let offset = 0;
      for (let i = 0; i < this.inputSlots.length; i++) {
        const slot = this.inputSlots[i];
        this._computeInputSlot(slot, state, offset);
        offset += slot.stackLength;
      }
    } else {
      let offset = 0;
      for (let i = 0; i < this.terms.length; i++) {
        const term = this.terms[i];
        this._computeRawTerm(term, state);
        this.frameBuffer.set(term.buffer, offset);
        offset += term.totalDim;
      }
    }

    const F = this.frameDim;
    const H = this.globalHistoryLength;
    if (H === 1) {
      this.outputBuffer.set(this.frameBuffer, 0);
      this.globalFilled = true;
    } else {
      if (!this.globalFilled) {
        for (let h = 0; h < H; h++) {
          this.globalHistoryBuffer.set(this.frameBuffer, h * F);
        }
        this.globalFilled = true;
      } else {
        this.globalHistoryBuffer.copyWithin(0, F);
        this.globalHistoryBuffer.set(this.frameBuffer, (H - 1) * F);
      }

      if (this.globalStackLayout === 'channel_major') {
        for (let s = 0; s < H; s++) {
          const srcBase = (this.globalHistoryOrder === 'newest_first' ? (H - 1 - s) : s) * F;
          for (let ch = 0; ch < F; ch++) {
            this.outputBuffer[ch * H + s] = this.globalHistoryBuffer[srcBase + ch];
          }
        }
      } else if (this.globalHistoryOrder === 'newest_first') {
        for (let s = 0; s < H; s++) {
          const srcStart = (H - 1 - s) * F;
          this.outputBuffer.set(this.globalHistoryBuffer.subarray(srcStart, srcStart + F), s * F);
        }
      } else {
        this.outputBuffer.set(this.globalHistoryBuffer, 0);
      }
    }

    if (typeof this.globalObsClip === 'number' && Number.isFinite(this.globalObsClip) && this.globalObsClip > 0) {
      const c = this.globalObsClip;
      for (let i = 0; i < this.totalDim; i++) {
        const v = this.outputBuffer[i];
        if (v > c) this.outputBuffer[i] = c;
        else if (v < -c) this.outputBuffer[i] = -c;
      }
    }

    return this.outputBuffer;
  }

  recordAction(clippedAction) {
    this.lastActions.set(clippedAction);
  }
}
