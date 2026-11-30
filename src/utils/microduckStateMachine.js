/**
 * Microduck 状态机：下拉栏只保留一个 Microduck 条目，
 * 具体策略（行走 / 站立 / 坐下起立 / 前滚翻 / 左右踢球 / 地面拾取）由控制面板或快捷键触发。
 * 所有腿式状态共用 microduck/scene.xml 与 61 维观测合同，热切换时只重载 ONNX，不重置物理世界。
 */
const CHECKPOINT_ROOT = './examples/checkpoints/microduck';

export const MICRODUCK_POLICY_VALUE = 'microduck';
export const MICRODUCK_SCENE_PATH = 'microduck/scene.xml';
export const MICRODUCK_DEFAULT_STATE = 'walk';

/** 状态机轮询自动跳转条件的间隔（毫秒，供非步同步兜底使用）。 */
export const MICRODUCK_AUTO_NEXT_POLL_MS = 200;

/** 控制步长与状态机步数常量（与 50 Hz / timestep=0.005 * decimation=4 对齐）。 */
export const MICRODUCK_CTRL_DT = 0.02;
export const MICRODUCK_KICK_STEPS = 25; // 0.5 s
export const MICRODUCK_POST_KICK_LOCK_STEPS = 20; // 0.4 s
export const MICRODUCK_GROUND_PICK_PERIOD_S = 4.0;
export const MICRODUCK_GROUND_PICK_END_PHASE = 0.7;
export const MICRODUCK_ROULADE_MIN_STEPS = 40; // 0.8 s
export const MICRODUCK_ROULADE_MAX_STEPS = 200; // 4.0 s
export const MICRODUCK_SIT_SETTLE_STEPS = 30; // 0.6 s
export const MICRODUCK_STAND_UP_STEPS = 100; // 2.0 s

export const MICRODUCK_STATES = [
  {
    value: 'walk',
    group: 'core',
    labelKey: 'microduckStateWalk',
    hintKey: 'microduckStateWalkHint',
    icon: 'ph-person-simple-walk',
    shortcut: null,
    policyPath: `${CHECKPOINT_ROOT}/walk_policy.json`,
    onnxPath: `${CHECKPOINT_ROOT}/alpha_walking.onnx`,
    commandMode: 'velocity',
    transient: false,
    preserveLastActions: true,
    preload: 'eager',
    source: 'pollen-robotics/microduck policies/alpha_walking.onnx'
  },
  {
    value: 'stand',
    group: 'core',
    labelKey: 'microduckStateStand',
    hintKey: 'microduckStateStandHint',
    icon: 'ph-person-simple',
    shortcut: null,
    policyPath: `${CHECKPOINT_ROOT}/stand_policy.json`,
    onnxPath: `${CHECKPOINT_ROOT}/alpha_stand.onnx`,
    commandMode: 'zeros',
    transient: false,
    preserveLastActions: false,
    preload: 'eager',
    source: 'pollen-robotics/microduck policies/alpha_stand.onnx'
  },
  {
    value: 'sitstand',
    group: 'core',
    labelKey: 'microduckStateSitstand',
    hintKey: 'microduckStateSitstandHint',
    icon: 'ph-chair',
    shortcut: 'R',
    policyPath: `${CHECKPOINT_ROOT}/sitstand_policy.json`,
    onnxPath: `${CHECKPOINT_ROOT}/alpha_sitstand.onnx`,
    commandMode: 'sitstand',
    transient: false,
    preserveLastActions: false,
    preload: 'eager',
    source: 'pollen-robotics/microduck policies/alpha_sitstand.onnx'
  },
  {
    value: 'roulade',
    group: 'core',
    labelKey: 'microduckStateRoulade',
    hintKey: 'microduckStateRouladeHint',
    icon: 'ph-arrows-clockwise',
    shortcut: 'X',
    policyPath: `${CHECKPOINT_ROOT}/roulade_policy.json`,
    onnxPath: `${CHECKPOINT_ROOT}/roulade.onnx`,
    commandMode: 'zeros',
    transient: true,
    preserveLastActions: true,
    autoNext: 'walk',
    minSimSeconds: MICRODUCK_ROULADE_MIN_STEPS * MICRODUCK_CTRL_DT,
    autoNextSimSeconds: MICRODUCK_ROULADE_MAX_STEPS * MICRODUCK_CTRL_DT,
    preload: 'eager',
    source: 'pollen-robotics/microduck policies/roulade.onnx'
  },
  {
    value: 'kick_left',
    group: 'action',
    labelKey: 'microduckStateKickLeft',
    hintKey: 'microduckStateKickLeftHint',
    icon: 'ph-arrow-bend-up-left',
    shortcut: 'Q',
    policyPath: `${CHECKPOINT_ROOT}/kick_left_policy.json`,
    onnxPath: `${CHECKPOINT_ROOT}/ball_kick_left.onnx`,
    commandMode: 'zeros',
    transient: true,
    preserveLastActions: true,
    autoNext: 'walk',
    autoNextSimSeconds: MICRODUCK_KICK_STEPS * MICRODUCK_CTRL_DT,
    postGraceSimSeconds: MICRODUCK_POST_KICK_LOCK_STEPS * MICRODUCK_CTRL_DT,
    preload: 'ondemand',
    source: 'pollen-robotics/microduck-simulator app/public/policies/ball_kick_left.onnx'
  },
  {
    value: 'kick_right',
    group: 'action',
    labelKey: 'microduckStateKickRight',
    hintKey: 'microduckStateKickRightHint',
    icon: 'ph-arrow-bend-up-right',
    shortcut: 'E',
    policyPath: `${CHECKPOINT_ROOT}/kick_right_policy.json`,
    onnxPath: `${CHECKPOINT_ROOT}/ball_kick_right.onnx`,
    commandMode: 'zeros',
    transient: true,
    preserveLastActions: true,
    autoNext: 'walk',
    autoNextSimSeconds: MICRODUCK_KICK_STEPS * MICRODUCK_CTRL_DT,
    postGraceSimSeconds: MICRODUCK_POST_KICK_LOCK_STEPS * MICRODUCK_CTRL_DT,
    preload: 'ondemand',
    source: 'pollen-robotics/microduck-simulator app/public/policies/ball_kick_right.onnx'
  },
  {
    value: 'ground_pick',
    group: 'action',
    labelKey: 'microduckStateGroundPick',
    hintKey: 'microduckStateGroundPickHint',
    icon: 'ph-hand-arrow-down',
    shortcut: 'G',
    policyPath: `${CHECKPOINT_ROOT}/ground_pick_policy.json`,
    onnxPath: `${CHECKPOINT_ROOT}/alpha_ground_pick.onnx`,
    commandMode: 'phase',
    transient: true,
    preserveLastActions: true,
    autoNext: 'walk',
    phasePeriodSeconds: MICRODUCK_GROUND_PICK_PERIOD_S,
    phaseEnd: MICRODUCK_GROUND_PICK_END_PHASE,
    autoNextSimSeconds: MICRODUCK_GROUND_PICK_PERIOD_S * MICRODUCK_GROUND_PICK_END_PHASE,
    preload: 'ondemand',
    source: 'pollen-robotics/microduck-simulator app/public/policies/alpha_ground_pick.onnx'
  }
];

