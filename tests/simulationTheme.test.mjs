import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OBSTACLE_PRESET_COLORS,
  getSimulationThemeSettings,
  normalizeSimulationThemeName,
} from '../src/simulation/theme.js';

test('normalizeSimulationThemeName maps unknown values to light', () => {
  assert.equal(normalizeSimulationThemeName('dark'), 'dark');
  assert.equal(normalizeSimulationThemeName('light'), 'light');
  assert.equal(normalizeSimulationThemeName('system'), 'light');
  assert.equal(normalizeSimulationThemeName(undefined), 'light');
});

test('getSimulationThemeSettings dark mode uses Proposal B (Notion Charcoal & Dot-Matrix)', () => {
  const dark = getSimulationThemeSettings('dark');
  assert.equal(dark.themeName, 'dark');
  assert.deepEqual(dark.backgroundRgb, [0.022, 0.022, 0.022]);
  assert.deepEqual(dark.fogRgb, [0.106, 0.106, 0.106]);
  assert.equal(dark.fogDensity, 0.05);
  assert.equal(dark.toneMappingExposure, 1.04);
  assert.equal(dark.floor.style, 'dot-matrix');
  assert.equal(dark.floor.base, '#16181c');
  assert.equal(dark.floor.grid, '#272e3b');
  assert.equal(dark.floor.dotMinor, '#3a4559');
  assert.equal(dark.floor.dotMajor, '#536382');
  assert.equal(dark.floor.spotlight.color, '#8ab8fa');
  assert.equal(dark.robot.shell.color, '#e6e5e0');
  assert.equal(dark.robot.frame.color, '#1f1f1f');
  assert.equal(dark.robot.accent, undefined);
  assert.equal(dark.obstacles.focal.color, '#5b9cf6');
});

test('getSimulationThemeSettings light mode uses Proposal D colors with B dot-matrix floor', () => {
  const light = getSimulationThemeSettings('light');
  assert.equal(light.themeName, 'light');
  assert.deepEqual(light.backgroundRgb, [0.9, 0.885, 0.845]);
  assert.deepEqual(light.fogRgb, [0.925, 0.918, 0.894]);
  assert.equal(light.fogDensity, 0.044);
  assert.equal(light.toneMappingExposure, 1.0);
  assert.equal(light.floor.style, 'dot-matrix');
  assert.equal(light.floor.base, '#c9c6be');
  assert.equal(light.floor.grid, '#8c8980');
  assert.equal(light.floor.dotMinor, '#737068');
  assert.equal(light.floor.dotMajor, '#47453f');
  assert.equal(light.floor.spotlight, null);
  assert.equal(light.robot.shell.color, '#c4c9d1');
  assert.equal(light.robot.frame.color, '#191c22');
  assert.equal(light.robot.accent, undefined);
  assert.equal(light.obstacles.focal.color, '#1947c2');
});

test('OBSTACLE_PRESET_COLORS covers all obstacle kinds without violet hues', () => {
  const expectedKinds = ['box', 'sphere', 'cylinder', 'capsule', 'ramp', 'stairs', 'hurdle', 'mesh'];
  assert.deepEqual(Object.keys(OBSTACLE_PRESET_COLORS), expectedKinds);
  for (const hex of Object.values(OBSTACLE_PRESET_COLORS)) {
    assert.match(hex, /^#[0-9a-f]{6}$/i);
    assert.notEqual(hex.toLowerCase(), '#b789ec');
  }
});
