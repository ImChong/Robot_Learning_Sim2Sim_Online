import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDocumentTheme,
  getStoredTheme,
  getStoredThemeMode,
  resolveThemeMode,
  saveStoredThemeMode,
  themeStorageKey
} from '../src/utils/themePreference.js';

function withGlobals(globals, fn) {
  const previous = {};
  for (const [key, value] of Object.entries(globals)) {
    previous[key] = globalThis[key];
    globalThis[key] = value;
  }
  try {
    fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete globalThis[key];
      } else {
        globalThis[key] = value;
      }
    }
  }
}

function fakeStorage(saved) {
  return { getItem: (key) => (key === themeStorageKey ? saved : null) };
}

function fakeWindow(prefersLight) {
  return {
    matchMedia: (query) => ({ matches: prefersLight && query === '(prefers-color-scheme: light)' })
  };
}

test('getStoredTheme defaults to dark when localStorage is unavailable', () => {
  assert.equal(getStoredTheme(), 'dark');
});

test('getStoredThemeMode keeps dark, light and system, and rejects unknown values', () => {
  for (const mode of ['dark', 'light', 'system']) {
    withGlobals({ localStorage: fakeStorage(mode) }, () => {
      assert.equal(getStoredThemeMode(), mode);
    });
  }
  withGlobals({ localStorage: fakeStorage('sepia') }, () => {
    assert.equal(getStoredThemeMode(), 'dark');
  });
});

test('resolveThemeMode maps explicit modes and falls back to dark', () => {
  assert.equal(resolveThemeMode('light'), 'light');
  assert.equal(resolveThemeMode('dark'), 'dark');
  assert.equal(resolveThemeMode(undefined), 'dark');
});

test('system mode follows prefers-color-scheme', () => {
  withGlobals({ window: fakeWindow(true), localStorage: fakeStorage('system') }, () => {
    assert.equal(resolveThemeMode('system'), 'light');
    assert.equal(getStoredTheme(), 'light');
  });
  withGlobals({ window: fakeWindow(false) }, () => {
    assert.equal(resolveThemeMode('system'), 'dark');
  });
});

test('getStoredThemeMode and saveStoredThemeMode ignore localStorage errors', () => {
  const throwingStorage = {
    getItem() {
      throw new DOMException('SecurityError');
    },
    setItem() {
      throw new DOMException('QuotaExceededError');
    }
  };
  withGlobals({ localStorage: throwingStorage }, () => {
    assert.equal(getStoredThemeMode(), 'dark');
    assert.doesNotThrow(() => saveStoredThemeMode('light'));
  });
});

test('applyDocumentTheme updates data-theme and meta color-scheme/theme-color', () => {
  const attrs = {};
  const metaEls = {
    'color-scheme': { content: 'dark light', setAttribute(k, v) { if (k === 'content') this.content = v; } },
    'theme-color': { content: '#181818', setAttribute(k, v) { if (k === 'content') this.content = v; } }
  };
  const fakeDoc = {
    documentElement: { setAttribute(k, v) { attrs[k] = v; } },
    querySelector(selector) {
      if (selector === 'meta[name="color-scheme"]') return metaEls['color-scheme'];
      if (selector === 'meta[name="theme-color"]') return metaEls['theme-color'];
      return null;
    }
  };
  withGlobals({ document: fakeDoc }, () => {
    applyDocumentTheme('light', 'system');
    assert.equal(attrs['data-theme'], 'light');
    assert.equal(metaEls['color-scheme'].content, 'dark light');
    assert.equal(metaEls['theme-color'].content, '#fbfbfa');

    applyDocumentTheme('dark', 'dark');
    assert.equal(attrs['data-theme'], 'dark');
    assert.equal(metaEls['color-scheme'].content, 'dark');
    assert.equal(metaEls['theme-color'].content, '#181818');
  });
});
