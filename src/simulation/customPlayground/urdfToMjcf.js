import {
  formatNum,
  formatVec,
  normalizeQuatWxyz,
  parseVec,
  quatMul,
  quatRotateVec,
  rpyToQuat
} from './mathUtils.js';
import {
  cloneElement,
  createElement,
  findChild,
  findChildren,
  parseXmlDocument,
  serializeXml,
  walkElements
} from './xmlLite.js';

const SUPPORTED_MESH_EXTS = new Set(['stl', 'obj', 'msh']);
const UNSUPPORTED_MESH_EXTS = new Set(['dae', 'glb', 'gltf', 'fbx', 'ply', '3ds', 'step', 'stp']);
const SUPPORTED_TEXTURE_EXTS = new Set(['png']);

export function getExtension(path) {
  const base = (path ?? '').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function getDirname(path) {
  const idx = (path ?? '').lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

export function joinRelativePath(baseDir, relPath) {
  const cleaned = String(relPath ?? '').replace(/\\/g, '/').trim();
  const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const relParts = cleaned.split('/').filter(Boolean);
  const stack = cleaned.startsWith('/') ? [] : baseParts.slice();
  for (const part of relParts) {
    if (part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

/**
 * Normalize raw mesh/texture reference and resolve it against uploaded fileMap.
 */
export function resolveAssetReference(rawFilename, entryDir, extraSearchDirs, fileMap) {
  const raw = String(rawFilename ?? '').trim();
  if (!raw) {
    return { status: 'missing', raw, resolvedPath: null, ext: '', matchType: 'empty' };
  }

  let candidate = raw.replace(/\\/g, '/');
  let packageSubpath = null;
  if (candidate.startsWith('package://')) {
    const rest = candidate.slice('package://'.length);
    const slash = rest.indexOf('/');
    packageSubpath = slash >= 0 ? rest.slice(slash + 1) : rest;
    candidate = packageSubpath;
  } else if (candidate.startsWith('file://')) {
    candidate = candidate.slice('file://'.length);
  }

  const ext = getExtension(candidate);
  if (UNSUPPORTED_MESH_EXTS.has(ext)) {
    return { status: 'unsupported', raw, resolvedPath: null, ext, matchType: 'unsupported' };
  }

  const keys = Array.from(fileMap.keys());
  const lowerMap = new Map(keys.map((k) => [k.toLowerCase(), k]));

  const attemptCandidates = [];
  if (entryDir) {
    attemptCandidates.push(joinRelativePath(entryDir, candidate));
  }
  attemptCandidates.push(joinRelativePath('', candidate));
  if (packageSubpath) {
    attemptCandidates.push(joinRelativePath('', packageSubpath));
  }
  for (const dir of extraSearchDirs ?? []) {
    if (dir) {
      attemptCandidates.push(joinRelativePath(dir, candidate));
      if (entryDir) {
        attemptCandidates.push(joinRelativePath(joinRelativePath(entryDir, dir), candidate));
      }
    }
  }

  for (const c of attemptCandidates) {
    if (fileMap.has(c)) {
      return { status: 'ok', raw, resolvedPath: c, ext, matchType: 'exact' };
    }
    const ci = lowerMap.get(c.toLowerCase());
    if (ci) {
      return { status: 'ok', raw, resolvedPath: ci, ext, matchType: 'case_insensitive' };
    }
  }

  // Try suffix match
  const cleanSuffix = candidate.replace(/^(\.\.?\/)+/, '').toLowerCase();
  if (cleanSuffix) {
    const suffixMatch = keys.find((k) => {
      const kl = k.toLowerCase();
      return kl === cleanSuffix || kl.endsWith(`/${cleanSuffix}`);
    });
    if (suffixMatch) {
      return { status: 'ok', raw, resolvedPath: suffixMatch, ext, matchType: 'suffix' };
    }
  }

  // Fallback to basename match
  const baseName = candidate.split('/').pop()?.toLowerCase();
  if (baseName) {
    const baseMatch = keys.find((k) => (k.split('/').pop()?.toLowerCase() ?? '') === baseName);
    if (baseMatch) {
      return { status: 'ok', raw, resolvedPath: baseMatch, ext, matchType: 'basename' };
    }
  }

  return { status: 'missing', raw, resolvedPath: null, ext, matchType: 'missing' };
}

function rotateSymmetricInertia(ixx, iyy, izz, ixy, ixz, iyz, quatWxyz) {
  const [w, x, y, z] = normalizeQuatWxyz(quatWxyz);
  if (Math.abs(w - 1) < 1e-9 && Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9 && Math.abs(z) < 1e-9) {
    return [ixx, iyy, izz, ixy, ixz, iyz];
  }
  const R = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]
  ];
  const I = [
    [ixx, ixy, ixz],
    [ixy, iyy, iyz],
    [ixz, iyz, izz]
  ];
  const IRt = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      IRt[i][j] = I[i][0] * R[j][0] + I[i][1] * R[j][1] + I[i][2] * R[j][2];
    }
  }
  const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = R[i][0] * IRt[0][j] + R[i][1] * IRt[1][j] + R[i][2] * IRt[2][j];
    }
  }
  return [out[0][0], out[1][1], out[2][2], out[0][1], out[0][2], out[1][2]];
}

