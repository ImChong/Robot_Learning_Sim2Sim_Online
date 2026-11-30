import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Observations } from '../src/simulation/observationHelpers.js';
import {
  MICRODUCK_CMD_LIMITS,
  MICRODUCK_CMD_WALK,
  MICRODUCK_JOYSTICK_PROFILE,
  MICRODUCK_KEYBOARD_CONTROL_ROWS,
  computeMicroduckCommandFromKeys,
  isMicroduckMovementKey,
  isMicroduckSitKey,
  resolveMicroduckActionKey
} from '../src/utils/microduckKeyboardCommand.js';
import {
  AMP_JOYSTICK_PROFILE,
  computeAmpCommandFromJoystick,
  stickVisualFromAmpCommand
} from '../src/utils/ampJoystickCommand.js';
import {
  MICRODUCK_ACTION_STATES,
  MICRODUCK_CORE_STATES,
  MICRODUCK_DEFAULT_STATE,
  MICRODUCK_POLICY_VALUE,
  MICRODUCK_SCENE_PATH,
  MICRODUCK_STATES,
  findMicroduckState,
  microduckDefaultPolicyPaths,
  microduckStateOrDefault
} from '../src/utils/microduckStateMachine.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function readVarint(buf, pos) {
  let val = 0;
  let shift = 0;
  while (true) {
    const b = buf[pos++];
    val += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return [val, pos];
}

function decodeProto(buf, s, e, h) {
  let p = s;
  while (p < e) {
    const [tag, p1] = readVarint(buf, p);
    p = p1;
    const f = tag >>> 3;
    const wt = tag & 7;
    if (wt === 0) {
      const [v, p2] = readVarint(buf, p);
      p = p2;
      h[f]?.(v);
    } else if (wt === 1) {
      p += 8;
    } else if (wt === 2) {
      const [l, p2] = readVarint(buf, p);
      h[f]?.(buf.subarray(p2, p2 + l));
      p = p2 + l;
    } else if (wt === 5) {
      p += 4;
    }
  }
}

function inspectOnnxProto(buf) {
  const td = new TextDecoder();
  const parseIO = (vbuf) => {
    let name = '';
    let elemType = null;
    const dims = [];
    decodeProto(vbuf, 0, vbuf.length, {
      1: (b) => { name = td.decode(b); },
      2: (tb) => decodeProto(tb, 0, tb.length, {
        1: (tt) => decodeProto(tt, 0, tt.length, {
          1: (et) => { elemType = et; },
          2: (sh) => decodeProto(sh, 0, sh.length, {
            1: (d) => decodeProto(d, 0, d.length, {
              1: (v) => dims.push(v),
              2: (s) => dims.push(td.decode(s))
            })
          })
        })
      })
    });
    return { name, elemType, dims };
  };
  const inputs = [];
  const outputs = [];
  const meta = {};
  decodeProto(buf, 0, buf.length, {
    7: (g) => decodeProto(g, 0, g.length, {
      11: (b) => inputs.push(parseIO(b)),
      12: (b) => outputs.push(parseIO(b))
    }),
    14: (m) => {
      let k = '';
      let v = '';
      decodeProto(m, 0, m.length, {
        1: (b) => { k = td.decode(b); },
        2: (b) => { v = td.decode(b); }
      });
      meta[k] = v;
    }
  });
  return { inputs, outputs, meta };
}

test('microduck movement keys (WASD + Arrows), sit key, and P1 action keys are recognized', () => {
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']) {
    assert.equal(isMicroduckMovementKey(code), true, code);
  }
  assert.equal(isMicroduckMovementKey('KeyQ'), false);
  assert.equal(isMicroduckMovementKey('KeyE'), false);
  assert.equal(isMicroduckSitKey('KeyY'), true);

  assert.equal(resolveMicroduckActionKey('KeyQ'), 'kick_left');
  assert.equal(resolveMicroduckActionKey('KeyE'), 'kick_right');
  assert.equal(resolveMicroduckActionKey('KeyF'), 'kick_alternate');
  assert.equal(resolveMicroduckActionKey('KeyG'), 'ground_pick');
  assert.equal(resolveMicroduckActionKey('KeyR'), 'sit_toggle');
  assert.equal(resolveMicroduckActionKey('KeyX'), 'roulade');
  assert.equal(resolveMicroduckActionKey('KeyB'), 'place_ball');
  assert.equal(resolveMicroduckActionKey('KeyC'), 'chase_toggle');
  assert.equal(resolveMicroduckActionKey('Space'), 'reset');
  assert.equal(resolveMicroduckActionKey('KeyW'), null);
});

