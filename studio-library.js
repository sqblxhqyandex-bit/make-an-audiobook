/* Production studio local state: pronunciation rules, character library and
   the current project. Local only: IndexedDB, no network, no upload. */
(() => {
  const DB_NAME = 'makeanaudiobook-studio-v1';
  const DB_VERSION = 1;
  let dbPromise;

  function openDb() {
    if (!globalThis.indexedDB) return Promise.reject(new Error('Browser storage unavailable'));
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let settled = false;
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('library')) db.createObjectStore('library', {keyPath: 'id'});
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', {keyPath: 'id'});
      };
      request.onsuccess = () => { if (!settled) { settled = true; resolve(request.result); } };
      request.onerror = request.onblocked = () => {
        if (settled) return;
        settled = true;
        dbPromise = undefined;
        reject(request.error || new Error('Could not open browser storage'));
      };
    });
    return dbPromise;
  }

  async function operation(store, mode, action) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = action(tx.objectStore(store));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Could not save browser data'));
    });
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // ---- Pronunciation rules -------------------------------------------------
  // A rule is {id, from, to}: "say this word the way 'to' is spelled". Rules
  // only change the text sent to the voice; the manuscript is never modified.
  const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function cleanRule(rule) {
    const from = String(rule?.from ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const to = String(rule?.to ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!from || !to) return null;
    return {id: rule?.id || uid('rule'), from, to};
  }

  // Keeps the first rule for each spelling (case-insensitive) and drops blanks.
  function normalizeRules(rules) {
    const out = [];
    const seen = new Set();
    for (const raw of rules || []) {
      const rule = cleanRule(raw);
      if (!rule) continue;
      const key = rule.from.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(rule);
    }
    return out;
  }

  // Returns null when there is nothing to replace, otherwise a function that
  // replaces whole-word matches (longest entries first, case-insensitive).
  function compileRules(rules) {
    const list = normalizeRules(rules).sort((a, b) => b.from.length - a.from.length);
    if (!list.length) return null;
    const map = new Map();
    const parts = [];
    for (const rule of list) {
      const key = rule.from.toLowerCase().replace(/\s+/g, ' ');
      if (map.has(key)) continue;
      map.set(key, rule.to);
      const body = escapeRegex(rule.from).replace(/ /g, '\\s+');
      const lead = /^[A-Za-z0-9]/.test(rule.from) ? '\\b' : '';
      const tail = /[A-Za-z0-9]$/.test(rule.from) ? '\\b' : '';
      parts.push(lead + body + tail);
    }
    const pattern = new RegExp('(?:' + parts.join('|') + ')', 'gi');
    return text => String(text ?? '').replace(pattern, match => {
      const key = match.toLowerCase().replace(/\s+/g, ' ');
      return map.has(key) ? map.get(key) : match;
    });
  }

  function applyRules(text, rules) {
    const apply = compileRules(rules);
    return apply ? apply(text) : String(text ?? '');
  }

  // ---- Character library ---------------------------------------------------
  const normalizeName = value => String(value ?? '').replace(/\s+/g, ' ').trim();

  function normalizeEntry(entry) {
    const name = normalizeName(entry?.name).slice(0, 40);
    if (!name) return null;
    const voices = {};
    for (const mode of ['fast', 'enhanced']) {
      const voice = entry?.voices?.[mode];
      if (typeof voice === 'string' && voice) voices[mode] = voice;
    }
    const aliases = [...new Set((Array.isArray(entry?.aliases) ? entry.aliases : [])
      .map(normalizeName).filter(alias => alias && alias.toLowerCase() !== name.toLowerCase()))].slice(0, 8);
    return {
      id: typeof entry?.id === 'string' && entry.id ? entry.id : uid('char'),
      name,
      aliases,
      voices,
      updatedAt: Number(entry?.updatedAt) || Date.now(),
    };
  }

  async function loadLibrary() {
    const rows = await operation('library', 'readonly', store => store.getAll());
    return (rows || []).map(normalizeEntry).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  }

  // Saves or merges a character by display name. An existing entry keeps its
  // other-mode voice and previously saved aliases.
  async function saveLibraryEntry(input) {
    const name = normalizeName(input?.name).slice(0, 40);
    if (!name) throw new Error('Type a character name first.');
    const incoming = normalizeEntry({...input, name});
    const existing = (await loadLibrary()).find(entry => entry.name.toLowerCase() === name.toLowerCase());
    const entry = existing ? {
      ...existing,
      aliases: [...new Set([...(existing.aliases || []), ...(incoming.aliases || [])])].slice(0, 8),
      voices: {...existing.voices, ...incoming.voices},
      updatedAt: Date.now(),
    } : incoming;
    await operation('library', 'readwrite', store => store.put(entry));
    return entry;
  }

  async function deleteLibraryEntry(id) {
    await operation('library', 'readwrite', store => store.delete(id));
  }

  // ---- Current project -----------------------------------------------------
  const PROJECT_ID = 'current';

  async function loadProject() {
    const row = await operation('projects', 'readonly', store => store.get(PROJECT_ID));
    return row && typeof row === 'object' ? row : null;
  }

  async function saveProject(project) {
    const snapshot = {...project, id: PROJECT_ID, updatedAt: Date.now()};
    await operation('projects', 'readwrite', store => store.put(snapshot));
    return snapshot;
  }

  async function clearProject() {
    await operation('projects', 'readwrite', store => store.delete(PROJECT_ID));
  }

  globalThis.AudiobookStudioStore = {
    uid, cleanRule, normalizeRules, compileRules, applyRules,
    normalizeName, normalizeEntry, loadLibrary, saveLibraryEntry, deleteLibraryEntry,
    loadProject, saveProject, clearProject,
  };
})();
