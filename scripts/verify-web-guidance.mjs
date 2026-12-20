/**
 * Browser regressions for #191. Uses a fresh browser profile and bundled
 * sample policies only. Run against VITE_URL, with CHROME_PATH set as needed.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const base = new URL(process.env.VITE_URL ?? 'http://127.0.0.1:3000/');
const chrome = process.env.CHROME_PATH ??
  (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : '/usr/local/bin/google-chrome');
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle']
});

const errors = [];
async function openPage() {
  const page = await browser.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewport({ width: 1440, height: 900 });
  page.setDefaultTimeout(60000);
  return page;
}

async function checkDemo() {
  const page = await openPage();
  await page.evaluateOnNewDocument(() => {
    for (const key of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, key, {
        get() { throw new DOMException('Storage blocked', 'SecurityError'); }
      });
    }
  });
  await page.goto(base.href);
  await page.waitForFunction(() => document.querySelector('[data-test=knockdown-test]:enabled')
    && !document.querySelector('.v-dialog .v-progress-linear'));
  await page.focus('.model-io-toggle');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.model-io-toggle[aria-expanded=true]');
  await page.focus('[data-node-id=sim-joint-pos]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.scope-legend-toggle', { visible: true });
  assert.ok(await page.$eval('.scope-legend-toggle', (el) => el.offsetHeight >= 24));
  await page.focus('.scope-window-input');
  await page.keyboard.press('Backspace');
  assert.equal(await page.evaluate(() => document.activeElement.matches('.scope-window-input')), true);
  await page.close();
}

async function checkMobileLegend() {
  const page = await openPage();
  const mobile = { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  await page.setViewport(mobile);
  await page.goto(base.href);
  await page.waitForFunction(() => document.querySelector('[data-test=knockdown-test]:enabled')
    && !document.querySelector('.v-dialog .v-progress-linear'));
  await page.tap('.model-io-toggle');
  await page.waitForSelector('dialog:modal');
  await page.focus('[data-node-id=sim-joint-pos]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.scope-legend-item', { visible: true });
  for (const height of [844, 667]) {
    await page.setViewport({ ...mobile, height });
    await page.waitForFunction(() => {
      const shell = document.querySelector('.scope-shell');
      const legend = document.querySelector('.scope-legend');
      shell.scrollTop = shell.scrollHeight;
      legend.scrollTop = legend.scrollHeight;
      const last = legend.lastElementChild;
      function canTap(button) {
        const { x, y, width, height } = button.getBoundingClientRect();
        // Probe inside the corners of a 44px target, including the pseudo-element.
        return [-21, 21].every(dx => [-21, 21].every(dy =>
          button.contains(document.elementFromPoint(x + width / 2 + dx, y + height / 2 + dy))
        ));
      }
      return canTap(last.querySelector('.scope-legend-toggle'))
        && canTap(last.querySelector('.scope-legend-remove'));
    }, { timeout: 5000 });
  }
  await page.close();
}

async function checkPlayground() {
  const page = await openPage();
  const playground = new URL('?mode=playground', base).href;
  const selector = (name) => `[data-test="${name}"]`;
  const click = (name) => page.click(selector(name));
  await page.goto(playground);
  await page.waitForSelector(selector('pg-guide-skip-btn'), { visible: true });
  await click('pg-guide-skip-btn');
  await page.waitForSelector('dialog:modal', { hidden: true });
  for (const kind of ['files', 'folder', 'zip']) {
    await page.focus(selector('pg-upload-' + kind + '-btn'));
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.keyboard.press('Enter')]);
    await chooser.cancel();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.test), 'pg-upload-' + kind + '-btn');
  }
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement.matches('button.pg-example-card')));
  await click('pg-tab-policy');
  await click('pg-add-policy-btn');
  await click('pg-add-policy-btn');
  const selected = () => page.evaluate(() => {
    const panel = document.getElementById('pg-policy-panel');
    const tab = document.getElementById(panel.getAttribute('aria-labelledby'));
    return [
      tab === document.activeElement,
      tab.ariaSelected,
      tab.textContent.trim(),
      document.querySelectorAll('.pg-policy-tabs [tabindex="0"]').length
    ];
  });
  assert.deepEqual(await selected(), [true, 'true', 'Policy 2', 1]);
  for (const [key, name] of [
    ['ArrowLeft', 'Policy 1'], ['End', 'Policy 2'], ['Home', 'Policy 1'], ['ArrowRight', 'Policy 2']
  ]) {
    await page.keyboard.press(key);
    assert.deepEqual(await selected(), [true, 'true', name, 1]);
  }
  await click('pg-delete-policy-btn');
  assert.deepEqual(await selected(), [true, 'true', 'Policy 1', 1]);

  // No timer or waitForAutoSave before switching modes. Both models have
  // identical byte counts, so compare the actual data after replacement.
  for (const name of ['alpha_stand.onnx', 'alpha_walking.onnx']) {
    const path = 'examples/checkpoints/microduck/' + name;
    const [chooser] = await Promise.all([page.waitForFileChooser(), click('pg-upload-onnx-btn')]);
    await chooser.accept([resolve('public', path)]);
    await click('nav-mode-demo');
    await page.waitForFunction(() => !document.querySelector('.pg-root'));
    const saved = await page.evaluate(async (path) => {
      const config = JSON.parse(localStorage.getItem('rl-sim2sim-custom-playground-config-v1'));
      const asset = await new Promise((resolve, reject) => {
        const db = indexedDB.open('sim2sim-playground-files-v1');
        db.onerror = () => reject(db.error);
        db.onsuccess = () => {
          const tx = db.result.transaction('assets');
          const req = tx.objectStore('assets').get('policy:' + config.activePolicyId);
          req.onerror = () => reject(req.error);
          req.onsuccess = () => resolve(req.result);
          db.result.close();
        };
      });
      const expected = new Uint8Array(await (await fetch(path)).arrayBuffer());
      const actual = new Uint8Array(asset.bytes);
      return [
        config.policies[0].onnxFileName, asset.path,
        Boolean(asset.assetRevision) && config.fileManifest.assetRevision === asset.assetRevision,
        expected.length === actual.length && expected.every((value, i) => value === actual[i])
      ];
    }, path);
    assert.deepEqual(saved, [name, name, true, true]);
    await page.goto(playground);
    await page.waitForSelector('#pg-onnx-in');
    await click('pg-tab-policy');
  }
  await page.focus('#pg-pol-name');
  await page.keyboard.type('edited');
  await click('pg-tab-config');
  await click('pg-clear-cache-btn');
  await page.waitForSelector(selector('pg-confirm-clear-btn'), { visible: true });
  await click('pg-confirm-clear-btn');
  await page.waitForFunction(() => !localStorage.getItem('rl-sim2sim-custom-playground-config-v1'));
  await click('nav-mode-demo');
  await page.waitForFunction(() => !document.querySelector('.pg-root'));
  await page.goto(playground);
  await page.waitForSelector(selector('pg-tab-policy'));
  assert.equal(await page.evaluate(() => localStorage.getItem('rl-sim2sim-custom-playground-config-v1')), null);
  assert.equal(await page.$('#pg-onnx-in'), null);
  await page.close();
}

try {
  await checkDemo();
  await checkMobileLegend();
  await checkPlayground();
  assert.deepEqual(errors, []);
  console.log('PASS: blocked storage, keyboard controls, touch targets, file selection, workspace restoration and clearing');
} finally {
  await browser.close();
}
