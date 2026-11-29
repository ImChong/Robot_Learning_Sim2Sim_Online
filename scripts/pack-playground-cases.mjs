#!/usr/bin/env node
/**
 * Package verified open-source sample assets downloaded by `scripts/fetch-playground-samples.mjs`
 * into compact browser-ready bundles inside `public/examples/playground/` for 1-click loading:
 *   - berkeley_humanoid_lite_biped.zip (URDF + 14 STLs + 2 ONNX policies)
 *   - unitree_go2_backflip.zip (MJCF + 16 OBJs + backflip actor ONNX)
 *   - unitree_g1_isaaclab_policy.onnx (G1 Isaac Lab 480D policy; reuses g1_amp/assets/*.STL)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { unpackZipBytes } from '../src/simulation/customPlayground/zipReader.js';

const SAMPLE_ROOT = process.env.PLAYGROUND_SAMPLE_DIR || '/tmp/playground-test-assets';
const OUT_DIR = path.resolve('public/examples/playground');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildDeflateZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const encoder = new TextEncoder();

  for (const entry of entries) {
    const relPath = entry.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBytes = encoder.encode(relPath);
    const raw = entry.bytes;
    const comp = new Uint8Array(zlib.deflateRawSync(raw, { level: 9 }));
    const useDeflate = comp.byteLength < raw.byteLength;
    const payload = useDeflate ? comp : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const lh = Buffer.alloc(30 + nameBytes.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(payload.byteLength, 18);
    lh.writeUInt32LE(raw.byteLength, 22);
    lh.writeUInt16LE(nameBytes.length, 26);
    lh.writeUInt16LE(0, 28);
    Buffer.from(nameBytes).copy(lh, 30);

    const ch = Buffer.alloc(46 + nameBytes.length);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(payload.byteLength, 20);
    ch.writeUInt32LE(raw.byteLength, 24);
    ch.writeUInt16LE(nameBytes.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    Buffer.from(nameBytes).copy(ch, 46);

    localParts.push(lh, Buffer.from(payload));
    centralParts.push(ch);
    offset += lh.length + payload.byteLength;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...localParts, centralBuf, eocd]));
}

async function collectEntries(dir, allowedPaths) {
  const out = [];
  for (const rel of allowedPaths) {
    const bytes = new Uint8Array(await fs.readFile(path.join(dir, rel)));
    out.push({ path: rel, bytes });
  }
  return out;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  // 1. Berkeley Humanoid Lite Biped bundle
  const berkDir = path.join(SAMPLE_ROOT, 'berkeley_humanoid_lite_biped');
  const berkMeshes = (await fs.readdir(path.join(berkDir, 'meshes')))
    .filter((f) => f.toLowerCase().endsWith('.stl'))
    .sort()
    .map((f) => `meshes/${f}`);
  const berkEntries = await collectEntries(berkDir, [
    'urdf/berkeley_humanoid_lite_biped.urdf',
    ...berkMeshes,
    'policy_biped_50hz.onnx',
    'policy_biped_25hz_a.onnx'
  ]);
  const berkZip = buildDeflateZip(berkEntries);
  const berkOut = path.join(OUT_DIR, 'berkeley_humanoid_lite_biped.zip');
  await fs.writeFile(berkOut, berkZip);
  const berkCheck = await unpackZipBytes(berkZip);
  console.log(`[ok] berkeley_humanoid_lite_biped.zip: ${berkCheck.length} files, ${(berkZip.byteLength / 1048576).toFixed(2)} MB`);

  // 2. Unitree Go2 Backflip bundle
  const go2Dir = path.join(SAMPLE_ROOT, 'unitree_go2_backflip');
  const go2Objs = (await fs.readdir(path.join(go2Dir, 'assets')))
    .filter((f) => f.toLowerCase().endsWith('.obj'))
    .sort()
    .map((f) => `assets/${f}`);
  const go2Entries = await collectEntries(go2Dir, [
    'go2_isaac.xml',
    ...go2Objs,
    'model_6000_actor.onnx'
  ]);
  const go2Zip = buildDeflateZip(go2Entries);
  const go2Out = path.join(OUT_DIR, 'unitree_go2_backflip.zip');
  await fs.writeFile(go2Out, go2Zip);
  const go2Check = await unpackZipBytes(go2Zip);
  console.log(`[ok] unitree_go2_backflip.zip: ${go2Check.length} files, ${(go2Zip.byteLength / 1048576).toFixed(2)} MB`);

  // 3. Unitree G1 Isaac Lab velocity policy (meshes reuse public/examples/scenes/g1_amp/assets/)
  const g1PolicySrc = path.join(SAMPLE_ROOT, 'unitree_g1_isaaclab/policy.onnx');
  const g1PolicyDest = path.join(OUT_DIR, 'unitree_g1_isaaclab_policy.onnx');
  const g1Bytes = await fs.readFile(g1PolicySrc);
  await fs.writeFile(g1PolicyDest, g1Bytes);
  console.log(`[ok] unitree_g1_isaaclab_policy.onnx: ${(g1Bytes.byteLength / 1048576).toFixed(2)} MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
