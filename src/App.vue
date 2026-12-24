<template>
  <v-app>
    <a class="skip-link" href="#controls-panel" @click="focusControlsPanel">{{ headerText.skipToControls }}</a>
    <header ref="siteHeaderRef" class="site-header">
      <div class="header-inner">
        <h1 class="site-title" aria-label="Robot Learning Sim2Sim Online | 人形机器人强化学习在线推理">
          <!-- 等轴测 2×2 棋盘地块，对应仿真场景里的地面 -->
          <svg
            class="brand-mark"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M12 4 22 9.5 12 15 2 9.5Z" />
            <path d="M2 9.5v4L12 19l10-5.5v-4M12 15v4" />
            <path d="M12 4 17 6.75 12 9.5 7 6.75Z" fill="currentColor" stroke="none" />
            <path d="M12 9.5 17 12.25 12 15 7 12.25Z" fill="currentColor" stroke="none" />
          </svg>
          <span class="brand-name">Robot Learning Sim2Sim Online</span>
          <span class="brand-tagline">人形机器人强化学习在线推理</span>
        </h1>
        <nav class="header-right" :aria-label="headerText.siteNav">
          <div class="header-mode-switch" role="group" :aria-label="headerText.workspaceMode">
            <button
              type="button"
              :class="['header-action header-mode-btn', { active: appMode === 'demo' }]"
              :aria-current="appMode === 'demo' ? 'page' : undefined"
              :aria-label="headerText.modeDemos"
              data-test="nav-mode-demo"
              @click="setAppMode('demo')"
            >
              <span class="header-label-full">{{ headerText.modeDemos }}</span>
              <span class="header-label-short">{{ headerText.modeDemosShort }}</span>
            </button>
            <button
              type="button"
              :class="['header-action header-mode-btn', { active: appMode === 'learn' }]"
              :aria-current="appMode === 'learn' ? 'page' : undefined"
              :aria-label="headerText.modeLearn"
              data-test="nav-mode-learn"
              @click="setAppMode('learn')"
            >
              <i class="ph ph-graduation-cap" aria-hidden="true"></i>
              <span class="header-label-full">{{ headerText.modeLearn }}</span>
              <span class="header-label-short">{{ headerText.modeLearnShort }}</span>
            </button>
            <button
              type="button"
              :class="['header-action header-mode-btn', { active: appMode === 'playground' }]"
              :aria-current="appMode === 'playground' ? 'page' : undefined"
              :aria-label="headerText.modePlayground"
              data-test="nav-mode-playground"
              @click="setAppMode('playground')"
            >
              <i class="ph ph-sliders" aria-hidden="true"></i>
              <span class="header-label-full">{{ headerText.modePlayground }}</span>
              <span class="header-label-short">{{ headerText.modePlaygroundShort }}</span>
            </button>
          </div>
          <a
            v-if="showExternalSourceLinks"
            href="https://github.com/ImChong/Robot_Learning_Sim2Sim_Online"
            class="header-action github-link"
            aria-label="GitHub"
            target="_blank"
            rel="noopener noreferrer"
          >
            <i class="ph ph-github-logo" aria-hidden="true"></i>
            <span class="github-link-text">GitHub</span>
          </a>
          <button
            class="header-action language-toggle"
            :aria-label="languageToggleLabel"
            :title="languageToggleLabel"
            type="button"
            @click="toggleLanguage"
          >
            <span class="header-label-full">{{ languageToggleText }}</span>
            <span class="header-label-short">{{ languageToggleShortText }}</span>
          </button>
          <v-menu location="bottom end" offset="8">
            <template #activator="{ props: menuProps }">
              <button
                id="themeToggle"
                v-bind="menuProps"
                class="header-action theme-toggle"
                :aria-label="themeToggleLabel"
                :title="themeToggleLabel"
                type="button"
              >
                <i :class="['ph', currentThemeOption.icon]" aria-hidden="true"></i>
              </button>
            </template>
            <v-list class="theme-menu" density="compact" :aria-label="headerText.theme">
              <v-list-item
                v-for="option in themeOptions"
                :key="option.value"
                :active="themeMode === option.value"
                :prepend-icon="option.icon"
                :title="option.title"
                :data-theme-option="option.value"
                color="primary"
                @click="setThemeMode(option.value)"
              >
                <template #append>
                  <i v-if="themeMode === option.value" class="ph ph-check theme-menu-check" aria-hidden="true"></i>
                </template>
              </v-list-item>
            </v-list>
          </v-menu>
        </nav>
      </div>
    </header>

    <v-main class="app-main">
      <Demo v-if="appMode === 'demo'" :visual-theme="currentThemeName" :language="currentLanguage" />
      <component v-else-if="appMode === 'learn'" :is="lesson === 'grasp' ? Grasp : Learn"
        :visual-theme="currentThemeName" :language="currentLanguage" @lesson="setLesson" />
      <CustomPlayground v-else ref="playground" :visual-theme="currentThemeName" :language="currentLanguage" />
    </v-main>
  </v-app>
