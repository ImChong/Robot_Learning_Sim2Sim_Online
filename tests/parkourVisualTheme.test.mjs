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

test('host bridge draws Scheme A dot-matrix floor matching theme.js for dark and light modes', () => {
  const bridgeSource = readFileSync(bridgePath, 'utf8');
  let fills = [];
  let strokes = [];
  let dots = [];
  let movePoint = null;
  let linePoint = null;
  let pendingArc = null;

  const resetLog = () => {
    fills = [];
    strokes = [];
    dots = [];
  };

  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    fillRect(x, y, w, h) {
      fills.push({ fillStyle: this.fillStyle, x, y, w, h });
    },
    beginPath() {
      movePoint = null;
      linePoint = null;
      pendingArc = null;
    },
    moveTo(x, y) {
      movePoint = [x, y];
    },
    lineTo(x, y) {
      linePoint = [x, y];
    },
    stroke() {
      strokes.push({
        strokeStyle: this.strokeStyle,
        globalAlpha: this.globalAlpha,
        lineWidth: this.lineWidth,
        from: movePoint,
        to: linePoint
      });
    },
    arc(x, y, radius) {
      pendingArc = { x, y, radius };
    },
    fill() {
      if (pendingArc) {
        dots.push({ fillStyle: this.fillStyle, ...pendingArc });
      }
    },
    getImageData(x, y, width, height) {
      return { data: new Uint8Array(width * height * 4) };
    }
  };

  const reflectorMap = {};
  const demo = {
    reflectors: [],
    scene: {
      background: { setRGB() {} },
      fog: {}
    },
    lights: {},
    lightBaseIntensities: new Map(),
    renderer: { outputEncoding: 3001, toneMapping: 0, toneMappingExposure: 1 },
    render() {}
  };

  const context = {
    Uint8Array,
    window: {
      location: { origin: 'http://localhost' },
      addEventListener() {},
      __parkourDemo: demo
    },
    document: {
      addEventListener() {},
      createElement(tag) {
        assert.equal(tag, 'canvas');
        return {
          width: 0,
          height: 0,
          getContext(type) {
            return type === '2d' ? ctx : null;
          }
        };
      }
    },
    parent: { postMessage() {} },
    requestAnimationFrame() {},
    setInterval() {},
    clearInterval() {}
  };
  context.window.parent = context.parent;

  vm.runInNewContext(bridgeSource, context);

  demo.reflectors.push({
    material: {
      map: reflectorMap,
      color: { setRGB() {} }
    }
  });

  for (const themeName of ['dark', 'light']) {
    resetLog();
    demo.setVisualTheme(themeName);
    const expectedFloor = getSimulationThemeSettings(themeName).floor;

    assert.deepEqual(fills[0], { fillStyle: expectedFloor.base, x: 0, y: 0, w: 512, h: 512 });
    assert.equal(strokes.length, 6);
    for (const stroke of strokes) {
      assert.equal(stroke.strokeStyle, expectedFloor.grid);
      assert.equal(stroke.globalAlpha, 0.88);
      assert.equal(stroke.lineWidth, 1.5);
    }
    const strokeCoords = strokes.map((s) => [s.from, s.to]);
    for (const p0 of [0, 256, 512]) {
      assert.ok(strokeCoords.some(([a, b]) => a[0] === p0 && a[1] === 0 && b[0] === p0 && b[1] === 512));
      assert.ok(strokeCoords.some(([a, b]) => a[0] === 0 && a[1] === p0 && b[0] === 512 && b[1] === p0));
    }

    assert.equal(dots.length, 81);
    const dotByCoord = new Map(dots.map((d) => [`${d.x},${d.y}`, d]));
    assert.equal(dotByCoord.size, 81);
    for (let x = 0; x <= 512; x += 64) {
      for (let y = 0; y <= 512; y += 64) {
        const dot = dotByCoord.get(`${x},${y}`);
        assert.ok(dot, `missing parkour dot at (${x}, ${y}) for ${themeName}`);
        const isMajor = (x % 256 === 0) && (y % 256 === 0);
        assert.equal(dot.radius, isMajor ? 3.1 : 1.8);
        assert.equal(dot.fillStyle, isMajor ? expectedFloor.dotMajor : expectedFloor.dotMinor);
      }
    }
  }
});
