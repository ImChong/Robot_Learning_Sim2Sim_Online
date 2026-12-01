import { eulerDegToQuat, formatNum, formatVec } from './mathUtils.js';
import {
  cloneElement,
  createElement,
  findChild,
  findChildren,
  serializeXml,
  walkElements
} from './xmlLite.js';
import { compileUrdfToMjcfElement, findPrimaryRobotBody } from './urdfToMjcf.js';
import { OBSTACLE_PRESET_COLORS } from '../theme.js';

export const OBSTACLE_KIND_LABELS = {
  box: { en: 'Box', zh: '方块' },
  sphere: { en: 'Sphere / Ball', zh: '球体' },
  cylinder: { en: 'Cylinder', zh: '圆柱' },
  capsule: { en: 'Capsule', zh: '胶囊体' },
  ramp: { en: 'Ramp', zh: '斜坡' },
  stairs: { en: 'Stairs (3 steps)', zh: '阶梯（3 级）' },
  hurdle: { en: 'Hurdle Bar', zh: '栏杆障碍' },
  mesh: { en: 'Custom Mesh', zh: '自定义网格' }
};

export function createObstaclePreset(kind, idSuffix = '', overrides = {}) {
  const uid = `obs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}${idSuffix}`;
  const base = {
    id: uid,
    name: `${kind}_${uid.slice(-4)}`,
    kind,
    position: [1.0, 0.0, 0.15],
    rotationDeg: [0, 0, 0],
    size: [0.3, 0.3, 0.3], // half-extents or [radius, halfLen, scaleZ] depending on kind
    scale: [1, 1, 1],
    color: OBSTACLE_PRESET_COLORS.box,
    opacity: 1.0,
    collidable: true,
    dynamic: false,
    mass: 2.0,
    friction: [0.9, 0.005, 0.0001],
    condim: 3,
    solref: [0.02, 1.0],
    solimp: [0.9, 0.95, 0.001],
    meshFile: null,
    collisionProxy: 'box' // 'box' | 'sphere' | 'mesh'
  };

  if (kind === 'box') {
    Object.assign(base, {
      name: 'Box',
      position: [0.9, 0.0, 0.12],
      size: [0.22, 0.22, 0.12],
      color: OBSTACLE_PRESET_COLORS.box
    });
  } else if (kind === 'sphere') {
    Object.assign(base, {
      name: 'Ball',
      position: [0.85, 0.0, 0.16],
      size: [0.14, 0.14, 0.14],
      color: OBSTACLE_PRESET_COLORS.sphere,
      dynamic: true,
      mass: 1.2
    });
  } else if (kind === 'cylinder') {
    Object.assign(base, {
      name: 'Cylinder',
      position: [1.0, 0.35, 0.2],
      size: [0.14, 0.2, 0.14], // radius=0.14, halfLen=0.2
      color: OBSTACLE_PRESET_COLORS.cylinder
    });
  } else if (kind === 'capsule') {
    Object.assign(base, {
      name: 'Capsule',
      position: [1.0, -0.35, 0.18],
      size: [0.09, 0.2, 0.09],
      color: OBSTACLE_PRESET_COLORS.capsule
    });
  } else if (kind === 'ramp') {
    Object.assign(base, {
      name: 'Ramp',
      position: [1.4, 0.0, 0.12],
      rotationDeg: [0, -12, 0],
      size: [0.6, 0.45, 0.04],
      color: OBSTACLE_PRESET_COLORS.ramp
    });
  } else if (kind === 'stairs') {
    Object.assign(base, {
      name: 'Stairs',
      position: [1.3, 0.0, 0.0],
      size: [0.28, 0.5, 0.07], // step depth/width/height
      color: OBSTACLE_PRESET_COLORS.stairs
    });
  } else if (kind === 'hurdle') {
    Object.assign(base, {
      name: 'Hurdle',
      position: [1.1, 0.0, 0.18],
      size: [0.04, 0.55, 0.04],
      color: OBSTACLE_PRESET_COLORS.hurdle
    });
  } else if (kind === 'mesh') {
    Object.assign(base, {
      name: 'Custom Mesh',
      position: [1.0, 0.0, 0.2],
      size: [0.2, 0.2, 0.2],
      scale: [1, 1, 1],
      color: OBSTACLE_PRESET_COLORS.mesh,
      collisionProxy: 'box'
    });
  }

  return {
    ...base,
    ...overrides,
    position: [...(overrides.position ?? base.position)],
    rotationDeg: [...(overrides.rotationDeg ?? base.rotationDeg)],
    size: [...(overrides.size ?? base.size)],
    scale: [...(overrides.scale ?? base.scale)],
    friction: [...(overrides.friction ?? base.friction)],
    solref: [...(overrides.solref ?? base.solref)],
    solimp: [...(overrides.solimp ?? base.solimp)]
  };
}