test('microduck keyboard command supports WASD + Arrow keys, cancels opposing keys, and respects limits', () => {
  const walkW = computeMicroduckCommandFromKeys(['KeyW']);
  const walkUp = computeMicroduckCommandFromKeys(['ArrowUp']);
  assert.deepEqual(walkW, walkUp);
  assert.ok(walkW.cmdX > 0 && walkW.cmdX <= MICRODUCK_CMD_LIMITS.cmdX.max);
  assert.equal(walkW.cmdY, 0);

  const sprint = computeMicroduckCommandFromKeys(['ArrowUp'], true);
  assert.equal(sprint.cmdX, MICRODUCK_CMD_LIMITS.cmdX.max);

  const turnLeft = computeMicroduckCommandFromKeys(['ArrowLeft']);
  const turnRight = computeMicroduckCommandFromKeys(['KeyD']);
  assert.ok(turnLeft.cmdYaw > 0);
  assert.ok(turnRight.cmdYaw < 0);

  const cancel = computeMicroduckCommandFromKeys(['KeyW', 'ArrowDown', 'KeyA', 'ArrowRight']);
  assert.equal(cancel.cmdX, 0);
  assert.equal(cancel.cmdYaw, 0);
});

test('Command13 passes through up to 13 slots and zero-pads missing slots', () => {
  const obs = new Observations.Command13();
  assert.equal(obs.size, 13);

  const twistOnly = obs.compute({ cmd: [0.2, -0.1, 0.8] });
  assert.equal(twistOnly.length, 13);
  assert.ok(Math.abs(twistOnly[0] - 0.2) < 1e-6);
  assert.ok(Math.abs(twistOnly[1] + 0.1) < 1e-6);
  assert.ok(Math.abs(twistOnly[2] - 0.8) < 1e-6);
  for (let i = 3; i < 13; i++) {
    assert.equal(twistOnly[i], 0);
  }

  const full13 = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.01, 0.02, 0.03, 0.11, 0.12, 0.13];
  const outFull = obs.compute({ cmd: full13 });
  for (let i = 0; i < 13; i++) {
    assert.ok(Math.abs(outFull[i] - full13[i]) < 1e-6);
  }
});

test('files.json lists the Microduck scene bundle', () => {
  const files = JSON.parse(readFileSync(join(root, 'public/examples/scenes/files.json'), 'utf8'));
  assert.ok(files.includes('microduck/scene.xml'));
  assert.ok(files.includes('microduck/robot_allcollisions.xml'));
  assert.ok(files.some((path) => path.startsWith('microduck/assets/') && path.endsWith('.stl')));
});

test('microduck scene.xml defines 0.005s timestep, 3m arena walls, freejoint ball, and 28D keyframes', () => {
  const xml = readFileSync(join(root, 'public/examples/scenes/microduck/scene.xml'), 'utf8');
  assert.match(xml, /<option\s+timestep="0\.005"\s*\/>/);
  for (const wall of ['wall_px', 'wall_nx', 'wall_py', 'wall_ny']) {
    assert.match(xml, new RegExp(`name="${wall}"`));
  }
  assert.match(xml, /<body\s+name="ball"/);
  assert.match(xml, /<freejoint\s+name="ball_freejoint"/);
  assert.match(xml, /<geom\s+name="ball_geom"/);

  const keyMatches = [...xml.matchAll(/<key\s+name="([^"]+)"\s+qpos="([^"]+)"\s+ctrl="([^"]+)"/g)];
  assert.deepEqual(keyMatches.map((m) => m[1]), ['INIT', 'STAND', 'SIT', 'FOLD']);
  for (const [, name, qposStr, ctrlStr] of keyMatches) {
    const qposVals = qposStr.trim().split(/\s+/);
    const ctrlVals = ctrlStr.trim().split(/\s+/);
    assert.equal(qposVals.length, 28, `${name} qpos should have 28 values (7 trunk + 14 joints + 7 ball)`);
    assert.equal(ctrlVals.length, 14, `${name} ctrl should have 14 values`);
  }
});

