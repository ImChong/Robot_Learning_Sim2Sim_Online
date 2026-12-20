<template>
  <div class="pg-root">
    <div id="playground-mujoco-container" ref="canvasContainer" class="pg-canvas"></div>

    <!-- Top-left live HUD bar -->
    <section class="pg-hud" :aria-label="t.pageTitle">
      <div class="pg-hud-row">
        <span :class="['pg-status-chip', `pg-status-${statusKind}`]" data-test="pg-status-chip">
          {{ statusText }}
        </span>
        <button
          type="button"
          class="pg-btn pg-btn-primary pg-btn-sm"
          data-test="pg-hud-start-btn"
          @click="onHudStartOrToggle"
        >
          <i :class="['ph', isRunning ? (isPaused ? 'ph-play' : 'ph-pause') : 'ph-play']" aria-hidden="true"></i>
          <span>{{ isRunning ? (isPaused ? t.resumeSim : t.pauseSim) : t.startSim }}</span>
        </button>
        <button
          type="button"
          class="pg-btn pg-btn-sm"
          :disabled="!isRunning"
          data-test="pg-hud-reset-btn"
          @click="resetSimulation"
        >
          {{ t.resetSim }}
        </button>
        <button
          v-if="hasActivePhaseTerm && isRunning"
          type="button"
          class="pg-btn pg-btn-sm"
          data-test="pg-hud-phase-btn"
          @click="triggerPhase"
        >
          {{ t.triggerPhaseBtn }}
        </button>
        <button
          type="button"
          class="pg-btn pg-btn-sm"
          data-test="pg-open-guide-btn"
          @click="openGuide(0)"
        >
          <i class="ph ph-compass" aria-hidden="true"></i>
          <span>{{ t.openGuideBtn }}</span>
        </button>
      </div>

      <span class="visually-hidden" role="status" data-test="pg-hud-announcement">{{ hudAnnouncement }}</span>
      <div class="pg-hud-metrics">
        <span>{{ t.simHzLabel }}: <strong class="pg-mono">{{ telemetry.simStepHz.toFixed(0) }} Hz</strong></span>
        <span>{{ t.policyHzLabel }}: <strong class="pg-mono">{{ telemetry.policyHz.toFixed(0) }} Hz</strong></span>
        <span>{{ t.contactsLabel }}: <strong class="pg-mono">{{ telemetry.totalContacts }}</strong></span>
        <span>{{ t.robotObsContactsLabel }}: <strong class="pg-mono" data-test="pg-hud-robot-obs-contacts">{{ telemetry.robotObstacleContacts }}</strong></span>
      </div>

      <div v-if="config.policies.length > 1 && isRunning" class="pg-hud-row">
        <span class="pg-hud-label">{{ t.activePolicyLabel }}:</span>
        <button
          v-for="pol in config.policies"
          :key="pol.id"
          type="button"
          :aria-pressed="pol.id === config.activePolicyId ? 'true' : 'false'"
          :class="['pg-chip-btn', { active: pol.id === config.activePolicyId }]"
          :data-test="`pg-hud-policy-${pol.id}`"
          @click="switchLivePolicy(pol.id)"
        >
          {{ pol.name }}
        </button>
      </div>

      <div v-if="config.obstacles.length > 0" class="pg-hud-row">
        <span class="pg-hud-label">{{ t.gizmoLabel }}:</span>
        <button
          v-for="m in gizmoModes"
          :key="m.id"
          type="button"
          :aria-pressed="gizmoMode === m.id ? 'true' : 'false'"
          :class="['pg-chip-btn', { active: gizmoMode === m.id }]"
          @click="setGizmoMode(m.id)"
        >
          {{ m.label }}
        </button>
      </div>

      <div v-if="!isRunning && workflowState.hudNextLabel" class="pg-hud-row">
        <button
          type="button"
          class="pg-hud-next-btn"
          :class="{ 'is-ready': workflowState.allReady }"
          data-test="pg-hud-next-step"
          @click="goToWorkflowStep(workflowState.hudNextTab)"
        >
          <i
            :class="['ph', workflowState.allReady ? 'ph-rocket-launch' : 'ph-arrow-circle-right']"
            aria-hidden="true"
          ></i>
          <span>{{ workflowState.hudNextLabel }}</span>
        </button>
      </div>
    </section>

    <!-- Empty-canvas 4-step workflow overview card before any model is loaded (desktop) -->
    <section
      v-if="!robotAnalysis && !isRunning && !guideOpen"
      class="pg-empty-roadmap"
      :aria-label="t.roadmapTitle"
      data-test="pg-empty-roadmap"
    >
      <div class="pg-roadmap-head">
        <h2 class="pg-roadmap-title">{{ t.roadmapTitle }}</h2>
        <span class="pg-setup-progress pg-mono">{{ workflowState.headerProgressText }}</span>
      </div>
      <p class="pg-roadmap-subtitle">{{ t.roadmapSubtitle }}</p>
      <ol role="list" class="pg-roadmap-list">
        <li
          v-for="step in roadmapSteps"
          :key="step.id"
          class="pg-roadmap-item"
          :class="{ 'is-active': activeTab === step.id }"
        >
          <button
            type="button"
            class="pg-roadmap-card-btn"
            :data-test="`pg-roadmap-step-${step.stepNumber}`"
            @click="goToWorkflowStep(step.id)"
          >
            <span
              class="pg-roadmap-num"
              :class="[
                `is-${step.status}`,
                step.required ? 'is-required' : 'is-optional'
              ]"
            >
              {{ step.stepNumber }}
            </span>
            <span class="pg-roadmap-info">
              <span class="pg-roadmap-step-name">
                {{ step.label }}
                <span class="pg-roadmap-req-tag">{{ step.statusBadgeText }}</span>
              </span>
              <span class="pg-roadmap-step-desc">{{ step.shortDesc }}</span>
            </span>
            <i class="ph ph-caret-right pg-roadmap-arrow" aria-hidden="true"></i>
          </button>
        </li>
      </ol>
      <div class="pg-roadmap-actions">
        <button
          type="button"
          class="pg-btn pg-btn-primary pg-btn-sm"
          data-test="pg-roadmap-start-btn"
          @click="focusModelSection('#pg-model-upload', '[data-test=&quot;pg-upload-files-btn&quot;]')"
        >
          <i class="ph ph-upload-simple" aria-hidden="true"></i>
          <span>{{ t.roadmapStartBtn }}</span>
        </button>
        <button
          type="button"
          class="pg-btn pg-btn-sm"
          data-test="pg-roadmap-examples-btn"
          @click="focusModelSection('#pg-model-examples', '#pg-model-examples button')"
        >
          <i class="ph ph-play-circle" aria-hidden="true"></i>
          <span>{{ t.roadmapExamplesBtn }}</span>
        </button>
      </div>
    </section>

    <div v-if="!runtimeError && (configSaveFailed || cacheReport?.skippedKeys?.length)" class="pg-runtime-toast pg-cache-warning" role="status">
      <span v-if="configSaveFailed">{{ t.configSaveFailed }}</span>
      <span v-else>{{ t.cacheSkipped }} {{ cacheReport.skippedKeys.map((k) => k.path).join(', ') }}</span>
    </div>
    <div v-if="runtimeError" class="pg-runtime-toast" role="alert">
      <span>{{ runtimeError }}</span>
      <button type="button" class="pg-icon-btn" aria-label="Dismiss" @click="runtimeError = ''">
        <i class="ph ph-x" aria-hidden="true"></i>
      </button>
    </div>

    <!-- Right-hand Inspector Drawer -->
    <aside
      id="playground-controls-panel"
      tabindex="-1"
      :class="['pg-drawer', { collapsed: isDrawerCollapsed }]"
      :aria-label="t.panelTitle"
    >
      <div class="pg-drawer-header">
        <div class="pg-drawer-title-group">
          <h2 class="pg-drawer-title">{{ t.panelTitle }}</h2>
          <span
            class="pg-setup-progress pg-mono"
            :class="{
              'is-ready': workflowState.allReady,
              'is-running': isRunning
            }"
            data-test="pg-setup-progress"
          >
            {{ workflowState.headerProgressText }}
          </span>
        </div>
        <button
          type="button"
          class="pg-btn pg-btn-sm"
          :aria-expanded="isDrawerCollapsed ? 'false' : 'true'"
          @click="isDrawerCollapsed = !isDrawerCollapsed"
        >
          {{ isDrawerCollapsed ? t.expandPanel : t.collapsePanel }}
        </button>
      </div>

      <template v-if="!isDrawerCollapsed">
        <div
          ref="tablistRef"
          class="pg-tablist"
          role="tablist"
          :aria-label="t.panelTitle"
          @keydown="onTabKeydown"
        >
          <button
            v-for="tab in tabs"
            :key="tab.id"
            :id="`pg-tab-${tab.id}`"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.id ? 'true' : 'false'"
            :tabindex="activeTab === tab.id ? 0 : -1"
            :class="[
              'pg-tab-btn',
              `is-${tab.status}`,
              {
                active: activeTab === tab.id,
                'is-recommended': workflowState.nextRecommendedStep === tab.id && activeTab !== tab.id
              }
            ]"
            :data-test="`pg-tab-${tab.id}`"
            @click="activeTab = tab.id"
          >
            <span
              class="pg-step-num"
              :class="[
                `is-${tab.status}`,
                tab.required ? 'is-required' : 'is-optional'
              ]"
              aria-hidden="true"
            >
              {{ tab.stepNumber }}
            </span>
            <span class="pg-tab-label">{{ tab.label }}</span>
            <span v-if="tab.errorCount > 0" class="pg-tab-dot" aria-hidden="true">{{ tab.errorCount }}</span>
            <i
              v-else-if="tab.status === 'done' || tab.status === 'running'"
              class="ph ph-check pg-tab-check"
              aria-hidden="true"
            ></i>
            <span class="visually-hidden">
              ({{ stepStatusSrText(tab.status) }})
            </span>
          </button>
        </div>

        <div
          :id="`pg-tabpanel-${activeTab}`"
          role="tabpanel"
          :aria-labelledby="`pg-tab-${activeTab}`"
          class="pg-drawer-body"
        >
          <PlaygroundStepBanner
            :step="workflowState.currentStep"
            :t="t"
            @jump-tab="goToWorkflowStep"
            @start-sim="startSimulation"
          />
          <ModelUploadTab
            v-show="activeTab === 'model'"
            :t="t"
            :robot-analysis="robotAnalysis"
            :robot-options="config.robot"
            :entry-candidates="entryCandidates"
            :selected-entry="config.robot.entryPath"
            :robot-file-stats="robotFileStats"
            :diagnostics="modelDiagnostics"
            :loading-example="loadingExample"
            :loading-example-id="loadingExampleId"
            @upload-files="trackImport(handleUploadRobotFiles($event))"
            @upload-zip="trackImport(handleUploadRobotZip($event))"
            @select-entry="handleSelectRobotEntry"
            @update-robot-options="handleUpdateRobotOptions"
            @load-builtin="trackImport(handleLoadBuiltinExample($event))"
          />

          <PolicyConfigTab
            v-show="activeTab === 'policy'"
            :t="t"
            :language="language"
            :policies="config.policies"
            :active-policy="activePolicy"
            :onnx-info-by-policy-id="onnxInfoByPolicyId"
            :robot-analysis="robotAnalysis"
            @select-policy="selectPolicyTab"
            @add-policy="addPolicy"
            @duplicate-policy="duplicatePolicy"
            @delete-policy="deletePolicy"
            @update-policy="updatePolicy"
            @upload-onnx="trackImport(handleUploadOnnx($event))"
            @import-policy-meta="trackImport(handleImportConfigFile($event, 'policy'))"
          />

          <SceneEditorTab
            v-show="activeTab === 'scene'"
            :t="t"
            :language="language"
            :obstacles="config.obstacles"
            :selected-obstacle-id="selectedObstacleId"
            :scene-error="sceneError"
            @add-obstacle="addObstacle"
            @upload-scene-meshes="trackImport(handleUploadSceneMeshes($event))"
            @select-obstacle="selectObstacle"
            @update-obstacle="updateObstacle"
            @duplicate-obstacle="duplicateObstacle"
            @delete-obstacle="deleteObstacle"
            @clear-obstacles="clearObstacles"
          />

          <ControlRunTab
            v-show="activeTab === 'run'"
            :t="t"
            :validation="validation"
            :is-running="isRunning"
            :is-paused="isPaused"
            :policies="config.policies"
            :active-policy-id="config.activePolicyId"
            :has-phase-term="hasActivePhaseTerm"
            :commands="config.commands"
            :sim-config="config.sim"
            :keyboard-enabled="keyboardEnabled"
            @start-sim="startSimulation"
            @toggle-pause="togglePause"
            @reset-sim="resetSimulation"
            @jump-tab="activeTab = $event"
            @switch-policy="switchLivePolicy"
            @update-commands="updateCommands"
            @zero-commands="zeroCommands"
            @trigger-phase="triggerPhase"
            @update-sim="updateSimConfig"
            @toggle-keyboard="keyboardEnabled = $event"
          />

          <ConfigStorageTab
            v-show="activeTab === 'config'"
            :t="t"
            :cache-report="cacheReport"
            :status-message="configStatusMessage"
            @export-config="handleExportConfig"
            @import-config="trackImport(handleImportConfigFile($event, 'workspace'))"
            @clear-cache="trackImport(handleClearCache())"
          />
        </div>
      </template>
    </aside>

    <PlaygroundGuideDialog
      v-model:step-index="guideStepIndex"
      :open="guideOpen"
      :t="t"
      :workflow="workflowState"
      @dismiss="handleGuideDismiss"
    />
  </div>