export const MICRODUCK_CORE_STATES = MICRODUCK_STATES.filter((state) => state.group === 'core');
export const MICRODUCK_ACTION_STATES = MICRODUCK_STATES.filter((state) => state.group === 'action');

export function findMicroduckState(value) {
  return MICRODUCK_STATES.find((state) => state.value === value) ?? null;
}

export function microduckStateOrDefault(value) {
  return findMicroduckState(value) ?? findMicroduckState(MICRODUCK_DEFAULT_STATE);
}

/** 单条下拉栏对应的默认策略资源（默认进入 walk 状态）。 */
export function microduckDefaultPolicyPaths() {
  const state = microduckStateOrDefault(MICRODUCK_DEFAULT_STATE);
  return {
    policyPath: state.policyPath,
    onnxPath: state.onnxPath,
    scenePath: MICRODUCK_SCENE_PATH
  };
}

/** 相位编码（ground_pick 使用 [cos(2π·phase), sin(2π·phase), 0]）。 */
export function computePhaseCommand(phase) {
  const angle = 2 * Math.PI * (Number(phase) || 0);
  return [Math.cos(angle), Math.sin(angle), 0];
}

/** 构造 Microduck 13D Command 向量：[vx, vy, wz, head(4), body(6)]。 */
export function buildMicroduckCommand13({
  stateValue = MICRODUCK_DEFAULT_STATE,
  velocityCmd = [0, 0, 0],
  sitMode = false,
  phase = 0,
  postKickLockSteps = 0
} = {}, out = new Float32Array(13)) {
  out.fill(0);
  if (stateValue === 'walk') {
    if (postKickLockSteps <= 0) {
      out[0] = Number(velocityCmd[0]) || 0;
      out[1] = Number(velocityCmd[1]) || 0;
      out[2] = Number(velocityCmd[2]) || 0;
    }
    return out;
  }
  if (stateValue === 'sitstand') {
    out[0] = sitMode ? 1.0 : 0.0;
    return out;
  }
  if (stateValue === 'ground_pick') {
    const [cx, cy, cz] = computePhaseCommand(phase);
    out[0] = cx;
    out[1] = cy;
    out[2] = cz;
    return out;
  }
  return out;
}

