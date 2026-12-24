import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DragStateManager } from './utils/DragStateManager.js';
import {
  downloadExampleScenesFolder,
  ensureSceneAssetsForPath,
  getPosition,
  getQuaternion,
  initialSceneAssetPrefixes,
  toMujocoPos,
  preloadPolicyAssets,
  releasePolicyCaches,
  reloadScene,
  reloadPolicy
} from './mujocoUtils.js';
import { getSimulationThemeSettings, normalizeSimulationThemeName } from './theme.js';
import { StudioVisualRig } from './studioVisuals.js';
import { REFLECTION_QUALITY_PRESETS } from './reflectionQuality.js';
import { normalizeQuat, quatApplyInv } from './utils/math.js';
import {
  clearHostDemoContainer,
  disposeObject3D,
  disposeWebGLRenderer,
  prepareMujocoWorkingDirectory,
  unmountMujocoWorkingDirectory
} from './hostDemoLifecycle.js';

const defaultPolicy = './examples/checkpoints/g1/amp_policy_walk_run_getup.json';
const defaultScene = 'g1_amp/scene_g1.xml';

/** Whether MuJoCo scene assets must be loaded before applying a policy. */
export function needsSceneReload(currentScenePath, nextScenePath, model) {
  const next = nextScenePath ?? defaultScene;
  return next !== currentScenePath || !model;
}

/** Horizontal knockdown push magnitude (N), applied in world XY; local Z (vertical) force component is zero. */
const KNOCKDOWN_FORCE_XY_MAG = 3400;

export class MuJoCoDemo {
  constructor(mujoco) {
    this.mujoco = mujoco;
    prepareMujocoWorkingDirectory(mujoco);

    this.params = {
      paused: true,
      current_motion: 'default',
      compliance_enabled: false,
      compliance_threshold: 10.0,
      cmdX: 0.0,
      cmdY: 0.0,
      cmdYaw: 0.0,
      cmdOverride: null
    };
    this.policyRunner = null;
    this._policyGeneration = 0;
    this.obsAngVelSensorAdr = -1;
    this.ballJointInfo = null;
    this.onBeforePolicyStep = null;
    this.onAfterPolicyStep = null;
    this.onLearnStep = null;
    this._singleStep = null;
    this.kpPolicy = null;
    this.kdPolicy = null;
    this.actionTarget = null;
    this.model = null;
    this.data = null;
    this.simulation = null;
    this.currentPolicyPath = defaultPolicy;
    this.currentScenePath = defaultScene;

    // Pre-allocated policy state arrays to avoid GC pressure per physics tick
    this._cachedPolicyState = {
      jointPos: null, // Will be initialized when policy is loaded
      jointVel: null,
      rootPos: new Float32Array(3),
      rootQuat: new Float32Array(4),
      rootAngVel: new Float32Array(3),
      qvel_base: null, // Reference to rootAngVel
      complianceEnabled: false,
      complianceThreshold: 10.0,
      cmd: [0.0, 0.0, 0.0]
    };
    this._cachedPolicyState.qvel_base = this._cachedPolicyState.rootAngVel;

    this.bodies = {};
    this.lights = {};
    this.visualThemeName = 'dark';
    this.lightBaseIntensities = new Map();

    this.container = document.getElementById('mujoco-container');

    this.scene = new THREE.Scene();
    this.scene.name = 'scene';

    this.currentVisualSettings = getSimulationThemeSettings(this.visualThemeName);

    this.camera = new THREE.PerspectiveCamera(45, this.getViewW() / this.getViewH(), 0.001, 280);
    this.camera.name = 'PerspectiveCamera';
    this.camera.position.set(3.0, 2.2, 3.0);
    this.scene.add(this.camera);

    this.scene.background = new THREE.Color(...this.currentVisualSettings.backgroundRgb);
    this.scene.fog = null;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderScale = Math.min(window.devicePixelRatio, 2);
    this.reflectionQuality = 2;
    this.reflectors = [];
    this._resizeFrame = null;
    this.syncDrawingBuffer();
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.currentVisualSettings.toneMappingExposure ?? 1.04;

    this.studioVisuals = new StudioVisualRig(this.scene, this.renderer, this.camera);
    this.applyVisualTheme();

    this.simStepHz = 0;
    this._stepFrameCount = 0;
    this._stepLastTime = performance.now();
    this._lastRenderTime = 0;
    /** @type {number} remaining physics substeps for AMP knockdown disturbance */
    this._knockdownSubstepsRemaining = 0;
    /** Unit direction in world XY for the current knockdown burst (set when queued). */
    this._knockdownDirX = 1;
    this._knockdownDirY = 0;

    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.7, 0);
    this.controls.panSpeed = 2;
    this.controls.zoomSpeed = 1;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.10;
    this.controls.screenSpacePanning = true;
    this.controls.update();

    this._onWindowResizeBound = this.onWindowResize.bind(this);
    window.addEventListener('resize', this._onWindowResizeBound);
    window.visualViewport?.addEventListener('resize', this._onWindowResizeBound);
    if (typeof ResizeObserver !== 'undefined' && this.container) {
      this._containerResizeObserver = new ResizeObserver(this._onWindowResizeBound);
      this._containerResizeObserver.observe(this.container);
    }

    this._isDocumentHidden = typeof document !== 'undefined' && Boolean(document.hidden);
    this._visibilityResumeResolve = null;
    if (typeof document !== 'undefined') {
      this._onVisibilityChangeBound = () => {
        const hidden = Boolean(document.hidden);
        this._isDocumentHidden = hidden;
        if (hidden) {
          this.simStepHz = 0;
          this._stepFrameCount = 0;
        } else {
          this._stepLastTime = performance.now();
          this._lastRenderTime = 0;
          if (this._visibilityResumeResolve) {
            const resolve = this._visibilityResumeResolve;
            this._visibilityResumeResolve = null;
            resolve();
          }
        }
      };
      document.addEventListener('visibilitychange', this._onVisibilityChangeBound);
    }

    this.dragStateManager = new DragStateManager(this.scene, this.renderer, this.camera, this.container.parentElement, this.controls);

    this.followEnabled = false;
    this.followHeight = 0.75;
    this._customViewApplied = false;
    this.followLerp = 0.05;
    this.followTarget = new THREE.Vector3();
    this.followTargetDesired = new THREE.Vector3();
    this.followDelta = new THREE.Vector3();
    this.followOffset = new THREE.Vector3();
    this.followInitialized = false;
    this.followBodyId = null;
    this.followDistance = this.camera.position.distanceTo(this.controls.target);

