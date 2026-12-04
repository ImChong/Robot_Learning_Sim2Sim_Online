import * as THREE from 'three';
import {
  OBSTACLE_PRESET_COLORS,
  getSimulationThemeSettings,
  normalizeSimulationThemeName,
} from './theme.js';

const PRESET_SRGB_RGB = Object.values(OBSTACLE_PRESET_COLORS).map((hex) => {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
});

function toLinearColor(hex) {
  return new THREE.Color(hex).convertSRGBToLinear();
}

/**
 * Returns true if an obstacle geom RGBA matches one of the curated preset colors
 * within floating-point XML serialization tolerance (preserving user custom colors).
 */
export function isPresetObstacleColor(origRgba, tolerance = 0.025) {
  if (!Array.isArray(origRgba) || origRgba.length < 3) {
    return false;
  }
  const [r, g, b] = origRgba;
  return PRESET_SRGB_RGB.some(
    ([pr, pg, pb]) =>
      Math.abs(r - pr) <= tolerance
      && Math.abs(g - pg) <= tolerance
      && Math.abs(b - pb) <= tolerance
  );
}

/**
 * Classifies a MuJoCo robot or scene-prop mesh into a visual material role
 * while keeping translucent and chromatic brand meshes intact.
 */
export function classifyRobotPart({
  origRgba,
  bodyName = '',
  meshName = '',
  geomSize = [0, 0, 0],
  geomPos = [0, 0, 0],
} = {}) {
  const [r = 0.7, g = 0.7, b = 0.7, alpha = 1] = Array.isArray(origRgba) ? origRgba : [];
  if (alpha < 0.99) {
    return 'translucent';
  }

  const name = String(bodyName || '').toLowerCase();
  const mesh = String(meshName || '').toLowerCase();
  if (
    name.includes('rubber_hand')
    || name.includes('ankle_pitch_link')
    || mesh.includes('rubber_hand')
    || mesh.includes('ankle_pitch_link')
  ) {
    return 'frame';
  }

  const maxRgb = Math.max(r, g, b);
  const minRgb = Math.min(r, g, b);
  if (maxRgb - minRgb >= 0.15) {
    return 'chromatic';
  }
  if (maxRgb >= 0.38) {
    return 'shell';
  }

  const sizeY = Number(geomSize?.[1]) || 0;
  const ctrY = Number(geomPos?.[1]) || 0;

  const isLogo = name === 'logo_link'
    || name.includes('logo')
    || mesh === 'logo_link'
    || mesh.includes('logo')
    || (name.includes('torso') && !mesh.includes('head') && !mesh.includes('visor') && sizeY < 0.14 && ctrY > 0.08 && ctrY < 0.32);
  if (isLogo) {
    return 'frame';
  }

  const isHead = name === 'head_link'
    || name.includes('visor')
    || mesh === 'head_link'
    || mesh.includes('visor')
    || (name.includes('torso') && !isLogo && ctrY >= 0.30);
  if (isHead) {
    return 'visor';
  }

  return 'frame';
}

/**
 * Classifies a Custom Playground obstacle mesh, preserving user-chosen custom colors.
 */
export function classifyObstaclePart({ bodyName = '', geomType = '', geomPosY = 0, origRgba } = {}) {
  if (!isPresetObstacleColor(origRgba)) {
    return 'custom';
  }
  const name = String(bodyName || '').toLowerCase();
  if (name.includes('sphere') || geomType === 'SphereGeometry') {
    return 'focal';
  }
  if (name.includes('stairs') || (geomType === 'BoxGeometry' && geomPosY > 0.14)) {
    return 'structuralB';
  }
  return 'structuralA';
}

