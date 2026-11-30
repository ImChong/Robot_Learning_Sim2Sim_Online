import * as THREE from 'three';
import {
  quatMultiply,
  quatInverse,
  yawComponent,
  linspaceRows,
  slerpMany
} from './utils/math.js';

function clampIndex(idx, length) {
  if (idx < 0) {
    return 0;
  }
  if (idx >= length) {
    return length - 1;
  }
  return idx;
}

function toFloat32Rows(rows) {
  if (!Array.isArray(rows)) {
    return null;
  }
  // Bolt: Avoid array.map() and Float32Array.from() allocations in hot path
  const result = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    result[i] = new Float32Array(rows[i]);
  }
  return result;
}

function normalizeMotionClip(clip) {
  if (!clip || typeof clip !== 'object') {
    return null;
  }
  const jointPosRaw = toFloat32Rows(clip.joint_pos ?? clip.jointPos);
  const rootPos = toFloat32Rows(clip.root_pos ?? clip.rootPos);
  const rootQuat = toFloat32Rows(clip.root_quat ?? clip.rootQuat);
  if (!jointPosRaw || !rootPos || !rootQuat) {
    return null;
  }
  return { jointPos: jointPosRaw, rootPos, rootQuat };
}

export class TrackingHelper {
  constructor(config) {
    this.transitionSteps = config.transition_steps ?? 100;
    this.datasetJointNames = config.dataset_joint_names ?? [];
    this.policyJointNames = config.policy_joint_names ?? [];
    this.motions = {};
    this.motionMeta = {};
    this.motionCatalog = Array.isArray(config.motion_catalog) ? config.motion_catalog.slice() : [];
    this.motionBaseUrl = config.motion_base_url ?? null;
    this._loadingMotions = new Map();
    this.nJoints = this.policyJointNames.length;
    this.transitionLen = 0;
    this.motionLen = 0;

    this.mapDatasetToPolicy = this._buildDatasetToPolicyMap();
    const configMotionMeta = (config.motion_meta && typeof config.motion_meta === 'object')
      ? config.motion_meta
      : {};

    for (const [name, clip] of Object.entries(config.motions ?? {})) {
      const normalized = normalizeMotionClip(clip);
      if (!normalized) {
        console.warn('TrackingHelper: invalid motion clip', name);
        continue;
      }
      normalized.jointPos = normalized.jointPos.map((row) => this._mapDatasetJointPosToPolicy(row));
      this.motions[name] = normalized;
      const meta = configMotionMeta[name];
      this.motionMeta[name] = {
        complianceSuitable: typeof meta?.compliance_suitable === 'boolean' ? meta.compliance_suitable : true
      };
    }

    if (!this.motions.default) {
      throw new Error('TrackingHelper requires a "default" motion');
    }

    this.refJointPos = [];
    this.refRootQuat = [];
    this.refRootPos = [];
    this.refIdx = 0;
    this.refLen = 0;
    this.currentName = 'default';
    this.currentDone = true;
  }

  availableMotions() {
    const names = new Set(Object.keys(this.motions));
    for (const entry of this.motionCatalog) {
      if (entry?.name) {
        names.add(entry.name);
      }
    }
    return [...names].sort();
  }

  isComplianceSuitable(name) {
    if (name === 'default') {
      return true;
    }
    const catalogEntry = this.motionCatalog.find((entry) => entry?.name === name);
    if (catalogEntry && typeof catalogEntry.complianceSuitable === 'boolean') {
      return catalogEntry.complianceSuitable;
    }
    return this.motionMeta[name]?.complianceSuitable ?? true;
  }

  async ensureMotionLoaded(name) {
    if (!name || this.motions[name]) {
      return Boolean(name && this.motions[name]);
    }
    if (this._loadingMotions.has(name)) {
      return this._loadingMotions.get(name);
    }
    const entry = this.motionCatalog.find((item) => item?.name === name);
    if (!entry?.file || !this.motionBaseUrl) {
      return false;
    }
    const loadPromise = (async () => {
      const clipUrl = new URL(entry.file, this.motionBaseUrl).toString();
      const response = await fetch(clipUrl, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) {
        throw new Error(`Failed to load motion clip from ${clipUrl}: ${response.status}`);
      }
      const clip = await response.json();
      const normalized = normalizeMotionClip(clip);
      if (!normalized) {
        throw new Error(`TrackingHelper: invalid motion clip "${name}"`);
      }
      normalized.jointPos = normalized.jointPos.map((row) => this._mapDatasetJointPosToPolicy(row));
      this.motions[name] = normalized;
      if (typeof entry.complianceSuitable === 'boolean') {
        this.motionMeta[name] = { complianceSuitable: entry.complianceSuitable };
      }
      return true;
    })();
    this._loadingMotions.set(name, loadPromise);
    try {
      return await loadPromise;
    } finally {
      this._loadingMotions.delete(name);
    }
  }


