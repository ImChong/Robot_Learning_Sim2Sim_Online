export const themeStorageKey = 'rl-sim2sim-demo-theme'

/** 用户可选的主题模式；system 跟随 prefers-color-scheme。 */
export const themeModes = ['dark', 'light', 'system']

export function getStoredThemeMode() {
  if (typeof localStorage === 'undefined') {
    return 'dark'
  }
  try {
    const saved = localStorage.getItem(themeStorageKey)
    return themeModes.includes(saved) ? saved : 'dark'
  } catch {
    return 'dark'
  }
}

export function saveStoredThemeMode(mode) {
  if (typeof localStorage === 'undefined') {
    return
  }
  try {
    localStorage.setItem(themeStorageKey, mode)
  } catch {
    /* localStorage may be unavailable or full */
  }
}

export function prefersLightColorScheme() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches
}

export function resolveThemeMode(mode) {
  if (mode === 'system') {
    return prefersLightColorScheme() ? 'light' : 'dark'
  }
  return mode === 'light' ? 'light' : 'dark'
}

export function getStoredTheme() {
  return resolveThemeMode(getStoredThemeMode())
}

export function applyDocumentTheme(name, mode) {
  if (typeof document === 'undefined') {
    return
  }
  const dark = name === 'dark'
  const resolved = dark ? 'dark' : 'light'
  document.documentElement.setAttribute('data-theme', resolved)
  const schemeMeta = document.querySelector?.('meta[name="color-scheme"]')
  if (schemeMeta) {
    schemeMeta.setAttribute('content', mode === 'system' ? 'dark light' : resolved)
  }
  const themeColorMeta = document.querySelector?.('meta[name="theme-color"]')
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', dark ? '#181818' : '#fbfbfa')
  }
}
