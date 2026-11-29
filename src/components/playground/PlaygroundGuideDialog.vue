<template>
  <!-- Native modal dialog per modern-web-guidance: showModal(), no redundant role/aria-modal, reset returnValue on close -->
  <dialog
    ref="dialogRef"
    class="pg-guide-dialog"
    aria-labelledby="pg-guide-title"
    data-test="pg-guide-dialog"
    @close="onDialogClose"
  >
    <div class="pg-guide-header">
      <div class="pg-guide-pills">
        <span class="pg-guide-badge">{{ t.guideBadgeLabel }}</span>
        <span class="pg-guide-counter pg-mono" data-test="pg-guide-counter">{{ stepCounterText }}</span>
      </div>
      <button
        type="button"
        class="pg-guide-close"
        aria-label="Close"
        @click="closeWith('close')"
      >
        <i class="ph ph-x" aria-hidden="true"></i>
      </button>
    </div>

    <h1 id="pg-guide-title" class="pg-guide-title">{{ t[currentStep.titleKey] }}</h1>
    <p class="pg-guide-body">{{ t[currentStep.bodyKey] }}</p>
    <div class="pg-guide-tip" role="note">{{ t[currentStep.tipKey] }}</div>

    <div class="pg-guide-dots" :aria-label="t.guideBadgeLabel">
      <button
        v-for="(step, idx) in steps"
        :key="step.id"
        type="button"
        :class="['pg-guide-dot', { active: idx === stepIndex }]"
        :aria-label="t[step.titleKey]"
        :aria-current="idx === stepIndex ? 'step' : undefined"
        :data-test="`pg-guide-dot-${idx}`"
        @click="$emit('update:stepIndex', idx)"
      ></button>
    </div>

    <div class="pg-guide-actions">
      <button
        type="button"
        class="pg-guide-btn pg-guide-btn-ghost"
        data-test="pg-guide-skip-btn"
        @click="closeWith('skip')"
      >
        {{ t.guideSkipBtn }}
      </button>
      <div class="pg-guide-nav-btns">
        <button
          type="button"
          class="pg-guide-btn"
          :disabled="stepIndex <= 0"
          data-test="pg-guide-prev-btn"
          @click="prevStep"
        >
          {{ t.guidePrevBtn }}
        </button>
        <button
          v-if="!isLastStep"
          ref="nextBtnRef"
          type="button"
          class="pg-guide-btn pg-guide-btn-primary"
          autofocus
          data-test="pg-guide-next-btn"
          @click="nextStep"
        >
          {{ t.guideNextBtn }}
        </button>
        <button
          v-else
          ref="finishBtnRef"
          type="button"
          class="pg-guide-btn pg-guide-btn-primary"
          autofocus
          data-test="pg-guide-finish-btn"
          @click="closeWith('finish')"
        >
          {{ t.guideFinishBtn }}
        </button>
      </div>
    </div>
  </dialog>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { PLAYGROUND_GUIDE_STEPS } from './guideSteps.js';

const props = defineProps({
  open: { type: Boolean, default: false },
  stepIndex: { type: Number, default: 0 },
  t: { type: Object, required: true }
});

const emit = defineEmits(['update:stepIndex', 'dismiss']);

const dialogRef = ref(null);
const nextBtnRef = ref(null);
const finishBtnRef = ref(null);

const steps = PLAYGROUND_GUIDE_STEPS;
const currentStep = computed(() => steps[props.stepIndex] ?? steps[0]);
const isLastStep = computed(() => props.stepIndex >= steps.length - 1);

const stepCounterText = computed(() => (
  (props.t.guideStepCounter || 'Step {current} / {total}')
    .replace('{current}', String(props.stepIndex + 1))
    .replace('{total}', String(steps.length))
));

async function syncOpenState(shouldOpen) {
  await nextTick();
  const dlg = dialogRef.value;
  if (!dlg) return;
  if (shouldOpen) {
    if (!dlg.open) {
      dlg.showModal();
    }
    const target = isLastStep.value ? finishBtnRef.value : nextBtnRef.value;
    target?.focus();
  } else if (dlg.open) {
    dlg.close();
  }
}

watch(() => props.open, (val) => {
  syncOpenState(val);
});

onMounted(() => {
  if (props.open) {
    syncOpenState(true);
  }
});

function prevStep() {
  if (props.stepIndex > 0) {
    emit('update:stepIndex', props.stepIndex - 1);
  }
}

function nextStep() {
  if (props.stepIndex < steps.length - 1) {
    emit('update:stepIndex', props.stepIndex + 1);
  }
}

function closeWith(reason) {
  const dlg = dialogRef.value;
  if (dlg?.open) {
    dlg.close(reason);
  } else {
    emit('dismiss');
  }
}

function onDialogClose() {
  const dlg = dialogRef.value;
  if (dlg) {
    // Reset returnValue after closing so subsequent Esc dismissals never see stale button return values
    const _reason = dlg.returnValue;
    dlg.returnValue = '';
    void _reason;
  }
  emit('dismiss');
}
</script>

<style scoped>
.pg-guide-dialog {
  width: min(440px, calc(100vw - 32px));
  padding: 18px 20px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius, 12px);
  background: var(--surface-strong, #23262f);
  color: var(--text, #eceae5);
  box-shadow: var(--shadow-md, 0 18px 42px rgba(0, 0, 0, 0.45));
}

@media (min-width: 960px) {
  .pg-guide-dialog:modal {
    position: fixed;
    left: 20px;
    bottom: 24px;
    top: auto;
    right: auto;
    margin: 0;
  }
}

.pg-guide-dialog:modal {
  overscroll-behavior: contain;
}

.pg-guide-dialog::backdrop {
  background: rgba(8, 12, 20, 0.34);
  overflow: hidden;
  overscroll-behavior: contain;
}

.pg-guide-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.pg-guide-pills {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pg-guide-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(122, 167, 238, 0.18);
  border: 1px solid rgba(122, 167, 238, 0.4);
  color: var(--accent, #7aa7ee);
  font-size: 0.75rem;
  font-weight: 600;
}

.pg-guide-counter {
  font-size: 0.75rem;
  color: var(--text-muted, #9ea6b5);
}

.pg-guide-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.pg-guide-title {
  margin: 0 0 8px;
  font-size: 1.0625rem;
  font-weight: 600;
  line-height: 1.35;
}

.pg-guide-body {
  margin: 0 0 10px;
  font-size: 0.875rem;
  color: var(--text-muted);
  line-height: 1.5;
}

.pg-guide-tip {
  margin-bottom: 14px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-alt, rgba(255, 255, 255, 0.04));
  border: 1px solid var(--border-strong);
  font-size: 0.8125rem;
  color: var(--text);
  line-height: 1.4;
}

.pg-guide-dots {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 14px;
}

.pg-guide-dot {
  width: 22px;
  height: 6px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--border-strong, rgba(255, 255, 255, 0.2));
  cursor: pointer;
  transition: background 0.15s ease, width 0.15s ease;
}

.pg-guide-dot.active {
  width: 34px;
  background: var(--accent, #7aa7ee);
}

.pg-guide-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pg-guide-nav-btns {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pg-guide-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 5px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--surface, #1d2028);
  color: var(--text);
  font-size: 0.8125rem;
  font-weight: 600;
  cursor: pointer;
}

.pg-guide-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.pg-guide-btn-ghost {
  background: transparent;
  color: var(--text-muted);
}

.pg-guide-btn-primary {
  background: var(--accent, #7aa7ee);
  border-color: var(--accent, #7aa7ee);
  color: #111622;
}
</style>