    this.chaseEnabled = false;
    this.chaseDetached = false;
    this.chaseHoldYaw = false;
    this.onChaseDetached = null;
    this.chaseYawSmooth = 0;
    this.chaseYawFollow = 0;
    this.chaseYawTracking = false;
    this.chaseHeldYaw = 0;
    this._chaseYawInitialized = false;
    this._chasePos = new THREE.Vector3();
    this._chaseDir = new THREE.Vector3();
    this._orbitOffset = new THREE.Vector3();
    this._orbitSpherical = new THREE.Spherical();
    this._gravQuat = new Float32Array(4);
    this._gravLocal = new Float32Array(3);
    this._gravWorld = [0.0, 0.0, -1.0];

    this._onCanvasPointerDownBound = () => {
      if (this.chaseEnabled) {
        this.chaseEnabled = false;
        this.chaseDetached = true;
        this.onChaseDetached?.();
      }
    };
    this.renderer.domElement.addEventListener('pointerdown', this._onCanvasPointerDownBound);

    this._dragForceVec = new THREE.Vector3();
    this._dragPointVec = new THREE.Vector3();
    this._lightLookAt = new THREE.Vector3();

    // Bolt: Use pre-allocated Arrays instead of Maps for high-frequency state caching
    // to avoid iterator allocations and map lookup overhead per tick.
    this.lastSimState = {
      bodies: [],
      lights: [],
      tendons: {
        count: 0,
        matrix: new THREE.Matrix4()
      }
    };

    this.renderer.setAnimationLoop(this.render.bind(this));

