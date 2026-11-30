/**
 * Yield back to the browser main thread using `scheduler.yield()` when available,
 * falling back to `setTimeout(..., 0)` so UI input and paint frames are not starved.
 * @returns {Promise<void>}
 */
export function yieldToMain() {
  if (typeof globalThis.scheduler?.yield === 'function') {
    return globalThis.scheduler.yield();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Return an async helper that yields to the main thread once the current
 * contiguous chunk of work meets or exceeds `budgetMs`.
 * @param {number} [budgetMs=50]
 * @param {() => number} [now]
 * @returns {() => Promise<boolean>}
 */
export function createTaskYielder(budgetMs = 50, now = () => performance.now()) {
  let sliceStart = now();
  return async () => {
    if (now() - sliceStart < budgetMs) {
      return false;
    }
    await yieldToMain();
    sliceStart = now();
    return true;
  };
}
