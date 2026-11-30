<template>
  <div class="fs-wrap">
    <button
      ref="triggerRef"
      type="button"
      class="fs-trigger"
      :class="{ open: isOpen, muted: isMuted }"
      :style="triggerAnchorStyle"
      :popovertarget="usesNativePopover ? panelId : undefined"
      :aria-expanded="isOpen ? 'true' : 'false'"
      :aria-controls="panelId"
      :aria-label="ariaLabel"
      :title="selectedTitle"
      :data-test="testId || undefined"
      :disabled="disabled"
      @click="onTriggerClick"
    >
      <span class="fs-trigger-label pg-mono">{{ selectedLabel }}</span>
      <i class="ph ph-caret-up-down fs-caret" aria-hidden="true"></i>
    </button>

    <div
      :id="panelId"
      ref="panelRef"
      popover="auto"
      :class="['fs-panel', { 'fs-panel-fallback-open': isOpen && !usesNativePopover }]"
      :style="computedPanelStyle"
      @toggle="onPopoverToggle"
    >
      <template v-if="isOpen">
        <search class="fs-search">
          <label :for="searchInputId" class="visually-hidden">{{ searchLabel }}</label>
          <i class="ph ph-magnifying-glass fs-search-icon" aria-hidden="true"></i>
          <input
            :id="searchInputId"
            ref="searchInputRef"
            v-model="query"
            type="search"
            class="fs-search-input"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            :aria-controls="listboxId"
            :aria-activedescendant="activeOptionDomId"
            :data-test="testId ? `${testId}-search` : undefined"
            :placeholder="placeholder"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
            @keydown="onSearchKeyDown"
          />
        </search>

        <ul
          :id="listboxId"
          ref="listboxRef"
          class="fs-list"
          role="listbox"
          :aria-label="ariaLabel"
        >
          <template v-if="groupedFilteredOptions.length > 0">
            <template v-for="grp in groupedFilteredOptions" :key="grp.name || '_default'">
              <li v-if="grp.name" class="fs-group-label" role="presentation">
                {{ grp.name }}
              </li>
              <li
                v-for="opt in grp.items"
                :id="`${listboxId}_opt_${opt.flatIndex}`"
                :key="opt.value"
                role="option"
                :aria-selected="opt.value === modelValue ? 'true' : 'false'"
                :class="[
                  'fs-option',
                  {
                    selected: opt.value === modelValue,
                    active: opt.flatIndex === activeIndex
                  }
                ]"
                :data-value="opt.value"
                @click="selectOption(opt.value)"
                @mouseenter="activeIndex = opt.flatIndex"
              >
                <span class="fs-opt-main">{{ opt.label }}</span>
                <span v-if="opt.sublabel" class="fs-opt-sub pg-mono">{{ opt.sublabel }}</span>
              </li>
            </template>
          </template>
          <li v-else class="fs-empty" role="status">
            {{ emptyText }}
          </li>
        </ul>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';

const props = defineProps({
  modelValue: { type: String, default: '' },
  options: { type: Array, default: () => [] },
  placeholder: { type: String, default: 'Search...' },
  emptyText: { type: String, default: 'No matching options' },
  searchLabel: { type: String, default: 'Filter options' },
  ariaLabel: { type: String, default: 'Select option' },
  mutedValue: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  testId: { type: String, default: '' }
});

const emit = defineEmits(['update:modelValue']);

const rawId = useId();
const safeId = String(rawId).replace(/[^a-zA-Z0-9_-]/g, '');
const panelId = `fs-panel-${safeId}`;
const searchInputId = `fs-search-${safeId}`;
const listboxId = `fs-list-${safeId}`;
const anchorCssName = `--fs-anchor-${safeId}`;

const triggerRef = ref(null);
const panelRef = ref(null);
const searchInputRef = ref(null);
const listboxRef = ref(null);

const isOpen = ref(false);
const query = ref('');
const activeIndex = ref(0);
const fallbackStyle = ref({});

const usesNativePopover = typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');
const supportsPositionArea = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
  && CSS.supports('position-area: block-end');

const triggerAnchorStyle = computed(() => (
  supportsPositionArea ? { anchorName: anchorCssName } : {}
));

const computedPanelStyle = computed(() => {
  if (supportsPositionArea) {
    return { positionAnchor: anchorCssName };
  }
  return fallbackStyle.value;
});

