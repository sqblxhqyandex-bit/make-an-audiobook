/* Cast editor: correct narrator / male / female assignments, then generate locally. */
(() => {
  const $ = id => document.getElementById(id);
  const CAST = window.AudiobookCast;
  const ROW_CHUNK = 120;
  const WORKER_SRC = '/narration-worker.js?v=20270101b';

  let book = null;
  const casts = new Map();
  let engine = 'fast';
  let characters = CAST.defaultCharacters();
  let voices = {};
  let current = 0;
  let filter = 'all';
  let busy = false;
  let worker;
  let undoStack = [];
  let redoStack = [];
  let rowLimit = ROW_CHUNK;
  let lineUrl;
  let outputUrl;
  let playerUrl;
  let lastOutput;
  let canceled = false;
  // Settles the in-flight generation promise. Terminating the Worker stops the
  // audio, but without this the await below would never resolve or reject, so
  // Cancel looked dead and the page stayed locked in its busy state.
  let abortRun = null;

  const status = (text, id = 'cast-import-status') => {
    const element = $(id);
    if (element) element.textContent = text;
  };
  const __track = (name, props) => {try {window.trackAudiobookEvent?.(name, props)} catch {}};
  const selectedIndices = () => book ? book.chapters.map((chapter, index) => chapter.selected ? index : -1).filter(index => index >= 0) : [];
  const yieldToPage = () => new Promise(resolve => setTimeout(resolve, 0));
  // Failures are reported with the fixed vocabulary in failure-reasons.js, never
  // the exception text: a worker message carries its own code, so keep it on the
  // rethrown Error and classify anything else into a known reason.
  function workerFailure(data) {
    const error = new Error(data.error || 'Generation failed.');
    if (data.workerCode) error.workerCode = data.workerCode;
    if (data.workerStep) error.workerStep = data.workerStep;
    return error;
  }
  function workerStopped() {
    const error = new Error('The local audio worker could not run.');
    error.workerCode = 'worker_error';
    return error;
  }
  function generationReason(error) {
    if (!error) return 'unknown';
    if (error.name === 'AbortError') return 'cancelled';
    const reasons = window.FailureReasons;
    if (error.workerCode) {
      return reasons && typeof reasons.mapWorkerCode === 'function' ? reasons.mapWorkerCode(error.workerCode) : 'worker_error';
    }
    if (reasons && typeof reasons.classifyError === 'function') return reasons.classifyError(error, 'worker').reason;
    return 'unknown';
  }

  function element(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of [].concat(children)) if (child) node.append(child);
    return node;
  }

  const voiceList = () => window.AudiobookModes.voices(engine);
  const voiceLabel = id => voiceList().find(([value]) => value === id)?.[1] || id;
  const genderOf = id => /^[ab]m_/.test(id) ? 'male' : /^[ab]f_/.test(id) ? 'female' : '';
  const charOf = id => characters.find(character => character.id === id) || {id, tag: '?', name: id};
  const charName = id => charOf(id).name || charOf(id).label || id;

  function defaultVoices() {
    const defaults = window.AudiobookDialogue.voices(engine, 'af_heart');
    return {Narrator: defaults.Narrator, 'Male dialogue': defaults['Male dialogue'], 'Female dialogue': defaults['Female dialogue']};
  }

  function renderCharacters() {
    const container = $('cast-characters');
    if (!container) return;
    container.replaceChildren();
    const list = voiceList();
    const used = new Set(Object.values(voices));
    for (const character of characters) {
      const row = element('div', {class: 'cast-character-row', 'data-character': character.id, 'data-kind': character.builtin ? character.id : 'custom'});
      const top = element('div', {class: 'cast-character-main'});
      if (character.builtin) {
        top.append(element('strong', {class: 'cast-character-name', text: character.name}));
      } else {
        const input = element('input', {type: 'text', class: 'cast-character-name-input', value: character.name, maxlength: '40', 'aria-label': 'Name for character tag ' + character.tag, autocomplete: 'off'});
        input.onchange = () => {
          const next = CAST.cleanName(input.value);
          if (!next) {input.value = character.name; status('Type a name for this character.', 'cast-row-status'); return;}
          if (characters.some(other => other.id !== character.id && other.name.toLowerCase() === next.toLowerCase())) {input.value = character.name; status('Another character is already named ' + next + '.', 'cast-row-status'); return;}
          character.name = next;
          applyCharacterNamesToCasts();
          renderRows();
          renderSpeakers();
          status('Renamed character to ' + next + '.', 'cast-row-status');
          __track('cast_edit', {origin: 'character', voice: 'rename'});
        };
        input.onkeydown = event => {if (event.key === 'Enter') {event.preventDefault(); input.blur();}};
        top.append(input);
      }
      const select = element('select', {'aria-label': 'Voice for ' + character.name});
      let choices = list;
      if (character.id === 'Male dialogue') choices = list.filter(([id]) => genderOf(id) === 'male');
      else if (character.id === 'Female dialogue') choices = list.filter(([id]) => genderOf(id) === 'female');
      if (!choices.length) choices = list;
      for (const [id, label] of choices) select.add(new Option(label, id));
      if (!voices[character.id] || ![...select.options].some(option => option.value === voices[character.id])) {
        const fallback = choices.find(([id]) => !used.has(id)) || choices[0];
        voices[character.id] = fallback[0];
        used.add(fallback[0]);
      }
      select.value = voices[character.id];
      select.onchange = () => {
        voices[character.id] = select.value;
        used.add(select.value);
        status(character.name + ' now uses ' + voiceLabel(select.value) + '.', 'cast-row-status');
        __track('cast_edit', {origin: 'character', voice: character.builtin ? character.id : 'custom'});
      };
      top.append(select);
      if (!character.builtin) {
        const remove = element('button', {type: 'button', class: 'text-button cast-character-remove', text: 'Remove'});
        remove.onclick = () => removeCharacter(character.id);
        top.append(remove);
      }
      row.append(element('span', {class: 'cast-badge', text: character.tag, 'aria-hidden': 'true'}), top);
      container.append(row);
    }
  }

  function resetVoices() {
    voices = defaultVoices();
    renderCharacters();
  }

  // Keep every chosen voice that exists in the new mode; replace the rest with
  // that role's default (or an unused voice for a custom character).
  function remapVoices() {
    const allowed = new Set(voiceList().map(([id]) => id));
    const defaults = defaultVoices();
    const used = new Set();
    const next = {};
    for (const character of characters) {
      let voice = voices[character.id];
      if (!allowed.has(voice)) {
        if (character.id === 'Narrator') voice = defaults.Narrator;
        else if (character.id === 'Male dialogue') voice = defaults['Male dialogue'];
        else if (character.id === 'Female dialogue') voice = defaults['Female dialogue'];
        else voice = (voiceList().find(([id]) => !used.has(id)) || [defaults.Narrator])[0];
      }
      next[character.id] = voice;
      used.add(voice);
    }
    voices = next;
    renderCharacters();
  }

  function applyCharacterNames(segments) {
    for (const segment of segments || []) {
      if (segment.manual || !segment.dialogue || !segment.speaker) continue;
      const match = characters.find(character => !character.builtin && character.name.toLowerCase() === segment.speaker.trim().toLowerCase());
      if (match) segment.voiceType = match.id;
    }
  }

  function applyCharacterNamesToCasts() {
    for (const entry of casts.values()) applyCharacterNames(entry.segments);
  }

  function addCharacter() {
    const input = $('cast-new-character');
    const name = CAST.cleanName(input?.value);
    if (!name) {
      status('Type a character name first.', 'cast-row-status');
      input?.focus();
      return;
    }
    if (characters.some(character => character.name.toLowerCase() === name.toLowerCase())) {
      status('A character named ' + name + ' already exists.', 'cast-row-status');
      input?.focus();
      return;
    }
    const tag = CAST.nextTag(characters);
    const list = voiceList();
    const used = new Set(Object.values(voices));
    const voice = (list.find(([id]) => !used.has(id)) || [voices.Narrator || list[0][0]])[0];
    characters.push({id: tag, tag, name, builtin: false});
    voices[tag] = voice;
    let assigned = 0;
    for (const entry of casts.values()) {
      for (const segment of entry.segments || []) {
        if (!segment.manual && segment.dialogue && segment.speaker && segment.speaker.trim().toLowerCase() === name.toLowerCase()) {
          segment.voiceType = tag;
          assigned++;
        }
      }
    }
    if (input) input.value = '';
    undoStack = [];
    redoStack = [];
    renderCharacters();
    renderRows();
    renderStats();
    renderSpeakers();
    updateHistoryButtons();
    status('Added ' + name + ' (' + tag + ') with ' + voiceLabel(voice) + (assigned ? '. ' + assigned + ' existing line(s) by that speaker now use this character.' : '. Pick this character on any line to use it.'), 'cast-row-status');
    __track('cast_edit', {origin: 'character', voice: 'custom'});
  }

  function removeCharacter(id) {
    const character = charOf(id);
    if (character.builtin) return;
    let moved = 0;
    for (const entry of casts.values()) {
      for (const segment of entry.segments || []) {
        if (segment.voiceType === id) {segment.voiceType = 'Narrator'; moved++;}
      }
    }
    characters = characters.filter(item => item.id !== id);
    delete voices[id];
    undoStack = [];
    redoStack = [];
    renderCharacters();
    renderRows();
    renderStats();
    renderSpeakers();
    updateHistoryButtons();
    status('Removed ' + character.name + '.' + (moved ? ' ' + moved + ' line(s) were set back to Narrator.' : ''), 'cast-row-status');
    __track('cast_edit', {origin: 'character', voice: 'remove'});
  }

  function analyze(index) {
    if (casts.has(index)) return casts.get(index);
    const entry = {segments: CAST.detect(book.chapters[index].text)};
    applyCharacterNames(entry.segments);
    casts.set(index, entry);
    return entry;
  }

  function chaptersWithCounts() {
    return book.chapters.map((chapter, index) => {
      const entry = casts.get(index);
      return {index, title: chapter.title, supplementary: !!chapter.supplementary, segments: entry?.segments, stats: entry ? CAST.stats(entry.segments) : null};
    });
  }

  function renderBook() {
    $('cast-book').hidden = false;
    $('cast-book-title').textContent = book.title || 'Untitled';
    $('cast-book-author').textContent = book.author ? 'by ' + book.author : '';
    const words = book.chapters.filter(chapter => chapter.selected).reduce((total, chapter) => total + ((chapter.text || '').match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || []).length, 0);
    $('cast-book-meta').textContent = book.chapters.length + ' sections · ' + words.toLocaleString() + ' words selected · ' + (book.language || 'unknown');
    renderChapters();
  }

  function renderChapters() {
    const list = $('cast-chapter-list');
    list.replaceChildren();
    for (const row of chaptersWithCounts()) {
      const checkbox = element('input', {type: 'checkbox', 'data-chapter': row.index, 'aria-label': 'Include ' + (row.title || 'section ' + (row.index + 1)) + ' in generation'});
      checkbox.checked = !!book.chapters[row.index].selected;
      checkbox.onchange = () => {
        book.chapters[row.index].selected = checkbox.checked;
        renderSelection();
      };
      const button = element('button', {type: 'button', class: 'cast-chapter-open', 'aria-current': row.index === current ? 'true' : false, text: row.title || 'Section ' + (row.index + 1)});
      button.onclick = () => openChapter(row.index);
      const count = element('span', {class: 'cast-chapter-count', text: row.stats ? row.stats.total + ' lines · ' + row.stats.dialogue + ' dialogue' : 'not checked yet'});
      list.append(element('li', {class: row.index === current ? 'is-current' : ''}, [checkbox, button, count]));
    }
    renderSelection();
  }

  function refreshActions() {
    const indices = selectedIndices();
    const ready = !!book;
    const generate = $('cast-generate');
    const exportButton = $('cast-export-cast');
    const openButton = $('cast-open-cast');
    if (generate) generate.disabled = busy || !indices.length;
    if (exportButton) exportButton.disabled = busy || !ready;
    if (openButton) openButton.disabled = busy;
  }

  function setBusy(value) {
    busy = value;
    refreshActions();
  }

  function renderSelection() {
    const indices = selectedIndices();
    $('cast-selection').textContent = indices.length + ' of ' + book.chapters.length + ' sections selected for generation';
    refreshActions();
  }

  function openChapter(index) {
    if (!book || index < 0 || index >= book.chapters.length) return;
    current = index;
    rowLimit = ROW_CHUNK;
    undoStack = [];
    redoStack = [];
    analyze(index);
    $('cast-chapter-title').textContent = book.chapters[index].title || 'Section ' + (index + 1);
    renderChapters();
    renderRows();
    renderStats();
    renderSpeakers();
    updateHistoryButtons();
    $('cast-review').hidden = false;
    $('cast-review').scrollIntoView({behavior: 'smooth', block: 'start'});
  }

  function visibleSegments() {
    const segments = casts.get(current)?.segments || [];
    const index = segments.map((segment, position) => ({segment, position}));
    if (filter === 'dialogue') return index.filter(row => row.segment.dialogue);
    if (filter === 'uncertain') return index.filter(row => row.segment.cue === 'ambiguous' || row.segment.cue === 'uncertain');
    if (filter === 'edited') return index.filter(row => row.segment.manual);
    return index;
  }

  function renderRows() {
    const rows = visibleSegments();
    const list = $('cast-rows');
    list.replaceChildren();
    for (const {segment, position} of rows.slice(0, rowLimit)) list.append(rowFor(segment, position));
    $('cast-more').hidden = rows.length <= rowLimit;
    $('cast-show-more').textContent = 'Show ' + Math.min(ROW_CHUNK, rows.length - rowLimit) + ' more of ' + rows.length;
    if (!rows.length) {
      list.append(element('li', {class: 'cast-empty', text: filter === 'all' ? 'No readable passages in this section.' : 'Nothing matches this filter.'}));
    }
  }

  function rowFor(segment, position) {
    const row = element('li', {class: 'cast-row', tabindex: '0', 'data-position': position, 'data-voice': segment.voiceType, 'data-cue': segment.cue || ''});
    const body = element('div', {class: 'cast-body'}, [element('p', {class: 'cast-text', text: segment.text})]);
    if (segment.speaker) {
      body.append(element('p', {class: 'cast-speaker', text: segment.speaker + (segment.cue === 'ambiguous' ? ' · gender not stated' : '')}));
    }
    const select = element('select', {'aria-label': 'Voice for passage ' + (position + 1)});
    for (const character of characters) select.add(new Option(character.name, character.id));
    select.value = segment.voiceType;
    select.onchange = () => {
      pushHistory();
      segment.voiceType = select.value;
      segment.manual = true;
      row.dataset.voice = select.value;
      row.querySelector('.cast-badge').textContent = CAST.tagFor(characters, segment.voiceType);
      renderStats();
      renderSpeakers();
      updateHistoryButtons();
      __track('cast_edit', {origin: 'line', voice: CAST.isBuiltin(select.value) ? select.value : 'custom'});
    };
    const play = element('button', {type: 'button', class: 'text-button cast-play', text: '\u25b6', 'aria-label': 'Play passage ' + (position + 1)});
    play.onclick = () => playPassage(segment, play);
    row.append(element('span', {class: 'cast-badge', text: CAST.tagFor(characters, segment.voiceType), 'aria-hidden': 'true'}), body, select, play);
    return row;
  }

  function renderStats() {
    const stats = CAST.stats(casts.get(current)?.segments);
    const parts = [stats.total + ' passages', stats.dialogue + ' dialogue'];
    if (stats.clear) parts.push(stats.clear + ' clearly assigned');
    const open = stats.ambiguous + stats.uncertain;
    if (open) parts.push(open + ' left with the narrator');
    if (stats.edited) parts.push(stats.edited + ' edited');
    $('cast-stats').textContent = parts.join(' · ');
  }

  function renderSpeakers() {
    const container = $('cast-speakers');
    const segments = casts.get(current)?.segments || [];
    const rows = CAST.speakers(segments);
    container.replaceChildren();
    $('cast-speakers-wrap').hidden = !rows.length;
    if (!rows.length) return;
    for (const row of rows) {
      const tally = Object.entries(row.voices || {}).sort((a, b) => b[1] - a[1]).map(([id, count]) => charName(id) + ' ' + count);
      const select = element('select', {'aria-label': 'Voice for ' + row.name});
      for (const character of characters) select.add(new Option(character.name, character.id));
      const majority = row.female >= row.male ? 'Female dialogue' : 'Male dialogue';
      const dominant = Object.entries(row.voices || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
      select.value = dominant || (row.narrator > Math.max(row.male, row.female) ? 'Narrator' : majority);
      select.onchange = () => {
        pushHistory();
        const next = select.value;
        for (const segment of segments) {
          if (segment.speaker !== row.name || segment.manual) continue;
          segment.voiceType = next;
        }
        renderRows();
        renderStats();
        updateHistoryButtons();
        status('Updated ' + row.name + ' to ' + charName(next) + '. Lines you edited yourself were kept.', 'cast-row-status');
        __track('cast_edit', {origin: 'speaker', voice: CAST.isBuiltin(next) ? next : 'custom'});
      };
      container.append(element('div', {class: 'cast-speaker-row'}, [
        element('span', {class: 'cast-speaker-name', text: row.name}),
        element('span', {class: 'cast-speaker-count', text: row.total + ' lines · ' + tally.join(', ')}),
        select,
      ]));
    }
  }

  function snapshot() {
    return (casts.get(current)?.segments || []).map(segment => ({...segment}));
  }

  function pushHistory() {
    undoStack.push(snapshot());
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
  }

  function restore(list) {
    const entry = casts.get(current);
    if (!entry) return;
    entry.segments = list.map(segment => ({...segment}));
    renderRows();
    renderStats();
    renderSpeakers();
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    $('cast-undo').disabled = !undoStack.length;
    $('cast-redo').disabled = !redoStack.length;
  }

  // ---- import ----

  async function importFile(file) {
    if (!file || busy) return;
    const name = String(file.name || '').toLowerCase();
    const first = await file.slice(0, 8).text().catch(() => '');
    if (name.endsWith('.cast') || /^#cast/.test(first)) return openCastFile(file);
    setBusy(true);
    status('Reading your file locally…');
    let kind = name.endsWith('.epub') ? 'epub' : name.endsWith('.pdf') ? 'pdf' : name.endsWith('.docx') ? 'docx' : /\.(txt|md|markdown)$/.test(name) ? name.split('.').pop() : '';
    try {
      if (!kind && window.AudiobookBook.detect) kind = await window.AudiobookBook.detect(file);
      if (!kind || kind === 'other' || kind === 'abm') throw new Error('This file could not be recognized. Choose an EPUB, PDF, TXT, DOCX, Markdown file or a .cast script.');
      const baseName = String(file.name || '').replace(/\.[^.]+$/, '') || 'Imported book';
      let result;
      if (kind === 'epub') result = await window.AudiobookBook.epub(file);
      else if (kind === 'pdf') {
        const pages = await window.readAudiobookPdf(file, text => status(text));
        result = {title: baseName, author: '', language: 'unknown', chapters: pages.pages};
      } else if (kind === 'docx') result = await window.AudiobookBook.docx(file);
      else result = window.AudiobookBook.plain(window.AudiobookBook.decode ? window.AudiobookBook.decode(await file.arrayBuffer()) : await file.text(), baseName, kind !== 'txt');
      loadBook(result, 'file');
    } catch (error) {
      status(error.message);
    } finally {
      setBusy(false);
    }
  }

  function loadBook(value, origin) {
    book = value;
    characters = CAST.defaultCharacters();
    resetVoices();
    $('cast-import').classList.add('is-loaded');
    $('cast-change-row').hidden = false;
    book.chapters.forEach(chapter => {chapter.selected = !chapter.supplementary;});
    casts.clear();
    undoStack = [];
    redoStack = [];
    current = 0;
    rowLimit = ROW_CHUNK;
    renderBook();
    status(origin === 'handoff'
      ? 'Loaded from the main converter. Assignments are the ones it already used.'
      : 'Book loaded. Nothing was uploaded.');
    const openIndex = book.chapters.findIndex(chapter => chapter.selected);
    openChapter(openIndex >= 0 ? openIndex : 0);
    __track('cast_open', {origin, chapters: book.chapters.length, engine});
  }

  // Apply the characters and voices from a .cast script (v1 or v2). Returns an
  // extra note when the narration mode had to change to keep the declared voices.
  function resolveParsedCast(parsed) {
    const builtins = CAST.defaultCharacters();
    const incoming = (parsed.characters && parsed.characters.length ? parsed.characters : builtins).map(character => ({...character}));
    characters = builtins.map(base => incoming.find(character => character.id === base.id) || base);
    for (const character of incoming) if (!CAST.isBuiltin(character.id) && !characters.some(item => item.id === character.id)) characters.push(character);
    const declared = parsed.voices || {};
    const fastIds = new Set(window.AudiobookModes.voices('fast').map(([id]) => id));
    let engineNote = '';
    if (Object.values(declared).some(id => id && !fastIds.has(id)) && engine !== 'enhanced') {
      engine = 'enhanced';
      $('cast-engine').value = 'enhanced';
      engineNote = ' Narration mode was switched to Enhanced to keep the voices in this script.';
    }
    const allowed = new Set(voiceList().map(([id]) => id));
    const defaults = defaultVoices();
    const next = {};
    for (const character of characters) {
      const wanted = declared[character.id];
      if (wanted && allowed.has(wanted)) next[character.id] = wanted;
      else if (character.builtin) next[character.id] = defaults[character.id];
      else next[character.id] = (voiceList().find(([id]) => !Object.values(next).includes(id)) || [defaults.Narrator])[0];
    }
    voices = next;
    renderCharacters();
    return engineNote;
  }

  async function openCastFile(file) {
    const hadBook = !!book;
    if (!book) status('Reading the edited script…');
    try {
      const parsed = CAST.parse(await file.text());
      if (!parsed.chapters.length) throw new Error('No readable passages were found in this file.');
      let note = parsed.warnings.join(' ');
      const engineNote = resolveParsedCast(parsed);
      if (engineNote) note += engineNote;
      if (!book) {
        book = {
          title: parsed.meta.title || file.name.replace(/\.cast(\.txt)?$/i, ''),
          author: parsed.meta.author || '',
          language: 'en',
          chapters: parsed.chapters.map(chapter => ({title: chapter.title, text: chapter.segments.map(segment => segment.text).join(' '), selected: true})),
        };
        casts.clear();
        parsed.chapters.forEach((chapter, index) => casts.set(index, {segments: chapter.segments.map(segment => ({...segment}))}));
        undoStack = [];
        redoStack = [];
        current = 0;
        renderBook();
        openChapter(0);
        note = 'Opened the edited script directly. ' + note;
      } else {
        const applied = Math.min(parsed.chapters.length, book.chapters.length);
        for (let index = 0; index < applied; index++) casts.set(index, {segments: parsed.chapters[index].segments.map(segment => ({...segment}))});
        book.chapters.forEach((chapter, index) => {chapter.selected = index < applied;});
        if (parsed.chapters.length !== book.chapters.length) note += ' The script has ' + parsed.chapters.length + ' sections and the book has ' + book.chapters.length + '; only the matching ones were replaced.';
        undoStack = [];
        redoStack = [];
        renderChapters();
        openChapter(0);
        note = 'Applied the edited script to ' + applied + ' section(s). ' + note;
      }
      status(note.trim(), hadBook ? 'cast-status' : 'cast-import-status');
      __track('cast_open', {origin: hadBook ? 'cast-apply' : 'cast', chapters: parsed.chapters.length, engine});
    } catch (error) {
      status(error.message);
    }
  }

  // ---- preview and generation ----

  function workerInstance() {
    worker ??= new Worker(WORKER_SRC);
    return worker;
  }

  async function playPassage(segment, button) {
    if (busy || !book) return;
    setBusy(true);
    button.disabled = true;
    const line = $('cast-row-status');
    line.textContent = 'Preparing the voice model for this line…';
    try {
      const blob = await new Promise((resolve, reject) => {
        const active = workerInstance();
        active.onmessage = ({data}) => {
          if (data.status) line.textContent = data.status;
          if (data.zip) resolve(data.zip);
          if (data.error) reject(workerFailure(data));
        };
        active.onerror = () => reject(workerStopped());
        active.postMessage({engine, multiVoice: false, voice: voices.Narrator, speed: Number($('cast-speed').value), chapters: [{title: 'Line', passages: CAST.asPassages([segment], voices, voices.Narrator)}]});
      });
      const zip = await JSZip.loadAsync(blob);
      const audio = await zip.file('001.mp3').async('blob');
      if (lineUrl) URL.revokeObjectURL(lineUrl);
      lineUrl = URL.createObjectURL(new Blob([audio], {type: 'audio/mpeg'}));
      const player = $('cast-line-audio');
      player.src = lineUrl;
      player.hidden = false;
      player.play().catch(() => {});
      line.textContent = 'Playing this line as ' + charName(segment.voiceType).toLowerCase() + ' · ' + voiceLabel(voices[segment.voiceType]) + '.';
    } catch (error) {
      line.textContent = error.message;
    } finally {
      setBusy(false);
      button.disabled = false;
    }
  }

  async function analyzeAll(indices) {
    for (const [position, index] of indices.entries()) {
      if (casts.has(index)) continue;
      status('Checking who speaks in section ' + (position + 1) + ' of ' + indices.length + '…', 'cast-status');
      await yieldToPage();
      analyze(index);
    }
    renderChapters();
  }

  function cancelRun() {
    if (!busy || canceled) return;
    canceled = true;
    const settle = abortRun;
    abortRun = null;
    // Stop the worker first so no further audio is produced, then settle the
    // promise so the catch/finally path can re-enable the page right away.
    worker?.terminate();
    worker = undefined;
    $('cast-status').textContent = 'Canceling… stopping the local audio worker.';
    settle?.(new DOMException('Canceled', 'AbortError'));
  }

  async function generate() {
    if (busy || !book) return;
    const indices = selectedIndices();
    if (!indices.length) {
      status('Select at least one section first.', 'cast-status');
      return;
    }
    setBusy(true);
    canceled = false;
    const genStarted = performance.now();
    const genStep = {step: 'cast', path: engine, format: $('cast-format').value, chapters: indices.length};
    __track('generation_started', genStep);
    __track('task_start', genStep);
    $('cast-cancel').hidden = false;
    $('cast-download').hidden = true;
    $('cast-result').hidden = true;
    $('cast-status').textContent = 'Preparing narration…';
    try {
      await analyzeAll(indices);
      const chapters = indices.map(index => ({
        title: book.chapters[index].title,
        passages: CAST.asPassages(casts.get(index).segments, voices, voices.Narrator),
      })).filter(chapter => chapter.passages.length);
      if (!chapters.length) throw new Error('The selected sections have no readable passages.');

      if (canceled) throw new DOMException('Canceled', 'AbortError');
      window.AudiobookGeneration.start({engine, cancel: cancelRun, inline: true, download: () => $('cast-download').click()});
      const blob = await new Promise((resolve, reject) => {
        const active = workerInstance();
        abortRun = reject;
        active.onmessage = ({data}) => {
          if (canceled) return;
          window.AudiobookGeneration.message(data);
          if (data.status) $('cast-status').textContent = data.status;
          if (data.error) reject(workerFailure(data));
          if (data.zip) resolve(data.zip);
        };
        active.onerror = () => reject(workerStopped());
        active.postMessage({engine, multiVoice: false, voice: voices.Narrator, speed: Number($('cast-speed').value), chapters});
      });
      if (canceled) throw new DOMException('Canceled', 'AbortError');

      const zip = await JSZip.loadAsync(blob);
      const tracks = JSON.parse(await zip.file('chapters.json').async('string'));
      const result = await window.AudiobookOutput.packageAudio({
        zip, tracks, book,
        format: $('cast-format').value,
        base: $('cast-podcast-base').value,
        canceled: () => canceled,
        onProgress: text => {
          $('cast-status').textContent = text;
          window.AudiobookGeneration.message({status: text, progress: {phase: 'packaging'}});
        },
      });
      if (canceled) throw new DOMException('Canceled', 'AbortError');

      lastOutput = result;
      if (outputUrl) URL.revokeObjectURL(outputUrl);
      outputUrl = URL.createObjectURL(result.blob);
      const link = $('cast-download');
      link.href = outputUrl;
      link.download = (book.title || 'audiobook').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 100) + '.' + result.extension;
      link.textContent = 'Download audiobook (' + result.label + ')';
      link.hidden = false;
      if (result.preview) {
        if (playerUrl) URL.revokeObjectURL(playerUrl);
        playerUrl = URL.createObjectURL(result.preview);
        $('cast-player').src = playerUrl;
        $('cast-player').hidden = false;
      }
      $('cast-result').hidden = false;
      $('cast-status').textContent = 'Audiobook ready. Save the download before closing this page.';
      __track('generation_succeeded');
      __track('generation_completed', {step: 'cast', chapters: tracks.length, path: genStep.path, format: genStep.format});
      __track('task_complete', {...genStep, chapters: tracks.length, duration_ms: Math.round(performance.now() - genStarted)});
      window.AudiobookGeneration.end('complete', 'Audiobook ready. Save the download before closing this page.');
    } catch (error) {
      if (error.name !== 'AbortError') {
        $('cast-status').textContent = 'Generation failed: ' + error.message;
        const reason = generationReason(error);
        __track('generation_failed', {...genStep, reason, duration_ms: Math.round(performance.now() - genStarted)});
        __track('task_error', {...genStep, reason, duration_ms: Math.round(performance.now() - genStarted)});
      } else {
        $('cast-status').textContent = 'Generation canceled. Your assignments are unchanged.';
        __track('generation_canceled', {...genStep, reason: 'canceled', duration_ms: Math.round(performance.now() - genStarted)});
      }
      window.AudiobookGeneration.end(error.name === 'AbortError' ? 'canceled' : 'failed', $('cast-status').textContent);
    } finally {
      abortRun = null;
      setBusy(false);
      $('cast-cancel').hidden = true;
    }
  }

  async function exportCast() {
    if (!book || busy) return;
    setBusy(true);
    try {
      const indices = selectedIndices();
      await analyzeAll(indices);
      const text = CAST.serialize({book, casts, characters, voices});
      const blob = new Blob([text], {type: 'text/plain;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = (book.title || 'cast').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 100) + '.cast.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      status('Exported ' + indices.length + ' section(s) and ' + characters.length + ' character(s). Edit the tags in any text editor, then use Open edited .cast to load the file back.');
      __track('cast_export', {chapters: indices.length, format: 'cast', edited: [...casts.values()].reduce((total, entry) => total + entry.segments.filter(segment => segment.manual).length, 0), characters: characters.length});
    } catch (error) {
      status(error.message);
    } finally {
      setBusy(false);
    }
  }

  // ---- homepage handoff ----

  function handoffStore(action, payload) {
    return new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return reject(new Error('This browser cannot pass the book between pages. Choose the file here instead.'));
      const request = indexedDB.open('makeanaudiobook-handoff-v1', 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('books')) request.result.createObjectStore('books');
      };
      request.onerror = () => reject(request.error || new Error('Handoff storage is unavailable.'));
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('books', action === 'read' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('books');
        const operation = action === 'read' ? store.get(payload) : action === 'delete' ? store.delete(payload) : store.put(payload.value, payload.key);
        tx.oncomplete = () => {const result = operation?.result; db.close(); resolve(result);};
        tx.onabort = tx.onerror = () => {db.close(); reject(tx.error || new Error('Handoff storage failed.'));};
      };
    });
  }

  async function readHandoff() {
    const token = new URLSearchParams(location.hash.slice(1)).get('handoff');
    if (!token) return false;
    try {
      const record = await handoffStore('read', token);
      await handoffStore('delete', token).catch(() => {});
      window.history.replaceState(null, '', location.pathname + '#cast-editor');
      if (!record?.book?.chapters?.length) {
        status('That handoff has already been used. Open the same file here instead.');
        return false;
      }
      book = record.book;
      engine = record.engine === 'enhanced' ? 'enhanced' : 'fast';
      $('cast-engine').value = engine;
      const builtins = CAST.defaultCharacters();
      const saved = (record.characters && record.characters.length ? record.characters : builtins).map(character => ({...character}));
      characters = builtins.map(base => saved.find(character => character.id === base.id) || base)
        .concat(saved.filter(character => !CAST.isBuiltin(character.id)));
      const defaults = defaultVoices();
      const allowed = new Set(voiceList().map(([id]) => id));
      const incoming = record.voices || {};
      voices = {};
      for (const character of characters) {
        const wanted = incoming[character.id];
        voices[character.id] = wanted && allowed.has(wanted) ? wanted
          : character.builtin ? defaults[character.id]
          : (voiceList().find(([id]) => !Object.values(voices).includes(id)) || [defaults.Narrator])[0];
      }
      renderCharacters();
      if (record.speed) $('cast-speed').value = String(record.speed);
      casts.clear();
      for (const entry of record.casts || []) casts.set(entry.index, {segments: entry.segments});
      undoStack = [];
      redoStack = [];
      current = 0;
      rowLimit = ROW_CHUNK;
      renderBook();
      const first = book.chapters.findIndex(chapter => chapter.selected);
      openChapter(first >= 0 ? first : 0);
      $('cast-handoff-note').hidden = false;
      $('cast-handoff-note').textContent = 'This book came from the main converter with its current assignments. Change any line below, then generate or export the script.';
      __track('cast_open', {origin: 'handoff', chapters: book.chapters.length, engine});
      return true;
    } catch (error) {
      status(error.message);
      return false;
    }
  }

  // ---- wiring ----

  function wire() {
    $('cast-choose').onclick = () => $('cast-file').click();
    $('cast-file').onchange = event => {
      const file = event.target.files[0];
      event.target.value = '';
      importFile(file);
    };
    const drop = $('cast-choose');
    for (const event of ['dragenter', 'dragover', 'dragleave', 'drop']) {
      drop.addEventListener(event, e => {
        e.preventDefault();
        drop.classList.toggle('is-over', event === 'dragenter' || event === 'dragover');
        if (event === 'drop') importFile(e.dataTransfer.files[0]);
      });
    }
    $('cast-use-paste').onclick = () => {
      const text = $('cast-paste-text').value.trim();
      if (!text) return status('Paste some English text first.');
      try {
        loadBook(window.AudiobookBook.plain(text, 'Pasted text'), 'paste');
      } catch (error) {
        status(error.message);
      }
    };
    $('cast-change').onclick = () => {
      $('cast-import').classList.remove('is-loaded');
      $('cast-change-row').hidden = true;
      status('Choose another file, or drop one on the box below.');
      $('cast-import').scrollIntoView({behavior: 'smooth', block: 'start'});
    };
    $('cast-open-cast').onclick = () => {
      const details = $('cast-open-details');
      if (details && !details.open) details.open = true;
      $('cast-open-file').click();
    };
    $('cast-open-file').onchange = event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (file) openCastFile(file);
    };
    $('cast-select-all').onclick = () => {
      book.chapters.forEach(chapter => {chapter.selected = true;});
      renderChapters();
    };
    $('cast-select-none').onclick = () => {
      book.chapters.forEach(chapter => {chapter.selected = false;});
      renderChapters();
    };
    $('cast-filter').onchange = () => {
      filter = $('cast-filter').value;
      rowLimit = ROW_CHUNK;
      renderRows();
    };
    $('cast-show-more').onclick = () => {
      rowLimit += ROW_CHUNK;
      renderRows();
    };
    $('cast-undo').onclick = () => {
      if (!undoStack.length) return;
      redoStack.push(snapshot());
      restore(undoStack.pop());
    };
    $('cast-redo').onclick = () => {
      if (!redoStack.length) return;
      undoStack.push(snapshot());
      restore(redoStack.pop());
    };
    $('cast-engine').onchange = () => {
      engine = $('cast-engine').value;
      remapVoices();
    };
    $('cast-add-character').onclick = addCharacter;
    $('cast-new-character')?.addEventListener('keydown', event => {
      if (event.key === 'Enter') {event.preventDefault(); addCharacter();}
    });
    $('cast-format').onchange = () => {
      $('cast-podcast-options').hidden = $('cast-format').value !== 'podcast';
    };
    $('cast-generate').onclick = generate;
    $('cast-cancel').onclick = cancelRun;
    $('cast-export-cast').onclick = exportCast;
    $('cast-rows').addEventListener('keydown', event => {
      if (!book || busy || event.target.closest('input, textarea, select')) return;
      if (!['1', '2', '3'].includes(event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
      const row = event.target.closest('.cast-row');
      if (!row) return;
      const segment = casts.get(current)?.segments[Number(row.dataset.position)];
      if (!segment) return;
      event.preventDefault();
      pushHistory();
      segment.voiceType = ['Narrator', 'Male dialogue', 'Female dialogue'][Number(event.key) - 1];
      segment.manual = true;
      renderRows();
      renderStats();
      renderSpeakers();
      updateHistoryButtons();
      const same = document.querySelector('#cast-rows .cast-row[data-position="' + row.dataset.position + '"]');
      same?.focus();
      status('Line ' + (Number(row.dataset.position) + 1) + ' set to ' + charName(segment.voiceType).toLowerCase() + '.', 'cast-row-status');
      __track('cast_edit', {origin: 'key', voice: segment.voiceType});
    });
    window.addEventListener('pagehide', () => {
      worker?.terminate();
      worker = undefined;
    });
    window.addEventListener('beforeunload', event => {
      if (!book || ![...casts.values()].some(entry => entry.segments.some(segment => segment.manual))) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }

  async function start() {
    wire();
    resetVoices();
    $('cast-speed').value = '1';
    $('cast-format').value = 'zip';
    const supported = await window.AudiobookOutput.supportedM4b();
    const option = $('cast-format').querySelector('[value="m4b"]');
    option.disabled = !supported;
    $('cast-m4b-note').textContent = supported ? 'M4B embeds section names and a cover. An extra local AAC encoder loads only if needed.' : 'M4B packaging is unavailable in this browser. MP3 downloads work without it.';
    refreshActions();
    await readHandoff();
  }

  start();
})();
