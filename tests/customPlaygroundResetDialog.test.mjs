import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function extractCssBlock(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `Expected CSS block for selector "${selector}"`);
  return match[1];
}

test('ConfigStorageTab uses native modal <dialog> with safe initial focus and returnValue cleanup', () => {
  const sfc = fs.readFileSync(
    path.join(ROOT, 'src/components/playground/ConfigStorageTab.vue'),
    'utf8'
  );

  const dialogTagMatch = sfc.match(/<dialog\b[^>]*>/);
  assert.ok(dialogTagMatch, 'Expected <dialog> tag in ConfigStorageTab.vue');
  assert.match(dialogTagMatch[0], /\bclass="pg-dialog"/);
  assert.match(dialogTagMatch[0], /\baria-labelledby="pg-confirm-title"/);
  assert.doesNotMatch(dialogTagMatch[0], /role="dialog"|aria-modal/);
  assert.match(sfc, /\.showModal\(\)/);
  assert.match(sfc, /<button[^>]*value="cancel"[^>]*autofocus/);
  assert.match(sfc, /dialog\.returnValue\s*=\s*''/);
});

test('CustomPlayground centers .pg-dialog:modal in viewport without breaking closed state or scroll containment', () => {
  const sfc = fs.readFileSync(
    path.join(ROOT, 'src/views/CustomPlayground.vue'),
    'utf8'
  );

  const baseBlock = extractCssBlock(sfc, '.pg-drawer-body :deep(.pg-dialog)');
  const modalBlock = extractCssBlock(sfc, '.pg-drawer-body :deep(.pg-dialog:modal)');
  const backdropBlock = extractCssBlock(sfc, '.pg-drawer-body :deep(.pg-dialog::backdrop)');

  assert.match(baseBlock, /width:\s*min\(440px,\s*calc\(100vw - 32px\)\)/);
  assert.match(baseBlock, /max-height:\s*calc\(100dvh - 32px\)/);
  assert.doesNotMatch(baseBlock, /(?:^|;)\s*display\s*:/m);

  // Vuetify's ress.css applies `* { margin: 0; }`, so :modal must explicitly restore viewport centering.
  assert.match(modalBlock, /position:\s*fixed\s*;/);
  assert.match(modalBlock, /inset:\s*0\s*;/);
  assert.match(modalBlock, /margin:\s*auto\s*;/);
  assert.match(modalBlock, /overscroll-behavior:\s*contain\s*;/);

  assert.match(backdropBlock, /overflow:\s*hidden\s*;/);
  assert.match(backdropBlock, /overscroll-behavior:\s*contain\s*;/);
});
