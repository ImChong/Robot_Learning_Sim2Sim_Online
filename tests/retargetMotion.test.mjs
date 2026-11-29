import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toTrackingMotion } from '../src/simulation/retargetMotion.js';
import { TrackingHelper } from '../src/simulation/trackingHelper.js';

const config = JSON.parse(readFileSync(
  new URL('../public/examples/checkpoints/g1/tracking_policy_latest.json', import.meta.url)
));
const dataset = config.tracking.dataset_joint_names;
const policy = config.policy_joint_names;
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

function clip() {
  const names = [...dataset].reverse();
  const time = Array.from({ length: 31 }, (_, i) => i / 30);
  return {
    format: 'gmr_robot_motion',
    robot: 'unitree_g1',
    fps: 30,
    frame_count: time.length,
    dof_names: names,
    dof_pos: time.flatMap(t => names.map(name => dataset.indexOf(name) / 100 + t)),
    root_pos: time.flatMap(t => [t, -t, 0.8]),
    root_rot_xyzw: time.flatMap((t, i) => {
      const sign = i % 2 ? -1 : 1;
      return [0, 0, sign * Math.sin(t * Math.PI / 4), sign * Math.cos(t * Math.PI / 4)];
    })
  };
}

test('G1 Retarget clip keeps its duration and uses the correct joint order and orientation', () => {
  const source = clip();
  const raw = structuredClone(source);
  const motion = toTrackingMotion(source, dataset, 0.02);
  assert.deepEqual(source, raw);
  assert.equal(motion.joint_pos.length, 51);
  assert.equal(motion.root_pos.length, 51);
  assert.equal(motion.root_quat.length, 51);

  const helper = new TrackingHelper({
    ...config.tracking,
    policy_joint_names: policy,
    motions: { default: { joint_pos: [dataset.map(() => 0)], root_pos: [[0, 0, 0.8]], root_quat: [[1, 0, 0, 0]] } }
  });
  assert.deepEqual(helper.addMotions({ walk: motion }).added, ['walk']);
  const { jointPos, rootPos, rootQuat } = helper.motions.walk;
  for (let i = 0; i <= 50; i++) {
    const t = i / 50;
    policy.forEach((name, col) => close(jointPos[i][col], dataset.indexOf(name) / 100 + t));
    close(rootPos[i][0], t);
    close(rootPos[i][1], -t);
    close(rootQuat[i][0], Math.cos(t * Math.PI / 4));
    close(rootQuat[i][3], Math.sin(t * Math.PI / 4));
  }
});

test('uses the supplied step and rounds the duration to the nearest policy step', () => {
  const motion = toTrackingMotion(clip(), dataset, 0.03);
  assert.equal(motion.joint_pos.length, 34);
  close(motion.root_pos.at(-1)[0], 0.99);
  assert.equal(toTrackingMotion(clip(), dataset, 0.04).joint_pos.length, 26);
});

test('accepts a single frame and leaves legacy uploads unchanged', () => {
  const source = clip();
  source.frame_count = 1;
  source.dof_pos = source.dof_pos.slice(0, 29);
  source.root_pos = source.root_pos.slice(0, 3);
  source.root_rot_xyzw = source.root_rot_xyzw.slice(0, 4);
  assert.equal(toTrackingMotion(source, dataset, 0.02).joint_pos.length, 1);
  const legacy = { joint_pos: [[]], root_pos: [[0, 0, 0]], root_quat: [[1, 0, 0, 0]] };
  assert.equal(toTrackingMotion(legacy, dataset, 0.02), legacy);
});

test('rejects incompatible, malformed or oversized output before import', () => {
  const source = clip();
  assert.equal(toTrackingMotion(source, dataset.slice(1), 0.02), null);
  assert.equal(toTrackingMotion(source, dataset, NaN), null);
  const bad = [
    { fps: 0 }, { fps: '30' }, { fps: 0.0001 }, { frame_count: 30.5 },
    { dof_names: Array(29).fill(dataset[0]) },
    { dof_names: [...dataset.slice(0, 28), 'unknown_joint'] },
    { dof_pos: [0] }, { root_pos: [0, 0, 0] },
    { dof_pos: [1e100, ...source.dof_pos.slice(1)] },
    { root_rot_xyzw: [0, 0, 0, 0, ...source.root_rot_xyzw.slice(4)] }
  ];
  for (const override of bad) {
    assert.equal(toTrackingMotion({ ...source, ...override }, dataset, 0.02), null);
  }
});