function computeBodyInertia(obstacle) {
  const m = Math.max(0.05, Number(obstacle.mass) || 1.0);
  const [sx, sy, sz] = obstacle.size.map((v) => Math.max(0.02, Math.abs(Number(v) || 0.1)));
  if (obstacle.kind === 'sphere') {
    const i = 0.4 * m * sx * sx;
    return [i, i, i];
  }
  if (obstacle.kind === 'cylinder' || obstacle.kind === 'capsule') {
    const r = sx;
    const h = sy * 2;
    const iz = 0.5 * m * r * r;
    const ixy = (1 / 12) * m * (3 * r * r + h * h);
    return [ixy, ixy, iz];
  }
  // Box full extents = 2*s
  const wx = 2 * sx;
  const wy = 2 * sy;
  const wz = 2 * sz;
  return [
    (1 / 12) * m * (wy * wy + wz * wz),
    (1 / 12) * m * (wx * wx + wz * wz),
    (1 / 12) * m * (wx * wx + wy * wy)
  ];
}

function hexColorToRgba(hexColor, opacity = 1.0) {
  const cleaned = String(hexColor ?? OBSTACLE_PRESET_COLORS.box).replace('#', '').trim();
  const a = Math.max(0.05, Math.min(1, Number.isFinite(Number(opacity)) ? Number(opacity) : 1.0));
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16) / 255;
    const g = Number.parseInt(cleaned.slice(2, 4), 16) / 255;
    const b = Number.parseInt(cleaned.slice(4, 6), 16) / 255;
    return [r, g, b, a];
  }
  return [0.29, 0.31, 0.34, a];
}

