import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyRobotPart,
  classifyObstaclePart,
  isPresetObstacleColor,
} from '../src/simulation/studioVisuals.js';
import {
  OBSTACLE_PRESET_COLORS,
  getSimulationThemeSettings,
} from '../src/simulation/theme.js';
import { createObstaclePreset } from '../src/simulation/customPlayground/sceneComposer.js';

function hexToRgb01(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

test('classifyRobotPart distinguishes translucent, chromatic, shell, visor, and frame meshes (including black chest logo, hands, and ankle pitch links)', () => {
  // Translucent MicroDuck arena_wall
  assert.equal(
    classifyRobotPart({ origRgba: [0.55, 0.65, 0.78, 0.28], bodyName: 'world' }),
    'translucent'
  );
  // Translucent precedence over G1 black-region body names
  assert.equal(
    classifyRobotPart({ origRgba: [0.7, 0.7, 0.7, 0.4], bodyName: 'left_rubber_hand' }),
    'translucent'
  );
  // Chromatic MicroDuck kick_ball / orange foot
  assert.equal(
    classifyRobotPart({ origRgba: [0.98, 0.48, 0.08, 1], bodyName: 'ball' }),
    'chromatic'
  );
  assert.equal(
    classifyRobotPart({ origRgba: [0.05, 0.62, 0.60, 1], bodyName: 'foot' }),
    'chromatic'
  );
  // Neutral bright robot armor
  assert.equal(
    classifyRobotPart({ origRgba: [0.7, 0.7, 0.7, 1], bodyName: 'torso_link' }),
    'shell'
  );
  // Bright G1 URDF hands & ankle pitch links render in matte-satin black frame material
  for (const bodyName of [
    'left_rubber_hand',
    'right_rubber_hand',
    'left_ankle_pitch_link',
    'right_ankle_pitch_link',
  ]) {
    assert.equal(
      classifyRobotPart({ origRgba: [0.7, 0.7, 0.7, 1], bodyName }),
      'frame'
    );
  }
  // Welded G1 MJCF geoms: rubber hand mesh under wrist_yaw_link vs wrist yaw shell mesh
  assert.equal(
    classifyRobotPart({
      origRgba: [0.7, 0.7, 0.7, 1],
      bodyName: 'left_wrist_yaw_link',
      meshName: 'left_rubber_hand',
    }),
    'frame'
  );
  assert.equal(
    classifyRobotPart({
      origRgba: [0.7, 0.7, 0.7, 1],
      bodyName: 'left_wrist_yaw_link',
      meshName: 'left_wrist_yaw_link',
    }),
    'shell'
  );
  // Non-G1 robot safety (Berkeley Humanoid Lite leg_left_ankle_pitch stays shell)
  assert.equal(
    classifyRobotPart({ origRgba: [0.7, 0.7, 0.7, 1], bodyName: 'leg_left_ankle_pitch' }),
    'shell'
  );
  // Dark G1 logo_link & chest logo render in matte-satin black frame material
  assert.equal(
    classifyRobotPart({ origRgba: [0.02, 0.02, 0.02, 1], bodyName: 'logo_link' }),
    'frame'
  );
  assert.equal(
    classifyRobotPart({
      origRgba: [0.02, 0.02, 0.02, 1],
      bodyName: 'torso_link',
      meshName: 'logo_link',
    }),
    'frame'
  );
  assert.equal(
    classifyRobotPart({
      origRgba: [0.02, 0.02, 0.02, 1],
      bodyName: 'torso_link',
      geomSize: [0.04, 0.06, 0.02],
      geomPos: [0, 0.18, 0.06],
    }),
    'frame'
  );
  // Dark head visor & upper torso
  assert.equal(
    classifyRobotPart({ origRgba: [0.02, 0.02, 0.02, 1], bodyName: 'head_link' }),
    'visor'
  );
  assert.equal(
    classifyRobotPart({
      origRgba: [0.02, 0.02, 0.02, 1],
      bodyName: 'torso_link',
      meshName: 'head_link',
    }),
    'visor'
  );
  assert.equal(
    classifyRobotPart({
      origRgba: [0.02, 0.02, 0.02, 1],
      bodyName: 'torso_link',
      geomSize: [0.12, 0.2, 0.12],
      geomPos: [0, 0.38, 0],
    }),
    'visor'
  );
  // Dark joint/limb frame
  assert.equal(
    classifyRobotPart({ origRgba: [0.02, 0.02, 0.02, 1], bodyName: 'left_hip_pitch_link' }),
    'frame'
  );
});

test('isPresetObstacleColor matches preset swatches within XML Float32 tolerance and rejects custom colors', () => {
  for (const hex of Object.values(OBSTACLE_PRESET_COLORS)) {
    const [r, g, b] = hexToRgb01(hex);
    assert.equal(isPresetObstacleColor([r, g, b, 1]), true);
    assert.equal(isPresetObstacleColor([r + 0.005, g - 0.005, b + 0.003, 1]), true);
  }
  assert.equal(isPresetObstacleColor(hexToRgb01('#ff2299')), false);
  assert.equal(isPresetObstacleColor(hexToRgb01('#b789ec')), false);
});

test('classifyObstaclePart assigns theme roles to presets and preserves user custom colors', () => {
  const sphereRgb = hexToRgb01(OBSTACLE_PRESET_COLORS.sphere);
  const stairsRgb = hexToRgb01(OBSTACLE_PRESET_COLORS.stairs);
  const boxRgb = hexToRgb01(OBSTACLE_PRESET_COLORS.box);

  assert.equal(
    classifyObstaclePart({ bodyName: 'pg_obs_1_sphere', geomType: 'SphereGeometry', origRgba: sphereRgb }),
    'focal'
  );
  assert.equal(
    classifyObstaclePart({ bodyName: 'pg_obs_2_stairs', geomType: 'BoxGeometry', geomPosY: 0.05, origRgba: stairsRgb }),
    'structuralB'
  );
  assert.equal(
    classifyObstaclePart({ bodyName: 'pg_obs_3', geomType: 'BoxGeometry', geomPosY: 0.2, origRgba: boxRgb }),
    'structuralB'
  );
  assert.equal(
    classifyObstaclePart({ bodyName: 'pg_obs_4', geomType: 'BoxGeometry', geomPosY: 0.12, origRgba: boxRgb }),
    'structuralA'
  );
  assert.equal(
    classifyObstaclePart({ bodyName: 'pg_obs_5', geomType: 'BoxGeometry', geomPosY: 0.12, origRgba: [0.95, 0.2, 0.55, 1] }),
    'custom'
  );
});

test('createObstaclePreset uses violet-free OBSTACLE_PRESET_COLORS and unified studio dot-matrix floor specs', () => {
  for (const kind of Object.keys(OBSTACLE_PRESET_COLORS)) {
    const preset = createObstaclePreset(kind, '_t');
    assert.equal(preset.color, OBSTACLE_PRESET_COLORS[kind]);
    assert.notEqual(preset.color.toLowerCase(), '#b789ec');
  }

  const dark = getSimulationThemeSettings('dark');
  const light = getSimulationThemeSettings('light');
  assert.equal(dark.floor.style, 'dot-matrix');
  assert.equal(light.floor.style, 'dot-matrix');
  assert.ok(dark.floor.spotlight);
  assert.equal(light.floor.spotlight, null);
});
