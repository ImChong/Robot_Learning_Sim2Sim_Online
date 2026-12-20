import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import * as ort from 'onnxruntime-web/wasm';
import { sceneAssetPrefixesForPath, filterSceneFilesByPrefixes, initialSceneAssetPrefixes } from '../src/simulation/mujocoUtils.js';
import { G1BoxRunner } from '../src/simulation/g1Box/runner.js';
import { CarryMetrics, DROP_ZONE } from '../src/simulation/g1Box/metrics.js';
import { carryFraming, carryCameraView } from '../src/simulation/g1Box/viewport.js';
import { DragStateManager } from '../src/simulation/utils/DragStateManager.js';

const sceneRoot = resolve('public/examples/scenes');
const config = JSON.parse(readFileSync('public/examples/checkpoints/g1/box/config.json'));
const readAsset = path => readFileSync(resolve('public', path));

test('the carry camera centers the free area and fits above expanded phone controls', () => {
  const compact = carryFraming(390, 761, 0, 192);
  const expanded = carryFraming(390, 761, 0, 466);
  assert(compact.portrait && expanded.portrait);
  assert(compact.zoom <= 1 && compact.zoom > expanded.zoom && expanded.zoom > 0);
  assert.equal(761 / 2 - expanded.offsetY, (761 - 466) / 2);
  const side = carryFraming(844, 337, 291, 0);
  assert(!side.portrait);
  assert.equal(side.offsetY, 0);
  assert(844 / 2 - side.offsetX < 844 - 291);
  assert.equal(side.zoom, 1);
  const normal = carryCameraView(config.view, false);
  const phone = carryCameraView(normal, true);
  assert.notDeepEqual(phone.cameraPosition, normal.cameraPosition);
  assert.equal(phone.minDistance, normal.minDistance);
  assert.equal(carryCameraView(config.view, false), normal);
});

test('carry playback controls preserve simulation time and cannot resume a finished or failed run', () => {
  const runner = Object.assign(Object.create(G1BoxRunner.prototype), {
    tick: 302, duration: 732, playbackRate: 1, paused: false, failed: false
  });
  runner.togglePause();
  runner.toggleSpeed();
  assert.equal(runner.playbackRate, .5);
  assert(!runner.canStep);
  runner.togglePause();
  assert(runner.canStep);
  runner.toggleSpeed();
  assert.equal(runner.playbackRate, 1);
  assert.equal(runner.tick, 302);
  runner.failed = true;
  runner.togglePause();
  assert(!runner.paused && !runner.canStep);
  runner.failed = false;
  runner.tick = runner.duration;
  runner.togglePause();
  assert(!runner.paused && !runner.canStep);
});

test('carry gestures and UI taps never start a physics drag, while mouse and regular demos still can', () => {
  const canvas = {};
  let grabs = 0;
  const drag = { ignoreTouch: true, scene: {}, controls: {}, arrow: {},
    renderer: { domElement: canvas }, start() { grabs++; } };
  const down = (pointerType, target = canvas) => DragStateManager.prototype.onPointer.call(drag, {
    type: 'pointerdown', pointerType, target
  });
  down('touch');
  DragStateManager.prototype.onPointer.call(drag, { type: 'dblclick', target: canvas });
  down('mouse', {});
  assert.equal(grabs, 0);
  down('mouse');
  assert.equal(grabs, 1);
  drag.ignoreTouch = false;
  down('touch');
  assert.equal(grabs, 2);
});

test('G1 box cold boot includes all referenced files without adding them to the AMP boot', () => {
  const all = JSON.parse(readFileSync(resolve(sceneRoot, 'files.json')));
  const entry = 'g1_box/scene_box.xml';
  const files = filterSceneFilesByPrefixes(all, sceneAssetPrefixesForPath(entry));
  assert(!filterSceneFilesByPrefixes(all, initialSceneAssetPrefixes()).some(s => s.startsWith('g1_box/')));
  function check(file) {
    assert(files.includes(file), file);
    const bytes = readFileSync(resolve(sceneRoot, file));
    assert(bytes.length > 0);
    if (file.endsWith('.xml')) {
      for (const [, child] of bytes.toString().matchAll(/file="([^"]+)"/g)) {
        check(relative(sceneRoot, resolve(sceneRoot, dirname(file), child)));
      }
    }
  }
  check(entry);
  const robot = readFileSync(resolve(sceneRoot, 'g1_box/g1_29dof_dummyhands.xml'), 'utf8');
  assert.equal(new Set(config.joints).size, 29);
  for (const name of config.joints) {
    for (const suffix of ['_joint', '_pos', '_vel', '']) {
      assert(robot.includes('name="' + name + suffix + '"'), name + suffix);
    }
  }
  for (const field of ['standing', 'walkKp', 'walkKd', 'boxKp', 'boxKd', 'scale']) {
    assert.equal(config[field].length, 29);
    assert(config[field].every(Number.isFinite));
  }
  const bytes = readAsset(config.referencePath);
  assert.equal(bytes.length, 495 * (29 * 3 + 4) * 4);
  assert(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4).every(Number.isFinite));
});