export function drawDotMatrixCanvas(canvas, floorSpec) {
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = floorSpec.base;
  ctx.fillRect(0, 0, 1024, 1024);

  // Deterministic subtle surface micro-grain
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 6000; i++) {
    const x = rand() * 1024;
    const y = rand() * 1024;
    const v = rand() > 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},0.02)`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Crisp 1.0m grid across the 2.0m tile (include both 0 and 1024 seams for seamless RepeatWrapping)
  ctx.strokeStyle = floorSpec.grid;
  ctx.globalAlpha = 0.88;
  ctx.lineWidth = 3;
  for (const p0 of [0, 512, 1024]) {
    ctx.beginPath();
    ctx.moveTo(p0, 0);
    ctx.lineTo(p0, 1024);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p0);
    ctx.lineTo(1024, p0);
    ctx.stroke();
  }
  ctx.globalAlpha = 1.0;

  // Dot-matrix calibration markers every 0.25m (128px), wrapped at 1024 edges
  for (let ix = 0; ix < 1024; ix += 128) {
    for (let iy = 0; iy < 1024; iy += 128) {
      const isMajor = (ix % 512 === 0) && (iy % 512 === 0);
      ctx.fillStyle = isMajor ? floorSpec.dotMajor : floorSpec.dotMinor;
      const radius = isMajor ? 6.2 : 3.6;
      ctx.beginPath();
      ctx.arc(ix, iy, radius, 0, Math.PI * 2);
      ctx.fill();
      if (ix === 0) {
        ctx.beginPath();
        ctx.arc(1024, iy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      if (iy === 0) {
        ctx.beginPath();
        ctx.arc(ix, 1024, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      if (ix === 0 && iy === 0) {
        ctx.beginPath();
        ctx.arc(1024, 1024, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

export function createDotMatrixFloorTexture(floorSpec, maxAnisotropy = 4) {
  const canvas = document.createElement('canvas');
  drawDotMatrixCanvas(canvas, floorSpec);
  const texture = new THREE.CanvasTexture(canvas);
  texture.encoding = THREE.sRGBEncoding;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = Math.max(1, Math.min(8, maxAnisotropy || 1));
  texture.needsUpdate = true;
  return texture;
}

function createSpotlightTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 4, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.38)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createStudioEnvMap(renderer, iblSpec) {
  const envScene = new THREE.Scene();
  const disposables = [];

  const roomGeo = new THREE.BoxGeometry(20, 12, 20);
  const roomMat = new THREE.MeshBasicMaterial({
    color: toLinearColor(iblSpec.room),
    side: THREE.BackSide,
  });
  disposables.push(roomGeo, roomMat);
  envScene.add(new THREE.Mesh(roomGeo, roomMat));

  const addSoftbox = (w, h, pos, look, colorHex, mul = 1.0) => {
    const color = toLinearColor(colorHex).multiplyScalar(mul);
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
    disposables.push(geo, mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...pos);
    mesh.lookAt(...look);
    envScene.add(mesh);
  };

  addSoftbox(12, 12, [0, 5.9, 0], [0, 0, 0], iblSpec.ceiling, 1.35);
  addSoftbox(5, 6, [5.5, 4.2, 5.0], [0, 0.8, 0], iblSpec.key, 2.6);
  addSoftbox(5, 5, [-6.0, 2.5, 3.0], [0, 0.8, 0], iblSpec.fill, 1.45);
  addSoftbox(7, 2.2, [-2.0, 3.2, -6.5], [0, 0.8, 0], iblSpec.rim, 2.2);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const renderTarget = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();

  for (const item of disposables) {
    item.dispose?.();
  }

  return renderTarget;
}

function applyPbrSpecToMaterial(mat, spec, preserveMapColor = false) {
  if (!mat) return;
  if (spec?.color && !preserveMapColor) {
    mat.color.copy(toLinearColor(spec.color));
  } else if (preserveMapColor) {
    mat.color.setRGB(1, 1, 1);
  }
  if (typeof spec?.metalness === 'number' && 'metalness' in mat) {
    mat.metalness = spec.metalness;
  }
  if (typeof spec?.roughness === 'number' && 'roughness' in mat) {
    mat.roughness = spec.roughness;
  }
  if (typeof spec?.envMapIntensity === 'number' && 'envMapIntensity' in mat) {
    mat.envMapIntensity = spec.envMapIntensity;
  }
  mat.needsUpdate = true;
}

function disposeObjectSubtree(root) {
  if (!root) return;
  root.traverse((obj) => {
    obj.geometry?.dispose?.();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        m.map?.dispose?.();
        m.dispose?.();
      }
    }
  });
}

/**
 * Manages shared visual styling (ACESFilmic, PMREM softbox IBL, SkyDome + FogExp2,
 * dynamic tracking key/fill/rim light rig, infinite dot-matrix floor, and robot/obstacle PBR)
 * across built-in demos and Custom Playground.
 */
export class StudioVisualRig {
  constructor(scene, renderer, camera) {
    this.scene = scene;
    this.renderer = renderer;
    this.camera = camera;
    this.themeName = 'dark';
    this._anchorX = 0;
    this._anchorZ = 0;
    this._envTarget = null;
    this._envThemeName = null;
    this._floorTexture = null;
    this._floorThemeName = null;
    this._disposed = false;

    this._rootGroup = new THREE.Group();
    this._rootGroup.name = 'StudioVisualRig';
    this.scene.add(this._rootGroup);

    this._skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(220, 24, 16),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        side: THREE.BackSide,
        fog: true,
        depthWrite: false,
      })
    );
    this._skyDome.name = 'StudioSkyDome';
    this._skyDome.castShadow = false;
    this._skyDome.receiveShadow = false;
    this._skyDome.frustumCulled = false;
    this._skyDome.renderOrder = -2;
    this._rootGroup.add(this._skyDome);

    this._spotlightTex = typeof document !== 'undefined' ? createSpotlightTexture() : null;
    this._spotlightMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 7.2),
      new THREE.MeshBasicMaterial({
        map: this._spotlightTex,
        color: 0x8ab8fa,
        transparent: true,
        opacity: 0.026,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this._spotlightMesh.name = 'StudioFloorSpotlight';
    this._spotlightMesh.rotation.x = -Math.PI / 2;
    this._spotlightMesh.position.set(0, 0.0012, 0);
    this._spotlightMesh.visible = false;
    this._rootGroup.add(this._spotlightMesh);

    this._hemiLight = new THREE.HemisphereLight(0xd4d6d8, 0x1f1f1f, 0.38);
    this._hemiLight.name = 'StudioHemiLight';
    this._rootGroup.add(this._hemiLight);

    this._keyLight = new THREE.DirectionalLight(0xfffcf7, 1.85);
    this._keyLight.name = 'StudioKeyLight';
    this._keyLight.castShadow = true;
    this._keyLight.shadow.mapSize.set(2048, 2048);
    this._keyLight.shadow.camera.near = 0.5;
    this._keyLight.shadow.camera.far = 16;
    this._keyLight.shadow.camera.left = -4.2;
    this._keyLight.shadow.camera.right = 4.2;
    this._keyLight.shadow.camera.top = 4.2;
    this._keyLight.shadow.camera.bottom = -4.2;
    this._keyLight.shadow.bias = -0.0004;
    this._keyLight.shadow.normalBias = 0.02;
    this._keyLight.shadow.radius = 3;
    this._rootGroup.add(this._keyLight);
    this._rootGroup.add(this._keyLight.target);

    this._fillLight = new THREE.DirectionalLight(0xdce4ef, 0.48);
    this._fillLight.name = 'StudioFillLight';
    this._rootGroup.add(this._fillLight);
    this._rootGroup.add(this._fillLight.target);

    this._rimLight = new THREE.DirectionalLight(0xf4f6fa, 0.92);
    this._rimLight.name = 'StudioRimLight';
    this._rootGroup.add(this._rimLight);
    this._rootGroup.add(this._rimLight.target);

    this._tmpSize = new THREE.Vector3();
    this._tmpCenter = new THREE.Vector3();
  }

  applyTheme(themeName, context = {}) {
    if (this._disposed || !this.scene || !this.renderer) return;

    const normalized = normalizeSimulationThemeName(themeName);
    this.themeName = normalized;
    const settings = getSimulationThemeSettings(normalized);

    if (this.camera && (this.camera.far || 100) < 280) {
      this.camera.far = 280;
      this.camera.updateProjectionMatrix();
    }

    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = settings.toneMappingExposure;

    const bgLinear = new THREE.Color().setRGB(...settings.backgroundRgb);
    const fogSrgb = new THREE.Color().setRGB(...(settings.fogRgb ?? settings.backgroundRgb));
    if (this.scene.background?.isColor) {
      this.scene.background.copy(bgLinear);
    } else {
      this.scene.background = bgLinear.clone();
    }
    // FogExp2 mixes in post-tonemapping framebuffer space, so match SkyDome (fog: true at r=220m) to fogRgb
    this.scene.fog = new THREE.FogExp2(0x000000, settings.fogDensity);
    this.scene.fog.color.copy(fogSrgb);
    this._skyDome.material.color.copy(bgLinear);

    if (this._envThemeName !== normalized || !this._envTarget) {
      this._envTarget?.dispose?.();
      this._envTarget = createStudioEnvMap(this.renderer, settings.ibl);
      this._envThemeName = normalized;
    }
    this.scene.environment = this._envTarget.texture;

    // Silence legacy and MJCF-baked scene lights so the studio rig stays calibrated
    if (context.ambientLight) context.ambientLight.intensity = 0;
    if (context.sonicHemi) context.sonicHemi.intensity = 0;
    if (context.sonicFill) context.sonicFill.intensity = 0;
    if (context.sonicRim) context.sonicRim.intensity = 0;
    for (const light of Object.values(context.lights ?? {})) {
      if (light) light.intensity = 0;
    }

    this._hemiLight.color.copy(toLinearColor(settings.lights.hemi.sky));
    this._hemiLight.groundColor.copy(toLinearColor(settings.lights.hemi.ground));
    this._hemiLight.intensity = settings.lights.hemi.intensity;

    this._keyLight.color.copy(toLinearColor(settings.lights.key.color));
    this._keyLight.intensity = settings.lights.key.intensity;

    this._fillLight.color.copy(toLinearColor(settings.lights.fill.color));
    this._fillLight.intensity = settings.lights.fill.intensity;

    this._rimLight.color.copy(toLinearColor(settings.lights.rim.color));
    this._rimLight.intensity = settings.lights.rim.intensity;

    this._applyFloor(settings, context.reflectors);
    this._applyBodyMaterials(settings, context);

    const anchorX = Number.isFinite(context.anchorX) ? context.anchorX : this._anchorX;
    const anchorZ = Number.isFinite(context.anchorZ) ? context.anchorZ : this._anchorZ;
    this.updateAnchor(anchorX, anchorZ, context.reflectors);
  }

  _applyFloor(settings, reflectors) {
    const floorList = reflectors ?? [];
    if (floorList.length === 0 || typeof document === 'undefined') {
      this._spotlightMesh.visible = false;
      return;
    }

    const needsNewFloorTexture = this._floorThemeName !== settings.themeName
      || !this._floorTexture
      || floorList.some((m) => m && m.material?.map !== this._floorTexture);

    if (needsNewFloorTexture) {
      this._floorTexture?.dispose?.();
      const maxAniso = this.renderer.capabilities?.getMaxAnisotropy?.() ?? 4;
      this._floorTexture = createDotMatrixFloorTexture(settings.floor, maxAniso);
      this._floorThemeName = settings.themeName;
    }

    for (const floorMesh of floorList) {
      if (!floorMesh) continue;
      if (floorMesh.userData.__studioBaseY === undefined) {
        floorMesh.userData.__studioBaseY = floorMesh.position.y;
      }
      floorMesh.scale.set(3, 3, 1);
      const uv = floorMesh.geometry?.attributes?.uv;
      if (uv && uv.count === 4) {
        uv.setXY(0, 0, 150);
        uv.setXY(1, 150, 150);
        uv.setXY(2, 0, 0);
        uv.setXY(3, 150, 0);
        uv.needsUpdate = true;
      }
      floorMesh.setFloorAppearance?.({
        texture: this._floorTexture,
        roughness: settings.floor.roughness,
        metalness: settings.floor.metalness,
        reflectivity: settings.floor.reflectivity,
        envMapIntensity: settings.floor.envMapIntensity,
        fog: true,
        fadeNear: settings.floor.fadeNear,
        fadeFar: settings.floor.fadeFar,
      });
    }

    if (settings.floor.spotlight) {
      this._spotlightMesh.material.color.copy(toLinearColor(settings.floor.spotlight.color));
      this._spotlightMesh.material.opacity = settings.floor.spotlight.opacity;
      this._spotlightMesh.visible = true;
    } else {
      this._spotlightMesh.visible = false;
    }
  }

  _applyBodyMaterials(settings, context) {
    const bodies = context.bodies ?? {};
    const isPlayground = Boolean(context.isPlayground);
    const obstacleBodyIds = context.obstacleBodyIds;

    for (const [bKey, bodyGroup] of Object.entries(bodies)) {
      if (!bodyGroup) continue;
      const bId = Number(bKey);
      const isObstacle = isPlayground && Boolean(obstacleBodyIds?.has?.(bId));

      // Deduplicate identical overlapping group-0/group-1 meshes on the same body (fixes G1 z-fighting)
      const seenGeomPos = [];
      for (const child of bodyGroup.children) {
        if (!child.isMesh || child.isReflector || !child.material) continue;

        const dup = seenGeomPos.some(
          (prev) => prev.geometry === child.geometry && prev.pos.distanceToSquared(child.position) < 1e-8
        );
        if (dup) {
          child.visible = false;
          continue;
        }
        seenGeomPos.push({ geometry: child.geometry, pos: child.position });

        const origVisible = child.userData.__origVisible;
        if (typeof origVisible === 'boolean') {
          child.visible = origVisible;
        }

        const origRgba = child.userData.__origRgba;
        if (!Array.isArray(origRgba) || origRgba.length < 3) continue;

        const hasMap = Boolean(child.material.map);
        const alpha = origRgba[3] ?? 1;

        if (alpha < 0.99) {
          child.material.transparent = true;
          child.material.opacity = alpha;
          if (!hasMap) {
            child.material.color.setRGB(origRgba[0], origRgba[1], origRgba[2]).convertSRGBToLinear();
          }
          applyPbrSpecToMaterial(child.material, settings.robot.translucent, hasMap);
          continue;
        }

        if (isObstacle) {
          const obsRole = classifyObstaclePart({
            bodyName: bodyGroup.name,
            geomType: child.geometry?.type,
            geomPosY: child.position.y,
            origRgba,
          });
          if (obsRole === 'custom') {
            if (!hasMap) {
              child.material.color.setRGB(origRgba[0], origRgba[1], origRgba[2]).convertSRGBToLinear();
            }
            applyPbrSpecToMaterial(child.material, settings.obstacles.custom, hasMap);
          } else {
            applyPbrSpecToMaterial(child.material, settings.obstacles[obsRole], hasMap);
          }
          continue;
        }

        if (!child.geometry.boundingBox) {
          child.geometry.computeBoundingBox();
        }
        const bb = child.geometry.boundingBox;
        if (bb) {
          bb.getSize(this._tmpSize);
          bb.getCenter(this._tmpCenter);
        } else {
          this._tmpSize.set(0, 0, 0);
          this._tmpCenter.set(0, 0, 0);
        }

        const partRole = classifyRobotPart({
          origRgba,
          bodyName: bodyGroup.name,
          meshName: child.userData.__meshName || '',
          geomSize: [this._tmpSize.x, this._tmpSize.y, this._tmpSize.z],
          geomPos: [
            this._tmpCenter.x + child.position.x,
            this._tmpCenter.y + child.position.y,
            this._tmpCenter.z + child.position.z,
          ],
        });

        if (partRole === 'chromatic') {
          if (!hasMap) {
            child.material.color.setRGB(origRgba[0], origRgba[1], origRgba[2]).convertSRGBToLinear();
          }
          applyPbrSpecToMaterial(child.material, settings.robot.chromatic, hasMap);
        } else {
          applyPbrSpecToMaterial(child.material, settings.robot[partRole], hasMap);
        }
      }
    }
  }

  /**
   * Keeps SkyDome, 2048px key shadow frustum, subtle spotlight, and 2m-snapped infinite
   * dot-matrix floor aligned around the robot while walking.
   */
  updateAnchor(x = 0, z = 0, reflectors = []) {
    if (this._disposed) return;
    const ax = Number.isFinite(x) ? x : 0;
    const az = Number.isFinite(z) ? z : 0;
    this._anchorX = ax;
    this._anchorZ = az;

    this._skyDome.position.set(ax, 0, az);
    this._spotlightMesh.position.set(ax, 0.0012, az);

    this._keyLight.position.set(ax + 3.4, 5.0, az + 3.2);
    this._keyLight.target.position.set(ax, 0.65, az);
    this._keyLight.target.updateMatrixWorld();

    this._fillLight.position.set(ax - 3.6, 2.8, az + 1.8);
    this._fillLight.target.position.set(ax, 0.7, az);
    this._fillLight.target.updateMatrixWorld();

    this._rimLight.position.set(ax - 2.2, 3.1, az - 3.5);
    this._rimLight.target.position.set(ax, 0.85, az);
    this._rimLight.target.updateMatrixWorld();

    // Snap reflector plane center to integer multiples of 2.0m tile width so dot-matrix never swims
    const snappedX = Math.round(ax / 2) * 2;
    const snappedZ = Math.round(az / 2) * 2;
    for (const reflector of reflectors ?? []) {
      if (!reflector) continue;
      const baseY = reflector.userData.__studioBaseY ?? reflector.position.y;
      reflector.position.set(snappedX, baseY, snappedZ);
      reflector.setAnchorXZ?.(ax, az);
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    this._envTarget?.dispose?.();
    this._envTarget = null;
    if (this.scene?.environment) {
      this.scene.environment = null;
    }

    this._floorTexture?.dispose?.();
    this._floorTexture = null;
    this._spotlightTex?.dispose?.();
    this._spotlightTex = null;

    if (this._rootGroup?.parent) {
      this._rootGroup.parent.remove(this._rootGroup);
    }
    disposeObjectSubtree(this._rootGroup);
    this._rootGroup = null;
  }
}