  addMotions(motions, options = {}) {
    const added = [];
    const skipped = [];
    const invalid = [];
    const allowOverwrite = !!options.overwrite;
    const motionMetaInput = (options.motion_meta && typeof options.motion_meta === 'object')
      ? options.motion_meta
      : null;

    if (!motions || typeof motions !== 'object') {
      return { added, skipped, invalid };
    }

    for (const [name, clip] of Object.entries(motions)) {
      if (!name) {
        invalid.push(name);
        continue;
      }
      if (!allowOverwrite && this.motions[name]) {
        skipped.push(name);
        continue;
      }
      const normalized = normalizeMotionClip(clip);
      if (!normalized) {
        invalid.push(name);
        continue;
      }
      normalized.jointPos = normalized.jointPos.map((row) => this._mapDatasetJointPosToPolicy(row));
      this.motions[name] = normalized;
      const meta = motionMetaInput?.[name];
      this.motionMeta[name] = {
        complianceSuitable: typeof meta?.compliance_suitable === 'boolean' ? meta.compliance_suitable : false
      };
      added.push(name);
    }

    return { added, skipped, invalid };
  }

  reset(state) {
    this.currentDone = true;
    this.refIdx = 0;
    this.refLen = 0;
    this.transitionLen = 0;
    this.motionLen = 0;
    this.refJointPos = [];
    this.refRootQuat = [];
    this.refRootPos = [];
    this.currentName = 'default';
    this.requestMotion('default', state);
  }

  requestMotion(name, state) {
    if (!this.motions[name]) {
      return false;
    }
    if ((this.currentName === 'default' && this.currentDone) || name === 'default') {
      this._startMotionFromCurrent(name, state);
      return true;
    }
    return false;
  }

  isReady() {
    return this.refLen > 0;
  }

  playbackState() {
    const clampedIdx = Math.max(0, Math.min(this.refIdx, Math.max(this.refLen - 1, 0)));
    const transitionLen = this.transitionLen ?? 0;
    const motionLen = this.motionLen ?? 0;
    const inTransition = transitionLen > 0 && clampedIdx < transitionLen;
    return {
      available: this.refLen > 0,
      currentName: this.currentName,
      currentDone: this.currentDone,
      refIdx: clampedIdx,
      refLen: this.refLen,
      transitionLen,
      motionLen,
      inTransition,
      isDefault: this.currentName === 'default'
    };
  }

  advance() {
    if (this.refLen === 0) {
      return;
    }
    if (this.refIdx < this.refLen - 1) {
      this.refIdx += 1;
      if (this.refIdx === this.refLen - 1) {
        this.currentDone = true;
      }
    }
  }

  getFrame(index) {
    const clamped = clampIndex(index, this.refLen);
    return {
      jointPos: this.refJointPos[clamped],
      rootQuat: this.refRootQuat[clamped],
      rootPos: this.refRootPos[clamped]
    };
  }

  _readCurrentState(state) {
    if (state) {
      return {
        jointPos: Array.from(state.jointPos),
        rootPos: Array.from(state.rootPos),
        rootQuat: Array.from(state.rootQuat)
      };
    }

    const defaultMotion = this.motions['default'];
    const fallbackPos = defaultMotion?.rootPos?.[0] ?? new Float32Array([0.0, 0.0, 0.78]);
    const fallbackQuat = defaultMotion?.rootQuat?.[0] ?? [1.0, 0.0, 0.0, 0.0];
    const fallbackJoint = defaultMotion?.jointPos?.[0] ?? new Float32Array(this.nJoints);

    return {
      jointPos: Array.from(fallbackJoint),
      rootPos: Array.from(fallbackPos),
      rootQuat: Array.from(fallbackQuat)
    };
  }

