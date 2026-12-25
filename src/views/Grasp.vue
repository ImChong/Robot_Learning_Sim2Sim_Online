<template>
  <div class="learn grasp" data-test="learn-grasp" :data-ready="ready" :data-paused="paused" :data-tick="tick">
    <section ref="stage" class="stage" :aria-label="t.scene">
      <div ref="viewport" class="viewport" tabindex="0" :aria-label="t.keys"></div>
      <span v-if="ready" class="threshold" aria-hidden="true">{{ GOAL_HEIGHT * 100 }} cm</span>
      <div v-for="(frame, i) in frames" :key="i" class="tag glass" :class="i ? 'b' : 'a'">
        <strong>{{ i ? 'B' : 'A' }}</strong> μ {{ (i ? mu : fixedMu).toFixed(2) }}
        <span>{{ status(frame) }}</span>
      </div>
      <LearnControls lesson="grasp" :language="language" :ready="ready" :paused="paused" :slow="slow"
        :finished="finished" :step-ms="STEP_SECONDS * 1000" :time="time" @lesson="$emit('lesson', $event)"
        @view="scene.resetView()" @play="togglePlay" @step="step" @slow="slow = !slow" @reset="restart" />
    </section>

    <aside v-if="ready" id="controls-panel" class="panel glass" tabindex="-1" :aria-label="t.title">
      <div class="panel-body">
        <header>
          <h2><i class="ph ph-book-open-text" aria-hidden="true"></i>{{ t.title }}</h2>
          <span>44 mm · 150 g</span>
        </header>
        <div class="chapters" role="group" :aria-label="t.jump">
          <button v-for="(at, i) in checkpoints" :key="at" :aria-pressed="phase === i"
            :data-test="'grasp-phase-' + i" :title="t.jump" @click="jump(at)">
            {{ t.phases[i] }} <small>{{ at.toFixed(1) }} s</small>
          </button>
        </div>
        <div>
          <h3 aria-live="polite">{{ finished ? (frames[1].success ? t.compare : t.result) : t.questions[phase] }}</h3>
          <p>{{ explanation }}</p>
        </div>

        <div class="friction">
          <label for="grasp-mu">{{ t.friction }} <b>{{ mu.toFixed(2) }}</b></label>
          <input id="grasp-mu" data-test="grasp-mu" type="range" min="0.2" max="0.8" step="0.05"
            :value="mu" @input="setMu($event.target.valueAsNumber)" />
          <div class="ends"><span>0.20 · {{ t.smooth }}</span><span>{{ t.rough }} · 0.80</span></div>
        </div>
        <table>
          <thead>
            <tr><th></th><th>{{ t.contacts }}</th><th>{{ t.gap }}</th><th>{{ t.held }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="(frame, i) in frames" :key="i" :class="i ? 'b' : 'a'" :data-test="i ? 'grasp-b' : 'grasp-a'"
              :data-height="frame.height" :data-contacts="contacts(frame)" :data-held="frame.held" :data-success="frame.success">
              <th scope="row">{{ i ? 'B' : 'A' }}</th>
              <td>{{ contacts(frame) }} / 2</td>
              <td>{{ (frame.gap * 1000).toFixed(1) }} mm</td>
              <td>
                {{ frame.held.toFixed(2) }} s
                <div class="track"><div :style="{ width: Math.min(100, frame.held / GOAL_SECONDS * 100) + '%' }"></div></div>
              </td>
            </tr>
          </tbody>
        </table>
        <figure>
          <figcaption>
            <strong>{{ t.height }}</strong>
            <span v-for="(frame, i) in frames" :key="i" :class="i ? 'b' : 'a'">
              {{ i ? 'B' : 'A' }} {{ (frame.height * 100).toFixed(1) }} cm
            </span>
          </figcaption>
          <div class="plot" aria-hidden="true">
            <small>{{ GOAL_HEIGHT * 100 }} cm</small>
            <svg viewBox="0 0 400 120" preserveAspectRatio="none">
              <line v-for="s in DURATION + 1" :key="s" :x1="(s-1)*100" :x2="(s-1)*100" y1="0" y2="120" />
              <line class="goal" x1="0" x2="400" :y1="120 - GOAL_HEIGHT*1000" :y2="120 - GOAL_HEIGHT*1000" />
              <line x1="0" x2="400" y1="120" y2="120" />
              <polyline v-for="i in [1, 0]" :key="i" :class="i ? 'b' : 'a'" :points="points(i)" />
            </svg>
            <div class="ends"><span v-for="s in DURATION + 1" :key="s">{{ s - 1 }} s</span></div>
          </div>
        </figure>
      </div>
      <footer>
        <a v-if="showExternalSourceLinks" target="_blank" rel="noopener noreferrer"
          href="https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/blob/main/src/simulation/graspPhysics.js">
          <i class="ph ph-code" aria-hidden="true"></i>{{ common.source }}
        </a>
        <button data-test="grasp-compare" class="primary" @click="setMu(mu === fixedMu ? defaultMu : fixedMu)">
          <i :class="['ph', mu === fixedMu ? 'ph-arrow-counter-clockwise' : 'ph-equals']" aria-hidden="true"></i>
          {{ mu === fixedMu ? t.restore : t.same }}
        </button>
      </footer>
    </aside>
    <div v-else class="load glass" :role="failed ? 'alert' : 'status'">
      <template v-if="failed">
        <p>{{ common.failed }}</p>
        <button class="primary" @click="boot">{{ common.retry }}</button>
      </template>
      <template v-else>{{ t.loading }}…</template>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import LearnControls from '@/components/LearnControls.vue'
import { showExternalSourceLinks } from '@/config/siteLinks'
import { createGraspExperiment, DURATION, GOAL_HEIGHT, GOAL_SECONDS, STEP_SECONDS } from '@/simulation/graspPhysics.js'
import { createGraspScene } from '@/simulation/graspScene.js'
import loadMujoco from '@/simulation/loadMujoco.js'
import { canUseSimulationShortcut } from '@/utils/ampKeyboardCommand.js'
import { lessonText } from './learnText.js'
import { graspText } from './graspText.js'

defineEmits(['lesson'])
const props = defineProps({ language: String, visualTheme: String })
const t = computed(() => graspText[props.language] ?? graspText.en)
const common = computed(() => lessonText[props.language] ?? lessonText.en)
const stage = ref(null)
const viewport = ref(null)
const ready = ref(false)
const failed = ref(false)
const paused = ref(true)
const slow = ref(false)
const tick = ref(0)
const time = computed(() => tick.value * STEP_SECONDS)
const checkpoints = [0.8, 1.6, DURATION]
const phase = computed(() => time.value < 0.9 ? 0 : time.value <= checkpoints[1] ? 1 : 2)
const lastTick = DURATION / STEP_SECONDS
const finished = computed(() => tick.value === lastTick)
const fixedMu = 0.3
const defaultMu = 0.6
const mu = ref(defaultMu)
const frames = shallowRef([])
const arms = []
const history = []
let scene, request, previous, remaining

const contacts = frame => Number(frame.left) + Number(frame.right)
const explanation = computed(() => {
  if (phase.value !== 0) return t.value.answers[phase.value]
  if (contacts(frames.value[0]) === 2) return t.value.touching
  return mu.value === fixedMu ? t.value.equal : t.value.answers[0]
})

function status(frame) {
  if (frame.success) return t.value.success
  if (frame.held) return t.value.holding
  if (contacts(frame) === 2) return t.value.touched
  if (contacts(frame)) return t.value.single
  return frame.time > 0.9 ? t.value.slipped : t.value.waiting
}

function points(index) {
  return history.slice(0, tick.value + 1).map(pair => {
    const frame = pair[index]
    return frame.time * 100 + ',' + (120 - frame.height * 1000)
  }).join(' ')
}

// Only simulate unseen steps. A checkpoint or replay uses the same measured poses as the graph.
function show(n) {
  while (history.length <= n) history.push(arms.map(arm => arm.step()))
  tick.value = n
  frames.value = history[n]
  scene.update(frames.value)
}

function pause() {
  paused.value = true
  cancelAnimationFrame(request)
}

function jump(seconds) {
  pause()
  show(Math.round(seconds / STEP_SECONDS))
}

function setMu(value) {
  mu.value = value
  history.length = 0
  history.push([arms[0].reset(fixedMu), arms[1].reset(mu.value)])
  jump(0)
}

function restart() {
  jump(0)
  scene.resetView()
}

function step() {
  if (paused.value && !finished.value) show(tick.value + 1)
}

function animate(now) {
  remaining += Math.min(100, now - previous) * (slow.value ? 0.25 : 1)
  previous = now
  const count = Math.floor(remaining / (STEP_SECONDS * 1000))
  if (count > 0) {
    remaining -= count * STEP_SECONDS * 1000
    show(Math.min(lastTick, tick.value + count))
  }
  if (finished.value) pause()
  else request = requestAnimationFrame(animate)
}

function togglePlay() {
  if (!paused.value) return pause()
  if (finished.value) show(0)
  paused.value = false
  previous = performance.now()
  remaining = 0
  request = requestAnimationFrame(animate)
}

function onKey(event) {
  if (!ready.value || event.repeat || !canUseSimulationShortcut(event, '.grasp .viewport')) return
  if (event.code === 'Space') togglePlay()
  else if (event.code === 'ArrowRight') step()
  else return
  event.preventDefault()
}

function dispose() {
  pause()
  for (const arm of arms) arm.dispose()
  arms.length = 0
  scene?.dispose()
  scene = null
}

async function boot() {
  failed.value = false
  try {
    const mj = await loadMujoco()
    if (!viewport.value) return
    arms.push(createGraspExperiment(mj, fixedMu))
    arms.push(createGraspExperiment(mj, mu.value))
    scene = createGraspScene(viewport.value, stage.value, props.visualTheme)
    setMu(mu.value)
    ready.value = true
  } catch (error) {
    console.error('Grasp:', error)
    dispose()
    failed.value = true
  }
}

function onVisibility() {
  if (document.hidden) pause()
}

watch(() => props.visualTheme, theme => scene?.setTheme(theme))
onMounted(() => {
  document.addEventListener('keydown', onKey)
  document.addEventListener('visibilitychange', onVisibility)
  boot()
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  document.removeEventListener('visibilitychange', onVisibility)
  dispose()
})
</script>

<style scoped src="./learnButtons.css"></style>
<style scoped src="./learn.css"></style>
<style scoped>
.grasp { --orange: #ffb169; }
[data-theme="light"] .grasp { --orange: #b75610; }
.a { --ink: var(--orange); }
.b { --ink: var(--accent); }
.viewport :deep(canvas) { width: 100%; height: 100%; display: block; }
.threshold {
  position: absolute; top: var(--goal-y); left: 50%; transform: translate(-50%, -50%);
  color: var(--text); font: .77rem var(--font-mono); white-space: nowrap;
  background: var(--surface); border: 1px solid var(--border-strong);
  padding: 3px 7px; border-radius: 6px; pointer-events: none;
}
.tag {
  position: absolute; top: calc(var(--bench-y) + 12px); transform: translateX(-50%);
  display: flex; align-items: center; gap: 8px; padding: 7px 12px; border-radius: 10px;
  font-size: .81rem; white-space: nowrap; pointer-events: none;
}
.tag.a { left: 25%; }
.tag.b { left: 75%; }
.tag span { border-left: 1px solid var(--border-strong); padding-left: 8px; }
.tag strong, tbody th, figcaption span { color: var(--ink); }
.chapters small { font-size: .7rem; font-weight: 400; }
.friction { padding: 12px 14px; background: var(--bg-alt); border-radius: 10px; }
.friction label, .ends { display: flex; align-items: center; justify-content: space-between; }
.friction label { font-size: .875rem; font-weight: 550; }
.friction b { font-family: var(--font-mono); color: var(--accent); }
input { display: block; cursor: pointer; width: 100%; height: 28px; }
.ends, .plot small { font-size: .72rem; color: var(--text-muted); }
table { text-align: center; font-size: .8rem; border-collapse: collapse; }
thead { color: var(--text-muted); }
thead th { font-weight: 450; }
tbody th, td { padding: 6px 0; font: 500 .82rem var(--font-mono); }
tbody th { font-weight: 650; text-align: left; }
.track { background: var(--border-strong); height: 3px; width: 74px; margin: 2px auto 0; border-radius: 2px; }
.track div { height: 100%; background: var(--ink); border-radius: inherit; }
figure { margin: 0; border-top: 1px solid var(--border-strong); padding-top: 14px; }
figcaption { display: flex; align-items: center; gap: 12px; font-size: .8rem; }
figcaption strong { font-size: .94rem; margin-right: auto; }
figcaption span::before { display: inline-block; width: 13px; border-top: 2px solid; content: ''; vertical-align: middle; margin-right: 4px; }
figcaption .a::before { border-top-style: dashed; }
.plot { position: relative; height: clamp(76px, 12vh, 116px); margin: 10px 9px 24px 40px; }
.plot small { position: absolute; right: calc(100% + 9px); top: 58.33%; white-space: nowrap; transform: translateY(-50%); }
.plot .ends { margin: 5px -8px 0; }
svg { display: block; width: 100%; height: 100%; overflow: visible; }
line { stroke: var(--border-strong); }
.goal { stroke: var(--text-muted); stroke-dasharray: 4 5; }
polyline { stroke: var(--ink); stroke-width: 2.5; fill: none; vector-effect: non-scaling-stroke; }
polyline.a { stroke-dasharray: 5 3; }

@media (max-width: 1000px), (max-height: 780px) {
  .tag { top: calc(var(--bench-y) + 4px); padding: 4px 7px; gap: 5px; font-size: .74rem; }
  .tag span { padding-left: 5px; }
  .friction { padding: 8px 12px; }
  .friction label, tbody th, td { font-size: .78rem; }
  tbody th, td { padding: 3px 0; }
  figure { padding-top: 9px; }
  figcaption { gap: 7px; font-size: .73rem; }
  figcaption strong { font-size: .84rem; }
  .plot { height: 60px; }
}
@media (max-width: 760px), (max-height: 550px) {
  .threshold { font-size: .61rem; padding: 1px 3px; }
  .tag { font-size: .68rem; border-radius: 6px; padding: 2px 6px; gap: 4px; }

  h2 { font-size: .94rem; }
  header span { white-space: nowrap; font-size: .7rem; }
  .chapters button { gap: 3px; }
  .chapters small { font-size: .63rem; }
}
@media (max-width: 360px), (orientation: landscape) and (max-width: 680px) {
  .tag { font-size: .63rem; padding: 2px 4px; }
  footer a, footer button { font-size: .75rem; }
  figcaption span::before { display: none; }
}
@media (max-width: 760px) and (orientation: portrait) {
  .grasp { grid-template-rows: max(265px, 38%) minmax(0, 1fr); }
  .panel-body { gap: 7px; padding: 10px 16px; }
  .friction { padding: 6px 10px; }
  .friction .ends { display: none; }
  .plot { height: 49px; margin-top: 6px; margin-bottom: 19px; }
  .plot .ends { margin-top: 3px; }
  figure { padding-top: 6px; }
  tbody th, td { padding: 2px 0; }
}
</style>
