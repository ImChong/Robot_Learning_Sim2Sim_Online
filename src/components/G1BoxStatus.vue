<template>
  <section ref="panel" class="carry" :class="{ compact, finished: snapshot.passed, failed: snapshot.missed }"
    data-test="box-status" :data-stage="snapshot.stage" :data-tick="snapshot.tick"
    :data-paused="snapshot.paused" :data-rate="snapshot.rate">
    <div class="readout">
      <figure :title="t.depth">
        <canvas ref="preview" width="64" height="48" role="img" :aria-label="t.depth"></canvas>
        <figcaption>D435</figcaption>
      </figure>
      <div class="progress">
        <div class="phase-row">
          <strong role="status">
            <i v-if="snapshot.done" :class="['ph', snapshot.passed ? 'ph-check-circle' : 'ph-warning-circle']" aria-hidden="true"></i>
            {{ snapshot.paused ? t.paused : t[snapshot.stage] }}
          </strong>
          <span class="time">{{ (snapshot.tick / 50).toFixed(1) }} s</span>
        </div>
        <progress :max="runner.duration" :value="snapshot.tick" :aria-label="t.progress"></progress>
        <div class="detail" data-test="box-detail">{{ detail }}</div>
      </div>
    </div>

    <dl v-show="!compact">
      <div><dt>{{ t.lift }}</dt><dd data-test="box-lift">{{ snapshot.lift.toFixed(2) }} m</dd></div>
      <div><dt>{{ t.distance }}</dt><dd data-test="box-distance">{{ snapshot.distance.toFixed(2) }} m</dd></div>
      <div><dt>{{ snapshot.done ? t.held : t.contact }}</dt>
        <dd>{{ snapshot.done ? snapshot.held.toFixed(2) + ' s' : t[snapshot.grip] }}</dd>
      </div>
    </dl>

    <div class="actions">
      <button v-show="!snapshot.done" type="button" class="primary" data-test="box-pause"
        :disabled="snapshot.done" @click="togglePause">
        <i :class="['ph', snapshot.paused ? 'ph-play' : 'ph-pause']" aria-hidden="true"></i>
        {{ snapshot.paused ? t.resume : t.pause }}
      </button>
      <button type="button" data-test="demo-reset" :class="{ primary: snapshot.done }"
        :aria-label="t.restart" :title="t.restart" @click="restart">
        <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>
        <span :class="{ 'visually-hidden': !snapshot.done }">{{ t.restart }}</span>
      </button>
      <button type="button" class="speed" data-test="box-speed" :title="t.slow"
        :aria-label="t.slow" :aria-pressed="snapshot.rate === 0.5" @click="toggleSpeed">0.5×</button>
      <button type="button" data-test="box-recenter" :aria-label="t.recenter"
        :title="t.recenter" @click="resetView">
        <i class="ph ph-frame-corners" aria-hidden="true"></i>
      </button>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, onUnmounted, shallowRef } from 'vue';
import { observeCarryViewport } from '@/simulation/g1Box/viewport.js';
import { DROP_ZONE } from '@/simulation/g1Box/metrics.js';