function isInertiaPositiveDefinite(ixx, iyy, izz, ixy, ixz, iyz) {
  if (![ixx, iyy, izz, ixy, ixz, iyz].every(Number.isFinite)) {
    return false;
  }
  if (ixx <= 1e-10 || iyy <= 1e-10 || izz <= 1e-10) {
    return false;
  }
  const det2 = ixx * iyy - ixy * ixy;
  if (det2 <= 1e-20) {
    return false;
  }
  const det3 =
    ixx * (iyy * izz - iyz * iyz)
    - ixy * (ixy * izz - iyz * ixz)
    + ixz * (ixy * iyz - iyy * ixz);
  return det3 > 1e-30;
}

function parseUrdfOrigin(el) {
  const originEl = findChild(el, 'origin');
  return {
    xyz: parseVec(originEl?.attrs?.xyz, 3, [0, 0, 0]),
    rpy: parseVec(originEl?.attrs?.rpy, 3, [0, 0, 0])
  };
}

function parseUrdfGeometry(geomParentEl, materialColors) {
  const geomEl = findChild(geomParentEl, 'geometry');
  if (!geomEl || !geomEl.children?.length) {
    return null;
  }
  const shapeEl = geomEl.children[0];
  const origin = parseUrdfOrigin(geomParentEl);
  let color = null;

  const matEl = findChild(geomParentEl, 'material');
  if (matEl) {
    const colorEl = findChild(matEl, 'color');
    if (colorEl?.attrs?.rgba) {
      color = parseVec(colorEl.attrs.rgba, 4, [0.7, 0.7, 0.7, 1]);
    } else if (matEl.attrs?.name && materialColors.has(matEl.attrs.name)) {
      color = materialColors.get(matEl.attrs.name);
    }
  }

  if (shapeEl.tag === 'mesh') {
    const filename = shapeEl.attrs?.filename ?? '';
    const scale = shapeEl.attrs?.scale ? parseVec(shapeEl.attrs.scale, 3, [1, 1, 1]) : [1, 1, 1];
    return { kind: 'mesh', filename, scale, origin, color };
  }
  if (shapeEl.tag === 'box') {
    const size = parseVec(shapeEl.attrs?.size, 3, [0.1, 0.1, 0.1]);
    return { kind: 'box', size, origin, color };
  }
  if (shapeEl.tag === 'sphere') {
    const radius = Number(shapeEl.attrs?.radius);
    return { kind: 'sphere', radius: Number.isFinite(radius) && radius > 0 ? radius : 0.05, origin, color };
  }
  if (shapeEl.tag === 'cylinder') {
    const radius = Number(shapeEl.attrs?.radius);
    const length = Number(shapeEl.attrs?.length);
    return {
      kind: 'cylinder',
      radius: Number.isFinite(radius) && radius > 0 ? radius : 0.05,
      length: Number.isFinite(length) && length > 0 ? length : 0.1,
      origin,
      color
    };
  }
  if (shapeEl.tag === 'capsule') {
    const radius = Number(shapeEl.attrs?.radius);
    const length = Number(shapeEl.attrs?.length);
    return {
      kind: 'capsule',
      radius: Number.isFinite(radius) && radius > 0 ? radius : 0.05,
      length: Number.isFinite(length) && length > 0 ? length : 0.1,
      origin,
      color
    };
  }
  return null;
}

function estimateGeomMinZ(geom, linkWorldPos, linkWorldQuat) {
  const localPos = geom.origin?.xyz ?? [0, 0, 0];
  const worldPos = quatRotateVec(linkWorldQuat, localPos);
  const centerZ = linkWorldPos[2] + worldPos[2];
  if (geom.kind === 'sphere') {
    return centerZ - geom.radius;
  }
  if (geom.kind === 'box') {
    const halfMax = 0.5 * Math.max(geom.size[0], geom.size[1], geom.size[2]);
    return centerZ - halfMax;
  }
  if (geom.kind === 'cylinder' || geom.kind === 'capsule') {
    return centerZ - (0.5 * geom.length + geom.radius);
  }
  return centerZ - 0.03;
}

/**
 * Parse and analyze a URDF file together with uploaded mesh/asset files.
 */
