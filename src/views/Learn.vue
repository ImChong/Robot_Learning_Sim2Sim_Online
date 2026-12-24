<template>
  <div class="learn" data-test="learn-mode" :data-tick="tick" :data-ready="ready" :data-paused="paused">
    <section ref="stage" class="stage" :aria-label="t.scene">
      <div class="viewport">
        <div id="mujoco-container" tabindex="0" :aria-label="t.keys"></div>
        <div ref="marker" class="marker" aria-hidden="true" hidden>
          <span v-if="sample">{{ t.knee }} <b>{{ degrees(sample.angles.at(-1)) }}</b></span>
        </div>
      </div>

      <template v-if="ready">
        <div class="status glass">
          <strong>G1 AMP</strong>
          <span>{{ paused ? t.paused : t.running }}</span>
          <span>{{ (tick * sample.stepMs / 1000).toFixed(2) }} s</span>
        </div>
        <button class="view glass" :aria-label="t.view" :title="t.view" @click="resetView">
          <i class="ph ph-frame-corners" aria-hidden="true"></i>
        </button>
        <div class="playback glass">
          <button class="primary" data-test="learn-play" :disabled="pending" @click="togglePlay">
            <i :class="['ph', paused ? 'ph-play' : 'ph-pause']" aria-hidden="true"></i>
            {{ paused ? t.play : t.pause }}
          </button>
          <button data-test="learn-step" :disabled="pending || !paused" @click="advance()">
            <i class="ph ph-skip-forward" aria-hidden="true"></i>{{ t.step }} +{{ sample.stepMs }} ms
          </button>
          <button data-test="learn-slow" :aria-pressed="slow" :title="t.slow" :aria-label="t.slow"
            @click="toggleSpeed">0.25×</button>
          <button data-test="learn-reset" :disabled="pending" :aria-label="t.reset" :title="t.reset" @click="restart">
            <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>
          </button>
        </div>
      </template>
    </section>

    <aside v-if="ready" id="controls-panel" class="panel glass" tabindex="-1" :aria-label="t.title">
      <div class="panel-body" ref="body">
        <header>
          <h2><i class="ph ph-book-open-text" aria-hidden="true"></i>{{ t.title }}</h2>
          <span>{{ lesson + 1 }} / {{ t.lessons.length }}</span>
        </header>
        <div class="chapters" role="group" :aria-label="t.chapters">
          <button v-for="(item, index) in t.lessons" :key="index" :aria-pressed="lesson === index"
            :data-test="'learn-chapter-' + index" @click="selectLesson(index)">{{ item.label }}</button>
        </div>

        <div class="lesson">
          <h3>{{ chapter.question }}</h3>
          <p>{{ chapter.answer }}</p>
          <div v-if="lesson === 1" class="illustration">
            <span>{{ t.history }} (m/s)</span>
            <b data-test="learn-history">{{ sample.history.join(' → ') }}</b>
            <details>
              <summary>{{ sample.obsSize }} × {{ sample.historyLength }} {{ t.frames }} = {{ sample.obsSize * sample.historyLength }} {{ t.inputs }}</summary>
              <div class="inputs">
                <span v-for="block in blocks" :key="block.name">{{ t.blocks[block.name] }} <b>{{ block.size }}</b></span>
              </div>
            </details>
          </div>
          <div v-else-if="lesson === 2" class="illustration">
            <span>{{ t.formula }}</span>
            <b>{{ degrees(sample.defaultAngle) }} + {{ degrees(sample.scale) }} × ({{ sample.action.toFixed(3) }}) ≈ {{ degrees(sample.target) }}</b>
          </div>
          <div v-else-if="lesson === 3" class="illustration">
            <span>{{ t.torque }} (N·m)</span>
            <b>{{ sample.torques.map(v => v.toFixed(2)).join(' → ') }}</b>
          </div>
        </div>

        <div class="directions" role="group" :aria-label="t.direction">
          <button v-for="cmd in commands" :key="cmd.id" :data-test="'learn-' + cmd.id"
            :aria-pressed="speed === cmd.vx" @click="setCommand(cmd.vx)">
            <kbd>{{ cmd.key }}</kbd>{{ t[cmd.id] }}
          </button>
        </div>
        <div class="command">
          <span>{{ t.used }} <b data-test="learn-command">{{ sample.command.toFixed(1) }} m/s</b></span>
          <span v-if="speed !== sample.command">{{ t.queued }} {{ speed.toFixed(1) }} m/s</span>
          <span v-else>{{ t.action }} <b>{{ sample.action.toFixed(3) }}</b></span>
        </div>

        <LearnKneeChart :sample="sample" :paused="paused" :language="language" />
      </div>

      <footer>
        <a v-if="showExternalSourceLinks" :href="sourceLink" target="_blank" rel="noopener noreferrer">
          <i class="ph ph-code" aria-hidden="true"></i>{{ t.source }}
        </a>
        <button data-test="learn-prev" :aria-label="t.prev" :disabled="!lesson" @click="selectLesson(lesson - 1)">
          <i class="ph ph-arrow-left" aria-hidden="true"></i>
        </button>
        <button class="primary" data-test="learn-next" @click="selectLesson((lesson + 1) % t.lessons.length)">
          {{ lesson === t.lessons.length - 1 ? t.review : t.next }}
          <i :class="['ph', lesson === t.lessons.length - 1 ? 'ph-arrow-u-up-left' : 'ph-arrow-right']" aria-hidden="true"></i>
        </button>
      </footer>
    </aside>

    <div v-else class="load glass" :role="failed ? 'alert' : 'status'">
      <template v-if="failed">
        <p>{{ t.failed }}</p>
        <button class="primary" @click="boot">{{ t.retry }}</button>
      </template>
      <template v-else>
        {{ t.loading }} · {{ progress }}%
        <v-progress-linear color="primary" :model-value="progress" :aria-label="t.loading" rounded />
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { MuJoCoDemo } from '@/simulation/main.js'
import loadMujoco from '@/simulation/loadMujoco.js'
import { buildObsLayout } from '@/simulation/policyTelemetry.js'
import { AMP_CMD_WALK, canUseSimulationShortcut } from '@/utils/ampKeyboardCommand.js'
import { showExternalSourceLinks } from '@/config/siteLinks'
import LearnKneeChart from '@/components/LearnKneeChart.vue'
import { lessonText } from './learnText.js'

