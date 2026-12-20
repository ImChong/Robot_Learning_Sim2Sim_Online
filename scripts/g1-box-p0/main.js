import loadMujoco from '../../src/simulation/loadMujoco.js';
import { loadExperiment, advance } from './control.js';
import { createView } from './view.js';

const el = id => document.getElementById(id);
const ctx = el('depth').getContext('2d');
const image = ctx.createImageData(64, 48);
const button = el('restart');

async function start() {
  const sim = await loadExperiment(await loadMujoco());
  const view = createView(sim, el('world'));
  const depth = sim.box.feeds.depth.data;
  const draw = () => {
    view.draw();
    const m = sim.metrics;
    const ready = sim.depthFrames > 0;
    for (let i = 0; i < depth.length; ++i) {
      const v = ready ? 1 - depth[i] : 0;
      image.data[4*i] = 12 + v*245;
      image.data[4*i + 1] = 35 + v*225;
      image.data[4*i + 2] = 57 + v*145;
      image.data[4*i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    el('time').textContent = (sim.tick/50).toFixed(2) + ' s';
    el('peak').textContent = m.peak.toFixed(2) + ' m';
    el('carry').textContent = m.carry.toFixed(2) + ' m';
    el('grip').textContent = m.left && m.right ? '双手' : m.left ? '左手' : m.right ? '右手' : '无';
    const labels = {
      prepare: '准备', stand: '站立', transition: '切换策略', recover: '恢复站立',
      reach: '准备抓取', grasp: '双手夹持', carry: '持箱移动', release: '松手', placed: '箱子落地',
      completed: '搬运完成 · 箱体直立', missed: m.upright ? '未完成搬运' : '未完成搬运 · 箱体侧倒'
    };
    el('state').textContent = labels[sim.stage];
  };
  const step = () => advance(sim, view.capture);
  const query = new URLSearchParams(location.search);
  const reset = () => {
    if (query.has('source')) sim.resetAt(0, 0);
    else sim.reset();
    draw();
  };
  const result = () => sim.metrics.result();
  window.p0 = { sim, reset, step, draw, result, capture: view.capture, advance };
  window.addEventListener('resize', draw);
  if (query.has('manual')) return reset();
  let running = false;
  let restart = false;
  async function run() {
    if (running) { restart = true; return; }
    running = true;
    do {
      restart = false;
      reset();
      // Pace by simulation time even if the browser throttles requestAnimationFrame.
      let deadline = performance.now();
      while (sim.tick < sim.duration && !restart) {
        const now = performance.now();
        deadline = Math.max(deadline, now - 40);
        do {
          await step();
          deadline += 20;
        } while (deadline <= now && sim.tick < sim.duration);
        draw();
        await new Promise(resolve => setTimeout(resolve, Math.max(0, deadline - performance.now())));
      }
    } while (restart);
    running = false;
    console.log('G1 P0', JSON.stringify(result()));
  }
  button.disabled = false;
  button.onclick = () => run().catch(fail);
  await run();
}

function fail(error) {
  window.p0Error = String(error);
  button.disabled = true;
  el('state').textContent = String(error);
  console.error(error);
}
start().catch(fail);