</template>

<script setup>
import { computed, markRaw, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, toRaw, watch } from 'vue';
import loadMujoco from '@/simulation/loadMujoco.js';
import { canUseSimulationShortcut } from '@/utils/ampKeyboardCommand.js';
import { playgroundTranslations } from '@/components/playground/playgroundI18n.js';
import { PLAYGROUND_GUIDE_STEPS } from '@/components/playground/guideSteps.js';
import { buildPlaygroundWorkflowState } from '@/components/playground/playgroundWorkflow.js';
import PlaygroundGuideDialog from '@/components/playground/PlaygroundGuideDialog.vue';
import PlaygroundStepBanner from '@/components/playground/PlaygroundStepBanner.vue';
import ModelUploadTab from '@/components/playground/ModelUploadTab.vue';
import PolicyConfigTab from '@/components/playground/PolicyConfigTab.vue';
import SceneEditorTab from '@/components/playground/SceneEditorTab.vue';
import ControlRunTab from '@/components/playground/ControlRunTab.vue';
import ConfigStorageTab from '@/components/playground/ConfigStorageTab.vue';
import { normalizeUploadedPath, unpackZipBytes } from '@/simulation/customPlayground/zipReader.js';
import { inspectOnnxBytes } from '@/simulation/customPlayground/onnxInspector.js';
import { inspectRobotBundle } from '@/simulation/customPlayground/urdfToMjcf.js';
import { createObstaclePreset } from '@/simulation/customPlayground/sceneComposer.js';
import {
  createDefaultPlaygroundConfig,
  createDefaultPolicyConfig,
  createJointMappingsFromRobot,
  exportPlaygroundConfig,
  importPlaygroundConfig,
  validatePlaygroundConfig,
  validatePolicyConfig
} from '@/simulation/customPlayground/configSchema.js';
import {
  clearPlaygroundConfigLocal,
  clearPlaygroundFilesCache,
  hasSeenPlaygroundGuide,
  loadPlaygroundConfigLocal,
  loadPlaygroundFilesCache,
  markPlaygroundGuideSeen,
  savePlaygroundConfigLocal,
  savePlaygroundFilesCache
} from '@/simulation/customPlayground/storage.js';
import { CustomPlaygroundEngine } from '@/simulation/customPlayground/playgroundEngine.js';

const props = defineProps({
  visualTheme: { type: String, default: 'dark' },
  language: { type: String, default: 'en' }
});

const t = computed(() => playgroundTranslations[props.language === 'zh' ? 'zh' : 'en']);

const canvasContainer = ref(null);
const activeTab = ref('model');
const isDrawerCollapsed = ref(false);
const loadingExample = ref(false);
const loadingExampleId = ref(null);
const guideOpen = ref(false);
const guideStepIndex = ref(0);
const runtimeError = ref('');
const sceneError = ref('');
const configStatusMessage = ref('');
const isRunning = ref(false);
const isPaused = ref(true);
const keyboardEnabled = ref(true);
const gizmoMode = ref('translate');
const selectedObstacleId = ref(null);

const config = reactive(createDefaultPlaygroundConfig());
const robotFiles = shallowRef(new Map());
const sceneMeshFiles = shallowRef(new Map());
const onnxFilesByPolicyId = shallowRef(new Map());
const onnxInfoByPolicyId = shallowRef(new Map());
const entryCandidates = ref([]);
const robotAnalysis = shallowRef(null);
const cacheReport = ref(null);

const telemetry = reactive({
  simTime: 0,
  stepCount: 0,
  policyHz: 0,
  simStepHz: 0,
  totalContacts: 0,
  robotObstacleContacts: 0,
  rootPos: [0, 0, 0]
});

let engine = null;
let mujocoInstance = null;
let telemetryTimer = null;
let autoPhaseTimer = null;
let saveTimer = null;
let pendingSaveBinaries = false;
let activeSavePromise = Promise.resolve();
let assetRevision;
let disposed = false;
const pendingImports = new Set();
const pendingOnnx = new Map();
const configSaveFailed = ref(false);
const keysHeld = new Set();

const activePolicy = computed(() => (
  config.policies.find((p) => p.id === config.activePolicyId) ?? config.policies[0] ?? null
));

const hasActivePhaseTerm = computed(() => {
  const pol = activePolicy.value;
  if (!pol) return false;
  if (pol.inputMode === 'per_index') {
    return Boolean(pol.inputIndexMappings?.some((slot) => (
      typeof slot?.source === 'string' && slot.source.startsWith('phase_')
    )));
  }
  return Boolean(pol.obsTerms?.some((term) => term.type === 'phase_clock'));
});

const robotFileStats = computed(() => {
  let totalBytes = 0;
  for (const bytes of robotFiles.value.values()) {
    totalBytes += bytes.byteLength;
  }
  return { count: robotFiles.value.size, totalBytes };
});

const modelDiagnostics = computed(() => robotAnalysis.value?.diagnostics ?? []);

const validation = computed(() => validatePlaygroundConfig({
  config,
  robotAnalysis: robotAnalysis.value,
  onnxInfoByPolicyId: onnxInfoByPolicyId.value,
  uploadedSceneMeshes: sceneMeshFiles.value
}));

const statusKind = computed(() => {
  if (runtimeError.value) return 'error';
  if (isRunning.value) return isPaused.value ? 'paused' : 'running';
  return validation.value.valid ? 'ready' : 'idle';
});

const statusText = computed(() => {
  if (runtimeError.value) return t.value.statusError;
  if (isRunning.value) return isPaused.value ? t.value.statusPaused : t.value.statusRunning;
  return validation.value.valid ? t.value.statusReady : t.value.statusIdle;
});

// Announce discrete playback changes only. Errors have their own alert and
// the continuously changing telemetry remains readable on demand.
const hudAnnouncement = ref('');
watch([isRunning, isPaused, () => config.activePolicyId], () => {
  hudAnnouncement.value = isRunning.value && !runtimeError.value
    ? [statusText.value, activePolicy.value?.name].filter(Boolean).join(' · ')
    : '';
});

const tablistRef = ref(null);

const workflowState = computed(() => buildPlaygroundWorkflowState({
  config,
  robotAnalysis: robotAnalysis.value,
  onnxInfoByPolicyId: onnxInfoByPolicyId.value,
  validation: validation.value,
  isRunning: isRunning.value,
  isPaused: isPaused.value,
  activeTab: activeTab.value,
  t: t.value
}));

const tabs = computed(() => workflowState.value.steps);
const roadmapSteps = computed(() => workflowState.value.steps.slice(0, 4));

function stepStatusSrText(status) {
  if (status === 'done') return t.value.wfStepStatusSrDone;
  if (status === 'error') return t.value.wfStepStatusSrError;
  if (status === 'optional') return t.value.wfStepStatusSrOptional;
  if (status === 'ready') return t.value.wfStepStatusSrReady;
  if (status === 'running') return t.value.wfStepStatusSrRunning;
  return t.value.wfStepStatusSrTodo;
}

function goToWorkflowStep(tabId) {
  if (!tabId) return;
  isDrawerCollapsed.value = false;
  activeTab.value = tabId;
}

async function focusModelSection(sectionSelector, focusSelector) {
  isDrawerCollapsed.value = false;
  activeTab.value = 'model';
  await nextTick();
  const section = document.querySelector(sectionSelector);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  section?.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'instant' : 'smooth' });
  const target = focusSelector ? document.querySelector(focusSelector) : null;
  target?.focus?.({ preventScroll: true });
}

watch(activeTab, async (tabId) => {
  await nextTick();
  document.getElementById(`pg-tab-${tabId}`)?.scrollIntoView({
    block: 'nearest',
    inline: 'nearest'
  });
});

