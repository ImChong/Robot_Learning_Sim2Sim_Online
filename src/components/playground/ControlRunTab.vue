<template>
  <div class="pg-tab-stack">
    <fieldset class="pg-fieldset" tabindex="-1" ref="validationSummaryRef">
      <legend class="pg-legend">{{ t.preflightLegend }}</legend>
      <div v-if="validation.valid" class="pg-alert pg-alert-info" role="status">
        {{ t.preflightOk }}
      </div>
      <div v-else class="pg-validation-list" role="alert" aria-live="polite" data-test="pg-preflight-errors">
        <div
          v-for="(err, idx) in validation.errors"
          :key="`err_${idx}`"
          class="pg-alert pg-alert-error pg-alert-row"
        >
          <span>{{ err.message }}</span>
          <button
            v-if="err.tab && err.tab !== 'run'"
            type="button"
            class="pg-link-btn"
            @click="$emit('jump-tab', err.tab)"
          >
            Fix →
          </button>
        </div>
      </div>
      <div v-for="(warn, idx) in validation.warnings" :key="`warn_${idx}`" class="pg-alert pg-alert-warning mt-1">
        {{ warn.message }}
      </div>
    </fieldset>

    <div class="pg-btn-row">
      <button
        type="button"
        class="pg-btn pg-btn-primary"
        style="flex: 1"
        data-test="pg-run-start-btn"
        @click="onStartOrToggle"
      >
        <i :class="['ph', isRunning ? (isPaused ? 'ph-play' : 'ph-pause') : 'ph-play']" aria-hidden="true"></i>
        <span>{{ isRunning ? (isPaused ? t.resumeSim : t.pauseSim) : t.startSim }}</span>
      </button>
      <button
        v-if="isRunning"
        type="button"
        class="pg-btn"
        data-test="pg-run-apply-btn"
        @click="$emit('start-sim')"
      >
        <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>
        <span>{{ t.applyRestartSim }}</span>
      </button>
      <button
        type="button"
        class="pg-btn"
        :disabled="!isRunning"
        data-test="pg-run-reset-btn"
        @click="$emit('reset-sim')"
      >
        <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>
        <span>{{ t.resetSim }}</span>
      </button>
    </div>

    <fieldset v-if="policies.length > 0" class="pg-fieldset">
      <legend class="pg-legend">{{ t.multiPolicySwitchLegend }}</legend>
      <div class="pg-policy-switch-list">
        <div
          v-for="pol in policies"
          :key="pol.id"
          :class="['pg-policy-switch-row', { active: pol.id === activePolicyId }]"
          :data-test="`pg-switch-row-${pol.id}`"
        >
          <div class="pg-policy-switch-info">
            <span class="pg-policy-switch-name">{{ pol.name }}</span>
            <span class="pg-meta-line pg-mono">{{ pol.onnxFileName || 'no onnx' }} · {{ pol.jointMappings.length }}J</span>
          </div>
          <span v-if="pol.id === activePolicyId" class="pg-badge-active">{{ t.activeBadge }}</span>
          <button
            v-else
            type="button"
            class="pg-btn pg-btn-sm"
            :data-test="`pg-activate-policy-${pol.id}`"
            @click="$emit('switch-policy', pol.id)"
          >
            {{ t.switchToPolicyBtn }}
          </button>
        </div>
      </div>
    </fieldset>

    <fieldset class="pg-fieldset">
      <legend class="pg-legend">{{ t.commandsLegend }}</legend>
      <div class="pg-cmd-row">
        <label class="pg-label" for="cmd-vx">{{ t.vxLabel }}</label>
        <input
          id="cmd-vx-num"
          type="number"
          step="0.1"
          :min="commands.vxLimits[0]"
          :max="commands.vxLimits[1]"
          class="pg-input pg-cmd-num"
          aria-label="Vx numeric"
          :value="commands.vx"
          @input="updateCmd('vx', Number($event.target.value) || 0)"
        />
      </div>
      <input
        id="cmd-vx"
        type="range"
        step="0.05"
        :min="commands.vxLimits[0]"
        :max="commands.vxLimits[1]"
        class="pg-slider"
        data-test="pg-cmd-vx-slider"
        :value="commands.vx"
        @input="updateCmd('vx', Number($event.target.value))"
      />

      <div class="pg-cmd-row mt-2">
        <label class="pg-label" for="cmd-vy">{{ t.vyLabel }}</label>
        <input
          id="cmd-vy-num"
          type="number"
          step="0.1"
          :min="commands.vyLimits[0]"
          :max="commands.vyLimits[1]"
          class="pg-input pg-cmd-num"
          aria-label="Vy numeric"
          :value="commands.vy"
          @input="updateCmd('vy', Number($event.target.value) || 0)"
        />
      </div>
      <input
        id="cmd-vy"
        type="range"
        step="0.05"
        :min="commands.vyLimits[0]"
        :max="commands.vyLimits[1]"
        class="pg-slider"
        :value="commands.vy"
        @input="updateCmd('vy', Number($event.target.value))"
      />

      <div class="pg-cmd-row mt-2">
        <label class="pg-label" for="cmd-yaw">{{ t.yawRateLabel }}</label>
        <input
          id="cmd-yaw-num"
          type="number"
          step="0.1"
          :min="commands.yawLimits[0]"
          :max="commands.yawLimits[1]"
          class="pg-input pg-cmd-num"
          aria-label="Yaw rate numeric"
          :value="commands.yawRate"
          @input="updateCmd('yawRate', Number($event.target.value) || 0)"
        />
      </div>
      <input
        id="cmd-yaw"
        type="range"
        step="0.05"
        :min="commands.yawLimits[0]"
        :max="commands.yawLimits[1]"
        class="pg-slider"
        :value="commands.yawRate"
        @input="updateCmd('yawRate', Number($event.target.value))"
      />

      <div class="pg-btn-row mt-2">
        <button type="button" class="pg-btn pg-btn-sm" @click="$emit('zero-commands')">
          {{ t.zeroCmdBtn }}
        </button>
        <button
          v-if="hasPhaseTerm"
          type="button"
          class="pg-btn pg-btn-primary pg-btn-sm"
          data-test="pg-trigger-phase-btn"
          :disabled="!isRunning"
          @click="$emit('trigger-phase')"
        >
          {{ t.triggerPhaseBtn }}
        </button>
      </div>

      <div class="pg-check-row mt-2">
        <input
          id="pg-kb-enable"
          type="checkbox"
          :checked="keyboardEnabled"
          @change="$emit('toggle-keyboard', $event.target.checked)"
        />
        <label for="pg-kb-enable">{{ t.keyboardEnableLabel }}</label>
      </div>
      <div v-if="hasPhaseTerm" class="pg-check-row">
        <input
          id="pg-auto-phase"
          type="checkbox"
          :checked="simConfig.autoRepeatPhase"
          @change="patchSim({ autoRepeatPhase: $event.target.checked })"
        />
        <label for="pg-auto-phase">{{ t.autoRepeatPhaseLabel }}</label>
      </div>
    </fieldset>

    <fieldset class="pg-fieldset">
      <legend class="pg-legend">{{ t.simParamsLegend }}</legend>
      <div class="pg-grid-2">
        <div class="pg-field">
          <label class="pg-label" for="sim-dt">{{ t.timestepLabel }}</label>
          <input
            id="sim-dt"
            type="number"
            step="0.001"
            min="0.0005"
            max="0.02"
            class="pg-input"
            :value="simConfig.timestep"
            @change="patchSim({ timestep: Number($event.target.value) || 0.005 })"
          />
        </div>
        <div class="pg-field">
          <label class="pg-label" for="sim-decim">{{ decimationLabel }}</label>
          <input
            id="sim-decim"
            type="number"
            min="1"
            max="40"
            class="pg-input"
            :value="simConfig.decimation"
            @change="patchSim({ decimation: Math.max(1, parseInt($event.target.value, 10) || 4) })"
          />
        </div>
      </div>
      <div class="pg-grid-2 mt-2">
        <div class="pg-field">
          <label class="pg-label" for="sim-int">{{ t.integratorLabel }}</label>
          <select
            id="sim-int"
            class="pg-select"
            :value="simConfig.integrator"
            @change="patchSim({ integrator: $event.target.value })"
          >
            <option value="implicitfast">implicitfast</option>
            <option value="Euler">Euler</option>
            <option value="RK4">RK4</option>
          </select>
        </div>
        <div class="pg-field">
          <label class="pg-label" for="sim-scale">{{ t.renderScaleLabel }}</label>
          <input
            id="sim-scale"
            type="number"
            step="0.25"
            min="0.5"
            max="2.0"
            class="pg-input"
            :value="simConfig.renderScale"
            @change="patchSim({ renderScale: Number($event.target.value) || 1.5 })"
          />
        </div>
      </div>
      <div class="pg-check-row mt-2">
        <input
          id="sim-follow"
          type="checkbox"
          :checked="simConfig.cameraFollow"
          @change="patchSim({ cameraFollow: $event.target.checked })"
        />
        <label for="sim-follow">{{ t.cameraFollowLabel }}</label>
      </div>
    </fieldset>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';

