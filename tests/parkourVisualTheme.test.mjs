import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import { getSimulationThemeSettings } from '../src/simulation/theme.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const bundlePath = join(
  __dirname,
  '../public/parkour/dist-desktop/assets/index-BLR_wER3.js'
);
const bridgePath = join(__dirname, '../public/parkour/dist-desktop/host-bridge.js');

test('parkour bundle uses studio Dark B lighting instead of legacy fill lights', () => {
  const bundle = readFileSync(bundlePath, 'utf8');
  assert.match(bundle, /this\.sonicHemi=new RR\(13948632,2039583,\.44\)/);
  assert.match(bundle, /this\.scene\.background=new hB\(\.014,\.014,\.014\)/);
  assert.match(bundle, /this\.renderer\.toneMapping=0,this\.renderer\.toneMappingExposure=1/);
  assert.doesNotMatch(bundle, /this\.fillLightLeft=new uw/);
  assert.doesNotMatch(bundle, /this\.spotlight=new bR/);
});

test('host bridge applyParkourVisualTheme matches theme.js dark B and light D settings', () => {
  const bridgeSource = readFileSync(bridgePath, 'utf8');
  const demo = {
    visualThemeName: 'dark',
    scene: {
      background: { setRGB(r, g, b) { this.rgb = [r, g, b]; } },
      fog: {}
    },
    ambientLight: { intensity: 0 },
    sonicHemi: {
      color: { setHex(hex) { this.hex = hex; } },
      groundColor: { setHex(hex) { this.hex = hex; } },
      intensity: 0
    },
    sonicFill: { color: { setHex(hex) { this.hex = hex; } }, intensity: 0 },
    sonicRim: { color: { setHex(hex) { this.hex = hex; } }, intensity: 0 },
    lights: { 0: { intensity: 2 } },
    lightBaseIntensities: new Map(),
    renderer: { toneMapping: 4, toneMappingExposure: 0.5 },
    render() {}
  };

  const context = {
    window: {
      location: { origin: 'http://localhost' },
      addEventListener() {},
      __parkourDemo: demo
    },
    document: { addEventListener() {} },
    parent: { postMessage() {} },
    requestAnimationFrame() {},
    setInterval() {},
    clearInterval() {}
  };
  context.window.parent = context.parent;

  vm.runInNewContext(bridgeSource, context);

  const darkExpected = getSimulationThemeSettings('dark').parkour;
  demo.setVisualTheme('dark');
  assert.deepEqual(demo.scene.background.rgb, darkExpected.backgroundRgb);
  assert.equal(demo.scene.fog, null);
  assert.equal(demo.ambientLight.intensity, darkExpected.ambientIntensity);
  assert.equal(demo.sonicHemi.intensity, darkExpected.sonicHemiIntensity);
  assert.equal(demo.sonicHemi.color.hex, darkExpected.sonicHemiSky);
  assert.equal(demo.sonicFill.intensity, darkExpected.sonicFillIntensity);
  assert.equal(demo.sonicRim.color.hex, darkExpected.sonicRimColor);
  assert.equal(demo.sonicRim.intensity, darkExpected.sonicRimIntensity);
  assert.equal(demo.renderer.toneMapping, 0);
  assert.equal(demo.renderer.toneMappingExposure, 1);

  const lightExpected = getSimulationThemeSettings('light').parkour;
  demo.setVisualTheme('light');
  assert.deepEqual(demo.scene.background.rgb, lightExpected.backgroundRgb);
  assert.equal(demo.scene.fog, null);
  assert.equal(demo.ambientLight.intensity, lightExpected.ambientIntensity);
  assert.equal(demo.sonicHemi.intensity, lightExpected.sonicHemiIntensity);
  assert.equal(demo.sonicHemi.color.hex, lightExpected.sonicHemiSky);
  assert.equal(demo.sonicFill.intensity, lightExpected.sonicFillIntensity);
  assert.equal(demo.sonicRim.color.hex, lightExpected.sonicRimColor);
  assert.equal(demo.sonicRim.intensity, lightExpected.sonicRimIntensity);
  assert.equal(demo.lights[0].intensity, 2 * lightExpected.lightIntensityScale);
});
