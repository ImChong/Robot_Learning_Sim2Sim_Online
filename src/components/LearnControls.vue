<template>
  <div class="toolbar">
    <div class="lessons glass" role="group" :aria-label="zh ? '选择实验' : 'Choose a lesson'">
      <button data-test="lesson-walk" :aria-pressed="lesson === 'walk'" @click="$emit('lesson', 'walk')">
        <i class="ph ph-person-simple-walk" aria-hidden="true"></i>{{ zh ? 'G1 行走' : 'G1 walk' }}
      </button>
      <button data-test="lesson-grasp" :aria-pressed="lesson === 'grasp'" @click="$emit('lesson', 'grasp')">
        <i class="ph ph-hand-grabbing" aria-hidden="true"></i>{{ zh ? '双指抓取' : 'Two-finger grasp' }}
      </button>
    </div>
    <div v-if="ready && lesson === 'walk'" class="status glass">
      <strong>G1 AMP</strong>{{ paused ? t.paused : t.running }}
    </div>
    <button v-if="ready" class="view glass" :aria-label="t.view" :title="t.view" @click="$emit('view')">
      <i class="ph ph-frame-corners" aria-hidden="true"></i>
    </button>
  </div>

  <div v-if="ready" class="playback glass">
    <span class="clock">{{ time.toFixed(2) }} s</span>
    <button class="primary" data-test="learn-play" :disabled="pending" @click="$emit('play')">
      <i :class="['ph', finished ? 'ph-arrow-clockwise' : paused ? 'ph-play' : 'ph-pause']" aria-hidden="true"></i>
      {{ finished ? (zh ? '重播' : 'Replay') : paused ? t.play : t.pause }}
    </button>
    <button data-test="learn-step" :disabled="pending || !paused || finished" @click="$emit('step')">
      <i class="ph ph-skip-forward" aria-hidden="true"></i>{{ t.step }}<span>+{{ stepMs }} ms</span>
    </button>
    <button data-test="learn-slow" :aria-pressed="slow" :title="t.slow" :aria-label="t.slow"
      @click="$emit('slow')">0.25×</button>
    <button data-test="learn-reset" :disabled="pending" :aria-label="t.reset" :title="t.reset" @click="$emit('reset')">
      <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>
    </button>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { lessonText } from '@/views/learnText.js'

const props = defineProps({
  lesson: String, language: String, ready: Boolean, paused: Boolean,
  pending: Boolean, finished: Boolean, slow: Boolean, time: Number, stepMs: Number,
})
defineEmits(['lesson', 'view', 'play', 'step', 'slow', 'reset'])
const zh = computed(() => props.language === 'zh')
const t = computed(() => lessonText[props.language] ?? lessonText.en)
</script>

<style scoped src="../views/learnButtons.css"></style>
<style scoped>
.toolbar, .playback, .lessons { display: flex; align-items: center; gap: 3px; }
.toolbar { pointer-events: none; position: absolute; top: var(--gap); left: var(--gap); right: var(--gap); justify-content: space-between; }
.toolbar > * { pointer-events: auto; }
.lessons { padding: 3px; border-radius: 12px; }
.lessons button { min-height: 34px; font-size: .82rem; }
.view { margin-left: auto; border-radius: 10px; }
.status { padding: 9px 13px; font-size: .8rem; border-radius: 10px; color: var(--text-muted); }
.status strong { color: var(--text); border-right: 1px solid var(--border-strong); padding-right: 12px; margin-right: 12px; }
@media (min-width: 1001px) {
  .lessons { position: absolute; left: 50%; transform: translateX(-50%); white-space: nowrap; }
  .toolbar { min-height: 42px; }
}
.playback {
  position: absolute; left: 50%; bottom: var(--gap); transform: translateX(-50%);
  padding: 6px; white-space: nowrap; box-shadow: var(--shadow-md);
}
.clock { padding: 0 12px 0 8px; font: .8rem var(--font-mono); color: var(--text-muted); }
@media (max-width: 1000px), (max-height: 700px) {
  .status { display: none; }
  button { font-size: .8rem; padding: 0 8px; }
}
@media (max-width: 760px), (max-height: 550px) {
  .lessons button, .playback button { font-size: .76rem; padding: 0 7px; gap: 4px; }
  .playback { padding: 3px; gap: 1px; border-radius: 12px; }
  .clock { padding: 0 7px; font-size: .7rem; }
  .playback button span { display: none; }
}
@media (max-width: 360px), (orientation: landscape) and (max-width: 680px) {
  .lessons i, .playback .ph-skip-forward { display: none; }
  .playback button, .lessons button { padding: 0 4px; }
  .clock { padding: 0 4px; }
}
</style>