test('microduck policy configs share the 61D contract, 50Hz sim params, and match ONNX IO protobuf', () => {
  const names = [
    'walk_policy.json',
    'stand_policy.json',
    'sitstand_policy.json',
    'roulade_policy.json',
    'kick_left_policy.json',
    'kick_right_policy.json',
    'ground_pick_policy.json'
  ];
  for (const name of names) {
    const config = JSON.parse(readFileSync(join(root, 'public/examples/checkpoints/microduck', name), 'utf8'));
    assert.equal(config.control_type, 'mujoco_position');
    assert.equal(config.obs_joint_pos_relative, true);
    assert.equal(config.obs_ang_vel_sensor, 'imu_ang_vel');
    assert.equal(config.policy_joint_names.length, 14);
    assert.equal(config.default_joint_pos.length, 14);
    assert.equal(config.action_scale, 1.0);
    assert.deepEqual(config.sim, { timestep: 0.005, decimation: 4, control_dt: 0.02 });
    assert.deepEqual(config.initial_state.root_pos, [0, 0, 0.12]);
    assert.equal(config.obs_config.policy.at(-1).name, 'Command13');
    assert.equal(config.policy_kind, 'microduck');
    const obsNames = config.obs_config.policy.map((entry) => entry.name);
    assert.deepEqual(obsNames, [
      'RootAngVelB',
      'ProjectedGravityB',
      'JointPos',
      'JointVel',
      'PrevActions',
      'Command13'
    ]);

    const onnxBuf = new Uint8Array(readFileSync(join(root, 'public', config.onnx.path.replace('./', ''))));
    const proto = inspectOnnxProto(onnxBuf);
    assert.equal(proto.inputs.length, 1);
    assert.equal(proto.inputs[0].name, 'obs');
    assert.equal(proto.inputs[0].elemType, 1);
    assert.deepEqual(proto.inputs[0].dims, [1, 61]);
    assert.equal(proto.outputs.length, 1);
    assert.equal(proto.outputs[0].name, 'actions');
    assert.equal(proto.outputs[0].elemType, 1);
    assert.deepEqual(proto.outputs[0].dims, [1, 14]);
    assert.deepEqual(proto.meta.joint_names.split(','), config.policy_joint_names);
    assert.equal(Number(proto.meta.action_scale), config.action_scale);
  }
});

test('microduck state machine exposes one dropdown value, 4 core states, and 3 P1 action states', () => {
  assert.equal(MICRODUCK_POLICY_VALUE, 'microduck');
  assert.deepEqual(
    MICRODUCK_CORE_STATES.map((state) => state.value),
    ['walk', 'stand', 'sitstand', 'roulade']
  );
  assert.deepEqual(
    MICRODUCK_ACTION_STATES.map((state) => state.value),
    ['kick_left', 'kick_right', 'ground_pick']
  );
  assert.equal(MICRODUCK_STATES.length, 7);
  for (const state of MICRODUCK_STATES) {
    assert.ok(state.policyPath.endsWith('.json'));
    assert.ok(state.onnxPath.endsWith('.onnx'));
    assert.ok(state.labelKey && state.hintKey && state.icon && state.source);
  }
});

test('microduck state lookup falls back to the default walking state', () => {
  assert.equal(findMicroduckState('roulade')?.commandMode, 'zeros');
  assert.equal(findMicroduckState('kick_left')?.commandMode, 'zeros');
  assert.equal(findMicroduckState('ground_pick')?.commandMode, 'phase');
  assert.equal(findMicroduckState('nope'), null);
  assert.equal(microduckStateOrDefault('nope').value, MICRODUCK_DEFAULT_STATE);
  assert.equal(microduckStateOrDefault(undefined).value, 'walk');
});

