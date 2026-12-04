import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { DragStateManager } from '../utils/DragStateManager.js';
import { Reflector } from '../utils/Reflector.js';
import { REFLECTION_QUALITY_PRESETS } from '../reflectionQuality.js';
import { getSimulationThemeSettings, normalizeSimulationThemeName } from '../theme.js';
import { StudioVisualRig } from '../studioVisuals.js';
import { getPosition, getQuaternion, toMujocoPos } from '../mujocoUtils.js';
import {
  clearHostDemoContainer,
  disposeObject3D,
  disposeWebGLRenderer,
  prepareMujocoWorkingDirectory,
  unmountMujocoWorkingDirectory
} from '../hostDemoLifecycle.js';
import { composePlaygroundSceneXml } from './sceneComposer.js';
import { UNUSED_JOINT_VALUE } from './customObsEngine.js';
import { CustomPolicyRunner } from './customPolicyRunner.js';
import { eulerDegToQuat, quatToEulerDeg, threeToMujocoPos, threeToMujocoQuat } from './mathUtils.js';

const SCENE_XML_PATH = '__playground_scene__.xml';

function decodeCString(namesArray, addr) {
  if (!Number.isInteger(addr) || addr < 0 || addr >= namesArray.length) {
    return '';
  }
  let end = addr;
  while (end < namesArray.length && namesArray[end] !== 0) {
    end++;
  }
  return new TextDecoder('utf-8').decode(namesArray.subarray(addr, end));
}

function writeMemfsFile(mujoco, relativePath, data) {
  if (/(^|\/)\.\.(\/|$)/.test(relativePath) || relativePath.startsWith('/')) {
    throw new Error(`Unsafe MEMFS path rejected: ${relativePath}`);
  }
  const parts = relativePath.split('/').filter(Boolean);
  let dir = '/working';
  for (let i = 0; i < parts.length - 1; i++) {
    dir = `${dir}/${parts[i]}`;
    if (!mujoco.FS.analyzePath(dir).exists) {
      mujoco.FS.mkdir(dir);
    }
  }
  mujoco.FS.writeFile(`/working/${parts.join('/')}`, data);
}

function getMatTexRepeat(model, matId) {
  if (matId < 0) return { u: 1, v: 1 };
  const u = model.mat_texrepeat[matId * 2];
  const v = model.mat_texrepeat[(matId * 2) + 1];
  return {
    u: Number.isFinite(u) && u > 0 ? u : 1,
    v: Number.isFinite(v) && v > 0 ? v : 1
  };
}

function applyMatTexRepeatToPlaneGeometry(geometry, repeatU, repeatV) {
  const uv = geometry.attributes.uv;
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * repeatU, uv.getY(i) * repeatV);
  }
  uv.needsUpdate = true;
}