function buildObstacleBodyElement(obstacle, meshAssetName) {
  const quat = eulerDegToQuat(...obstacle.rotationDeg);
  const rgba = formatVec(hexColorToRgba(obstacle.color, obstacle.opacity));
  const bodyChildren = [];

  if (obstacle.dynamic) {
    bodyChildren.push(createElement('freejoint', { name: `pg_obs_fj_${obstacle.id}` }));
    bodyChildren.push(createElement('inertial', {
      pos: '0 0 0',
      mass: formatNum(Math.max(0.05, Number(obstacle.mass) || 1.0)),
      diaginertia: formatVec(computeBodyInertia(obstacle))
    }));
  }

  const baseGeomAttrs = {
    rgba
  };
  if (obstacle.collidable) {
    baseGeomAttrs.contype = '3';
    baseGeomAttrs.conaffinity = '3';
    baseGeomAttrs.condim = String(obstacle.condim ?? 3);
    baseGeomAttrs.friction = formatVec(obstacle.friction ?? [0.9, 0.005, 0.0001]);
    baseGeomAttrs.solref = formatVec(obstacle.solref ?? [0.02, 1.0]);
    baseGeomAttrs.solimp = formatVec(obstacle.solimp ?? [0.9, 0.95, 0.001]);
    baseGeomAttrs.group = '0';
  } else {
    baseGeomAttrs.contype = '0';
    baseGeomAttrs.conaffinity = '0';
    baseGeomAttrs.group = '1';
    baseGeomAttrs.density = '0';
  }

  if (obstacle.kind === 'stairs') {
    const stepDepth = Math.max(0.05, Number(obstacle.size[0]) || 0.28);
    const stepHalfWidth = Math.max(0.1, Number(obstacle.size[1]) || 0.5);
    const stepHeight = Math.max(0.02, Number(obstacle.size[2]) || 0.07);
    for (let s = 0; s < 3; s++) {
      const h = stepHeight * (s + 1);
      bodyChildren.push(createElement('geom', {
        ...baseGeomAttrs,
        name: `pg_obs_${obstacle.id}_step_${s}`,
        type: 'box',
        pos: formatVec([s * stepDepth, 0, h * 0.5]),
        size: formatVec([stepDepth * 0.5, stepHalfWidth, h * 0.5])
      }));
    }
  } else if (obstacle.kind === 'mesh' && meshAssetName) {
    if (obstacle.collidable && obstacle.collisionProxy !== 'mesh') {
      // Visual mesh + collision proxy
      bodyChildren.push(createElement('geom', {
        name: `pg_obs_${obstacle.id}_vis`,
        type: 'mesh',
        mesh: meshAssetName,
        contype: '0',
        conaffinity: '0',
        group: '1',
        density: '0',
        rgba
      }));
      const proxyAttrs = {
        ...baseGeomAttrs,
        name: `pg_obs_${obstacle.id}_col`,
        group: '3',
        rgba: '0.5 0.6 0.7 0.25'
      };
      if (obstacle.collisionProxy === 'sphere') {
        proxyAttrs.type = 'sphere';
        proxyAttrs.size = formatNum(Math.max(0.04, obstacle.size[0] || 0.2));
      } else {
        proxyAttrs.type = 'box';
        proxyAttrs.size = formatVec(obstacle.size.map((v) => Math.max(0.03, Math.abs(v) || 0.15)));
      }
      bodyChildren.push(createElement('geom', proxyAttrs));
    } else {
      bodyChildren.push(createElement('geom', {
        ...baseGeomAttrs,
        name: `pg_obs_${obstacle.id}_mesh`,
        type: 'mesh',
        mesh: meshAssetName
      }));
    }
  } else if (obstacle.kind === 'sphere') {
    bodyChildren.push(createElement('geom', {
      ...baseGeomAttrs,
      name: `pg_obs_${obstacle.id}_geom`,
      type: 'sphere',
      size: formatNum(Math.max(0.02, Math.abs(obstacle.size[0]) || 0.14))
    }));
  } else if (obstacle.kind === 'cylinder') {
    bodyChildren.push(createElement('geom', {
      ...baseGeomAttrs,
      name: `pg_obs_${obstacle.id}_geom`,
      type: 'cylinder',
      size: `${formatNum(Math.max(0.02, Math.abs(obstacle.size[0]) || 0.12))} ${formatNum(Math.max(0.02, Math.abs(obstacle.size[1]) || 0.2))}`
    }));
  } else if (obstacle.kind === 'capsule') {
    bodyChildren.push(createElement('geom', {
      ...baseGeomAttrs,
      name: `pg_obs_${obstacle.id}_geom`,
      type: 'capsule',
      size: `${formatNum(Math.max(0.02, Math.abs(obstacle.size[0]) || 0.08))} ${formatNum(Math.max(0.02, Math.abs(obstacle.size[1]) || 0.2))}`
    }));
  } else {
    // box, ramp, hurdle, fallback
    bodyChildren.push(createElement('geom', {
      ...baseGeomAttrs,
      name: `pg_obs_${obstacle.id}_geom`,
      type: 'box',
      size: formatVec(obstacle.size.map((v) => Math.max(0.015, Math.abs(v) || 0.15)))
    }));
  }

  return createElement('body', {
    name: `pg_obs_${obstacle.id}`,
    pos: formatVec(obstacle.position),
    quat: formatVec(quat)
  }, bodyChildren);
}

function ensureSection(doc, tagName) {
  let sec = findChild(doc, tagName);
  if (!sec) {
    sec = createElement(tagName);
    doc.children.push(sec);
  }
  return sec;
}

/**
 * Compose the final MuJoCo scene XML string combining the uploaded robot (URDF-compiled or MJCF),
 * studio floor/lighting, physics options, and custom obstacles/meshes.
 */