test('transient microduck states all auto-return to walk and specify preload tiers', () => {
  const transient = MICRODUCK_STATES.filter((state) => state.transient);
  assert.deepEqual(
    transient.map((state) => state.value),
    ['roulade', 'kick_left', 'kick_right', 'ground_pick']
  );
  for (const state of transient) {
    assert.equal(state.autoNext, 'walk');
    assert.ok(state.autoNextSimSeconds > 0);
  }
  assert.equal(findMicroduckState('walk').preload, 'eager');
  assert.equal(findMicroduckState('kick_left').preload, 'ondemand');
  assert.equal(findMicroduckState('kick_right').preload, 'ondemand');
  assert.equal(findMicroduckState('ground_pick').preload, 'ondemand');
});

test('the single microduck dropdown entry defaults to the walking policy', () => {
  const paths = microduckDefaultPolicyPaths();
  const walk = findMicroduckState('walk');
  assert.equal(paths.policyPath, walk.policyPath);
  assert.equal(paths.onnxPath, walk.onnxPath);
  assert.equal(paths.scenePath, MICRODUCK_SCENE_PATH);
});

test('every microduck state points at a shipped policy config and onnx', () => {
  for (const state of MICRODUCK_STATES) {
    const policyFile = join(root, 'public', state.policyPath.replace('./', ''));
    const config = JSON.parse(readFileSync(policyFile, 'utf8'));
    assert.equal(config.policy_kind, 'microduck');
    readFileSync(join(root, 'public', state.onnxPath.replace('./', '')));
  }
});

test('keyboard control hint rows cover movement, kicks, pick, sit, roulade, ball, chase cam, and reset', () => {
  const keys = MICRODUCK_KEYBOARD_CONTROL_ROWS.map((r) => r.key);
  assert.ok(keys.some((k) => k.includes('W/S')));
  assert.ok(keys.some((k) => k.includes('Q / E')));
  assert.ok(keys.includes('F'));
  assert.ok(keys.includes('G'));
  assert.ok(keys.some((k) => k.includes('R')));
  assert.ok(keys.includes('X'));
  assert.ok(keys.includes('B'));
  assert.ok(keys.includes('C'));
  assert.ok(keys.includes('SPACE'));
});

test('the shared joystick honours the Microduck speed profile', () => {
  const full = computeAmpCommandFromJoystick(0, 1, 0, false, true, MICRODUCK_JOYSTICK_PROFILE);
  assert.equal(full.cmdX, MICRODUCK_CMD_LIMITS.cmdX.max);

  const half = computeAmpCommandFromJoystick(0, 0.5, 0, false, true, MICRODUCK_JOYSTICK_PROFILE);
  assert.ok(half.cmdX > 0 && half.cmdX < MICRODUCK_CMD_LIMITS.cmdX.max);

  const strafe = computeAmpCommandFromJoystick(0, 0, 1, false, true, MICRODUCK_JOYSTICK_PROFILE);
  assert.equal(strafe.cmdY, MICRODUCK_CMD_LIMITS.cmdY.max);

  const turn = computeAmpCommandFromJoystick(1, 0, 0, false, true, MICRODUCK_JOYSTICK_PROFILE);
  assert.equal(turn.cmdYaw, MICRODUCK_CMD_LIMITS.cmdYaw.min);

  const ampFull = computeAmpCommandFromJoystick(0, 1, 0, false, true, AMP_JOYSTICK_PROFILE);
  assert.ok(ampFull.cmdX > full.cmdX);
});

test('slider / keyboard commands sync the stick under the Microduck profile', () => {
  const visual = stickVisualFromAmpCommand(
    MICRODUCK_CMD_WALK.vx,
    0,
    0,
    MICRODUCK_JOYSTICK_PROFILE
  );
  assert.ok(visual.normY > 0);
  assert.equal(visual.normX, 0);

  const strafeVisual = stickVisualFromAmpCommand(0, -0.1, 0, MICRODUCK_JOYSTICK_PROFILE);
  assert.equal(strafeVisual.yawDirection, -1);
});
