// Browser port of LearnSysLab's g1_box_deploy/{locomotion,policy_io}.py and run_policy.py.
// Copyright 2026 Jim Yun-Jin Li and the Learning Systems and Robotics Lab (LSY), TUM.
// SPDX-License-Identifier: Apache-2.0
import * as ort from 'onnxruntime-web/wasm';
import { ONNXModule } from '../onnxHelper.js';
import { CarryMetrics, DROP_ZONE } from './metrics.js';
import { quatConjugate, quatMultiply, yawComponent } from '../utils/math.js';
import { createWeightedProgressReporter, fetchUint8ArrayWithProgress } from '../fetchWithProgress.js';
import { createDepthSensor } from './depth.js';
import { addCarryVisuals } from './visuals.js';

const N = 29;
const STRIDE = 58 + 4 + N; // reference q/dq, torso quaternion (wxyz), PD target
const SUBSTEPS = 20; // 1 kHz sensor-based PD, 50 Hz controller
const WALK_TICKS = 150;
const BOX_START = WALK_TICKS + 7; // 0.1 s blend + wait for a live depth frame

function actor(path, size, vision = false) {
  const feeds = { obs: new ort.Tensor('float32', new Float32Array(size), [1, size]) };
  if (vision) feeds.depth = new ort.Tensor('float32', new Float32Array(48 * 64), [1, 1, 48, 64]);
  const net = new ONNXModule({
    path,
    meta: { in_keys: Object.keys(feeds), out_keys: ['action'] }
  });
  return {
    net, feeds,
    async run() {
      const [result] = await net.runInference(feeds);
      const action = result.action.data;
      if (action.length !== N || !action.every(Number.isFinite)) throw new Error(path + ' invalid action');
      return action;
    }
  };
}

// The production host and the isolated verification harness use the same two policies.
export async function loadG1BoxRunner(host, cfg, onProgress) {
  const { mujoco, model, data, renderer } = host;
  const walk = actor(cfg.locomotionPath, 480);
  const box = actor(cfg.onnx.path, 154, true);
  const report = createWeightedProgressReporter([0.34, 0.56, 0.1], onProgress);
  const tasks = await Promise.allSettled([
    walk.net.init(r => report(0, r)),
    box.net.init(r => report(1, r)),
    fetchUint8ArrayWithProgress(cfg.referencePath, r => report(2, r))
  ]);
  try {
    const failure = tasks.find(task => task.status === 'rejected');
    if (failure) throw failure.reason;
    if (host._disposed || host.model !== model) throw new Error('G1 scene unloaded');
    const bytes = tasks[2].value;
    if (model.nu !== N || model.opt.timestep !== 0.001 || bytes.byteLength !== 495 * STRIDE * 4) {
      throw new Error('Unexpected G1 model, timestep or reference');
    }
    const frames = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const runner = new G1BoxRunner(mujoco, model, data, cfg, walk, box, frames);
    if (renderer) {
      addCarryVisuals(host);
      runner.sensor = createDepthSensor(runner, renderer);
    }
    return runner;
  } catch (error) {
    await Promise.all([walk.net.release(), box.net.release()]);
    throw error;
  }
}

function torso(imu, yaw, roll, pitch) {
  const z = [Math.cos(yaw/2), 0, 0, Math.sin(yaw/2)];
  const x = [Math.cos(roll/2), Math.sin(roll/2), 0, 0];
  const y = [Math.cos(pitch/2), 0, Math.sin(pitch/2), 0];
  return quatMultiply(imu, quatMultiply(quatMultiply(z, x), y));
}

function blend(a, b, t) {
  return a.map((v, i) => v + (b[i] - v) * t);
}

