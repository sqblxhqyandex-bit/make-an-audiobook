// Tab-scoped workbench restore. Keeps the current book, settings and finished
// download on this device only, keyed to the current tab, so a refresh does not
// send the visitor back to step 1. Best-effort: storage failure never blocks
// conversion, and the clear button in the converter removes all of it.
(() => {
  const DB = 'makeanaudiobook-workbench-v1';
  const STATE_STORE = 'sessions';
  const FILES_STORE = 'files';
  const TAB_KEY = 'abm-workbench-tab-v1';
  const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
  const FOREIGN_AGE = 24 * 60 * 60 * 1000;
  let connection;

  function open() {
    return connection ??= new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return reject(new Error('Browser storage unavailable'));
      const request = indexedDB.open(DB, 1);
      let settled = false;
      const timer = setTimeout(() => { settled = true; reject(new Error('Browser storage timed out')); }, 2000);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STATE_STORE)) db.createObjectStore(STATE_STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(FILES_STORE)) db.createObjectStore(FILES_STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        if (settled) { request.result.close(); return; }
        settled = true;
        const db = request.result;
        db.onversionchange = () => { db.close(); connection = undefined; };
        resolve(db);
      };
      request.onerror = request.onblocked = () => { clearTimeout(timer); settled = true; reject(new Error('Browser storage unavailable')); };
    }).catch(error => { connection = undefined; throw error; });
  }

  async function operation(storeName, mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const request = action(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Could not save browser progress'));
    });
  }

  function tab() {
    try {
      let id = sessionStorage.getItem(TAB_KEY);
      if (!id) {
        id = globalThis.crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2);
        sessionStorage.setItem(TAB_KEY, id);
      }
      return id;
    } catch {
      return null;
    }
  }
  const tabId = tab();

  async function load() {
    if (!tabId) return null;
    const row = await operation(STATE_STORE, 'readonly', store => store.get(tabId));
    if (!row || !row.updatedAt || row.updatedAt < Date.now() - MAX_AGE) return null;
    return row;
  }

  async function save(state) {
    if (!tabId) return false;
    await operation(STATE_STORE, 'readwrite', store => store.put({ ...state, id: tabId, updatedAt: Date.now() }));
    return true;
  }

  async function loadFiles() {
    if (!tabId) return null;
    const row = await operation(FILES_STORE, 'readonly', store => store.get(tabId));
    if (!row || !row.updatedAt || row.updatedAt < Date.now() - MAX_AGE) return null;
    if (!(row.output instanceof Blob)) return null;
    return { output: row.output, preview: row.preview instanceof Blob ? row.preview : null };
  }

  async function saveFiles({ output, preview }) {
    if (!tabId || !(output instanceof Blob)) return false;
    await operation(FILES_STORE, 'readwrite', store => store.put({
      id: tabId,
      updatedAt: Date.now(),
      output,
      preview: preview instanceof Blob ? preview : null
    }));
    return true;
  }

  async function clearFiles() {
    if (!tabId) return;
    await operation(FILES_STORE, 'readwrite', store => store.delete(tabId));
  }

  async function clear() {
    if (!tabId) return;
    const db = await open();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STATE_STORE, FILES_STORE], 'readwrite');
      tx.objectStore(STATE_STORE).delete(tabId);
      tx.objectStore(FILES_STORE).delete(tabId);
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Could not clear browser progress'));
    });
  }

  async function clearAll() {
    const db = await open();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STATE_STORE, FILES_STORE], 'readwrite');
      tx.objectStore(STATE_STORE).clear();
      tx.objectStore(FILES_STORE).clear();
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Could not clear browser progress'));
    });
  }

  async function prune() {
    const cutoff = Date.now() - MAX_AGE, foreignCutoff = Date.now() - FOREIGN_AGE;
    const db = await open();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STATE_STORE, FILES_STORE], 'readwrite');
      for (const name of [STATE_STORE, FILES_STORE]) {
        const cursor = tx.objectStore(name).openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          const value = row.value;
          if (!value.updatedAt || value.updatedAt < (value.id === tabId ? cutoff : foreignCutoff)) row.delete();
          row.continue();
        };
      }
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Could not clean browser progress'));
    });
  }

  globalThis.AudiobookWorkbenchSession = { load, save, loadFiles, saveFiles, clearFiles, clear, clearAll, prune };
})();
