import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GOAL_HEIGHT } from './graspPhysics.js';
import { StudioVisualRig } from './studioVisuals.js';
import { disposeObject3D, disposeWebGLRenderer } from './hostDemoLifecycle.js';

// The drawings use millimetres. Scale the entire bench to the existing studio lighting rig.
function makeGripper(scene, x, color) {
  const bench = new THREE.Group();
  bench.scale.setScalar(0.01);
  bench.position.x = x;
  bench.rotation.y = -0.24;
  scene.add(bench);

  const linear = value => new THREE.Color(value).convertSRGBToLinear();
  const shell = new THREE.MeshStandardMaterial({ color: linear(0xe1e4ea), metalness: 0.38, roughness: 0.31 });
  const steel = new THREE.MeshStandardMaterial({ color: linear(0x9caabb), metalness: 0.83, roughness: 0.3 });
  const graphite = new THREE.MeshStandardMaterial({ color: linear(0x242935), metalness: 0.32, roughness: 0.42 });
  const rubber = new THREE.MeshStandardMaterial({ color: linear(0x0d1015), roughness: 0.85 });
  const accent = new THREE.MeshStandardMaterial({ color: linear(color), roughness: 0.42 });
  const light = new THREE.MeshBasicMaterial({ color: linear(0x56f6ba), toneMapped: false });

  function part(parent, shape, material, x, y, z) {
    const mesh = new THREE.Mesh(shape, material);
    material.fog = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  function box(parent, material, x, y, z, width, height, depth, radius = 1) {
    return part(parent, new RoundedBoxGeometry(width, height, depth, 2, radius), material, x, y, z);
  }
  function bolt(parent, x, y, z) {
    for (const [radius, sides, material] of [[1.9, 20, steel], [0.94, 6, rubber]]) {
      const head = part(parent, new THREE.CylinderGeometry(radius, radius, 0.7, sides), material, x, y, z);
      head.rotation.x = Math.PI / 2;
      z += 0.1;
    }
  }

  const wrist = new THREE.Group();
  bench.add(wrist);
  box(wrist, graphite, 0, 0, 0, 120, 12, 40, 2);
  box(wrist, steel, 0, -4, 0, 112, 3, 41);
  box(wrist, shell, 0, 10, 0, 118, 17, 40, 4);
  box(wrist, graphite, 0, 10, 20, 31, 8, 1.5);
  box(wrist, accent, 0, 10, 21, 26, 3, 1);
  for (const [y, radius, depth, material] of [
    [20, 18, 4, graphite], [23, 16, 2, accent], [26, 16, 5, steel], [30, 13, 4, graphite],
  ]) {
    part(wrist, new THREE.CylinderGeometry(radius, radius, depth, 48), material, 0, y, 0);
  }

  // The piston is a visual extension of the lift joint above the contact area.
  const shaft = part(wrist, new THREE.CylinderGeometry(8, 8, 400, 48), steel, 0, 232, 0);
  shaft.castShadow = false;
  for (const [y, r, h, mat] of [[240, 17, 9, graphite], [246, 17, 3, accent], [309, 17, 123, shell]]) {
    const sleeve = part(bench, new THREE.CylinderGeometry(r, r, h, 48), mat, 0, y, 0);
    sleeve.castShadow = false;
  }

  function finger(side) {
    const jaw = new THREE.Group();
    bench.add(jaw);
    bolt(wrist, side * 51, 10, 20);
    box(jaw, graphite, 0, 24, 0, 19, 6, 36);
    box(jaw, shell, side * 1.5, 0, 0, 9, 43, 35, 2);
    box(jaw, rubber, -side * 4.5, 0, 0, 3, 43, 35, 0.6);
    for (const y of [-14, 14]) bolt(jaw, side * 1.5, y, 17.5);
    const led = box(jaw, accent, side * 1.5, 0, 17.5, 3, 13, 1);
    return (pos, contact) => {
      place(jaw, pos);
      led.material = contact ? light : accent;
    };
  }
  const left = finger(-1);
  const right = finger(1);
  const cube = box(bench, new THREE.MeshStandardMaterial({ color: linear(0xf2a228), roughness: 0.49 }),
    0, 22, 0, 44, 44, 44, 1.8);

  // MuJoCo uses Z up and metres. The cube remains a sibling of the jaws even during a grasp.
  function place(object, [x, y, z]) {
    object.position.set(x * 1000, z * 1000, -y * 1000);
  }
  function update(frame) {
    place(wrist, frame.wristPos);
    left(frame.leftPos, frame.left);
    right(frame.rightPos, frame.right);
    place(cube, frame.blockPos);
    const [w, x, y, z] = frame.blockQuat;
    cube.quaternion.set(x, z, -y, w);
  }
  return { update, bench };
}

export function createGraspScene(viewport, stage, theme) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  viewport.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 280);
  camera.position.set(0, 3.1, 8);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.98, 0);
  controls.enablePan = false;
  controls.minZoom = 0.8;
  controls.maxZoom = 1.16;
  controls.minPolarAngle = 0.8;
  controls.maxPolarAngle = 1.5;
  controls.update();
  controls.saveState();

  const studio = new StudioVisualRig(scene, renderer, camera);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.MeshStandardMaterial());
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.setFloorAppearance = ({ texture, roughness, envMapIntensity }) => {
    Object.assign(floor.material, { map: texture, roughness, envMapIntensity, needsUpdate: true });
  };
  scene.add(floor);
  const arms = [makeGripper(scene, -0.98, 0xe47d2c), makeGripper(scene, 0.98, 0x287de6)];

  // Put the threshold in world space so the cubes can pass in front of the dashed line.
  const goal = new THREE.Vector3(0, GOAL_HEIGHT * 10, 0);
  const rule = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-4, goal.y, 0), new THREE.Vector3(4, goal.y, 0)]),
    new THREE.LineDashedMaterial({ dashSize: 0.032, gapSize: 0.024, toneMapped: false, fog: false })
  );
  rule.computeLineDistances();
  scene.add(rule);

  function draw() {
    renderer.render(scene, camera);
  }
  let scale, center;
  function syncCamera() {
    const { clientWidth: width, clientHeight: height } = viewport;
    const open = stage.clientWidth;
    // Keep the nearest cube above its caption when zooming or looking down at an angle.
    const tilt = controls.getPolarAngle();
    const depth = Math.abs(arms[1].bench.position.x * Math.sin(controls.getAzimuthalAngle())) + 0.32;
    const bottom = controls.target.y * Math.sin(tilt) + depth * Math.cos(tilt);
    const shift = Math.max(0, bottom * camera.zoom - 1.1) * scale;
    camera.setViewOffset(open, height, 0, height / 2 - center + shift, width, height);
    draw();
    const y = (1 - goal.clone().project(camera).y) * height / 2;
    stage.style.setProperty('--goal-y', y + 'px');
  }
  function setTheme(theme) {
    studio.applyTheme(theme, { reflectors: [floor] });
    rule.material.color.setHex(theme === 'dark' ? 0x777e8a : 0x8c8980).convertSRGBToLinear();
    scene.fog = new THREE.Fog(scene.fog.color, 8.1, 13.8);
    draw();
  }
  function resize() {
    const { clientWidth: width, clientHeight: height } = viewport;
    const open = stage.clientWidth;
    const margin = height < 400 ? 156 : 218;
    scale = Math.max(1, Math.min(open / 3.95, (height - margin) / 2.1));
    center = (height - (height < 400 ? 40 : 60)) / 2;
    const offset = open / (4 * scale);
    arms.forEach((arm, i) => arm.bench.position.x = i ? offset : -offset);
    controls.maxAzimuthAngle = Math.min(0.55, 0.5 / offset);
    controls.minAzimuthAngle = -controls.maxAzimuthAngle;
    camera.right = open / (2 * scale);
    camera.left = -camera.right;
    camera.top = height / (2 * scale);
    camera.bottom = -camera.top;
    controls.update();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    stage.style.setProperty('--bench-y', (center + scale * 1.1) + 'px');
    syncCamera();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  observer.observe(viewport);
  controls.addEventListener('change', syncCamera);
  resize();
  setTheme(theme);

  return {
    setTheme,
    update(frames) {
      arms.forEach((arm, i) => arm.update(frames[i]));
      draw();
    },
    resetView() {
      controls.reset();
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      studio.dispose();
      disposeObject3D(scene);
      disposeWebGLRenderer(renderer);
    }
  };
}