</template>

<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import Demo from '@/views/Demo.vue'
import { showExternalSourceLinks } from '@/config/siteLinks'

import {
  applyDocumentTheme,
  getStoredThemeMode,
  resolveThemeMode,
  saveStoredThemeMode,
  themeStorageKey,
} from '@/utils/themePreference'

const Learn = defineAsyncComponent(() => import('@/views/Learn.vue'))
const Grasp = defineAsyncComponent(() => import('@/views/Grasp.vue'))
const CustomPlayground = defineAsyncComponent(() => import('@/views/CustomPlayground.vue'))

const headerTranslations = {
  en: {
    skipToControls: 'Skip to controls',
    siteNav: 'Site',
    workspaceMode: 'Workspace mode',
    modeDemos: 'Built-in Demos',
    modeDemosShort: 'Demos',
    modeLearn: 'Learn Mode',
    modeLearnShort: 'Learn',
    modePlayground: 'Custom Playground',
    modePlaygroundShort: 'Playground',
    theme: 'Theme',
    themeDark: 'Dark',
    themeLight: 'Light',
    themeSystem: 'Match system',
    themeToggle: 'Theme: {mode}',
  },
  zh: {
    skipToControls: '跳到控制面板',
    siteNav: '站点',
    workspaceMode: '工作区模式',
    modeDemos: '内置演示',
    modeDemosShort: '演示',
    modeLearn: '教学模式',
    modeLearnShort: '教学',
    modePlayground: '自定义 Playground',
    modePlaygroundShort: '自定义',
    theme: '主题',
    themeDark: '深色',
    themeLight: '浅色',
    themeSystem: '跟随系统',
    themeToggle: '主题：{mode}',
  },
}

const theme = useTheme()
const themeMode = ref(getStoredThemeMode())
const initialTheme = resolveThemeMode(themeMode.value)
if (theme.global.name.value !== initialTheme) {
  theme.change(initialTheme)
}
applyDocumentTheme(initialTheme, themeMode.value)
const languageStorageKey = 'rl-sim2sim-demo-language'
const currentThemeName = computed(() => theme.global.name.value)
const currentLanguage = ref('en')
const appMode = ref(resolveInitialMode())
const playground = ref(null)
const lesson = ref(new URLSearchParams(window.location.search).get('lesson') === 'grasp' ? 'grasp' : 'walk')

function setLesson(next) {
  lesson.value = next
  const url = new URL(window.location.href)
  if (next === 'walk') url.searchParams.delete('lesson')
  else url.searchParams.set('lesson', next)
  window.history.replaceState(null, '', url)
}

function resolveInitialMode() {
  if (typeof window === 'undefined') return 'demo'
  const params = new URLSearchParams(window.location.search)
  const mode = params.get('mode')
  if (mode === 'learn' || mode === 'playground' || mode === 'demo') return mode
  if (window.location.hash === '#/learn') return 'learn'
  if (window.location.hash === '#/playground') return 'playground'
  return 'demo'
}