export class G1BoxRunner {
  constructor(mj, model, data, cfg, walk, box, frames) {
    Object.assign(this, { mj, model, data, config: cfg, walk, box, frames });
    this.boxEnd = BOX_START + frames.length / STRIDE;
    this.duration = this.boxEnd + 80; // restore the standing policy and observe another 1.5 s
    const find = (type, name) => {
      const id = mj.mj_name2id(model, mj.mjtObj['mjOBJ_' + type].value, name);
      if (id < 0) throw new Error('Missing ' + name);
      return id;
    };
    const sensor = n => model.sensor_adr[find('SENSOR', n)];
    const joint = n => model.jnt_qposadr[find('JOINT', n)];
    this.rootAdr = joint('floating_base_joint');
    this.boxAdr = joint('object_freejoint');
    this.boxGeom = find('GEOM', 'obj');
    this.floorGeom = find('GEOM', 'floor');
    this.hand = new Map();
    for (const [side, count] of [['left', 11], ['right', 10]]) {
      for (let i = 0; i < count; ++i) this.hand.set(find('GEOM', side + '_hand_col_' + i), side);
    }
    this.pos = cfg.joints.map(n => sensor(n + '_pos'));
    this.vel = cfg.joints.map(n => sensor(n + '_vel'));
    this.qadr = cfg.joints.map(n => joint(n + '_joint'));
    this.act = cfg.joints.map(n => find('ACTUATOR', n));
    this.waist = ['waist_yaw', 'waist_roll', 'waist_pitch'].map(n => cfg.joints.indexOf(n));
    this.imu = sensor('imu_quat');
    this.gyro = sensor('imu_gyro');
    this.last = new Float32Array(N);
    this.isInferencing = false;
    this.playbackRate = 1;
    this.goalWeight = 0;
    this.epoch = 0;
    this.reset();
  }

  async release() {
    this.sensor?.dispose();
    await Promise.all([this.walk.net.release(), this.box.net.release()]);
  }

  get finished() {
    return this.tick >= this.duration;
  }

  get canStep() {
    return !this.finished && !this.paused && !this.failed;
  }

  togglePause() {
    if (!this.finished && !this.failed) this.paused = !this.paused;
  }

  toggleSpeed() {
    this.playbackRate = this.playbackRate === 1 ? 0.5 : 1;
  }

  adjustFollowTarget(target) {
    // Keep the landing zone in frame when the available view is narrow.
    target.x += (DROP_ZONE.x - target.x) * this.goalWeight;
    target.z += (-DROP_ZONE.y - target.z) * this.goalWeight;
  }

  handleStepError(error) {
    this.failed = true;
    console.error('G1 box carry stopped', error);
  }

  get stage() {
    if (this.failed) return 'error';
    if (this.finished) return this.metrics.result().passed ? 'completed' : 'missed';
    if (this.phase !== 'carry') return this.phase;
    const { floor, carry, left, right, lift } = this.metrics;
    if (floor && carry > 0) return 'placed';
    if (left && right) return lift > 0.1 ? 'carry' : 'grasp';
    return carry ? 'release' : 'reach';
  }

  reset() {
    this.resetAt(-0.08, 0);
  }

  // World-space offset selected from the P0 placement grid for upright release.
  resetAt(dx, dy) {
    const { mj, model, data, config: cfg } = this;
    mj.mj_resetData(model, data);
    const q = data.qpos;
    q.set(cfg.root, this.rootAdr);
    q.set(cfg.box, this.boxAdr);
    q[this.boxAdr] += dx;
    q[this.boxAdr + 1] += dy;
    this.qadr.forEach((adr, i) => { q[adr] = this.frames[i]; });
    mj.mj_forward(model, data);
    this.epoch++;
    this.tick = 0;
    this.failed = false;
    this.paused = false;
    this.lastInferenceMs = 0;
    this.target = null;
    this.historyReady = false;
    this.last.fill(0);
    this.depthFrames = 0;
    this.walk.feeds.obs.data.fill(0);
    this.box.feeds.obs.data.fill(0);
    this.box.feeds.depth.data.fill(0);
    this.stats = { walk: 0, box: 0, inferenceMs: 0 };
    this.phase = 'prepare';
    this.metrics = new CarryMetrics(this);
  }

  // The locomotion policy expects five frames per term, oldest first, not five whole observations.
  walkObservation([w, x, y, z], gyro, q, dq) {
    const obs = this.walk.feeds.obs.data;
    const gravity = [2*(w*y-z*x), -2*(w*x+z*y), 1-2*(w*w+z*z)];
    const terms = [gyro.map(v => v*0.2), gravity, [0, 0, 0],
      q.map((v, i) => v - this.config.standing[i]), dq.map(v => v*0.05), this.last];
    let start = 0;
    for (const term of terms) {
      const n = term.length;
      if (this.historyReady) obs.copyWithin(start, start + n, start + 5*n);
      for (let j = this.historyReady ? 4 : 0; j < 5; ++j) obs.set(term, start + j*n);
      start += 5*n;
    }
    this.historyReady = true;
  }

