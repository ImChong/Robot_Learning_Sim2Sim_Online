import { MICRODUCK_CMD_LIMITS } from './microduckKeyboardCommand.js';

export const MICRODUCK_GAMEPAD_DEADZONE = 0.15;
export const MICRODUCK_GAMEPAD_SMOOTH_ALPHA = 0.18;

const BTN_A = 0;
const BTN_B = 1;
const BTN_X = 2;
const BTN_Y = 3;
const BTN_LB = 4;
const BTN_RB = 5;
const BTN_SELECT = 8;
const BTN_START = 9;
const BTN_R3 = 11;
const BTN_DPAD_UP = 12;
const BTN_DPAD_DOWN = 13;

const BUTTON_ACTION_MAP = [
  [BTN_A, 'ground_pick'],
  [BTN_B, 'roulade'],
  [BTN_X, 'sit_toggle'],
  [BTN_DPAD_DOWN, 'sit_toggle'],
  [BTN_Y, 'place_ball'],
  [BTN_LB, 'kick_left'],
  [BTN_RB, 'kick_right'],
  [BTN_R3, 'chase_toggle'],
  [BTN_DPAD_UP, 'walk'],
  [BTN_START, 'reset'],
  [BTN_SELECT, 'reset']
];

function applyDeadzone(value, deadzone = MICRODUCK_GAMEPAD_DEADZONE) {
  const num = Number(value) || 0;
  const abs = Math.abs(num);
  if (abs < deadzone) {
    return 0;
  }
  return Math.sign(num) * ((abs - deadzone) / (1 - deadzone));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Prefer a standard-mapped connected gamepad, falling back to the first connected pad. */
export function pickStandardGamepad(gamepads) {
  const source = gamepads ?? (typeof navigator !== 'undefined' ? navigator.getGamepads?.() : []);
  if (!source) {
    return null;
  }
  const pads = Array.from(source).filter((pad) => pad && pad.connected);
  return pads.find((pad) => pad.mapping === 'standard') ?? pads[0] ?? null;
}

/**
 * Pure pollable gamepad controller matching Microduck official Sandbox mapping:
 * - Left stick: forward/back + yaw turn (EMA smoothed)
 * - Right stick: camera orbit rates
 * - Buttons: A=ground_pick, B=roulade, X/DpadDown=sit_toggle, Y=place_ball,
 *            LB/RB=kick_left/kick_right, R3=chase_toggle, DpadUp=walk, Start/Select=reset
 */
export function createMicroduckGamepadController({ getVelocityLimits } = {}) {
  const prevButtons = new Map();
  let cmdX = 0;
  let cmdYaw = 0;
  let active = false;

  const readLimits = () => {
    const custom = typeof getVelocityLimits === 'function' ? getVelocityLimits() : null;
    if (custom?.cmdX && custom?.cmdYaw) {
      return custom;
    }
    return MICRODUCK_CMD_LIMITS;
  };

  function resetState() {
    prevButtons.clear();
    cmdX = 0;
    cmdYaw = 0;
    active = false;
  }

  function poll(gamepads) {
    const gp = pickStandardGamepad(gamepads);
    if (!gp) {
      resetState();
      return {
        connected: false,
        id: null,
        active: false,
        cmdX: 0,
        cmdY: 0,
        cmdYaw: 0,
        orbitX: 0,
        orbitY: 0,
        actions: []
      };
    }

    const limits = readLimits();
    const fwdMax = Math.max(0, Number(limits.cmdX?.max) || 0.3);
    const backMax = Math.abs(Number(limits.cmdX?.min) || -0.3);
    const yawMax = Math.max(0, Number(limits.cmdYaw?.max) || 1.5);

    const lx = applyDeadzone(gp.axes?.[0] ?? 0);
    const ly = applyDeadzone(gp.axes?.[1] ?? 0);
    const rx = applyDeadzone(gp.axes?.[2] ?? 0);
    const ry = applyDeadzone(gp.axes?.[3] ?? 0);

    const up = -ly;
    const targetX = clamp(up >= 0 ? up * fwdMax : up * backMax, -backMax, fwdMax);
    const targetYaw = clamp(-lx * yawMax, -yawMax, yawMax);

    cmdX += MICRODUCK_GAMEPAD_SMOOTH_ALPHA * (targetX - cmdX);
    cmdYaw += MICRODUCK_GAMEPAD_SMOOTH_ALPHA * (targetYaw - cmdYaw);

    const stickInput = lx !== 0 || ly !== 0;
    if (stickInput) {
      active = true;
    } else if (active && Math.abs(cmdX) + Math.abs(cmdYaw) < 0.01) {
      active = false;
      cmdX = 0;
      cmdYaw = 0;
    }

    const actions = [];
    const seenActions = new Set();
    const buttons = gp.buttons ?? [];
    for (const [idx, actionName] of BUTTON_ACTION_MAP) {
      const pressed = Boolean(buttons[idx]?.pressed);
      const wasPressed = Boolean(prevButtons.get(idx));
      prevButtons.set(idx, pressed);
      if (pressed && !wasPressed && !seenActions.has(actionName)) {
        seenActions.add(actionName);
        actions.push(actionName);
      }
    }

    return {
      connected: true,
      id: gp.id ?? 'Gamepad',
      active,
      cmdX,
      cmdY: 0,
      cmdYaw,
      orbitX: rx,
      orbitY: ry,
      actions
    };
  }

  return {
    poll,
    reset: resetState
  };
}