  _alignMotionToCurrent(motion, curr) {
    const p0 = new THREE.Vector3(...motion.rootPos[0]);
    const pc = new THREE.Vector3(...curr.rootPos);

    const q0 = yawComponent(motion.rootQuat[0]);
    const qc = yawComponent(curr.rootQuat);
    const q0Inv = quatInverse(q0);
    const qDeltaWxyz = quatMultiply(qc, q0Inv);
    const qDelta = new THREE.Quaternion(qDeltaWxyz[1], qDeltaWxyz[2], qDeltaWxyz[3], qDeltaWxyz[0]);

    // Bolt: Replaced .map() with for-loops and Float32Array.from() with new Float32Array() to reduce GC overhead
    const jointPos = new Array(motion.jointPos.length);
    for (let i = 0; i < motion.jointPos.length; i++) {
      jointPos[i] = new Float32Array(motion.jointPos[i]);
    }

    const offset = new THREE.Vector3(pc.x, pc.y, p0.z);

    const rootPos = new Array(motion.rootPos.length);
    for (let i = 0; i < motion.rootPos.length; i++) {
      const row = motion.rootPos[i];
      const pos = new THREE.Vector3(...row);
      pos.sub(p0).applyQuaternion(qDelta).add(offset);
      rootPos[i] = new Float32Array([pos.x, pos.y, pos.z]);
    }

    const rootQuat = new Array(motion.rootQuat.length);
    for (let i = 0; i < motion.rootQuat.length; i++) {
      const row = motion.rootQuat[i];
      const q = new THREE.Quaternion(row[1], row[2], row[3], row[0]);
      const aligned = qDelta.clone().multiply(q);
      rootQuat[i] = new Float32Array([aligned.w, aligned.x, aligned.y, aligned.z]);
    }

    return { jointPos, rootQuat, rootPos };
  }

  _buildTransition(curr, firstFrame) {
    const steps = Math.max(0, Math.floor(this.transitionSteps));
    if (steps === 0) {
      return {
        jointPos: [],
        rootQuat: [],
        rootPos: []
      };
    }

    const jointPos = linspaceRows(curr.jointPos, firstFrame.jointPos[0], steps);
    const rootPos = linspaceRows(curr.rootPos, firstFrame.rootPos[0], steps);
    const rootQuat = slerpMany(curr.rootQuat, firstFrame.rootQuat[0], steps);

    return { jointPos, rootPos, rootQuat };
  }

  _startMotionFromCurrent(name, state) {
    const curr = this._readCurrentState(state);
    const motion = this.motions[name];
    const aligned = this._alignMotionToCurrent(motion, curr);
    const firstFrame = {
      jointPos: aligned.jointPos,
      rootQuat: aligned.rootQuat,
      rootPos: aligned.rootPos
    };

    const transition = this._buildTransition(curr, firstFrame);

    this.refJointPos = [...transition.jointPos, ...aligned.jointPos];
    this.refRootQuat = [...transition.rootQuat, ...aligned.rootQuat];
    this.refRootPos = [...transition.rootPos, ...aligned.rootPos];

    this.transitionLen = transition.jointPos.length;
    this.motionLen = aligned.jointPos.length;
    this.refIdx = 0;
    this.refLen = this.refJointPos.length;
    this.currentName = name;
    this.currentDone = this.refLen <= 1;
  }

  _buildDatasetToPolicyMap() {
    if (!this.datasetJointNames.length || !this.policyJointNames.length) {
      throw new Error('TrackingHelper requires dataset_joint_names and policy_joint_names');
    }
    const datasetIndex = new Map();
    for (let i = 0; i < this.datasetJointNames.length; i++) {
      datasetIndex.set(this.datasetJointNames[i], i);
    }
    return this.policyJointNames.map((name) => {
      if (!datasetIndex.has(name)) {
        throw new Error(`TrackingHelper: joint "${name}" missing in dataset_joint_names`);
      }
      return datasetIndex.get(name);
    });
  }

  _mapDatasetJointPosToPolicy(jointPos) {
    const out = new Float32Array(this.policyJointNames.length);
    for (let i = 0; i < this.mapDatasetToPolicy.length; i++) {
      const datasetIdx = this.mapDatasetToPolicy[i];
      out[i] = jointPos[datasetIdx] ?? 0.0;
    }
    return out;
  }
}
