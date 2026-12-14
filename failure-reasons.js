/* Fixed failure vocabulary and safe display copy for generation failures. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FailureReasons = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const REASONS = Object.freeze([
    'unsupported_browser',
    'model_download_failed',
    'worker_error',
    'out_of_memory',
    'storage_quota',
    'cancelled',
    'unknown'
  ]);
  const STEPS = Object.freeze(['init', 'model_download', 'worker', 'export', 'unknown']);
  const WORKER_CODES = Object.freeze({
    browser_unsupported: 'unsupported_browser',
    unsupported: 'unsupported_browser',
    unsupported_browser: 'unsupported_browser',
    model_download_failed: 'model_download_failed',
    model_download: 'model_download_failed',
    worker_error: 'worker_error',
    worker_failed: 'worker_error',
    out_of_memory: 'out_of_memory',
    storage_quota: 'storage_quota',
    quota_exceeded: 'storage_quota',
    canceled: 'cancelled',
    cancelled: 'cancelled',
    unknown: 'unknown'
  });
  const STEP_ALIASES = Object.freeze({
    init: 'init',
    preparing: 'init',
    loading_libraries: 'init',
    loading_kokoro: 'init',
    model_download: 'model_download',
    downloading: 'model_download',
    worker: 'worker',
    generating: 'worker',
    synthesis: 'worker',
    export: 'export',
    packaging: 'export',
    complete: 'export',
    unknown: 'unknown'
  });
  const MESSAGES = Object.freeze({
    unsupported_browser: 'This browser cannot run local narration. Try a recent version of Chrome, Edge, Firefox or Safari.',
    model_download_failed: 'The voice model could not be downloaded. Check your connection and try again.',
    worker_error: 'Local narration stopped unexpectedly. You can retry with the same chapters.',
    out_of_memory: 'This device ran out of memory. Close other tabs or try a shorter chapter selection.',
    storage_quota: 'This device is out of storage space. Free some space or clear saved progress, then try again.',
    cancelled: 'Generation canceled. You can retry with the same chapters.',
    unknown: 'Generation failed. You can retry with the same chapters.'
  });
  const reasonSet = new Set(REASONS);
  const stepSet = new Set(STEPS);
  function normalizeReason(reason) {
    return reasonSet.has(reason) ? reason : 'unknown';
  }
  function mapWorkerCode(code) {
    if (typeof code !== 'string') return 'unknown';
    const key = code.trim().toLowerCase();
    if (WORKER_CODES[key]) return WORKER_CODES[key];
    if (reasonSet.has(key)) return key;
    if (key.includes('cancel')) return 'cancelled';
    if (key.includes('quota') || key.includes('storage')) return 'storage_quota';
    if (key.includes('memory')) return 'out_of_memory';
    if (key.includes('unsupported') || key.includes('webassembly') || key.includes('sharedarraybuffer')) return 'unsupported_browser';
    if (key.includes('model') || key.includes('download')) return 'model_download_failed';
    if (key.includes('worker')) return 'worker_error';
    return 'unknown';
  }
  function normalizeStep(step) {
    if (typeof step !== 'string') return 'unknown';
    const key = step.trim().toLowerCase();
    return STEP_ALIASES[key] || (stepSet.has(key) ? key : 'unknown');
  }
  function copyFor(reason) {
    return MESSAGES[normalizeReason(reason)];
  }
  function classifyError(error, fallbackStep) {
    const step = normalizeStep((error && (error.workerStep || error.failureStep)) || fallbackStep || 'unknown');
    const code = error && (error.workerCode || error.failureCode);
    if (code) return { reason: mapWorkerCode(code), step };
    const name = error && error.name ? String(error.name) : '';
    const message = error && error.message ? String(error.message).toLowerCase() : '';
    if (name === 'AbortError' || /cancel/.test(message)) return { reason: 'cancelled', step: step === 'unknown' ? 'worker' : step };
    if (name === 'QuotaExceededError' || /quota|storage full|insufficient storage/.test(message)) return { reason: 'storage_quota', step };
    if (name === 'RangeError' || /out of memory|allocation failed|allocate.*memory/.test(message)) return { reason: 'out_of_memory', step };
    if (name === 'NotSupportedError' || /not supported|unsupported|webassembly|sharedarraybuffer|wasm.*unavailable/.test(message)) return { reason: 'unsupported_browser', step };
    return { reason: 'unknown', step };
  }
  return Object.freeze({
    REASONS,
    STEPS,
    normalizeReason,
    normalizeStep,
    mapWorkerCode,
    copyFor,
    classifyError
  });
});