export function analyzeUrdf(urdfText, entryPath, fileMap = new Map()) {
  const rootEl = parseXmlDocument(urdfText);
  if (rootEl.tag !== 'robot') {
    throw new Error(`Expected <robot> root element in URDF, got <${rootEl.tag}>`);
  }

  const robotName = rootEl.attrs?.name || 'custom_robot';
  const entryDir = getDirname(entryPath);
  const diagnostics = [];

  // Optional <mujoco><compiler meshdir="..."/></mujoco> hint inside URDF
  const mujocoTag = findChild(rootEl, 'mujoco');
  const mujocoCompiler = findChild(mujocoTag, 'compiler');
  const urdfMeshDir = mujocoCompiler?.attrs?.meshdir ?? null;
  const extraSearchDirs = urdfMeshDir ? [urdfMeshDir] : [];

  if (findChildren(rootEl, 'gazebo').length > 0) {
    diagnostics.push({
      severity: 'info',
      code: 'urdf_gazebo_ignored',
      message: 'URDF <gazebo> tags are ignored by MuJoCo compilation.'
    });
  }
  if (findChildren(rootEl, 'transmission').length > 0) {
    diagnostics.push({
      severity: 'info',
      code: 'urdf_transmission_ignored',
      message: 'URDF <transmission> tags are replaced with direct joint <motor> actuators in MuJoCo.'
    });
  }

  // Top-level materials
  const materialColors = new Map();
  for (const matEl of findChildren(rootEl, 'material')) {
    const name = matEl.attrs?.name;
    const colorEl = findChild(matEl, 'color');
    if (name && colorEl?.attrs?.rgba) {
      materialColors.set(name, parseVec(colorEl.attrs.rgba, 4, [0.7, 0.7, 0.7, 1]));
    }
  }

  const links = new Map();
  for (const linkEl of findChildren(rootEl, 'link')) {
    const name = linkEl.attrs?.name;
    if (!name) continue;
    const inertialEl = findChild(linkEl, 'inertial');
    let inertial = null;
    if (inertialEl) {
      const origin = parseUrdfOrigin(inertialEl);
      const massEl = findChild(inertialEl, 'mass');
      const inertiaEl = findChild(inertialEl, 'inertia');
      const mass = Number(massEl?.attrs?.value ?? 0);
      const ixx = Number(inertiaEl?.attrs?.ixx ?? 0);
      const iyy = Number(inertiaEl?.attrs?.iyy ?? 0);
      const izz = Number(inertiaEl?.attrs?.izz ?? 0);
      const ixy = Number(inertiaEl?.attrs?.ixy ?? 0);
      const ixz = Number(inertiaEl?.attrs?.ixz ?? 0);
      const iyz = Number(inertiaEl?.attrs?.iyz ?? 0);
      inertial = { origin, mass, ixx, iyy, izz, ixy, ixz, iyz };
    }

    const visuals = findChildren(linkEl, 'visual')
      .map((v) => parseUrdfGeometry(v, materialColors))
      .filter(Boolean);
    const collisions = findChildren(linkEl, 'collision')
      .map((c) => parseUrdfGeometry(c, materialColors))
      .filter(Boolean);

    links.set(name, { name, inertial, visuals, collisions });
  }

  if (links.size === 0) {
    throw new Error('URDF contains no <link> definitions');
  }

  const joints = [];
  const childLinkSet = new Set();
  const childrenByParent = new Map();
  let hasFloatingJoint = false;
  let floatingChildLink = null;
  let hasMimicJoints = false;

  for (const jointEl of findChildren(rootEl, 'joint')) {
    const name = jointEl.attrs?.name;
    const type = (jointEl.attrs?.type || 'fixed').toLowerCase();
    const parent = findChild(jointEl, 'parent')?.attrs?.link;
    const child = findChild(jointEl, 'child')?.attrs?.link;
    if (!name || !parent || !child) continue;

    if (findChild(jointEl, 'mimic')) {
      hasMimicJoints = true;
    }

    const origin = parseUrdfOrigin(jointEl);
    const axis = parseVec(findChild(jointEl, 'axis')?.attrs?.xyz, 3, [1, 0, 0]);
    const limitEl = findChild(jointEl, 'limit');
    const dynamicsEl = findChild(jointEl, 'dynamics');

    const jointRecord = {
      name,
      type,
      parent,
      child,
      origin,
      axis,
      lower: limitEl?.attrs?.lower !== undefined ? Number(limitEl.attrs.lower) : null,
      upper: limitEl?.attrs?.upper !== undefined ? Number(limitEl.attrs.upper) : null,
      effort: limitEl?.attrs?.effort !== undefined ? Number(limitEl.attrs.effort) : null,
      velocity: limitEl?.attrs?.velocity !== undefined ? Number(limitEl.attrs.velocity) : null,
      damping: dynamicsEl?.attrs?.damping !== undefined ? Number(dynamicsEl.attrs.damping) : null,
      friction: dynamicsEl?.attrs?.friction !== undefined ? Number(dynamicsEl.attrs.friction) : null
    };

    if (type === 'floating' && parent === 'world') {
      hasFloatingJoint = true;
      floatingChildLink = child;
    }

    joints.push(jointRecord);
    childLinkSet.add(child);
    if (!childrenByParent.has(parent)) {
      childrenByParent.set(parent, []);
    }
    childrenByParent.get(parent).push(jointRecord);
  }

  if (hasMimicJoints) {
    diagnostics.push({
      severity: 'warning',
      code: 'urdf_mimic_unsupported',
      message: 'URDF <mimic> joints are not automatically converted to MuJoCo equality constraints; check actuator/joint setup.'
    });
  }

  // Find root link
  let rootLinkName = floatingChildLink;
  if (!rootLinkName) {
    const candidates = Array.from(links.keys()).filter((name) => !childLinkSet.has(name) && name !== 'world');
    rootLinkName = candidates[0] ?? Array.from(links.keys())[0];
  }

  // Resolve all mesh references & track missing/unsupported
  const meshResolutionMap = new Map();
  const missingMeshes = [];
  const unsupportedMeshes = [];
  const basenameMatchedMeshes = [];
  let sanitizedInertiaCount = 0;

  for (const link of links.values()) {
    if (link.name !== 'world' && link.inertial) {
      const { mass, ixx, iyy, izz, ixy, ixz, iyz } = link.inertial;
      if (mass <= 1e-6 || !isInertiaPositiveDefinite(ixx, iyy, izz, ixy, ixz, iyz)) {
        sanitizedInertiaCount += 1;
      }
    }
    const allGeoms = [...link.visuals, ...link.collisions];
    for (const geom of allGeoms) {
      if (geom.kind !== 'mesh') continue;
      if (meshResolutionMap.has(geom.filename)) continue;
      const res = resolveAssetReference(geom.filename, entryDir, extraSearchDirs, fileMap);
      meshResolutionMap.set(geom.filename, res);
      if (res.status === 'missing') {
        missingMeshes.push(geom.filename);
      } else if (res.status === 'unsupported') {
        unsupportedMeshes.push({ raw: geom.filename, ext: res.ext });
      } else if (res.matchType === 'basename') {
        basenameMatchedMeshes.push({ raw: geom.filename, resolvedPath: res.resolvedPath });
      }
    }
  }

  if (sanitizedInertiaCount > 0) {
    diagnostics.push({
      severity: 'info',
      code: 'urdf_zero_inertia_sanitized',
      message: `Normalized ${sanitizedInertiaCount} dummy/zero-inertia link(s) to positive minimum inertia (mass >= 1e-4, diaginertia >= 1e-5) for MuJoCo stability.`
    });
  }
  if (basenameMatchedMeshes.length > 0) {
    diagnostics.push({
      severity: 'info',
      code: 'urdf_mesh_basename_fallback',
      message: `Matched ${basenameMatchedMeshes.length} mesh reference(s) by filename across uploaded folders (e.g. "${basenameMatchedMeshes[0].raw}" -> "${basenameMatchedMeshes[0].resolvedPath}").`
    });
  }
  if (unsupportedMeshes.length > 0) {
    const exts = Array.from(new Set(unsupportedMeshes.map((m) => `.${m.ext}`))).join(', ');
    diagnostics.push({
      severity: 'warning',
      code: 'urdf_unsupported_mesh_format',
      message: `Found ${unsupportedMeshes.length} unsupported mesh format(s) (${exts}): MuJoCo WASM only loads .stl/.obj/.msh. Convert .dae/.glb to .stl/.obj via Blender or trimesh, or enable "Skip unsupported visual meshes" to render collision primitives instead.`
    });
  }
  if (missingMeshes.length > 0) {
    diagnostics.push({
      severity: 'error',
      code: 'urdf_missing_meshes',
      message: `Missing ${missingMeshes.length} referenced mesh file(s): ${missingMeshes.slice(0, 5).join(', ')}${missingMeshes.length > 5 ? ` (+${missingMeshes.length - 5} more)` : ''}. Upload the mesh folder or ZIP archive.`
    });
  }

  const movableJoints = joints.filter((j) => j.type === 'revolute' || j.type === 'continuous' || j.type === 'prismatic');

  if (!hasFloatingJoint) {
    diagnostics.push({
      severity: 'info',
      code: 'urdf_auto_freejoint',
      message: 'URDF has no floating_base_joint; a MuJoCo <freejoint> is added automatically when "Floating base" is enabled.'
    });
  }

  // Estimate standing root height at zero joint angles
  let minZ = Infinity;
  const walkMinZ = (linkName, worldPos, worldQuat) => {
    const link = links.get(linkName);
    if (link) {
      const geoms = link.collisions.length > 0 ? link.collisions : link.visuals;
      for (const g of geoms) {
        const z = estimateGeomMinZ(g, worldPos, worldQuat);
        if (z < minZ) minZ = z;
      }
    }
    for (const j of childrenByParent.get(linkName) ?? []) {
      const childLocalRot = rpyToQuat(...j.origin.rpy);
      const offset = quatRotateVec(worldQuat, j.origin.xyz);
      const childPos = [
        worldPos[0] + offset[0],
        worldPos[1] + offset[1],
        worldPos[2] + offset[2]
      ];
      const childQuat = normalizeQuatWxyz(quatMul(worldQuat, childLocalRot));
      walkMinZ(j.child, childPos, childQuat);
    }
  };
  walkMinZ(rootLinkName, [0, 0, 0], [1, 0, 0, 0]);
  const suggestedZ = Number.isFinite(minZ) && minZ < -0.02
    ? Number((-minZ + 0.015).toFixed(3))
    : 0.0;

  return {
    format: 'urdf',
    robotName,
    entryPath,
    entryDir,
    rootLinkName,
    hasFloatingJoint,
    links,
    joints: movableJoints.map((j, idx) => ({
      index: idx,
      name: j.name,
      type: j.type === 'prismatic' ? 'slide' : 'hinge',
      urdfType: j.type,
      parent: j.parent,
      child: j.child,
      range: (j.lower !== null && j.upper !== null && j.lower < j.upper) ? [j.lower, j.upper] : null,
      effort: Number.isFinite(j.effort) && j.effort > 0 ? j.effort : 100,
      velocity: Number.isFinite(j.velocity) && j.velocity > 0 ? j.velocity : 20,
      actuatorName: `motor_${j.name}`,
      hasActuator: true
    })),
    allJoints: joints,
    childrenByParent,
    meshResolutionMap,
    missingMeshes,
    unsupportedMeshes,
    suggestedRootPos: [0, 0, suggestedZ],
    diagnostics,
    hasPlane: false,
    hasLights: false
  };
}

