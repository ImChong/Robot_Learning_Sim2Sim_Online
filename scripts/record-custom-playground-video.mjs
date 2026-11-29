#!/usr/bin/env node
/**
 * Deterministic video & screenshot recorder for Custom Sim2Sim Playground (#181).
 *
 * Outputs:
 *   - custom_playground_demo.mp4 + custom_playground_demo.webm (in VIDEO_DIR)
 *   - 4 PNG screenshots in docs/screenshots/
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const SAMPLE_ROOT = process.env.PLAYGROUND_SAMPLE_DIR || '/tmp/playground-test-assets';
const PREVIEW_PORT = Number(process.env.PREVIEW_PORT || 4174);
const BASE_URL = process.env.VITE_URL || `http://127.0.0.1:${PREVIEW_PORT}/?mode=playground`;
const CHROME_PATH = process.env.CHROME_PATH
  || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : '/usr/local/bin/google-chrome');
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const VIDEO_DIR = process.env.VIDEO_DIR
  || '/home/chong/.gemini/antigravity/brain/8ffe6ead-913c-4fcf-a3cf-22b7cd101c55';
const SHOTS_DIR = path.resolve('docs/screenshots');
const FPS = 16;
const STEPS_PER_FRAME = 3; // 3 * 20ms = 60ms sim time/frame (~0.96x real-time @ 16fps)

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHttpReady(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

const FIND_PG_EXPOSED_SRC = `() => {
  const app = document.querySelector('#app')?.__vue_app__;
  const root = app?._instance ?? app?._container?._vnode?.component;
  const stack = root ? [root] : [];
  while (stack.length) {
    const comp = stack.pop();
    if (!comp) continue;
    if (comp.exposed && typeof comp.exposed.getEngine === 'function') {
      return comp.exposed;
    }
    const q = [];
    if (comp.subTree) q.push(comp.subTree);
    while (q.length) {
      const vn = q.pop();
      if (!vn) continue;
      if (vn.component) stack.push(vn.component);
      if (vn.ssFallback) q.push(vn.ssFallback);
      if (Array.isArray(vn.children)) {
        for (const c of vn.children) {
          if (c && typeof c === 'object') q.push(c);
        }
      }
    }
  }
  return null;
}`;

async function evalExposed(page, fn, ...args) {
  return page.evaluate(
    (findSrc, fnSrc, fnArgs) => {
      const exposed = eval(findSrc)();
      if (!exposed) throw new Error('CustomPlayground exposed API not found');
      return eval(fnSrc)(exposed, ...fnArgs);
    },
    FIND_PG_EXPOSED_SRC,
    fn.toString(),
    args
  );
}

async function waitForExposed(page, timeoutMs = 30000) {
  await page.waitForFunction(
    (findSrc) => Boolean(eval(findSrc)()),
    { timeout: timeoutMs },
    FIND_PG_EXPOSED_SRC
  );
}

async function waitForRunning(page, expectedPolicyId = null, timeoutMs = 45000) {
  await page.waitForFunction(
    (findSrc, polId) => {
      const ex = eval(findSrc)();
      const eng = ex?.getEngine?.();
      if (!eng || !eng.running || !eng.policyRunner) return false;
      if (polId && eng.activePolicyConfig?.id !== polId) return false;
      return true;
    },
    { timeout: timeoutMs },
    FIND_PG_EXPOSED_SRC,
    expectedPolicyId
  );
}

async function clearWorkspaceViaDialog(page) {
  await page.click('[data-test="pg-tab-config"]');
  await page.click('[data-test="pg-clear-cache-btn"]');
  await page.waitForFunction(() => {
    const dlg = document.querySelector('dialog.pg-dialog');
    return Boolean(dlg && dlg.open);
  });
  await page.click('[data-test="pg-confirm-clear-btn"]');
  await page.waitForFunction((findSrc) => {
    const ex = eval(findSrc)();
    return (ex?.getConfig?.()?.policies?.length ?? -1) === 0;
  }, {}, FIND_PG_EXPOSED_SRC);
  await sleep(150);
}

async function uploadToInput(page, selector, files) {
  const el = await page.waitForSelector(selector);
  await el.uploadFile(...files);
}

async function listExtFiles(dir, exts) {
  const out = [];
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...(await listExtFiles(full, exts)));
    } else if (exts.some((ext) => e.name.toLowerCase().endsWith(ext))) {
      out.push(full);
    }
  }
  return out.sort();
}

async function enterCaptureMode(page) {
  await evalExposed(page, (ex) => {
    const eng = ex.getEngine();
    if (eng) {
      eng.paused = true;
      eng.renderer?.setAnimationLoop?.(null);
      if (eng.renderScale !== 1.0) {
        eng.setRenderScale?.(1.0);
      } else {
        eng._lastRenderTime = 0;
        eng.render();
      }
    }
  });
}

async function stepFrame(page, steps = STEPS_PER_FRAME) {
  return evalExposed(page, async (ex, count) => {
    const eng = ex.getEngine();
    if (!eng) return null;
    eng.paused = true;
    eng.renderer?.setAnimationLoop?.(null);
    for (let i = 0; i < count; i++) {
      if (eng.policyRunner) {
        await eng.stepOnce();
      }
    }
    eng._lastRenderTime = 0;
    eng.render();
    const snap = eng.getTelemetrySnapshot();
    const tel = ex.getTelemetry();
    Object.assign(tel, snap, {
      policyHz: Math.round(1 / Math.max(1e-4, eng.timestep * eng.decimation)),
      simStepHz: Math.round(1 / Math.max(1e-4, eng.timestep))
    });
    return snap;
  }, steps);
}

function encodeVideo(frameDir, outPath, codecArgs) {
  const result = spawnSync(
    FFMPEG,
    [
      '-y',
      '-framerate', String(FPS),
      '-i', path.join(frameDir, 'frame_%05d.jpg'),
      ...codecArgs,
      outPath
    ],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed for ${outPath}: ${result.stderr}`);
  }
}

async function main() {
  await fsp.mkdir(VIDEO_DIR, { recursive: true });
  await fsp.mkdir(SHOTS_DIR, { recursive: true });

  const frameDir = mkdtempSync(path.join(tmpdir(), 'pg-video-'));
  let frameIndex = 0;
  let serverProc = null;

  if (!process.env.VITE_URL) {
    serverProc = spawn(
      process.execPath,
      [path.resolve('node_modules/vite/bin/vite.js'), 'preview', '--port', String(PREVIEW_PORT), '--host', '127.0.0.1', '--strictPort'],
      { stdio: 'ignore', env: process.env }
    );
    await waitForHttpReady(`http://127.0.0.1:${PREVIEW_PORT}/`);
  }

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });

  const captureFrame = async (page) => {
    const fname = `frame_${String(frameIndex++).padStart(5, '0')}.jpg`;
    const dest = path.join(frameDir, fname);
    await page.screenshot({ path: dest, type: 'jpeg', quality: 85 });
    return dest;
  };

  const captureHold = async (page, count) => {
    const first = await captureFrame(page);
    for (let i = 1; i < count; i++) {
      const next = path.join(frameDir, `frame_${String(frameIndex++).padStart(5, '0')}.jpg`);
      fs.copyFileSync(first, next);
    }
  };

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await waitForExposed(page, 30000);
    await clearWorkspaceViaDialog(page);

    // =========================================================================
    // Segment 1: Berkeley Humanoid Lite Biped (URDF + STLs + Hot-Switch + Obstacles)
    // =========================================================================
    console.log('[Seg 1/3] Recording Berkeley Humanoid Lite Biped...');
    await page.click('[data-test="pg-tab-model"]');
    const berkeleyDir = path.join(SAMPLE_ROOT, 'berkeley_humanoid_lite_biped');
    const berkeleyFiles = await listExtFiles(berkeleyDir, ['.urdf', '.stl']);
    await uploadToInput(page, '[data-test="pg-robot-files-input"]', berkeleyFiles);
    await page.waitForFunction((findSrc) => Boolean(eval(findSrc)()?.getEngine?.()?.model), {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-config"]');
    await uploadToInput(page, '[data-test="pg-import-config-input"]', [
      path.resolve('public/examples/playground/berkeley_humanoid_lite_biped.playground.json')
    ]);
    await page.waitForFunction((findSrc) => eval(findSrc)()?.getConfig?.()?.policies?.length === 2, {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-policy"]');
    await page.click('[data-test="pg-policy-tab-pol_berkeley_50hz"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [path.join(berkeleyDir, 'policy_biped_50hz.onnx')]);
    await page.click('[data-test="pg-policy-tab-pol_berkeley_25hz"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [path.join(berkeleyDir, 'policy_biped_25hz_a.onnx')]);
    await page.click('[data-test="pg-policy-tab-pol_berkeley_50hz"]');

    // Show Model Upload tab briefly + capture Screenshot 1
    await page.click('[data-test="pg-tab-model"]');
    await enterCaptureMode(page);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'custom-playground-berkeley-urdf.png') });
    await captureHold(page, 16);

    // Start 50Hz walking
    await page.click('[data-test="pg-tab-run"]');
    await page.waitForFunction((findSrc) => Boolean(eval(findSrc)()?.getValidation?.()?.valid), {}, FIND_PG_EXPOSED_SRC);
    await page.click('[data-test="pg-run-start-btn"]');
    await waitForRunning(page, 'pol_berkeley_50hz', 30000);
    await enterCaptureMode(page);
    await evalExposed(page, (ex) => {
      ex.updateCommands({ vx: 0.45, vy: 0, yawRate: 0 });
    });
    for (let i = 0; i < 35; i++) {
      await stepFrame(page, STEPS_PER_FRAME);
      await captureFrame(page);
    }

    // Hot-switch live to 25Hz
    await page.click('[data-test="pg-hud-policy-pol_berkeley_25hz"]');
    await waitForRunning(page, 'pol_berkeley_25hz', 20000);
    await enterCaptureMode(page);
    for (let i = 0; i < 25; i++) {
      await stepFrame(page, STEPS_PER_FRAME);
      await captureFrame(page);
    }

    // Open Scene Editor, add static Box + dynamic Ball live, and kick dynamic ball
    await page.click('[data-test="pg-tab-scene"]');
    await page.click('[data-test="pg-add-obs-box"]');
    await sleep(200);
    await page.click('[data-test="pg-add-obs-sphere"]');
    await sleep(200);
    const berkPos = await evalExposed(page, (ex) => {
      const eng = ex.getEngine();
      eng.paused = true;
      return eng.getTelemetrySnapshot().rootPos;
    });
    await page.evaluate((bx, by) => {
      const setNumInput = (el, val) => {
        el.value = String(val);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setNumInput(document.querySelector('#obs-pos-x'), bx);
      setNumInput(document.querySelector('input[aria-label="Pos Y"]'), by);
    }, (berkPos[0] + 0.34).toFixed(2), berkPos[1].toFixed(2));
    await sleep(150);
    await enterCaptureMode(page);
    await evalExposed(page, (ex) => {
      ex.updateCommands({ vx: 0.6, vy: 0, yawRate: 0 });
    });

    let savedSceneShot = false;
    for (let i = 0; i < 55; i++) {
      const snap = await stepFrame(page, STEPS_PER_FRAME);
      await captureFrame(page);
      if (!savedSceneShot && (snap?.robotObstacleContacts > 0 || i === 28)) {
        await page.screenshot({ path: path.join(SHOTS_DIR, 'custom-playground-scene-obstacles.png') });
        if (snap?.robotObstacleContacts > 0) savedSceneShot = true;
      }
    }
    console.log(`  [ok] Seg 1 done (${frameIndex} total frames)`);

    // =========================================================================
    // Segment 2: Unitree G1 29-DoF URDF Isaac Lab 480D -> AMP 384D
    // =========================================================================
    console.log('[Seg 2/3] Recording Unitree G1 29-DoF Isaac Lab + AMP...');
    await clearWorkspaceViaDialog(page);
    await page.click('[data-test="pg-tab-model"]');
    const g1Dir = path.join(SAMPLE_ROOT, 'unitree_g1_isaaclab');
    const g1Files = await listExtFiles(g1Dir, ['.urdf', '.stl']);
    await uploadToInput(page, '[data-test="pg-robot-files-input"]', g1Files);
    await page.waitForFunction((findSrc) => Boolean(eval(findSrc)()?.getEngine?.()?.model), {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-config"]');
    await uploadToInput(page, '[data-test="pg-import-config-input"]', [
      path.resolve('public/examples/playground/unitree_g1_isaaclab_velocity.playground.json')
    ]);
    await page.waitForFunction((findSrc) => eval(findSrc)()?.getConfig?.()?.policies?.length === 2, {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-policy"]');
    await page.click('[data-test="pg-policy-tab-pol_g1_isaaclab_vel"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [path.join(g1Dir, 'policy.onnx')]);
    await page.click('[data-test="pg-policy-tab-pol_g1_amp_switch"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [
      path.resolve('public/examples/checkpoints/g1/walk_run_getup/model_60000.onnx')
    ]);
    await page.click('[data-test="pg-policy-tab-pol_g1_isaaclab_vel"]');

    // Capture Policy Config screenshot + hold
    await enterCaptureMode(page);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'custom-playground-policy-io.png') });
    await captureHold(page, 20);

    // Start Isaac Lab 480D walk
    await page.click('[data-test="pg-tab-run"]');
    await page.waitForFunction((findSrc) => Boolean(eval(findSrc)()?.getValidation?.()?.valid), {}, FIND_PG_EXPOSED_SRC);
    await page.click('[data-test="pg-run-start-btn"]');
    await waitForRunning(page, 'pol_g1_isaaclab_vel', 30000);
    await enterCaptureMode(page);
    await evalExposed(page, (ex) => {
      ex.updateCommands({ vx: 0.55, vy: 0, yawRate: 0 });
    });
    for (let i = 0; i < 45; i++) {
      await stepFrame(page, STEPS_PER_FRAME);
      await captureFrame(page);
    }

    // Live hot-switch to AMP 384D
    await page.click('[data-test="pg-hud-policy-pol_g1_amp_switch"]');
    await waitForRunning(page, 'pol_g1_amp_switch', 20000);
    await enterCaptureMode(page);
    for (let i = 0; i < 40; i++) {
      await stepFrame(page, STEPS_PER_FRAME);
      await captureFrame(page);
    }
    console.log(`  [ok] Seg 2 done (${frameIndex} total frames)`);

    // =========================================================================
    // Segment 3: Unitree Go2 MJCF Backflip
    // =========================================================================
    console.log('[Seg 3/3] Recording Unitree Go2 Backflip...');
    await clearWorkspaceViaDialog(page);
    await page.click('[data-test="pg-tab-model"]');
    const go2Dir = path.join(SAMPLE_ROOT, 'unitree_go2_backflip');
    const go2Files = await listExtFiles(go2Dir, ['.xml', '.obj']);
    await uploadToInput(page, '[data-test="pg-robot-files-input"]', go2Files);
    await page.waitForFunction((findSrc) => Boolean(eval(findSrc)()?.getEngine?.()?.model), {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-config"]');
    await uploadToInput(page, '[data-test="pg-import-config-input"]', [
      path.resolve('public/examples/playground/unitree_go2_backflip.playground.json')
    ]);
    await page.click('[data-test="pg-tab-policy"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [path.join(go2Dir, 'model_6000_actor.onnx')]);

    await page.click('[data-test="pg-tab-run"]');
    await page.waitForFunction((findSrc) => Boolean(eval(findSrc)()?.getValidation?.()?.valid), {}, FIND_PG_EXPOSED_SRC);
    await page.click('[data-test="pg-run-start-btn"]');
    await waitForRunning(page, 'pol_go2_backflip', 30000);
    await enterCaptureMode(page);
    for (let i = 0; i < 15; i++) {
      await stepFrame(page, STEPS_PER_FRAME);
      await captureFrame(page);
    }

    // Trigger Backflip!
    await page.click('[data-test="pg-hud-phase-btn"]');
    let savedGo2Shot = false;
    let peakZ = -Infinity;
    for (let i = 0; i < 45; i++) {
      const snap = await stepFrame(page, STEPS_PER_FRAME);
      await captureFrame(page);
      const z = snap?.rootPos?.[2] ?? 0;
      if (z > peakZ) peakZ = z;
      if (!savedGo2Shot && z > 0.48) {
        savedGo2Shot = true;
        await page.screenshot({ path: path.join(SHOTS_DIR, 'custom-playground-g1-go2.png') });
      }
    }
    if (!savedGo2Shot) {
      await page.screenshot({ path: path.join(SHOTS_DIR, 'custom-playground-g1-go2.png') });
    }
    console.log(`  Go2 backflip peakZ=${peakZ.toFixed(3)}m`);

    // Hold landing / post-flip recovery briefly
    for (let i = 0; i < 15; i++) {
      await stepFrame(page, STEPS_PER_FRAME);
      await captureFrame(page);
    }

    console.log(`Encoded ${frameIndex} frames @ ${FPS} fps -> MP4 + WebM...`);
    const outMp4 = path.join(VIDEO_DIR, 'custom_playground_demo.mp4');
    const outWebm = path.join(VIDEO_DIR, 'custom_playground_demo.webm');

    encodeVideo(frameDir, outMp4, ['-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p']);
    encodeVideo(frameDir, outWebm, ['-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0']);

    const mp4Size = fs.statSync(outMp4).size;
    const webmSize = fs.statSync(outWebm).size;
    console.log(`[ok] Video saved: ${outMp4} (${(mp4Size / 1024 / 1024).toFixed(2)} MB)`);
    console.log(`[ok] Video saved: ${outWebm} (${(webmSize / 1024 / 1024).toFixed(2)} MB)`);
  } finally {
    await browser.close();
    if (serverProc) {
      serverProc.kill('SIGKILL');
    }
    rmSync(frameDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n[FAILED]', err);
  process.exit(1);
});
