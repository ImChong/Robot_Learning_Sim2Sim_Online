import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MICRODUCK_GAMEPAD_DEADZONE,
  createMicroduckGamepadController,
  pickStandardGamepad
} from '../src/utils/microduckGamepad.js';

function makePad({
  connected = true,
  mapping = 'standard',
  axes = [0, 0, 0, 0],
  pressedButtons = []
} = {}) {
  const buttons = Array.from({ length: 16 }, (_, idx) => ({
    pressed: pressedButtons.includes(idx),
    value: pressedButtons.includes(idx) ? 1 : 0
  }));
  return { id: 'Mock Standard Pad', connected, mapping, axes, buttons };
}

test('pickStandardGamepad prefers standard mapping among connected pads', () => {
  const nonStd = makePad({ mapping: '' });
  const std = makePad({ mapping: 'standard' });
  const disconnected = makePad({ connected: false, mapping: 'standard' });

  assert.equal(pickStandardGamepad([disconnected, nonStd, std]), std);
  assert.equal(pickStandardGamepad([disconnected, nonStd]), nonStd);
  assert.equal(pickStandardGamepad([disconnected]), null);
});

test('gamepad controller applies deadzone, EMA smoothing, authority release, and right-stick orbit', () => {
  const padCtrl = createMicroduckGamepadController();

  // Within deadzone -> zero velocity and inactive.
  const idle = padCtrl.poll([makePad({ axes: [MICRODUCK_GAMEPAD_DEADZONE * 0.5, 0.05, 0.05, -0.05] })]);
  assert.equal(idle.connected, true);
  assert.equal(idle.active, false);
  assert.equal(idle.cmdX, 0);
  assert.equal(idle.cmdYaw, 0);
  assert.equal(idle.orbitX, 0);
  assert.equal(idle.orbitY, 0);

  // Full forward push on left stick (axis 1 = -1) + right-stick orbit.
  const pushed = padCtrl.poll([makePad({ axes: [0, -1, 0.8, -0.5] })]);
  assert.equal(pushed.active, true);
  assert.ok(pushed.cmdX > 0 && pushed.cmdX < 0.3);
  assert.ok(pushed.orbitX > 0.5);
  assert.ok(pushed.orbitY < -0.3);

  // Settles cleanly back to inactive once released.
  let settled = pushed;
  for (let i = 0; i < 40; i++) {
    settled = padCtrl.poll([makePad({ axes: [0, 0, 0, 0] })]);
  }
  assert.equal(settled.active, false);
  assert.equal(settled.cmdX, 0);
  assert.equal(settled.cmdYaw, 0);
});

test('gamepad controller triggers discrete actions on rising edges only and clears on disconnect', () => {
  const padCtrl = createMicroduckGamepadController();

  const frame1 = padCtrl.poll([makePad({ pressedButtons: [4, 0, 2, 11] })]);
  assert.deepEqual(frame1.actions.sort(), ['chase_toggle', 'ground_pick', 'kick_left', 'sit_toggle']);

  // Holding buttons does not repeat actions.
  const frame2 = padCtrl.poll([makePad({ pressedButtons: [4, 0, 2, 11] })]);
  assert.deepEqual(frame2.actions, []);

  // Releasing and pressing RB, B, Y, DpadUp, Start fires their respective actions.
  padCtrl.poll([makePad({ pressedButtons: [] })]);
  const frame3 = padCtrl.poll([makePad({ pressedButtons: [5, 1, 3, 12, 9] })]);
  assert.deepEqual(frame3.actions.sort(), ['kick_right', 'place_ball', 'reset', 'roulade', 'walk']);

  // Disconnect resets active authority and zeroes outputs immediately.
  padCtrl.poll([makePad({ axes: [0.9, -0.9, 0, 0] })]);
  const disc = padCtrl.poll([]);
  assert.equal(disc.connected, false);
  assert.equal(disc.active, false);
  assert.equal(disc.cmdX, 0);
  assert.equal(disc.cmdYaw, 0);
});
