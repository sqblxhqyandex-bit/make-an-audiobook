/* Carries the imported book and its current assignments into the cast editor. */
(() => {
  const host = document.querySelector('.dialogue-options');
  if (!host || document.getElementById('cast-handoff-open')) return;

  const wrap = document.createElement('div');
  wrap.className = 'cast-handoff';
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'cast-handoff-open';
  button.className = 'text-button';
  button.textContent = 'Check every line in the cast editor →';
  const status = document.createElement('p');
  status.id = 'cast-handoff-status';
  status.className = 'work-hint';
  status.textContent = 'Opens the same book with the assignments it already uses, so you can correct individual lines. Nothing is uploaded.';
  wrap.append(button, status);
  host.append(wrap);

  function store(token, value) {
    return new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return reject(new Error('This browser cannot pass the book between pages. Open the file in the cast editor instead.'));
      const request = indexedDB.open('makeanaudiobook-handoff-v1', 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('books')) request.result.createObjectStore('books');
      };
      request.onerror = () => reject(request.error || new Error('This browser cannot pass the book between pages. Open the file in the cast editor instead.'));
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('books', 'readwrite');
        tx.objectStore('books').put(value, token);
        tx.oncomplete = () => {db.close(); resolve();};
        tx.onabort = tx.onerror = () => {db.close(); reject(tx.error || new Error('Could not hand the book over.'));};
      };
    });
  }

  button.addEventListener('click', async () => {
    const book = window.AudiobookWorkbench?.getBook?.();
    if (!book) {
      status.textContent = 'Import a book first, then use this to check its lines.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Preparing the book for the editor…';
    try {
      const engine = document.querySelector('#narration-mode')?.value === 'enhanced' ? 'enhanced' : 'fast';
      const narrator = document.querySelector('#export-voice')?.value || 'af_heart';
      const voiceMap = window.AudiobookDialogue.voices(engine, narrator);
      const casts = [];
      book.chapters.forEach((chapter, index) => {
        if (!chapter.selected) return;
        casts.push({index, segments: window.AudiobookCast.detect(chapter.text)});
      });
      if (!casts.length) throw new Error('Select at least one section first.');
      const record = {
        book: {
          title: book.title,
          author: book.author,
          language: book.language,
          cover: book.cover,
          chapters: book.chapters.map(chapter => ({title: chapter.title, text: chapter.text, supplementary: !!chapter.supplementary, selected: !!chapter.selected})),
        },
        engine,
        speed: Number(document.querySelector('#export-speed')?.value || 1),
        voices: {Narrator: voiceMap.Narrator, 'Male dialogue': voiceMap['Male dialogue'], 'Female dialogue': voiceMap['Female dialogue']},
        casts,
        createdAt: Date.now(),
      };
      const token = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
      await store(token, record);
      location.href = '/guide/multi-voice-audiobook#handoff=' + encodeURIComponent(token);
    } catch (error) {
      button.disabled = false;
      status.textContent = error.message;
    }
  });
})();
