import { Quaternion } from 'three';

const RETARGET_FORMAT = 'gmr_robot_motion';
// Resampling must not turn a small, low-FPS upload into an unbounded allocation.
const MAX_OUTPUT_FRAMES = 20_000;

function validSamples(values, count) {
  return Array.isArray(values) && values.length === count
    && values.every(value => Number.isFinite(value) && Number.isFinite(Math.fround(value)));
}

/**
 * Convert Robot Retarget Online JSON to the active tracking dataset format.
 * Legacy motion objects are returned unchanged; null means an invalid Retarget clip.
 */
export function toTrackingMotion(clip, datasetJointNames, stepSeconds) {
  if (clip?.format !== RETARGET_FORMAT) return clip;

  const { fps, frame_count: frameCount, dof_names: names, dof_pos: joint,
    root_pos: root, root_rot_xyzw: rotation } = clip;
  if (!Number.isFinite(fps) || fps <= 0 || !Number.isSafeInteger(frameCount) || frameCount < 1
    || !Number.isFinite(stepSeconds) || stepSeconds <= 0 || !datasetJointNames?.length
    || !Array.isArray(names) || names.length !== datasetJointNames.length
    || !names.every(name => typeof name === 'string' && name.length > 0)
    || new Set(names).size !== names.length) return null;

  const order = datasetJointNames.map(name => names.indexOf(name));
  if (order.includes(-1) || new Set(order).size !== names.length
    || !validSamples(joint, frameCount * names.length)
    || !validSamples(root, frameCount * 3)
    || !validSamples(rotation, frameCount * 4)) return null;

  const steps = Math.round((frameCount - 1) / fps / stepSeconds);
  if (!Number.isSafeInteger(steps) || steps >= MAX_OUTPUT_FRAMES) return null;

  // Normalize and align quaternion signs once before shortest-path interpolation.
  const orientations = [];
  for (let i = 0; i < frameCount; i++) {
    const base = i * 4;
    const q = new Quaternion(rotation[base], rotation[base + 1], rotation[base + 2], rotation[base + 3]);
    if (q.lengthSq() < 1e-12) return null;
    q.normalize();
    if (i > 0 && q.dot(orientations[i - 1]) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    orientations.push(q);
  }

  const result = { joint_pos: [], root_pos: [], root_quat: [] };
  const q = new Quaternion();
  for (let i = 0; i <= steps; i++) {
    const source = Math.min(i * stepSeconds * fps, frameCount - 1);
    const lo = Math.floor(source);
    const hi = Math.min(lo + 1, frameCount - 1);
    const weight = source - lo;
    const lerp = (values, stride, col) => {
      const a = values[lo * stride + col];
      return a + (values[hi * stride + col] - a) * weight;
    };
    // TrackingHelper handles the separate dataset-to-policy mapping once.
    result.joint_pos.push(order.map(col => lerp(joint, names.length, col)));
    result.root_pos.push([0, 1, 2].map(col => lerp(root, 3, col)));
    q.copy(orientations[lo]).slerp(orientations[hi], weight);
    result.root_quat.push([q.w, q.x, q.y, q.z]);
  }
  return result;
}
