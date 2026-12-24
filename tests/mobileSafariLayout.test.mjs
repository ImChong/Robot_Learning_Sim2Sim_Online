import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function readFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractCssBlock(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `Expected CSS block for selector "${selector}"`);
  return match[1];
}

test('App.vue uses compact mobile header labels, safe-area insets, dynamic --header-h sync, and ::after hit expansion', () => {
  const app = readFile('src/App.vue');

  assert.match(app, /class="header-label-short"/);
  assert.match(app, /modeDemosShort:\s*'Demos'/);
  assert.match(app, /modeLearnShort:\s*'Learn'/);
  assert.match(app, /modeLearnShort:\s*'教学'/);
  assert.match(app, /modePlaygroundShort:\s*'Playground'/);
  assert.match(app, /env\(safe-area-inset-top,\s*0px\)/);
  assert.match(app, /new ResizeObserver\(syncHeaderHeight\)/);
  assert.match(app, /--header-h/);
  assert.doesNotMatch(app, /font-size-adjust:\s*from-font/);
  assert.doesNotMatch(app, /overflow-x:\s*clip/);

  const coarseIdx = app.indexOf('@media (pointer: coarse)');
  assert.ok(coarseIdx !== -1, 'Expected @media (pointer: coarse) block in App.vue');
  const coarseSection = app.slice(coarseIdx);
  assert.match(coarseSection, /\.header-action::after\s*\{/);
  assert.doesNotMatch(coarseSection, /\.header-action\s*\{[^}]*min-height:\s*44px/);
});

test('PlaygroundGuideDialog.vue centers :modal dialog on mobile before desktop override and contains backdrop scroll', () => {
  const sfc = readFile('src/components/playground/PlaygroundGuideDialog.vue');

  const baseBlock = extractCssBlock(sfc, '.pg-guide-dialog');
  assert.doesNotMatch(baseBlock, /(?:^|;)\s*display\s*:/m);
  assert.match(baseBlock, /env\(safe-area-inset-bottom/);

  const modalBlock = extractCssBlock(sfc, '.pg-guide-dialog:modal');
  assert.match(modalBlock, /position:\s*fixed\s*;/);
  assert.match(modalBlock, /inset:\s*0\s*;/);
  assert.match(modalBlock, /margin:\s*auto\s*;/);
  assert.match(modalBlock, /overscroll-behavior:\s*contain\s*;/);

  const mobileModalIdx = sfc.indexOf('.pg-guide-dialog:modal {');
  const desktopMediaIdx = sfc.indexOf('@media (min-width: 960px)');
  assert.ok(mobileModalIdx !== -1 && desktopMediaIdx !== -1 && mobileModalIdx < desktopMediaIdx);

  const backdropBlock = extractCssBlock(sfc, '.pg-guide-dialog::backdrop');
  assert.match(backdropBlock, /-webkit-backdrop-filter:\s*blur\(2px\)\s*;/);
  assert.match(backdropBlock, /overflow:\s*hidden\s*;/);
  assert.match(backdropBlock, /overscroll-behavior:\s*contain\s*;/);
});

test('ModelIOFlowchart.vue sets explicit mobile sheet width and Safari backdrop rules', () => {
  const sfc = readFile('src/components/ModelIOFlowchart.vue');

  const baseBlock = extractCssBlock(sfc, '.model-io-sheet-dialog');
  assert.doesNotMatch(baseBlock, /(?:^|;)\s*display\s*:/m);

  const modalBlock = extractCssBlock(sfc, '.model-io-sheet-dialog:modal');
  assert.match(modalBlock, /width:\s*calc\(/);
  assert.match(modalBlock, /margin:\s*0\s*;/);
  assert.match(modalBlock, /box-sizing:\s*border-box\s*;/);

  const backdropBlock = extractCssBlock(sfc, '.model-io-sheet-dialog:modal::backdrop');
  assert.match(backdropBlock, /-webkit-backdrop-filter:\s*blur\(2px\)\s*;/);
  assert.match(backdropBlock, /overflow:\s*hidden\s*;/);
  assert.match(backdropBlock, /overscroll-behavior:\s*contain\s*;/);
});

test('SignalOscilloscope.vue keeps mobile close icons compact using ::after hit targets', () => {
  const sfc = readFile('src/components/SignalOscilloscope.vue');
  const coarseIdx = sfc.indexOf('@media (pointer: coarse)');
  assert.ok(coarseIdx !== -1);
  const coarseSection = sfc.slice(coarseIdx);
  assert.match(coarseSection, /\.scope-legend-remove::after\s*\{/);
  assert.doesNotMatch(coarseSection, /min-block-size:\s*44px/);
});

test('CustomPlayground.vue fixes mobile collapsed drawer anchoring, Safari blur prefixes, and 16px coarse inputs', () => {
  const sfc = readFile('src/views/CustomPlayground.vue');
  assert.match(sfc, /-webkit-backdrop-filter:\s*blur\(10px\)\s*;/);
  assert.match(sfc, /-webkit-backdrop-filter:\s*blur\(12px\)\s*;/);

  const mobileIdx = sfc.indexOf('@media (max-width: 768px)');
  assert.ok(mobileIdx !== -1);
  const mobileSection = sfc.slice(mobileIdx);
  assert.match(mobileSection, /\.pg-drawer\.collapsed\s*\{[^}]*top:\s*auto\s*;[^}]*bottom:\s*calc\(/s);
  assert.match(mobileSection, /font-size:\s*16px\s*;/);
});

test('Demo.vue bounds #mujoco-container cleanly and simulation/main.js tracks visualViewport resize', () => {
  const demo = readFile('src/views/Demo.vue');
  const containerBlock = extractCssBlock(demo, '#mujoco-container');
  assert.match(containerBlock, /position:\s*fixed\s*;/);
  assert.match(containerBlock, /top:\s*var\(--header-h,\s*56px\)\s*;/);
  assert.match(containerBlock, /bottom:\s*0\s*;/);

  const canvasBlock = extractCssBlock(demo, '#mujoco-container :deep(canvas)');
  assert.match(canvasBlock, /display:\s*block\s*;/);

  const simMain = readFile('src/simulation/main.js');
  assert.match(simMain, /visualViewport\?\.addEventListener\('resize',\s*this\._onWindowResizeBound\)/);
  assert.match(simMain, /visualViewport\?\.removeEventListener\('resize',\s*this\._onWindowResizeBound\)/);
  assert.match(simMain, /_containerResizeObserver\?\.disconnect\?\.\(\)/);
});

test('App.vue keeps .brand-name visible on mobile with two-row layout and scroll-padding-top', () => {
  const app = readFile('src/App.vue');

  assert.doesNotMatch(app, /\.brand-name\s*\{[^}]*display:\s*none/s);

  const htmlBlock = extractCssBlock(app, 'html');
  assert.match(htmlBlock, /scroll-padding-top:\s*var\(--header-h\)\s*;/);

  const mobile640Idx = app.indexOf('@media (max-width: 640px)');
  const coarseIdx = app.indexOf('@media (pointer: coarse)');
  assert.ok(mobile640Idx !== -1 && coarseIdx !== -1 && mobile640Idx < coarseIdx);

  const mobile640Section = app.slice(mobile640Idx, coarseIdx);
  assert.match(mobile640Section, /\.header-inner\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(mobile640Section, /\.site-title\s*\{[^}]*white-space:\s*normal/s);
  assert.match(mobile640Section, /\.brand-name\s*\{[^}]*overflow-wrap:\s*break-word/s);
  assert.match(mobile640Section, /\.header-mode-switch\s*\{[^}]*margin-inline-end:\s*auto/s);
});