const props = defineProps({
  runner: { type: Object, required: true },
  host: { type: Object, required: true },
  language: { type: String, required: true },
  compact: Boolean
});
const emit = defineEmits(['restart']);
const labels = {
  zh: {
    prepare: '准备', stand: '站立就绪', transition: '调整姿态', reach: '伸手抓取', grasp: '双手夹持',
    carry: '持箱移动', release: '松手', placed: '箱子落地', recover: '恢复站立',
    completed: '搬运完成', missed: '未完成', error: '运行中断', retry: '请重新搬运',
    progress: '搬运进度', lift: '最大抬升', distance: '持箱位移', contact: '手部接触', held: '双手持箱',
    both: '双手', left: '左手', right: '右手', none: '无', depth: 'D435 头部深度图 64 × 48',
    pause: '暂停', paused: '已暂停', resume: '继续', restart: '重新搬运', slow: '半速播放', recenter: '恢复视角',
    goal: '搬到绿圈 · 约 1.5 m', offset: '距圆心', upright: '箱体直立', down: '机器人跌倒',
    dropped: '未能持续持箱', tipped: '箱体侧倒', outside: '未放入绿圈', unsettled: '未稳定放下'
  },
  en: {
    prepare: 'Preparing', stand: 'Ready', transition: 'Adjusting', reach: 'Reaching', grasp: 'Grasping',
    carry: 'Carrying', release: 'Releasing', placed: 'Box down', recover: 'Standing up',
    completed: 'Delivered', missed: 'Incomplete', error: 'Interrupted', retry: 'Restart to try again',
    progress: 'Carry progress', lift: 'Peak lift', distance: 'Carried', contact: 'Contact', held: 'Both hands',
    both: 'Both', left: 'Left', right: 'Right', none: 'None', depth: 'D435 head camera depth, 64 × 48',
    pause: 'Pause', paused: 'Paused', resume: 'Resume', restart: 'Restart carry', slow: 'Half speed', recenter: 'Reset view',
    goal: 'Green circle · ~1.5 m', offset: 'Off center', upright: 'Upright', down: 'Robot fell',
    dropped: 'Grip lost', tipped: 'Box tipped', outside: 'Outside the circle', unsettled: 'Box not settled'
  }
};
const t = computed(() => labels[props.language] ?? labels.en);
const panel = shallowRef(null);
const preview = shallowRef(null);
const snapshot = shallowRef(readStatus());
const detail = computed(() => {
  const s = snapshot.value;
  const l = t.value;
  if (s.stage === 'error') return l.retry;
  if (s.missed) {
    if (!s.standing) return l.down;
    if (s.held < 1 || s.distance <= 1) return l.dropped;
    if (!s.upright) return l.tipped;
    return s.offset > DROP_ZONE.radius ? l.outside : l.unsettled;
  }
  if (s.paused && !s.distance) return l[s.stage] + ' · ' + l.goal;
  if (s.paused && !s.floor) return l[s.stage] + ' · ' + s.distance.toFixed(2) + ' m';
  if (s.passed || (s.floor && s.distance > 0)) {
    return (s.passed ? l.upright + ' · ' : '') + l.offset + ' ' + (100*s.offset).toFixed(1) + ' cm';
  }
  if (!s.distance && s.grip !== 'none') return l[s.grip] + ' · ' + l.lift + ' ' + s.lift.toFixed(2) + ' m';
  if (s.distance > 0) return l[s.grip] + ' · ' + l.distance + ' ' + s.distance.toFixed(2) + ' m';
  return l.goal;
});

function readStatus() {
  const { metrics: m, stage, tick, paused, playbackRate, finished, failed } = props.runner;
  return {
    stage, tick, paused, rate: playbackRate, done: finished || failed,
    passed: stage === 'completed', missed: stage === 'missed' || failed,
    lift: m.peak, distance: m.carry, floor: m.floor, upright: m.upright, standing: m.standing,
    held: m.bothTicks / 50, offset: m.toGoal,
    grip: m.left && m.right ? 'both' : m.left ? 'left' : m.right ? 'right' : 'none'
  };
}
function togglePause() {
  props.runner.togglePause();
  snapshot.value = readStatus();
}
function toggleSpeed() {
  props.runner.toggleSpeed();
  snapshot.value = readStatus();
}
function restart() {
  emit('restart');
  snapshot.value = readStatus();
}
defineExpose({ togglePause });

