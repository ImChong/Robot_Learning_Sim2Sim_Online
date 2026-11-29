<template>
  <div class="pg-tab-stack">
    <fieldset class="pg-fieldset">
      <legend class="pg-legend">{{ t.exportImportLegend }}</legend>
      <div class="pg-btn-row">
        <button type="button" class="pg-btn pg-btn-primary" data-test="pg-export-config-btn" @click="$emit('export-config')">
          <i class="ph ph-download-simple" aria-hidden="true"></i>
          <span>{{ t.exportConfigBtn }}</span>
        </button>
        <button type="button" class="pg-btn" data-test="pg-import-config-btn" @click="importInput?.click()">
          <i class="ph ph-upload-simple" aria-hidden="true"></i>
          <span>{{ t.importConfigBtn }}</span>
        </button>
      </div>
      <input
        ref="importInput"
        type="file"
        accept=".json,.yaml,.yml"
        class="visually-hidden"
        data-test="pg-import-config-input"
        @change="onImportSelected"
      />
      <div v-if="statusMessage" class="pg-alert pg-alert-info mt-2" role="status">
        {{ statusMessage }}
      </div>
    </fieldset>

    <fieldset class="pg-fieldset">
      <legend class="pg-legend">{{ t.localCacheLegend }}</legend>
      <p class="pg-hint">{{ t.cacheQuotaHint }}</p>
      <div class="pg-meta-line mt-2">{{ cacheUsageText }}</div>
      <div v-if="cacheReport?.skippedKeys?.length" class="pg-alert pg-alert-warning mt-2">
        {{ cacheReport.skippedKeys.length }} large file(s) exceeded the 50 MB local cache cap and will need re-upload after reload:
        {{ cacheReport.skippedKeys.map((k) => k.path).join(', ') }}
      </div>
      <button
        type="button"
        class="pg-btn pg-btn-danger mt-2"
        data-test="pg-clear-cache-btn"
        @click="openConfirmModal"
      >
        <i class="ph ph-trash" aria-hidden="true"></i>
        <span>{{ t.clearCacheBtn }}</span>
      </button>
    </fieldset>

    <!-- Native modal dialog per modern-web-guidance (no role="dialog", aria-modal, or manual Esc trap) -->
    <dialog
      ref="confirmDialogRef"
      class="pg-dialog"
      aria-labelledby="pg-confirm-title"
      @close="onDialogClose"
    >
      <h1 id="pg-confirm-title" class="pg-dialog-title">{{ t.confirmResetTitle }}</h1>
      <p class="pg-dialog-body">{{ t.confirmResetBody }}</p>
      <form method="dialog" class="pg-dialog-actions">
        <button value="cancel" autofocus class="pg-btn">{{ t.confirmCancel }}</button>
        <button value="confirm" class="pg-btn pg-btn-danger" data-test="pg-confirm-clear-btn">{{ t.confirmProceed }}</button>
      </form>
    </dialog>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { MAX_CACHE_BYTES } from '@/simulation/customPlayground/storage.js';

const props = defineProps({
  t: { type: Object, required: true },
  cacheReport: { type: Object, default: null },
  statusMessage: { type: String, default: '' }
});

const emit = defineEmits(['export-config', 'import-config', 'clear-cache']);

const importInput = ref(null);
const confirmDialogRef = ref(null);

const cacheUsageText = computed(() => {
  const usedMb = ((props.cacheReport?.usedBytes ?? 0) / (1024 * 1024)).toFixed(2);
  const maxMb = (MAX_CACHE_BYTES / (1024 * 1024)).toFixed(0);
  const count = props.cacheReport?.cachedKeys?.length ?? 0;
  return props.t.cacheUsageLabel
    .replace('{used}', `${usedMb} MB`)
    .replace('{max}', `${maxMb} MB`)
    .replace('{count}', String(count));
});

function onImportSelected(e) {
  const file = e.target.files?.[0];
  if (file) emit('import-config', file);
  e.target.value = '';
}

function openConfirmModal() {
  confirmDialogRef.value?.showModal();
}

function onDialogClose() {
  const dialog = confirmDialogRef.value;
  if (!dialog) return;
  const val = dialog.returnValue;
  dialog.returnValue = '';
  if (val === 'confirm') {
    emit('clear-cache');
  }
}
</script>