/**
 * Compile analyzed URDF into an <mujoco> XML Element ready for MuJoCo WASM.
 */
export function compileUrdfToMjcfElement(analysis, options = {}) {
  const {
    floatingBase = true,
    rootPos = analysis.suggestedRootPos ?? [0, 0, 0],
    enableSelfCollision = false,
    skipUnsupportedMeshes = false,
    defaultArmature = 0.01,
    defaultDamping = 0.05,
    defaultFrictionLoss = 0.0,
    robotAssetPrefix = 'custom_robot'
  } = options;

  const compilerEl = createElement('compiler', {
    angle: 'radian',
    meshdir: '.',
    autolimits: 'true',
    inertiafromgeom: 'auto',
    balanceinertia: 'true',
    boundmass: '0.0001',
    boundinertia: '1e-6'
  });

  const defaultJointEl = createElement('joint', {
    armature: formatNum(defaultArmature),
    damping: formatNum(defaultDamping),
    frictionloss: formatNum(defaultFrictionLoss)
  });
  const defaultEl = createElement('default', {}, [defaultJointEl]);

  const assetChildren = [];
  const meshNameByKey = new Map();
  let meshCounter = 0;

  const ensureMeshAsset = (rawFilename, scale = [1, 1, 1]) => {
    const res = analysis.meshResolutionMap.get(rawFilename);
    if (!res || res.status !== 'ok') {
      return null;
    }
    const scaleStr = formatVec(scale);
    const key = `${res.resolvedPath}|${scaleStr}`;
    if (meshNameByKey.has(key)) {
      return meshNameByKey.get(key);
    }
    const name = `urdf_mesh_${meshCounter++}`;
    const filePath = robotAssetPrefix ? `${robotAssetPrefix}/${res.resolvedPath}` : res.resolvedPath;
    const attrs = { name, file: filePath };
    if (scale[0] !== 1 || scale[1] !== 1 || scale[2] !== 1) {
      attrs.scale = scaleStr;
    }
    assetChildren.push(createElement('mesh', attrs));
    meshNameByKey.set(key, name);
    return name;
  };

  const buildGeomElement = (geom, { isVisual, promoteVisible = false }) => {
    const pos = formatVec(geom.origin.xyz);
    const quat = formatVec(rpyToQuat(...geom.origin.rpy));
    const attrs = { pos, quat };
    if (isVisual) {
      attrs.contype = '0';
      attrs.conaffinity = '0';
      attrs.group = '1';
      attrs.density = '0';
      attrs.rgba = formatVec(geom.color ?? [0.72, 0.74, 0.78, 1]);
    } else {
      // Robot collision geoms use bit 0; floor & playground obstacles use contype=3 conaffinity=3.
      attrs.contype = '1';
      attrs.conaffinity = enableSelfCollision ? '3' : '2';
      attrs.group = promoteVisible ? '0' : '3';
      attrs.rgba = promoteVisible
        ? formatVec(geom.color ?? [0.55, 0.62, 0.72, 1])
        : '0.5 0.6 0.7 0.4';
    }

    if (geom.kind === 'mesh') {
      const res = analysis.meshResolutionMap.get(geom.filename);
      if (!res || res.status === 'missing') {
        return null;
      }
      if (res.status === 'unsupported') {
        if (skipUnsupportedMeshes) {
          return null;
        }
        return null;
      }
      const meshName = ensureMeshAsset(geom.filename, geom.scale);
      if (!meshName) return null;
      attrs.type = 'mesh';
      attrs.mesh = meshName;
      return createElement('geom', attrs);
    }
    if (geom.kind === 'box') {
      attrs.type = 'box';
      attrs.size = formatVec([geom.size[0] * 0.5, geom.size[1] * 0.5, geom.size[2] * 0.5]);
      return createElement('geom', attrs);
    }
    if (geom.kind === 'sphere') {
      attrs.type = 'sphere';
      attrs.size = formatNum(geom.radius);
      return createElement('geom', attrs);
    }
    if (geom.kind === 'cylinder') {
      attrs.type = 'cylinder';
      attrs.size = `${formatNum(geom.radius)} ${formatNum(geom.length * 0.5)}`;
      return createElement('geom', attrs);
    }
    if (geom.kind === 'capsule') {
      attrs.type = 'capsule';
      attrs.size = `${formatNum(geom.radius)} ${formatNum(geom.length * 0.5)}`;
      return createElement('geom', attrs);
    }
    return null;
  };

  const buildBodyRecursive = (linkName, incomingJoint, isRoot) => {
    const link = analysis.links.get(linkName);
    if (!link) return null;

    const pos = isRoot
      ? formatVec(rootPos)
      : formatVec(incomingJoint?.origin?.xyz ?? [0, 0, 0]);
    const quat = isRoot
      ? '1 0 0 0'
      : formatVec(rpyToQuat(...(incomingJoint?.origin?.rpy ?? [0, 0, 0])));

    const children = [];

    if (isRoot && floatingBase) {
      children.push(createElement('freejoint', { name: 'floating_base_joint' }));
    } else if (!isRoot && incomingJoint && incomingJoint.type !== 'fixed') {
      const mjType = incomingJoint.type === 'prismatic' ? 'slide' : 'hinge';
      const jAttrs = {
        name: incomingJoint.name,
        type: mjType,
        axis: formatVec(incomingJoint.axis),
        pos: '0 0 0'
      };
      if (incomingJoint.type === 'continuous') {
        jAttrs.limited = 'false';
      } else if (
        incomingJoint.lower !== null
        && incomingJoint.upper !== null
        && Number.isFinite(incomingJoint.lower)
        && Number.isFinite(incomingJoint.upper)
        && incomingJoint.lower < incomingJoint.upper
      ) {
        jAttrs.limited = 'true';
        jAttrs.range = `${formatNum(incomingJoint.lower)} ${formatNum(incomingJoint.upper)}`;
      }
      if (Number.isFinite(incomingJoint.damping) && incomingJoint.damping > 0) {
        jAttrs.damping = formatNum(incomingJoint.damping);
      }
      if (Number.isFinite(incomingJoint.friction) && incomingJoint.friction > 0) {
        jAttrs.frictionloss = formatNum(incomingJoint.friction);
      }
      children.push(createElement('joint', jAttrs));
    }

    if (link.inertial) {
      const { origin, mass, ixx, iyy, izz, ixy, ixz, iyz } = link.inertial;
      const qInertial = rpyToQuat(...origin.rpy);
      const rotated = rotateSymmetricInertia(ixx, iyy, izz, ixy, ixz, iyz, qInertial);
      const inAttrs = {
        pos: formatVec(origin.xyz),
        mass: formatNum(Math.max(mass, 1e-4))
      };
      if (isInertiaPositiveDefinite(...rotated)) {
        inAttrs.fullinertia = formatVec(rotated);
      } else {
        inAttrs.diaginertia = '1e-5 1e-5 1e-5';
      }
      children.push(createElement('inertial', inAttrs));
    } else {
      children.push(createElement('inertial', {
        pos: '0 0 0',
        mass: '0.001',
        diaginertia: '1e-5 1e-5 1e-5'
      }));
    }

    const visualEls = link.visuals
      .map((g) => buildGeomElement(g, { isVisual: true }))
      .filter(Boolean);
    const hasVisuals = visualEls.length > 0;
    for (const v of visualEls) {
      children.push(v);
    }

    for (const c of link.collisions) {
      const cEl = buildGeomElement(c, { isVisual: false, promoteVisible: !hasVisuals });
      if (cEl) {
        children.push(cEl);
      }
    }

    for (const childJoint of analysis.childrenByParent.get(linkName) ?? []) {
      const childBody = buildBodyRecursive(childJoint.child, childJoint, false);
      if (childBody) {
        children.push(childBody);
      }
    }

    return createElement('body', { name: linkName, pos, quat }, children);
  };

  const rootBody = buildBodyRecursive(analysis.rootLinkName, null, true);
  const worldbody = createElement('worldbody', {}, rootBody ? [rootBody] : []);

  const actuatorChildren = analysis.joints.map((j) => {
    const effort = Number.isFinite(j.effort) && j.effort > 0 ? j.effort : 100;
    return createElement('motor', {
      name: j.actuatorName,
      joint: j.name,
      ctrllimited: 'true',
      ctrlrange: `${formatNum(-effort)} ${formatNum(effort)}`
    });
  });

  const children = [compilerEl, defaultEl];
  if (assetChildren.length > 0) {
    children.push(createElement('asset', {}, assetChildren));
  }
  children.push(worldbody);
  if (actuatorChildren.length > 0) {
    children.push(createElement('actuator', {}, actuatorChildren));
  }

  return createElement('mujoco', { model: analysis.robotName }, children);
}