const props = defineProps({ language: String, visualTheme: String })
const t = computed(() => lessonText[props.language] ?? lessonText.en)
const commands = [
  { id: 'forward', key: 'W', vx: AMP_CMD_WALK.vx },
  { id: 'stop', key: 'X', vx: 0 },
  { id: 'backward', key: 'S', vx: -AMP_CMD_WALK.vxBack },
]
const sources = [
  'utils/ampKeyboardCommand.js#L44', 'simulation/policyRunner.js#L183',
  'simulation/policyRunner.js#L282', 'simulation/main.js#L708',
]
const lesson = ref(0)
const chapter = computed(() => t.value.lessons[lesson.value])
const sourceLink = computed(() => 'https://github.com/ImChong/Robot_Learning_Sim2Sim_Online/blob/main/src/' + sources[lesson.value])
const body = ref(null)
const stage = ref(null)
const marker = ref(null)
const progress = ref(0)
const failed = ref(false)
const ready = ref(false)
const paused = ref(true)
const pending = ref(false)
const slow = ref(false)
const tick = ref(0)
const speed = ref(AMP_CMD_WALK.vx)
const sample = shallowRef(null)
let blocks = []
let demo
let framing
let unmounted = false

function degrees(value) {
  return (value * 180 / Math.PI).toFixed(1) + '°'
}

function selectLesson(index) {
  lesson.value = index
  body.value.scrollTop = 0
}

function setCommand(vx) {
  speed.value = vx
  demo.params.cmdX = vx
}

function togglePlay() {
  if (pending.value) return
  paused.value = !paused.value
  demo.params.paused = paused.value
}

function toggleSpeed() {
  slow.value = !slow.value
  demo.policyRunner.playbackRate = slow.value ? 0.25 : 1
}