const selectedOption = computed(() => (
  props.options.find((opt) => opt.value === props.modelValue) ?? null
));

const selectedLabel = computed(() => (
  selectedOption.value?.label || props.modelValue || '—'
));

const selectedTitle = computed(() => (
  selectedOption.value?.sublabel
    ? `${selectedLabel.value} (${selectedOption.value.sublabel})`
    : selectedLabel.value
));

const isMuted = computed(() => Boolean(props.mutedValue && props.modelValue === props.mutedValue));

const filteredOptions = computed(() => {
  const tokens = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  for (const opt of props.options) {
    if (tokens.length > 0) {
      const hay = opt.searchText
        || `${opt.label || ''} ${opt.sublabel || ''} ${opt.group || ''} ${opt.value || ''}`.toLowerCase();
      if (!tokens.every((tok) => hay.includes(tok))) {
        continue;
      }
    }
    out.push({ ...opt, flatIndex: out.length });
  }
  return out;
});

const groupedFilteredOptions = computed(() => {
  const groups = [];
  const byName = new Map();
  for (const opt of filteredOptions.value) {
    const g = opt.group || '';
    let bucket = byName.get(g);
    if (!bucket) {
      bucket = { name: g, items: [] };
      byName.set(g, bucket);
      groups.push(bucket);
    }
    bucket.items.push(opt);
  }
  return groups;
});

const activeOptionDomId = computed(() => {
  const opt = filteredOptions.value[activeIndex.value];
  return opt ? `${listboxId}_opt_${opt.flatIndex}` : undefined;
});

watch(filteredOptions, (list) => {
  const selIdx = list.findIndex((o) => o.value === props.modelValue);
  activeIndex.value = selIdx >= 0 ? selIdx : 0;
});

function updateFallbackCoords() {
  if (supportsPositionArea || !triggerRef.value) return;
  const rect = triggerRef.value.getBoundingClientRect();
  const panelWidth = Math.min(320, Math.max(220, window.innerWidth - 24));
  const left = Math.max(12, Math.min(rect.right - panelWidth, window.innerWidth - panelWidth - 12));
  const openAbove = rect.bottom + 280 > window.innerHeight && rect.top > 220;
  fallbackStyle.value = {
    position: 'fixed',
    width: `${panelWidth}px`,
    left: `${Math.round(left)}px`,
    top: openAbove ? 'auto' : `${Math.round(rect.bottom + 4)}px`,
    bottom: openAbove ? `${Math.round(window.innerHeight - rect.top + 4)}px` : 'auto'
  };
}

function prepareOpenState() {
  query.value = '';
  const selIdx = filteredOptions.value.findIndex((o) => o.value === props.modelValue);
  activeIndex.value = selIdx >= 0 ? selIdx : 0;
  updateFallbackCoords();
}

function closeDropdown(restoreFocus = false) {
  const panel = panelRef.value;
  if (usesNativePopover && panel && typeof panel.hidePopover === 'function') {
    try {
      if (panel.matches(':popover-open')) {
        panel.hidePopover();
      }
    } catch {
      // ignore if already closed
    }
  }
  isOpen.value = false;
  if (restoreFocus) {
    triggerRef.value?.focus();
  }
}

async function onTriggerClick() {
  if (usesNativePopover || props.disabled) {
    return;
  }
  if (isOpen.value) {
    closeDropdown(false);
    return;
  }
  prepareOpenState();
  isOpen.value = true;
  await nextTick();
  searchInputRef.value?.focus();
  scrollActiveIntoView();
}

async function onPopoverToggle(event) {
  const opened = event?.newState === 'open';
  if (opened) {
    prepareOpenState();
    isOpen.value = true;
    await nextTick();
    searchInputRef.value?.focus();
    scrollActiveIntoView();
  } else {
    isOpen.value = false;
  }
}

function selectOption(val) {
  emit('update:modelValue', val);
  closeDropdown(true);
}

function scrollActiveIntoView() {
  const id = activeOptionDomId.value;
  if (!id || !listboxRef.value) return;
  const el = document.getElementById(id);
  el?.scrollIntoView?.({ block: 'nearest' });
}

