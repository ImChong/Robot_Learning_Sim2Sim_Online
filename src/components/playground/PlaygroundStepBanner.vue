<template>
  <section
    class="pg-step-banner"
    :class="`pg-step-banner--${step.status}`"
    :aria-label="bannerHeading"
    data-test="pg-step-banner"
  >
    <div class="pg-step-banner-head">
      <div class="pg-step-banner-title-wrap">
        <span
          class="pg-step-banner-num"
          :class="[
            `is-${step.status}`,
            step.required ? 'is-required' : 'is-optional'
          ]"
          aria-hidden="true"
        >
          {{ step.stepNumber }}
        </span>
        <h3 class="pg-step-banner-title">{{ step.title }}</h3>
      </div>
      <span
        class="pg-step-badge"
        :class="`pg-step-badge--${step.status}`"
        data-test="pg-step-status-badge"
      >
        <i :class="['ph', badgeIcon]" aria-hidden="true"></i>
        <span>{{ step.statusBadgeText }}</span>
      </span>
    </div>

    <ol role="list" class="pg-step-checklist" :aria-label="t.wfChecklistAria">
      <li
        v-for="item in step.items"
        :key="item.id"
        class="pg-step-check-item"
        :class="`is-${item.state}`"
        :data-test="`pg-check-item-${item.id}`"
      >
        <i :class="['ph', itemIcon(item.state), 'pg-check-icon']" aria-hidden="true"></i>
        <span class="pg-check-text">{{ item.text }}</span>
        <button
          v-if="item.jumpTab"
          type="button"
          class="pg-step-jump-btn"
          :data-test="`pg-check-jump-${item.jumpTab}`"
          @click="$emit('jump-tab', item.jumpTab)"
        >
          {{ item.jumpLabel }}
        </button>
      </li>
    </ol>

    <div v-if="step.nextAction" class="pg-step-banner-footer">
      <p class="pg-step-next-hint">
        <strong>{{ t.wfNextLabel }}</strong>
        <span>{{ step.nextAction.hint }}</span>
      </p>
      <div class="pg-step-footer-actions">
        <button
          v-if="step.nextAction.secondaryTab"
          type="button"
          class="pg-btn pg-btn-sm"
          data-test="pg-step-secondary-btn"
          @click="$emit('jump-tab', step.nextAction.secondaryTab)"
        >
          {{ step.nextAction.secondaryLabel }}
        </button>
        <button
          type="button"
          :class="[
            'pg-btn',
            'pg-btn-sm',
            { 'pg-btn-primary': isPrimaryCta }
          ]"
          data-test="pg-step-next-btn"
          @click="onPrimaryClick"
        >
          <i v-if="step.nextAction.kind === 'start'" class="ph ph-play" aria-hidden="true"></i>
          <span>{{ step.nextAction.label }}</span>
        </button>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  step: { type: Object, required: true },
  t: { type: Object, required: true }
});

const emit = defineEmits(['jump-tab', 'start-sim']);

const bannerHeading = computed(() => (
  `${(props.t.wfStepPrefix || 'Step {num}').replace('{num}', String(props.step.stepNumber))}: ${props.step.title}`
));

const badgeIcon = computed(() => {
  const s = props.step.status;
  if (s === 'done') return 'ph-check-circle';
  if (s === 'running') return 'ph-play-circle';
  if (s === 'ready') return 'ph-rocket-launch';
  if (s === 'error') return 'ph-warning-circle';
  if (s === 'optional') return 'ph-sparkle';
  return 'ph-circle-dashed';
});

const isPrimaryCta = computed(() => (
  ['next', 'start', 'fix'].includes(props.step.nextAction?.kind)
));

function itemIcon(state) {
  if (state === 'done') return 'ph-check-circle';
  if (state === 'error') return 'ph-warning-circle';
  if (state === 'ready') return 'ph-play-circle';
  if (state === 'optional') return 'ph-minus-circle';
  return 'ph-circle';
}

