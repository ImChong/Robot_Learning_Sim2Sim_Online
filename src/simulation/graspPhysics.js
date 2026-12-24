export const STEP_SECONDS = 0.02;
export const DURATION = 4;
export const GOAL_HEIGHT = 0.05;
export const GOAL_SECONDS = 2;

const DT = 0.0005;
const SUBSTEPS = STEP_SECONDS / DT;
const OPEN_GAP = 0.086;
const TARGET_GAP = 0.034;
const FINGER_WIDTH = 0.012;
const FINGER_HEIGHT = 0.043;
const FINGER_SIZE = `${FINGER_WIDTH / 2} 0.0175 ${FINGER_HEIGHT / 2}`;
const FINGER_X = (OPEN_GAP + FINGER_WIDTH) / 2;
const TRAVEL = (OPEN_GAP - TARGET_GAP) / 2;

// One vertical slide, two opposing fingers, and a 44 mm cube with six free degrees of freedom.
const XML = `
<mujoco>
  <option timestep="${DT}" integrator="implicitfast" cone="elliptic" solver="Newton"
          iterations="100" tolerance="1e-12" impratio="10"/>
  <worldbody>
    <geom name="table" type="plane" size="0 0 0.01"/>
    <body name="wrist" pos="0 0 ${0.003 + FINGER_HEIGHT / 2}" gravcomp="1">
      <joint name="lift" type="slide" axis="0 0 1" range="0 0.15"/>
      <geom name="bridge" type="box" pos="0 0 0.032" size="0.060 0.02 0.006" mass="0.6"/>
      <body name="left" pos="-${FINGER_X} 0 0" gravcomp="1">
        <joint name="left" type="slide" axis="1 0 0" range="0 0.034"/>
        <geom name="left" type="box" size="${FINGER_SIZE}" mass="0.075"/>
      </body>
      <body name="right" pos="${FINGER_X} 0 0" gravcomp="1">
        <joint name="right" type="slide" axis="-1 0 0" range="0 0.034"/>
        <geom name="right" type="box" size="${FINGER_SIZE}" mass="0.075"/>
      </body>
    </body>
    <body name="block" pos="0 0 0.022">
      <freejoint/>
      <geom name="block" type="box" size="0.022 0.022 0.022" mass="0.15"/>
    </body>
  </worldbody>
  <contact>
    <pair geom1="left" geom2="block" condim="3" solref="0.003 1" solimp="0.95 0.99 0.0005"/>
    <pair geom1="right" geom2="block" condim="3" solref="0.003 1" solimp="0.95 0.99 0.0005"/>
  </contact>
  <actuator>
    <position joint="lift" kp="12000" kv="190"/>
    <position joint="left" kp="509" kv="12"/>
    <position joint="right" kp="509" kv="12"/>
  </actuator>
</mujoco>`;

function smooth(time, start, duration) {
  const x = Math.min(1, Math.max(0, (time - start) / duration));
  return x * x * (3 - 2 * x);
}

export function createGraspExperiment(mj, mu) {
  const path = '/tmp/grasp.xml';
  let model, data;
  mj.FS.writeFile(path, XML);
  try {
    model = mj.MjModel.loadFromXML(path);
    data = new mj.MjData(model);
  } catch (error) {
    model?.delete();
    throw error;
  } finally {
    mj.FS.unlink(path);
  }

  const geom = name => mj.mj_name2id(model, mj.mjtObj.mjOBJ_GEOM.value, name);
  const [table, bridge, left, right, block] = ['table', 'bridge', 'left', 'right', 'block'].map(geom);
  const blockBody = model.geom_bodyid[block];
  const halfCube = model.geom_size[3 * block];
  let tick, heldSince, success, frame;

  function measure() {
    let onTable = false, onLeft = false, onRight = false;
    const contacts = data.contact;
    for (let i = 0; i < data.ncon; i++) {
      const c = contacts.get(i);
      const other = c.geom1 === block ? c.geom2 : c.geom2 === block ? c.geom1 : -1;
      onTable ||= other === table;
      onLeft ||= other === left;
      onRight ||= other === right;
      c.delete();
    }
    contacts.delete();

    // Project all three local half-axes onto world Z to find the lowest corner, even when tilted.
    const mat = data.geom_xmat;
    const z = block * 9 + 6;
    const radius = halfCube * (Math.abs(mat[z]) + Math.abs(mat[z + 1]) + Math.abs(mat[z + 2]));
    const height = Math.max(0, data.geom_xpos[3 * block + 2] - radius);
    if (onLeft && onRight && !onTable && height >= GOAL_HEIGHT) heldSince ??= tick;
    else heldSince = null;
    const held = heldSince === null ? 0 : (tick - heldSince) * DT;
    success ||= held >= GOAL_SECONDS;
    return { left: onLeft, right: onRight, table: onTable, height, held, success };
  }

  function snapshot() {
    mj.mj_forward(model, data);
    const xyz = data.geom_xpos;
    const pos = id => Array.from(xyz.subarray(id * 3, id * 3 + 3));
    frame = {
      time: tick * DT, ...measure(),
      gap: xyz[3 * right] - xyz[3 * left] - FINGER_WIDTH,
      leftPos: pos(left), rightPos: pos(right), wristPos: pos(bridge),
      blockPos: pos(block), blockQuat: Array.from(data.xquat.subarray(blockBody * 4, blockBody * 4 + 4))
    };
    return frame;
  }

  function reset(friction = mu) {
    if (!data) throw new Error('Grasp experiment disposed');
    if (!Number.isFinite(friction) || friction < 0) throw new RangeError('Invalid friction coefficient');
    mu = friction;
    // Each pair has two sliding directions followed by torsional and rolling friction.
    for (let i = 0; i < model.npair; i++) {
      model.pair_friction[i * 5] = model.pair_friction[i * 5 + 1] = mu;
    }
    tick = 0;
    heldSince = null;
    success = false;
    mj.mj_resetData(model, data);
    return snapshot();
  }

  function step() {
    if (!data) throw new Error('Grasp experiment disposed');
    if (tick >= DURATION / DT) return frame;
    const ctrl = data.ctrl;
    for (let i = 0; i < SUBSTEPS; i++) {
      const t = tick * DT;
      // Close from 86 to 34 mm target gap, then lift 105 mm. Only the three slides are driven.
      ctrl[1] = ctrl[2] = TRAVEL * smooth(t, 0.2, 0.5);
      ctrl[0] = 0.105 * smooth(t, 0.9, 0.65);
      mj.mj_step(model, data);
      // mj_step leaves contact and geom measurements at the start of this physics tick.
      measure();
      tick++;
    }
    return snapshot();
  }

  function dispose() {
    data?.delete();
    model?.delete();
    data = model = null;
  }

  try {
    reset();
  } catch (error) {
    dispose();
    throw error;
  }
  return { step, reset, dispose };
}
