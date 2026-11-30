#!/usr/bin/env node
/**
 * End-to-end verification & demo recording for Microduck Sandbox parity (Issue #176):
 * - Unlocks Microduck (?unlock=microduck), verifies 1 dropdown item & 50 Hz (0.005s × 4) + physical ball.
 * - Verifies walking (joystick + keyboard + release cleanup), ball placement, Left/Right kicks (proving real MuJoCo ball physics),
 *   Ground Pick (phase-encoded), Stand, Sit/Stand + 2s stand-up hand-back, Roulade, Chase cam + drag detach, and Reset.
 * - Captures desktop panel screenshot, mobile layout screenshot, and deterministic sim-time MP4/WebM demo videos.
 *
 * Usage:
 *   VITE_URL=http://127.0.0.1:3000/ VIDEO_DIR=/tmp/out node scripts/record-microduck-state-machine.mjs
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const BASE = process.env.VITE_URL ?? 'http://127.0.0.1:3000/';
const PAGE_URL = (() => {
  const url = new URL(BASE);
  url.searchParams.set('unlock', 'microduck');
  return url.toString();
})();
const CHROME = process.env.CHROME_PATH
  ?? (fs.existsSync('/usr/local/bin/google-chrome') ? '/usr/local/bin/google-chrome' : '/usr/bin/google-chrome');
const GPU_ARGS = process.env.CHROME_GPU !== '0' && fs.existsSync('/dev/dri/renderD128')
  ? ['--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--enable-gpu']
  : ['--enable-unsafe-swiftshader'];
const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg';
const OUT_DIR = process.env.VIDEO_DIR ?? '/opt/cursor/artifacts';
const MAX_LOAD_MS = Number(process.env.SCREENSHOT_MAX_LOAD_MS ?? 240000);
const OUT_WEBM = path.join(OUT_DIR, 'microduck_state_machine.webm');
const OUT_MP4 = path.join(OUT_DIR, 'microduck_sandbox_demo.mp4');
const SHOT_DROPDOWN = path.join(OUT_DIR, 'microduck_policy_dropdown_open.png');
const SHOT_PANEL = path.join(OUT_DIR, 'microduck_state_machine_panel.png');
const SHOT_MOBILE = path.join(OUT_DIR, 'microduck_mobile_layout.png');

/** 2 policy steps @ 20 ms = 40 ms sim time per frame = 25 fps. */
const STEPS_PER_FRAME = 2;
const FPS = 25;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

const FIND_DEMO_PROXY = `() => {
  const app = document.querySelector('#app')?.__vue_app__;
  const root = app?._instance ?? app?._container?._vnode?.component;
  const stack = root ? [root] : [];
  while (stack.length) {
    const comp = stack.pop();
    if (!comp) continue;
    if (comp.proxy?.demo?.simulation?.qpos) return comp.proxy;
    const queue = comp.subTree ? [comp.subTree] : [];
    while (queue.length) {
      const vnode = queue.pop();
      if (!vnode) continue;
      if (vnode.component) stack.push(vnode.component);
      if (Array.isArray(vnode.children)) {
        for (const child of vnode.children) queue.push(child);
      }
    }
  }
  return null;
}`;

async function withProxy(page, fn, ...args) {
  return page.evaluate(
    (findDemoSrc, fnSrc, fnArgs) => {
      const proxy = eval(findDemoSrc)();
      return eval(fnSrc)(proxy, ...fnArgs);
    },
    FIND_DEMO_PROXY,
    fn.toString(),
    args
  );
}

async function waitForPolicyReady(page) {
  await page.waitForFunction(
    () => {
      const dialogText = document.querySelector('.v-dialog')?.textContent ?? '';
      const loadingVisible = /Loading Simulation|正在加载仿真环境/.test(dialogText);
      const errorDialog = /Unexpected runtime error|发生意外运行时错误/.test(dialogText);
      const policySelect = document.querySelector('[data-test="policy-select"]')
        ?? document.querySelector('.controls-card .v-select input');
      const policyReady = policySelect
        && !policySelect.closest('.v-input')?.classList?.contains?.('v-input--disabled');
      const bodyHasError = /Unexpected runtime error|发生意外运行时错误/.test(document.body.innerText ?? '');
      return !loadingVisible && !errorDialog && !bodyHasError && policyReady;
    },
    { timeout: MAX_LOAD_MS, polling: 400 }
  );
}

