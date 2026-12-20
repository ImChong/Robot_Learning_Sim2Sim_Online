<template>
  <div class="pg-tab-stack">
    <fieldset class="pg-fieldset">
      <legend class="pg-legend">{{ t.policiesLegend }}</legend>
      <div class="pg-btn-row">
        <div
          v-if="policies.length"
          class="pg-policy-tabs"
          role="tablist"
          :aria-label="t.policiesLegend"
          @keydown="onPolicyKeydown"
        >
          <button
            v-for="(pol, index) in policies"
            :id="`pg-policy-choice-${index}`"
            :key="pol.id"
            type="button"
            role="tab"
            aria-controls="pg-policy-panel"
            :aria-selected="index === activeIndex"
            :tabindex="index === activeIndex ? 0 : -1"
            :class="['pg-chip-btn', { active: index === activeIndex }]"
            :data-test="`pg-policy-tab-${pol.id}`"
            @click="$emit('select-policy', pol.id)"
          >
            {{ pol.name || `${t.policyNameLabel} ${index + 1}` }}
          </button>
        </div>
        <button type="button" class="pg-btn pg-btn-sm" data-test="pg-add-policy-btn" @click="editPolicies('add-policy')">
          <i class="ph ph-plus" aria-hidden="true"></i>
          <span>{{ t.addPolicyBtn }}</span>
        </button>
      </div>
    </fieldset>

    <div
      v-if="activePolicy"
      id="pg-policy-panel"
      role="tabpanel"
      class="pg-tab-stack"
      :aria-labelledby="`pg-policy-choice-${activeIndex}`"
    >
      <div class="pg-policy-header-actions">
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
        <button type="button" class="pg-btn pg-btn-sm" @click="editPolicies('duplicate-policy')">
          {{ t.duplicatePolicyBtn }}
        </button>
        <button
          v-if="policies.length > 1"
          type="button"
          class="pg-btn pg-btn-sm pg-btn-danger"
          data-test="pg-delete-policy-btn"
          @click="editPolicies('delete-policy')"
        >
          {{ t.deletePolicyBtn }}
        </button>
      </div>

      <div class="pg-btn-row">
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
        hidden
        data-test="pg-onnx-file-input"
        @change="onOnnxSelected"
      />
      <input
        ref="metaInput"
        type="file"
        accept=".json,.yaml,.yml"
        hidden
        data-test="pg-policy-meta-input"
        @change="onMetaSelected"
      />

      <div v-if="activePolicy?.onnxFileName" class="pg-meta-line">
        ONNX: <span class="pg-mono">{{ activePolicy.onnxFileName }}</span>
      </div>
      <p v-else class="pg-hint">{{ t.onnxNotLoaded }}</p>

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

        <div class="pg-mode-switch mt-2">
          <button
            type="button"
            :class="['pg-chip-btn', { active: !isPerIndexInput }]"
            :aria-pressed="!isPerIndexInput ? 'true' : 'false'"
            data-test="pg-input-mode-obs-terms"
            @click="switchInputMode('obs_terms')"
          >
            {{ t.inputModeObsBlocksBtn }}
          </button>
          <button
            type="button"
            :class="['pg-chip-btn', { active: isPerIndexInput }]"
            :aria-pressed="isPerIndexInput ? 'true' : 'false'"
            data-test="pg-input-mode-per-index"
            @click="switchInputMode('per_index')"
          >
            {{ t.inputModePerIndexBtn }}
          </button>
        </div>

        <div class="pg-grid-2 mt-2">
          <div class="pg-field">
            <label class="pg-label" for="pg-global-hist">{{ t.globalHistoryLabel }}</label>
            <input
              id="pg-global-hist"
              type="number"
              min="1"
              max="32"
              class="pg-input"
              data-test="pg-input-global-stack"
              :value="activePolicy.globalHistoryLength"
              @change="patchPolicy({ globalHistoryLength: Math.max(1, parseInt($event.target.value, 10) || 1) })"
            />
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-global-layout">{{ t.inputStackLayoutLabel }}</label>
            <select
              id="pg-global-layout"
              class="pg-select"
              data-test="pg-input-stack-layout"
              :value="activePolicy.globalStackLayout || 'frame_major'"
              @change="patchPolicy({ globalStackLayout: $event.target.value })"
            >
              <option value="frame_major">{{ t.layoutFrameMajor }}</option>
              <option value="channel_major">{{ t.layoutChannelMajor }}</option>
            </select>
          </div>
        </div>

        <div class="pg-grid-2 mt-2">
          <div class="pg-field">
            <label class="pg-label" for="pg-global-order">{{ t.globalHistoryOrderLabel }}</label>
            <select
              id="pg-global-order"
              class="pg-select"
              data-test="pg-input-stack-order"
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

        <template v-if="!isPerIndexInput">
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
        </template>

        <template v-else>
          <div class="pg-btn-row mt-2">
            <button
              type="button"
              class="pg-btn pg-btn-sm"
              data-test="pg-sync-inputs-from-terms"
              @click="syncInputsFromObsBlocks"
            >
              {{ t.syncFromObsBlocksBtn }}
            </button>
            <button
              type="button"
              class="pg-btn pg-btn-sm"
              :disabled="!expectedOnnxInputDim"
              data-test="pg-fit-input-dim"
              @click="fitInputsToOnnxDim"
            >
              {{ t.fitOnnxInputDimBtn }}
            </button>
            <button
              type="button"
              class="pg-btn pg-btn-primary pg-btn-sm"
              data-test="pg-add-input-slot"
              @click="addInputIndexSlot"
            >
              {{ t.addInputIndexBtn }}
            </button>
          </div>

          <search class="pg-search-bar mt-2">
            <label for="pg-in-row-filter" class="visually-hidden">{{ t.filterInputRowsPlaceholder }}</label>
            <i class="ph ph-magnifying-glass" aria-hidden="true"></i>
            <input
              id="pg-in-row-filter"
              v-model="inputRowFilter"
              type="search"
              class="pg-input"
              :placeholder="t.filterInputRowsPlaceholder"
              data-test="pg-input-row-filter"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
            />
          </search>

          <div
            tabindex="0"
            role="region"
            aria-labelledby="pg-in-table-caption"
            class="pg-table-wrap pg-index-table-wrap mt-2"
          >
            <table class="pg-table pg-index-table">
              <caption id="pg-in-table-caption">
                {{ t.inputIndexTableCaption }} ({{ activePolicy.inputIndexMappings?.length ?? 0 }} → {{ totalObsDim }}D)
              </caption>
              <thead>
                <tr>
                  <th scope="col">{{ t.colOnnxIndex }}</th>
                  <th scope="col">{{ t.colSignalSource }}</th>
                  <th scope="col">{{ t.colIndexStack }}</th>
                  <th scope="col">{{ t.colIndexScale }}</th>
                  <th scope="col">{{ t.colActions }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in visibleInputRows" :key="row.slot.id">
                  <td class="pg-mono">
                    <span class="pg-idx-badge">{{ row.rangeText }}</span>
                    <span v-if="row.slot.historyLag > 0" class="pg-lag-tag">t-{{ row.slot.historyLag }}</span>
                  </td>
                  <td>
                    <FilterableSelect
                      :model-value="row.slot.source"
                      :options="inputSignalOptions"
                      :placeholder="t.filterSignalsPlaceholder"
                      :empty-text="t.noMatchingOptions"
                      :search-label="t.filterSignalsPlaceholder"
                      :aria-label="`Input signal ${row.origIdx}`"
                      :test-id="`pg-in-signal-select-${row.origIdx}`"
                      @update:model-value="onInputSignalSelected(row.origIdx, $event)"
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min="1"
                      max="32"
                      class="pg-num-cell pg-num-xs"
                      :aria-label="`Input stack ${row.origIdx}`"
                      :data-test="`pg-in-stack-${row.origIdx}`"
                      :value="row.slot.stackLength ?? 1"
                      @change="updateInputSlot(row.origIdx, { stackLength: Math.max(1, parseInt($event.target.value, 10) || 1) })"
                    />
                  </td>
                  <td>
                    <input
                      v-if="row.slot.source === 'constant'"
                      type="number"
                      step="0.1"
                      class="pg-num-cell pg-num-xs"
                      :aria-label="`Constant value ${row.origIdx}`"
                      :data-test="`pg-in-scale-${row.origIdx}`"
                      :value="row.slot.constValue ?? 0"
                      @change="updateInputSlot(row.origIdx, { constValue: Number($event.target.value) || 0 })"
                    />
                    <input
                      v-else
                      type="number"
                      step="0.05"
                      class="pg-num-cell pg-num-xs"
                      :aria-label="`Scale ${row.origIdx}`"
                      :data-test="`pg-in-scale-${row.origIdx}`"
                      :value="row.slot.scale ?? 1"
                      @change="updateInputSlot(row.origIdx, { scale: Number($event.target.value) ?? 1 })"
                    />
                  </td>
                  <td>
                    <div class="pg-row-actions">
                      <button
                        type="button"
                        class="pg-icon-btn pg-icon-xs"
                        :disabled="row.origIdx === 0"
                        :aria-label="t.moveUp"
                        @click="moveInputSlot(row.origIdx, -1)"
                      >
                        <i class="ph ph-arrow-up" aria-hidden="true"></i>
                      </button>
                      <button
                        type="button"
                        class="pg-icon-btn pg-icon-xs"
                        :disabled="row.origIdx >= (activePolicy.inputIndexMappings?.length ?? 1) - 1"
                        :aria-label="t.moveDown"
                        @click="moveInputSlot(row.origIdx, 1)"
                      >
                        <i class="ph ph-arrow-down" aria-hidden="true"></i>
                      </button>
                      <button
                        type="button"
                        class="pg-icon-btn pg-icon-xs pg-btn-danger"
                        :disabled="(activePolicy.inputIndexMappings?.length ?? 0) <= 1"
                        :aria-label="t.remove"
                        @click="removeInputSlot(row.origIdx)"
                      >
                        <i class="ph ph-trash" aria-hidden="true"></i>
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="hasHiddenInputRows" class="pg-btn-row mt-2">
            <button
              type="button"
              class="pg-btn pg-btn-sm"
              data-test="pg-in-show-all"
              @click="showAllInputRows = true"
            >
              {{ t.showAllRowsBtn.replace('{count}', String(filteredInputRows.length)) }}
            </button>
          </div>
        </template>
      </fieldset>

      <fieldset class="pg-fieldset">
        <legend class="pg-legend">{{ t.jointMappingLegend }}</legend>
        <div
          :class="['pg-dim-badge', outMatchesOnnx ? 'pg-dim-ok' : 'pg-dim-err']"
          role="status"
          data-test="pg-out-dim-badge"
        >
          {{ outDimBadgeText }}
        </div>
        <div class="pg-alert pg-alert-info mt-2">{{ t.actionModeBanner }}</div>
        <div class="pg-check-row mt-2">
          <input
            id="pg-mj-pos-act"
            type="checkbox"
            :checked="activePolicy.useMujocoPositionActuator"
            @change="patchPolicy({ useMujocoPositionActuator: $event.target.checked })"
          />
          <label for="pg-mj-pos-act">{{ t.useMujocoPosActuatorLabel }}</label>
        </div>

        <div class="pg-grid-3 mt-2">
          <div class="pg-field">
            <label class="pg-label" for="pg-out-stack-len">{{ t.outputStackLenLabel }}</label>
            <input
              id="pg-out-stack-len"
              type="number"
              min="1"
              max="32"
              class="pg-input"
              data-test="pg-output-stack-len"
              :value="activePolicy.outputStackLength ?? 1"
              @change="patchPolicy({ outputStackLength: Math.max(1, parseInt($event.target.value, 10) || 1) })"
            />
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-out-stack-layout">{{ t.outputStackLayoutLabel }}</label>
            <select
              id="pg-out-stack-layout"
              class="pg-select"
              data-test="pg-output-stack-layout"
              :value="activePolicy.outputStackLayout || 'frame_major'"
              @change="patchPolicy({ outputStackLayout: $event.target.value })"
            >
              <option value="frame_major">{{ t.layoutFrameMajor }}</option>
              <option value="channel_major">{{ t.layoutChannelMajor }}</option>
            </select>
          </div>
          <div class="pg-field">
            <label class="pg-label" for="pg-out-chunk-mode">{{ t.outputChunkModeLabel }}</label>
            <select
              id="pg-out-chunk-mode"
              class="pg-select"
              data-test="pg-output-chunk-mode"
              :disabled="(activePolicy.outputStackLength ?? 1) <= 1"
              :value="activePolicy.outputChunkMode || 'use_first'"
              @change="patchPolicy({ outputChunkMode: $event.target.value })"
            >
              <option value="use_first">{{ t.chunkUseFirst }}</option>
              <option value="use_last">{{ t.chunkUseLast }}</option>
              <option value="execute_chunk">{{ t.chunkExecuteSeq }}</option>
            </select>
          </div>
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
          <button
            type="button"
            class="pg-btn pg-btn-sm"
            :disabled="!expectedOnnxOutputDim"
            data-test="pg-fit-output-dim"
            @click="fitOutputsToOnnxDim"
          >
            {{ t.fitOnnxOutputDimBtn }}
          </button>
          <button
            type="button"
            class="pg-btn pg-btn-primary pg-btn-sm"
            data-test="pg-add-output-slot"
            @click="addOutputSlot"
          >
            {{ t.addOutputIndexBtn }}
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

        <div
          tabindex="0"
          role="region"
          aria-labelledby="pg-out-table-caption"
          class="pg-table-wrap pg-index-table-wrap mt-2"
        >
          <table class="pg-table pg-mapping-table">
            <caption id="pg-out-table-caption">
              {{ t.jointMappingLegend }} ({{ activePolicy.jointMappings.length }} → {{ totalOutputDim }}D)
            </caption>
            <thead>
              <tr>
                <th scope="col">{{ t.colPolicyIdx }}</th>
                <th scope="col">{{ t.colRobotJoint }}</th>
                <th scope="col">{{ t.colDefaultPos }}</th>
                <th scope="col">{{ t.colActionScale }}</th>
                <th scope="col">{{ t.colKp }}</th>
                <th scope="col">{{ t.colKd }}</th>
                <th scope="col">{{ t.colActions }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(m, idx) in activePolicy.jointMappings" :key="idx">
                <td class="pg-mono">
                  <span class="pg-idx-badge">{{ outputIndexSpan(idx) }}</span>
                </td>
                <td>
                  <FilterableSelect
                    :model-value="m.robotJointName"
                    :options="outputJointOptionsForRow(m.robotJointName)"
                    :muted-value="unusedJointValue"
                    :placeholder="t.filterJointsPlaceholder"
                    :empty-text="t.noMatchingOptions"
                    :search-label="t.filterJointsPlaceholder"
                    :aria-label="`Robot joint ${idx}`"
                    :test-id="`pg-out-joint-select-${idx}`"
                    @update:model-value="updateMapping(idx, { robotJointName: $event })"
                  />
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
                <td>
                  <button
                    type="button"
                    class="pg-icon-btn pg-icon-xs pg-btn-danger"
                    :disabled="activePolicy.jointMappings.length <= 1"
                    :aria-label="t.remove"
                    @click="removeOutputSlot(idx)"
                  >
                    <i class="ph ph-trash" aria-hidden="true"></i>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </fieldset>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, ref } from 'vue';
import FilterableSelect from './FilterableSelect.vue';
import {
  OBS_TERM_BY_ID,
  OBS_TERM_CATALOG,
  UNUSED_JOINT_VALUE,
  buildInputSignalCatalog,
  computeInputIndexFrameDim,
  computeInputSlotDim,
  computeInputSlotOnnxRanges,
  computeObsTermDim,
  computeOutputTotalDim,
  computeTotalObsDim,
  createInputIndexSlot,
  createObsTerm,
  expandObsTermsToInputSlots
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

const activeIndex = computed(() => props.policies.findIndex((p) => p.id === props.activePolicy?.id));

function focusActiveTab() {
  nextTick(() => document.getElementById(`pg-policy-choice-${activeIndex.value}`)?.focus());
}

function editPolicies(action) {
  if (action === 'add-policy') emit(action);
  else emit(action, props.activePolicy.id);
  focusActiveTab();
}

function onPolicyKeydown(event) {
  const count = props.policies.length;
  let index = activeIndex.value;
  switch (event.key) {
    case 'ArrowLeft': index = (index + count - 1) % count; break;
    case 'ArrowRight': index = (index + 1) % count; break;
    case 'Home': index = 0; break;
    case 'End': index = count - 1; break;
    default: return;
  }
  event.preventDefault();
  emit('select-policy', props.policies[index].id);
  focusActiveTab();
}

const unusedJointValue = UNUSED_JOINT_VALUE;
const onnxInput = ref(null);
const metaInput = ref(null);
const selectedNewTermType = ref('base_ang_vel');
const batchKp = ref(40);
const batchKd = ref(2);
const batchScale = ref(0.25);
const batchEffort = ref(100);
const inputRowFilter = ref('');
const showAllInputRows = ref(false);

const obsCatalog = OBS_TERM_CATALOG;

const activeOnnxInfo = computed(() => {
  if (!props.activePolicy) return null;
  return props.onnxInfoByPolicyId.get(props.activePolicy.id) ?? null;
});

const isPerIndexInput = computed(() => props.activePolicy?.inputMode === 'per_index');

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

const totalOutputDim = computed(() => (props.activePolicy ? computeOutputTotalDim(props.activePolicy) : 0));

const expectedOnnxOutputDim = computed(() => {
  if (!activeOnnxInfo.value || !props.activePolicy) return null;
  const tensor = activeOnnxInfo.value.outputs.find((o) => o.name === props.activePolicy.outputTensorName);
  return tensor?.featureDim ?? activeOnnxInfo.value.expectedActionDim ?? null;
});

const outMatchesOnnx = computed(() => {
  if (!expectedOnnxOutputDim.value) return false;
  return totalOutputDim.value === expectedOnnxOutputDim.value;
});

const outDimBadgeText = computed(() => {
  const mapped = totalOutputDim.value;
  const onnx = expectedOnnxOutputDim.value ?? '?';
  const tpl = outMatchesOnnx.value ? props.t.outDimMatch : props.t.outDimMismatch;
  return tpl.replace('{mapped}', String(mapped)).replace('{onnx}', String(onnx));
});

const rawSignalCatalog = computed(() => buildInputSignalCatalog(props.activePolicy, props.robotAnalysis));

const inputSignalOptions = computed(() => (
  rawSignalCatalog.value.map((item) => ({
    value: item.value,
    label: props.language === 'zh' ? item.labelZh : item.labelEn,
    sublabel: item.value,
    group: props.language === 'zh' ? item.groupZh : item.groupEn,
    searchText: item.searchText
  }))
));

const signalSearchByValue = computed(() => (
  new Map(rawSignalCatalog.value.map((item) => [item.value, item.searchText]))
));

const inputIndexRows = computed(() => {
  const pol = props.activePolicy;
  if (!pol || !Array.isArray(pol.inputIndexMappings)) return [];
  const ranges = computeInputSlotOnnxRanges(pol);
  return pol.inputIndexMappings.map((slot, origIdx) => ({
    slot,
    origIdx,
    rangeText: ranges[origIdx]?.spanText ?? `#${origIdx}`
  }));
});

const filteredInputRows = computed(() => {
  const tokens = inputRowFilter.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return inputIndexRows.value;
  const searchMap = signalSearchByValue.value;
  return inputIndexRows.value.filter((row) => {
    const sigHay = searchMap.get(row.slot.source) || row.slot.source || '';
    const hay = `#${row.origIdx} ${row.rangeText} ${sigHay}`.toLowerCase();
    return tokens.every((tok) => hay.includes(tok));
  });
});

const visibleInputRows = computed(() => {
  if (inputRowFilter.value.trim() || showAllInputRows.value) {
    return filteredInputRows.value;
  }
  return filteredInputRows.value.slice(0, 64);
});

const hasHiddenInputRows = computed(() => (
  !inputRowFilter.value.trim()
  && !showAllInputRows.value
  && filteredInputRows.value.length > 64
));

const baseOutputJointOptions = computed(() => {
  const joints = props.robotAnalysis?.joints ?? [];
  const opts = [
    {
      value: UNUSED_JOINT_VALUE,
      label: props.t.unusedJointLabel,
      sublabel: 'ignore',
      group: '',
      searchText: `${UNUSED_JOINT_VALUE} ${props.t.unusedJointLabel} unused ignore none 未绑定 忽略`.toLowerCase()
    }
  ];
  for (const j of joints) {
    opts.push({
      value: j.name,
      label: j.name,
      sublabel: `j#${j.index}`,
      group: props.language === 'zh' ? '模型关节 (URDF / MJCF)' : 'Robot Joints (URDF / MJCF)',
      searchText: `${j.name} j#${j.index} ${j.index}`.toLowerCase()
    });
  }
  return opts;
});

function outputJointOptionsForRow(currentName) {
  const opts = baseOutputJointOptions.value;
  if (!currentName || opts.some((o) => o.value === currentName)) {
    return opts;
  }
  return [
    {
      value: currentName,
      label: `${currentName} (?)`,
      sublabel: 'unmatched',
      group: '',
      searchText: `${currentName} unmatched`.toLowerCase()
    },
    ...opts
  ];
}

function outputIndexSpan(idx) {
  const pol = props.activePolicy;
  const stackLen = Math.max(1, Math.floor(Number(pol?.outputStackLength) || 1));
  const numActions = pol?.jointMappings?.length ?? 0;
  if (stackLen <= 1) return `#${idx}`;
  if (pol?.outputStackLayout === 'channel_major') {
    const s = idx * stackLen;
    return `#${s}..${s + stackLen - 1}`;
  }
  return `#${idx} (+${numActions}×${stackLen})`;
}

function patchPolicy(patch) {
  if (!props.activePolicy) return;
  emit('update-policy', { ...props.activePolicy, ...patch });
}

function switchInputMode(mode) {
  if (!props.activePolicy) return;
  if (mode === 'per_index') {
    const existing = props.activePolicy.inputIndexMappings ?? [];
    const nextSlots = existing.length > 0
      ? existing
      : expandObsTermsToInputSlots(props.activePolicy);
    patchPolicy({ inputMode: 'per_index', inputIndexMappings: nextSlots });
  } else {
    patchPolicy({ inputMode: 'obs_terms' });
  }
}

function syncInputsFromObsBlocks() {
  if (!props.activePolicy) return;
  patchPolicy({
    inputMode: 'per_index',
    inputIndexMappings: expandObsTermsToInputSlots(props.activePolicy)
  });
}

function fitInputsToOnnxDim() {
  if (!props.activePolicy || !expectedOnnxInputDim.value) return;
  const globalHist = Math.max(1, Math.floor(Number(props.activePolicy.globalHistoryLength) || 1));
  const targetFrameDim = Math.max(1, Math.floor(expectedOnnxInputDim.value / globalHist));
  let slots = (props.activePolicy.inputIndexMappings?.length ?? 0) > 0
    ? props.activePolicy.inputIndexMappings.map((s) => ({ ...s }))
    : expandObsTermsToInputSlots(props.activePolicy);

  let curDim = computeInputIndexFrameDim(slots);
  while (curDim > targetFrameDim && slots.length > 0) {
    const last = slots[slots.length - 1];
    const lastDim = computeInputSlotDim(last);
    if (curDim - lastDim >= targetFrameDim) {
      slots.pop();
      curDim -= lastDim;
    } else {
      const keep = targetFrameDim - (curDim - lastDim);
      last.stackLength = Math.max(1, keep);
      curDim = targetFrameDim;
    }
  }
  while (curDim < targetFrameDim) {
    slots.push(createInputIndexSlot('constant', { constValue: 0 }));
    curDim += 1;
  }
  patchPolicy({ inputMode: 'per_index', inputIndexMappings: slots });
}

function addInputIndexSlot() {
  if (!props.activePolicy) return;
  const next = [...(props.activePolicy.inputIndexMappings ?? []), createInputIndexSlot('constant', { constValue: 0 })];
  patchPolicy({ inputIndexMappings: next });
}

function updateInputSlot(idx, patch) {
  const arr = (props.activePolicy?.inputIndexMappings ?? []).map((s, i) => (
    i === idx ? { ...s, ...patch } : s
  ));
  patchPolicy({ inputIndexMappings: arr });
}

function onInputSignalSelected(idx, source) {
  const slots = props.activePolicy?.inputIndexMappings ?? [];
  const cur = slots[idx];
  const patch = { source };
  if (source.startsWith('phase_') && cur && !String(cur.source || '').startsWith('phase_')) {
    const existingPhase = slots.find((s) => String(s.source || '').startsWith('phase_'));
    const termPhase = props.activePolicy?.obsTerms?.find((t) => t.type === 'phase_clock');
    patch.phaseMode = existingPhase?.phaseMode || termPhase?.params?.mode || 'cyclic';
    patch.phasePeriod = existingPhase?.phasePeriod || termPhase?.params?.period || 1.0;
  }
  updateInputSlot(idx, patch);
}

function moveInputSlot(idx, delta) {
  const arr = [...(props.activePolicy?.inputIndexMappings ?? [])];
  const target = idx + delta;
  if (target < 0 || target >= arr.length) return;
  [arr[idx], arr[target]] = [arr[target], arr[idx]];
  patchPolicy({ inputIndexMappings: arr });
}

function removeInputSlot(idx) {
  const arr = [...(props.activePolicy?.inputIndexMappings ?? [])];
  if (arr.length <= 1) return;
  arr.splice(idx, 1);
  patchPolicy({ inputIndexMappings: arr });
}

function addOutputSlot() {
  if (!props.activePolicy) return;
  const cur = props.activePolicy.jointMappings ?? [];
  const used = new Set(cur.map((m) => m.robotJointName));
  const nextRobotJoint = (props.robotAnalysis?.joints ?? []).find((j) => !used.has(j.name));
  const idx = cur.length;
  const next = [
    ...cur,
    {
      policyIndex: idx,
      policyJointName: nextRobotJoint?.name ?? `out_${idx}`,
      robotJointName: nextRobotJoint?.name ?? UNUSED_JOINT_VALUE,
      defaultPos: 0.0,
      actionScale: 0.25,
      actionOffset: 0.0,
      kp: Number(batchKp.value) || 40.0,
      kd: Number(batchKd.value) || 2.0,
      effortLimit: nextRobotJoint?.effort ?? 100.0
    }
  ];
  patchPolicy({ jointMappings: next });
}

function removeOutputSlot(idx) {
  const cur = props.activePolicy?.jointMappings ?? [];
  if (cur.length <= 1) return;
  const next = cur
    .filter((_, i) => i !== idx)
    .map((m, i) => ({ ...m, policyIndex: i }));
  patchPolicy({ jointMappings: next });
}

function fitOutputsToOnnxDim() {
  if (!props.activePolicy || !expectedOnnxOutputDim.value) return;
  const stackLen = Math.max(1, Math.floor(Number(props.activePolicy.outputStackLength) || 1));
  const targetCount = Math.max(1, Math.floor(expectedOnnxOutputDim.value / stackLen));
  const next = (props.activePolicy.jointMappings ?? []).slice(0, targetCount).map((m, i) => ({
    ...m,
    policyIndex: i
  }));
  const used = new Set(next.map((m) => m.robotJointName));
  const robotJoints = props.robotAnalysis?.joints ?? [];
  while (next.length < targetCount) {
    const idx = next.length;
    const avail = robotJoints.find((j) => !used.has(j.name));
    if (avail) used.add(avail.name);
    next.push({
      policyIndex: idx,
      policyJointName: avail?.name ?? `out_${idx}`,
      robotJointName: avail?.name ?? UNUSED_JOINT_VALUE,
      defaultPos: 0.0,
      actionScale: 0.25,
      actionOffset: 0.0,
      kp: Number(batchKp.value) || 40.0,
      kd: Number(batchKd.value) || 2.0,
      effortLimit: avail?.effort ?? 100.0
    });
  }
  patchPolicy({ jointMappings: next });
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