/** 判断状态切换是否允许；坐姿离开需先走站起缓冲。 */
export function canTransitionMicroduckState(
  currentState,
  targetState,
  { isTransientActive = false, isStandingUp = false, sitMode = false, force = false } = {}
) {
  const target = findMicroduckState(targetState);
  if (!target) {
    return { allowed: false, requiresStandUp: false, reason: 'unknown_state' };
  }
  if (force) {
    return { allowed: true, requiresStandUp: false, reason: null };
  }
  if (isTransientActive) {
    return { allowed: false, requiresStandUp: false, reason: 'transient_active' };
  }
  if (isStandingUp) {
    return { allowed: false, requiresStandUp: false, reason: 'standing_up' };
  }
  const requiresStandUp = currentState === 'sitstand' && Boolean(sitMode) && targetState !== 'sitstand';
  return { allowed: true, requiresStandUp, reason: null };
}

/** 创建可测试的纯 JS 状态机运行时状态。 */
export function createMicroduckRuntime() {
  return {
    state: MICRODUCK_DEFAULT_STATE,
    sitMode: false,
    phase: 0,
    transientSteps: 0,
    rouladeTipped: false,
    postKickLockSteps: 0,
    pendingSitSteps: 0,
    standUpSteps: 0,
    pendingNextState: null,
    alternateKickFoot: 'left'
  };
}

/** 重置状态机运行时状态。 */
export function resetMicroduckRuntime(runtime) {
  runtime.state = MICRODUCK_DEFAULT_STATE;
  runtime.sitMode = false;
  runtime.phase = 0;
  runtime.transientSteps = 0;
  runtime.rouladeTipped = false;
  runtime.postKickLockSteps = 0;
  runtime.pendingSitSteps = 0;
  runtime.standUpSteps = 0;
  runtime.pendingNextState = null;
  runtime.alternateKickFoot = 'left';
  return runtime;
}

/** 步同步推进瞬态动作 / 坐站缓冲 / 踢球冷却。 */
export function stepMicroduckTransient(runtime, { dt = MICRODUCK_CTRL_DT, projGravZ = -1 } = {}) {
  const result = {
    switchTo: null,
    preserveLastActions: true,
    needsReset: false,
    setSitMode: null,
    completedState: null
  };

  if (runtime.state === 'walk') {
    if (runtime.postKickLockSteps > 0) {
      runtime.postKickLockSteps -= 1;
    }
    return result;
  }

  if (runtime.state === 'sitstand') {
    if (runtime.pendingSitSteps > 0) {
      runtime.pendingSitSteps -= 1;
      if (runtime.pendingSitSteps === 0) {
        runtime.sitMode = true;
        result.setSitMode = true;
      }
      return result;
    }
    if (runtime.standUpSteps > 0) {
      runtime.standUpSteps -= 1;
      if (runtime.standUpSteps === 0) {
        const next = runtime.pendingNextState ?? MICRODUCK_DEFAULT_STATE;
        runtime.pendingNextState = null;
        result.switchTo = next;
        result.preserveLastActions = false;
        result.setSitMode = false;
        result.completedState = 'sitstand';
      }
    }
    return result;
  }

  if (runtime.state === 'kick_left' || runtime.state === 'kick_right') {
    runtime.transientSteps += 1;
    if (runtime.transientSteps >= MICRODUCK_KICK_STEPS) {
      result.completedState = runtime.state;
      result.switchTo = 'walk';
      result.preserveLastActions = true;
      runtime.postKickLockSteps = MICRODUCK_POST_KICK_LOCK_STEPS;
    }
    return result;
  }

  if (runtime.state === 'ground_pick') {
    const stepDt = Number.isFinite(dt) && dt > 0 ? dt : MICRODUCK_CTRL_DT;
    runtime.phase += stepDt / MICRODUCK_GROUND_PICK_PERIOD_S;
    runtime.transientSteps += 1;
    if (runtime.phase >= MICRODUCK_GROUND_PICK_END_PHASE) {
      result.completedState = 'ground_pick';
      result.switchTo = 'walk';
      result.preserveLastActions = true;
    }
    return result;
  }

  if (runtime.state === 'roulade') {
    runtime.transientSteps += 1;
    if (Number.isFinite(projGravZ) && projGravZ > -0.3) {
      runtime.rouladeTipped = true;
    }
    const upright = Number.isFinite(projGravZ) ? projGravZ < -0.85 : false;
    const done = runtime.rouladeTipped && upright && runtime.transientSteps >= MICRODUCK_ROULADE_MIN_STEPS;
    const expired = runtime.transientSteps >= MICRODUCK_ROULADE_MAX_STEPS;
    if (done || expired) {
      result.completedState = 'roulade';
      result.switchTo = 'walk';
      result.preserveLastActions = upright;
      result.needsReset = !upright;
    }
  }

  return result;
}