test('both packaged ONNX models run with the exact browser tensor signatures', async () => {
  ort.env.wasm.numThreads = 1;
  for (const [file, inputs] of [
    [config.locomotionPath, { obs: [1, 480] }],
    [config.onnx.path, { obs: [1, 154], depth: [1, 1, 48, 64] }]
  ]) {
    const session = await ort.InferenceSession.create(readAsset(file), { executionProviders: ['wasm'] });
    try {
      assert.deepEqual(session.inputNames, Object.keys(inputs));
      const feeds = {};
      for (const [name, shape] of Object.entries(inputs)) {
        const values = new Float32Array(shape.reduce((n, dim) => n * dim, 1));
        feeds[name] = new ort.Tensor('float32', values, shape);
      }
      const { action } = await session.run(feeds);
      assert.deepEqual(action.dims, [1, 29]);
      assert(action.data.every(Number.isFinite));
    } finally {
      await session.release();
    }
  }
});

test('G1 depth follows 33 physics steps across 20-step policy boundaries', () => {
  const s = { depthFrames: 0, box: { feeds: { depth: { data: [] } } } };
  const times = [];
  for (s.tick = 0; s.tick < 732; s.tick++) {
    for (let i = 0; i < 20; ++i) {
      G1BoxRunner.prototype.afterSubstep.call(s, i, () => times.push(20*s.tick + i + 1));
    }
  }
  assert.equal(s.depthFrames, 443);
  assert(times.every((v, i) => v === (i + 1) * 33));
});

test('reset invalidates in-flight ONNX output before it reaches the next run', async () => {
  let release;
  const result = new Promise(resolve => { release = resolve; });
  const s = { epoch: 1, last: new Float32Array(29), walk: { run: () => result }, stats: { walk: 0 } };
  const pending = G1BoxRunner.prototype.infer.call(s, 'walk');
  assert(s.isInferencing);
  s.epoch++;
  release(new Float32Array(29).fill(1));
  assert.equal(await pending, false);
  assert.equal(s.stats.walk, 0);
  assert(!s.isInferencing);
  assert(s.last.every(v => v === 0));
});

test('success requires a two-handed lift, coordinated travel and stable upright placement inside the target', () => {
  function run({ singleHand, stationary, tipped, offTarget, rest = 50 } = {}) {
    const qpos = new Float64Array([0, 0, .78, 1, 0, 0, 0, .34, -.14, .14, 1, 0, 0, 0]);
    const data = { qpos };
    const metrics = new CarryMetrics({
      data, boxAdr: 7, rootAdr: 0, boxGeom: 1, floorGeom: 0, hand: new Map([[2, 'left'], [3, 'right']]),
      tick: 732, duration: 732, stats: { box: 495, walk: 199 }, depthFrames: 443
    });
    function sample(geoms) {
      data.ncon = geoms.length;
      data.contact = { get: i => ({ geom1: i ? geoms[i] : 1, geom2: i ? 1 : geoms[i], delete() {} }), delete() {} };
      metrics.update();
    }
    qpos[9] += .55;
    for (let i = 0; i <= 60; i++) {
      qpos[0] = stationary ? 0 : -1.3 * i / 60;
      qpos[7] = .34 + (DROP_ZONE.x - .34) * i / 60;
      qpos[8] = -.14 + (DROP_ZONE.y + .14) * i / 60;
      sample(singleHand ? [2] : [2, 3]);
    }
    qpos[9] = .14;
    if (tipped) qpos.set([Math.SQRT1_2, Math.SQRT1_2, 0, 0], 10);
    if (offTarget) qpos[8] -= DROP_ZONE.radius + .01;
    for (let i = 0; i < rest; i++) sample([0]);
    return metrics.result().passed;
  }
  assert(run());
  assert(!run({ singleHand: true }));
  assert(!run({ stationary: true }));
  assert(!run({ tipped: true }));
  assert(!run({ offTarget: true }));
  assert(!run({ rest: 49 }));
});