const gizmoModes = computed(() => [
  { id: 'translate', label: t.value.gizmoTranslate },
  { id: 'rotate', label: t.value.gizmoRotate },
  { id: 'scale', label: t.value.gizmoScale },
  { id: 'off', label: t.value.gizmoOff }
]);

function onTabKeydown(e) {
  const idx = tabs.value.findIndex((tb) => tb.id === activeTab.value);
  let nextIdx = null;
  if (e.key === 'ArrowRight') {
    nextIdx = (idx + 1) % tabs.value.length;
  } else if (e.key === 'ArrowLeft') {
    nextIdx = (idx - 1 + tabs.value.length) % tabs.value.length;
  } else if (e.key === 'Home') {
    nextIdx = 0;
  } else if (e.key === 'End') {
    nextIdx = tabs.value.length - 1;
  }
  if (nextIdx !== null) {
    e.preventDefault();
    const target = tabs.value[nextIdx];
    activeTab.value = target.id;
    document.getElementById(`pg-tab-${target.id}`)?.focus();
  }
}

async function trackImport(task) {
  pendingImports.add(task);
  try {
    await task;
  } finally {
    pendingImports.delete(task);
  }
}

function collectAssets() {
  const items = [];
  for (const [path, bytes] of robotFiles.value) {
    items.push({ key: `robot:${path}`, category: 'robot', path, bytes });
  }
  for (const [path, bytes] of sceneMeshFiles.value) {
    items.push({ key: `scene:${path}`, category: 'scene', path, bytes });
  }
  for (const pol of config.policies) {
    const bytes = onnxFilesByPolicyId.value.get(pol.id);
    if (bytes) {
      items.push({ key: `policy:${pol.id}`, category: 'policy', path: pol.onnxFileName || `${pol.id}.onnx`, bytes });
    }
  }
  return items;
}

function flushAutoSaveNow() {
  if (saveTimer === null) return activeSavePromise;
  clearTimeout(saveTimer);
  saveTimer = null;
  const items = pendingSaveBinaries ? collectAssets() : null;
  pendingSaveBinaries = false;
  if (items) assetRevision = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  const revision = assetRevision;
  const json = exportPlaygroundConfig(config, {
    assetRevision: revision,
    robotFiles: [...robotFiles.value.keys()],
    sceneMeshFiles: [...sceneMeshFiles.value.keys()]
  });
  // Serialize snapshots so a slow file write cannot overwrite a later edit.
  activeSavePromise = activeSavePromise.then(async () => {
    if (items) cacheReport.value = await savePlaygroundFilesCache(items, revision);
    configSaveFailed.value = !savePlaygroundConfigLocal(json);
  });
  return activeSavePromise;
}

async function waitForAutoSave() {
  do {
    await Promise.allSettled([...pendingImports]);
    await flushAutoSaveNow();
  } while (pendingImports.size || saveTimer !== null);
}

function scheduleAutoSave(includeBinaries = false) {
  if (disposed) return;
  pendingSaveBinaries ||= includeBinaries;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushAutoSaveNow, 150);
}

async function ensureEngine() {
  if (engine) return engine;
  if (!mujocoInstance) {
    mujocoInstance = await loadMujoco();
  }
  engine = markRaw(new CustomPlaygroundEngine(mujocoInstance, canvasContainer.value, {
    onObstacleSelect: (obsId) => {
      selectedObstacleId.value = obsId;
    },
    onObstacleTransform: async ({ id, position, rotationDeg, scaleFactor, commit }) => {
      const idx = config.obstacles.findIndex((o) => o.id === id);
      if (idx < 0) return;
      const cur = config.obstacles[idx];
      const next = { ...cur, position, rotationDeg };
      let structural = false;
      if (commit && gizmoMode.value === 'scale' && Array.isArray(scaleFactor)) {
        if (cur.kind === 'mesh') {
          next.scale = [
            Number((cur.scale[0] * scaleFactor[0]).toFixed(3)),
            Number((cur.scale[1] * scaleFactor[1]).toFixed(3)),
            Number((cur.scale[2] * scaleFactor[2]).toFixed(3))
          ];
        } else {
          next.size = [
            Number(Math.max(0.02, cur.size[0] * scaleFactor[0]).toFixed(3)),
            Number(Math.max(0.02, cur.size[1] * scaleFactor[1]).toFixed(3)),
            Number(Math.max(0.02, cur.size[2] * scaleFactor[2]).toFixed(3))
          ];
        }
        structural = true;
      } else if (commit && cur.dynamic) {
        structural = true;
      }
      config.obstacles[idx] = next;
      if (structural && engine?.model) {
        await syncSceneObstacles(true);
      }
      scheduleAutoSave(false);
    },
    onRuntimeError: (msg) => {
      runtimeError.value = msg;
      isPaused.value = true;
    }
  }));
  engine.setVisualTheme(props.visualTheme);
  return engine;
}

function analyzeUploadedRobot(selectedEntry = config.robot.entryPath, preserveRootPos = false) {
  const res = inspectRobotBundle(robotFiles.value, selectedEntry);
  entryCandidates.value = res.candidates;
  config.robot.entryPath = res.selectedEntry;
  robotAnalysis.value = res.analysis;
  if (res.analysis && !preserveRootPos) {
    config.robot.rootPos = [...(res.analysis.suggestedRootPos ?? [0, 0, 0])];
  }
  if (res.analysis?.joints?.length && config.policies.length === 0) {
    const defaultPol = createDefaultPolicyConfig({
      name: 'Policy 1',
      robotJoints: res.analysis.joints
    });
    config.policies.push(defaultPol);
    config.activePolicyId = defaultPol.id;
  } else if (res.analysis?.joints?.length) {
    // Sync empty joint mappings automatically
    for (const pol of config.policies) {
      if (!pol.jointMappings || pol.jointMappings.length === 0) {
        pol.jointMappings = createJointMappingsFromRobot(res.analysis.joints);
      }
    }
  }
}

async function previewRobotInScene() {
  if (!robotAnalysis.value) return;
  const hasFatal = validation.value.errors.some((e) => e.tab === 'model');
  if (hasFatal) return;
  try {
    runtimeError.value = '';
    const eng = await ensureEngine();
    await eng.loadScene({
      robotFiles: robotFiles.value,
      sceneMeshFiles: sceneMeshFiles.value,
      robotAnalysis: robotAnalysis.value,
      robotOptions: config.robot,
      simConfig: config.sim,
      obstacles: config.obstacles
    });
    if (activePolicy.value && activePolicy.value.jointMappings.length > 0) {
      eng.qposAdrPolicy = [];
      let allMatched = true;
      for (const m of activePolicy.value.jointMappings) {
        if (m.robotJointName === '__unused__') {
          eng.qposAdrPolicy.push(-1);
          continue;
        }
        const jIdx = eng.jointIdByName.get(m.robotJointName);
        if (jIdx !== undefined) {
          eng.qposAdrPolicy.push(eng.model.jnt_qposadr[jIdx]);
        } else {
          allMatched = false;
        }
      }
      eng.numActions = eng.qposAdrPolicy.length;
      if (allMatched && eng.numActions === activePolicy.value.jointMappings.length) {
        eng.applyInitialPose(activePolicy.value, config.robot);
      }
    }
  } catch (err) {
    runtimeError.value = err?.message || String(err);
  }
}

async function handleUploadRobotFiles(fileList) {
  runtimeError.value = '';
  const nextMap = new Map();
  // Strip shared leading directory if user uploaded via webkitdirectory
  const rawPaths = fileList.map((f) => normalizeUploadedPath(f.webkitRelativePath || f.name));
  let commonPrefix = '';
  if (rawPaths.length > 1 && rawPaths[0].includes('/')) {
    const candidate = rawPaths[0].slice(0, rawPaths[0].indexOf('/') + 1);
    if (rawPaths.every((p) => p.startsWith(candidate))) {
      commonPrefix = candidate;
    }
  }
  for (let i = 0; i < fileList.length; i++) {
    const f = fileList[i];
    const rel = commonPrefix ? rawPaths[i].slice(commonPrefix.length) : rawPaths[i];
    const buf = new Uint8Array(await f.arrayBuffer());
    nextMap.set(rel, buf);
  }
  robotFiles.value = nextMap;
  analyzeUploadedRobot(null, false);
  scheduleAutoSave(true);
  await previewRobotInScene();
}

async function handleUploadRobotZip(zipFile) {
  runtimeError.value = '';
  try {
    const zipBytes = new Uint8Array(await zipFile.arrayBuffer());
    const entries = await unpackZipBytes(zipBytes);
    const nextMap = new Map();
    for (const e of entries) {
      nextMap.set(e.path, e.bytes);
    }
    robotFiles.value = nextMap;
    analyzeUploadedRobot(null, false);
    scheduleAutoSave(true);
    await previewRobotInScene();
  } catch (err) {
    runtimeError.value = `ZIP parse failed: ${err?.message || String(err)}`;
  }
}

async function handleSelectRobotEntry(entryPath) {
  analyzeUploadedRobot(entryPath, false);
  scheduleAutoSave(false);
  await previewRobotInScene();
}

async function handleUpdateRobotOptions(nextOpts) {
  Object.assign(config.robot, nextOpts);
  scheduleAutoSave(false);
  if (isRunning.value) {
    await startSimulation();
  } else {
    await previewRobotInScene();
  }
}

function selectPolicyTab(policyId) {
  config.activePolicyId = policyId;
  scheduleAutoSave(false);
}

function addPolicy() {
  const newPol = createDefaultPolicyConfig({
    name: `Policy ${config.policies.length + 1}`,
    robotJoints: robotAnalysis.value?.joints ?? []
  });
  config.policies.push(newPol);
  config.activePolicyId = newPol.id;
  scheduleAutoSave(false);
}

function clonePlainData(value) {
  const raw = toRaw(value);
  if (Array.isArray(raw)) {
    return raw.map(clonePlainData);
  }
  if (raw && typeof raw === 'object') {
    const copy = {};
    for (const [key, entry] of Object.entries(raw)) {
      copy[key] = clonePlainData(entry);
    }
    return copy;
  }
  return raw;
}

