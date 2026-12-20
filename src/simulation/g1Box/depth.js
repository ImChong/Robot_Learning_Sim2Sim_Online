import * as THREE from 'three';

// Keep the MJCF Z-up transforms intact. Never rotate vertices in the physics heap:
// the same meshes are used by MuJoCo for contacts.
export function geometry(model, g, types) {
  const [x, y, z] = model.geom_size.subarray(3*g, 3*g + 3);
  switch (model.geom_type[g]) {
    case types.mjGEOM_PLANE.value: return new THREE.PlaneGeometry(80, 80);
    case types.mjGEOM_BOX.value: return new THREE.BoxGeometry(2*x, 2*y, 2*z);
    case types.mjGEOM_SPHERE.value: return new THREE.SphereGeometry(x, 12, 8);
    case types.mjGEOM_CYLINDER.value: return new THREE.CylinderGeometry(x, x, 2*y, 24).rotateX(Math.PI/2);
    case types.mjGEOM_MESH.value: {
      const id = model.geom_dataid[g];
      const base = model.mesh_vertadr[id] * 3, count = model.mesh_vertnum[id] * 3;
      const face = model.mesh_faceadr[id] * 3, size = model.mesh_facenum[id] * 3;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(model.mesh_vert.slice(base, base + count), 3));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(model.mesh_face.subarray(face, face + size)), 1));
      return geo;
    }
    default: throw new Error('Unexpected G1 geom ' + g);
  }
}

export function setPose(object, position, rotation, id) {
  const j = 3*id, i = 9*id;
  object.matrix.set(
    rotation[i], rotation[i+1], rotation[i+2], position[j],
    rotation[i+3], rotation[i+4], rotation[i+5], position[j+1],
    rotation[i+6], rotation[i+7], rotation[i+8], position[j+2],
    0, 0, 0, 1
  );
  object.matrixWorldNeedsUpdate = true;
}

// Render only MJCF geometry, independent of the viewer's lighting, orbit, theme and overlays.
// The host renderer is shared, so restore its state even if WebGL readback fails.
export function createDepthSensor({ model, data, mj }, renderer) {
  const scene = new THREE.Scene();
  const geoms = new Map();
  // MuJoCo's D435 produces axial metric depth, not ray length or a perspective z-buffer.
  // Pack linear depth into two bytes for portable WebGL readback, with white = far.
  const sensor = new THREE.PerspectiveCamera(model.cam_fovy[0], 64/48, model.stat.extent * 0.01, 2.5);
  sensor.matrixAutoUpdate = false;
  const target = new THREE.WebGLRenderTarget(64, 48);
  const pixels = new Uint8Array(64 * 48 * 4);
  const depth = new THREE.ShaderMaterial({
    toneMapped: false,
    vertexShader: `
      varying float distanceZ;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.);
        distanceZ = -eye.z;
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: `
      varying float distanceZ;
      void main() {
        float v = floor(clamp(distanceZ, 0.168, 2.5) * (65535.0/2.5) + 0.5);
        gl_FragColor = vec4(floor(v/256.), mod(v,256.), 0., 255.)/255.;
      }`
  });

  const clearColor = new THREE.Color();
  function capture(out) {
    const p = data.geom_xpos, r = data.geom_xmat;
    for (const [id, mesh] of geoms) setPose(mesh, p, r, id);
    setPose(sensor, data.cam_xpos, data.cam_xmat, 0);
    const prev = renderer.getRenderTarget();
    renderer.getClearColor(clearColor);
    const alpha = renderer.getClearAlpha();
    const shadows = renderer.shadowMap.enabled;
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0xffffff, 1);
      renderer.shadowMap.enabled = false;
      renderer.render(scene, sensor);
      renderer.readRenderTargetPixels(target, 0, 0, 64, 48, pixels);
    } finally {
      renderer.setRenderTarget(prev);
      renderer.setClearColor(clearColor, alpha);
      renderer.shadowMap.enabled = shadows;
    }
    for (let y = 0; y < 48; ++y) {
      for (let x = 0; x < 64; ++x) {
        const i = ((47-y)*64+x)*4;
        out[y*64+x] = (pixels[i]*256 + pixels[i+1])/65535;
      }
    }
  }

  const seen = new Set();
  for (let g = 0; g < model.ngeom; ++g) {
    if (model.geom_group[g] >= 3) continue;
    const id = model.geom_dataid[g];
    if (id >= 0 && seen.has(id)) continue;
    if (id >= 0) seen.add(id);
    const mesh = new THREE.Mesh(geometry(model, g, mj.mjtGeom), depth);
    mesh.matrixAutoUpdate = false;
    geoms.set(g, mesh);
    scene.add(mesh);
  }

  return {
    capture,
    dispose() {
      for (const mesh of geoms.values()) mesh.geometry.dispose();
      target.dispose();
      depth.dispose();
    }
  };
}