async function advance(reset = false) {
  if (!paused.value || pending.value) return
  pending.value = true
  try {
    // A pause can occur while the previous ONNX result is still in flight.
    while (demo?.stepBusy && !unmounted) await new Promise(requestAnimationFrame)
    if (!demo?.alive || unmounted) return
    if (reset) {
      demo.resetSimulation()
      setCommand(AMP_CMD_WALK.vx)
      tick.value = 0
      resetView()
    }
    return await demo.stepOnce()
  } finally {
    pending.value = false
  }
}

function resetView() {
  demo.resetCameraView({
    cameraPosition: [1.7, 1.28, -1.95], target: [0, 0.69, 0], followHeight: 0.69,
    minDistance: 0.6, maxPolarAngle: Math.PI / 2,
  })
}

function restart() {
  if (pending.value) return
  if (!paused.value) togglePlay()
  advance(true)
}

function onKey(event) {
  if (!ready.value || event.repeat) return
  const cmd = commands.find(c => event.code === 'Key' + c.key)
  // Direction keys also work after selecting a lesson button. Keep Space native on controls.
  const buttons = cmd ? '.learn button, [data-test="nav-mode-learn"]' : null
  if (!canUseSimulationShortcut(event, buttons)) return
  if (cmd) setCommand(cmd.vx)
  else if (event.code === 'Space') togglePlay()
  else if (event.code === 'ArrowRight') advance()
  else return
  event.preventDefault()
}

// Anchor the label to the rendered knee, including when orbiting the paused scene.
function trackKnee() {
  // Let the floor extend behind the lesson panel while keeping G1 in the open area.
  framing = new ResizeObserver(() => {
    const width = demo.container.clientWidth
    const height = demo.container.clientHeight
    const shift = (width - stage.value.clientWidth) / 2
    const lift = height < 500 ? 18 : 0
    demo.camera.setViewOffset(width, height, shift, lift, width, height)
  })
  framing.observe(stage.value)
  const knee = demo.bodies[demo.bodyIdByName.left_knee_link]
  const point = knee.position.clone()
  demo.scene.onAfterRender = (_, scene, camera) => {
    const label = marker.value
    if (!label || camera !== demo?.camera) return
    point.copy(knee.position).project(camera)
    label.hidden = Math.abs(point.z) > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1
    label.style.left = (point.x + 1) * 50 + '%'
    label.style.top = (1 - point.y) * 50 + '%'
  }
}

async function fail(error) {
  console.error('Learn Mode:', error)
  ready.value = false
  framing?.disconnect()
  await demo?.dispose()
  demo = null
  failed.value = true
}

async function boot() {
  progress.value = 0
  failed.value = false
  paused.value = true
  slow.value = false
  tick.value = 0
  try {
    const mujoco = await loadMujoco()
    if (unmounted) return
    progress.value = 10
    demo = new MuJoCoDemo(mujoco)
    await demo.switchSceneAndPolicy(undefined, undefined, {
      onnxPath: './examples/checkpoints/g1/walk_run_getup/model_60000.onnx',
      onProgress: p => { progress.value = 10 + Math.round(89 * p) },
    })
    if (unmounted) return demo.dispose()
    demo.setVisualTheme(props.visualTheme)
    demo.dragStateManager.ignoreTouch = true
    demo.setFollowEnabled(true)
    resetView()
    trackKnee()
    setCommand(AMP_CMD_WALK.vx)
    blocks = buildObsLayout(demo.policyRunner)
    const commandOffset = blocks.find(block => block.name === 'Command').offset
    demo.onLearnStep = data => {
      // Read the exact frames sent to ONNX, including the repeated initial frame.
      const history = Array.from({ length: data.historyLength }, (_, i) =>
        demo.policyRunner.fullObs[i * data.obsSize + commandOffset].toFixed(1))
      sample.value = { ...data, history }
      tick.value++
    }
    demo.main_loop().catch(fail)
    // Start paused on a real decision. No placeholder numbers or pre-recorded data.
    if (await advance() && !unmounted && sample.value) {
      progress.value = 100
      ready.value = true
    }
  } catch (error) {
    await fail(error)
  }
}

watch(() => props.visualTheme, theme => demo?.setVisualTheme(theme))
onMounted(() => {
  document.addEventListener('keydown', onKey)
  boot()
})
onBeforeUnmount(() => {
  unmounted = true
  framing?.disconnect()
  document.removeEventListener('keydown', onKey)
  // switchSceneAndPolicy owns its resources until it has finished loading.
  if (demo?.alive) demo.dispose()
})
</script>