async function currentPolicyTitle(page) {
  return page.evaluate(() => {
    const selection = document.querySelector('.controls-card .v-select .v-select__selection-text');
    return selection?.textContent?.trim() ?? '';
  });
}

async function readRobotSnapshot(page) {
  return withProxy(page, (proxy) => {
    if (!proxy) {
      return null;
    }
    const qpos = proxy.demo.simulation.qpos;
    const ball = proxy.demo.getBallPosition?.() ?? null;
    return {
      policy: proxy.currentPolicy,
      state: proxy.microduckState,
      switching: Boolean(proxy.microduckStateSwitching),
      standingUp: Boolean(proxy.microduckStandingUp),
      cmdX: Number(proxy.cmdX) || 0,
      cmdYaw: Number(proxy.cmdYaw) || 0,
      sit: Boolean(proxy.microduckSitMode),
      phase: Number(proxy.microduckPhase) || 0,
      chase: Boolean(proxy.microduckChaseEnabled),
      chaseDetached: Boolean(proxy.microduckChaseDetached),
      timestep: Number(proxy.demo.timestep) || 0,
      decimation: Number(proxy.demo.decimation) || 0,
      sensorAdr: Number(proxy.demo.obsAngVelSensorAdr),
      hz: Number(proxy.demo.simStepHz) || 0,
      steps: Number(proxy.demo.policyRunner?.stepCount) || 0,
      x: Number(qpos[0]) || 0,
      y: Number(qpos[1]) || 0,
      z: Number(qpos[2]) || 0,
      ball
    };
  });
}

function logSnap(label, snap) {
  if (!snap) {
    console.log(`${label}: (no demo)`);
    return;
  }
  const ballStr = snap.ball
    ? ` ball=(${snap.ball[0].toFixed(3)},${snap.ball[1].toFixed(3)},${snap.ball[2].toFixed(3)})`
    : '';
  console.log(
    `${label}: policy=${snap.policy} state=${snap.state} cmdX=${snap.cmdX.toFixed(2)} cmdYaw=${snap.cmdYaw.toFixed(2)}`
    + ` sit=${snap.sit} chase=${snap.chase} xyz=(${snap.x.toFixed(3)},${snap.y.toFixed(3)},${snap.z.toFixed(3)})${ballStr}`
    + ` dt=${snap.timestep}x${snap.decimation} hz=${snap.hz.toFixed(1)}`
  );
}

async function enterCaptureMode(page) {
  await withProxy(page, (proxy) => {
    proxy.demo.renderer.setAnimationLoop(null);
  });
}

async function leaveCaptureMode(page) {
  await withProxy(page, (proxy) => {
    proxy.demo.params.paused = false;
    proxy.demo.renderer.setAnimationLoop(proxy.demo.render.bind(proxy.demo));
  });
}

async function setSimPaused(page, paused) {
  await withProxy(page, (proxy, value) => {
    proxy.demo.params.paused = value;
  }, paused);
}

async function advanceSimSteps(page, steps) {
  await withProxy(page, async (proxy, wanted) => {
    const demo = proxy.demo;
    const waitSwitchSettled = async () => {
      const switchDeadline = performance.now() + 15000;
      while (proxy.microduckStateSwitching && performance.now() < switchDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    await waitSwitchSettled();
    let trackedRunner = demo.policyRunner;
    let baseCount = trackedRunner?.stepCount ?? 0;
    let accumulated = 0;
    demo.params.paused = false;
    const deadline = performance.now() + 15000;
    while (performance.now() < deadline) {
      if (proxy.microduckStateSwitching) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        continue;
      }
      const currentRunner = demo.policyRunner;
      if (currentRunner && currentRunner !== trackedRunner) {
        accumulated += (trackedRunner?.stepCount ?? baseCount) - baseCount;
        trackedRunner = currentRunner;
        baseCount = 0;
      }
      const total = accumulated + ((currentRunner?.stepCount ?? baseCount) - baseCount);
      if (total >= wanted) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 4));
    }
    await waitSwitchSettled();
    demo.params.paused = true;
  }, steps);
}

