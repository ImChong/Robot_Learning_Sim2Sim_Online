import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import loadMujoco from 'mujoco-js';

import {
  compileUrdfToMjcfText,
  findPrimaryRobotBody,
  inspectRobotBundle
} from '../src/simulation/customPlayground/urdfToMjcf.js';
import {
  composePlaygroundSceneXml,
  createObstaclePreset
} from '../src/simulation/customPlayground/sceneComposer.js';
import {
  findChild,
  findChildren,
  parseXmlDocument
} from '../src/simulation/customPlayground/xmlLite.js';

const enc = new TextEncoder();

test('urdfToMjcf handles zero inertia sanitization, .dae unsupported diagnostics, and MJCF include inlining', () => {
  const urdfText = `
<robot name="test_bot">
  <link name="base_link">
    <inertial><origin xyz="0 0 0" rpy="0 0.2 0"/><mass value="2.0"/><inertia ixx="0.05" iyy="0.06" izz="0.07" ixy="0" ixz="0" iyz="0"/></inertial>
    <visual><geometry><mesh filename="package://bot/meshes/base.dae"/></geometry></visual>
    <collision><geometry><box size="0.2 0.2 0.1"/></geometry></collision>
  </link>
  <link name="imu_link">
    <inertial><mass value="0"/><inertia ixx="0" iyy="0" izz="0" ixy="0" ixz="0" iyz="0"/></inertial>
  </link>
  <joint name="imu_joint" type="fixed"><parent link="base_link"/><child link="imu_link"/></joint>
  <link name="leg_link">
    <inertial><mass value="1.0"/><inertia ixx="0.01" iyy="0.01" izz="0.01" ixy="0" ixz="0" iyz="0"/></inertial>
    <collision><geometry><cylinder radius="0.03" length="0.3"/></geometry></collision>
  </link>
  <joint name="hip_joint" type="revolute">
    <parent link="base_link"/>
    <child link="leg_link"/>
    <axis xyz="0 1 0"/>
    <limit lower="-1.5" upper="1.5" effort="20" velocity="10"/>
  </joint>
</robot>`;

  const bundle = inspectRobotBundle(new Map([['robot.urdf', enc.encode(urdfText)]]), 'robot.urdf');
  assert.equal(bundle.analysis.joints.length, 1);
  assert.equal(bundle.analysis.joints[0].name, 'hip_joint');
  assert.ok(bundle.diagnostics.some((d) => d.code === 'urdf_zero_inertia_sanitized'));
  assert.ok(bundle.diagnostics.some((d) => d.code === 'urdf_unsupported_mesh_format'));

  const mjcfXml = compileUrdfToMjcfText(bundle.analysis, { skipUnsupportedMeshes: true });
  assert.match(mjcfXml, /balanceinertia="true"/);
  assert.match(mjcfXml, /fullinertia="/);
  assert.doesNotMatch(mjcfXml, /<inertial[^>]*quat="[^"]*"[^>]*fullinertia=/);
  assert.doesNotMatch(mjcfXml, /\.dae/);

  // Test MJCF <include> resolution
  const parentXml = `<mujoco model="inc_bot"><compiler meshdir="meshes"/><include file="sub/leg.xml"/><worldbody><body name="trunk"><geom type="box" size="0.1 0.1 0.1"/></body></worldbody></mujoco>`;
  const subXml = `<mujoco><worldbody><body name="foot"><joint name="knee" type="hinge"/><geom type="sphere" size="0.05"/></body></worldbody><actuator><motor name="m_knee" joint="knee"/></actuator></mujoco>`;
  const mjcfBundle = inspectRobotBundle(new Map([
    ['scene.xml', enc.encode(parentXml)],
    ['sub/leg.xml', enc.encode(subXml)]
  ]), 'scene.xml');
  assert.equal(mjcfBundle.analysis.joints.length, 1);
  assert.equal(mjcfBundle.analysis.joints[0].name, 'knee');
  assert.equal(mjcfBundle.analysis.joints[0].hasActuator, true);
});

test('g1_29dof_rev_1_0.urdf with repo STLs + obstacles compiles in MuJoCo WASM', async () => {
  const urdfPath = path.resolve('public/examples/playground/g1_29dof_rev_1_0.urdf');
  const urdfBytes = new Uint8Array(await fs.readFile(urdfPath));
  const assetsDir = path.resolve('public/examples/scenes/g1_amp/assets');
  const assetFiles = await fs.readdir(assetsDir);

  const fileMap = new Map([['g1_29dof_rev_1_0.urdf', urdfBytes]]);
  for (const name of assetFiles) {
    if (name.toLowerCase().endsWith('.stl')) {
      fileMap.set(`meshes/${name}`, new Uint8Array(await fs.readFile(path.join(assetsDir, name))));
    }
  }

  const bundle = inspectRobotBundle(fileMap, 'g1_29dof_rev_1_0.urdf');
  assert.equal(bundle.analysis.joints.length, 29);

  const box = createObstaclePreset('box', '_1', { collidable: true, dynamic: false });
  const ball = createObstaclePreset('sphere', '_2', { collidable: true, dynamic: true });
  const ghost = createObstaclePreset('capsule', '_3', { collidable: false, dynamic: false });
  const stairs = createObstaclePreset('stairs', '_4');
  const hurdle = createObstaclePreset('hurdle', '_5');
  const ramp = createObstaclePreset('ramp', '_6');
  const customMesh = createObstaclePreset('mesh', '_7', {
    meshFile: 'obstacle_rock.stl',
    collisionProxy: 'box'
  });

  const sceneXml = composePlaygroundSceneXml({
    robotAnalysis: bundle.analysis,
    robotOptions: { rootPos: [0, 0, 0.78], floatingBase: true },
    simConfig: { timestep: 0.005, integrator: 'implicitfast' },
    obstacles: [box, ball, ghost, stairs, hurdle, ramp, customMesh]
  });

  assert.match(sceneXml, /pg_obs_fj_/);
  assert.match(sceneXml, /contype="0" conaffinity="0"/);
  assert.match(sceneXml, /custom_scene\/obstacle_rock\.stl/);

  // Compile core robot + non-mesh obstacles in MuJoCo WASM
  const compileXml = composePlaygroundSceneXml({
    robotAnalysis: bundle.analysis,
    robotOptions: { rootPos: [0, 0, 0.78], floatingBase: true },
    simConfig: { timestep: 0.005, integrator: 'implicitfast' },
    obstacles: [box, ball, ghost, stairs, hurdle, ramp]
  });

  const mujoco = await loadMujoco();
  try { mujoco.FS.mkdir('/working'); } catch {}
  for (const [k, v] of fileMap) {
    const full = `/working/custom_robot/${k}`;
    const parts = full.split('/').slice(1, -1);
    let cur = '';
    for (const p of parts) {
      cur += `/${p}`;
      try { mujoco.FS.mkdir(cur); } catch {}
    }
    mujoco.FS.writeFile(full, v);
  }
  mujoco.FS.writeFile('/working/__unit_test__.xml', compileXml);
  const model = mujoco.MjModel.loadFromXML('/working/__unit_test__.xml');
  try {
    // 29 hinge joints + 1 robot freejoint (7) + 1 dynamic ball freejoint (7) = 43 qpos
    assert.equal(model.nq, 43);
    assert.equal(model.nv, 41);
    assert.equal(model.nu, 29);
  } finally {
    model.delete();
  }
});

function decodeCString(namesArray, addr) {
  let end = addr;
  while (end < namesArray.length && namesArray[end] !== 0) {
    end += 1;
  }
  return new TextDecoder('utf-8').decode(namesArray.subarray(addr, end));
}

test('microduck scene preserves include order, rootPos applies to trunk_base, and ball spawns separated in MuJoCo WASM', async () => {
  const sceneDir = path.resolve('public/examples/scenes/microduck');
  const assetsDir = path.join(sceneDir, 'assets');
  const fileMap = new Map([
    ['scene.xml', new Uint8Array(await fs.readFile(path.join(sceneDir, 'scene.xml')))],
    ['robot_allcollisions.xml', new Uint8Array(await fs.readFile(path.join(sceneDir, 'robot_allcollisions.xml')))]
  ]);
  for (const name of await fs.readdir(assetsDir)) {
    if (name.toLowerCase().endsWith('.stl')) {
      fileMap.set(`assets/${name}`, new Uint8Array(await fs.readFile(path.join(assetsDir, name))));
    }
  }

  const bundle = inspectRobotBundle(fileMap, 'scene.xml');
  assert.equal(bundle.analysis.rootLinkName, 'trunk_base');
  assert.deepEqual(bundle.analysis.suggestedRootPos, [0, 0, 0.12]);
  assert.equal(bundle.analysis.missingMeshes.length, 0);

  const sceneXml = composePlaygroundSceneXml({
    robotAnalysis: bundle.analysis,
    robotOptions: { rootPos: [0, 0, 0.125], floatingBase: true },
    simConfig: { timestep: 0.005, integrator: 'implicitfast' },
    obstacles: []
  });

  const parsed = parseXmlDocument(sceneXml);
  const worldbody = findChild(parsed, 'worldbody');
  const topBodies = findChildren(worldbody, 'body');
  assert.deepEqual(topBodies.map((b) => b.attrs?.name), ['trunk_base', 'ball']);
  assert.equal(topBodies[0].attrs?.pos, '0 0 0.125');
  assert.equal(topBodies[1].attrs?.pos, '0.32 0 0.05');

  const mujoco = await loadMujoco();
  try { mujoco.FS.mkdir('/working'); } catch {}
  for (const [k, v] of fileMap) {
    const full = `/working/custom_robot/${k}`;
    const parts = full.split('/').slice(1, -1);
    let cur = '';
    for (const p of parts) {
      cur += `/${p}`;
      try { mujoco.FS.mkdir(cur); } catch {}
    }
    mujoco.FS.writeFile(full, v);
  }
  mujoco.FS.writeFile('/working/__microduck_test__.xml', sceneXml);
  const model = mujoco.MjModel.loadFromXML('/working/__microduck_test__.xml');
  const data = new mujoco.MjData(model);
  try {
    assert.equal(model.nq, 28);
    assert.equal(model.nv, 26);
    assert.equal(model.nu, 14);

    const namesArray = new Uint8Array(model.names);
    const jntAdr = new Map();
    for (let j = 0; j < model.njnt; j++) {
      jntAdr.set(decodeCString(namesArray, model.name_jntadr[j]), model.jnt_qposadr[j]);
    }
    assert.equal(jntAdr.get('trunk_base_freejoint'), 0);
    assert.equal(jntAdr.get('ball_freejoint'), 21);

    mujoco.mj_forward(model, data);

    const bodyPos = new Map();
    for (let b = 1; b < model.nbody; b++) {
      const bName = decodeCString(namesArray, model.name_bodyadr[b]);
      bodyPos.set(bName, [data.xpos[b * 3 + 0], data.xpos[b * 3 + 1], data.xpos[b * 3 + 2]]);
    }
    const trunkPos = bodyPos.get('trunk_base');
    const ballPos = bodyPos.get('ball');
    assert.ok(trunkPos && ballPos);
    const dist = Math.hypot(
      trunkPos[0] - ballPos[0],
      trunkPos[1] - ballPos[1],
      trunkPos[2] - ballPos[2]
    );
    assert.ok(dist >= 0.30, `Expected trunk_base and ball separated by >= 0.30 m, got ${dist}`);

    let ballGeomId = -1;
    for (let g = 0; g < model.ngeom; g++) {
      if (decodeCString(namesArray, model.name_geomadr[g]) === 'ball_geom') {
        ballGeomId = g;
        break;
      }
    }
    assert.ok(ballGeomId >= 0);
    const ballBodyId = model.geom_bodyid[ballGeomId];
    let ballRobotContacts = 0;
    for (let i = 0; i < data.ncon; i++) {
      const c = data.contact.get(i);
      const b1 = model.geom_bodyid[c.geom1];
      const b2 = model.geom_bodyid[c.geom2];
      c.delete?.();
      if ((b1 === ballBodyId && b2 !== 0) || (b2 === ballBodyId && b1 !== 0)) {
        ballRobotContacts += 1;
      }
    }
    assert.equal(ballRobotContacts, 0, 'Ball should not contact any robot geom at initial spawn');
  } finally {
    data.delete();
    model.delete();
  }

  // Also verify adding a dynamic obstacle strips stale keyframes cleanly and compiles (28 + 7 = 35 qpos)
  const dynBall = createObstaclePreset('sphere', '_dyn', { dynamic: true });
  const sceneWithObsXml = composePlaygroundSceneXml({
    robotAnalysis: bundle.analysis,
    robotOptions: { rootPos: [0, 0, 0.125], floatingBase: true },
    simConfig: { timestep: 0.005, integrator: 'implicitfast' },
    obstacles: [dynBall]
  });
  mujoco.FS.writeFile('/working/__microduck_obs_test__.xml', sceneWithObsXml);
  const obsModel = mujoco.MjModel.loadFromXML('/working/__microduck_obs_test__.xml');
  try {
    assert.equal(obsModel.nq, 35);
    assert.equal(obsModel.nu, 14);
  } finally {
    obsModel.delete();
  }
});

test('findPrimaryRobotBody and composePlaygroundSceneXml target articulated trunk even when ball precedes it', () => {
  const xmlText = `
<mujoco model="ball_first_scene">
  <worldbody>
    <body name="ball" pos="0.4 0.1 0.05">
      <freejoint name="ball_freejoint"/>
      <geom type="sphere" size="0.05"/>
    </body>
    <body name="trunk_base" pos="0 0 0.12">
      <freejoint name="trunk_freejoint"/>
      <geom type="box" size="0.04 0.04 0.04"/>
      <body name="leg" pos="0 0 -0.05">
        <joint name="hip" type="hinge" axis="0 1 0"/>
        <geom type="capsule" size="0.01 0.03"/>
      </body>
    </body>
  </worldbody>
  <actuator>
    <motor name="m_hip" joint="hip"/>
  </actuator>
</mujoco>`;

  const bundle = inspectRobotBundle(new Map([['scene.xml', enc.encode(xmlText)]]), 'scene.xml');
  assert.equal(bundle.analysis.rootLinkName, 'trunk_base');
  assert.deepEqual(bundle.analysis.suggestedRootPos, [0, 0, 0.12]);

  const worldbody = findChild(bundle.analysis.resolvedDoc, 'worldbody');
  assert.equal(findPrimaryRobotBody(worldbody)?.attrs?.name, 'trunk_base');

  const outXml = composePlaygroundSceneXml({
    robotAnalysis: bundle.analysis,
    robotOptions: { rootPos: [0, 0, 0.2] },
    simConfig: { timestep: 0.005 },
    obstacles: []
  });
  const outDoc = parseXmlDocument(outXml);
  const outWorld = findChild(outDoc, 'worldbody');
  const bodies = findChildren(outWorld, 'body');
  assert.equal(bodies.find((b) => b.attrs?.name === 'ball')?.attrs?.pos, '0.4 0.1 0.05');
  assert.equal(bodies.find((b) => b.attrs?.name === 'trunk_base')?.attrs?.pos, '0 0 0.2');
});
