// Start Vite, then npm run verify:e2e-grasp. VITE_URL may include a deployment subpath.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const url = new URL(process.env.VITE_URL ?? 'http://127.0.0.1:3000/');
url.searchParams.set('mode', 'learn');
url.searchParams.set('lesson', 'grasp');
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
const test = name => `[data-test="${name}"]`;
const grasp = test('learn-grasp');
const slider = test('grasp-mu');
const click = name => page.locator(test(name)).click();
const tick = () => page.$eval(grasp, el => Number(el.dataset.tick));
const paused = n => page.waitForSelector(`${grasp}[data-paused="true"][data-tick="${n}"]`);
const mu = () => page.$eval(slider, el => el.valueAsNumber);
const read = id => page.$eval(test('grasp-' + id), el => {
  const { height, held, contacts, success } = el.dataset;
  return { height: Number(height), held: Number(held), contacts: Number(contacts), success };
});

async function ready() {
  await page.waitForSelector(grasp + '[data-ready="true"]', { timeout: 120000 });
  await paused(0);
  assert.equal(await page.$$eval(grasp + ' canvas', els => els.length), 1);
  assert.equal(await mu(), 0.6);
}

try {
  await page.setViewport({ width: 1366, height: 800 });
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await ready();
  await click('grasp-phase-0');
  await paused(40);
  for (const id of ['a', 'b']) {
    const block = await read(id);
    assert.equal(block.contacts, 2);
    assert(block.height < 0.001 && block.held === 0 && block.success === 'false');
  }
  await click('grasp-phase-1');
  await paused(80);
  assert((await read('a')).height < 0.001);
  assert((await read('b')).height > 0.05);
  await click('grasp-phase-2');
  await paused(200);
  const a = await read('a');
  const b = await read('b');
  assert(a.height < 0.001 && a.contacts === 0 && a.held === 0 && a.success === 'false');
  assert(b.height >= 0.05 && b.contacts === 2 && b.held >= 2 && b.success === 'true');

  await click('grasp-compare');
  await paused(0);
  assert.equal(await mu(), 0.3);
  assert.equal((await read('b')).held, 0);
  await click('grasp-compare');
  await ready();

  // Match B to A using the slider's native keys. Both trials should now slip.
  await page.focus(slider);
  for (const key of ['Home', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(key);
  await paused(0);
  assert.equal(await mu(), 0.3);
  await click('learn-play');
  await paused(200);
  assert.deepEqual(await read('a'), a);
  assert.deepEqual(await read('b'), a);
  await click('learn-reset');
  await paused(0);
  assert.equal(await mu(), 0.3);
  await click('learn-step');
  await paused(1);
  await click('learn-slow');
  assert.equal(await page.$eval(test('learn-slow'), el => el.ariaPressed), 'true');
  await click('learn-play');
  await page.waitForFunction(s => Number(document.querySelector(s).dataset.tick) >= 5, {}, grasp);
  await click('learn-play');
  await page.waitForSelector(grasp + '[data-paused="true"]');
  const stopped = await tick();
  await sleep(300);
  assert.equal(await tick(), stopped);
  await page.click('.language-toggle');
  await page.waitForSelector('html[lang="zh-CN"]');
  assert.match(await page.$eval(grasp, el => el.innerText), /抓取/);
  assert.equal(await tick(), stopped);

  await click('lesson-walk');
  await page.waitForSelector(test('learn-mode') + '[data-ready="true"][data-tick="1"]', { timeout: 120000 });
  assert(!await page.$(grasp));
  assert(!new URL(page.url()).searchParams.has('lesson'));
  await click('lesson-grasp');
  await ready();
  assert(!await page.$(test('learn-mode')));
  assert.equal(new URL(page.url()).searchParams.get('lesson'), 'grasp');

  url.searchParams.delete('mode');
  url.hash = '/learn';
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await ready();
  for (const [width, height] of [[390, 844], [320, 568], [568, 320], [844, 390]]) {
    await page.setViewport({ width, height, isMobile: true, hasTouch: true });
    await ready();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `overflow at ${width}`);
    assert(await page.$eval('.playback', el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    }), `misplaced playback at ${width}`);
    await page.tap(test('learn-step'));
    await paused(1);
    await page.tap(test('learn-reset'));
    await paused(0);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: Grasp contact, lift, hold, friction, playback, language, lesson switching and touch');
} catch (error) {
  console.error(errors, await page.evaluate(() => document.body.innerText.slice(0, 800)));
  throw error;
} finally {
  await browser.close();
}