function onSearchKeyDown(event) {
  const total = filteredOptions.value.length;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (total > 0) {
      activeIndex.value = (activeIndex.value + 1) % total;
      nextTick(scrollActiveIntoView);
    }
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (total > 0) {
      activeIndex.value = (activeIndex.value - 1 + total) % total;
      nextTick(scrollActiveIntoView);
    }
    return;
  }
  if (event.key === 'Home') {
    event.preventDefault();
    if (total > 0) {
      activeIndex.value = 0;
      nextTick(scrollActiveIntoView);
    }
    return;
  }
  if (event.key === 'End') {
    event.preventDefault();
    if (total > 0) {
      activeIndex.value = total - 1;
      nextTick(scrollActiveIntoView);
    }
    return;
  }
  if (event.key === 'Enter') {
    // Pair isComposing + keyCode === 229 per ime-safe-enter-submit before selecting an option
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    event.preventDefault();
    const chosen = filteredOptions.value[activeIndex.value];
    if (chosen) {
      selectOption(chosen.value);
    }
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeDropdown(true);
  }
}

function onOutsidePointerDown(e) {
  if (!isOpen.value || usesNativePopover) return;
  if (triggerRef.value?.contains(e.target) || panelRef.value?.contains(e.target)) {
    return;
  }
  closeDropdown(false);
}

onMounted(() => {
  if (!usesNativePopover) {
    document.addEventListener('pointerdown', onOutsidePointerDown);
  }
});

onBeforeUnmount(() => {
  if (!usesNativePopover) {
    document.removeEventListener('pointerdown', onOutsidePointerDown);
  }
});
</script>

<style scoped>
.fs-wrap {
  display: inline-flex;
  width: 100%;
  min-width: 0;
}

.fs-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  min-width: 120px;
  min-height: 28px;
  padding: 3px 8px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text);
  font-size: 0.75rem;
  text-align: left;
  cursor: pointer;
}

.fs-trigger:hover:not(:disabled) {
  border-color: var(--accent);
}

.fs-trigger.open {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(122, 167, 238, 0.22);
}

.fs-trigger.muted .fs-trigger-label {
  color: var(--text-muted);
}

.fs-trigger-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}

.fs-caret {
  font-size: 0.75rem;
  color: var(--text-muted);
  flex-shrink: 0;
}

.fs-panel {
  width: min(320px, calc(100vw - 24px));
  max-height: min(320px, 60vh);
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--surface-strong, #23262f);
  color: var(--text, #eceae5);
  box-shadow: var(--shadow-md, 0 14px 36px rgba(0, 0, 0, 0.45));
  overflow: hidden;
}

.fs-panel[popover]:not(:popover-open):not(.fs-panel-fallback-open) {
  display: none;
}

.fs-panel[popover]:is(:popover-open, .\:popover-open),
.fs-panel.fs-panel-fallback-open {
  display: flex;
  flex-direction: column;
}

/* Gate inset/margin strictly inside @supports per viewport-aware-dropdowns guidance */
@supports (position-area: block-end) {
  .fs-panel {
    inset: auto;
    margin: 4px 0 0;
    position-area: block-end span-inline-end;
    position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
  }
}

@supports not (position-area: block-end) {
  .fs-panel {
    position: fixed;
    margin: 0;
    z-index: 4000;
  }
}

.fs-search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px;
  border-bottom: 1px solid var(--border-strong);
  background: var(--bg-alt, rgba(255, 255, 255, 0.03));
}

.fs-search-icon {
  font-size: 0.875rem;
  color: var(--text-muted);
  flex-shrink: 0;
}

.fs-search-input {
  width: 100%;
  min-height: 30px;
  padding: 4px 8px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text);
  font-size: 0.8125rem;
  box-sizing: border-box;
}

.fs-list {
  list-style: none;
  margin: 0;
  padding: 4px;
  overflow-y: auto;
  max-height: 256px;
}

.fs-group-label {
  padding: 6px 8px 3px;
  font-size: 0.6875rem;
  font-weight: 700;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.fs-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 0.78rem;
  cursor: pointer;
}

.fs-option.active {
  background: rgba(122, 167, 238, 0.16);
}

.fs-option.selected {
  background: rgba(122, 167, 238, 0.24);
  font-weight: 600;
}

.fs-opt-main {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fs-opt-sub {
  font-size: 0.6875rem;
  color: var(--text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

.fs-empty {
  padding: 12px 10px;
  text-align: center;
  font-size: 0.78rem;
  color: var(--text-muted);
}

.visually-hidden {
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
</style>
