import assert from 'node:assert/strict';
import test from 'node:test';
import { loadControlPanelSize, saveControlPanelSize } from '../src/utils/controlPanelSize.js';
import { loadPanelSize, savePanelSize } from '../src/utils/modelIoPanelSize.js';
import { loadNodeOverrides, saveNodeOverrides } from '../src/utils/pipelineGraphNodeLayout.js';
import { getStoredThemeMode, saveStoredThemeMode } from '../src/utils/themePreference.js';
import { resolveUnlockedPolicyCodes } from '../src/utils/hiddenPolicyUnlock.js';
import { loadScopeWindowSeconds, saveScopeWindowSeconds } from '../src/utils/scopeWindowPreference.js';

for (const failure of ['getter', 'methods']) {
  test('storage ' + failure + ' throwing does not prevent startup or updates', (t) => {
    const deny = () => { throw new DOMException('Blocked', 'SecurityError'); };
    for (const key of ['localStorage', 'sessionStorage']) {
      const previous = Object.getOwnPropertyDescriptor(globalThis, key);
      t.after(() => {
        if (previous) Object.defineProperty(globalThis, key, previous);
        else delete globalThis[key];
      });
      Object.defineProperty(globalThis, key, {
        configurable: true,
        get: failure === 'getter' ? deny : () => ({ getItem: deny, setItem: deny })
      });
    }
    assert.equal(getStoredThemeMode(), 'dark');
    assert.equal(loadControlPanelSize().width, 320);
    assert.equal(loadPanelSize().width, 960);
    assert.deepEqual(loadNodeOverrides('sample'), {});
    assert.equal(loadScopeWindowSeconds(), 20);
    assert.ok(resolveUnlockedPolicyCodes({ search: '?unlock=microduck' }).has('microduck'));
    saveStoredThemeMode('light');
    savePanelSize(960, 540);
    saveControlPanelSize(320, 560);
    saveNodeOverrides('sample', {});
    assert.equal(saveScopeWindowSeconds(1000), 120);
  });
}
