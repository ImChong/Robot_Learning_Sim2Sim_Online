import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { unpackZipBytes } from '../src/simulation/customPlayground/zipReader.js';
import { inspectOnnxBytes } from '../src/simulation/customPlayground/onnxInspector.js';
import { inspectRobotBundle } from '../src/simulation/customPlayground/urdfToMjcf.js';
import {
  importPlaygroundConfig,
  validatePlaygroundConfig
} from '../src/simulation/customPlayground/configSchema.js';
import {
  GUIDE_SEEN_STORAGE_KEY,
  hasSeenPlaygroundGuide,
  markPlaygroundGuideSeen,
  resetPlaygroundGuideSeen
} from '../src/simulation/customPlayground/storage.js';
import { PLAYGROUND_GUIDE_STEPS } from '../src/components/playground/guideSteps.js';
import { playgroundTranslations } from '../src/components/playground/playgroundI18n.js';

function withMockLocalStorage(mockStorage, fn) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: mockStorage
  });
  try {
    return fn();
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete globalThis.localStorage;
    }
  }
}

test('playground first-visit guide state persists in localStorage and fails safely', () => {
  const map = new Map();
  const memoryStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); }
  };

  withMockLocalStorage(memoryStorage, () => {
    assert.equal(hasSeenPlaygroundGuide(), false);
    markPlaygroundGuideSeen();
    assert.equal(map.get(GUIDE_SEEN_STORAGE_KEY), '1');
    assert.equal(hasSeenPlaygroundGuide(), true);
    resetPlaygroundGuideSeen();
    assert.equal(hasSeenPlaygroundGuide(), false);
  });

  // Safe fallback when localStorage is unavailable or throws
  withMockLocalStorage(undefined, () => {
    assert.equal(hasSeenPlaygroundGuide(), false);
    assert.doesNotThrow(() => markPlaygroundGuideSeen());
    assert.doesNotThrow(() => resetPlaygroundGuideSeen());
  });

  const throwingStorage = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); }
  };
  withMockLocalStorage(throwingStorage, () => {
    assert.equal(hasSeenPlaygroundGuide(), false);
    assert.doesNotThrow(() => markPlaygroundGuideSeen());
    assert.doesNotThrow(() => resetPlaygroundGuideSeen());
  });
});

test('PLAYGROUND_GUIDE_STEPS and verified example i18n keys are complete in EN and ZH', () => {
  assert.deepEqual(
    PLAYGROUND_GUIDE_STEPS.map((s) => s.tab),
    ['model', 'policy', 'scene', 'run', 'config']
  );

  const requiredCommonKeys = [
    'openGuideBtn',
    'guideBadgeLabel',
    'guideSkipBtn',
    'guidePrevBtn',
    'guideNextBtn',
    'guideFinishBtn',
    'loadingExampleText',
    'loadExampleBerkeleyBiped',
    'loadExampleBerkeleyMeta',
    'loadExampleG1IsaacLab',
    'loadExampleG1IsaacLabMeta',
    'loadExampleGo2Backflip',
    'loadExampleGo2BackflipMeta',
    'loadExampleG1Urdf',
    'loadExampleG1UrdfMeta',
    'loadExampleMicroduck',
    'loadExampleMicroduckMeta'
  ];

  for (const lang of ['en', 'zh']) {
    const dict = playgroundTranslations[lang];
    assert.ok(dict, `Missing ${lang} translation dictionary`);
    for (const key of requiredCommonKeys) {
      assert.equal(typeof dict[key], 'string', `Missing ${lang}.${key}`);
      assert.ok(dict[key].trim().length > 0, `Empty ${lang}.${key}`);
    }
    for (const step of PLAYGROUND_GUIDE_STEPS) {
      for (const field of ['titleKey', 'bodyKey', 'tipKey']) {
        const key = step[field];
        assert.equal(typeof dict[key], 'string', `Missing ${lang}.${key}`);
        assert.ok(dict[key].trim().length > 0, `Empty ${lang}.${key}`);
      }
    }
  }
});

async function unpackExampleZip(relZipPath) {
  const zipBytes = new Uint8Array(await fs.readFile(path.resolve(relZipPath)));
  const entries = await unpackZipBytes(zipBytes);
  const robotFiles = new Map();
  const onnxByName = new Map();
  for (const entry of entries) {
    if (entry.ext === 'onnx') {
      onnxByName.set(entry.path, entry.bytes);
      onnxByName.set(entry.name, entry.bytes);
    } else {
      robotFiles.set(entry.path, entry.bytes);
    }
  }
  return { robotFiles, onnxByName, entryCount: entries.length };
}

