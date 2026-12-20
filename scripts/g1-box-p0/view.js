import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { createDepthSensor, geometry, setPose } from '../../src/simulation/g1Box/depth.js';

export function createView(sim, canvas) {
  const { data, model, mj } = sim;
  THREE.ColorManagement.enabled = true;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(31, 1, 0.04, 55);
  camera.up.set(0, 0, 1);
  camera.position.set(0.52, -4.1, 1.98);
  const orbit = new OrbitControls(camera, canvas);
  orbit.target.set(-0.26, -0.25, 0.54);
  orbit.maxPolarAngle = Math.PI * 0.48;
  orbit.minDistance = 1;
  orbit.maxDistance = 9;
  orbit.update();

  const geoms = new Map();
  const seen = new Set();
  const headId = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, 'head_link');
  const gloves = ['left', 'right'].map(side =>
    mj.mj_name2id(model, mj.mjtObj.mjOBJ_MESH.value, side + '_rubber_hand'));
  for (let g = 0; g < model.ngeom; g++) {
    if (model.geom_group[g] >= 3) continue;
    // The source contains identical visual and collision mesh geoms on several links.
    const meshId = model.geom_dataid[g];
    if (meshId >= 0 && seen.has(meshId)) continue;
    if (meshId >= 0) seen.add(meshId);
    const dark = model.geom_rgba[4*g] < 0.4 || gloves.includes(meshId);
    const floor = g === sim.floorGeom;
    const color = floor ? 0xc2ced9 : g === sim.boxGeom ? 0xf27a24 : dark ? 0x222931 : 0xf7f8fb;
    const mesh = new THREE.Mesh(geometry(model, g, mj.mjtGeom), new THREE.MeshStandardMaterial({
      color, metalness: floor ? 0 : 0.14, roughness: 0.55
    }));
    if (!mesh.geometry.hasAttribute('normal')) mesh.geometry.computeVertexNormals();
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = !floor;
    mesh.receiveShadow = true;
    if (g === sim.boxGeom) {
      const tape = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.126, 0.281),
        new THREE.MeshStandardMaterial({ color: 0xffbe62 }));
      tape.layers.set(1);
      mesh.add(tape);
    }
    geoms.set(g, mesh);
    scene.add(mesh);
  }
  // Like the tape and grid, the sensor housing is visible to the observer only.
  // The MJCF head shell leaves the sensor bay empty.
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.043, 0.085, 36)
    .rotateX(Math.PI/2).translate(-0.009, 0, 0.433),
    new THREE.MeshStandardMaterial({ color: 0x141a20, roughness: 0.23 }));
  housing.layers.set(1);
  housing.matrixAutoUpdate = false;
  scene.add(housing);
  const grid = new THREE.GridHelper(30, 120, 0x899cb3, 0x899cb3);
  grid.rotation.x = Math.PI/2;
  grid.position.z = 0.001;
  grid.material.transparent = true;
  grid.material.opacity = 0.29;
  grid.layers.set(1); // viewer-only, invisible to the depth camera
  camera.layers.enable(1);
  scene.add(grid, new THREE.HemisphereLight(0xffffff, 0xd2ddea, 0.63));
  const sun = new THREE.DirectionalLight(0xfff7e8, 0.69);
  sun.position.set(2.2, -3.5, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, far: 12 });
  sun.shadow.normalBias = 0.002;
  const rim = new THREE.DirectionalLight(0xd7ebff, 0.28);
  rim.position.set(-2, 2, 2);
  scene.add(sun, rim);

  function sync() {
    setPose(housing, data.xpos, data.xmat, headId);
    const p = data.geom_xpos, r = data.geom_xmat;
    for (const [id, mesh] of geoms) setPose(mesh, p, r, id);
  }

  const { capture } = createDepthSensor(sim, renderer);

  function draw() {
    sync();
    const { clientWidth: w, clientHeight: h } = canvas;
    if (canvas.width !== w || canvas.height !== h) {
      renderer.setSize(w, h, false);
      camera.aspect = w/h;
      camera.fov = Math.max(31, 34 / camera.aspect);
      camera.updateProjectionMatrix();
    }
    renderer.setClearColor(0xd6dfe8);
    renderer.render(scene, camera);
  }
  orbit.addEventListener('change', draw);
  return { capture, draw };
}