export function compileUrdfToMjcfText(analysis, options = {}) {
  return serializeXml(compileUrdfToMjcfElement(analysis, options));
}

const MJCF_SINGLETON_TAGS = new Set(['option', 'visual', 'statistic', 'size']);
const MJCF_SECTION_TAGS = new Set([
  'default',
  'asset',
  'worldbody',
  'contact',
  'tendon',
  'equality',
  'actuator',
  'sensor',
  'keyframe'
]);

/**
 * Pick the primary articulated robot root body from a MuJoCo <worldbody> element.
 * Ignores playground obstacle bodies and prefers the body subtree containing the most
 * articulated (non-free) joints, breaking ties by document order.
 */
export function findPrimaryRobotBody(worldbody) {
  if (!worldbody) return null;
  const candidates = findChildren(worldbody, 'body').filter(
    (b) => !(b.attrs?.name ?? '').startsWith('pg_obs_')
  );
  if (candidates.length <= 1) {
    return candidates[0] ?? null;
  }
  let best = candidates[0];
  let bestJointCount = -1;
  for (const bodyEl of candidates) {
    let jointCount = 0;
    walkElements(bodyEl, (el) => {
      if (el.tag === 'joint') {
        const type = (el.attrs?.type || 'hinge').toLowerCase();
        if (type !== 'free') {
          jointCount += 1;
        }
      }
    });
    if (jointCount > bestJointCount) {
      bestJointCount = jointCount;
      best = bodyEl;
    }
  }
  return best;
}

