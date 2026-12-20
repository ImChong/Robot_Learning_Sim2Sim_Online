// Run after prepare.py and npm run dev. The test page advances by simulation time.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const url = new URL('scripts/g1-box-p0/?manual', process.env.VITE_URL ?? 'http://127.0.0.1:3000/');
const out = resolve('artifacts/g1-p0');
const record = process.argv.includes('--video');
const sweep = process.argv.includes('--sweep');
const runs = Number(process.env.RUNS ?? 1);
assert(Number.isSafeInteger(runs) && runs > 0);
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? (existsSync('/usr/local/bin/google-chrome')
    ? '/usr/local/bin/google-chrome' : '/usr/bin/google-chrome'),
  headless: true,
  args: existsSync('/dev/dri/renderD128') ? ['--use-gl=angle', '--use-angle=gl', '--enable-gpu'] : []
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.p0 || window.p0Error, { timeout: 120000 });
  const failure = await page.evaluate(() => window.p0Error);
  assert(!failure, failure);
  const environment = await page.evaluate(() => {
    const { sim } = window.p0;
    const gl = document.querySelector('#world').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { version: sim.config.revision, mujoco: sim.mj.mj_versionString(),
      gpu: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), conversionError: sim.config.onnxErrors };
  });
  const report = { chrome: await browser.version(), ...environment, defaultCm: [-8, 0], repeats: [], offsets: [] };
  console.log(report);

  async function test(offset = null, blind = false) {
    const result = await page.evaluate(async (xy, masked) => {
      const { sim, reset, capture, draw, result, advance } = window.p0;
      if (xy) sim.resetAt(xy[0] / 100, xy[1] / 100);
      else reset();
      const start = performance.now();
      let min = 1, max = 0;
      const sample = image => {
        capture(image);
        if (masked) image.fill(1);
        for (const d of image) {
          min = Math.min(d, min);
          max = Math.max(d, max);
        }
      };
      while (sim.tick < sim.duration) await advance(sim, sample);
      draw();
      return { ...result(), min, max, elapsedMs: performance.now() - start };
    }, offset, blind);
    console.log(offset ?? (blind ? 'depth masked' : 'default'), JSON.stringify(result));
    assert.equal(result.box, 495);
    assert.equal(result.walk, 199);
    assert.equal(result.depthFrames, 443);
    assert(result.min >= 0.067 && result.max <= 1 && (blind || result.max-result.min > 0.1));
    return result;
  }

  for (let i = 0; i < runs; ++i) report.repeats.push(await test());
  if (sweep) {
    report.upstream = await test([0, 0]);
    report.masked = await test(null, true);
    // Keep the earlier placement grid for comparison with the selected P0 default.
    for (const [cx, cy] of [[-4, -4], report.defaultCm]) {
      for (const x of [cx-2, cx, cx+2]) {
        for (const y of [cy-2, cy, cy+2]) {
          report.offsets.push({ centerCm: [cx, cy], cm: [x, y], ...await test([x, y]) });
        }
      }
    }
  }
  const passed = report.repeats.filter(r => r.passed).length;
  console.log('Default placements', passed, '/', runs);
  writeFileSync(resolve(out, sweep ? 'sweep.json' : 'result.json'), JSON.stringify(report, null, 2));
  assert(passed / runs >= 0.9, 'Failed to lift, carry, place upright and recover');

  if (record) {
    // Capture exactly two policy ticks per frame. No interpolation or motion replay.
    const dir = resolve(out, 'frames');
    mkdirSync(dir, { recursive: true });
    const count = await page.evaluate(() => {
      window.p0.reset();
      document.querySelector('#restart').hidden = true;
      return window.p0.sim.duration / 2;
    });
    for (let i = 0; i < count; ++i) {
      await page.evaluate(async () => {
        const { step, draw } = window.p0;
        await step();
        await step();
        draw();
      });
      await page.screenshot({ path: resolve(dir, String(i).padStart(4, '0') + '.jpg'), quality: 95 });
    }
    const result = await page.evaluate(() => window.p0.result());
    console.log('Recorded', result);
    assert(result.passed);
    const ffmpeg = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '25',
      '-i', resolve(dir, '%04d.jpg'), '-frames:v', String(count), '-pix_fmt', 'yuv420p',
      '-c:v', 'libx264', '-crf', '17', '-movflags', '+faststart', resolve(out, 'g1-box.mp4')]);
    assert.equal(ffmpeg.status, 0, ffmpeg.error?.message ?? ffmpeg.stderr?.toString());
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
