const CONFIG_STORAGE_KEY = 'rl-sim2sim-custom-playground-config-v1';
const DB_NAME = 'sim2sim-playground-files-v1';
const DB_VERSION = 1;
const STORE_NAME = 'assets';
export const MAX_CACHE_BYTES = 50 * 1024 * 1024; // 50 MB local cache cap

export function savePlaygroundConfigLocal(jsonText) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CONFIG_STORAGE_KEY, jsonText);
      return true;
    }
  } catch (err) {
    console.warn('Failed to auto-save Playground config to localStorage:', err);
  }
  return false;
}

export function loadPlaygroundConfigLocal() {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(CONFIG_STORAGE_KEY);
    }
  } catch (err) {
    console.warn('Failed to read Playground config from localStorage:', err);
  }
  return null;
}

export function clearPlaygroundConfigLocal() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(CONFIG_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

function openAssetsDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

/**
 * Save uploaded binary files into IndexedDB within the 50 MB budget.
 * Never throws if IndexedDB is blocked or quota is exceeded.
 * @param {Array<{ key: string, category: string, path: string, bytes: Uint8Array }>} items
 * @param {string} assetRevision Shared by the config and its binary snapshot.
 */
export async function savePlaygroundFilesCache(items, assetRevision) {
  const report = {
    supported: true,
    cachedKeys: [],
    skippedKeys: [],
    usedBytes: 0,
    maxBytes: MAX_CACHE_BYTES,
    quotaExceeded: false
  };

  let db = null;
  try {
    db = await openAssetsDb();
    // Cache smaller / critical descriptors (URDF, XML, ONNX, scene meshes, then robot meshes) up to MAX_CACHE_BYTES
    const priorityScore = (item) => {
      if (item.category === 'robot' && /\.(urdf|xml)$/i.test(item.path)) return 0;
      if (item.category === 'scene') return 1;
      if (item.category === 'policy') return 2;
      return 3;
    };
    const sorted = items.toSorted((a, b) => priorityScore(a) - priorityScore(b));

    // Clear and replace in one transaction so an aborted put cannot leave a
    // half-written workspace. Never match old bytes to a newer config.
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error ?? new Error('Asset transaction aborted'));
      const store = tx.objectStore(STORE_NAME);
      try {
        store.clear();
        for (const item of sorted) {
          const { key, category, path, bytes } = item;
          const size = bytes.byteLength;
          if (report.usedBytes + size > MAX_CACHE_BYTES) {
            report.skippedKeys.push({ key, path, size, reason: 'budget_exceeded' });
            continue;
          }
          store.put({ key, category, path, assetRevision, bytes: bytes.slice().buffer, size, savedAt: Date.now() });
          report.usedBytes += size;
          report.cachedKeys.push({ key, path, size });
        }
      } catch (err) {
        tx.abort();
        reject(err);
      }
    });
  } catch (err) {
    report.supported = Boolean(db);
    report.quotaExceeded = err?.name === 'QuotaExceededError';
    report.cachedKeys = [];
    report.usedBytes = 0;
    report.skippedKeys = items.map(({ key, path, bytes }) => ({
      key, path, size: bytes.byteLength, reason: report.quotaExceeded ? 'quota_exceeded' : 'write_failed'
    }));
    console.warn('Playground IndexedDB cache unavailable:', err);
  } finally {
    db?.close?.();
  }
  return report;
}

export async function loadPlaygroundFilesCache(assetRevision) {
  let db = null;
  try {
    db = await openAssetsDb();
    const records = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error);
    });
    return records.filter((rec) => rec.assetRevision === assetRevision).map((rec) => ({
      key: rec.key,
      category: rec.category,
      path: rec.path,
      bytes: new Uint8Array(rec.bytes),
      size: rec.size ?? rec.bytes?.byteLength ?? 0
    }));
  } catch (err) {
    console.warn('Failed to restore Playground IndexedDB cache:', err);
    return [];
  } finally {
    db?.close?.();
  }
}

export const GUIDE_SEEN_STORAGE_KEY = 'rl-sim2sim-playground-guide-seen-v1';

export function hasSeenPlaygroundGuide() {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(GUIDE_SEEN_STORAGE_KEY) === '1';
    }
  } catch {
    // ignore storage access issues
  }
  return false;
}

export function markPlaygroundGuideSeen() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(GUIDE_SEEN_STORAGE_KEY, '1');
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function resetPlaygroundGuideSeen() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(GUIDE_SEEN_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export async function clearPlaygroundFilesCache() {
  let db = null;
  try {
    db = await openAssetsDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  } finally {
    db?.close?.();
  }
}
