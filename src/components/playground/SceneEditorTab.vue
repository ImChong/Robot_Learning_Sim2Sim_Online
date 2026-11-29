<template>
  <div class="pg-tab-stack">
    <fieldset class="pg-fieldset">
      <legend class="pg-legend">{{ t.sceneQuickAddLegend }}</legend>
      <div class="pg-btn-grid">
        <button
          v-for="kind in presetKinds"
          :key="kind"
          type="button"
          class="pg-btn pg-btn-sm"
          :data-test="`pg-add-obs-${kind}`"
          @click="$emit('add-obstacle', kind)"
        >
          <i class="ph ph-plus-circle" aria-hidden="true"></i>
          <span>{{ kindLabel(kind) }}</span>
        </button>
      </div>

      <div class="pg-btn-row mt-2">
        <button type="button" class="pg-btn" data-test="pg-upload-scene-mesh-btn" @click="meshInput?.click()">
          <i class="ph ph-cube" aria-hidden="true"></i>
          <span>{{ t.uploadSceneMeshBtn }}</span>
        </button>
        <button
          v-if="obstacles.length > 0"
          type="button"
          class="pg-btn pg-btn-danger"
          data-test="pg-clear-obstacles-btn"
          @click="$emit('clear-obstacles')"
        >
          {{ t.resetSceneBtn }}
        </button>
      </div>
      <input
        ref="meshInput"
        type="file"
        multiple
        accept=".stl,.obj,.msh"
        class="visually-hidden"
        data-test="pg-scene-mesh-input"
        @change="onMeshSelected"
      />
      <div v-if="sceneError" class="pg-alert pg-alert-error mt-2" role="alert">
        {{ sceneError }}
      </div>
    </fieldset>

    <fieldset class="pg-fieldset">
      <legend class="pg-legend">{{ t.obstacleListLegend }} ({{ obstacles.length }})</legend>
      <p v-if="obstacles.length === 0" class="pg-hint">{{ t.noObstaclesHint }}</p>
      <div v-else class="pg-obs-items">
        <div
          v-for="obs in obstacles"
          :key="obs.id"
          :class="['pg-scene-item', { selected: obs.id === selectedObstacleId }]"
          :data-test="`pg-scene-item-${obs.id}`"
        >
          <button
            type="button"
            class="pg-scene-item-select"
            @click="$emit('select-obstacle', obs.id)"
          >
            <span class="pg-color-dot" :style="{ background: obs.color }"></span>
            <span class="pg-scene-item-name">{{ obs.name }}</span>
            <span class="pg-badge-mini">{{ obs.collidable ? (obs.dynamic ? 'Dyn' : 'Static') : 'Visual' }}</span>
          </button>
          <button type="button" class="pg-icon-btn" :aria-label="t.duplicatePolicyBtn" @click="$emit('duplicate-obstacle', obs.id)">
            <i class="ph ph-copy" aria-hidden="true"></i>
          </button>
          <button type="button" class="pg-icon-btn pg-btn-danger" :aria-label="t.remove" @click="$emit('delete-obstacle', obs.id)">
            <i class="ph ph-trash" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    </fieldset>

    <fieldset v-if="selectedObstacle" class="pg-fieldset">
      <legend class="pg-legend">{{ t.selectedObstacleLegend }}</legend>
      <div class="pg-grid-2">
        <div class="pg-field">
          <label class="pg-label" for="obs-name">{{ t.obsNameLabel }}</label>
          <input
            id="obs-name"
            type="text"
            class="pg-input"
            :value="selectedObstacle.name"
            @change="patchObs({ name: $event.target.value })"
          />
        </div>
        <div class="pg-field">
          <label class="pg-label" for="obs-color">{{ t.obsColorLabel }}</label>
          <input
            id="obs-color"
            type="color"
            class="pg-input pg-color-input"
            :value="selectedObstacle.color"
            @input="patchObs({ color: $event.target.value })"
          />
        </div>
      </div>

      <div class="pg-field mt-2">
        <label class="pg-label" for="obs-pos-x">{{ t.obsPositionLabel }}</label>
        <div class="pg-vec3">
          <input id="obs-pos-x" type="number" step="0.05" class="pg-input" :value="selectedObstacle.position[0]" @change="updateVec('position', 0, $event.target.value)" />
          <input type="number" step="0.05" class="pg-input" aria-label="Pos Y" :value="selectedObstacle.position[1]" @change="updateVec('position', 1, $event.target.value)" />
          <input type="number" step="0.05" class="pg-input" aria-label="Pos Z" :value="selectedObstacle.position[2]" @change="updateVec('position', 2, $event.target.value)" />
        </div>
      </div>

      <div class="pg-field mt-2">
        <label class="pg-label" for="obs-rot-x">{{ t.obsRotationLabel }}</label>
        <div class="pg-vec3">
          <input id="obs-rot-x" type="number" step="5" class="pg-input" :value="selectedObstacle.rotationDeg[0]" @change="updateVec('rotationDeg', 0, $event.target.value)" />
          <input type="number" step="5" class="pg-input" aria-label="Rot P" :value="selectedObstacle.rotationDeg[1]" @change="updateVec('rotationDeg', 1, $event.target.value)" />
          <input type="number" step="5" class="pg-input" aria-label="Rot Y" :value="selectedObstacle.rotationDeg[2]" @change="updateVec('rotationDeg', 2, $event.target.value)" />
        </div>
      </div>

      <div v-if="selectedObstacle.kind !== 'mesh'" class="pg-field mt-2">
        <label class="pg-label" for="obs-size-x">{{ t.obsSizeLabel }}</label>
        <div class="pg-vec3">
          <input id="obs-size-x" type="number" step="0.02" min="0.02" class="pg-input" :value="selectedObstacle.size[0]" @change="updateVec('size', 0, $event.target.value, true)" />
          <input type="number" step="0.02" min="0.02" class="pg-input" aria-label="Size Y" :value="selectedObstacle.size[1]" @change="updateVec('size', 1, $event.target.value, true)" />
          <input type="number" step="0.02" min="0.02" class="pg-input" aria-label="Size Z" :value="selectedObstacle.size[2]" @change="updateVec('size', 2, $event.target.value, true)" />
        </div>
      </div>

      <template v-else>
        <div class="pg-field mt-2">
          <label class="pg-label" for="obs-scale-x">{{ t.obsMeshScaleLabel }}</label>
          <div class="pg-vec3">
            <input id="obs-scale-x" type="number" step="0.1" min="0.01" class="pg-input" :value="selectedObstacle.scale[0]" @change="updateVec('scale', 0, $event.target.value, true)" />
            <input type="number" step="0.1" min="0.01" class="pg-input" aria-label="Scale Y" :value="selectedObstacle.scale[1]" @change="updateVec('scale', 1, $event.target.value, true)" />
            <input type="number" step="0.1" min="0.01" class="pg-input" aria-label="Scale Z" :value="selectedObstacle.scale[2]" @change="updateVec('scale', 2, $event.target.value, true)" />
          </div>
        </div>
        <div class="pg-field mt-2">
          <label class="pg-label" for="obs-proxy">{{ t.obsProxyLabel }}</label>
          <select id="obs-proxy" class="pg-select" :value="selectedObstacle.collisionProxy" @change="patchObs({ collisionProxy: $event.target.value }, true)">
            <option value="box">{{ t.proxyBox }}</option>
            <option value="sphere">{{ t.proxySphere }}</option>
            <option value="mesh">{{ t.proxyMesh }}</option>
          </select>
        </div>
      </template>

      <div class="pg-check-row mt-2">
        <input
          id="obs-collidable"
          type="checkbox"
          :checked="selectedObstacle.collidable"
          data-test="pg-obs-collidable-checkbox"
          @change="patchObs({ collidable: $event.target.checked }, true)"
        />
        <label for="obs-collidable">{{ t.obsCollidableLabel }}</label>
      </div>
      <div class="pg-check-row">
        <input
          id="obs-dynamic"
          type="checkbox"
          :checked="selectedObstacle.dynamic"
          data-test="pg-obs-dynamic-checkbox"
          @change="patchObs({ dynamic: $event.target.checked }, true)"
        />
        <label for="obs-dynamic">{{ t.obsDynamicLabel }}</label>
      </div>

      <div class="pg-grid-2 mt-2">
        <div v-if="selectedObstacle.dynamic" class="pg-field">
          <label class="pg-label" for="obs-mass">{{ t.obsMassLabel }}</label>
          <input id="obs-mass" type="number" step="0.2" min="0.05" class="pg-input" :value="selectedObstacle.mass" @change="patchObs({ mass: Math.max(0.05, Number($event.target.value) || 1) }, true)" />
        </div>
        <div class="pg-field">
          <label class="pg-label" for="obs-opacity">{{ t.obsOpacityLabel }}</label>
          <input id="obs-opacity" type="number" step="0.1" min="0.1" max="1" class="pg-input" :value="selectedObstacle.opacity" @change="patchObs({ opacity: Number($event.target.value) || 1 }, true)" />
        </div>
      </div>

      <div v-if="selectedObstacle.collidable" class="pg-grid-2 mt-2">
        <div class="pg-field">
          <label class="pg-label" for="obs-fric">{{ t.obsFrictionLabel }}</label>
          <input
            id="obs-fric"
            type="text"
            class="pg-input pg-mono"
            :value="selectedObstacle.friction.join(', ')"
            @change="updateFriction($event.target.value)"
          />
        </div>
        <div class="pg-field">
          <label class="pg-label" for="obs-condim">{{ t.obsCondimLabel }}</label>
          <select id="obs-condim" class="pg-select" :value="selectedObstacle.condim" @change="patchObs({ condim: Number($event.target.value) }, true)">
            <option :value="1">1 (frictionless)</option>
            <option :value="3">3 (pyramidal)</option>
            <option :value="4">4 (torsional)</option>
            <option :value="6">6 (elliptic)</option>
          </select>
        </div>
      </div>
    </fieldset>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { OBSTACLE_KIND_LABELS } from '@/simulation/customPlayground/sceneComposer.js';