async function setAppMode(mode) {
  const next = mode === 'playground' || mode === 'learn' ? mode : 'demo'
  if (next === appMode.value) return
  await playground.value?.waitForAutoSave?.()
  appMode.value = next
  if (typeof window !== 'undefined' && window.history?.replaceState) {
    const url = new URL(window.location.href)
    if (url.hash === '#/playground' || url.hash === '#/learn') url.hash = ''
    if (next === 'learn' && lesson.value === 'grasp') url.searchParams.set('lesson', 'grasp')
    else url.searchParams.delete('lesson')
    if (next !== 'demo') {
      url.searchParams.set('mode', next)
    } else {
      url.searchParams.delete('mode')
    }
    window.history.replaceState(null, '', url.toString())
  }
}
const headerText = computed(() => headerTranslations[currentLanguage.value] ?? headerTranslations.en)
const themeOptions = computed(() => [
  { value: 'dark', title: headerText.value.themeDark, icon: 'ph-moon' },
  { value: 'light', title: headerText.value.themeLight, icon: 'ph-sun' },
  { value: 'system', title: headerText.value.themeSystem, icon: 'ph-circle-half' },
])
const currentThemeOption = computed(() => (
  themeOptions.value.find(option => option.value === themeMode.value) ?? themeOptions.value[0]
))
const themeToggleLabel = computed(() => (
  headerText.value.themeToggle.replace('{mode}', currentThemeOption.value.title)
))
const languageToggleText = computed(() => (currentLanguage.value === 'zh' ? 'English' : '中文'))
const languageToggleShortText = computed(() => (currentLanguage.value === 'zh' ? 'EN' : '中文'))
const languageToggleLabel = computed(() => (
  currentLanguage.value === 'zh' ? 'Switch control panel to English' : '将控制面板切换为中文'
))

const siteHeaderRef = ref(null)
let colorSchemeQuery = null
let headerResizeObserver = null

function syncHeaderHeight() {
  const headerEl = siteHeaderRef.value
  if (!headerEl || typeof document === 'undefined') return
  const height = Math.ceil(headerEl.getBoundingClientRect().height)
  if (height > 0) {
    document.documentElement.style.setProperty('--header-h', `${height}px`)
  }
}

function applyThemeMode() {
  const next = resolveThemeMode(themeMode.value)
  if (theme.global.name.value !== next) {
    theme.change(next)
  }
  applyDocumentTheme(next, themeMode.value)
}

function setThemeMode(mode) {
  themeMode.value = mode
  saveStoredThemeMode(mode)
  applyThemeMode()
}

function onSystemColorSchemeChange() {
  if (themeMode.value === 'system') {
    applyThemeMode()
  }
}

function focusControlsPanel() {
  // 面板是 fixed 定位的浮层，跳转锚点不会移动焦点，这里手动聚焦。
  requestAnimationFrame(() => (
    document.getElementById('playground-controls-panel')
    ?? document.getElementById('controls-panel')
  )?.focus())
}

function readStoredLanguage() {
  try {
    return localStorage.getItem(languageStorageKey) || 'en'
  } catch {
    return 'en'
  }
}

function setLanguage(language, { persist = true } = {}) {
  currentLanguage.value = language === 'zh' ? 'zh' : 'en'
  document.documentElement.setAttribute('lang', currentLanguage.value === 'zh' ? 'zh-CN' : 'en')
  if (persist) {
    try {
      localStorage.setItem(languageStorageKey, currentLanguage.value)
    } catch {
      /* localStorage may be unavailable or full */
    }
  }
}

function toggleLanguage() {
  setLanguage(currentLanguage.value === 'zh' ? 'en' : 'zh')
}

function onStorageSync(event) {
  if (event.key === null) {
    themeMode.value = getStoredThemeMode()
    applyThemeMode()
    setLanguage(readStoredLanguage(), { persist: false })
    return
  }
  if (event.key === themeStorageKey) {
    const syncedMode = getStoredThemeMode()
    if (themeMode.value !== syncedMode) {
      themeMode.value = syncedMode
    }
    applyThemeMode()
  } else if (event.key === languageStorageKey) {
    setLanguage(event.newValue || readStoredLanguage(), { persist: false })
  }
}

