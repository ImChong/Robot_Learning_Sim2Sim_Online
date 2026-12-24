/** Slider limits in Demo.vue for G1 AMP velocity commands. */
export const AMP_CMD_LIMITS = {
  cmdX: { min: -1.5, max: 3.0 },
  cmdY: { min: -1.0, max: 1.0 },
  cmdYaw: { min: -1.57, max: 1.57 }
};

/** Moderate walk / strafe / in-place turn speeds (m/s, rad/s). */
export const AMP_CMD_WALK = {
  vx: 0.8,
  vxBack: 0.6,
  vy: 0.35,
  yaw: 0.5
};

/** Maximum command magnitudes (matches slider maxima). */
export const AMP_CMD_SPRINT = {
  vx: AMP_CMD_LIMITS.cmdX.max,
  vxBack: -AMP_CMD_LIMITS.cmdX.min,
  vy: AMP_CMD_LIMITS.cmdY.max,
  yaw: AMP_CMD_LIMITS.cmdYaw.max
};

const AMP_MOVEMENT_KEY_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE'
]);

const AMP_KNOCKDOWN_KEY_CODES = new Set(['Enter', 'NumpadEnter']);

export function isAmpMovementKey(code) {
  return AMP_MOVEMENT_KEY_CODES.has(code);
}

export function isAmpKnockdownKey(code) {
  return AMP_KNOCKDOWN_KEY_CODES.has(code);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Map held movement keys to [vx, vy, yaw_rate] for the AMP policy.
 * Body frame: +X forward, +Y left, +yaw left (CCW).
 */
export function computeAmpCommandFromKeys(keys, shiftKey = false) {
  const held = keys instanceof Set ? keys : new Set(keys);
  const speed = shiftKey ? AMP_CMD_SPRINT : AMP_CMD_WALK;

  let cmdX = 0;
  if (held.has('KeyW') && !held.has('KeyS')) {
    cmdX = speed.vx;
  } else if (held.has('KeyS') && !held.has('KeyW')) {
    cmdX = -speed.vxBack;
  }

  let cmdY = 0;
  if (held.has('KeyQ') && !held.has('KeyE')) {
    cmdY = speed.vy;
  } else if (held.has('KeyE') && !held.has('KeyQ')) {
    cmdY = -speed.vy;
  }

  let cmdYaw = 0;
  if (held.has('KeyA') && !held.has('KeyD')) {
    cmdYaw = speed.yaw;
  } else if (held.has('KeyD') && !held.has('KeyA')) {
    cmdYaw = -speed.yaw;
  }

  return {
    cmdX: clamp(cmdX, AMP_CMD_LIMITS.cmdX.min, AMP_CMD_LIMITS.cmdX.max),
    cmdY: clamp(cmdY, AMP_CMD_LIMITS.cmdY.min, AMP_CMD_LIMITS.cmdY.max),
    cmdYaw: clamp(cmdYaw, AMP_CMD_LIMITS.cmdYaw.min, AMP_CMD_LIMITS.cmdYaw.max)
  };
}

/** True when a key event originated in a real text field (not the policy v-select). */
export function shouldIgnoreAmpKeyboardTarget(target) {
  if (!target) {
    return false;
  }
  if (target.isContentEditable === true) {
    return true;
  }
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (tag !== 'INPUT') {
    return false;
  }
  if (target.readOnly) {
    return false;
  }
  if (typeof target.closest === 'function' && target.closest('[data-test="policy-select"]')) {
    return false;
  }
  return true;
}

/** UI rows for the AMP keyboard hint panel (labels resolved in Demo.vue). */
export const AMP_KEYBOARD_CONTROL_ROWS = [
  { key: 'W', labelKey: 'ampKeyForward' },
  { key: 'S', labelKey: 'ampKeyBackward' },
  { key: 'A', labelKey: 'ampKeyRotateLeft' },
  { key: 'D', labelKey: 'ampKeyRotateRight' },
  { key: 'Q', labelKey: 'ampKeyLeft' },
  { key: 'E', labelKey: 'ampKeyRight' },
  { key: 'SHIFT', labelKey: 'ampKeySprint' },
  { key: 'ENTER', labelKey: 'ampKeyKnockdown' }
];

// The unfocused scene receives keys on body. Keep movement after choosing a
// policy, but never take activation or editing keys from a focused control.
export function canUseSimulationShortcut(event, extraTargetSelector = null) {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  const target = event.target;
  if (!target || shouldIgnoreAmpKeyboardTarget(target)) return false;
  const doc = target.ownerDocument;
  if (doc?.hidden || doc?.querySelector('dialog[open], .v-overlay--active[role="dialog"]')) return false;
  if (target === doc?.body || target === doc?.documentElement) return true;
  if (extraTargetSelector && target.closest?.(extraTargetSelector)) return true;
  if (target.closest?.('[data-test="policy-select"]')) {
    return target.getAttribute('aria-expanded') !== 'true'
      && (isAmpMovementKey(event.code) || event.key === 'Shift');
  }
  return Boolean(target.closest?.('#mujoco-container, #playground-mujoco-container'));
}
