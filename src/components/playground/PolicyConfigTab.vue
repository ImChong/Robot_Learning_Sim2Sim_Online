<template>
  <div class="pg-tab-stack">
    <fieldset class="pg-fieldset">
      <legend class="pg-legend">{{ t.policiesLegend }}</legend>
      <div class="pg-policy-tabs" role="tablist" :aria-label="t.policiesLegend">
        <button
          v-for="pol in policies"
          :key="pol.id"
          type="button"
          role="tab"
          :aria-selected="pol.id === activePolicy?.id ? 'true' : 'false'"
          :class="['pg-chip-btn', { active: pol.id === activePolicy?.id }]"
          :data-test="`pg-policy-tab-${pol.id}`"
          @click="$emit('select-policy', pol.id)"
        >
          {{ pol.name }}
        </button>
        <button type="button" class="pg-btn pg-btn-sm" data-test="pg-add-policy-btn" @click="$emit('add-policy')">
          <i class="ph ph-plus" aria-hidden="true"></i>
          <span>{{ t.addPolicyBtn }}</span>
        </button>
      </div>

      <div v-if="activePolicy" class="pg-policy-header-actions mt-2">
        <div class="pg-field" style="flex: 1">
          <label class="pg-label" for="pg-pol-name">{{ t.policyNameLabel }}</label>
          <input
            id="pg-pol-name"
            type="text"
            class="pg-input"
            :value="activePolicy.name"
            @input="patchPolicy({ name: $event.target.value })"
          />
        </div>
        <button type="button" class="pg-btn pg-btn-sm" @click="$emit('duplicate-policy', activePolicy.id)">
          {{ t.duplicatePolicyBtn }}
        </button>
        <button
          v-if="policies.length > 1"
          type="button"
          class="pg-btn pg-btn-sm pg-btn-danger"
          @click="$emit('delete-policy', activePolicy.id)"
        >
          {{ t.deletePolicyBtn }}
        </button>
      </div>

      <div v-if="activePolicy" class="pg-btn-row mt-2">
        <button type="button" class="pg-btn pg-btn-primary" data-test="pg-upload-onnx-btn" @click="onnxInput?.click()">
          <i class="ph ph-upload-simple" aria-hidden="true"></i>
          <span>{{ t.uploadOnnxBtn }}</span>
        </button>
        <button type="button" class="pg-btn" data-test="pg-import-policy-meta-btn" @click="metaInput?.click()">
          <i class="ph ph-file-code" aria-hidden="true"></i>
          <span>{{ t.autoFillConfigBtn }}</span>
        </button>
      </div>
      <input
        ref="onnxInput"
        type="file"
        accept=".onnx"
        class="visually-hidden"
        data-test="pg-onnx-file-input"
        @change="onOnnxSelected"
      />
      <input
        ref="metaInput"
        type="file"
        accept=".json,.yaml,.yml"
        class="visually-hidden"
        data-test="pg-policy-meta-input"
        @change="onMetaSelected"
      />

      <div v-if="activePolicy?.onnxFileName" class="pg-meta-line">
        ONNX: <span class="pg-mono">{{ activePolicy.onnxFileName }}</span>
      </div>
      <p v-else-if="activePolicy" class="pg-hint">{{ t.onnxNotLoaded }}</p>
    </fieldset>

    <template v-if="activePolicy">
      <div v-if="activeOnnxInfo" class="pg-section">
        <h3 class="pg-subheading">{{ t.onnxSummaryTitle }}</h3>
        <div class="pg-table-wrap">
          <table class="pg-table">
            <caption>ONNX Inputs & Outputs</caption>
            <thead>
              <tr>
                <th scope="col">I/O</th>
                <th scope="col">{{ t.colTensorName }}</th>
                <th scope="col">{{ t.colShape }}</th>
                <th scope="col">{{ t.colDtype }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="inp in activeOnnxInfo.inputs" :key="`in_${inp.name}`">
                <td>IN</td>
                <td class="pg-mono">{{ inp.name }}</td>
                <td class="pg-mono">[{{ inp.shape.join(', ') }}]</td>
                <td class="pg-mono">{{ inp.dtype }}</td>
              </tr>
              <tr v-for="out in activeOnnxInfo.outputs" :key="`out_${out.name}`">
                <td>OUT</td>
                <td class="pg-mono">{{ out.name }}</td>
                <td class="pg-mono">[{{ out.shape.join(', ') }}]</td>
                <td class="pg-mono">{{ out.dtype }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="pg-grid-2 mt-2">
          <div class="pg-field">
            <label class="pg-label" for="pg-onnx-in">{{ t.onnxInputSelectLabel }}</label>
            <select
              id="pg-onnx-in"
              class="pg-select"
              :value="activePolicy.inputTensorName"
              @change="patchPolicy({ inputTensorName: $event.target.value })"
            >
              <option v-for="inp in activeOnnxInfo.inputs" :key="inp.name" :value="inp.name">{{ inp.name }}</option>
            </select>
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-onnx-out">{{ t.onnxOutputSelectLabel }}</label>
            <select
              id="pg-onnx-out"
              class="pg-select"
              :value="activePolicy.outputTensorName"
              @change="patchPolicy({ outputTensorName: $event.target.value })"
            >
              <option v-for="out in activeOnnxInfo.outputs" :key="out.name" :value="out.name">{{ out.name }}</option>
            </select>
          </div>
        </div>
      </div>

      <fieldset class="pg-fieldset">
        <legend class="pg-legend">{{ t.obsPipelineLegend }}</legend>
        <div
          :class="['pg-dim-badge', obsMatchesOnnx ? 'pg-dim-ok' : 'pg-dim-err']"
          role="status"
          data-test="pg-obs-dim-badge"
        >
          {{ obsDimBadgeText }}
        </div>

        <div class="pg-grid-3 mt-2">
          <div class="pg-field">
            <label class="pg-label" for="pg-global-hist">{{ t.globalHistoryLabel }}</label>
            <input
              id="pg-global-hist"
              type="number"
              min="1"
              max="32"
              class="pg-input"
              :value="activePolicy.globalHistoryLength"
              @change="patchPolicy({ globalHistoryLength: Math.max(1, parseInt($event.target.value, 10) || 1) })"
            />
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-global-order">{{ t.globalHistoryOrderLabel }}</label>
            <select
              id="pg-global-order"
              class="pg-select"
              :value="activePolicy.globalHistoryOrder"
              @change="patchPolicy({ globalHistoryOrder: $event.target.value })"
            >
              <option value="oldest_first">{{ t.orderOldestFirst }}</option>
              <option value="newest_first">{{ t.orderNewestFirst }}</option>
            </select>
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-global-clip">{{ t.globalObsClipLabel }}</label>
            <input
              id="pg-global-clip"
              type="number"
              step="1"
              min="0"
              placeholder="none"
              class="pg-input"
              :value="activePolicy.globalObsClip ?? ''"
              @change="patchPolicy({ globalObsClip: $event.target.value === '' ? null : Number($event.target.value) })"
            />
          </div>
        </div>

        <div class="pg-term-add mt-2">
          <div class="pg-field" style="flex: 1">
            <label class="pg-label" for="pg-add-term-select">{{ t.addObsTermLabel }}</label>
            <select id="pg-add-term-select" v-model="selectedNewTermType" class="pg-select">
              <option v-for="spec in obsCatalog" :key="spec.id" :value="spec.id">
                {{ language === 'zh' ? spec.labelZh : spec.labelEn }}
              </option>
            </select>
          </div>
          <button type="button" class="pg-btn pg-btn-primary pg-btn-sm" data-test="pg-add-obs-term-btn" @click="addObsTerm">
            {{ t.addObsTermBtn }}
          </button>
        </div>

        <div class="pg-obs-list mt-2">
          <div v-for="(term, idx) in activePolicy.obsTerms" :key="term.id" class="pg-obs-card">
            <div class="pg-obs-card-head">
              <span class="pg-obs-title">
                {{ idx + 1 }}. {{ termLabel(term.type) }}
                <span class="pg-mono pg-dim-tag">{{ termDim(term) }}D</span>
              </span>
              <div class="pg-obs-card-actions">
                <button type="button" class="pg-icon-btn" :disabled="idx === 0" :aria-label="t.moveUp" @click="moveObsTerm(idx, -1)">
                  <i class="ph ph-arrow-up" aria-hidden="true"></i>
                </button>
                <button type="button" class="pg-icon-btn" :disabled="idx === activePolicy.obsTerms.length - 1" :aria-label="t.moveDown" @click="moveObsTerm(idx, 1)">
                  <i class="ph ph-arrow-down" aria-hidden="true"></i>
                </button>
                <button type="button" class="pg-icon-btn pg-btn-danger" :aria-label="t.remove" @click="removeObsTerm(idx)">
                  <i class="ph ph-trash" aria-hidden="true"></i>
                </button>
              </div>
            </div>
            <div class="pg-grid-3 mt-1">
              <div class="pg-field">
                <label class="pg-label" :for="`scale_${term.id}`">{{ t.termScaleLabel }}</label>
                <input
                  :id="`scale_${term.id}`"
                  type="text"
                  class="pg-input pg-mono"
                  :value="formatScaleOffset(term.scale)"
                  @change="updateTermScaleOffset(idx, 'scale', $event.target.value)"
                />
              </div>
              <div class="pg-field">
                <label class="pg-label" :for="`offset_${term.id}`">{{ t.termOffsetLabel }}</label>
                <input
                  :id="`offset_${term.id}`"
                  type="text"
                  class="pg-input pg-mono"
                  :value="formatScaleOffset(term.offset)"
                  @change="updateTermScaleOffset(idx, 'offset', $event.target.value)"
                />
              </div>
              <div class="pg-field">
                <label class="pg-label" :for="`hist_${term.id}`">{{ t.termHistoryLabel }}</label>
                <input
                  :id="`hist_${term.id}`"
                  type="number"
                  min="1"
                  max="32"
                  class="pg-input"
                  :value="term.historyLength ?? 1"
                  @change="updateTerm(idx, { historyLength: Math.max(1, parseInt($event.target.value, 10) || 1) })"
                />
              </div>
            </div>

            <div v-if="term.type === 'phase_clock'" class="pg-grid-3 mt-1">
              <div class="pg-field">
                <label class="pg-label" :for="`pmode_${term.id}`">{{ t.phaseModeLabel }}</label>
                <select
                  :id="`pmode_${term.id}`"
                  class="pg-select"
                  :value="term.params?.mode || 'cyclic'"
                  @change="updateTermParams(idx, { mode: $event.target.value })"
                >
                  <option value="cyclic">{{ t.phaseCyclic }}</option>
                  <option value="oneshot_trigger">{{ t.phaseOneshot }}</option>
                </select>
              </div>
              <div class="pg-field">
                <label class="pg-label" :for="`pper_${term.id}`">{{ t.phasePeriodLabel }}</label>
                <input
                  :id="`pper_${term.id}`"
                  type="number"
                  step="0.1"
                  min="0.05"
                  class="pg-input"
                  :value="term.params?.period ?? 1.0"
                  @change="updateTermParams(idx, { period: Number($event.target.value) || 1.0 })"
                />
              </div>
              <div class="pg-field">
                <label class="pg-label" :for="`pharm_${term.id}`">{{ t.phaseHarmonicsLabel }}</label>
                <input
                  :id="`pharm_${term.id}`"
                  type="text"
                  class="pg-input pg-mono"
                  :value="(term.params?.harmonics ?? [1]).join(', ')"
                  @change="updateTermParams(idx, { harmonics: parseCsvNums($event.target.value, [1]) })"
                />
              </div>
            </div>

            <div v-if="term.type === 'constant'" class="pg-field mt-1">
              <label class="pg-label" :for="`cval_${term.id}`">{{ t.constValuesLabel }}</label>
              <input
                :id="`cval_${term.id}`"
                type="text"
                class="pg-input pg-mono"
                :value="(term.params?.values ?? [0]).join(', ')"
                @change="updateTermParams(idx, { values: parseCsvNums($event.target.value, [0]) })"
              />
            </div>
          </div>
        </div>
      </fieldset>

      <fieldset class="pg-fieldset">
        <legend class="pg-legend">{{ t.jointMappingLegend }}</legend>
        <div class="pg-alert pg-alert-info">{{ t.actionModeBanner }}</div>
        <div class="pg-check-row mt-2">
          <input
            id="pg-mj-pos-act"
            type="checkbox"
            :checked="activePolicy.useMujocoPositionActuator"
            @change="patchPolicy({ useMujocoPositionActuator: $event.target.checked })"
          />
          <label for="pg-mj-pos-act">{{ t.useMujocoPosActuatorLabel }}</label>
        </div>
        <div class="pg-grid-2 mt-2">
          <div class="pg-field">
            <label class="pg-label" for="pg-action-clip">{{ t.actionClipLabel }}</label>
            <input
              id="pg-action-clip"
              type="number"
              step="0.5"
              min="0"
              class="pg-input"
              :value="activePolicy.actionClip"
              @change="patchPolicy({ actionClip: Number($event.target.value) || 10 })"
            />
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-switch-rule">{{ t.switchRuleLabel }}</label>
            <select
              id="pg-switch-rule"
              class="pg-select"
              :value="activePolicy.switchResetRule || 'reset_all'"
              @change="patchPolicy({ switchResetRule: $event.target.value })"
            >
              <option value="reset_all">{{ t.switchResetAll }}</option>
              <option value="keep_last_action">{{ t.switchKeepLastAction }}</option>
            </select>
          </div>
        </div>

        <div class="pg-btn-row mt-2">
          <button type="button" class="pg-btn pg-btn-sm" :disabled="!robotAnalysis" @click="syncJointsFromRobot">
            {{ t.autoMapFromRobotBtn }}
          </button>
          <button type="button" class="pg-btn pg-btn-sm" @click="applyBatchGains">
            {{ t.batchApplyBtn }}
          </button>
        </div>
        <div class="pg-grid-4 mt-1">
          <div class="pg-field">
            <label class="pg-label" for="pg-b-kp">{{ t.batchKpLabel }}</label>
            <input id="pg-b-kp" v-model.number="batchKp" type="number" step="5" class="pg-input" />
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-b-kd">{{ t.batchKdLabel }}</label>
            <input id="pg-b-kd" v-model.number="batchKd" type="number" step="0.5" class="pg-input" />
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-b-sc">{{ t.batchScaleLabel }}</label>
            <input id="pg-b-sc" v-model.number="batchScale" type="number" step="0.05" class="pg-input" />
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-b-ef">{{ t.batchEffortLabel }}</label>
            <input id="pg-b-ef" v-model.number="batchEffort" type="number" step="5" class="pg-input" />
          </div>
        </div>

        <div class="pg-table-wrap mt-2">
          <table class="pg-table pg-mapping-table">
            <caption>{{ t.jointMappingLegend }} ({{ activePolicy.jointMappings.length }})</caption>
            <thead>
              <tr>
                <th scope="col">{{ t.colPolicyIdx }}</th>
                <th scope="col">{{ t.colRobotJoint }}</th>
                <th scope="col">{{ t.colDefaultPos }}</th>
                <th scope="col">{{ t.colActionScale }}</th>
                <th scope="col">{{ t.colKp }}</th>
                <th scope="col">{{ t.colKd }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(m, idx) in activePolicy.jointMappings" :key="idx">
                <td>{{ idx }}</td>
                <td>
                  <select
                    class="pg-select-cell pg-mono"
                    :aria-label="`Robot joint ${idx}`"
                    :value="m.robotJointName"
                    @change="updateMapping(idx, { robotJointName: $event.target.value })"
                  >
                    <option v-if="!robotJointOptions.includes(m.robotJointName)" :value="m.robotJointName">
                      {{ m.robotJointName }} (?)
                    </option>
                    <option v-for="jn in robotJointOptions" :key="jn" :value="jn">{{ jn }}</option>
                  </select>
                </td>
                <td>
                  <input
                    type="number"
                    step="0.05"
                    class="pg-num-cell"
                    :aria-label="`q0 ${idx}`"
                    :value="m.defaultPos"
                    @change="updateMapping(idx, { defaultPos: Number($event.target.value) || 0 })"
                  />
                </td>
                <td>
                  <input
                    type="number"
                    step="0.05"
                    class="pg-num-cell"
                    :aria-label="`scale ${idx}`"
                    :value="m.actionScale"
                    @change="updateMapping(idx, { actionScale: Number($event.target.value) || 0 })"
                  />
                </td>
                <td>
                  <input
                    type="number"
                    step="1"
                    class="pg-num-cell"
                    :aria-label="`kp ${idx}`"
                    :value="m.kp"
                    @change="updateMapping(idx, { kp: Number($event.target.value) || 0 })"
                  />
                </td>
                <td>
                  <input
                    type="number"
                    step="0.2"
                    class="pg-num-cell"
                    :aria-label="`kd ${idx}`"
                    :value="m.kd"
                    @change="updateMapping(idx, { kd: Number($event.target.value) || 0 })"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </fieldset>
    </template>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import {
  OBS_TERM_BY_ID,
  OBS_TERM_CATALOG,
  computeObsTermDim,
  computeTotalObsDim,
  createObsTerm
} from '@/simulation/customPlayground/customObsEngine.js';
import { createJointMappingsFromRobot } from '@/simulation/customPlayground/configSchema.js';

const props = defineProps({
  t: { type: Object, required: true },
  language: { type: String, default: 'en' },
  policies: { type: Array, required: true },
  activePolicy: { type: Object, default: null },
  onnxInfoByPolicyId: { type: Object, required: true },
  robotAnalysis: { type: Object, default: null }
});

const emit = defineEmits([
  'select-policy',
  'add-policy',
  'duplicate-policy',
  'delete-policy',
  'update-policy',
  'upload-onnx',
  'import-policy-meta'
]);

const onnxInput = ref(null);
const metaInput = ref(null);
const selectedNewTermType = ref('base_ang_vel');
const batchKp = ref(40);
const batchKd = ref(2);
const batchScale = ref(0.25);
const batchEffort = ref(100);

const obsCatalog = OBS_TERM_CATALOG;

const activeOnnxInfo = computed(() => {
  if (!props.activePolicy) return null;
  return props.onnxInfoByPolicyId.get(props.activePolicy.id) ?? null;
});

const totalObsDim = computed(() => (props.activePolicy ? computeTotalObsDim(props.activePolicy) : 0));

const expectedOnnxInputDim = computed(() => {
  if (!activeOnnxInfo.value || !props.activePolicy) return null;
  const tensor = activeOnnxInfo.value.inputs.find((i) => i.name === props.activePolicy.inputTensorName);
  return tensor?.featureDim ?? activeOnnxInfo.value.expectedObsDim ?? null;
});

const obsMatchesOnnx = computed(() => {
  if (!expectedOnnxInputDim.value) return false;
  return totalObsDim.value === expectedOnnxInputDim.value;
});

const obsDimBadgeText = computed(() => {
  const obs = totalObsDim.value;
  const onnx = expectedOnnxInputDim.value ?? '?';
  const tpl = obsMatchesOnnx.value ? props.t.obsDimMatch : props.t.obsDimMismatch;
  return tpl.replace('{obs}', String(obs)).replace('{onnx}', String(onnx));
});

const robotJointOptions = computed(() => (props.robotAnalysis?.joints ?? []).map((j) => j.name));

function patchPolicy(patch) {
  if (!props.activePolicy) return;
  emit('update-policy', { ...props.activePolicy, ...patch });
}

function termLabel(type) {
  const spec = OBS_TERM_BY_ID[type];
  if (!spec) return type;
  return props.language === 'zh' ? spec.labelZh : spec.labelEn;
}

function termDim(term) {
  return computeObsTermDim(term, props.activePolicy?.jointMappings?.length ?? 0);
}

function addObsTerm() {
  if (!props.activePolicy) return;
  const next = [...(props.activePolicy.obsTerms ?? []), createObsTerm(selectedNewTermType.value)];
  patchPolicy({ obsTerms: next });
}

function moveObsTerm(idx, delta) {
  const arr = [...props.activePolicy.obsTerms];
  const target = idx + delta;
  if (target < 0 || target >= arr.length) return;
  [arr[idx], arr[target]] = [arr[target], arr[idx]];
  patchPolicy({ obsTerms: arr });
}

function removeObsTerm(idx) {
  const arr = [...props.activePolicy.obsTerms];
  arr.splice(idx, 1);
  patchPolicy({ obsTerms: arr });
}

function updateTerm(idx, patch) {
  const arr = props.activePolicy.obsTerms.map((t, i) => (i === idx ? { ...t, ...patch } : t));
  patchPolicy({ obsTerms: arr });
}

function updateTermParams(idx, patch) {
  const arr = props.activePolicy.obsTerms.map((t, i) => (
    i === idx ? { ...t, params: { ...(t.params ?? {}), ...patch } } : t
  ));
  patchPolicy({ obsTerms: arr });
}

function formatScaleOffset(val) {
  if (Array.isArray(val)) return val.join(', ');
  return String(val ?? 1);
}

function parseCsvNums(text, fallback = [1]) {
  const nums = String(text ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter(Number.isFinite);
  return nums.length > 0 ? nums : fallback;
}

function updateTermScaleOffset(idx, field, raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed.includes(',')) {
    const n = Number(trimmed);
    updateTerm(idx, { [field]: Number.isFinite(n) ? n : (field === 'scale' ? 1 : 0) });
  } else {
    updateTerm(idx, { [field]: parseCsvNums(trimmed, [field === 'scale' ? 1 : 0]) });
  }
}

function updateMapping(idx, patch) {
  const next = props.activePolicy.jointMappings.map((m, i) => (i === idx ? { ...m, ...patch } : m));
  patchPolicy({ jointMappings: next });
}

function syncJointsFromRobot() {
  if (!props.robotAnalysis) return;
  patchPolicy({ jointMappings: createJointMappingsFromRobot(props.robotAnalysis.joints) });
}

function applyBatchGains() {
  const next = props.activePolicy.jointMappings.map((m) => ({
    ...m,
    kp: Number(batchKp.value) || 0,
    kd: Number(batchKd.value) || 0,
    actionScale: Number(batchScale.value) || 0,
    effortLimit: Number(batchEffort.value) || 100
  }));
  patchPolicy({ jointMappings: next });
}

function onOnnxSelected(e) {
  const file = e.target.files?.[0];
  if (file && props.activePolicy) {
    emit('upload-onnx', { policyId: props.activePolicy.id, file });
  }
  e.target.value = '';
}

function onMetaSelected(e) {
  const file = e.target.files?.[0];
  if (file) {
    emit('import-policy-meta', file);
  }
  e.target.value = '';
}
</script>