  boxObservation(offset, orientation, gyro, q, dq) {
    const obs = this.box.feeds.obs.data;
    obs.set(this.frames.subarray(offset, offset + 58));
    const ref = quatMultiply(this.yaw, this.frames.subarray(offset + 58, offset + 62));
    const [w, x, y, z] = quatMultiply(quatConjugate(orientation), ref);
    // Isaac Lab flattens R[:, :2] row-major, unlike the existing G1 Tracking observation.
    obs.set([1-2*(y*y+z*z), 2*(x*y-w*z), 2*(x*y+w*z), 1-2*(x*x+z*z), 2*(x*z-w*y), 2*(y*z+w*x)], 58);
    obs.set(gyro, 64);
    obs.set(q.map((v, i) => v - this.config.standing[i]), 67);
    obs.set(dq, 96);
    obs.set(this.last, 125);
  }

  async infer(key) {
    const t = performance.now();
    const epoch = this.epoch;
    this.isInferencing = true;
    try {
      const action = await this[key].run();
      // A reset can arrive while ONNX is yielding. Never commit a stale action.
      if (epoch !== this.epoch) return false;
      this.last.set(action);
      this.lastInferenceMs = performance.now() - t;
      this.stats.inferenceMs += this.lastInferenceMs;
      this.stats[key]++;
      return true;
    } finally {
      this.isInferencing = false;
    }
  }

  async step() {
    const { data, config: cfg, frames, tick } = this;
    const { standing, walkKp, walkKd, boxKp, boxKd } = cfg;
    const sd = data.sensordata;
    const q = this.pos.map(a => sd[a]);
    const dq = this.vel.map(a => sd[a]);
    const imu = sd.subarray(this.imu, this.imu + 4);
    const gyro = sd.subarray(this.gyro, this.gyro + 3);
    const orientation = torso(imu, ...this.waist.map(i => q[i]));
    let target, kp = walkKp, kd = walkKd;
    if (tick < 26) {
      this.phase = 'prepare';
      target = blend(frames.subarray(0, N), standing, tick/25);
    } else if (tick < WALK_TICKS || tick >= this.boxEnd + 5) {
      this.phase = tick < WALK_TICKS ? 'stand' : 'recover';
      this.walkObservation(imu, gyro, q, dq);
      if (!await this.infer('walk')) return;
      target = standing.map((v, i) => v + 0.25 * this.last[i]);
    } else if (tick < BOX_START) {
      this.phase = 'transition';
      if (tick === WALK_TICKS) this.startQ = q;
      const t = Math.min(1, (tick - WALK_TICKS)/5);
      target = blend(this.startQ, frames.subarray(62, STRIDE), t);
      kp = blend(walkKp, boxKp, t);
      kd = blend(walkKd, boxKd, t);
      if (tick === BOX_START - 1) {
        this.yaw = quatMultiply(yawComponent(orientation), quatConjugate(yawComponent(frames.subarray(58, 62))));
        this.last.fill(0);
      }
    } else if (tick < this.boxEnd) {
      this.phase = 'carry';
      if (!this.depthFrames) throw new Error('Depth not ready');
      const offset = (tick - BOX_START) * STRIDE;
      this.boxObservation(offset, orientation, gyro, q, dq);
      if (!await this.infer('box')) return;
      target = cfg.scale.map((v, i) => frames[offset + 62 + i] + v * this.last[i]);
      kp = boxKp;
      kd = boxKd;
      if (tick + 1 === this.boxEnd) this.startQ = q;
    } else {
      this.phase = 'transition';
      this.last.fill(0);
      this.historyReady = false;
      const t = (tick - this.boxEnd + 1)/5;
      target = blend(this.startQ, standing, t);
      kp = blend(boxKp, walkKp, t);
      kd = blend(boxKd, walkKd, t);
    }
    this.kp = kp;
    this.kd = kd;
    this.target = target;
    return target;
  }

  // Read the model's joint sensors at every 1 ms physics step, as in sim2sim.py.
  applyControl() {
    const { target, kp, kd } = this;
    const sd = this.data.sensordata;
    const ctrl = this.data.ctrl;
    for (let i = 0; i < N; i++) {
      ctrl[this.act[i]] = kp[i] * (target[i] - sd[this.pos[i]]) - kd[i] * sd[this.vel[i]];
    }
  }

  afterSubstep(substep, capture = this.sensor.capture) {
    // Depth runs on the physics clock, including across policy tick boundaries.
    if ((this.tick * SUBSTEPS + substep + 1) % 33 === 0) {
      try {
        capture(this.box.feeds.depth.data);
        this.depthFrames++;
      } catch (error) {
        this.handleStepError(error);
      }
    }
  }

  afterStep() {
    this.tick++;
    try {
      this.metrics.update();
    } catch (error) {
      this.handleStepError(error);
    }
  }
}
