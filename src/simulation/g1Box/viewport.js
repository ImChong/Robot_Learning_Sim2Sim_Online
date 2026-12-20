// Use logical CSS pixels for the observer camera. Neither the drawing-buffer
// resolution nor the D435 projection should change when a panel opens.
export function carryFraming(width, height, right, bottom) {
  const w = Math.max(width * 0.5, width - right);
  const h = Math.max(height * 0.3, height - bottom);
  const aspect = w / h;
  const portrait = width / height < 0.84;
  const goalWeight = portrait ? 0.4 : Math.max(0, Math.min(0.46, (1.7 - aspect) * 0.62));
  // Leave a little more room on the left, along the direction of travel.
  const bias = portrait ? 0.035 : Math.min(0.065, Math.max(0, (1.7 - aspect) * 0.14));
  return {
    portrait,
    offsetX: (width - w) / 2 - bias * w,
    offsetY: (height - h) / 2,
    zoom: Math.min(h, w / (portrait ? 0.7 : 0.98)) / height,
    goalWeight
  };
}

// Look diagonally along the route on phones, keeping both endpoints visible
// without scaling the robot down to fit a side-on shot.
export function carryCameraView(view, portrait) {
  return portrait ? {
    ...view,
    target: [-0.26, 0.43, 0.25],
    cameraPosition: [-1.94, 1.64, 2.83],
    followHeight: 0.43
  } : view;
}

export function observeCarryViewport(host, runner, panel) {
  const { camera, container, dragStateManager } = host;
  const initialZoom = camera.zoom;
  let portrait = false;
  function resetView() {
    // Flush OrbitControls' remaining momentum before applying the new view.
    if (host.controls.enableDamping) {
      host.controls.enableDamping = false;
      host.controls.update();
      host.controls.enableDamping = true;
    }
    host.resetCameraView(carryCameraView(runner.config.view, portrait));
  }
  // A touch that starts on G1 should still orbit or pinch, never pull a limb.
  dragStateManager.ignoreTouch = true;
  // OrbitControls handles pointer movement. Cancel native scrolling on this
  // canvas so that a flick doesn't consume the next tap as a scroll stop.
  const canvas = host.renderer.domElement;
  const preventScroll = event => {
    if (event.cancelable) event.preventDefault();
  };
  canvas.addEventListener('touchmove', preventScroll, { passive: false });
  const fit = () => {
    if (!panel.isConnected || host.policyRunner !== runner) return;
    const frame = container.getBoundingClientRect();
    const controls = panel.getBoundingClientRect();
    if (!frame.width || !frame.height) return;
    const docked = panel.classList.contains('controls-mobile') && !matchMedia('(orientation: landscape)').matches;
    const view = carryFraming(frame.width, frame.height,
      docked ? 0 : frame.right - controls.left, docked ? frame.bottom - controls.top : 0);
    if (portrait !== view.portrait) {
      portrait = view.portrait;
      resetView();
    }
    runner.goalWeight = view.goalWeight;
    host.followInitialized = false;
    camera.zoom = view.zoom;
    camera.setViewOffset(frame.width, frame.height, view.offsetX, view.offsetY, frame.width, frame.height);
  };
  const sizes = new ResizeObserver(fit);
  sizes.observe(container);
  sizes.observe(panel);
  window.visualViewport?.addEventListener('resize', fit);
  fit();
  return {
    resetView,
    disconnect() {
      sizes.disconnect();
      window.visualViewport?.removeEventListener('resize', fit);
      canvas.removeEventListener('touchmove', preventScroll);
      dragStateManager.ignoreTouch = false;
      camera.zoom = initialZoom;
      camera.clearViewOffset();
    }
  };
}
