/*
 * Host control bridge for the embedded G1 Perceptive Parkour demo.
 * The parent page drives camera follow, render scale, and ground reflection
 * via postMessage; this script attaches helpers to window.__parkourDemo.
 */
(function () {
  'use strict';

  const TARGET_ORIGIN = window.location.origin;
  const REFLECTION_QUALITY_PRESETS = [
    { size: 128, multisample: 0 },
    { size: 192, multisample: 0 },
    { size: 256, multisample: 0 },
    { size: 384, multisample: 2 },
    { size: 512, multisample: 4 }
  ];

  /** Mirrors src/simulation/theme.js (Dark B · Notion Charcoal, Light D · Warm Paper + B dot-matrix floor). */
  const SIMULATION_THEME_SETTINGS = {
    dark: {
      lightIntensityScale: 1,
      ambientIntensity: 0.22,
      backgroundRgb: [0.014, 0.014, 0.014],
      sonicHemiSky: 0xd4d6d8,
      sonicHemiGround: 0x1f1f1f,
      sonicHemiIntensity: 0.44,
      sonicFillColor: 0xe6ecf5,
      sonicFillIntensity: 0.56,
      sonicRimColor: 0xf4f6fa,
      sonicRimIntensity: 0.4,
      floor: {
        base: '#171717',
        grid: '#232322',
        dotMinor: '#42423f',
        dotMajor: '#696864'
      }
    },
    light: {
      lightIntensityScale: 0.75,
      ambientIntensity: 0.22,
      backgroundRgb: [0.945, 0.935, 0.905],
      sonicHemiSky: 0xffffff,
      sonicHemiGround: 0xc2beb4,
      sonicHemiIntensity: 0.5,
      sonicFillColor: 0xe4ecf8,
      sonicFillIntensity: 0.46,
      sonicRimColor: 0xffffff,
      sonicRimIntensity: 0.42,
      floor: {
        base: '#a7a399',
        grid: '#959086',
        dotMinor: '#7f7a70',
        dotMajor: '#5c574e'
      }
    }
  };

  const LEGACY_PARKOUR_LIGHT_KEYS = ['spotlight', 'hemiLight', 'fillLightLeft', 'fillLightRight'];

  let statsTimer = null;

  function normalizeVisualThemeName(name) {
    return name === 'light' ? 'light' : 'dark';
  }

  function getVisualThemeSettings(name) {
    return SIMULATION_THEME_SETTINGS[normalizeVisualThemeName(name)];
  }

  function disposeLegacyParkourLights(demo) {
    for (const key of LEGACY_PARKOUR_LIGHT_KEYS) {
      const light = demo[key];
      if (!light) {
        continue;
      }
      demo.scene?.remove(light);
      light.dispose?.();
      demo[key] = null;
    }
  }

  function drawParkourDotMatrixRgba(floorSpec) {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }

    ctx.fillStyle = floorSpec.base;
    ctx.fillRect(0, 0, size, size);

    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 2400; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const v = rand() > 0.5 ? 255 : 0;
      ctx.fillStyle = `rgba(${v},${v},${v},0.02)`;
      ctx.fillRect(x, y, 1, 1);
    }

    ctx.strokeStyle = floorSpec.grid;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1.5;
    for (const p0 of [0, 256]) {
      ctx.beginPath();
      ctx.moveTo(p0, 0);
      ctx.lineTo(p0, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p0);
      ctx.lineTo(size, p0);
      ctx.stroke();
    }
    ctx.globalAlpha = 1.0;

    for (let ix = 0; ix < size; ix += 64) {
      for (let iy = 0; iy < size; iy += 64) {
        const isMajor = (ix % 256 === 0) && (iy % 256 === 0);
        ctx.fillStyle = isMajor ? floorSpec.dotMajor : floorSpec.dotMinor;
        const radius = isMajor ? 2.4 : 1.5;
        ctx.beginPath();
        ctx.arc(ix, iy, radius, 0, Math.PI * 2);
        ctx.fill();
        if (isMajor) {
          if (ix === 0) {
            ctx.beginPath();
            ctx.arc(size, iy, radius, 0, Math.PI * 2);
            ctx.fill();
          }
          if (iy === 0) {
            ctx.beginPath();
            ctx.arc(ix, size, radius, 0, Math.PI * 2);
            ctx.fill();
          }
          if (ix === 0 && iy === 0) {
            ctx.beginPath();
            ctx.arc(size, size, radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    return new Uint8Array(ctx.getImageData(0, 0, size, size).data);
  }

  function applyParkourFloorDotMatrix(demo, settings) {
    if (!demo || !settings?.floor) {
      return;
    }
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return;
    }
    const reflectors = demo.reflectors || [];
    if (reflectors.length === 0) {
      demo._pendingFloorTheme = demo.visualThemeName;
      return;
    }

    const targetTheme = demo.visualThemeName;
    const allMatch = reflectors.every((r) => r?.material?.map?.__parkourFloorTheme === targetTheme);
    if (demo._appliedFloorTheme === targetTheme && allMatch) {
      demo._pendingFloorTheme = undefined;
      return;
    }

    const rgbaBytes = drawParkourDotMatrixRgba(settings.floor);
    if (!rgbaBytes) {
      return;
    }

    let updated = false;
    for (const reflector of reflectors) {
      const map = reflector?.material?.map;
      if (!map) {
        continue;
      }
      map.image = { data: rgbaBytes, width: 512, height: 512 };
      if (demo.renderer?.outputEncoding !== undefined) {
        map.encoding = demo.renderer.outputEncoding;
      }
      map.needsUpdate = true;
      map.__parkourFloorTheme = targetTheme;
      reflector.material.color?.setRGB?.(1, 1, 1);
      reflector.material.needsUpdate = true;
      updated = true;
    }

    if (updated) {
      demo._appliedFloorTheme = targetTheme;
      demo._pendingFloorTheme = undefined;
    }
  }

  function applyParkourVisualTheme(demo, themeName) {
    const settings = getVisualThemeSettings(themeName);
    if (!settings || !demo?.scene) {
      return;
    }

    demo.visualThemeName = normalizeVisualThemeName(themeName);
    disposeLegacyParkourLights(demo);

    if (demo.scene.background?.setRGB) {
      demo.scene.background.setRGB(...settings.backgroundRgb);
    }

    demo.scene.fog = null;

    if (demo.ambientLight) {
      demo.ambientLight.intensity = settings.ambientIntensity;
    }

    if (demo.sonicHemi) {
      demo.sonicHemi.color?.setHex?.(settings.sonicHemiSky);
      demo.sonicHemi.groundColor?.setHex?.(settings.sonicHemiGround);
      demo.sonicHemi.intensity = settings.sonicHemiIntensity;
    }

    if (demo.sonicFill) {
      demo.sonicFill.color?.setHex?.(settings.sonicFillColor);
      demo.sonicFill.intensity = settings.sonicFillIntensity;
    }

    if (demo.sonicRim) {
      demo.sonicRim.color?.setHex?.(settings.sonicRimColor);
      demo.sonicRim.intensity = settings.sonicRimIntensity;
    }

    if (!demo.lightBaseIntensities) {
      demo.lightBaseIntensities = new Map();
    }

    for (const [index, light] of Object.entries(demo.lights ?? {})) {
      if (!light) {
        continue;
      }
      const lightIndex = Number(index);
      const baseIntensity = demo.lightBaseIntensities.get(lightIndex) ?? light.intensity ?? 1;
      demo.lightBaseIntensities.set(lightIndex, baseIntensity);
      light.intensity = baseIntensity * settings.lightIntensityScale;
    }

    if (demo.renderer) {
      demo.renderer.toneMapping = 0;
      demo.renderer.toneMappingExposure = 1;
    }

    applyParkourFloorDotMatrix(demo, settings);
    demo.render?.();
  }

  function post(type, payload) {
    try {
      parent.postMessage(
        { source: 'parkour-host', type: type, ...payload },
        TARGET_ORIGIN
      );
    } catch (e) {
      /* parent gone */
    }
  }

  function getPreset(level) {
    const index = Math.max(0, Math.min(REFLECTION_QUALITY_PRESETS.length - 1, Math.round(level)));
    return REFLECTION_QUALITY_PRESETS[index];
  }

  const DEFAULT_DEPTH_PREVIEW_SCALE = 4;
  const DEFAULT_DEPTH_PREVIEW_MARGIN = 16;
  /** Fallback when host has not sent panel corner radius yet (matches Vuetify v-card default). */
  const DEFAULT_DEPTH_PREVIEW_CORNER_RADIUS_PX = 4;

  function depthHudClampCornerRadiusPx(radiusPx, widthPx, heightPx) {
    const width = Math.max(1, Number(widthPx) || 1);
    const height = Math.max(1, Number(heightPx) || 1);
    const radius = Math.max(0, Number(radiusPx) || 0);
    return Math.min(radius, width * 0.5, height * 0.5);
  }

  function setDepthHudRoundUniforms(uniforms, radiusPx, widthPx, heightPx) {
    if (!uniforms?.cornerRadiusPx || !uniforms?.size?.value) {
      return;
    }
    const width = Math.max(1, Number(widthPx) || 1);
    const height = Math.max(1, Number(heightPx) || 1);
    uniforms.cornerRadiusPx.value = depthHudClampCornerRadiusPx(radiusPx, width, height);
    uniforms.size.value.x = width;
    uniforms.size.value.y = height;
  }

  function patchDepthHudRoundedCorners(material) {
    if (!material || material.__depthHudRoundedPatched) {
      return;
    }
    material.__depthHudRoundedPatched = true;
    material.depthWrite = false;
    material.depthTest = false;
    if (!material.__depthHudRoundUniforms) {
      material.__depthHudRoundUniforms = {
        cornerRadiusPx: { value: 0 },
        size: { value: { x: 1, y: 1 } }
      };
    }
    const previousOnBeforeCompile = material.onBeforeCompile;
    material.onBeforeCompile = (shader) => {
      if (typeof previousOnBeforeCompile === 'function') {
        previousOnBeforeCompile(shader);
      }
      shader.uniforms.uDepthHudCornerRadiusPx = material.__depthHudRoundUniforms.cornerRadiusPx;
      shader.uniforms.uDepthHudSize = material.__depthHudRoundUniforms.size;
      if (shader.fragmentShader.includes('uDepthHudCornerRadiusPx')) {
        return;
      }
      shader.fragmentShader = shader.fragmentShader.replace(
        'void main() {',
        'uniform float uDepthHudCornerRadiusPx;\nuniform vec2 uDepthHudSize;\nvoid main() {'
      );
      const roundMask = [
        'vec2 depthHudP = (vMapUv - 0.5) * uDepthHudSize;',
        'vec2 depthHudHalf = uDepthHudSize * 0.5;',
        'vec2 depthHudQ = abs(depthHudP) - depthHudHalf + uDepthHudCornerRadiusPx;',
        'float depthHudDist = length(max(depthHudQ, 0.0)) + min(max(depthHudQ.x, depthHudQ.y), 0.0) - uDepthHudCornerRadiusPx;',
        'if (depthHudDist > 0.0) discard;'
      ].join('\n');
      if (shader.fragmentShader.includes('#include <colorspace_fragment>')) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <colorspace_fragment>',
          `${roundMask}\n#include <colorspace_fragment>`
        );
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          /\n\}/,
          `\n${roundMask}\n}`
        );
      }
    };
    material.customProgramCacheKey = () => 'depth-hud-rounded-v5';
    material.needsUpdate = true;
  }

  function applyDepthHudRoundedCorners(demo) {
    patchDepthHudRoundedCorners(demo?.depthRawMaterial);
    patchDepthHudRoundedCorners(demo?.depthPreviewMaterial);
  }

  function patchDepthHudRender(demo) {
    if (!demo?.render || demo.__depthHudRenderPatched) {
      return;
    }
    demo.__depthHudRenderPatched = true;
    const originalRender = demo.render.bind(demo);
    demo.render = async function depthHudRenderWrapper(...args) {
      const renderer = this.renderer;
      if (!renderer) {
        return originalRender(...args);
      }
      const previousAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      try {
        return await originalRender(...args);
      } finally {
        renderer.autoClear = previousAutoClear;
      }
    };
  }

  function applyDepthPreviewCornerRadius(demo, radiusPx) {
    if (!demo) {
      return;
    }
    applyDepthHudRoundedCorners(demo);
    const scale = demo.depthInset?.previewScale ?? DEFAULT_DEPTH_PREVIEW_SCALE;
    const processed = demo.depthProcessedInset;
    const procScale = processed?.scale ?? scale;
    const procWidth = (processed?.width ?? 87) * procScale;
    const procHeight = (processed?.height ?? 58) * procScale;
    const rawWidth = (demo.depthInset?.width ?? 64) * scale;
    const rawHeight = (demo.depthInset?.height ?? 64) * scale;
    const cornerRadiusPx = Number.isFinite(Number(radiusPx))
      ? Number(radiusPx)
      : DEFAULT_DEPTH_PREVIEW_CORNER_RADIUS_PX;
    setDepthHudRoundUniforms(
      demo.depthPreviewMaterial?.__depthHudRoundUniforms,
      cornerRadiusPx,
      procWidth,
      procHeight
    );
    setDepthHudRoundUniforms(
      demo.depthRawMaterial?.__depthHudRoundUniforms,
      cornerRadiusPx,
      rawWidth,
      rawHeight
    );
  }

  function patchPolicyVirtualInput(demo) {
    const pc = demo?.policyController;
    if (!pc || pc.__hostVirtualPatched) {
      return !!pc;
    }
    pc.__hostVirtualPatched = true;
    pc._hostVirtual = { active: false, w: false, a: false, d: false, highSpeed: false };

    const originalUpdate = pc._updateCommandState.bind(pc);
    pc._updateCommandState = function hostVirtualUpdateCommandState() {
      const hv = this._hostVirtual;
      if (!hv?.active) {
        return originalUpdate();
      }
      const savedKeys = this.pressedKeys;
      const savedSpeed = this.highSpeedMode;
      this.pressedKeys = new Set();
      if (hv.w) {
        this.pressedKeys.add('w');
      }
      if (hv.a) {
        this.pressedKeys.add('a');
      }
      if (hv.d) {
        this.pressedKeys.add('d');
      }
      this.highSpeedMode = Boolean(hv.highSpeed);
      originalUpdate();
      this.pressedKeys = savedKeys;
      this.highSpeedMode = savedSpeed;
    };

    pc.setHostVirtualInput = function (input) {
      const active = Boolean(input?.active);
      this._hostVirtual.active = active;
      if (active) {
        this._hostVirtual.w = Boolean(input.w);
        this._hostVirtual.a = Boolean(input.a);
        this._hostVirtual.d = Boolean(input.d);
        this._hostVirtual.highSpeed = Boolean(input.highSpeed);
      }
      this._updateCommandState();
    };

    if (demo._pendingVirtualInput) {
      pc.setHostVirtualInput(demo._pendingVirtualInput);
      demo._pendingVirtualInput = undefined;
    }
    return true;
  }

  function applyDepthPreviewLayout(demo, state) {
    if (!demo?.depthInset) {
      return;
    }
    if (state.depthPreviewScale !== undefined) {
      const scale = Math.max(1, Math.min(4, Number(state.depthPreviewScale) || DEFAULT_DEPTH_PREVIEW_SCALE));
      demo.depthInset.previewScale = scale;
      if (demo.depthProcessedInset) {
        demo.depthProcessedInset.scale = scale;
      }
    }
    if (state.depthPreviewMargin !== undefined) {
      const margin = Math.max(4, Math.min(32, Math.round(Number(state.depthPreviewMargin) || DEFAULT_DEPTH_PREVIEW_MARGIN)));
      demo.depthInset.margin = margin;
    }
    if (state.depthPreviewLeftOffset !== undefined) {
      const left = Math.max(4, Math.min(48, Math.round(Number(state.depthPreviewLeftOffset) || DEFAULT_DEPTH_PREVIEW_MARGIN)));
      demo.depthInset.leftOffset = left;
    }
    if (state.depthPreviewBottomOffset !== undefined) {
      const bottom = Math.max(4, Math.min(640, Math.round(Number(state.depthPreviewBottomOffset) || DEFAULT_DEPTH_PREVIEW_MARGIN)));
      demo.depthInset.bottomOffset = bottom;
    }
    if (state.depthPreviewCornerRadiusPx !== undefined) {
      demo._depthPreviewCornerRadiusPx = Number(state.depthPreviewCornerRadiusPx);
    }
    applyDepthPreviewCornerRadius(
      demo,
      demo._depthPreviewCornerRadiusPx ?? DEFAULT_DEPTH_PREVIEW_CORNER_RADIUS_PX
    );
  }

  function attachHostApi(demo) {
    if (!demo || demo.__hostBridgeAttached) {
      patchPolicyVirtualInput(demo);
      applyDepthHudRoundedCorners(demo);
      patchDepthHudRender(demo);
      if (demo) {
        applyParkourVisualTheme(demo, demo.visualThemeName ?? 'dark');
      }
      return !!demo;
    }
    demo.__hostBridgeAttached = true;
    applyDepthHudRoundedCorners(demo);
    patchDepthHudRender(demo);

    if (demo.followEnabled === undefined) {
      demo.followEnabled = true;
    }
    if (demo.renderScale === undefined) {
      demo.renderScale = 1;
    }
    if (demo.reflectionQuality === undefined) {
      demo.reflectionQuality = 2;
    }
    if (demo.simStepHz === undefined) {
      demo.simStepHz = 0;
    }

    demo.setFollowEnabled = function (enabled) {
      this.followEnabled = Boolean(enabled);
    };

    demo.setRenderScale = function (scale) {
      const clamped = Math.max(0.5, Math.min(2.0, Number(scale) || 1));
      this.renderScale = clamped;
      if (this.renderer) {
        this.renderer.setPixelRatio(clamped);
        this.onWindowResize?.();
      }
    };

    demo.setReflectionQuality = function (level) {
      const index = Math.max(0, Math.min(REFLECTION_QUALITY_PRESETS.length - 1, Math.round(level)));
      this.reflectionQuality = index;
      const preset = getPreset(index);
      const reflectors = this.reflectors || [];
      if (reflectors.length === 0) {
        this._pendingReflectionQuality = index;
        return;
      }
      this._pendingReflectionQuality = undefined;
      for (const reflector of reflectors) {
        reflector.setReflectionQuality?.(preset.size, preset.multisample);
      }
      this.render?.();
    };

    demo.getSimStepHz = function () {
      return this.simStepHz || 0;
    };

    demo.setVisualTheme = function (name) {
      applyParkourVisualTheme(this, name);
    };

    demo.applyHostControlState = function (state) {
      if (!state || typeof state !== 'object') {
        return;
      }
      if (state.cameraFollow !== undefined) {
        this.setFollowEnabled(state.cameraFollow);
      }
      if (state.renderScale !== undefined) {
        this.setRenderScale(state.renderScale);
      }
      if (state.reflectionQuality !== undefined) {
        this.setReflectionQuality(state.reflectionQuality);
      }
      if (state.visualTheme !== undefined) {
        this.setVisualTheme(state.visualTheme);
      }
      if (
        state.depthPreviewScale !== undefined
        || state.depthPreviewMargin !== undefined
        || state.depthPreviewLeftOffset !== undefined
        || state.depthPreviewBottomOffset !== undefined
        || state.depthPreviewCornerRadiusPx !== undefined
      ) {
        applyDepthPreviewLayout(this, state);
      }
      if (state.virtualInput !== undefined) {
        this.applyVirtualInput(state.virtualInput);
      }
      if (state.parkourPause === 'toggle') {
        this.togglePause();
      }
      if (state.parkourResetRun) {
        this.resetRun();
      }
    };

    demo.applyVirtualInput = function (input) {
      if (!patchPolicyVirtualInput(this)) {
        this._pendingVirtualInput = input;
        return;
      }
      this.policyController.setHostVirtualInput(input);
    };

    demo.togglePause = function () {
      if (!this.params) {
        return;
      }
      this.params.paused = !this.params.paused;
    };

    demo.resetRun = function () {
      if (typeof this.reloadScene === 'function') {
        void this.reloadScene();
        return;
      }
      this.applySceneInitialState?.({ resetData: true, rebindCameras: true });
    };

    applyParkourVisualTheme(demo, demo.visualThemeName ?? 'dark');

    return true;
  }

  function isTrustedHostEvent(event) {
    return (
      event
      && event.source === window.parent
      && typeof event.origin === 'string'
      && event.origin !== 'null'
      && event.origin === TARGET_ORIGIN
    );
  }

  function handleHostMessage(event) {
    if (!isTrustedHostEvent(event)) {
      return;
    }
    const demo = window.__parkourDemo;
    if (!demo || !attachHostApi(demo)) {
      return;
    }
    const data = event.data;
    if (!data || data.source !== 'parkour-host-control') {
      return;
    }
    if (data.type === 'apply') {
      demo.applyHostControlState(data);
    } else if (data.type === 'getStats') {
      post('stats', { simStepHz: demo.getSimStepHz() });
    }
  }

  function applyPendingFloorTheme(demo) {
    if (!demo._pendingFloorTheme) {
      return;
    }
    const reflectors = demo.reflectors || [];
    if (reflectors.length === 0) {
      return;
    }
    applyParkourFloorDotMatrix(demo, getVisualThemeSettings(demo._pendingFloorTheme));
  }

  function startStatsReporter() {
    if (statsTimer !== null) {
      return;
    }
    statsTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      const demo = window.__parkourDemo;
      if (!demo || !attachHostApi(demo)) {
        return;
      }
      applyPendingReflectionQuality(demo);
      applyPendingFloorTheme(demo);
      post('stats', { simStepHz: demo.getSimStepHz() });
    }, 500);
  }

  function applyPendingReflectionQuality(demo) {
    if (demo._pendingReflectionQuality === undefined) {
      return;
    }
    const reflectors = demo.reflectors || [];
    if (reflectors.length === 0) {
      return;
    }
    demo.setReflectionQuality(demo._pendingReflectionQuality);
  }

  const PARKOUR_MOVEMENT_CODES = new Set(['KeyW', 'KeyA', 'KeyD']);
  let parkourRelayKeysHeld = null;
  let parkourRelayShiftHeld = false;
  let parkourKeyboardRelayInstalled = false;

  function postParkourKeyboardSync(payload) {
    try {
      parent.postMessage(
        { source: 'parkour-keyboard-sync', ...payload },
        TARGET_ORIGIN
      );
    } catch (e) {
      /* parent gone */
    }
  }

  function emitParkourKeyboardSync() {
    if (!parkourRelayKeysHeld) {
      return;
    }
    postParkourKeyboardSync({
      keysHeld: [...parkourRelayKeysHeld],
      shiftHeld: parkourRelayShiftHeld
    });
  }

  function clearParkourKeyboardRelay() {
    if (!parkourRelayKeysHeld || parkourRelayKeysHeld.size === 0) {
      parkourRelayShiftHeld = false;
      return;
    }
    parkourRelayKeysHeld.clear();
    parkourRelayShiftHeld = false;
    postParkourKeyboardSync({ type: 'clear' });
  }

  function installParkourKeyboardRelay() {
    if (parkourKeyboardRelayInstalled) {
      return;
    }
    parkourKeyboardRelayInstalled = true;
    parkourRelayKeysHeld = new Set();

    document.addEventListener(
      'keydown',
      (event) => {
        if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
          parkourRelayShiftHeld = event.getModifierState('Shift');
          emitParkourKeyboardSync();
          return;
        }
        if (!PARKOUR_MOVEMENT_CODES.has(event.code)) {
          return;
        }
        if (event.repeat && parkourRelayKeysHeld.has(event.code)) {
          return;
        }
        event.preventDefault();
        parkourRelayKeysHeld.add(event.code);
        emitParkourKeyboardSync();
      },
      true
    );

    document.addEventListener(
      'keyup',
      (event) => {
        if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
          parkourRelayShiftHeld = event.getModifierState('Shift');
          emitParkourKeyboardSync();
          return;
        }
        if (!PARKOUR_MOVEMENT_CODES.has(event.code)) {
          return;
        }
        event.preventDefault();
        parkourRelayKeysHeld.delete(event.code);
        emitParkourKeyboardSync();
      },
      true
    );

    window.addEventListener('blur', clearParkourKeyboardRelay);
  }

  function waitForDemo() {
    const demo = window.__parkourDemo;
    if (attachHostApi(demo)) {
      applyPendingReflectionQuality(demo);
      patchPolicyVirtualInput(demo);
      installParkourKeyboardRelay();
      startStatsReporter();
      return;
    }
    requestAnimationFrame(waitForDemo);
  }

  window.addEventListener('message', handleHostMessage);
  waitForDemo();
})();