export function composePlaygroundSceneXml({
  robotAnalysis,
  robotOptions = {},
  simConfig = {},
  obstacles = [],
  sceneMeshPrefix = 'custom_scene'
}) {
  if (!robotAnalysis) {
    throw new Error('Robot model analysis is required before composing scene');
  }

  let doc;
  let addedActuators = 0;
  if (robotAnalysis.format === 'urdf') {
    doc = compileUrdfToMjcfElement(robotAnalysis, robotOptions);
  } else {
    doc = cloneElement(robotAnalysis.resolvedDoc);
    // Apply root position override only to the primary robot body (never auxiliary bodies like balls)
    if (Array.isArray(robotOptions.rootPos) && robotOptions.rootPos.length >= 3) {
      const worldbody = findChild(doc, 'worldbody');
      const rootBody = (
        robotAnalysis.rootLinkName
          ? findChildren(worldbody, 'body').find((b) => b.attrs?.name === robotAnalysis.rootLinkName)
          : null
      ) ?? findPrimaryRobotBody(worldbody);
      if (rootBody) {
        rootBody.attrs.pos = formatVec(robotOptions.rootPos);
      }
    }
    // Auto-inject missing actuators if requested
    if (robotOptions.autoInjectActuators !== false) {
      const missingActJoints = robotAnalysis.joints.filter((j) => !j.hasActuator);
      if (missingActJoints.length > 0) {
        const actuatorSec = ensureSection(doc, 'actuator');
        for (const j of missingActJoints) {
          actuatorSec.children.push(createElement('motor', {
            name: `motor_${j.name}`,
            joint: j.name,
            ctrllimited: 'true',
            ctrlrange: '-100 100'
          }));
          addedActuators += 1;
        }
      }
    }
  }

  const hasDynamicObstacle = obstacles.some((obs) => Boolean(obs?.dynamic));
  if (addedActuators > 0 || hasDynamicObstacle) {
    // Drop pre-existing <keyframe> blocks when nq/nu changes so MuJoCo won't reject stale lengths
    doc.children = doc.children.filter((c) => c.tag !== 'keyframe');
  }

  // Option settings
  const timestep = Number(simConfig.timestep) > 0 ? Number(simConfig.timestep) : 0.005;
  const integrator = simConfig.integrator || 'implicitfast';
  let optionEl = findChild(doc, 'option');
  if (!optionEl) {
    optionEl = createElement('option', {});
    doc.children.unshift(optionEl);
  }
  optionEl.attrs.timestep = formatNum(timestep);
  optionEl.attrs.integrator = integrator;
  if (!optionEl.attrs.iterations) optionEl.attrs.iterations = '50';
  if (!optionEl.attrs.ls_iterations) optionEl.attrs.ls_iterations = '20';

  const assetSec = ensureSection(doc, 'asset');
  const worldbodySec = ensureSection(doc, 'worldbody');

  // Ensure ground plane exists with contype=3 conaffinity=3 so both robot (bit 0) and obstacles (bits 0,1) collide
  let hasPlane = false;
  let hasLight = false;
  walkElements(worldbodySec, (el) => {
    if (el.tag === 'geom' && el.attrs?.type === 'plane') {
      hasPlane = true;
      if (el.attrs.contype === undefined) el.attrs.contype = '3';
      if (el.attrs.conaffinity === undefined) el.attrs.conaffinity = '3';
    } else if (el.tag === 'light') {
      hasLight = true;
    }
  });

  if (!hasPlane) {
    assetSec.children.push(
      createElement('texture', {
        name: 'pg_grid',
        type: '2d',
        builtin: 'checker',
        rgb1: '0.10 0.10 0.10',
        rgb2: '0.14 0.14 0.14',
        width: '512',
        height: '512',
        mark: 'edge',
        markrgb: '0.35 0.35 0.35'
      }),
      createElement('material', {
        name: 'pg_grid_mat',
        texture: 'pg_grid',
        texrepeat: '2 2',
        texuniform: 'true',
        reflectance: '0.15'
      })
    );
    worldbodySec.children.unshift(createElement('geom', {
      name: 'pg_floor',
      type: 'plane',
      size: '0 0 0.05',
      pos: '0 0 0',
      material: 'pg_grid_mat',
      contype: '3',
      conaffinity: '3',
      condim: '3',
      friction: '1 0.005 0.0001'
    }));
  }

  if (!hasLight) {
    worldbodySec.children.unshift(createElement('light', {
      name: 'pg_key_light',
      pos: '1 -1.5 4',
      dir: '-0.25 0.35 -1',
      directional: 'true',
      diffuse: '0.85 0.85 0.85',
      specular: '0.3 0.3 0.3',
      castshadow: 'true'
    }));
  }

  // Add custom scene meshes & obstacle bodies
  let meshAssetCounter = 0;
  for (const obs of obstacles) {
    let meshAssetName = null;
    if (obs.kind === 'mesh' && obs.meshFile) {
      meshAssetName = `pg_scene_mesh_${meshAssetCounter++}`;
      const filePath = sceneMeshPrefix ? `${sceneMeshPrefix}/${obs.meshFile}` : obs.meshFile;
      const scale = Array.isArray(obs.scale) ? obs.scale : [1, 1, 1];
      const meshAttrs = { name: meshAssetName, file: filePath };
      if (scale[0] !== 1 || scale[1] !== 1 || scale[2] !== 1) {
        meshAttrs.scale = formatVec(scale);
      }
      assetSec.children.push(createElement('mesh', meshAttrs));
    }
    worldbodySec.children.push(buildObstacleBodyElement(obs, meshAssetName));
  }

  return serializeXml(doc);
}