// Read the last policy input without triggering a second depth render.
let timer, viewport;
function resetView() {
  viewport?.resetView();
}
onMounted(() => {
  viewport = observeCarryViewport(props.host, props.runner, panel.value.closest('.controls'));
  const ctx = preview.value.getContext('2d');
  const image = ctx.createImageData(64, 48);
  let displayedFrame = -1;
  const refresh = () => {
    const { box, depthFrames, tick, failed, paused } = props.runner;
    if (tick !== snapshot.value.tick || paused !== snapshot.value.paused || (failed && snapshot.value.stage !== 'error')) {
      snapshot.value = readStatus();
    }
    if (displayedFrame === depthFrames) return;
    displayedFrame = depthFrames;
    const depth = box.feeds.depth.data;
    for (let i = 0; i < depth.length; ++i) {
      const v = depthFrames ? 1 - depth[i] : 0;
      image.data[4*i] = 12 + v*245;
      image.data[4*i+1] = 35 + v*225;
      image.data[4*i+2] = 57 + v*145;
      image.data[4*i+3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  };
  refresh();
  timer = setInterval(refresh, 100);
});
onUnmounted(() => {
  clearInterval(timer);
  viewport?.disconnect();
});
</script>

<style scoped>
.carry { flex: none; padding: 7px 14px 13px; font-size: 0.84rem; --track: var(--accent); }
.finished { --track: rgb(var(--v-theme-success)); }
.failed { --track: rgb(var(--v-theme-error)); }
.readout, .phase-row, .actions { display: flex; align-items: center; }
.readout { gap: 12px; }
.phase-row { justify-content: space-between; gap: 4px; line-height: 1.4; }
.phase-row strong { font-weight: 600; }
.finished strong, .failed strong { color: color-mix(in srgb, var(--track) 70%, var(--text)); }
.phase-row i { vertical-align: -1px; }
figure { position: relative; flex: none; width: 72px; }
canvas { width: 100%; display: block; border-radius: 7px; image-rendering: pixelated; }
figcaption {
  position: absolute; top: 3px; left: 5px; font: 500 10px var(--font-mono); color: white;
  text-shadow: 0 1px 3px #000;
}
.progress { flex: 1; min-width: 0; }
.time { font: 0.74rem var(--font-mono); white-space: nowrap; color: var(--text-muted); }
progress {
  display: block; appearance: none; border: 0; border-radius: 4px; overflow: hidden;
  width: 100%; height: 4px; margin: 7px 0; color: var(--track);
  background: rgba(var(--v-theme-on-surface), .12);
}
progress::-webkit-progress-bar { background: transparent; }
progress::-webkit-progress-value { background: var(--track); }
progress::-moz-progress-bar { background: var(--track); }
.detail { color: rgba(var(--v-theme-on-surface), .78); font-size: .75rem; line-height: 1.35; }
dl { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; margin-top: 11px; }
dt { font-size: .72rem; color: var(--text-muted); }
dd { font: 500 .83rem/1.6 var(--font-mono); }
.actions { margin-top: 12px; gap: 7px; }
button {
  background: var(--surface-strong); border: 1px solid var(--border-strong);
  color: var(--text); border-radius: 9px; display: inline-flex; justify-content: center;
  align-items: center; font: 550 .8rem var(--font-sans); min-width: 44px;
  min-height: 38px; gap: 6px; cursor: pointer; touch-action: manipulation;
}
button i { font-size: 1.06rem; }
button.primary {
  flex: 1; padding-inline: 6px;
  background: var(--accent); color: var(--on-accent); border-color: transparent;
}
button[aria-pressed="true"] { color: var(--accent); border-color: currentColor; }
button:hover { border-color: var(--accent); }
button:active { opacity: .78; }
button.speed { font-family: var(--font-mono); min-width: 50px; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (pointer: coarse), (max-width: 959px), (max-height: 699px) {
  button { min-height: 44px; }
}
@media (max-height: 540px) and (orientation: landscape), (max-width: 350px) {
  .carry { padding: 3px 10px 9px; }
  .readout { gap: 8px; }
  figure { width: 60px; }
  .actions { gap: 5px; margin-top: 8px; }
  button { font-size: .75rem; gap: 4px; }
}
@media (max-height: 445px) and (orientation: landscape) {
  dl { display: none; }
}
</style>
