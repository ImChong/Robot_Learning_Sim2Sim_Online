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
  const numActions = Array.isArray(policyConfig?.jointMappings) ? policyConfig.jointMappings.length : 0;
  const frameDim = computeFrameObsDim(policyConfig?.obsTerms ?? [], numActions);
  const globalHist = Math.max(1, Math.floor(Number(policyConfig?.globalHistoryLength) || 1));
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
 * Pure JS observation assembler supporting per-term scale/offset/clip/history (term-major)
 * AND global frame history (frame-major), phase clock triggers, and clean policy hot-switch resets.
 */
export class CustomObsAssembler {
  constructor(policyConfig) {
    this.policyConfig = policyConfig;
    this.numActions = policyConfig.jointMappings.length;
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

    this.frameDim = this.terms.reduce((sum, t) => sum + t.totalDim, 0);
    this.globalHistoryLength = Math.max(1, Math.floor(Number(policyConfig.globalHistoryLength) || 1));
    this.globalHistoryOrder = policyConfig.globalHistoryOrder === 'newest_first' ? 'newest_first' : 'oldest_first';
    this.globalObsClip = typeof policyConfig.globalObsClip === 'number' ? policyConfig.globalObsClip : null;
    this.totalDim = this.frameDim * this.globalHistoryLength;

    this.frameBuffer = new Float32Array(this.frameDim);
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
  }

  hasOneShotPhase() {
    return this.terms.some((t) => t.cfg.type === 'phase_clock' && t.cfg.params?.mode === 'oneshot_trigger');
  }

  hasAnyPhase() {
    return this.terms.some((t) => t.cfg.type === 'phase_clock');
  }

  triggerPhase() {
    this.phaseTime = 0;
    this.phaseActive = true;
  }

  advancePhase(dt) {
    const stepDt = Math.max(0, Number(dt) || 0);
    const phaseTerm = this.terms.find((t) => t.cfg.type === 'phase_clock');
    if (!phaseTerm) return;
    const period = Math.max(1e-4, Number(phaseTerm.cfg.params?.period) || 1.0);
    const mode = phaseTerm.cfg.params?.mode || 'cyclic';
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
    const oneShotTerm = this.terms.find((t) => t.cfg.type === 'phase_clock' && t.cfg.params?.mode === 'oneshot_trigger');
    this.phaseTime = oneShotTerm
      ? Math.max(1e-4, Number(oneShotTerm.cfg.params?.period) || 1.0)
      : 0;
    this.phaseActive = false;
    this.globalFilled = false;
    for (const term of this.terms) {
      term.filled = false;
      term.buffer.fill(0);
    }
    this.outputBuffer.fill(0);
    if (state) {
      // Prime history with initial state without advancing phase
      this.compute(state);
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
    let offset = 0;
    for (let i = 0; i < this.terms.length; i++) {
      const term = this.terms[i];
      this._computeRawTerm(term, state);
      this.frameBuffer.set(term.buffer, offset);
      offset += term.totalDim;
    }

    if (this.globalHistoryLength === 1) {
      this.outputBuffer.set(this.frameBuffer, 0);
      this.globalFilled = true;
    } else if (!this.globalFilled) {
      for (let h = 0; h < this.globalHistoryLength; h++) {
        this.outputBuffer.set(this.frameBuffer, h * this.frameDim);
      }
      this.globalFilled = true;
    } else if (this.globalHistoryOrder === 'newest_first') {
      this.outputBuffer.copyWithin(this.frameDim, 0, (this.globalHistoryLength - 1) * this.frameDim);
      this.outputBuffer.set(this.frameBuffer, 0);
    } else {
      this.outputBuffer.copyWithin(0, this.frameDim);
      this.outputBuffer.set(this.frameBuffer, (this.globalHistoryLength - 1) * this.frameDim);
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