function duplicatePolicy(policyId) {
  const src = config.policies.find((p) => p.id === policyId);
  if (!src) return;
  const copy = clonePlainData(src);
  copy.id = `pol_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  copy.name = `${src.name} (copy)`;
  config.policies.push(copy);
  const srcBytes = onnxFilesByPolicyId.value.get(policyId);
  const srcInfo = onnxInfoByPolicyId.value.get(policyId);
  if (srcBytes && srcInfo) {
    const nextBytes = new Map(onnxFilesByPolicyId.value);
    nextBytes.set(copy.id, srcBytes);
    onnxFilesByPolicyId.value = nextBytes;
    const nextInfo = new Map(onnxInfoByPolicyId.value);
    nextInfo.set(copy.id, srcInfo);
    onnxInfoByPolicyId.value = nextInfo;
  }
  config.activePolicyId = copy.id;
  scheduleAutoSave(true);
}

function deletePolicy(policyId) {
  if (config.policies.length <= 1) return;
  const idx = config.policies.findIndex((p) => p.id === policyId);
  if (idx >= 0) config.policies.splice(idx, 1);
  if (config.activePolicyId === policyId) {
    config.activePolicyId = config.policies[0]?.id ?? null;
  }
  const nextBytes = new Map(onnxFilesByPolicyId.value);
  nextBytes.delete(policyId);
  onnxFilesByPolicyId.value = nextBytes;
  const nextInfo = new Map(onnxInfoByPolicyId.value);
  nextInfo.delete(policyId);
  onnxInfoByPolicyId.value = nextInfo;
  scheduleAutoSave(true);
}

function updatePolicy(updated) {
  const idx = config.policies.findIndex((p) => p.id === updated.id);
  if (idx >= 0) {
    config.policies[idx] = updated;
    scheduleAutoSave(false);
  }
}

async function handleUploadOnnx({ policyId, file }) {
  runtimeError.value = '';
  pendingOnnx.set(policyId, file);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Two files can finish reading in the opposite order from selection.
    const idx = config.policies.findIndex((p) => p.id === policyId);
    if (pendingOnnx.get(policyId) !== file || idx < 0) return;
    const info = inspectOnnxBytes(bytes);

    const nextBytes = new Map(onnxFilesByPolicyId.value);
    nextBytes.set(policyId, bytes);
    onnxFilesByPolicyId.value = nextBytes;

    const nextInfo = new Map(onnxInfoByPolicyId.value);
    nextInfo.set(policyId, info);
    onnxInfoByPolicyId.value = nextInfo;

    const cur = config.policies[idx];
    const nextPol = {
      ...cur,
      onnxFileName: file.name,
      inputTensorName: info.primaryInputName ?? cur.inputTensorName,
      outputTensorName: info.primaryOutputName ?? cur.outputTensorName
    };
    if (
      (!nextPol.jointMappings || nextPol.jointMappings.length === 0)
      && robotAnalysis.value?.joints?.length
    ) {
      nextPol.jointMappings = createJointMappingsFromRobot(robotAnalysis.value.joints);
    }
    config.policies[idx] = nextPol;
    scheduleAutoSave(true);
  } catch (err) {
    if (pendingOnnx.get(policyId) === file) {
      runtimeError.value = `ONNX parse failed: ${err?.message || String(err)}`;
    }
  } finally {
    if (pendingOnnx.get(policyId) === file) pendingOnnx.delete(policyId);
  }
}

async function syncSceneObstacles(structuralChange = true) {
  if (!engine || !robotAnalysis.value) return;
  try {
    await engine.syncObstacles({
      robotAnalysis: robotAnalysis.value,
      robotOptions: config.robot,
      simConfig: config.sim,
      obstacles: config.obstacles,
      sceneMeshFiles: sceneMeshFiles.value,
      structuralChange
    });
    engine.selectObstacle(selectedObstacleId.value);
  } catch (err) {
    runtimeError.value = err?.message || String(err);
  }
}

async function addObstacle(kind) {
  const obs = createObstaclePreset(kind);
  config.obstacles.push(obs);
  selectedObstacleId.value = obs.id;
  scheduleAutoSave(false);
  await syncSceneObstacles(true);
}

async function handleUploadSceneMeshes(files) {
  sceneError.value = '';
  const nextMap = new Map(sceneMeshFiles.value);
  for (const f of files) {
    const cleanName = normalizeUploadedPath(f.name);
    if (!/\.(stl|obj|msh)$/i.test(cleanName)) {
      sceneError.value = `Unsupported mesh "${f.name}". MuJoCo scene meshes must be .stl, .obj, or .msh.`;
      continue;
    }
    nextMap.set(cleanName, new Uint8Array(await f.arrayBuffer()));
    const obs = createObstaclePreset('mesh', '', {
      name: cleanName.replace(/\.[^.]+$/, ''),
      meshFile: cleanName
    });
    config.obstacles.push(obs);
    selectedObstacleId.value = obs.id;
  }
  sceneMeshFiles.value = nextMap;
  scheduleAutoSave(true);
  await syncSceneObstacles(true);
}

function selectObstacle(obsId) {
  selectedObstacleId.value = obsId;
  engine?.selectObstacle(obsId);
}

async function updateObstacle({ obstacle, structural }) {
  const idx = config.obstacles.findIndex((o) => o.id === obstacle.id);
  if (idx < 0) return;
  config.obstacles[idx] = obstacle;
  scheduleAutoSave(false);
  await syncSceneObstacles(Boolean(structural));
}

async function duplicateObstacle(obsId) {
  const src = config.obstacles.find((o) => o.id === obsId);
  if (!src) return;
  const copy = clonePlainData(src);
  copy.id = `obs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  copy.name = `${src.name} (copy)`;
  copy.position = [src.position[0] + 0.35, src.position[1], src.position[2]];
  config.obstacles.push(copy);
  selectedObstacleId.value = copy.id;
  scheduleAutoSave(false);
  await syncSceneObstacles(true);
}

async function deleteObstacle(obsId) {
  const idx = config.obstacles.findIndex((o) => o.id === obsId);
  if (idx < 0) return;
  config.obstacles.splice(idx, 1);
  if (selectedObstacleId.value === obsId) {
    selectedObstacleId.value = config.obstacles[0]?.id ?? null;
  }
  scheduleAutoSave(false);
  await syncSceneObstacles(true);
}

async function clearObstacles() {
  config.obstacles.splice(0, config.obstacles.length);
  selectedObstacleId.value = null;
  scheduleAutoSave(false);
  await syncSceneObstacles(true);
}

function setGizmoMode(mode) {
  gizmoMode.value = mode;
  engine?.setGizmoMode(mode);
}

async function startSimulation() {
  if (!validation.value.valid) {
    activeTab.value = 'run';
    return;
  }
  const pol = activePolicy.value;
  const onnxBytes = onnxFilesByPolicyId.value.get(pol.id);
  const onnxInfo = onnxInfoByPolicyId.value.get(pol.id);
  if (!pol || !onnxBytes || !onnxInfo) return;

  try {
    runtimeError.value = '';
    const eng = await ensureEngine();
    await eng.loadScene({
      robotFiles: robotFiles.value,
      sceneMeshFiles: sceneMeshFiles.value,
      robotAnalysis: robotAnalysis.value,
      robotOptions: config.robot,
      simConfig: config.sim,
      obstacles: config.obstacles
    });
    await eng.activatePolicy({
      policyConfig: pol,
      onnxInfo,
      onnxBytes,
      resetPose: true,
      robotOptions: config.robot
    });
    eng.setCommand(config.commands.vx, config.commands.vy, config.commands.yawRate);
    eng.setRenderScale(config.sim.renderScale);
    eng.followEnabled = config.sim.cameraFollow;
    eng.paused = false;
    isRunning.value = true;
    isPaused.value = false;
  } catch (err) {
    runtimeError.value = err?.message || String(err);
    isPaused.value = true;
  }
}

function togglePause() {
  if (!engine || !isRunning.value) return;
  const next = !isPaused.value;
  engine.paused = next;
  isPaused.value = next;
}

function onHudStartOrToggle() {
  if (!isRunning.value) {
    startSimulation();
  } else {
    togglePause();
  }
}

function resetSimulation() {
  if (!engine) return;
  runtimeError.value = '';
  engine.resetSimulation(config.robot);
}

function triggerPhase() {
  engine?.triggerPhase();
}

async function switchLivePolicy(policyId) {
  const target = config.policies.find((p) => p.id === policyId);
  if (!target) return;
  const onnxBytes = onnxFilesByPolicyId.value.get(policyId);
  const onnxInfo = onnxInfoByPolicyId.value.get(policyId);
  const robotSet = new Set((robotAnalysis.value?.joints ?? []).map((j) => j.name));
  const check = validatePolicyConfig(target, onnxInfo, robotSet);
  if (!check.valid || !onnxBytes) {
    runtimeError.value = check.errors[0]?.message || `Policy "${target.name}" is missing an ONNX file.`;
    return;
  }
  config.activePolicyId = policyId;
  scheduleAutoSave(false);
  if (engine && isRunning.value) {
    try {
      runtimeError.value = '';
      await engine.activatePolicy({
        policyConfig: target,
        onnxInfo,
        onnxBytes,
        resetPose: false,
        robotOptions: config.robot
      });
    } catch (err) {
      runtimeError.value = err?.message || String(err);
    }
  }
}

function updateCommands(nextCmd) {
  Object.assign(config.commands, nextCmd);
  engine?.setCommand(config.commands.vx, config.commands.vy, config.commands.yawRate);
  scheduleAutoSave(false);
}

function zeroCommands() {
  config.commands.vx = 0;
  config.commands.vy = 0;
  config.commands.yawRate = 0;
  engine?.setCommand(0, 0, 0);
}

async function updateSimConfig(nextSim) {
  const structural = nextSim.timestep !== config.sim.timestep || nextSim.integrator !== config.sim.integrator;
  Object.assign(config.sim, nextSim);
  scheduleAutoSave(false);
  if (engine) {
    engine.decimation = Math.max(1, Number(config.sim.decimation) || 4);
    engine.followEnabled = config.sim.cameraFollow;
    engine.setRenderScale(config.sim.renderScale);
    if (structural && robotAnalysis.value) {
      await syncSceneObstacles(true);
    }
  }
}

