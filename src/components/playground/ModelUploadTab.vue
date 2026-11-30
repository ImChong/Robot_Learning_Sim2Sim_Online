<template>
  <div class="pg-tab-stack">
    <div class="pg-privacy-pill" role="status">
      <i class="ph ph-shield-check" aria-hidden="true"></i>
      <span>{{ t.localOnlyBadge }}</span>
    </div>

    <fieldset id="pg-model-upload" class="pg-fieldset">
      <legend class="pg-legend">{{ t.uploadSectionLegend }}</legend>
      <div class="pg-btn-grid">
        <button type="button" class="pg-btn pg-btn-primary" data-test="pg-upload-files-btn" @click="filesInput?.click()">
          <i class="ph ph-files" aria-hidden="true"></i>
          <span>{{ t.uploadFilesBtn }}</span>
        </button>
        <button type="button" class="pg-btn" data-test="pg-upload-folder-btn" @click="folderInput?.click()">
          <i class="ph ph-folder-open" aria-hidden="true"></i>
          <span>{{ t.uploadFolderBtn }}</span>
        </button>
        <button type="button" class="pg-btn" data-test="pg-upload-zip-btn" @click="zipInput?.click()">
          <i class="ph ph-file-archive" aria-hidden="true"></i>
          <span>{{ t.uploadZipBtn }}</span>
        </button>
      </div>
      <input
        ref="filesInput"
        type="file"
        multiple
        accept=".urdf,.xml,.stl,.obj,.msh,.png,.dae,.glb,.gltf"
        class="visually-hidden"
        data-test="pg-robot-files-input"
        @change="onFilesSelected"
      />
      <input
        ref="folderInput"
        type="file"
        webkitdirectory
        directory
        multiple
        class="visually-hidden"
        data-test="pg-robot-folder-input"
        @change="onFilesSelected"
      />
      <input
        ref="zipInput"
        type="file"
        accept=".zip,application/zip"
        class="visually-hidden"
        data-test="pg-robot-zip-input"
        @change="onZipSelected"
      />

      <div v-if="robotFileStats.count > 0" class="pg-meta-line">
        {{ summaryText }}
      </div>
      <p v-else class="pg-hint">{{ t.noModelLoaded }}</p>
    </fieldset>

    <fieldset id="pg-model-examples" class="pg-fieldset" data-test="pg-builtin-examples-section">
      <legend class="pg-legend">{{ t.builtinExamplesLegend }}</legend>
      <p class="pg-hint mt-0 mb-2">{{ t.builtinExamplesHint }}</p>
      <div class="pg-example-list">
        <button
          v-for="item in verifiedExamples"
          :key="item.id"
          type="button"
          class="pg-example-card"
          :data-test="item.testId"
          :disabled="loadingExample"
          @click="$emit('load-builtin', item.id)"
        >
          <span class="pg-example-main">
            <span class="pg-example-title">{{ t[item.titleKey] }}</span>
            <span class="pg-example-meta">{{ t[item.metaKey] }}</span>
          </span>
          <span v-if="loadingExampleId === item.id" class="pg-badge-mini">...</span>
          <i v-else class="ph ph-play-circle" aria-hidden="true"></i>
        </button>
      </div>
      <div v-if="loadingExample" class="pg-meta-line" role="status">
        {{ t.loadingExampleText }}
      </div>
    </fieldset>

    <div v-if="entryCandidates.length > 0" class="pg-field">
      <label class="pg-label" for="pg-entry-select">{{ t.entryFileLabel }}</label>
      <select
        id="pg-entry-select"
        class="pg-select"
        :value="selectedEntry ?? ''"
        @change="$emit('select-entry', $event.target.value)"
      >
        <option v-for="cand in entryCandidates" :key="cand" :value="cand">{{ cand }}</option>
      </select>
    </div>

    <fieldset v-if="robotAnalysis" class="pg-fieldset">
      <legend class="pg-legend">{{ t.urdfOptionsLegend }}</legend>
      <div class="pg-check-row">
        <input
          id="pg-floating-base"
          type="checkbox"
          :checked="robotOptions.floatingBase"
          :disabled="robotAnalysis.format !== 'urdf'"
          @change="updateOption('floatingBase', $event.target.checked)"
        />
        <label for="pg-floating-base">{{ t.floatingBaseLabel }}</label>
      </div>
      <div class="pg-check-row">
        <input
          id="pg-self-collision"
          type="checkbox"
          :checked="robotOptions.enableSelfCollision"
          :disabled="robotAnalysis.format !== 'urdf'"
          @change="updateOption('enableSelfCollision', $event.target.checked)"
        />
        <label for="pg-self-collision">{{ t.selfCollisionLabel }}</label>
      </div>
      <div class="pg-check-row">
        <input
          id="pg-skip-unsupported"
          type="checkbox"
          :checked="robotOptions.skipUnsupportedMeshes"
          data-test="pg-skip-unsupported-checkbox"
          @change="updateOption('skipUnsupportedMeshes', $event.target.checked)"
        />
        <label for="pg-skip-unsupported">{{ t.skipUnsupportedLabel }}</label>
      </div>
      <div class="pg-field mt-2">
        <label class="pg-label" for="pg-root-x">{{ t.rootPosLabel }}</label>
        <div class="pg-vec3">
          <input
            id="pg-root-x"
            type="number"
            step="0.02"
            class="pg-input"
            :value="robotOptions.rootPos[0]"
            @change="updateRootPos(0, $event.target.value)"
          />
          <input
            type="number"
            step="0.02"
            class="pg-input"
            aria-label="Root Y"
            :value="robotOptions.rootPos[1]"
            @change="updateRootPos(1, $event.target.value)"
          />
          <input
            type="number"
            step="0.02"
            class="pg-input"
            aria-label="Root Z"
            :value="robotOptions.rootPos[2]"
            @change="updateRootPos(2, $event.target.value)"
          />
        </div>
      </div>
      <div class="pg-grid-2 mt-2">
        <div class="pg-field">
          <label class="pg-label" for="pg-armature">{{ t.armatureLabel }}</label>
          <input
            id="pg-armature"
            type="number"
            step="0.005"
            min="0"
            class="pg-input"
            :value="robotOptions.defaultArmature"
            @change="updateOption('defaultArmature', Number($event.target.value) || 0)"
          />
        </div>
        <div class="pg-field">
          <label class="pg-label" for="pg-damping">{{ t.dampingLabel }}</label>
          <input
            id="pg-damping"
            type="number"
            step="0.01"
            min="0"
            class="pg-input"
            :value="robotOptions.defaultDamping"
            @change="updateOption('defaultDamping', Number($event.target.value) || 0)"
          />
        </div>
      </div>
    </fieldset>

    <div v-if="diagnostics.length > 0" class="pg-section" role="status" aria-live="polite">
      <h3 class="pg-subheading">{{ t.diagnosticsHeading }}</h3>
      <div
        v-for="(diag, idx) in diagnostics"
        :key="idx"
        :class="['pg-alert', `pg-alert-${diag.severity}`]"
        :data-test="`pg-diag-${diag.code}`"
      >
        {{ diag.message }}
      </div>
    </div>

    <div v-if="robotAnalysis && robotAnalysis.joints.length > 0" class="pg-table-wrap">
      <table class="pg-table">
        <caption>{{ t.jointsTableCaption }} ({{ robotAnalysis.joints.length }})</caption>
        <thead>
          <tr>
            <th scope="col">{{ t.colIndex }}</th>
            <th scope="col">{{ t.colJointName }}</th>
            <th scope="col">{{ t.colType }}</th>
            <th scope="col">{{ t.colRange }}</th>
            <th scope="col">{{ t.colActuator }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="j in robotAnalysis.joints" :key="j.name">
            <td>{{ j.index }}</td>
            <td class="pg-mono">{{ j.name }}</td>
            <td>{{ j.type }}</td>
            <td class="pg-mono">{{ j.range ? `${j.range[0].toFixed(2)}..${j.range[1].toFixed(2)}` : '∞' }}</td>
            <td class="pg-mono">{{ j.actuatorName || 'auto' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';

const props = defineProps({
  t: { type: Object, required: true },
  robotAnalysis: { type: Object, default: null },
  robotOptions: { type: Object, required: true },
  entryCandidates: { type: Array, default: () => [] },
  selectedEntry: { type: String, default: null },
  robotFileStats: { type: Object, required: true },
  diagnostics: { type: Array, default: () => [] },
  loadingExample: { type: Boolean, default: false },
  loadingExampleId: { type: String, default: null }
});

const verifiedExamples = [
  {
    id: 'berkeley_biped',
    testId: 'pg-example-berkeley-biped',
    titleKey: 'loadExampleBerkeleyBiped',
    metaKey: 'loadExampleBerkeleyMeta'
  },
  {
    id: 'g1_isaaclab',
    testId: 'pg-example-g1-isaaclab',
    titleKey: 'loadExampleG1IsaacLab',
    metaKey: 'loadExampleG1IsaacLabMeta'
  },
  {
    id: 'go2_backflip',
    testId: 'pg-example-go2-backflip',
    titleKey: 'loadExampleGo2Backflip',
    metaKey: 'loadExampleGo2BackflipMeta'
  },
  {
    id: 'g1_urdf',
    testId: 'pg-example-g1-urdf',
    titleKey: 'loadExampleG1Urdf',
    metaKey: 'loadExampleG1UrdfMeta'
  },
  {
    id: 'microduck',
    testId: 'pg-example-microduck',
    titleKey: 'loadExampleMicroduck',
    metaKey: 'loadExampleMicroduckMeta'
  }
];

const emit = defineEmits([
  'upload-files',
  'upload-zip',
  'select-entry',
  'update-robot-options',
  'load-builtin'
]);

const filesInput = ref(null);
const folderInput = ref(null);
const zipInput = ref(null);

const summaryText = computed(() => {
  const mb = (props.robotFileStats.totalBytes / (1024 * 1024)).toFixed(2);
  return props.t.uploadedFilesSummary
    .replace('{count}', String(props.robotFileStats.count))
    .replace('{size}', `${mb} MB`);
});

function onFilesSelected(e) {
  const list = Array.from(e.target.files || []);
  if (list.length > 0) emit('upload-files', list);
  e.target.value = '';
}

function onZipSelected(e) {
  const file = e.target.files?.[0];
  if (file) emit('upload-zip', file);
  e.target.value = '';
}

function updateOption(key, value) {
  emit('update-robot-options', { ...props.robotOptions, [key]: value });
}

function updateRootPos(axisIdx, rawVal) {
  const next = [...(props.robotOptions.rootPos ?? [0, 0, 0])];
  const parsed = Number(rawVal);
  next[axisIdx] = Number.isFinite(parsed) ? parsed : 0;
  updateOption('rootPos', next);
}
</script>