const props = defineProps({
  t: { type: Object, required: true },
  language: { type: String, default: 'en' },
  obstacles: { type: Array, required: true },
  selectedObstacleId: { type: String, default: null },
  sceneError: { type: String, default: '' }
});

const emit = defineEmits([
  'add-obstacle',
  'upload-scene-meshes',
  'select-obstacle',
  'update-obstacle',
  'duplicate-obstacle',
  'delete-obstacle',
  'clear-obstacles'
]);

const meshInput = ref(null);
const presetKinds = ['box', 'sphere', 'cylinder', 'capsule', 'ramp', 'stairs', 'hurdle'];

const selectedObstacle = computed(() => (
  props.obstacles.find((o) => o.id === props.selectedObstacleId) ?? null
));

function kindLabel(kind) {
  return OBSTACLE_KIND_LABELS[kind]?.[props.language === 'zh' ? 'zh' : 'en'] ?? kind;
}

function patchObs(patch, structural = false) {
  if (!selectedObstacle.value) return;
  emit('update-obstacle', {
    obstacle: { ...selectedObstacle.value, ...patch },
    structural
  });
}

function updateVec(field, idx, raw, structural = false) {
  if (!selectedObstacle.value) return;
  const arr = [...selectedObstacle.value[field]];
  const parsed = Number(raw);
  arr[idx] = Number.isFinite(parsed) ? parsed : arr[idx];
  patchObs({ [field]: arr }, structural);
}

function updateFriction(raw) {
  const parts = String(raw ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter(Number.isFinite);
  if (parts.length >= 1) {
    patchObs({
      friction: [parts[0], parts[1] ?? 0.005, parts[2] ?? 0.0001]
    }, true);
  }
}

function onMeshSelected(e) {
  const files = Array.from(e.target.files || []);
  if (files.length > 0) emit('upload-scene-meshes', files);
  e.target.value = '';
}
</script>