onMounted(() => {
  setLanguage(readStoredLanguage(), { persist: false })
  if (typeof window.matchMedia === 'function') {
    colorSchemeQuery = window.matchMedia('(prefers-color-scheme: light)')
    colorSchemeQuery.addEventListener?.('change', onSystemColorSchemeChange)
  }
  window.addEventListener('storage', onStorageSync)
  syncHeaderHeight()
  if (typeof ResizeObserver !== 'undefined' && siteHeaderRef.value) {
    headerResizeObserver = new ResizeObserver(syncHeaderHeight)
    headerResizeObserver.observe(siteHeaderRef.value)
  }
  window.addEventListener('orientationchange', syncHeaderHeight)
})

onBeforeUnmount(() => {
  colorSchemeQuery?.removeEventListener?.('change', onSystemColorSchemeChange)
  window.removeEventListener('storage', onStorageSync)
  headerResizeObserver?.disconnect()
  headerResizeObserver = null
  window.removeEventListener('orientationchange', syncHeaderHeight)
})

watch(
  () => theme.global.name.value,
  value => {
    applyDocumentTheme(value, themeMode.value)
  }
)
</script>

<style>
/*
 * 设计令牌。深色背景只取 redesign-skill Design Values 的灰阶
 * (#000000 · #181818 · #1F1F1F · #272727 · #313131)，强调色只保留一个。
 */