class FrameSink {
  constructor(page, frameDir) {
    this.page = page;
    this.frameDir = frameDir;
    this.count = 0;
  }

  async capture() {
    await withProxy(this.page, (proxy) => {
      proxy.demo._lastRenderTime = 0;
      proxy.demo.render();
    });
    const dest = path.join(this.frameDir, `frame_${String(this.count).padStart(5, '0')}.jpg`);
    await this.page.screenshot({ path: dest, type: 'jpeg', quality: 82 });
    this.count += 1;
  }

  async captureSimSeconds(seconds) {
    const frames = Math.max(1, Math.round(seconds * FPS));
    for (let i = 0; i < frames; i++) {
      await advanceSimSteps(this.page, STEPS_PER_FRAME);
      await this.capture();
    }
  }

  async captureUntil(predicate, { maxFrames = 80 } = {}) {
    for (let i = 0; i < maxFrames; i++) {
      await this.capture();
      if (await predicate()) {
        return true;
      }
      await sleep(100);
    }
    return false;
  }
}

async function openPolicyMenu(page) {
  await page.keyboard.press('Escape');
  await sleep(150);
  await page.evaluate(() => {
    document.querySelector('.controls-card .v-select .v-field')?.scrollIntoView({ block: 'center' });
  });
  await sleep(200);
  await page.click('.controls-card .v-select .v-field');
  await page.waitForSelector('.v-overlay-container .v-list-item', { timeout: 15000 });
  await sleep(250);
}

async function clickPolicyItem(page, title) {
  const items = await page.$$('.v-overlay-container .v-list-item');
  let clicked = false;
  for (const item of items) {
    const text = await item.evaluate((el) => (el.textContent ?? '').trim());
    if (text === title) {
      await item.click();
      clicked = true;
      break;
    }
  }
  if (!clicked) {
    throw new Error(`Could not find policy "${title}"`);
  }
  await waitForPolicyReady(page);
  await page.waitForFunction(
    (wanted) => {
      const selection = document.querySelector('.controls-card .v-select .v-select__selection-text');
      return (selection?.textContent?.trim() ?? '') === wanted;
    },
    { timeout: 60000, polling: 400 },
    title
  );
  const menuStillOpen = await page.evaluate(() => {
    const list = document.querySelector('.v-overlay-container .v-overlay--active .v-list');
    return Boolean(list && getComputedStyle(list).display !== 'none' && list.offsetParent !== null);
  });
  if (menuStillOpen) {
    await page.keyboard.press('Escape');
    await sleep(150);
  }
  await page.evaluate(() => document.activeElement?.blur?.());
}

function stateSelector(stateValue) {
  return `[data-test="microduck-state-${stateValue}"]`;
}