<style scoped>
.learn {
  position: fixed;
  inset: var(--header-h) 0 0;
  display: grid;
  --panel-width: clamp(365px, 34vw, 440px);
  grid-template-columns: minmax(0, 1fr) var(--panel-width);
  color: var(--text);
  font-size: .875rem;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  background: var(--bg);
  --gap: clamp(12px, 1.6vw, 24px);
}
.glass {
  border: 1px solid var(--border-strong);
  background: var(--surface);
  box-shadow: var(--shadow-sm);
  backdrop-filter: blur(18px);
  border-radius: var(--radius);
}
.stage, .viewport { position: relative; min-height: 0; }
.viewport { height: 100%; margin-right: calc(-1 * var(--panel-width)); overflow: hidden; }
#mujoco-container { width: 100%; height: 100%; touch-action: none; }
#mujoco-container :deep(canvas) { display: block; width: 100%; height: 100%; }
.status, .view, .playback { position: absolute; display: flex; align-items: center; }
.status {
  top: var(--gap); left: var(--gap); border-radius: 10px;
  padding: 9px 13px; font-size: .8rem; color: var(--text-muted); gap: 12px;
}
.status strong { color: var(--text); border-right: 1px solid var(--border-strong); padding-right: 12px; }
.view { right: var(--gap); top: var(--gap); border-radius: 10px; }
.playback {
  left: 50%; bottom: var(--gap); transform: translateX(-50%);
  padding: 6px; gap: 3px; white-space: nowrap; box-shadow: var(--shadow-md);
}
button, a {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  font-weight: 550; font-size: .85rem; text-decoration: none;
  border-radius: 9px; color: var(--text); min-width: 38px; min-height: 38px;
  padding: 0 11px; transition: background .2s, color .2s;
}
i { font-size: 1.12rem; }
button:disabled { opacity: .42; cursor: default; }
button:hover:enabled, a:hover { background: var(--bg-alt); }
button.primary { background: var(--accent); color: var(--on-accent); }
button.primary:hover:enabled { background: var(--accent-hover); }
button[aria-pressed=true] { color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, var(--surface-strong)); }
.marker { position: absolute; pointer-events: none; color: var(--accent); white-space: nowrap; }
.marker::before {
  content: ''; position: absolute; transform: translate(-50%, -50%); width: 17px; height: 17px;
  border: 2px solid currentColor; border-radius: 50%; box-shadow: 0 0 0 5px color-mix(in srgb, var(--accent) 22%, transparent);
}
.marker::after {
  content: ''; position: absolute; left: 8px; width: 46px; height: 1.5px; background: currentColor;
}
.marker span {
  position: absolute; left: 54px; transform: translateY(-50%); padding: 6px 10px;
  background: var(--surface-strong); border: 1px solid var(--border-strong); border-radius: 8px;
  box-shadow: var(--shadow-sm); color: var(--text); font-size: .8rem;
}
.marker b { color: var(--accent); margin-left: 5px; font-family: var(--font-mono); }
.panel {
  position: relative; min-height: 0; align-self: center; display: flex; flex-direction: column;
  max-height: calc(100% - 2 * var(--gap)); margin: var(--gap) var(--gap) var(--gap) 0;
  box-shadow: var(--shadow-md); overflow: hidden;
}
.panel-body {
  overflow: auto; overscroll-behavior: contain; padding: 20px;
  display: flex; flex-direction: column; gap: 14px; scrollbar-width: thin;
}
header, footer, h2, .command { display: flex; align-items: center; }
header, .command { justify-content: space-between; gap: 4px; color: var(--text-muted); font-size: .8rem; }
h2 { gap: 8px; font-size: 1.125rem; font-weight: 600; color: var(--text); }
h2 i { font-size: 1.35rem; color: var(--accent); }
.chapters, .directions { display: flex; gap: 4px; }
.chapters { border: 1px solid var(--border-strong); padding: 3px; border-radius: 10px; background: var(--bg-alt); }
.chapters button, .directions button { flex: 1; padding: 0 3px; font-size: .8rem; }
.chapters button { min-height: 32px; border-radius: 7px; color: var(--text-muted); }
.chapters button[aria-pressed=true] { background: var(--surface-strong); box-shadow: 0 1px 4px rgba(0,0,0,.08); color: var(--accent); }
h3 { font-size: 1.06rem; margin: 0 0 6px; font-weight: 600; }
p { line-height: 1.65; margin: 0; color: var(--text-muted); }
.directions { gap: 7px; }
.directions button { border: 1px solid var(--border-strong); min-height: 41px; }
.directions button[aria-pressed=true] { border-color: var(--accent); }
kbd { font-size: .75rem; font-weight: 550; border: 1px solid var(--border-strong); border-radius: 4px; padding: 0 5px; background: var(--surface-strong); }
.command { margin-top: -6px; flex-wrap: wrap; }
.command b { color: var(--text); font-weight: 550; font-family: var(--font-mono); }
.illustration {
  display: grid; gap: 6px 16px; margin-top: 12px; padding: 10px 12px;
  background: var(--bg-alt); border-radius: 9px; font-size: .8125rem;
}
.illustration b, .inputs b { font-weight: 500; font-family: var(--font-mono); }
.inputs { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 14px; margin-top: 6px; }
.inputs span { display: flex; justify-content: space-between; }
summary { color: var(--accent); cursor: pointer; font-weight: 550; }
footer { gap: 6px; justify-content: flex-end; padding: 12px 20px; border-top: 1px solid var(--border-strong); }
footer a { margin-right: auto; color: var(--text-muted); font-size: .8125rem; padding: 0 4px; }
.load { position: absolute; top: 50%; left: 50%; width: min(88vw, 320px); transform: translate(-50%, -50%); padding: 24px; display: grid; gap: 16px; }
@media (max-width: 1000px), (max-height: 700px) {
  .panel-body { padding: 16px; gap: 12px; }
  .playback button { font-size: .8rem; padding: 0 8px; }
  footer { padding: 8px 14px; }
}
@media (max-width: 760px) and (orientation: portrait) {
  .learn { grid-template-columns: 100%; grid-template-rows: 40% minmax(0, 1fr); --gap: 8px; --panel-width: 0px; }
  .panel { margin: 0; max-height: none; height: 100%; border-radius: var(--radius) var(--radius) 0 0; border-bottom: 0; }
  .panel-body { flex: 1; gap: 10px; padding: 14px 16px; }
  footer { padding: 6px 14px calc(6px + env(safe-area-inset-bottom, 0px)); }
  .status { gap: 7px; font-size: .7rem; padding: 6px 8px; }
  .marker::after { width: 21px; }
  .marker span { left: 29px; padding: 4px 6px; font-size: .71rem; }
  .playback { padding: 3px; gap: 1px; border-radius: 12px; }
  .playback button { font-size: .76rem; padding: 0 7px; }
  h2 { font-size: 1rem; }
  h3 { font-size: .96rem; margin-bottom: 3px; }
  p { font-size: .81rem; line-height: 1.5; }
  .chapters button { font-size: .75rem; }
}
@media (orientation: landscape) and (max-height: 550px), (orientation: landscape) and (max-width: 760px) {
  .learn { --panel-width: clamp(300px, 51vw, 345px); --gap: 6px; }
  .panel { margin: 6px; }
  .playback { padding: 3px; gap: 1px; }
  .playback button { font-size: .7rem; padding: 0 4px; }
  .status { padding: 5px; gap: 6px; font-size: .7rem; }
  .marker::after { width: 15px; }
  .marker span { left: 23px; padding: 4px; font-size: .69rem; }
  .panel-body { padding: 12px; gap: 10px; }
  .directions button, .chapters button { font-size: .72rem; }
  .directions { gap: 3px; }
  h3 { font-size: .94rem; }
  p { font-size: .79rem; line-height: 1.45; }
  footer { padding: 4px 12px; }
}
@media (pointer: coarse) {
  button, a { min-height: 42px; }
}
@media (max-width: 360px), (orientation: landscape) and (max-width: 640px) {
  .status strong { display: none; }
}
</style>
