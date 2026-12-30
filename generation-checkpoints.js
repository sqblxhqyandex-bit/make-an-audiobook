// Functional recovery storage only. No original text, filename or account data.
(() => {
  const DB = 'makeanaudiobook-chapters-v1';
  const STORE = 'audio';
  const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
  let connection;
  function open() {
    return connection ??= new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return reject(new Error('Browser storage unavailable'));
      const request = indexedDB.open(DB, 1);
      let settled = false;
      const timer = setTimeout(() => { settled = true; reject(new Error('Browser storage timed out')); }, 2000);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, {keyPath: 'key'});
        store.createIndex('updatedAt', 'updatedAt');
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
  async function operation(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Could not save browser progress'));
    });
  }
  globalThis.AudiobookCheckpoints = {
    async key(passages, speed, engine = 'kokoro-1.2.1-q8-1939ad2-spellophone-0.2.1-mp3-v1') {
      const input = JSON.stringify({engine, speed, passages});
      const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)));
      return [...bytes].map(x => x.toString(16).padStart(2, '0')).join('');
    },
    async get(key) {
      const value = await operation('readonly', store => store.get(key));
      if (!value || value.updatedAt < Date.now() - MAX_AGE || !(value.audio instanceof Blob)) return null;
      return value.audio;
    },
    async put(key, audio) { await operation('readwrite', store => store.put({key, audio, updatedAt: Date.now()})); },
    async finishChapter(key, audio, fragments) {
      // Atomic replacement keeps recoverable chunks if the final write fails.
      await operation('readwrite', store => {
        for (const fragment of fragments) store.delete(fragment);
        return store.put({key, audio, updatedAt:Date.now()});
      });
    },
    async clear() { await operation('readwrite', store => store.clear()); },
    async prune() {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        const cursor = tx.objectStore(STORE).index('updatedAt').openCursor(IDBKeyRange.upperBound(Date.now() - MAX_AGE));
        cursor.onsuccess = () => { const row = cursor.result; if (row) { row.delete(); row.continue(); } };
        tx.oncomplete = resolve;
        tx.onabort = tx.onerror = () => reject(tx.error || new Error('Browser storage cleanup failed'));
      });
    },
  };
})();