const props = defineProps({
  t: { type: Object, required: true },
  validation: { type: Object, required: true },
  isRunning: { type: Boolean, default: false },
  isPaused: { type: Boolean, default: true },
  policies: { type: Array, required: true },
  activePolicyId: { type: String, default: null },
  hasPhaseTerm: { type: Boolean, default: false },
  commands: { type: Object, required: true },
  simConfig: { type: Object, required: true },
  keyboardEnabled: { type: Boolean, default: true }
});

const emit = defineEmits([
  'start-sim',
  'toggle-pause',
  'reset-sim',
  'jump-tab',
  'switch-policy',
  'update-commands',
  'zero-commands',
  'trigger-phase',
  'update-sim',
  'toggle-keyboard'
]);

const validationSummaryRef = ref(null);

const decimationLabel = computed(() => {
  const hz = (1 / Math.max(1e-4, (Number(props.simConfig.timestep) || 0.005) * (Number(props.simConfig.decimation) || 4))).toFixed(0);
  return props.t.decimationLabel.replace('{hz}', hz);
});

function onStartOrToggle() {
  if (!props.isRunning) {
    if (!props.validation.valid) {
      validationSummaryRef.value?.focus();
    }
    emit('start-sim');
  } else {
    emit('toggle-pause');
  }
}

function updateCmd(key, val) {
  emit('update-commands', { ...props.commands, [key]: val });
}

function patchSim(patch) {
  emit('update-sim', { ...props.simConfig, ...patch });
}
</script>
