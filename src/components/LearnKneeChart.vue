<template>
  <figure>
    <figcaption>
      <strong>{{ zh ? '左膝角度' : 'Left knee' }}</strong>
      <span class="legend target">{{ zh ? '目标' : 'Target' }} {{ deg(sample.target) }}</span>
      <span class="legend actual">{{ zh ? '实际' : 'Actual' }} {{ deg(sample.angles.at(-1)) }}</span>
    </figcaption>
    <div class="plot" aria-hidden="true">
      <svg width="100%" height="100%">
        <line v-for="i in points.length" :key="i" :x1="x(i-1)" :x2="x(i-1)" y1="0" y2="100%" class="grid" />
        <line x1="0" x2="100%" :y1="y(sample.target)" :y2="y(sample.target)" class="goal" />
        <line v-for="(angle, i) in sample.angles.slice(1)" :key="'line' + i" class="trace"
          :x1="x(i)" :x2="x(i+1)" :y1="y(sample.angles[i])" :y2="y(angle)" />
        <circle v-for="(p, i) in points" :key="'dot' + i" :cx="x(i)" :cy="y(p)" r="3.5" />
      </svg>
    </div>
    <div class="readings" data-test="learn-samples">
      <div v-for="(angle, i) in points" :key="i">
        <small>{{ i * sample.stepMs / (points.length - 1) }} ms</small>
        <b>{{ deg(angle) }}</b>
      </div>
    </div>
  </figure>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({ sample: { type: Object, required: true }, language: String, paused: Boolean })
const zh = computed(() => props.language === 'zh')
const points = computed(() => props.sample.angles)
// Use a steady scale during playback. Zoom in on pause to inspect a single decision.
const range = computed(() => {
  const low = Math.min(props.paused ? Infinity : 0, props.sample.target, ...points.value)
  const high = Math.max(props.paused ? -Infinity : Math.PI / 2, props.sample.target, ...points.value)
  return { mid: (low + high) / 2, span: Math.max(high - low, Math.PI / 36) }
})
const deg = value => (value * 180 / Math.PI).toFixed(1) + '°'
const x = index => (index + 0.5) * 100 / points.value.length + '%'
const y = angle => 50 - (angle - range.value.mid) * 80 / range.value.span + '%'
</script>

<style scoped>
figure { margin: 0; border-top: 1px solid var(--border-strong); padding-top: 16px; }
figcaption { display: flex; align-items: center; gap: 12px; font-size: .8125rem; flex-wrap: wrap; }
strong { margin-right: auto; font-size: .94rem; }
.legend { display: inline-flex; align-items: center; gap: 4px; }
.legend::before { content: ''; width: 14px; border-top: 2px solid; }
.target { color: var(--text-muted); }
.target::before { border-top-style: dashed; }
.actual { color: var(--accent); }
.plot { height: clamp(72px, 13dvh, 128px); margin: 12px 0 6px; }
.grid { stroke: var(--border-strong); }
.goal { stroke: var(--text-muted); stroke-width: 1.5; stroke-dasharray: 5 4; }
.trace { stroke: var(--accent); stroke-width: 2.5; }
circle { fill: var(--accent); stroke: var(--surface-strong); stroke-width: 1.5; }
.readings { display: flex; font-family: var(--font-mono); }
.readings div { flex: 1; text-align: center; }
small { display: block; color: var(--text-muted); font-size: .69rem; }
b { font-size: .81rem; font-weight: 550; }
@media (max-width: 760px), (max-height: 690px) {
  figure { padding-top: 10px; }
  .plot { height: 60px; margin: 6px 0 2px; }
  figcaption { gap: 6px; font-size: .75rem; }
  strong { font-size: .875rem; }
}
</style>
