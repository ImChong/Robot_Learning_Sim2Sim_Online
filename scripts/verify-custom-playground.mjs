#!/usr/bin/env node
/**
 * End-to-end headless Chrome verification for Custom Sim2Sim Playground (#181)
 * using 3 open-source robot models & ONNX policies from Robotics_Notebooks plus
 * built-in repository examples.
 *
 * Prerequisites:
 *   npm run build
 *   node scripts/fetch-playground-samples.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const SAMPLE_ROOT = process.env.PLAYGROUND_SAMPLE_DIR || '/tmp/playground-test-assets';
const PREVIEW_PORT = Number(process.env.PREVIEW_PORT || 4173);
const BASE_URL = process.env.VITE_URL || `http://127.0.0.1:${PREVIEW_PORT}/`;
const CHROME_PATH = process.env.CHROME_PATH
  || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : '/usr/local/bin/google-chrome');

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
      const findFn = eval(findSrc);
      const exposed = findFn();
      if (!exposed) {
        throw new Error('CustomPlayground exposed API not mounted');
      }
      const execFn = eval(fnSrc);
      return execFn(exposed, ...fnArgs);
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

async function waitForRunning(page, expectedPolicyId = null, timeoutMs = 60000) {
  try {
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
  } catch (err) {
    const diag = await page.evaluate((findSrc) => {
      const ex = eval(findSrc)();
      const eng = ex?.getEngine?.();
      const toast = document.querySelector('.pg-runtime-toast')?.textContent?.trim() || '';
      return {
        toast,
        activePolicyId: eng?.activePolicyConfig?.id ?? null,
        configActiveId: ex?.getConfig?.()?.activePolicyId ?? null,
        running: Boolean(eng?.running),
        paused: Boolean(eng?.paused),
        hasRunner: Boolean(eng?.policyRunner),
        validationErrors: ex?.getValidation?.()?.errors ?? []
      };
    }, FIND_PG_EXPOSED_SRC).catch(() => null);
    throw new Error(`${err.message} | diag=${JSON.stringify(diag)}`);
  }
}

async function stepPolicy(page, steps) {
  return evalExposed(page, async (ex, count) => {
    const eng = ex.getEngine();
    eng.paused = true;
    let maxZ = -Infinity;
    let minZ = Infinity;
    let maxTilt = 0;
    let maxObsContacts = 0;
    const obsHistory = {};
    for (let i = 0; i < count; i++) {
      await eng.stepOnce();
      const tel = eng.getTelemetrySnapshot();
      const z = tel.rootPos[2];
      if (z > maxZ) maxZ = z;
      if (z < minZ) minZ = z;
      const qw = tel.rootQuat[0] ?? 1;
      const tilt = 1 - Math.abs(qw);
      if (tilt > maxTilt) maxTilt = tilt;
      if (tel.robotObstacleContacts > maxObsContacts) {
        maxObsContacts = tel.robotObstacleContacts;
      }
      for (const [name, pos] of Object.entries(tel.obsBodyPositions || {})) {
        if (!obsHistory[name]) {
          obsHistory[name] = { start: pos.slice(), end: pos.slice() };
        } else {
          obsHistory[name].end = pos.slice();
        }
      }
    }
    eng._lastRenderTime = 0;
    eng.render();
    const last = eng.getTelemetrySnapshot();
    const obsDisplacements = {};
    for (const [name, h] of Object.entries(obsHistory)) {
      obsDisplacements[name] = Math.hypot(
        h.end[0] - h.start[0],
        h.end[1] - h.start[1],
        h.end[2] - h.start[2]
      );
    }
    return {
      ...last,
      maxZ,
      minZ,
      maxTilt,
      maxObsContacts,
      obsDisplacements
    };
  }, steps);
}

async function clearWorkspaceViaDialog(page) {
  await page.click('[data-test="pg-tab-config"]');
  await page.click('[data-test="pg-clear-cache-btn"]');
  await page.waitForFunction(() => {
    const dlg = document.querySelector('dialog.pg-dialog');
    return Boolean(dlg && dlg.open);
  });
  const dialogMetrics = await page.evaluate(() => {
    const dlg = document.querySelector('dialog.pg-dialog');
    const rect = dlg.getBoundingClientRect();
    return {
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height
      },
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight
      }
    };
  });
  const centerX = (dialogMetrics.rect.left + dialogMetrics.rect.right) / 2;
  const centerY = (dialogMetrics.rect.top + dialogMetrics.rect.bottom) / 2;
  assert.ok(
    Math.abs(centerX - dialogMetrics.viewport.width / 2) <= 2,
    `Reset dialog should be horizontally centered: ${JSON.stringify(dialogMetrics)}`
  );
  assert.ok(
    Math.abs(centerY - dialogMetrics.viewport.height / 2) <= 2,
    `Reset dialog should be vertically centered: ${JSON.stringify(dialogMetrics)}`
  );
  assert.ok(dialogMetrics.rect.left >= 12 && dialogMetrics.rect.top >= 12);
  assert.ok(dialogMetrics.rect.height < dialogMetrics.viewport.height * 0.6);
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

async function main() {
  for (const dir of [
    'berkeley_humanoid_lite_biped',
    'unitree_g1_isaaclab',
    'unitree_go2_backflip'
  ]) {
    const p = path.join(SAMPLE_ROOT, dir);
    if (!fs.existsSync(p)) {
      throw new Error(`Missing test assets at ${p}. Run: node scripts/fetch-playground-samples.mjs`);
    }
  }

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
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });

  const pageErrors = [];
  const consoleErrors = [];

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

    // 1. Built-in Demo smoke + mode switcher to Custom Playground
    console.log('[1/6] Checking built-in Demo route & mode switcher...');
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-test="nav-mode-playground"]', { timeout: 30000 });
    await page.waitForSelector('canvas', { timeout: 30000 });
    await sleep(1000);

    await page.click('[data-test="nav-mode-playground"]');
    await waitForExposed(page, 30000);
    console.log('  [ok] Switched cleanly to Custom Playground');

    // 2. First-visit Step-by-Step Guide auto-open, Skip, Reload non-auto-open, HUD trigger & tab sync
    console.log('[2/6] Verifying Step-by-Step Guide behavior & screenshot...');
    await page.waitForFunction(() => {
      const dlg = document.querySelector('[data-test="pg-guide-dialog"]');
      return Boolean(dlg && dlg.open);
    }, { timeout: 15000 });
    const assertGuideStep = async (expectedCounterPrefix, expectedTabTestId) => {
      const state = await page.evaluate((tabId) => {
        const dlg = document.querySelector('[data-test="pg-guide-dialog"]');
        const counter = document.querySelector('[data-test="pg-guide-counter"]')?.textContent?.trim() ?? '';
        const tabBtn = document.querySelector(`[data-test="${tabId}"]`);
        return {
          open: Boolean(dlg?.open),
          counter,
          tabSelected: tabBtn?.getAttribute('aria-selected')
        };
      }, expectedTabTestId);
      assert.equal(state.open, true, `Expected guide dialog open at ${expectedCounterPrefix}`);
      assert.ok(state.counter.includes(expectedCounterPrefix), `Expected counter "${expectedCounterPrefix}", got "${state.counter}"`);
      assert.equal(state.tabSelected, 'true', `Expected ${expectedTabTestId} aria-selected="true"`);
    };

    await assertGuideStep('1 / 5', 'pg-tab-model');
    await sleep(300);
    await fsp.mkdir(path.resolve('docs/screenshots'), { recursive: true });
    await page.screenshot({ path: path.resolve('docs/screenshots/custom-playground-guide-and-cases.png') });

    await page.click('[data-test="pg-guide-skip-btn"]');
    await page.waitForFunction(() => {
      const dlg = document.querySelector('[data-test="pg-guide-dialog"]');
      return Boolean(dlg && !dlg.open);
    });
    const seenVal = await page.evaluate(() => localStorage.getItem('rl-sim2sim-playground-guide-seen-v1'));
    assert.equal(seenVal, '1', 'Expected localStorage key saved after Skip');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForExposed(page, 30000);
    await sleep(300);
    const openAfterReload = await page.evaluate(() => Boolean(document.querySelector('[data-test="pg-guide-dialog"]')?.open));
    assert.equal(openAfterReload, false, 'Guide must NOT auto-open on subsequent visits');

    await page.click('[data-test="pg-open-guide-btn"]');
    await page.waitForFunction(() => Boolean(document.querySelector('[data-test="pg-guide-dialog"]')?.open));
    await assertGuideStep('1 / 5', 'pg-tab-model');

    const expectedSequence = [
      ['2 / 5', 'pg-tab-policy'],
      ['3 / 5', 'pg-tab-scene'],
      ['4 / 5', 'pg-tab-run'],
      ['5 / 5', 'pg-tab-config']
    ];
    for (const [counterText, tabId] of expectedSequence) {
      await page.click('[data-test="pg-guide-next-btn"]');
      await sleep(100);
      await assertGuideStep(counterText, tabId);
    }

    await page.click('[data-test="pg-guide-prev-btn"]');
    await sleep(100);
    await assertGuideStep('4 / 5', 'pg-tab-run');

    await page.click('[data-test="pg-guide-next-btn"]');
    await sleep(100);
    await assertGuideStep('5 / 5', 'pg-tab-config');

    await page.click('[data-test="pg-guide-finish-btn"]');
    await page.waitForFunction(() => {
      const dlg = document.querySelector('[data-test="pg-guide-dialog"]');
      return Boolean(dlg && !dlg.open);
    });
    await page.click('[data-test="pg-tab-model"]');
    console.log('  [ok] Guide first-visit auto-open, Skip, non-reopen reload, HUD re-open & 5-tab sync passed');

    // 3. All 5 built-in 1-click ready-to-load cases
    console.log('[3/6] Verifying all 5 built-in 1-click cases (Berkeley, G1 IsaacLab, Go2 Backflip, G1 AMP, MicroDuck)...');
    await page.click('[data-test="pg-example-berkeley-biped"]');
    await waitForRunning(page, 'pol_berkeley_50hz', 45000);
    await evalExposed(page, (ex) => { ex.updateCommands({ vx: 0.4, vy: 0, yawRate: 0 }); });
    const builtinBerk50 = await stepPolicy(page, 60);
    assert.ok(builtinBerk50.stepCount >= 60);
    assert.ok(builtinBerk50.rootPos.every(Number.isFinite));
    await page.click('[data-test="pg-hud-policy-pol_berkeley_25hz"]');
    await waitForRunning(page, 'pol_berkeley_25hz', 20000);
    const builtinBerk25 = await stepPolicy(page, 40);
    assert.ok(builtinBerk25.rootPos.every(Number.isFinite));
    console.log('  [ok] 1-click Berkeley Biped 50Hz->25Hz:', { rootPos: builtinBerk25.rootPos.map((v) => +v.toFixed(3)) });

    // 3b. ONNX Per-Index Input/Output Filterable Dropdowns & Stacking Verification
    console.log('  [subcheck] Verifying ONNX Per-Index input/output filtering, stacking & screenshots...');
    await page.click('[data-test="pg-tab-policy"]');
    await page.click('[data-test="pg-policy-tab-pol_berkeley_50hz"]');
    await page.click('[data-test="pg-input-mode-per-index"]');
    await page.waitForSelector('[data-test="pg-in-signal-select-0"]', { timeout: 10000 });
    const inBadgeMatch = await page.$eval('[data-test="pg-obs-dim-badge"]', (el) => el.textContent);
    assert.ok(inBadgeMatch.includes('45D / 45D'), `Expected 45D / 45D match in per_index mode, got: ${inBadgeMatch}`);

    await page.evaluate(() => {
      document.querySelector('[data-test="pg-obs-dim-badge"]')?.scrollIntoView({ block: 'start' });
    });
    await sleep(150);

    await page.click('[data-test="pg-in-signal-select-0"]');
    await page.waitForSelector('[data-test="pg-in-signal-select-0-search"]', { timeout: 5000 });
    await page.type('[data-test="pg-in-signal-select-0-search"]', 'grav');
    await sleep(150);

    const inPopoverCheck = await page.evaluate(() => {
      const panel = document.querySelector('.fs-panel:popover-open');
      if (!panel) return null;
      const r = panel.getBoundingClientRect();
      const opts = Array.from(panel.querySelectorAll('[role="option"]')).map((el) => el.getAttribute('data-value'));
      return {
        opts,
        rect: { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
        vw: window.innerWidth,
        vh: window.innerHeight
      };
    });
    assert.ok(inPopoverCheck, 'Expected input signal FilterableSelect popover to be open');
    assert.deepEqual(
      inPopoverCheck.opts,
      ['projected_gravity:0', 'projected_gravity:1', 'projected_gravity:2'],
      `Expected only gravity signals after typing "grav", got: ${JSON.stringify(inPopoverCheck.opts)}`
    );
    assert.ok(
      inPopoverCheck.rect.left >= 0 && inPopoverCheck.rect.right <= inPopoverCheck.vw
      && inPopoverCheck.rect.top >= 0 && inPopoverCheck.rect.bottom <= inPopoverCheck.vh,
      `Input dropdown clipped outside viewport: ${JSON.stringify(inPopoverCheck.rect)}`
    );
    await page.screenshot({ path: path.resolve('docs/screenshots/custom-playground-onnx-index-input.png') });
    await page.keyboard.press('Escape');
    await sleep(120);

    // Test per-index & global stacking live dimension computation
    await page.evaluate(() => {
      const setNum = (sel, val) => {
        const el = document.querySelector(sel);
        el.value = String(val);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setNum('[data-test="pg-in-stack-0"]', 2);
    });
    await page.waitForFunction(() => document.querySelector('[data-test="pg-obs-dim-badge"]')?.textContent?.includes('46'));
    await page.evaluate(() => {
      const el = document.querySelector('[data-test="pg-in-stack-0"]');
      el.value = '1';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.querySelector('[data-test="pg-obs-dim-badge"]')?.textContent?.includes('45D / 45D'));

    await page.evaluate(() => {
      const el = document.querySelector('[data-test="pg-input-global-stack"]');
      el.value = '2';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.querySelector('[data-test="pg-obs-dim-badge"]')?.textContent?.includes('90'));
    await page.evaluate(() => {
      const el = document.querySelector('[data-test="pg-input-global-stack"]');
      el.value = '1';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.querySelector('[data-test="pg-obs-dim-badge"]')?.textContent?.includes('45D / 45D'));

    // Run simulation directly in per_index mode
    await page.click('[data-test="pg-tab-run"]');
    await page.waitForSelector('[data-test="pg-run-apply-btn"]', { timeout: 5000 });
    await page.click('[data-test="pg-run-apply-btn"]');
    await waitForRunning(page, 'pol_berkeley_50hz', 30000);
    const berkPerIdxTel = await stepPolicy(page, 40);
    assert.ok(berkPerIdxTel.stepCount >= 40);
    assert.ok(berkPerIdxTel.rootPos.every(Number.isFinite));

    // Check output index FilterableSelect + output stacking
    await page.click('[data-test="pg-tab-policy"]');
    await page.waitForSelector('[data-test="pg-out-dim-badge"]', { timeout: 10000 });
    const outBadgeMatch = await page.$eval('[data-test="pg-out-dim-badge"]', (el) => el.textContent);
    assert.ok(outBadgeMatch.includes('12D / 12D'), `Expected 12D / 12D output match, got: ${outBadgeMatch}`);

    await page.evaluate(() => {
      document.querySelector('[data-test="pg-out-dim-badge"]')?.scrollIntoView({ block: 'start' });
    });
    await sleep(150);

    await page.click('[data-test="pg-out-joint-select-0"]');
    await page.waitForSelector('[data-test="pg-out-joint-select-0-search"]', { timeout: 5000 });
    await page.type('[data-test="pg-out-joint-select-0-search"]', 'hip');
    await sleep(150);

    const outPopoverCheck = await page.evaluate(() => {
      const panel = document.querySelector('.fs-panel:popover-open');
      if (!panel) return null;
      const r = panel.getBoundingClientRect();
      const opts = Array.from(panel.querySelectorAll('[role="option"]')).map((el) => el.getAttribute('data-value'));
      return {
        opts,
        rect: { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
        vw: window.innerWidth,
        vh: window.innerHeight
      };
    });
    assert.ok(outPopoverCheck, 'Expected output joint FilterableSelect popover to be open');
    assert.ok(outPopoverCheck.opts.length >= 4 && outPopoverCheck.opts.every((v) => v.includes('hip')), `Expected only hip joints after filtering "hip", got: ${JSON.stringify(outPopoverCheck.opts)}`);
    assert.ok(
      outPopoverCheck.rect.left >= 0 && outPopoverCheck.rect.right <= outPopoverCheck.vw
      && outPopoverCheck.rect.top >= 0 && outPopoverCheck.rect.bottom <= outPopoverCheck.vh,
      `Output dropdown clipped outside viewport: ${JSON.stringify(outPopoverCheck.rect)}`
    );
    await page.screenshot({ path: path.resolve('docs/screenshots/custom-playground-onnx-index-output.png') });
    await page.keyboard.press('Escape');
    await sleep(120);

    await page.evaluate(() => {
      const el = document.querySelector('[data-test="pg-output-stack-len"]');
      el.value = '2';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.querySelector('[data-test="pg-out-dim-badge"]')?.textContent?.includes('24'));
    await page.evaluate(() => {
      const el = document.querySelector('[data-test="pg-output-stack-len"]');
      el.value = '1';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.querySelector('[data-test="pg-out-dim-badge"]')?.textContent?.includes('12D / 12D'));
    await page.click('[data-test="pg-tab-model"]');
    console.log('  [ok] ONNX Per-Index input/output filtering, stacking & runtime simulation verified');

    await page.click('[data-test="pg-example-g1-isaaclab"]');
    await waitForRunning(page, 'pol_g1_isaaclab_vel', 45000);
    await evalExposed(page, (ex) => { ex.updateCommands({ vx: 0.5, vy: 0, yawRate: 0 }); });
    const builtinG1Lab = await stepPolicy(page, 60);
    assert.ok(builtinG1Lab.rootPos[2] > 0.65, `Expected 1-click G1 IsaacLab upright >0.65m, got ${builtinG1Lab.rootPos[2]}`);
    assert.ok(builtinG1Lab.rootPos[0] > 0.10, `Expected 1-click G1 forward x >0.10m, got ${builtinG1Lab.rootPos[0]}`);
    await page.click('[data-test="pg-hud-policy-pol_g1_amp_switch"]');
    await waitForRunning(page, 'pol_g1_amp_switch', 20000);
    const builtinG1Amp = await stepPolicy(page, 40);
    assert.ok(builtinG1Amp.rootPos[2] > 0.60, `Expected 1-click G1 AMP switch upright >0.60m, got ${builtinG1Amp.rootPos[2]}`);
    console.log('  [ok] 1-click G1 IsaacLab->AMP switch:', { rootPos: builtinG1Amp.rootPos.map((v) => +v.toFixed(3)) });

    await page.click('[data-test="pg-example-go2-backflip"]');
    await waitForRunning(page, 'pol_go2_backflip', 45000);
    const builtinGo2Stand = await stepPolicy(page, 35);
    assert.ok(builtinGo2Stand.rootPos[2] > 0.22, `Expected 1-click Go2 standing z >0.22m, got ${builtinGo2Stand.rootPos[2]}`);
    await page.click('[data-test="pg-hud-phase-btn"]');
    const builtinGo2Flip = await stepPolicy(page, 90);
    assert.ok(builtinGo2Flip.rootPos.every(Number.isFinite));
    assert.ok(
      builtinGo2Flip.maxZ > 0.35 || builtinGo2Flip.maxTilt > 0.15,
      `Expected dynamic 1-click Go2 jump/flip, got maxZ=${builtinGo2Flip.maxZ}, maxTilt=${builtinGo2Flip.maxTilt}`
    );
    console.log('  [ok] 1-click Go2 Backflip:', { maxZ: +builtinGo2Flip.maxZ.toFixed(3), maxTilt: +builtinGo2Flip.maxTilt.toFixed(3) });

    await page.click('[data-test="pg-example-g1-urdf"]');
    await waitForRunning(page, 'pol_g1_amp_walk', 45000);
    const g1BuiltinTel = await stepPolicy(page, 35);
    assert.ok(g1BuiltinTel.stepCount >= 35);
    assert.ok(g1BuiltinTel.rootPos.every(Number.isFinite));
    assert.ok(g1BuiltinTel.rootPos[2] > 0.60, `Expected G1 upright >0.60, got ${g1BuiltinTel.rootPos[2]}`);

    await page.click('[data-test="pg-example-microduck"]');
    await waitForRunning(page, 'pol_microduck_walk', 45000);
    const duckWalkTel = await stepPolicy(page, 25);
    assert.ok(duckWalkTel.stepCount >= 25);
    await page.click('[data-test="pg-hud-policy-pol_microduck_stand"]');
    await waitForRunning(page, 'pol_microduck_stand', 20000);
    const duckStandTel = await stepPolicy(page, 25);
    assert.ok(duckStandTel.stepCount >= 50);
    assert.ok(duckStandTel.rootPos.every(Number.isFinite));
    console.log('  [ok] 1-click G1 URDF & MicroDuck multi-policy live switch passed:', {
      rootPos: duckStandTel.rootPos.map((v) => +v.toFixed(3))
    });

    // 4. Suite 1: Berkeley Humanoid Lite Biped (Manual upload + Obstacles + Reload)
    console.log('[4/6] Verifying manual upload Suite 1: Berkeley Humanoid Lite Biped...');
    await clearWorkspaceViaDialog(page);
    const openAfterClear = await page.evaluate(() => Boolean(document.querySelector('[data-test="pg-guide-dialog"]')?.open));
    assert.equal(openAfterClear, false, 'Clearing workspace cache must not re-open the first-visit guide');
    await page.click('[data-test="pg-tab-model"]');
    const berkeleyDir = path.join(SAMPLE_ROOT, 'berkeley_humanoid_lite_biped');
    const berkeleyFiles = await listExtFiles(berkeleyDir, ['.urdf', '.stl']);
    await uploadToInput(page, '[data-test="pg-robot-files-input"]', berkeleyFiles);
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      const eng = ex?.getEngine?.();
      return (ex?.getConfig?.()?.policies?.[0]?.jointMappings?.length ?? 0) === 12 && Boolean(eng?.model);
    }, {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-policy"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [
      path.join(berkeleyDir, 'policy_biped_50hz.onnx')
    ]);
    await page.click('[data-test="pg-tab-config"]');
    await uploadToInput(page, '[data-test="pg-import-config-input"]', [
      path.resolve('public/examples/playground/berkeley_humanoid_lite_biped.playground.json')
    ]);
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      return ex?.getConfig?.()?.policies?.length === 2;
    }, {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-policy"]');
    await page.click('[data-test="pg-policy-tab-pol_berkeley_25hz"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [
      path.join(berkeleyDir, 'policy_biped_25hz_a.onnx')
    ]);
    await page.click('[data-test="pg-policy-tab-pol_berkeley_50hz"]');
    await page.click('[data-test="pg-tab-run"]');
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      return Boolean(ex?.getValidation?.()?.valid);
    }, {}, FIND_PG_EXPOSED_SRC);
    await page.click('[data-test="pg-run-start-btn"]');
    await waitForRunning(page, 'pol_berkeley_50hz', 30000);

    await evalExposed(page, (ex) => {
      ex.updateCommands({ vx: 0.4, vy: 0, yawRate: 0 });
    });
    const berk50Tel = await stepPolicy(page, 80);
    console.log('  Berkeley 50Hz stepped:', {
      stepCount: berk50Tel.stepCount,
      rootPos: berk50Tel.rootPos.map((v) => +v.toFixed(3))
    });
    assert.ok(berk50Tel.stepCount >= 80);
    assert.ok(berk50Tel.rootPos.every(Number.isFinite));

    // Hot-switch to 25Hz
    await page.click('[data-test="pg-hud-policy-pol_berkeley_25hz"]');
    await waitForRunning(page, 'pol_berkeley_25hz', 20000);
    const berk25Tel = await stepPolicy(page, 60);
    assert.ok(berk25Tel.rootPos.every(Number.isFinite));
    console.log('  Berkeley 25Hz stepped:', {
      stepCount: berk25Tel.stepCount,
      rootPos: berk25Tel.rootPos.map((v) => +v.toFixed(3))
    });

    // Live 3D Scene Editing: add static box + dynamic ball close in front of robot via UI inputs
    await page.click('[data-test="pg-tab-scene"]');
    await page.click('[data-test="pg-add-obs-box"]');
    await sleep(300);
    await page.click('[data-test="pg-add-obs-sphere"]');
    await sleep(300);

    // Pause first and read robot position, then set ball X/Y via SceneEditor inputs so robot walks into it
    const robotNow = await evalExposed(page, (ex) => {
      const eng = ex.getEngine();
      eng.paused = true;
      return eng.getTelemetrySnapshot().rootPos;
    });
    const ballX = (robotNow[0] + 0.35).toFixed(2);
    const ballY = robotNow[1].toFixed(2);
    await page.evaluate((bx, by) => {
      const setNumInput = (el, val) => {
        el.value = String(val);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setNumInput(document.querySelector('#obs-pos-x'), bx);
      setNumInput(document.querySelector('input[aria-label="Pos Y"]'), by);
    }, ballX, ballY);
    await sleep(250);
    await evalExposed(page, (ex) => {
      ex.updateCommands({ vx: 0.6, vy: 0, yawRate: 0 });
    });
    const berkObsTel = await stepPolicy(page, 100);
    console.log('  Berkeley + obstacles:', {
      totalContacts: berkObsTel.totalContacts,
      maxObsContacts: berkObsTel.maxObsContacts,
      obsDisplacements: berkObsTel.obsDisplacements
    });
    assert.ok(berkObsTel.totalContacts > 0, 'Expected physical contacts with floor/obstacles');
    const maxBallDisp = Math.max(0, ...Object.values(berkObsTel.obsDisplacements));
    assert.ok(
      berkObsTel.maxObsContacts > 0 || maxBallDisp > 0.01,
      `Expected obstacle collision or dynamic ball motion, got contacts=${berkObsTel.maxObsContacts}, disp=${maxBallDisp}`
    );

    // Check export button & IndexedDB/localStorage reload persistence
    await page.click('[data-test="pg-tab-config"]');
    await page.click('[data-test="pg-export-config-btn"]');
    await evalExposed(page, (ex) => ex.waitForAutoSave?.());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForExposed(page, 30000);
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      const eng = ex?.getEngine?.();
      return (ex?.getConfig?.()?.policies?.length ?? 0) === 2 && Boolean(eng?.model);
    }, { timeout: 30000 }, FIND_PG_EXPOSED_SRC);
    const openAfterSuite1Reload = await page.evaluate(() => Boolean(document.querySelector('[data-test="pg-guide-dialog"]')?.open));
    assert.equal(openAfterSuite1Reload, false, 'Suite 1 reload must keep guide closed');
    console.log('  [ok] Suite 1 reload restored Berkeley URDF + 2 policies + obstacles (guide stays closed)');

    // 5. Suite 2: Unitree G1 29-DoF Isaac Lab Velocity (480D) + AMP (384D)
    console.log('[5/6] Verifying manual upload Suite 2: Unitree G1 29-DoF Isaac Lab + AMP Multi-Policy...');
    await clearWorkspaceViaDialog(page);
    await page.click('[data-test="pg-tab-model"]');
    const g1Dir = path.join(SAMPLE_ROOT, 'unitree_g1_isaaclab');
    const g1Files = await listExtFiles(g1Dir, ['.urdf', '.stl']);
    await uploadToInput(page, '[data-test="pg-robot-files-input"]', g1Files);
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      return (ex?.getConfig?.()?.policies?.[0]?.jointMappings?.length ?? 0) === 29;
    }, {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-policy"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [path.join(g1Dir, 'policy.onnx')]);
    await page.waitForFunction(() => {
      const txt = document.querySelector('[data-test="pg-obs-dim-badge"]')?.textContent || '';
      return txt.includes('480');
    }, { timeout: 15000 });
    const badgeText = await page.$eval('[data-test="pg-obs-dim-badge"]', (el) => el.textContent);
    assert.ok(badgeText.includes('480'), `Expected 480 in obs mismatch badge, got: ${badgeText}`);

    // Confirm mismatch blocks simulation start cleanly (keeps button enabled per accessible forms guidance, focuses error summary)
    await page.click('[data-test="pg-tab-run"]');
    await page.waitForSelector('[data-test="pg-preflight-errors"]');
    const preflightText = await page.$eval('[data-test="pg-preflight-errors"]', (el) => el.textContent);
    assert.ok(preflightText.includes('480'), `Expected obs dim mismatch error mentioning 480, got: ${preflightText}`);
    await page.click('[data-test="pg-run-start-btn"]');
    await sleep(100);
    const blockedState = await evalExposed(page, (ex) => ({
      valid: ex.getValidation().valid,
      running: Boolean(ex.getEngine()?.running)
    }));
    assert.equal(blockedState.valid, false);
    assert.equal(blockedState.running, false, 'Simulation must not start while obs dim mismatches');

    // Import Isaac Lab + AMP dual-policy preset and upload both ONNX files
    await page.click('[data-test="pg-tab-config"]');
    await uploadToInput(page, '[data-test="pg-import-config-input"]', [
      path.resolve('public/examples/playground/unitree_g1_isaaclab_velocity.playground.json')
    ]);
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      return ex?.getConfig?.()?.policies?.length === 2;
    }, {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-policy"]');
    await page.click('[data-test="pg-policy-tab-pol_g1_isaaclab_vel"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [path.join(g1Dir, 'policy.onnx')]);
    await page.click('[data-test="pg-policy-tab-pol_g1_amp_switch"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [
      path.resolve('public/examples/checkpoints/g1/walk_run_getup/model_60000.onnx')
    ]);
    await page.click('[data-test="pg-policy-tab-pol_g1_isaaclab_vel"]');

    await page.click('[data-test="pg-tab-run"]');
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      return Boolean(ex?.getValidation?.()?.valid);
    }, {}, FIND_PG_EXPOSED_SRC);
    await page.click('[data-test="pg-run-start-btn"]');
    await waitForRunning(page, 'pol_g1_isaaclab_vel', 30000);

    await evalExposed(page, (ex) => {
      ex.updateCommands({ vx: 0.5, vy: 0, yawRate: 0 });
    });
    const g1LabTel = await stepPolicy(page, 80);
    console.log('  G1 Isaac Lab 480D walked:', {
      stepCount: g1LabTel.stepCount,
      rootPos: g1LabTel.rootPos.map((v) => +v.toFixed(3))
    });
    assert.ok(g1LabTel.rootPos[2] > 0.65, `Expected G1 Isaac Lab upright >0.65m, got ${g1LabTel.rootPos[2]}`);
    assert.ok(g1LabTel.rootPos[0] > 0.15, `Expected G1 forward x >0.15m, got ${g1LabTel.rootPos[0]}`);

    // Hot-switch live to AMP 384D
    await page.click('[data-test="pg-hud-policy-pol_g1_amp_switch"]');
    await waitForRunning(page, 'pol_g1_amp_switch', 20000);
    const g1AmpTel = await stepPolicy(page, 60);
    console.log('  [ok] G1 hot-switched to AMP 384D:', {
      stepCount: g1AmpTel.stepCount,
      rootPos: g1AmpTel.rootPos.map((v) => +v.toFixed(3))
    });
    assert.ok(g1AmpTel.rootPos[2] > 0.60, `Expected G1 AMP upright >0.60m, got ${g1AmpTel.rootPos[2]}`);

    // 6. Suite 3: Unitree Go2 Backflip (go2.urdf .dae warning + go2_isaac.xml + trigger phase)
    console.log('[6/6] Verifying manual upload Suite 3: Unitree Go2 Backflip...');
    await clearWorkspaceViaDialog(page);
    await page.click('[data-test="pg-tab-model"]');
    const go2Dir = path.join(SAMPLE_ROOT, 'unitree_go2_backflip');
    await uploadToInput(page, '[data-test="pg-robot-files-input"]', [path.join(go2Dir, 'go2.urdf')]);
    await page.waitForSelector('[data-test="pg-diag-urdf_unsupported_mesh_format"]', { timeout: 15000 });
    console.log('  [ok] go2.urdf surfaced .dae unsupported mesh diagnostic');

    const go2Files = await listExtFiles(go2Dir, ['.xml', '.obj']);
    await uploadToInput(page, '[data-test="pg-robot-files-input"]', go2Files);
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      return ex?.getEngine?.()?.model && (ex?.getConfig?.()?.policies?.[0]?.jointMappings?.length ?? 0) === 12;
    }, {}, FIND_PG_EXPOSED_SRC);

    await page.click('[data-test="pg-tab-config"]');
    await uploadToInput(page, '[data-test="pg-import-config-input"]', [
      path.resolve('public/examples/playground/unitree_go2_backflip.playground.json')
    ]);
    await page.click('[data-test="pg-tab-policy"]');
    await uploadToInput(page, '[data-test="pg-onnx-file-input"]', [
      path.join(go2Dir, 'model_6000_actor.onnx')
    ]);

    await page.click('[data-test="pg-tab-run"]');
    await page.waitForFunction((findSrc) => {
      const ex = eval(findSrc)();
      return Boolean(ex?.getValidation?.()?.valid);
    }, {}, FIND_PG_EXPOSED_SRC);
    await page.click('[data-test="pg-run-start-btn"]');
    await waitForRunning(page, 'pol_go2_backflip', 30000);

    const go2StandTel = await stepPolicy(page, 40);
    console.log('  Go2 standing:', {
      stepCount: go2StandTel.stepCount,
      rootPos: go2StandTel.rootPos.map((v) => +v.toFixed(3))
    });
    assert.ok(go2StandTel.rootPos[2] > 0.22, `Expected Go2 standing z >0.22m, got ${go2StandTel.rootPos[2]}`);

    // Trigger one-shot backflip phase!
    await page.click('[data-test="pg-hud-phase-btn"]');
    const go2FlipTel = await stepPolicy(page, 100);
    console.log('  Go2 backflip triggered:', {
      maxZ: +go2FlipTel.maxZ.toFixed(3),
      minZ: +go2FlipTel.minZ.toFixed(3),
      maxTilt: +go2FlipTel.maxTilt.toFixed(3),
      endRootPos: go2FlipTel.rootPos.map((v) => +v.toFixed(3))
    });
    assert.ok(go2FlipTel.rootPos.every(Number.isFinite));
    assert.ok(
      go2FlipTel.maxZ > 0.35 || go2FlipTel.maxTilt > 0.15,
      `Expected dynamic Go2 jump/flip, got maxZ=${go2FlipTel.maxZ}, maxTilt=${go2FlipTel.maxTilt}`
    );

    const runtimeErrText = await page.evaluate(() => {
      const toast = document.querySelector('.pg-runtime-toast');
      return toast ? toast.textContent.trim() : '';
    });
    assert.equal(runtimeErrText, '', `Unexpected UI runtimeError toast: ${runtimeErrText}`);
    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);

    console.log('\nALL E2E CHECKS PASSED WITH ZERO ERRORS!');
  } finally {
    await browser.close();
    if (serverProc) {
      serverProc.kill('SIGKILL');
    }
  }
}

main().catch((err) => {
  console.error('\n[FAILED]', err);
  process.exit(1);
});