function handleExportConfig() {
  const manifest = {
    robotEntry: config.robot.entryPath,
    robotFiles: Array.from(robotFiles.value.keys()),
    sceneMeshFiles: Array.from(sceneMeshFiles.value.keys())
  };
  const jsonText = exportPlaygroundConfig(config, manifest);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(robotAnalysis.value?.robotName || 'playground').replace(/[^\w.-]+/g, '_')}.playground.json`;
  a.click();
  URL.revokeObjectURL(url);
  configStatusMessage.value = 'Exported Playground JSON configuration.';
}

function applyImportedConfigObject(imported, targetMode = 'workspace') {
  const targetPol = activePolicy.value;
  if (targetMode === 'policy' && targetPol && imported.policies?.length === 1) {
    const srcPol = imported.policies[0];
    const existingInfo = onnxInfoByPolicyId.value.get(targetPol.id) ?? null;
    const hasInput = existingInfo?.inputs?.some((i) => i.name === srcPol.inputTensorName);
    const hasOutput = existingInfo?.outputs?.some((o) => o.name === srcPol.outputTensorName);
    const mergedPol = {
      ...srcPol,
      id: targetPol.id,
      onnxFileName: targetPol.onnxFileName || srcPol.onnxFileName || '',
      inputTensorName: existingInfo && !hasInput
        ? (existingInfo.primaryInputName ?? targetPol.inputTensorName)
        : (srcPol.inputTensorName || targetPol.inputTensorName),
      outputTensorName: existingInfo && !hasOutput
        ? (existingInfo.primaryOutputName ?? targetPol.outputTensorName)
        : (srcPol.outputTensorName || targetPol.outputTensorName)
    };
    const idx = config.policies.findIndex((p) => p.id === targetPol.id);
    if (idx >= 0) {
      config.policies[idx] = mergedPol;
    }
    if (config.policies.length <= 1) {
      if (imported.sim) Object.assign(config.sim, imported.sim);
      if (imported.robot?.rootPos) config.robot.rootPos = [...imported.robot.rootPos];
      if (imported.commands) Object.assign(config.commands, imported.commands);
    }
    scheduleAutoSave(false);
    return;
  }

  const oldOnnxByFile = new Map();
  for (const p of config.policies) {
    const b = onnxFilesByPolicyId.value.get(p.id);
    const info = onnxInfoByPolicyId.value.get(p.id);
    if (p.onnxFileName && b && info) {
      oldOnnxByFile.set(p.onnxFileName, { bytes: b, info });
    }
  }
  const activeBytes = config.activePolicyId ? onnxFilesByPolicyId.value.get(config.activePolicyId) : null;
  const activeInfo = config.activePolicyId ? onnxInfoByPolicyId.value.get(config.activePolicyId) : null;

  Object.assign(config.robot, imported.robot ?? {});
  if (entryCandidates.value.length > 0 && !entryCandidates.value.includes(config.robot.entryPath)) {
    const targetBase = config.robot.entryPath?.split('/').pop()?.toLowerCase();
    const matched = targetBase
      ? entryCandidates.value.find((c) => c.split('/').pop()?.toLowerCase() === targetBase)
      : null;
    config.robot.entryPath = matched ?? entryCandidates.value[0];
  }
  Object.assign(config.sim, imported.sim ?? {});
  Object.assign(config.commands, imported.commands ?? {});
  config.policies.splice(0, config.policies.length, ...(imported.policies ?? []));
  config.activePolicyId = imported.activePolicyId ?? config.policies[0]?.id ?? null;
  config.obstacles.splice(0, config.obstacles.length, ...(imported.obstacles ?? []));

  // Re-link already uploaded ONNX binaries by filename or fallback when importing single policy metadata
  const nextBytes = new Map(onnxFilesByPolicyId.value);
  const nextInfo = new Map(onnxInfoByPolicyId.value);
  for (const pol of config.policies) {
    if (!nextBytes.has(pol.id)) {
      if (pol.onnxFileName && oldOnnxByFile.has(pol.onnxFileName)) {
        const matched = oldOnnxByFile.get(pol.onnxFileName);
        nextBytes.set(pol.id, matched.bytes);
        nextInfo.set(pol.id, matched.info);
      } else if (config.policies.length === 1 && activeBytes && activeInfo) {
        nextBytes.set(pol.id, activeBytes);
        nextInfo.set(pol.id, activeInfo);
        if (!pol.onnxFileName && activePolicy.value?.onnxFileName) {
          pol.onnxFileName = activePolicy.value.onnxFileName;
        }
      }
    }
  }
  onnxFilesByPolicyId.value = nextBytes;
  onnxInfoByPolicyId.value = nextInfo;
  if (targetMode !== 'restore') scheduleAutoSave(true);
}

async function handleImportConfigFile(file, targetMode = 'workspace') {
  runtimeError.value = '';
  try {
    const text = await file.text();
    const imported = importPlaygroundConfig(text, {
      robotJoints: robotAnalysis.value?.joints ?? []
    });
    applyImportedConfigObject(imported, targetMode);
    configStatusMessage.value = `Imported "${file.name}".`;
    if (robotAnalysis.value) {
      await previewRobotInScene();
    }
  } catch (err) {
    runtimeError.value = `Config import failed: ${err?.message || String(err)}`;
  }
}

async function handleClearCache() {
  await Promise.allSettled([...pendingImports]);
  clearTimeout(saveTimer);
  saveTimer = null;
  pendingSaveBinaries = false;
  assetRevision = undefined;
  activeSavePromise = activeSavePromise.then(async () => {
    clearPlaygroundConfigLocal();
    await clearPlaygroundFilesCache();
  });
  await activeSavePromise;
  configSaveFailed.value = false;
  await engine?.dispose?.();
  engine = null;
  isRunning.value = false;
  isPaused.value = true;
  runtimeError.value = '';
  robotFiles.value = new Map();
  sceneMeshFiles.value = new Map();
  onnxFilesByPolicyId.value = new Map();
  onnxInfoByPolicyId.value = new Map();
  robotAnalysis.value = null;
  entryCandidates.value = [];
  Object.assign(config, createDefaultPlaygroundConfig());
  cacheReport.value = null;
  configStatusMessage.value = 'Workspace and local cache cleared.';
}

async function fetchBinary(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function linkPoliciesFromOnnxMap(onnxByName) {
  const nextBytes = new Map();
  const nextInfo = new Map();
  for (const pol of config.policies) {
    const fileName = pol.onnxFileName || '';
    const baseName = fileName.split('/').pop();
    const bytes = onnxByName.get(fileName) ?? (baseName ? onnxByName.get(baseName) : null);
    if (bytes) {
      nextBytes.set(pol.id, bytes);
      nextInfo.set(pol.id, inspectOnnxBytes(bytes));
    }
  }
  onnxFilesByPolicyId.value = nextBytes;
  onnxInfoByPolicyId.value = nextInfo;
}

async function loadG1BaseRobotFiles() {
  const [urdfText, filesListText] = await Promise.all([
    fetch('./examples/playground/g1_29dof_rev_1_0.urdf').then((r) => r.text()),
    fetch('./examples/scenes/files.json').then((r) => r.text())
  ]);
  const allSceneFiles = JSON.parse(filesListText);
  const g1Meshes = allSceneFiles.filter((f) => f.startsWith('g1_amp/assets/'));
  const nextRobotFiles = new Map();
  nextRobotFiles.set('g1_29dof_rev_1_0.urdf', new TextEncoder().encode(urdfText));

  await Promise.all(g1Meshes.map(async (rel) => {
    const meshName = rel.slice('g1_amp/assets/'.length);
    const bytes = await fetchBinary(`./examples/scenes/${rel}`);
    nextRobotFiles.set(`meshes/${meshName}`, bytes);
  }));
  return nextRobotFiles;
}

async function loadZipExampleBundle(zipUrl, configUrl, entryPath) {
  const [zipBytes, cfgText] = await Promise.all([
    fetchBinary(zipUrl),
    fetch(configUrl).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch ${configUrl}: ${r.status}`);
      return r.text();
    })
  ]);
  const entries = await unpackZipBytes(zipBytes);
  const nextRobotFiles = new Map();
  const onnxByName = new Map();
  for (const entry of entries) {
    if (entry.ext === 'onnx') {
      onnxByName.set(entry.path, entry.bytes);
      onnxByName.set(entry.name, entry.bytes);
    } else {
      nextRobotFiles.set(entry.path, entry.bytes);
    }
  }
  robotFiles.value = nextRobotFiles;
  sceneMeshFiles.value = new Map();
  analyzeUploadedRobot(entryPath, false);

  const imported = importPlaygroundConfig(cfgText, { robotJoints: robotAnalysis.value.joints });
  applyImportedConfigObject(imported);
  linkPoliciesFromOnnxMap(onnxByName);
  scheduleAutoSave(true);
  await startSimulation();
}

async function handleLoadBuiltinExample(which) {
  loadingExample.value = true;
  loadingExampleId.value = which;
  runtimeError.value = '';
  try {
    if (which === 'g1_urdf') {
      const [nextRobotFiles, cfgText, onnxBytes] = await Promise.all([
        loadG1BaseRobotFiles(),
        fetch('./examples/playground/g1_amp_urdf.playground.json').then((r) => r.text()),
        fetchBinary('./examples/checkpoints/g1/walk_run_getup/model_60000.onnx')
      ]);
      robotFiles.value = nextRobotFiles;
      sceneMeshFiles.value = new Map();
      analyzeUploadedRobot('g1_29dof_rev_1_0.urdf', false);

      const imported = importPlaygroundConfig(cfgText, { robotJoints: robotAnalysis.value.joints });
      applyImportedConfigObject(imported);
      linkPoliciesFromOnnxMap(new Map([['model_60000.onnx', onnxBytes]]));
      scheduleAutoSave(true);
      await startSimulation();
    } else if (which === 'g1_isaaclab') {
      const [nextRobotFiles, cfgText, isaacOnnx, ampOnnx] = await Promise.all([
        loadG1BaseRobotFiles(),
        fetch('./examples/playground/unitree_g1_isaaclab_velocity.playground.json').then((r) => r.text()),
        fetchBinary('./examples/playground/unitree_g1_isaaclab_policy.onnx'),
        fetchBinary('./examples/checkpoints/g1/walk_run_getup/model_60000.onnx')
      ]);
      robotFiles.value = nextRobotFiles;
      sceneMeshFiles.value = new Map();
      analyzeUploadedRobot('g1_29dof_rev_1_0.urdf', false);

      const imported = importPlaygroundConfig(cfgText, { robotJoints: robotAnalysis.value.joints });
      applyImportedConfigObject(imported);
      linkPoliciesFromOnnxMap(new Map([
        ['policy.onnx', isaacOnnx],
        ['model_60000.onnx', ampOnnx]
      ]));
      scheduleAutoSave(true);
      await startSimulation();
    } else if (which === 'berkeley_biped') {
      await loadZipExampleBundle(
        './examples/playground/berkeley_humanoid_lite_biped.zip',
        './examples/playground/berkeley_humanoid_lite_biped.playground.json',
        'urdf/berkeley_humanoid_lite_biped.urdf'
      );
    } else if (which === 'go2_backflip') {
      await loadZipExampleBundle(
        './examples/playground/unitree_go2_backflip.zip',
        './examples/playground/unitree_go2_backflip.playground.json',
        'go2_isaac.xml'
      );
    } else if (which === 'microduck') {
      const [filesListText, cfgText, walkOnnx, standOnnx] = await Promise.all([
        fetch('./examples/scenes/files.json').then((r) => r.text()),
        fetch('./examples/playground/microduck_multipolicy.playground.json').then((r) => r.text()),
        fetchBinary('./examples/checkpoints/microduck/alpha_walking.onnx'),
        fetchBinary('./examples/checkpoints/microduck/alpha_stand.onnx')
      ]);
      const allSceneFiles = JSON.parse(filesListText);
      const duckFiles = allSceneFiles.filter((f) => f.startsWith('microduck/'));
      const nextRobotFiles = new Map();
      await Promise.all(duckFiles.map(async (rel) => {
        const sub = rel.slice('microduck/'.length);
        nextRobotFiles.set(sub, await fetchBinary(`./examples/scenes/${rel}`));
      }));
      robotFiles.value = nextRobotFiles;
      sceneMeshFiles.value = new Map();
      analyzeUploadedRobot('scene.xml', false);

      const imported = importPlaygroundConfig(cfgText, { robotJoints: robotAnalysis.value.joints });
      applyImportedConfigObject(imported);
      linkPoliciesFromOnnxMap(new Map([
        ['alpha_walking.onnx', walkOnnx],
        ['alpha_stand.onnx', standOnnx]
      ]));
      scheduleAutoSave(true);
      await startSimulation();
    }
  } catch (err) {
    runtimeError.value = `Failed to load built-in example: ${err?.message || String(err)}`;
  } finally {
    loadingExample.value = false;
    loadingExampleId.value = null;
  }
}

