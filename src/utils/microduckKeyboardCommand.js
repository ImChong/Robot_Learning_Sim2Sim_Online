/** Slider limits matching microduck_rl infer_policy walking ranges. */
export const MICRODUCK_CMD_LIMITS = {
  cmdX: { min: -0.3, max: 0.3 },
  cmdY: { min: -0.2, max: 0.2 },
  cmdYaw: { min: -1.5, max: 1.5 }
};

/** Moderate walk / strafe / in-place turn speeds (m/s, rad/s). */
export const MICRODUCK_CMD_WALK = {
  vx: 0.2,
  vxBack: 0.15,
  vy: 0.12,
  yaw: 0.8
};

/** Maximum command magnitudes (matches slider maxima). */
export const MICRODUCK_CMD_SPRINT = {
  vx: MICRODUCK_CMD_LIMITS.cmdX.max,
  vxBack: -MICRODUCK_CMD_LIMITS.cmdX.min,
  vy: MICRODUCK_CMD_LIMITS.cmdY.max,
  yaw: MICRODUCK_CMD_LIMITS.cmdYaw.max
};

/** Speed / limit table for the shared mobile joystick (see ampJoystickCommand.js). */
export const MICRODUCK_JOYSTICK_PROFILE = {
  limits: MICRODUCK_CMD_LIMITS,
  walk: MICRODUCK_CMD_WALK,
  sprint: MICRODUCK_CMD_SPRINT
};

const MICRODUCK_MOVEMENT_KEY_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight'
]);

const MICRODUCK_ACTION_KEY_MAP = {
  KeyQ: 'kick_left',
  KeyE: 'kick_right',
  KeyF: 'kick_alternate',
  KeyG: 'ground_pick',
  KeyR: 'sit_toggle',
  KeyX: 'roulade',
  KeyB: 'place_ball',
  KeyC: 'chase_toggle',
  Space: 'reset'
};

export function isMicroduckMovementKey(code) {
  return MICRODUCK_MOVEMENT_KEY_CODES.has(code);
}

export function isMicroduckSitKey(code) {
  return code === 'KeyY';
}

export function resolveMicroduckActionKey(code) {
  return MICRODUCK_ACTION_KEY_MAP[code] ?? null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Map held movement keys (WASD / Arrow keys) to [vx, vy, yaw_rate] for the Microduck walking policy.
 * Body frame: +X forward, +Y left, +yaw left (CCW).
 */
export function computeMicroduckCommandFromKeys(keys, shiftKey = false) {
  const held = keys instanceof Set ? keys : new Set(keys);
  const speed = shiftKey ? MICRODUCK_CMD_SPRINT : MICRODUCK_CMD_WALK;

  const fwd = held.has('KeyW') || held.has('ArrowUp');
  const back = held.has('KeyS') || held.has('ArrowDown');
  const left = held.has('KeyA') || held.has('ArrowLeft');
  const right = held.has('KeyD') || held.has('ArrowRight');

  let cmdX = 0;
  if (fwd && !back) {
    cmdX = speed.vx;
  } else if (back && !fwd) {
    cmdX = -speed.vxBack;
  }

  let cmdYaw = 0;
  if (left && !right) {
    cmdYaw = speed.yaw;
  } else if (right && !left) {
    cmdYaw = -speed.yaw;
  }

  return {
    cmdX: clamp(cmdX, MICRODUCK_CMD_LIMITS.cmdX.min, MICRODUCK_CMD_LIMITS.cmdX.max),
    cmdY: 0,
    cmdYaw: clamp(cmdYaw, MICRODUCK_CMD_LIMITS.cmdYaw.min, MICRODUCK_CMD_LIMITS.cmdYaw.max)
  };
}

/** UI rows for the Microduck keyboard hint panel (labels resolved in Demo.vue). */
export const MICRODUCK_KEYBOARD_CONTROL_ROWS = [
  { key: 'W/S · ↑/↓', labelKey: 'microduckKeyForwardBack', states: ['walk'] },
  { key: 'A/D · ←/→', labelKey: 'microduckKeyTurn', states: ['walk'] },
  { key: 'SHIFT', labelKey: 'microduckKeySprint', states: ['walk'] },
  { key: 'Q / E', labelKey: 'microduckKeyKickLR', states: ['walk', 'stand'] },
  { key: 'F', labelKey: 'microduckKeyKickAlt', states: ['walk', 'stand'] },
  { key: 'G', labelKey: 'microduckKeyGroundPick', states: ['walk', 'stand'] },
  { key: 'R / Y', labelKey: 'microduckKeySit', states: ['walk', 'stand', 'sitstand'] },
  { key: 'X', labelKey: 'microduckKeyRoulade', states: ['walk', 'stand'] },
  { key: 'B', labelKey: 'microduckKeyPlaceBall', states: ['walk', 'stand', 'sitstand', 'roulade', 'kick_left', 'kick_right', 'ground_pick'] },
  { key: 'C', labelKey: 'microduckKeyChaseCam', states: ['walk', 'stand', 'sitstand', 'roulade', 'kick_left', 'kick_right', 'ground_pick'] },
  { key: 'SPACE', labelKey: 'microduckKeyReset', states: ['walk', 'stand', 'sitstand', 'roulade', 'kick_left', 'kick_right', 'ground_pick'] }
];
