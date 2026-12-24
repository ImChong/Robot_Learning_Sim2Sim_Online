// Start Vite, then npm run verify:e2e-learn. VITE_URL may include a deployment subpath.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const url = new URL(process.env.VITE_URL ?? 'http://127.0.0.1:3000/');
url.searchParams.delete('mode');
url.hash = '/learn';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? (existsSync('/usr/local/bin/google-chrome')
    ? '/usr/local/bin/google-chrome' : '/usr/bin/google-chrome'),
  headless: true,
  args: existsSync('/dev/dri/renderD128') ? ['--use-gl=angle', '--use-angle=gl', '--enable-gpu'] : []
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('response', res => {
  if (res.status() >= 400 && new URL(res.url()).origin === url.origin) errors.push(res.url());
});
const learn = name => `[data-test="learn-${name}"]`;
const mode = learn('mode');
const tick = () => page.$eval(mode, el => Number(el.dataset.tick));
const samples = () => page.$$eval(learn('samples') + ' b', cells => cells.map(el => parseFloat(el.textContent)));
const speed = () => page.$eval(learn('command'), el => parseFloat(el.textContent.replace('−', '-')));
const button = name => page.locator(learn(name)).click();
const waitPaused = n => page.waitForSelector(`${mode}[data-paused="true"][data-tick="${n}"]`);

async function ready() {
  await page.waitForSelector(mode + '[data-ready="true"]', { timeout: 120000 });
  await waitPaused(1);
  assert(await page.$('[data-test="nav-mode-learn"][aria-current="page"]'));
  assert.equal(await page.$$eval('#mujoco-container canvas', els => els.length), 1);
}

async function step(command) {
  const before = await tick();
  const last = (await samples()).at(-1);
  await button('step');
  await waitPaused(before + 1);
  assert.equal(await speed(), command);
  assert.equal((await samples())[0], last, 'The next cycle must start at the previous knee angle');
}

try {
  await page.setViewport({ width: 1366, height: 800 });
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await ready();
  const initial = await samples();
  assert.equal(initial.length, 5);
  assert(initial.every(Number.isFinite));
  assert.deepEqual(await page.$$eval(learn('samples') + ' small',
    cells => cells.map(el => parseFloat(el.textContent))), [0, 5, 10, 15, 20]);
  await button('stop');
  assert.equal(await speed(), 0.8, 'Changing a pending command must not rewrite the last sample');
  await step(0);
  await button('next');
  assert.equal(await page.$eval(learn('history'), el => el.textContent), '0.8 → 0.8 → 0.8 → 0.0');
  await page.click('summary');
  assert.match(await page.$eval('.inputs', el => el.innerText), /Joint offsets/);
  await button('prev');
  for (const [key, command] of [['w', 0.8], ['s', -0.6]]) {
    await page.click('#mujoco-container canvas');
    await page.keyboard.press(key);
    await step(command);
  }
  assert.notDeepEqual(await samples(), initial);
  await button('forward');
  await step(0.8);
  await step(0.8); // The chosen command persists across steps.
  await button('backward');
  await step(-0.6);
  await button('slow');
  assert.equal(await page.$eval(learn('slow'), el => el.ariaPressed), 'true');
  await button('play');
  await page.waitForFunction(s => Number(document.querySelector(s).dataset.tick) >= 15, {}, mode);
  await button('play');
  await page.waitForSelector(mode + '[data-paused="true"]');
  await sleep(200); // Let any in-flight inference finish.
  const paused = await tick();
  await sleep(300);
  assert.equal(await tick(), paused);
  await button('reset');
  await waitPaused(1);
  assert.deepEqual(await samples(), initial);

  await page.click('.language-toggle');
  await page.waitForSelector('html[lang="zh-CN"]');
  assert.match(await page.$eval(mode, el => el.innerText), /左膝/);
  for (const index of [1, 2, 3, 0]) {
    await button('next');
    assert.equal(await page.$eval(learn('chapter-' + index), el => el.ariaPressed), 'true');
    assert.equal(await tick(), 1);
  }
  await page.click('[data-test="nav-mode-demo"]');
  await page.waitForSelector('[data-test="policy-select"]:not(.v-input--disabled)', { timeout: 120000 });
  await page.waitForSelector('.loading-simulation-dialog .v-overlay__scrim', { hidden: true });
  assert(!await page.$(mode));
  assert.equal(new URL(page.url()).hash, '');
  await page.click('[data-test="nav-mode-learn"]');
  await ready();
  assert.equal(new URL(page.url()).searchParams.get('mode'), 'learn');
  await page.focus(learn('play'));
  await page.keyboard.press('x');
  await step(0);
  await button('reset');
  await waitPaused(1);

  for (const [width, height] of [[390, 844], [320, 568], [568, 320], [844, 390]]) {
    await page.setViewport({ width, height, isMobile: true, hasTouch: true });
    await ready();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `overflow at ${width}`);
    assert(await page.$eval('.header-right', el => el.clientHeight <= 48), `wrapped actions at ${width}`);
    assert(await page.$eval('.playback', el => {
      const r = el.getBoundingClientRect();
      const nearBottom = innerWidth < innerHeight || r.bottom >= innerHeight * 0.8;
      return nearBottom && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
    }), `misplaced playback at ${width}`);
  }
  await page.tap(learn('step'));
  await waitPaused(2);
  assert.deepEqual(errors, []);
  console.log('PASS: Learn Mode samples, keyboard, step, pause, reset, language, re-entry and touch');
} catch (error) {
  console.error(errors, await page.evaluate(() => document.body.innerText.slice(0, 800)));
  throw error;
} finally {
  await browser.close();
}
