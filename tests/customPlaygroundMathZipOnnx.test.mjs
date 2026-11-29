import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  eulerDegToQuat,
  mujocoToThreePos,
  mujocoToThreeQuat,
  quatInv,
  quatMul,
  quatRotateInvVec,
  quatRotateVec,
  quatToEulerDeg,
  quatToRpy,
  rpyToQuat,
  threeToMujocoPos,
  threeToMujocoQuat
} from '../src/simulation/customPlayground/mathUtils.js';
import { normalizeUploadedPath, unpackZipBytes } from '../src/simulation/customPlayground/zipReader.js';
import { inspectOnnxBytes } from '../src/simulation/customPlayground/onnxInspector.js';

function approxArray(actual, expected, eps = 1e-5) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(
      Math.abs(actual[i] - expected[i]) <= eps,
      `Mismatch at [${i}]: ${actual[i]} vs ${expected[i]}`
    );
  }
}

function buildMinimalZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const encoder = new TextEncoder();

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path);
    const raw = entry.bytes;
    const method = entry.deflate ? 8 : 0;
    const comp = entry.deflate ? new Uint8Array(zlib.deflateRawSync(raw)) : raw;

    const lh = Buffer.alloc(30 + nameBytes.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(comp.byteLength, 18);
    lh.writeUInt32LE(raw.byteLength, 22);
    lh.writeUInt16LE(nameBytes.length, 26);
    lh.writeUInt16LE(0, 28);
    Buffer.from(nameBytes).copy(lh, 30);

    const ch = Buffer.alloc(46 + nameBytes.length);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(comp.byteLength, 20);
    ch.writeUInt32LE(raw.byteLength, 24);
    ch.writeUInt16LE(nameBytes.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt32LE(offset, 42);
    Buffer.from(nameBytes).copy(ch, 46);

    localParts.push(lh, Buffer.from(comp));
    centralParts.push(ch);
    offset += lh.length + comp.byteLength;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...localParts, centralBuf, eocd]));
}

test('mathUtils quaternion and coordinate conversions round-trip cleanly', () => {
  const rpy = [0.25, -0.4, 1.1];
  const q = rpyToQuat(...rpy);
  approxArray(quatToRpy(q), rpy, 1e-5);

  const deg = [15, -35, 70];
  approxArray(quatToEulerDeg(eulerDegToQuat(...deg)), deg, 1e-4);

  const v = [0.3, -1.2, 0.8];
  const rotated = quatRotateVec(q, v);
  approxArray(quatRotateInvVec(q, rotated), v, 1e-5);
  approxArray(quatMul(q, quatInv(q)), [1, 0, 0, 0], 1e-6);

  approxArray(threeToMujocoPos(mujocoToThreePos(v)), v, 1e-6);
  const threeQ = mujocoToThreeQuat(q);
  const backQ = threeToMujocoQuat(threeQ);
  const dot = Math.abs(backQ[0] * q[0] + backQ[1] * q[1] + backQ[2] * q[2] + backQ[3] * q[3]);
  assert.ok(Math.abs(dot - 1) < 1e-6);
});

test('zipReader unpacks stored & deflate entries, strips common root, and rejects path traversal', async () => {
  assert.equal(normalizeUploadedPath('a\\b/./c.urdf'), 'a/b/c.urdf');
  assert.throws(() => normalizeUploadedPath('../evil/robot.urdf'), /Unsafe archive path/);

  const enc = new TextEncoder();
  const zip = buildMinimalZip([
    { path: 'my_robot/robot.urdf', bytes: enc.encode('<robot name="r"/>'), deflate: false },
    { path: 'my_robot/meshes/base.stl', bytes: enc.encode('solid x\nendsolid x\n'), deflate: true }
  ]);
  const entries = await unpackZipBytes(zip);
  assert.deepEqual(entries.map((e) => e.path), ['robot.urdf', 'meshes/base.stl']);
  assert.equal(new TextDecoder().decode(entries[1].bytes), 'solid x\nendsolid x\n');

  const evilZip = buildMinimalZip([
    { path: '../../etc/passwd', bytes: enc.encode('bad'), deflate: false }
  ]);
  await assert.rejects(() => unpackZipBytes(evilZip), /Unsafe archive path/);
});

test('onnxInspector extracts input/output tensor metadata from repository ONNX models', async () => {
  const g1Bytes = new Uint8Array(await fs.readFile(path.resolve('public/examples/checkpoints/g1/walk_run_getup/model_60000.onnx')));
  const g1Info = inspectOnnxBytes(g1Bytes);
  assert.equal(g1Info.primaryInputName, 'obs');
  assert.equal(g1Info.expectedObsDim, 384);
  assert.equal(g1Info.primaryOutputName, 'actions');
  assert.equal(g1Info.expectedActionDim, 29);

  const duckBytes = new Uint8Array(await fs.readFile(path.resolve('public/examples/checkpoints/microduck/alpha_walking.onnx')));
  const duckInfo = inspectOnnxBytes(duckBytes);
  assert.equal(duckInfo.primaryInputName, 'obs');
  assert.equal(duckInfo.expectedObsDim, 61);
  assert.equal(duckInfo.primaryOutputName, 'actions');
  assert.equal(duckInfo.expectedActionDim, 14);
});