export class CustomPlaygroundEngine {
  constructor(mujoco, container, callbacks = {}) {
    this.mujoco = mujoco;
    this.container = container;
    this.callbacks = callbacks;

    prepareMujocoWorkingDirectory(mujoco);

    this.model = null;
    this.data = null;
    this.bodies = {};
    this.lights = {};
    this.bodyIdByName = new Map();
    this.jointNamesMJC = [];
    this.jointIdByName = new Map();
    this.robotJointIndexByName = new Map();
    this.allRobotJointQposAdr = [];
    this.allRobotJointQvelAdr = [];
    this.geomBodyId = null;
    this.obstacleBodyIds = new Set();
    this.robotBodyIds = new Set();
    this.robotRootBodyName = null;
    this.robotFreeJointQposAdr = -1;
    this.robotFreeJointQvelAdr = -1;

    this.policyRunner = null;
    this.sessionCache = new Map();
    this.activePolicyConfig = null;
    this.targetJointPos = null;
    this.kpPolicy = null;
    this.kdPolicy = null;
    this.effortLimitPolicy = null;
    this.ctrlMinPolicy = null;
    this.ctrlMaxPolicy = null;
    this.qposAdrPolicy = [];
    this.qvelAdrPolicy = [];
    this.ctrlAdrPolicy = [];
    this.numActions = 0;
    this.useMujocoPositionActuator = false;

    this.timestep = 0.005;
    this.decimation = 4;
    this.paused = true;
    this.alive = true;
    this.running = false;
    this.simTime = 0;
    this.stepCount = 0;
    this.simStepHz = 0;
    this.policyHz = 0;
    this.totalContacts = 0;
    this.robotObstacleContacts = 0;
    this._stepFrameCount = 0;
    this._stepLastTime = performance.now();
    this._lastRenderTime = 0;
    this._disposed = false;

    this.cmd = [0, 0, 0];
    this.followEnabled = true;
    this.followBodyId = null;
    this.followHeight = 0.5;
    this.followLerp = 0.08;
    this.followInitialized = false;
    this.followTarget = new THREE.Vector3();
    this.followTargetDesired = new THREE.Vector3();
    this.followDelta = new THREE.Vector3();

    this.selectedObstacleId = null;
    this.gizmoMode = 'translate'; // 'translate' | 'rotate' | 'scale' | 'off'

    this._cachedState = {
      jointPos: null,
      jointVel: null,
      allRobotJointPos: null,
      allRobotJointVel: null,
      robotJointIndexByName: this.robotJointIndexByName,
      rootPos: new Float32Array(3),
      rootQuat: new Float32Array([1, 0, 0, 0]),
      rootAngVel: new Float32Array(3),
      rootLinVel: new Float32Array(3),
      cmd: [0, 0, 0]
    };

    this.lastSimState = {
      bodies: [],
      lights: [],
      tendons: { count: 0, matrix: new THREE.Matrix4() }
    };

    this._dragForceVec = new THREE.Vector3();
    this._dragPointVec = new THREE.Vector3();
    this._mjForce = new Float64Array(3);
    this._mjTorque = new Float64Array(3);
    this._mjPoint = new Float64Array(3);
    this._lightLookAt = new THREE.Vector3();
    this.lightBaseIntensities = new Map();
    this.reflectors = [];
    this.visualThemeName = 'dark';
    this.currentVisualSettings = getSimulationThemeSettings('dark');
    this.renderScale = Math.min(window.devicePixelRatio || 1, 1.5);
    this.reflectionQuality = 2;
    this._isDocumentHidden = typeof document !== 'undefined' && Boolean(document.hidden);
    this._visibilityResumeResolve = null;
    if (typeof document !== 'undefined') {
      this._onVisibilityChangeBound = () => {
        const hidden = Boolean(document.hidden);
        this._isDocumentHidden = hidden;
        if (hidden) {
          this.simStepHz = 0;
          this.policyHz = 0;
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

    this._setupThree();
    this._loopPromise = this._mainLoop();
  }

  _getViewSize() {
    const rect = this.container?.getBoundingClientRect?.();
    if (rect && rect.width > 10 && rect.height > 10) {
      return { width: rect.width, height: rect.height };
    }
    const headerH = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-h'), 10) || 56;
    return { width: window.innerWidth, height: Math.max(240, window.innerHeight - headerH) };
  }

  _setupThree() {
    const { width, height } = this._getViewSize();
    this.scene = new THREE.Scene();
    this.scene.name = 'CustomPlaygroundScene';
    this.scene.background = new THREE.Color(...this.currentVisualSettings.backgroundRgb);

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 280);
    this.camera.position.set(2.4, 1.6, 2.4);
    this.scene.add(this.camera);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(this.renderScale);
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.currentVisualSettings.toneMappingExposure ?? 1.04;
    this.container.appendChild(this.renderer.domElement);

    this.studioVisuals = new StudioVisualRig(this.scene, this.renderer, this.camera);
    this.setVisualTheme(this.visualThemeName);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.45, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.update();

    this.dragStateManager = new DragStateManager(
      this.scene,
      this.renderer,
      this.camera,
      this.container,
      this.controls
    );
    const origDragStart = this.dragStateManager.start.bind(this.dragStateManager);
    this.dragStateManager.start = (x, y) => {
      if (this.paused || !this.running || this._isGizmoDragging || this.transformControls?.axis) {
        return;
      }
      origDragStart(x, y);
      if (this.dragStateManager.physicsObject && !this.robotBodyIds.has(this.dragStateManager.physicsObject.bodyID)) {
        this.dragStateManager.end();
      }
    };

    // TransformControls for interactive 3D obstacle editing
    this.transformControls = new TransformControls(this.camera, this.renderer.domElement);
    this.transformControls.setSize(0.75);
    this.transformControls.visible = false;
    this.transformControls.enabled = false;
    this.scene.add(this.transformControls);

    this._isGizmoDragging = false;
    this._onGizmoDragChanged = (event) => {
      this._isGizmoDragging = Boolean(event.value);
      this.controls.enabled = !event.value;
      if (this.dragStateManager) {
        this.dragStateManager.active = false;
      }
      if (!event.value && this.selectedObstacleId) {
        this._emitObstacleTransformFromGizmo(true);
      }
    };
    this._onGizmoObjectChange = () => {
      if (this.selectedObstacleId && this._isGizmoDragging) {
        this._emitObstacleTransformFromGizmo(false);
      }
    };
    this.transformControls.addEventListener('dragging-changed', this._onGizmoDragChanged);
    this.transformControls.addEventListener('objectChange', this._onGizmoObjectChange);

    this._raycaster = new THREE.Raycaster();
    this._pointerDownPos = { x: 0, y: 0 };
    this._onCanvasPointerDown = (e) => {
      this._pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    this._onCanvasClick = (e) => {
      if (this._isGizmoDragging) return;
      const dist = Math.hypot(e.clientX - this._pointerDownPos.x, e.clientY - this._pointerDownPos.y);
      if (dist > 5) return;
      this._handleCanvasPick(e.clientX, e.clientY);
    };
    this.renderer.domElement.addEventListener('pointerdown', this._onCanvasPointerDown);
    this.renderer.domElement.addEventListener('click', this._onCanvasClick);

    this._onWindowResizeBound = this.onWindowResize.bind(this);
    window.addEventListener('resize', this._onWindowResizeBound);

    this.renderer.setAnimationLoop(this.render.bind(this));
  }

  _handleCanvasPick(clientX, clientY) {
    if (!this.renderer || !this.camera) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this._raycaster.setFromCamera(mouse, this.camera);
    const obstacleGroups = [];
    for (const [name, bodyId] of this.bodyIdByName.entries()) {
      if (name.startsWith('pg_obs_') && this.bodies[bodyId]) {
        obstacleGroups.push(this.bodies[bodyId]);
      }
    }
    if (obstacleGroups.length === 0) return;
    const hits = this._raycaster.intersectObjects(obstacleGroups, true);
    if (hits.length > 0) {
      let cur = hits[0].object;
      while (cur && (!cur.name || !cur.name.startsWith('pg_obs_'))) {
        cur = cur.parent;
      }
      if (cur?.name?.startsWith('pg_obs_')) {
        const obsId = cur.name.slice('pg_obs_'.length);
        this.selectObstacle(obsId);
        this.callbacks.onObstacleSelect?.(obsId);
      }
    }
  }

  selectObstacle(obstacleId) {
    this.selectedObstacleId = obstacleId || null;
    this._attachGizmoToSelectedObstacle();
  }

  setGizmoMode(mode) {
    this.gizmoMode = mode || 'translate';
    if (this.gizmoMode === 'off') {
      this.transformControls.detach();
      this.transformControls.visible = false;
      this.transformControls.enabled = false;
    } else {
      this.transformControls.setMode(this.gizmoMode);
      this._attachGizmoToSelectedObstacle();
    }
  }

  _attachGizmoToSelectedObstacle() {
    if (!this.transformControls) return;
    if (!this.selectedObstacleId || this.gizmoMode === 'off') {
      this.transformControls.detach();
      this.transformControls.visible = false;
      this.transformControls.enabled = false;
      return;
    }
    const bodyId = this.bodyIdByName.get(`pg_obs_${this.selectedObstacleId}`);
    const obj = bodyId !== undefined ? this.bodies[bodyId] : null;
    if (!obj) {
      this.transformControls.detach();
      this.transformControls.visible = false;
      this.transformControls.enabled = false;
      return;
    }
    this.transformControls.setMode(this.gizmoMode);
    this.transformControls.attach(obj);
    this.transformControls.visible = true;
    this.transformControls.enabled = true;
  }

  _emitObstacleTransformFromGizmo(commit) {
    if (!this.selectedObstacleId) return;
    const bodyId = this.bodyIdByName.get(`pg_obs_${this.selectedObstacleId}`);
    const obj = bodyId !== undefined ? this.bodies[bodyId] : null;
    if (!obj) return;

    const mjPos = threeToMujocoPos([obj.position.x, obj.position.y, obj.position.z]);
    const mjQuat = threeToMujocoQuat([obj.quaternion.x, obj.quaternion.y, obj.quaternion.z, obj.quaternion.w]);
    const rotDeg = quatToEulerDeg(mjQuat).map((v) => Number(v.toFixed(1)));
    const scale = [obj.scale.x, obj.scale.z, obj.scale.y];
    if (commit && this.gizmoMode === 'scale') {
      obj.scale.set(1, 1, 1);
    }

    // Live-sync static body position/orientation directly in MuJoCo for instant feedback
    if (this.model && this.data && bodyId < this.model.nbody) {
      const hasFreeJoint = this.model.body_jntnum?.[bodyId] > 0;
      if (!hasFreeJoint) {
        this.model.body_pos[bodyId * 3 + 0] = mjPos[0];
        this.model.body_pos[bodyId * 3 + 1] = mjPos[1];
        this.model.body_pos[bodyId * 3 + 2] = mjPos[2];
        this.model.body_quat[bodyId * 4 + 0] = mjQuat[0];
        this.model.body_quat[bodyId * 4 + 1] = mjQuat[1];
        this.model.body_quat[bodyId * 4 + 2] = mjQuat[2];
        this.model.body_quat[bodyId * 4 + 3] = mjQuat[3];
        this.mujoco.mj_forward(this.model, this.data);
        this._snapshotBodiesToRenderCache();
      }
    }

    this.callbacks.onObstacleTransform?.({
      id: this.selectedObstacleId,
      position: mjPos.map((v) => Number(v.toFixed(3))),
      rotationDeg: rotDeg,
      scaleFactor: scale,
      commit
    });
  }

  setVisualTheme(name) {
    this.visualThemeName = normalizeSimulationThemeName(name);
    this.currentVisualSettings = getSimulationThemeSettings(this.visualThemeName);
    if (!this.scene) return;

    const anchorBodyId = Number.isInteger(this.followBodyId) ? this.followBodyId : 1;
    const anchorPos = this.lastSimState?.bodies?.[anchorBodyId]?.position ?? this.bodies?.[anchorBodyId]?.position;

    if (this.studioVisuals) {
      this.studioVisuals.applyTheme(this.visualThemeName, {
        bodies: this.bodies,
        obstacleBodyIds: this.obstacleBodyIds,
        robotBodyIds: this.robotBodyIds,
        lights: this.lights,
        reflectors: this.reflectors,
        isPlayground: true,
        anchorX: anchorPos?.x ?? 0,
        anchorZ: anchorPos?.z ?? 0,
      });
    } else if (this.scene.background) {
      this.scene.background.setRGB(...this.currentVisualSettings.backgroundRgb);
    }

    this._lastRenderTime = 0;
  }

  onWindowResize() {
    if (!this.renderer || !this.camera) return;
    const { width, height } = this._getViewSize();
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.renderScale);
    this.renderer.setSize(width, height);
    this._lastRenderTime = 0;
    this.render();
  }

  setRenderScale(scale) {
    this.renderScale = Math.max(0.5, Math.min(2.0, Number(scale) || 1.5));
    this.onWindowResize();
  }

  setCommand(vx, vy, yawRate) {
    this.cmd[0] = Number(vx) || 0;
    this.cmd[1] = Number(vy) || 0;
    this.cmd[2] = Number(yawRate) || 0;
  }

  /**
   * Write uploaded robot & scene binary files into MuJoCo MEMFS and compile/load scene.
   */
  async loadScene({
    robotFiles,
    sceneMeshFiles,
    robotAnalysis,
    robotOptions,
    simConfig,
    obstacles
  }) {
    // Wait for any in-flight ONNX inference before touching MuJoCo model/data
    while (this.policyRunner?.isInferencing) {
      await new Promise((r) => setTimeout(r, 10));
    }

    // Write robot assets under /working/custom_robot/
    if (robotFiles instanceof Map) {
      for (const [relPath, bytes] of robotFiles.entries()) {
        writeMemfsFile(this.mujoco, `custom_robot/${relPath}`, bytes);
      }
    }
    // Write custom scene meshes under /working/custom_scene/
    if (sceneMeshFiles instanceof Map) {
      for (const [relPath, bytes] of sceneMeshFiles.entries()) {
        writeMemfsFile(this.mujoco, `custom_scene/${relPath}`, bytes);
      }
    }

    const xmlText = composePlaygroundSceneXml({
      robotAnalysis,
      robotOptions,
      simConfig,
      obstacles,
      sceneMeshPrefix: 'custom_scene'
    });
    this.robotRootBodyName = robotAnalysis?.rootLinkName ?? null;
    writeMemfsFile(this.mujoco, SCENE_XML_PATH, xmlText);

    this._loadCompiledXml(SCENE_XML_PATH);
    this.timestep = this.model.opt.timestep;
    this.decimation = Math.max(1, Number(simConfig?.decimation) || Math.round(0.02 / this.timestep));
    this.followEnabled = simConfig?.cameraFollow !== false;
    this.simTime = 0;
    this.stepCount = 0;
    this._frameCameraOnRobot();
    this._attachGizmoToSelectedObstacle();
    return {
      xmlText,
      jointNames: this.jointNamesMJC.slice(),
      nbody: this.model.nbody,
      nu: this.model.nu
    };
  }

  /**
   * Synchronize obstacles into live MuJoCo physics & Three.js scene.
   * Uses fast in-place body_pos/body_quat mutation when only static transforms changed,
   * and state-preserving XML recompile when obstacles are added, deleted, or structurally modified.
   */
  async syncObstacles({
    robotAnalysis,
    robotOptions,
    simConfig,
    obstacles,
    sceneMeshFiles,
    structuralChange = true
  }) {
    if (!this.model || !this.data) {
      return this.loadScene({
        robotFiles: null,
        sceneMeshFiles,
        robotAnalysis,
        robotOptions,
        simConfig,
        obstacles
      });
    }

    if (!structuralChange) {
      let allFastUpdated = true;
      const freeType = this.mujoco.mjtJoint.mjJNT_FREE.value;
      for (const obs of obstacles) {
        const bodyId = this.bodyIdByName.get(`pg_obs_${obs.id}`);
        if (bodyId === undefined) {
          allFastUpdated = false;
          break;
        }
        const mjQuat = eulerDegToQuat(...obs.rotationDeg);
        if (this.model.body_jntnum?.[bodyId] > 0) {
          const jId = this.jointIdByName.get(`pg_obs_fj_${obs.id}`);
          if (jId === undefined || this.model.jnt_type[jId] !== freeType) {
            allFastUpdated = false;
            break;
          }
          const qa = this.model.jnt_qposadr[jId];
          const va = this.model.jnt_dofadr[jId];
          this.data.qpos[qa + 0] = obs.position[0];
          this.data.qpos[qa + 1] = obs.position[1];
          this.data.qpos[qa + 2] = obs.position[2];
          this.data.qpos[qa + 3] = mjQuat[0];
          this.data.qpos[qa + 4] = mjQuat[1];
          this.data.qpos[qa + 5] = mjQuat[2];
          this.data.qpos[qa + 6] = mjQuat[3];
          for (let k = 0; k < 6; k++) this.data.qvel[va + k] = 0;
        } else {
          this.model.body_pos[bodyId * 3 + 0] = obs.position[0];
          this.model.body_pos[bodyId * 3 + 1] = obs.position[1];
          this.model.body_pos[bodyId * 3 + 2] = obs.position[2];
          this.model.body_quat[bodyId * 4 + 0] = mjQuat[0];
          this.model.body_quat[bodyId * 4 + 1] = mjQuat[1];
          this.model.body_quat[bodyId * 4 + 2] = mjQuat[2];
          this.model.body_quat[bodyId * 4 + 3] = mjQuat[3];
        }
      }
      if (allFastUpdated) {
        this.mujoco.mj_forward(this.model, this.data);
        this._snapshotBodiesToRenderCache();
        this._attachGizmoToSelectedObstacle();
        return { fastPath: true };
      }
    }

    const wasPaused = this.paused;
    this.paused = true;
    while (this.policyRunner?.isInferencing) {
      await new Promise((r) => setTimeout(r, 10));
    }

    // Snapshot live simulation qpos/qvel by joint name (preserving robot + existing dynamic obstacles)
    const savedJointState = this._snapshotAllJoints();
    const savedTime = this.simTime;
    const savedSteps = this.stepCount;

    if (sceneMeshFiles instanceof Map) {
      for (const [relPath, bytes] of sceneMeshFiles.entries()) {
        writeMemfsFile(this.mujoco, `custom_scene/${relPath}`, bytes);
      }
    }

    const xmlText = composePlaygroundSceneXml({
      robotAnalysis,
      robotOptions,
      simConfig,
      obstacles,
      sceneMeshPrefix: 'custom_scene'
    });
    this.robotRootBodyName = robotAnalysis?.rootLinkName ?? null;
    writeMemfsFile(this.mujoco, SCENE_XML_PATH, xmlText);

    this._loadCompiledXml(SCENE_XML_PATH);
    this._restoreAllJoints(savedJointState);
    if (this.activePolicyConfig) {
      this._bindPolicyJointMappings(this.activePolicyConfig);
    }
    this.mujoco.mj_forward(this.model, this.data);
    this._snapshotBodiesToRenderCache();
    this.simTime = savedTime;
    this.stepCount = savedSteps;
    this.timestep = this.model.opt.timestep;
    this.decimation = Math.max(1, Number(simConfig?.decimation) || Math.round(0.02 / this.timestep));
    this._attachGizmoToSelectedObstacle();
    this.paused = wasPaused;
    return { fastPath: false };
  }

  _snapshotAllJoints() {
    const map = new Map();
    if (!this.model || !this.data) return map;
    const namesArray = new Uint8Array(this.model.names);
    const qpos = this.data.qpos;
    const qvel = this.data.qvel;
    for (let j = 0; j < this.model.njnt; j++) {
      const name = decodeCString(namesArray, this.model.name_jntadr[j]);
      if (!name) continue;
      const type = this.model.jnt_type[j];
      const qAdr = this.model.jnt_qposadr[j];
      const vAdr = this.model.jnt_dofadr[j];
      if (type === this.mujoco.mjtJoint.mjJNT_FREE.value) {
        map.set(name, {
          qpos: Array.from(qpos.subarray(qAdr, qAdr + 7)),
          qvel: Array.from(qvel.subarray(vAdr, vAdr + 6))
        });
      } else if (type === this.mujoco.mjtJoint.mjJNT_BALL.value) {
        map.set(name, {
          qpos: Array.from(qpos.subarray(qAdr, qAdr + 4)),
          qvel: Array.from(qvel.subarray(vAdr, vAdr + 3))
        });
      } else {
        map.set(name, {
          qpos: [qpos[qAdr]],
          qvel: [qvel[vAdr]]
        });
      }
    }
    return map;
  }

  _restoreAllJoints(savedMap) {
    if (!this.model || !this.data || !savedMap) return;
    const namesArray = new Uint8Array(this.model.names);
    const qpos = this.data.qpos;
    const qvel = this.data.qvel;
    for (let j = 0; j < this.model.njnt; j++) {
      const name = decodeCString(namesArray, this.model.name_jntadr[j]);
      const entry = name ? savedMap.get(name) : null;
      if (!entry) continue;
      const qAdr = this.model.jnt_qposadr[j];
      const vAdr = this.model.jnt_dofadr[j];
      for (let k = 0; k < entry.qpos.length; k++) qpos[qAdr + k] = entry.qpos[k];
      for (let k = 0; k < entry.qvel.length; k++) qvel[vAdr + k] = entry.qvel[k];
    }
  }

  _loadCompiledXml(xmlFilename) {
    this.transformControls?.detach();
    if (this.transformControls) {
      this.transformControls.visible = false;
      this.transformControls.enabled = false;
    }

    const previousRoot = this.scene.getObjectByName('MuJoCo Root');
    if (previousRoot) {
      this.scene.remove(previousRoot);
      disposeObject3D(previousRoot);
    }
    for (const reflector of this.reflectors ?? []) {
      reflector.dispose?.();
    }
    this.reflectors = [];

    if (this.data) {
      this.data.delete();
      this.data = null;
    }
    if (this.model) {
      this.model.delete();
      this.model = null;
    }

    let model;
    try {
      model = this.mujoco.MjModel.loadFromXML(`/working/${xmlFilename}`);
    } catch (err) {
      let msg = err?.message || String(err);
      if ((!msg || typeof err === 'number') && typeof this.mujoco.getExceptionMessage === 'function') {
        const ptr = typeof err === 'number' ? err : err?.excPtr;
        if (typeof ptr === 'number') {
          try {
            const decoded = this.mujoco.getExceptionMessage(ptr);
            msg = Array.isArray(decoded) ? decoded.join(': ') : String(decoded);
          } catch {
            // keep fallback message
          }
        }
      }
      throw new Error(`MuJoCo failed to compile scene XML: ${msg}`, { cause: err });
    }

    const data = new this.mujoco.MjData(model);
    this.mujoco.mj_forward(model, data);
    this.model = model;
    this.data = data;

    this._buildThreeSceneFromModel();
    this._indexModelNames();
    this._snapshotBodiesToRenderCache();
    this.setVisualTheme(this.visualThemeName);
  }

  _indexModelNames() {
    const namesArray = new Uint8Array(this.model.names);
    this.jointNamesMJC = [];
    this.jointIdByName.clear();
    this.robotJointIndexByName.clear();
    this.allRobotJointQposAdr = [];
    this.allRobotJointQvelAdr = [];
    this.robotFreeJointQposAdr = -1;
    this.robotFreeJointQvelAdr = -1;
    const freeType = this.mujoco.mjtJoint.mjJNT_FREE.value;
    const ballType = this.mujoco.mjtJoint.mjJNT_BALL.value;
    const freeCandidates = [];
    const articulatedJointBodyIds = [];

    for (let j = 0; j < this.model.njnt; j++) {
      const name = decodeCString(namesArray, this.model.name_jntadr[j]);
      this.jointNamesMJC.push(name);
      if (name) this.jointIdByName.set(name, j);
      const jType = this.model.jnt_type[j];
      if (jType === freeType && !name.startsWith('pg_obs_fj_')) {
        const bodyId = this.model.jnt_bodyid[j];
        const bodyName = decodeCString(namesArray, this.model.name_bodyadr[bodyId]);
        freeCandidates.push({
          bodyId,
          bodyName,
          qposAdr: this.model.jnt_qposadr[j],
          dofAdr: this.model.jnt_dofadr[j]
        });
      } else if (
        name
        && !name.startsWith('pg_obs_fj_')
        && jType !== freeType
        && jType !== ballType
      ) {
        this.robotJointIndexByName.set(name, this.allRobotJointQposAdr.length);
        this.allRobotJointQposAdr.push(this.model.jnt_qposadr[j]);
        this.allRobotJointQvelAdr.push(this.model.jnt_dofadr[j]);
        articulatedJointBodyIds.push(this.model.jnt_bodyid[j]);
      }
    }

    let chosenFree = null;
    if (freeCandidates.length === 1) {
      chosenFree = freeCandidates[0];
    } else if (freeCandidates.length > 1) {
      if (this.robotRootBodyName) {
        chosenFree = freeCandidates.find((c) => c.bodyName === this.robotRootBodyName) ?? null;
      }
      if (!chosenFree) {
        const candidateBodyIds = new Set(freeCandidates.map((c) => c.bodyId));
        const subtreeCounts = new Map(freeCandidates.map((c) => [c.bodyId, 0]));
        const parentIds = this.model.body_parentid;
        for (const jointBodyId of articulatedJointBodyIds) {
          let cur = jointBodyId;
          while (cur > 0) {
            if (candidateBodyIds.has(cur)) {
              subtreeCounts.set(cur, (subtreeCounts.get(cur) ?? 0) + 1);
              break;
            }
            const next = parentIds[cur];
            if (next === cur) break;
            cur = next;
          }
        }
        let bestCount = -1;
        for (const candidate of freeCandidates) {
          const count = subtreeCounts.get(candidate.bodyId) ?? 0;
          if (count > bestCount) {
            bestCount = count;
            chosenFree = candidate;
          }
        }
      }
    }

    if (chosenFree) {
      this.robotFreeJointQposAdr = chosenFree.qposAdr;
      this.robotFreeJointQvelAdr = chosenFree.dofAdr;
    }

    this.obstacleBodyIds.clear();
    this.robotBodyIds.clear();
    this.followBodyId = chosenFree ? chosenFree.bodyId : null;

    let heuristicFollowBodyId = null;
    let matchedRootBodyId = null;
    for (let b = 1; b < this.model.nbody; b++) {
      const name = decodeCString(namesArray, this.model.name_bodyadr[b]);
      if (name.startsWith('pg_obs_')) {
        this.obstacleBodyIds.add(b);
      } else {
        this.robotBodyIds.add(b);
        if (this.robotRootBodyName && name === this.robotRootBodyName && matchedRootBodyId === null) {
          matchedRootBodyId = b;
        }
        if (name === 'pelvis' || name === 'base' || name === 'trunk' || name === 'torso' || name === 'trunk_base') {
          heuristicFollowBodyId = b;
        } else if (heuristicFollowBodyId === null) {
          heuristicFollowBodyId = b;
        }
      }
    }
    if (this.followBodyId === null) {
      this.followBodyId = matchedRootBodyId ?? heuristicFollowBodyId;
    }
  }

  _buildThreeSceneFromModel() {
    const model = this.model;
    const mujoco = this.mujoco;
    const namesArray = new Uint8Array(model.names);

    const mujocoRoot = new THREE.Group();
    mujocoRoot.name = 'MuJoCo Root';
    this.scene.add(mujocoRoot);

    const bodies = {};
    const meshes = {};
    const lights = {};
    this.bodyIdByName.clear();

    for (let g = 0; g < model.ngeom; g++) {
      if (!(model.geom_group[g] < 3)) continue;
      const b = model.geom_bodyid[g];
      const type = model.geom_type[g];
      const size = [
        model.geom_size[g * 3 + 0],
        model.geom_size[g * 3 + 1],
        model.geom_size[g * 3 + 2]
      ];

      if (!(b in bodies)) {
        bodies[b] = new THREE.Group();
        const bName = decodeCString(namesArray, model.name_bodyadr[b]) || `body_${b}`;
        bodies[b].name = bName;
        bodies[b].bodyID = b;
        this.bodyIdByName.set(bName, b);
      }

      let meshName = '';
      let geometry;
      if (type === mujoco.mjtGeom.mjGEOM_PLANE.value) {
        geometry = null;
      } else if (type === mujoco.mjtGeom.mjGEOM_SPHERE.value) {
        geometry = new THREE.SphereGeometry(size[0], 24, 16);
      } else if (type === mujoco.mjtGeom.mjGEOM_CAPSULE.value) {
        geometry = new THREE.CapsuleGeometry(size[0], size[1] * 2.0, 12, 20);
      } else if (type === mujoco.mjtGeom.mjGEOM_ELLIPSOID.value) {
        geometry = new THREE.SphereGeometry(1, 20, 16);
      } else if (type === mujoco.mjtGeom.mjGEOM_CYLINDER.value) {
        geometry = new THREE.CylinderGeometry(size[0], size[0], size[1] * 2.0, 24);
      } else if (type === mujoco.mjtGeom.mjGEOM_BOX.value) {
        geometry = new THREE.BoxGeometry(size[0] * 2.0, size[2] * 2.0, size[1] * 2.0);
      } else if (type === mujoco.mjtGeom.mjGEOM_MESH.value) {
        const meshID = model.geom_dataid[g];
        if (model.name_meshadr && meshID >= 0 && meshID < model.name_meshadr.length) {
          meshName = decodeCString(namesArray, model.name_meshadr[meshID]);
        }
        if (!(meshID in meshes)) {
          geometry = new THREE.BufferGeometry();
          const vStart = model.mesh_vertadr[meshID] * 3;
          const vCount = model.mesh_vertnum[meshID] * 3;
          const vertexBuffer = new Float32Array(model.mesh_vert.subarray(vStart, vStart + vCount));
          for (let v = 0; v < vertexBuffer.length; v += 3) {
            const temp = vertexBuffer[v + 1];
            vertexBuffer[v + 1] = vertexBuffer[v + 2];
            vertexBuffer[v + 2] = -temp;
          }

          const triStart = model.mesh_faceadr[meshID] * 3;
          const triCount = model.mesh_facenum[meshID] * 3;
          const triBuffer = model.mesh_face.subarray(triStart, triStart + triCount);
          const IndexArray = model.mesh_vertnum[meshID] > 65535 ? Uint32Array : Uint16Array;
          geometry.setIndex(new THREE.BufferAttribute(new IndexArray(triBuffer), 1));
          geometry.setAttribute('position', new THREE.BufferAttribute(vertexBuffer, 3));

          const normalStart = model.mesh_normaladr ? model.mesh_normaladr[meshID] * 3 : vStart;
          const normalCount = model.mesh_normalnum ? model.mesh_normalnum[meshID] * 3 : vCount;
          if (
            normalStart >= 0
            && normalCount === vCount
            && model.mesh_normal
            && normalStart + vCount <= model.mesh_normal.length
          ) {
            const normalBuffer = new Float32Array(model.mesh_normal.subarray(normalStart, normalStart + vCount));
            for (let v = 0; v < normalBuffer.length; v += 3) {
              const temp = normalBuffer[v + 1];
              normalBuffer[v + 1] = normalBuffer[v + 2];
              normalBuffer[v + 2] = -temp;
            }
            geometry.setAttribute('normal', new THREE.BufferAttribute(normalBuffer, 3));
          } else {
            geometry.computeVertexNormals();
          }

          const texAdr = model.mesh_texcoordadr ? model.mesh_texcoordadr[meshID] : -1;
          const uvStart = texAdr * 2;
          const uvCount = model.mesh_vertnum[meshID] * 2;
          if (texAdr >= 0 && model.mesh_texcoord && uvStart + uvCount <= model.mesh_texcoord.length) {
            const uvBuffer = new Float32Array(model.mesh_texcoord.subarray(uvStart, uvStart + uvCount));
            geometry.setAttribute('uv', new THREE.BufferAttribute(uvBuffer, 2));
          }
          meshes[meshID] = geometry;
        } else {
          geometry = meshes[meshID];
        }
      } else {
        geometry = new THREE.SphereGeometry(Math.max(0.01, size[0] * 0.5));
      }

      let texture = undefined;
      let color = [
        model.geom_rgba[g * 4 + 0],
        model.geom_rgba[g * 4 + 1],
        model.geom_rgba[g * 4 + 2],
        model.geom_rgba[g * 4 + 3]
      ];
      const matId = model.geom_matid[g];
      if (matId !== -1) {
        color = [
          model.mat_rgba[matId * 4 + 0],
          model.mat_rgba[matId * 4 + 1],
          model.mat_rgba[matId * 4 + 2],
          model.mat_rgba[matId * 4 + 3]
        ];
        const mjNTEXROLE = 10;
        const mjTEXROLE_RGB = 1;
        const texId = model.mat_texid[(matId * mjNTEXROLE) + mjTEXROLE_RGB];
        if (texId !== -1) {
          const width = model.tex_width[texId];
          const height = model.tex_height[texId];
          const offset = model.tex_adr[texId];
          const channels = model.tex_nchannel[texId];
          const texData = model.tex_data;
          const rgbaArray = new Uint8Array(width * height * 4);
          for (let p = 0; p < width * height; p++) {
            rgbaArray[p * 4 + 0] = texData[offset + p * channels + 0];
            rgbaArray[p * 4 + 1] = channels > 1 ? texData[offset + p * channels + 1] : rgbaArray[p * 4 + 0];
            rgbaArray[p * 4 + 2] = channels > 2 ? texData[offset + p * channels + 2] : rgbaArray[p * 4 + 0];
            rgbaArray[p * 4 + 3] = channels > 3 ? texData[offset + p * channels + 3] : 255;
          }
          texture = new THREE.DataTexture(rgbaArray, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
          const { u: repeatU, v: repeatV } = getMatTexRepeat(model, matId);
          texture.repeat.set(repeatU, repeatV);
          texture.wrapS = THREE.RepeatWrapping;
          texture.wrapT = THREE.RepeatWrapping;
          texture.needsUpdate = true;
        }
      }

      const alpha = color[3] <= 1 ? color[3] : color[3] / 255;
      let mesh;
      if (type === mujoco.mjtGeom.mjGEOM_PLANE.value) {
        const preset = REFLECTION_QUALITY_PRESETS[this.reflectionQuality] ?? REFLECTION_QUALITY_PRESETS[2];
        const planeGeo = new THREE.PlaneGeometry(100, 100);
        if (texture) {
          const { u: repeatU, v: repeatV } = getMatTexRepeat(model, matId);
          applyMatTexRepeatToPlaneGeometry(planeGeo, repeatU, repeatV);
          texture.repeat.set(1, 1);
        }
        mesh = new Reflector(planeGeo, {
          clipBias: 0.003,
          texture,
          textureWidth: preset.size,
          textureHeight: preset.size,
          multisample: preset.multisample
        });
        this.reflectors.push(mesh);
        mesh.rotateX(-Math.PI / 2);
        mesh.material.depthWrite = false;
        mesh.renderOrder = -1;
      } else {
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(color[0], color[1], color[2]),
          transparent: alpha < 1.0,
          opacity: alpha,
          metalness: 0.25,
          roughness: 0.55,
          ...(texture ? { map: texture } : {})
        });
        mesh = new THREE.Mesh(geometry, mat);
        mesh.userData.__origRgba = [color[0], color[1], color[2], alpha];
        mesh.userData.__origVisible = true;
        if (meshName) {
          mesh.userData.__meshName = meshName;
        }
      }

      mesh.castShadow = type !== mujoco.mjtGeom.mjGEOM_PLANE.value;
      mesh.receiveShadow = true;
      mesh.bodyID = b;
      bodies[b].add(mesh);
      getPosition(model.geom_pos, g, mesh.position);
      if (type !== mujoco.mjtGeom.mjGEOM_PLANE.value) {
        getQuaternion(model.geom_quat, g, mesh.quaternion);
      }
      if (type === mujoco.mjtGeom.mjGEOM_ELLIPSOID.value) {
        mesh.scale.set(size[0], size[2], size[1]);
      }
    }

    for (let l = 0; l < model.nlight; l++) {
      let light = new THREE.DirectionalLight();
      if (model.light_type[l] === 0) light = new THREE.SpotLight();
      else if (model.light_type[l] === 2) light = new THREE.PointLight();
      else if (model.light_type[l] === 3) light = new THREE.HemisphereLight();
      if (model.light_diffuse && model.light_diffuse.length >= (l + 1) * 3) {
        const r = model.light_diffuse[l * 3 + 0];
        const g = model.light_diffuse[l * 3 + 1];
        const b = model.light_diffuse[l * 3 + 2];
        const max = Math.max(r, g, b);
        if (max > 0) {
          light.color.setRGB(r / max, g / max, b / max);
          light.intensity = max;
        }
      }
      light.castShadow = model.light_castshadow ? model.light_castshadow[l] !== 0 : true;
      light.shadow.mapSize.width = 2048;
      light.shadow.mapSize.height = 2048;
      light.shadow.camera.near = 0.1;
      light.shadow.camera.far = 30;
      (bodies[0] ?? mujocoRoot).add(light);
      lights[l] = light;
    }

    for (let b = 0; b < model.nbody; b++) {
      if (b === 0 || !bodies[0]) {
        if (!bodies[b]) {
          bodies[b] = new THREE.Group();
          const bName = decodeCString(namesArray, model.name_bodyadr[b]) || `body_${b}`;
          bodies[b].name = bName;
          bodies[b].bodyID = b;
          this.bodyIdByName.set(bName, b);
        }
        mujocoRoot.add(bodies[b]);
      } else if (bodies[b]) {
        bodies[0].add(bodies[b]);
      } else {
        bodies[b] = new THREE.Group();
        const bName = decodeCString(namesArray, model.name_bodyadr[b]) || `body_${b}`;
        bodies[b].name = bName;
        bodies[b].bodyID = b;
        this.bodyIdByName.set(bName, b);
        bodies[0].add(bodies[b]);
      }
    }

    this.mujocoRoot = mujocoRoot;
    this.bodies = bodies;
    this.lights = lights;
    this.lightBaseIntensities = new Map(
      Object.entries(lights).map(([idx, l]) => [Number(idx), l.intensity ?? 1])
    );
  }

  _frameCameraOnRobot() {
    if (!this.model || !this.data || !this.followBodyId) return;
    const b = this.followBodyId;
    const xp = this.data.xpos;
    const xip = this.data.xipos;
    const x = xp[b * 3 + 0] || 0;
    const y = xp[b * 3 + 1] || 0;
    const z = Math.max(xp[b * 3 + 2] || 0, xip?.[b * 3 + 2] || 0) || 0.5;
    const threePos = new THREE.Vector3(x, Math.max(0.15, z * 0.65), -y);
    this.followHeight = threePos.y;
    this.controls.target.copy(threePos);
    const dist = Math.max(1.2, z * 3.0);
    this.camera.position.set(threePos.x + dist * 0.72, threePos.y + dist * 0.45, threePos.z + dist * 0.72);
    this.followInitialized = false;
    this.controls.update();
  }

  _bindPolicyJointMappings(policyConfig) {
    const model = this.model;
    const mujoco = this.mujoco;
    const mappings = policyConfig.jointMappings ?? [];
    const jointTransmission = mujoco.mjtTrn.mjTRN_JOINT.value;

    const actuatorByJointId = new Map();
    for (let i = 0; i < model.nu; i++) {
      if (model.actuator_trntype[i] === jointTransmission) {
        actuatorByJointId.set(model.actuator_trnid[2 * i], i);
      }
    }

    this.numActions = mappings.length;
    this.qposAdrPolicy = [];
    this.qvelAdrPolicy = [];
    this.ctrlAdrPolicy = [];
    this.kpPolicy = new Float32Array(this.numActions);
    this.kdPolicy = new Float32Array(this.numActions);
    this.effortLimitPolicy = new Float32Array(this.numActions);
    this.ctrlMinPolicy = new Float32Array(this.numActions);
    this.ctrlMaxPolicy = new Float32Array(this.numActions);

    for (let i = 0; i < mappings.length; i++) {
      const m = mappings[i];
      if (m.robotJointName === UNUSED_JOINT_VALUE) {
        this.qposAdrPolicy.push(-1);
        this.qvelAdrPolicy.push(-1);
        this.ctrlAdrPolicy.push(-1);
        this.kpPolicy[i] = 0;
        this.kdPolicy[i] = 0;
        this.effortLimitPolicy[i] = 0;
        this.ctrlMinPolicy[i] = -Infinity;
        this.ctrlMaxPolicy[i] = Infinity;
        continue;
      }
      const jntIdx = this.jointIdByName.get(m.robotJointName);
      if (jntIdx === undefined) {
        throw new Error(`Robot joint "${m.robotJointName}" not found in compiled MuJoCo model`);
      }
      const actIdx = actuatorByJointId.get(jntIdx);
      if (actIdx === undefined) {
        throw new Error(`No MuJoCo actuator mapped to joint "${m.robotJointName}"`);
      }
      this.qposAdrPolicy.push(model.jnt_qposadr[jntIdx]);
      this.qvelAdrPolicy.push(model.jnt_dofadr[jntIdx]);
      this.ctrlAdrPolicy.push(actIdx);

      this.kpPolicy[i] = Number(m.kp) || 0;
      this.kdPolicy[i] = Number(m.kd) || 0;
      this.effortLimitPolicy[i] = Number.isFinite(Number(m.effortLimit)) && Number(m.effortLimit) > 0
        ? Number(m.effortLimit)
        : Infinity;

      let min = -Infinity;
      let max = Infinity;
      if (model.actuator_ctrlrange && model.actuator_ctrlrange.length >= (actIdx + 1) * 2) {
        const rMin = model.actuator_ctrlrange[actIdx * 2];
        const rMax = model.actuator_ctrlrange[actIdx * 2 + 1];
        if (Number.isFinite(rMin) && Number.isFinite(rMax) && rMin < rMax) {
          min = rMin;
          max = rMax;
        }
      }
      this.ctrlMinPolicy[i] = min;
      this.ctrlMaxPolicy[i] = max;
    }

    this.useMujocoPositionActuator = Boolean(policyConfig.useMujocoPositionActuator);
  }

  applyInitialPose(policyConfig, robotOptions = {}) {
    if (!this.model || !this.data) return;
    this.mujoco.mj_resetData(this.model, this.data);
    const qpos = this.data.qpos;
    const qvel = this.data.qvel;

    // Set root freejoint pose if robot has a floating freejoint (ignoring obstacle freejoints)
    if (this.robotFreeJointQposAdr >= 0 && this.robotFreeJointQposAdr + 7 <= this.model.nq) {
      const qa = this.robotFreeJointQposAdr;
      const rp = robotOptions.rootPos ?? [0, 0, 0.78];
      qpos[qa + 0] = Number(rp[0]) || 0;
      qpos[qa + 1] = Number(rp[1]) || 0;
      qpos[qa + 2] = Number(rp[2]) || 0;
      qpos[qa + 3] = 1;
      qpos[qa + 4] = 0;
      qpos[qa + 5] = 0;
      qpos[qa + 6] = 0;
    }

    for (let i = 0; i < this.numActions; i++) {
      const qa = this.qposAdrPolicy[i];
      if (qa >= 0) {
        qpos[qa] = Number(policyConfig.jointMappings[i]?.defaultPos) || 0;
      }
    }
    qvel.fill(0);
    this.mujoco.mj_forward(this.model, this.data);
    this._snapshotBodiesToRenderCache();
  }

  /**
   * Load or hot-switch a policy on the live simulation.
   */
  async activatePolicy({
    policyConfig,
    onnxInfo,
    onnxBytes,
    resetPose = false,
    robotOptions = {}
  }) {
    while (this.policyRunner?.isInferencing) {
      await new Promise((r) => setTimeout(r, 10));
    }

    const prevActions = this.policyRunner?.lastClippedAction
      ? new Float32Array(this.policyRunner.lastClippedAction)
      : null;

    if (this.policyRunner) {
      await this.policyRunner.release();
      this.policyRunner = null;
    }

    this.activePolicyConfig = policyConfig;
    this._bindPolicyJointMappings(policyConfig);

    if (resetPose) {
      this.applyInitialPose(policyConfig, robotOptions);
      this.simTime = 0;
      this.stepCount = 0;
    }

    const cacheKey = `${policyConfig.id}:${onnxBytes.byteLength}:${policyConfig.onnxFileName}`;
    const runner = new CustomPolicyRunner(policyConfig, onnxInfo);
    await runner.init(onnxBytes, this.sessionCache, cacheKey);

    const state = this.readPolicyState();
    const keepLastAction = !resetPose && policyConfig.switchResetRule === 'keep_last_action';
    runner.reset(state, {
      keepLastAction,
      previousActions: keepLastAction ? prevActions : null
    });

    this.policyRunner = runner;
    this.targetJointPos = runner.targetJointPos;
    this.running = true;
    return true;
  }

  triggerPhase() {
    this.policyRunner?.triggerPhase?.();
  }

  resetSimulation(robotOptions = {}) {
    if (!this.model || !this.data || !this.activePolicyConfig) return;
    const wasPaused = this.paused;
    this.paused = true;
    this.applyInitialPose(this.activePolicyConfig, robotOptions);
    this.targetJointPos = null;
    this.simTime = 0;
    this.stepCount = 0;
    if (this.policyRunner) {
      this.policyRunner.reset(this.readPolicyState(), { keepLastAction: false });
      this.targetJointPos = this.policyRunner.targetJointPos;
    }
    this.paused = wasPaused;
  }

  readPolicyState() {
    if (!this.data) return this._cachedState;
    const qpos = this.data.qpos;
    const qvel = this.data.qvel;

    if (!this._cachedState.jointPos || this._cachedState.jointPos.length !== this.numActions) {
      this._cachedState.jointPos = new Float32Array(this.numActions);
      this._cachedState.jointVel = new Float32Array(this.numActions);
    }

    const jp = this._cachedState.jointPos;
    const jv = this._cachedState.jointVel;
    for (let i = 0; i < this.numActions; i++) {
      const qa = this.qposAdrPolicy[i];
      const va = this.qvelAdrPolicy[i];
      jp[i] = qa >= 0 ? qpos[qa] : 0;
      jv[i] = va >= 0 ? qvel[va] : 0;
    }

    const totalRobotJoints = this.allRobotJointQposAdr.length;
    if (!this._cachedState.allRobotJointPos || this._cachedState.allRobotJointPos.length !== totalRobotJoints) {
      this._cachedState.allRobotJointPos = new Float32Array(totalRobotJoints);
      this._cachedState.allRobotJointVel = new Float32Array(totalRobotJoints);
    }
    const allPos = this._cachedState.allRobotJointPos;
    const allVel = this._cachedState.allRobotJointVel;
    for (let i = 0; i < totalRobotJoints; i++) {
      allPos[i] = qpos[this.allRobotJointQposAdr[i]];
      allVel[i] = qvel[this.allRobotJointQvelAdr[i]];
    }
    this._cachedState.robotJointIndexByName = this.robotJointIndexByName;

    const hasFree = this.robotFreeJointQposAdr >= 0 && this.robotFreeJointQvelAdr >= 0;
    if (hasFree) {
      const qa = this.robotFreeJointQposAdr;
      const va = this.robotFreeJointQvelAdr;
      this._cachedState.rootPos[0] = qpos[qa + 0];
      this._cachedState.rootPos[1] = qpos[qa + 1];
      this._cachedState.rootPos[2] = qpos[qa + 2];
      this._cachedState.rootQuat[0] = qpos[qa + 3];
      this._cachedState.rootQuat[1] = qpos[qa + 4];
      this._cachedState.rootQuat[2] = qpos[qa + 5];
      this._cachedState.rootQuat[3] = qpos[qa + 6];
      this._cachedState.rootLinVel[0] = qvel[va + 0];
      this._cachedState.rootLinVel[1] = qvel[va + 1];
      this._cachedState.rootLinVel[2] = qvel[va + 2];
      this._cachedState.rootAngVel[0] = qvel[va + 3];
      this._cachedState.rootAngVel[1] = qvel[va + 4];
      this._cachedState.rootAngVel[2] = qvel[va + 5];
    } else if (this.followBodyId !== null) {
      const b = this.followBodyId;
      this._cachedState.rootPos[0] = this.data.xpos[b * 3 + 0];
      this._cachedState.rootPos[1] = this.data.xpos[b * 3 + 1];
      this._cachedState.rootPos[2] = this.data.xpos[b * 3 + 2];
      this._cachedState.rootQuat[0] = this.data.xquat[b * 4 + 0];
      this._cachedState.rootQuat[1] = this.data.xquat[b * 4 + 1];
      this._cachedState.rootQuat[2] = this.data.xquat[b * 4 + 2];
      this._cachedState.rootQuat[3] = this.data.xquat[b * 4 + 3];
      this._cachedState.rootLinVel.fill(0);
      this._cachedState.rootAngVel.fill(0);
    }

    this._cachedState.cmd[0] = this.cmd[0];
    this._cachedState.cmd[1] = this.cmd[1];
    this._cachedState.cmd[2] = this.cmd[2];
    return this._cachedState;
  }

  _applyControlSubstep() {
    const qpos = this.data.qpos;
    const qvel = this.data.qvel;
    const ctrl = this.data.ctrl;
    const targets = this.targetJointPos;

    if (this.useMujocoPositionActuator) {
      for (let i = 0; i < this.numActions; i++) {
        const adr = this.ctrlAdrPolicy[i];
        if (adr < 0) continue;
        let val = targets ? targets[i] : 0;
        const min = this.ctrlMinPolicy[i];
        const max = this.ctrlMaxPolicy[i];
        if (min < max) val = Math.min(Math.max(val, min), max);
        ctrl[adr] = val;
      }
      return;
    }

    for (let i = 0; i < this.numActions; i++) {
      const qAdr = this.qposAdrPolicy[i];
      const vAdr = this.qvelAdrPolicy[i];
      const cAdr = this.ctrlAdrPolicy[i];
      if (qAdr < 0 || vAdr < 0 || cAdr < 0) continue;
      const qTarget = targets ? targets[i] : 0;
      let torque = this.kpPolicy[i] * (qTarget - qpos[qAdr]) - this.kdPolicy[i] * qvel[vAdr];
      const eff = this.effortLimitPolicy[i];
      if (Number.isFinite(eff)) {
        torque = Math.max(-eff, Math.min(eff, torque));
      }
      const min = this.ctrlMinPolicy[i];
      const max = this.ctrlMaxPolicy[i];
      if (min < max) {
        torque = Math.min(Math.max(torque, min), max);
      }
      ctrl[cAdr] = torque;
    }
  }

  _applyMouseDragForce() {
    const dragged = this.dragStateManager?.physicsObject;
    if (!dragged || !dragged.bodyID || this._isGizmoDragging) return;
    const bodyID = dragged.bodyID;
    const bodyGroup = this.bodies[bodyID];
    if (bodyGroup) {
      getPosition(this.data.xpos, bodyID, bodyGroup.position);
      getQuaternion(this.data.xquat, bodyID, bodyGroup.quaternion);
    }
    this.mujocoRoot?.updateWorldMatrix(true, true);
    this.dragStateManager.update();
    const force = toMujocoPos(
      this._dragForceVec
        .copy(this.dragStateManager.currentWorld)
        .sub(this.dragStateManager.worldHit)
        .multiplyScalar(60.0)
    );
    const mag = Math.hypot(force.x, force.y, force.z);
    if (mag > 40.0) {
      const s = 40.0 / mag;
      force.x *= s; force.y *= s; force.z *= s;
    }
    this._dragPointVec.copy(this.dragStateManager.worldHit);
    const point = toMujocoPos(this._dragPointVec);
    this._mjForce[0] = force.x;
    this._mjForce[1] = force.y;
    this._mjForce[2] = force.z;
    this._mjPoint[0] = point.x;
    this._mjPoint[1] = point.y;
    this._mjPoint[2] = point.z;
    this.mujoco.mj_applyFT(
      this.model,
      this.data,
      this._mjForce,
      this._mjTorque,
      this._mjPoint,
      bodyID,
      this.data.qfrc_applied
    );
  }

  _updateContactStats() {
    const ncon = this.data?.ncon ?? 0;
    this.totalContacts = ncon;
    let robotObs = 0;
    if (ncon > 0 && this.obstacleBodyIds.size > 0) {
      const geomBody = this.model.geom_bodyid;
      for (let i = 0; i < ncon; i++) {
        const c = this.data.contact.get(i);
        const b1 = geomBody[c.geom1];
        const b2 = geomBody[c.geom2];
        c.delete?.();
        if (
          (this.robotBodyIds.has(b1) && this.obstacleBodyIds.has(b2))
          || (this.robotBodyIds.has(b2) && this.obstacleBodyIds.has(b1))
        ) {
          robotObs += 1;
        }
      }
    }
    this.robotObstacleContacts = robotObs;
  }

  _snapshotBodiesToRenderCache() {
    if (!this.model || !this.data) return;
    const xpos = this.data.xpos;
    const xquat = this.data.xquat;
    for (let b = 0; b < this.model.nbody; b++) {
      if (!this.bodies[b]) continue;
      if (!this.lastSimState.bodies[b]) {
        this.lastSimState.bodies[b] = {
          position: new THREE.Vector3(),
          quaternion: new THREE.Quaternion()
        };
      }
      getPosition(xpos, b, this.lastSimState.bodies[b].position);
      getQuaternion(xquat, b, this.lastSimState.bodies[b].quaternion);
    }

    const lpos = this.data.light_xpos;
    const ldir = this.data.light_xdir;
    for (let l = 0; l < this.model.nlight; l++) {
      if (!this.lights[l]) continue;
      if (!this.lastSimState.lights[l]) {
        this.lastSimState.lights[l] = {
          position: new THREE.Vector3(),
          direction: new THREE.Vector3()
        };
      }
      getPosition(lpos, l, this.lastSimState.lights[l].position);
      getPosition(ldir, l, this.lastSimState.lights[l].direction);
    }
  }

  async stepOnce() {
    if (!this.model || !this.data || !this.policyRunner) return false;
    const controlDt = this.timestep * this.decimation;
    const state = this.readPolicyState();
    this.targetJointPos = await this.policyRunner.step(state, controlDt);

    for (let sub = 0; sub < this.decimation; sub++) {
      if (!this.alive || !this.model || !this.data) break;
      this._applyControlSubstep();
      this.data.qfrc_applied.fill(0);
      this._applyMouseDragForce();
      this.mujoco.mj_step(this.model, this.data);
    }

    // Check numerical stability
    const qpos = this.data.qpos;
    for (let i = 0; i < Math.min(7, qpos.length); i++) {
      if (!Number.isFinite(qpos[i])) {
        this.paused = true;
        throw new Error('Simulation diverged (NaN/Inf in state). Check PD gains, timestep, or root height.');
      }
    }

    this.simTime += controlDt;
    this.stepCount += 1;
    this._updateContactStats();
    this._snapshotBodiesToRenderCache();
    return true;
  }

  async _mainLoop() {
    while (this.alive) {
      if (this._isDocumentHidden) {
        this.simStepHz = 0;
        this.policyHz = 0;
        this._stepFrameCount = 0;
        const { promise, resolve } = Promise.withResolvers();
        this._visibilityResumeResolve = resolve;
        await promise;
        this._visibilityResumeResolve = null;
        this._stepLastTime = performance.now();
        continue;
      }
      const start = performance.now();
      if (!this.paused && this.running && this.model && this.data && this.policyRunner) {
        try {
          await this.stepOnce();
          this._stepFrameCount += 1;
          const now = performance.now();
          const dtMs = now - this._stepLastTime;
          if (dtMs >= 500) {
            this.policyHz = (this._stepFrameCount * 1000) / dtMs;
            this.simStepHz = this.policyHz * this.decimation;
            this._stepFrameCount = 0;
            this._stepLastTime = now;
          }
        } catch (err) {
          this.paused = true;
          this.callbacks.onRuntimeError?.(err?.message || String(err));
        }
      } else {
        this.simStepHz = 0;
        this.policyHz = 0;
        this._stepFrameCount = 0;
        this._stepLastTime = performance.now();
      }
      const elapsed = (performance.now() - start) / 1000;
      const targetDt = this.timestep * this.decimation;
      const sleepMs = Math.max(2, (targetDt - elapsed) * 1000);
      await new Promise((r) => setTimeout(r, sleepMs));
    }
  }

  getTelemetrySnapshot() {
    const qpos = this.data?.qpos;
    const obsBodyPositions = {};
    for (const bodyId of this.obstacleBodyIds) {
      const name = decodeCString(new Uint8Array(this.model.names), this.model.name_bodyadr[bodyId]);
      if (name && this.data?.xpos) {
        obsBodyPositions[name] = [
          this.data.xpos[bodyId * 3 + 0],
          this.data.xpos[bodyId * 3 + 1],
          this.data.xpos[bodyId * 3 + 2]
        ];
      }
    }
    let rootPos = [0, 0, 0];
    let rootQuat = [1, 0, 0, 0];
    if (this.robotFreeJointQposAdr >= 0 && qpos && qpos.length >= this.robotFreeJointQposAdr + 7) {
      const qa = this.robotFreeJointQposAdr;
      rootPos = [qpos[qa + 0], qpos[qa + 1], qpos[qa + 2]];
      rootQuat = [qpos[qa + 3], qpos[qa + 4], qpos[qa + 5], qpos[qa + 6]];
    } else if (this.followBodyId !== null && this.data?.xpos && this.data?.xquat) {
      const b = this.followBodyId;
      rootPos = [this.data.xpos[b * 3 + 0], this.data.xpos[b * 3 + 1], this.data.xpos[b * 3 + 2]];
      rootQuat = [
        this.data.xquat[b * 4 + 0],
        this.data.xquat[b * 4 + 1],
        this.data.xquat[b * 4 + 2],
        this.data.xquat[b * 4 + 3]
      ];
    }
    return {
      simTime: this.simTime,
      stepCount: this.stepCount,
      policyHz: this.policyHz,
      simStepHz: this.simStepHz,
      totalContacts: this.totalContacts,
      robotObstacleContacts: this.robotObstacleContacts,
      rootPos,
      rootQuat,
      obsBodyPositions
    };
  }

  _updateCameraFollow() {
    if (!this.followEnabled || this.followBodyId === null || this._isGizmoDragging) return;
    const cached = this.lastSimState.bodies[this.followBodyId];
    if (!cached) return;
    this.followTargetDesired.set(cached.position.x, this.followHeight, cached.position.z);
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

  render() {
    if (this._isDocumentHidden || !this.renderer || !this.scene || !this.camera) return;
    const now = performance.now();
    if (now - this._lastRenderTime < 28) return;
    this._lastRenderTime = now;

    this._updateCameraFollow();
    this.controls?.update();

    for (let b = 0; b < this.lastSimState.bodies.length; b++) {
      const cached = this.lastSimState.bodies[b];
      const grp = this.bodies[b];
      if (!cached || !grp) continue;
      // Avoid fighting active gizmo transform
      if (this._isGizmoDragging && grp.name === `pg_obs_${this.selectedObstacleId}`) continue;
      grp.position.copy(cached.position);
      grp.quaternion.copy(cached.quaternion);
      grp.updateWorldMatrix();
    }

    const anchorBodyId = Number.isInteger(this.followBodyId) ? this.followBodyId : 1;
    const anchorPos = this.bodies?.[anchorBodyId]?.position ?? this.lastSimState.bodies[anchorBodyId]?.position;
    if (anchorPos) {
      this.studioVisuals?.updateAnchor(anchorPos.x, anchorPos.z, this.reflectors);
    }

    for (let l = 0; l < this.lastSimState.lights.length; l++) {
      const cached = this.lastSimState.lights[l];
      const light = this.lights[l];
      if (!cached || !light) continue;
      light.position.copy(cached.position);
      this._lightLookAt.copy(cached.direction).add(light.position);
      light.lookAt(this._lightLookAt);
    }

    this.renderer.render(this.scene, this.camera);
  }

  async dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.alive = false;
    this.paused = true;
    this.running = false;
    if (this._visibilityResumeResolve) {
      const resolve = this._visibilityResumeResolve;
      this._visibilityResumeResolve = null;
      resolve();
    }
    if (this._onVisibilityChangeBound && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChangeBound);
      this._onVisibilityChangeBound = null;
    }

    while (this.policyRunner?.isInferencing) {
      await new Promise((r) => setTimeout(r, 10));
    }
    await this.policyRunner?.release?.();
    this.policyRunner = null;

    for (const session of this.sessionCache.values()) {
      if (typeof session?.release === 'function') {
        try {
          await session.release();
        } catch {
          // ignore
        }
      }
    }
    this.sessionCache.clear();

    if (this.transformControls) {
      this.transformControls.removeEventListener('dragging-changed', this._onGizmoDragChanged);
      this.transformControls.removeEventListener('objectChange', this._onGizmoObjectChange);
      this.transformControls.detach();
      this.transformControls.dispose?.();
      this.transformControls = null;
    }

    this.renderer?.domElement?.removeEventListener('pointerdown', this._onCanvasPointerDown);
    this.renderer?.domElement?.removeEventListener('click', this._onCanvasClick);
    if (this._onWindowResizeBound) {
      window.removeEventListener('resize', this._onWindowResizeBound);
    }

    this.dragStateManager?.dispose?.();
    this.dragStateManager = null;

    if (this.data) {
      this.data.delete();
      this.data = null;
    }
    if (this.model) {
      this.model.delete();
      this.model = null;
    }

    for (const reflector of this.reflectors ?? []) {
      reflector.dispose?.();
    }
    this.reflectors = [];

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
    this.controls = null;
  }
}