/**
 * Recursively resolve <include file="..."/> and rewrite mesh/texture file attributes
 * relative to `/working/` (prefixed with `robotAssetPrefix`).
 */
export function analyzeMjcf(xmlText, entryPath, fileMap = new Map(), options = {}) {
  const robotAssetPrefix = options.robotAssetPrefix ?? 'custom_robot';
  const diagnostics = [];
  const missingAssets = [];
  const unsupportedAssets = [];
  const visitedFiles = new Set();

  const resolveAndInlineXml = (text, currentPath, inheritedMeshDir = '', inheritedTexDir = '') => {
    const doc = cloneElement(parseXmlDocument(text));
    if (doc.tag !== 'mujoco') {
      throw new Error(`Expected <mujoco> root element in ${currentPath}, got <${doc.tag}>`);
    }
    const dir = getDirname(currentPath);
    const compiler = findChild(doc, 'compiler');
    const localMeshDir = compiler?.attrs?.meshdir ?? inheritedMeshDir;
    const localTexDir = compiler?.attrs?.texturedir ?? inheritedTexDir;
    const strippath = compiler?.attrs?.strippath === 'true';

    // Rewrite <mesh file="..."> and <texture file="...">
    walkElements(doc, (el) => {
      if (el.tag === 'mesh' && el.attrs?.file) {
        const rawRef = strippath ? (el.attrs.file.split('/').pop() ?? el.attrs.file) : el.attrs.file;
        const searchDirs = localMeshDir ? [localMeshDir] : [];
        const res = resolveAssetReference(rawRef, dir, searchDirs, fileMap);
        if (res.status === 'ok') {
          el.attrs.file = robotAssetPrefix ? `${robotAssetPrefix}/${res.resolvedPath}` : res.resolvedPath;
        } else if (res.status === 'unsupported') {
          unsupportedAssets.push({ raw: el.attrs.file, ext: res.ext });
        } else {
          missingAssets.push(el.attrs.file);
        }
      } else if (el.tag === 'texture' && el.attrs?.file) {
        const rawRef = strippath ? (el.attrs.file.split('/').pop() ?? el.attrs.file) : el.attrs.file;
        const searchDirs = localTexDir ? [localTexDir] : [];
        const res = resolveAssetReference(rawRef, dir, searchDirs, fileMap);
        if (res.status === 'ok') {
          const ext = getExtension(res.resolvedPath);
          if (!SUPPORTED_TEXTURE_EXTS.has(ext)) {
            diagnostics.push({
              severity: 'warning',
              code: 'mjcf_texture_format',
              message: `Texture "${el.attrs.file}" (.${ext}) may not be supported by MuJoCo WASM (PNG is recommended).`
            });
          }
          el.attrs.file = robotAssetPrefix ? `${robotAssetPrefix}/${res.resolvedPath}` : res.resolvedPath;
        } else {
          missingAssets.push(el.attrs.file);
        }
      }
    });

    // Resolve <include file="..."/> in exact document order so included robot bodies
    // placed before outer scene bodies keep their original qpos/freejoint ordering.
    const outerHasCompiler = Boolean(compiler);
    let includedCompilerAttrs = null;
    const seenSingletons = new Set(
      doc.children.map((c) => c.tag).filter((tag) => MJCF_SINGLETON_TAGS.has(tag))
    );
    const expandedChildren = [];
    for (const child of doc.children) {
      if (child.tag === 'include' && child.attrs?.file) {
        const res = resolveAssetReference(child.attrs.file, dir, [], fileMap);
        if (res.status !== 'ok') {
          missingAssets.push(child.attrs.file);
          continue;
        }
        if (visitedFiles.has(res.resolvedPath)) {
          continue;
        }
        visitedFiles.add(res.resolvedPath);
        const incBytes = fileMap.get(res.resolvedPath);
        const incText = new TextDecoder('utf-8').decode(incBytes);
        const inlined = resolveAndInlineXml(incText, res.resolvedPath, localMeshDir, localTexDir);
        for (const incChild of inlined.children) {
          if (incChild.tag === 'compiler') {
            if (!outerHasCompiler && !includedCompilerAttrs) {
              includedCompilerAttrs = incChild.attrs;
            }
            continue;
          }
          if (MJCF_SINGLETON_TAGS.has(incChild.tag)) {
            if (seenSingletons.has(incChild.tag)) {
              continue;
            }
            seenSingletons.add(incChild.tag);
          }
          expandedChildren.push(incChild);
        }
        continue;
      }
      expandedChildren.push(child);
    }

    // Consolidate repeatable MJCF section blocks while preserving child document order.
    const consolidatedChildren = [];
    const sectionByTag = new Map();
    for (const child of expandedChildren) {
      const shouldConsolidate = MJCF_SECTION_TAGS.has(child.tag)
        && !(child.tag === 'default' && child.attrs?.class);
      if (!shouldConsolidate) {
        consolidatedChildren.push(child);
        continue;
      }
      let targetSection = sectionByTag.get(child.tag);
      if (!targetSection) {
        targetSection = cloneElement(child);
        sectionByTag.set(child.tag, targetSection);
        consolidatedChildren.push(targetSection);
      } else {
        for (const grandChild of child.children ?? []) {
          targetSection.children.push(cloneElement(grandChild));
        }
      }
    }
    doc.children = consolidatedChildren;

    // Normalize compiler meshdir/texturedir at top level so all rewritten paths resolve from /working/
    const activeCompiler = findChild(doc, 'compiler');
    if (activeCompiler) {
      activeCompiler.attrs.meshdir = '.';
      activeCompiler.attrs.texturedir = '.';
      if (!activeCompiler.attrs.autolimits && includedCompilerAttrs?.autolimits) {
        activeCompiler.attrs.autolimits = includedCompilerAttrs.autolimits;
      }
      delete activeCompiler.attrs.strippath;
    } else {
      const compilerAttrs = {
        angle: includedCompilerAttrs?.angle || 'radian',
        meshdir: '.',
        texturedir: '.'
      };
      if (includedCompilerAttrs?.autolimits) {
        compilerAttrs.autolimits = includedCompilerAttrs.autolimits;
      }
      doc.children.unshift(createElement('compiler', compilerAttrs));
    }

    return doc;
  };

  visitedFiles.add(entryPath);
  const resolvedDoc = resolveAndInlineXml(xmlText, entryPath);

  if (unsupportedAssets.length > 0) {
    diagnostics.push({
      severity: 'error',
      code: 'mjcf_unsupported_mesh',
      message: `Unsupported mesh format(s) in MJCF: ${unsupportedAssets.map((a) => a.raw).join(', ')}. Convert to .stl/.obj.`
    });
  }
  if (missingAssets.length > 0) {
    diagnostics.push({
      severity: 'error',
      code: 'mjcf_missing_assets',
      message: `Missing ${missingAssets.length} MJCF asset/include file(s): ${missingAssets.slice(0, 5).join(', ')}${missingAssets.length > 5 ? ` (+${missingAssets.length - 5} more)` : ''}.`
    });
  }

  // Extract joints, actuators, planes, lights, root pos
  const rawJoints = [];
  const actuatorMap = new Map();
  let hasPlane = false;
  let hasLights = false;
  let hasFreeJoint = false;
  let rootBodyName = null;
  let suggestedRootPos = [0, 0, 0];

  const worldbody = findChild(resolvedDoc, 'worldbody');
  if (worldbody) {
    const primaryBody = findPrimaryRobotBody(worldbody);
    if (primaryBody) {
      rootBodyName = primaryBody.attrs?.name ?? 'root';
      if (primaryBody.attrs?.pos) {
        suggestedRootPos = parseVec(primaryBody.attrs.pos, 3, [0, 0, 0]);
      }
    }
  }

  walkElements(resolvedDoc, (el) => {
    if (el.tag === 'freejoint') {
      hasFreeJoint = true;
    } else if (el.tag === 'joint' && el.attrs?.name) {
      const type = (el.attrs.type || 'hinge').toLowerCase();
      if (type === 'free') {
        hasFreeJoint = true;
      } else {
        rawJoints.push({
          name: el.attrs.name,
          type,
          range: el.attrs.range ? parseVec(el.attrs.range, 2) : null
        });
      }
    } else if (el.tag === 'geom' && el.attrs?.type === 'plane') {
      hasPlane = true;
    } else if (el.tag === 'light') {
      hasLights = true;
    }
  });

  const actuatorSection = findChild(resolvedDoc, 'actuator');
  if (actuatorSection) {
    for (const actEl of actuatorSection.children) {
      if (actEl.attrs?.joint) {
        actuatorMap.set(actEl.attrs.joint, actEl.attrs?.name || `${actEl.tag}_${actEl.attrs.joint}`);
      }
    }
  }

  const jointsWithoutActuator = rawJoints.filter((j) => !actuatorMap.has(j.name));
  if (jointsWithoutActuator.length > 0) {
    diagnostics.push({
      severity: 'info',
      code: 'mjcf_missing_actuators',
      message: `${jointsWithoutActuator.length} joint(s) have no explicit actuator in MJCF; motor actuators can be auto-injected.`
    });
  }

  return {
    format: 'mjcf',
    robotName: resolvedDoc.attrs?.model || 'custom_mjcf',
    entryPath,
    entryDir: getDirname(entryPath),
    rootLinkName: rootBodyName,
    hasFloatingJoint: hasFreeJoint,
    resolvedDoc,
    joints: rawJoints.map((j, index) => ({
      index,
      name: j.name,
      type: j.type,
      urdfType: j.type,
      parent: '',
      child: '',
      range: j.range,
      effort: null,
      velocity: null,
      actuatorName: actuatorMap.get(j.name) ?? null,
      hasActuator: actuatorMap.has(j.name)
    })),
    missingMeshes: missingAssets,
    unsupportedMeshes: unsupportedAssets,
    suggestedRootPos,
    diagnostics,
    hasPlane,
    hasLights
  };
}