async function elementCenter(page, selector) {
  const box = await page.evaluate((sel) => {
    const rect = document.querySelector(sel)?.getBoundingClientRect();
    return rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null;
  }, selector);
  if (!box) {
    throw new Error(`Element not found: ${selector}`);
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function holdJoystick(page, offsetX, offsetY) {
  const center = await elementCenter(page, '.amp-mobile-controls__stick-base');
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + offsetX, center.y + offsetY, { steps: 6 });
}

async function releaseJoystick(page) {
  await page.mouse.up();
}

async function isMicroduckStateSettled(page, stateValue) {
  return withProxy(page, (proxy, wanted) => {
    if (!proxy) return false;
    return proxy.microduckState === wanted && !proxy.microduckStateSwitching && proxy.state === 1;
  }, stateValue);
}

async function switchStateBySelector(page, sink, selector, expectedState) {
  await setSimPaused(page, true);
  await page.waitForFunction(
    (sel) => {
      const btn = document.querySelector(sel);
      return Boolean(btn) && !btn.disabled;
    },
    { timeout: 60000, polling: 100 },
    selector
  );
  await page.click(selector);
  const settled = await sink.captureUntil(() => isMicroduckStateSettled(page, expectedState), { maxFrames: 120 });
  if (!settled) {
    throw new Error(`Microduck state "${expectedState}" did not settle after clicking ${selector}`);
  }
  await page.evaluate(() => document.activeElement?.blur?.());
  await setSimPaused(page, true);
}

async function waitAutoReturnToWalk(page, sink, maxSimSeconds = 5) {
  const chunks = Math.ceil(maxSimSeconds / 0.25);
  for (let i = 0; i < chunks; i++) {
    if (await isMicroduckStateSettled(page, 'walk')) {
      return true;
    }
    const isSwitching = await withProxy(page, (proxy) => Boolean(proxy?.microduckStateSwitching));
    if (isSwitching) {
      await setSimPaused(page, false);
      const settled = await sink.captureUntil(() => isMicroduckStateSettled(page, 'walk'), { maxFrames: 80 });
      await setSimPaused(page, true);
      if (settled) {
        return true;
      }
      continue;
    }
    await sink.captureSimSeconds(0.25);
    if (await isMicroduckStateSettled(page, 'walk')) {
      return true;
    }
  }
  return false;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const frameDir = mkdtempSync(path.join(tmpdir(), 'microduck-frames-'));
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', ...GPU_ARGS, '--window-size=1280,800']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const errs = [];
  page.on('pageerror', (e) => {
    console.error('[pageerror]', e.message);
    errs.push(e.message);
  });
  const sink = new FrameSink(page, frameDir);

  try {
    console.log(`[stage] loading ${PAGE_URL}`);
    await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitForPolicyReady(page);
    await sleep(400);
    console.log('[stage] initial simulation ready, selecting Microduck');

    // 1) Verify single Microduck entry under ?unlock=microduck
    await openPolicyMenu(page);
    await sleep(500);
    await page.screenshot({ path: SHOT_DROPDOWN, type: 'png' });
    const microduckItems = await page.evaluate(() =>
      [...document.querySelectorAll('.v-overlay-container .v-list-item')]
        .map((el) => (el.textContent ?? '').trim())
        .filter((text) => text.toLowerCase().includes('microduck')));
    if (microduckItems.length !== 1 || microduckItems[0] !== 'Microduck') {
      throw new Error(`Expected exactly one "Microduck" dropdown entry, got: ${JSON.stringify(microduckItems)}`);
    }
    await clickPolicyItem(page, 'Microduck');
    const title = await currentPolicyTitle(page);
    if (title !== 'Microduck') {
      throw new Error(`Expected dropdown title "Microduck", got: ${title}`);
    }
    await page.waitForSelector(stateSelector('walk'), { timeout: 60000 });
    await sleep(600);

    const initSnap = await readRobotSnapshot(page);
    logSnap('after-select', initSnap);
    if (Math.abs(initSnap.timestep - 0.005) > 1e-6 || initSnap.decimation !== 4) {
      throw new Error(`Expected 0.005x4 (50Hz), got ${initSnap.timestep}x${initSnap.decimation}`);
    }
    if (!initSnap.ball) {
      throw new Error('Expected physical ball in Microduck scene');
    }
    if (!(initSnap.sensorAdr >= 0)) {
      throw new Error(`Expected imu_ang_vel sensor address >= 0, got ${initSnap.sensorAdr}`);
    }
    await page.screenshot({ path: SHOT_PANEL, type: 'png' });

    // Mobile viewport layout verification screenshot
    await page.setViewport({ width: 390, height: 844 });
    await sleep(400);
    await page.screenshot({ path: SHOT_MOBILE, type: 'png' });
    await page.setViewport({ width: 1280, height: 800 });
    await sleep(300);

    await enterCaptureMode(page);
    await setSimPaused(page, true);

    // 2) Walk via joystick + Arrow/WASD keyboard (verify release cleans up command)
    console.log('[stage] 2) joystick & keyboard walk');
    await holdJoystick(page, -14, -44);
    await sink.captureSimSeconds(2.2);
    await releaseJoystick(page);
    await sink.captureSimSeconds(0.4);
    const afterJoy = await readRobotSnapshot(page);
    logSnap('after-joystick-walk', afterJoy);
    if (Math.hypot(afterJoy.x - initSnap.x, afterJoy.y - initSnap.y) < 0.05) {
      throw new Error('Robot did not walk forward under joystick input');
    }
    if (Math.abs(afterJoy.cmdX) > 1e-4 || Math.abs(afterJoy.cmdYaw) > 1e-4) {
      throw new Error(`Joystick release left residual command: ${afterJoy.cmdX}, ${afterJoy.cmdYaw}`);
    }

    await page.keyboard.down('ArrowUp');
    await sink.captureSimSeconds(1.0);
    await page.keyboard.up('ArrowUp');
    await sink.captureSimSeconds(0.3);
    const afterKey = await readRobotSnapshot(page);
    logSnap('after-arrow-walk', afterKey);
    if (Math.abs(afterKey.cmdX) > 1e-4) {
      throw new Error(`ArrowUp release left residual cmdX=${afterKey.cmdX}`);
    }

    // 3) Place ball in front & Kick Left (Q / button), verify physical ball displacement
    console.log('[stage] 3) place ball & kick_left');
    await page.click('[data-test="microduck-place-ball"]');
    await page.evaluate(() => document.activeElement?.blur?.());
    await sink.captureSimSeconds(0.25);
    const beforeKickL = await readRobotSnapshot(page);
    logSnap('before-kick-left', beforeKickL);

    await switchStateBySelector(page, sink, stateSelector('kick_left'), 'kick_left');
    if (!(await waitAutoReturnToWalk(page, sink, 3.0))) {
      throw new Error('kick_left did not auto-return to walk');
    }
    await sink.captureSimSeconds(0.8);
    const afterKickL = await readRobotSnapshot(page);
    logSnap('after-kick-left', afterKickL);
    const kickLDisp = Math.hypot(
      afterKickL.ball[0] - beforeKickL.ball[0],
      afterKickL.ball[1] - beforeKickL.ball[1]
    );
    console.log(`kick_left ball displacement: ${kickLDisp.toFixed(3)} m`);
    if (kickLDisp < 0.04) {
      throw new Error(`kick_left did not physically displace ball (${kickLDisp.toFixed(4)} m)`);
    }

    // 4) Place ball via KeyB & Kick Right via KeyE
    console.log('[stage] 4) KeyB place ball & KeyE kick_right');
    await page.keyboard.press('KeyB');
    await sink.captureSimSeconds(0.25);
    const beforeKickR = await readRobotSnapshot(page);
    logSnap('before-kick-right', beforeKickR);
    await page.keyboard.press('KeyE');
    const kickRSettled = await sink.captureUntil(() => isMicroduckStateSettled(page, 'kick_right'), { maxFrames: 80 });
    if (!kickRSettled) {
      throw new Error('kick_right did not settle after KeyE');
    }
    await setSimPaused(page, true);
    if (!(await waitAutoReturnToWalk(page, sink, 3.0))) {
      throw new Error('kick_right did not auto-return to walk');
    }
    await sink.captureSimSeconds(0.8);
    const afterKickR = await readRobotSnapshot(page);
    logSnap('after-kick-right', afterKickR);
    const kickRDisp = Math.hypot(
      afterKickR.ball[0] - beforeKickR.ball[0],
      afterKickR.ball[1] - beforeKickR.ball[1]
    );
    console.log(`kick_right ball displacement: ${kickRDisp.toFixed(3)} m`);
    if (kickRDisp < 0.04) {
      throw new Error(`kick_right did not physically displace ball (${kickRDisp.toFixed(4)} m)`);
    }

    // 5) Ground Pick (phase-encoded) -> auto-returns to walk
    console.log('[stage] 5) ground_pick');
    await switchStateBySelector(page, sink, stateSelector('ground_pick'), 'ground_pick');
    if (!(await waitAutoReturnToWalk(page, sink, 4.5))) {
      throw new Error('ground_pick did not auto-return to walk');
    }
    await sink.captureSimSeconds(0.5);
    logSnap('after-ground-pick', await readRobotSnapshot(page));

    // 6) Stand -> Sit/Stand -> safe stand-up hand-back to Walk
    console.log('[stage] 6) stand & sitstand hand-back');
    await switchStateBySelector(page, sink, stateSelector('stand'), 'stand');
    await sink.captureSimSeconds(1.0);
    logSnap('after-stand', await readRobotSnapshot(page));

    await switchStateBySelector(page, sink, stateSelector('sitstand'), 'sitstand');
    await sink.captureSimSeconds(0.6);
    await page.click('[data-test="microduck-sit-toggle"]');
    await page.evaluate(() => document.activeElement?.blur?.());
    await sink.captureSimSeconds(2.0);
    const satSnap = await readRobotSnapshot(page);
    logSnap('after-sit', satSnap);
    if (!satSnap.sit) {
      throw new Error('Expected sit=true in sitstand');
    }
    // Click Walk while seated -> should trigger 2s stand-up hand-back first, then switch to walk!
    await page.click(stateSelector('walk'));
    await page.evaluate(() => document.activeElement?.blur?.());
    if (!(await waitAutoReturnToWalk(page, sink, 4.0))) {
      throw new Error('Standing up from sitstand did not hand back to walk');
    }
    await sink.captureSimSeconds(0.5);
    logSnap('after-standup-handback', await readRobotSnapshot(page));

    // 7) Roulade -> auto-returns to walk
    console.log('[stage] 7) roulade');
    await switchStateBySelector(page, sink, stateSelector('roulade'), 'roulade');
    if (!(await waitAutoReturnToWalk(page, sink, 5.5))) {
      throw new Error('Roulade did not auto-return to walk');
    }
    await sink.captureSimSeconds(0.8);
    logSnap('after-roulade', await readRobotSnapshot(page));

    // 8) Chase camera toggle (KeyC) + canvas drag detach + Reset
    console.log('[stage] 8) chase cam, drag detach & reset');
    await page.keyboard.press('KeyC');
    const chaseOnSnap = await readRobotSnapshot(page);
    if (!chaseOnSnap.chase) {
      throw new Error('KeyC did not enable chase camera');
    }
    await sink.captureSimSeconds(0.8);

    // Drag canvas center to detach chase cam
    await page.mouse.move(640, 320);
    await page.mouse.down();
    await page.mouse.move(740, 300, { steps: 5 });
    await page.mouse.up();
    const chaseDetachedSnap = await readRobotSnapshot(page);
    if (chaseDetachedSnap.chase || !chaseDetachedSnap.chaseDetached) {
      throw new Error(`Expected canvas drag to detach chase cam: ${JSON.stringify(chaseDetachedSnap)}`);
    }

    // Reset via Space -> resets robot & ball poses and returns to walk
    await page.keyboard.press('Space');
    await sink.captureSimSeconds(0.8);
    const resetSnap = await readRobotSnapshot(page);
    logSnap('after-reset', resetSnap);
    if (resetSnap.state !== 'walk' || Math.hypot(resetSnap.x, resetSnap.y) > 0.08) {
      throw new Error(`Reset did not restore robot initial pose: ${JSON.stringify(resetSnap)}`);
    }
    if (Math.hypot(resetSnap.ball[0] - 0.32, resetSnap.ball[1]) > 0.08) {
      throw new Error(`Reset did not restore ball initial pose: ${JSON.stringify(resetSnap.ball)}`);
    }

    await leaveCaptureMode(page);

    const fatal = errs.filter((e) => !e.includes('ResizeObserver'));
    if (fatal.length) {
      throw new Error(`Page errors: ${fatal.join(' | ')}`);
    }
    if (sink.count < 150) {
      throw new Error(`Too few frames captured: ${sink.count}`);
    }

    encodeVideo(frameDir, OUT_WEBM, ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '34', '-pix_fmt', 'yuv420p', '-auto-alt-ref', '0']);
    encodeVideo(frameDir, OUT_MP4, ['-c:v', 'libx264', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']);
    console.log(`OK: ${sink.count} frames @${FPS}fps -> ${OUT_MP4} ${OUT_WEBM}`);
    console.log(`shots: ${SHOT_DROPDOWN} ${SHOT_PANEL} ${SHOT_MOBILE}`);
  } finally {
    await browser.close();
    rmSync(frameDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