:root {
  --bg: #181818;
  --bg-alt: #1f1f1f;
  --surface: rgba(31, 31, 31, .88);
  --surface-strong: #272727;
  --border: #272727;
  --border-strong: #313131;
  --text: #eceae5;
  --text-muted: #9b9b9b;
  --accent: #7aa7ee;
  --on-accent: #111622;
  --accent-hover: color-mix(in oklab, var(--accent) 80%, #ffffff);
  --header-bg: #181818;
  --header-border: #272727;
  --brand-gradient: linear-gradient(90deg, #ffffff, #9b9b9b);
  --shadow-sm: 0 8px 24px rgba(0, 0, 0, .24);
  --shadow-md: 0 16px 40px rgba(0, 0, 0, .36);
  --radius: 16px;
  --header-h: 56px;
  --font-sans: 'Geist Sans', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Noto Sans SC', sans-serif;
  --font-mono: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --ease: cubic-bezier(0.22, 1, 0.36, 1);
  --duration-color: 300ms;
  --duration-move: 500ms;
  --transition: var(--duration-color) var(--ease);

  /* 模型 I/O 图表是「示波器屏」，两种主题下都保持深色，只取中性灰阶。 */
  --viz-bg: #181818;
  --viz-panel: #1f1f1f;
  --viz-raised: #272727;
  --viz-line: #313131;
  --viz-ink: #eceae5;
  --viz-ink-muted: #9b9b9b;
  --viz-ink-faint: #666666;
  --viz-grid: rgba(155, 155, 155, .14);

  /* z-index 刻度：画面内嵌 < 控制浮层 < 底部抽屉 < 全局提示；Vuetify overlay 从 2000 起。 */
  --z-header: 100;
  --z-embed: 500;
  --z-panel: 1000;
  --z-dock: 1050;
  --z-dock-toggle: 1051;
  --z-sheet-backdrop: 1095;
  --z-sheet: 1100;
  --z-alerts: 1200;
}

[data-theme="light"] {
  --bg: #fbfbfa;
  --bg-alt: #f3f2ef;
  --surface: rgba(255, 255, 255, .88);
  --surface-strong: #ffffff;
  --border: #e7e5e0;
  --border-strong: #ddd9d0;
  --text: #2f2d29;
  --text-muted: #6f6b64;
  --accent: #2d74da;
  --on-accent: #fff;
  --accent-hover: color-mix(in oklab, var(--accent) 82%, #000000);
  --header-bg: #fbfbfa;
  --header-border: #e7e5e0;
  --brand-gradient: linear-gradient(90deg, #000000, #666666);
  /* 阴影向暖灰背景着色，而不是冷色 slate。 */
  --shadow-sm: 0 8px 24px rgba(47, 45, 41, .06);
  --shadow-md: 0 16px 40px rgba(47, 45, 41, .12);
}

body,
.v-application {
  font-family: var(--font-sans) !important;
}

html,
body {
  width: 100%;
  position: relative;
}

/* Vuetify 的 reset 把 html 设为 overflow-y: scroll，桌面端（非浮层滚动条）即使页面不溢出
   也会在窗口右侧常驻一条空滚动条；改为 auto，只在内容真的超出视口时才出现。 */
html {
  overflow-y: auto;
  scroll-padding-top: var(--header-h);
  accent-color: var(--accent);
  scrollbar-color: var(--border-strong) transparent;
}

::selection {
  background: color-mix(in oklab, var(--accent) 32%, transparent);
  color: var(--text);
}

body {
  background: var(--bg);
  color: var(--text);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  transition: background-color var(--transition), color var(--transition);
}

.v-application {
  background: transparent !important;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.v-main {
  padding-top: 0 !important;
}

.v-container {
  max-width: 100%;
}

h1,
h2,
.v-card-title {
  text-wrap: balance;
}

p,
.text-caption {
  text-wrap: pretty;
}

code,
kbd,
pre,
samp {
  font-family: var(--font-mono);
}

/* 交互状态：键盘焦点环 + 按下反馈，统一走基础缓动曲线。 */
.v-btn,
.v-chip,
.header-action {
  transition-timing-function: var(--ease);
}

.v-btn:not(.v-btn--disabled):active,
.v-chip--link:active,
.header-action:active {
  transform: scale(0.98);
}

a:focus-visible,
button:focus-visible,
.v-btn:focus-visible,
.v-chip:focus-visible,
.v-list-item:focus-visible,
[role="separator"]:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.skip-link {
  position: fixed;
  top: 8px;
  left: 16px;
  z-index: calc(var(--z-header) + 1);
  padding: 8px 12px;
  border-radius: 8px;
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: 600;
  text-decoration: none;
  transform: translateY(-160%);
  transition: transform var(--duration-move) var(--ease);
}

.skip-link:focus-visible {
  transform: translateY(0);
}

.site-header {
  position: sticky;
  top: 0;
  z-index: var(--z-header);
  padding-top: env(safe-area-inset-top, 0px);
  box-sizing: border-box;
  background: var(--header-bg);
  border-bottom: 1px solid var(--header-border);
  transition: background-color var(--transition), border-color var(--transition);
}

.header-inner {
  min-block-size: 56px;
  padding: 4px max(16px, env(safe-area-inset-right, 0px)) 4px max(16px, env(safe-area-inset-left, 0px));
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  width: 100%;
  box-sizing: border-box;
}

.header-label-short {
  display: none;
}

.site-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin: 0;
  font-size: 1.125rem;
  line-height: 1.75rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--text);
  white-space: nowrap;
}

.brand-mark {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  color: var(--accent);
}

.brand-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  background: var(--brand-gradient);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.brand-tagline {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-left: 12px;
  border-left: 1px solid var(--border-strong);
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--text-muted);
}

.header-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}

.header-action {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 32px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: none;
  color: var(--text-muted);
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  box-sizing: border-box;
  transition:
    background-color var(--transition),
    border-color var(--transition),
    color var(--transition),
    transform var(--duration-color) var(--ease);
}

.header-action .ph {
  font-size: 1.125rem;
}

.header-action:hover {
  background: var(--bg-alt);
  color: var(--text);
}

.language-toggle,
.theme-toggle {
  border-color: var(--border-strong);
}

.header-mode-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-alt);
}

.header-mode-btn {
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  font-size: 0.8125rem;
}

.header-mode-btn.active {
  background: var(--surface-strong);
  color: var(--accent);
  border-color: var(--border-strong);
}

.theme-toggle {
  padding: 0;
  width: 32px;
}

.theme-toggle[aria-expanded="true"] {
  background: var(--bg-alt);
  color: var(--text);
}

.theme-menu {
  min-width: 176px;
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-md) !important;
}