function openGuide(startStep = 0) {
  const clamped = Math.max(0, Math.min(startStep, PLAYGROUND_GUIDE_STEPS.length - 1));
  guideStepIndex.value = clamped;
  isDrawerCollapsed.value = false;
  const step = PLAYGROUND_GUIDE_STEPS[clamped];
  if (step?.tab) {
    activeTab.value = step.tab;
  }
  guideOpen.value = true;
}

function handleGuideDismiss() {
  guideOpen.value = false;
  markPlaygroundGuideSeen();
}

watch(guideStepIndex, (idx) => {
  if (!guideOpen.value) return;
  isDrawerCollapsed.value = false;
  const step = PLAYGROUND_GUIDE_STEPS[idx];
  if (step?.tab) {
    activeTab.value = step.tab;
  }
});

function handleKeyDown(e) {
  if (!keyboardEnabled.value || !isRunning.value) return;
  if (!canUseSimulationShortcut(e)) return;

  const key = e.key.toLowerCase();
  if (key === ' ') {
    e.preventDefault();
    if (!e.repeat) triggerPhase();
    return;
  }
  if (['w', 's', 'a', 'd', 'q', 'e'].includes(key)) {
    keysHeld.add(key);
    recomputeKeyboardVelocity();
  }
}

function handleKeyUp(e) {
  const key = e.key.toLowerCase();
  if (keysHeld.delete(key)) {
    recomputeKeyboardVelocity();
  }
}

function recomputeKeyboardVelocity() {
  const vx = (keysHeld.has('w') ? 0.6 : 0) + (keysHeld.has('s') ? -0.4 : 0);
  const vy = (keysHeld.has('a') ? 0.4 : 0) + (keysHeld.has('d') ? -0.4 : 0);
  const yaw = (keysHeld.has('q') ? 0.8 : 0) + (keysHeld.has('e') ? -0.8 : 0);
  updateCommands({ vx, vy, yawRate: yaw });
}

watch(() => props.visualTheme, (theme) => {
  engine?.setVisualTheme(theme);
});

function syncAutoPhaseTimer() {
  clearInterval(autoPhaseTimer);
  autoPhaseTimer = null;
  const hidden = typeof document !== 'undefined' && document.hidden;
  if (config.sim.autoRepeatPhase && !hidden) {
    autoPhaseTimer = setInterval(() => {
      if (isRunning.value && !isPaused.value) {
        triggerPhase();
      }
    }, 3500);
  }
}

function syncTelemetryTimer() {
  clearInterval(telemetryTimer);
  telemetryTimer = null;
  const hidden = typeof document !== 'undefined' && document.hidden;
  if (hidden) {
    return;
  }
  telemetryTimer = setInterval(() => {
    if (engine) {
      const snap = engine.getTelemetrySnapshot();
      Object.assign(telemetry, snap);
    }
  }, 150);
}

function releaseKeyboard() {
  if (!keysHeld.size) return;
  keysHeld.clear();
  recomputeKeyboardVelocity();
}

function handleVisibilityChange() {
  if (document.hidden) {
    releaseKeyboard();
    flushAutoSaveNow();
  }
  syncTelemetryTimer();
  syncAutoPhaseTimer();
}

watch(() => config.sim.autoRepeatPhase, () => {
  syncAutoPhaseTimer();
});

onMounted(async () => {
  document.addEventListener('keydown', handleKeyDown);
  document.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', releaseKeyboard);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  syncTelemetryTimer();
  syncAutoPhaseTimer();

  // Restore auto-saved config & cached IndexedDB assets
  const savedJson = loadPlaygroundConfigLocal();
  let imported;
  if (savedJson) {
    try {
      imported = importPlaygroundConfig(savedJson, {});
      assetRevision = imported.fileManifest?.assetRevision;
    } catch {
      // Do not attach orphan files to a corrupt configuration.
    }
  }
  const cachedRecords = imported ? await loadPlaygroundFilesCache(assetRevision) : [];
  if (disposed) return;
  if (cachedRecords.length > 0) {
    const restoredRobot = new Map();
    const restoredScene = new Map();
    const restoredOnnx = new Map();
    const restoredOnnxInfo = new Map();
    let usedBytes = 0;

    for (const rec of cachedRecords) {
      usedBytes += rec.size;
      if (rec.category === 'robot') {
        restoredRobot.set(rec.path, rec.bytes);
      } else if (rec.category === 'scene') {
        restoredScene.set(rec.path, rec.bytes);
      } else if (rec.category === 'policy') {
        const polId = rec.key.replace(/^policy:/, '');
        try {
          restoredOnnxInfo.set(polId, inspectOnnxBytes(rec.bytes));
          restoredOnnx.set(polId, rec.bytes);
        } catch {
          // ignore corrupt cached onnx
        }
      }
    }
    if (restoredRobot.size > 0) robotFiles.value = restoredRobot;
    if (restoredScene.size > 0) sceneMeshFiles.value = restoredScene;
    if (restoredOnnx.size > 0) {
      onnxFilesByPolicyId.value = restoredOnnx;
      onnxInfoByPolicyId.value = restoredOnnxInfo;
    }
    cacheReport.value = {
      supported: true,
      cachedKeys: cachedRecords.map((r) => ({ key: r.key, path: r.path, size: r.size })),
      skippedKeys: [],
      usedBytes
    };
  }

  if (imported) {
    applyImportedConfigObject(imported, 'restore');
    const manifest = imported.fileManifest ?? {};
    const missing = [
      ...(manifest.robotFiles ?? []).filter((name) => !robotFiles.value.has(name)),
      ...(manifest.sceneMeshFiles ?? []).filter((name) => !sceneMeshFiles.value.has(name)),
      ...config.policies.filter((pol) => pol.onnxFileName && !onnxFilesByPolicyId.value.has(pol.id))
        .map((pol) => pol.onnxFileName)
    ];
    cacheReport.value = { ...cacheReport.value, skippedKeys: missing.map((path) => ({ path })) };
  }

  if (robotFiles.value.size > 0) {
    analyzeUploadedRobot(config.robot.entryPath, true);
    await previewRobotInScene();
  }

  if (!hasSeenPlaygroundGuide()) {
    openGuide(0);
  }
});

onBeforeUnmount(async () => {
  clearInterval(telemetryTimer);
  telemetryTimer = null;
  clearInterval(autoPhaseTimer);
  autoPhaseTimer = null;
  disposed = true;
  flushAutoSaveNow();
  document.removeEventListener('keydown', handleKeyDown);
  document.removeEventListener('keyup', handleKeyUp);
  window.removeEventListener('blur', releaseKeyboard);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  await engine?.dispose?.();
  engine = null;
});

// Expose helpers for deterministic automated E2E testing & recording
defineExpose({
  getEngine: () => engine,
  getConfig: () => config,
  getTelemetry: () => telemetry,
  getValidation: () => validation.value,
  getWorkflowState: () => workflowState.value,
  startSimulation,
  togglePause,
  resetSimulation,
  triggerPhase,
  switchLivePolicy,
  addObstacle,
  updateCommands,
  openGuide,
  isGuideOpen: () => guideOpen.value,
  waitForAutoSave
});
</script>

<style scoped>
.pg-root {
  position: relative;
  width: 100%;
  height: calc(100dvh - var(--header-h, 56px));
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
}

.pg-canvas {
  width: 100%;
  height: 100%;
}

.pg-canvas :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}

.pg-hud {
  position: absolute;
  top: 16px;
  left: 16px;
  z-index: var(--z-panel);
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: min(560px, calc(100vw - 32px));
  padding: 12px 14px;
  border-radius: var(--radius);
  background: var(--surface);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-md);
}

.pg-hud-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.pg-hud-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 0.8125rem;
  color: var(--text-muted);
}

.pg-hud-metrics strong {
  color: var(--text);
}

.pg-hud-label {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-muted);
}

.pg-status-chip {
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  border: 1px solid var(--border-strong);
}

.pg-status-running {
  background: rgba(56, 178, 108, 0.16);
  color: #5ee39a;
  border-color: rgba(56, 178, 108, 0.4);
}

.pg-status-ready {
  background: rgba(122, 167, 238, 0.16);
  color: var(--accent);
  border-color: rgba(122, 167, 238, 0.4);
}

.pg-status-paused {
  background: rgba(235, 179, 58, 0.16);
  color: #f3c663;
}

.pg-status-error {
  background: rgba(239, 95, 95, 0.18);
  color: #ff8c8c;
}

.pg-cache-warning {
  max-height: 25vh;
  overflow: auto;
  overflow-wrap: anywhere;
}

.pg-runtime-toast {
  position: absolute;
  bottom: 16px;
  left: 16px;
  z-index: var(--z-alerts);
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(520px, calc(100vw - 32px));
  padding: 10px 14px;
  border-radius: 12px;
  background: rgba(180, 42, 42, 0.94);
  color: #ffffff;
  font-size: 0.875rem;
  box-shadow: var(--shadow-md);
}

.pg-drawer {
  position: absolute;
  top: 16px;
  right: 16px;
  bottom: 16px;
  width: min(508px, calc(100vw - 32px));
  z-index: var(--z-panel);
  display: flex;
  flex-direction: column;
  border-radius: var(--radius);
  background: var(--surface);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-md);
  overflow: hidden;
}