function onPrimaryClick() {
  if (props.step.nextAction?.action === 'start') {
    emit('start-sim');
  } else if (props.step.nextAction?.tab) {
    emit('jump-tab', props.step.nextAction.tab);
  }
}
</script>

<style scoped>
.pg-step-banner {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--border-strong);
  background: var(--bg-alt);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pg-step-banner--error {
  border-color: rgba(235, 87, 87, 0.5);
  background: rgba(235, 87, 87, 0.08);
}

.pg-step-banner--ready,
.pg-step-banner--done {
  border-color: rgba(56, 178, 108, 0.42);
}

.pg-step-banner-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.pg-step-banner-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.pg-step-banner-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 50%;
  font-size: 0.75rem;
  font-weight: 700;
  border: 1.5px solid var(--accent);
  color: var(--accent);
  background: rgba(122, 167, 238, 0.14);
}

.pg-step-banner-num.is-optional {
  border-style: dashed;
}

.pg-step-banner-num.is-done,
.pg-step-banner-num.is-running,
.pg-step-banner-num.is-ready {
  border-color: #38b26c;
  color: #38b26c;
  background: rgba(56, 178, 108, 0.14);
}

.pg-step-banner-num.is-error {
  border-color: #eb5757;
  color: #eb5757;
  background: rgba(235, 87, 87, 0.14);
}

.pg-step-banner-title {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.3;
  color: var(--text);
}

.pg-step-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  border: 1px solid var(--border-strong);
  background: var(--surface-strong);
  color: var(--text-muted);
  white-space: nowrap;
}

.pg-step-badge--done,
.pg-step-badge--running,
.pg-step-badge--ready {
  border-color: rgba(56, 178, 108, 0.45);
  background: rgba(56, 178, 108, 0.14);
  color: #4bd184;
}

.pg-step-badge--error {
  border-color: rgba(235, 87, 87, 0.45);
  background: rgba(235, 87, 87, 0.15);
  color: #ff8c8c;
}

.pg-step-badge--todo {
  border-color: rgba(235, 179, 58, 0.45);
  background: rgba(235, 179, 58, 0.12);
  color: #f3c663;
}

.pg-step-badge--optional {
  border-style: dashed;
  color: var(--accent);
}

.pg-step-checklist {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pg-step-check-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 0.78rem;
  line-height: 1.35;
  color: var(--text-muted);
}

.pg-step-check-item .pg-check-icon {
  margin-top: 2px;
  font-size: 0.9rem;
  flex-shrink: 0;
}

.pg-step-check-item.is-done {
  color: var(--text);
}

.pg-step-check-item.is-done .pg-check-icon {
  color: #4bd184;
}

.pg-step-check-item.is-ready {
  color: var(--text);
}

.pg-step-check-item.is-ready .pg-check-icon {
  color: var(--accent);
}

.pg-step-check-item.is-error {
  color: #ff9c9c;
}

.pg-step-check-item.is-error .pg-check-icon {
  color: #ff7676;
}

.pg-check-text {
  flex: 1;
  min-width: 0;
}

.pg-step-jump-btn {
  flex-shrink: 0;
  min-height: 28px;
  padding: 2px 9px;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  background: var(--surface-strong);
  color: var(--accent);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.pg-step-jump-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.pg-step-banner-footer {
  padding-top: 8px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pg-step-next-hint {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.35;
  color: var(--text-muted);
}

.pg-step-next-hint strong {
  color: var(--text);
  margin-right: 4px;
}

.pg-step-footer-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

:global([data-theme="light"]) .pg-step-badge--done,
:global([data-theme="light"]) .pg-step-badge--running,
:global([data-theme="light"]) .pg-step-badge--ready,
:global([data-theme="light"]) .pg-step-check-item.is-done .pg-check-icon {
  color: #167943;
}

:global([data-theme="light"]) .pg-step-badge--error,
:global([data-theme="light"]) .pg-step-check-item.is-error,
:global([data-theme="light"]) .pg-step-check-item.is-error .pg-check-icon {
  color: #b42323;
}

:global([data-theme="light"]) .pg-step-badge--todo {
  color: #935b00;
}
</style>
