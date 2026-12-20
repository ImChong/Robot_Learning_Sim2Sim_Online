// npm run dev, then npm run verify:e2e-g1-box. Also works against a Vite preview subpath.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const base = new URL(process.env.VITE_URL ?? 'http://127.0.0.1:3000/');
const mobile = process.argv.includes('--mobile');
const out = process.env.ARTIFACT_DIR ?? (mobile ? 'artifacts/g1-p2' : 'artifacts/g1-p1');
const direct = new URL(base);
direct.searchParams.set('policy', 'g1-box-carry');
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? (existsSync('/usr/local/bin/google-chrome')
    ? '/usr/local/bin/google-chrome' : '/usr/bin/google-chrome'),
  headless: true,
  args: existsSync('/dev/dri/renderD128') ? ['--use-gl=angle', '--use-angle=gl', '--enable-gpu'] : []
});
const page = await browser.newPage();
const errors = [];
const assets = new Set();
page.on('pageerror', error => errors.push(error.message));
page.on('console', msg => {
  if (msg.type() === 'error') console.error('Browser:', msg.text());
});
page.on('response', res => {
  const path = new URL(res.url()).pathname;
  if (path.includes('/examples/')) {
    assets.add(path);
    if (res.status() >= 400) errors.push(path + ' ' + res.status());
  }
});
const status = '[data-test="box-status"]';
const reset = '[data-test="demo-reset"]';
const pause = '[data-test="box-pause"]';
const select = '[data-test="policy-select"]';
const box = 'G1 Loco-Manipulation';
const amp = 'G1 AMP Walk/Run/Getup';
const shot = name => page.screenshot({ path: out + '/' + name + '.jpg', quality: 92 });
const tick = () => page.$eval(status, el => Number(el.dataset.tick));

async function ready(title) {
  await page.waitForFunction((selector, name) => {
    const el = document.querySelector(selector);
    return el?.textContent.includes(name) && !el.classList.contains('v-input--disabled')
      && !document.querySelector('.loading-simulation-dialog .v-overlay__scrim');
  }, { timeout: 120000 }, select, title);
  assert.equal(await page.$$eval('#mujoco-container canvas', items => items.length), 1);
  console.log('Ready:', title);
}

async function choose(title) {
  await page.$eval(select, el => el.scrollIntoView({ block: 'center' }));
  await page.waitForFunction(selector => {
    const el = document.querySelector(selector);
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
  }, {}, select);
  if (mobile) await page.tap(select + ' .v-field');
  else await page.click(select + ' .v-field');
  const option = await page.waitForFunction(name =>
    Array.from(document.querySelectorAll('.v-overlay-container .v-list-item'))
      .find(el => el.textContent.trim() === name), { timeout: 10000 }, title);
  // Vuetify animates the menu from the selected item's position. Activate the
  // matched item directly so an in-flight transform can't hit a different row.
  await option.evaluate(el => el.click());
  await ready(title);
}

async function waitStage(stage) {
  await page.waitForSelector(status + '[data-stage="' + stage + '"]', { timeout: 90000 });
}

async function verifyFinish(name) {
  await waitStage('completed');
  const values = await page.evaluate(() => ['box-lift', 'box-distance'].map(id =>
    parseFloat(document.querySelector('[data-test="' + id + '"]').textContent)));
  console.log(name, 'peak lift / held displacement (m)', values);
  assert(values[0] > 0.50 && values[1] > 1.35);
  assert.equal(await tick(), 732);
  assert(await page.$eval(pause, el => el.disabled));
  await shot(name);
}