.pg-drawer.collapsed {
  bottom: auto;
  width: auto;
}

.pg-drawer-header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
}

.pg-drawer-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.pg-drawer-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
}

.pg-setup-progress {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  border: 1px solid var(--border-strong);
  background: var(--bg-alt);
  color: var(--accent);
  white-space: nowrap;
}

.pg-setup-progress.is-ready,
.pg-setup-progress.is-running {
  border-color: rgba(56, 178, 108, 0.45);
  background: rgba(56, 178, 108, 0.14);
  color: #4bd184;
}

.pg-tablist {
  display: flex;
  flex-shrink: 0;
  gap: 3px;
  padding: 8px 8px 6px;
  border-bottom: 1px solid var(--border);
  overflow-x: auto;
  scroll-snap-type: inline proximity;
  scrollbar-width: thin;
}

.pg-tab-btn {
  position: relative;
  flex: none;
  scroll-snap-align: start;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 36px;
  padding: 6px 7px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.pg-tab-btn:hover {
  background: var(--bg-alt);
  color: var(--text);
}

.pg-tab-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.pg-tab-btn[aria-selected="true"] {
  background: var(--surface-strong);
  color: var(--accent);
}

.pg-tab-btn[aria-selected="true"]::after {
  content: '';
  position: absolute;
  inset: auto 6px 0;
  border-block-end: 3px solid var(--accent);
  border-radius: 2px;
}

.pg-step-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 19px;
  height: 19px;
  flex-shrink: 0;
  border-radius: 50%;
  font-size: 0.72rem;
  font-weight: 700;
  border: 1.5px solid var(--border-strong);
  color: var(--text-muted);
  background: var(--bg-alt);
}

.pg-step-num.is-optional {
  border-style: dashed;
}

.pg-step-num.is-done,
.pg-step-num.is-running,
.pg-step-num.is-ready {
  border-color: #38b26c;
  background: rgba(56, 178, 108, 0.16);
  color: #4bd184;
}

.pg-step-num.is-error {
  border-color: #eb5757;
  background: rgba(235, 87, 87, 0.16);
  color: #ff8c8c;
}

.pg-tab-btn[aria-selected="true"] .pg-step-num.is-todo,
.pg-tab-btn.is-recommended .pg-step-num.is-todo {
  border-color: var(--accent);
  color: var(--accent);
  background: rgba(122, 167, 238, 0.16);
}

.pg-tab-check {
  font-size: 0.78rem;
  color: #4bd184;
  flex-shrink: 0;
}

.pg-tab-dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: 999px;
  background: #d9534f;
  color: #ffffff;
  font-size: 0.6875rem;
}

.pg-hud-next-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(122, 167, 238, 0.45);
  background: rgba(122, 167, 238, 0.14);
  color: var(--accent);
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}

.pg-hud-next-btn.is-ready {
  border-color: rgba(56, 178, 108, 0.5);
  background: rgba(56, 178, 108, 0.16);
  color: #4bd184;
}

.pg-hud-next-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.pg-empty-roadmap {
  display: none;
}

@media (min-width: 960px) {
  .pg-empty-roadmap {
    position: absolute;
    left: 20px;
    bottom: 24px;
    width: min(500px, calc(100vw - 556px));
    z-index: calc(var(--z-panel) - 1);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
    border-radius: var(--radius);
    background: var(--surface);
    -webkit-backdrop-filter: blur(12px);
    backdrop-filter: blur(12px);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-md);
  }
}

.pg-roadmap-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pg-roadmap-title {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
}

.pg-roadmap-subtitle {
  margin: 0;
  font-size: 0.78rem;
  color: var(--text-muted);
  line-height: 1.4;
}

.pg-roadmap-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.pg-roadmap-card-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 52px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--bg-alt);
  color: var(--text);
  text-align: left;
  cursor: pointer;
}

.pg-roadmap-item.is-active .pg-roadmap-card-btn {
  border-color: var(--accent);
  background: rgba(122, 167, 238, 0.1);
}

.pg-roadmap-card-btn:hover {
  border-color: var(--accent);
}

.pg-roadmap-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  border-radius: 50%;
  font-size: 0.78rem;
  font-weight: 700;
  border: 1.5px solid var(--accent);
  color: var(--accent);
  background: rgba(122, 167, 238, 0.14);
}

.pg-roadmap-num.is-optional {
  border-style: dashed;
  border-color: var(--text-muted);
  color: var(--text-muted);
  background: transparent;
}

.pg-roadmap-num.is-done,
.pg-roadmap-num.is-ready,
.pg-roadmap-num.is-running {
  border-color: #38b26c;
  color: #4bd184;
  background: rgba(56, 178, 108, 0.16);
}

.pg-roadmap-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.pg-roadmap-step-name {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 0.8rem;
  font-weight: 600;
}

.pg-roadmap-req-tag {
  font-size: 0.68rem;
  font-weight: 500;
  color: var(--text-muted);
}

.pg-roadmap-step-desc {
  font-size: 0.72rem;
  color: var(--text-muted);
  line-height: 1.25;
}

.pg-roadmap-arrow {
  color: var(--text-muted);
  flex-shrink: 0;
}

.pg-roadmap-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.visually-hidden {
  position: absolute !important;
  clip-path: inset(50%) !important;
  overflow: hidden !important;
  width: 1px !important;
  height: 1px !important;
  margin: -1px !important;
  padding: 0 !important;
  border: 0 !important;
  white-space: nowrap !important;
}

.pg-drawer-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 14px 16px 20px;
}

/* Shared child tab styles using :deep so subcomponents inherit cleanly */
.pg-drawer-body :deep(.pg-tab-stack) {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pg-drawer-body :deep(.pg-privacy-pill) {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: rgba(122, 167, 238, 0.12);
  border: 1px solid rgba(122, 167, 238, 0.28);
  font-size: 0.8125rem;
  font-weight: 500;
}

.pg-drawer-body :deep(.pg-fieldset) {
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  padding: 12px;
  margin: 0;
  min-width: 0;
}

.pg-drawer-body :deep(.pg-legend) {
  padding: 0 6px;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--text);
}

.pg-drawer-body :deep(.pg-subheading) {
  margin: 0 0 8px;
  font-size: 0.875rem;
  font-weight: 600;
}

.pg-drawer-body :deep(.pg-field) {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.pg-drawer-body :deep(.pg-label) {
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--text-muted);
}

.pg-drawer-body :deep(.pg-input),
.pg-drawer-body :deep(.pg-select) {
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--bg);
  color: var(--text);
  font-size: 0.875rem;
  box-sizing: border-box;
}

.pg-drawer-body :deep(.pg-color-input) {
  padding: 3px;
  cursor: pointer;
}

.pg-drawer-body :deep(.pg-slider) {
  width: 100%;
  accent-color: var(--accent);
}

.pg-drawer-body :deep(.pg-check-row) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  font-size: 0.8125rem;
}

.pg-drawer-body :deep(.pg-check-row input) {
  width: 16px;
  height: 16px;
  accent-color: var(--accent);
  flex-shrink: 0;
}

.pg-btn,
.pg-drawer-body :deep(.pg-btn),
.pg-hud :deep(.pg-btn) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  min-height: 36px;
  padding: 6px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--surface-strong);
  color: var(--text);
  font-size: 0.8125rem;
  font-weight: 600;
  line-height: 1.25;
  text-align: center;
  cursor: pointer;
}

.pg-btn:disabled,
.pg-drawer-body :deep(.pg-btn:disabled) {
  opacity: 0.45;
  cursor: not-allowed;
}

.pg-btn-sm,
.pg-drawer-body :deep(.pg-btn-sm) {
  min-height: 30px;
  padding: 4px 10px;
  font-size: 0.75rem;
}

.pg-btn-primary,
.pg-hud :deep(.pg-btn-primary),
.pg-drawer-body :deep(.pg-btn-primary) {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
}

@media (hover: hover) {
  .pg-btn-primary:enabled:hover,
  .pg-drawer-body :deep(.pg-btn-primary:enabled:hover) {
    background: var(--accent-hover);
    border-color: var(--accent-hover);
  }
}

.pg-drawer-body :deep(.pg-btn-danger) {
  border-color: rgba(235, 92, 92, 0.55);
  color: #ff8e8e;
}

.pg-chip-btn,
.pg-drawer-body :deep(.pg-chip-btn) {
  min-height: 28px;
  padding: 3px 10px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--bg-alt);
  color: var(--text-muted);
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
}

.pg-chip-btn.active,
.pg-drawer-body :deep(.pg-chip-btn.active) {
  background: rgba(122, 167, 238, 0.18);
  border-color: var(--accent);
  color: var(--accent);
}

.pg-drawer-body :deep(.pg-icon-btn),
.pg-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  min-height: 28px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--bg-alt);
  color: var(--text);
  cursor: pointer;
}

.pg-drawer-body :deep(.pg-link-btn) {
  background: none;
  border: 0;
  color: var(--accent);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.pg-drawer-body :deep(.pg-btn-grid) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 8px;
}