function mapPolicyOnnx(policies, onnxByName) {
  const onnxInfoByPolicyId = new Map();
  for (const pol of policies) {
    const baseName = pol.onnxFileName?.split('/').pop();
    const bytes = onnxByName.get(pol.onnxFileName) ?? (baseName ? onnxByName.get(baseName) : null);
    assert.ok(bytes, `Expected ONNX bytes for policy "${pol.id}" (${pol.onnxFileName})`);
    onnxInfoByPolicyId.set(pol.id, inspectOnnxBytes(bytes));
  }
  return onnxInfoByPolicyId;
}

test('packaged playground sample bundles unpack cleanly with zero missing assets and valid presets', async () => {
  // 1. Berkeley Humanoid Lite Biped (50Hz + 25Hz in ZIP)
  const berkeley = await unpackExampleZip('public/examples/playground/berkeley_humanoid_lite_biped.zip');
  assert.equal(berkeley.entryCount, 17);
  const berkeleyBundle = inspectRobotBundle(berkeley.robotFiles, 'urdf/berkeley_humanoid_lite_biped.urdf');
  assert.equal(berkeleyBundle.analysis.missingMeshes.length, 0, JSON.stringify(berkeleyBundle.analysis.missingMeshes));
  const berkeleyCfgText = await fs.readFile(path.resolve('public/examples/playground/berkeley_humanoid_lite_biped.playground.json'), 'utf8');
  const berkeleyCfg = importPlaygroundConfig(berkeleyCfgText, { robotJoints: berkeleyBundle.analysis.joints });
  const berkeleyValid = validatePlaygroundConfig({
    config: berkeleyCfg,
    robotAnalysis: berkeleyBundle.analysis,
    onnxInfoByPolicyId: mapPolicyOnnx(berkeleyCfg.policies, berkeley.onnxByName)
  });
  assert.equal(berkeleyValid.valid, true, JSON.stringify(berkeleyValid.errors));

  // 2. Unitree Go2 Backflip (MJCF XML + OBJs + actor ONNX in ZIP)
  const go2 = await unpackExampleZip('public/examples/playground/unitree_go2_backflip.zip');
  assert.equal(go2.entryCount, 18);
  const go2Bundle = inspectRobotBundle(go2.robotFiles, 'go2_isaac.xml');
  assert.equal(go2Bundle.analysis.missingMeshes.length, 0, JSON.stringify(go2Bundle.analysis.missingMeshes));
  const go2CfgText = await fs.readFile(path.resolve('public/examples/playground/unitree_go2_backflip.playground.json'), 'utf8');
  const go2Cfg = importPlaygroundConfig(go2CfgText, { robotJoints: go2Bundle.analysis.joints });
  const go2Valid = validatePlaygroundConfig({
    config: go2Cfg,
    robotAnalysis: go2Bundle.analysis,
    onnxInfoByPolicyId: mapPolicyOnnx(go2Cfg.policies, go2.onnxByName)
  });
  assert.equal(go2Valid.valid, true, JSON.stringify(go2Valid.errors));

  // 3. Unitree G1 IsaacLab + AMP switch (shared G1 URDF & STL meshes + bundled IsaacLab ONNX)
  const g1UrdfBytes = new Uint8Array(await fs.readFile(path.resolve('public/examples/playground/g1_29dof_rev_1_0.urdf')));
  const g1Files = new Map([['g1_29dof_rev_1_0.urdf', g1UrdfBytes]]);
  const g1AssetsDir = path.resolve('public/examples/scenes/g1_amp/assets');
  for (const fname of await fs.readdir(g1AssetsDir)) {
    if (fname.toLowerCase().endsWith('.stl')) {
      g1Files.set(`meshes/${fname}`, new Uint8Array(await fs.readFile(path.join(g1AssetsDir, fname))));
    }
  }
  const g1Bundle = inspectRobotBundle(g1Files, 'g1_29dof_rev_1_0.urdf');
  assert.equal(g1Bundle.analysis.missingMeshes.length, 0, JSON.stringify(g1Bundle.analysis.missingMeshes));
  const g1OnnxMap = new Map([
    ['policy.onnx', new Uint8Array(await fs.readFile(path.resolve('public/examples/playground/unitree_g1_isaaclab_policy.onnx')))],
    ['model_60000.onnx', new Uint8Array(await fs.readFile(path.resolve('public/examples/checkpoints/g1/walk_run_getup/model_60000.onnx')))]
  ]);
  const g1CfgText = await fs.readFile(path.resolve('public/examples/playground/unitree_g1_isaaclab_velocity.playground.json'), 'utf8');
  const g1Cfg = importPlaygroundConfig(g1CfgText, { robotJoints: g1Bundle.analysis.joints });
  const g1Valid = validatePlaygroundConfig({
    config: g1Cfg,
    robotAnalysis: g1Bundle.analysis,
    onnxInfoByPolicyId: mapPolicyOnnx(g1Cfg.policies, g1OnnxMap)
  });
  assert.equal(g1Valid.valid, true, JSON.stringify(g1Valid.errors));
});