async function desktopTest() {
  await page.setViewport({ width: 1366, height: 800 });
  await page.goto(base.href, { waitUntil: 'domcontentloaded' });
  await ready(amp);
  assert(![...assets].some(path => /\/g1_box\/|\/g1\/box\//.test(path)), 'AMP should not load box carry');
  await choose(box);
  await waitStage('stand');
  await page.click(reset);
  await page.waitForFunction(s => Number(document.querySelector(s)?.dataset.tick) < 22, {}, status);
  await waitStage('carry');
  await page.waitForFunction(s => Number(document.querySelector(s)?.dataset.tick) >= 397, {}, status);
  await page.click(pause);
  await sleep(250);
  const paused = await tick();
  await sleep(350);
  assert.equal(await tick(), paused);
  assert(await page.$eval(status + ' canvas', c => {
    const data = c.getContext('2d').getImageData(0, 0, 64, 48).data;
    const reds = data.filter((_, i) => i % 4 === 0);
    return Math.max(...reds) - Math.min(...reds) > 20;
  }));
  await shot('carry');
  await page.click(pause);
  await verifyFinish('finish');

  await page.click(reset);
  await waitStage('stand');
  await choose('G1 Tracking');
  assert(!await page.$(status));
  await choose('Microduck');
  await page.waitForSelector('[data-test="microduck-status"]');
  await choose(amp);
  await page.click('[data-test="knockdown-test"]');
  await sleep(350);
  await page.click(reset);
  assert(!await page.$(status));
  await choose(box);
  await waitStage('stand');
  await page.mouse.click(250, 300);
  await page.keyboard.press('Space');
  await page.waitForSelector(status + '[data-paused="true"]');
  await page.focus('[data-test="box-speed"]');
  await page.keyboard.press('Space');
  await page.waitForSelector(status + '[data-paused="true"][data-rate="0.5"]');
  await page.keyboard.press('Space');
  await page.mouse.click(250, 300);
  await page.keyboard.press('Backspace');
  await page.waitForFunction(s => {
    const state = document.querySelector(s)?.dataset;
    return state?.paused === 'false' && Number(state.tick) < 22;
  }, {}, status);

  // Direct entry must not depend on the default AMP scene having been visited.
  await page.evaluate(() => localStorage.setItem('rl-sim2sim-demo-language', 'zh'));
  assets.clear();
  await page.goto(direct.href, { waitUntil: 'domcontentloaded' });
  await ready(box);
  assert.match(await page.$eval(reset, el => el.textContent), /重新搬运/);
  assert(![...assets].some(path => path.endsWith('model_60000.onnx')));
  await waitStage('carry');
  await page.waitForFunction(s => Number(document.querySelector(s)?.dataset.tick) >= 400, {}, status);
  await shot('carry-zh');
  await verifyFinish('finish-zh');
}

async function mobileTest() {
  const resize = async (width, height) => {
    await page.setViewport({ width, height, isMobile: true, hasTouch: true,
      isLandscape: width > height, deviceScaleFactor: 2 });
    if (page.url() !== 'about:blank') {
      await page.waitForFunction((w, h) => innerWidth === w && innerHeight === h, {}, width, height);
    }
  };
  const settings = '.controls-toggle-btn';
  const speed = '[data-test="box-speed"]';
  const recenter = '[data-test="box-recenter"]';
  async function checkLayout(expanded) {
    await page.waitForFunction(open => {
      const panel = document.querySelector('.box-controls');
      if (!panel || document.documentElement.scrollWidth > innerWidth) return false;
      const r = panel.getBoundingClientRect();
      if (r.top < document.querySelector('.site-header').getBoundingClientRect().bottom ||
          r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return false;
      if (innerWidth > innerHeight ? r.left < innerWidth / 2 : r.bottom < innerHeight * .9) return false;
      if (panel.querySelector('.controls-toggle-btn').ariaExpanded !== String(open)) return false;
      const elements = panel.querySelectorAll('.controls-toggle-btn, .actions button');
      return [...elements].filter(el => el.offsetHeight).every(el => {
        const b = el.getBoundingClientRect();
        return b.width >= 44 && b.height >= 44 && b.right <= r.right && b.left >= r.left
          && el.contains(document.elementFromPoint(b.x + b.width/2, b.y + b.height/2));
      });
    }, { timeout: 5000 }, expanded);
  }
  await resize(390, 844);
  await page.evaluateOnNewDocument(() => localStorage.setItem('rl-sim2sim-demo-language', 'zh'));
  await page.goto(direct.href, { waitUntil: 'domcontentloaded' });
  await ready(box);
  await waitStage('stand');
  await checkLayout(false);
  await page.tap(speed);
  await page.waitForSelector(status + '[data-rate="0.5"]');
  await page.tap(reset);
  await page.waitForFunction(s => Number(document.querySelector(s)?.dataset.tick) < 22, {}, status);
  await waitStage('stand');
  assert.equal(await page.$eval(speed, el => el.ariaPressed), 'true');
  await page.tap(speed);
  await waitStage('carry');
  await page.tap(pause);
  await page.waitForSelector(status + '[data-paused="true"]');
  await sleep(200);
  const held = await tick();
  await shot('portrait');

  // Orbit across the robot, recenter and rotate the phone without restarting.
  await page.touchscreen.touchStart(252, 272);
  await page.touchscreen.touchMove(186, 294);
  await page.touchscreen.touchMove(120, 303);
  await page.touchscreen.touchEnd();
  await sleep(400);
  await shot('orbit');
  // A single fast flick can otherwise swallow the very next tap in Chrome.
  await page.touchscreen.touchStart(235, 250);
  await page.touchscreen.touchMove(142, 250);
  await page.touchscreen.touchEnd();
  await page.tap(speed);
  await page.waitForSelector(status + '[data-rate="0.5"]', { timeout: 3000 });
  await page.tap(recenter);
  await page.tap(settings);
  await checkLayout(true);
  await shot('settings');
  await resize(844, 390);
  await checkLayout(true);
  await shot('landscape-settings');
  await page.tap(settings);
  await checkLayout(false);
  await shot('landscape');
  assert.equal(await tick(), held);
  const resumed = performance.now();
  await page.tap(pause);
  await page.waitForSelector(status + '[data-paused="false"][data-rate="0.5"]');
  await page.waitForFunction((s, t) => Number(document.querySelector(s).dataset.tick) >= t + 25, {}, status, held);
  assert(performance.now() - resumed >= 850, '25 steps at half speed should take about one second');
  await page.tap(speed);
  await resize(768, 1024);
  await checkLayout(false);
  await shot('tablet');
  await resize(390, 844);
  await verifyFinish('delivered');
  assert.match(await page.$eval('[data-test="box-detail"]', el => el.textContent), /距圆心/);
  await page.tap(reset);
  await waitStage('stand');
  await page.tap('.language-toggle');
  await page.waitForSelector('html[lang="en"]');
  await page.tap('#themeToggle');
  await page.waitForSelector('[data-theme-option="light"]', { visible: true });
  await page.$eval('[data-theme-option="light"]', el => el.click());
  await page.waitForSelector('html[data-theme="light"]');
  await resize(320, 568);
  await checkLayout(false);
  await page.tap(pause);
  await page.waitForSelector(status + '[data-paused="true"]');
  await shot('narrow');
  await page.tap(settings);
  await checkLayout(true);
  await resize(568, 320);
  await checkLayout(true);
  await shot('short');
  await choose(amp);
  assert(!await page.$(status));
  await resize(390, 844);
  await choose(box);
  await waitStage('stand');
  await checkLayout(false);
  assert.equal(await page.$eval(speed, el => el.ariaPressed), 'false');
}

try {
  if (mobile) await mobileTest();
  else await desktopTest();
  assert.deepEqual(errors, []);
  console.log(mobile ? 'PASS: touch, half speed, rotation, delivery and mobile policy switching'
    : 'PASS: reset, pause, shortcuts, carry, release, recovery, switches and direct boot');
} catch (error) {
  console.error('Page errors:', errors, await page.evaluate(() => document.body.innerText.slice(0, 900)));
  await shot('error');
  throw error;
} finally {
  await browser.close();
}
