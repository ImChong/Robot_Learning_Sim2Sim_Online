#!/usr/bin/env node
/**
 * End-to-end verification & demo video recording for Custom Playground's numbered
 * 1 -> 2 -> 3 -> 4 -> 5 workflow, live step checklist banners, empty-canvas roadmap,
 * and HUD next-step indicator.
 *
 * Uses in-repo G1 URDF + STL + 384D AMP assets (works offline, zero downloads).
 *
 * Usage:
 *   CHROME_PATH=/usr/bin/google-chrome VIDEO_DIR=/tmp/out node scripts/record-playground-workflow-video.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const PREVIEW_PORT = Number(process.env.PREVIEW_PORT || 4176);
const BASE_URL = process.env.VITE_URL || `http://127.0.0.1:${PREVIEW_PORT}/?mode=playground`;
const CHROME_PATH = process.env.CHROME_PATH
  || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : '/usr/local/bin/google-chrome');
const GPU_ARGS = process.env.CHROME_GPU !== '0' && fs.existsSync('/dev/dri/renderD128')
  ? ['--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--enable-gpu']
  : ['--enable-unsafe-swiftshader'];
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const VIDEO_DIR = process.env.VIDEO_DIR
  || '/home/chong/.gemini/antigravity/brain/9f47f06c-c8a2-4ef3-9c08-ed7f85e5acb5';
const SHOTS_DIR = path.resolve('docs/screenshots');
const FPS = 25;
const STEPS_PER_FRAME = 2; // 2 * 20ms = 40ms sim time/frame (exact 1x real-time @ 25fps)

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
  throw new Error(`Timed out waiting for preview server at ${url}`);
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
      if (!exposed) throw new Error('CustomPlayground exposed API not mounted');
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

async function uploadToInput(page, selector, files) {
  const el = await page.waitForSelector(selector);
  await el.uploadFile(...files);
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

async function assertTabsSingleRow(page, contextLabel) {
  const layout = await page.evaluate(() => {
    const tl = document.querySelector('.pg-tablist');
    if (!tl) return null;
    const tabs = [...tl.querySelectorAll('[role="tab"]')];
    const tops = tabs.map((t) => Math.round(t.getBoundingClientRect().top));
    return {
      scrollWidth: tl.scrollWidth,
      clientWidth: tl.clientWidth,
      sameRow: tops.every((y) => Math.abs(y - tops[0]) <= 2),
      nums: tabs.map((t) => t.querySelector('.pg-step-num')?.textContent?.trim()),
      labels: tabs.map((t) => t.querySelector('.pg-tab-label')?.textContent?.trim())
    };
  });
  assert.ok(layout, `Expected .pg-tablist at ${contextLabel}`);
  assert.equal(layout.sameRow, true, `Expected tabs on a single row at ${contextLabel}: ${JSON.stringify(layout)}`);
  assert.ok(
    layout.scrollWidth <= layout.clientWidth + 2,
    `Expected tabs to fit cleanly without horizontal overflow at ${contextLabel} (${layout.scrollWidth} > ${layout.clientWidth})`
  );
  assert.deepEqual(layout.nums, ['1', '2', '3', '4', '5']);
  return layout;
}

async function main() {
  await fsp.mkdir(VIDEO_DIR, { recursive: true });
  await fsp.mkdir(SHOTS_DIR, { recursive: true });

  const frameDir = mkdtempSync(path.join(tmpdir(), 'pg-wf-video-'));
  let frameIndex = 0;
  let serverProc = null;

  if (!process.env.VITE_URL) {
    serverProc = spawn(
      process.execPath,
      [path.resolve('node_modules/vite/bin/vite.js'), 'preview', '--port', String(PREVIEW_PORT), '--host', '127.0.0.1', '--strictPort'],
      { stdio: 'ignore', env: process.env }
    );
    await waitForHttpReady(BASE_URL);
  }

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', ...GPU_ARGS, '--window-size=1280,800']
  });

  const pageErrors = [];
  const consoleErrors = [];

  const captureFrame = async (page) => {
    const dest = path.join(frameDir, `frame_${String(frameIndex++).padStart(5, '0')}.jpg`);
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
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = req.url();
      if (
        url.includes('googletagmanager.com')
        || url.includes('google-analytics.com')
        || url.includes('stats.g.doubleclick.net')
      ) {
        req.respond({ status: 200, contentType: 'application/javascript', body: '' });
      } else {
        req.continue();
      }
    });
    page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        if (!txt.includes('favicon.ico')) {
          consoleErrors.push(`console.error: ${txt}`);
        }
      }
    });

    console.log('[1/8] Loading Custom Playground & checking first-visit numbered guide...');
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await waitForExposed(page, 30000);

    // Ensure Chinese UI first for walkthrough (button text shows "中文" when currently EN)
    const langText = await page.$eval('.language-toggle', (el) => el.textContent?.trim() ?? '');
    if (langText.includes('中文')) {
      await page.click('.language-toggle');
      await sleep(150);
    }

    await page.waitForFunction(() => Boolean(document.querySelector('[data-test="pg-guide-dialog"]')?.open), { timeout: 15000 });
    const guideNumbers = await page.evaluate(() => (
      [...document.querySelectorAll('.pg-guide-dot')].map((el) => el.textContent?.trim())
    ));
    assert.deepEqual(guideNumbers, ['1', '2', '3', '4', '5']);
    await captureHold(page, 25); // 1.0s

    // Skip guide -> empty-canvas roadmap & Step 1 checklist become visible
    await page.click('[data-test="pg-guide-skip-btn"]');
    await sleep(200);

    console.log('[2/8] Checking empty-canvas roadmap, numbered 1..5 tabs, and Step 1 todo list...');
    await page.waitForSelector('[data-test="pg-empty-roadmap"]', { timeout: 10000 });
    await assertTabsSingleRow(page, 'ZH desktop empty');
    const emptyState = await evalExposed(page, (ex) => {
      const wf = ex.getWorkflowState();
      return {
        progress: document.querySelector('[data-test="pg-setup-progress"]')?.textContent?.trim(),
        hudNext: document.querySelector('[data-test="pg-hud-next-step"]')?.textContent?.trim(),
        stepStatus: wf.currentStep.status,
        step1Done: wf.requiredDoneCount,
        checklistText: document.querySelector('[data-test="pg-step-banner"]')?.textContent?.trim()
      };
    });
    assert.ok(emptyState.progress?.includes('0/2'), `Expected 0/2 progress, got ${emptyState.progress}`);
    assert.equal(emptyState.stepStatus, 'todo');
    assert.ok(emptyState.hudNext?.includes('1.'), `Expected HUD next to point to Step 1, got ${emptyState.hudNext}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'custom-playground-workflow-step1.png') });
    await captureHold(page, 38); // 1.5s

    console.log('[3/8] Step 1: Uploading G1 URDF + STL assets -> 1/2 done...');
    const g1StlDir = path.resolve('public/examples/scenes/g1_amp/assets');
    const g1StlFiles = (await fsp.readdir(g1StlDir))
      .filter((n) => n.toLowerCase().endsWith('.stl'))
      .sort()
      .map((n) => path.join(g1StlDir, n));
    await uploadToInput(page, '[data-test="pg-robot-files-input"]', [
      path.resolve('public/examples/playground/g1_29dof_rev_1_0.urdf'),
      ...g1StlFiles
    ]);
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      return Boolean(ex?.getEngine?.()?.model) && ex?.getWorkflowState?.()?.stepsById?.model?.status === 'done';
    }, { timeout: 30000 }, FIND_PG_EXPOSED_SRC);
    await enterCaptureMode(page);
    await sleep(200);

    const afterStep1 = await page.evaluate(() => ({
      roadmapVisible: Boolean(document.querySelector('[data-test="pg-empty-roadmap"]')),
      progress: document.querySelector('[data-test="pg-setup-progress"]')?.textContent?.trim(),
      nextBtn: document.querySelector('[data-test="pg-step-next-btn"]')?.textContent?.trim(),
      hudNext: document.querySelector('[data-test="pg-hud-next-step"]')?.textContent?.trim()
    }));
    assert.equal(afterStep1.roadmapVisible, false, 'Empty roadmap must disappear once robot is loaded');
    assert.ok(afterStep1.progress?.includes('1/2'), `Expected 1/2 progress, got ${afterStep1.progress}`);
    assert.ok(afterStep1.nextBtn?.includes('2.'), `Expected Next CTA -> Step 2, got ${afterStep1.nextBtn}`);
    await captureHold(page, 35); // 1.4s

    console.log('[4/8] Step 2: Clicking Next CTA -> uploading 384D ONNX & verifying mismatch checklist...');
    await page.click('[data-test="pg-step-next-btn"]');
    await page.waitForFunction(() => (
      document.querySelector('[data-test="pg-tab-policy"]')?.getAttribute('aria-selected') === 'true'
    ), { timeout: 8000 });
    await captureHold(page, 20); // 0.8s showing 2.1 todo before ONNX upload

    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [
      path.resolve('public/examples/checkpoints/g1/walk_run_getup/model_60000.onnx')
    ]);
    await page.waitForFunction((findSrc) => {
      const wf = eval(findSrc)()?.getWorkflowState?.();
      return wf?.stepsById?.policy?.status === 'error';
    }, { timeout: 15000 }, FIND_PG_EXPOSED_SRC);
    await sleep(150);

    const mismatchBanner = await evalExposed(page, (ex) => {
      const polStep = ex.getWorkflowState().stepsById.policy;
      return {
        status: polStep.status,
        item21: polStep.items.find((i) => i.id === '2.1')?.state,
        item22State: polStep.items.find((i) => i.id === '2.2')?.state,
        item22Text: polStep.items.find((i) => i.id === '2.2')?.text
      };
    });
    assert.equal(mismatchBanner.item21, 'done');
    assert.equal(mismatchBanner.item22State, 'error');
    assert.ok(mismatchBanner.item22Text?.includes('384D'), `Expected 384D in 2.2 error, got ${mismatchBanner.item22Text}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, 'custom-playground-workflow-step2-todo.png') });
    await captureHold(page, 45); // 1.8s

    console.log('[5/8] Importing g1_amp_urdf.playground.json -> 2/2 Ready...');
    await uploadToInput(page, '[data-test="pg-policy-meta-input"]', [
      path.resolve('public/examples/playground/g1_amp_urdf.playground.json')
    ]);
    await page.waitForFunction((findSrc) => {
      const wf = eval(findSrc)()?.getWorkflowState?.();
      return wf?.allReady === true && wf?.stepsById?.policy?.status === 'done';
    }, { timeout: 15000 }, FIND_PG_EXPOSED_SRC);
    await sleep(150);

    const readyCheck = await page.evaluate(() => ({
      progress: document.querySelector('[data-test="pg-setup-progress"]')?.textContent?.trim(),
      nextBtn: document.querySelector('[data-test="pg-step-next-btn"]')?.textContent?.trim(),
      secondaryBtn: document.querySelector('[data-test="pg-step-secondary-btn"]')?.textContent?.trim()
    }));
    assert.ok(readyCheck.progress?.includes('2/2'), `Expected 2/2 progress, got ${readyCheck.progress}`);
    assert.ok(readyCheck.nextBtn?.includes('4.'), `Expected primary CTA -> Step 4, got ${readyCheck.nextBtn}`);
    assert.ok(readyCheck.secondaryBtn?.includes('3.'), `Expected secondary CTA -> Step 3, got ${readyCheck.secondaryBtn}`);
    await captureHold(page, 35); // 1.4s

    console.log('[6/8] Step 3 (Optional): Adding a sphere obstacle & jumping to Step 4...');
    await page.click('[data-test="pg-step-secondary-btn"]');
    await page.waitForFunction(() => (
      document.querySelector('[data-test="pg-tab-scene"]')?.getAttribute('aria-selected') === 'true'
    ), { timeout: 8000 });
    await captureHold(page, 18);
    await page.click('[data-test="pg-add-obs-sphere"]');
    await page.waitForFunction((findSrc) => (
      eval(findSrc)()?.getWorkflowState?.()?.stepsById?.scene?.status === 'done'
    ), { timeout: 10000 }, FIND_PG_EXPOSED_SRC);
    await enterCaptureMode(page);
    await captureHold(page, 25); // 1.0s

    await page.click('[data-test="pg-step-next-btn"]');
    await page.waitForFunction(() => (
      document.querySelector('[data-test="pg-tab-run"]')?.getAttribute('aria-selected') === 'true'
    ), { timeout: 8000 });
    await captureHold(page, 25); // 1.0s showing all 4 checklist items ready on Step 4

    console.log('[7/8] Step 4: Starting simulation & driving G1 forward...');
    await page.click('[data-test="pg-step-next-btn"]');
    await waitForRunning(page, null, 30000);
    await enterCaptureMode(page);
    await evalExposed(page, (ex) => {
      ex.updateCommands({ vx: 0.6, vy: 0, yawRate: 0 });
    });

    let lastSnap = null;
    for (let i = 0; i < 80; i++) {
      lastSnap = await stepFrame(page, STEPS_PER_FRAME);
      await captureFrame(page);
      if (i === 55) {
        await page.screenshot({ path: path.join(SHOTS_DIR, 'custom-playground-workflow-running.png') });
      }
    }
    assert.ok(lastSnap, 'Expected valid telemetry snapshot');
    assert.ok(lastSnap.rootPos[2] > 0.65, `Expected upright G1 > 0.65m, got ${lastSnap.rootPos[2]}`);
    assert.ok(lastSnap.rootPos[0] > 0.15, `Expected G1 forward walk > 0.15m, got ${lastSnap.rootPos[0]}`);
    const runningStep4Status = await evalExposed(page, (ex) => ex.getWorkflowState().stepsById.run.status);
    assert.equal(runningStep4Status, 'running');

    console.log('[8/8] Step 5, EN single-row tabs & 390x844 mobile check...');
    await page.click('[data-test="pg-tab-config"]');
    await page.waitForFunction(() => (
      document.querySelector('[data-test="pg-tab-config"]')?.getAttribute('aria-selected') === 'true'
    ), { timeout: 8000 });
    await captureHold(page, 20); // 0.8s

    // Switch to English & verify 5 tabs still sit cleanly on 1 row without overflow
    await page.click('.language-toggle');
    await sleep(150);
    const enLayout = await assertTabsSingleRow(page, 'EN desktop');
    console.log('  [ok] EN single-row tabs:', enLayout.labels);

    // Switch back to ZH mobile screenshot (matches Chinese issue prompt nicely too)
    await page.click('.language-toggle');
    await sleep(100);
    await page.click('[data-test="pg-tab-model"]');
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(250);
    await page.screenshot({ path: path.join(VIDEO_DIR, 'custom_playground_workflow_mobile.png') });

    const runtimeErrText = await page.evaluate(() => (
      document.querySelector('.pg-runtime-toast')?.textContent?.trim() ?? ''
    ));
    assert.equal(runtimeErrText, '', `Unexpected runtimeError toast: ${runtimeErrText}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);

    const outMp4 = path.join(VIDEO_DIR, 'custom_playground_workflow_demo.mp4');
    const outWebm = path.join(VIDEO_DIR, 'custom_playground_workflow_demo.webm');
    encodeVideo(frameDir, outMp4, ['-c:v', 'libx264', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']);
    encodeVideo(frameDir, outWebm, ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '34', '-pix_fmt', 'yuv420p', '-auto-alt-ref', '0']);
    console.log(`OK: ${frameIndex} frames @${FPS}fps -> ${outMp4} ${outWebm}`);
  } finally {
    await browser.close();
    rmSync(frameDir, { recursive: true, force: true });
    if (serverProc) {
      serverProc.kill('SIGKILL');
    }
  }
}

main().catch((err) => {
  console.error('[FAILED]', err);
  process.exit(1);
});