/**
 * Discover candidate URDF/MJCF entry files inside uploaded fileMap and analyze the selected entry.
 */
export function inspectRobotBundle(fileMap, selectedEntryPath = null, options = {}) {
  const candidates = [];
  for (const path of fileMap.keys()) {
    const ext = getExtension(path);
    if (ext === 'urdf' || ext === 'xml') {
      candidates.push({ path, ext });
    }
  }
  candidates.sort((a, b) => {
    if (a.ext !== b.ext) return a.ext === 'urdf' ? -1 : 1;
    const aDepth = a.path.split('/').length;
    const bDepth = b.path.split('/').length;
    if (aDepth !== bDepth) return aDepth - bDepth;
    const aScene = /scene/i.test(a.path) ? -1 : 0;
    const bScene = /scene/i.test(b.path) ? -1 : 0;
    if (aScene !== bScene) return aScene - bScene;
    return a.path.localeCompare(b.path);
  });

  const entry = (selectedEntryPath && fileMap.has(selectedEntryPath))
    ? { path: selectedEntryPath, ext: getExtension(selectedEntryPath) }
    : (candidates[0] ?? null);

  if (!entry) {
    return {
      candidates: [],
      selectedEntry: null,
      analysis: null,
      diagnostics: [{
        severity: 'error',
        code: 'no_robot_entry',
        message: 'No .urdf or .xml robot model found in uploaded files.'
      }]
    };
  }

  const text = new TextDecoder('utf-8').decode(fileMap.get(entry.path));
  let analysis;
  if (entry.ext === 'urdf') {
    analysis = analyzeUrdf(text, entry.path, fileMap);
  } else {
    analysis = analyzeMjcf(text, entry.path, fileMap, options);
  }

  return {
    candidates: candidates.map((c) => c.path),
    selectedEntry: entry.path,
    analysis,
    diagnostics: analysis.diagnostics
  };
}

export { SUPPORTED_MESH_EXTS, UNSUPPORTED_MESH_EXTS };
