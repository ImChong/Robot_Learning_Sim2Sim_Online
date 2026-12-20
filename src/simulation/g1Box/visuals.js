import * as THREE from 'three';
import { DROP_ZONE } from './metrics.js';

// Viewer only. The depth pass renders raw MJCF geoms, without these markers.
export function addCarryVisuals({ bodies, bodyIdByName }) {
  const world = bodies[0];
  if (world.getObjectByName('G1 drop zone')) return;
  const { x, y, radius } = DROP_ZONE;
  const marker = new THREE.Group();
  marker.name = 'G1 drop zone';
  marker.position.set(x, 0.003, -y);
  marker.rotation.x = -Math.PI / 2;
  const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.014, radius, 64),
    new THREE.MeshBasicMaterial({ color: 0x13b6a1, toneMapped: false }));
  const disk = new THREE.Mesh(new THREE.CircleGeometry(radius - 0.014, 64),
    new THREE.MeshBasicMaterial({ color: 0x13b6a1, toneMapped: false, transparent: true, opacity: 0.15, depthWrite: false }));
  marker.add(ring, disk);
  world.add(marker);

  const box = bodies[bodyIdByName.object].children[0];
  box.userData.__origRgba = [0.86, 0.35, 0.07, 1];
  box.material.color.setHex(0xdb5912);
  const tape = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.281, 0.126),
    new THREE.MeshStandardMaterial({ color: 0xffce79, roughness: 0.6 }));
  box.add(tape);

  // The supplied head shell has an open sensor bay.
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.043, 0.085, 36),
    new THREE.MeshStandardMaterial({ color: 0x0d1117, roughness: 0.38, envMapIntensity: 0.18 }));
  housing.position.set(-0.009, 0.433, 0);
  bodies[bodyIdByName.head_link].add(housing);
}