    this.reloadScene = reloadScene.bind(this);
    this.reloadPolicy = reloadPolicy.bind(this);
  }

  async init(onProgress) {
    const report = (t) => {
      if (typeof onProgress === 'function') {
        onProgress(Math.min(1, Math.max(0, t)));
      }
    };
    const sceneDownload = 0.52;
    const sceneBuild = 0.13;
    const policy = 0.35;

    await downloadExampleScenesFolder(this.mujoco, (p) => {
      report(sceneDownload * p);
    }, { prefixes: initialSceneAssetPrefixes() });
    report(sceneDownload);
    await this.reloadScene(defaultScene);
    this.updateFollowBodyId();
    report(sceneDownload + sceneBuild);
    await this.reloadPolicy(defaultPolicy, {
      onInitProgress: (p) => {
        report(sceneDownload + sceneBuild + policy * p);
      }
    });
    report(1);
    this.alive = true;
  }

  async reload(mjcf_path) {
    await this.reloadScene(mjcf_path);
    this.updateFollowBodyId();
    this.timestep = this.model.opt.timestep;
    this.decimation = Math.max(1, Math.round(0.02 / this.timestep));

    await this.reloadPolicy(this.currentPolicyPath ?? defaultPolicy);
    console.log('timestep:', this.timestep, 'decimation:', this.decimation);
    this.alive = true;
  }

  async switchSceneAndPolicy(scenePath, policyPath, options = {}) {
    const nextScenePath = scenePath ?? defaultScene;
    const nextPolicyPath = policyPath ?? defaultPolicy;
    const shouldReloadScene = needsSceneReload(this.currentScenePath, nextScenePath, this.model);
    const report = (t) => {
      if (typeof options.onProgress === 'function') {
        options.onProgress(Math.min(1, Math.max(0, t)));
      }
    };
    const sceneDownload = shouldReloadScene ? 0.52 : 0;
    const sceneBuild = shouldReloadScene ? 0.13 : 0;
    const policyWeight = 1 - sceneDownload - sceneBuild;

    if (shouldReloadScene) {
      while (this.policyRunner?.isInferencing) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      // Policy JSON/ONNX/ORT runtime don't depend on the scene: load them alongside it.
      preloadPolicyAssets(nextPolicyPath, options.onnxPath);
      await ensureSceneAssetsForPath(this.mujoco, nextScenePath, (p) => {
        report(sceneDownload * p);
      });
      report(sceneDownload);
      await this.reloadScene(nextScenePath);
      this.updateFollowBodyId();
      this.timestep = this.model.opt.timestep;
      this.decimation = Math.max(1, Math.round(0.02 / this.timestep));
      report(sceneDownload + sceneBuild);
    } else {
      report(0);
    }

    const { onProgress, ...policyOptions } = options;
      await this.reloadPolicy(nextPolicyPath, {
      ...policyOptions,
      onInitProgress: (p) => {
        report(sceneDownload + sceneBuild + policyWeight * p);
      }
    });
    if (shouldReloadScene || this.policyRunner?.config?.runner === 'g1_box') {
      this.applySceneView(this.policyRunner?.config?.view);
    }
    report(1);
    console.log('scene:', this.currentScenePath, 'timestep:', this.timestep, 'decimation:', this.decimation);
    this.alive = true;
  }

  /**
   * Warm the caches for a policy the user is about to pick (policy menu hover/focus):
   * download its scene files into MEMFS and preload its JSON / ONNX session.
   */
  prefetchSceneAndPolicy(scenePath, policyPath, onnxPath) {
    if (!this.mujoco) {
      return;
    }
    preloadPolicyAssets(policyPath, onnxPath);
    ensureSceneAssetsForPath(this.mujoco, scenePath ?? defaultScene, undefined, { priority: 'low' }).catch(() => {});
  }

  applySceneView(view) {
    const cameraPos = view?.cameraPosition;
    const target = view?.target;
    if (Array.isArray(cameraPos) && cameraPos.length >= 3) {
      this.camera.position.set(
        Number(cameraPos[0]) || 0,
        Number(cameraPos[1]) || 0,
        Number(cameraPos[2]) || 0
      );
    } else if (this._customViewApplied) {
      this.camera.position.set(3.0, 2.2, 3.0);
    }
    if (Array.isArray(target) && target.length >= 3) {
      this.controls.target.set(
        Number(target[0]) || 0,
        Number(target[1]) || 0,
        Number(target[2]) || 0
      );
    } else if (this._customViewApplied) {
      this.controls.target.set(0, 0.7, 0);
    }
    if (typeof view?.followHeight === 'number' && Number.isFinite(view.followHeight)) {
      this.followHeight = view.followHeight;
    } else if (this._customViewApplied) {
      this.followHeight = 0.75;
    }
    this.followDistance = this.camera.position.distanceTo(this.controls.target);
    this.followInitialized = false;
    this._chaseYawInitialized = false;
    this.controls.minDistance = typeof view?.minDistance === 'number' && Number.isFinite(view.minDistance)
      ? view.minDistance
      : 0;
    this.controls.maxPolarAngle = typeof view?.maxPolarAngle === 'number' && Number.isFinite(view.maxPolarAngle)
      ? view.maxPolarAngle
      : Math.PI;
    this._customViewApplied = Boolean(view);
    this.controls.update();
  }

  setFollowEnabled(enabled) {
    this.followEnabled = Boolean(enabled);
    this.followInitialized = false;
    if (this.followEnabled) {
      this.followOffset.subVectors(this.camera.position, this.controls.target);
      if (this.followOffset.lengthSq() === 0) {
        this.followOffset.set(0, 0, 1);
      }
      this.followOffset.setLength(this.followDistance);
      this.camera.position.copy(this.controls.target).add(this.followOffset);
      this.controls.update();
    }
  }

  setChaseEnabled(enabled) {
    this.chaseEnabled = Boolean(enabled);
    if (this.chaseEnabled) {
      this.chaseDetached = false;
      this._chaseYawInitialized = false;
    }
  }

  resetCameraView(view = null) {
    const targetView = view ?? this.policyRunner?.config?.view ?? null;
    this.chaseDetached = false;
    this._chaseYawInitialized = false;
    this.followInitialized = false;
    if (targetView) {
      this.applySceneView(targetView);
    } else {
      this.camera.position.set(3.0, 2.2, 3.0);
      this.controls.target.set(0, 0.7, 0);
      this.controls.update();
    }
    this._lastRenderTime = 0;
  }

  orbitCameraBy(azDelta, elDelta) {
    if (!this.camera || !this.controls) {
      return;
    }
    if (Math.abs(azDelta) < 1e-6 && Math.abs(elDelta) < 1e-6) {
      return;
    }
    if (this.chaseEnabled) {
      this.chaseEnabled = false;
      this.chaseDetached = true;
      this.onChaseDetached?.();
    }
    this._orbitOffset.copy(this.camera.position).sub(this.controls.target);
    this._orbitSpherical.setFromVector3(this._orbitOffset);
    this._orbitSpherical.theta -= azDelta;
    this._orbitSpherical.phi += elDelta;
    this._orbitSpherical.phi = Math.min(this.controls.maxPolarAngle, Math.max(0.08, this._orbitSpherical.phi));
    this._orbitSpherical.makeSafe();
    this.camera.position.setFromSpherical(this._orbitSpherical).add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }

  async releasePolicyResources() {
    if (!this.policyRunner) {
      return;
    }
    await this.policyRunner.release();
    this.policyRunner = null;
  }

  /**
   * Release MuJoCo, ONNX, and WebGL resources so Parkour can run alone in the tab.
   */
  async dispose() {
    if (this._disposed) {
      return;
    }
    this._disposed = true;
    if (this._resizeFrame !== null) {
      cancelAnimationFrame(this._resizeFrame);
      this._resizeFrame = null;
    }
    this.alive = false;
    this.onLearnStep = null;
    this.finishSingleStep(false);
    if (this._visibilityResumeResolve) {
      const resolve = this._visibilityResumeResolve;
      this._visibilityResumeResolve = null;
      resolve();
    }
    if (this._onVisibilityChangeBound && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChangeBound);
      this._onVisibilityChangeBound = null;
    }

    this.dragStateManager?.dispose?.();
    this.dragStateManager = null;

    while (this.policyRunner?.isInferencing) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    await this.releasePolicyResources();
    releasePolicyCaches();

    if (this.simulation) {
      this.simulation.free();
      this.simulation = null;
      this.model = null;
      this.data = null;
    }

    const mujocoRoot = this.scene?.getObjectByName('MuJoCo Root');
    if (mujocoRoot) {
      this.scene.remove(mujocoRoot);
      disposeObject3D(mujocoRoot);
    }

    for (const reflector of this.reflectors ?? []) {
      reflector.dispose?.();
    }
    this.reflectors = [];
    this.bodies = {};
    this.lights = {};

    if (this._onWindowResizeBound) {
      window.removeEventListener('resize', this._onWindowResizeBound);
      window.visualViewport?.removeEventListener('resize', this._onWindowResizeBound);
      this._onWindowResizeBound = null;
    }
    this._containerResizeObserver?.disconnect?.();
    this._containerResizeObserver = null;
    if (this._onCanvasPointerDownBound && this.renderer?.domElement) {
      this.renderer.domElement.removeEventListener('pointerdown', this._onCanvasPointerDownBound);
    }
    this._onCanvasPointerDownBound = null;
    this.onBeforePolicyStep = null;
    this.onAfterPolicyStep = null;
    this.onChaseDetached = null;

    this.controls?.dispose?.();
    this.studioVisuals?.dispose?.();
    this.studioVisuals = null;
    disposeObject3D(this.scene);
    disposeWebGLRenderer(this.renderer);
    this.renderer = null;
    clearHostDemoContainer(this.container);

    unmountMujocoWorkingDirectory(this.mujoco);
    this.mujoco = null;
    this.scene = null;
    this.camera = null;
    this.container = null;
    this.controls = null;
    this.bodies = {};
    this.lights = {};
    this.reflectors = [];
    this._cachedPolicyState = {
      jointPos: null,
      jointVel: null,
      rootPos: new Float32Array(3),
      rootQuat: new Float32Array(4),
      rootAngVel: new Float32Array(3),
      qvel_base: null,
      complianceEnabled: false,
      complianceThreshold: 10.0,
      cmd: [0.0, 0.0, 0.0]
    };
    this._cachedPolicyState.qvel_base = this._cachedPolicyState.rootAngVel;
  }

  setVisualTheme(name) {
    this.visualThemeName = normalizeSimulationThemeName(name);
    this.currentVisualSettings = getSimulationThemeSettings(this.visualThemeName);
    this.applyVisualTheme();
  }

  applyVisualTheme() {
    if (!this.currentVisualSettings || !this.scene) {
      return;
    }

    const anchorBodyId = Number.isInteger(this.followBodyId)
      ? this.followBodyId
      : (Number.isInteger(this.pelvis_body_id) ? this.pelvis_body_id : 1);
    const anchorPos = this.bodies?.[anchorBodyId]?.position ?? this.lastSimState?.bodies?.[anchorBodyId]?.position;

    if (this.studioVisuals) {
      this.studioVisuals.applyTheme(this.visualThemeName, {
        bodies: this.bodies,
        lights: this.lights,
        reflectors: this.reflectors,
        isPlayground: false,
        anchorX: anchorPos?.x ?? 0,
        anchorZ: anchorPos?.z ?? 0,
      });
    } else if (this.scene.background) {
      this.scene.background.setRGB(...this.currentVisualSettings.backgroundRgb);
    }

    this._lastRenderTime = 0;
  }

  updateFollowBodyId() {
    if (Number.isInteger(this.pelvis_body_id)) {
      this.followBodyId = this.pelvis_body_id;
      return;
    }
    if (this.model && this.model.nbody > 1) {
      this.followBodyId = 1;
    }
  }

  updateCameraFollow() {
    if (!this.followEnabled && !this.chaseEnabled) {
      return;
    }
    const bodyId = Number.isInteger(this.followBodyId) ? this.followBodyId : null;
    if (bodyId === null) {
      return;
    }
    const cached = this.lastSimState.bodies[bodyId];
    if (!cached) {
      return;
    }
    this.followTargetDesired.set(cached.position.x, this.followHeight, cached.position.z);
    this.policyRunner?.adjustFollowTarget?.(this.followTargetDesired);
    if (!this.followInitialized) {
      this.followTarget.copy(this.followTargetDesired);
      this.followInitialized = true;
    } else {
      this.followTarget.lerp(this.followTargetDesired, this.followLerp);
    }

    this.followDelta.subVectors(this.followTarget, this.controls.target);
    this.controls.target.copy(this.followTarget);
    this.camera.position.add(this.followDelta);
  }

  updateCameraChase() {
    if (!this.chaseEnabled || !this.simulation || !this.controls) {
      return;
    }
    const qpos = this.simulation.qpos;
    if (!qpos || qpos.length < 7) {
      return;
    }
    const rawYaw = this.chaseHoldYaw
      ? this.chaseHeldYaw
      : Math.atan2(
        2 * (qpos[3] * qpos[6] + qpos[4] * qpos[5]),
        1 - 2 * (qpos[5] * qpos[5] + qpos[6] * qpos[6])
      );
    if (!this.chaseHoldYaw) {
      this.chaseHeldYaw = rawYaw;
    }
    if (!this._chaseYawInitialized) {
      this.chaseYawSmooth = rawYaw;
      this.chaseYawFollow = rawYaw;
      this.chaseYawTracking = false;
      this._chaseYawInitialized = true;
    }
    const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const turning = Math.abs(this.params?.cmdYaw ?? 0) > 0.05;
    this.chaseYawSmooth = wrapPi(
      this.chaseYawSmooth
      + wrapPi(rawYaw - this.chaseYawSmooth) * (turning ? 0.5 : 0.04)
    );
    const yawErr = wrapPi(this.chaseYawSmooth - this.chaseYawFollow);
    if (turning || Math.abs(yawErr) > 0.17) {
      this.chaseYawTracking = true;
    }
    if (this.chaseYawTracking) {
      this.chaseYawFollow = wrapPi(
        this.chaseYawFollow + yawErr * (turning ? 0.5 : 0.1)
      );
      if (!turning && Math.abs(yawErr) < 0.03) {
        this.chaseYawTracking = false;
      }
    }
    const yaw = this.chaseYawFollow;
    const dist = Math.max(0.25, this.camera.position.distanceTo(this.controls.target));
    const pitch = 0.42;
    const horiz = dist * Math.cos(pitch);
    const vert = dist * Math.sin(pitch);
    this._chasePos.set(
      this.controls.target.x - Math.cos(yaw) * horiz,
      this.controls.target.y + vert,
      this.controls.target.z + Math.sin(yaw) * horiz
    );
    this.camera.position.lerp(this._chasePos, 0.05);
    this._chaseDir.copy(this.camera.position).sub(this.controls.target);
    const len = this._chaseDir.length();
    if (len > 1e-6) {
      this.camera.position.copy(this.controls.target).addScaledVector(this._chaseDir, dist / len);
    }
    this.camera.lookAt(this.controls.target);
  }

  applyMujocoPositionControl(simCtrl) {
    const actionTarget = this.actionTarget;
    const ctrlMin = this.ctrlMinPolicy;
    const ctrlMax = this.ctrlMaxPolicy;
    for (let i = 0; i < this.numActions; i++) {
      const ctrl_adr = this.ctrl_adr_policy[i];
      let ctrlValue = actionTarget ? actionTarget[i] : 0.0;
      const min = ctrlMin[i];
      const max = ctrlMax[i];
      if (min < max) {
        ctrlValue = Math.min(Math.max(ctrlValue, min), max);
      }
      simCtrl[ctrl_adr] = ctrlValue;
    }
  }

  applyJointPositionControl(simQpos, simQvel, simCtrl) {
    const actionTarget = this.actionTarget;
    const kpPolicy = this.kpPolicy;
    const kdPolicy = this.kdPolicy;
    const ctrlMin = this.ctrlMinPolicy;
    const ctrlMax = this.ctrlMaxPolicy;

    for (let i = 0; i < this.numActions; i++) {
      const qpos_adr = this.qpos_adr_policy[i];
      const qvel_adr = this.qvel_adr_policy[i];
      const ctrl_adr = this.ctrl_adr_policy[i];

      const targetJpos = actionTarget ? actionTarget[i] : 0.0;
      const kp = kpPolicy ? kpPolicy[i] : 0.0;
      const kd = kdPolicy ? kdPolicy[i] : 0.0;
      const torque = kp * (targetJpos - simQpos[qpos_adr]) - kd * simQvel[qvel_adr];
      let ctrlValue = torque;

      const min = ctrlMin[i];
      const max = ctrlMax[i];
      if (min < max) {
        ctrlValue = Math.min(Math.max(ctrlValue, min), max);
      }
      simCtrl[ctrl_adr] = ctrlValue;
    }
  }

  applyUnitreePositionControl(simQpos, simQvel, simCtrl) {
    const actionTarget = this.actionTarget;
    const kpPolicy = this.kpPolicy;
    const kdPolicy = this.kdPolicy;
    const Y1Policy = this.Y1Policy;
    const Y2Policy = this.Y2Policy;
    const effortLimitPolicy = this.effortLimitPolicy;
    const X1Policy = this.X1Policy;
    const X2Policy = this.X2Policy;
    const frictionStaticPolicy = this.frictionStaticPolicy;
    const frictionDynamicPolicy = this.frictionDynamicPolicy;
    const frictionActivationVelPolicy = this.frictionActivationVelPolicy;
    const ctrlMin = this.ctrlMinPolicy;
    const ctrlMax = this.ctrlMaxPolicy;

    for (let i = 0; i < this.numActions; i++) {
      const qpos_adr = this.qpos_adr_policy[i];
      const qvel_adr = this.qvel_adr_policy[i];
      const ctrl_adr = this.ctrl_adr_policy[i];

      const targetJpos = actionTarget ? actionTarget[i] : 0.0;
      const kp = kpPolicy ? kpPolicy[i] : 0.0;
      const kd = kdPolicy ? kdPolicy[i] : 0.0;
      const qpos = simQpos[qpos_adr];
      const qvel = simQvel[qvel_adr];
      let torque = kp * (targetJpos - qpos) - kd * qvel;
      const sameDirection = qvel * torque > 0;
      const y1 = Y1Policy ? Y1Policy[i] : Infinity;
      const y2 = Y2Policy ? Y2Policy[i] : y1;
      const effortLimit = effortLimitPolicy ? effortLimitPolicy[i] : Infinity;
      let maxEffort = Math.min(sameDirection ? y1 : y2, effortLimit);
      const x1 = X1Policy ? X1Policy[i] : Infinity;
      const x2 = X2Policy ? X2Policy[i] : Infinity;
      const absVel = Math.abs(qvel);
      if (Number.isFinite(x1) && Number.isFinite(x2) && absVel >= x1) {
        const denom = Math.max(x2 - x1, 1e-6);
        maxEffort = Math.max((-maxEffort / denom) * (absVel - x1) + maxEffort, 0.0);
      }
      torque = Math.max(-maxEffort, Math.min(maxEffort, torque));
      const fs = frictionStaticPolicy ? frictionStaticPolicy[i] : 0.0;
      const fd = frictionDynamicPolicy ? frictionDynamicPolicy[i] : 0.0;
      const va = frictionActivationVelPolicy ? Math.max(frictionActivationVelPolicy[i], 1e-6) : 0.01;
      torque -= fs * Math.tanh(qvel / va) + fd * qvel;

      let ctrlValue = torque;

      const min = ctrlMin[i];
      const max = ctrlMax[i];
      if (min < max) {
        ctrlValue = Math.min(Math.max(ctrlValue, min), max);
      }
      simCtrl[ctrl_adr] = ctrlValue;
    }
  }

  get stepBusy() {
    return Boolean(this._singleStep || this.policyRunner?.isInferencing);
  }

  /** Let the existing loop run one complete control interval while paused. */
  stepOnce() {
    if (!this.alive || !this.params.paused || this.stepBusy || !this.policyRunner
        || this.policyRunner.canStep === false || !this.model || !this.data || !this.simulation) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      this._singleStep = resolve;
    });
  }

  finishSingleStep(completed) {
    this._singleStep?.(completed);
    this._singleStep = null;
  }

  async main_loop() {
    if (!this.policyRunner) {
      return;
    }
    try {
      await this.runPolicyLoop();
    } finally {
      this.alive = false;
      this.finishSingleStep(false);
    }
  }

  async runPolicyLoop() {
    while (this.alive) {
      if (this._isDocumentHidden) {
        this.simStepHz = 0;
        this._stepFrameCount = 0;
        const { promise, resolve } = Promise.withResolvers();
        this._visibilityResumeResolve = resolve;
        await promise;
        this._visibilityResumeResolve = null;
        this._stepLastTime = performance.now();
        continue;
      }
      const loopStart = performance.now();

      const singleStep = this._singleStep;
      if ((singleStep || !this.params.paused) && this.model && this.data && this.simulation && this.policyRunner
          && this.policyRunner.canStep !== false) {
        const runner = this.policyRunner;
        const generation = this._policyGeneration;
        const stepDt = (this.timestep ?? 0.002) * (this.decimation ?? 1);
        this.onBeforePolicyStep?.(stepDt);
        const state = this.readPolicyState();
        // The cached state can be reused while ONNX is running. Keep the original command.
        const learn = this.onLearnStep;
        const command = learn ? state.cmd[0] : 0;

        let nextActionTarget;
        try {
          nextActionTarget = await runner.step(state);
        } catch (e) {
          if (learn) throw e;
          if (runner.handleStepError) {
            if (singleStep) this.finishSingleStep(false);
            runner.handleStepError(e);
            continue;
          }
          console.error('Inference error in main loop:', e);
          this.alive = false;
          break;
        }
        const isStaleStep = (
          !this.alive
          || !this.model
          || !this.data
          || !this.simulation
          || this._policyGeneration !== generation
          || this.policyRunner !== runner
          // In Learn Mode, pause at the end of a decision so policy history and
          // physics always advance together, even if Pause was clicked mid-inference.
          || (this.params.paused && !singleStep && !learn)
        );
        if (learn && this.alive && this.policyRunner === runner && this._policyGeneration !== generation) {
          // A reset during inference may have been followed by a late write to lastActions.
          runner.reset(this.readPolicyState());
        }
        if (!isStaleStep) {
          if (nextActionTarget) {
            this.actionTarget = nextActionTarget;
          }

          const simQpos = this.simulation.qpos;
          const simQvel = this.simulation.qvel;
          const simCtrl = this.simulation.ctrl;
          const simQfrcApplied = this.simulation.qfrc_applied;
          const simXpos = this.simulation.xpos;
          const simXquat = this.simulation.xquat;
          const knee = learn ? runner.policyJointNames.indexOf('left_knee_joint') : -1;
          if (learn && (knee < 0 || !nextActionTarget)) {
            throw new Error('No valid left knee target for the lesson');
          }
          const sample = learn ? {
            command,
            action: runner.lastActions[knee],
            target: nextActionTarget[knee],
            angles: [simQpos[this.qpos_adr_policy[knee]]],
            torques: [],
            stepMs: stepDt * 1000,
            defaultAngle: runner.defaultJointPos[knee],
            scale: runner.actionScale[knee],
            obsSize: runner.numObs,
            historyLength: runner.historyLength,
            actionCount: runner.numActions
          } : null;

          for (let substep = 0; substep < this.decimation; substep++) {
            if (!this.alive || !this.simulation) {
              break;
            }
            if (runner.applyControl) {
              runner.applyControl();
            } else if (this.control_type === 'joint_position') {
              this.applyJointPositionControl(simQpos, simQvel, simCtrl);
            } else if (this.control_type === 'unitree_position') {
              this.applyUnitreePositionControl(simQpos, simQvel, simCtrl);
            } else if (this.control_type === 'mujoco_position') {
              this.applyMujocoPositionControl(simCtrl);
            } else if (this.control_type === 'torque') {
              console.error('Torque control not implemented yet.');
            }

            simQfrcApplied.fill(0.0);

            if (this._knockdownSubstepsRemaining > 0) {
              this.applyPelvisKnockdownForceXYPlane(simXpos);
              this._knockdownSubstepsRemaining -= 1;
            }

            const dragged = this.dragStateManager?.physicsObject;
            if (dragged && dragged.bodyID) {
              const bodyID = dragged.bodyID;
              const bodyGroup = this.bodies[bodyID];
              if (bodyGroup) {
                getPosition(simXpos, bodyID, bodyGroup.position);
                getQuaternion(simXquat, bodyID, bodyGroup.quaternion);
              }
              if (this.mujocoRoot) {
                this.mujocoRoot.updateWorldMatrix(true, true);
              }
              this.dragStateManager.update();
              const force = toMujocoPos(
                this._dragForceVec
                  .copy(this.dragStateManager.currentWorld)
                  .sub(this.dragStateManager.worldHit)
                  .multiplyScalar(60.0)
              );
              const forceMagnitude = Math.sqrt(force.x * force.x + force.y * force.y + force.z * force.z);
              const maxForce = 30.0;
              if (forceMagnitude > maxForce) {
                const scale = maxForce / forceMagnitude;
                force.x *= scale;
                force.y *= scale;
                force.z *= scale;
              }
              this._dragPointVec.copy(this.dragStateManager.worldHit);
              const point = toMujocoPos(this._dragPointVec);
              this.simulation.applyForce(force.x, force.y, force.z, 0, 0, 0, point.x, point.y, point.z, bodyID);
            }

            this.simulation.step();
            if (sample) {
              sample.angles.push(simQpos[this.qpos_adr_policy[knee]]);
              sample.torques.push(simCtrl[this.ctrl_adr_policy[knee]]);
            }
            runner.afterSubstep?.(substep);
          }

          runner.afterStep?.();
          if (this.ballJointInfo) {
            const bAdr = this.ballJointInfo.qposAdr;
            const lim = this.ballJointInfo.arenaHalf + 0.1;
            const bx = simQpos[bAdr];
            const by = simQpos[bAdr + 1];
            const bz = simQpos[bAdr + 2];
            if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) || Math.abs(bx) > lim || Math.abs(by) > lim) {
              this.placeBallInFrontOfRobot({ distance: 0.32, lateralOffset: 0 });
            }
          }

          // mj_step integrates qpos last. Refresh body transforms for the final sampled pose.
          if (sample) this.mujoco.mj_kinematics(this.model, this.data);
          this.syncCachedSimState();
          if (sample) learn(sample);

          this.onAfterPolicyStep?.({
            dt: stepDt,
            stepCount: runner.stepCount,
            projGravZ: this.getRobotProjectedGravityZ(),
            rootZ: simQpos[2]
          });

          this._stepFrameCount += 1;
          const now = performance.now();
          const elapsedStep = now - this._stepLastTime;
          if (elapsedStep >= 500) {
            this.simStepHz = (this._stepFrameCount * 1000) / elapsedStep;
            this._stepFrameCount = 0;
            this._stepLastTime = now;
          }
        }
        if (singleStep) this.finishSingleStep(!isStaleStep);
      } else {
        this.simStepHz = 0;
        this._stepFrameCount = 0;
        this._stepLastTime = performance.now();
      }

      const loopEnd = performance.now();
      const elapsed = (loopEnd - loopStart) / 1000;
      // Slow motion changes wall-clock pacing only. Keep every physics and sensor tick.
      const target = this.timestep * this.decimation / (this.policyRunner?.playbackRate ?? 1);
      const sleepTime = Math.max(0, target - elapsed);
      await new Promise((resolve) => setTimeout(resolve, sleepTime * 1000));
    }
  }

  getViewW() {
    if (this.container?.clientWidth > 0) {
      return this.container.clientWidth;
    }
    return window.innerWidth;
  }

  getViewH() {
    if (this.container?.clientHeight > 0) {
      return this.container.clientHeight;
    }
    const headerH = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 58;
    return Math.max(1, window.innerHeight - headerH);
  }

  onWindowResize() {
    if (this._disposed || this._resizeFrame !== null) return;
    this._resizeFrame = requestAnimationFrame(() => {
      this._resizeFrame = null;
      if (!this._disposed && this.syncDrawingBuffer()) {
        this._lastRenderTime = 0;
        this.render();
      }
    });
  }

  syncDrawingBuffer() {
    const width = this.getViewW();
    const height = this.getViewH();
    const scale = this.renderScale;
    const prev = this._drawingBuffer;
    if (prev?.width === width && prev.height === height && prev.scale === scale) return false;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    // CSS sizes the canvas. Three's setPixelRatio also calls setSize, so update
    // both the viewport and the pixel buffer in one operation instead.
    this.renderer.setDrawingBufferSize(width, height, scale);
    this._drawingBuffer = { width, height, scale };
    return true;
  }

  setRenderScale(scale) {
    if (!Number.isFinite(scale)) return;
    this.renderScale = Math.max(0.5, Math.min(2.0, scale));
    this.onWindowResize();
  }

  getReflectionQualityPreset(level = this.reflectionQuality) {
    const index = Math.max(0, Math.min(REFLECTION_QUALITY_PRESETS.length - 1, Math.round(level)));
    return REFLECTION_QUALITY_PRESETS[index];
  }

  setReflectionQuality(level) {
    const index = Math.max(0, Math.min(REFLECTION_QUALITY_PRESETS.length - 1, Math.round(level)));
    this.reflectionQuality = index;
    const preset = REFLECTION_QUALITY_PRESETS[index];
    for (const reflector of this.reflectors) {
      reflector.setReflectionQuality?.(preset.size, preset.multisample);
    }
    this._lastRenderTime = 0;
    this.render();
  }

  syncCachedSimState() {
    if (!this.model || !this.simulation) {
      return;
    }
    const simXpos = this.simulation.xpos;
    const simXquat = this.simulation.xquat;
    for (let b = 0; b < this.model.nbody; b++) {
      if (!this.bodies[b]) {
        continue;
      }
      if (!this.lastSimState.bodies[b]) {
        this.lastSimState.bodies[b] = {
          position: new THREE.Vector3(),
          quaternion: new THREE.Quaternion()
        };
      }
      const cached = this.lastSimState.bodies[b];
      getPosition(simXpos, b, cached.position);
      getQuaternion(simXquat, b, cached.quaternion);
    }

    const numLights = this.model.nlight;
    const simLightXpos = this.simulation.light_xpos;
    const simLightXdir = this.simulation.light_xdir;
    for (let l = 0; l < numLights; l++) {
      if (!this.lights[l]) {
        continue;
      }
      if (!this.lastSimState.lights[l]) {
        this.lastSimState.lights[l] = {
          position: new THREE.Vector3(),
          direction: new THREE.Vector3()
        };
      }
      const cached = this.lastSimState.lights[l];
      getPosition(simLightXpos, l, cached.position);
      getPosition(simLightXdir, l, cached.direction);
    }

    this.lastSimState.tendons.count = this.model.nwrap;
  }

  getSimStepHz() {
    return this.simStepHz;
  }

  getPolicyTimingStats() {
    const timestep = Number(this.timestep) || 0;
    const decimation = Number(this.decimation) || 1;
    const controlDt = timestep * decimation;
    return {
      simStepHz: Number(this.simStepHz) || 0,
      avgInferenceMs: Number(this.policyRunner?.avgInferenceMs) || 0,
      lastInferenceMs: Number(this.policyRunner?.lastInferenceMs) || 0,
      timestep,
      decimation,
      controlHz: controlDt > 0 ? 1 / controlDt : 0
    };
  }

  hasBall() {
    return Boolean(this.ballJointInfo && this.simulation);
  }

  getBallPosition() {
    if (!this.hasBall()) {
      return null;
    }
    const adr = this.ballJointInfo.qposAdr;
    const qpos = this.simulation.qpos;
    return [Number(qpos[adr]) || 0, Number(qpos[adr + 1]) || 0, Number(qpos[adr + 2]) || 0];
  }

  placeBallInFrontOfRobot({ distance = 0.24, lateralOffset = 0, heightOffset = 0.015 } = {}) {
    if (!this.hasBall()) {
      return false;
    }
    const info = this.ballJointInfo;
    const qpos = this.simulation.qpos;
    const qvel = this.simulation.qvel;
    const rx = Number(qpos[0]) || 0;
    const ry = Number(qpos[1]) || 0;
    const qw = Number(qpos[3]) || 1;
    const qx = Number(qpos[4]) || 0;
    const qy = Number(qpos[5]) || 0;
    const qz = Number(qpos[6]) || 0;
    const yaw = Math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz));
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const lim = info.arenaHalf - info.radius - 0.05;
    const clamp = (v) => Math.min(lim, Math.max(-lim, v));
    const bx = clamp(rx + cosY * distance - sinY * lateralOffset);
    const by = clamp(ry + sinY * distance + cosY * lateralOffset);
    const bz = info.radius + heightOffset;

    const adr = info.qposAdr;
    qpos[adr] = bx;
    qpos[adr + 1] = by;
    qpos[adr + 2] = bz;
    qpos[adr + 3] = 1;
    qpos[adr + 4] = 0;
    qpos[adr + 5] = 0;
    qpos[adr + 6] = 0;

    const dAdr = info.dofAdr;
    for (let i = 0; i < 6; i++) {
      qvel[dAdr + i] = 0;
    }
    this.simulation.forward();
    this.syncCachedSimState();
    this._lastRenderTime = 0;
    return true;
  }

  getRobotProjectedGravityZ() {
    if (!this.simulation?.qpos || this.simulation.qpos.length < 7) {
      return -1;
    }
    const qpos = this.simulation.qpos;
    this._gravQuat[0] = qpos[3];
    this._gravQuat[1] = qpos[4];
    this._gravQuat[2] = qpos[5];
    this._gravQuat[3] = qpos[6];
    normalizeQuat(this._gravQuat, this._gravQuat);
    quatApplyInv(this._gravQuat, this._gravWorld, this._gravLocal);
    return this._gravLocal[2];
  }

  /**
   * Queue several physics substeps of large wrench on the pelvis (AMP-only UI)
   * to knock the robot down for get-up / recovery testing.
   */
  queueKnockdownDisturbance() {
    if (!this.simulation || !this.model) {
      return;
    }
    const cryptoRandom = typeof window !== 'undefined' && window.crypto
      ? window.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296
      : Math.random();
    const theta = cryptoRandom * Math.PI * 2;
    this._knockdownDirX = Math.cos(theta);
    this._knockdownDirY = Math.sin(theta);
    this._knockdownSubstepsRemaining = 14;
  }

  /**
   * Floating-base pelvis id for wrenches (never world body 0).
   */
  resolvePelvisBodyId() {
    const map = this.bodyIdByName;
    if (map && Number.isInteger(map.pelvis) && map.pelvis > 0) {
      return map.pelvis;
    }
    if (map && Number.isInteger(map.base) && map.base > 0) {
      return map.base;
    }
    if (Number.isInteger(this.pelvis_body_id) && this.pelvis_body_id > 0) {
      return this.pelvis_body_id;
    }
    if (Number.isInteger(this.followBodyId) && this.followBodyId > 0) {
      return this.followBodyId;
    }
    return 1;
  }

  /**
   * Applies a horizontal-only force on the pelvis at its current body origin (world xpos).
   * Does not modify qpos — disturbance is purely physical (mj_applyFT).
   */
  applyPelvisKnockdownForceXYPlane(simXpos = null) {
    const bodyId = this.resolvePelvisBodyId();
    if (!Number.isInteger(bodyId) || bodyId < 1) {
      return;
    }
    const xp = simXpos || this.simulation.xpos;
    const idx = bodyId * 3;
    const px = xp[idx];
    const py = xp[idx + 1];
    const pz = xp[idx + 2];
    const fx = KNOCKDOWN_FORCE_XY_MAG * this._knockdownDirX;
    const fy = KNOCKDOWN_FORCE_XY_MAG * this._knockdownDirY;
    const fz = 0;
    this.simulation.applyForce(fx, fy, fz, 0, 0, 0, px, py, pz, bodyId);
  }

  readPolicyState() {
    const qpos = this.simulation.qpos;
    const qvel = this.simulation.qvel;

    // Initialize lazily based on numActions (which changes on policy load)
    if (!this._cachedPolicyState.jointPos || this._cachedPolicyState.jointPos.length !== this.numActions) {
      this._cachedPolicyState.jointPos = new Float32Array(this.numActions);
      this._cachedPolicyState.jointVel = new Float32Array(this.numActions);
    }

    const jointPos = this._cachedPolicyState.jointPos;
    const jointVel = this._cachedPolicyState.jointVel;
    for (let i = 0; i < this.numActions; i++) {
      const qposAdr = this.qpos_adr_policy[i];
      const qvelAdr = this.qvel_adr_policy[i];
      jointPos[i] = qpos[qposAdr];
      jointVel[i] = qvel[qvelAdr];
    }

    const rootPos = this._cachedPolicyState.rootPos;
    rootPos[0] = qpos[0];
    rootPos[1] = qpos[1];
    rootPos[2] = qpos[2];

    const rootQuat = this._cachedPolicyState.rootQuat;
    rootQuat[0] = qpos[3];
    rootQuat[1] = qpos[4];
    rootQuat[2] = qpos[5];
    rootQuat[3] = qpos[6];

    const rootAngVel = this._cachedPolicyState.rootAngVel;
    const sensordata = this.simulation.sensordata;
    if (this.obsAngVelSensorAdr >= 0 && sensordata && sensordata.length >= this.obsAngVelSensorAdr + 3) {
      rootAngVel[0] = sensordata[this.obsAngVelSensorAdr];
      rootAngVel[1] = sensordata[this.obsAngVelSensorAdr + 1];
      rootAngVel[2] = sensordata[this.obsAngVelSensorAdr + 2];
    } else {
      rootAngVel[0] = qvel[3];
      rootAngVel[1] = qvel[4];
      rootAngVel[2] = qvel[5];
    }

    const complianceEnabled = Boolean(this.params?.compliance_enabled);
    const rawThreshold = Number(this.params?.compliance_threshold);
    const complianceThreshold = Number.isFinite(rawThreshold) ? rawThreshold : 10.0;

    this._cachedPolicyState.complianceEnabled = complianceEnabled;
    this._cachedPolicyState.complianceThreshold = complianceThreshold;
    const cmdOverride = this.params.cmdOverride;
    if (cmdOverride && typeof cmdOverride.length === 'number' && cmdOverride.length >= 3) {
      this._cachedPolicyState.cmd = cmdOverride;
    } else {
      if (!Array.isArray(this._cachedPolicyState.cmd) || this._cachedPolicyState.cmd.length !== 3) {
        this._cachedPolicyState.cmd = [0.0, 0.0, 0.0];
      }
      this._cachedPolicyState.cmd[0] = this.params.cmdX;
      this._cachedPolicyState.cmd[1] = this.params.cmdY;
      this._cachedPolicyState.cmd[2] = this.params.cmdYaw;
    }

    return this._cachedPolicyState;
  }

  applyPolicyInitialState() {
    const initialState = this.policyInitialState;
    if (!initialState || !this.simulation || !this.qpos_adr_policy) {
      return;
    }

    // Bolt: Cache simulation arrays to avoid repeated Emscripten view allocations
    const simQpos = this.simulation.qpos;

    const rootPos = initialState.root_pos;
    if (Array.isArray(rootPos) && rootPos.length >= 3) {
      simQpos[0] = Number(rootPos[0]) || 0.0;
      simQpos[1] = Number(rootPos[1]) || 0.0;
      simQpos[2] = Number(rootPos[2]) || 0.0;
    }

    const rootQuat = initialState.root_quat;
    if (Array.isArray(rootQuat) && rootQuat.length >= 4) {
      simQpos[3] = Number(rootQuat[0]) || 1.0;
      simQpos[4] = Number(rootQuat[1]) || 0.0;
      simQpos[5] = Number(rootQuat[2]) || 0.0;
      simQpos[6] = Number(rootQuat[3]) || 0.0;
    }

    const jointPosArray = initialState.joint_pos_array;
    if (Array.isArray(jointPosArray) && jointPosArray.length === this.numActions) {
      for (let i = 0; i < this.numActions; i++) {
        simQpos[this.qpos_adr_policy[i]] = Number(jointPosArray[i]) || 0.0;
      }
    } else {
      const jointRules = initialState.joint_pos ?? {};
      for (let i = 0; i < this.numActions; i++) {
        const jointName = this.policyJointNames[i];
        for (const [pattern, value] of Object.entries(jointRules)) {
          const regex = new RegExp(`^${pattern}$`);
          if (regex.test(jointName)) {
            simQpos[this.qpos_adr_policy[i]] = Number(value) || 0.0;
          }
        }
      }
    }

    const simQvel = this.simulation.qvel;
    for (let i = 0; i < simQvel.length; i++) {
      simQvel[i] = 0.0;
    }
    this.simulation.forward();
  }

  resetSimulation() {
    if (!this.simulation) {
      return;
    }
    this.finishSingleStep(false);
    this._knockdownSubstepsRemaining = 0;
    this._policyGeneration++;
    this.params.paused = true;
    this.simulation.resetData();
    this.applyPolicyInitialState();
    this.simulation.forward();
    this.actionTarget = null;
    if (this.policyRunner) {
      const state = this.readPolicyState();
      this.policyRunner.reset(state);
      this.params.current_motion = 'default';
    }
    this.syncCachedSimState();
    this.followInitialized = false;
    this.params.paused = Boolean(this.onLearnStep);
  }

  render() {
    if (this._isDocumentHidden || !this.model || !this.data || !this.simulation) {
      return;
    }
    const now = performance.now();
    if (now - this._lastRenderTime < 30) {
      return;
    }
    this._lastRenderTime = now;

    this.updateCameraFollow();
    this.controls.update();
    this.updateCameraChase();

    // Bolt: Use traditional for loop over Arrays instead of Map iterators
    // to avoid allocating Iterator objects during high-frequency render loops.
    for (let b = 0; b < this.lastSimState.bodies.length; b++) {
      const cached = this.lastSimState.bodies[b];
      if (cached && this.bodies[b]) {
        this.bodies[b].position.copy(cached.position);
        this.bodies[b].quaternion.copy(cached.quaternion);
        this.bodies[b].updateWorldMatrix();
      }
    }

    const anchorBodyId = Number.isInteger(this.followBodyId)
      ? this.followBodyId
      : (Number.isInteger(this.pelvis_body_id) ? this.pelvis_body_id : 1);
    const anchorPos = this.bodies?.[anchorBodyId]?.position ?? this.lastSimState.bodies[anchorBodyId]?.position;
    if (anchorPos) {
      this.studioVisuals?.updateAnchor(anchorPos.x, anchorPos.z, this.reflectors);
    }

    for (let l = 0; l < this.lastSimState.lights.length; l++) {
      const cached = this.lastSimState.lights[l];
      if (cached && this.lights[l]) {
        this.lights[l].position.copy(cached.position);
        this._lightLookAt.copy(cached.direction).add(this.lights[l].position);
        this.lights[l].lookAt(this._lightLookAt);
      }
    }

    if (this.mujocoRoot && this.mujocoRoot.cylinders) {
      const numWraps = this.lastSimState.tendons.count;
      this.mujocoRoot.cylinders.count = numWraps;
      this.mujocoRoot.spheres.count = numWraps > 0 ? numWraps + 1 : 0;
      this.mujocoRoot.cylinders.instanceMatrix.needsUpdate = true;
      this.mujocoRoot.spheres.instanceMatrix.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
  }
}
