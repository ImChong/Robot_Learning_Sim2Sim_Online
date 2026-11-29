const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

export function normalizeQuatWxyz(q) {
  const w = Number(q?.[0]) || 0;
  const x = Number(q?.[1]) || 0;
  const y = Number(q?.[2]) || 0;
  const z = Number(q?.[3]) || 0;
  const len = Math.sqrt(w * w + x * x + y * y + z * z);
  if (len < 1e-12) {
    return [1, 0, 0, 0];
  }
  const inv = 1 / len;
  return [w * inv, x * inv, y * inv, z * inv];
}

/**
 * Convert URDF/ROS roll-pitch-yaw (extrinsic XYZ = intrinsic ZYX) in radians
 * to MuJoCo quaternion [w, x, y, z].
 */
export function rpyToQuat(roll = 0, pitch = 0, yaw = 0) {
  const hr = (Number(roll) || 0) * 0.5;
  const hp = (Number(pitch) || 0) * 0.5;
  const hy = (Number(yaw) || 0) * 0.5;
  const cr = Math.cos(hr);
  const sr = Math.sin(hr);
  const cp = Math.cos(hp);
  const sp = Math.sin(hp);
  const cy = Math.cos(hy);
  const sy = Math.sin(hy);

  return normalizeQuatWxyz([
    cr * cp * cy + sr * sp * sy,
    sr * cp * cy - cr * sp * sy,
    cr * sp * cy + sr * cp * sy,
    cr * cp * sy - sr * sp * cy
  ]);
}

/**
 * Convert MuJoCo quaternion [w, x, y, z] to extrinsic XYZ roll-pitch-yaw in radians.
 */
export function quatToRpy(q) {
  const [w, x, y, z] = normalizeQuatWxyz(q);
  const sinrCosp = 2 * (w * x + y * z);
  const cosrCosp = 1 - 2 * (x * x + y * y);
  const roll = Math.atan2(sinrCosp, cosrCosp);

  const sinp = 2 * (w * y - z * x);
  const pitch = Math.abs(sinp) >= 1
    ? Math.sign(sinp) * (Math.PI / 2)
    : Math.asin(sinp);

  const sinyCosp = 2 * (w * z + x * y);
  const cosyCosp = 1 - 2 * (y * y + z * z);
  const yaw = Math.atan2(sinyCosp, cosyCosp);

  return [roll, pitch, yaw];
}

export function eulerDegToQuat(rxDeg = 0, ryDeg = 0, rzDeg = 0) {
  return rpyToQuat(
    (Number(rxDeg) || 0) * DEG_TO_RAD,
    (Number(ryDeg) || 0) * DEG_TO_RAD,
    (Number(rzDeg) || 0) * DEG_TO_RAD
  );
}

export function quatToEulerDeg(q) {
  const [r, p, y] = quatToRpy(q);
  return [r * RAD_TO_DEG, p * RAD_TO_DEG, y * RAD_TO_DEG];
}

export function quatMul(a, b) {
  const [aw, ax, ay, az] = a;
  const [bw, bx, by, bz] = b;
  return [
    aw * bw - ax * bx - ay * by - az * bz,
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw
  ];
}

export function quatInv(q) {
  const [w, x, y, z] = normalizeQuatWxyz(q);
  return [w, -x, -y, -z];
}

export function quatRotateVec(q, v) {
  const [w, x, y, z] = normalizeQuatWxyz(q);
  const vx = Number(v?.[0]) || 0;
  const vy = Number(v?.[1]) || 0;
  const vz = Number(v?.[2]) || 0;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [
    vx + w * tx + (y * tz - z * ty),
    vy + w * ty + (z * tx - x * tz),
    vz + w * tz + (x * ty - y * tx)
  ];
}

export function quatRotateInvVec(q, v, out = null) {
  const [w, x, y, z] = normalizeQuatWxyz(q);
  const vx = Number(v?.[0]) || 0;
  const vy = Number(v?.[1]) || 0;
  const vz = Number(v?.[2]) || 0;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  const rx = vx - w * tx + (y * tz - z * ty);
  const ry = vy - w * ty + (z * tx - x * tz);
  const rz = vz - w * tz + (x * ty - y * tx);
  if (out) {
    out[0] = rx;
    out[1] = ry;
    out[2] = rz;
    return out;
  }
  return [rx, ry, rz];
}

/** MuJoCo [x, y, z] -> Three.js [x, z, -y] */
export function mujocoToThreePos(pos) {
  return [Number(pos?.[0]) || 0, Number(pos?.[2]) || 0, -(Number(pos?.[1]) || 0)];
}

/** Three.js [x, y, z] -> MuJoCo [x, -z, y] */
export function threeToMujocoPos(pos) {
  return [Number(pos?.[0]) || 0, -(Number(pos?.[2]) || 0), Number(pos?.[1]) || 0];
}

/** MuJoCo [w, x, y, z] -> Three.js [qx, qy, qz, qw] (matches mujocoUtils.js). */
export function mujocoToThreeQuat(q) {
  const [w, x, y, z] = normalizeQuatWxyz(q);
  return [-x, -z, y, -w];
}

/** Three.js [qx, qy, qz, qw] -> MuJoCo [w, x, y, z]. */
export function threeToMujocoQuat(q) {
  const qx = Number(q?.[0]) || 0;
  const qy = Number(q?.[1]) || 0;
  const qz = Number(q?.[2]) || 0;
  const qw = q?.[3] !== undefined ? Number(q[3]) : 1;
  return normalizeQuatWxyz([-qw, -qx, qz, -qy]);
}

export function parseVec(str, expectedLen, fallback = null) {
  if (typeof str !== 'string' || !str.trim()) {
    return fallback ? fallback.slice() : new Array(expectedLen).fill(0);
  }
  const nums = str.trim().split(/[\s,]+/).map(Number);
  const out = new Array(expectedLen);
  for (let i = 0; i < expectedLen; i++) {
    const val = nums[i];
    out[i] = Number.isFinite(val) ? val : (fallback ? fallback[i] : 0);
  }
  return out;
}

export function formatNum(value, precision = 6) {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return '0';
  }
  if (Math.abs(n) < 1e-12) {
    return '0';
  }
  return String(Number(n.toPrecision(precision)));
}

export function formatVec(arr, precision = 6) {
  return arr.map((v) => formatNum(v, precision)).join(' ');
}