.pg-drawer-body :deep(.pg-btn-row) {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.pg-drawer-body :deep(.pg-grid-2) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.pg-drawer-body :deep(.pg-grid-3) {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.pg-drawer-body :deep(.pg-grid-4) {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.pg-drawer-body :deep(.pg-vec3) {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.pg-drawer-body :deep(.pg-hint) {
  margin: 6px 0 0;
  font-size: 0.8125rem;
  color: var(--text-muted);
  line-height: 1.4;
}

.pg-drawer-body :deep(.pg-meta-line) {
  margin-top: 6px;
  font-size: 0.75rem;
  color: var(--text-muted);
}

.pg-mono,
.pg-drawer-body :deep(.pg-mono) {
  font-family: var(--font-mono);
}

.pg-drawer-body :deep(.pg-alert) {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 0.8125rem;
  line-height: 1.35;
  border: 1px solid var(--border-strong);
}

.pg-drawer-body :deep(.pg-alert-row) {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.pg-drawer-body :deep(.pg-alert-error) {
  background: rgba(235, 87, 87, 0.14);
  border-color: rgba(235, 87, 87, 0.4);
}

.pg-drawer-body :deep(.pg-alert-warning) {
  background: rgba(235, 179, 58, 0.14);
  border-color: rgba(235, 179, 58, 0.4);
}

.pg-drawer-body :deep(.pg-alert-info) {
  background: rgba(122, 167, 238, 0.12);
  border-color: rgba(122, 167, 238, 0.35);
}

.pg-drawer-body :deep(.pg-dim-badge) {
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 0.8125rem;
  font-weight: 600;
}

.pg-drawer-body :deep(.pg-dim-ok) {
  background: rgba(56, 178, 108, 0.14);
  color: #5ee39a;
}

.pg-drawer-body :deep(.pg-dim-err) {
  background: rgba(235, 87, 87, 0.16);
  color: #ff9494;
}

.pg-drawer-body :deep(.pg-policy-tabs),
.pg-drawer-body :deep(.pg-policy-header-actions),
.pg-drawer-body :deep(.pg-term-add),
.pg-drawer-body :deep(.pg-cmd-row) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.pg-drawer-body :deep(.pg-cmd-row) {
  justify-content: space-between;
}

.pg-drawer-body :deep(.pg-cmd-num) {
  width: 84px;
}

.pg-drawer-body :deep(.pg-obs-list),
.pg-drawer-body :deep(.pg-obs-items),
.pg-drawer-body :deep(.pg-policy-switch-list),
.pg-drawer-body :deep(.pg-validation-list) {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pg-drawer-body :deep(.pg-obs-card) {
  padding: 10px;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--bg-alt);
}

.pg-drawer-body :deep(.pg-obs-card-head) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pg-drawer-body :deep(.pg-obs-title) {
  font-size: 0.8125rem;
  font-weight: 600;
}

.pg-drawer-body :deep(.pg-dim-tag) {
  margin-left: 6px;
  font-size: 0.75rem;
  color: var(--accent);
}

.pg-drawer-body :deep(.pg-obs-card-actions) {
  display: flex;
  gap: 4px;
}

.pg-drawer-body :deep(.pg-scene-item) {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-alt);
}

.pg-drawer-body :deep(.pg-scene-item.selected) {
  border-color: var(--accent);
}

.pg-drawer-body :deep(.pg-scene-item-select) {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  background: transparent;
  border: 0;
  color: var(--text);
  font-size: 0.8125rem;
  text-align: left;
  cursor: pointer;
}

.pg-drawer-body :deep(.pg-color-dot) {
  width: 12px;
  height: 12px;
  border-radius: 999px;
  flex-shrink: 0;
}

.pg-drawer-body :deep(.pg-badge-mini) {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--surface-strong);
  font-size: 0.6875rem;
  color: var(--text-muted);
}

.pg-drawer-body :deep(.pg-policy-switch-row) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--bg-alt);
}

.pg-drawer-body :deep(.pg-policy-switch-row.active) {
  border-color: var(--accent);
}

.pg-drawer-body :deep(.pg-policy-switch-info) {
  display: flex;
  flex-direction: column;
}

.pg-drawer-body :deep(.pg-policy-switch-name) {
  font-size: 0.8125rem;
  font-weight: 600;
}

.pg-drawer-body :deep(.pg-badge-active) {
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(56, 178, 108, 0.16);
  color: #5ee39a;
  font-size: 0.75rem;
  font-weight: 600;
}

.pg-drawer-body :deep(.pg-table-wrap) {
  max-block-size: min(300px, 46vh);
  overflow: auto;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
}

.pg-drawer-body :deep(.pg-index-table-wrap) {
  max-block-size: min(360px, 50vh);
}

.pg-drawer-body :deep(.pg-table) {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 0.75rem;
}

.pg-drawer-body :deep(.pg-table caption) {
  padding: 6px 8px;
  font-weight: 600;
  text-align: left;
  background: var(--bg-alt);
  border-bottom: 1px solid var(--border);
}

.pg-drawer-body :deep(.pg-table thead th) {
  position: sticky;
  inset-block-start: 0;
  z-index: 1;
  background: var(--surface-strong);
}

.pg-drawer-body :deep(.pg-table th),
.pg-drawer-body :deep(.pg-table td) {
  padding: 5px 6px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  white-space: nowrap;
}

.pg-drawer-body :deep(.pg-mode-switch) {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pg-drawer-body :deep(.pg-search-bar) {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pg-drawer-body :deep(.pg-search-bar i) {
  color: var(--text-muted);
  font-size: 0.875rem;
  flex-shrink: 0;
}

.pg-drawer-body :deep(.pg-idx-badge) {
  display: inline-block;
  padding: 2px 5px;
  border-radius: 4px;
  background: var(--bg-alt);
  border: 1px solid var(--border);
  font-size: 0.7rem;
  color: var(--accent);
}

.pg-drawer-body :deep(.pg-lag-tag) {
  margin-left: 4px;
  font-size: 0.65rem;
  color: var(--text-muted);
}

.pg-drawer-body :deep(.pg-row-actions) {
  display: flex;
  align-items: center;
  gap: 3px;
}

.pg-drawer-body :deep(.pg-icon-xs) {
  min-width: 22px;
  min-height: 22px;
  padding: 0;
  font-size: 0.7rem;
}

.pg-drawer-body :deep(.pg-select-cell),
.pg-drawer-body :deep(.pg-num-cell) {
  min-height: 28px;
  padding: 2px 4px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text);
  font-size: 0.75rem;
}

.pg-drawer-body :deep(.pg-num-cell) {
  width: 56px;
}

.pg-drawer-body :deep(.pg-num-xs) {
  width: 44px;
}

.pg-drawer-body :deep(.pg-index-table th),
.pg-drawer-body :deep(.pg-index-table td) {
  padding: 4px;
}

.pg-drawer-body :deep(.pg-index-table .fs-trigger) {
  min-width: 132px;
  max-width: 162px;
}

.pg-drawer-body :deep(.pg-mapping-table .fs-trigger) {
  min-width: 120px;
  max-width: 150px;
}

.pg-drawer-body :deep(.visually-hidden) {
  position: absolute;
  clip-path: inset(50%);
  overflow: hidden;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  white-space: nowrap;
}

/* Native <dialog> modal styling per modern-web-guidance */
.pg-drawer-body :deep(.pg-dialog) {
  width: min(440px, calc(100vw - 32px));
  max-width: calc(100vw - 32px);
  max-height: calc(100dvh - 32px);
  padding: 20px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface-strong);
  color: var(--text);
  box-shadow: var(--shadow-md);
}

.pg-drawer-body :deep(.pg-dialog:modal) {
  position: fixed;
  inset: 0;
  margin: auto;
  overscroll-behavior: contain;
}

.pg-drawer-body :deep(.pg-dialog::backdrop) {
  background: rgba(0, 0, 0, 0.55);
  overflow: hidden;
  overscroll-behavior: contain;
}

.pg-drawer-body :deep(.pg-dialog-title) {
  margin: 0 0 8px;
  font-size: 1.125rem;
  font-weight: 600;
}

.pg-drawer-body :deep(.pg-dialog-body) {
  margin: 0 0 16px;
  font-size: 0.875rem;
  color: var(--text-muted);
  line-height: 1.45;
}

.pg-drawer-body :deep(.pg-dialog-actions) {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.pg-drawer-body :deep(.pg-example-list) {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pg-drawer-body :deep(.pg-example-card) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-height: 48px;
  padding: 9px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-alt);
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.pg-drawer-body :deep(.pg-example-card:hover:not(:disabled)) {
  border-color: var(--accent);
  background: rgba(122, 167, 238, 0.1);
}

.pg-drawer-body :deep(.pg-example-card:disabled) {
  opacity: 0.55;
  cursor: not-allowed;
}

.pg-drawer-body :deep(.pg-example-card i) {
  font-size: 1.125rem;
  color: var(--accent);
  flex-shrink: 0;
}

.pg-drawer-body :deep(.pg-example-main) {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.pg-drawer-body :deep(.pg-example-title) {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--text);
  line-height: 1.25;
}

.pg-drawer-body :deep(.pg-example-meta) {
  font-size: 0.72rem;
  color: var(--text-muted);
  line-height: 1.3;
}

.pg-drawer-body :deep(.pg-badge-mini) {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--surface-strong);
  color: var(--accent);
  font-size: 0.75rem;
  font-weight: 600;
  flex-shrink: 0;
}

@media (max-width: 768px) {
  .pg-hud {
    top: 8px;
    left: max(8px, env(safe-area-inset-left, 0px));
    right: max(8px, env(safe-area-inset-right, 0px));
    max-width: none;
    padding: 8px 10px;
    gap: 6px;
  }

  .pg-hud-row {
    gap: 6px;
  }

  .pg-hud-metrics {
    gap: 8px;
    font-size: 0.75rem;
  }

  .pg-drawer {
    top: auto;
    left: max(8px, env(safe-area-inset-left, 0px));
    right: max(8px, env(safe-area-inset-right, 0px));
    bottom: calc(8px + env(safe-area-inset-bottom, 0px) + var(--vvp-offset-bottom, 0px));
    width: auto;
    max-height: min(48dvh, calc(100% - 140px));
  }

  .pg-drawer.collapsed {
    top: auto;
    bottom: calc(8px + env(safe-area-inset-bottom, 0px) + var(--vvp-offset-bottom, 0px));
    width: auto;
  }

  .pg-drawer-header {
    padding: 10px 12px;
  }

  .pg-drawer-body {
    padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  }

  .pg-runtime-toast {
    left: max(8px, env(safe-area-inset-left, 0px));
    right: max(8px, env(safe-area-inset-right, 0px));
    bottom: calc(8px + env(safe-area-inset-bottom, 0px) + var(--vvp-offset-bottom, 0px));
    max-width: none;
  }
}

@media (pointer: coarse) {
  .pg-root :deep(button[type="button"]),
  .pg-root :deep(.pg-btn),
  .pg-drawer-body :deep(.pg-check-row),
  .pg-drawer-body :deep(.pg-input),
  .pg-drawer-body :deep(.pg-select) {
    min-width: 44px;
    min-height: 44px;
  }

  .pg-drawer-body :deep(.pg-input),
  .pg-drawer-body :deep(.pg-select),
  .pg-drawer-body :deep(.pg-select-cell),
  .pg-drawer-body :deep(.pg-num-cell) {
    font-size: 16px;
  }
}

:global([data-theme="light"]) .pg-setup-progress.is-ready,
:global([data-theme="light"]) .pg-setup-progress.is-running,
:global([data-theme="light"]) .pg-step-num.is-done,
:global([data-theme="light"]) .pg-step-num.is-running,
:global([data-theme="light"]) .pg-step-num.is-ready,
:global([data-theme="light"]) .pg-tab-check,
:global([data-theme="light"]) .pg-hud-next-btn.is-ready,
:global([data-theme="light"]) .pg-roadmap-num.is-done,
:global([data-theme="light"]) .pg-roadmap-num.is-ready,
:global([data-theme="light"]) .pg-roadmap-num.is-running {
  color: #167943;
}

:global([data-theme="light"]) .pg-step-num.is-error {
  color: #b42323;
}
</style>