.theme-menu .v-list-item__prepend > .v-icon {
  font-size: 1.125rem;
}

.theme-menu-check {
  font-size: 1rem;
  color: rgb(var(--v-theme-primary));
}

.app-main {
  min-height: calc(100dvh - var(--header-h));
}

@media (max-width: 1200px) {
  .brand-tagline {
    display: none;
  }
}

@media (max-width: 1000px) {
  .header-inner {
    min-block-size: 52px;
    gap: 6px 8px;
    padding: 6px max(12px, env(safe-area-inset-right, 0px)) 6px max(12px, env(safe-area-inset-left, 0px));
  }

  .header-label-full {
    display: none;
  }

  .header-label-short {
    display: inline;
  }

  .site-title {
    font-size: 1rem;
    line-height: 1.5rem;
  }

  .brand-mark {
    width: 20px;
    height: 20px;
  }

  .header-right {
    gap: 6px;
  }

  .header-action {
    height: 34px;
    min-width: 34px;
    padding: 0 8px;
  }

  .header-mode-btn {
    height: 30px;
    padding: 0 8px;
    font-size: 0.78rem;
    gap: 4px;
  }

  .github-link,
  .theme-toggle {
    width: 34px;
    padding: 0;
  }

  .github-link-text {
    display: none;
  }
}

@media (max-width: 640px) and (orientation: portrait), (max-width: 559px) {
  .header-inner {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    padding: 8px max(12px, env(safe-area-inset-right, 0px)) 8px max(12px, env(safe-area-inset-left, 0px));
  }

  .site-title {
    flex: 0 0 auto;
    font-size: 0.9375rem;
    line-height: 1.35rem;
    white-space: normal;
  }

  .brand-name {
    overflow: visible;
    text-overflow: clip;
    overflow-wrap: break-word;
  }

  .header-right {
    width: 100%;
    justify-content: flex-end;
  }

  .header-mode-switch {
    margin-inline-end: auto;
  }
}

@media (max-width: 440px), (min-width: 560px) and (max-width: 700px) {
  .header-inner {
    padding-inline-start: max(10px, env(safe-area-inset-left, 0px));
    padding-inline-end: max(10px, env(safe-area-inset-right, 0px));
  }

  .site-title {
    font-size: 0.9375rem;
  }

  .header-mode-btn {
    padding: 0 6px;
    font-size: 0.75rem;
  }

  .header-mode-btn .ph {
    display: none;
  }

  .language-toggle {
    padding: 0 6px;
    font-size: 0.8125rem;
  }
}

@media (pointer: coarse) {
  .header-right {
    gap: 8px;
  }

  .header-action {
    min-width: 36px;
    min-height: 36px;
  }

  .header-action::after {
    content: '';
    position: absolute;
    inset: -4px;
  }

  .header-mode-btn {
    min-width: 44px;
    min-height: 32px;
  }

  .header-mode-btn::after {
    inset: -6px 0;
  }

  .theme-toggle {
    width: 36px;
    height: 36px;
  }

  .github-link {
    width: auto;
  }
}

@media (max-width: 360px), (min-width: 560px) and (max-width: 620px) and (orientation: landscape) {
  .header-inner {
    column-gap: 4px;
  }

  .site-title {
    font-size: 0.875rem;
  }

  .header-right {
    gap: 6px;
  }

  .header-mode-btn,
  .language-toggle {
    padding: 0 2px;
  }
}

@media (prefers-reduced-motion: reduce) {
  html {
    scroll-behavior: auto;
  }

  .skip-link {
    transition: none;
  }

  .v-btn,
  .v-chip,
  .header-action {
    transition-property: background-color, border-color, color, opacity;
  }

  .v-btn:active,
  .v-chip--link:active,
  .header-action:active {
    transform: none;
  }
}

@media (forced-colors: active) {
  .site-header {
    border-bottom: 1px solid CanvasText;
  }

  .brand-name {
    background: none;
    -webkit-text-fill-color: CanvasText;
    color: CanvasText;
  }

  .skip-link:focus-visible,
  :is(a, button, summary, [tabindex]):focus-visible {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }
}
</style>
